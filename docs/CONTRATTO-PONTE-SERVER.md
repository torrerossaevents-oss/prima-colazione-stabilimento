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

## G3-3 (15/12/2026): «Rimanda etichetta», un invio nuovo con `kind: 'rimanda'`

«Rimanda etichetta» (approvato da Teo l'11/12/2026, si pubblica spento) non cambia il contratto del ponte. Il gestionale crea un invio nuovo: `id` nuovo, `at` e `notAfter` da adesso (10 minuti), lotto, scadenza e IDENT. fissati nella lavorazione. Nella GET `label.job` diventa quell'invio.

**Il ponte 1.4.6, senza modifiche:**
- prende solo `label.job`;
- lo stampa una volta per `id`, fino a `notAfter`;
- non legge `kind` (`bridge/core/printer.mjs`, `offer()`).

Il valore nuovo `'rimanda'` si aggiunge a `'avvio'` e `'ident'` solo per il gestionale e per lo storico. La pagina Linea offre il pulsante solo quando `printer.lastJob` del heartbeat riporta un esito per proprio quell'`id` (mai un rifiuto che il ponte riprova): il ponte 1.4.6 non dice nello stato se sta mandando, e un invio partito poco prima di `notAfter` può durare oltre un minuto. Un invio scaduto si rimanda dopo che il ponte ha registrato «scaduta», cosa che fa alla prima lettura dopo `notAfter` se non lo sta mandando. Il contratto del pacchetto (`docs/CONTRATTO-PONTE.md`) si aggiorna con il ponte nuovo; questo file non è nel pacchetto.

**Prove:**
- `tests/bridge-e2e.test.ts`: gestionale vero, GET del ponte e `LabelPrinter` del ponte 1.4.6 con la stampante finta. L'invio rimandato esce una volta, uguale all'ultimo; letto di nuovo non ristampa.
- `tests/label-resend.test.ts`.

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

Il server li calcola leggendo la riga salvata prima: una lettura D1 in più per heartbeat, nessuna migrazione. Un heartbeat che il server non salva (regola qui sotto) non cambia niente.

**Quando un heartbeat si salva (A2, 17/12/2026).** Al massimo uno ogni 5 s per dispositivo; se `session.id` o `session.cartons` sono diversi da quelli della riga salvata, già dopo 1 s. È la stessa scrittura condizionata di prima (cambia solo l'ora minima), senza letture in più. Un heartbeat con un cambio non salvato perché arrivato entro 1 s non va perso: il successivo è ancora diverso dalla riga salvata e si salva dopo 1 s. Gli intervalli sono anche nella lettura (`GET`) e nella risposta al heartbeat: `heartbeatGapMs: { changed: 1000, same: 5000 }`; il ponte 1.4.6 li ignora. Li usa lo strumento degli intervalli del ponte (`IMPOSTA-INTERVALLI.cmd`, punto B, PR in bozza con il pacchetto 1.4.8) per sapere se un `heartbeatMs` sotto 5000 ha senso. Due frasi dei documenti nel pacchetto del ponte restano vecchie fino al prossimo pacchetto (la PR dello strumento le aggiorna): in `docs/CONTRATTO-PONTE.md` «`intervals.heartbeatMs` = 6000 (non 5000: il server conserva al massimo un heartbeat ogni 5 secondi)» (con A2 un heartbeat con un cambio si salva dopo 1 s; 6000 resta il valore della linea finché non si cambia con Teo) e in `docs/ETICHETTE-ZEBRA.md` «Il riquadro sulla Linea si aggiorna ogni 3 s» (con il ponte agganciato ogni 2 s, A1).

| Campo | Tipo | Significato |
| --- | --- | --- |
| `hookedAt` | ora del server, oppure `null` | Ora del primo heartbeat salvato con l'attuale `session.id`: da quando il ponte è agganciato a quella lavorazione. Arriva con quel heartbeat, quindi fino a un intervallo di heartbeat dopo l'aggancio vero (6 s con la configurazione della linea; il server ne salva al massimo uno ogni 5 s, o dopo 1 s con un cambio di lavorazione o cartoni, A2). `null` se `session` è `null`. Riparte quando cambia la lavorazione. Al primo heartbeat dopo la pubblicazione vale l'ora di quel heartbeat, anche se la lavorazione era già agganciata. |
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
- **«Sveglia» (gruppo tempo reale, G2):** il parametro «sveglia» sullo stesso percorso; si pubblica solo con il ponte nuovo.
- **Fuori dal contratto 1.2:**
  - `restart {at, clean}`;
  - `labelStop` e `printer.halt` (aspettano Teo).

### `stateKey` nella risposta al heartbeat (A3, 17/12/2026, già valido con il ponte 1.4.6)
La risposta al heartbeat (`{ ok: true, status, stateKey, heartbeatGapMs }`) porta `stateKey`: un testo che cambia a ogni salvataggio dell'archivio (versione e ora dell'ultimo salvataggio), quindi all'Avvia, al cambio di IDENT., alla chiusura e a ogni cambio di Configurazione. Si confronta solo uguale o diverso. Si legge con una riga senza payload (la stessa di `/api/workspace/live`), insieme al salvataggio del heartbeat; se non si legge vale `null` e il heartbeat si salva lo stesso. Il ponte 1.4.6 legge solo `ok` (`classifyResponse`) e la ignora; il ponte nuovo potrà rileggere la lavorazione attiva solo quando cambia, più una lettura di sicurezza ogni 60 s (C2). Tutto quello che la `GET` restituisce, compreso l'invio dell'etichetta da stampare (`labelJobDue`), dipende solo dall'archivio: un cambio della `GET` cambia sempre anche `stateKey`.

### Con il ponte 1.4.6
Il heartbeat del ponte 1.4.6 dà la stessa riga di stato di prima, più `hookedAt` e `cartonsChangedAt`, senza richieste a Cloudflare in più. Il server da solo non aggiunge avvisi: con G1-3 la pagina Linea li usa per l'aggancio e il numero fermo.

**Prove:** `tests/contratto-ponte-12.test.ts`, tutte sia con SQLite sia con D1 locale:
- heartbeat uguale a quello del ponte 1.4.6: stessa riga di prima più i due campi, dato dal vivo senza campi nuovi e senza identificativo né nome del dispositivo;
- una lettura D1 in più per heartbeat (la riga salvata prima), più la riga della versione senza payload per `stateKey`;
- `hookedAt` e `cartonsChangedAt`: aggancio, numero fermo, numero cambiato, lavorazione cambiata, heartbeat non salvato entro 1 s, riga salvata prima della pubblicazione, lavorazione chiusa e ancora chiusa, riga salvata illeggibile;
- `tests/heartbeat-veloce.test.ts` (A2 e A3): cambiato dopo 1,5 s salvato, uguale dopo 2 s no, uguale dopo 5 s sì, cambiato dopo 0,5 s no e salvato al successivo dopo 1 s, lavorazione cambiata o chiusa; `stateKey` presente anche ad archivio vuoto, uguale senza salvataggi, diversa dopo l'Avvia e dopo il cambio di IDENT., `null` con la versione non leggibile (heartbeat salvato), `heartbeatGapMs` nella risposta e nella `GET`, il ponte 1.4.6 conferma il heartbeat;
- campi del ponte nuovo: pulizia, valori fuori formato (anche ore senza fuso, solo data o 31 febbraio), capability sconosciute, `closePending: null` e `closePending` fuori formato (non scritto), campi assenti, 413.
