# Listino: da TeamSystem al gestionale

Decisione di Teo del 14/12/2026: prodotti, prezzi e scheda dell'articolo si prendono da TeamSystem e si copiano nel listino del gestionale. TeamSystem resta il padrone dei prezzi e degli sconti: il gestionale li legge, non li manda indietro (l'interruttore «Prezzo a TeamSystem» è spento). Le regole del programma sono in `docs/CATALOGO.md` («Listini» e «Importa listino da TeamSystem»); qui c'è la procedura per chi lo fa.

## Chi e quando

- **Chi:** l'amministrazione. «Importa listino» lo vede solo il profilo amministrazione; il laboratorio non riceve nessun prezzo, nemmeno dall'API (`stripPrices`, prova `tests/price-privacy.test.ts`).
- **Quando:** ogni volta che in TeamSystem cambiano i prezzi, e comunque una volta al mese. Dopo 30 giorni la scheda dell'articolo dice «Listino vecchio di N giorni: importalo di nuovo» (`PRICE_LIST_OLD_DAYS`, `lib/listino-import.ts`).
- **La prima importazione del file vero** si fa solo con l'OK di Teo.

## 1. Esportare da TeamSystem (sola lettura)

In TeamSystem si legge e basta. Le griglie si chiamano «PER GESTIONALE»: una in MAGA (anagrafica degli articoli) e una in CLI (clienti). Sono di tipo Utente.

1. Apri la griglia «PER GESTIONALE» in MAGA.
2. Premi «Export griglia», scegli «sul PC», scrivi il nome (per esempio `ARTICOLI-2026-12-14`) e scegli la cartella `listino\dati-veri\` del PC dell'ufficio.
3. Premi Conferma **nella finestra della griglia**. Se non succede niente, il percorso è sbagliato: scegli di nuovo la cartella e premi ancora Conferma.
4. Per i clienti fai lo stesso con la griglia «PER GESTIONALE» in CLI.

Regole fisse:
- Nella scheda di un articolo o di un cliente di TeamSystem non si preme mai Conferma: si preme solo nella finestra della griglia.
- **Mai IMPASCII per gli articoli.** IMPASCII scrive dentro TeamSystem: il listino va solo da TeamSystem al gestionale, mai al contrario.
- **ESTASCII:** se un giorno si usa al posto della griglia, si lancia sempre su tutti i dati e **mai con il tipo «N»**. Non so cosa segni quel tipo dentro TeamSystem: prima di usarlo si chiede all'assistenza.

## 2. Dove resta il file

- Il file resta solo nella cartella `listino\dati-veri\` del PC dell'ufficio, fuori dal repository.
- Sono dati veri di clienti e prezzi: mai su GitHub, mai nel cloud, mai nelle prove, mai per email o in chat. Nelle prove si usano solo file inventati con «PROVA» nel nome (`tests/fixtures/listino-PROVA.csv`, `listino-PROVA.xlsx`, `clienti-PROVA.gam`).

## 3. Importare nel gestionale, con l'anteprima

Magazzino › Prodotti › «Importa listino».

1. Scegli il file degli articoli (Excel `.xlsx` o CSV). Le colonne si riconoscono dal nome; se una è sbagliata la correggi in «Colonne del file». La scelta resta salvata per la volta dopo (prova «il file inventato con la forma di TeamSystem» in `tests/listino-import.test.ts`).
2. Guarda l'anteprima: nuovi, cambiati, uguali, da controllare, da sistemare, nel catalogo ma non nel file. **Finché non premi «Conferma» non si salva niente** (caso 33, stessa prova).
3. Controlla a occhio tre o quattro prezzi dell'anteprima con quelli di TeamSystem.
4. Righe «da sistemare»: unità di misura diversa da quella dell'articolo, codice mancante o doppio, prezzo che non si legge. Quel prezzo non entra; le altre righe sì. Dopo «Conferma» le righe rimaste fuori restano nel riquadro «Da sistemare nel listino», in cima al catalogo, fino all'importazione dopo (prova «le righe da sistemare restano nel catalogo»).
5. Se cambia più del 30% delle righe, o un prezzo si muove più del 20%, il gestionale chiede una seconda conferma (prova «seconda conferma»). Fermati e controlla: di solito è una colonna presa male.
6. Gli articoli nuovi si creano solo se metti la spunta.
7. Premi «Conferma». Gli articoli importati prendono la data «aggiornato al»; un articolo che non era nel file mostra «Prezzo non aggiornato».

Poi il file dei clienti, nella stessa finestra, «Listino dei clienti» (file `.gam` di TeamSystem, oppure CSV o Excel). Cambia solo listino e sconti dei clienti già in anagrafica. Il listino viene da «Listino articolo» (il nome diventa un numero con i «Nomi dei listini» scritti nella finestra) e, se manca, da «Listino generale». Un listino 1, un listino che non esiste o uno sconto fuori da 0-100 vengono segnalati da controllare (prova «listino dei clienti dal .gam»). Gli sconti del cliente si copiano solo per vederli: li applica TeamSystem.

## 4. Cosa succede ai prezzi negli ordini

- L'ordine congela il prezzo quando nasce: una nuova importazione non cambia gli ordini già fatti (caso 31, `tests/listino.test.ts`).
- Gli importi a video sono solo per l'amministrazione, con la scritta «prezzo di listino del gestionale, sconti del cliente esclusi». Il foglio di carico non ha prezzi (`tests/ui/foglio-stampa.mjs`).
- Un riporto tiene il prezzo dell'ordine di origine. Nella finestra TeamSystem c'è una nota interna, mai sul documento: «… prezzo di origine …; verifica lo sconto del cliente in TeamSystem.» (`tests/ts-price.test.ts`).

## 5. Listino vecchio e prezzo verso TeamSystem

L'interruttore «Prezzo a TeamSystem» (Configurazione › Carichi e documenti) è **spento**. Spento, nel file per TeamSystem il prezzo è 0 e TeamSystem mette il suo listino: è il comportamento di oggi.

Se un giorno si accende (solo dopo il Test con Teo): un prezzo di un listino con più di 30 giorni rispetto al giorno del documento va nel file come 0, con l'avviso «Nel file c'è 0: TeamSystem mette il prezzo del suo listino. Controllalo.». Vale anche per una riga riportata: 0 nel file, e l'avviso ricorda il prezzo di allora da rimettere a mano se serve (decisione del capo-squadra del 15/12/2026, domanda per il Test con Teo; prova «acceso, listino più vecchio di 30 giorni» in `tests/ts-price.test.ts` e in `tests/ordseq-server.test.ts`). Il prezzo scritto a mano su un ordine va sempre.

## Da chiedere a Teo al Test

- Unità di misura di TeamSystem «cn», «CA», «po», «hg»: cosa sono? Il gestionale non le indovina (prova «UM vere di TeamSystem»).
- Quale listino usa TeamSystem per un cliente senza listino. Oggi il gestionale usa il predefinito delle impostazioni (5 di base).
- Un cliente con «Listino articolo» e «Listino generale» diversi: quale vale davvero in fattura.
- Il prezzo verso TeamSystem si accende solo dopo il Test con tre casi: prezzo di listino, cliente con sconto, riga riportata.
