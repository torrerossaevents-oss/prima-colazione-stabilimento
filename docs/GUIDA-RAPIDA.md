# Guida rapida

## Il gestionale, ogni giorno

1. **Magazzino → Prodotti**: cerca per codice, descrizione o lotto mentre scrivi. «Nuovo prodotto» o «Modifica» dalla scheda. Importa Excel/CSV con anteprima; esporta tutto o solo i risultati filtrati. Importare prodotti non crea giacenze.
2. **Magazzino → Giacenze e lotti**: la vista **Per prodotto** mostra un totale per articolo; un clic apre i suoi lotti in ordine di scadenza, con quello che esce per primo in evidenza. La vista **Per lotto** serve per le operazioni sul singolo lotto. «Registra entrata» solo per la merce arrivata davvero (lotto, scadenza, ubicazione). Su ogni lotto: Blocco, Sposta, Scarto, Consumo, Rettifica. «Registra reso» mette la merce bloccata finché non la controlli.
   **Inventario iniziale da Excel** (solo amministrazione): in Giacenze e lotti, «Inventario da Excel» → «Scarica il modello Excel» → compila una riga per articolo, lotto e area con la merce contata davvero (Scadenza gg/mm/aaaa, Quantità nell'unità dell'articolo: CRT, PZ, KG, Area vuota = area di produzione; Note facoltative, al massimo 300 caratteri per riga e 20.000 in tutto il file) → scegli il file → controlla l'anteprima riga per riga e i totali per articolo. Con un errore non si carica niente: correggi il file e ricaricalo. Un lotto già presente nel gestionale (per esempio la produzione già contata dalle fotocellule) o già in un inventario precedente non si carica, salvo «Carica comunque». Il lotto della lavorazione aperta non si carica mai: chiudi prima la lavorazione. La merce già scaduta non si carica, nemmeno con «Carica comunque» (decisione di Teo del 01/12/2026). Scrivi il responsabile, spunta «Ho contato i cartoni reali» e conferma: un solo evento nello storico, su più righe «continua» se è lungo, con tutte le righe e le note. Lo stesso file non si carica due volte. Da fare a linea ferma e senza spedizioni in corso.
3. **Ordini**: nel «Nuovo ordine» scegli **prodotto e quantità**: il gestionale assegna da solo i lotti che **scadono prima** (anche più di uno) e te li mostra prima della conferma. In alto le fasi con i numeri (Da preparare, Pronti alla partenza, Consegne parziali, Completati); clic su una fase per vedere solo quegli ordini. Ogni ordine mostra i passaggi (Prenotato → Pronto → Partito → Documento), le righe con richiesto, partito e da consegnare, e il **prossimo passo** con il pulsante giusto: «Segna pronto» con le quantità vere → «Registra partenza» con il documento (FT o DDT) → eventuale «Annulla il residuo» → «Collega documento» per la fattura (nessun nuovo scarico). Le consegne in più volte sono **uscite** numerate: vedi sotto. In rosso le consegne in ritardo.
   - **Foglio di preparazione** (stampa, solo lettura): su ogni ordine aperto «Foglio di preparazione» stampa due copie A4, **COPIA CELLA** per il magazziniere e **COPIA UFFICIO**. Le righe vanno per codice articolo e, per ogni articolo, dal lotto che scade prima; l'area è scritta su ogni riga da preparare. Ogni riga: codice, lotto, quantità e **SCADE IL** (la scadenza da cercare: la prima riga di ogni articolo con una scadenza valida dice «SCADE PRIMA»), con il titolo grande dell'etichetta del cartone, caselle PRESO e CONTROLLO e lo spazio per «trovati ___». Un lotto scaduto dopo l'ordine dice «LOTTO SCADUTO: NON PREPARARE, AVVISA L'UFFICIO» e non entra nei totali: in testa «N righe da preparare» e, a parte, i cartoni dei lotti scaduti. In alto, in grande, «CONSEGNIAMO NOI» con l'indirizzo oppure «RITIRA IL CLIENTE», poi la «Data consigliata» dell'ordine oppure «Senza data» (il giorno vero lo sceglie il magazziniere), e la frase «se la scadenza sul cartone è diversa, conta il lotto: avvisa l'ufficio». Nell'ultima pagina il controllo finale con le firme. La copia dell'ufficio elenca anche i lotti dello stesso articolo che scadono prima ma non sono sul foglio, con le quantità per motivo (liberi, prenotati da un altro ordine, bloccati, scaduti). «Stampa cartello ordine» stampa a parte il cartello A4 orizzontale da appendere alla pedana; «Stampa fogli di oggi, domani e senza data», sopra l'elenco, stampa i fogli degli ordini da preparare con data consigliata fino a domani e di quelli senza data, e chiede prima di ristampare quelli già mandati in stampa (il promemoria «mandato in stampa il …» vale solo in questo browser). «Segna pronto» va premuto con il foglio firmato e le differenze decise. Nella «Registra la partenza» si scrivono le quantità della fattura o del DDT: sono già quelle del pronto.
   - **Uscite parziali** (metodo approvato da Teo il 02/12/2026). Ogni uscita ha il suo foglio, il suo pronto, il suo documento e la sua partenza:
     1. Stampa il «Foglio di preparazione»: in alto dice **USCITA n** (dalla seconda anche «RESIDUO – già partiti …» con le uscite precedenti).
     2. Il magazziniere prepara la pedana e firma il foglio; le differenze si scrivono sul foglio.
     3. «Segna pronto»: controlla che il foglio dica la stessa USCITA n, poi «Tutto come da foglio» oppure «Ci sono differenze» con le quantità vere e, su ogni riga ridotta, il motivo (mancano in cella, non sta sul mezzo, il cliente ne vuole meno adesso, altro). Il magazzino non cambia.
     4. «Registra partenza» quando la merce è uscita davvero, con il numero del documento: scarica il magazzino, solo quello che era pronto. Se parte meno del pronto serve il motivo.
     5. Se resta un residuo, l'ordine va in «Consegne parziali»: si ricomincia dal punto 1 con l'uscita successiva. Dal residuo non si parte senza un nuovo pronto.
     - Se il pronto ha meno del foglio (non sta sul mezzo, il cliente ne vuole meno), i cartoni in più si tolgono dalla pedana prima di confermare.
     - Se il cliente non vuole il resto: prima Registra partenza di quello che parte, poi Annulla il residuo.
     - Mai un ordine nuovo mentre il residuo è aperto. Fino al passo 2, se in cella mancano davvero: Annulla il residuo (con il motivo), rettifica del lotto, poi, quando la merce c'è, un ordine nuovo con tutto il resto.
     - «Annulla pronto» (con il motivo) riporta l'ordine da preparare: la pedana torna in cella, il foglio della stessa uscita resta valido. «Annulla tutto» su un ordine pronto libera anche la parte pronta.
     - **Correzione** (registrati meno cartoni di quelli partiti davvero): si fa subito, lo stesso giorno, perché intanto l'ordine risulta «Pronto alla partenza» per merce già uscita. «Segna pronto» dei cartoni che mancano, con il motivo «Correzione di una partenza già registrata» sulle altre righe (non c'è pedana: niente «Togli dalla pedana»); poi «Registra partenza» con lo stesso numero del documento, confermando «è una correzione dell'uscita k»: resta l'uscita k.
     - Se nell'ultima uscita il cliente ne voleva meno, il residuo compare come «Residuo: senti il cliente» e non entra nella stampa dei fogli di oggi e domani.
   **Clienti** (menu laterale, sotto Ordini; da confermare da Teo): anagrafica con codice di TeamSystem (il numero prima della barra), partita IVA e codice fiscale controllati, sede legale, consegna abituale facoltativa («noi» o «ritira») e indirizzi di consegna. «Da completare» se manca P.IVA, codice fiscale, sede legale o, con consegna abituale «noi», un indirizzo (il modo di consegna abituale non conta: Teo, «No, toglila»). Solo l'amministrazione aggiunge, modifica o disattiva. Import da CSV (punto e virgola) o Excel in Configurazione → «Importa clienti», con anteprima: nuovi, aggiornati per codice, già uguali ed errori; con un errore non si importa niente, e l'import non cancella mai nessun cliente. Dettagli e colonne in `CLIENTI.md`.
   **Consegna o ritiro** (nel «Nuovo ordine», da confermare da Teo): scegli il cliente dall'elenco a tendina scrivendo una parte del codice, del nome o del comune (frecce e Invio, o tocco); se non c'è, l'ultima voce «Cliente non in elenco: aggiungilo» apre la scheda «Nuovo cliente» (codice e ragione sociale bastano) e lo lascia già scelto; oppure «scrivilo a mano»; poi, scelto il cliente, **ogni volta** «Ritira il cliente (a suo carico)» o «La consegniamo noi» («Cambia cliente» toglie anche questa scelta e l'indirizzo). Nessuno dei due parte scelto: senza la scelta l'ordine non si registra. Con «La consegniamo noi» scegli l'indirizzo del cliente o scrivilo a mano. Sulla scheda dell'ordine compaiono consegna o ritiro e l'indirizzo. La **data consigliata** è facoltativa (il giorno vero lo decide il magazziniere): se la metti, i lotti proposti scadono quel giorno o dopo.
4. **Produzione**: «Nuova lavorazione» → leggi il codice articolo o l'EAN dell'etichetta (o digitalo) → controlla articolo, confezionamento e anteprima dell'etichetta → scrivi l'operatore → «Conferma e avvia». **Lotto** (data di produzione AAMMGG, es. 261002) e **scadenza** (produzione + durata del prodotto, di norma 12 mesi) si calcolano da soli; si cambiano solo se l'etichetta è diversa. Aggiungi i cartoni contati, poi «Chiudi / salva lavorazione» (eventuali scarti con nota): **i cartoni buoni entrano subito in magazzino** nel lotto della lavorazione, nell'area di carico scelta in Configurazione (finché l'area non è scelta il carico non avviene e la pagina Produzione lo segnala). Lo stesso succede quando sul contapezzi premono il pulsante di fine lavorazione. Se il ponte è fermo e si chiude a mano una lavorazione da fotocellule, si indicano i cartoni contati a mano.
   - **Ordini e disponibilità** (pagina Produzione, sotto Postazione ed Etichetta, prima di «Produzione del giorno»): per ogni articolo quanto è prenotato dagli ordini aperti, per data consigliata (oggi e già passata, domani, fra 2 e 7 giorni, oltre, senza data), accanto a presenti e disponibili; un clic sull'articolo mostra gli ordini e i lotti, «Apri negli ordini» porta all'ordine. «Disponibili» è la merce ancora libera: non va tolta dai prenotati. Per ora un ordine con più merce del disponibile resta rifiutato (il «da produrre» arriverà con il passo 2).
   - In **Magazzino → Per prodotto** i numeri dell'articolo cambiano solo con l'area: filtro di stato e ricerca scelgono quali lotti vedere («Lotti: N di M»).
   - **Correggere i cartoni** (solo amministrazione): in «Produzione del giorno» → «Correggi cartoni» → numero da aggiungere o togliere (es. −3), responsabile e **causale obbligatoria**. Il magazzino del lotto segue la correzione. Tutte le correzioni sono nel riquadro «Correzioni dei cartoni» e nello storico (scheda «Correzioni»).
   - **Etichetta**: nella scheda prodotto → «Modifica prodotto» → sezione «Etichetta del cartone» (EAN, pezzi, peso, durata, testi). Il produttore comune è in Configurazione → «Produzione ed etichette», insieme all'area di carico e al carico automatico.
5. **Storico attività**: le operazioni sono raggruppate per giorno, dalla più recente. Scegli un giorno con il calendario o con le frecce (◀ ▶), oppure «Oggi» o «Tutti i giorni»; filtra per tipo (Produzione, Magazzino, Ordini, Catalogo) e cerca un codice, un lotto o un cliente. Clic sul titolo di un giorno per vedere solo quel giorno.
6. **Configurazione**: backup completo, dispositivi del conta-cartoni, pacchetto per il PC di linea, modalità prova.

### App Linea sull'iPad

Sull'iPad della linea: Safari → indirizzo del gestionale + `/linea` → Condividi → **Aggiungi alla schermata Home**. Dall'icona **Linea** si sceglie l'etichetta dalle cartelle, dal file .nlbl o scrivendo il codice o l'EAN (niente fotocamera dal 28/11/2026), l'app riconosce l'articolo e calcola lotto e scadenza, poi «Avvia produzione», si contano i cartoni con i pulsanti grandi e si chiude caricando il magazzino. Dettagli in `APP-LINEA-IPAD.md`.

### Menu laterale

**«Pagina non aggiornata: ricarica (F5)»**: è uscita una versione nuova del gestionale mentre la pagina era aperta. Finché non la ricarichi (F5 o «Ricarica la pagina») non si salva niente; la modalità prova continua a funzionare. Dopo ogni pubblicazione ricarica subito tutte le pagine aperte (PC ufficio, iPad linea, telefoni).

Il pulsante in alto a sinistra (accanto a «Stabilimento») nasconde o mostra il menu: con il menu nascosto le schermate usano tutta la larghezza. La scelta resta salvata su quel computer. Si apre anche dalla ricerca (Ctrl K → «menu laterale»). Sul telefono il menu si apre con ☰.

### Modalità prova

Serve per vedere come funzionano produzione e storico senza toccare i dati veri. Si attiva dal menu laterale («Modalità prova»), da Configurazione o dalla ricerca (Ctrl K).

- Genera una settimana di esempio: articoli con «PROVA» nel nome, lavorazioni (anche lo stesso prodotto più volte nello stesso giorno), scarti, carichi a magazzino, consumi, ordini e una lavorazione aperta oggi.
- In **Produzione** premi «Avvia contatore simulato»: aggiunge un cartone al secondo, come farebbero le fotocellule, e registra una lettura ogni 10 cartoni. «Chiudi / salva lavorazione» salva la lavorazione e non carica il magazzino, come nel gestionale vero.
- In **Storico attività** e in «Produzione del giorno» trovi tutto, giorno per giorno.
- Le regole sono le stesse del gestionale vero (stessi controlli, stessi messaggi), ma **nulla viene inviato all'archivio**: i dati restano solo in quel browser. La fascia gialla a righe e il cartellino «Prova» ricordano sempre che sei in prova.
- «Ricomincia» rigenera i dati di esempio; «Esci dalla prova» torna all'archivio vero. Una prova lasciata aperta il giorno prima viene rigenerata con le date di oggi.
- In prova dispositivi e backup non sono mostrati: restano quelli dell'archivio vero.

### In alto a destra

- «Salvato alle …»: il server ha confermato.
- «Da verificare»: la risposta non è arrivata. Premi «Verifica sul server»: se era già salvata non devi ripetere nulla. Altrimenti «Ripeti la stessa operazione» (non crea doppioni) o «Scarta».
- «Non riuscito»: il server ha rifiutato; il messaggio dice perché e i dati del modulo restano.

### Una volta a settimana

Configurazione → **Scarica backup completo** e conservalo in un posto riservato. Procedura completa: `BACKUP-RIPRISTINO.md`.

## Il ponte sul PC di linea

Dal 20/11/2026 il ponte è collegato al LOGO! dell'impianto e al gestionale; il collaudo è in corso. Per provarlo senza hardware:

1. Installa Node.js 22.13 o successivo sul PC.
2. Configurazione → scarica il pacchetto, estrailo in una cartella (anche con spazi nel nome).
3. Doppio clic su `bridge\AVVIA-SERVIZIO-SIMULAZIONE.cmd`: vedrai due lavorazioni simulate e il conteggio dei cartoni. Niente viene inviato al gestionale.

Per il collegamento vero, insieme al tecnico (dettagli in `bridge/README.md`, sezione «Messa in servizio»):

1. Gestionale → Configurazione → Dispositivi → «Crea credenziale». Il token si vede **una sola volta**: copialo in `bridge\token.local.json` sul PC di linea. Non mandarlo per chat o e-mail e non includere quel file in copie o zip.
2. Copia `bridge\ponte.config.24ce.json` in `bridge\ponte.local.json` e compila **con il tecnico** IP, porta Modbus, registri e tempi del LOGO! (`docs/PROGRAMMA-LOGO-24CE.md`). Il servizio non parte se manca un dato.
3. Prova a linea ferma con `bridge\STATO-PONTE.cmd`, poi `bridge\AVVIA-SERVIZIO-IMPIANTO.cmd`.
4. In Produzione avvia una lavorazione scegliendo «Fotocellule»: avvia la linea solo quando compare «ponte agganciato a questa lavorazione».
5. Collaudo: almeno 100 cartoni contati anche a mano, formati e velocità diversi, sosta, arretramento, riavvio di PLC e PC. Registra l'esito in `COLLAUDO.md`.

Il pulsante di chiusura non ferma la macchina e il conteggio non sostituisce le sicurezze della linea.
