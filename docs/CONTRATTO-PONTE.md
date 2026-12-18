# Contratto ponte LOGO! ↔ gestionale (versione 1, 13 novembre 2026)

Stato: **implementato, provato con simulatore e test automatici** (`npm run test:bridge`, `tests/bridge-e2e.test.ts`: trasmettitore reale ↔ route reali su HTTP locale) e **collegato all'impianto reale il 20/11/2026**: prima chiusura dal pulsante della linea confermata dal gestionale (6 cartoni, uguali al conteggio a mano). Il collaudo completo è in corso (`FOGLIO-COLLAUDO-LINEA.md`, `COLLEGAMENTO-LOGO.md`): fino al suo esito non ci si fida del conteggio. L'attivazione richiede un dispositivo registrato in Configurazione.

## Architettura

```
LOGO! (LAN, Modbus TCP) → ponte sul PC locale (archivio SQLite persistente) → HTTPS → /api/devices/production
```

- Modbus/PLC non sono mai esposti su Internet; il client TCP non è nel browser né nel Worker.
- Il ponte non avvia lavorazioni: l'identificazione (codice esatto, lotto, scadenza, operatore) avviene nel gestionale. Il ponte segue la lavorazione attiva della propria linea.
- La chiusura dal ponte carica in magazzino i cartoni letti (meno gli scarti) nel lotto della lavorazione, una sola volta per evento (regola del 14/11/2026, disattivabile in Configurazione). Il ponte non invia quantità di magazzino: il carico lo fa il server.

## Autenticazione

- Credenziale di dispositivo dedicata: `Authorization: Bearer <token>`.
- Il token (32 byte casuali, base64url, prefisso `pcd_`) è mostrato **una sola volta** alla creazione in Configurazione; il server conserva solo l'hash SHA-256. Revoca immediata da Configurazione.
- Mai usare cookie o token della sessione personale nel ponte o nel codice pubblico.
- Se la piattaforma di pubblicazione blocca le richieste senza login prima che arrivino al Worker, il ponte non può raggiungere l'endpoint: va verificato sul sito ospitato (vedi «Limiti noti»).

## GET /api/devices/production

Risposta `200`:

```json
{ "serverTime": "2026-11-13T08:00:00.000Z", "line": "linea-1", "deviceId": "dev_…",
  "activeSession": { "id": "…", "productCode": "00123", "productName": "…", "lotCode": "…",
                     "expiry": "2027-01-31", "unitsPerBox": 1, "startedAt": "…", "operator": "…",
                     "source": "device" } }
```

`activeSession` è `null` se nessuna lavorazione è aperta, oppure se quella aperta è manuale (`source: "manual"`): il ponte non deve contare per una lavorazione manuale.

### Etichetta (contratto 1.1, 28/11/2026)

Dal 28/11/2026 `activeSession` può contenere `label`. Sono solo campi in più: il ponte 1.3.1 li ignora.

```json
"label": { "templateId": "…", "status": "ok", "zplFile": "….zpl", "zplSha256": "<64 hex>",
           "lotText": "261128", "expiryText": "28/11/2027", "ident": "63/1", "auto": false,
           "job": null }
```

- **Origine dei dati.** L'etichetta viene dal catalogo importato dall'amministrazione (Configurazione → Modelli di etichetta). È fissata nella lavorazione all'avvio e porta lotto, scadenza come testo e IDENT. attuale.
- **Il modello resta sul PC del reparto.** `zplFile` e `zplSha256` indicano quale file usare e permettono al ponte di controllare che sia proprio quello; il testo ZPL non passa mai dal gestionale. Il nome del file segue una sola regola, uguale nel gestionale (`ZPL_FILE` in `lib/domain.ts`), nel ponte e nel catalogo del PC (`ZPL_FILE_NAME` in `bridge/core/zpl.mjs`): lettere, cifre e pochi segni, niente «..» né nomi riservati di Windows.
- **`auto`** vale `true` solo se la stampa automatica era accesa all'avvio (`Settings.labelPrint = 'automatica'`, spenta di default), la lavorazione è contata dal ponte e il modello è `ok` o `avviso`.
- **`job`** è l'ultimo invio da stampare, nella forma `{ id, kind: 'avvio' | 'ident', at, notAfter, ident }`:
  - ce n'è uno all'avvio e uno nuovo a ogni cambio di IDENT.;
  - il ponte lo stampa **una sola volta per `id`**, mai dopo `job.notAfter` (ogni invio vale 10 minuti da quando è stato creato, all'avvio o al cambio di IDENT.), e solo con la sua stampa accesa. `notAfter` si confronta con `serverTime` della stessa risposta, non con l'orologio del PC (il ponte 1.4.x tiene la differenza e la ricontrolla subito prima dell'invio);
  - `job` è presente solo se la stampa automatica era accesa all'avvio **ed è accesa adesso**: spegnerla in Configurazione ferma subito anche la lavorazione in corso;
  - `job` è `null` anche se il suo `ident` non è più l'IDENT. attuale (cambiato a stampa spenta: riaccendendola l'etichetta vecchia non riparte) e se il modello non è più stampabile nel catalogo attuale (reso «bloccata», tolto, o con altro file o altra impronta). In questi casi la pagina Linea dice di stampare da ZebraDesigner;
  - gli `id` non si ripetono mai nella stessa lavorazione.
- **Cosa non può fare il ponte.** Non avvia lavorazioni e non le modifica: il cambio di IDENT. lo fa una persona nel gestionale o nella pagina Linea.

## POST /api/devices/production

Corpo JSON, massimo 16 kB. Ogni evento ha un `eventId` stabile (`[A-Za-z0-9_-]{8,128}`) generato e salvato dal ponte **prima** del primo invio; i ritentativi riusano lo stesso `eventId`.

### Chiusura (`session.close`)

```json
{ "eventId": "evt_…", "type": "session.close", "sessionId": "…", "closeRequestId": "req_…",
  "counterStart": 120034, "counterEnd": 120234, "cartons": 200,
  "closedAt": "2026-11-13T09:15:00.000Z", "anomalies": [] }
```

- `cartons` = differenza dalla baseline calcolata dal ponte; il server verifica `cartons === counterEnd − counterStart`, oppure `(counterEnd − counterStart + counterModulo) mod counterModulo` quando c'è stato superamento del limite. Il ponte invia `counterModulo` solo in quel caso.
- Con contatore diminuito (PLC riavviato senza ritenzione, reset esterno) `counterEnd` è l'**ultimo valore valido** letto prima della diminuzione, non il valore attuale; l'anomalia `contatore-diminuito` accompagna l'evento.
- `closeRequestId` è informativo (diagnosi). L'unicità è data dall'`eventId`; dopo riavvii del PLC senza ritenzione lo stesso `closeRequestId` può ripetersi.
- Il server registra la chiusura una sola volta, con ricevuta permanente sull'`eventId`.
- `anomalies` (facoltativo, max 20 stringhe brevi): es. `"arretramento"`, `"sequenza-incompleta"`, `"contatore-diminuito"`. Vengono salvate nella lavorazione per il controllo.

### Stato (`heartbeat`)

```json
{ "eventId": "hb_…", "type": "heartbeat", "at": "…", "bridgeVersion": "1.0.0",
  "plc": { "reachable": true, "lastReadAt": "…" }, "queueLength": 0,
  "session": { "id": "…", "cartons": 57 } }
```

Dal ponte 1.4.0 il heartbeat può contenere il blocco facoltativo `printer`. Il server tiene solo i campi in elenco e scarta il resto:

```json
"printer": { "mode": "spenta|anteprima|automatica", "state": "pronta|da-verificare|non-raggiungibile|errore|in-verifica", "message": "…",
             "templates": 101, "lastSentAt": "…", "queueSuspect": { "at": "…" }, "lateWarning": { "at": "…" }, "lastJob": { "id": "…", "at": "…", "result": "inviata|anteprima|errore|scaduta|incerta", "message": "…", "lotText": "261128", "ident": "63/1" } }
```

La pagina Linea lo mostra come «Etichettatrice» e «Ultima etichetta». Con il ponte 1.3.1 il blocco manca e quei riquadri non compaiono.

Dal ponte 1.4.1 `state` vale `pronta` solo se l'ultima etichetta inviata è uscita dalla coda di Windows (in `anteprima` vale `pronta` se la cartella dei modelli si legge: non si invia niente). `lastSentAt` (dal ponte 1.4.2) è l'ora dell'ultima etichetta uscita dalla coda. `queueSuspect` (dal ponte 1.4.3, anche in anteprima) c'è quando un'etichetta del ponte può essere ferma nella coda; `lastJob.result` = `incerta` quando non si sa se l'ultima etichetta è uscita. Con un'etichetta del ponte forse ancora in coda (rimozione non confermata, invio interrotto) `state` resta `non-raggiungibile` con un messaggio fisso finché un controllo trova la coda senza lavori del ponte: con la Zebra spenta Windows dice comunque «Normal» (misurato sul PC del reparto il 28/11/2026). Senza etichette inviate vale `da-verificare`; se l'ultima è rimasta in coda vale `non-raggiungibile` finché un'etichetta successiva non esce. Un'etichetta rimasta in coda oltre `printer.queueWaitMs` (15 s) viene tolta e conta «non stampata» (`lastJob.result` = `errore`). Ogni esito non riuscito dopo l'avvio dell'invio, e un invio interrotto dalla chiusura del ponte, tiene lo stato lontano da `pronta` fino alla prossima etichetta uscita. Un invio rimasto in attesa nel ponte e superato da uno più recente (o dalla chiusura della lavorazione) non si stampa: `lastJob.result` = `scaduta`.

Dal ponte 1.4.4:
- `lateWarning` c'è quando un'etichetta del ponte è sparita dalla coda senza rimozione confermata (forse stampata in ritardo: guardare l'applicatore). È un campo a parte e, finché vale, anche `state` = `errore` e `message` lo dicono (salvo l'avviso dell'etichetta ferma in coda, che ha la precedenza): il riquadro «Etichettatrice» non dice «Pronta» né «non stampata» per un'etichetta forse uscita in ritardo. Dura 30 minuti, o fino alla prossima etichetta uscita dalla coda; poi vale `null` anche nello stato salvato del ponte (dal ponte 1.4.6 dura sempre 30 minuti: vedi sotto). Il server tiene solo l'ora (`at`). Con i ponti precedenti manca, e l'avviso era in `state` = `errore` e `message`.
- `queueSuspect` c'è anche dopo ogni esito non riuscito successivo all'avvio dell'invio che non sia «tolta dalla coda, NON stampata» (rimozione confermata).
- In `automatica`, con l'ultima etichetta `incerta`, `state` e `message` dicono «esito incerto» anche quando un controllo della coda la trova libera; in `anteprima` `state` resta `pronta` (salvo gli avvisi dell'etichetta ferma e «in ritardo»).

Dal ponte 1.4.5: se un controllo della coda trova sparita senza rimozione confermata (`ESITO INCERTO`) l'etichetta segnata come ferma nella coda, ed era l'ultima, `lastJob.result` passa da `errore` a `incerta` (forse stampata in ritardo: guardare l'applicatore, non ristamparla subito). Le risposte di `stampa-raw.ps1` con «CODA BLOCCATA» tengono entro 200 caratteri «Zebra spenta» e, per la rimozione non confermata, «Eliminazione in corso».

Dal ponte 1.4.6:
- `lateWarning` dura sempre 30 minuti: un'etichetta uscita dalla coda dopo l'avviso non lo toglie più (la riga a parte della pagina Linea resta i suoi 30 minuti). `state` = `errore` e `message` lo dicono solo finché l'avviso è più nuovo dell'ultima etichetta uscita (`lastSentAt`): il riquadro «Etichettatrice» torna `pronta` alla prima etichetta uscita, come nella 1.4.5.
- `lastJob.result` = `scaduta` dopo un errore prima dell'invio dello stesso invio (modello diverso, file mancante, coda occupata…): `message` tiene anche la causa («Ultimo errore: …»), entro 200 caratteri.
- Nelle risposte di `stampa-raw.ps1` dopo un invio non completo la causa è l'eccezione di Windows (senza il testo di PowerShell sulla chiamata), in fondo e accorciata: entro 200 caratteri restano «ESITO INCERTO», «CODA BLOCCATA» e «Zebra spenta», anche con il nome della coda più lungo (64 caratteri).

Il heartbeat **non** crea ricevute permanenti né versioni dello stato: il server aggiorna una sola riga per dispositivo (`device_status`). Il heartbeat non modifica lo stato operativo: aggiorna soltanto la riga di stato del dispositivo (ultimo contatto, PLC raggiungibile, coda, parziale in corso). Il sito mostra «dato non aggiornato» se l'ultimo contatto supera 90 secondi.

**Conteggio dal vivo (20/11/2026).** Il parziale del heartbeat (`session.cartons`) è mostrato sull'iPad e in Produzione tramite `GET /api/workspace/live`, leggibile da amministrazione e laboratorio. La risposta contiene ultimo contatto, istante del heartbeat, PLC raggiungibile, lavorazione, cartoni, eventi in coda, versione del ponte e, dal ponte 1.4.0, lo stato dell'etichettatrice (valori in elenco, testi brevi): nessun identificativo, nome o token del dispositivo. Il numero è un conteggio in corso: entra in magazzino solo alla chiusura. Per vederlo quasi in tempo reale il ponte va configurato con `intervals.heartbeatMs` = 6000 (non 5000: il server di prima conserva al massimo un heartbeat ogni 5 secondi). Dal gestionale con A2 (17/12/2026) il server salva un heartbeat con il numero o la lavorazione cambiati già dopo 1 s (uguali: dopo 5 s) e lo dice nella lettura della lavorazione attiva (`heartbeatGapMs`): allora si può scendere a 2000, con `IMPOSTA-INTERVALLI.cmd` (ponte 1.4.8), che lo controlla prima di scrivere. Il sito segnala il dato fermo dopo 30 secondi senza aggiornamenti (fino al 27/11/2026 erano 20); la pagina Linea scrive allora «Ponte non risponde» e mostra anche LOGO! raggiungibile ed eventi in coda (`queueLength`). A 6 s sono circa 14 000 richieste e scritture al giorno con la linea sempre accesa, dentro i limiti gratuiti di Cloudflare.

### Risposte

| Codice | Significato | Comportamento del ponte |
| --- | --- | --- |
| 200 `{ok:true}` | Registrato | Segna l'evento come confermato |
| 200 `{ok:true,duplicate:true}` | Già registrato con lo stesso `eventId` | Segna come confermato |
| 401 | Token mancante, errato o revocato | Ferma gli invii, segnala, non scarta gli eventi |
| 409 `{code:"session-closed"…}` | Lavorazione già chiusa in altro modo / non attiva | Sposta l'evento in «da verificare», non ritentare all'infinito |
| 409 `{code:"event-id-reused"}` | Stesso `eventId` con contenuto diverso | «da verificare» |
| 422 | Dati non validi | «da verificare» |
| 413, 400 | Richiesta malformata | «da verificare» |
| 5xx, timeout, rete | Esito incerto | Ritenta lo **stesso** evento con attesa crescente |
| 3xx, 403, 404, 429, 200 senza `{ok:true}` (es. pagina di accesso HTML) | Non previsto | Esito incerto: ritenta e segnala, non scartare |

Un evento confermato non viene mai rinviato con un nuovo identificativo.

## Ritmo di heartbeat e lettura (decisioni di Teo del 17/12/2026, dal ponte 1.4.9)

Campi del gestionale con A2/A3 (17/12/2026); il ponte 1.4.8 e precedenti li ignorano:

- `GET` e risposta al heartbeat: `heartbeatGapMs: { "changed": 1000, "same": 5000 }`. Il server salva un heartbeat con `session.id` o `session.cartons` cambiati dopo 1 s dall'ultimo salvato, uno uguale dopo 5 s; uno più vicino riceve `{ "ok": true, "status": { "stored": false } }`.
- Risposta al heartbeat: `stateKey`, una stringa che cambia a ogni salvataggio dell'archivio (lavorazione avviata o chiusa, ma anche ordini, movimenti…; il heartbeat non la cambia), `null` se il server non è riuscito a leggerla. Si confronta solo uguale o diverso.

Comportamento del ponte:

- **Heartbeat al cambio.** Appena cambiano la lavorazione seguita o il parziale il ponte manda un heartbeat, senza aspettare `intervals.heartbeatMs` (che resta il periodo con lo stato invariato). Fra due heartbeat c'è sempre almeno la distanza minima: `heartbeatGapMs.changed` dichiarato dal gestionale (accettato fra 250 e 60 000 ms) più 100 ms di margine (1100 ms con il gestionale attuale, così non arriva `stored: false`), altrimenti 6000 ms (gestionale di prima, che ne salva uno ogni 5 s). Se una lettura o una risposta al heartbeat riuscite non portano più `heartbeatGapMs`, la distanza torna a 6000 ms.
- **Ritentativo.** Un heartbeat non riuscito (rete, timeout, 5xx, 200 senza `{ok:true}`) o un cambio a cui il gestionale risponde `stored: false` si ritenta dopo la distanza minima, non al periodo successivo. 401 ferma tutto come sempre.
- **Lettura al cambio.** Con una `stateKey` recente (arrivata con un heartbeat partito da non più di `intervals.syncMs`) il ponte legge la lavorazione attiva solo quando la `stateKey` è diversa da quella nota all'avvio dell'ultima lettura riuscita, e comunque almeno ogni 60 s (o `syncMs`, se più lungo). Una lavorazione avviata nel gestionale si vede quindi dopo il heartbeat successivo.
- **Ripieghi: lettura ogni `intervals.syncMs`, come prima,**
  - all'avvio (la prima lettura parte subito);
  - dopo una lettura non riuscita, finché una non riesce;
  - con un gestionale senza `stateKey` (prima di A3) o con `stateKey` `null`;
  - dopo un heartbeat non riuscito, e se i heartbeat sono più radi di `syncMs` (con le impostazioni predefinite, `heartbeatMs` 30 000 e `syncMs` 10 000, la lettura al cambio vale solo nei 10 s dopo ogni heartbeat): una lavorazione nuova non si vede mai più tardi di prima;
  - finché l'ultima lettura porta un invio di etichetta (`label.job`) non ancora fatto: un errore prima dell'invio si riprova alla lettura successiva, un invio scaduto si segna alla lettura successiva. Un errore si riprova solo se è certo che i dati non sono arrivati alla coda di Windows, finché vale l'invio (`notAfter`), senza un numero massimo di tentativi, come nel ponte 1.4.6; dal ponte 1.4.9 (A2 del 17/12/2026) fra un tentativo e il successivo gira sempre un controllo di stato dell'etichettatrice.
- **Rete fuori dal ciclo del LOGO!** Lettura, heartbeat e invio della coda vanno in sottofondo, uno per tipo alla volta: un gestionale lento non ferma la lettura del contatore né la gestione di CHIUDI con una lavorazione seguita. Senza lavorazione seguita, una richiesta CHIUDI letta mentre è in corso una lettura della lavorazione attiva si valuta quando la lettura finisce (di solito entro `server.timeoutMs`), come nella 1.4.6 (vedi «Aggancio della lavorazione»). Un heartbeat e una chiusura possono essere in corso insieme: un heartbeat partito prima della chiusura può arrivare dopo `session.close`, e per circa 1 s il gestionale mostra ancora il dato di prima. Con il LOGO! non raggiungibile e una lavorazione non ancora seguita il ponte rilegge e scrive l'AVVISO a ogni giro, come la 1.4.6. All'arresto l'etichettatrice smette subito di accettare invii (A3); l'arresto dura fino a `server.timeoutMs` + 0,5 s, o fino alla fine di un invio di etichetta già partito se più lungo.

## Protocollo di chiusura sul ponte

1. Il pulsante fisico incrementa sul LOGO! un contatore di richieste di chiusura (registro da definire con il tecnico).
2. Il ponte vede un nuovo valore di richiesta (`closeRequestId` = linea + valore + baseline) e attende le condizioni concordate: sensori liberi (`00`) e stabili per il tempo configurato.
3. Salva localmente, in un'unica transazione SQLite, la lavorazione chiusa e l'evento in coda.
4. Nella stessa transazione salva la nuova baseline (= contatore cumulativo al momento della chiusura): il parziale riparte da zero senza una finestra di doppio conteggio se il PC si spegne a metà. Il cumulativo del PLC non viene azzerato.
5. Solo dopo il salvataggio locale, se le scritture sono abilitate in configurazione, scrive il riscontro della **stessa** richiesta sul LOGO! (registro da definire). Di default le scritture sono disabilitate.
6. Invia l'evento al gestionale con ritentativi.

Una pressione ripetuta della stessa richiesta non produce una seconda chiusura.

## Aggancio della lavorazione

Il ponte prende la baseline quando vede la lavorazione attiva (entro l'intervallo di interrogazione, circa 10 s; con la lettura al cambio di solito dopo il heartbeat successivo, vedi «Ritmo di heartbeat e lettura»). I cartoni passati prima dell'aggancio sono registrati nel log del ponte come «non attribuiti». La baseline è il valore del contatore letto prima della richiesta al gestionale: dal ponte 1.4.9 (A1 del 17/12/2026), con la richiesta in sottofondo, i cartoni passati mentre la risposta arriva sono della lavorazione nuova, come nella 1.4.6, se in quel momento nessuna lavorazione era seguita, nel frattempo non c'è stata nessuna chiusura né una richiesta CHIUDI già valutata (vedi sotto) e il contatore ha fatto solo passi puliti in avanti (il superamento del limite accettato come plausibile conta come un passo normale); altrimenti la baseline è il valore attuale e il log lo dice con un AVVISO. CHIUDI premuto durante l'attesa della risposta, con nessuna lavorazione seguita (rilievo R3, scelta (b): come nella 1.4.6), si valuta quando la lettura è finita: se la risposta porta la lavorazione nuova, la pressione la chiude con i cartoni dell'attesa (dopo i sensori liberi e stabili, come sempre); se la lettura non riesce, è di un'altra linea o non porta nessuna lavorazione, la pressione viene ignorata come prima. Se la risposta porta la lavorazione nuova ma il ponte non la può ancora seguire (AVVISO «manca una lettura PLC valida: attendo prima di seguirla»: il LOGO! non risponde all'arrivo della risposta e la baseline della partenza non si può usare), la pressione aspetta anche la lettura seguente, che parte quando il LOGO! risponde di nuovo: la lavorazione parte dal contatore attuale e la pressione la chiude, come nella 1.4.6. Una pressione aspetta di solito una sola lettura (`server.timeoutMs`); in quel caso aspetta che il LOGO! risponda di nuovo e poi un'altra lettura; il registro scrive una riga INFO «letta mentre il ponte aspetta la risposta del gestionale». Se il ponte si ferma durante l'attesa la pressione non si perde: al riavvio è «trovata all'avvio» e chiude la lavorazione se era già seguita prima dello spegnimento. Unica differenza dalla 1.4.6: una pressione letta proprio nel giro del LOGO! in cui parte la richiesta (circa 250 ms) si valuta subito e viene ignorata, e la lavorazione nuova parte dal contatore attuale. Con quella baseline valida la lavorazione si segue anche se il LOGO! non risponde proprio nel ciclo in cui arriva la risposta, come nella 1.4.6. Il sito mostra «ponte agganciato» quando il heartbeat riporta la stessa lavorazione: **avviare la linea solo dopo questa indicazione** (regola operativa da confermare).

## Limiti noti

- Le anomalie dei sensori (`arretramento`, `sequenza-incompleta`) nascono nel programma LOGO!: senza un registro dedicato nella mappa il ponte inoltra solo le proprie (`contatore-diminuito`, `salto-eccessivo`, `lettura-non-valida`).

- IP, unitId, indirizzi, formato e ordine delle parole del LOGO! **non sono noti**: la configurazione d'esempio non contiene valori reali.
- L'attraversamento dell'accesso riservato della piattaforma da parte di un client senza login non è verificato.
- La lettura coerente del contatore durante il moto dipende dal programma LOGO! (contatore a 32 bit su due registri): va verificata sull'impianto.
