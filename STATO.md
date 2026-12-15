# Stato di avanzamento

Ultimo aggiornamento: 14 dicembre 2026 (scheda per TeamSystem e sei passi dell'ordine nel ramo `ufficio/scheda-teamsystem`, sopra i carichi; non pubblicato). Prima: 13 dicembre 2026 (carichi: gruppo «Carichi» nel ramo `ufficio/carichi-pedane-ddt`, collaudo giro 4, ricontrollo, giri 6 e 7 corretti: piano dopo un conflitto, testi allineati ai resi; non pubblicato; ponte 1.4.6, gestionale dal main 3b221e3 o successivo; prova finale E5: parte 1 fatta il 30/11/2026, passo 9 a Zebra accesa fallito; il resto con la 1.4.8, data da decidere con Teo). Prima stesura: 13 novembre 2026 · branch `claude/ottimizzazione-stabilimento-20261113` · base `main` 31ecaf5.
Riprendere da «Prossimo passo». Documento operativo: decisioni, comandi, risultati, problemi aperti.

## Baseline registrata prima delle modifiche (31ecaf5, Linux, Node 22.23.4, npm 10.9.9)

| Comando | Esito |
| --- | --- |
| `npm ci` | riuscito, 22 s |
| `npm test` | 42/42 superati |
| `npm run check` | nessun errore |
| `npm run build` | riuscita |
| `npm run test:bridge` | 18/18 superati |
| `npm run bridge:simulate` | riuscita |
| `npm run lint` | **10 errori, 7 avvisi** (non era nel controllo di consegna) |

## Audit iniziale

| # | Problema | File | Conseguenza | Priorità | Stato |
| --- | --- | --- | --- | --- | --- |
| 1 | Tutto lo storico nella riga JSON unica; limite 2 MB raggiunto in ~3 mesi con ritmo sintetico | `app/api/workspace/route.ts`, `db/schema.ts` | blocco dei salvataggi | Alta | Risolto: archivio indicizzato, vedi `docs/ARCHITETTURA-ARCHIVIO.md` |
| 2 | Validazione O(lotti × ordini): 460 ms a un anno sintetico | `lib/domain.ts` `validateState` | lentezza crescente, rischio limiti CPU del Worker | Alta | Risolto: indice prenotazioni, 37 ms → 17,5 ms con archivio |
| 3 | `fetch` senza timeout | `components/stabilimento-app.tsx` | pulsanti bloccati su rete appesa | Alta | Risolto: 15–20 s, stato «da verificare» |
| 4 | Richiesta incerta solo in `sessionStorage` | idem | chiudendo la scheda si perde il promemoria → rischio di doppione inserendo di nuovo | Alta | Risolto: `localStorage` + verifica della ricevuta sul server |
| 5 | Scadenze a 7 giorni con UTC e 24 h | idem | errori a mezzanotte e al cambio ora | Media | Risolto: `expiringLots` su giorni Europe/Rome, giorno ricalcolato ogni minuto |
| 6 | Nessun aggiornamento al ritorno sulla scheda | idem | dati vecchi dopo ore | Media | Risolto: `visibilitychange` e `online` |
| 7 | Totali ricalcolati per ogni riga | idem, `catalog-panel.tsx` | rallentamento con molti lotti | Media | Risolto in `stabilimento-app` (`stockIndex`); `catalog-panel` invariato |
| 8 | Scarti, resi, consumi interni assenti | `lib/domain.ts` | correzioni fatte con rettifiche generiche | Media | Risolto: movimenti espliciti con traccia |
| 9 | Consegna parziale senza motivo | idem | differenze non spiegate | Bassa | Risolto: motivo obbligatorio lato server |
| 10 | Nessun backup verificabile | — | export scambiato per backup | Alta | Risolto: backup completo + ripristino verificato |
| 11 | Ponte senza servizio, trasmettitore, endpoint | `bridge/`, API | conteggio automatico impossibile | Alta | Implementato e provato in simulazione; impianto non collaudato |
| 12 | Test API solo su adattatore SQLite | `tests/` | transazioni D1 non provate | Media | Risolto: stessi test su Miniflare D1 |
| 13 | Export CSV catalogo assente, decimali ambigui accettati, CSV ANSI corrotti | `lib/catalog-io.ts` | perdita di dati in import/export | Media | Risolto |
| 14 | Colonne Tipologia/Scorta assenti sovrascrivono valori in «aggiorna» | `lib/catalog-io.ts`, `lib/domain.ts` | modifiche silenziose | Media | Risolto |
| 15 | Lint con 10 errori | vari | — | Bassa | 3 errori residui (modelli preesistenti negli effetti React) |

## Classificazione delle funzioni

| Stato | Funzioni |
| --- | --- |
| Operativo verificato (test + browser locale) | catalogo con ricerca/modifica/import/export; lotti, blocchi, trasferimenti, rettifiche, scarti, consumi, resi; ordini con preparazione, partenza parziale, annullamento, documento successivo; produzione manuale con riepilogo giornaliero; storico paginato; archivio; backup e ripristino in archivio vuoto; recupero richieste incerte |
| Implementato da verificare | migrazione 0002 sul database pubblicato; endpoint dispositivi attraverso l'accesso della piattaforma; tempi CPU nel Worker ospitato; `.cmd` su Windows; fotocamera su dispositivi reali |
| Simulato | ponte LOGO! (sensori, contatore, chiusura, coda, trasmissione), scenario A 200 + B 150 |
| Scritto, da caricare e collaudare | programma LOGO! conta-cartoni per il LOGO! 24CE 8.4 (`docs/PROGRAMMA-LOGO-24CE.md`); ponte con lettura delle fotocellule I3/I4 (funzione 02) e `PROVA-INGRESSI.cmd` |
| Non implementato | TeamSystem; stampa fisica delle etichette (c'è l'anteprima) |
| Bloccato da hardware/accessi | collaudo linea (dati LOGO!, PC, rete); etichettatrici (modelli/driver) |

## Decisioni

- Stack invariato. Archivio e storico in tabelle D1 indicizzate nella stessa transazione dello stato (`docs/ARCHITETTURA-ARCHIVIO.md`).
- Chiusura dal ponte = operazione di dominio dedicata (`production.deviceClose`) consentita solo con credenziale di dispositivo; deduplica sulle ricevute permanenti esistenti.
- Lavorazioni «da fotocellule» scelte all'avvio: niente conteggi manuali sulla stessa lavorazione; chiusura manuale solo con motivo, segnalata.
- Carico alla chiusura: quantità buona = letti − scarti (regola del 14/11/2026), disattivabile; correzioni dell'amministrazione con causale.
- KG: il dominio resta a quantità intere. Non introdotte frazioni senza un esempio reale (vedi domande).
- `allowImportingTsExtensions` in `tsconfig.json`: i moduli server sono eseguibili e testabili direttamente da Node.

## Comandi per riprendere

```sh
npm ci
npm run setup
npm test            # dominio, catalogo, API su SQLite e D1 locale, ponte↔API
npm run check
npm run build
npm run test:bridge
npm run bridge:simulate
node --experimental-strip-types scripts/bench-workspace.ts
npm run dev   # poi, in un altro terminale, con archivio locale vuoto:
node tests/ui/smoke.mjs http://localhost:5173
```

## Risultati del 13/11/2026 (Linux, Node 22.23.4, commit indicati in PR)

Vedi `docs/COLLAUDO.md` → «Verifica del 13 novembre 2026».

## Domande aperte (una volta sola, ciascuna legata a un'attività)

1. **LOGO!** (collaudo ponte): modello/codice e firmware, versione Soft Comfort, mappa registri (contatore, richieste di chiusura, riscontro), ritenzione allo spegnimento, IP/unitId, sensori e loro distanza, pulsante.
2. **PC di linea** (installazione servizio): sistema operativo, può restare acceso, utente Windows, percorso di installazione.
3. **Quantità buona**: concordata il 14/11/2026 (letti − scarti). Resta da collaudare il conteggio delle fotocellule sulla linea.
4. **KG** (precisione): un esempio reale di articolo a peso con le quantità usate in ricezione e consegna.
5. **Etichette** (stampa): modelli delle due stampanti, collegamento, driver/linguaggio (ZPL, EPL, …), file dei modelli attuali.
6. **TeamSystem** (documenti): versione, formati esportabili, un documento d'esempio senza dati non necessari.
7. **Utenti e ruoli** (accessi): quante persone per amministrazione/produzione/magazzino e se la piattaforma di pubblicazione può fornire identità distinte.
8. **Pubblicazione**: chi pubblica sul flusso Sites e quando; prima della pubblicazione scaricare un backup.

## Revisioni indipendenti (13/11/2026) e correzioni

Eseguite con due agenti separati sul diff `31ecaf5..HEAD`, senza conoscere le conclusioni dell'autore. Revisione Codex: non disponibile in questa sessione; la PR è pronta per riceverla.

| Rilievo | Gravità | Esito |
| --- | --- | --- |
| Risposta 200 non JSON (pagina di accesso) presa per salvataggio riuscito | Alta | Corretto: solo JSON con stato e versione vale come esito; altrimenti «da verificare». Test nel browser |
| Backup letto con 5 SELECT separate: un salvataggio contemporaneo poteva produrre un backup incoerente | Alta | Corretto: lettura in un unico batch (transazione). Test |
| Chiunque con l'header della piattaforma è «proprietario» (rischio se l'accesso della piattaforma cambia) | Alta condizionata | Mitigato: `OWNER_USER_IDS` se configurato. **Da impostare prima di cambiare l'accesso del sito o di attivare il ponte** |
| `--dati` della simulazione poteva cancellare una cartella qualsiasi | Media | Corretto con test |
| Ripristino: righe non validate, dati lasciati scritti se la verifica falliva | Media | Corretto: validazione completa prima di scrivere, annullamento automatico, limite 20 MB. Test con backup falsificato |
| «Scarta» non impediva l'arrivo tardivo della richiesta originale | Media-bassa | Corretto: l'identificativo viene annullato sul server. Test API e browser |
| Un solo record di richiesta incerta per tutte le schede | Bassa-media | Corretto: un record per richiesta, con stato «in invio»/«incerta» |
| Trasferimento verso un lotto archiviato creava un doppione di riga | Bassa | Corretto con test |
| Un primo salvataggio rifiutato impediva poi il ripristino | Bassa | Corretto: la riga dello stato nasce solo con un salvataggio valido. Test |
| Lavorazione da ponte chiusa a mano con 0 cartoni | Bassa | Segnalata come «da verificare» nel riepilogo e nel CSV |
| Ordini archiviati senza articolo/unità; doppia comparsa dopo un documento | Bassa | Corretto |
| GET del ponte con lettura completa di storico e conteggi | Bassa | Corretto: solo stato operativo |
| Limiti letti senza streaming; heartbeat senza frequenza minima; linea non verificata alla chiusura | Bassa | Corretti |
| Token del ponte in chiaro accanto al pacchetto | Bassa | Documentato: tenere `token.local.json` fuori da copie e zip; spostamento in `%ProgramData%` con permessi ristretti da fare all'installazione sul PC confermato |
| Anteprima di sviluppo aperta senza login | Bassa | Documentato: usare `npm run dev` solo su macchine e reti fidate, mai con un backup reale |

## Rinnovo grafico (13/11/2026)

Richiesta di Teo: gestionale «ultra-professionale e intuitivo», usando tutte le skill pertinenti. Skill usate: `using-agent-skills`, `frontend-ui-engineering`, `21st-ui` (catalogo 21st.dev solo come riferimento: livello gratuito, nessuna generazione), `find-skills`, e due skill installate nel progetto dopo verifica di fonte e licenza: `frontend-design` (Anthropic, Apache-2.0) e `web-design-guidelines` (Vercel, MIT). Contratto di design in `docs/INTERFACCIA.md`. Dati fittizi per l'anteprima: `node tests/ui/seed-preview.mjs http://localhost:5173` (solo locale, solo archivio vuoto).

## Passaggio a Cloudflare (13/11/2026)

Decisione di Teo: pubblicare sul proprio account Cloudflare invece di Sites. L'account non esiste ancora e lo crea Teo (`docs/CLOUDFLARE.md`, punti 1–6).

Pronto nel codice e provato senza account:
- verifica di Cloudflare Access (firma RS256, emittente, audience, scadenza; nega se manca la configurazione), con 4 test;
- script di pubblicazione con prova a vuoto (`--check`, eseguita anche in CI);
- flusso GitHub manuale «Pubblica su Cloudflare»;
- credenziali di servizio Access nel ponte;
- conversione dell'esportazione Sites in backup ripristinabile, con test.

Risposte di Teo: si parte da zero (nessun dato da trasferire da Sites); dominio nuovo dedicato consigliato; credenziali uniche, al massimo due profili, Amministrazione e Laboratorio. Profili implementati lato server (`lib/permissions.ts`, `ADMIN_EMAILS`/`LAB_EMAILS`) con test; l'elenco delle operazioni del laboratorio è una proposta da confermare.

## Pubblicato su Cloudflare (14/11/2026)

Scelte di Teo: account Cloudflare esistente dell'amministrazione; dominio nuovo dedicato acquistato in Cloudflare; accesso al gestionale con la nuova Gmail dello stabilimento.

Fatto e verificato:
- database D1 creato in Europa occidentale, migrazioni 0000–0002 applicate;
- applicazione Cloudflare Access self-hosted sul sottodominio `gestionale.` del dominio dedicato, policy Allow con la sola email dello stabilimento, sessione di un mese, accesso con codice via email (One-time PIN, da aggiungere a mano in Zero Trust → Identity providers: un'organizzazione nuova ha solo il login Cloudflare);
- Worker pubblicato dal flusso GitHub «Pubblica su Cloudflare» (variabili e segreti nel repository, nessun valore in Git); `workers.dev` e anteprime spenti;
- collaudo: senza login compare la pagina di Access; con l'email dello stabilimento il gestionale si apre, vuoto.

Profili: per ora un solo accesso, quindi `ADMIN_EMAILS`/`LAB_EMAILS` non sono impostati e chi supera Access è amministrazione. La divisione Amministrazione/Laboratorio si attiva aggiungendo una seconda email alla policy e i due segreti del Worker.

Limite noto: da una sessione Claude Code nel cloud la pubblicazione non riesce, perché il proxy sostituisce l'intestazione `Authorization` anche nel caricamento dei file statici (che usa un JWT temporaneo). Si pubblica dal flusso GitHub.

Da fare: verifica del backup completo dal sito (`scripts/verify-backup.ts`); revoca del primo token API usato per D1 e verifiche; conferma dell'elenco operazioni del laboratorio quando servirà il secondo profilo.

## Modalità prova, storico per data, menu a tendina (14/11/2026)

Richiesta di Teo: attivare una modalità prova per vedere produzione e storico, storico consultabile per data, menu laterale apribile e chiudibile, ulteriori miglioramenti grafici.

- Modalità prova nel browser (`lib/trial.ts`): settimana di esempio costruita con le regole vere, contatore simulato sulla linea, nessuna scrittura sul server (verificato nello smoke: zero richieste di scrittura, versione dell'archivio invariata). Disponibile anche sul sito pubblicato; i dati restano nel browser che la usa.
- Storico filtrabile per giorno (giorni di Roma, anche nei cambi d'ora) e per tipo, lato server e sull'archivio; raggruppato per giorno.
- Menu laterale nascondibile su desktop, preferenza ricordata.
- Test: `tests/history-filter.test.ts`, `tests/trial.test.ts`, filtri nello storico in `tests/api.test.ts` (sqlite e D1), nuovi passaggi in `tests/ui/smoke.mjs`.

## Etichette, carico automatico, correzioni, ordini (14/11/2026)

Richiesta di Teo, con la foto dell'etichetta reale del Fagottino PF cioccolato 90 g (COD.024, 50 pezzi, 4500 g, lotto 261002, scadenza 02/10/2027, IDENT. 02/F, EAN 8000000004642).

- Etichetta per prodotto: EAN verificato, pezzi per cartone, peso del pezzo (peso netto calcolato), durata in mesi, descrizione, ingredienti, conservazione; produttore e IDENT. comuni in Configurazione; anteprima con codice a barre EAN nella scheda prodotto, all'avvio e sulla postazione. Nessun collegamento all'etichettatrice.
- Lotto AAMMGG e scadenza produzione + durata calcolati all'avvio; il lettore accetta codice o EAN; scadenza diversa per un lotto esistente rifiutata all'avvio.
- Carico alla chiusura (manuale o dal contapezzi) dei cartoni buoni nel lotto della lavorazione, solo nell'area di carico scelta esplicitamente, movimento `produce`; disattivabile. Chiusura manuale di una lavorazione da fotocellule con i cartoni contati a mano. EAN unici e diversi da ogni codice. Testi dell'etichetta limitati (160/700/250 caratteri) per lo spazio dell'archivio.
- Correzioni dei cartoni solo dell'amministrazione, con causale e responsabile: nella scheda del giorno, nel registro «Correzioni dei cartoni», nella scheda «Correzioni» dello storico; il lotto segue la correzione.
- Ordini: fasi con conteggi, passaggi per ordine, prossimo passo con il pulsante giusto, righe richiesto/partito/da consegnare, consegne oggi/domani/in ritardo.
- Da chiarire con Teo: significato di «IDENT. 02/F» (oggi è un testo unico per tutte le etichette); se la durata è sempre 12 mesi per tutti i prodotti.

## App Linea per l'iPad (16/11/2026)

App web installabile su `/linea` (`components/line-app.tsx`, guida in `docs/APP-LINEA-IPAD.md`):
- foto o file dell'etichetta letti sull'iPad (codice a barre e testo, nessun servizio esterno);
- articolo riconosciuto o creato dall'amministrazione con i dati letti;
- lotto, scadenza, peso e durata calcolati;
- avvio, contatore grande, chiusura con carico.

Verificata sulla foto reale del Fagottino e con il test `tests/ui/linea.mjs` su vista iPad.

## Impasto (IDENT.) per produzione (16/11/2026)

Teo: l'IDENT. identifica l'impasto di ogni produzione. Ora è obbligatorio all'avvio (server e interfaccia, gestionale e iPad), salvato nella lavorazione e mostrato su etichetta, postazione, produzione del giorno, CSV e storico. Tolto il campo fisso da Configurazione. Durata confermata: 12 mesi per tutti.

## Di manuale solo l'avvio (16/11/2026)

Richiesta di Teo.

- Con un ponte attivo la lavorazione parte con il conteggio del contapezzi, sia dal gestionale sia dall'iPad. Il pulsante della linea la chiude e il carico è automatico; il gestionale si aggiorna da solo ogni 15 secondi e lo segnala con un avviso. Verificato nello smoke con un finto contapezzi.
- La stessa produzione nello stesso giorno si somma nello stesso lotto.
- Giacenza per prodotto con i lotti al clic, in ordine di scadenza.
- Ordini per prodotto con assegnazione automatica dei lotti a scadenza più vicina (FEFO), anteprima prima della conferma e storico.
- Collegamento del LOGO! alla linea: vedi «Messa in servizio del LOGO! (18–20/11/2026)».
- 17/11/2026: impianto montato e cablato secondo il progetto PC-CC01 Rev. 02 (LOGO! 24CE 8.4, fotocellule A su I3 e B su I4, pulsante su I1), LOGO! visto in rete da LOGO!Soft Comfort V9. Scritti il programma LOGO! (`docs/PROGRAMMA-LOGO-24CE.md`) e i modelli di configurazione `bridge/*.24ce.json`; il ponte legge le fotocellule come ingressi (funzione 02). Da fare: caricare il programma, PROVA-INGRESSI, LEGGI-LOGO, collaudo.

## IDENT. messo da parte (17/11/2026)

Teo: gli identificativi d'impasto sono tanti; per ora si tolgono completamente. Niente campo all'avvio (gestionale e iPad), niente sull'etichetta, nella produzione del giorno, nel CSV e nello storico; la lettura dell'etichetta ignora l'«IDENT.» stampato. I dati già salvati con un impasto restano invariati ma non vengono più mostrati.

## Messa in servizio del LOGO! (18–20/11/2026)

- Programma conta-cartoni caricato sul LOGO! 24CE 8.4. Correzioni emerse e riportate in `docs/PROGRAMMA-LOGO-24CE.md`: nomi reali dei blocchi di LOGO!Soft Comfort V9, Morsetto aperto sulle uscite di B035/B036/B037, opzioni del trasferimento, verifica dell'accesso Modbus sul dispositivo.
- Rete: il LOGO! va su un indirizzo statico fuori dall'intervallo DHCP del router; un conflitto di indirizzo faceva rispondere al ping un altro apparecchio. Controllo con `arp -a`. Riserva nel router ancora da fare. Nessun indirizzo o MAC nel repository.
- Porta Modbus: sull'impianto il LOGO! non rispondeva sulla 502; si trova provando 502–510. `PROVA-INGRESSI.cmd` ora chiede anche la porta; i modelli `bridge/*.24ce.json` lo spiegano in `_port`. Il ponte distingue «Timeout del collegamento» (porta chiusa o accesso Modbus spento) da «Timeout della risposta» (collegato, nessuna risposta: `unitId`).
- 20/11/2026: ingressi I1, I3, I4 verificati (filo allentato su I3 trovato e sistemato); lettura Modbus verificata (registri 0–5 = `[0, TOT, 0, CHIUS, 0, ANOM]`); ponte collegato al gestionale con token del dispositivo e token di servizio di Access; prima chiusura dal pulsante della linea: 6 cartoni, uguali al conteggio a mano, evento confermato dal gestionale.
- Nota d'uso: CHIUDI va tenuto almeno 2 s. Se viene premuto a ponte spento, alla ripartenza il ponte chiude la lavorazione solo se la seguiva già prima dello spegnimento; una lavorazione seguita solo da quell'avvio non viene chiusa (AVVISO nel log): si preme di nuovo CHIUDI (dal ponte 1.3.1).
- In corso: collaudo con almeno 100 cartoni contati anche a mano e casi particolari (`docs/COLLEGAMENTO-LOGO.md`). Pacchetto PC 1.2.0.

## Conteggio dal vivo (20/11/2026)

- iPad e Produzione mostrano i cartoni letti dalle fotocellule durante la lavorazione, dall'ultimo heartbeat del ponte (`GET /api/workspace/live`, campi limitati, leggibile anche dal laboratorio), con lo stato «agganciato / non agganciato / fermo». Mai in modalità prova. Sul PC di linea: `intervals.heartbeatMs` = 6000 in `ponte.local.json`, poi riavvio del servizio.
- Verificato: test dell'endpoint e della logica (`tests/live.test.ts`), smoke nel browser con un ponte finto, schermata iPad controllata.

## Avvio automatico e copie (21/11/2026)

- `INSTALLA-AVVIO-AUTOMATICO.cmd` / `RIMUOVI-AVVIO-AUTOMATICO.cmd` (`bridge/avvio-automatico.ps1`): ponte all'accesso a Windows ridotto a icona, con nuovo tentativo ogni 60 s e ogni errore nel log di avvio; backup giornaliero alle 13:10 con gli ultimi 30 conservati (`backup.mjs --mantieni`).
- Blocco «un solo servizio» con l'istante di accensione del PC (`bridge/core/lock.mjs`): dopo un'interruzione di corrente il riavvio non resta bloccato. Versione del ponte 1.3.0, pacchetto 1.3.0. La logica di conteggio e chiusura non è cambiata.
- Guida: impostazioni del PC di linea (sospensione, ore di attività, scheda di rete, modifica rapida) e copia su chiavetta senza token. Foglio di collaudo stampabile (`docs/FOGLIO-COLLAUDO-LINEA.md`).
- I file `.cmd`/`.ps1` sono controllati qui (ASCII, CRLF, revisione); vanno provati sul PC Windows con la verifica descritta in `bridge/README.md`.

## Situazione al 23/11/2026 e pacchetto 1.3.1

- Il lavoro prosegue da un altro account Claude, con lo stesso repository.
- **Ponte**: ancora in funzione sul PC dell'ufficio. Va spostato sul PC del reparto (Windows 11, raggiunge Internet e l'etichettatrice), dove Node.js portatile è già nel Path. Il pacchetto lì era stato estratto per errore sulla chiavetta.
- **Prima di fermare il ponte sul PC dell'ufficio**: `STATO-PONTE.cmd` deve mostrare nessuna lavorazione seguita e coda a 0, altrimenti una chiusura non ancora inviata resterebbe su quel PC.
- **Rete**: l'intervallo DHCP del router è stato ridotto (il LOGO! ha un indirizzo statico fuori dall'intervallo). Il LOGO! era spento: dal PC del reparto vanno rifatti ping, porta Modbus, `PROVA-INGRESSI` e `LEGGI-LOGO` quando viene riacceso.
- **Pacchetto 1.3.1**: `INSTALLA-AVVIO-AUTOMATICO.cmd` si rifiuta, senza modificare nulla, se è aperto da dentro lo ZIP o da una cartella temporanea, da una chiavetta o da un'unità di rete. Il ponte (1.3.0) e la logica di conteggio non cambiano. I `.cmd`/`.ps1` restano ASCII con CRLF; il controllo è da confermare sul PC Windows: lanciato da dentro lo ZIP deve dire «ESTRAI PRIMA LO ZIP».
- **Collaudo, punti aperti**: lavorazione 2 con ponte 21 e conteggio a mano 19 (+2), da spiegare o correggere con «Correggi cartoni»; 5 cartoni «non attribuiti» passati senza lavorazione aperta, da decidere se registrarli a mano.
- **Catalogo**: nel gestionale mancano articoli importati in passato. Serve l'Excel degli articoli dal gestionale contabile, da controllare e importare con «Salta gli esistenti» (limite pilota 350 articoli; l'importazione è tutto o niente).
- **Etichettatrice** (prossimo progetto): stampa e applica con motore Zebra ZE511 300 dpi in rete; modelli ZebraDesigner 3 `.nlbl` cifrati, da non forzare. Prossimo passo: 1–2 file ZPL ottenuti con «Stampa su file», con lotto e IDENT. impostati a «PROVA», senza stampare sulla Zebra né cambiarne le impostazioni. Far partire una lavorazione dal ponte richiede una decisione esplicita di Teo che cambi la regola del dispositivo in `AGENTS.md`.

## Lotto scritto a mano all'avvio (27/11/2026)

Piano di Teo, pezzo 1. Nella finestra di avvio del gestionale il campo «Lotto diverso» accetta solo una data di produzione vera di 6 cifre AAMMGG; altrimenti compare «Il lotto deve essere la data di produzione, 6 cifre: AAMMGG, es. 261127» e i dati inseriti restano. Una data valida diversa da oggi chiede conferma prima di avviare. Il server fa lo stesso controllo in `production.start` (`productionLotDay` in `lib/domain.ts`), con o senza ponte. Campo vuoto: lotto automatico come prima. Invariati ponte, iPad `/linea` (che usa sempre il lotto automatico), carico a magazzino e lotti già esistenti. Test: `tests/production-label.test.ts` e un passaggio nuovo in `tests/ui/smoke.mjs`; i test che usavano lotti di fantasia all'avvio ora usano date AAMMGG.

## Collaudo superato e CHIUDI a ponte spento (27/11/2026)

- Collaudo della linea completato il 27/11/2026: circa 105 cartoni uguali al conteggio a mano, le 5 prove del foglio di collaudo superate. Il ponte gira sul PC del reparto con l'avvio automatico.
- Difetto visto il 27/11: alla ripartenza il ponte applicava una richiesta di CHIUDI fatta a ponte spento anche a una lavorazione che iniziava a seguire in quello stesso avvio, chiudendola subito con 0 cartoni. Piano di Teo, pezzo 5: una richiesta trovata in sospeso alla prima lettura dopo l'avvio chiude solo la lavorazione già seguita nell'archivio prima dello spegnimento; altrimenti è ignorata con un AVVISO nel log e senza riscontro al LOGO!. Ponte 1.3.1, pacchetto 1.3.2. Il calcolo dei cartoni (`counter.mjs`) non cambia. Test (a) e (b) in `bridge/tests/service.test.mjs`. Corretti `docs/PROGRAMMA-LOGO-24CE.md`, `docs/COLLEGAMENTO-LOGO.md` e `bridge/README.md`.
- Da fare dopo: pezzo 1b, con un lotto scritto a mano di un altro giorno la scadenza si calcola dalla data del lotto.

## Pagina Linea per il PC del reparto (27/11/2026)

Piano di Teo, pezzo 2. `/linea` mostra in alto lo stato del ponte (agganciato, LOGO! raggiungibile, ultimo segnale, eventi in coda) e «Ponte non risponde» in rosso dopo 30 s di silenzio (soglia del dato fermo portata da 20 a 30 s, anche nel gestionale). Su schermo largo prodotto, lotto, scadenza e cartoni sono molto grandi; l'iPad resta com'era. Lettura dello stato ogni 3 s con lavorazione da fotocellule aperta (10 s senza) e ricarica immediata quando il ponte lascia o prende una lavorazione. `/api/workspace/live` espone anche `queueLength`. Pulsante «Schermo intero». Invariati ponte, conteggio e carico a magazzino. Guida: `docs/APP-LINEA-IPAD.md`.

## «Chiusura ricevuta» fissa nella pagina Linea (27/11/2026)

Piano di Teo, pezzo 3. Dopo una chiusura dal pulsante della linea `/linea` mostra un riquadro fisso «Ultima chiusura: ore hh:mm – N cartoni – lotto X» con l'esito del carico. Se il carico non è stato fatto lo scrive in bianco su rosso, con il motivo (area non impostata, carico automatico disattivato) e cosa fare. Resta finché non parte la lavorazione successiva e sostituisce l'avviso temporaneo sull'iPad. La regola è in `lib/line-close.ts` e legge soltanto lo stato: il carico lo decide il server come prima. Test: `tests/line-close.test.ts` e passaggi in `tests/ui/linea.mjs`.

## Etichette Zebra automatiche: piano (28/11/2026)

La sessione sul PC del reparto ha completato E1: 101 modelli ZPL estratti da ZebraDesigner, identici a quello che oggi va alla coda della Zebra; si invia solo il blocco 2, mai il blocco con `^JUS`. Il piano E2–E5 (pezzi, test, compatibilità con il ponte 1.3.1, rischi, decisioni per Teo e domande per il PC del reparto) è in `docs/ETICHETTE-ZEBRA.md`. Nessun codice cambiato. Decisioni aperte di Teo: IDENT., «continua il lotto di ieri», ponte che stampa, unione e pubblicazione in autonomia.

## IDENT., continua il lotto, un lotto al giorno (28/11/2026)

Decisioni di Teo del 28/11, primo pezzo del lavoro sulle etichette Zebra.
- **IDENT.**: obbligatorio all'avvio, sia nel gestionale sia nella pagina Linea. Si salva nella lavorazione e compare nell'anteprima dell'etichetta.
- **Cambio dell'IDENT.** durante la lavorazione con `production.ident`, permesso anche al laboratorio, senza toccare il conteggio. Resta in `identChanges` e nello storico.
- **«Continua il lotto»**: lotto e scadenza dell'ultimo giorno di produzione dello stesso prodotto, entro 7 giorni (`previousLotFor`).
- **Un solo lotto** per prodotto e giorno (`todayLotFor`).
- **Lotto di un altro giorno scritto a mano** (pezzo 1b): la scadenza parte dalla data del lotto.
- **Stesso lotto con scadenza diversa** rifiutato anche quando il carico a magazzino è spento.
- Ponte, conteggio e carico non cambiano.
- Test: `tests/ident-lot.test.ts`, passaggi nuovi in `tests/ui/smoke.mjs` e `tests/ui/linea.mjs`.

## Etichette: catalogo, stampa spenta, dati per il ponte (28/11/2026)

Secondo pezzo del lavoro sulle etichette Zebra.
- **Catalogo dei modelli** (`state.labels`, azione `labels.import`, solo amministrazione):
  - contiene solo nomi, codici articolo, stato e impronte SHA-256, mai testo ZPL; si importa in Configurazione → Modelli di etichetta;
  - è validato: al massimo 400 modelli, nomi di file `.zpl` senza percorsi, impronte di 64 caratteri esadecimali, nessun comando ZPL.
- **Interruttore della stampa automatica** (`Settings.labelPrint`): spento se non vale espressamente `automatica`. Il pulsante per accenderlo arriva solo con l'ultimo pezzo, dopo la prova finale.
- **All'avvio la lavorazione fissa la sua etichetta** (`session.label`): modello, lotto, scadenza come testo, IDENT. Con la stampa accesa crea un invio, e un altro a ogni cambio di IDENT.
- **Ponte** (contratto 1.1, `docs/CONTRATTO-PONTE.md`): la GET porta l'etichetta e l'ultimo invio; il heartbeat accetta il blocco `printer`, che la pagina Linea mostra. Il ponte 1.3.1 continua a funzionare.
- Test: `tests/label-catalog.test.ts`, passaggi in `tests/ui/smoke.mjs` e `tests/ui/linea.mjs`.

## Ponte 1.4.0: etichette Zebra, spente (28/11/2026)

Terzo pezzo del lavoro sulle etichette.
- **Moduli nuovi:**
  - `core/zpl.mjs`: lettura, controllo con l'elenco dei comandi ammessi e composizione di lotto, scadenza come testo e IDENT.; il blocco `^JUS` non si invia mai;
  - `core/printer.mjs`: coda separata dal conteggio, una stampa per invio, impronta del modello controllata;
  - `stampa-raw.ps1`: invio RAW alla coda di Windows.
- **Strumenti per il PC del reparto:** `CATALOGO-ETICHETTE.cmd` e `PROVA-ETICHETTA.cmd`.
- **Configurazione:** blocco `printer` facoltativo, spento se assente.
- Pacchetto 1.4.0. `counter.mjs` e il calcolo dei cartoni non cambiano.
- Test: `bridge/tests/zpl.test.mjs`, `printer.test.mjs` (con il caso «stampante bloccata, conteggio e chiusura vanno avanti») e `catalog.test.mjs`.
- **Da provare sul PC del reparto, a linea ferma:** catalogo, anteprima, una prova di stampa vera.

## Pagina Linea: etichetta scelta dalle cartelle (28/11/2026)

Pezzo E3 del lavoro sulle etichette.
- **Fotocamera e lettura delle foto tolte** dalla pagina Linea, come ha chiesto Teo. Al loro posto:
  - il pannello con le cartelle delle etichette (dal catalogo);
  - il caricamento del file `.nlbl`, riconosciuto dall'impronta SHA-256, poi dal nome con la scelta della cartella se il nome è doppio;
  - il codice o l'EAN scritti a mano.
- **L'etichetta scelta** va nella lavorazione (`labelId`).
- **Restano nel repository** il lettore delle foto (`lib/label-reader.ts`, `components/label-camera.tsx`) e le sue dipendenze, ma dal 28/11/2026 nessuna pagina li usa, nemmeno la finestra di avvio del gestionale; i file `/ocr` si copiano ancora nella build (`scripts/run-framework.mjs`) senza essere usati. La pulizia è un pezzo a parte.
- Test: `tests/ui/linea.mjs` riscritto per il flusso nuovo.

## Interruttore della stampa automatica (28/11/2026)

Ultimo pezzo del gestionale per le etichette. In Configurazione c'è «Stampa automatica delle etichette»: spenta di default, chiede conferma per accenderla, e va accesa solo dopo la prova finale a linea ferma. La procedura E5 è in `docs/ETICHETTE-ZEBRA.md`. Test nello smoke.

## Rinforzi dopo la revisione del PC reparto, ponte 1.4.1 (28/11/2026)

- **Catalogo:** un nome di file .zpl che il gestionale rifiuta (il modello del prodotto 016 finiva in «..zpl») blocca solo la sua voce, non tutto l'import. Una sola regola dei nomi in gestionale, ponte e catalogo, con test che le confronta; rifiutati anche COM¹, LPT² e simili.
- **Invii:** niente etichetta vecchia dopo un IDENT. cambiato a stampa spenta, niente stampa con un modello non più stampabile nel catalogo; messaggi «invio preparato per il ponte» solo quando l'invio c'è davvero. La pagina Linea è verde solo se è partita l'etichetta attuale.
- **Interfaccia:** scelta dell'etichetta obbligatoria con più modelli; anteprima del catalogo con le regole del server (una riga non valida non fa cadere la pagina); import disattivato in modalità prova.
- **Catalogo del PC:** impronte delle .nlbl in minuscolo (l'E1 le scrive in maiuscolo e il gestionale avrebbe rifiutato tutto); ogni voce controllata con le regole del gestionale prima di scriverla.
- **Zebra spenta:** dopo l'invio l'etichetta deve uscire dalla coda di Windows entro 15 s, altrimenti si toglie e vale «non stampata». «Pronta» solo se l'ultima etichetta è uscita; prima «da verificare». Un'etichetta rimasta da un invio interrotto si toglie al controllo di stato e vale non stampata (precisazione del 29/11/2026: solo in automatica, circa ogni minuto; in anteprima, in spenta e con la 1.3.1 mai, quindi dopo ogni riavvio la coda si legge a mano); un invio superato da uno più recente mentre aspettava nel ponte non parte. Da provare a E5.
- **Dopo la revisione:** stati neutri della Linea in azzurro (non più in rosso), «NON stampata» in rosso; scelta dell'etichetta azzerata quando cambia l'articolo; codici articolo fino a 80 caratteri nel catalogo; nome .zpl con spazi ai lati rifiutato sul PC.
- **Test del ponte su Windows:** `backup.test.mjs` accetta l'uscita di un processo ucciso su Windows; `printer.test.mjs` aspetta la fine dell'etichettatrice invece di 30 ms.
- **Deciso da Teo il 30/11/2026 (F4):** 188/VIG 15 mesi, solo quell'articolo; gli altri restano 12 mesi salvo diversa indicazione nella scheda. Il modello del 188/VIG stampa già +15 mesi; con la stampa automatica vale la scheda, quindi nella scheda del prodotto 188 si scrive «Durata (mesi)» = 15 (Catalogo → 188 → Modifica prodotto, amministrazione), poi si rifà l'import del catalogo delle etichette: la voce del 188/VIG non deve più essere «bloccata», e nessun'altra etichetta del 188 deve diventarlo.
- **Pacchetto 1.4.1** al posto dell'1.4.0, mai installata. `counter.mjs` e il calcolo dei cartoni non cambiano.
- Test: `tests/label-catalog.test.ts`, `bridge/tests/catalog.test.mjs`, passaggi in `tests/ui/smoke.mjs`.

## Coda della Zebra e prova finale, ponte 1.4.2 (28/11/2026)

Revisione della PR 28 dal PC reparto.
- **Coda di Windows** (`stampa-raw-coda.ps1`, provata con coda finta da `bridge/tests/stampa-raw-coda.tests.ps1`, da far girare su Windows): rimozione confermata rileggendo la coda; «uscita» solo senza stati di errore; esiti incerti detti come tali; misura del tempo con un cronometro; scrittura non riuscita annullata con AbortPrinter.
- **Avviso fisso** sulla Linea quando un'etichetta del ponte può essere ferma nella coda; ora dell'ultima etichetta uscita; messaggio dell'ultima etichetta.
- **Gestionale:** l'invio vale solo se il modello è ancora abbinato all'articolo e se è più recente dell'ultimo cambio di IDENT. (A → B → A). Linea in ambra se il ponte non può stampare (versione vecchia, stampa spenta o anteprima sul PC, invio scaduto).
- **Arresto del ponte:** aspetta la fine dell'invio in corso (precisazione del 29/11/2026: solo con Ctrl+C; con Stop-Process, come nei riavvii della guida, il ponte si chiude di colpo).
- **Procedura E5** con le prove a Zebra spenta e accesa e gli esiti attesi; `PROVA-ETICHETTA.cmd` con esiti distinti.

## Revisione delle PR 25-27 dal PC reparto (28/11/2026)

- **Linea:** un file .nlbl con impronta diversa non sceglie più da solo un'etichetta con lo stesso nome (poteva essere di un'altra cartella e di un altro articolo). Si mostrano cartella e articoli e si sceglie a mano. Limite di dimensione del file; messaggio corretto quando nessuna voce è abbinata.
- **Ponte:**
  - legge `ponte.local.json` anche con il BOM;
  - `IMPOSTA-ETICHETTATRICE.cmd` cambia solo il blocco printer;
  - un invio rifiutato prima di creare il lavoro («RIFIUTATA», per esempio con la coda occupata) si riprova, con una sola stampa;
  - `PROVA-ETICHETTA.cmd` non parte senza la S né senza uno stato recente del ponte;
  - la modalità dell'etichettatrice compare nella riga di avvio.
- **Catalogo:** modelli con impostazioni della stampante diverse nel blocco 1 (nastro) bloccati.
- **Configurazione:** l'interruttore della stampa automatica si salva subito, e accendendolo avvisa se il ponte collegato non è pronto.
- **Procedura E5:** riavvio e ritorno al ponte di prima, letture della Zebra prima e dopo, anteprima con l'interruttore acceso, applicatore che ripete l'ultima etichetta.

## Guida della prova finale rivista (29/11/2026)

Ricontrollo consolidato del PC reparto sulle PR 29 e 30. Solo la guida in `docs/ETICHETTE-ZEBRA.md`, il pacchetto del ponte non cambia. *(Precisazione del 29/11/2026: la guida fa parte del pacchetto, quindi ogni sua modifica vuol dire ZIP, MANIFEST e versione nuovi; vedi «Regola del pacchetto» in `README.md`. Così erano nati due ZIP diversi, tutti e due 1.4.3.)*
- **Riavvio:** come gira davvero il ciclo dell'attività pianificata (`schtasks /end` non lo ferma); arresto di ciclo e `node` con i controlli in sola lettura; copia della cartella installata prima dell'aggiornamento; ritorno alla 1.3.1 nell'ordine giusto, con i 15 file da togliere.
- **Coda:** il ponte si chiude di colpo, quindi prima di ogni riavvio l'interruttore va spento, e dopo si controlla la coda (lavori del ponte annullati, mai pausa).
- **Prova finale:**
  - finestra della coda con Id, stato e ora;
  - un solo esito buono al passo 6;
  - interruttore rispento a fine 7a;
  - esiti attesi a Zebra spenta;
  - lotto e cartoni di prova;
  - IDENT. lungo sul 245 e sul 243;
  - lettura della Zebra dal display senza toccare niente;
  - regola per i modelli con il nastro tra le condizioni dell'accensione.

## Ponte 1.4.3 (29/11/2026)

Dal ricontrollo consolidato del PC reparto, parte del codice.
- **Coda:**
  - stati separati da « | »;
  - rimozioni contate per Id (tolte, forse stampate in ritardo, rimaste);
  - coda non leggibile prima dell'invio = rifiutata;
  - meno byte scritti = lavoro annullato.
- **Avvisi:**
  - l'avviso fisso dell'etichetta ferma nella coda c'è anche in anteprima, in `stato.json` e in `STATO-PONTE.cmd`;
  - nuovo avviso «forse stampata in ritardo»;
  - esito «incerta» distinto da «non stampata».
- **Controllo di stato:** a ogni ciclo, anche con il gestionale non raggiungibile, mai durante un invio.
- **Strumenti:**
  - `ponte.local.json` letto anche in UTF-16;
  - IMPOSTA-ETICHETTATRICE controlla che la cartella esista, toglie virgolette e barra finale;
  - PROVA-ETICHETTA fa i controlli prima della domanda S/N.
- **Catalogo:**
  - durata dall'orologio del modello (^SO), confrontata con la mappa. In automatico si stampa la durata della scheda: all'import una voce con durata del modello diversa dalla scheda diventa «bloccata» (fino alla correzione della scheda il 188/VIG, 15 mesi nel modello e 12 nella scheda; Teo ha deciso 15 mesi il 30/11/2026, F4);
  - numero dei modelli non abbinati con impostazioni diverse.
- **Pagina Linea:** «esito incerto», ed etichetta ferma da togliere prima di accendere la Zebra.
- **Documenti:** guida nel pacchetto; README e foglio di collaudo senza `taskkill /IM node.exe`.

## Gestionale: etichette dopo il ricontrollo del PC reparto (29/11/2026)

- **File .nlbl diverso dal catalogo** e scelto a mano sulla Linea: la lavorazione parte senza stampa automatica (`labelFileSha256` in `production.start`, `fileMismatch` nell'etichetta). La riga ambra dice di stampare da ZebraDesigner e rifare il catalogo.
- **Ponte che non risponde:** la riga dell'etichetta passa ad ambra. Finché l'invio vale (10 minuti) dice di non stamparla a mano, perché il ponte, se torna, la stampa da solo; dopo quell'ora dice di stamparla da ZebraDesigner.
- **«Il ponte riprova»** compare solo se l'invio è ancora valido e il ponte risponde.
- **Ora dell'ultima etichetta uscita:** con la data quando non è di oggi.
- **Spegnimento dell'interruttore:**
  - non aspetta altre operazioni in sospeso;
  - riprova da solo se la versione è cambiata;
  - con un esito incerto rilegge lo stato e lo dice;
  - la casella resta usabile per spegnere anche durante un'altra operazione.

## Ponte 1.4.4 (29/11/2026)

Dal ricontrollo del PC reparto su main dc7826b (ponte 1.4.3): tutte le correzioni del pacchetto in una sola versione. `counter.mjs` e il calcolo dei cartoni non cambiano; niente cambia su Zebra, driver o LOGO!.
- **Invio e controllo di stato** non si incrociano più: un invio arrivato durante un controllo parte appena il controllo finisce (pochi secondi; al massimo circa 30 s se PowerShell non risponde). Prima un controllo lento poteva rimettere «lavori del ponte 1» dopo un invio riuscito.
- **Anteprima:** il controllo di stato è in sola lettura (`stampa-raw.ps1 -SoloLettura`): non toglie lavori dalla coda; un lavoro fermo si toglie a mano con Annulla. In automatica «tolte dalla coda N» scrive un ALLARME.
- **Esiti coerenti:** con l'ultima etichetta «incerta», in automatica, anche «Etichettatrice» dice «esito incerto» (in anteprima resta «pronta», salvo gli avvisi); avviso fisso «etichetta ferma nella coda» per ogni esito dopo l'avvio che non sia «tolta, NON stampata»; dopo un annullamento la coda si rilegge per quell'Id; ritorni di EndPagePrinter, EndDocPrinter e AbortPrinter letti.
- **«Forse stampata in ritardo»:** campo `lateWarning` nel heartbeat (`etichettaForseInRitardo` in `stato.json` e in `STATO-PONTE.cmd`); finché vale lo dicono anche lo stato e il messaggio dell'etichettatrice. Dopo 30 minuti si azzera anche nello stato salvato. La pagina Linea lo mostra (riga ambra a parte, e la riga dell'etichetta dice di guardare l'applicatore).
- **PROVA-ETICHETTA:** non parte con una lavorazione del ponte (con le fotocellule) attiva sul gestionale che il ponte non segue (scritta in `stato.json`), né in automatica con LOGO! o gestionale non raggiungibili. Le lavorazioni manuali il ponte non le vede: si controllano nel gestionale, in Produzione. Correzione del 29/11/2026: con il token rifiutato, un'altra linea o il gestionale giù in spenta e anteprima la prova partiva lo stesso; dalla 1.4.5 non parte (vedi sotto).
- **Strumenti:** `readJsonFile` con il nome del file nel messaggio; UTF-16 BE con un byte dispari; `CATALOGO-ETICHETTE.cmd` con «Nessuna cartella indicata: niente fatto.» e tutte le barre finali tolte; durata `^SO` letta solo con quattro interi, altrimenti voce «bloccata»; conteggio dei modelli non abbinati con impostazioni diverse in una funzione provata.
- **Guida E5** (`docs/ETICHETTE-ZEBRA.md`): una sola definizione di STOP; «NON INVIATA» e «Prova non riuscita» non sono STOP; IDENT. di prova fissi (PROVA1-PROVA13); lotto sempre «Lotto di oggi»; cartoni di prova tolti con «Correggi cartoni»; mai Annulla durante l'attesa; coda di Windows e finestra della coda distinte; ritorno alla 1.3.1 dallo ZIP con impronta e robocopy; nuove condizioni del passo 8.
- **Regola degli stati nel codice:** **non** è nella 1.4.4, nella 1.4.5 né nella 1.4.6. Regola degli stati, da decidere con Teo dopo i passi 5b e 6 di E5 e non ancora nel ponte: esito incerto per un lavoro mai visto («stati: nessuno») e per Deleting o Deleted senza Printed o Complete; un lavoro con soli stati normali (per esempio «Spooling | Printing») e poi sparito resta «uscita», salvo che le misure del passo 6 dicano altro. PR e versione nuova prima del passo 8; poi si rifanno le prove della coda e il passo 6. Decisione aperta di Teo (F13).
- **Pacchetto:** ogni modifica a un file di `FILES` (o all'elenco) vuol dire ZIP, MANIFEST e versione nuovi e più alti. `scripts/check-logo-package.py` controlla voci, impronte e versione dello ZIP; dal 29/11/2026, nella CI, anche il confronto con la base (PR: il ramo di destinazione; push su main: il commit prima del push), con la versione più alta a numeri e la base non leggibile come errore. Tra due commit del `main` uno dopo l'altro mai due ZIP diversi con la stessa versione. Dentro una PR non ancora unita lo ZIP può cambiare con lo stesso numero: vale solo quello della testa unita (per E5 vale solo l'impronta del «Prossimo passo» di STATO.md), e il PC del reparto lega ogni verifica allo SHA-256 dello ZIP, non al numero. Un numero già usato in un ramo aperto non è libero, anche se il ramo non è approvato: la 1.4.7 è del ramo della proposta F1. La prossima versione del ponte sul main è la 1.4.8 o più alta; oppure prima si rinumera il ramo o gli si toglie lo ZIP. Non dice che il pacchetto funziona sul PC del reparto.
- **Da decidere (Teo), segnati nella guida** (aperte, tranne F4, F7, F8, F9, F10 e F11, decise da Teo il 30/11/2026): 188/VIG: **deciso da Teo il 30/11/2026, 15 mesi, solo quell'articolo** (F4; il segnaposto della guida si compila con la 1.4.8); cartoni delle prove e carico automatico (F5); IDENT. lungo su 245 e 243 (F6); prova del nastro a E5: **decisa, (b) nessuna prova** (F7); regola del nastro, con la coda «TERMICO CON RIBBON», ancora aperta (la coda arriva alla stessa Zebra: stesso indirizzo, porta 9100 e driver, visto dal PC; le porte di Windows sono diverse); tempo massimo di un lavoro «in eliminazione»: **deciso, 30 s** (F8); 6a: **decisa, no** (F9); stampe in più al passo 6: **decise, due** (F10, non ancora fatte); chi legge il menu della Zebra: **deciso, Teo** (F11).
- **Da decidere (Teo), non nella guida** (aperte, tranne F18; F14 non serve più per una misura del PC):
  - F1: errori prima dell'invio che senza una persona non passano (modello diverso dal catalogo, file del modello tolto o rinominato (ENOENT), nome non valido, composizione): oggi il ponte li riprova fino all'ora dell'invio (10 minuti) come gli altri; la proposta del PC è di non riprovarli; la proposta F1 (NON RIPROVA, ramo `claude/ponte-1-4-6-proposta-20261129`) oggi segna «NON RIPROVA» solo modello diverso dal catalogo, nome non valido e composizione, e continua a riprovare il file del modello mancante (ENOENT); non approvata.
  - F2: ponte che non risponde: oggi si aspetta fino all'ora dell'invio (al massimo 10 minuti), oppure si stampa subito.
  - F3: data di E5: aperta. Solo la parte 1 ha avuto una data (fatta il 30/11/2026, vedi «Prova finale E5, parte 1»). Restano, con il ponte 1.4.8 e la data da decidere con Teo: prove della coda del passo 2, passo 6 (con PROVA8, PROVA9 e IDENT. lungo su 245 e 243), passi 7 e 7a, passo 9 a Zebra accesa (con cambio di IDENT. e conteggio a mano).
  - F14: `SubmittedTime` della coda sfasato al passo 5b: non serve più, per una misura del PC del 30/11/2026 (circa 1 s di scarto), non per una decisione di Teo.
  - F15: avviso «forse stampata in ritardo» anche nel riquadro «Etichettatrice»: oggi sì, fino al primo invio riuscito; opzioni: per tutti i 30 minuti, oppure mai (solo la riga a parte della Linea).
  - F16: lavorazione manuale che ferma anche PROVA-ETICHETTA (campo nuovo, PR a parte).
  - F17 (nella guida dalla 1.4.6, STOP): stampa automatica spenta e riaccesa prima dell'ora dell'invio con la stessa lavorazione aperta: A) come oggi, il ponte stampa l'invio non chiuso, con gli avvisi; B) lo spegnimento chiude l'invio, poi ZebraDesigner fino al cambio di IDENT.; con A e con B 2 minuti di attesa dopo lo spegnimento. Fino alla risposta vale A.
  - F18 (nella guida dalla 1.4.6, segnaposto «Dati delle prove, decisi da Teo il …»): **decisa da Teo il 30/11/2026** («Sì, vanno bene»): articolo e modello 007/H, lotto 261130, scadenza 30/11/2027. Per PROVA-ETICHETTA la verifica ha poi usato il lotto 261129 (giorno senza cartoni contati) e la scadenza 29/11/2027: Teo l'ha visto senza obiezioni, senza una conferma esplicita.
  - F19: in GitHub l'ambiente «cloudflare» solo per `main` (Teo o l'amministratore, non le sessioni Claude).
  - F20: avvio di una lavorazione da fotocellule con il ponte che non risponde: A) solo l'avviso (oggi, PR 44); B) blocco.
  - Quando: prima di E5 F1, F2, F3; al passo 5a F11; prima del 5b F7, F8, F18; al 5b F14; al 6 e al 6a F10, F9; prima del 7a F5; prima del passo 9 F17; prima del passo 8 F4, F6, la regola del nastro e F13 (dopo le misure dei passi 5b e 6); dopo E5 F12; F15, F16, F19 e F20 quando Teo vuole (fino ad allora riquadro e PROVA-ETICHETTA come oggi).
- Test: `bridge/tests/printer.test.mjs`, `prova-etichetta.test.mjs`, `imposta-etichettatrice.test.mjs`, `catalog.test.mjs`, `zpl.test.mjs`, `stampa-raw-coda.tests.ps1` (da far girare su Windows), `tests/label-catalog.test.ts`.

## Gestionale: etichette dopo il secondo ricontrollo del PC reparto (29/11/2026)

Dal ricontrollo su `dc7826b`, la parte del gestionale (punti 7, 14, 29, 30, 36-42); il pacchetto del ponte è a parte.
- **Righe dell'etichetta sulla Linea** in `lib/label-line.ts`, con prove in `tests/label-line.test.ts`: mentre il ponte può ancora stampare lo stesso invio, nessuna riga dice di stamparla subito.
- **«Il ponte riprova»:** una sola regola per la riga dell'etichetta e per il riquadro «Ultima etichetta» (invio aperto, prima di `notAfter` sull'ora del server). Correzione della voce di sopra: il riquadro «Ultima etichetta» lo diceva per ogni rifiutata; ora, fuori da quella regola, dice «non partita, non stampata» in rosso. Da `85c1c78` vale per ogni «errore» prima della creazione del lavoro (cartella o file del modello, modello diverso, nome non valido, composizione), non solo per «RIFIUTATA»; dal terzo ricontrollo solo con il ponte in stampa automatica sul PC.
- **Etichetta ferma nella coda:** la frase del ponte (anche «Eliminazione in corso») in ogni riga, calcolata una volta; azzurro e verde diventano ambra. Con il ponte che riprova per la coda occupata: toglierla, accendere la Zebra solo quando nella coda non resta nessun lavoro del ponte (neanche «Eliminazione in corso»), niente stampa a mano prima dell'ora. Con il ponte muto: solo toglierla, con la stessa condizione per la Zebra; l'attesa fino a `notAfter` resta com'è finché Teo non decide (F2).
- **«Forse stampata in ritardo»:** campo `lateWarning` del ponte nel segnale di stato, mostrato come riga ambra a parte.
- **File .nlbl diverso:** l'impronta resta legata alle etichette omonime mostrate; la stessa etichetta presa poi dalla cartella o con il codice parte comunque senza stampa automatica. Si azzera con un altro file o dopo l'avvio.
- **Interruttore in Configurazione:**
  - un'accensione senza risposta controlla subito la ricevuta: casella spuntata se salvata e la pagina si rilegge, altrimenti «Accensione da verificare» accanto alla casella; salvata ma rilettura non riuscita: resta da verificare, con il riquadro arancione e «premi Ricarica dati»; alla prima lettura riuscita dopo (anche quella automatica) il riquadro si chiude da solo (`be5e950`);
  - con un'operazione in sospeso e nessuna finestra aperta, il messaggio rimanda al riquadro arancione;
  - una risposta più vecchia di quella mostrata (versione minore) si scarta, e lo spegnimento decide sullo stato più recente (fino al secondo ricontrollo; ora vedi «Ordine delle risposte» sotto).

## Ponte 1.4.5 (29/11/2026)

Dal ricontrollo del PC reparto su main 208d132 (ponte 1.4.4): le correzioni dei file del pacchetto in una sola versione, tranne la regola degli stati e CODA-INVIO-6 (dipendono dalle misure di E5) e la proposta F1 (NON RIPROVA, vedi sotto). `counter.mjs` e il calcolo dei cartoni non cambiano; niente cambia su Zebra, driver o LOGO!; il blocco 1 con `^JUS` non si invia mai.
- **PROVA-ETICHETTA:** in tutti i modi non parte senza una lettura valida del gestionale (non raggiungibile, token rifiutato, token di un'altra linea, nessuna lettura dall'avvio): non si sa se c'è una lavorazione attiva. Con il token di un'altra linea `stato.json` non tiene più la lavorazione dell'ultima lettura.
- **STATO-PONTE:** «Lavorazione del ponte attiva sul gestionale» e, sempre, una riga: le manuali si controllano in Produzione. Riga «Ultima etichetta»: ora (UTC), esito, IDENT. e lotto. Limite: con lo stesso IDENT. l'esito può essere quello di una RIFIUTATA che il ponte ancora riprova o di un invio di prima; l'esito vale dalla riga dell'etichetta sulla Linea.
- **«Ultima etichetta» dopo una rimozione non confermata:** se poi il controllo della coda la trova sparita senza conferma («ESITO INCERTO»), passa da «non stampata» a «incerta» (forse stampata in ritardo: guardare l'applicatore). Prima, dopo 31 minuti, poteva dire «non è stata stampata» e portare a un doppione.
- **Risposte di `stampa-raw.ps1`:** rimozione non confermata e chiusura non riuscita (anche con l'errore 995) entro i 200 caratteri, con «Eliminazione in corso» e «Zebra spenta» prima del nome della coda; gli a capo del catch in `ConvertTo-RigaUnica`, provata in `stampa-raw-coda.tests.ps1`. Nei casi «annullamento non riuscito» e «annullato ma ancora in coda» la causa (eccezione di Windows) può ancora essere tagliata a 200 caratteri: resta l'indicazione per il tecnico.
- **`IMPOSTA-ETICHETTATRICE.cmd`:** modo vuoto, soli spazi o virgolette = «NON MODIFICATO»; alla domanda della coda, soli spazi = Invio (resta la coda di prima).
- **Testi allineati al codice:** l'avviso «in ritardo» cambia anche stato e messaggio finché vale; «esito incerto» nell'etichettatrice solo in automatica.
- **Guida E5:** regole per ZebraDesigner durante E5, code vuote prima di ogni accensione, nessuna lavorazione aperta (anche manuale) prima di PROVA-ETICHETTA; attese prima di un Annulla (PROVA-ETICHETTA circa 25 s, il ponte fino a circa 1 minuto); regola degli stati in due parti; esiti del passo 9 con `PrinterStatus` diverso da Normal; IDENT. lungo con WWWWWWWM e 12345678; cartoni pieni con l'etichetta di prova e prova del nastro come proposte; sezione «Dati delle prove» (da completare con i dati decisi da Teo, F18).
- **Da decidere (Teo), con segnaposto «decisa da Teo il …» nella guida:** cartoni pieni con l'IDENT. di prova (F5); IDENT. lungo con cifre intere e lettere tagliate (F6); prova del nastro a E5 (F7, consigliata dal PC: nessuna prova).
- **Proposta F1 (NON RIPROVA, ramo `claude/ponte-1-4-6-proposta-20261129`), non unita:** errori senza soluzione automatica segnati «NON RIPROVA» e non riprovati. Nei testi nessun numero di versione finché Teo non dice sì (F1); il ramo porta oggi il numero provvisorio 1.4.7 (rinumerato il 29/11/2026, perché la 1.4.6 è la versione delle correzioni), con uno ZIP che non vale per E5. Se Teo dice sì, si ribasa sull'ultima versione con il primo numero libero.
- Test: `bridge/tests/printer.test.mjs`, `prova-etichetta.test.mjs`, `imposta-etichettatrice.test.mjs` (anche ASCII e CRLF di tutti i `.cmd` e `.ps1`), `stampa-raw-coda.tests.ps1` (da far girare su Windows).

## Gestionale: etichette dopo il terzo ricontrollo del PC reparto (29/11/2026)

Dal ricontrollo su `208d132`, la parte del gestionale (B1, C1-C7); i file del ponte sono a parte.
- **Righe della Linea** (`lib/label-line.ts`): con il ponte in anteprima o spento sul PC mai «il ponte riprova» (riga e «Ultima etichetta»); «Toglierla (Annulla)» solo per «RIFIUTATA:», gli altri errori con la causa intera (fino a 200 caratteri) e la frase della coda; «forse stampata in ritardo» solo per un invio partito verso la coda e non più nuovo dell'avviso, con IDENT. e lotto da cercare sull'applicatore. Nessuna riga dice di accendere la Zebra con un lavoro del ponte in coda, anche «Eliminazione in corso».
- **Messaggi «NON RIPROVA:»**, preparati e inattivi finché Teo non approva la proposta F1 (NON RIPROVA, ramo `claude/ponte-1-4-6-proposta-20261129`): la pagina li mostra come «non partita, non stampata» e con la riga rossa «il ponte non la riprova: stamparla da ZebraDesigner e avvisare l'amministrazione». I ponti 1.4.4, 1.4.5 e 1.4.6 non li scrivono, quindi con loro non cambia niente.
- **Ordine delle risposte** (`lib/response-order.ts`): si scarta solo una risposta superata da un'altra più nuova arrivata nel frattempo; un archivio riportato indietro sul server si mostra senza ricaricare la pagina.
- **Prove:** `tests/label-line.test.ts` con i messaggi veri del ponte e gli stati veri (stampa spenta, riaccesa, lavorazione chiusa, file diverso); `tests/response-order.test.ts`; `tests/ui/linea.mjs` blocco 9 in try/finally (stampa automatica rispenta e dispositivo revocato anche dopo un errore, prova con `LINEA_ERRORE_FORZATO=1`); `tests/ui/smoke.mjs` con l'accensione salvata e la rilettura fallita.
- **Da sapere (Teo):** spenta e riaccesa entro 10 minuti dall'avvio o dal cambio di IDENT., la stampa automatica rimanda lo stesso invio, che il ponte può ancora stampare.

## Ponte 1.4.6 (29/11/2026)

Dal ricontrollo del PC reparto su main f71934a (ponte 1.4.5): le correzioni dei file del pacchetto in una sola versione. Fuori: la regola degli stati e C15 (dopo le misure di E5, prima del passo 8) e la proposta F1 (NON RIPROVA, ramo `claude/ponte-1-4-6-proposta-20261129`; il suo numero provvisorio 1.4.7 non vale finché Teo non dice sì (F1)). `counter.mjs` e il calcolo dei cartoni non cambiano; niente cambia su Zebra, driver o LOGO!; il blocco 1 con `^JUS` non si invia mai.
- **`STATO-PONTE.cmd`, «Ultima etichetta»** (R36-PONTE-1): un errore prima dell'invio (senza NON RAGGIUNGIBILE, ESITO INCERTO o CODA BLOCCATA), in automatica e con la lavorazione dell'invio ancora attiva sul gestionale, dice «NON ANCORA PARTITA: il ponte la riprova finché vale l'invio (non è l'esito)»; altrimenti «non partita, non stampata». In fondo l'id dell'invio («, invio S2:1»). In modalità spenta «non mostrata in modalità spenta (vedere ponte.log)», non «nessuna». Con una lettura del gestionale non valida, una riga «Lavorazioni del ponte sul gestionale: non lette (causa): PROVA-ETICHETTA non parte.».
- **`PROVA-ETICHETTA.cmd`** con il token rifiutato dice «il gestionale rifiuta il token del ponte (401)…» invece di nominare la lavorazione dell'ultima lettura.
- **`IMPOSTA-ETICHETTATRICE.cmd`** con un modo scritto male (per esempio «automatik») risponde «NON MODIFICATO: modo non valido…» senza chiedere cartella e coda; maiuscole e minuscole valgono uguale.
- **Risposte di `stampa-raw.ps1`** dopo un invio non completo: la causa è l'eccezione interna di Windows (`Get-CausaEccezione`, senza il testo di PowerShell sulla chiamata di Send), in fondo e accorciata (`Join-Causa`) perché tutto resti entro 200 caratteri (197/200/200 con «TERMICO DIRETTO»); «Zebra spenta» prima del nome della coda, l'errore di AbortPrinter prima della causa; anche «etichetta non tolta» con «Eliminazione in corso» prima del nome della coda. Con una coda di 64 caratteri ESITO INCERTO, CODA BLOCCATA e «Zebra spenta» restano nei primi 200.
- **Log:** quando una rimozione non confermata diventa «incerta» (sparita dalla coda), un ALLARME con id e IDENT. dell'etichetta.
- **«Forse stampata in ritardo» (L6):** un invio riuscito non toglie più l'avviso `lateWarning`, che resta i suoi 30 minuti (riga a parte della pagina Linea); il riquadro «Etichettatrice» si comporta come nella 1.4.5 e torna «Pronta» al primo invio riuscito (stato e messaggio dell'avviso solo se è più nuovo dell'ultimo invio riuscito). Le varianti del riquadro restano una decisione di Teo (F15).
- **Invio scaduto dopo un errore prima dell'invio** (L3-PONTE): «scaduta» tiene la causa dello stesso invio («Ultimo errore: il modello sul PC è diverso da quello del catalogo…»), entro 200 caratteri, per un invio arrivato tardi o scaduto prima di partire; «Superata da un invio più recente…» resta senza la causa.
- **Guida E5:** esito dalla riga dell'etichetta sulla Linea; «in attesa del ponte» e «non ancora partita» non sono esiti; STATO-PONTE solo per l'invio della lavorazione in corso e mai con «NON ANCORA PARTITA» (ora UTC: in inverno un'ora meno dell'italiana); attese di 2 minuti invece di 1; con la lavorazione aperta, dopo lo spegnimento 2 minuti e l'esito prima di ZebraDesigner, mai riaccendere prima dell'ora dell'invio (comportamento di oggi; F17 aperta); IDENT. di prova al primo numero libero (almeno PROVA20 se si rifà il passo 6); dati delle prove con un modello «ok» o «avviso» nel gestionale dopo l'import, mai «bloccata» né il 188/VIG, segnaposto «Dati delle prove, decisi da Teo il …» (F18).
- **Non fatto:** `lateWarning` con l'IDENT. (facoltativo: cambierebbe il contratto con il gestionale).
- Test: `bridge/tests/printer.test.mjs`, `prova-etichetta.test.mjs`, `imposta-etichettatrice.test.mjs` (148 prove del ponte); `stampa-raw-coda.tests.ps1` con le prove nuove di `Get-CausaEccezione` e `Join-Causa` (da far girare su Windows: qui non c'è PowerShell).

## Gestionale: etichette dopo il quarto ricontrollo del PC reparto (29/11/2026)

Dal ricontrollo su `f71934a`, la parte del gestionale (L1-L4, R37-INTERRUTTORE-3 e 4, il «Ripeti» di be5e950, R37-SMOKE-40C, R37-C6-PROVE); i file del ponte sono a parte.
- **Stampa automatica spenta con una lavorazione aperta** (L1, `lib/label-line.ts`): lo spegnimento non chiude l'invio già fatto. Con il ponte in automatica sul PC, prima dell'ora dell'invio e con l'invio non ancora chiuso (rifiutata, errore prima dell'invio, mai ricevuto) la riga è ambra: aspettare 2 minuti dallo spegnimento e guardare «Ultima etichetta»; non riaccendere prima dell'ora dell'invio con quella lavorazione aperta, o il ponte la stamperebbe anche lui. Altrimenti la riga di oggi. La conferma dell'accensione lo dice se c'è una lavorazione aperta con un invio ancora valido. Anche la riga della coda occupata ricorda i 2 minuti e l'ora.
- **Esito dello stesso invio a stampa spenta** (L2): «etichetta inviata (IDENT. …)» in verde; con esito incerto o «forse stampata in ritardo» ambra, guardare l'applicatore con IDENT. e lotto prima di ZebraDesigner.
- **Causa nella riga rossa** (L3): un errore prima dell'invio, dopo l'ora dell'invio, dice la causa («etichetta NON stampata (…): stampare da ZebraDesigner.») finché il ponte non segna l'invio «scaduto» (subito alla sua lettura dopo; con il ponte muto resta); poi la causa resta in «Ultima etichetta» (ponte 1.4.6: «Ultimo errore: …»).
- **Ponte muto con l'ultima modalità anteprima o spenta** (L4): prima dell'ora dell'invio «non stamparla a mano prima delle hh:mm» (un ponte ripartito in automatica stamperebbe lo stesso invio), dopo come oggi.
- **Operazioni in sospeso** (`components/stabilimento-app.tsx`):
  - una verifica che finisce dopo un'altra verifica non riapre il riquadro arancione a pagina aggiornata;
  - lo spegnimento confermato (salvato, già spenta o riletta spenta) chiude un'accensione in sospeso se la versione del server ha superato la sua, così la riaccensione accende al primo clic;
  - «Scarta» su un'operazione già salvata rilegge prima la pagina: se la rilettura non riesce resta da verificare con il messaggio «già salvata sul server (non scartata)…», mai la casella spenta senza nota;
  - la rilettura, la verifica e «Scarta» non chiudono il riquadro mentre parte «Ripeti la stessa operazione».
- **Prove:** `tests/label-line.test.ts`, `tests/response-order.test.ts` (6 casi), `tests/ui/linea.mjs`, `tests/ui/smoke.mjs` (blocchi 40d-40g; il messaggio di 40c si controlla subito, prima della pausa).
- **Da decidere (Teo), aperta:** F17, stampa spenta e riaccesa prima dell'ora dell'invio con la stessa lavorazione aperta. A) come oggi: il ponte stampa l'invio non chiuso, con gli avvisi sopra; B) lo spegnimento chiude l'invio (campo nuovo), poi ZebraDesigner fino al cambio di IDENT. Fino alla risposta vale A; con A e con B restano i 2 minuti di attesa.

## Gestionale: etichette dopo il quinto ricontrollo del PC reparto (29/11/2026)

Dal ricontrollo su `067eb2f`, solo le parti fuori dallo ZIP. Lo ZIP del ponte 1.4.6 non cambia.
- **Prossima versione del ponte (1.4.8, una sola, primo numero libero: la 1.4.7 è del ramo della proposta F1):** P2 (frase della guida sull'avviso «forse stampata in ritardo» che resta 30 minuti, con l'ora), NUOVO-L6-OROLOGIO (riquadro «Etichettatrice» con l'orologio del PC indietro), P8 (dove leggere l'ora dell'invio prima di riaccendere), P9 (testo del contratto per «Superata…»), P10 (la guida non accetta più un ponte 1.4.5), NUOVO-GUIDA-DATI-PROVE (modello «ok» o «avviso» dopo l'import), la frase della guida a :140 e :285 per il ponte muto («Ultima etichetta» non si vede: guardare l'applicatore, come dice la riga della Linea); guida E5, cartoni di prova: con il passo 2 i cartoni di una lavorazione di prova chiusa con il carico automatico vanno da soli agli ordini in attesa; prima di chiudere una prova con cartoni spegnere il carico automatico o controllare «Ordini e disponibilità»; «Correggi cartoni» rimette i cartoni prenotati «da produrre» ed è rifiutato se un ordine è pronto; insieme alla regola degli stati (F13) e a C15, dopo le misure dei passi 5b e 6 di E5 e prima del passo 8. Nessuno ZIP solo per uno di questi.
- **Avviso «forse stampata in ritardo»** sulla Linea con l'ora dell'avviso (ora italiana, con i secondi) e «resta 30 minuti, anche dopo un'etichetta uscita»: dal ponte 1.4.6 è l'ora a dire se l'avviso è nuovo (il riquadro «Etichettatrice» torna «Pronta»).
- **Ore scritte per eccesso al minuto** («fino alle», «non prima delle»): un invio che scade alle 09:10:37 si scrive 09:11.
- **Stampa spenta con il ponte muto**: la riga dice di guardare l'applicatore (IDENT. e lotto) dopo 2 minuti, perché «Ultima etichetta» non si vede; con un catalogo cambiato dopo lo spegnimento niente «Non riaccendere…» (riaccesa, l'invio non ripartirebbe).
- **Conferma dell'accensione** calcolata con l'ora del server dell'ultima lettura, se c'è.
- **Operazioni in sospeso:** una verifica che arriva dopo la chiusura dell'operazione (per esempio dopo «Ripeti» o uno spegnimento riuscito) non cambia più niente.
- **Non fatto:** LINEA-NOTAFTER-INVIO (facoltativa, conta dopo E5). Rischio: un invio partito poco prima di `notAfter` può durare fino a 60 s, quindi nei primi 2 minuti dopo `notAfter` la riga può già dire di stampare da ZebraDesigner mentre l'etichetta sta ancora uscendo (doppione se la si stampa a mano). Si fa con la 1.4.8.
- **Prove:** `tests/label-line.test.ts` (ora per eccesso, avviso con l'ora, ponte muto, catalogo cambiato, IDENT. cambiato a stampa spenta, conferma e scelta dell'ora con `confirmNow`); `tests/ui/smoke.mjs` con «già spenta» (409) e spegnimento con lettura in sospeso, verifica in volo durante «Ripeti» e una ricevuta che arriva dopo lo spegnimento, server letto dal Node invece di `waitForFunction` con funzioni asincrone.

## Gestionale: etichette dopo il sesto ricontrollo del PC reparto (30/11/2026)

Dal ricontrollo su `3b221e3`, solo le parti fuori dallo ZIP. Lo ZIP del ponte 1.4.6 non cambia.
- **Verifica durante «Ripeti la stessa operazione»:** una ricevuta «non salvata» o una verifica fallita mentre «Ripeti» è in corso non cambiano più il chip in alto né l'errore: decide l'esito di «Ripeti».
- **Conferma dell'accensione:** i testi dicono «ora del server dell'ultima lettura»; la pagina Linea aggiunge il tempo passato dall'ultima lettura, la conferma no (con una lettura vecchia avvisa di più).
- **Prove:** `tests/ui/smoke.mjs` 40l (ricevuta «non salvata» letta prima di «Ripeti» e arrivata dopo il suo successo: chip «Salvato») e 40m (verifica in 503 durante «Ripeti» poi riuscito: nessun errore); provate senza ciascuna guardia di `checkPending` (rosse quelle attese). Senza `!sending.current` nel ramo «non salvata» di `checkPending` nessuna prova diventa rossa: cambia solo il chip durante «Ripeti» («Da verificare» invece di «Salvataggio in corso…»).
- **Rischio noto** (già su 3b221e3): una lettura che fallisce mentre «Ripeti» è in corso (quella della verifica, un evento «online» o il ritorno alla pagina) lascia l'avviso rosso anche dopo il successo, fino alla lettura dopo; i dati sono giusti.

## Gestionale: avviso del ponte muto all'avvio (30/11/2026)

Da un'osservazione del PC reparto sulla linea (ponte fermo per una finestra della console chiusa, causa non nota, poi riavviato con l'ok di Teo). Solo gestionale: lo ZIP del ponte 1.4.6 non cambia.
- **Avviso all'avvio:** avviando una lavorazione da fotocellule (finestra di avvio del gestionale con «Fotocellule tramite ponte», e app Linea) con il ponte che non risponde (nessun segnale, o l'ultimo più vecchio di 30 s, come «Ponte non risponde»), sopra il pulsante di avvio compare «Il ponte non risponde: i cartoni non verranno contati finché non compare «Ponte agganciato». Avvia la linea solo dopo.». Non blocca l'avvio: bloccarlo è una decisione di Teo, aperta. Mai in modalità prova. Funzione `startBridgeWarning` in `lib/live.ts`, prove in `tests/live.test.ts`, `tests/ui/smoke.mjs` e `tests/ui/linea.mjs`.
- **Perché:** alla ripartenza il ponte legge prima il LOGO! e mette l'aumento in una riga «non attribuiti», poi segue la lavorazione da 0: i cartoni fatti tra l'apertura e l'aggancio non sono della lavorazione, e un CHIUDI a ponte spento non arriva.
- **Per il ponte 1.4.8** (con gli altri punti della 1.4.8, dopo le misure di E5 e prima del passo 8): P-SEGNALE (nella riga «Arresto pulito» il nome del segnale arrivato, per esempio finestra chiusa o Ctrl+C); P-FINESTRA (nella finestra dell'avvio automatico un testo visibile «non chiudere questa finestra durante la produzione», e cosa succede se si chiude); P-RENAME (riprova breve su EPERM, EBUSY ed EACCES per i rename di `stato.json` e della rotazione del log; una rotazione non riuscita non fa mai uscire `run()`); una prova del ponte con cartoni fatti a ponte fermo dopo l'apertura della lavorazione.

## Prova finale E5, parte 1 (30/11/2026)

Fatta dal PC del reparto con Teo presente, a linea ferma, con il ponte 1.4.6 (ZIP `FBB071E3…`) e il gestionale pubblicato in quel momento. Dettagli e misure restano sul PC del reparto; qui solo l'esito, senza dati di produzione.
- **Installazione della 1.4.6 (passi 1-5):** riuscita, con copia di riserva della 1.3.1 e prove della coda finta sul PC (46/46). Il ponte ha ripreso il suo archivio senza perdere eventi.
- **Catalogo delle etichette:** importato da Teo. Il 188/VIG era bloccato per la durata (15 mesi nel modello, 12 nella scheda): F4 decisa, 15 mesi; restano da fare la scheda del 188 e un nuovo import.
- **5b e passo 9 a Zebra spenta:** riusciti. «NON RAGGIUNGIBILE», etichetta tolta dalla coda, la Linea dice «NON stampata», nessun nuovo tentativo dello stesso invio.
- **Passo 6 (Zebra appena riaccesa):** STOP. Esito «INVIATA … (stati: nessuno)», ma l'etichetta è uscita solo minuti dopo, quando la Zebra è stata sbloccata. Causa del blocco non trovata.
- **Passi 8 e 9 fatti lo stesso con la 1.4.6, per scelta di Teo** («B: automatica adesso»), sapendo che mancavano alcune condizioni del passo 8 (regola degli stati, IDENT. lungo su 245 e 243, passo 7, regola del nastro). **Passo 9 a Zebra accesa (riaccesa poco prima): FALLITO.** Il gestionale e la Linea dicevano «INVIATA» e «pronta», ma dalla Zebra non è uscito niente. Il lavoro è uscito dalla coda di Windows e poi si è perso: la Zebra, letta dopo, era vuota. Causa non trovata.
- **Dopo, con la Zebra non riaccesa:** Teo ha confermato uscite subito e giuste solo le etichette di prova 01 e 02 del ponte. La 03 e la 024 sono state inviate, ma la loro uscita non è confermata; la 024 aveva lo stesso testo «INVIATA … (stati: nessuno)» della P12, che si è persa. Lettura veloce della coda per una stampa buona: il lavoro resta in coda circa 0,5-1 s, con «Printing, Retained» per circa 0,5-0,65 s.
- **Cosa vuol dire:** «INVIATA» dice solo che il lavoro ha lasciato la coda di Windows, non che l'etichetta è stampata. Lo stesso testo («INVIATA … uscita dalla coda in 0,6 s (stati: nessuno)») è venuto da un'etichetta uscita, da una tenuta e da una persa. Tutti e due i guasti sono avvenuti poco dopo una riaccensione della Zebra (ipotesi non provata: la prova a Zebra appena riaccesa non è stata fatta, Teo: «No, basta così»). «PrinterStatus» di Windows era «Normal» anche a Zebra spenta e bloccata.
- **Decisioni di Teo del 30/11/2026:** F7 (b) nessuna prova del nastro; F8 30 s; F9 6a no; F10 due stampe in più; F11 Teo; F18 007/H. (F14 non serve più per una misura del PC, non per una decisione di Teo.) **Stampa automatica lasciata ACCESA** per la produzione del giorno dopo («No, lasciala accesa»), contro il consiglio del PC di spegnerla e stampare da ZebraDesigner. **Testo dell'etichetta spostato di 3 mm a destra** (`^LS35` al posto di `^LS0`) su tutte le etichette («S3, 3 mm»): provato solo sul 007/H; il margine destro va controllato modello per modello; come farlo (impostazione in Configurazione o altro) lo approva Teo.
- **Regole d'uso date dal PC a Teo per gli operatori, con la stampa automatica accesa:** dopo l'avvio o un cambio di IDENT. aspettare che l'etichetta esca e controllare prodotto, lotto, scadenza e IDENT. prima di far partire la linea; se entro un minuto non esce niente, anche con «pronta», stamparla da ZebraDesigner; IDENT. corto; 012 e 188/VIG da ZebraDesigner; mai chiudere la finestra del ponte. Con la ristampa attiva l'applicatore ripete l'ultima etichetta stampata.
- **Decisioni nuove o da rivedere (Teo):**
  - C1: lettura dello stato della Zebra (`~HS`) e del contatore etichette nel ponte, solo in lettura, per confermare che l'etichetta è uscita; senza conferma niente «pronta» e allarme «Etichetta NON uscita» sulla Linea.
  - F13 da ripensare con le misure: un lavoro sparito prima della prima lettura può essere una stampa buona; con la regola proposta (lavoro mai visto = incerto) ogni stampa buona risulterebbe incerta.
  - F20: avvio con il ponte muto, solo avviso o blocco.
  - Avviso della PR 44: testo (R44-TESTO) e posizione nella finestra di avvio (R44-POSIZIONE), aperti.
  - F6 allargata: in 90 dei 101 modelli l'IDENT. e l'EAN hanno le stesse posizioni del 007/H, dove un IDENT. di 6 caratteri (PROVA2) copre con il sesto carattere l'«8», la prima cifra dell'EAN. Quanti caratteri entrano non è misurato; per ora la regola prudente è al massimo 4. Limite per modello nel gestionale, oppure codice a barre spostato nel modello.
  - Prova della stampa automatica a Zebra appena riaccesa: non fatta.
- **Per il ponte 1.4.8** (oltre ai punti già in elenco): C1 se Teo lo approva; la regola degli stati (F13) rifatta sulle sequenze di stati misurate; passi 6 e 9 della guida riscritti (superato = una sola etichetta uscita con quell'IDENT., lotto e scadenza); C5 se Teo approva il modo: spostamento orizzontale in mm in Configurazione, applicato in composizione al posto di `^LS0` senza cambiare i file dei modelli, con collaudo da una stampa di prova. Ogni formato del ponte deve mandare il suo `^LS` esplicito, altrimenti un `^LS35` mandato da ZebraDesigner si somma.
- **Avviso del ponte muto all'avvio (PR 44), correzioni senza decisioni:** niente lampo dell'avviso all'apertura della finestra di avvio (si aspetta una lettura fresca, al più 10 s) e orologio della finestra a 5 s (`startWarningReady` in `lib/live.ts`); scelta del conteggio controllata; più prove (`tests/live.test.ts`, `tests/ui/smoke.mjs`, `tests/ui/linea.mjs`).

## Magazzino: inventario iniziale da Excel (01/12/2026)

Richiesta del PC reparto con l'ok di Teo («Sì, chiedilo», 01/12/2026); l'ok all'unione e alla pubblicazione resta di Teo. Serve per caricare la merce già in cella prima del gestionale, così lo scarico alla partenza (con il numero della fattura accompagnatoria come documento) parte da giacenze vere.
- **Dove:** Magazzino → Giacenze e lotti → «Inventario da Excel», solo amministrazione (in modalità prova resta nel browser). Modello .xlsx con Codice articolo, Lotto, Scadenza (gg/mm/aaaa), Quantità, Area, Note (tutte di testo tranne la quantità); si leggono .xlsx e .csv con gli stessi limiti del catalogo (5 MB, 350 righe).
- **Anteprima** (`planInventoryImport` in `lib/domain.ts`, la stessa che il server rifà): riga per riga e totali per articolo. Errori della riga: articolo non nel catalogo; codice o lotto non di testo; lotto vuoto, oltre 80 caratteri o trasformato in numero da Excel («261130,0», «2,6113E+05»; un lotto come «2411E2» resta valido, come nel carico manuale); scadenza non valida (facoltativa solo per gli imballaggi); quantità non intera o minore di 1; area sconosciuta (vuota = area di produzione); scadenza diversa da quella già nota per lo stesso articolo e lotto (lotti, lavorazione in corso e lavorazioni chiuse, come il carico manuale; la scadenza vuota si confronta solo per gli imballaggi); **lotto della lavorazione aperta** (i suoi cartoni entrano alla chiusura: errore, non si scavalca); righe doppie nel file e scadenze diverse dello stesso lotto nel file; celle con una data, un collegamento, un errore di Excel o una formula senza valore salvato (le formule con il valore salvato si usano); note oltre 300 caratteri per riga o 20.000 in tutto il file. Con un errore non si carica nessuna riga.
- **Lotto già presente con giacenza** (per esempio la produzione contata dalle fotocellule) **o già in un inventario caricato prima** (anche se oggi è a zero: la merce può essere partita): avviso, e la riga non si carica salvo «Carica comunque» su quella riga. I motivi (scaduta, sempre per prima; lotto presente con giacenza; lotto già in un inventario) sono contati, scritti e salvati a parte, anche nel testo «già caricato». L'elenco dei lotti degli inventari tiene al massimo 3.000 voci (una voce ripresa torna in fondo): se perde le più vecchie, l'anteprima dice che i controlli degli inventari più vecchi non valgono più.
- **Limite noto dell'anteprima:** vede lo stato operativo, non i lotti esauriti già archiviati. Se uno di questi ha un'altra scadenza, lo dice il server alla conferma e non si carica niente.
- **Merce già scaduta: decisione di Teo del 01/12/2026, «Non caricarla».** Una riga scaduta non si carica mai, nemmeno con «Carica comunque» (l'anteprima non lo offre); l'anteprima e lo storico la dicono «Scaduto: non caricato». Il caricamento come merce bloccata non c'è più.
- **Conferma:** una sola azione `inventory.import`, un solo evento nello storico (Magazzino) con un movimento `receive` per ogni riga caricata, nome del file, responsabile obbligatorio e «Ho contato i cartoni reali» obbligatorio. Lo storico tiene tutto: righe caricate e non caricate (con il motivo), con le loro note. **Un dettaglio oltre 4.000 caratteri** (`AUDIT_DETAIL_MAX`, il limite del ripristino del backup) **va su più righe dello stesso evento**, per ogni operazione: stessa operazione, ora e autore, id con lo stesso inizio, «(1/n, continua)» sulla prima e «(continua k/n · titolo dell'evento)» sulle altre (una riga trovata con la ricerca dice a quale evento appartiene), divise dopo «; » o un a capo, poi dopo «, », poi a uno spazio, mai dentro un'emoji, movimenti solo sulla prima riga. «Attività recenti», la Panoramica e ogni conteggio «N operazioni» contano gli eventi, senza le righe «(continua …)»; la ricerca nello storico le trova tutte. Nel database la colonna `continuation` di `workspace_audit` (migrazione nuova `0003_audit_continuazioni`, con indice e con le righe già scritte riconosciute dal dettaglio) le segna; si calcola dal dettaglio anche nel ripristino del backup, che non cambia formato. Così anche l'assegnazione FEFO di un ordine grande resta intera nello storico. Nello stato restano solo impronta e conteggi degli ultimi 50 inventari. L'impronta del contenuto (righe senza note, in qualsiasi ordine; quantità e area contano) è salvata: lo stesso inventario non si carica due volte, anche con un altro nome del file, e l'anteprima lo dice prima della conferma, senza pulsante. Articolo e lotto di ogni riga valida restano ricordati per l'avviso «già in un inventario», tranne le righe scadute, che non entrano mai in magazzino. La ricerca dell'archivio degli ordini è tagliata a 4.000 caratteri, come il ripristino del backup accetta. Carico manuale, ordini, carico della produzione e scarico non cambiano.
- **Prove:** `tests/inventory.test.ts` (lettura del file e celle sbagliate, anteprima, azione, ripetizione e impronta, scaduti non caricati, lotto presente o già inventariato, lavorazione aperta e chiusa, storico diviso su più righe senza perdite né mezze emoji, ordine FEFO di 300 lotti e inventario di 350 righe con note esportati e ripristinati con i movimenti contati una volta, permessi, archivio); `tests/ui/smoke.mjs` (modello, anteprima con un errore, file corretto, conferma, giacenze aggiornate, stesso file di nuovo senza pulsante).

Note del registro, stessi giorni:
- Teo ha scritto in chat il 30/11/2026 che sono uscite tutte e due le etichette di prova 64 e 65 sull'articolo 232.
- 01/12/2026: dopo la riaccensione della Zebra la prima etichetta automatica è uscita regolarmente (dal PC reparto). È il primo caso buono dopo una riaccensione, contro i due falliti del 30/11.
- Spostamento di 3 mm (C5): scelta la strada veloce (^LS35 al posto di ^LS0 direttamente nei modelli .zpl, poi un nuovo import del catalogo delle etichette), **cambio SOSPESO fino alle prove di stampa**: nessun modello in uso è cambiato, e una stima del PC reparto dice che ^LS35 potrebbe tagliare «COD.xxx» su fino a 22 modelli. Per ora l'impostazione in Configurazione non serve; se mai si aggiunge, deve partire da 0, altrimenti lo spostamento si somma.

**Pubblicazione della PR 47 (quando Teo dà l'ok):**
- c'è la migrazione nuova `0003_audit_continuazioni`;
- prima di pubblicare si scarica un backup completo;
- si pubblica solo con il flusso «Pubblica su Cloudflare»: lo script applica le migrazioni PRIMA del codice e si ferma se un passo non riesce;
- mai `wrangler deploy` a mano fuori dallo script: il codice nuovo senza la `0003` risponde 500;
- nel log di Actions si controlla che «0003_audit_continuazioni» risulti applicata.

## Ordini: foglio di preparazione da stampare (02/12/2026)

Richiesta di Teo dal PC reparto («opzione A»: in cella entra solo carta, stampata in ufficio). **Da confermare da Teo; nessuna unione senza il suo ok.** Solo interfaccia: niente cambia nel dominio, nello stato o nelle API. Decisione di Teo: «è importante che gli diamo da cercare il lotto che scade prima».
- **Funzione** `lib/pick-list.ts`: righe aperte dell'ordine (richiesto − partito), in ordine codice articolo → scadenza (prima quella che scade prima, senza scadenza in fondo) → area, con l'area su ogni riga (sul lotto scaduto, con poco spazio, l'area si toglie); i codici si confrontano anche esattamente (T01 e T1 restano due articoli). Per ogni riga:
  - titolo grande dell'etichetta del cartone: dalle lavorazioni del lotto, trovate per articolo, codice e scadenza (anche dopo uno spostamento d'area); titoli diversi: «etichette diverse: …»; senza lavorazioni (anche archiviate dopo 30 giorni) l'unico titolo del catalogo, oppure «titolo non certo: …» con tutti i titoli dell'articolo;
  - nome del gestionale, lotto, scadenza come sull'etichetta, area, quantità (per unità diverse da CRT anche cartoni e sciolti; i totali degli sciolti sono per unità, mai sommati tra unità diverse);
  - «SCADE PRIMA» sulla prima riga dell'articolo con una scadenza valida (mai su «senza scadenza» né su un lotto scaduto);
  - **lotto scaduto** (assegnato prima e scaduto alla stampa): al posto della scadenza, in un riquadro, «LOTTO SCADUTO: NON PREPARARE, AVVISA L'UFFICIO»; nella copia dell'ufficio anche «annullare il residuo e reinserire l'ordine». Righe, cartoni e sciolti in testa e «Cartoni contati» del controllo finale contano solo le righe da preparare; con lotti scaduti la testa dice «N righe da preparare · … (+ 15 CRT di lotti scaduti: non preparare)»;
  - nota «lotto più vecchio già prenotato (ordine …)» solo se quel lotto non ha merce libera;
  - per la copia dell'ufficio, i lotti dello stesso articolo che scadono prima di una riga ancora da preparare ma non sono sul foglio, con le quantità per motivo (liberi, prenotati da un altro ordine, bloccati, scaduti). Le righe già partite non contano.
- **Scadenza sul cartone:** il foglio non dice quale data è stampata sui cartoni (dalle lavorazioni non si ricava in modo sicuro: archivio dopo 30 giorni, catalogo reimportato, lotti continuati, stampa a mano). Al suo posto, nel riquadro in alto, la frase fissa «SE LA SCADENZA SUL CARTONE È DIVERSA, CONTA IL LOTTO: AVVISA L'UFFICIO.». Seguito possibile, in una PR del dominio: salvare nel lotto la scadenza stampata.
- **Foglio** `components/pick-sheet.tsx`: A4 verticale, pagine divise dal programma (4 righe di 47 mm per pagina, 2 sull'ultima con il controllo finale), testa di tre righe fisse (data, ordine e «pag. x di y»; righe e cartoni da preparare; data e ora di stampa come versione) e «riga n di N», copie CELLA e UFFICIO in ogni stampa; testo nero peso 400, linee spesse; codice, lotto e quantità su una riga sola in colonne fisse (circa 30 pt; il carattere scende secondo una stima prudente della larghezza, 0,72 em per maiuscole, cifre e «/», M e W di più, che resta sopra le misure vere in Edge, Arial e DejaVu Sans; se nemmeno a 14 pt un testo entra si vede «…» e il testo intero è ripetuto sotto); scadenza circa 24 pt, il resto almeno 14 pt; area, cartoni e sciolti su una riga che non si taglia. Cosa entra in una riga lo decide `pickRowLayout` (provato in `npm test`): con poco spazio si toglie prima il titolo, poi «etichette diverse» (prima accorciata in «ETICHETTE DIVERSE»), la nota del lotto più vecchio (la copia dell'ufficio lo elenca comunque) e per ultimo il testo intero; sul lotto scaduto, che non si prepara, anche l'area prima del testo intero; mai il nome del gestionale. Sul lotto scaduto l'avviso è a 16 pt su due righe e codice, lotto e quantità al massimo a 24 pt, per stare nell'altezza della riga. Controllo finale compatto (Differenze accanto al titolo, tre righe di caselle). Allegato dell'ufficio diviso in pagine per altezza; codice e lotto lunghi senza spazi vanno a capo nella cella. Cartello ordine A4 orizzontale con un pulsante a parte: il cliente è il testo più grande (al massimo 2 righe), poi la destinazione (al massimo 2 righe) e il numero dell'ordine. Pagine con nome (`@page pick`, `@page sign`): la stampa di «Produzione del giorno» non cambia.
- **Pulsanti:** «Foglio di preparazione» e «Stampa cartello ordine» sugli ordini aperti; «Stampa fogli di oggi, domani e senza data» nella barra degli ordini, attivo solo dopo la lettura dei dati: ordini da preparare con data fino a domani e quelli senza data (decisione di Teo: la data dell'ordine diventa facoltativa, «Data consigliata»; il giorno vero lo sceglie il magazziniere); salta quelli già mandati in stampa o chiede se ristamparli; promemoria «mandato in stampa il … alle …» solo nel browser. Sul foglio e sul cartello «Data consigliata gg/mm/aaaa» o «Senza data», con `orderDateText` della PR 51 (data facoltativa). Visibili anche al laboratorio: solo lettura. Conferma prima di «Segna pronto» (scheda e «Da fare adesso»); nella «Registra la partenza» la frase sulle quantità della fattura o del DDT, con il precompilato di prima.
- **Controllo di stampa ed esempi** (`tests/ui/foglio-stampa.mjs`, da lanciare a mano come `smoke.mjs`, non fa parte di `npm test`): per ordini di 1, 2, 3, 5, 6 e 30 righe e per un ordine con lotti scaduti ogni pagina e ogni riga stanno nella loro altezza, e codice, lotto e quantità stanno nella colonna (o mostrano «…» con il testo intero nella riga). Il controllo gira con tre caratteri: quello del sito (qui Inter; in Edge sul PC reparto Segoe UI, Arial solo se manca), Liberation Sans (stesse misure di Arial) e DejaVu Sans (più largo); in fondo alla pagina restano almeno 5 mm, 3 mm e 0 mm liberi. L'ultima pagina con 2 righe, testa di tre righe e sciolti di due unità ha oggi 6,5 mm liberi con tutti e tre. Esempi con dati inventati in `docs/esempi/`: `foglio-30-righe-PROVA.pdf` (codici di 7-8 caratteri con «/», sciolti in PZ e KG, un lotto spostato d'area, un lotto più vecchio con un codice di 21 caratteri nell'allegato, due copie), anteprime PNG (dal 03/12 la copia della cella è quella semplice, sezione sotto), `foglio-lotto-scaduto-cella-PROVA.png` e `-ufficio-PROVA.png` (lotti che scadono domani, stampati con l'orologio del browser 3 giorni avanti: uno con codice e lotto troppo larghi e uno con codice corto; totali solo delle righe da preparare), `cartello-ordine-PROVA.pdf` e `.png`.
- **Consegna o ritiro** (PR 51, unita): sul foglio, sotto il cliente, in grande e in un riquadro «CONSEGNIAMO NOI» con l'indirizzo di consegna oppure «RITIRA IL CLIENTE»; sul cartello il modo su una riga e l'indirizzo sotto (al massimo 2 righe). Si leggono da `order.delivery` e `order.deliveryAddress` (`pickDelivery` in `lib/pick-list.ts`); gli ordini di prima, senza la scelta, mostrano la destinazione scritta allora. La stampa non salva niente: il controllo della versione della pagina (PR 51) non la blocca.
- **Prove:** `tests/pick-list.test.ts` (ordine codice → scadenza con lo stesso articolo in due aree, «SCADE PRIMA», lotto scaduto con `applyAction` e totali solo delle righe da preparare, residuo dopo una partenza parziale, unità non CRT e sciolti per unità, T01 e T1, titolo dalla lavorazione dopo `lot.transfer`, «etichette diverse», «titolo non certo», nota del lotto più vecchio con scadenza e blocchi, lotto liberato dopo l'ordine, righe già partite, lotti per l'ufficio con le quantità e pagine dell'allegato per altezza, data consigliata o senza data, pagine da 1 a 60 righe; `pickRowLayout`: altezza mai oltre la riga, testo intero quando c'è «…», «etichette diverse» prima del titolo, riquadro del lotto scaduto; stima della larghezza confrontata con misure vere in Edge, Arial e DejaVu Sans); `tests/ui/smoke.mjs` (stampa finta: due copie, pagine e righe numerate e altezze in stampa, cartello a parte, promemoria, nessuna scrittura sul server, conferma di «Segna pronto», modalità prova con «Stampa fogli di oggi, domani e senza data»).

## Ordini: COPIA CELLA semplice (03/12/2026)

Richiesta di Teo: «il magazziniere ha solo bisogno di avere l'ordine con i lotti da mettere in pedana ed eventualmente deve organizzare il ritiro dei clienti o la consegna». **Da confermare da Teo; nessuna unione senza il suo ok.** Solo interfaccia. La COPIA UFFICIO e il cartello restano come sopra; ogni stampa fa sempre le due copie.
- **Testa:** cliente a 28 pt; sotto, su una riga, «RITIRA IL CLIENTE» oppure «CONSEGNIAMO NOI – indirizzo» (un indirizzo lungo finisce con «…»: intero sul cartello e nella copia dell'ufficio); «Data consigliata gg/mm» o «Senza data», ordine (8 caratteri) e data e ora di stampa in piccolo; «Giorno previsto: ____» da scrivere a mano; «COPIA CELLA» in piccolo.
- **Tabella:** una riga per lotto, 14,5 mm, nell'ordine di sempre (codice → scadenza → area): casella; CODICE a 22 pt con sotto il titolo dell'etichetta o il nome (il codice intero se non entra); LOTTO a 22 pt (intero sotto se non entra); CARTONI a 22 pt («6», per le altre unità «4 + 6 PZ»); «scade gg/mm/aaaa» a 12 pt e l'area solo se le righe sono in più di un'area. Il lotto scaduto non ha quantità: «LOTTO SCADUTO – NON PREPARARE», fuori dal totale.
- **Tolti dalla copia della cella:** controllo finale e firme, CONTROLLO e «SE DIVERSO trovati», PRESO/DOVE, frasi lunghe, «SCADE PRIMA», note sui lotti più vecchi (restano nella copia dell'ufficio).
- **Restano:** in alto «Prendi i lotti scritti qui. Se manca qualcosa, avvisa l'ufficio.»; in fondo «Totale: N cartoni» (con i lotti scaduti a parte) e «Note: ____».
- **Pagine:** 14 righe per pagina (`cellPages`), «pag. x di y» solo con più di una pagina.
- **Funzioni** in `lib/pick-list.ts` (`cellPages`, `cellRowLayout`, `cellCartonsText`, `cellShowArea`, `cellDateText`, `cellDeliveryText`, `cellTotalText`), provate in `tests/pick-list.test.ts`. `tests/ui/foglio-stampa.mjs` controlla anche la copia della cella (ordini di 1, 2, 3, 5, 6, 8, 14, 16 e 30 righe, lotti scaduti, sciolti in PZ e KG, due aree, «Senza data», «Consegniamo noi» con indirizzo lungo) con tre caratteri: con 14 righe restano 11,2 mm liberi. Esempi: `foglio-cella-8-righe-PROVA.png`, `foglio-cella-30-righe-pag1-PROVA.png` e `-ultima-PROVA.png`, `foglio-8-righe-PROVA.pdf`, `foglio-30-righe-PROVA.pdf`, `foglio-lotto-scaduto-cella-PROVA.png`; della copia dell'ufficio `foglio-ufficio-pag1-PROVA.png` e `-ultima-PROVA.png`.


## Ordini: COPIA CELLA da confermare a penna (14/12/2026, ramo ufficio/flusso-A-foglio, pezzo F2)

Flusso di Teo del 14/12/2026, passo 4 («su questo foglio cartaceo il magazziniere conferma i prodotti, i lotti e così via»; in cella solo carta): la copia della cella torna ad avere le caselle e sostituisce la copia senza moduli del 03/12. Solo stampa, nessun cambio a dati o regole.
- **Righe R1, R2…** nell'ordine della stampa (`sheetRows` e `sheetRowsOf` in `lib/pick-list.ts`, per la pagina «Conferma del carico»); anche le righe dei lotti scaduti hanno il loro numero. A pari codice, scadenza, area e lotto decide l'id del lotto, così i numeri non dipendono dall'ordine delle righe dell'ordine. La copia dell'ufficio scrive «R1 di N». Il codice del foglio non cambia formula.
- **Riga da 16 mm:** RIGA · CODICE (nome o titolo sotto; l'area davanti se le aree sono più di una) · LOTTO (scadenza sotto) · CARTONI | OK · «SE DIVERSO, SCRIVI»: LOTTO PRESO (6 caselle) e CARTONI · PEDANA. Un codice o un lotto intero troppo lungo scende fino a 8 pt sulla riga piccola.
- **Fondo, solo sull'ultima pagina:** totale; «PEDANE: spunta intera / resto / mista» con la proposta (pedane scelte nel configuratore se valgono, altrimenti automatiche, senza «da produrre» e lotti scaduti; `cellPallets`), una riga per pedana proposta (al massimo 5) e una vuota, con «righe ____»; «Pedane in tutto» e «Colli in tutto» in caselle; note; firma del magazziniere e ora. Nessun prezzo, nessuna casella «altro camion».
- **Pagine:** 13 righe per pagina, l'ultima da 6 a 8 righe secondo le pedane (`cellRowsPerPage`, `cellPages`); una riga in meno per ogni riga in più della testa.
- **Prove:** `tests/pick-rows.test.ts` (numeri R, campi senza prezzi, uscita 2, pedane, pagine, prova a caso con seme fisso su 400 ordini: stessi numeri R e stesso codice del foglio a parità di righe); `tests/pick-list.test.ts`; `tests/ui/foglio-stampa.mjs` (tre caratteri, tutto dentro pagine e colonne, nessun «€», righe per pagina della copia della cella con un valore preciso per ogni ordine di prova, `CELL_PAGES`) e `tests/ui/smoke.mjs`. Esempi aggiornati in `docs/esempi/` (`foglio-cella-*.png`, `foglio-*-righe-PROVA.pdf`).
## Clienti: anagrafica e import (02/12/2026)

Richiesta di Teo dal PC reparto (02/12/2026); unione solo con l'ok di Teo. Questa è la PR 1: anagrafica, pagina «Clienti» e import. La consegna o il ritiro nel nuovo ordine arriva con la PR 2; finché non c'è, l'ordine non cambia. Dettagli in `docs/CLIENTI.md`.
- **Dove stanno i dati.** Nello stato operativo, in `state.customers`: niente migrazione. Il backup completo li contiene e `validateState` li controlla anche nel ripristino.
  - Limiti: 300 clienti, 5 indirizzi di consegna per cliente, 300 righe per file.
  - I clienti non si archiviano.
- **Campi.** Codice di TeamSystem (unico, chiave), codice secondario, ragione sociale, partita IVA, codice fiscale, sede legale (indirizzo, CAP, comune, provincia), consegna abituale (`noi`, `ritira` o non indicata), indirizzi di consegna con un nome facoltativo, note, attivo sì/no.
- **Controlli in `lib/domain.ts`.** `normalizeCustomer` (scheda, import, stato), `vatNumberValid` e `taxCodeValid`:
  - partita IVA con la cifra di controllo;
  - codice fiscale di 16 caratteri con il carattere di controllo, oppure 11 cifre;
  - CAP di 5 cifre; provincia solo tra le sigle italiane (le 107 in uso, SU compresa, più le sigle sarde storiche CI, OG, OT, VS) più EE per l'estero; le nuove sigle sarde del 2025 non sono ancora nell'elenco.
  - **Da completare: decisione di Teo del 02/12/2026**. Le sue parole: «elenco completo ; il cliente si puo salvare anche senza tutti i dati e deve uscire da completare ;», «Se manca qualcosa».
    - Un dato mancante non blocca mai il salvataggio né l'import.
    - Il cliente è «da completare» se manca la P.IVA, il codice fiscale, un dato della sede legale (indirizzo, CAP, comune o provincia) oppure, con consegna abituale «noi», un indirizzo di consegna. Il modo di consegna abituale non conta più: decisione di Teo del 02/12/2026, «No, toglila» (PR 2).
    - Una sola funzione, `customerMissing`; il risultato si vede nell'elenco (etichetta e filtro), nella scheda e nell'anteprima dell'import.
    - Una consegna abituale vuota resta «non indicata»: è facoltativa.
- **Azioni.** `customer.add`, `customer.update`, `customer.active` e `customer.import`. Sono solo dell'amministrazione e stanno nel gruppo «Ordini» dello storico.
  - `customer.import`: tutte le righe o nessuna, per codice. Una cella vuota tiene il valore salvato e gli indirizzi si aggiungono. Non cancella e non disattiva mai nessun cliente.
  - L'anteprima e il server usano la stessa `planCustomerImport`.
- **Interfaccia.** Pagina «Clienti» nel menu: ricerca, filtri attivi e disattivati, scheda con modifica, indirizzi e disattivazione. Import da CSV (`;`) o `.xlsx` in Configurazione e nella pagina, con modello scaricabile e anteprima (nuovi, aggiornati, già uguali, errori).
- **Modalità prova.** Quattro clienti inventati con «PROVA» nel nome: completi (9001, 9003), da completare (9002, senza codice fiscale) e uno disattivato. Partita IVA e codice fiscale sono calcolati, non di aziende o persone vere. Anche una prova salvata prima, lo stesso giorno, riceve i clienti di esempio. In prova l'import dei clienti non è disponibile (un file di clienti veri resterebbe nei dati di prova): si scarica solo il modello.
- **Dopo le revisioni della PR 49:**
  - una cella P.IVA con «-», «.» o «IT» è un errore e non cancella mai il valore salvato;
  - la consegna accetta solo noi/ritira/ritiro o le scritte della scheda;
  - «101/1» con un secondario diverso è un errore;
  - niente falso doppione di P.IVA quando lo stesso file la cambia;
  - lo storico di una modifica dice i campi cambiati e il codice di prima, e una modifica senza cambiamenti non scrive niente;
  - la scheda tiene il fuoco, blocca lo scorrimento della pagina e non disattiva un cliente con modifiche non salvate;
  - la ricerca trova anche la sede legale, il CAP, la P.IVA con IT e «codice/secondario»;
  - nei file .xlsx un altro foglio grande non blocca la lettura (anche per l'inventario).
- **Privacy.** Repository pubblico: nessun dato vero dei clienti in codice, test, documenti o PR.
- **Prove.**
  - `tests/customers.test.ts`: controlli, azioni, permessi, import (nuovi, aggiornati, mai cancellazioni, errori per riga, limite), lettura CSV ed Excel, stato e backup esportato e ripristinato.
  - `tests/ui/smoke.mjs`: nuovo cliente con un errore corretto senza perdere i dati, import con un errore e poi con il file corretto.

## Ordini: consegna o ritiro nel nuovo ordine (02/12/2026)

PR 2 dell'anagrafica clienti, da confermare da Teo; unione solo con il suo ok. Decisioni di Teo del 02/12/2026: «per il ritira lui o consegnamo noi mettimi la scelta ogni volta che creiamo l'ordine», «il ritira o consegnamo noi deve uscire al momento in cui si genera l ordine», e sul modo di consegna abituale nel «da completare»: «No, toglila».
- **Nuovo ordine.** Nella finestra, prima di «Conferma e prenota», i pulsanti «Ritira il cliente (a suo carico)» e «La consegniamo noi»: nessuno parte scelto, la scelta è obbligatoria (anche sul server, `order.create`). Il modo abituale del cliente è solo un suggerimento («Di solito: …»). Con «noi» l'indirizzo si sceglie lì: uno del cliente o scritto a mano (massimo 300 caratteri); dal 15/12/2026 (correzione giro 1) un cliente con un solo indirizzo lo ha già scelto, con più indirizzi nessuno proposto (`tests/ui/smoke.mjs`, «unico indirizzo proposto»). Con «ritira» niente indirizzo (un indirizzo con «ritira» è rifiutato).
- **Cliente.** Elenco a tendina con ricerca (Teo: «creami un menua tendina in modo da agganciare velocemente il cliente»): codice, codice/secondario, nome a pezzi, P.IVA, comune; voci «codice/secondario · ragione sociale · comune»; frecce e Invio o tocco, voci di almeno 44 px; solo attivi sceglibili, i disattivati in fondo e non sceglibili. Ultima voce «Cliente non in elenco: aggiungilo»: scheda «Nuovo cliente» nella finestra (codice e ragione sociale, `customer.add`), poi il cliente è già scelto. Sempre possibile il cliente scritto a mano («Cliente non in anagrafica»). Senza cliente niente ordine. L'ordine tiene id, codice e nome del cliente all'ordine.
- **Dati dell'ordine.** Campi nuovi, tutti facoltativi nello stato: `delivery`, `deliveryAddress`, `deliveryAddressId`, `customerId`, `customerCode`. `destination` resta: negli ordini nuovi ripete l'indirizzo o «Ritira il cliente (a suo carico)», così il ripristino di un backup in una versione precedente legge un testo giusto. Una pagina aperta prima della pubblicazione invece non registra ordini: il server rifiuta un ordine senza consegna o ritiro con «Pagina non aggiornata: ricarica la pagina (F5) e scegli consegna o ritiro.» e il controllo della versione (qui sotto) blocca comunque i salvataggi. Gli ordini di prima (solo `destination`) restano validi e si mostrano come «Destinazione (scritta a mano): …». Nessuna migrazione. `validateState` controlla i campi nuovi quando ci sono.
- **Dove si vede.** Scheda dell'ordine (codice cliente, consegna o ritiro con l'indirizzo, «Cliente non in anagrafica»), ricerca degli ordini, ricerca rapida, «Da fare adesso», archivio degli ordini (`orderRow.search`), testo dello storico e messaggio dopo la conferma. Funzioni `orderDeliveryText` e `orderSearchText` in `lib/domain.ts`.
- **Data consigliata facoltativa** (decisione di Teo del 02/12/2026, «Nessuna data al momento … sicuramente potremmo mettere una data consigliata», poi «Sì, va bene»; messa in questa PR perché tocca la stessa finestra e `order.create`): `order.date` facoltativo, assente se non c'è. FEFO con la data: solo lotti che scadono quel giorno o dopo (o senza scadenza); senza data come prima. «Disponibili solo …» dice quante unità scadono prima della data consigliata. Scheda e ricerca «Data consigliata gg/mm» o «Senza data»; elenco: prima con la data, poi senza nell'ordine di creazione; «Da fare adesso» mostra anche gli ordini senza data da preparare. Ordini di prima, backup e archivio accettano l'ordine senza data (`validateState`: assente oppure una data vera, mai vuota).
- **Dopo la revisione del PC del reparto (su 3ba7eda):**
  - «Cambia cliente» toglie il cliente scelto, consegna o ritiro e indirizzo: finché non se ne sceglie un altro l'ordine non parte (mai per il cliente di prima). Il messaggio di conferma dice il cliente.
  - **Controllo della versione** (`lib/app-version.ts`): ogni compilazione ha una versione, il commit (`APP_VERSION`, `GITHUB_SHA` o il commit locale, se no «sviluppo»). `/api/workspace` la manda in GET e POST, anche nelle risposte di errore, e la pagina la manda in ogni salvataggio: il server rifiuta (409, `page-outdated`, niente salvato, nessuna ricevuta) l'invio di una pagina con un'altra versione, così anche una pagina ferma che non ha riletto i dati lo scopre al primo invio. Un invio senza versione (pagine di prima del controllo) si salva come prima. Lo spegnimento della stampa automatica non manda la versione: si spegne anche da una pagina vecchia. Se la pagina ha un'altra versione mostra fisso «Pagina non aggiornata: ricarica (F5)» con «Ricarica la pagina» e non salva più niente finché non si ricarica, anche in `/linea`. In prova la pagina continua a funzionare (non scrive sul server). Due pagine della stessa compilazione non si bloccano mai.
  - Un ordine senza consegna o ritiro ma con la destinazione (la finestra di prima) è rifiutato con «Pagina non aggiornata: ricarica la pagina (F5) e scegli consegna o ritiro.».
  - «Aggiungilo» con il codice di un cliente disattivato: «Il codice X è del cliente disattivato «nome»: riattivalo nella pagina Clienti, poi sceglilo dall'elenco.»; con un cliente attivo: «esiste già (nome)».
  - «Da preparare», «Pronto per il ritiro» e «Residuo da ritirare» seguono consegna o ritiro; una data consigliata passata si vede con la data vera e «(passata)».
  - Ricerca degli ordini: indirizzo dopo il cliente, data come «gg/mm/aaaa» o «senza data». «Completati» dal più recente per ora di chiusura.
  - Passando a «Scritto a mano» o cambiando cliente l'indirizzo si svuota. «Aggiungilo» con un codice (es. «9105» o «9105/1») lo mette nel campo codice. Invio nei campi del cliente nuovo salva il cliente, non l'ordine. Consegna o ritiro compaiono solo dopo aver scelto il cliente; sotto 700 px i due pulsanti vanno uno sotto l'altro.
  - Prove: `tests/app-version.test.ts` (versioni diverse, versione in lettura, salvataggio ed errori di `/api/workspace`); in `tests/orders-delivery.test.ts` «Cambia cliente», codice nel campo codice, pagina di prima rifiutata, messaggi del codice già usato; in `tests/ui/smoke.mjs` lo scenario «Cambia cliente» (9001 con consegna e indirizzo, poi 9003 scritto e «Conferma e prenota»: nessun ordine) e l'avviso con una versione diversa sul server (invio della pagina vecchia rifiutato senza salvare, salvataggi bloccati, ordine di prova salvato); Invio nel cliente nuovo salva il cliente e non l'ordine.
- **Foglio di preparazione (PR 50).** Unita con questa PR: il foglio e il cartello mostrano consegna o ritiro da `order.delivery` / `order.deliveryAddress` e la data con `orderDateText`.
- **Modalità prova.** Ordini di esempio dai clienti inventati: uno con consegna (9001, indirizzo del cliente) e uno con ritiro (9003).
- **Prove.** `tests/orders-delivery.test.ts` (le due modalità, indirizzo obbligatorio con «noi», cliente sconosciuto o disattivato, cliente aggiunto dalla finestra, nome e codice tenuti all'ordine, elenco a tendina (codice, codice/secondario, nome a pezzi, comune, disattivato non sceglibile), senza cliente o senza scelta niente ordine, cliente scritto a mano, ordini di prima, ricerca e archivio, modulo, prova, backup esportato e ripristinato; data consigliata: senza data come oggi, con la data escluso il lotto che scade il giorno prima e incluso quello che scade quel giorno, ordini e backup di prima, archivio senza data); `tests/customers.test.ts` (il modo di consegna non rende «da completare»); `tests/ui/smoke.mjs` (nella finestra «Nuovo ordine», in prova: ricerca nell'elenco a tendina, disattivato non sceglibile, cliente aggiunto e già scelto, tastiera, niente proposto, senza scelta nessun ordine, ritiro poi consegna, indirizzo del cliente, scheda).

## Produzione: ordini e disponibilità, passo 1 (02/12/2026)

Richiesta di Teo del 02/12/2026: «in base agli ordini che inseriamo nel gestionale, il magazzino si aggiorni con i prenotati in modo che il responsabile dell organizzazione della produzione si rende conto degli ordini inseriti e di cosa è disponibile». Teo ha approvato il passo 1 e, in linea di principio, il passo 2. Solo lettura: nessuna regola, nessun tipo dello stato, nessuna chiamata al server cambia; in modalità prova funziona uguale.
- **Riquadro «Ordini e disponibilità»** nella pagina Produzione, dopo Postazione ed Etichetta: per ogni articolo con ordini aperti (prenotati, pronti, parziali) il residuo da consegnare per fascia della data consigliata (oggi e già passata, domani, fra 2 e 7 giorni, oltre 7 giorni) e, per gli ordini senza data, «Senza data» (decisione di Teo del 02/12/2026: la data dell'ordine diventa facoltativa, «data consigliata»; la #51 cambia il tipo, qui la data si legge con `orderDate()` e funziona già con la data assente o vuota; «scade prima della consegna» solo per gli ordini con la data), il totale prenotato, presenti e disponibili; con più unità per cartone anche «≈ N cartoni» (per eccesso per le consegne, per difetto per presenti e disponibili). In fondo gli articoli finiti sotto la scorta minima anche senza ordini.
- **Avvisi in parole** (testi della data come «data consigliata», per consegne e ritiri: «Oltre la data consigliata», «Consigliato oggi», «Consigliato domani»): quantità oltre la data consigliata; prenotati su un lotto già scaduto (non può partire: l'amministrazione può annullare e reinserire l'ordine); prenotati su un lotto che scade prima della data consigliata; bloccati; sotto scorta; «Lavorazione aperta adesso» (senza numero: il conteggio delle fotocellule non è magazzino prima della chiusura). Scaduto si legge solo da `stockIndex`: un lotto senza scadenza (imballaggi) non è mai scaduto.
- **Riga aperta:** gli ordini dietro i numeri (cliente, destinazione, consegna, stato, residuo, lotti con area e scadenza) e «Apri negli ordini», che apre solo quell'ordine. «Stampa» in A4 con data e ora, con tutte le righe aperte (in prova con la fascia «Modalità prova» sulla stessa pagina). Prima che i dati siano letti dall'archivio il riquadro lo dice, invece di «Nessun ordine aperto».
- **Magazzino → Per prodotto, una regola:** i numeri dell'articolo (presenti, prenotati, disponibili, prossima scadenza, lotto che esce per primo) vengono da tutti i suoi lotti nell'area scelta e cambiano solo con l'area; filtro di stato e ricerca scelgono solo quali lotti elencare («Lotti: N di M» e prossima scadenza contano solo i lotti con merce presente; il segno «esce per primo» solo se quel lotto è nell'elenco, e con lo stesso codice lotto in due aree è quello che `allocateFefo` userebbe per primo). Prima, con «Disponibili» o la ricerca di un lotto, la riga sommava solo i lotti filtrati. Vista per lotto ed esportazione CSV invariate.
- **Codice:** `lib/order-demand.ts` (`orderDemand`, `deliveryBand`, `deliveryLabel`, puri), `lib/stock-rows.ts` (`productStockRows`), `components/order-demand.tsx`; tutti i numeri di magazzino da una sola `stockIndex`.
- **Prove:** `tests/order-demand.test.ts` (fasce, residui dopo partenza parziale, ordini partiti e annullati esclusi, lotti scaduti e in scadenza, imballaggio senza scadenza, sotto scorta, due lotti e due aree, modalità prova, stato invariato e totali uguali a `stockIndex`, regola di «Per prodotto»).
- **Poi:** «da produrre» (passo 2, D1, D2, D2b e D3 decise da Teo il 02/12/2026) è nella sezione «Ordini: «da produrre», passo 2». Restano D4 (quando prenotare) e D5 (scorta e lotto minimo), da decidere con Teo.

## Ordini: uscite parziali (02/12/2026)

Metodo approvato da Teo il 02/12/2026 («Sì, va bene»): uscite numerate, ognuna con il suo foglio «USCITA n», il suo pronto con le quantità, il suo documento e la sua partenza. Solo la parte A (passo 1); il passo 2 («da produrre», assegnazione e rilascio, codice del foglio) è nella sezione «Ordini: «da produrre», passo 2».
- **Pronto con le quantità** (`order.prepare` con `lines`): una riga per ogni lotto aperto, quantità ≤ residuo, motivo obbligatorio su ogni riga ridotta (mancano in cella, non sta sul mezzo, il cliente ne vuole meno adesso, altro con testo, correzione), almeno una riga > 0; salvato in `Order.prepared` {n, at, lines}. Nessun movimento.
- **Partenza solo dal pronto** (`order.dispatch`): da «partial» è rifiutata («Prepara…»); mai oltre il pronto né un lotto fuori dal pronto; meno del pronto solo con il motivo. Il documento ha il numero dell'uscita `n` e la copia del pronto; la nota con i motivi delle righe ridotte la scrive il server (`autoNote`; sulla scheda si vede solo il motivo scritto dall'ufficio, più «Partiti x su y pronti»). Stesso riferimento = correzione della stessa uscita (stesso `n`). Ordini «pronti» di prima senza `prepared`: parte tutto il residuo, come prima.
- **«Annulla pronto»** (`order.unprepare`, motivo obbligatorio, anche il laboratorio): torna a «reserved» o «partial», nessun movimento. **Annullamento** con motivo (`cancelNote`); su un ordine pronto libera anche il pronto.
- **Scheda e coda:** «Uscita n», conti «richiesti · partiti · pronti · da preparare», riquadro del pronto con le righe ridotte e «Tolti dalla pedana», uscite partite con data, documento e totale; «Residuo dal gg/mm»; in coda «Residuo da preparare» o «Residuo: senti il cliente».
- **Foglio e cartello:** «USCITA n» in testa alle due copie e sul cartello. Dalla seconda uscita una riga in più: nella COPIA CELLA semplice quella corta «RESIDUO – già partiti 78 CRT (uscita 1 del 03/12)» (`cellResidualText`), nella COPIA UFFICIO quella con i documenti. La nota «ALL'USCITA n MANCAVANO x» è solo nella COPIA UFFICIO: nella riga della cella (14,5 mm, la colonna della scadenza ha già l'area) non entra. `tests/ui/foglio-stampa.mjs` prova anche un ordine di 16 righe all'uscita 2 con tre caratteri: margine minimo 5,4 mm; esempio `docs/esempi/foglio-cella-uscita-2-PROVA.png`. Promemoria di stampa {ora, n, partenze} (`pickPrintedCurrent`: una partenza dopo la stampa, anche una correzione, lo rende superato; quelli vecchi con la sola ora valgono come uscita 1). «Senti il cliente» e «mancavano» vengono dall'ultima uscita, unita alle sue correzioni e senza le righe «correzione» (`lastExitPrepared`). Se l'ordine cambia con la finestra del pronto aperta, le quantità scritte restano e un avviso lo dice; «Stampa fogli di oggi e domani» prende anche i residui, tranne «senti il cliente». Il foglio resta di sola lettura.
- **Stato di prima:** ordini «prepared» e «partial» senza i campi nuovi e documenti senza `n` si caricano; i documenti con quantità si numerano nel loro ordine.
- **Codice:** `lib/domain.ts` (tipi, `openOrderLines`, `orderShipments`, `nextShipmentNumber`, `preparedMissing`, `preparedOffPallet`, controlli in `validateState`), `lib/pick-list.ts` (`exit`, `pickResidualText`, `asksCustomer`), `components/order-prepare.tsx`, `components/orders-panel.tsx`, `components/pick-sheet.tsx`, `lib/archive.ts` (`archiveNeeds`), `lib/permissions.ts`.
- **Prove:** `tests/orders-shipments.test.ts` (esempio di Teo 40/20/18 e residuo, motivi per riga, pronto e partenza rifiutati, correzione, annulla pronto, annulla su pronto, trovati meno, archivio, `validateState`, stato di prima, foglio); `tests/domain.test.ts` (seconda partenza dal pronto); `tests/ui/smoke.mjs` (finestra del pronto, annulla pronto, foglio USCITA 2, motivo dell'annullamento).

## Ordini: «da produrre», passo 2 (06/12/2026)

Decisioni di Teo, testuali: D1 (02/12/2026) un ordine oltre il disponibile si salva con la parte che manca «da produrre»; D2 (02/12/2026, «Da sola») la merce che entra va da sola agli ordini che la aspettano; D2b (02/12/2026, «si») la merce prenotata che si blocca, si corregge o si scarta torna «da produrre», mai negli ordini pronti; pronto per la parte che c'è (02/12/2026, «si , in realta possiamo anche segnarlo pronto per la parte che ce»); E1 (03/12/2026, «Sì, si sceglie») «Parte subito quello che c'è» / «Aspetta tutto». Richiesta del 06/12/2026: «procedi con il da produrre».
- **Dominio** (`lib/domain.ts`): campi facoltativi `Order.toProduce` (articolo e quantità, senza lotto, fuori da `reservationIndex`), `Order.waitAll`, `Order.log` {at, lotId, delta, cause} (ultime 200 voci; lo storico le tiene tutte). `order.create` mette la parte mancante in `toProduce` (anche quella che scade prima della data consigliata) e vuole `waitAll` booleano; le righe con il lotto scritto restano rigide. Assegnazione da sola (`assignWaiting`) dopo entrata, reso, inventario, blocco/sblocco, rettifica, scarto, consumo, chiusura (anche `production.deviceClose`: il ponte non cambia), correzione della produzione, annullamento, «Annulla pronto» e partenza: ordini 'reserved' e 'partial' con data più vicina prima, poi senza data per creazione; FEFO valido a max(data consigliata, oggi). Rilascio (`release`) per blocco, rettifica in meno, scarto (non dal bloccato), consumo e correzione della produzione in meno: dall'ordine con la data più lontana, senza data per ultimi; con un ordine pronto rifiuto B5. Spostamento fra aree (revisione del 06/12/2026, diverso dal testo del PC che metteva «si sposta» fra i rilasci: da confermare da Teo): la prenotazione va con la merce (`moveReservation`, −q sul lotto di partenza e +q su quello di arrivo nel registro), nessun rilascio e nessuna riassegnazione; con un ordine pronto rifiuto. Scelta del cliente da fare (`orderChoicePending`): un rilascio su un ordine senza la scelta E1 lo scrive nel registro e nello storico; la scheda chiede la scelta, il foglio non stampa «PARTE SOLO QUESTO», il pronto chiede conferma. Il registro tiene articolo e codice del lotto, leggibili anche dopo l'archiviazione del lotto vuoto. `order.prepare`: niente da preparare → rifiuto; «Aspetta tutto» con un pronto parziale vuole `confirmPartial` e diventa «Parte subito»; motivo nuovo 'dopo'. `order.dispatch`: 'partial' finché resta da produrre (B1), motivo automatico «resto da produrre: PROVA-13 12» (B2). `order.cancel` toglie anche il da produrre (B6). Azione nuova `order.waitAll` (solo amministrazione, non in `LAB_ACTIONS`). Codice del foglio (`sheetCodeOf`, `orderSheetCode`, `checkSheetCode`, B7). `validateState` controlla i campi nuovi e rifiuta un ordine chiuso con da produrre.
- **Interfaccia:** «Nuovo ordine» con «N da produrre» nell'anteprima e la scelta obbligatoria; scheda con la riga «da produrre», i conti, la scelta (cambiabile dall'amministrazione), il registro e «Foglio superato: ristampa»; fase «In attesa di produzione»; «Segna pronto» con «Da produrre, non si prepara» e il campo «Codice del foglio» quando serve; foglio e cartello con il codice, riquadro «DA PRODURRE – NON PREPARARE» e «PARTE SOLO QUESTO»; colonna «Da produrre» in «Ordini e disponibilità»; testi di blocco, spostamento, rettifica, scarto e consumo aggiornati.
- **Prove con cartoni:** Prove con cartoni (per esempio la guida E5): con il passo 2 i cartoni di una lavorazione di prova chiusa con il carico automatico vanno da soli agli ordini in attesa. Prima di chiudere una prova con cartoni spegnere il carico automatico (Configurazione) oppure controllare «Ordini e disponibilità»; «Correggi cartoni» rimette i cartoni prenotati «da produrre» ed è rifiutato se un ordine è pronto.
- **Fotocellule ancora in collaudo:** se una chiusura carica più cartoni del vero, la merce in più può andare da sola a un ordine in attesa; la «Correzione dei cartoni» (amministrazione, causale e responsabile) toglie la differenza dal lotto e la rimette «da produrre» negli ordini non pronti (prima la data più lontana); se il lotto è già in un ordine pronto la correzione è rifiutata: prima «Annulla pronto» o la partenza. Se ne carica meno, la correzione in più li carica e li assegna da sola agli ordini in attesa.
- **Prove:** `tests/orders-da-produrre.test.ts` (ordine oltre il disponibile, chiusura e chiusura dal ponte che assegnano nello stesso evento, priorità di assegnazione e di rilascio, B3, ordini pronti mai toccati, varianti 1–3 di B14, scenario di Teo 18 + 12, E1, foglio, riquadro, B13, conservazione e invarianti, stato vecchio, archivio, backup); prove esistenti aggiornate alle regole nuove (blocco, spostamento, rettifica, consumo e correzione della produzione di merce prenotata).

## «Da produrre»: correzioni bloccanti dal PC reparto (07/12/2026)

- **Pronto con il codice del foglio, strada «arrivata dopo la stampa»** (`components/order-prepare.tsx`): la finestra «Segna pronto» andava in errore (una funzione usata prima di essere dichiarata) e senza un riquadro di errore cadeva tutta la pagina. Corretto; nessun altro caso uguale negli altri componenti del passo 2. Nuovo passo in `tests/ui/smoke.mjs`: 18 CRT, ordine di 30 «Parte subito», foglio stampato, entrano 5 CRT, il codice del foglio mostra la riga arrivata dopo e il pronto la lascia fuori con il motivo «dopo».
- **Articolo in uso anche con un ordine da produrre (F1, cambiato dalla sezione seguente, A56-1):** `order.create` e ogni nuovo «da produrre» (rilascio) segnano l'articolo `inUse`; `productReferenced` (dominio e catalogo) conta anche il «da produrre» degli ordini attivi, così negli archivi di prima codice, tipo, unità e confezionamento restano bloccati anche per un articolo mai prodotto; `upgradeState` ricava `inUse` anche da lì. Prove in `tests/da-produrre-correzioni.test.ts`.
- **Archivio scritto dal programma di prima:** un ordine «partito» che ha ancora un «da produrre» (lo scrive f11112b) non rende più non valido l'intero archivio: al caricamento (`upgradeState`) il «da produrre» diventa un residuo annullato, scritto nel motivo dell'ordine («Da produrre annullato al caricamento (ordine chiuso dal programma di prima): …»). Nessun saldo cambia. Il motivo e non il registro dell'ordine: le voci del registro vogliono un lotto.
- **Regola per tornare indietro:** dopo la pubblicazione del «da produrre» (PR 55 e questa) **non ripubblicare il codice di prima (f11112b o precedente) senza ripristinare il backup fatto prima della pubblicazione** (procedura in `docs/BACKUP-RIPRISTINO.md`). Motivi: (a) f11112b rifiuta un pronto con il motivo «dopo» («Archivio non valido…»): la lettura del ponte risponde 500 e la chiusura 422, che il ponte 1.4.6 mette in «da verificare» senza riprovare; (b) f11112b chiude come partiti gli ordini con un «da produrre», e la parte da produrre si perde (ora la ripubblicazione del codice nuovo carica l'archivio e la annulla con la nota, ma non la ricostruisce).

## «Da produrre»: correzioni minori dopo la revisione (07/12/2026, non ancora pubblicate)

Pubblicazione solo dopo il primo giorno di produzione con d2c993d (mercoledì 09/12/2026), la revisione del PC reparto, un backup a linea ferma e l'ok di Teo in chat.
- **A56-1, articolo sbloccato da solo (decisione di Teo del 07/12/2026, «Sbloccalo da solo»):** il «da produrre» non accende più `inUse` (né `order.create`, né il rilascio, né `upgradeState`). `productLockReason` distingue: 'storico' (per sempre: `inUse`, lotti anche esauriti o in archivio, lavorazioni) e 'ordine' (solo dal vivo: «da produrre» in un ordine aperto; le righe di un ordine aperto puntano a lotti già contati). Annullato l'ordine, codice, tipo, unità e confezionamento si sbloccano (un ordine non parte del tutto finché ha un «da produrre»); un lotto ricevuto o prodotto li blocca per sempre. Messaggi diversi nel dominio e nel catalogo; quello «per sempre» dice «già stato usato (lotti, lavorazioni o un «da produrre» registrato prima di questa versione)», vero anche per un articolo con 0 lotti. Nessuna pulizia all'indietro: gli `inUse` già accesi restano (anche quelli accesi dal solo «da produrre» fra la PR 56 e questa). L'annullamento salva su ogni riga «da produrre» codice e unità di quel momento (`OrderToProduce.code`/`unit`, facoltativi: gli archivi di prima restano validi); scheda dell'ordine, finestra del pronto, foglio e testi (`toProduceShown`, `orderToProduceText`) mostrano quelli per un ordine chiuso, così un articolo sbloccato e cambiato dopo non cambia l'ordine di allora. Gli ordini annullati prima di questa versione non hanno la copia e mostrano il catalogo.
- **A56-2:** un ordine che torna dall'archivio freddo (`rehydrate`, per esempio una fattura arrivata dopo) riceve la stessa pulizia del caricamento (`closeLegacyToProduce`): prima un ordine del programma di prima «partito con da produrre» rendeva non valida l'operazione.
- **A56-3:** un «da produrre» malformato in un ordine partito dà «Archivio non valido» (422) invece di un errore del programma; la nota del caricamento resta entro 300 caratteri e, se tagliata, finisce con «…».
- **A56-4:** `docs/BACKUP-RIPRISTINO.md` dice che il ripristino del backup di prima perde tutto ciò che è registrato dopo.
- **F3:** un lotto citato solo dalla copia del pronto di un'uscita («mancavano 3», riga poi tornata «da produrre») non esce più dallo stato operativo (`orderLotIds` in `partition`, nel ritorno dall'archivio e nell'elenco degli ordini archiviati). I lotti già archiviati prima di questa correzione non tornano da soli.
- **P1:** `assignWaiting` calcola prenotazioni e merce libera una volta per operazione e le aggiorna a ogni riga assegnata; salta gli articoli senza merce libera valida. Scenario sintetico `scripts/bench-assign-waiting.ts` (350 articoli, 250 ordini aperti, 50 in attesa con 5 articoli): da circa 15–24 ms a 2,4–4,3 ms per operazione (un'operazione senza assegnazione: 1,8–3,4 ms); assegnazioni identiche a prima.
- **Interfaccia:** in «Ordini e disponibilità» un ordine in attesa di produzione ha lo stato «In attesa di produzione» (UI-2); le 6 fasi degli ordini stanno su 6 colonne, 3 sotto i 1200 px di larghezza (UI-3); «Nuovo ordine»: «l'ordine li riceve da solo quando entra merce valida» (UI-4).
- **Prove:** `tests/minori-dopo-da-produrre.test.ts` (i due giri di A56-1 con caricamento del server fra un passo e l'altro, copia di codice e unità all'annullamento anche dopo caricamento e archivio, A56-2, A56-3, F3, P1 con un caso misto fissato a valori scritti a mano, uguale al codice di prima, UI-2), `tests/da-produrre-correzioni.test.ts` aggiornato, `tests/api.test.ts` (fattura su un ordine di prima archiviato: 200).

## Linea G1-1: 503 invece di 401 se l'archivio non risponde (11/12/2026, PR 58, non ancora pubblicata)

- **Cosa cambia:** un errore dell'archivio (D1) mentre il server controlla il token del ponte dà 503, non più 401. Vale per `GET` e `POST /api/devices/production`. Il 401 resta per token mancante, fuori formato, sconosciuto o revocato; con un token valido la risposta è quella di prima.
- **Perché:** con un 401 il ponte 1.4.6 si ferma con «token rifiutato» fino al riavvio del servizio; un 503 lo ritenta da solo.
- **Il ponte non cambia:** resta la 1.4.6, nessuna reinstallazione.
- **Contratto:** le righe 401/503 sono in `docs/CONTRATTO-PONTE-SERVER.md`, perché `docs/CONTRATTO-PONTE.md` è nel pacchetto del ponte. **Con il pacchetto 1.4.8 vanno riportate in `CONTRATTO-PONTE.md`**, e `CONTRATTO-PONTE-SERVER.md` si svuota.
- **Prove:** `tests/api.test.ts` e `tests/bridge-e2e.test.ts`, «G1-1» (trasmettitore vero del ponte 1.4.6 con 5 minuti di archivio non disponibile su un orologio finto).

## Linea G1-2: contratto ponte 1.2 lato server (11/12/2026, PR 59, non ancora pubblicata)

- **Cosa cambia:** il server calcola due ore nuove nella riga di stato del ponte, anche con il ponte 1.4.6: `hookedAt` (da quando il ponte è agganciato alla lavorazione) e `cartonsChangedAt` (ultima volta che il numero o la lavorazione sono cambiati). Le calcola dalla riga salvata prima: una lettura D1 in più per heartbeat, nessuna migrazione.
- **Ponte nuovo (1.4.8, G1-4):** il server accetta e pulisce i campi facoltativi del contratto 1.2 (`capabilities`, `closePending`, fotocellule, TOT, cartoni senza lavorazione, ANOM, ultima chiusura, scarto dell'orologio, partenza del ponte). Il ponte 1.4.6 non li manda: con lui la riga di stato è quella di prima più le due ore.
- **Il ponte non cambia:** resta la 1.4.6. Nessun avviso nuovo in questo passo: gli avvisi arrivano con G1-3.
- **Contratto:** `docs/CONTRATTO-PONTE-SERVER.md`, «Contratto 1.2». Con il pacchetto 1.4.8 va riportato in `CONTRATTO-PONTE.md`.
- **Prove:** `tests/contratto-ponte-12.test.ts`, con SQLite e D1 locale.

## Linea G1-3 e G6-3: avvisi della pagina Linea e promemoria dopo una chiusura a mano (11/12/2026, PR 60, non ancora pubblicata)

- **Cosa cambia:** la pagina Linea (iPad e PC del reparto) ha una fascia fissa in alto con gli avvisi del ponte. Con il ponte 1.4.6 se ne accendono due:
  - aggancio: ambra all'avvio, rosso dopo 30 s, poi una riga verde per 2 minuti;
  - numero fermo: dopo 10 minuti, «Il numero non sale da N min. Se la linea gira, o hai premuto CHIUDI e non si chiude, guarda le fotocellule.».
  Ogni avviso ha «Perché?» e «Ho visto»; un valore nuovo lo riapre.
- **Attesa della rilettura:** quando il ponte lascia la lavorazione aperta qui (per esempio con il CHIUDI dal pulsante), l'avviso d'aggancio aspetta che la pagina rilegga le lavorazioni, al massimo 10 s (`ALERT_LIMITS.rereadMaxMs`): niente lampo a ogni chiusura dal pulsante.
- **G6-3 (decisione di Teo dell'11/12/2026):** dopo una chiusura a mano di una lavorazione con le fotocellule, finché il ponte la segue ancora, la schermata di avvio mostra in ambra «La lavorazione appena chiusa a mano è ancora seguita dal ponte. Aspetta qualche secondo prima di avviare la prossima.».
  - Compare solo con un segnale fresco (meno di 30 s).
  - Non compare mai dopo una chiusura dal pulsante.
  - Non blocca «Avvia produzione».
- **Ponte nuovo (G1-4):** CHIUDI in attesa, cartoni senza lavorazione, fotocellula coperta, riquadro delle fotocellule e passaggi non contati (ANOM) nell'ultima chiusura sono pronti. Restano spenti finché il ponte non li dichiara (`capabilities`).
- **Orologio:** la pagina usa solo ore del server. Le ore del ponte nuovo arrivano già corrette (contratto 1.2, «Orologio»); `clockSkewMs` non si usa. Un'ora di un altro giorno porta la data.
  - Il tempo passato dall'ultima lettura si misura con un orologio che non torna indietro (`performance.now()`), mai con l'orologio dell'iPad o del PC: un orologio che salta non sposta gli avvisi.
  - Mentre la pagina è nascosta (coperta del tutto da un'altra finestra, browser ridotto a icona, standby) il dato non invecchia. Al ritorno sulla pagina l'ultima lettura non vale più finché non ne arriva una nuova: niente avvisi sul dato vecchio e nessun numero vecchio mostrato come attuale. «Perché?» resta aperto; «Ho visto» non si perde. Sulla schermata di avvio «Il ponte non risponde» resta com'era fino alla lettura nuova; senza lettura compare dopo 10–15 s.
  - Correzione del 14/12 (PC reparto: «le funzionalità di prima non si devono rompere»): anche con una lavorazione aperta, senza lettura nuova entro 10–15 s dal ritorno, l'ultima lettura torna a valere invecchiata anche dello standby e compare «Ponte non risponde da N s», come prima; gli avvisi restano spenti fino alla lettura nuova.
  - Revisione del 14/12 (PR a parte): durante il ripiego niente fotocellule vecchie e niente «da ? s» con un ponte mai visto; limiti D1–D4 del PC reparto in `docs/APP-LINEA-IPAD.md` (due ritorni di fila, orologio che salta, N sotto 30 s, schermata di avvio).
- **Quando non compaiono:** ponte muto, LOGO! non raggiungibile (niente numero fermo, fotocellule o CHIUDI), senza contapezzi. La pagina Linea non ha la modalità prova; il modulo comunque non dà avvisi in prova.
- **Soglie e frasi:** solo in `lib/line-alerts.ts` (`ALERT_LIMITS`). Guida: `docs/APP-LINEA-IPAD.md`, «Avvisi».
- **Lettura dal vivo a riposo:** ogni 3 s solo mentre c'è un avviso che può cambiare presto, altrimenti ogni 10 s come prima. L'ambra «da correggere» dei cartoni senza lavorazione resta a 10 s.
- **Il ponte non cambia:** resta la 1.4.6. Nessuna migrazione, nessuna modifica a `lib/domain.ts`.
- **Prove:** `tests/line-alerts.test.ts` (anche orologio della pagina spostato di un'ora e ritorno sulla pagina), `tests/ui/linea-avvisi.mjs` (anche tetto dell'attesa, lampi in quattro chiusure dal pulsante, ritorno sulla pagina, misure dello spostamento quando sparisce il promemoria), pagina Linea in `tests/ui/overlap.mjs` (anche gli avvisi del ponte 1.4.6 e il promemoria).

## Linea G3-1: parole vere sull'etichetta (11/12/2026, PR in bozza sopra la #60, non ancora pubblicata)

- **Perché:** Teo, 10/12: «…sopratutto la mattina mi hanno detto che appena l'acceondono non parte l'etichettatrice». «Inviata» vuol dire solo «uscita dalla coda di Windows» del PC, ma la Linea mostrava in verde «Pronta: ultima etichetta uscita dalla coda» ed «etichetta inviata». Ora dice l'ora dell'invio e manda a guardare l'applicatore.
- **Cosa cambia:**
  - niente verde e niente «Pronta» per un'etichetta solo inviata: la riga dell'etichetta è azzurra, «ultimo invio alla Zebra alle hh:mm (IDENT. …): guarda l’applicatore.»;
  - il riquadro «Ultima etichetta» si chiama «Ultimo invio alla Zebra»; il nome vecchio resta libero per il pulsante di G4;
  - «Etichettatrice»: «Ultimo invio alla Zebra alle hh:mm: guarda l’applicatore» solo con una lavorazione aperta e l'ultimo invio dopo il suo avvio (la mattina l'invio di ieri sera non si manda a guardare), «ora non nota» senza ora, «Solo anteprima: nessun invio alla Zebra» in anteprima;
  - «tolta dalla coda» dopo l'invio: «non partita: guarda l’applicatore», nella riga con «se manca, stampala da ZebraDesigner» (il rimedio di sempre);
  - le due frasi del ponte 1.4.6 che nominano «Ultima etichetta» compaiono con il nome nuovo (`bridgeText`), controllate da una prova sulle frasi esatte di `bridge/core/printer.mjs`.
- **Orologio:** le ore degli invii sono sull'ora del server e le scrive una sola funzione (`sentClock`, minuti troncati, con la data se il giorno è un altro). Con il ponte 1.4.6 le ore del ponte sono del PC: la pagina le sposta dello scarto dello stesso segnale, `lastSeenAt − at` (`bridgeTimeToServer`), mai oltre l'ora del server. Con il ponte nuovo, che dichiara la capability `clockSkew`, si usano così come sono. `clockSkewMs` non sposta mai un'ora. Regola scritta in `docs/CONTRATTO-PONTE-SERVER.md`, «Orologio».
- **Limiti:** `docs/ETICHETTE-ZEBRA.md` (pacchetto del ponte, non toccato) cita ancora «Pronta…» e «Ultima etichetta»; `docs/CONTRATTO-PONTE.md` (pacchetto del ponte) e `STATO-PONTE.cmd` dicono ancora «Ultima etichetta». Con il lotto di un altro giorno la riga dell'etichetta (anche «le prossime si stampano da ZebraDesigner» a stampa spenta) e le frasi del ponte in «Ultimo invio alla Zebra» (`bridge/core/printer.mjs:95` e `:184`) dicono ancora di stamparla da ZebraDesigner, come prima: cambiano le parole, non il rimedio. Quale rimedio vale con il lotto di un altro giorno lo decide Teo (domanda del PC reparto). Con il ponte 1.4.6 l'ora dell'avviso «forse stampata in ritardo» e quella di «Ultima chiusura» restano quelle del PC: l'avviso con i secondi deve restare uguale da una lettura all'altra. Con il ponte 1.4.6 l'ora di un invio può cambiare di un minuto fra due letture a cavallo del minuto, ed è sbagliata dello stesso salto se l'orologio del PC cambia dopo l'invio.
- **Il ponte non cambia:** resta la 1.4.6. Nessuna migrazione, nessuna modifica a `lib/domain.ts`, `bridge/**` e ai documenti del pacchetto del ponte.
- **Prove:** `tests/label-line.test.ts` (nessun esito verde né «Pronta», «tolta dalla coda», frasi del ponte, `sentClock` anche a mezzanotte, `bridgeTimeToServer` con il PC avanti e indietro di 2 minuti e con `clockSkewMs` ±120 000, capability in `BRIDGE_CAPABILITIES`, lotto di un altro giorno, ore fisse), `tests/ui/linea.mjs` (ponte 1.4.6 «pronta» e «inviata» con il PC 2 minuti indietro, «tolta dalla coda», dopo la chiusura, lavorazione a mano aperta; schermate a 1180×820, 820×1180 e 1600×900). Guida: `docs/APP-LINEA-IPAD.md`.

## Linea G2-2: letture della pagina Linea (12/12/2026, PR in bozza sopra la G3-1, non ancora pubblicata)

- **Perché, con le parole di Teo:** «in tempo reale è meglio», «rendi tutto il piu immediato possibile».
- **Cosa cambia:**
  - `/api/workspace/live` porta anche la versione dell'archivio (una riga di D1 senza i dati, `readVersionRow` in `lib/server/version.ts`; `null` se la riga manca o la lettura fallisce, e la risposta resta quella del ponte) e la versione del programma;
  - la pagina Linea fa una lettura dal vivo alla volta (al massimo 8 s, anche con una risposta che si ferma a metà, che la pagina chiude), al ritmo di `linePollMs` (`lib/live.ts`, solo ore del server): ogni secondo dopo «Avvia produzione» finché il ponte non aggancia (al massimo 60 s), ogni 3 s con una lavorazione da fotocellule, ogni 10 s dopo 5 minuti senza cambi e senza avvisi, ogni 10 s a riposo (3 s con un avviso); con la pagina nascosta nessuna lettura;
  - rilegge tutto quando cambia la versione dell'archivio (la prima subito, poi al massimo una ogni 15 s più una finale; mai durante un salvataggio, mai due insieme, ma una lettura completa in corso da 15 s si considera ferma e non ferma le altre) e comunque 2 minuti dopo l'ultima lettura completa riuscita (alla fine del salvataggio, se scadono durante; se quella resta ferma a metà, di nuovo 2 minuti dopo); senza la versione ogni 15 s, come prima;
  - dopo un cambio del ponte, con la versione, nessuna lettura in più: l'attesa dell'avviso d'aggancio finisce alla fine della prima lettura completa partita dopo il cambio o al tetto di 10 s (`ALERT_LIMITS.rereadMaxMs`); senza la versione, subito e dopo 4 s come prima;
  - errori della lettura dal vivo: lettura completa al primo e alla prima lettura riuscita dopo (se una è già in corso da meno di 15 s basta quella); dal secondo errore di fila il riquadro degli errori, con i testi di sempre;
  - una pagina aperta prima di una pubblicazione se ne accorge alla prima lettura dal vivo («Pagina non aggiornata»);
  - «all’ora» della lavorazione sull'ora del server; il giorno di produzione si aggiorna entro 5 s dalla mezzanotte.
- **File in comune con l'ufficio:** `lib/client-api.ts` (`request()` accetta un segnale per fermare la richiesta, anche dopo l'arrivo della risposta per chiuderne il corpo; senza, tutto come prima) e `components/live-count.tsx` (anche l'ufficio legge una volta alla volta, sempre ogni 6 s, e una risposta ferma a metà si chiude dopo 8 s; con la pagina nascosta niente letture, come prima).
- **Misura** (`scripts/bench-version-row.ts`, D1 locale di Miniflare, tempo dentro il Worker, stati inventati a 30 e 90 giorni): la lettura della versione costa come `SELECT 1`, 1 ms a metà e al 95° percentile, una riga letta.
- **Il ponte non cambia:** resta la 1.4.6. Nessuna migrazione, nessuna modifica a `lib/domain.ts`.
- **Prove:** `tests/live.test.ts`, `tests/live-version.test.ts`, `tests/ui/linea.mjs` (blocco 10), `tests/ui/linea-avvisi.mjs` (casi G2-2 in fondo), `tests/ui/smoke.mjs` (nessuna lettura dal vivo in modalità prova). Guida: `docs/APP-LINEA-IPAD.md`, «Aggiornamento».

## Carichi: dall'ordine alla bolla (11/12/2026)

Richiesta di Teo del 10/12/2026 (fascicolo «ordini, magazzino, pedane, DDT»), decisioni D1–D11; «fai tutto tu» per il resto. Unione e pubblicazione solo con l'OK di Teo, chiesto prima di ogni onda. Pubblicazione in 3 onde, a linea ferma, dopo backup e accordo con il PC reparto.

### 1. Base dei dati (pezzo base-dati)
Decisioni di Teo del 10/12/2026 (D1 pedane per articolo, D8 surgelati, D9 EPAL a rendere, D10 mezzi propri, D11 GDO) e «fai tutto tu» della squadra.
- **Dominio:** campi facoltativi nuovi (pedana dell'articolo; telefono, email, GDO, vita residua e orario del cliente; OdA e piano dell'ordine; pedane del pronto; documento e carico della partenza; mezzi; saldi EPAL; indice dei numeri; documenti da numerare; impostazioni dei carichi); comandi vehicle.add/update/active, carichi.update, order.customerRef; controlli di sola forma in validateState.
- **Calcoli:** lib/pallet-plan.ts, lib/shipments.ts.
- **Peso:** stateBytes nella lettura; valvola manuale (giorni degli ordini chiusi) e valvola di emergenza a 1,8 MB nel salvataggio; tabella del bench nella PR.
- **Stato di prima:** stati, archivi e backup di prima validi; nessuna migrazione.
- **Regola per tornare indietro:** il codice di prima ignora le chiavi nuove; mentre gira non modificare né importare clienti (cancellerebbe telefono, email, GDO, vita residua e orario); prima di tornare indietro rimettere a 30 i giorni degli ordini chiusi.
- **Prove:** carichi-base, pallet-plan, shipments, carichi-peso, carichi-api.
- **Rifiniture (richiesta del PC reparto):** misura del peso e valvole non rifiutano mai un salvataggio: misurano o archiviano prima, e il solo rifiuto resta quello di sempre sopra 2 MB. Prova in carichi-api, sui due motori: con uno stato da 1,3–1,5 MB la chiusura dal ponte riesce, anche ripetuta, e la lettura riporta il peso; vicino a 1,8 MB la valvola archivia e la chiusura riesce.
- **Valvola nello storico:** quando la valvola di emergenza manda in archivio degli ordini chiusi, lo storico lo scrive nella scheda «Ordini» (operazione `order.archiveEmergency`). La voce dice il peso, quanti ordini, perché e dove ritrovarli, con l'elenco dei clienti e dei documenti. Non serve nessuna colonna nuova.
- **Pedane per articolo:** palletPlan somma le voci dello stesso articolo (productId) prima di calcolare. Così A 30 + A 30 dà 1 pedana intera + 1 da 6, e lo stesso lotto compare in una riga sola.
- **Laboratorio (403):** la prova gira sui due motori, sqlite e d1.
- **Rifinitura 2 (PC reparto e capo-squadra, 11/12/2026):**
  - validateState controlla solo la forma dei campi dei carichi, mai il numero di voci, le lunghezze o i massimi; i limiti stanno nelle azioni.
  - La valvola di emergenza non gira mai nelle chiusure del ponte (parte al primo salvataggio dall'ufficio) e non fa mai fallire un salvataggio.
  - Temperatura a riposo (Teo: «la temperatura da inserire la puoi togliere»): i campi restano facoltativi e nessuna regola li chiede.
  - Tempi misurati in Node e su D1 locale (tabelle nella PR; `node --experimental-strip-types scripts/bench-workspace.ts`).
  - **Rischio per il capo-squadra (da decidere con Teo):** con stati da 1,3–1,8 MB, sul PC, la partition normale supera già 5 ms (6–8,9 ms) e l'applyAction della chiusura dal ponte costa circa 110 ms, cioè 10 volte i 10 ms di CPU del piano gratuito di Cloudflare (in un altro giro 47–60 ms, cioè 5 volte). Il Worker vero è più lento del PC. Strade: piano Cloudflare a pagamento oppure stato più leggero (meno giorni caldi); la validazione non va resa più severa.
  - Prove: carichi-base (11 serie, 401 saldi), carichi-api (ponte 200 oltre i limiti e oltre la soglia; valvola al salvataggio dell'ufficio).

### 2. Regole dei carichi
In costruzione.

### 3. Articoli, clienti e nuovo ordine (pezzo anagrafiche)
- **Articolo:** «Cartoni per strato» e «Strati per pedana» nella scheda e nel file del catalogo (colonne in fondo; vuoto = 9 × 6), modificabili anche per gli articoli usati.
- **Cliente:** telefono ed email (per il richiamo), GDO, vita residua minima (solo avviso), orario di consegna; colonne in fondo al file dei clienti; cella vuota = resta il valore salvato.
- **Nuovo ordine:** rif. ordine del cliente (OdA) e «Copia le righe dell'ultimo ordine».
- **Prove:** catalog-io, customers, order-head-carichi, ui/carichi-anagrafiche.

### 4. Mezzi, impostazioni dei carichi e spazio dei dati
In costruzione.

### 5. Richiamo di un lotto
In costruzione.

### 6. Stampe del carico
In costruzione.

### 7. Registra la partenza
In costruzione.

### 8. File per TeamSystem
In costruzione.

### 9. Schermata Carichi
In costruzione.

**Regola per tornare indietro (tutti i pezzi):** nessun valore nuovo in campi vecchi, quindi il codice di prima legge lo stato; ma non aggiorna saldo EPAL, indice dei numeri e documenti da numerare, usa 30 giorni caldi e cancella telefono, email, GDO, vita residua e orario se si modifica o importa un cliente. Prima di tornare indietro: giorni degli ordini chiusi a 30 e spazio sotto 1,4 MB; mentre gira il codice di prima niente modifiche ai clienti; dopo la ripubblicazione «Rettifica EPAL» e «Correggi documento» per le uscite registrate nel frattempo. Il ripristino del backup serve solo come ultima strada e perde tutto ciò che è stato registrato dopo.

## Prossimo passo

1. **Prova finale E5, il resto.** Sul PC del reparto è installato il ponte 1.4.6, ZIP SHA-256 `FBB071E3E1D5D33EE1D8F236779B72907CEF77435BA3968E17A2075B943F2B55` (verificato dal PC il 29/11/2026 sul main 91c1f12 e 067eb2f e online). La parte 1 di E5 è fatta il 30/11/2026 (vedi «Prova finale E5, parte 1»): il passo 9 a Zebra accesa è FALLITO, e la stampa automatica è accesa in produzione per scelta di Teo. Il resto di E5 si fa con il ponte 1.4.8 (C1 se Teo lo approva, regola degli stati F13 rifatta), con la data da decidere con Teo: prove della coda del passo 2, passo 6 (con PROVA8, PROVA9 e IDENT. lungo su 245 e 243), passi 7 e 7a, passo 9 a Zebra accesa (con cambio di IDENT. e conteggio a mano). Fino ad allora vale lo ZIP 1.4.6 qui sopra, o una versione successiva verificata dal PC; si segue `docs/ETICHETTE-ZEBRA.md`, «Prova finale (E5)», con Teo presente e le sue decisioni scritte prima dei passi indicati. **Dal passo 2 «da produrre»:** i cartoni di una lavorazione di prova chiusa con il carico automatico vanno da soli agli ordini in attesa: prima di chiudere una prova con cartoni spegnere il carico automatico (Configurazione) o controllare «Ordini e disponibilità»; «Correggi cartoni» rimette i cartoni prenotati «da produrre» ed è rifiutato se un ordine è pronto (la guida del pacchetto si aggiorna con la 1.4.8). Non più la 1.4.5 (`E10CB225…`, sostituita dalla 1.4.6); mai la 1.4.4 (`056E612F…`), gli altri ZIP 1.4.5 della PR 36 (`3DC19FE6…`), lo ZIP 1.4.6 della testa d13bbcf (`CB6D7358…`) o quello della testa b4a9cbc (`0173B278…`).
   - Prima del passo 2: impronta SHA-256 dello ZIP (`(Get-FileHash -Algorithm SHA256 -LiteralPath <ZIP>).Hash`) uguale a quella scritta qui (se no STOP), e ultima «Pubblica su Cloudflare» riuscita partita dal main 067eb2f o successivo.
   - Prima del passo 9: gestionale pubblicato («Pubblica su Cloudflare» riuscita) dal main 3b221e3 o successivo (unione della PR 41), dopo «Controlli» verde sullo stesso commit; `tests/ui/smoke.mjs` e `tests/ui/linea.mjs` girati su a8753c4, che ha lo stesso contenuto di 3b221e3 (commit e ultima riga nel commento della PR 41). Pubblicando un main successivo: «Controlli» verde, smoke.mjs e linea.mjs su quel commit, con commit e ultima riga nel commento della PR.
   - L'impronta dello ZIP si scrive solo qui: un file dello ZIP non può contenere quella dello ZIP. Una versione nuova, verificata dal PC, cambia l'impronta qui.
2. Poi, se Teo lo conferma, solo ciò che è ancora aperto (F12): indirizzi del LOGO! e dell'etichettatrice prenotati nel router; catalogo dall'Excel del gestionale contabile.
3. Nuove pubblicazioni: Actions → «Pubblica su Cloudflare» → Run workflow dal `main`, dopo «Controlli» verde sullo stesso commit e dopo un backup. **Subito dopo la pubblicazione, ricaricare tutte le pagine aperte (PC ufficio, iPad linea, telefoni).** Dalla versione con il controllo della versione (PR 51) una pagina non ricaricata mostra «Pagina non aggiornata: ricarica (F5)» e non salva; le pagine aperte prima di quella pubblicazione non hanno ancora il controllo, quindi la prima volta vanno ricaricate a mano. Finché l'ambiente «cloudflare» in GitHub non ammette solo `main` (F19), il limite al ramo sta solo nel file del flusso del ramo scelto.
4. Carichi (ramo `ufficio/carichi-pedane-ddt`, onde 1-3 e collaudo giri 1-4). Dal giro 3 i resi stanno nelle aree che ci sono e main **legge** sempre lo stato del ramo (`tests/ritorno-main.test.ts`). Per **lavorare** con main dopo un ritorno serve la procedura «Tornare a main» (sezione «Carichi · collaudo giro 4»): main non ha la valvola e regge circa 15-20 ordini al giorno. Oltre circa 15-20 ordini al giorno serve una patch minima di main con la valvola: da decidere con Teo. Cancelli prima di pubblicare, in quest'ordine:
   1. PR (a gruppi, come deciso da Teo l'11/12/2026) con la revisione del PC del reparto; «Controlli» verde, smoke e linea sullo stesso commit.
   2. CPU vera del Worker e «Rows read» nella dashboard di Cloudflare (piano gratuito: 10 ms di CPU), dopo una lettura e un salvataggio con lo stato di prova più pesante.
   3. Backup completo scaricato e verificato.
   4. Linea ferma, concordata con il reparto (il ponte non si tocca).
   5. Avviso alla sessione cloud «Advisor fable» (stessi file).
   6. OK di Teo sulla strada presentata, poi «Pubblica su Cloudflare» dal `main`.
   7. F5 su PC del reparto, iPad della linea e PC dell'ufficio; prova di aggancio e chiusura della linea.
   Prima della prova vera: prova del righello sulla stampante dell'ufficio, saldi EPAL iniziali firmati, mezzi con l'ATP, domande all'amministrazione (docs/CARICHI.md).

## Carichi 3b: configuratore delle pedane (11/12/2026)

### 3b. Configuratore delle pedane (pezzo configuratore-pedane)
Decisione di Teo dell'11/12/2026: «metti il configuratore di pedane quando fai l'ordine. per esempio se è un misto metti quali prodotti metti o solo il codice che lo trova».
- **Nuovo ordine › Pedane:** proposta automatica; pedane miste scegliendo i prodotti o scrivendo il codice; disegno di lato; controlli dal vivo; un solo salvataggio.
- **Scheda dell'ordine › Pedane:** si cambiano o si torna all'automatico (order.pallets, anche il laboratorio).
- **Dominio:** Order.pallets (per articolo, senza lotto) e Order.createdAt. Controlli di capienza, base e cartoni mancanti. Le pedane scelte valgono finché i cartoni non cambiano.
- **Calcoli:** lib/pallet-config.ts (lo usano scheda, cartelli, partenza e calendario); components/pallet-figure.tsx.
- **Prove:** carichi-pedane-ordine, pallet-config, ui/carichi-configuratore.
- **Piccole correzioni (revisore delle anagrafiche):** «Copia le righe dell'ultimo ordine» salta gli ordini con soli articoli tolti dal catalogo; la scheda articolo manda la pedana vuota per i tipi diversi dal prodotto finito; avviso per i telefoni letti come numero da un file .xlsx (lo 0 iniziale è perso).

## Carichi 4/9 · Mezzi, impostazioni e spazio dei dati (11/12/2026)

### 4. Mezzi, impostazioni e spazio dei dati (pezzo mezzi-impostazioni)
- **Configurazione › Carichi e documenti:** mezzi (targa, posti, ATP con scadenza mese/anno), impostazioni (documento per chi ritira, causale, note in bolla, valore EPAL, da quando tutte le uscite passano dal gestionale), interruttori spenti di base (file per TeamSystem BOLSEQ, codici cliente verificati), spazio dei dati con la valvola dei giorni.
- **Da fare adesso:** ATP a 60 e 30 giorni o scaduto; dati oltre 1,2 MB.
- **Prove:** vehicles-view, ui/carichi-mezzi.

## Carichi 5/9: richiamo di un lotto (11/12/2026)

### 5. Richiamo di un lotto (pezzo richiamo)
- **Lettura nuova:** GET /api/workspace/recall (sola lettura, una transazione su stato, archivio e storico), per amministrazione e laboratorio; in prova calcolata nel browser.
- **Schermata e stampa:** Ctrl K › «Richiamo di un lotto»; chi l'ha ricevuto (con telefono), giacenza, ordini aperti, lavorazioni, altri movimenti, conto del lotto, conta in cella, simulazione con ora di inizio e fine; CSV.
- **Prove:** lot-recall, recall-api, ui/carichi-richiamo (tempi nel testo della PR).
- **Misure (anno finto di 7.300 ordini archiviati, motore d1 di prova):** circa 66.000 righe lette per ricerca (ordini archiviati circa 36.700, storico circa 29.600: si scorre tutto l'archivio con json_each, senza indice), oltre la soglia di circa 50.000 della NOTA V2 e in crescita con gli anni; CPU del Worker da circa 2 a 9 ms su questo PC (9 ms con tutti i test in corsa), vicina al limite di 10 ms del piano gratuito, con uno stato caldo di prova quasi vuoto. Proposta, come lavoro a parte: filtro per data o tabella indice lotto → ordine (migrazione additiva).

### 5b. Ricerca per articolo con periodo, lato server (flusso completo F9, 14/12/2026, ramo ufficio/flusso-D-ricerca)
Richiesta di Teo del 14/12/2026: cercare «solo il codice» e sapere quando l'abbiamo venduto, a chi e quanto. L'interfaccia è nel pezzo F10 (in fondo a questo file).
- **Lettura:** `GET /api/workspace/recall?productId=…` senza lotto, con `from`, `to` (AAAA-MM-GG) e `customer` facoltativi: di base 3 mesi fino a oggi, al massimo un anno; date sbagliate, inizio dopo la fine o periodo più lungo: 400 con la frase. Con il lotto resta il richiamo di prima, invariato. Stessi profili e stesso accesso del richiamo; una sola transazione (`readProductHistory` in `lib/server/recall.ts`), nessuna scrittura (`tests/trace-api.test.ts`).
- **Calcolo:** `productHistory` (`lib/trace-search.ts`, puro): vendite con la data del documento, numero con anno e sempre con la data («DDT 812/2026 del 14/12/2026»; senza numero leggibile, il riferimento scritto e la data), DDT o fattura accompagnatoria, cliente, quantità, cartoni, mezzo; lavorazioni ed entrate; resi con il cliente del documento; filtro del cliente (id, codice o parte del nome); consegne non riuscite segnate e fuori dal venduto; riepilogo «a chi e quanto». Nella risposta le ultime 500 righe di vendita; totali e riepilogo contano tutte le righe (`tests/trace-search.test.ts`, anche una prova a caso di 400 casi con seme fisso).
- **Costo:** le letture restano nel periodo, con gli indici (giorno degli ordini d'archivio, ora dello storico, articolo dei lotti); ordini d'archivio ridotti dal database ai campi che servono. Ordini chiusi più di 62 giorni dopo la fine del periodo non si leggono (la frase dei limiti lo dice). Oltre 2.000 ordini, 5.000 movimenti o 500 lavorazioni: «tagliato».
- **Misure (anno finto di 7.300 ordini archiviati, motore d1 di prova, `tests/trace-api.test.ts`):** 3 mesi circa 9.400 righe lette (il richiamo per lotto ne legge circa 66.000); un anno intero, tagliato a 2.000 ordini, circa 36.700 righe (lo storico dell'anno ne pesa circa 29.200). CPU del Worker su questo PC, con il PC carico di altri lavori: circa 33-60 ms, perché la prova mette lo stesso articolo in 20 ordini al giorno (1.100-2.000 ordini letti). Sopra i 10 ms del piano gratuito di Cloudflare: da controllare con i volumi veri prima della pubblicazione.
- **Collaudo fase 1 (CPU):** `productHistory` raggruppa le uscite solo sui lotti dell'articolo (`productExits`, uguale a `shipmentViews` su quei lotti: prova a caso da 400 ordini in `tests/trace-search.test.ts`), il testo del documento si fa una volta per uscita e il database non scrive i campi vuoti degli ordini d'archivio. Giro più veloce della ricerca di 3 mesi sullo stesso anno finto: da circa 23-29 ms a circa 18-20 ms su questo PC; `tests/trace-api.test.ts` ora pone il limite di 30 ms. Restano circa il doppio dei 10 ms con 20 ordini al giorno tutti con lo stesso articolo: la CPU vera va letta nella dashboard di Cloudflare con i volumi veri; se non basta, servono i totali calcolati dal database oppure il piano a pagamento (decisione di Teo).

## Carichi 2/9 · Regole dei carichi (11/12/2026)

### 2. Regole dei carichi (pezzo regole-carichi)
Decisioni di Teo dell'11/12/2026: «la temperatura da inserire la puoi togliere»; «il DDT deve passare tutti i dati a teamsystem… l'amministratore fa come revisore e la manda. da li si scarica il magazzino e segna la partenza».
- **Flusso TeamSystem:**
  - pronto → «Passa a TeamSystem» (ts.send) → emissione in TeamSystem → numero e data nel gestionale (ts.issue, scritti a mano: TeamSystem Azienda Cloud non rimanda i documenti emessi) → partenza: solo allora lo scarico.
  - Se il pronto cambia dopo l'emissione, la partenza è bloccata finché l'amministrazione non conferma.
  - Con il documento emesso il riferimento libero (documentRef) non scavalca queste regole; «Annulla il passaggio» libera il numero, che si può registrare di nuovo.
  - Nessuna partenza «da numerare».
- **Dominio:**
  - load.plan (giorno, mezzo, fermata); pronto con le pedane; partenza con il documento emesso.
  - Doppioni bloccati per serie + anno + numero, con l'indice nello stato e mai con letture dell'archivio.
  - Pedane, EPAL e mezzo una volta per documento; saldo EPAL; ATP.
  - Azioni: order.docFix, order.swapLot, order.fixShippedLot, epal.return, epal.adjust, ts.send, ts.issue, ts.cancel.
- **Calcoli:** lib/day-loads.ts, lib/bolla.ts, lib/ts-flow.ts (stato del documento e controllo di fine giornata).
- **Regola per tornare indietro:** il codice di prima accetta gli stati nuovi ma ignora order.ts: nel frattempo le uscite si registrano con il riferimento libero; dopo la ripubblicazione si usa «Correggi documento» per quelle uscite.
- **Prove:** carichi-teamsystem, carichi-partenza, carichi-piano, carichi-epal-lotti, ts-flow, day-loads, bolla, carichi-archivio-api.

## Carichi 10 · Calendario degli ordini (11/12/2026)

### 10. Calendario (pezzo calendario)
Decisione di Teo dell'11/12/2026: «creami un bel calendario dove si possono vedere gli ordini per quando sono e quando consegneremo».
- **Vista nuova «Calendario»** dopo «Ordini», anche da Ctrl K: mese, settimana, elenco sul telefono. Per ogni giorno: arrivati e consegne, stati a parole, totali CRT · pedane · mezzi, barretta dei posti, filtri, pannello del giorno.
- **Sposta consegna** (order.reschedule, anche il laboratorio): niente giorni passati né ordini partiti; avvisi su posti, ATP, feste e lotti; scritto nello storico.
- **Piano gratuito:** nessuna lettura nuova, nessun aggiornamento periodico.
- **Prove:** carichi-reschedule, calendar, ui/carichi-calendario.
- **Dopo l'unione con le regole dei carichi:** nel calendario il pronto si divide in «Pronto», «In TeamSystem» e «Documento emesso»; «Sposta consegna» con il documento già emesso lo dice nello storico e chiede di avvisare l'amministrazione per la data del trasporto.

## Carichi 6 · Stampe del carico (11/12/2026)

### 6. Stampe del carico (pezzo stampe-carico)
- **Documenti A4:** scheda di carico per cliente e giorno in ordine di carico (CARICO n DI m, FOGLIO di ogni ordine, colonne «SE DIVERSO, SCRIVI», NON CARICARE, «SURGELATO · CONSERVARE A −18 °C», documento di TeamSystem, EPAL, firme; nessuna temperatura da scrivere); foglio del mezzo (codice del piano, cassone pulito, ATP, pedana da ricontare); cartelli «PEDANA N DI M» due per A4, dalle pedane scelte nel configuratore; riepilogo per la bolla («NON È UN DDT»); elenco «Documenti da fare in TeamSystem».
- **Meccanismo:** pickJob con il tipo 'carichi'; promemoria di stampa per ogni ordine e per ogni piano. Accessi: Ordini › «Stampa il carico di oggi» e «Stampa i cartelli delle pedane di oggi». Riepilogo per la bolla, elenco per l’amministrazione e stampe per mezzo o per fermata: si aprono dalla schermata «Carichi del giorno» (pezzo schermata-carichi); fino ad allora solo nel programma e nelle prove.
- **Prove:** load-sheet, ui/carichi-stampe (misure, PDF in bianco e nero fuori dal repository).

## Carichi 7/9 · Partenza, correzioni ed EPAL (11/12/2026)

### 7. Partenza, correzioni ed EPAL (pezzo partenza)
- **Registra la partenza:**
  - solo con il documento emesso in TeamSystem, che nella finestra è in sola lettura;
  - pedane, EPAL, mezzo con ATP, autista o targa del cliente;
  - correzione di un'uscita;
  - niente temperatura, niente «da numerare».
- **Scheda dell'ordine › Altro:** documento emesso in TeamSystem (a mano, riserva dell'amministrazione), lotto preso diverso, correggi documento, lotto partito diverso, rif. ordine cliente, EPAL rese, rettifica EPAL.
- **Prove:** dispatch-input, carichi-partenza-api, ui/carichi-partenza, smoke (passo della partenza).

## Carichi 8 · TeamSystem (11/12/2026)

### 8. TeamSystem (pezzo file-teamsystem)
Decisione di Teo dell'11/12/2026: «il DDT deve passare tutti i dati a teamsystem… l'amministratore fa come revisore e la manda».
- **Ordini › «TeamSystem»:**
  - «Da passare»: i dati con «Copia» e «Copia tutto»; il CSV; il file BOLSEQ-TUTTO per IMPASCII, spento finché il Test in TeamSystem non va bene.
  - «In TeamSystem»: il numero si scrive a mano.
  - «Fine giornata», cinque elenchi: documenti emessi non partiti, partenze senza documento, documenti passati senza numero, partenze diverse, riferimento libero con un documento emesso.
- **Da confermare con il Test:** tutto quello che sta in BOLSEQ_FORMATO (lib/teamsystem-bolseq.ts).
- **Prove:** teamsystem-bolseq, teamsystem-export, ts-flow, ui/carichi-teamsystem.

## Carichi 9/9 · Schermata «Carichi» (11/12/2026)

### 9. Schermata «Carichi» (pezzo schermata-carichi)
- **Vista nuova «Carichi»** dopo «Ordini» (anche Ctrl K): giorno, 5 numeri, da controllare, senza giorno e in ritardo, banchina con i mezzi disegnati, fermate con pedane disegnate, un solo pulsante principale, menu Altro, stato del documento di TeamSystem e pulsante «TeamSystem», stampa del carico, schede «EPAL dei clienti» e «Richiamo di un lotto»; piano in bozza salvato con una sola operazione.
- **Prove:** loads-view, ui/carichi-schermata, smoke e overlap con le viste nuove.
- Aggiornati la riga 3 e «Prossimo passo».
- Nel menu «Carichi» sta subito dopo «Calendario», che a sua volta sta subito dopo «Ordini». Dettagli in docs/CARICHI.md (sezione 9) e docs/INTERFACCIA.md («Carichi (11/12/2026)»).

## Carichi · collaudo giro 1 (11/12/2026, ramo ufficio/carichi-pedane-ddt)
- **Sicurezza della partenza:** mezzo e ATP valido obbligatori per le consegne con i nostri mezzi (anche ATP non scritto); `load.day` sempre; ora vera di partenza facoltativa.
- **Resi:** bloccati, con il riferimento; mai insieme alla merce buona dello stesso lotto; «NON CARICARE» con quantità e riferimento. (L'area dei resi è stata tolta nel giro 3.)
- **Da correggere in TeamSystem:** elenco che resta (`tsFixes`, `ts.fixDone`), scheda nella finestra TeamSystem e voce in «Da fare adesso»; «Consegna non riuscita» (`order.failedDelivery`).
- **Peso e letture:** rilettura dei 15 s senza i conteggi dell'archivio (`?leggero=1`), sospesa in prova; ordini chiusi di base 14 giorni; valvola 7 → 3 → 1; ufficio fermo oltre 1,9 MB, ponte fino a 2 MB.
- **Schermate:** «Non parte» / «Troppo pieno: N pedane fuori»; Calendario con gli stessi numeri di Carichi, «di cui N da produrre», posti solo dei mezzi con ATP valido; testata di Carichi con i numeri della bozza; «Recapito da completare»; «Senza recapito: N clienti» sul richiamo; segno dell'ultimo file BOLSEQ e pulsante nascosto se il file è spento; nomi lunghi su due righe nelle stampe; modalità prova senza date chiuse anche per l'ordine partito.
- **Regola per tornare indietro:** sostituita nel giro 3 (vedi «Carichi · collaudo giro 3»): niente più area dei resi. Dal giro 4 vale la procedura «Tornare a main» (vedi «Carichi · collaudo giro 4»). Oltre circa 15-20 ordini al giorno serve una patch minima di main con la valvola: da decidere con Teo.
- Dettagli in docs/CARICHI.md («Collaudo giro 1»).

## Carichi · collaudo giro 2 (12/12/2026, ramo ufficio/carichi-pedane-ddt)
- **Resi (BRC/IFS):** (l'area fissa dei resi del giro 2 è stata tolta nel giro 3) un record di reso non si unisce mai a merce buona; il blocco del reso non scende: l'esito «rientro» era «Sposta» con motivo e responsabile (dal giro 4 è «Esito del reso», solo l'amministrazione), l'esito «scarto» è «Scarto»; il FEFO e l'assegnazione automatica non prendono mai dalla quarantena. In «Da fare adesso»: «Reso da controllare» con «Esito del reso».
- **Consegna non riuscita:** non sembra più una consegna fatta: scheda «Consegna non riuscita» in rosso, Carichi «Non consegnato · DDT n · merce in quarantena», fuori da cassone, ordine di carico, EPAL al rientro e posti del Calendario; nel richiamo la riga resta con la nota. Saldo EPAL riportato a prima della partenza (−consegnate +rese); rifiutata sui ritiri; voce del menu nascosta quando non serve.
- **Partenza:** «consegniamo noi» senza il carico è rifiutata anche dall'API (`vehicle-missing`); un ordine nuovo mai passato a TeamSystem non parte con il solo riferimento libero (`ts-missing`). Il riferimento libero resta per gli ordini di prima (senza consegna o ritiro). Le prove scritte prima usano `legacyDispatch`, che il server e la prova non passano mai.
- **ATP:** avvisi indipendenti (troppo pieno e ATP), riga rossa «Questo mezzo non parte» in testa al mezzo e conferma quando gli si assegna una fermata; avviso in «mezzo aggiunto»; sulla carta «NON PARTE · ATP SCADUTO (mm/aaaa)» o «NON PARTE · ATP DA SCRIVERE» su fondo nero.
- **Da correggere in TeamSystem:** voci anche per reso con FT, DDT138, D.D.T., bolla, fattura; per «Annulla il passaggio» dopo l'emissione; per l'ordine annullato dopo il passaggio senza numero; una sola voce «spostato» per ordine; avviso da 200 voci; al tetto (300) la voce che esce è scritta nello storico.
- **Stampe:** NON CARICARE corto e a capo (altezza calcolata da `ncRowMm`), frase fissa su due righe, nome lungo del cliente su due righe a 18 pt, nome lungo del foglio a 14 pt.
- **Schermate:** NON CARICARE solo sulle fermate da caricare e una frase per articolo; «Troppo pieno» solo sulle fermate le cui pedane restano fuori; ora vera di partenza in Carichi, nella scheda e nel richiamo; Calendario con «+ N CRT in attesa di produzione» e posti solo dei mezzi con ATP valido (a parte quelli su mezzo non valido e da assegnare); «Senza recapito: N clienti, elenco nel CSV» una volta in cima al richiamo; un solo segno «Da completare: …» per cliente; chip con la data del documento emesso.
- **Letture:** risposte 409 e duplicate senza i conteggi dell'archivio; la stessa riga non si riconvalida a ogni lettura (cache per database e versione nell'isolato). Il valore vero di CPU del Worker non è misurato: va letto nella dashboard di Cloudflare prima di pubblicare.
- **Smoke a volte rosso (punto 11):** la causa era nel campo «Cliente» del nuovo ordine: uscendo dal campo partiva un timer di 150 ms che chiudeva l'elenco; rientrando e premendo Invio dopo quel tempo l'elenco era già chiuso e l'Invio non sceglieva il cliente (riprodotto 10 volte su 10). Ora il timer si annulla quando il fuoco torna nel campo; smoke prova proprio questa sequenza.
- **Prove:** carichi-giro2, carichi-giro2-viste, ritorno-main e le prove vecchie aggiornate; le prove dell'interfaccia fanno partire gli ordini nuovi con il documento emesso e il mezzo (`tests/ui/partenza-prova.mjs`).

## Carichi · collaudo giro 3 (12/12/2026, ramo ufficio/carichi-pedane-ddt)
Decisione del capo-squadra dopo il giro 3 (fascicolo `2026-12-10-ordini-magazzino-pedane-ddt.md`, «Collaudo finito e decisioni del capo-squadra»): la quarantena dei resi NON è una quarta area.
- **Resi senza area speciale:** `RETURN_AREA` e `isReturnArea` non ci sono più; il limite delle 3 aree è di nuovo quello di main (`ensureArea`, `validateState`). Ogni reso (`lot.return` e `order.failedDelivery`) è un record di lotto separato con `returnRef` e `blocked = quantity`, nell'area scelta fra quelle che ci sono; di base quella del lotto di partenza. Mai fuso con un altro record. FEFO, prenotazioni, righe d'ordine per lotto, «lotto preso diverso», «lotto partito diverso», entrata, inventario, carico della produzione e trasferimenti verso un record buono lo escludono. Nel giro 3 si usciva solo con «Sposta» (reso buono → merce buona, anche nella stessa area, con motivo e responsabile) o «Scarto». Dal giro 4 il reso buono esce solo con «Esito del reso», solo per l'amministrazione; «Sposta» non lo libera più.
- **Niente doppio conteggio con lo stesso DDT:** consegna non riuscita rifiutata se per quel documento c'è già un reso («Per il DDT … c'è già un reso di N CRT: registra il resto con «Reso».»); reso rifiutato se c'è già la consegna non riuscita; più resi parziali permessi, ma per ogni lotto non oltre i cartoni partiti con quel documento. Dal giro 4 la consegna non riuscita dopo resi parziali è accettata e mette in quarantena solo il resto (vedi «Carichi · collaudo giro 4»).
- **Niente rettifica sui resi:** `lot.adjust` (e `lot.consume`) su un record con `returnRef` è rifiutato. Dal giro 4 il messaggio è «È un reso in quarantena: se è buono serve «Esito del reso» (amministrazione), se no «Scarto».» (`RETURN_LOCKED`, `lib/domain.ts`).
- **Tornare a main:** `tests/ritorno-main.test.ts` è una prova vera e verde: il codice della versione di ritorno d1b9739 (`RITORNO` nella prova; fino alla #65 era `origin/main`) legge lo stato del ramo con 3 aree, resi in quarantena, consegne non riuscite e voci «Da correggere». Con main i record di reso vanno lasciati stare (main non conosce `returnRef`: «Blocco» e «Rettifica» li tratterebbero come merce normale) e la lista «Da correggere» non si vede; i dati restano nella riga. Giro 4: leggere sì, lavorare a lungo no (vedi «Carichi · collaudo giro 4», «Tornare a main»).
- **Perché 14 file di prove vecchie usano `legacyDispatch`** (calendar, carichi-base, carichi-reschedule, carichi-teamsystem, domain, domain-movements, lot-recall, minori-dopo-da-produrre, order-demand, orders-da-produrre, orders-shipments, pallet-config, pick-list, recall-api; cambiati in f8fb257): è un cambio voluto. Dal giro 2 la partenza vuole mezzo e documento (`vehicle-missing`, `ts-missing`, `lib/domain.ts`, `order.dispatch`); quelle prove provano altro (conteggi, calendario, richiamo, pedane) e partivano con il solo riferimento libero. `legacyDispatch` è un campo del contesto che solo le prove passano: il server non lo passa mai (`git grep legacyDispatch -- lib app`: solo `lib/domain.ts`). Le regole nuove della partenza si provano senza (`tests/carichi-giro2.test.ts`, `tests/carichi-partenza-api.test.ts`). Il ponte non usa `order.dispatch`: un dispositivo può registrare solo `production.deviceClose` (`lib/domain.ts`, «Il dispositivo può registrare soltanto la chiusura della lavorazione.»), e `bridge/` non nomina `order.dispatch`.
- **Piccole correzioni:** `RETURN_DOC_REF` riconosce anche «DDT-140», «ddt nr 5», «FA/12», «Fatt. 12»; «Stampa il carico di oggi» alto 44 px al tocco; sulla scheda di carico i nomi lunghi degli articoli vanno a capo su 2 righe; guida rapida e foglio dell'amministrazione parlano di TeamSystem Azienda Cloud e del numero scritto a mano.
- **Prove:** `tests/carichi-giro3.test.ts`, `tests/ritorno-main.test.ts` e le prove vecchie dei resi aggiornate.

## Carichi · collaudo giro 4 (12/12/2026, ramo ufficio/carichi-pedane-ddt)
- **Resi contati sull'uscita:** i cartoni già rientrati per ogni lotto stanno sul documento dell'uscita (`OrderDocument.returned`), con l'ordine: il record vuoto del reso può andare in archivio senza che la merce si conti due volte. La consegna non riuscita dopo resi parziali mette in quarantena solo quello che manca per ogni lotto e segna sempre l'uscita, le EPAL e la voce per l'amministrazione; un reso dopo la consegna non riuscita è rifiutato solo per i lotti di quell'uscita. Prove con `partition` dopo ogni passo (`tests/carichi-giro4.test.ts`).
- **Rilascio del reso solo all'amministrazione** (BRC/IFS: persona autorizzata): «Esito del reso» è `lot.returnRelease` (una riga) o `lot.returnOutcome` (tutte le righe dello stesso documento, merce buona o scarto), fuori da `LAB_ACTIONS`. «Sposta» non libera più un reso; «Metti da parte» (`lot.transfer` con `keepReturn`) lo porta in un'altra area e lo lascia in quarantena.
- **Reso riconoscibile sullo scaffale:** cartello A4 «RESO – NON USARE» (niente Zebra): dalla finestra Reso esce solo dopo che il server ha accettato il reso (casella «Stampa il cartello RESO appena il reso è registrato», scelta di partenza), dalla riga del reso quando serve; il NON CARICARE dice «pedana con il cartello RESO, area X»; negli avvisi del giorno una riga per articolo e lotto, con i clienti.
- **Documenti del reso:** un DDT o una fattura mai emessi sono rifiutati («Il DDT 320 non risulta: controlla il numero»); lettere attaccate alle cifre («DDT 3O2») rifiutate; un documento di un ordine archiviato riporta l'ordine (`archiveNeeds.orderSearch`, letta solo in quel caso) e il limite vale; stesso numero in due anni senza data: chiede la data. «fa» e «ft» in minuscolo valgono con un separatore («fa/12», «ft. 3») oppure subito dopo «reso», «rientro» o «rif.» («reso fa 152»; «reso fa 2 CRT» no). Più resi parziali sullo stesso documento sono permessi finché per ogni lotto non superano i cartoni partiti; gli stessi cartoni non si contano mai due volte con «reso» e «consegna non riuscita» (dopo resi parziali la consegna non riuscita mette in quarantena solo il resto; dopo la consegna non riuscita un reso con quel documento è rifiutato). Una sola voce «Da correggere in TeamSystem» per documento, aggiornata con il totale.
- **Carta di carico:** la fermata partita o non riuscita non ha numero, non occupa posti e non entra nei totali né nella cella del Calendario; sulla scheda un numero solo, uguale al foglio del mezzo («CARICA 2° DI 3»), e «Dopo questa: X»; se le pedane non stanno sul mezzo, riquadro nero «NON STA SUL MEZZO: N PEDANE FUORI — chiedi all'ufficio». Nome dell'articolo sotto PEDANA e CODICE (53 mm utili a 14 pt) fino a 3 righe; nomi dei clienti a capo, mai «…», su cartelli, foglio del mezzo, elenco per l'amministrazione e richiamo; nel richiamo l'area dice «Cella PROVA · reso DDT 130».
- **Piano di carico e stampe:** con il piano cambiato da un'altra postazione la barra elenca i clienti che l'altra postazione ha spostato (non quelli solo scivolati di numero) e «Salva il piano» salva solo i clienti spostati da te: gli altri restano dove li ha messi l'altra postazione, al massimo con un numero di fermata diverso per fare posto ai tuoi (ricontrollo del 13/12); la scheda stampata ricorda mezzo e fermata (se cambiano, «superata»); il segno «stampato» dei carichi sta nello stato (`load.printed`, `loadPrints`, anche per il laboratorio).
- **Tornare a main (procedura):**
  1. Chiudere tutti i resi aperti («Esito del reso»): in main «Entrata» e «Blocco 0» su un lotto con un reso aperto metterebbero merce nel record del reso. Se succede, al ritorno sul ramo `upgradeState` sposta la parte libera su un record buono dello stesso lotto.
  2. In Configurazione › Carichi mettere «Ordini chiusi a portata di mano» a 7 giorni (il minimo) e fare un salvataggio qualsiasi: gli ordini chiusi da più di 7 giorni vanno in archivio.
  3. Guardare «Spazio dei dati»: tornare a main solo sotto circa 0,7 MB. Sopra, con main si legge ma dopo pochi giorni non si salva più (413), e il 413 ferma anche le chiusure del ponte.
  4. Main non ha la valvola e tiene caldi 30 giorni di ordini chiusi. Con ordini da 15 righe (2,6-3,8 KB l'uno con main: `tests/ritorno-main.test.ts` e simulazione lunga del giro 4) e circa 0,5 MB di anagrafiche e lotti, main regge in modo stabile **circa 15-20 ordini al giorno**; nella simulazione lunga, partendo senza procedura, si è fermato dopo 6 giorni a 20 ordini al giorno, 4 giorni a 50, la prima mattina a 80. Oltre circa 15-20 ordini al giorno serve una patch minima di main con la valvola: da decidere con Teo.
- **Schermo:** «Completati» non conta le consegne non riuscite (si vedono in «Mostra tutti»); al telefono «Stampa il carico», «Oggi», «Domani», «Dettagli» e «Altro» alti 44 px; schede di TeamSystem su una fila; un solo avviso per la partita IVA mancante; mezzo con ATP scaduto «Attivo, ma non parte» (ambra); «Disattiva» va a capo invece di tagliarsi; nel configuratore il colore dell'articolo è un pallino pieno; nel mese «Documento emesso» con meno margini.
- **Prove:** `tests/carichi-giro4.test.ts`, `tests/ritorno-main.test.ts` (stato da 1,5 MB, procedura, 100 ordini con il codice di main) e le prove vecchie dei resi e della scheda aggiornate.
- **Ricontrollo del giro 4 (13/12/2026):**
  - «Salva il piano» dopo un conflitto (409): sono «tuoi» solo i clienti su cui hai agito (frecce, «Metti su un altro mezzo», «Metti in questo giorno») e che risultano davvero spostati: mezzo o colonna diversi, oppure un ordine diverso rispetto a un altro cliente rimasto sullo stesso mezzo. Chi è solo scivolato di numero non è tuo. Il piano salvato è quello di adesso con sopra i tuoi spostamenti (`rebaseDraft`, `lib/loads-view.ts`); un cliente spostato da tutte e due le postazioni resta come l'ha messo l'altra e la barra lo dice («l’avevi spostato anche tu: resta così»). Prima il programma rimetteva sul Furgone 1 un cliente che l'altra postazione aveva spostato sul Furgone 2.
  - La barra del conflitto elenca solo i clienti spostati dall'altra postazione (`planChanges`), non quelli scivolati.
  - Cartello RESO stampato solo dopo che il reso è registrato; «reso fa 152» riconosciuto come documento; «1 articolo, 1 area» al singolare in Magazzino; «Stampato il» del cartello a 12 pt; un nome dell'articolo più lungo di 3 righe finisce con «…» sulla scheda (CSS `line-clamp`).
  - Prove: `tests/carichi-ricontrollo4.test.ts`; `tests/ui/carichi-schermata.mjs` (passo 6: l'altra postazione sposta il Bar, io sposto Forno e Market, «Salva il piano» manda solo Forno e Market e il Bar resta sul Furgone 2); `tests/ui/carichi-stampe.mjs` (nome lungo, «1 area», cartello RESO).
- **Giro 6 (13/12/2026):**
  - Piano dopo un conflitto: sullo stesso mezzo l'altra postazione ha spostato solo i clienti fuori dalla sequenza più lunga rimasta in ordine (`planChanges`, `lib/loads-view.ts`); a parità, in uno scambio fra due vicini, è spostato quello che è salito. Se l'altra porta il Bar in fondo, la barra elenca solo il Bar, e l'Hotel che intanto hai messo sul Furgone 2 si salva sul Furgone 2 (prima risultavano spostati anche Hotel e Bistrot e il tuo cambio si perdeva). «L’avevi spostato anche tu» vale solo se l'altra ha davvero spostato quel cliente con la stessa regola. Per i tuoi clienti resta la regola del ricontrollo (toccati da te e con l'ordine cambiato rispetto a un altro cliente del mezzo).
  - Dopo un conflitto, se non resta niente di tuo da salvare, «Salva il piano» non manda niente (nemmeno i numeri di fermata rifatti sui mezzi dell'altra postazione) e lo dice: «Niente da salvare: le tue modifiche coincidono con il piano di adesso.»
  - «reso, fa 152», «reso: fa 152» (anche «;» e «-») valgono come «reso fa 152»; «reso, fa 2 CRT» resta una frase. Il cartello RESO cerca il reso appena salvato per articolo, codice lotto e riferimento. Storico del rientro: «Esito del reso: rientro in cella.»
  - Prove: `tests/carichi-ricontrollo4.test.ts` (prove del collaudo R1, R2, R4, R6, R8, scambio, «both», punteggiatura); `tests/ui/carichi-schermata.mjs` passo 6c (stesso cambio sulle due postazioni: barra con il solo Market, «Niente da salvare», nessuna POST).
- **Giro 7 (13/12/2026):** chi resta nella stessa colonna alla stessa fermata non è mai spostato, né dall'altra postazione né da te; fra le sequenze più lunghe rimaste in ordine vale quella con più clienti fermi (`planChanges`, `lib/loads-view.ts`). Caso N13: l'altra scambia Forno e Pasticceria, l'Hotel resta alla fermata 3; la barra elenca Forno e Pasticceria e l'Hotel messo sul Furgone 2 si salva lì (prima la barra diceva «Hotel: fermata 3 → fermata 3» e il cambio si perdeva). «Niente da salvare» ha due testi: «coincidono» solo se il piano di adesso tiene i tuoi clienti dove li avevi messi, altrimenti «li ha già cambiati l’altra postazione» (`placedAsMine`). «reso – fa 152», «reso — fa 152», «reso. fa 152» e «reso (fa 152)» nominano la fattura 152. Prove: `tests/carichi-ricontrollo4.test.ts` (N1b, N8, N10, N11, N13, punteggiatura) e `tests/carichi-piano-regola.test.ts` (400 casi con seme fisso: chi resta fermo non è spostato, i tuoi dove li hai messi, gli altri come l'altra, nessuno perso o doppio).
- **Giro 8 (13/12/2026):** piano dopo un conflitto, regola dei tuoi spostamenti: un cliente che hai toccato è tuo spostamento se cambia giorno o colonna, oppure se sul mezzo cambia ordine rispetto ad almeno un altro cliente presente su quel mezzo sia nel piano di partenza sia nella tua bozza; restare alla stessa fermata non basta più per escluderlo (`movedAgainstAny`, `lib/loads-view.ts`). Per l'altra postazione resta la regola del giro 7. Caso C1: sul Furgone 1 con A B C D porti B giù e poi A sul Furgone 2, l'altra porta D sul Furgone 2: dopo «Salva il piano» il Furgone 1 è C1 B2 (prima B1 C2, scambio perso in silenzio); C2 è lo stesso errore con un cliente che entra nel mezzo. I tuoi clienti vanno nella colonna della tua bozza e nell'ordine della tua bozza rispetto ai clienti che l'altra non ha spostato (`rebaseDraft`). Terzo avviso: «Niente da salvare: non avevi spostato nessun cliente.» se nessun cliente toccato era davvero tuo spostamento, per esempio rimesso com'era (`nothingToSaveText`). «reso fa 3 giorni», «reso (fa 10 minuti)», «reso fa 2 ore» e le altre parole di tempo dopo il numero restano frasi; «reso fa 152» resta la fattura 152. Prove: `tests/carichi-ricontrollo4.test.ts` (C1, C2, C11, avvisi, parole di tempo), `tests/carichi-piano-regola.test.ts` (800 casi con seme fisso, anche «freccia e poi un altro cliente su un altro mezzo» e «l'altra toglie o aggiunge un cliente nella stessa colonna», con la regola (e): i tuoi nell'ordine della tua bozza), `tests/ui/carichi-schermata.mjs` passo 6e (caso C1 a video).
- **Giro 9 (13/12/2026):** piano dopo un conflitto, un cliente con più ordini conta come un'unità sola: se l'altra postazione aggiunge un ordine nuovo alla fermata di un cliente che hai spostato tu, l'ordine nuovo segue il tuo cliente (stessa colonna, stessa fermata) e non rende «spostato» il cliente (`followersOf` e `rebaseDraft`, `lib/loads-view.ts`). Caso D7: Furgone 1 con A B C D, l'altra aggiunge un secondo ordine di C, tu porti C in testa e D sul Furgone 2: prima il tuo C finiva alla fermata 3 con il nuovo ordine (spostamento perso), adesso il Furgone 1 è «C1 c1 A2 B3» e D va sul Furgone 2; D7b (porti solo C in testa): prima «li ha già cambiati l’altra postazione» senza salvare, adesso C si salva in testa con il nuovo ordine. Se nella fermata c'è anche un ordine che c'era già e che l'altra ha spostato lì, la fermata resta come l'ha messa lei. Tolto il terzo avviso «Niente da salvare: non avevi spostato nessun cliente.», che non compariva mai: restano «coincidono» e «li ha già cambiati l’altra postazione»; senza tuoi spostamenti veri contano i clienti che hai toccato (`nothingToSaveText`, caso C11: «li ha già cambiati»). Riferimenti dei resi (`casualDocWord`, `lib/domain.ts`): «ora» non è più una parola di tempo («reso fa 152 ora in cella» e «reso fa 1 ora» nominano la fattura), «ore» sì; «h» è tempo solo attaccata al numero o come ultima parola; «reso fa 3gg», «reso fa 2h», «reso fa 10min», «reso fa 3giorni» restano frasi senza l'avviso di errore di battitura (`docRefTypo`). Prove: `tests/carichi-ricontrollo4.test.ts` (D7, D7b, D7c, D7d, C9, C10, C11, «ora», parole attaccate), `tests/carichi-piano-regola.test.ts` (1100 casi con seme fisso: gli 800 del giro 8 più 300 con «l'altra aggiunge un ordine a un cliente già presente»).
- **Giro 10 (13/12/2026):** provato ad aggiungere «g» e «sett» alle parole di tempo dei resi e la «h» seguita dalla punteggiatura (commit 23e8903); il collaudo ha trovato 20 frasi che prima nominavano la fattura e poi non più («reso fa 152 g. Rossi», «reso fa 152 sett. B», «reso fa 152 h, Mario»): un reso così passava senza il controllo della fattura. Modifica annullata: resta la regola del giro 9. Principio: nel dubbio una frase con «fa/ft» e un numero è un documento, perché un documento in più dà un avviso visibile, uno in meno passa in silenzio. Le 20 frasi sono ora una prova (`tests/carichi-ricontrollo4.test.ts`, «giro 10»).

## Scheda per TeamSystem e percorso dell'ordine (14/12/2026, ramo ufficio/scheda-teamsystem)
Richiesta di Teo del 14/12/2026: tutti i dati per il DDT o la fattura in TeamSystem, nell'ordine della maschera, dentro un percorso collegato. Ramo sopra `ufficio/carichi-pedane-ddt` (PR #63, ora in `main`), riallineato su `main`; non pubblicato. Dettagli in `docs/CARICHI.md`, pezzo 11.
- **P1** elenco unico dei campi `TS_SCHEDA` (`lib/ts-scheda-ordine.ts`) e scheda a sezioni (`lib/ts-scheda.ts`); **P2** sei passi `orderFlow` (`lib/order-flow.ts`) e mancanze `tsMancanze` (`lib/ts-mancanze.ts`); **P3** scheda a sezioni nella finestra TeamSystem con «Salva il numero» (`components/ts-scheda-view.tsx`, `components/ts-dialog.tsx`); **P4** striscia dei 6 passi, un solo pulsante principale, «Manca qualcosa (n)» e apertura del campo giusto in Clienti e Catalogo; **P5** unione, «Manca…» collegato anche dalla finestra TeamSystem (chiude la finestra e apre il campo; il laboratorio vede solo il testo), regole CSS vecchie della scheda tolte, prova `tests/ui/scheda-teamsystem.mjs`.
- **Riallineato su `main`** (ed894da = 721efa2 + main 119c07b: #63, linea #58-#62, #65, #66), poi e07eee2 = unito main da4c386 (#67): `tests/ritorno-main.test.ts` torna verde.
- **Correzioni:** 8fcabad (collaudo e direttore artistico), 721efa2 (simulazioni e osservatore, prova a video `tests/ui/scheda-correzioni.mjs`), poi il collaudo finale: più righe «ha preso un altro lotto», numero sostituito, moduli in italiano, righe in verticale sotto i 600 px (prova a video `tests/ui/scheda-altro-lotto.mjs`).
- **Cambi in `lib/domain.ts`** (dettagli in `docs/CARICHI.md`, pezzo 11): `order.unprepare` con il documento già emesso crea una voce in «Da correggere» (`tests/carichi-teamsystem.test.ts`); `ts.issue` libera il numero sostituito solo con `wrongPrevious` = la casella (oggi «Il numero di prima non è di questo ordine (era sbagliato o è di un’altra uscita)»), un dato dell'azione (`tests/ts-numero-sostituito.test.ts`); `order.prepare` segna la riga spuntata con `PreparedLine.altLot` (facoltativo, solo `true`) e `order.swapLot` lo toglie (`tests/scheda-altro-lotto.test.ts`). Collaudo 3: la casella «era sbagliato» compare anche quando cambia solo il tipo o l'anno (`docReplaces`), `order.docFix` libera il numero di prima solo con `wrongPrevious`, e un cambio di una parte della riga toglie il segno solo con `restSame` («il resto è davvero del lotto scritto»); due dati delle azioni, niente nello stato (`tests/scheda-collaudo3.test.ts`, a video `tests/ui/scheda-collaudo3.mjs`). Collaudo 4: nuova azione `order.keepLot` «I rimanenti N … sono del lotto …: nessun cambio», per la riga segnata riaperta per il resto; toglie solo il segno, senza cambiare pronto, prenotazioni o giacenza, ed è rifiutata sulle righe non segnate; collaudo 5: anche su quelle segnate ma non ancora cambiate in parte in questo pronto, con la stessa regola del pulsante (`swapReopened` in `lib/domain.ts`) (`tests/scheda-collaudo4.test.ts`, anche 300 sequenze a caso con seme 20261216; a video `tests/ui/scheda-collaudo4.mjs`). Campi nuovi dello stato: `altLot` e, dalla revisione del reparto, `docWhere` (dove era un numero tolto senza la casella). La versione online (6c8bb05) controlla le righe del pronto senza guardare i campi in più; le versioni di ritorno d1b9739 e da4c386 leggono lo stato del ramo con un cambio parziale, «nessun cambio», un annullato dopo l'emissione e `docWhere` (`tests/ritorno-main.test.ts`).
- **Revisione del reparto (PR #69, testa f1234db, 14/12 sera):** S1 numeri scambiati fra due uscite: la casella si chiama «Il numero di prima non è di questo ordine (era sbagliato o è di un’altra uscita)»; un numero tolto senza casella resta usato, ma il rifiuto dice dov'era e offre «Sì, il DDT 128 è di questo ordine: usalo qui» (`reuse`, mai su un numero tenuto da un documento o senza traccia); S2 `ts.send` e `ts.issue` rifiutati con righe `altLot`, la partenza lascia la voce `partito-diverso`; S3 una sola voce «annullato» per documento; UI-1 «Lotto preso diverso» riaperto con i campi vuoti; UI-2 «Manca…» non riapre le schede al rientro; UI-3 e UI-4 testi della finestra TeamSystem; TEST-1 ritorno a d1b9739 e da4c386; TEST-2 elenco dei campi scritto a mano in `tests/ts-scheda.test.ts`. Prove: `tests/scheda-revisione-reparto.test.ts`, `tests/ts-numero-sostituito.test.ts` (seme 20261215), `tests/ritorno-main.test.ts`, a video `tests/ui/scheda-revisione.mjs` col server vero. I messaggi in italiano dei moduli non bloccano il reinvio: provato a video, nessuna modifica al codice. Dettagli in `docs/CARICHI.md`, pezzo 11.
- **Collaudo 7 e revisore della PR #69 (14/12 sera):** «Correggi documento» riprende un numero tolto da un'altra uscita senza casella con la conferma «Sì, … usalo qui» (`reuse` su `order.docFix`: numeri scambiati fra due uscite partite); la voce «annullato» di «Annulla pronto» è per documento (DDT 49 e DDT 50 hanno ciascuno la sua); il file di TeamSystem rifiutato per una riga «ha preso un altro lotto» dice che nessun documento del file è stato registrato. Prove: `tests/scheda-collaudo7.test.ts` (seme 20261217), a video `tests/ui/scheda-revisione.mjs` col server vero.
- **Collaudo 8 sulla PR #69 (14/12 sera, testa 917b480):** documento unico per più ordini: «Correggi documento» corregge tutte le uscite e i passaggi dello stesso documento (`sameDocumentExits`), e in `ts.issue` un ordine non prende il numero della seconda uscita dell'altro ordine (doppione rifiutato); numeri scambiati fra due uscite partite: il rifiuto dice la strada del numero di appoggio, scritta anche nella guida; una voce «annullato» per documento anche fra «Annulla pronto», «Annulla il passaggio» e «Annulla tutto», e la voce cambia testo se la merce parte con quel documento; testi veri per il numero di prima ancora usato, per il numero di un ordine annullato e per la riga «ha preso un altro lotto» alla partenza; in «Correggi documento» la casella dice «… non è di questa uscita …». Prove: `tests/scheda-collaudo8.test.ts` (anche 300 sequenze a caso con seme 20261218), a video `tests/ui/scheda-revisione.mjs` col server vero e `tests/ui/scheda-collaudo3.mjs`.
- **Collaudo 8, giro 2 (15/12, testa 974ab77):** «Annulla tutto» su un ordine di un documento unico già partito, o ancora valido, con un altro ordine: la voce dice di correggerlo togliendo l'ordine, non di annullarlo; il documento unico si riconosce senza il rif. ordine del cliente («Correggi documento» corregge tutti gli ordini anche se il rif. è stato scritto dopo su uno); in `ts.issue` conta solo l'uscita partita con il passaggio (`ts.departed`), mai tutte le uscite degli altri ordini (niente doppioni nemmeno dopo un cambio di numero o con un ordine annullato); la voce «annullato» non dice più di annullare un documento con cui parte la merce di un altro ordine o su cui viene corretta un'uscita; `validateState` controlla la forma delle chiavi di `docWhere` e il tipo delle voci «Da correggere». Testi: con la casella lo storico dice «non è di questo ordine» / «non è di questa uscita: torna libero» invece di «era scritto sbagliato»; il rifiuto dei numeri scambiati chiede la casella anche all'ultimo passo. Prove: `tests/scheda-collaudo8-giro2.test.ts` (anche 300 sequenze a caso con seme 20261219, con rif. cliente e «Annulla tutto»).
- **Collaudo 8, giro 3 (15/12, testa 62df74a):** le voci «annullato» non si riscrivono più a pezzi in tante azioni. Una voce nasce da un fatto fisso salvato nella voce (`TsFix.ann`, facoltativo: tipo, numero, data, documento = cliente e indirizzo, ordini tolti, ultima azione) e il testo lo calcola una sola funzione, `annulledText` in `lib/domain.ts`, dopo ogni azione: «annulla in TeamSystem il DDT … di <cliente> (ordine …)» se il numero non è più di nessuno; «vale ancora per l’ordine …: non annullarlo» con la merce degli ordini tolti da togliere dal documento; «è in TeamSystem per merce non partita» se resta solo sul passaggio di un ordine con il pronto annullato; «è stato riusato per <altro cliente>: controlla che sia intestato a lui». Una voce per documento e numero, sull'ordine dell'ultima azione, che nomina cliente e ordini (due clienti con lo stesso numero hanno due voci diverse). Tolti `docKept`, `docInUse` e le riscritture alla partenza e in «Correggi documento». Le voci scritte prima (senza `ann`) restano com'erano; una voce con un ordine partito con quel numero e poi archiviato resta com'era. Main da4c386 legge lo stato (ignora `ann`), `validateState` del ramo legge le voci di 62df74a. Prove: `tests/scheda-collaudo9.test.ts` (sonde M1, M2, M3, B1, B2 del giro 3; 500 sequenze a caso con seme 20261220 e un oracolo scritto a parte). Testi attesi aggiornati nelle prove dei collaudi 8 e del giro 2, in `tests/carichi-giro2.test.ts` e `tests/carichi-ts-correggere.test.ts`. La guida rapida non cita più i file delle prove.
- **Collaudo 9, giro 1 (15/12, testa e8dd8fc):** sempre dentro `annulledText`. Numero ripreso dallo stesso cliente su un altro indirizzo: la voce nomina le due consegne invece di «riusato per Bianchi… merce di Bianchi» (prova «R1»); chi tiene il numero con un'altra data lo dice (prove «R3»). Le voci scritte da main senza il fatto ricevono il fatto quando un'uscita o un passaggio prende il loro numero, così non chiedono più di annullare un numero ripreso da un altro cliente (prove «vecchie»); finché nessuno lo tiene restano com'erano. Il fatto tiene gli ultimi 50 ordini (prova «F», prima il 51° «Annulla il passaggio» veniva rifiutato); la chiave del documento non ha più il tetto di 400 caratteri (prova «R2», prima «Annulla pronto» veniva rifiutato con cliente e indirizzo lunghi); `validateState` rifiuta un fatto di forma impossibile (prova «validateState: … forma impossibile»). Prove in `tests/scheda-collaudo9.test.ts`. Resta com'era (deciso nel collaudo 8, prova «numero di un ordine annullato» in `tests/scheda-collaudo8.test.ts`): dopo «Annulla tutto» il numero resta bloccato anche con «usalo qui».
- **Revisione del reparto sulla testa a43d4ec (15/12), F2:** con «Annulla pronto» dopo il DDT 10 e poi il numero 11 scritto spuntando «Il numero di prima non è di questo ordine» (anche in «Correggi documento»), la voce «annullato» non dice più «annulla in TeamSystem il DDT 10 … di Bianchi»: dice che il 10 non era di quell'ordine e di controllare in TeamSystem di chi è prima di annullarlo (segno facoltativo `ann.notOurs`, main lo ignora). Senza casella nulla cambia; il segno cade se il 10 torna a un ordine della voce. Prove in `tests/scheda-reparto-f2.test.ts` (attesa di «M3 (V2)» in `tests/scheda-collaudo9.test.ts` aggiornata: è proprio questo caso). Guida: corretto l'esempio dei numeri scambiati (P ha il 160 di Q).
- **Invariati:** `lib/teamsystem-bolseq.ts`, `TS_PORTO`, il server, il ponte.
- **Aperti:** ordine di righe e piede da confermare con le foto di FATTRA; codice del Porto da chiedere all'amministrazione; nelle fermate di Carichi il pulsante diceva ancora «Passa a TeamSystem» (`components/loads-panel.tsx`), mentre scheda e coda dicono «Apri la scheda TeamSystem» (sistemato nel flusso finale, correzione giro 1, fb90e99).
- **Prove:** `npm test`, `npm run check`, `npm run build`, `git diff --check`; a video, lanciate sull'ultimo commit (revisione del reparto): `tests/ui/smoke.mjs` e `scheda-revisione.mjs` (archivio vuoto, server vero), `scheda-teamsystem.mjs`, `scheda-correzioni.mjs`, `scheda-altro-lotto.mjs`, `scheda-collaudo3.mjs`, `scheda-collaudo4.mjs` (modalità prova).

## Flusso completo, pezzo F1: conferma del carico nel dominio (14/12/2026)
Ramo `ufficio/flusso-A-conferma` da 0840fbb; non pubblicato. Dettagli in `docs/CARICHI.md`, «Flusso completo: conferma del carico».
- **Fatto:** `order.prepare` con lotto diverso (`swaps`, `accept`, `swapLosers`), cartoni in più (`extra`), resto chiuso (`closeRest`), codice del foglio (`sheet`, `prepared.confirm`, `prepared.proposed`), cartone rotto (`broken`, con «da decidere» del laboratorio); `order.unclear`; `lot.scrap` con `brokenOf`; `canRecordAction` sul server. Il laboratorio non ha più «Lotto preso diverso» (`order.swapLot`).
- **Stato salvato:** campi nuovi facoltativi (`prepared.confirm`, `prepared.proposed`, `prepared.broken`, `order.unclear`), controllati solo se ci sono.
- **Prove:** `tests/load-confirm.test.ts` (con una prova a caso da 400 casi, seme fisso), `tests/permissions-flusso.test.ts` (anche dall'API); aggiornate `carichi-base`, `dispatch-input`, `carichi-archivio-api` per il permesso tolto.
- **Collaudo fase 1 (corretto):** il cartone rotto deciso resta fuori dalla merce libera fino allo scarto con `brokenOf`, anche negli eventi dopo la conferma; «Annulla pronto», annullamento e perdita del pronto aspettano lo scarto; la partenza aspetta la risposta al «da decidere». Prova: `tests/cartone-rotto-tenuto.test.ts` (seme fisso, 360 casi).

## Flusso completo, pezzo F1b: mancanze della conferma (14/12/2026)
Stesso ramo `ufficio/flusso-A-conferma`, sopra F1; non pubblicato. `tsMancanze` (`lib/ts-mancanze.ts`) aggiunge «Manca la conferma del carico» (pronto senza `prepared.confirm`), «Da chiarire» (`order.unclear`) e «Scarto non registrato» / «Scarto da registrare dall'amministrazione» (cartone rotto con `scrapped: false`, anche dopo la partenza). Nessuna blocca «Copia». Nella pagina «Da chiarire» apre la finestra del pronto; la voce dello scarto apre lo scarto già compilato (F3, solo amministrazione). Prova: `tests/ts-mancanze-flusso.test.ts`.

## Flusso completo, pezzo F3: pagina «Conferma del carico» (14/12/2026)
Ramo `ufficio/flusso-B` (da `ufficio/flusso-A-conferma` con il foglio F2 unito); non pubblicato. Dettagli in `docs/CARICHI.md`, «Pagina Conferma del carico».
- **Fatto:** la finestra del pronto diventa «Conferma del carico – Uscita n» con le righe R1… del foglio, lotto diverso, «Parte al prossimo giro», «Non si legge», cartoni in più con «cliente d'accordo», cartone rotto con la domanda e lo scarto compilato, codice del foglio con «Ristampa», «Correggi la conferma». La bozza diventa l'azione in `lib/load-confirm.ts` (puro). Il laboratorio non vede i campi dell'amministrazione.
- **Stato salvato e dominio:** invariati (usa i campi di F1).
- **Prove:** `tests/load-confirm-draft.test.ts` (13 casi, prova a caso da 400 bozze con seme 20261214); a video `tests/ui/conferma-carico.mjs` su archivio vuoto, a 1440 e 390×844.

## Flusso completo, pezzo F4: pedane confermate a versioni, mezzo proposto (14/12/2026)
Ramo `ufficio/flusso-B`, sopra F3; non pubblicato. Dettagli in `docs/CARICHI.md`, «Pedane confermate a versioni e mezzo proposto».
- **Dominio:** `order.prepare` con `load` crea la versione 1 delle pedane (`prepared.loads`, somme per lotto = cartoni pronti); nuova azione `order.palletsFix` (solo amministrazione) che aggiunge v+1 prima o dopo la partenza; nello stato v1 e ultime 4, la v21 si rifiuta. Mezzo proposto con `proposedVehicle` (solo «consegniamo noi», piano attivo o unico mezzo attivo con l'ATP valido; collaudo A+B: un vecchio mezzo attivo con l'ATP scaduto non toglie la proposta, prova in `tests/pallets-confirm.test.ts`). La finestra di partenza propone pedane, EPAL, mezzo e autista confermati al carico e avvisa se diversi (`confirmedLoadWarning`, `tests/dispatch-input.test.ts`).
- **Interfaccia:** nessuna in questo pezzo (la fa F5). Le pagine di prima non mandano `load` e funzionano come prima.
- **Prove:** `tests/pallets-confirm.test.ts` (casi 7, 8, 11, 11b, 11c, 12, C2 con v6 e v21, permessi, archivio, forma; prova a caso da 360 pronti con seme 20261214: 212 accettati e 148 rifiutati, con catene di correzioni fino alla v21).

## Flusso completo, pezzo F4b: le pedane seguono il lotto, promemoria per TeamSystem (14/12/2026)
Ramo `ufficio/flusso-B`, sopra F4; non pubblicato. Dettagli in `docs/CARICHI.md`, «Le pedane seguono il lotto».
- **Dominio:** `order.fixShippedLot` (con `load` facoltativo) e `order.swapLot` aggiungono la versione v+1 delle pedane nello stesso salvataggio; senza `load` la proposta di `swapInPallets` (`lib/pallet-swap.ts`), segnata `auto: true`. Con il numero di TeamSystem nasce la voce «Lotto partito diverso nell'uscita n (DDT … del gg/mm): … → … × q. Correggi il documento in TeamSystem.». `order.swapLot` su un pronto con la conferma del carico si rifiuta («Correggi la conferma»). Nuove funzioni `palletsMismatch` e `autoPalletMulti` per F8a e F10.
- **Cambia per chi usa il gestionale:** ogni pronto registrato con la conferma del carico (F1 in poi) è una conferma, quindi «Lotto preso diverso» funziona solo sui pronti di prima. La voce del menu resta finché F5b non la sistema.
- **Prove:** `tests/pallets-follow-lot.test.ts` (casi 1, 1b, 1c, 2, 3, 4, 5, 5c, 6, 9, limite della v21, porta di `lot.scrap`, forma, archivio; prove a caso con seme 20261215: 600 composizioni di pedane e 300 uscite con catene di correzioni). Cinque prove di prima che registravano «Lotto preso diverso» su un pronto nuovo ora partono da un pronto senza conferma (carichi-archivio-api, carichi-epal-lotti, carichi-teamsystem, dispatch-input, permissions-flusso).

## Flusso completo, pezzo F5: pedane e mezzo nella conferma del carico (14/12/2026)
Ramo `ufficio/flusso-B`, sopra F4b; non pubblicato. Dettagli in `docs/CARICHI.md`, «Pedane e mezzo».
- **Interfaccia:** nella «Conferma del carico» la sezione «Pedane e mezzo» (`components/load-confirm-pallets.tsx`): pedane proposte come il foglio, «Pedane diverse dal foglio» con le somme per lotto dal vivo, mezzo proposto già scelto, EPAL e autista. Somme sbagliate o mezzo mancante con «consegniamo noi» = pulsante spento e messaggio. Ogni conferma salva la versione 1 delle pedane.
- **Cambia per chi usa il gestionale:** un ordine «consegniamo noi» si conferma solo con un mezzo: con un solo mezzo attivo è già scelto; con due o più (senza piano) si sceglie; senza mezzi attivi si aggiunge prima in Configurazione. Per questo `tests/ui/smoke.mjs` aggiunge il mezzo PROVA prima del pronto invece che prima della partenza.
- **Prove:** `tests/load-confirm-pallets.test.ts` (10 casi, prova a caso da 360 con seme 20261215: la pagina lascia salvare ⇔ il dominio accetta, somme sbagliate rifiutate con la stessa frase); a video `tests/ui/conferma-carico.mjs` (1440 e 390×844).

## Flusso completo, pezzo F5b: finestre «Lotto partito diverso» e «Correggi le pedane» (14/12/2026)
Ramo `ufficio/flusso-B`, sopra F5; non pubblicato. Dettagli in `docs/CARICHI.md`, «Finestre «Lotto partito diverso» e «Correggi le pedane»».
- **Interfaccia:** «Lotto partito diverso» (`components/order-fix-lot.tsx`, prima in `order-fix.tsx`) mostra prima del salvataggio la versione nuova delle pedane proposta, modificabile con «Pedane diverse dal foglio» e le somme dal vivo; un solo salvataggio. Nuova finestra «Correggi le pedane» (`components/order-pallets-fix.tsx`, `order.palletsFix`), aperta da «Altro». Sulla scheda dell'ordine la riga «Pedane confermate vN». Dopo il salvataggio il messaggio ricorda di correggere il documento in TeamSystem.
- **Cambia per chi usa il gestionale:** «Lotto preso diverso» non compare più sui pronti con la conferma del carico (il dominio li rifiutava già da F4b): il lotto si cambia con «Correggi la conferma».
- **Prove:** `tests/fix-lot-input.test.ts` (9 casi, prova a caso da 360 con seme 20261216: la pagina lascia salvare se e solo se il dominio accetta, stessa frase per le somme); a video `tests/ui/lotto-partito.mjs` (1440 e 390×844); `tests/ui/carichi-partenza.mjs` passo 5 aggiornato.

## Flusso completo, pezzo F6: scarico automatico al numero del documento (14/12/2026)
Ramo `ufficio/flusso-C`, sopra F5b; non pubblicato. Dettagli in `docs/CARICHI.md`, «Scarico automatico al numero del documento».
- **Dominio:** decisione di Teo (flusso a 8 passi): con il carico confermato, `ts.issue` fa partire l'ordine nello stesso evento, con lo stesso corpo di `order.dispatch` (portato nella funzione locale `dispatchOrder`, senza cambiarne il comportamento), le pedane, le EPAL e il mezzo dell'ultima versione confermata. Nuove: `unloadBlock(state, ordine, oggi)` (motivo per cui non si scarica, per F8a), `Move.day` (data del documento se non è oggi; `RecallMove.day` nel richiamo), `documents[].tsRef` («già registrato» se `ts.issue` si ripete), impostazione `carichi.manualUnload` (piano B, spenta, senza interruttore a video), `ts.issue` in `ASSIGN_AFTER`. Il mezzo delle pedane confermate conta anche nelle mancanze della scheda.
- **Cambia per chi usa il gestionale:** salvando il numero di un ordine confermato (chi ritira, oppure consegniamo noi con il mezzo nelle pedane) il magazzino scende subito; «Registra la partenza» resta per i pronti di prima, per i casi con un motivo (scritto nello storico, «Scarico non fatto per …») e con lo scarico a mano acceso. Se il pronto è cambiato dopo «Passa a TeamSystem» e prima del numero, il numero si registra ma la firma resta quella passata: niente scarico e niente partenza a mano (`ts-changed`) finché l'amministrazione non salva di nuovo lo stesso numero (conferma). Prima di F6 quel primo numero valeva già come conferma.
- **Prove:** `tests/auto-unload.test.ts` (C3, numero nel documento, ritiro, due ordini sullo stesso documento, `ts.issue` ripetuto e stesso `requestId` dall'API, firma cambiata e conferma, conferma mancante, mezzo mancante/disattivato/ATP scaduto, lotto scaduto, scarico a mano, 31/12 registrato il 2/1 con il richiamo, casi 10, 11 e 13 della v4, mancanze; prova a caso da 360 con seme 20261217: scarica se e solo se `unloadBlock` non dice niente, come la partenza a mano). Prove di prima aggiornate perché la partenza ora parte da sola: carichi-giro2, carichi-partenza, carichi-partenza-api, carichi-teamsystem, day-loads, dispatch-input, fix-lot-input, pallets-confirm, pallets-follow-lot (dove si prova la partenza a mano si accende lo scarico a mano).

## Flusso completo, pezzo F7: «Merce non partita» e storni (14/12/2026)
Ramo `ufficio/flusso-C`, sopra F6; non pubblicato. Dettagli in `docs/CARICHI.md`, «Merce non partita».
- **Dominio:** nuova azione `order.notLeft` (solo amministrazione, anche per chi ritira) con due strade: «Parte più tardi» (giorno e cella o camion, nessun movimento, voce «spostato», avviso sulla catena del freddo `notLeftColdText`) e «Non parte più» (storno con un movimento `dispatch` positivo per lotto, merce bloccata nel suo lotto, voce «annullato», EPAL del documento come prima della partenza). Nuovi campi facoltativi `documents[].late` e `documents[].notLeft` (solo la forma in `validateState`); `archiveNeeds` riporta l'ordine archiviato.
- **Cambia per chi usa il gestionale:** `ts.cancel` su un ordine già scaricato al numero non dice più «non è passato a TeamSystem» ma «è già scaricato con … : se la merce non è partita usa «Merce non partita»». Dopo «Non parte più» sono rifiutati consegna non riuscita, reso con quel documento e «Lotto partito diverso» su quell'uscita. La finestra arriva con F8b (sotto); avvisi e ricerca con F8a e F10.
- **Scelta da confermare:** il progetto dice che con «Non parte più» l'ordine si chiude. Se l'ordine ha ancora merce da far partire, qui «Non parte più» è rifiutato e chiede prima «Annulla ordine» per il resto: così valgono le regole dell'annullamento (anche quelle dei riporti, ramo F) senza copiarle.
- **Prove:** `tests/not-left.test.ts` (13 prove: C4 tutte e due le strade, lotto che scade prima, campi obbligatori, ritiro, seconda volta, due uscite, ordine ancora aperto, documento condiviso, porte, permessi, archivio, forma nello stato, API con lo stesso `requestId`; prova a caso da 400 con seme 20261219).

## Flusso completo, pezzo F8a: avvisi, fascia rossa e passi dell'ordine (14/12/2026)
Ramo `ufficio/flusso-C`, sopra F7; non pubblicato. Dettagli in `docs/CARICHI.md`, «Avvisi del flusso e fascia rossa».
- **Nuovo:** `lib/flow-alerts.ts` (`flowAlerts`, `flowTitlePrefix`), calcolato a ogni giro dell'orologio della pagina, niente nello stato. Rossi «Da scaricare» e «Da chiarire» oltre 15 minuti: in cima a «Da fare adesso», nella fascia rossa sotto la testata di ogni pagina (tutti i profili) e nel titolo della scheda «(!) …». Ambra: catena del freddo per «Parte più tardi», pedane dell'uscita da aggiornare (apre «Correggi le pedane» sull'uscita giusta), pedane alla v6 o oltre.
- **Cambia per chi usa il gestionale:** il terzo passo dell'ordine si chiama «Carico confermato». Con il carico confermato e il numero salvato ma il magazzino non sceso, il passo «Partito» è fermo (motivo in `orderFlow().stopped`); «Registra la partenza» resta il rimedio. Con lo scarico a mano acceso e per i pronti di prima tutto come prima.
- **Scelta da confermare:** il progetto (v2) diceva «niente pulsante principale "Registra la partenza" per gli ordini confermati». Qui resta quando lo scarico si è fermato, perché è il rimedio che i motivi di `unloadBlock` indicano («registra la partenza a mano», «… con un altro mezzo») e `docs/CARICHI.md` lo prevede; senza, un ordine fermo non avrebbe più un modo di partire.
- **Prove:** `tests/flow-alerts.test.ts` (12 prove: scarico riuscito, mezzo disattivato, causa sparita, firma cambiata, scarico a mano e pronto di prima, da chiarire 15/16 minuti e titolo, tempi, catena del freddo, caso 9, versione 6, nomi dei passi; prova a caso da 320 con seme 20261221), `tests/order-flow.test.ts` aggiornata (nome del passo, passo fermo), `tests/ui/fascia.mjs` (1440 e 390×844, orologio del browser spostato di 16 minuti, laboratorio simulato).

## Flusso completo, pezzo F8b: finestra «Merce non partita», cartello «VENDUTA», riepilogo prima del numero (14/12/2026)
Ramo `ufficio/flusso-C-merce`, sopra F7; non pubblicato. Dettagli in `docs/CARICHI.md`, «Finestra «Merce non partita», cartello «VENDUTA» e riepilogo prima del numero».
- **Interfaccia:** scheda dell'ordine › Altro › «Merce non partita» (`components/order-not-left.tsx`): «Parte più tardi» con giorno e «in cella / sul camion», avviso sulla catena del freddo visibile prima del salvataggio, oppure «Non parte più»; un solo POST. Con «In cella» il cartello A4 «VENDUTA» (`components/sold-sign.tsx`): cliente, documento, «PARTE IL gg/mm», solo stampa, nessun file. Nella finestra «TeamSystem» il riepilogo prima del numero: cliente, lotti, pedane e «si scarica adesso: sì/no, perché» (`lib/unload-preview.ts`, con `unloadBlock` di F6). Il dominio non cambia.
- **Cambia per chi usa il gestionale:** la scheda dice «Parte il gg/mm · in cella» invece di «Consegnato» finché la merce non parte; «Registra la partenza» resta per gli scarichi non partiti e per gli ordini di prima.
- **Fuori dai file del pezzo:** 2 righe nuove in `components/stabilimento-app.tsx` (import e `<NotLeftHost …/>`), nessuna riga esistente cambiata: serve un punto dove montare la finestra.
- **Prove:** `tests/merce-non-partita.test.ts` (9 prove; prova a caso da 400 con seme 20261221: la finestra dà un'azione se e solo se il dominio la accetta; prova a caso da 400 con seme 20261222: «si scarica adesso» è quello che fa `ts.issue`); a video `tests/ui/scarico.mjs` (1440 e 390×844).

## Flusso completo, pezzo F8c: giacenze «in cella, già venduta, parte il…» (14/12/2026)
Ramo `ufficio/flusso-C-giacenze`, sopra F7; non pubblicato. Dettagli in `docs/CARICHI.md`, «Giacenze: in cella, già venduta».
- **Cambia per chi usa il gestionale:** in Magazzino › Giacenze e lotti › Per prodotto, sotto l'articolo, una riga per ogni lotto di un'uscita con «Parte più tardi» in cella: giorno, cliente, documento, cartoni e lotto, «fuori dai presenti». La giacenza non cambia: la merce è già scaricata. La riga sparisce con «Non parte più» e dal giorno dopo la partenza.
- **Codice:** `lib/late-stock.ts` (`lateInCell`, `lateText`, calcolati, niente nello stato), `components/stock-by-product.tsx` (righe sotto l'articolo), una riga in `components/stabilimento-app.tsx` (passa le righe) e tre regole in `app/globals.css` (la riga resta larga quanto il riquadro a 390 px).
- **Prove:** `tests/late-stock.test.ts` (8 prove: caso 20, due articoli, «Non parte più», camion e giorno passato, consegna non riuscita e reso, due uscite, riferimento libero; prova a caso da 320 con seme 20261221) e `tests/ui/giacenze.mjs` (1440 e 390 px, «Non parte più» che toglie la riga).

## Flusso completo, pezzo F10: ricerca nello storico con pedana, camion, produzione e data del documento (14/12/2026)
Ramo `ufficio/flusso-D` (F9 con la sua correzione, più il ramo C unito: F3-F7); non pubblicato. Dettagli in `docs/CARICHI.md`, «Richiamo di un lotto».
- **Schermata:** nella finestra «Richiamo di un lotto» tre ricerche, come le ha chieste Teo: articolo + lotto, solo lotto, solo articolo (lotto vuoto) con «Dal», «Al» e «Cliente (facoltativo)». Una frase sotto il modulo dice cosa si cerca. La ricerca per articolo mostra totali, «a chi e quanto», vendite (dalla più recente), produzione ed entrate, resi e «Scarica CSV» (`components/product-trace.tsx`).
- **Nella riga di chi l'ha ricevuto (richiamo e ricerca per articolo):** mezzo e pedana («pedana P1 (30)»; «pedane da ricontrollare» se le pedane non tornano con l'uscita, mai un lotto non partito; «pedana proposta in automatico»), «da correggere in TeamSystem» finché la voce «Lotto partito diverso» dell'ordine è aperta, «parte più tardi …» e «non partita» (F7). Un'uscita che non parte più non conta fra chi l'ha ricevuta né nel venduto. In testa all'articolo il giorno di produzione (lavorazioni, altrimenti il codice del lotto). Funzione pura `exitTrace` in `lib/lot-recall.ts`, usata anche da `lib/trace-search.ts`.
- **Data del documento (Move.day):** il server legge `day` dei movimenti; nella ricerca per articolo un movimento conta nel giorno del documento, anche se registrato fino a 62 giorni dopo (o 7 prima); «Altri movimenti» la mostra. Gli ordini d'archivio ridotti dal database portano anche `late`, `notLeft` e le pedane confermate (`prepared.loads`).
- **Stampa del richiamo:** pedana sotto il mezzo, note nella terza riga, giorno di produzione nell'introduzione (introduzione da 62 a 68 mm).
- **Prove:** `tests/ricerca-storico.test.ts` (10 prove: pedana e camion, fixShippedLot 261204 → 261205 × 10 con P1 (30) e P1 (10), caso 1b e 1c, pedana automatica, caso 9, ordine diviso con DDT 821 e M1, merce non partita, giorno di produzione, Move.day, CSV); `tests/trace-api.test.ts` (dall'archivio, motori sqlite e d1); a video `tests/ui/ricerca.mjs` (1440 e 390 × 844, stampa, CSV).
- **Non fatto:** la scheda di «Carichi» si chiama ancora «Richiamo di un lotto» (il titolo sta in `components/loads-panel.tsx`, fuori da questo pezzo); niente stampa A4 per la ricerca per articolo (c'è il CSV); l'origine dei riporti nella riga è arrivata con F17 (ramo F) e, nell'unione finale, anche nelle note della ricerca per articolo.

## Flusso completo, unione finale (14/12/2026, ramo ufficio/flusso-finale)

- **Unioni** (git merge --no-ff, una per ramo, sopra `ufficio/flusso-D`): (a) `ufficio/flusso-E-ordseq` (riporti, listino, prezzo atteso, ORDSEQ spento), (b) `ufficio/flusso-A-foglio` (foglio di carta), (c) `ufficio/scheda-teamsystem` (revisione del reparto S1-S3, «usalo qui», `order.keepLot`). Interruttori `carryEnabled`, `tsPriceEnabled`, `ordseqEnabled` spenti.
- **Regole decise nell'unione:**
  - «Lotto preso diverso» (`order.swapLot`, solo amministrazione) dopo la conferma del carico vale solo sulle righe con il segno `altLot` (pronti di prima e API); sulle altre il dominio risponde con la frase di «Correggi la conferma» (`tests/pallets-follow-lot.test.ts`, caso 6; `tests/scheda-collaudo4.test.ts`, prova a caso). Il laboratorio fa `order.keepLot`, non `order.swapLot` (`tests/scheda-collaudo4.test.ts`, «order.keepLot: anche il laboratorio…»; `tests/carichi-base.test.ts`, «permessi: …»).
  - `ts.issue` dopo lo scarico: stesso numero e stessa data ma l'altro tipo (fattura invece di DDT) non è «già registrato» in silenzio, si rifiuta (`tests/auto-unload.test.ts`, «scaricato una volta sola»).
  - Ricerca per articolo: la nota «di cui N riportati dall'ordine…» anche nelle note e nel CSV (`tests/carry-origin.test.ts`).
  - Le prove dei rami E e scheda che registravano la partenza a mano dopo il numero ora accendono `manualUnload` o si aspettano lo scarico automatico (F6): `tests/carryover.test.ts`, `tests/scheda-collaudo3.test.ts`, `tests/scheda-collaudo7.test.ts`, `tests/scheda-revisione-reparto.test.ts`, `tests/ritorno-main.test.ts`.
- **Prove a video aggiornate al flusso D** (scritte prima di F3, F6 e F8a; il comportamento nuovo è quello deciso nei pezzi F):
  - `tests/ui/smoke.mjs`: la bozza della conferma torna anche dopo «Indietro» («Bozza ripresa» con il 25 scritto, «Ricomincia da capo», «Salva la conferma»); le uscite parziali a mano si provano con «scarico a mano» acceso, spento subito dopo.
  - `tests/ui/lotto-partito.mjs`: dopo il numero la partenza a mano solo se l'ordine è ancora pronto (il numero ha già scaricato).
  - `tests/ui/carichi-partenza.mjs`: passo 4, in coda la voce rossa «Da scaricare: Bar PROVA Rossi · DDT 129» con il motivo «Il carico è cambiato dopo il passaggio a TeamSystem…» al posto della voce «Salva il numero» (una voce per ordine, F8a); «Apri l'ordine», poi «Salva il numero» nella scheda. Passi 7 e 8 con «scarico a mano» acceso. Era la prova ferma al passo 4 già su f699631: prova vecchia, non un difetto.
  - `tests/ui/scheda-revisione.mjs`: partenza a mano di X solo se il numero non ha già scaricato; il DDT 128 di Y si legge anche nel documento dell'uscita.
  - `tests/ui/ordseq.mjs`: con la conferma del carico la foto del riquadro si fa prima del file (poi l'ordine è passato); un secondo ordine pronto per la prova al telefono, che ora gira anche con la conferma.
  - `tests/ui/scheda-teamsystem.mjs`: dopo «Salva il numero» il magazzino è sceso da solo; passi 8-9 senza la partenza a mano (provata in `carichi-partenza.mjs`).
- **Correzione nell'unione:** dopo «Salva il numero» la scheda TeamSystem diceva sempre «Ora la merce può partire: registra la partenza dall'ordine», anche quando il numero aveva già scaricato l'uscita (testo di D e della scheda, scritto prima di F6). Ora, se l'ordine non è più pronto, dice «Il magazzino è sceso da solo con il numero: l'ordine risulta partito.» (`components/ts-dialog.tsx`, `savedNextText`; prova `tests/ui/scheda-teamsystem.mjs`, passo 6).

## Flusso completo, pezzo F13: ritorno alla versione pubblicata, peso, pulizia (15/12/2026)

- **La versione pubblicata legge lo stato nuovo.** Il codice di main da4c386 (online dal 14/12) legge con `upgradeState` e `validateState` uno stato pieno del flusso e ci salva sopra un'entrata. Lo stato contiene un ordine diviso in due uscite con lo stesso mezzo, la versione automatica delle pedane di «Lotto partito diverso», un'uscita in cella, un riporto preso e uno in attesa, i prezzi, un cartone rotto, `altLot`, `keepLot`, `docWhere`, una voce «annullato», un «da chiarire» e lo scarico automatico. Prova: `tests/compat-flusso.test.ts`; lo stato si costruisce solo con azioni (`tests/helpers/compat-stato.ts`). La stessa cosa è provata sul gestionale di prova con il server vero: il codice nuovo scrive, da4c386 apre tutte le schede senza errori e salva un'entrata e un ordine, poi il codice nuovo rilegge. Anche «andata, ritorno, andata» è provata: listino del cliente, prezzi del catalogo e degli ordini, riporti, `docWhere` e voci «Da correggere» restano uguali, e il riporto in attesa entra nel prossimo ordine (stessa prova).
- **Procedura per tornare a da4c386** (serve per i riporti, perché da4c386 non li conosce: `tests/compat-flusso.test.ts`, ultima prova):
  1. In Configurazione › Carichi spegnere «Riporti al prossimo ordine» (`carryEnabled`). Oggi è già spento.
  2. Nella pagina Ordini aprire «Riporti in attesa»: ogni riporto si fa entrare in un nuovo ordine del cliente oppure si annulla con il motivo. Con da4c386 un riporto in attesa non si vede e un ordine nuovo dello stesso cliente non lo prende. Resta nei dati e rientra quando si torna al codice nuovo.
  3. Poi tornare indietro. Con da4c386 non annullare gli ordini che hanno preso un riporto («Di cui … riportati dall'ordine …»): lì il riporto non torna in attesa, mentre con il codice nuovo sì.
  4. Con da4c386 il numero del documento non scarica da solo: la partenza si registra a mano, come prima. I nuovi ordini non hanno i prezzi congelati.
  Per tornare a d1b9739 vale anche la procedura «Tornare a main» (sezione «Carichi · collaudo giro 4»). Anche d1b9739 legge lo stato pieno: provato a mano il 15/12 con lo stesso stato, senza una prova fissa.
- **Peso, un anno di lavoro simulato** (`scripts/bench-archive.ts`: le azioni vere per 30 giorni, poi le ultime 6 giornate ripetute fino a 313 giorni lavorativi; database SQLite con le migrazioni vere, indici compresi). Ogni giorno: lavorazioni, ordini da 8 righe con due pedane e prezzi, documento e scarico automatico; una uscita su 5 con la seconda versione delle pedane; ogni settimana un lotto partito diverso, un «Parte più tardi» e un riporto.

  | ordini al giorno × righe | giorni a portata di mano | stato a fine anno | archivio in un anno |
  |---|---|---|---|
  | 10 × 8 | 14 | 0,73 MB | 26,3 MB |
  | 20 × 8 | 14 | 1,22 MB | 50,9 MB |
  | 30 × 8 | 14 | 1,72 MB | 75,8 MB |
  | 30 × 8 | 7 | 1,06 MB | 76,6 MB |
  | 20 × 15 | 14 | 1,80 MB | 74,3 MB |

  - **Stato sotto 1,2 MB:** con 14 giorni regge fino a circa 19 ordini al giorno da 8 righe. Con 30 ordini al giorno servono 7 giorni a portata di mano.
  - **Archivio sotto 25 MB l'anno: non raggiunto.** Ogni ordine da 8 righe pesa circa 8 KB nel database: circa 3,7 KB l'ordine archiviato, circa 2,2 KB lo storico (soprattutto il numero del documento con i movimenti di magazzino), il resto ricevute e indici. Il limite del database D1 gratuito è 500 MB: a 30 ordini al giorno si arriva in circa 6 anni, a 10 ordini in circa 19. Il numero vero di ordini al giorno non è noto: da chiedere a Teo.
  - L'indice dei numeri dei documenti (`docIndex`) resta nello stato e cresce di un numero per documento, senza togliere gli anni vecchi: circa 75 KB l'anno a 30 documenti al giorno.
  - `scripts/bench-workspace.ts` ha una tabella in più, «flusso completo», con lo stato a fine anno per 10, 20 e 30 ordini al giorno, 8 e 15 righe, 14 e 7 giorni.
- **Pulizia:** tolte da `components/carryovers-panel.tsx` `carryTsNotes` e `carryPriceText`, che nessuno usava più: la nota del riporto nella scheda TeamSystem la fa `carryPriceNotes` in `lib/teamsystem-export.ts` (`tests/ts-price.test.ts`). eslint sui file cambiati rispetto a da4c386 non trova import o variabili inutili. `hasShipments` (`components/order-fix.tsx`) non è usata, ma c'era già in da4c386: lasciata.

## Flusso completo, pezzo G3: prezzi a video e riservatezza (15/12/2026, ramo ufficio/flusso-G3)

- **Riservatezza:** al laboratorio si tolgono anche le date del listino e il listino predefinito (`lib/price-privacy.ts`). Le rotte sono provate con uno stato passato per tutta la catena A-D (conferma, pedane, mezzo, scarico, lotto partito diverso, riporti, prezzo a mano, archivio), più live e ricevuta: 0 chiavi di prezzo, nessun prezzo nel testo, le scritture del laboratorio non cancellano i prezzi (`tests/price-privacy.test.ts`). `app/api/workspace/live` e `app/api/devices` non toccati: non hanno prezzi.
- **Importi indicativi** solo per l'amministrazione: scheda dell'ordine e conferma del carico, con la scritta fissa «prezzo di listino del gestionale, sconti del cliente esclusi (li applica TeamSystem)» (`lib/order-amount-view.ts`; `tests/prezzi-pagine.test.ts`; a video `tests/ui/prezzi.mjs` a 1440 e 390×844).
- **«Prezzo mancante»** in «Manca qualcosa», non blocca (caso 37, `lib/ts-mancanze.ts`; `tests/prezzi-pagine.test.ts`).
- **Foglio di carico e cartello** senza «€» e senza prezzi anche per un ordine con i prezzi (`tests/ui/foglio-stampa.mjs`).
- Interruttori `carryEnabled`, `tsPriceEnabled` e `ordseqEnabled` invariati (spenti).

## Flusso completo, unione dei pezzi (15/12/2026, ramo ufficio/flusso-finale)

- **Scheda TeamSystem più recente:** unione di `ufficio/scheda-teamsystem` fino ad a43d4ec (collaudi 8 e 9 della PR #69: documento unico, numeri scambiati, voci «annullato» calcolate da `annulledText`). Le modifiche alla partenza vanno in `dispatchOrder`; le prove della scheda che annullano dopo l'emissione partono con lo scarico a mano (`tests/scheda-collaudo8.test.ts`, `tests/scheda-collaudo9.test.ts`). La guida rapida non cita più i percorsi delle prove (prova «B3» in `tests/scheda-collaudo9.test.ts`): le stesse prove restano citate in `docs/CARICHI.md` e qui.
- **Una sola regola per il mezzo** (collaudo dell'unione, difetto 2): `orderVehicle` (`lib/day-loads.ts`) usa `vehicleProposal`, quindi la bozza per TeamSystem, le mancanze e la conferma del carico danno lo stesso mezzo: quello attivo del piano, altrimenti l'unico mezzo attivo con l'ATP valido. Un solo mezzo con l'ATP scaduto non finisce più nella bozza (prima: nome e targa); con un mezzo valido e uno scaduto si propone quello valido e «Manca il mezzo» non c'è più; chi ritira e i mezzi spenti non vanno nella bozza. Prova `tests/mezzo-unica-regola.test.ts` (5 casi e 400 casi a seme fisso 20261215). Confronto fra 96c2662 e il codice nuovo sugli stessi 400 casi: 122 casi diversi, tutti in queste quattro classi.
- **«Ha preso un altro lotto» solo per i pronti di prima** (difetto 3): `order.prepare` rifiuta `altLot` insieme al codice del foglio, alle pedane o a «Lotto diverso» (`ALT_LOT_WITH_CONFIRM_TEXT`); senza conferma del carico (pagine e API di prima) resta come prima. «Lotto preso diverso», `order.keepLot` e la mancanza «Manca il lotto preso davvero» restano per i pronti salvati con la versione della scheda (prova `tests/altlot-solo-prima.test.ts`).
- **Prove a video riallineate:** `tests/ui/partenza-prova.mjs` non registra una seconda partenza quando il numero ha già scaricato l'ordine (chi ritira, F6): `tests/ui/carichi-configuratore.mjs` torna verde. `tests/ui/carichi-mezzi.mjs` aspetta i 5 interruttori di Configurazione, tutti spenti (BOLSEQ, codici dei clienti, riporti, prezzo a TeamSystem, ORDSEQ).

## Flusso completo, pezzo F14: documenti e procedura (15/12/2026, ramo ufficio/flusso-finale)

Solo documenti, nessun cambio di codice.
- **`docs/CARICHI.md`, «Procedura del flusso completo»:** chi fa cosa (tabella R, A, C, I; proposta da confermare con Teo, tranne la riga «da chiarire» del progetto), un solo camion (ordine diviso = due uscite in momenti diversi con lo stesso mezzo, mezzo proposto da solo), pedane intera / resto / mista e controllo alla baia, «da chiarire» entro 15 minuti, catena del freddo (solo lavorazioni chiuse, nessuna eccezione), cartone rotto con «Il cliente lo vuole dopo?», cartello «VENDUTA», lotto partito diverso, riporti, controlli periodici (sera, settimana, mese, 6 mesi con soglia di 250 MB del database, conto di fine anno), decisioni del capo-squadra. Nell'elenco degli interruttori c'è anche «Riporti al prossimo ordine».
- **`docs/TEAMSYSTEM-ORDINI.md` (nuovo):** scheda a mano, regola dei numeri dei documenti, voci «Da correggere» e testo per il cliente con il lotto giusto, prezzo verso TeamSystem spento, riporti mai sul documento, ORDSEQ ed evasione spenti fino al Test, procedura d'emergenza «registrato dopo» (bozza, serve l'OK di Teo), cinque domande al commercialista.
- **`docs/LISTINO.md` (nuovo):** esportazione da TeamSystem in sola lettura (griglie «PER GESTIONALE», mai IMPASCII per gli articoli, ESTASCII mai con «N»), file solo in `listino\dati-veri\` sul PC dell'ufficio, importazione con anteprima, avviso dopo 30 giorni, listino vecchio verso TeamSystem, domande per il Test.
- **`docs/GUIDA-RAPIDA.md`, «Primo giorno con il flusso completo»:** una pagina per Teo e una per il magazziniere, senza percorsi delle prove (prova «B3» in `tests/scheda-collaudo9.test.ts`).
- **Decisioni del capo-squadra del 15/12/2026, da dire a Teo** (ognuna controllata nel codice):
  1. un solo camion: si propone l'unico mezzo attivo con l'ATP valido; più mezzi attivi senza ATP valido = «Nessun mezzo attivo ha l'ATP valido» (`vehicleProposal`, `lib/domain.ts`; `tests/pallets-confirm.test.ts`, «collaudo A+B prova 9»);
  2. partenza con pedane diverse da quelle confermate = avviso a video e nello storico, non rifiuto (`confirmedLoadWarning`; `tests/dispatch-input.test.ts`, «collaudo A+B difetto 1»);
  3. numeri dei documenti con la regola della scheda: il numero tolto torna libero solo con «Il numero di prima non è di questo ordine…», altrimenti un'altra uscita lo prende solo con «usalo qui»; doppioni veri sempre rifiutati; il numero sostituito resta fra gli usati (`tests/ts-numero-sostituito.test.ts`);
  4. riporto con listino di origine di oltre 30 giorni = 0 nel file con l'avviso, dietro «Prezzo a TeamSystem» spento; domanda per il Test con Teo (`prezzoDubbio`, `lib/teamsystem-export.ts`; `tests/ts-price.test.ts`);
  5. `carryEnabled`, `tsPriceEnabled` e `ordseqEnabled` spenti;
  6. nessun dato vero né nome di cliente nei documenti.
- **Da dire a Teo:** la procedura «registrato dopo» aspetta il suo OK; le domande al commercialista; il confronto mensile con TeamSystem ha senso solo se in TeamSystem i documenti muovono il magazzino (non lo so).
- **Ricontrollo dopo la correzione giro 1 (15/12):** ogni frase dei documenti di F14 cercata nel codice. Corretti: il pulsante della fermata in Carichi e della scheda è «Apri la scheda TeamSystem», poi «Salva il numero» (`docs/CARICHI.md`, pezzi 2, 8 e 9; `components/loads-panel.tsx`); il mezzo del piano si propone solo con l'ATP valido, con l'avviso anche per l'unico mezzo scaduto o senza scadenza, e con due mezzi validi senza piano non si propone niente («Un solo camion», casi 11b, 11c, 12 di `tests/pallets-confirm.test.ts`); «Metti tutti sul <mezzo>» è un clic, poi «Salva il piano» (`tests/ui/carichi-metti-tutti.mjs`). Da allineare fuori da F14: `docs/INTERFACCIA.md` dice ancora «Passa a TeamSystem» nelle fermate.

## Flusso completo, correzione giro 1 dopo le prove finali e l'osservatore (15/12/2026, ramo ufficio/flusso-finale)

- **Unione:** `ufficio/scheda-teamsystem` fino a 567cd98 (revisione del reparto F2, voce «annullato» e casella del numero di prima), con `git merge --no-ff`; nei conflitti di `docs/CARICHI.md` e `docs/GUIDA-RAPIDA.md` tenute le due modifiche.
- **Conferma del carico solo dal foglio** (difetto ALTO): dalla rotta dell'API e in modalità prova `order.prepare` vuole il codice del foglio (`sheetRequired`), altrimenti 409 `sheet-missing` con «Scrivi il codice del foglio…». Nella pagina «Tutto come da foglio» e «Salva la conferma» restano spenti senza il codice, con «Stampa il foglio» accanto. Restano senza codice solo i pronti «ha preso un altro lotto» delle pagine di prima; il numero del documento resta fermo finché il lotto preso non è registrato (`tests/conferma-foglio-obbligatorio.test.ts`). Le prove scritte prima chiamano il dominio senza `sheetRequired` e non cambiano; quelle che passano dall'API mandano il codice (`tests/ui/foglio-codice.mjs`, `withSheet`).
- **Parole del flusso:** «Segna pronto» diventa «Conferma il carico» ovunque (pagine, messaggi, prove, guida); la fase «Pronti alla partenza» si chiama «Carico confermato»; il pulsante della scheda dice «Salva il numero» / «Apri la scheda TeamSystem».
- **Domande nella pagina:** la partenza parziale («Il cliente aveva chiesto tutto insieme: parte lo stesso?» e la scelta mai fatta) non usa più la finestra del browser (`tests/ui/carichi-metti-tutti.mjs`). Nel «Nuovo ordine» il primo campo mancante dice «Manca: «…». …» nel riquadro della finestra (`tests/ui/smoke.mjs`); un cliente con un solo indirizzo lo ha già scelto con «La consegniamo noi».
- **Un solo camion:** nei Carichi, con un mezzo proposto (`vehicleProposal`), la colonna «Da assegnare» offre «Metti tutti sul <mezzo>» (bozza, poi «Salva il piano» = una POST) e la colonna senza giorno «Metti tutti in questo giorno» (`tests/ui/carichi-metti-tutti.mjs`). Non è automatico: un clic (vedi «Da dire a Teo»).
- **Numeri e file per TeamSystem:** avviso del numero lontano oltre 10 dall'ultimo dello stesso tipo e anno (era 50; `tests/order-flow.test.ts`); più di 50 documenti in un file: messaggio «Al massimo 50 documenti per volta…» nella finestra e sul server (`tests/carichi-teamsystem.test.ts`).
- **Listino per riga:** l'ordine tiene la data del listino più recente; un articolo con una data più vecchia la tiene sulla sua riga (`listDate`), così l'avviso «prezzo vecchio» riguarda solo quella riga (`tests/listino.test.ts`, «prezzo si congela»).
- **Foglio e Configurazione:** COPIA CELLA con il nome intero su due righe sotto il codice, scadenza e area sotto il lotto (`tests/pick-rows.test.ts`); copia dell'ufficio senza la scritta tecnica sul titolo dell'etichetta; interruttori di Configurazione più distanziati e testi senza «Test con Teo».
- **Prove a video riallineate:** `scheda-altro-lotto`, `scheda-collaudo3`, `scheda-collaudo4`, `scheda-correzioni` scrivono i pronti «di prima» nello stato di prova e provano le regole del numero con lo scarico automatico spento (`trialManualUnload`, `injectOldAltLot`, `injectOldPrepare` in `tests/ui/foglio-codice.mjs`).
- **Dopo l'osservatore (giro 2, su d492890):** blocco di un lotto dentro un ordine pronto: il rifiuto dice «non farlo partire. Apri l’ordine, «Annulla pronto», poi blocca il lotto» invece di «registra prima la partenza» (`tests/orders-da-produrre.test.ts`, «variante 2»); numero con un anno diverso dalla data («31/2025» con data 2026) rifiutato in «Salva il numero» e in «Correggi documento» (`tests/pallets-confirm.test.ts`, «osservatore T3»); correzione delle pedane dopo la partenza: il testo ricorda le EPAL registrate e la «Rettifica EPAL» (`tests/pallets-confirm.test.ts`, caso 7); oltre 1,9 MB il messaggio dice che la linea continua, di scrivere su carta, dove scaricare il backup e di chiamare l'assistenza (`tests/carichi-api.test.ts`, punto 5); prova a video di Carichi con «Apri la scheda TeamSystem» (`tests/ui/carichi-schermata.mjs`).
- **Ancora aperti dopo l'osservatore:** ripristino dal sito oltre 20 MB (il backup supera 20 MB verso fine febbraio 2027 a 20-80 ordini al giorno: serve un backup a pezzi o una procedura scritta), muro di 1,9 MB con ordini aperti in anticipo (servono i volumi veri di Teo), entrata identica registrata due volte senza domanda, ordine doppio dello stesso cliente senza avviso, «Numero non salvato» con la risposta persa (la verifica è fuori dalla finestra), clienti importati senza telefono per il richiamo, tetti 300 clienti / 350 articoli che non si liberano disattivando, richiamo per solo lotto fermo a 5.000 movimenti e ricerca a 2.000 ordini, tempo per azione che cresce con lo stato, divisione a mano oltre 50 documenti, «Modifica ordine» assente, camion pieno senza «sposta a domani», archivio F13 oltre 25 MB l'anno sopra 10 ordini al giorno, `priceGel*` (decisione 6).
- **Collaudo finale (pronto parziale B, 25 di 40):** non è un difetto. Dalla pagina la conferma parziale manda pedane e mezzo e al numero l'ordine parte da solo (25 spediti, resta «parziale»); il caso del collaudo confermava dall'API senza pedane né mezzo con «consegniamo noi»: numero registrato, scarico no, e lo storico dice «Scarico non fatto … Manca il mezzo nelle pedane confermate» (`tests/auto-unload.test.ts`, «collaudo finale 15/12»).
- **Non fatto in questo giro:** muro di 1,9 MB con molti ordini aperti (la valvola archivia solo i chiusi: serve una decisione), archivio oltre 25 MB l'anno, chiusura della produzione senza area, ricerca troncata a 2000, limiti 300/350 dell'anagrafica, lentezza, scheda TeamSystem lunga, `priceGel*` (migrazione in due rilasci).
- **Da dire a Teo:** «Metti tutti sul mezzo» è un clic e non un'assegnazione automatica (la decisione 1 del capo-squadra dice «si propone»); i pronti «ha preso un altro lotto» delle pagine di prima restano senza codice del foglio.
- **Tre ritocchi (15/12/2026, ramo `ufficio/flusso-finale`):** (1) decisione di Teo «Annulla pronto e blocca»: nella finestra del blocco, se il lotto è in ordini pronti, compaiono quegli ordini e il pulsante che toglie il pronto (come «Annulla pronto», stesso storico) e blocca il lotto in un solo evento, tutto o niente; se uno di quegli ordini ha già il documento emesso in TeamSystem il pulsante non c'è e il messaggio dice di correggere prima in TeamSystem; il blocco normale resta uguale; collaudo dello stesso giorno: il pulsante compare e il server lo accetta solo se la quantità supera quella che il blocco normale accetta senza toccare gli ordini pronti (`blockReadyLimit`), e il messaggio a video dice quali ordini hanno preso subito altri lotti (`blockReadyTaken`) (`tests/block-ready.test.ts`, 16 casi e prova a caso con seme 20261215, 360 casi: 188 cambiati rispetto a f8f2dde, tutti blocchi che il blocco normale accettava); (2) numero del documento con l'anno sbagliato anche con gli spazi («31 / 2025») o con due cifre dell'anno prima o dopo («31/25» con data 2026) rifiutato, «31/26» resta la serie 26 (`tests/pallets-confirm.test.ts`, «osservatore T3»); (3) dopo «Salva le pedane» su un'uscita partita il messaggio a video ricorda le EPAL registrate e la «Rettifica EPAL» (`tests/fix-lot-input.test.ts`).
