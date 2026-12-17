# Catalogo prodotti

In **Magazzino → Prodotti** si consultano codice, descrizione, categoria commerciale, unità di misura e i prezzi degli otto listini numerati come in TeamSystem (**Listino 1**…**Listino 8**, vedi «Listini»). Il tipo operativo (prodotto finito, materia prima o imballaggio) resta distinto dalla categoria commerciale.

La ricerca filtra subito per codice, descrizione o codice di un lotto associato; il filtro categoria si combina con la ricerca. La scheda dettaglio mostra tutti i campi e le quantità per lotto. **Nuovo prodotto** permette l'inserimento manuale; **Modifica**, disponibile direttamente su ogni riga del catalogo, apre la scheda compilata: aggiornare i campi e premere **Salva modifiche**. Lo stesso comando resta disponibile nella scheda dettaglio come **Modifica prodotto**.

## Importazione ed esportazione

Regole verificate da `tests/catalog-io.test.ts` (parser in `lib/catalog-io.ts`, salvataggio in `lib/domain.ts`, azione `product.import`).

### Formati e colonne

- Importazione da Excel `.xlsx` e CSV, con anteprima e controllo prima del salvataggio. I vecchi `.xls` vanno prima salvati come `.xlsx`.
- Colonne del modello e dell'esportazione, in quest'ordine: **Categoria**, **Cod.**, **Descrizione**, **U.m.**, **Listino 1**…**Listino 8**, **Tipologia**, **Unità per cartone**, **Scorta minima**, **Cartoni per strato**, **Strati per pedana** (le ultime due dal 11/12/2026, vedi «Pedana»). Obbligatorie: Cod., Descrizione e U.m., nella stessa riga di intestazione entro le prime 20 righe; se ne manca una l'errore elenca quali.
- Le intestazioni si riconoscono ignorando maiuscole, spazi, punteggiatura e accenti; sono accettate anche varianti come «Codice articolo», «Unità di misura», «Categoria commerciale», «Tipo operativo», «Prezzo listino 5», «Listino 3 - nome» (il numero dopo «Listino» decide la colonna; una colonna con il solo nome del listino è ignorata con l'avviso), «Cartoni strato», «Strati per pallet». «Pezzi per cartone» **non** è un sinonimo di «Unità per cartone» (con CRT l'unità per cartone è 1, i pezzi sono per esempio 50): una colonna con quel nome è ignorata con l'avviso delle colonne non riconosciute. Una colonna ripetuta (eccetto Categoria su celle unite con lo stesso valore) blocca l'importazione.
- Le colonne non riconosciute vengono ignorate e compaiono tra gli avvisi dell'anteprima («Colonne non riconosciute e ignorate: …»).
- CSV: separatore `;`, `,` o tabulazione (rilevato dalla riga di intestazione, oppure indicato con `sep=;`), virgolette RFC 4180 anche su più righe. Codifiche: UTF-8 (con o senza BOM), UTF-16 con BOM («Testo Unicode» di Excel) e, se il file non è UTF-8 valido, Windows-1252/ANSI con un avviso da controllare nell'anteprima.

### Valori

- **Cod.** è testo: zeri iniziali conservati, maiuscole normalizzate, spazi esterni rimossi. Un codice numerico in Excel o in notazione scientifica (`2e5`) è rifiutato, perché gli zeri iniziali potrebbero essere già persi.
- **Prezzi**: cella vuota = prezzo non indicato (diverso da 0). Massimo 3 decimali, da 0 a 999.999,999. Nel testo sono accettati `1,5`, `1.234,567`, `1234,567`, `1.5`, `0.125`, `1234.567`, `€ 2,50`, `1 234,5`. Sono rifiutati con messaggio per riga `1.234` e `12.345` (ambigui: migliaia o decimali? il messaggio propone `1234` oppure `1,234`), `1,234.56`, `1.234.567` senza virgola, valori negativi o con più di 3 decimali. Nessuna IVA viene dedotta.
- **Tipologia** vuota = Prodotto finito; **Scorta minima** vuota = 0; numeri interi senza decimali né separatori (`1000`, non `1.000`).
- **CRT**: unità per cartone vuota = 1, valori diversi da 1 rifiutati; i pezzi indicati nella descrizione non vengono convertiti. Per le altre unità il confezionamento è obbligatorio.
- Una colonna Categoria, listino o pedana **assente** conserva il dato esistente in aggiornamento; una cella **vuota** in una colonna presente lo cancella (per la pedana: torna alla regola di base 9 × 6). Tipologia e Scorta minima assenti valgono Prodotto finito e 0 solo per gli articoli nuovi; gli articoli già presenti mantengono quelle salvate (avviso in anteprima).
- **Formule** (XLSX): non vengono mai eseguite. Si usa il valore già calcolato e salvato da Excel, con un avviso sul numero di celle; una formula senza valore salvato, una data o un errore bloccano la riga.

### Errori e duplicati

- Una riga non valida interrompe l'intera operazione: nessun catalogo parzialmente importato. Il messaggio indica la riga del foglio (prime 8 righe, poi «Altre N righe da correggere»).
- Un codice ripetuto nel file (anche con maiuscole diverse) è un errore con il riferimento alla prima riga.
- Codici già presenti nel catalogo: la modalità predefinita **solo aggiunta** li mantiene invariati e importa solo i nuovi; **aggiorna per codice** sostituisce i dati usando il codice come chiave e conserva l'identificativo interno, i lotti e le lavorazioni. Per articoli con lotti o lavorazioni codice, tipo, unità e confezionamento non possono cambiare: in quel caso l'intera importazione viene rifiutata.
- L'identificativo interno non è nel file: esportazione e reimportazione si abbinano per codice.
- I file vengono letti nel browser; si salvano soltanto i dati del catalogo dopo conferma. Le ricevute permanenti e il controllo della versione evitano doppi inserimenti e sovrascritture concorrenti. Un'importazione non crea giacenze, lotti o scadenze.

### Limiti effettivi

| Limite | Accettato | Rifiutato |
| --- | --- | --- |
| Dimensione file (`.xlsx` e `.csv`) | 5 MB esatti (5.242.880 byte) | 1 byte in più |
| Prodotti per file | 350 | 351 |
| Righe del foglio (intestazione e righe vuote comprese) | 1.000 | 1.001 |
| Colonne | 60 | 61 |
| Catalogo totale dopo l'importazione | 350 | 351 (nessuna riga importata) |

Per XLSX contano solo righe e colonne con valori (la sola formattazione non conta); il contenuto non compresso è limitato a 20 MB e a 1.000 elementi dell'archivio; file protetti da password, archivi troncati o danneggiati, cartelle senza fogli, senza intestazioni o con più fogli catalogo sono rifiutati con un messaggio esplicito. Nel CSV contano tutte le righe fisiche, anche quelle vuote.

### Esportazione

- `exportCatalog(prodotti, { scope, format })` esporta esattamente i prodotti ricevuti. `scope: 'all'` (predefinito) dichiara il catalogo completo, `scope: 'filtered'` i soli risultati filtrati; il nome del file lo indica: `Catalogo_Prima_Colazione_tutti_AAAA-MM-GG.xlsx` oppure `…_filtrati_…`. Nell'XLSX anche il titolo del documento riporta «tutti i prodotti (N)» o «solo risultati filtrati (N)».
- Nell'interfaccia il pulsante **Esporta Excel** esporta in XLSX l'intero catalogo oppure, con una ricerca o un filtro attivi, i soli risultati («Esporta N filtrati»); il CSV è disponibile nella libreria ma non ancora collegato a un comando.
- Formati: XLSX (codici in celle di testo) e CSV (UTF-8 con BOM, `;`, virgola decimale, nessun separatore delle migliaia, CRLF).
- Protezione dalle formule: nell'XLSX ogni testo è una cella di tipo testo, mai una formula, e resta identico (`=2+2` resta `=2+2`). Nel CSV un testo che inizia con `=`, `+`, `-`, `@`, tabulazione o ritorno a capo riceve un apostrofo iniziale (`'=2+2`); la reimportazione lo rimuove e ripristina il testo. Differenza nota: tabulazioni e spazi iniziali o finali sono comunque eliminati dal catalogo, e un apostrofo scritto intenzionalmente davanti a uno di quei caratteri viene tolto.
- Esportazione e reimportazione (XLSX e CSV) restituiscono gli stessi valori: codici con zeri iniziali, tutti i campi, prezzo vuoto distinto da 0, tre decimali.

## Pedana (dal 11/12/2026)

Due colonne facoltative in fondo al file: «Cartoni per strato» (1–99) e «Strati per pedana» (1–30). Vuote = regola di base 9 × 6 = 54 cartoni, da verificare in cella articolo per articolo. Una colonna assente lascia i valori salvati; una cella vuota in una colonna presente torna alla regola di base. Si possono cambiare anche per gli articoli già usati.

Nella scheda del prodotto finito (sezione «Unità e confezionamento») i due campi hanno come segnaposto 9 e 6 e sotto il conto «1 pedana = 8 × 5 = 40 cartoni»; con tutti e due vuoti si legge «(regola di base: da verificare in cella)». La scheda di sola lettura mostra «Pedana: 9 × 6 = 54 cartoni (regola di base)» oppure i valori salvati. Un valore non intero o fuori limite (0, 100, 9,5, «9,0») ferma l'importazione con il numero della riga. Il conto delle pedane del carico è in `lib/pallet-plan.ts` (docs/CARICHI.md).

## Quantità e riferimenti

Un file di catalogo non costituisce un inventario: non crea giacenze, lotti, scadenze o carichi. Questi si registrano in **Giacenze e lotti** usando i dati effettivi.

`CRT` significa cartoni: l'unità del prodotto coincide con il cartone e **unità per cartone = 1**. I pezzi riportati nella descrizione restano parte della descrizione e non vengono usati per convertire automaticamente il magazzino. Per altre unità, il confezionamento va dichiarato esplicitamente.

Quando esistono lotti o lavorazioni, codice, tipo, unità e confezionamento non sono modificabili, per sempre (anche quando i lotti sono esauriti o in archivio); nome, categoria, scorta minima e pedana restano aggiornabili; i listini si aggiornano importando. Le lavorazioni già salvate mantengono i propri dati storici. Un articolo mai entrato in magazzino che è «da produrre» in un ordine aperto ha gli stessi campi bloccati solo finché l'ordine è aperto: annullato l'ordine, si sbloccano da soli (decisione di Teo del 07/12/2026, «Sbloccalo da solo»); quando la merce viene prodotta o ricevuta restano bloccati per sempre. Gli articoli bloccati prima di questa regola dal solo «da produrre» restano bloccati.

## Listini (PR G, dal 14/12/2026)

Regole verificate da `tests/listino.test.ts` (dominio in `lib/domain.ts`, conti in `lib/order-price.ts`).

- Otto listini numerati da 1 a 8, come il numero di listino di TeamSystem. I nomi dei listini si scrivono nelle impostazioni dei carichi (dati), mai nel codice. I tre prezzi di prima si leggono come listini 3, 5 e 7 e diventano listini al primo salvataggio dell'articolo; con l'interruttore acceso una pagina di prima che li manda riceve «Pagina non aggiornata: ricarica la pagina (F5)».
- I prezzi, l'aliquota IVA e l'unità di misura di TeamSystem si cambiano solo importando (`catalog.prices` dall'anteprima del listino, oppure il modello Excel con `product.import`); la scheda dell'articolo li rifiuta. Una riga con un'unità di misura diversa da quella dell'articolo blocca l'importazione intera (CR, CT e CRT sono la stessa unità; anche KG/kg, l/lt, pz/PZ e «nr» con i pezzi). Le altre unità vere di TeamSystem («cn», «CA», «po», «hg») non si indovinano: l'anteprima le spiega una volta per coppia in «Da sapere» e le righe restano da sistemare finché Teo non decide (prova «UM vere di TeamSystem»). Nome, codice e pezzi per cartone non cambiano dal listino. Ogni articolo importato tiene la sua data «aggiornato al».
- Il cliente ha un listino da 1 a 8; senza listino vale il predefinito delle impostazioni (5 di base). Un listino senza nessun prezzo nel catalogo (per esempio il 1) dà il predefinito. Ogni prezzo preso dal predefinito, anche per il cliente senza listino, è segnato «da controllare» (revisione del reparto del 17/12/2026; `tests/listino-spento.test.ts`, `tests/listino.test.ts`).
- L'ordine congela il prezzo per articolo quando nasce, con la data del listino più recente fra gli articoli; un articolo con una data più vecchia la tiene sulla sua riga (`listDate`), così «prezzo vecchio» riguarda solo quella riga (correzione giro 1, `tests/listino.test.ts`, «prezzo congelato»); una nuova importazione o un cambio di listino del cliente non lo toccano. Cliente scritto a mano o articolo senza prezzo: l'ordine si salva con l'avviso «prezzo mancante», nello storico e, per l'amministrazione, in «Manca qualcosa» della scheda dell'ordine e della scheda TeamSystem (caso 37, pezzo G3: «Manca il prezzo di … (prezzo mancante, non blocca)»; con il cliente scritto a mano un avviso solo per l'ordine). Non blocca niente: pronto, scheda, numero e scarico vanno come senza (`tests/prezzi-pagine.test.ts`, «caso 37»; a video `tests/ui/prezzi.mjs`). Con il catalogo senza nessun prezzo l'avviso non c'è (sarebbe su ogni ordine). A mano si cambia solo il prezzo di un ordine (`order.price`, amministrazione, con motivo), mai dopo il passaggio a TeamSystem.
- **Importi a video** (pezzo G3, solo amministrazione): la scheda dell'ordine dice «Importo indicativo 38,17 €» (righe con lotto, anche già partite, più il da produrre) e la conferma del carico «Importo indicativo di questa uscita» (le righe che partono adesso; un riporto conta solo per la parte non ancora partita). Accanto c'è sempre la scritta «prezzo di listino del gestionale, sconti del cliente esclusi (li applica TeamSystem)»; gli articoli senza prezzo sono nominati e non contano. Senza nessun prezzo (cliente scritto a mano) niente importo. Conti in `lib/order-amount-view.ts` (`tests/prezzi-pagine.test.ts`); a video `tests/ui/prezzi.mjs` (1440 e 390×844: il laboratorio, anche con i prezzi ancora nella risposta, non vede né importi né «€»). Il foglio di carico e il cartello non hanno né «€» né prezzi, anche per un ordine con i prezzi (`tests/ui/foglio-stampa.mjs`, ordine «Bar Listino PROVA»).
- Lo storico non contiene importi. Il prezzo verso TeamSystem (`tsPriceEnabled`, interruttore «Prezzo a TeamSystem») nasce spento e si accende solo dopo il Test con Teo; la scheda TeamSystem mostra comunque all'amministrazione il prezzo atteso (docs/CARICHI.md, «File BOLSEQ-TUTTO»; prove in `tests/ts-price.test.ts`). Lo stesso interruttore vale per il file degli ordini ORDSEQ (docs/CARICHI.md, «File ORDSEQ-TUTTO»; prove in `tests/ordseq-server.test.ts`). L'avviso «prezzo mancante» (in «Manca qualcosa» e nello storico dell'ordine) c'è solo con l'interruttore acceso e per gli ordini creati dopo l'accensione (`tests/prezzo-mancante-interruttore.test.ts`).
- **Interruttore spento = come main 8e04a3f** (revisione del reparto del 17/12/2026): niente prezzi congelati negli ordini, nessuna risposta toglie i prezzi al laboratorio, l'articolo tiene i tre prezzi di prima (nel file del catalogo «Listino 3», «Listino 5» e «Listino 7»; un altro listino con un prezzo è rifiutato), `catalog.prices`, `customer.prices` e `order.price` sono rifiutati. A video, con l'interruttore spento, il catalogo è quello di main: la finestra «Modifica» ha i tre prezzi modificabili (etichette dai nomi dei listini 3, 7 e 5 delle impostazioni), tabella e scheda mostrano le tre colonne e «Importa listino» non c'è (revisione del reparto del 17/12/2026, `tests/revisione-reparto-g5.test.ts`). Tutto quello che c'è in questo capitolo vale con l'interruttore acceso. Prove: `tests/listino-spento.test.ts`, `tests/price-privacy.test.ts` e il confronto a seme fisso 20261217 (300 casi, 0 differenze da main nei prezzi, negli ordini e nello storico).

### Importa listino da TeamSystem (pezzo G2)

Magazzino → Prodotti → «Importa listino» (solo amministrazione). Codice in `lib/listino-import.ts` e `components/listino-import.tsx`; regole verificate da `tests/listino-import.test.ts` (file inventati `tests/fixtures/listino-PROVA.csv`, `listino-PROVA.xlsx`, `clienti-PROVA.gam`) e a video da `tests/ui/listino.mjs`. Nei test e nel repository solo file PROVA: i file veri esportati da TeamSystem restano sul PC dell'ufficio.

- **File degli articoli**: la griglia salvata in Excel (.xlsx) o CSV, con «Prezzo vendita(1)»…«(8)». Le colonne si riconoscono dal nome (le colonne «ivato» sono escluse) e si possono correggere in «Colonne del file»; le colonne scelte si ricordano nelle impostazioni (`priceImportMap`) per la volta dopo (prova «il file inventato con la forma di TeamSystem»).
- **Anteprima, niente salvato prima di «Conferma»** (caso 33): nuovi, cambiati, uguali, da controllare, da sistemare, nel catalogo ma non nel file. Una cella vuota toglie il prezzo di quel listino (`null`, diverso da 0). Più di 3 decimali: arrotondato e da controllare. Una riga con unità di misura diversa da quella dell'articolo è «da sistemare» e non si importa (caso 32); le altre righe sì (prova «anteprima degli articoli»).
- **Da sistemare anche dopo «Conferma»** (correzioni v4.1, punto 7): le righe rimaste fuori (unità diversa, codice mancante o doppio, prezzo non leggibile) si salvano con riga, codice e motivo (`priceListToFix`, al massimo 350). Nel catalogo resta il riquadro «Da sistemare nel listino» e la scheda dell'articolo dice perché; la prossima importazione sostituisce l'elenco (prove «le righe da sistemare restano nel catalogo» ed «elenco da sistemare: forma e limiti»; a video `tests/ui/listino.mjs`, passo 2b).
- **Seconda conferma** quando cambia più del 30% delle righe già nel catalogo o un prezzo varia più del 20% (anche un prezzo tolto) (prova «seconda conferma»).
- **Articoli nuovi**: si creano solo con la spunta, a cartoni (unità CRT o pezzi per cartone nel file) e con il prezzo del file; il catalogo resta di massimo 350 articoli.
- **Aggiornato al**: la data del listino (di base oggi, mai dopo oggi) va su ogni articolo importato. Nella scheda: «Da TeamSystem, aggiornato al …»; un articolo che non era nel file è «Prezzo non aggiornato»; dopo 30 giorni «Listino vecchio di N giorni».
- **Listino dei clienti** (file .gam di TeamSystem, tab, ISO-8859-1, oppure CSV/Excel): si aggiornano solo listino e sconti dei clienti già in anagrafica (`customer.prices`, tutto o niente, solo amministrazione). Il listino viene da «Listino articolo» (nome → numero con i «Nomi dei listini» scritti nella stessa finestra; un nome sconosciuto è segnalato) e, se manca, da «Listino generale» quando è fra 1 e 8. Listino 1 e listini fuori da 1-8 sono da controllare; «Listino articolo» diverso da «Listino generale» è segnalato. Gli sconti (fino a 3 percentuali) si copiano solo per mostrarli: li applica TeamSystem (prova «listino dei clienti dal .gam»).
- **Prova a caso**: seme 20261214, 300 file casuali: l'anteprima non cambia niente e il server accetta tutto quello che manda (prova «prova a caso»).

## Portabilità e riservatezza

**Prezzi e laboratorio** (architetto v4 R3; correzioni v4.1, punto 5): con l'interruttore del listino acceso il server passa ogni risposta per il profilo laboratorio a `stripPrices` (`lib/price-privacy.ts`): lettura e salvataggio di `/api/workspace` (anche doppione e conflitto), archivio, storico, richiamo del lotto e ricerca per articolo (`/api/workspace/recall?productId=…`). Il laboratorio non riceve listini, IVA, prezzi degli ordini e dei riporti, listino e sconti dei clienti, nomi dei listini, listino predefinito, colonne del file, l'elenco «da sistemare» e le date del listino (`pricesAt` dell'articolo, `priceListUpdatedAt`; pezzo G3); un profilo sconosciuto è trattato come il laboratorio. `/api/workspace/live` e `/api/workspace/receipt` non hanno campi di prezzo. Le azioni del laboratorio non mandano prezzi: una sua scrittura non cancella né cambia i prezzi che non vede. Prove: `tests/price-privacy.test.ts` (seme 20261214, 400 casi; le rotte con l'accesso del laboratorio; pezzo G3: le stesse rotte, più live e ricevuta, su uno stato passato per tutta la catena A-D, con conferma del carico, pedane, mezzo, scarico automatico, lotto partito diverso, riporti, prezzo cambiato a mano, ordine e lotti in archivio: 0 chiavi di prezzo, nessun prezzo nel testo, al laboratorio manca solo il prezzo rispetto all'amministrazione, e cercando un prezzo in archivio o nello storico non trova niente).

Implementazione: `components/catalog-panel.tsx`, `lib/catalog-io.ts`, `lib/domain.ts`; regole e parser verificati con i test del progetto. L'API conserva autenticazione, controllo dell'origine, versione e ricevute permanenti. Il limite per una richiesta è 500 kB, quello dello stato 2 MB.

Su GitHub vengono versionati sorgenti, test e documentazione. File originali, listini aziendali, esportazioni e registrazioni operative rimangono nell'area riservata e non sono inclusi nel repository.
