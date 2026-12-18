# Contratto ponte ↔ gestionale: modifiche lato server (valide con il ponte 1.4.6)

`docs/CONTRATTO-PONTE.md` fa parte del pacchetto del ponte (`scripts/package-logo.py`, elenco `FILES`). Cambiarlo vuol dire:
- ZIP, MANIFEST e versione del ponte nuovi;
- un ponte nuovo da installare, con l'OK di Teo.

Le modifiche del gestionale che valgono già con il ponte 1.4.6 installato sono quindi scritte qui. Con il prossimo pacchetto del ponte (1.4.8) vanno riportate in `CONTRATTO-PONTE.md`, e questo file si svuota.

## G1-1 (11/12/2026): 503 invece di 401 se l'archivio non risponde

Vale per `GET` e `POST /api/devices/production`.

| Codice | Significato | Comportamento del ponte 1.4.6 (senza modifiche) |
| --- | --- | --- |
| 401 | Solo credenziale: token mancante, errato o revocato | Ferma gli invii, segnala «token rifiutato», non scarta gli eventi |
| 503 | Archivio (D1) non disponibile mentre il server controlla il token | Come gli altri 5xx: nessun «token rifiutato», riprende da solo quando l'archivio torna (dettagli sotto) |

**Con un 503 il ponte 1.4.6, senza modifiche:**
- ripete la `GET` ogni `intervals.syncMs` (10 s nei modelli);
- manda il heartbeat ogni `intervals.heartbeatMs` (30 s nei modelli), sempre l'ultimo, senza attesa crescente;
- ritenta gli eventi in coda (per esempio una chiusura) con lo stesso `eventId` e l'attesa crescente `retry.baseMs`…`retry.maxMs` (nei modelli da 5 s a 5 minuti; `backoffMs` in `bridge/core/transmitter.mjs`). A ogni tentativo non riuscito scrive un AVVISO «Invio … non confermato (HTTP 503): nuovo tentativo con lo stesso identificativo dopo … s» (`flush`);
- quando l'archivio torna, una chiusura già in coda può aspettare ancora fino a `retry.maxMs` (5 minuti nei modelli): parte solo all'ora del suo prossimo tentativo (`dueEvents`). La riga «Gestionale di nuovo raggiungibile: invio della coda ripreso.» (`bridge/core/service.mjs`, `#sync`) compare alla prima `GET` riuscita, quindi prima dell'invio vero;
- sul PC scrive l'ALLARME «Internet o gestionale non raggiungibile (risposta 503)», e STATO-PONTE dice «Gestionale raggiungibile: no … errore: risposta». La rete funziona: è l'archivio del gestionale che non risponde.

**Prima della pubblicazione di G1-1 (PR 58).** Un errore dell'archivio durante il controllo del token dava 401. Il ponte 1.4.6 si fermava fino al riavvio del servizio (`bridge/core/transmitter.mjs`, `#pauseForAuth`).

**Cosa resta uguale:**
- un token mancante o fuori formato riceve 401 senza leggere l'archivio, anche durante un errore di D1;
- un token ben formato ma sconosciuto o revocato riceve 401 appena l'archivio risponde;
- con un token valido e l'archivio disponibile la risposta è la stessa di prima.

Senza il collegamento all'archivio (`DB` non configurato: un errore di pubblicazione, non un guasto di D1) la risposta è 503 per tutti, anche senza token. Prima di G1-1 era un errore non gestito, mai un 401.

**Prove:**
- `tests/api.test.ts`, «G1-1»: SQLite e D1 locale;
- `tests/bridge-e2e.test.ts`, «G1-1»: trasmettitore vero del ponte 1.4.6 contro le route vere, con 5 minuti di archivio non disponibile su un orologio finto.

## Contratto 1.2 (G1-2, 11/12/2026): stato del ponte, campi facoltativi

È l'unico riferimento anche per il ponte nuovo (G1-4). Scritto prima del codice.

### Regole generali
- **Campo assente = non noto.** Un campo che il ponte non manda non vuol dire «falso» né «zero». Il server non lo scrive nella riga di stato, e la pagina non accende l'avviso che ne dipende.
- **Capability.** La pagina accende un avviso del ponte nuovo solo se il ponte lo dichiara in `capabilities`. Il ponte 1.4.6 non ne dichiara nessuna.
- **Pulizia del server** (come per il blocco `printer`):
  - un valore fuori formato diventa `null`, salvo `closePending` (vedi la sua riga);
  - le stringhe vengono tagliate alla lunghezza massima;
  - le capability fuori elenco vengono scartate;
  - i campi non in elenco vengono ignorati.
- **Corpo** oltre 16.000 byte: 413, come oggi.
- **Formati:**
  - ora = stringa ISO 8601 completa, con data, ora e fuso, e un giorno che esiste (per esempio `2026-12-11T10:19:00.000Z`, come la scrive `toISOString()`, oppure `2026-12-11T11:19:00+01:00`). Solo la data, un'ora senza fuso o una data scritta in altro modo diventano `null`, anche se leggibili;
  - intero = intero sicuro ≥ 0, salvo dove indicato.
- **Dato dal vivo** (`GET /api/workspace/live`): restituisce questi campi senza identificativo né nome del dispositivo.

### Calcolati dal server (anche con il ponte 1.4.6)

Il server li calcola leggendo la riga salvata prima: una lettura D1 in più per heartbeat, nessuna migrazione. Un heartbeat che il server non salva (regola dei 5 s) non cambia niente.

| Campo | Tipo | Significato |
| --- | --- | --- |
| `hookedAt` | ora del server, oppure `null` | Ora del primo heartbeat salvato con l'attuale `session.id`: da quando il ponte è agganciato a quella lavorazione. Arriva con quel heartbeat, quindi fino a un intervallo di heartbeat dopo l'aggancio vero (6 s con la configurazione della linea; il server ne salva al massimo uno ogni 5 s). `null` se `session` è `null`. Riparte quando cambia la lavorazione. Al primo heartbeat dopo la pubblicazione vale l'ora di quel heartbeat, anche se la lavorazione era già agganciata. |
| `cartonsChangedAt` | ora del server | Ora del primo heartbeat salvato con `session.id` o `session.cartons` diversi da quelli salvati prima (anche quando la lavorazione si chiude e `session` diventa `null`). Con la stessa lavorazione e lo stesso numero, o ancora senza lavorazione, resta uguale. Al primo heartbeat dopo la pubblicazione vale l'ora di quel heartbeat. |

Se la riga salvata prima non si legge (testo rovinato), il heartbeat si salva lo stesso e i due campi partono dall'ora di quel heartbeat.

L'avviso «numero fermo» (G1-3) conta dal più tardi fra `hookedAt` e `cartonsChangedAt`.

**Più dispositivi.** Il dato dal vivo mostra la riga del dispositivo con il segnale più recente. Gli avvisi della Linea (G1-3) leggono `hookedAt` e `cartonsChangedAt` come ore della lavorazione aperta solo se `sessionId` è quella lavorazione (riga verde dell'aggancio, numero fermo). Con `sessionId` `null`, `cartonsChangedAt` è l'ora in cui il ponte ha lasciato la lavorazione che seguiva: l'avviso d'aggancio la usa solo se è più recente dell'avvio. Con un `sessionId` diverso non li usa. Gli avvisi valgono per un solo ponte per linea.

### Mandati dal ponte nuovo (dal ponte 1.4.8, G1-4)

| Campo | Tipo e limiti | Significato |
| --- | --- | --- |
| `capabilities` | elenco di stringhe, al massimo 16, senza doppioni. Elenco chiuso: `closePending`, `sensors`, `unattributed`, `total`, `anom`, `lastClose`, `clockSkew`, `bridgeStartedAt` | Cosa sa dire il ponte |
| `closePending` | `null` (nessun CHIUDI in attesa), oppure `{ requestValue: intero, since: ora, sessionId: stringa ≤ 80 o null, sensors: { a: sì/no o null, b: sì/no o null } o null }`. Un valore che non è `null` né un oggetto non viene scritto: vale «non noto», perché `null` direbbe «nessun CHIUDI in attesa» | CHIUDI premuto ma non ancora eseguito. `since` = ora del **primo** CHIUDI. `sessionId` = lavorazione a cui si riferisce. `sensors` = fotocellule A e B coperte o no in quel momento |
| `plc.sensors` | `{ a: { covered: sì/no, since: ora o null }, b: { covered: sì/no, since: ora o null } }` | Stato delle fotocellule A (la prima) e B (la seconda), con l'ora da cui sono in quello stato |
| `plc.total` | intero | TOT assoluto del LOGO!. Solo per diagnosi e collaudo, mai per contare |
| `unattributed` | `{ count: intero, firstAt: ora o null, lastAt: ora o null }` | Cartoni passati senza una lavorazione agganciata: il numero, il primo e l'ultimo |
| `anom` | `{ total: intero, atFollow: intero o null }` | Contatore ANOM del LOGO! (registro 5): ora e all'aggancio. Spento finché manca la chiave in `ponte.local.json` (G1-5, OK di Teo) |
| `lastClose` | `{ sessionId: stringa ≤ 80, anomDelta: intero o null, waitedMs: intero o null }` | Ultima chiusura: ANOM in più durante la lavorazione, attesa del CHIUDI in millisecondi |
| `clockSkewMs` | intero, anche negativo, tra −86 400 000 e 86 400 000. La capability che lo dichiara si chiama `clockSkew` | Scarto misurato dal ponte: ora del PC del ponte − ora del server (dal `serverTime` della GET). Solo per diagnosi: vedi «Orologio» |
| `bridgeStartedAt` | ora | Ora di partenza del processo del ponte (gruppo etichetta) |

Il dato dal vivo restituisce `plc.sensors` e `plc.total` come `sensors` e `total`.

### Orologio: ore del ponte nuovo e durate
L'orologio del PC del reparto è tornato indietro più volte. Un'ora presa così com'è dal PC farebbe cambiare colore agli avvisi a caso. Per questo:
- **Ore in ora del server.** Dal ponte 1.4.8 le ore del contratto 1.2 che il ponte manda sono già in ora del server: ora del PC più lo scarto misurato sul `serverTime` dell'ultima `GET`. Sono `closePending.since`, `plc.sensors.a.since`, `plc.sensors.b.since`, `unattributed.firstAt`, `unattributed.lastAt` e `bridgeStartedAt`. Con il ponte 1.4.6 le etichette non fanno così: `printer.lastSentAt` e `printer.lastJob.at` sono ore del PC (`bridge/core/printer.mjs`); lo scarto che `offer` misura (`skewMs` = `serverTime` − ora del PC) serve solo per confrontare `notAfter` (`serverNow()`).
- **Conta la capability `clockSkew` (G3-1, 11/12/2026).**
  - Un heartbeat che dichiara la capability `clockSkew` manda in ora del server, in quel heartbeat, anche `at`, `printer.lastJob.at`, `printer.lastSentAt`, `printer.queueSuspect.at`, `printer.lateWarning.at` e `bridgeStartedAt`.
  - `clockSkewMs` (ora del ponte − ora del server) resta solo diagnostica: la pagina non lo usa mai per spostare un'ora. La sua sola presenza non basta: conta la capability.
  - Senza la capability (ponte 1.4.6, oppure ponte nuovo prima della sua prima `GET` riuscita) tutte queste ore sono sull'orologio del PC, mai miste. La pagina le porta sull'ora del server con lo scarto dello stesso heartbeat, `lastSeenAt − at`, mai oltre l'ora del server della lettura (`lib/label-line.ts`, `bridgeTimeToServer`). Da G3-1 lo fa per le ore del heartbeat degli invii, `printer.lastJob.at` e `printer.lastSentAt`. L'ora dell'avviso «forse stampata in ritardo» (`printer.lateWarning.at`) la mostra com'è, con i secondi: deve restare uguale da una lettura all'altra per riconoscere un caso nuovo, e lo scarto di ogni heartbeat contiene anche il ritardo della rete. I confronti fra due ore dello stesso heartbeat restano sulle ore com'è.
  - Un ponte che dichiara la capability non manda mai un'ora del PC, nemmeno un'ora salvata prima (da un ponte precedente o prima della prima `GET` riuscita).
  - Le altre ore del contratto (quelle di G1-4) seguono la stessa regola del coordinamento: i dettagli sono nel brief unico del ponte.
- **Durate con un orologio che non torna indietro.** Le durate, per esempio l'attesa del CHIUDI `lastClose.waitedMs` o i sensori liberi e stabili, il ponte le misura con un orologio monotono. Mai con la differenza fra due ore del PC.
- **`clockSkewMs` solo per diagnosi.** Né la pagina né il server lo usano per correggere le ore.
- **Età calcolata dalla pagina.** La pagina calcola «da quanto tempo» sempre come ora del server − ora del campo. L'ora del server è il `serverTime` dell'ultima lettura più il tempo passato da allora. La pagina non usa mai l'orologio dell'iPad o del PC per un'età.

### Annunciati, arrivano dopo (non in G1-2)
- **`stateKey` e «sveglia» (gruppo tempo reale, G2):**
  - `stateKey` nella risposta al heartbeat;
  - il parametro «sveglia» sullo stesso percorso.
  - Si pubblicano solo con il ponte nuovo.
- **Fuori dal contratto 1.2:**
  - `restart {at, clean}`;
  - `labelStop` e `printer.halt`: definiti sotto, in «G4: labelStop e printer.halt» (14/12/2026).

### Con il ponte 1.4.6
Il heartbeat del ponte 1.4.6 dà la stessa riga di stato di prima, più `hookedAt` e `cartonsChangedAt`, senza richieste a Cloudflare in più. Il server da solo non aggiunge avvisi: con G1-3 la pagina Linea li usa per l'aggancio e il numero fermo.

**Prove:** `tests/contratto-ponte-12.test.ts`, tutte sia con SQLite sia con D1 locale:
- heartbeat uguale a quello del ponte 1.4.6: stessa riga di prima più i due campi, dato dal vivo senza campi nuovi e senza identificativo né nome del dispositivo;
- una sola lettura D1 in più per heartbeat;
- `hookedAt` e `cartonsChangedAt`: aggancio, numero fermo, numero cambiato, lavorazione cambiata, heartbeat non salvato entro 5 s, riga salvata prima della pubblicazione, lavorazione chiusa e ancora chiusa, riga salvata illeggibile;
- campi del ponte nuovo: pulizia, valori fuori formato (anche ore senza fuso, solo data o 31 febbraio), capability sconosciute, `closePending: null` e `closePending` fuori formato (non scritto), campi assenti, 413.

## G4: labelStop e printer.halt (14/12/2026, pulsante «Ultima etichetta»)

Scritto prima del codice. Vale solo con un ponte che dichiara la capability `labelStop` (ponte di prova G4-3, mai installato
senza un OK nuovo di Teo). Il ponte 1.4.6 ignora `labelStop` nella `GET` e non manda `printer.halt`: con lui il pulsante non
compare e il server rifiuta l'azione.

**Cosa fa.** «Ultima etichetta» chiede al ponte di mettere in pausa la Zebra dopo l'etichetta in corso (`~PP`), così
l'applicatore non ristampa l'etichetta del prodotto A sui cartoni che vengono dopo. Il ponte la fa ripartire (`~PS`) solo
dopo che l'etichetta del prodotto dopo (B) è uscita dalla coda di Windows. Il gestionale non manda mai byte né comandi:
manda solo la richiesta. I byte `~PP` e `~PS` sono costanti nel ponte (elenco chiuso di 2 comandi).

### Nella GET (`GET /api/devices/production`)

Campo nuovo in cima alla risposta, **fuori** da `activeSession`:

| Campo | Tipo | Significato |
| --- | --- | --- |
| `labelStop` | `null`, oppure `{ id: stringa, sessionId: stringa, at: ora del server, notAfter: ora del server, cancelled: sì/no, next: null oppure { sessionId: stringa, source: 'manual' o 'device' } }` | L'ultimo stop della linea in ordine di tempo (`lineLabelStop` in `lib/domain.ts`), cercato fra TUTTE le lavorazioni da contapezzi della linea, aperte o chiuse. `null` se non c'è o se è più vecchio di 7 giorni |

Regole:
- resta nella `GET` anche dopo CHIUDI (`activeSession` `null`) e anche con la lavorazione dopo (B) già attiva: se CHIUDI e
  «Avvia» di B arrivano fra due letture del ponte (ogni 10 s, con la rete giù anche minuti), lo stop di A non si perde;
- uno stop annullato si restituisce con `cancelled: true` se è l'ultimo: il ponte ne ha bisogno per Annulla. Sulla linea
  c'è al massimo uno stop aperto alla volta (vedi `production.labelLast`), quindi uno stop annullato non nasconde mai uno
  stop più vecchio ancora aperto;
- `id` = `<sessionId>:u<n>`, con un contatore proprio della lavorazione; `notAfter` = `at` + 2 minuti.
- `next` = la prima lavorazione della linea avviata dopo quella dello stop, con il suo conteggio. Serve per le lavorazioni
  manuali, che la `GET` non mette in `activeSession`: con `next.source` `manual` il ponte porta lo stop a `ferma-a-mano`
  (`senza-invio`), senza `~PS`. Una lavorazione dopo da contapezzi il ponte la vede già in `activeSession`: se la sua
  etichetta non ha un invio (`label.job` `null`: stampa automatica spenta o modello non stampabile) lo stop va
  `ferma-a-mano` (`senza-invio`) alla prima lettura.

**Regola «stop di A e lavorazione B attiva nella stessa lettura».** Se nella stessa `GET` il ponte trova uno stop non
annullato e non ancora eseguito di A e `activeSession` è un'altra lavorazione (B):
- etichetta di B non ancora «inviata» e stop non scaduto: mette in coda, in quest'ordine, `~PP`, l'etichetta di B, `~PS`;
- etichetta di B già «inviata»: stato `superata`, nessun comando (questo controllo viene prima di quello della scadenza);
- stop scaduto (e B non ancora inviata): stato `non-eseguita`, nessun comando.

### Nel heartbeat: `printer.halt` e la capability `labelStop`

- `capabilities` accetta in più `labelStop` (elenco chiuso `BRIDGE_CAPABILITIES`, `lib/server/devices.ts`). Il ponte la
  dichiara solo con la chiave `printer.lastLabelStop` accesa, la modalità `automatica` e la coda configurata.
- `printer.halt`: `null` (nessuno stop visto), oppure:

| Campo | Tipo e limiti | Significato |
| --- | --- | --- |
| `stopId` | stringa ≤ 80 | Lo stop a cui si riferisce |
| `sessionId` | stringa ≤ 80 | La lavorazione dello stop (A) |
| `state` | elenco chiuso, vedi la tabella; fuori elenco → `null` | Stato dello stop nel ponte |
| `cause` | elenco chiuso, oppure `null`: `etichetta-non-partita`, `ripresa-non-riuscita` (per `ripresa-mancata`), `senza-invio`, `etichetta-partita` (per `ferma-a-mano`), `ripresa-inviata`, `senza-comando` (per `annullata`); fuori elenco → `null` | Sceglie il testo della pagina. Con `null` la pagina usa il testo prudente, con la condizione sulla spia PAUSE |
| `at` | ora del server | Ultimo cambio di stato |
| `pausedSince` | ora del server, oppure `null` | Ora dell'esito del `~PP` (INVIATA o incerto); `null` negli altri stati, compreso `in-corso` |
| `message` | stringa ≤ 200 | Testo per il registro, non per la pagina |

`at` e `pausedSince` sono in ora del server: ora del PC più lo scarto misurato sul `serverTime` dell'ultima `GET` (regola
«Orologio» sopra), anche senza la capability `clockSkew`.

### Tabella degli stati del ponte

Il «segno di pausa» è la memoria del ponte «la Zebra può essere in pausa per un comando mio». Solo con il segno il ponte
può mandare `~PS`.

| Stato | Cosa vuol dire | Segno di pausa | Linea | Uscita: chi la decide, quando |
|---|---|---|---|---|
| `in-corso` | `~PP` in coda o in invio | messo prima dell'invio | S1 | ponte, all'esito del `~PP`: INVIATA → `in-pausa`; NON RAGGIUNGIBILE o RIFIUTATA → `non-eseguita` (segno cancellato); ESITO INCERTO o chiusura del ponte → `incerta`; annullato prima → `annullata`; B già inviata → `superata` |
| `in-pausa` | `~PP` uscito dalla coda | sì | S2 (lavorazione A), S3 (avvio o B in invio) | ponte: prima «inviata» di un'altra lavorazione + `~PS` INVIATA → `ripresa`; Annulla letto con A ancora attiva + `~PS` INVIATA → `annullata` (Annulla letto per la prima volta con A già chiusa: regola normale, stato finale `ripresa`, `ripresa-mancata` o `ferma-a-mano`); etichetta di B o `~PS` non riusciti → `ripresa-mancata`; lavorazione dopo senza invio → `ferma-a-mano` |
| `incerta` | `~PP` forse arrivato | sì | E1 | come `in-pausa` |
| `non-eseguita` | nessun `~PP` partito (scaduto o non riuscito) | no | E1 | ponte: prima «inviata» di un'altra lavorazione → `ferma-a-mano` (`etichetta-partita`); lavorazione dopo senza invio → `ferma-a-mano` (`senza-invio`); Annulla → `annullata` (`senza-comando`) |
| `ripresa` | `~PS` uscito dalla coda | cancellato | S4 per 3 minuti | finale |
| `annullata` | Annulla eseguito (anche uno stop annullato prima che il ponte lo leggesse: `senza-comando`) | cancellato | testo di Annulla per 3 minuti | finale |
| `ripresa-mancata` | etichetta di B o `~PS` non riusciti (`cause`); `ripresa-non-riuscita` anche per un `~PS` che il ponte non manda perché l'etichetta di A (Annulla) è nella Zebra in pausa con A già chiusa | cancellato | E2 | finale per il ponte; sulla Linea finisce SOLO con «Fatto», anche dopo CHIUDI e sulle lavorazioni successive, al massimo 7 giorni dalla richiesta (dopo, lo stop non conta più) |
| `ferma-a-mano` | la ripresa la fa una persona (`cause`) | cancellato | E3 | come `ripresa-mancata` |
| `superata` | l'etichetta di B era già partita senza che il ponte vedesse lo stop | mai messo | solo storico | finale |

Il ponte non legge la Zebra (`~HS` non si usa): «in pausa» vuol dire solo «il comando di pausa è uscito dalla coda di
Windows». I testi della Linea non dicono di più.

### Azioni del gestionale (`POST /api/workspace`)

- `production.labelLast { sessionId, operator }`: ammessa solo con lavorazione attiva da contapezzi, stampa automatica
  possibile adesso, impostazione `lastLabelButton` accesa, nessuno stop non annullato nella lavorazione, nessuno stop ancora
  aperto sulla linea e capability `labelStop` nell'ultimo heartbeat della linea arrivato al massimo 75 s prima. Per questa
  sola azione la route legge la riga del dispositivo e la passa al dominio (ultimo segnale, capability, `printer.halt`).
  L'ultimo stop della linea è chiuso se: annullato e il heartbeat dice `annullata`; oppure `ripresa` o `superata`; oppure
  `ripresa-mancata` o `ferma-a-mano` con «Fatto». Non va mai in `label.jobs`.
- `production.labelLastCancel { sessionId, operator }`: solo con la stessa lavorazione attiva e uno stop non annullato.
  Con l'IDENT. cambiato dopo lo stop crea, nello stesso commit, un invio normale `ident` (il ponte manda `~PS` solo dopo che
  quell'invio risulta «inviata»). La regola è quella di `labelJobDue`: l'invio si crea quando, tolto lo stop, nessun invio
  vale più, anche con l'IDENT. cambiato e poi rimesso (A → B → A; la Zebra riceve di nuovo l'etichetta di A).
  Se il ponte legge l'Annulla quando la lavorazione dello stop è già chiusa (CHIUDI nello stesso intervallo di lettura o
  rete giù), non manda `~PS` subito: segue la ripresa normale (`ripresa`, `ripresa-mancata`, `ferma-a-mano`), non `annullata`.
- `production.labelLastDone { sessionId, stopId, operator }`: il tocco «Fatto» sotto E2 ed E3. Segna `doneAt`, non manda
  niente alla Zebra; vale anche con la lavorazione chiusa.
- Con uno stop non annullato `labelJobDue` dà `null` (nessun invio vecchio di A dopo lo stop) e `production.ident` salva
  l'IDENT. senza preparare l'invio.

**Limiti di G4-2 (storico).** Il brief chiede anche una riga di storico per `superata` e per ogni rifiuto rilevante.
Non ci sono: il heartbeat del ponte non scrive lo stato operativo (`superata` si vede solo in `printer.halt`), e un rifiuto
di `production.labelLast` (`label-stop-open`, `label-stop-unavailable`, «già richiesta») è un errore che non salva niente,
come ogni altra azione rifiutata. Da decidere con G4-3 e con Teo se servono davvero; il rifiuto resta visibile
all'operatore nel messaggio della pagina.

**Prove:** `tests/label-last.test.ts` (dominio e route), `tests/api.test.ts` (GET con `labelStop`, pulizia di
`printer.halt`), `tests/bridge-e2e.test.ts` (trasmettitore 1.4.6 vero: `labelStop` ignorato, nessun invio in più).
