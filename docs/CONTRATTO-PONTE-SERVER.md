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
- ripete la `GET` a ogni ciclo (`intervals.syncMs`, 10 s nei modelli di configurazione);
- manda il heartbeat ogni `intervals.heartbeatMs` (30 s nei modelli), sempre l'ultimo, senza attesa crescente;
- ritenta gli eventi in coda (per esempio una chiusura) con lo stesso `eventId` e l'attesa crescente `retry.baseMs`…`retry.maxMs` (nei modelli da 5 s a 5 minuti);
- sul PC scrive l'ALLARME «Internet o gestionale non raggiungibile (risposta 503)», e STATO-PONTE dice «Gestionale raggiungibile: no … errore: risposta». La rete funziona: è l'archivio del gestionale che non risponde.

**Prima dell'11/12/2026.** Un errore dell'archivio durante il controllo del token dava 401. Il ponte 1.4.6 si fermava fino al riavvio del servizio (`bridge/core/transmitter.mjs`, `#pauseForAuth`).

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
  - un valore fuori formato diventa `null`;
  - le stringhe vengono tagliate alla lunghezza massima;
  - le capability fuori elenco vengono scartate;
  - i campi non in elenco vengono ignorati.
- **Corpo** oltre 16.000 byte: 413, come oggi.
- **Formati:**
  - ora = stringa ISO di al massimo 40 caratteri, leggibile come data;
  - intero = intero sicuro ≥ 0, salvo dove indicato.
- **Dato dal vivo** (`GET /api/workspace/live`): restituisce questi campi senza identificativo né nome del dispositivo.

### Calcolati dal server (anche con il ponte 1.4.6)

Il server li calcola leggendo la riga salvata prima: una lettura D1 in più per heartbeat, nessuna migrazione. Un heartbeat che il server non salva (regola dei 5 s) non cambia niente.

| Campo | Tipo | Significato |
| --- | --- | --- |
| `hookedAt` | ora del server, oppure `null` | Ora del primo heartbeat salvato con l'attuale `session.id`: da quando il ponte è agganciato a quella lavorazione. `null` se `session` è `null`. Riparte quando cambia la lavorazione. |
| `cartonsChangedAt` | ora del server | Ora del primo heartbeat salvato con `session.id` o `session.cartons` diversi da quelli salvati prima. Con la stessa lavorazione e lo stesso numero resta uguale. Al primo heartbeat dopo la pubblicazione vale l'ora di quel heartbeat. |

L'avviso «numero fermo» (G1-3) conta dal più tardi fra `hookedAt` e `cartonsChangedAt`.

### Mandati dal ponte nuovo (dal ponte 1.4.8, G1-4)

| Campo | Tipo e limiti | Significato |
| --- | --- | --- |
| `capabilities` | elenco di stringhe, al massimo 16, senza doppioni. Elenco chiuso: `closePending`, `sensors`, `unattributed`, `total`, `anom`, `lastClose`, `clockSkew`, `bridgeStartedAt` | Cosa sa dire il ponte |
| `closePending` | `null` (nessun CHIUDI in attesa), oppure `{ requestValue: intero, since: ora, sessionId: stringa ≤ 80 o null, sensors: { a: sì/no o null, b: sì/no o null } o null }` | CHIUDI premuto ma non ancora eseguito. `since` = ora del **primo** CHIUDI. `sessionId` = lavorazione a cui si riferisce. `sensors` = fotocellule A e B coperte o no in quel momento |
| `plc.sensors` | `{ a: { covered: sì/no, since: ora o null }, b: { covered: sì/no, since: ora o null } }` | Stato delle fotocellule A (la prima) e B (la seconda), con l'ora da cui sono in quello stato |
| `plc.total` | intero | TOT assoluto del LOGO!. Solo per diagnosi e collaudo, mai per contare |
| `unattributed` | `{ count: intero, firstAt: ora o null, lastAt: ora o null }` | Cartoni passati senza una lavorazione agganciata: il numero, il primo e l'ultimo |
| `anom` | `{ total: intero, atFollow: intero o null }` | Contatore ANOM del LOGO! (registro 5): ora e all'aggancio. Spento finché manca la chiave in `ponte.local.json` (G1-5, OK di Teo) |
| `lastClose` | `{ sessionId: stringa ≤ 80, anomDelta: intero o null, waitedMs: intero o null }` | Ultima chiusura: ANOM in più durante la lavorazione, attesa del CHIUDI in millisecondi |
| `clockSkewMs` | intero, anche negativo, tra −86 400 000 e 86 400 000 | Scarto misurato dal ponte: ora del ponte − ora del server (dal `serverTime` della GET) |
| `bridgeStartedAt` | ora | Ora di partenza del processo del ponte (gruppo etichetta) |

Il dato dal vivo restituisce `plc.sensors` e `plc.total` come `sensors` e `total`.

### Annunciati, arrivano dopo (non in G1-2)
- **`stateKey` e «sveglia» (gruppo tempo reale, G2):**
  - `stateKey` nella risposta al heartbeat;
  - il parametro «sveglia» sullo stesso percorso.
  - Si pubblicano solo con il ponte nuovo.
- **Fuori dal contratto 1.2:**
  - `restart {at, clean}`;
  - `labelStop` e `printer.halt` (aspettano Teo).

### Con il ponte 1.4.6
Il heartbeat del ponte 1.4.6 dà la stessa riga di stato di prima, più `hookedAt` e `cartonsChangedAt`. Nessun avviso nuovo e nessuna richiesta a Cloudflare in più.

**Prove:** `tests/contratto-ponte-12.test.ts` (SQLite e D1 locale):
- heartbeat uguale a quello del ponte 1.4.6: stessa riga di prima più i due campi, dato dal vivo senza campi nuovi e senza identificativo né nome del dispositivo;
- una sola lettura D1 in più per heartbeat;
- `hookedAt` e `cartonsChangedAt`: aggancio, numero fermo, numero cambiato, lavorazione cambiata, heartbeat non salvato entro 5 s, riga salvata prima della pubblicazione;
- campi del ponte nuovo: pulizia, valori fuori formato, capability sconosciute, `closePending: null`, campi assenti, 413.
