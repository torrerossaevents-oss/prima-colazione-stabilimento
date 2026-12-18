# Tabella dei casi dell'uscita (difetti «E/F», N1, M-w e X5 del reparto, PR #89) · 18/12/2026

Copia nel repository della tabella di lavoro (correzione 3, testa 15246ce) aggiornata con la correzione 4 (righe 19-27 e porte).

Secondo giro sullo stesso pezzo: prima la tabella, poi le prove rosse (W-34…W-41 in `tests/rev89f-uscita.test.ts`), poi il codice.
Solo dati PROVA. «Rete» = `palletCfg.sv` nata da «Non parte più» (stornoNet), con il lotto ancora bloccato; «FERMO di rete» = `stornoFermo` (comprende `reteFermo`).

## Regola (scelta a, decisa dal capo-squadra)
All'uscita (`order.dispatch`, a mano, vecchio flusso o scarico automatico al numero) il server **rifiuta tutta l'uscita** se una pedana caricata dell'ordine (k, o = ordine) è in FERMO di rete. Motivo: «FERMO: …0001: Merce non partita con l’uscita 1, bloccata: portala al posto BLOCCATI. Toglila dal camion con Scarica, poi registra la partenza.» La lettura di quella pedana nel carico dà lo stesso FERMO (3 bip) invece di «già caricata» (1 bip). Niente domande o pulsanti nuovi sull'iPad.

## Esempi entrata → uscita
| # | Entrata | Prima (24cf634) | Dopo | Cambia? | Prova |
|---|---|---|---|---|---|
| 1 | F del reparto: 01 di o parte (uscita 1), torna «È qui»; o2 la carica intera (guidato); poi NP1 di o; uscita di o2 | uscita ACCETTATA, 01 x e=1, 54 bloccati fantasma | uscita RIFIUTATA, FERMO con …0001 | sì (il difetto) | F, W-34 |
| 2 | Come 1, lettura della 01 nel carico di o2 dopo NP1 | «già caricata», 1 bip | FERMO, 3 bip, «Merce non partita con l’uscita 1…» | sì | W-35 |
| 3 | Come 1 ma o2 prende 30 cartoni dalla 01 con Sposta in PEDANA NUOVA 99, poi NP1, uscita di o2 | ACCETTATA, la 99 parte | RIFIUTATA (la 99 è in rete per copyBack) | sì | W-36 |
| 4 | Come 3 con 54 cartoni (tutta la 01) nella 99 | ACCETTATA | RIFIUTATA | sì | W-36b |
| 5 | Dopo il rifiuto di 1: «Scarica» la 01 dal camion di o2, poi uscita di o2 senza la 01 (riga 0) | – | la 01 torna in cella (FERMO in rete), l'uscita parte senza di lei | – (strada d'uscita) | W-37 |
| 6 | G del reparto: k 05 di o2 pulita caricata prima, 01 «È qui», NP1, uscita di o2 con la 05 | ACCETTATA | ACCETTATA (05 non è in rete, w spento) | no | G, W-38 |
| 7 | Uscita normale senza nessuno storno (rete vuota) | ACCETTATA | ACCETTATA | no | W-38, suite rev89 |
| 8 | k pulita dello stesso lotto di un altro ordine, rete del lotto senza w | ACCETTATA | ACCETTATA | no | W-38 |
| 9 | Storno risolto: NP1 PRIMA del carico di o2; il guidato non propone la 01 (FERMO), o2 carica un'altra pedana e parte | ACCETTATA, 01 resta in cella | uguale | no | W-39 |
| 10 | Lotto sbloccato dall'ufficio dopo NP1 (rete finita, palletsStornoTidy): uscita di o2 con la 01 | ACCETTATA | ACCETTATA | no | W-40 |
| 11 | Sposta dalla tornata (01 in rb) in una pedana in cella prima di NP; la destinazione caricata da o2 dopo NP | il carico è già rifiutato (FERMO rete in cella) | uguale | no | W-2, W-26 |
| 12 | Annulla ordine / Annulla pronto di o2 con la 01 caricata, dopo NP1 | la 01 torna in cella, FERMO in rete | uguale (nessun controllo nuovo sull'annullo) | no | W-41 |
| 13 | Scarica di una k in rete | torna in cella con FERMO | uguale | no | W-37, W-7 |
| 14 | Ordine o con due uscite: 02 resta k di o, NP1, uscita 2 di o | – | – | non raggiungibile: «Non parte più» chiede un ordine senza merce da far partire (domain.ts, order.notLeft) | nota al posto di W-34c |
| 15 | Rete con w (P ∪ T ∪ B non basta): k di un altro ordine con il lotto caricata prima di NP | ACCETTATA | RIFIUTATA (era già FERMO alla lettura in cella) | sì, stesso motivo di 14 | W-34d (cambiato dalla riga 25) |
| 16 | Partenza a carta (nessuna pedana k), lotto con rete | la carta non tocca le candidate (U11) | uguale | no | rev89d U11 |
| 17 | Interruttore pedane SPENTO | nessun controllo pedane | uguale, impronta 9202687b… = f585c06 | no | oracolo SPENTO |
| 18 | Scarico automatico al numero (ts.issue) con una k in rete | uscita fatta | «Scarico non fatto per …: FERMO …», il numero resta | sì (stessa porta) | per codice: stessa funzione dispatchOrder, errore preso da «Scarico non fatto» (nessuna prova dedicata) |


## Correzione 4 (ricontrollo del reparto su 15246ce, 18/12 sera)
| # | Entrata | Prima (15246ce) | Dopo | Cambia? | Prova |
|---|---|---|---|---|---|
| 19 | N1a: o2 ha l'uscita 1 «da confermare» (02, 03, 04 in q); la 01 di o tornata «È qui» e caricata per o2; NP1 di o; «È qui» della 02 | settleOrder rifà l'uscita 1, la 01 (codice più basso) diventa x e=1 senza exitFermo; l'uscita 2 di o2 è ACCETTATA, 54 bloccati fantasma | la 01 resta k (fuori dalla divisione: caricata dopo l'uscita 1 e in rete di o), parte la 04; l'uscita 2 è RIFIUTATA con FERMO …0001, stato identico | sì (il difetto) | N1a, W-42 |
| 20 | N1b: come 19 con «Scarica» della 02 | come 19 | come 19 | sì | N1b, W-43 |
| 21 | N1c: «È qui» della 02 PRIMA di NP (la 01 non è ancora in rete) | la 01 diventa x e=1, poi NP non la vede (non è più in cella né caricata) | la 01 resta k: caricata alle 17.20, dopo la partenza delle 10 (ora del server t) | sì | W-42 |
| 22 | Come 19 ma senza la 01 caricata | 04 x e=1, 03 resta k | uguale | no | W-44 |
| 23 | Uscita nuova (order.dispatch) con una pedana caricata dopo le uscite di prima | la pedana è candidata (q) | uguale: la regola dell'ora vale solo per le uscite da rifare | no | W-45 |
| 24 | NP della stessa uscita dell'ordine con pedane caricate rimaste (A1-3b-11) | 08 «da confermare» q1 | uguale: la rete dello stesso ordine non esclude | no | A1-3b-11 |
| 25 | X5: rete con w, la 05 di o2 caricata alle 7, prima della partenza di o (8), mai toccata dopo | FERMO, uscita di o2 RIFIUTATA | non in rete (cleanBefore: k di un altro ordine, t prima della partenza stornata, entrata in c solo per w): uscita ACCETTATA | sì (FERMO falso tolto) | W-34d |
| 26 | M-w: rete con w, la 05 caricata DOPO la partenza di o | FERMO «Toglila dal camion con Scarica»; dopo Scarica l'uscita a carta ACCETTATA (DDT 54 partiti, 05 in cella) | FERMO «Chiama l’ufficio: deve togliere il blocco del lotto»; dopo Scarica l'uscita senza pedana è RIFIUTATA finché il lotto è bloccato; dopo lo sblocco parte | sì | W-34e (con W-46), N2 |
| 27 | N2/N2b: o parte a carta (06), o2 come N1, NP1 (w), 05 caricata dopo; Scarica di 02, 03, 04, 05 una alla volta | ogni uscita rifiutata con «Scarica», alla fine uscita a carta ACCETTATA | ogni uscita rifiutata, passo dopo l'ufficio; mai partenza a carta | sì | N2 |


## Correzione 5 (ricontrollo 4 del reparto su 68fef2a, 18/12)
| # | Entrata | Prima (68fef2a) | Dopo | Cambia? | Prova |
|---|---|---|---|---|---|
| 28 | M1: o parte a carta (06), o2 con l'uscita 1 da 54 «da confermare» (02, 03, 04 in q, 108 cartoni), NP1 di o (w); uscita 2 di o2 da 108 | ACCETTATA: o2 spedito 162 ma 108 sulle pedane, 54 cartoni partiti senza pedana | RIFIUTATA, «Chiama l’ufficio: deve togliere il blocco del lotto», stato identico: dei 108 delle pedane 54 sono già dell'uscita 1 (palletCfg.open) | sì (il difetto) | reparto M1, W-47 |
| 29 | M1b: come 28 con 60 cartoni | ACCETTATA (6 senza pedana) | RIFIUTATA come 28 | sì | reparto M1b, W-47 |
| 30 | Come 28 con 54 cartoni: le pedane pulite bastano per l'uscita 1 e per la 2 | ACCETTATA | ACCETTATA (nessun FERMO falso) | no | W-48 |
| 31 | Come 28, l'ufficio toglie il blocco del lotto (rete finita): uscita 2 da 108 | ACCETTATA | ACCETTATA | no | W-49 |
| 32 | R10b: la 01 di o tornata «È qui» alle 9 e caricata per o2 alle 9.30; uscita 1 di o2 (54) alle 10 «da confermare»; NP1 di o (01 in rete); «È qui» della 02 | la 01 (codice più basso, con q) diventa x e=1, la 04 uguale resta k | la 01 resta k (fuori dalla divisione: in rete di un altro ordine, anche con q; q tolto quando l'uscita 1 si chiude) e l'uscita dopo di o2 è RIFIUTATA con FERMO …0001, stato identico; parte la 04 | sì | reparto R10b, W-50 |
| 33 | R4: la 01 prende q dall'uscita 2 di o2 (prima di NP), poi NP1 di o e «È qui» della 02 | 01 x e=1, 04 x e=2 (numeri scambiati) | la 01 resta k in rete (FERMO, q tolto); 03 x e=1 e 04 x e=2, nota «Uscite 1 e 2 partite insieme dalle stesse pedane: divise per codice» | sì | W-51 |

Proprietà N1 (seme 4242, 300 casi, `tests/rev89f-settle.test.ts`): P5 una pedana caricata dopo l'uscita e non risulta mai partita con e; P6 un'uscita accettata dopo NP non fa partire la tornata stornata; il rifiuto non cambia niente; forma sempre ok.

## Proprietà sempre vere (prova a seme fisso 8934, 300 casi)
- P1: se il server accetta un'uscita, nessuna pedana che diventa x aveva il FERMO di rete un attimo prima.
- P2: se nessuna k dell'ordine è in FERMO di rete, l'uscita non viene mai rifiutata per la rete (nessun FERMO falso nuovo).
- P3: un rifiuto non cambia niente (stato identico, rifiuto = errore del dominio).
- P4: merce stornata vera mai x per un ordine diverso da quello dello storno, se l'uscita passa dopo NP.

## Porte: tutte le azioni che fanno uscire merce (pedane x)
| Porta | Dove | Controlla la rete? |
|---|---|---|
| `order.dispatch` a mano | domain.ts dispatchOrder → palletsDispatched | sì (correzione 3, k dell'ordine); con w il passo dopo è l'ufficio (correzione 4) |
| Vecchio flusso (legacyDispatch) | stesso dispatchOrder | **sì, nuovo** |
| Correzione dell'uscita (stesso documento) | stesso dispatchOrder | **sì, nuovo** |
| Scarico automatico al numero (`ts.issue`) | dispatchOrder con auto, errore → «Scarico non fatto» | **sì, nuovo** |
| Partenza a carta (cartoni senza pedana) | settleOrder, parte «carta» | sì, già (`!reteFermo`, U11) |
| `pallet.load` (Carica / Sposta in PEDANA NUOVA) | checkLoad → loadRules | sì, già per c/n; **nuovo** FERMO per la k dell'ordine riletta |
| Sposta verso una k dell'ordine (`pallet.move`) | domain.ts 3963, checkLoad sulla sorgente | sì, già |
| È qui / Scarica / Non parte più (settleOrder rifà le uscite già partite, `go()`) | palletRecovered (pallet.place, pallet.unload), palletsNotLeft | **sì, nuovo (N1)**: fuori dalla divisione le pedane caricate dopo le uscite da rifare (t) e quelle in FERMO per la rete di un altro ordine, **anche con q** (correzione 5, R10b) |
| Partenza «senza pedana» di un lotto con rete w | dispatchOrder → exitPaperFermo | **sì, nuovo (M-w)**: rifiutata se i cartoni superano quelli delle pedane caricate pulite **meno quelli già delle uscite «da confermare» dello stesso ordine** (palletCfg.open, correzione 5, M1) |
| Uscita senza documento (palletsDispatched senza righe) | solo prove di prima: dispatchOrder passa sempre le righe | dopo exitFermo |
| Carta di settleOrder (paperRule) | uscita nuova; uscite di prima solo dalla pedana `own` letta «È qui» | sì, già (`!reteFermo`) |
| Conferma del carico (`order.prepare` con i carichi) | confirmLoad | non fa partire niente: non toccato |
