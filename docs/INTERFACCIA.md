# Interfaccia — revisione del 7 novembre 2026

La revisione rende il gestionale più leggibile e vivace mantenendo le stesse operazioni.

- Testi più grandi, scuri e contrastati; unità e quantità ben distinte.
- Colori saturi per le azioni principali e gli stati; pulsanti con etichette esplicite.
- Descrizioni più brevi e coerenti con il contenuto: ordini in lavorazione, scadenze da controllare, storico attività.
- Passaggi tra viste e risposta dei pulsanti con animazioni brevi, senza movimenti continui.
- Le preferenze di movimento ridotto del dispositivo disattivano le animazioni.
- Menu compatto su tablet e telefono, con chiusura toccando fuori dal pannello o tramite Escape.
- I caratteri usano i font di sistema, senza caricamenti da servizi esterni.

Le regole di magazzino, produzione e ordini, l'archivio e gli accessi non cambiano.

Verifiche: controllo TypeScript superato; ispezione nel browser della panoramica, del magazzino e del modulo di entrata. Nessuno scorrimento orizzontale della pagina a 1.348 px; la tabella conserva il proprio scorrimento. Contrasto del testo bianco sui pulsanti teal superiore a 5:1. Le verifiche usano esclusivamente dati di collaudo nell'anteprima locale.

## Revisione del 13 novembre 2026

- Barra superiore con stato del salvataggio: «Salvataggio in corso…», «Salvato alle hh:mm», «Da verificare», «Non riuscito». «Salvato» compare solo dopo la conferma del server.
- Operazione incerta: riquadro con descrizione e ora, pulsanti «Verifica sul server», «Ripeti la stessa operazione» (stesso identificativo, nessun doppione) e «Scarta» con conferma. Il riquadro sopravvive a chiusura della scheda e del browser e compare in tutte le schede aperte.
- Dati aggiornati al ritorno sulla scheda e al ritorno della rete, senza cancellare i moduli aperti.
- Magazzino: operazioni di lotto Blocco, Sposta, Scarto, Consumo, Rettifica in righe compatte; «Registra reso»; export delle sole giacenze filtrate quando c'è una ricerca, con indicazione nel nome del file.
- Produzione: messaggi distinti per codice assente o articolo non finito; scelta del conteggio (manuale/fotocellule) solo se esiste un ponte; scarti e nota alla chiusura; stato del ponte («agganciato», ultimo contatto, dato non aggiornato oltre 90 s); riepilogo giornaliero per articolo e lotto con export CSV.
- Storico con ricerca e caricamento a pagine; ordini archiviati su richiesta; Configurazione con dispositivi del ponte e backup completo.
- Su telefono si nasconde l'indicatore «Archivio connesso» quando tutto è regolare, per non tagliare il titolo; resta visibile se offline.
- Regola tipografica verificata automaticamente in `tests/ui/smoke.mjs` su tutte le viste a 390, 820 e 1.440 px.

## Sistema visivo del 13 novembre 2026 (contratto di design)

**Soggetto e lavoro principale.** Stabilimento di prima colazione industriale: una sede, tre aree, una linea. Ufficio da computer, operatori in linea da tablet o telefono. La schermata deve dire che cosa richiede attenzione adesso e permettere di agire in due passaggi.

**Riferimenti studiati** (catalogo 21st.dev, usati come evidenza e non come modello): un guscio applicativo con menu laterale compatto, contatori e ricerca globale in testata; una tabella di magazzino con numeri allineati a destra, indicatori di scorta, stato con punto ed etichetta e riga dei totali. Scartati: grigi per gerarchia, schede tutte uguali, grafici decorativi.

**Colori** (solo per superfici, bordi, icone e stati; il testo resta `#000` su chiaro e bianco su scuro, sempre peso 400):

| Nome | Valore | Uso |
| --- | --- | --- |
| Inchiostro forno | `#10283C` | menu laterale, riquadro della linea di produzione |
| Grano | `#F5B82E` | marchio, indicatore della voce attiva, segnale «oggi» |
| Lievito (operativo) | `#00806F` | azione principale, focus dei campi |
| Tela / Carta | `#F3F5F4` / `#FFFFFF` | fondo / superfici |
| Filo | `#DCE3E0` | bordi e divisori |
| Stati | `#15935A` regolare, `#E2A000` attenzione, `#D63B3B` bloccato o scaduto, `#2F6FDB` in corso | punti, barre, bordi; mai unico veicolo dell'informazione |

**Testo.** Caratteri di sistema (Segoe UI Variable su Windows), nessun font esterno. Scala 13 / 14 / 15 / 17 / 20 / 26 px, contatore di linea 56–72 px. Numeri con cifre tabellari, codici con lo stesso carattere (niente monospazio). Niente maiuscolo spaziato sopra i titoli.

**Struttura.** Menu laterale scuro con gruppi «Lavoro» e «Registro» e contatori. Testata fissa con titolo della vista, ricerca globale (Ctrl K oppure /), stato del salvataggio e aggiornamento. Panoramica come coda di lavoro («Da fare adesso», con un'azione diretta per riga) accanto al riquadro della linea: è l'unico elemento forte della pagina. Tabelle dense (righe di 44–52 px), intestazioni chiare in minuscolo, quantità a destra. Moduli in un pannello laterale a destra su computer e a tutta pagina sul telefono, così il contesto resta visibile.

**Raggi e ombre.** 6 px controlli, 10 px pannelli, 14 px pannello laterale; ombre solo su pannelli sovrapposti (pannello laterale, ricerca, avvisi).

**Movimento.** Solo in risposta a un'azione (apertura del pannello, conferma); ridotto a zero con «riduci movimento».

## Magazzino, scheda prodotto e produzione del giorno (13/11/2026, sera)

- **Produzione del giorno** (Produzione, e dalla Panoramica toccando «Cartoni letti oggi»): giorno scelto con frecce o calendario; flusso cronologico delle lavorazioni con ora di avvio e di conferma, articolo, lotto, operatore e cartoni; lo stesso articolo prodotto più volte è numerato («2ª lavorazione di 2») e segnalato; totali per articolo (quante volte, cartoni, unità) e totale cartoni del giorno; in corso e scarti separati dai confermati. Stampa della scheda ed esportazione CSV. Il giorno è quello di avvio in Europe/Rome; oltre 30 giorni la scheda legge l’archivio.
- **Scheda di modifica del prodotto**: riepilogo dell’articolo con disponibilità e lotti; sezioni «Identificazione», «Unità e confezionamento», «Listini» con spiegazione a lato; tipologia a scelta rapida; campi bloccati indicati nell’etichetta e nell’avviso; scorta minima con unità esplicita; i prezzi dei listini sono in sola lettura con la data «aggiornato al» e cambiano solo con «Importa listino»; avviso «Modifiche non salvate».
- **Catalogo**: filtri per tipologia e «Solo sotto scorta»; esportazione dei soli risultati filtrati; nessuna colonna fissa sovrapposta: una sola colonna di prezzo, del listino scelto in «Prezzi del listino» (di base il predefinito), con «Non aggiornato» e «Listino vecchio»; sotto 1.280 px le righe diventano schede.
- **Importa listino da TeamSystem** (Magazzino → Prodotti, amministrazione): due schede, «Articoli e prezzi» e «Listino dei clienti»; conteggi che filtrano l’anteprima; sotto 760 px ogni riga dell’anteprima diventa una scheda con il nome della colonna sopra il valore. Dopo «Conferma» il catalogo mostra il riquadro chiuso «Da sistemare nel listino» (righe del file rimaste fuori, con il motivo) e la scheda dell’articolo il suo motivo. Prova a video: `tests/ui/listino.mjs` (1.440 e 390 × 844, testo nero o bianco a peso 400, niente scorrimento orizzontale).
- **Lotti**: filtri Tutti / Disponibili / In scadenza / Scaduti / Bloccati con conteggi, filtro per area, ordinamento per scadenza (il primo da usare in alto).
- **Allineamento**: `tests/ui/overlap.mjs` controlla tutte le viste e il pannello di modifica a 390, 820, 1.024, 1.280 e 1.440 px e segnala testi sovrapposti o tagliati (tenendo conto delle aree che scorrono). Esito finale: nessuna scritta sovrapposta o tagliata.

## Modalità prova, storico per data e menu a tendina (14/11/2026)

Richiesta di Teo: vedere come avverrebbero produzione e storico, consultare lo storico per data, menu laterale apribile e chiudibile per lavorare a schermo intero.

- **Modalità prova** (`lib/trial.ts`): archivio di esempio costruito con le operazioni vere (`applyAction`) e orari passati; in prova `act()` applica le regole nel browser e non chiama il server. Riconoscibile ovunque: fascia gialla a righe sotto la barra, bordo giallo della barra, cartellino «Prova», voce del menu evidenziata, nomi con «PROVA», autore «modalità prova». Contatore simulato: un cartone al secondo, una lettura (`production.count`) ogni 10 cartoni; fermandolo o aprendo la chiusura registra il resto.
- **Storico**: raggruppato per giorno di Roma (titoli fissi durante lo scorrimento), selettore del giorno con frecce, «Oggi», «Tutti i giorni», schede per tipo (pallino colorato per tipo: verde produzione, blu magazzino, ambra ordini, blu notte catalogo), ricerca. I filtri sono applicati dal server (`/api/workspace/history?from&to&group`), anche sullo storico archiviato.
- **Menu laterale**: pulsante in alto a sinistra su desktop; nascosto, il contenuto occupa tutta la larghezza; preferenza salvata nel browser. Su telefono resta il cassetto con ☰.
- Ritmo medio della lavorazione aperta (cartoni/ora) accanto alle unità registrate.
- Collegamenti nel testo (titoli dei giorni, codici del catalogo) con area di tocco di almeno 34 px (44 px su touch).
- Verifiche: `tests/ui/smoke.mjs` (nuovi passaggi: storico per giorno e tipo, menu ricordato dopo la ricarica, prova senza alcuna scrittura sul server, tipografia anche in prova), `tests/ui/overlap.mjs` senza sovrapposizioni.

## Etichetta, carico alla chiusura, correzioni, ordini (14/11/2026, sera)

- Anteprima dell'etichetta (`components/label-preview.tsx`): impaginazione dell'etichetta reale, carta bianca, testo nero 400 con la gerarchia data dalle dimensioni, codice a barre EAN-13/EAN-8 disegnato in SVG. È nella scheda prodotto (sola lettura e modifica), nell'avvio della lavorazione e sulla postazione.
- Avvio: riquadro con lotto, scadenza e cartone calcolati; «Lotto o scadenza diversi» chiuso di norma.
- Produzione del giorno: etichette «In magazzino: N», «Corretta N volte», righe delle correzioni con causale, pulsante «Correggi cartoni» per l'amministrazione; riquadro «Correzioni dei cartoni» con quando, lavorazione, prima → dopo, causale, responsabile, effetto sul magazzino.
- Configurazione → «Produzione ed etichette»: carico automatico, area di carico e produttore.
- Ordini (`components/orders-panel.tsx`): cinque riquadri di fase con conteggi; per ogni ordine i passaggi con pallini numerati, la tabella delle righe, documenti, «Prossimo passo» e un solo pulsante principale. Su telefono le azioni occupano tutta la larghezza.
- Nota tecnica: nelle finestre a scorrimento i blocchi con `overflow: hidden` hanno `flex: none`, altrimenti si schiacciano (trovato con il test dell'interfaccia: il riquadro del lotto era alto 2 px).

## Carichi (11/12/2026)

Contratto di design della schermata «Carichi» (`components/loads-panel.tsx`, logica in `lib/loads-view.ts`, stili fra «pezzo 9 inizio» e «pezzo 9 fine» in `app/globals.css`).

- Testo sempre nero #000 peso 400; bianco 400 solo nella testa scura del mezzo. Gerarchia solo con misura e posizione: cliente 17 px, «3 pedane» 24 px (20 px sul telefono), numeri del giorno come la produzione del giorno. Niente grassetti, grigi, gradienti, emoji.
- Banchina come unico blocco scuro: testa del mezzo con fondo `--ink-oven` (#10283c), filetto in alto 4 px `--wheat` (#f5b82e), nome, targa, chip ATP; cassone disegnato con «cabina» a sinistra e «porte» a destra, posti da 42 × 28 px col numero della fermata, posti liberi tratteggiati, pedane oltre i posti fuori dal cassone con il bordo `--stop`. I mezzi vanno a capo (flex, base 320 px; colonne «Da assegnare» e «Ritira il cliente» base 240 px): niente scorrimento orizzontale con tanti mezzi; sotto 1100 px una colonna.
- Stato della fermata sul bordo sinistro di 4 px e a parole nel chip: Da preparare (`--info`), Pronto (`--primary`), Da controllare (`--warn`), Bloccato (`--stop`), Partito (grigio, testo nero). Stato del documento di TeamSystem in un secondo chip a parole.
- Pedana disegnata uguale su schermo e carta (`PalletFigure`): piccola 54 × 40 nella fermata, grande 150 × 112 nei dettagli con «pedana 2 di 3»; le parole «2 intere + 1 da 42» sono quelle della scheda di carico.
- Un solo pulsante principale per fermata (Conferma il carico → Passa a TeamSystem → Registra la partenza → EPAL rese); il resto nel menu «Altro». Frecce «Consegna prima / dopo» da 36 px, 44 px al tocco; dopo lo spostamento il cursore resta sulla freccia.
- Bozza e salvataggio unico: barra in basso, fissa mentre si scorre, con «Annulla le modifiche» e «Salva il piano» (un solo `load.plan`); con il conflitto la frase in ambra e «Ricarica il piano». Le stampe sono spente finché la bozza non è salvata. Il messaggio a comparsa sale sopra la barra.
- Movimento: solo 150 ms sulla fermata spostata; nulla con prefers-reduced-motion.
- Menu «Stampa il carico» e «Altro» non tagliati dai riquadri (i riquadri della banchina e della testata non nascondono ciò che esce).
- Nessun aggiornamento periodico: la schermata cambia con la rilettura che la pagina fa già.
