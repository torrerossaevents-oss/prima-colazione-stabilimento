# Verifica della prima versione

Questo documento descrive le prove richieste. Una riga non costituisce un esito positivo: l'esito va registrato dopo l'esecuzione sulla versione effettivamente consegnata. Il collaudo del sito e quello dell'impianto sono distinti.

## Controlli software

```sh
npm test
npm run check
npm run build
```

Usare dati fittizi in un database locale dedicato. Non popolare il database operativo con esempi per rendere la schermata più piena. I test del dominio devono esercitare regole e casi limite, non soltanto ripetere il codice dell'interfaccia.

L'inizializzazione locale con `npm run setup` è stata verificata con compilazione e applicazione delle migrazioni `0000_thankful_microchip.sql` e `0001_omniscient_spirit.sql` nell'anteprima di sviluppo. Questo esito riguarda l'ambiente locale, non il database pubblicato né l'impianto.

| Prova | Risultato atteso |
| --- | --- |
| Codice articolo già presente | Rifiuto comprensibile, nessun doppione |
| Quantità negativa, vuota o non valida | Nessuna modifica salvata |
| Presenti 150, bloccati 2, ordine 30 | Presenti 150, prenotati 30, disponibili 118 |
| Preparazione dell'ordine | Fisico invariato |
| Partenza di 20 su 30 | Presenti 130, residuo 10, disponibili 118 |
| Annullamento del residuo 10 | Presenti 130, prenotati 0, disponibili 128 |
| Associazione fattura della partenza | Nessuna variazione di giacenza |
| Ordine oltre il disponibile (passo 2, Teo 02/12/2026) | Salvato: il disponibile prenotato, il resto «da produrre» senza lotto e non prenotato; scelta «Parte subito» / «Aspetta tutto» obbligatoria |
| Lavorazione chiusa con un ordine in attesa | Cartoni assegnati da soli all'ordine (data consigliata più vicina prima), nello stesso evento; mai a un ordine pronto |
| Blocco o scarto di merce prenotata | Torna «da produrre» nell'ordine (data più lontana prima); con un ordine pronto: rifiuto con «registra prima la partenza oppure Annulla pronto»; per il **blocco** (lotto non conforme) dal 15/12/2026 il rifiuto dice «non farlo partire. Apri l’ordine, «Annulla pronto», poi blocca il lotto» (`tests/orders-da-produrre.test.ts`, «variante 2»). Dal 15/12/2026 (decisione di Teo) nella finestra del blocco compaiono gli ordini pronti con il lotto e il pulsante «Annulla pronto e blocca»: toglie il pronto a quegli ordini (stesso storico di «Annulla pronto») e blocca, tutto o niente; con un documento già emesso in TeamSystem niente pulsante e il messaggio dice di correggere prima in TeamSystem (`tests/block-ready.test.ts`, casi 1-13 e prova a caso). Il pulsante compare solo se la quantità scritta supera quella che il blocco normale accetta senza toccare gli ordini pronti; fino a lì il blocco normale basta e il server rifiuta «Annulla pronto e blocca» («Non serve annullare il pronto»). Dopo, il messaggio a video dice quali ordini hanno preso subito altri lotti, da ristampare sul foglio del magazzino (`tests/block-ready.test.ts`, casi 14-16). |
| Spostamento di merce prenotata fra aree | La prenotazione va con la merce, allo stesso ordine; nessun altro ordine la prende; con un ordine pronto: rifiuto |
| Prenotazione di lotto scaduto o bloccato | Rifiuto |
| Trasferimento fra aree | Totale stabilimento invariato |
| Rettifica sotto il bloccato | Rifiuto |
| Rettifica sotto il prenotato (trovati meno) | I mancanti tornano «da produrre»; con un ordine pronto: rifiuto |
| Rettifica senza motivo/responsabile | Rifiuto |
| Codice produzione sconosciuto | Avvio impedito |
| Avvio con una lavorazione già attiva | Nessuna seconda sessione |
| Articolo A 200, chiusura; B 150, chiusura | Due sessioni distinte, totale 350, B ripartito da zero |
| Chiusura di una lavorazione | Storico conservato; cartoni buoni (letti − scarti) caricati nel lotto AAMMGG con movimento esplicito; nessun doppio carico se la chiusura arriva due volte |
| Ripetizione dello stesso identificativo richiesta | Nessun movimento duplicato |
| Due modifiche dalla stessa versione | Una riesce; l'altra riceve un conflitto e deve ricaricare |
| Reinvio di una vecchia richiesta già riuscita | La ricevuta persistente impedisce il doppione anche dopo altre operazioni |
| Superamento del limite di archivio di 2 MB | Salvataggio rifiutato con messaggio, nessuna perdita dello stato precedente |
| Modifica confezionamento dopo una lavorazione | Storico conserva il confezionamento originale |
| Avvio prima e chiusura dopo mezzanotte | Giorno della lavorazione ricavato dall'avvio in Europe/Rome |

## Prove nell'interfaccia

- Aprire la panoramica con archivio vuoto: nessun dato fittizio, indicazioni pratiche per iniziare.
- Creare articolo e lotto; ritrovarli con ricerca e filtri, quindi aggiornare la pagina.
- Eseguire prenotazione, preparazione, partenza parziale e annullamento residuo controllando i saldi.
- Eseguire due lavorazioni con articoli diversi e verificare chiusura, nuovo parziale e storico.
- Interrompere la connessione durante un invio: nessuna falsa conferma, dati del modulo mantenuti.
- Provare tastiera, dimensioni tablet e schermo piccolo; controllare etichette, focus e leggibilità.
- Verificare esportazioni e unità: le quantità devono poter essere interpretate senza indovinare il confezionamento.
- Provare un browser senza supporto alla lettura da fotocamera: l'inserimento del codice resta utilizzabile.
- Verificare che una richiesta non autenticata non acceda all'API pubblicata e che il database rimanga riservato.

### Carichi (11/12/2026)

Prove a mano prima dell'uso vero, con dati «PROVA» (automatiche: `tests/loads-view.test.ts`, `tests/ui/carichi-schermata.mjs`).

- Pedane: 150 cartoni di un articolo da 54 danno «3 pedane: 2 intere + 1 da 42» a video, sulla scheda di carico e sui cartelli; configuratore con una pedana mista scritta per codice, capienza superata, base EPAL e cartoni mancanti.
- Calendario e «Sposta consegna»: l'ordine cambia giorno anche in «Carichi».
- Flusso TeamSystem: senza documento emesso la merce non parte; file D/F senza numero; ritorno dei documenti emessi abbinato all'ordine; pronto cambiato dopo il DDT bloccato («Da rifare in TeamSystem»).
- Doppione del numero di documento bloccato, anche se l'ordine con quel numero è archiviato.
- ATP scaduto: il mezzo lo dice nella testa e in «Da controllare prima del carico».
- EPAL una volta per documento.
- Lotto preso diverso prima e dopo la partenza. Con il foglio confermato (codice del foglio o differenze dalle righe; le pedane da sole no, `tests/revisione-reparto-g2.test.ts`) il lotto si cambia con «Correggi la conferma»; dopo la partenza cambiano anche le pedane (versione «proposta in automatico») e nasce la voce «Lotto partito diverso…» per TeamSystem (`tests/pallets-follow-lot.test.ts`).
- Richiamo di un lotto con l'archivio in meno di 5 minuti, dal tasto fisso «Cerca il lotto» in alto a destra (pedane P8; con le pedane accese anche C14: caso 32 in meno di 2 minuti, `tests/ui/cerca-lotto.mjs`).
- Stampa in bianco e nero con il righello sulla stampante dell'ufficio.
- Chiusura dal ponte con i dati nuovi, oltre i limiti e oltre la soglia della valvola (200).
- Spazio dei dati e valvola al salvataggio dell'ufficio.
- Nessuna richiesta periodica: con «Carichi» aperto e fermo per un minuto passano solo le riletture che c'erano già.
- Piano in bozza: spostare due fermate e un cliente su un altro mezzo, salvare una volta; da un secondo computer salvare prima e controllare l'avviso, poi «Ricarica il piano».

## Prima dell'uso operativo

Concordare catalogo, unità, confezionamenti, nomi delle aree e inventario iniziale reale. Verificare le procedure di correzione e le responsabilità effettive. Per aggiungere operatori, implementare e provare accessi/ruoli distinti prima di dichiararli disponibili.

## Collaudo hardware separato

Resta da eseguire con tecnico e linea reale: sequenza fotocellule, velocità massima, distanza cartoni, soste, arretramenti, sensori occupati durante chiusura, disconnessione LAN/Internet, riavvio PLC/PC, salvataggio locale incerto, recupero della coda, contatore cumulativo e doppie pressioni.

Dal 14/11/2026 il carico alla chiusura è attivo per decisione di Teo (disattivabile in Configurazione). Prima di affidarsi al conteggio delle fotocellule serve comunque un collaudo positivo e documentato sulla linea: almeno 100 cartoni contati anche a mano, con eventuali differenze corrette dall'amministrazione con causale.

## Verifica della consegna iniziale — 7 novembre 2026

- `npm test`: 19 prove superate, incluse concorrenza, autenticazione API, controllo origine, rollback atomico e deduplica dopo 205 altre operazioni.
- `npm run check`: TypeScript senza errori.
- Compilazione e inizializzazione locale: riuscite; entrambe le migrazioni applicate.
- Browser desktop, archivio locale di prova: creato articolo, caricate 150 confezioni, prenotate 30. Verificati 150 presenti / 30 prenotati / 120 disponibili.
- Browser desktop: avviata lavorazione da codice noto, aggiunti 200 cartoni, chiusa e salvata. Dopo ricarica, postazione libera e lavorazione conservata nello storico con 200 cartoni / 2.400 unità.
- Dati di collaudo soltanto nell'archivio locale ignorato da Git. L'archivio pubblicato parte vuoto.
- Fotocamera su dispositivo reale, smartphone/tablet fisici, hardware e collegamenti esterni non collaudati. La fotocamera dipende dal supporto `BarcodeDetector`; è disponibile l'inserimento con lettore o tastiera.
- Browser desktop: partenza parziale di 20 su 30 prenotati, con riferimento DDT. Risultato verificato: 130 presenti, 10 prenotati, 120 disponibili.
- Il browser conserva la richiesta in attesa in sessionStorage, con versione originale e ID, fino all'esito; un'altra operazione non può sostituirla. Dopo ricarica propone il recupero della stessa richiesta. sessionStorage è soltanto un registro temporaneo di recupero; i dati autorevoli sono nel database.

## Verifica del 13 novembre 2026 — branch `claude/ottimizzazione-stabilimento-20261113`

Ambiente: container Linux 6.18, Node 22.23.4 e Node 22.13.0 (minimo dichiarato), npm 10.9.9, Chromium headless di Playwright. Solo dati fittizi in database di prova. Commit esatti nella PR.

| Controllo | Esito |
| --- | --- |
| `npm test` (dominio, catalogo, API su SQLite **e** runtime D1 locale Miniflare, ponte ↔ API) | 91/91 superati (anche con Node 22.13.0); prima 42/42 |
| `npm run check` | nessun errore |
| `npm run build` | riuscita |
| `npm run test:bridge` | 63/63 superati (anche con Node 22.13.0); prima 18/18 |
| `npm run bridge:simulate` | «SIMULAZIONE SUPERATA: 12 verifiche», A 200 + B 150 = 350 |
| Pacchetto ponte estratto in una cartella con spazi nel percorso | 61/61 test e simulazione superati |
| `npm run setup` (migrazioni 0000–0002 su D1 locale) | riuscito |
| `npm run lint` | 3 errori residui (prima 10), tutti in effetti React preesistenti; non bloccante, escluso dalla CI |
| `tests/ui/smoke.mjs` nel browser, archivio locale vuoto | superato (13 passaggi, dettaglio sotto) |
| GitHub Actions sulla PR | verde (Node 22.13.0) |
| Revisioni indipendenti di correttezza e sicurezza | eseguite; rilievi e correzioni in `STATO.md` |
| Backup scaricato dall'anteprima → `scripts/verify-backup.ts` | «RIPRISTINO VERIFICATO»; file alterato rifiutato |
| `.cmd` su Windows | **non eseguiti** (nessun Windows disponibile) |
| Impianto, LOGO!, fotocamera su dispositivi reali, stampanti | **non eseguiti** |

Scenari dell'incarico coperti da test automatici: 1 (00123 export/reimport, prezzi vuoti ≠ 0, nessuna giacenza), 2 (ricerca per lotto; codice sconosciuto e non finito con messaggi distinti), 3 (import atomico, duplicati nel file e nel catalogo), 4 (150/2/30 → 118; partenza 20 → 130 e residuo 10; annullamento → 128; fattura senza scarico; anche nel browser), 5 (scaduti/bloccati, sopra disponibile, trasferimenti, rettifiche, anche via API), 6 (due client dalla stessa versione, doppio clic, risposta persa dopo commit, vecchia richiesta dopo 205 operazioni), 7 (A 200 + B 150, riepilogo 350, codice sconosciuto, seconda sessione), 8 (mezzanotte e cambio ora Europe/Rome), 9 (ponte: in simulazione e con test), 13 (telefono 390 px, tablet 820 px, desktop 1.440 px; fotocamera non supportata; dati del modulo conservati dopo errore di validazione e di rete), 14 (stato oltre 2 MB rifiutato senza modifiche; migrazione di 3.000 voci storiche; backup → ripristino → stessa impronta; misure in `ARCHITETTURA-ARCHIVIO.md`), 15 (clone nuovo: `npm ci`, `setup`, test, build). Non eseguibili qui: 10 (hardware), 11 (carico automatico non abilitato), 12 (etichette non implementate).

Percorso nel browser (`tests/ui/smoke.mjs`): creazione 00123 e ricerca progressiva per codice e descrizione; entrata 150 e blocco 2; ordine 30, pronto, partenza parziale rifiutata senza motivo con dati del modulo conservati, poi accettata con motivo; annullamento del residuo e fattura successiva → presenti 130, disponibili 128; rete interrotta durante una rettifica → «Da verificare», modulo conservato, ripetizione con lo stesso identificativo salvata una volta; risposta 200 in HTML (accesso scaduto) → mai «Salvato», poi «Scarta» annulla l’identificativo sul server; risposta persa dopo il salvataggio → dopo ricarica la ricevuta del server conferma «già salvata», nessun doppione; scarto dalla merce bloccata; fotocamera non supportata con messaggio e inserimento da tastiera disponibile; lavorazione 200 cartoni chiusa con riepilogo giornaliero e nessun carico di magazzino; ricerca nello storico; Configurazione con backup e dispositivi; su tre larghezze nessuno scorrimento orizzontale della pagina, tutti i testi su superfici chiare in `#000` peso 400 (bianco 400 sulle superfici scure), nessun pulsante sotto 34 px.

Limiti di questa verifica: il ponte è provato contro simulatori e contro le API in un processo locale, non attraverso l'accesso della piattaforma pubblicata; i tempi sono misurati in Node, non nel Worker ospitato; la pubblicazione Sites non è stata eseguita.

### Rinnovo grafico (13/11/2026, pomeriggio)

| Controllo | Esito |
| --- | --- |
| `npm test` / `npm run check` / `npm run build` / `npm run test:bridge` | 91/91, nessun errore, riuscita, 63/63 |
| `tests/ui/smoke.mjs` (archivio locale vuoto) | superato, 14 passaggi, compresa la ricerca globale Ctrl K |
| Regola tipografica, scorrimento orizzontale, altezza minima dei pulsanti (34 px) su 390 / 820 / 1.440 px, tutte le viste | nessuna violazione (prima del ritocco: punto del marchio colorato su fondo scuro e alcune linguette da 30–32 px, corretti) |
| Tastiera | ordine di tabulazione logico, focus visibile su tutti i primi 30 elementi, «/» e Ctrl K aprono la ricerca, Esc chiude ricerca e pannello, focus all'interno del pannello aperto |
| `web-design-guidelines` (regole Vercel) | corretti: focus tolto ai campi senza alternativa, avviso all'uscita con modulo aperto, `theme-color`, `autocomplete="off"` sui moduli operativi |
| Analisi axe-core | **non eseguita**: il download dello script da CDN non è stato autorizzato in questa sessione |
| `npm run lint` | 3 errori preesistenti invariati |

### Magazzino, scheda prodotto e produzione del giorno (13/11/2026, sera)

| Controllo | Esito |
| --- | --- |
| `npm test` | 92/92 (nuovo test: flusso del giorno, articolo ripetuto, totali, esclusione del giorno precedente) |
| `npm run check`, `npm run build`, `npm run test:bridge` | nessun errore, riuscita, 63/63 |
| `tests/ui/overlap.mjs` (390/820/1.024/1.280/1.440 px, tutte le viste e il pannello di modifica) | prima 41 casi (colonna fissa del catalogo sopra prezzi e disponibilità, ricerca in testata); dopo nessuna scritta sovrapposta o tagliata |
| `tests/ui/smoke.mjs` | superato, verifica anche la scheda «Produzione del giorno» |
| `npm run lint` | 3 errori preesistenti invariati |
