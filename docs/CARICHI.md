# Carichi: dall'ordine alla bolla

Decisioni di Teo del 10/12/2026: D1 pedane per articolo (di base 9 × 6 = 54); D2 un cliente per pedana; D3 scheda per cliente e per giorno in ordine di carico; D4 niente pesi in bolla finché non si correggono gli 11 articoli; D5 le fatture le fa l'amministrazione in TeamSystem; D6 il numero di DDT e fatture lo dà solo TeamSystem; D8 surgelati in cella a −24 °C; D9 EPAL a rendere; D10 consegniamo noi con mezzi propri; D11 molti clienti GDO. Il resto l'ha deciso la squadra («fai tutto tu»).

## Come funziona (in breve)

Piano di carico in «Carichi» → stampa del carico → cella → Segna pronto con le pedane → Registra la partenza (documento di TeamSystem, EPAL, mezzo, temperature) → EPAL rese al rientro → dati per TeamSystem → documenti da numerare.

## Dati

Tutto è facoltativo e sta nello stato operativo JSON: nessuna migrazione, nessuna tabella nuova. Un campo assente vale il valore di base, così stati, archivi e backup di prima restano validi.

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
- `plan`: piano di carico (giorno, mezzo, fermata nel giro di consegna, documento già numerato). Assente = giorno di carico uguale alla data consigliata, nessun mezzo.
- `prepared.pallets`: pedane contate al pronto (0–99). Resta anche nella copia del pronto del documento.

**Documento della partenza**
- `doc`: tipo (DDT o fattura accompagnatoria), numero di TeamSystem, data. Numero assente = «da numerare».
- `load`: pedane, EPAL consegnate e rese, mezzo con targa e ATP, autista, temperature, controlli. Solo sulla prima registrazione del documento, è una copia: un cambio in anagrafica non cambia i documenti di allora.
- `swaps`: lotti partiti diversi, corretti dopo la partenza dall'amministrazione (al massimo 20).
- Il riferimento resta un testo pieno: «DDT 128 del 11/12/2026», oppure «DDT da numerare · ordine 90B910BE · uscita 2».

**Stato**
- `vehicles`: mezzi (al massimo 20), con nome, targa unica, posti pedana (1–40), classe, numero e scadenza dell'ATP (mese e anno), note. Si disattivano, non si cancellano.
- `epal`: saldo EPAL per cliente (positivo = il cliente ha EPAL nostre). Fuori dalla scheda del cliente. Assente = saldo da avviare.
- `docIndex`: numeri dei documenti usati per serie e anno (`D|2026` per i DDT, `F|2026` per le fatture accompagnatorie), solo anno di oggi e precedente.
- `docsPending`: uscite registrate senza numero (al massimo 200).
- `carichi`: impostazioni dei carichi. Ordini chiusi tenuti a portata di mano (7–30 giorni, assente = 30), interruttori, valore di un'EPAL, data da cui tutte le uscite passano dal gestionale, causale (assente = «Vendita»), note in fondo (assente = «Prodotto surgelato – conservare a −18 °C o più freddo.»), documento per chi ritira (assente = fattura accompagnatoria).

**Peso dello stato (limite di 2 MB)**
- La lettura dice quanto pesa lo stato (`stateBytes`) e il limite (`stateMaxBytes`).
- Valvola manuale: con «Impostazioni dei carichi» (in Configurazione dal pezzo 4) si scelgono i giorni in cui gli ordini chiusi restano a portata di mano (30, 21, 14, 10 o 7); quelli più vecchi vanno in archivio e si ritrovano nella ricerca.
- Valvola di emergenza: se dopo l'archiviazione lo stato pesa più di 1,8 MB, il salvataggio tiene solo 7 giorni di ordini chiusi, così le chiusure del ponte non ricevono 413.

## Regole

Doppioni, partenza da numerare, carico una volta per documento, freddo (soglie −18 / −15 °C da confermare con il responsabile qualità), ATP, lotto preso diverso, saldo EPAL. Le scrive il pezzo 2.

## Interruttori (Configurazione › Carichi e documenti, spenti di base)

Controlli del freddo obbligatori · Numero del documento obbligatorio · File per Easyfatt · Codici dei clienti verificati.

## Domande ancora aperte

Amministrazione: programma (Easyfatt o Polyedro) ed edizione; codici cliente uguali a quelli di TeamSystem (controllarne 3); codici articolo e unità uguali; in bolla colli = cartoni o pedane; saldi EPAL iniziali firmati, cliente per cliente; chi ritira paga subito. Qualità: soglie −18 / −15 °C; «TMC» o «scadenza» sul cartone; termometro a sonda tarato. Teo: da che data tutte le uscite passano dal gestionale e chi inserisce gli ordini.

## Pezzi

### 1. Base dei dati

Tipi e campi facoltativi nuovi; comandi `vehicle.add`, `vehicle.update`, `vehicle.active`, `carichi.update` e `order.customerRef` (solo amministrazione); rif. ordine del cliente nel nuovo ordine; controlli di sola forma in `validateState`; calcolo delle pedane (`lib/pallet-plan.ts`) e delle uscite (`lib/shipments.ts`); misura del peso e due valvole; mezzi e clienti di prova. I comandi del pezzo 2 sono già nell'elenco delle operazioni ma rispondono «Operazione non riconosciuta.» finché il pezzo 2 non c'è.

### 2. Regole dei carichi

In costruzione.

### 3. Articoli, clienti e nuovo ordine

- **Articolo:** «Cartoni per strato» e «Strati per pedana» nella scheda dei prodotti finiti (segnaposto 9 e 6, conto «1 pedana = 9 × 6 = 54 cartoni», «regola di base: da verificare in cella» se vuoti) e nel file del catalogo (colonne in fondo; colonna assente = restano i valori salvati; cella vuota = regola di base, inviata al server come `null`). Si cambiano anche per gli articoli già usati. Dettagli in docs/CATALOGO.md.
- **Cliente:** telefono, email, GDO, vita residua minima (solo avviso) e orario di consegna nella scheda e nel file dei clienti (colonne `telefono`, `email`, `gdo`, `vita_residua_min`, `orario_consegna` in fondo; cella vuota = resta il salvato). Segno «GDO» nell'elenco. Dettagli in docs/CLIENTI.md.
- **Nuovo ordine:** «Rif. ordine del cliente (facoltativo)» e «Data dell'ordine del cliente» (`customerRef` di `order.create`), «Copia le righe dell'ultimo ordine» (`lastOrderRows` in `lib/order-head.ts`: ultimo ordine non annullato del cliente, righe per lotto sommate per articolo, da produrre compreso).
- **Prove:** `tests/catalog-io.test.ts`, `tests/customers.test.ts`, `tests/order-head-carichi.test.ts`, `tests/ui/carichi-anagrafiche.mjs` (solo anteprima locale con archivio vuoto).

### 4. Mezzi, impostazioni e spazio dei dati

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
