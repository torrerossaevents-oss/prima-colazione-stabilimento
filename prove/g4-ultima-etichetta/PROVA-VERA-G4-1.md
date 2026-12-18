# Prova vera G4-1 contro la simulazione (18/12/2026)

La prova l'ha fatta il reparto il 18/12/2026 alle 16:00, a linea ferma, con etichette di prova. Gli esiti li ha riferiti l'ufficio. È la prima parte di P-0: dal PC nessun comando di pausa o ripresa (l'etichetta di prova invece è partita dal PC, dalla coda di Windows).

Due avvertenze valgono per tutta la sezione:

- La pausa è stata data con il tasto PAUSE della Zebra, non con `~PP`. Ogni «conferma» qui sotto vale per il tasto PAUSE. Che `~PP` porti la Zebra nello stesso stato si vedrà solo nella seconda parte della prova (N12).
- È stata una prova sola. L'etichetta caduta dal tampone è stata vista in questa sola prova. Per questo la consideriamo un indizio contro il modello, non ancora una smentita.

I nomi Q1-Q5 non sono scritti in questo rapporto. Li abbiamo collegati ai punti N in base al contenuto. Q2 non è riportato.

Le righe V*, P*, N* e i casi citati sono quelli di `RAPPORTO.md` e `CASI-DIFFICILI.md` di questa cartella, generati da `npm run sim:ultima-etichetta` con il modello della v1. Questo file è scritto a mano e non viene rigenerato.

## Ipotesi e risultato

| Punto | Valori nella simulazione | Cosa si è visto | Esito |
|---|---|---|---|
| N1 ristampa in pausa | bloccata / eseguita | Q1: in pausa la Zebra non stampa niente, nemmeno se l'applicatore la chiede | conferma «bloccata» |
| N2 ristampa ricordata alla ripresa | no / sì | Q4: alla ripresa esce una sola etichetta, quella nuova, non la vecchia | conferma «no» |
| N3 applicatore | su-richiesta / pre-stampa | dopo ogni etichetta applicata ne stampa subito una nuova sul tampone: con 1 cartone escono 2 etichette | conferma «pre-stampa», che NON è il valore di base della simulazione |
| N4 applicatore con la Zebra in pausa | solo registrato, nessun effetto | Q5: nessun allarme. Però il braccio scende, resta giù, blocca i cartoni e l'etichetta del tampone cade | in parte conferma (nessun allarme), in parte smentisce (il modello non ha il braccio) |
| N5 `~PP` e `~PS` tengono o cancellano la memoria della ristampa | memoria tenuta in pausa | la pausa è stata data con il tasto, non con `~PP` o `~PS`; con il tasto, alla ripresa nessuna ristampa vecchia (Q4) | non provato per `~PP` e `~PS` |
| N6 la coda di Windows lascia uscire un lavoro verso la Zebra in pausa | esce / resta | Q3: «INVIATA E USCITA» in 0,6 s; l'etichetta resta nella Zebra (DATA lampeggia) ed esce alla ripresa (Q4) | conferma «esce» (per un'etichetta; un `~PS` dalla coda non è stato provato) |
| N7 `~PS` con la Zebra non in pausa | nessun-effetto / commuta | non provato (passo 10) | non tocca |
| N8 Zebra spenta in pausa | deduzione | non riportato (passo 7) | non tocca |
| N9 `^PQ` in modo Strappo | solo per la riserva | non provato | non tocca |
| N10 tempi fra il tocco e la pausa | 1, 5, 14 s | nessun comando dal PC | non tocca |
| N11 distanza fra fotocellule e applicatore | 0 s e 1,5 s | non riportata (passo 0) | non tocca |
| N12 azione Comando di `stampa-raw.ps1` | sender finto | nessun comando dal PC | non tocca |
| N13 stato di Windows con la Zebra in pausa | Normal / non-Normal | Q3: stampante Normal | conferma «Normal» |
| Nuovo: braccio dell'applicatore in pausa | non esiste nel modello | il braccio entra nel ciclo successivo, resta giù ad aspettare l'etichetta, blocca i cartoni e risale solo quando arriva l'etichetta dopo la ripresa | comportamento non rappresentato |
| Nuovo: etichetta sul tampone in pausa | resta sul tampone finché un cartone non la prende | l'etichetta che era sul tampone è caduta (vista in questa sola prova) | indizio contrario al modello |
| Nuovo: accensione dell'applicatore | non esiste nel modello | aria, poi ON, poi tasto verde; se si sbaglia un passo il braccio non scende | riguarda la procedura P-0 e i testi per la linea, non le ipotesi |

## Righe della simulazione che cambiano

Premessa smentita: queste righe non descrivono più la Zebra o l'applicatore veri.

- V13-V24: la ristampa è «eseguita», ma Q1 la smentisce. In più V13-V18 usano anche «su-richiesta».
- V01-V06: l'applicatore è «su-richiesta», ma N3 lo smentisce. Anche V01, una delle due RIUSCITA, non vale più come esempio.
- P1: la coda «resta», smentita da Q3.
- P2: Windows non-Normal, smentito da Q3.
- P11: la ristampa è ricordata, smentita da Q4.
- Tutte le righe P1-P13 girano con «bloccata, su-richiesta». Le RIUSCITA P3, P4, P5, P12 e P13 dipendono da un applicatore senza la copia pronta. Con «pre-stampa», al momento della pausa ci sarebbe una copia di A sul tampone. Non le abbiamo rifatte e non ne scriviamo l'esito.
- Anche lo scenario completo e tutti i casi difficili (`CASI-DIFFICILI.md`) usano «su-richiesta». Nessuno di loro imposta `applicatore`, quindi vale il valore di base della Zebra finta (`zebra-finta.mjs:40`, `applicatore-finto.mjs:20`).

Premessa giusta («bloccata» e «pre-stampa»), esito non più affidabile:

- V07: l'unico cartone sbagliato riceve la copia rimasta sul tampone al momento della pausa. Se quella copia cade, nessun cartone la riceve dal braccio, ma la copia resta sciolta (vedi P9) e la linea resta bloccata dal braccio.
- V08 e V11: il primo cartone vuoto arriva prima della pausa e resta plausibile. Il secondo riceve la copia rimasta, quindi l'esito cambierebbe. Poi la linea sarebbe bloccata.
- V09 e V12: i 3 cartoni vuoti arrivano prima della pausa e restano plausibili. La parte «primo cartone di B con l'etichetta di A» viene dalla copia rimasta, quindi cambierebbe. Dove va la prima etichetta di B resta aperto.
- V10 (RIUSCITA) dipende da quando scende il braccio. Se scende appena c'è la pausa, la copia cade prima che arrivi l'ultimo cartone di A: quel cartone resta senza etichetta e si ferma. Se scende quando arriva il cartone, la copia va sul cartone e la riga resta RIUSCITA.

Righe con cartoni che passano mentre la Zebra è in pausa:

- P6, P7 e la parte di B di P8: la Zebra torna in pausa per il `~PS` che commuta (N7, non provato); in P6 anche dopo lo spegnimento. I cartoni di B passano senza etichetta: ETICHETTA MANCANTE sui 4 cartoni di B dopo il primo.
- Nei casi difficili: C10 (b) (cartoni di B con la rete giù), «Annulla dopo il `~PP`» (un cartone di A) e i cartoni vuoti dello scenario completo. Lì il modello dà «nessuna» e il cartone va avanti. Nei casi C8, E2 ed E3 le tabelle non fanno passare cartoni durante la pausa.
- Se la pausa da `~PP` fa come il tasto PAUSE, il braccio fermerebbe invece questi cartoni, e il guasto sarebbe di un altro tipo.
- Il programma non ferma il conteggio, ma i cartoni si fermerebbero contro il braccio. Questo va letto insieme alla regola «un problema della stampante non deve mai fermare o rallentare il conteggio».

P9 (caso 12): nel modello l'etichetta di A con il nuovo IDENT. aspetta sul tampone e va al primo cartone di B. Se in pausa l'etichetta cade, potrebbe non arrivarci, ma una volta caduta un cartone di B può portarla via. Resta da decidere con Teo (domanda 9).

Toccate solo in parte: in P8 i 3 cartoni vuoti con l'etichetta di A passano con la Zebra non in pausa, ma la parte di B è come P7 (sopra). In P10 l'etichetta sbagliata arriva dopo il `~PS`, ma fra A e C c'è comunque la pausa. Tutte e due girano con «su-richiesta».

## Cosa il modello finto non rappresenta (da correggere con G4 v2)

- Il braccio giù in pausa. Nel modello ogni cartone arriva all'applicatore e passa: in pausa riceve «nessuna» e va avanti (`applicatore-finto.mjs`, `#arriva`). L'applicatore non ha uno stato «braccio giù» o «in attesa» e non ferma i cartoni.
- L'etichetta che cade dal tampone in pausa. Nel modello l'etichetta stampata resta «presentata» finché un cartone non la prende, anche in pausa (`zebra-finta.mjs`, `#pausa` non la tocca).
- Il braccio che prende la prima etichetta arrivata dopo la ripresa e risale. Nel modello l'etichetta di B aspetta sul tampone il primo cartone di B. Dove finisce davvero l'etichetta presa dal braccio rimasto giù non è riportato.
- La richiesta di ristampa fatta in pausa. Nel modello viene dimenticata e il cartone dopo ne chiede un'altra. In realtà il braccio resta ad aspettare. Dal lato della Zebra il modello è coerente con Q1 e Q4; dal lato dell'applicatore no.
- La pre-stampa c'è, ma solo come variante: la usano solo le righe V07-V12 e V19-V24 (`varianti-ultima.ts:81`, eseguite anche da `tests/ultima-etichetta-sim.test.ts:936-941`). Il valore di base è «su-richiesta»: lo usano lo scenario completo, le righe P e i casi difficili. Come chiede già la consegna v2, la base diventa «pre-stampa»; con questa prova, «bloccata, pre-stampa».
- Il fermo a conteggio della v2 (pausa con le fotocellule libere). Il simulatore usa ancora la v1: tocco, poi latenza, poi `~PP`.
- La sequenza di accensione dell'applicatore. Non serve nel modello, ma va nella procedura P-0.

Prima di rifare la tabella servono dal reparto:

1. Il braccio scende appena si preme PAUSE o quando arriva un cartone? C'era un cartone sotto il braccio?
2. L'etichetta del tampone cade sempre in pausa, o è stato un caso? Dove finisce?
3. L'etichetta che esce alla ripresa va sul cartone sotto il braccio o resta sul tampone per il cartone dopo? Dopo, l'applicatore fa stampare subito un'altra copia?
4. Con una pausa senza etichetta trattenuta (E2, E3), il braccio resta giù finché non arriva un'etichetta nuova?
5. N11 (passo 0), N8 (passo 7) e Q2.
