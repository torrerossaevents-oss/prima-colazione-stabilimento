# Requisiti di Prima Colazione · Stabilimento

Riferimenti funzionali: progetto conta-cartoni Rev. 02 del 6 novembre 2026 e proposta operativa dello stesso giorno. Questo documento conserva le regole necessarie allo sviluppo senza riprodurre informazioni commerciali riservate.

## Obiettivo e perimetro

Un solo spazio operativo collega catalogo, materie prime, produzione, prodotti finiti, scadenze, ordini, preparazione e partenza. Il primo perimetro previsto è una sede, fino a tre aree interne e un catalogo nell'ordine di 350 articoli. L'estensione a più persone con ruoli distinti richiede una gestione di accessi dedicata; non è sostituita dal semplice campo operatore.

L'avvio deve usare un inventario reale e un catalogo verificato. I documenti di progetto non forniscono i 350 articoli, i saldi iniziali, i clienti o i nomi delle aree. Nessuno di questi dati va inventato.

Il pilota implementato prevede una linea e accesso del solo proprietario. Lo stato operativo ha un limite di 2 MB; le ricevute delle richieste sono conservate separatamente in modo permanente. L'estensione dell'archivio e dei ruoli va progettata prima di superare questi limiti.

## Magazzino

Ogni articolo ha codice univoco, descrizione, tipo, unità di misura e confezionamento. Le soglie minime sono definite dall'azienda. Ogni lotto conserva articolo, codice lotto, scadenza e area.

Dal 9 novembre 2026 il catalogo prevede anche categoria commerciale e listini (dal 14/12/2026 otto listini numerati come in TeamSystem, vedi `CATALOGO.md`), con importazione Excel/CSV, esportazione Excel, inserimento e modifica manuali. La ricerca progressiva include codice, descrizione e lotti associati. Vedere `CATALOGO.md` per formato e regole: importare prodotti non crea quantità a magazzino.

**Disponibile = presente − bloccato − prenotato.** La disponibilità vendibile esclude inoltre i lotti scaduti. I cartoni sono convertiti nell'unità del prodotto con il confezionamento dichiarato; non sommare unità diverse come se fossero omogenee.

| Passaggio | Effetto previsto |
| --- | --- |
| Ricezione o inventario iniziale | Aumenta il fisico della quantità effettivamente contata |
| Prenotazione di un ordine | Riduce il disponibile, non il fisico |
| Preparazione (pronto con le quantità di ogni uscita, dal 02/12/2026) | Mantiene il fisico e l'impegno; la partenza scarica solo quello che è pronto |
| Piano di carico (dal 11/12/2026) | Nessun effetto sul fisico: giorno, mezzo e fermata dell'ordine |
| Partenza con il documento emesso in TeamSystem (tipo, numero e data, doppioni bloccati) | Riduce il fisico e chiude l'impegno della quantità partita, solo dopo l'emissione; pedane, EPAL e mezzo una volta per documento |
| Lotto preso diverso | Prima della partenza cambia il pronto e le prenotazioni, non il fisico; dopo la partenza corregge giacenze e documento con due movimenti. Dal 14/12/2026 sempre e solo l'amministrazione, anche dalla conferma del carico (`tests/permissions-flusso.test.ts`). Dopo la conferma del carico si cambia solo rifacendo la conferma; dopo la partenza le pedane confermate seguono il lotto e resta la voce «Lotto partito diverso…» per TeamSystem (`tests/pallets-follow-lot.test.ts`) |
| EPAL a rendere | Saldo per cliente aggiornato alla partenza, alle rese e con le rettifiche motivate |
| Partenza parziale | Conserva il residuo da consegnare |
| Annullamento del residuo | Libera soltanto la quantità non partita |
| Associazione della fattura successiva | Collega il documento, senza nuovo scarico |
| Trasferimento fra aree | Mantiene il totale dello stabilimento; la merce prenotata porta con sé la prenotazione (dal 06/12/2026, mai quella di un ordine pronto) |
| Blocco | Rende indisponibile una quantità; se era prenotata torna «da produrre» negli ordini non pronti (D2b, Teo 02/12/2026), con un ordine pronto è rifiutato |
| Rettifica | Varia il fisico con motivo, responsabile e traccia storica |

La merce preparata ma non partita è ancora fisicamente presente. Una fattura arrivata prima della merce non genera una ricezione. Il riferimento documento non equivale all'emissione o alla conservazione fiscale del documento.

Il processo completo prevede anche differenze fra DDT e quantità effettiva, resi bloccati in attesa di controllo, scarti e consumi interni motivati. Dal 13 novembre 2026 sono implementati come operazioni distinte: **reso** (entra come merce bloccata, con motivo e riferimento), **scarto** (dalla merce libera o da quella bloccata, con motivo e responsabile), **consumo interno** (solo merce libera non scaduta) e **motivo obbligatorio** per una partenza inferiore al residuo. Ogni variazione del fisico è registrata come movimento esplicito nell'evento di storico: la somma dei movimenti coincide con la giacenza (verificato nei test).

## Produzione

Il percorso concordato è **identifica articolo → conferma → avvia → conta → chiudi e salva → scegli come ripartire**.

Prima dell'avvio si legge il codice esatto dell'articolo. Un codice sconosciuto o ambiguo non abilita la lavorazione. Si registra una sola sessione attiva per linea, con identificativo, operatore, lotto, scadenza, data/ora e confezionamento conservato nello storico.

Il giorno di produzione deriva dall'avvio nel fuso `Europe/Rome`; una chiusura dopo mezzanotte non sposta retroattivamente la lavorazione al giorno successivo.

Il conteggio è manuale oppure, se è registrato un ponte, «da fotocellule» (scelto all'avvio). Una lavorazione da fotocellule non accetta conteggi manuali e si chiude con il pulsante sulla linea; la chiusura manuale richiede un motivo e resta segnalata. La chiusura conserva cartoni letti ed eventuali scarti e termina la sessione; la lavorazione successiva parte da zero. Il comando non cancella lo storico e non comanda motore o sicurezze della macchina.

Il prodotto successivo richiede una nuova identificazione. Anche riutilizzare lo stesso articolo richiede un nuovo avvio esplicito. Un salvataggio incerto o fallito non deve mostrare una conferma falsa o permettere di perdere la sessione.

Il conteggio è distinto dalla quantità buona. Regola concordata il 14/11/2026: quantità buona = cartoni letti − scarti, caricata alla chiusura nel lotto della lavorazione (lotto = data di produzione AAMMGG, scadenza = produzione + durata del prodotto) con un movimento esplicito. Le correzioni successive sono dell'amministrazione, con causale e responsabile. Il conteggio delle fotocellule va comunque collaudato sulla linea (`COLLAUDO.md`).

## Ordini e controlli

Un ordine collega destinazione, data e righe riferite a lotti disponibili. Le quantità prenotate non possono superare il disponibile. Dal 06/12/2026 (passo 2, decisioni di Teo del 02/12/2026) un ordine oltre il disponibile si salva: la parte che manca resta «da produrre», senza lotto e non prenotata, con la scelta obbligatoria «Parte subito quello che c'è» o «Aspetta tutto» (03/12/2026). La merce valida che entra va da sola agli ordini in attesa, prima quelli con la data consigliata più vicina; la merce prenotata che si blocca, si rettifica, si scarta, si consuma o si corregge in meno torna «da produrre», mai negli ordini pronti; quella che si sposta fra aree porta con sé la prenotazione. La preparazione e la consegna sono passaggi diversi. Il residuo resta visibile in caso di partenza parziale.

Riporto al prossimo ordine (PR F, decisioni di Teo del 14/12/2026): quando arriva l'ordine l'amministrazione può togliere la parte «da produrre» (mai una riga con lotto, mai dopo il pronto, il passaggio a TeamSystem o una partenza) e metterla da parte per il cliente dell'anagrafica; finché aspetta non è domanda alla produzione (in «Ordini e disponibilità» si vede solo come «in attesa del prossimo ordine», e la frase che lo spiega compare solo se c'è un riporto in attesa; prove in `tests/order-demand-carry.test.ts`) e non sta sul documento. Entra da sola nel prossimo ordine del cliente, che deve dire cosa fare di ogni riporto in attesa (prendere, lasciare, annullare con motivo), con il prezzo e gli sconti di listino dell'ordine di origine; se quell'ordine si annulla, i riporti non partiti tornano in attesa; lo stesso con «il cliente non vuole il resto» e con «Non parte più», e un riporto che esce di nuovo non resta contato anche nell'ordine (`tests/carry-correzioni.test.ts`). Il richiamo del lotto e la ricerca per articolo dicono, sull'uscita, quanto viene da quale riporto e da quale ordine, anche con gli ordini archiviati (`tests/carry-origin.test.ts`, `tests/trace-api.test.ts`). Interruttore `carryEnabled`, spento di base. Prove: `tests/carryover.test.ts`.

Le modifiche contemporanee devono produrre un conflitto comprensibile, non una sovrascrittura silenziosa. Un reinvio con lo stesso identificativo non deve ripetere un movimento già registrato.

## Esclusioni attuali

Nessuna emissione di fatture, contabilità, marginalità o gestione eventi. Con TeamSystem nessuna connessione automatica: il programma è TeamSystem Azienda Cloud; il gestionale prepara i dati da copiare e un file da importare a mano (BOLSEQ di DDT o fattura accompagnatoria senza numero e con «movimenta magazzino = no», spento finché non è provato su una copia; CSV generico); il numero lo dà solo TeamSystem e si scrive a mano nel gestionale (docs/CARICHI.md, «File per TeamSystem»). Nessuna connessione operativa a etichettatrice o ricette. Nessun funzionamento offline del conteggio industriale garantito dall'app web: il ponte locale persistente è un componente distinto ancora da integrare e collaudare.
