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
