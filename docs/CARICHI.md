# Carichi: dall'ordine alla bolla

Decisioni di Teo del 10/12/2026: D1 pedane per articolo (di base 9 × 6 = 54); D2 un cliente per pedana; D3 scheda per cliente e per giorno in ordine di carico; D4 niente pesi in bolla finché non si correggono gli 11 articoli; D5 le fatture le fa l'amministrazione in TeamSystem; D6 il numero di DDT e fatture lo dà solo TeamSystem; D8 surgelati in cella a −24 °C; D9 EPAL a rendere; D10 consegniamo noi con mezzi propri; D11 molti clienti GDO. Il resto l'ha deciso la squadra («fai tutto tu»).

## Decisioni di Teo dell'11/12/2026

«la temperatura da inserire la puoi togliere» · configuratore delle pedane nel nuovo ordine («se è un misto metti quali prodotti metti o solo il codice che lo trova») · «il DDT deve passare tutti i dati a teamsystem… l'amministratore fa come revisore e la manda. da li si scarica il magazzino e segna la partenza» · «creami un bel calendario» · pubblicazione «Sì, a gruppi» (risposta di Teo dell'11/12/2026, nel fascicolo `2026-12-10-ordini-magazzino-pedane-ddt.md`, sezione «Collaudo finito e decisioni del capo-squadra»).

## Come funziona (in breve)

Nuovo ordine con le pedane → Calendario e Carichi (giorno, mezzo, fermata) → stampa del carico → cella → Segna pronto con le pedane → Passa a TeamSystem («Copia» o file BOLSEQ) → l'amministrazione controlla ed emette → scrive il numero a mano → Registra la partenza: solo adesso il magazzino scende → EPAL rese al rientro → controllo di fine giornata.

## Dati

Tutto è facoltativo e sta nello stato operativo JSON: nessuna migrazione, nessuna tabella nuova. Un campo assente vale il valore di base, così stati, archivi e backup di prima restano validi.

`validateState` controlla solo la forma di questi campi (tipi e minimi), mai il numero di voci, le lunghezze o i massimi (rifinitura 2, 11/12/2026): un limite lì renderebbe non valido lo stato intero e fermerebbe tutti i salvataggi, anche le chiusure del ponte. I limiti qui sotto stanno nelle azioni, che rifiutano con un messaggio.

**Articolo**
- `cartonsPerLayer` (1–99) e `layersPerPallet` (1–30): assenti = regola di base 9 cartoni per strato × 6 strati = 54. Nella scheda e nell'import: chiave assente = resta il salvato; vuoto = torna alla regola di base. Si possono cambiare anche per gli articoli già usati.

**Cliente**
- `phone` (telefono, per il richiamo): solo cifre, spazi e + ( ) . / -, almeno 6 cifre. Assente = non indicato.
- `email` (per il richiamo): forma nome@dominio.it. Assente = non indicata.
- `gdo`: presente solo se il cliente è della GDO. Assente = no.
- `minResidualPercent`: vita residua minima alla consegna, da 1 a 100 per cento. Solo un avviso, non cambia la scelta dei lotti. Assente = nessun limite.
- `deliveryWindow`: orario di consegna, massimo 60 caratteri (per esempio 06:00-08:00). Se comincia con un'ora mette in ordine il giro. Assente = nessun orario.

**Ordine**
- `customerRef`: rif. ordine del cliente (OdA), numero fino a 40 caratteri e data facoltativa. Assente = nessun riferimento.
- `plan`: piano di carico (giorno, mezzo, fermata nel giro di consegna). Assente = giorno di carico uguale alla data consigliata, nessun mezzo. Il numero del documento si registra in «TeamSystem», non nel piano.
- `prepared.pallets`: pedane contate al pronto (0–99). Resta anche nella copia del pronto del documento.

**Documento della partenza**
- `doc`: tipo (DDT o fattura accompagnatoria), numero emesso in TeamSystem, data.
- `load`: pedane, EPAL consegnate e rese, mezzo con targa e ATP, autista. Solo sulla prima registrazione del documento, è una copia: un cambio in anagrafica non cambia i documenti di allora. I campi delle temperature e dei controlli del freddo (`tempC`, `tempC2`, `tempBoxC`, `clean`, `receipt`, `fridgeSeen`, `qaName`, `nc`) non si scrivono né si chiedono più dal 11/12/2026: restano facoltativi e si leggono soltanto.
- `swaps`: lotti partiti diversi, corretti dopo la partenza dall'amministrazione.
- Il riferimento resta un testo pieno: «DDT 128 del 11/12/2026».

**Stato**
- `vehicles`: mezzi (al massimo 20, limite di `vehicle.add`), con nome, targa unica, posti pedana, classe, numero e scadenza dell'ATP (mese e anno), note. Si disattivano, non si cancellano.
- `epal`: saldo EPAL per cliente (positivo = il cliente ha EPAL nostre). Fuori dalla scheda del cliente. Assente = saldo da avviare. Al massimo 400 saldi (`EPAL_BALANCES_MAX`), limite delle azioni EPAL; la partenza non si rifiuta mai per questo.
- `docIndex`: numeri dei documenti usati per serie e anno (`D|2026` per i DDT, `F|2026` per le fatture accompagnatorie), solo anno di oggi e precedente.
- `docsPending`: uscite registrate senza numero. Non si scrive più dal 11/12/2026: la partenza vuole sempre il documento emesso in TeamSystem.
- `carichi`: impostazioni dei carichi. Ordini chiusi tenuti a portata di mano (7–30 giorni, assente = 14 dal collaudo giro 1; prima 30), interruttori, valore di un'EPAL, data da cui tutte le uscite passano dal gestionale, causale (assente = «Vendita»), note in fondo (assente = «Prodotto surgelato – conservare a −18 °C o più freddo.»), documento per chi ritira (assente = fattura accompagnatoria). `requireColdChecks` e `requireDocNumber` non sono usati dal 11/12/2026.

**Peso dello stato (limite di 2 MB)**
- La lettura dice quanto pesa lo stato (`stateBytes`) e il limite (`stateMaxBytes`).
- Valvola manuale: con «Impostazioni dei carichi» (in Configurazione dal pezzo 4) si scelgono i giorni in cui gli ordini chiusi restano a portata di mano (30, 21, 14, 10 o 7; di base 14); quelli più vecchi vanno in archivio e si ritrovano nella ricerca.
- Valvola di emergenza: se dopo l'archiviazione lo stato pesa più di 1,8 MB, un salvataggio dalle pagine tiene solo 7 giorni di ordini chiusi; se non basta 3, poi 1 (collaudo giro 1). Se manda in archivio degli ordini lo scrive nello storico (scheda «Ordini»), con il peso, il numero degli ordini e dove ritrovarli. Non rifiuta mai un salvataggio: se la valvola stessa non riesce, il salvataggio va avanti con l'archiviazione di sempre.
- La valvola non gira mai in una chiusura del ponte: il ponte aspetta al massimo 10 s e sul piano gratuito di Cloudflare il Worker ha 10 ms di CPU per richiesta. Parte al primo salvataggio dall'ufficio. Dal collaudo giro 1 i salvataggi dall'ufficio rispondono 413 oltre 1,9 MB; le chiusure del ponte arrivano fino a 2 MB, così la linea ha sempre spazio per chiudere.

## Regole

- Niente partenza senza il documento emesso in TeamSystem.
- Se il pronto cambia dopo l'emissione, l'amministrazione conferma di nuovo.
- Doppioni bloccati per serie, anno e numero.
- Pedane, EPAL e mezzo una volta per documento.
- ATP scaduto: i nostri mezzi non portano surgelati.
- Lotto preso diverso.
- Saldo EPAL.
- Nessuna temperatura da scrivere: resta la scritta «Prodotto surgelato – conservare a −18 °C o più freddo.».

I dettagli sono nella sezione «2. Regole dei carichi».

## Interruttori (Configurazione › Carichi e documenti, spenti di base)

File per TeamSystem (BOLSEQ), in prova · Codici dei clienti uguali a TeamSystem. Dal 11/12/2026 (Teo: niente temperatura da inserire, il documento emesso serve sempre prima della partenza) i controlli del freddo e il numero obbligatorio non si mostrano più: restano nei tipi, facoltativi, e non si scrivono.

## Domande ancora aperte

- Amministrazione (TeamSystem Azienda Cloud): codici cliente uguali a quelli di TeamSystem (controllarne 3); importazione del file BOLSEQ con «Test» = Sì e tutte le voci di `BOLSEQ_FORMATO`; come si scrive oggi il porto (`TS_PORTO`); ordine delle voci nella maschera del DDT (`TS_VOCI_ORDINE`); seconda persona che può emettere; saldi EPAL iniziali firmati.
- Teo: per chi ritira, fattura accompagnatoria (decisa) oppure DDT + fattura differita TD24.

## Pezzi

### 1. Base dei dati

Tipi e campi facoltativi nuovi; comandi `vehicle.add`, `vehicle.update`, `vehicle.active`, `carichi.update` e `order.customerRef` (solo amministrazione); rif. ordine del cliente nel nuovo ordine; controlli di sola forma in `validateState`; calcolo delle pedane (`lib/pallet-plan.ts`) e delle uscite (`lib/shipments.ts`); misura del peso e due valvole; mezzi e clienti di prova. I comandi del pezzo 2 sono nell'elenco delle operazioni e hanno le loro regole in `applyAction` (sezione 2).

### 2. Regole dei carichi

Decisioni di Teo dell'11/12/2026: «la temperatura da inserire la puoi togliere»; «il DDT deve passare tutti i dati a teamsystem… l'amministratore fa come revisore e la manda. da li si scarica il magazzino e segna la partenza». Tutte le regole stanno in `applyAction` (`lib/domain.ts`); le schermate avvisano soltanto.

- **Flusso del documento:** pronto → «Passa a TeamSystem» (`ts.send`, solo amministrazione) → l'amministrazione emette in TeamSystem → numero e data nel gestionale (`ts.issue`, scritti a mano) → «Registra la partenza» (`order.dispatch`): solo allora il magazzino scende. Senza documento emesso la partenza è rifiutata (codice `ts-missing`); se il pronto cambia dopo l'emissione è rifiutata (`ts-changed`) finché l'amministrazione non conferma lo stesso numero o ne registra un altro. Con il documento emesso anche una partenza che manda il solo riferimento libero (`documentRef`, come la finestra di oggi) segue queste regole: il riferimento scritto si ignora e vale il documento emesso. Se l'ordine è passato a TeamSystem ma il numero non è ancora registrato, la partenza con il solo riferimento libero è rifiutata (`ts-missing`): va scritto il numero del documento oppure annullato il passaggio. `ts.cancel` toglie il passaggio (con il documento emesso serve il motivo) e toglie il numero dall'indice se nessun documento caldo lo usa: si può registrare di nuovo. Nessuna partenza «da numerare».
- **Riferimento PC:** «PC » + prime 8 lettere del primo ordine + uscita (+ quanti altri ordini nello stesso documento), per esempio «PC 90B910BE-1». Se due documenti aperti avrebbero lo stesso riferimento, il secondo prende « (2)».
- **Un documento:** stesso cliente, stesso indirizzo (o ritiro), stesso rif. ordine del cliente, stesso tipo. Gli ordini con lo stesso riferimento sono lo stesso documento: pedane, EPAL e mezzo si scrivono sul primo che parte, gli altri risultano «condivisi».
- **Doppioni:** serie (DDT o fattura accompagnatoria) + anno + numero, controllati in `ts.issue` e in `order.docFix` contro gli ordini caldi e l'indice `docIndex` dello stato (anno in corso e anno prima). Mai letture dell'archivio. «0128» = «128». Data del documento: non dopo oggi, non più di 31 giorni fa.
- **Partenza:** pedane, EPAL consegnate e rese, mezzo con ATP valido (codice `atp-expired` se scaduto, solo con «consegniamo noi»), autista, targa del cliente per chi ritira; giorno e fermata dal piano. Le chiavi della temperatura si ignorano. Saldo EPAL: + consegnate − rese; con 400 saldi la partenza parte lo stesso e il dettaglio lo dice. Piano e passaggio a TeamSystem si consumano. La correzione di un'uscita (`correctionOf`) tiene documento e carico della prima registrazione.
- **Piano di carico:** `load.plan` (giorno da ieri a oggi + 60, mezzo attivo, fermata 1–99, una fermata = un cliente e un indirizzo; anche il laboratorio). Non cambia righe, prenotazioni, FEFO né codice del foglio. Il numero del documento non sta nel piano.
- **Pronto con le pedane:** `order.prepare` accetta `pallets` (0–99).
- **Correzioni:** `order.docFix` (solo amministrazione: documento vero di un'uscita, anche archiviata; l'indice toglie il numero sbagliato); `order.swapLot` (lotto preso diverso prima della partenza, anche il laboratorio: cambia pronto e prenotazioni, non il fisico); `order.fixShippedLot` (dopo la partenza, solo amministrazione: due movimenti di partenza, ±quantità, al massimo 20 per documento).
- **EPAL:** `epal.return` (rese al rientro, anche il laboratorio; il saldo può andare sotto zero) ed `epal.adjust` (saldo iniziale firmato una volta, poi rettifiche motivate; solo amministrazione).
- **Calcoli puri:** `lib/ts-flow.ts` (stato del documento, gruppi, controllo di fine giornata), `lib/day-loads.ts` (carichi del giorno: mezzi, fermate in ordine di consegna e di carico, avvisi NON CARICARE, vita residua, ATP, pedane, totali, codice del piano), `lib/bolla.ts` (bozze per la bolla, il CSV e il file per TeamSystem).
- **Prova:** il giro di prova fa passare l'uscita del giorno 3 dal flusso (DDT 101 scritto a mano) e prepara due consegne di oggi sul Furgone PROVA 1, una già passata a TeamSystem.

### 3. Articoli, clienti e nuovo ordine

- **Articolo:** «Cartoni per strato» e «Strati per pedana» nella scheda dei prodotti finiti (segnaposto 9 e 6, conto «1 pedana = 9 × 6 = 54 cartoni», «regola di base: da verificare in cella» se vuoti) e nel file del catalogo (colonne in fondo; colonna assente = restano i valori salvati; cella vuota = regola di base, inviata al server come `null`). Si cambiano anche per gli articoli già usati. Dettagli in docs/CATALOGO.md.
- **Cliente:** telefono, email, GDO, vita residua minima (solo avviso) e orario di consegna nella scheda e nel file dei clienti (colonne `telefono`, `email`, `gdo`, `vita_residua_min`, `orario_consegna` in fondo; cella vuota = resta il salvato). Segno «GDO» nell'elenco. Dettagli in docs/CLIENTI.md.
- **Nuovo ordine:** «Rif. ordine del cliente (facoltativo)» e «Data dell'ordine del cliente» (`customerRef` di `order.create`), «Copia le righe dell'ultimo ordine» (`lastOrderRows` in `lib/order-head.ts`: ultimo ordine non annullato del cliente, righe per lotto sommate per articolo, da produrre compreso).
- **Prove:** `tests/catalog-io.test.ts`, `tests/customers.test.ts`, `tests/order-head-carichi.test.ts`, `tests/ui/carichi-anagrafiche.mjs` (solo anteprima locale con archivio vuoto).

### 3b. Configuratore delle pedane

Decisione di Teo dell'11/12/2026: «metti il configuratore di pedane quando fai l'ordine. per esempio se è un misto metti quali prodotti metti o solo il codice che lo trova».

- **Dove:** nel «Nuovo ordine», sezione «Pedane» dopo le righe e la scelta «Parte subito / Aspetta tutto»; nella scheda dell'ordine, pulsante «Pedane» (finestra «Pedane – cliente», anche per il laboratorio).
- **Automatiche:** la proposta è quella di `palletPlan` (prima le intere di ogni articolo, poi i resti insieme quando hanno la stessa base) e non si salva niente: `Order.pallets` resta assente.
- **Scelte a mano:** basta toccare una pedana. Si aggiungono pedane miste, si scrive il codice dell'articolo e si preme Invio (propone i cartoni ancora da mettere, al massimo quanti ne stanno), si cambiano i cartoni, si tolgono articoli e pedane; «Ancora da mettere» mette il resto su pedane nuove; «Rifai la proposta» torna alle automatiche (con conferma).
- **Un solo salvataggio:** `order.create` con `pallets`, oppure `order.pallets` (`null` = di nuovo automatiche). Nessun movimento, prenotazioni e codice del foglio invariati.
- **Controlli del server** (gli stessi testi compaiono dal vivo e spengono «Conferma e prenota»): forma, al massimo 99 pedane e 30 articoli per pedana, articolo trovato per id o codice esatto (spazi tolti, maiuscole e minuscole uguali) e presente nell'ordine, cartoni interi da 1 in su, pedana vuota, base diversa, capienza (cartoni per strato × il minimo degli strati), cartoni mancanti o in più rispetto all'ordine.
- **Cartoni dell'ordine** (`orderPalletNeed`): prima del pronto righe aperte e da produrre, con il pronto le righe del pronto (la stessa regola della scheda, così la finestra «Pedane» di un pronto ridotto propone e controlla i cartoni del pronto), riga per riga; gli sciolti fuori cartone non vanno sulle pedane e la finestra li avvisa.
- **Quando non valgono più:** le pedane scelte valgono finché i cartoni per articolo sono quelli da spedire: prima del pronto le righe aperte più il da produrre, con il pronto le righe del pronto. Scheda dell'ordine (`orderPalletsInfo`) e uscita (`shipmentPalletPlan`) usano la stessa regola e dicono la stessa cosa. Dopo un'uscita parziale, un pronto ridotto (già prima della partenza), un pronto senza il da produrre o righe cambiate i calcoli usano la proposta automatica e la scheda dice «Pedane da rifare»; nessuno le cancella da solo e la partenza non si blocca mai per questo. Nei piani il da produrre è una riga senza lotto (`lotId` vuoto), in fondo all'articolo.
- **Calcoli** (`lib/pallet-config.ts`): proposta, piano delle pedane scelte con i lotti FEFO nell'ordine delle pedane (`configuredPlan`), piano di un'uscita (`shipmentPalletPlan`) e di un gruppo di ordini dello stesso cliente (`groupPalletPlan`, prima le scelte poi le automatiche, numerate 1..N). Li useranno scheda di carico, cartelli, partenza e calendario.
- **Disegno:** `components/pallet-figure.tsx`, pedana di lato con gli strati dal basso, colori per articolo (dal quinto righe diagonali), vuoti tratteggiati, base EPAL; `mono` per la stampa.
- **Arrivo dell'ordine:** `Order.createdAt` si scrive sempre negli ordini nuovi (per il calendario); gli ordini di prima non ce l'hanno.
- **Prove:** `tests/carichi-pedane-ordine.test.ts`, `tests/pallet-config.test.ts`, `tests/ui/carichi-configuratore.mjs` (solo anteprima locale con archivio vuoto).

### 4. Mezzi, impostazioni e spazio dei dati

Fatto l'11/12/2026. In Configurazione › Carichi e documenti (`components/carichi-settings.tsx`, conti in `lib/vehicles-view.ts`):
- **Mezzi:** tabella con nome, targa, posti pedana, chip dell'ATP (valido in verde; scade fra N giorni in blu entro 60 giorni e in ambra entro 30, come «Da fare adesso»; scaduto in rosso, «niente surgelati»; scadenza da scrivere in grigio) e stato; finestra con nome, targa, posti, classe ATP (FRC già scritto), numero dell'attestato, scadenza (mese e anno) e note. Un mezzo si disattiva e si riattiva, non si cancella. Una targa doppia è rifiutata con il messaggio del dominio.
- **Impostazioni dei carichi:** documento per chi ritira (di base fattura accompagnatoria), causale, note in fondo alla bolla, valore di un'EPAL, data da cui tutte le uscite passano dal gestionale, i 2 interruttori spenti di base. Un solo salvataggio `carichi.update` con le sole chiavi cambiate; `requireColdChecks` e `requireDocNumber` non si mostrano e non si mandano mai.
- **Spazio dei dati operativi:** barra e testo («0,8 MB su 2 MB»), ambra da 1,2 MB, rossa da 1,6 MB; scelta dei giorni degli ordini chiusi (30, 21, 14, 10, 7). In prova lo spazio non si misura. Nessuna lettura nuova: il peso arriva con la lettura che c'è già.
- **Da fare adesso:** ATP di un mezzo attivo scaduto (rosso), entro 30 giorni (ambra), entro 60 giorni (blu), con «Apri i mezzi»; dati operativi da 1,2 MB in su, con «Apri».
- Il laboratorio vede mezzi e impostazioni in sola lettura.

### 5. Richiamo di un lotto

Per sapere in pochi minuti chi ha ricevuto il lotto X. Sola lettura: non cambia niente nel gestionale.

- **Dove:** Ctrl K › «Richiamo di un lotto». Si scrive il lotto (261204 oppure L 261204); l'articolo è facoltativo: senza, escono tutti gli articoli con quel lotto (il lotto di produzione AAMMGG è uguale per tutto quello che si è fatto quel giorno).
- **Cosa dice:** chi l'ha ricevuto (cliente con codice e telefono dell'anagrafica, destinazione, documento, data, cartoni, mezzo, temperatura, «NON CONFORME»), cosa resta in magazzino (area, bloccati, prenotati), gli ordini aperti che lo prenotano, le lavorazioni (giorno, IDENT., cartoni, scarti), gli altri movimenti (entrate, scarti, consumi, rettifiche, resi con il motivo) e il conto del lotto: prodotti o entrati (più resi e rettifiche in più) = partiti + in magazzino + scartati + consumati (+ rettifiche in meno). Se non torna: «Mancano 6 CRT: da verificare» oppure «Ci sono 6 CRT in più: da verificare».
- **Archivio:** fuori prova la ricerca legge anche gli ordini e le lavorazioni archiviati e lo storico dei movimenti, in una sola lettura (`GET /api/workspace/recall`, una transazione). Oltre 2.000 ordini archiviati, 5.000 movimenti o 500 lavorazioni con quel lotto il risultato è segnalato come incompleto. In prova non si chiama il server: il calcolo è nel browser, sui soli dati di prova.
- **Limiti:** il gestionale vede solo le uscite registrate con «Registra la partenza». La stampa dice da quando tutte le uscite passano dal gestionale («Da quando tutte le uscite passano dal gestionale» nelle impostazioni dei carichi); prima di quella data, e per i lotti che non conosce, si controllano anche i DDT in TeamSystem. Il telefono è quello di oggi in anagrafica. Il richiamo non sa da quale lotto di materia prima viene un lotto finito.
- **Stampa:** «Stampa il richiamo» (A4, pagine divise dal programma): titolo «RICHIAMO DEL LOTTO L 261204», ora della ricerca e se l'archivio è compreso, conto del lotto, «Giacenza contata in cella ______ CRT · differenza ______» (se la conta è scritta a schermo esce già stampata), le cinque tabelle, «Verificato da ______ il ______». In prova in testa «MODALITÀ PROVA – NON È UN DOCUMENTO VERO».
- **Simulazione:** scegliendo «Simulazione» la stampa porta la fascia «SIMULAZIONE – NON È UN RICHIAMO · inizio 16:30 · fine 16:42» (inizio = apertura del richiamo, fine = stampa). Una volta all'anno: simulazione con il cronometro, dalla domanda alla stampa al massimo 5 minuti.
- **CSV:** «Scarica CSV» (punto e virgola, per Excel): una riga per voce con la sezione, nome `prima-colazione-richiamo-<lotto>-<AAAA-MM-GG>.csv`. In «Simulazione» il nome diventa `prima-colazione-richiamo-SIMULAZIONE-<lotto>-<AAAA-MM-GG>.csv` e la prima riga è «SIMULAZIONE – NON È UN RICHIAMO · inizio … · fine …» (fine = scaricamento). Contiene dati dei clienti: resta sul PC dell'ufficio.
- **Chi:** amministrazione e laboratorio.

### 6. Stampe del carico

Fogli A4 in verticale, nero su bianco, si leggono anche stampati senza sfondo. Pagine divise dal programma con altezze fisse (3 mm liberi in fondo): nessun foglio va a capo da solo.

- **Dove:** Ordini › «Stampa il carico di oggi». Escono, per ogni mezzo, il foglio del mezzo e poi le schede di carico in ordine di carico (prima chi va in fondo al cassone); poi gli ordini senza mezzo, nell’ordine di consegna; poi i ritiri del cliente, nell’ordine in cui passano. Ordini › «Stampa i cartelli delle pedane di oggi» stampa solo i cartelli delle pedane di oggi, nello stesso ordine. Il riepilogo per la bolla, l’elenco per l’amministrazione e le stampe di un solo mezzo o di una sola fermata hanno le loro entrate nella schermata «Carichi del giorno» (pezzo schermata-carichi, Carichi 9/9): fino ad allora il programma le sa fare (lib/load-sheet.ts, prove in tests/load-sheet.test.ts) ma dal gestionale non si aprono.
- **Scheda di carico** (una per cliente e giorno): cliente, «CARICO n DI m» (solo per chi va su un mezzo; senza mezzo «SENZA MEZZO», per chi ritira «RITIRO n DI m»), indirizzo o «RITIRA IL CLIENTE», giorno, mezzo e fermata, «SURGELATO · CONSERVARE A −18 °C». Righe per ordine (ORDINE, USCITA, FOGLIO, vostro ordine) con PRESO, PEDANA, codice, lotto con TMC, cartoni e le colonne «SE DIVERSO, SCRIVI». Le righe ancora da produrre dicono «MANCA · DA PRODURRE». In testa le righe NON CARICARE (lotti bloccati o scaduti degli stessi articoli che sono in cella; al massimo 3, poi «chiedi all’ufficio»). In fondo: totale cartoni e pedane, i disegni delle pedane, «Pedane fatte», DOCUMENTO (emesso con il numero, oppure «DA EMETTERE IN TEAMSYSTEM: LA MERCE NON PARTE SENZA»), MEZZO, EPAL previste/caricate/rese, firme di chi prepara, di chi controlla e dell’autista. Nessuna temperatura da scrivere.
- **Foglio del mezzo:** codice del piano, ATP (o «ATP SCADUTO – NON CARICARE SURGELATI»), cassone dalla cabina alle porte con il numero di carico in ogni posto, ordine di carico da spuntare, cassone pulito, una pedana da ricontare (scelta sempre uguale per giorno e mezzo; prima «PEDANA n DI m», poi il cliente, che si accorcia se è lungo), partenza ed EPAL ritirate al rientro.
- **Cartelli delle pedane:** «PEDANA N DI M», due uguali per A4 (uno per lato), con cliente, tipo di pedana e righe. Sono le pedane scelte nel configuratore; senza scelta, la proposta automatica.
- **Riepilogo per la bolla** («NON È UN DDT») ed **elenco «Documenti da fare in TeamSystem»** per l’amministrazione: stesso calcolo della bolla (lib/bolla.ts), con lo stato del documento e le righe per scrivere numero e data.
- **Promemoria:** ogni stampa segna gli ordini stampati e il piano del mezzo (codice); se il piano o il pronto cambiano, la scheda dell’ordine dice «Foglio superato: ristampa».
- **Codice:** lib/load-sheet.ts (calcoli e misure, puro), components/carichi-print.tsx (pagine), CSS fra i segni del pezzo 6. Prove: tests/load-sheet.test.ts, tests/ui/carichi-stampe.mjs.
- **Da fare in ufficio prima dell’uso vero:** prova del righello sulla stampante dell’ufficio (scala 100 %, margini predefiniti).

### 7. Registra la partenza

Fatto l'11/12/2026. La partenza scarica il magazzino solo con il documento già emesso in TeamSystem (`components/order-dispatch.tsx`, campi e azioni in `lib/dispatch-input.ts`; le regole restano nel dominio).
- **Senza documento:** la scheda dell'ordine dice «Da passare a TeamSystem» (o «In TeamSystem», o «Da rifare in TeamSystem» se il pronto è cambiato dopo l'emissione) e non offre «Registra la partenza». Se la finestra si apre lo stesso (dalla panoramica), mostra il testo del server («Manca il documento di TeamSystem…» o «Il pronto è cambiato dopo l'emissione…») e niente pulsante; l'amministrazione ha lì «Documento emesso in TeamSystem».
- **Con il documento (chip «DDT 128 emesso»):** «Registra la partenza – Uscita n». Il documento è in sola lettura («DDT 128 del 11/12/2026 · emesso in TeamSystem»). Merce caricata già uguale al pronto: se parte meno, il motivo è obbligatorio e un avviso dice di far correggere il documento in TeamSystem. Pedane ed EPAL già scritte (pedane del pronto o del piano, EPAL consegnate = pedane), con il saldo EPAL del cliente dal vivo; se le pedane contate al pronto sono diverse da quelle del piano, accanto a «Dal piano» c'è «al pronto ne avete contate N». Mezzo e autista dal piano di carico (o l'ultimo autista del mezzo) con la riga dell'ATP; ATP scaduto rifiutato dal server. Chi ritira: targa del cliente facoltativa. Sopra «Registra la partenza» un riepilogo in una riga, dal vivo («Partono 30 CRT · 3 pedane · Furgone 1 · DDT 128»), senza una finestra di conferma in più. Niente temperatura, niente «da numerare».
- **Correzione di un'uscita:** nella stessa finestra, «Quale uscita › Correzione dell'uscita n»: cambiano solo le quantità; pedane, EPAL e mezzo restano quelli della prima registrazione.
- **Stesso documento per più ordini:** il secondo ordine parte senza pedane, EPAL e mezzo (sono già sul primo).
- **Scheda dell'ordine › Altro** (solo le voci permesse):
  - Documento emesso in TeamSystem (amministrazione): tipo, numero e data scritti a mano, la riserva quando il file non si usa. Un numero già usato è rifiutato con il nome del cliente e dell'ordine; il numero scritto resta.
  - Lotto preso diverso (anche il laboratorio, prima della partenza): il pronto cambia lotto, la giacenza no.
  - Correggi documento e Lotto partito diverso (amministrazione, dopo la partenza): con motivo e responsabile.
  - Rif. ordine cliente: numero e data dell'ordine del cliente (vuoto = tolto).
  - EPAL rese (anche il laboratorio) e Rettifica EPAL (amministrazione: saldo iniziale firmato oppure rettifica con motivo).
- **Sulla scheda dopo la partenza:** «2 pedane · EPAL 2 consegnate / 0 rese · Furgone PROVA 1 · Autista» e «Lotto corretto: L x al posto di L y».
- **EPAL dei clienti** (`components/epal-panel.tsx`): tabella dei saldi con «da avviare», filtro «Solo con EPAL da ritirare», «EPAL rese», «Rettifica» e «Scarica i saldi (CSV)». La monta la schermata Carichi (pezzo 9).
- **Prove:** dispatch-input, carichi-partenza-api (la finestra di prima con il solo riferimento libero non scavalca TeamSystem), ui/carichi-partenza, smoke (passo della partenza).

### 8. File per TeamSystem
Decisione di Teo dell'11/12/2026: «il DDT deve passare tutti i dati a teamsystem… l'amministratore fa come revisore e la manda». Il programma è TeamSystem Azienda Cloud: niente Easyfatt, nessun ritorno automatico dei documenti emessi.
- **Dove:** Ordini › «TeamSystem» (solo amministrazione), oppure «Passa a TeamSystem» nella scheda di un ordine pronto. In «Da fare adesso»: pronti da passare, documenti senza numero e, dalle 17, gli elenchi di fine giornata non vuoti.
- **Da passare:** una scheda per documento (DDT o fattura accompagnatoria) con ogni voce e il suo «Copia», «Copia tutto», le righe con lotto e TMC, il CSV dell'uscita. In fondo: «Scarica CSV» (tutto il giorno), «Segna come passati (copiati a mano)» e «Scarica il file per TeamSystem».
- **File BOLSEQ-TUTTO per IMPASCII** (`lib/teamsystem-bolseq.ts`): record TESTA e CORPO di 975 caratteri, latin1, CRLF; prezzi a zero, nessun peso (D4), magazzino non aggiornato dal file. Spento finché l'interruttore «File per TeamSystem (BOLSEQ), in prova» non si accende, cioè dopo un'importazione con «Test» = Sì andata bene; in modalità prova non si scarica mai. Non va nel file (e resta «Copia»): un cliente senza partita IVA, la fattura accompagnatoria, righe senza lotto o scadenza, unità diverse dai cartoni. La destinazione non entra nel file: si controlla nel documento aperto in TeamSystem. La nota del file (BS-NOTE, 37 caratteri) si taglia fra due parole e ogni bozza nel file lo dice. Il promemoria sotto «Scarica il file per TeamSystem» ricorda: se l'importazione non va a buon fine, non riscaricare il file, guarda prima la scheda «In TeamSystem».
- **Da confermare con il Test:** tutte le voci di `BOLSEQ_FORMATO` (decimali, date, tipo documento, causale, deposito, serie, ditta, nome del file).
- **Codice cliente nel file:** solo con «Codici dei clienti uguali a TeamSystem» acceso e un codice di 1–5 cifre; altrimenti 0 e TeamSystem cerca per partita IVA.
- **In TeamSystem:** il numero e la data si scrivono a mano (`ts.issue`, `source: 'mano'`); se il pronto è cambiato dopo l'emissione si conferma o si cambia il numero. «Annulla il passaggio» chiede il motivo se c'è già un numero.
- **Fine giornata:** cinque elenchi (`EVENING_LISTS` in `lib/ts-flow.ts`): documenti emessi non partiti, partenze senza documento, passati senza numero, partenze diverse dal documento, partenze col riferimento libero mentre c'era un documento emesso.
- **Correzione:** `ts.issue` per riferimento controlla che tutti gli ordini del documento siano ancora pronti, come `ts.send`.
- **CSV** (`lib/teamsystem-export.ts`): «;», CRLF, UTF-8 con BOM; colonne della mappa 05 (la seconda si chiama `rif_uscita`), poi porto, vettore, data del trasporto, ordine del cliente e `rif_gestionale` per ultima. Numero e data vuoti: li dà TeamSystem.
- **Prove:** `tests/teamsystem-bolseq.test.ts`, `tests/teamsystem-export.test.ts`, `tests/ts-flow.test.ts`, `tests/carichi-teamsystem.test.ts`, `tests/ui/carichi-teamsystem.mjs`.

### 9. Schermata Carichi
Il posto dove l'ufficio prepara il giro di domani e il magazzino vede cosa caricare oggi.
- **Dove:** voce «Carichi» nel menu, dopo «Calendario» (che sta subito dopo «Ordini»), e in Ctrl K; il numero accanto conta le fermate di oggi non ancora partite. Tre schede: «Carichi del giorno», «EPAL dei clienti», «Richiamo di un lotto» (in alto a destra anche il pulsante «Richiamo di un lotto»). Il giorno resta scelto cambiando vista, mai nell'indirizzo.
- **Il giorno:** ‹ › con la data, «Oggi», «Domani», «Vedi nel calendario», «Stampa il carico»; cinque numeri: Mezzi in uscita, Clienti (con quanti da assegnare), Pedane (intere e altre), Cartoni (con quelli da produrre), EPAL da ritirare. Poi «Da controllare prima del carico» (ATP, lotti bloccati, TMC, schede superate, «Piano cambiato dopo la stampa: ristampa il foglio del Furgone 1.», pronto cambiato dopo il DDT), «Senza giorno» e «In ritardo, non partiti» con «Metti in questo giorno».
- **Banchina:** un riquadro per mezzo con la testa scura (nome, targa, ATP) e il cassone disegnato dalla cabina alle porte: in ogni posto il numero della fermata, prima l'ultima consegna; le pedane oltre i posti stanno fuori dal cassone con il bordo rosso e la frase «2 pedane fuori: non ci stanno». A destra «Da assegnare» e «Ritira il cliente».
- **Fermata:** posizione nel giro, cliente, indirizzo e orario, «3 pedane», pedane disegnate, «150 CRT · 2 intere + 1 da 42 · si carica per 3°» (le stesse parole della scheda di carico), stato a parole e stato del documento di TeamSystem («Pronto · da passare a TeamSystem», «In TeamSystem», «Documento emesso · DDT 128», «Da rifare in TeamSystem»). Un solo pulsante principale, nell'ordine: Segna pronto → Passa a TeamSystem (amministrazione; il laboratorio legge «In attesa del documento») → Registra la partenza (solo con il documento emesso) → EPAL rese. Menu «Altro»: Scheda di carico, Cartelli delle pedane, TeamSystem, Apri l'ordine, «Metti su un altro mezzo». «Dettagli» apre le pedane grandi («pedana 2 di 3»), le righe (codice, lotto, TMC, cartoni, pedana) e il documento di ogni ordine.
- **Piano in bozza:** frecce «Consegna prima / dopo», «Metti su un altro mezzo» e «Metti in questo giorno» cambiano solo lo schermo (barra «Piano di carico modificato, non ancora salvato.»). «Salva il piano» manda una sola operazione `load.plan` con le fermate numerate in ordine di consegna e senza documento; «Annulla le modifiche» torna al salvato. Se un'altra postazione salva prima compare «Un'altra postazione ha cambiato il piano. Le tue modifiche restano qui: ricarica per vedere le sue prima di salvare.» con «Ricarica il piano». Le stampe si accendono dopo il salvataggio. La bozza resta cambiando vista; chiudendo la pagina il browser chiede conferma.
- **Stampa il carico:** Schede di carico e fogli dei mezzi, Cartelli delle pedane, Riepilogo per la bolla, Elenco per l'amministrazione, ognuno con i fogli contati prima di stampare (le stampe sono quelle del pezzo 6).
- **Piano gratuito:** nessuna lettura nuova e nessun aggiornamento periodico; la schermata si calcola nel browser (`lib/day-loads.ts`, `lib/loads-view.ts`) e cambia con la rilettura che la pagina fa già. In prova non chiama il server.
- **Prove:** `tests/loads-view.test.ts`, `tests/ui/carichi-schermata.mjs`; `smoke.mjs` e `overlap.mjs` con le viste nuove.

### 10. Calendario
Decisione di Teo dell'11/12/2026: «creami un bel calendario dove si possono vedere gli ordini per quando sono e quando consegneremo».
- **Dove:** voce «Calendario» nel menu, subito dopo «Ordini», e in Ctrl K. Viste Mese, Settimana ed Elenco; sul telefono (sotto 640 px) parte l'Elenco. Mese e vista restano nella pagina, mai nell'indirizzo.
- **Ogni giorno:** gli ordini arrivati (dal giorno di Roma di `createdAt`: gli ordini di prima non ce l'hanno e non si contano) e le consegne. Giorno di consegna = giorno di carico (`plan.day`), altrimenti la data consigliata. Gli ordini partiti stanno nel giorno della partenza (`load.day`, altrimenti la data del documento, altrimenti il giorno della registrazione). Gli annullati non si mostrano.
- **Stati scritti a parole:** Da preparare, In attesa di produzione, Pronto, In TeamSystem, Documento emesso, Partito, In ritardo (consegna prima di oggi, non partita). Il pronto si divide secondo TeamSystem: «Pronto» se non è ancora passato, «In TeamSystem» se è passato senza numero o il documento va rifatto, «Documento emesso» con numero e data registrati. Il colore sta solo su bordi, fondi e chip.
- **Totali «CRT · pedane · mezzi»:** cartoni ancora da consegnare (con il pronto, quelli del pronto; il da produrre conta), pedane del configuratore (scelte se valgono ancora, altrimenti la proposta automatica), mezzi distinti del piano. Barretta dei posti: pedane delle consegne con un nostro mezzo (chi ritira non usa i nostri posti) sui posti dei mezzi attivi; verde fino all'80 %, ambra fino al 100 %, rossa oltre.
- **Filtri:** cliente (anche il codice), consegna o ritiro, stato, solo GDO. **Senza data** in cima, con «Metti in un giorno». Feste nazionali (Pasqua e Lunedì dell'Angelo calcolati) e domeniche con il fondo chiaro.
- **Sposta consegna** (`order.reschedule {orderId, day, reason?}`, amministrazione e laboratorio): non nel passato, non oltre 180 giorni, non lo stesso giorno, non per ordini partiti o annullati. Cambia la data consigliata e, se c'è il piano, il giorno di carico: la fermata si toglie (va rifatta in Carichi), il mezzo resta se è attivo. Nessun movimento, prenotazioni, lotti e codice del foglio invariati. Avvisi dal vivo nella finestra: posti superati, ATP del mezzo scaduto quel giorno, festa o domenica, lotto che scade prima della consegna (solo avviso, il FEFO non cambia), documento già emesso in TeamSystem (la stessa frase dello storico). Lo storico scrive i due giorni, il motivo, il lotto che scade e la fermata tolta; con il documento già emesso aggiunge «Il DDT 128 del 11/12/2026 è già emesso: avvisa l'amministrazione per la data del trasporto.» (lo spostamento si fa lo stesso, il documento resta com'è).
- **Piano gratuito:** nessuna lettura nuova e nessun aggiornamento periodico. Il calendario si calcola nel browser (`lib/calendar.ts`, al massimo 42 giorni) e cambia con la rilettura che la pagina fa già. In prova non chiama il server.
- **Prove:** `tests/carichi-reschedule.test.ts`, `tests/calendar.test.ts`, `tests/ui/carichi-calendario.mjs`.

## Collaudo giro 1 (11/12/2026)

- **ATP obbligatorio:** una partenza con i nostri mezzi (consegna «noi») vuole il mezzo e un ATP valido nel giorno. Senza mezzo: «Scegli il mezzo che parte.» (409 `vehicle-missing`); ATP scaduto (409 `atp-expired`) o non scritto (409 `atp-missing`). Chi ritira non ha mezzo. `load.day` c'è sempre (giorno del piano, altrimenti oggi).
- **Ora vera di partenza** (facoltativa, HH:MM) in `load.time`: solo informazione, scritta nello storico.
- **Resi in quarantena:** `lot.return` sempre bloccato, con `returnRef` (il riferimento del reso). (Cambiato nel giro 3: nessuna area speciale, vedi sotto.) Il foglio di carico scrive «NON CARICARE … N CRT DI RESO (riferimento)».
- **Da correggere in TeamSystem** (`state.tsFixes`, al massimo 300 voci): si aggiungono quando un documento già emesso non torna più (ordine annullato, consegna spostata, partito diverso dal DDT, reso con DDT/fattura, consegna non riuscita). Restano finché l'amministrazione scrive cosa ha corretto (`ts.fixDone`, con il motivo). Scheda «Da correggere» nella finestra TeamSystem e voce in «Da fare adesso».
- **Consegna non riuscita** (`order.failedDelivery`, dal menu «Altro» dell'ordine): la merce dell'uscita torna in quarantena, bloccata (dal giro 3 nell'area del lotto partito, vedi sotto); le EPAL tornate scalano il saldo; voce in «Da correggere in TeamSystem». Una volta sola per uscita.
- **Stati della fermata:** «Non parte» (rosso, ATP scaduto o da scrivere) e «Troppo pieno: N pedane fuori» (ambra) al posto di «Bloccato».
- **Calendario e Carichi:** gli stessi numeri (dai carichi del giorno), «di cui N da produrre», posti contati solo sui mezzi con l'ATP valido; il piano scrive «ATP scaduto: questo mezzo non parte».
- **Peso dello stato:** ordini chiusi di base 14 giorni; valvola a scalini 7 → 3 → 1 giorni; ufficio fermo oltre 1,9 MB, ponte fino a 2 MB. La rilettura dei 15 s della pagina è leggera (`GET /api/workspace?leggero=1`, senza i conteggi dell'archivio); i conteggi si rileggono aprendo lo Storico o gli ordini chiusi. In prova la rilettura è sospesa.
- **File BOLSEQ:** con l'interruttore spento il pulsante non si vede; la pagina ricorda in questo browser l'ultimo file scaricato e chiede conferma prima di scaricarne un altro.
- **Clienti:** «Recapito da completare» per i clienti attivi senza telefono né email; la stampa del richiamo scrive «Senza recapito: N clienti».

## Collaudo giro 2 (12/12/2026)

- **Resi sempre in quarantena:** un record con `returnRef` non si unisce mai a merce senza `returnRef` e viceversa. FEFO, assegnazione automatica e trasferimenti normali non usano mai i record di reso. (L'area fissa dei resi del giro 2 è stata tolta nel giro 3, vedi sotto.)
- **Esito del reso:** sul reso il blocco non scende (`lot.block`). Rientro (fino al giro 3; dal giro 4 è «Esito del reso», solo l'amministrazione, vedi «Collaudo giro 4»): `lot.transfer` del record di reso con `reason` e `responsible` (obbligatori), quantità fino al bloccato; nello storico «Esito del reso: rientro in cella. …» e, dopo, l'assegnazione automatica agli ordini in attesa. Scarto: `lot.scrap` come sempre. In «Da fare adesso» la riga «Reso da controllare» apre «Esito del reso».
- **Partenza solo con carico e documento:** `order.dispatch` di una consegna «noi» senza `load` è rifiutata (409 `vehicle-missing`) anche dall'API. Un ordine nuovo (con consegna o ritiro) senza passaggio a TeamSystem non parte con il solo `documentRef` (409 `ts-missing`); il riferimento libero resta per gli ordini di prima. Il contesto `legacyDispatch` esiste solo per le prove scritte prima della regola: il server e la prova non lo passano mai.
- **Consegna non riuscita:** `documents[].failed` è letto ovunque con `isFailed`/`orderFailed`/`exitsNotFailed` (`lib/shipments.ts`): scheda «Consegna non riuscita» rossa, Carichi «Non consegnato · DDT n · merce in quarantena», fuori da cassone, ordine di carico, EPAL al rientro, posti, Calendario e controllo delle date; nel richiamo la riga resta con la nota. EPAL: il saldo torna a prima della partenza (`+= epalIn − epalOut`). Rifiutata per i ritiri; voce del menu solo con un'uscita ancora valida.
- **ATP:** avvisi indipendenti (troppo pieno e ATP insieme), «Troppo pieno» solo sulle fermate le cui pedane restano fuori (in ordine di carico). In Carichi riga rossa «Questo mezzo non parte: ATP …» e conferma quando si assegna una fermata a quel mezzo; `vehicle.add` avvisa nello storico. Il foglio del mezzo stampa «NON PARTE · ATP SCADUTO (mm/aaaa)» o «NON PARTE · ATP DA SCRIVERE».
- **Da correggere in TeamSystem:** riferimento del reso riconosciuto con `RETURN_DOC_REF` (DDT, D.D.T., DDT138, FT, FA, fattura, bolla; dal giro 3 anche «DDT-140», «ddt nr 5», «FA/12», «Fatt. 12»); voce per `ts.cancel` con numero e per `order.cancel` dopo il passaggio senza numero; una sola voce «spostato» per ordine (la nuova sostituisce la vecchia); avviso da 200 voci (`TS_FIXES_WARN`); al tetto di 300 la voce più vecchia che esce è scritta nello storico.
- **Stampe:** NON CARICARE in forma corta e maiuscola («00123 · LOTTO 261204 · 20 CRT DI RESO (DDT 138) · CELLA 1», con il riferimento dal giro 3), va a capo; altezza della riga calcolata (`ncRowMm`, `ncMm`) così la pagina non sfora. Frase fissa del foglio su due righe (13 mm). Nomi lunghi dei clienti su due righe.
- **Viste:** NON CARICARE solo sulle fermate non partite, una frase per articolo. Ora vera di partenza (`load.time`) in Carichi, nella scheda dell'ordine e nel richiamo (anche nel CSV). Calendario: «+ N CRT in attesa di produzione» (ordini «aspetta tutto»), posti usati solo dei mezzi con ATP valido, a parte «N pedane su mezzo non valido · N da assegnare». Richiamo: un solo «Senza recapito: N clienti, elenco nel CSV.» in cima. Clienti: un solo segno «Da completare: …».
- **Letture:** le risposte 409 e duplicate rileggono senza i conteggi dell'archivio; `readWorkspace` tiene in memoria (per database, per isolato) l'ultima riga già controllata e non la riconvalida se versione e testo sono gli stessi.
- **Tornare a main:** dal giro 3 main legge sempre lo stato del ramo: i resi stanno nelle aree che ci sono (vedi sotto). Prova: `tests/ritorno-main.test.ts`. Per lavorare con main serve la procedura del giro 4 (vedi «Collaudo giro 4»). Oltre circa 15-20 ordini al giorno serve una patch minima di main con la valvola: da decidere con Teo.
- **Campo «Cliente» del nuovo ordine:** il timer che chiude l'elenco 150 ms dopo l'uscita dal campo si annulla quando il fuoco rientra (prima un Invio dopo il rientro poteva non scegliere il cliente: era la causa della smoke a volte rossa).
- **Prove:** `tests/carichi-giro2.test.ts`, `tests/carichi-giro2-viste.test.ts`, `tests/ritorno-main.test.ts`, `tests/load-sheet.test.ts` («giro 2, punto 3»); nelle prove dell'interfaccia gli ordini nuovi partono con `tests/ui/partenza-prova.mjs` (TeamSystem, numero, mezzo).

## Collaudo giro 3 (12/12/2026): resi senza area speciale

Decisione del capo-squadra (fascicolo, sezione «Collaudo finito e decisioni del capo-squadra»): la quarantena dei resi non è una quarta area.

- **Reso = record di lotto separato:** `lot.return` e `order.failedDelivery` scrivono sempre un record nuovo con `returnRef` e `blocked = quantity`, in una delle aree che ci sono (limite delle 3 aree uguale a main). Di base l'area è quella del lotto di partenza (per la consegna non riuscita, l'area del lotto partito). Un reso non si fonde mai con un altro record, né con la merce buona né con un altro reso. Campi facoltativi: `returnDoc` (documento partito, per esempio `DDT|140|2026`) e `returnQty` (cartoni registrati con il reso).
- **Tutte le strade lo escludono:** FEFO, prenotazioni e assegnazione automatica, righe d'ordine per lotto, «lotto preso diverso» (`order.swapLot`), «lotto partito diverso» (`order.fixShippedLot`), entrata, inventario e carico della produzione (fondono solo merce buona) e `lot.transfer` verso un record buono. Messaggio: «Il lotto … è un reso in quarantena: non si può ordinare né caricare.»
- **Uscite dalla quarantena:** nel giro 3 «Sposta» (reso buono → merce buona dello stesso lotto, anche nella stessa area, con motivo e responsabile) e «Scarto». Dal giro 4 il reso buono esce solo con «Esito del reso», solo per l'amministrazione; «Sposta» non lo libera più (vedi «Collaudo giro 4»). `lot.block` non abbassa il blocco; `lot.adjust` e `lot.consume` sono rifiutati: «È un reso in quarantena: se è buono serve «Esito del reso» (amministrazione), se no «Scarto».» (`RETURN_LOCKED`, `lib/domain.ts`) Nella tabella dei lotti la riga dice «reso in quarantena (riferimento)» e non ha «Blocco», «Consumo» e «Rettifica».
- **Niente doppio conteggio con lo stesso DDT:** `order.failedDelivery` vuol dire che è tornata indietro tutta l'uscita. Se per quel documento c'è già un reso, è rifiutata: «Per il DDT … c'è già un reso di N CRT: registra il resto con «Reso».» Se c'è già la consegna non riuscita, un reso con quel DDT è rifiutato. Più resi parziali dello stesso DDT vanno bene, ma per ogni lotto il totale non supera i cartoni partiti con quel documento. Il documento si riconosce dal riferimento (`refDoc`, stesso tipo e numero; anno se scritto, altrimenti il più recente). Nel giro 3 un DDT che il gestionale non conosceva non limitava il reso; dal giro 4 viene rifiutato. Dal giro 4 anche la consegna non riuscita dopo resi parziali è accettata (vedi «Collaudo giro 4»).
- **NON CARICARE** dice quantità, riferimento del reso (al massimo 40 caratteri) e area: «00123: lotto 261204 15 CRT di reso (DDT 138) in Cella PROVA».
- **Tornare a main:** main legge lo stato del ramo con 3 aree, resi, consegne non riuscite e voci «Da correggere» (`tests/ritorno-main.test.ts`, con il codice di `origin/main`). Con main i record di reso vanno lasciati stare: main non conosce `returnRef`, quindi «Blocco» e «Rettifica» li tratterebbero come merce normale e un'entrata dello stesso lotto nella stessa area potrebbe unirsi al reso (main, `lib/domain.ts`, `lot.receive`: cerca il record per articolo, lotto e area). FEFO e ordini di main non li prendono, perché sono tutti bloccati.
- **Prove:** `tests/carichi-giro3.test.ts`, `tests/ritorno-main.test.ts`.

## Collaudo giro 4 (12/12/2026) e ricontrollo (13/12/2026)

Riassunto di quello che vale oggi per resi e piano di carico. Dettagli e procedura per tornare a main in `STATO.md`, «Carichi · collaudo giro 4».

- **Uscita dalla quarantena:** un reso buono esce solo con «Esito del reso», solo per l'amministrazione: `lot.returnRelease` (una riga, «Torna merce buona» dalla riga del reso) oppure `lot.returnOutcome` (tutte le righe dello stesso documento, merce buona o scarto, da «Da fare adesso»), con responsabile e motivo. Il laboratorio non libera un reso. «Sposta» non libera più un reso; «Metti da parte» (`lot.transfer` con `keepReturn`) lo porta in un'altra area e lo lascia in quarantena. Se non è buono: «Scarto». Blocco, Consumo e Rettifica sul reso sono rifiutati.
- **Documenti del reso:** un DDT o una fattura che il gestionale non conosce sono rifiutati («Il DDT 320 non risulta: controlla il numero»), anche con lettere attaccate alle cifre («DDT 3O2»). «fa» e «ft» in minuscolo valgono con un separatore («fa/12», «ft. 3») oppure subito dopo «reso», «rientro» o «rif.», anche con una virgola, i due punti, il punto e virgola o un trattino in mezzo («reso fa 152», «reso, fa 152», «reso: fa 152»); «tre giorni fa 2 CRT», «consegna fa 10» e «reso fa 2 CRT» non sono documenti.
- **Più resi sullo stesso documento:** più resi parziali sullo stesso DDT sono permessi, finché per ogni lotto il totale non supera i cartoni partiti con quel documento. Gli stessi cartoni non si contano mai due volte con «reso» e «consegna non riuscita»: dopo resi parziali la consegna non riuscita mette in quarantena solo il resto (i cartoni già rientrati stanno sul documento dell'uscita, `returned`); dopo la consegna non riuscita un reso con quel documento è rifiutato per i lotti di quell'uscita.
- **Cartello RESO:** A4 «RESO – NON USARE» (niente Zebra). Dalla finestra «Registra reso» si stampa solo dopo che il server ha accettato il reso (casella scelta di partenza), con area e riferimento del record; un reso rifiutato non stampa niente. Dalla riga del reso si ristampa quando serve. «Stampato il» a 12 pt, come le altre stampe.
- **Piano di carico dopo un conflitto:** se un'altra postazione salva il piano mentre hai una bozza, la barra elenca i clienti che lei ha spostato (non quelli solo scivolati di numero). Sullo stesso mezzo sono spostati solo i clienti fuori dalla sequenza più lunga rimasta in ordine: se lei porta il Bar in fondo, è spostato il Bar, non l'Hotel e il Bistrot che gli passano davanti; in uno scambio fra due vicini è spostato quello che è salito (giro 6). «Salva il piano» salva solo i clienti spostati da te: gli altri restano dove li ha messi l'altra postazione, al massimo con un numero di fermata diverso per fare posto ai tuoi. Un cliente spostato da tutte e due resta come l'ha messo l'altra («l’avevi spostato anche tu: resta così»). Se dopo il conflitto non resta niente di tuo da salvare, «Salva il piano» chiude la bozza e lo dice: «Niente da salvare: le tue modifiche coincidono con il piano di adesso.» «Ricarica il piano» lascia la bozza. Codice: `planChanges` e `rebaseDraft` in `lib/loads-view.ts`.
- **Scheda di carico:** il nome dell'articolo va su 1, 2 o 3 righe; uno più lungo di 3 righe finisce con «…» visibile.
- **Tornare a main:** main legge lo stato del ramo; per lavorarci serve la procedura in `STATO.md`. Oltre circa 15-20 ordini al giorno serve una patch minima di main con la valvola: da decidere con Teo.
- **Prove:** `tests/carichi-giro4.test.ts`, `tests/carichi-ricontrollo4.test.ts`, `tests/ritorno-main.test.ts`; nell'interfaccia `tests/ui/carichi-schermata.mjs` (conflitto e salvataggio) e `tests/ui/carichi-stampe.mjs` (nome lungo, cartello RESO).
