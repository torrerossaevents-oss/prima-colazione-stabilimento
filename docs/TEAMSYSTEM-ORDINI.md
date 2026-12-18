# Ordini e documenti in TeamSystem

Il gestionale prepara i dati, TeamSystem fa il documento. Il numero di DDT e fatture lo dà solo TeamSystem (decisione di Teo del 10/12/2026). Questo foglio copre i passi 6 e 7 del flusso di Teo del 14/12/2026: documento in TeamSystem con i soli dati confermati dal magazzino, poi il numero nel gestionale. I dettagli del programma sono in `docs/CARICHI.md` («Scheda per TeamSystem e percorso dell'ordine», «File per TeamSystem»).

## Oggi: la scheda, a mano

Chi: l'amministrazione. Quando: dopo la conferma del carico (passo 5), mai prima.

1. Sull'ordine premi il pulsante verde «Apri la scheda TeamSystem». I campi sono nell'ordine della maschera: Testata, Dati aggiuntivi, Riferimenti, Righe, Piede.
2. In TeamSystem scrivi per primo il codice cliente in «Cli»: TeamSystem riempie da solo anagrafica, pagamento e listino.
3. Copia un campo alla volta con «Copia». «Manca qualcosa» non blocca la copia: dice cosa sistemare e porta al campo.
4. Il tipo del documento: **DDT** a chi riceve la consegna, **fattura accompagnatoria** a chi ritira (decisione di Teo).
5. Quando TeamSystem dà il numero, scrivilo in fondo alla scheda e premi «Salva il numero». Con il carico confermato il magazzino scende da solo nello stesso salvataggio (`tests/auto-unload.test.ts`). Prima di salvare la finestra dice «Si scarica adesso: sì» oppure «no. Perché: …».

Nel file e nella scheda vanno solo i dati confermati: un ordine «da chiarire» ferma il passaggio a TeamSystem e il numero (`ts.send` e `ts.issue` lo rifiutano, `tests/load-confirm.test.ts`).

## I numeri dei documenti

Regola della scheda TeamSystem (decisione del capo-squadra del 15/12/2026, uguale alla PR #69):
- **Doppioni veri sempre rifiutati:** stesso tipo (DDT o fattura accompagnatoria), stesso anno, stesso numero. «0128» vale «128». La data non può essere dopo oggi né più vecchia di 31 giorni.
- **Numero sostituito** (con «Correggi documento» o salvando un altro numero sullo stesso ordine): il numero di prima **resta fra quelli usati**. Torna libero solo se spunti «Il numero di prima non è di questo ordine (era sbagliato o è di un'altra uscita)».
- **Un numero rimasto fra gli usati** lo può prendere un'altra uscita solo con la conferma «Sì, il DDT … è di questo ordine: usalo qui».

Prove: `tests/ts-numero-sostituito.test.ts` (due prove a caso da 300 sequenze, semi 20261214 e 20261215), `tests/scheda-revisione-reparto.test.ts` (S1), `tests/dispatch-input.test.ts` («tsIssueAction: … doppione rifiutato con il messaggio esatto»).

## «Da correggere»: i promemoria per TeamSystem

Finestra TeamSystem › scheda «Da correggere». Ogni voce resta finché l'amministrazione non la chiude: «Fatto», poi «Cosa hai corretto in TeamSystem» (obbligatorio) e «Chiudi la voce» (`ts.fixDone`). Le voci nascono da sole quando il documento già emesso non dice più il vero:

| Cosa è successo | Testo della voce (esempio) |
|---|---|
| Lotto partito diverso, corretto dopo la partenza | «Lotto partito diverso nell'uscita 1 (DDT 812 del 11/12): 261204 → 261205 × 10. Correggi il documento in TeamSystem.» |
| Pedane cambiate dopo la partenza | «Pedane dell'uscita 1 cambiate dopo la partenza (DDT …): 2 → 3. Correggi il documento in TeamSystem.» |
| Merce non partita, «Parte più tardi» | «… Correggi la data del trasporto in TeamSystem.» |
| Merce non partita, «Non parte più» | annulla il DDT, oppure correggilo togliendo questa merce se nel documento c'è merce di altri ordini |

Prove: `tests/pallets-follow-lot.test.ts` (casi 1b, 1c, 5c), `tests/pallets-confirm.test.ts` (caso 7), `tests/not-left.test.ts`. Finché la voce del lotto è aperta, la ricerca del lotto scrive «da correggere in TeamSystem» accanto al documento (`tests/ricerca-storico.test.ts`).

### Dopo un lotto partito diverso: cosa dire al cliente

Il cliente ha in mano un DDT con il lotto sbagliato. Per la rintracciabilità gli si scrive il lotto giusto. Testo da copiare (lo manda l'amministrazione, con l'OK di Teo):

> Oggetto: lotto corretto per il DDT n. ____ del ____
>
> Nel DDT n. ____ del ____, per l'articolo ____ (codice ____), il lotto consegnato è ____ con scadenza ____, per ____ cartoni, al posto del lotto ____ scritto sul documento. Le altre righe non cambiano. Vi chiediamo di aggiornare la vostra registrazione dei lotti.

Se il DDT è già in una fattura, prima di correggere chiedere al commercialista come fare (domanda 3 qui sotto).

## Prezzo verso TeamSystem

- Interruttore «Prezzo a TeamSystem» (Configurazione › Carichi e documenti): **spento**. Nel file il prezzo è 0 e TeamSystem mette il suo listino; la scheda mostra all'amministrazione il prezzo atteso, da controllare (`tests/ts-price.test.ts`).
- Si accende solo dopo il Test con Teo, con tre casi: prezzo di listino, cliente con sconto, riga riportata.
- Riporto con un listino di origine di oltre 30 giorni: con l'interruttore acceso nel file va 0, con l'avviso e il prezzo di allora (decisione del capo-squadra del 15/12/2026, è una domanda per il Test con Teo; `tests/ts-price.test.ts`, «acceso, listino più vecchio di 30 giorni»). Dettagli in `docs/LISTINO.md`.

## Riporti e documento

Un riporto non compare mai sul documento (Teo, 14/12/2026): né nella scheda, né nel file BOLSEQ, né nell'ORDSEQ c'è la parola del riporto o «Rif. ns» (caso 24 di `tests/carryover.test.ts`; `tests/ordseq-server.test.ts`). Nella finestra TeamSystem c'è solo una nota interna per l'amministrazione, fuori da ogni «Copia»: «Riporto dall'ordine … del gg/mm: … prezzo di origine …; verifica lo sconto del cliente in TeamSystem.»

## Domani: ordini a TeamSystem ed evasione (spento)

L'idea scelta da Teo il 14/12/2026: il gestionale passa gli ordini confermati a TeamSystem (file ORDSEQ, con IMPASCII) e TeamSystem fa tutti i DDT e le fatture del giorno con «Evasione ordini clienti».
- Interruttore «File degli ordini per TeamSystem (ORDSEQ), in prova»: **spento**. Spento non c'è il pulsante, non nasce nessun file e il server rifiuta il passaggio con ORDSEQ (`tests/ordseq-server.test.ts`).
- Si accende solo dopo il Test in TeamSystem con Teo (IMPASCII con «Test» = Sì). Fino ad allora si usa la scheda a mano.
- Anche con ORDSEQ il numero del documento si scrive nel gestionale: lo scarico parte da lì.

## Procedura d'emergenza «registrato dopo» (BOZZA, non in uso)

Va contro la regola «niente documento prima della conferma nel gestionale», quindi **serve l'OK di Teo** prima di usarla. Serve solo se il gestionale non si raggiunge (internet giù) e il camion deve partire.
1. Il magazziniere conferma sulla carta come sempre e firma.
2. L'amministrazione fa il documento in TeamSystem dalla carta firmata.
3. Quando il gestionale torna, lo stesso giorno: conferma del carico come dice il foglio, poi nella scheda TeamSystem il numero e la **data vera** del documento (fino a 31 giorni prima). Lo scarico prende la data del documento, lo storico l'ora vera della registrazione (`Move.day`, `tests/auto-unload.test.ts`).
4. Il gestionale non ha un segno «registrato dopo»: si scrive sul foglio firmato e si conserva.

## Domande al commercialista

1. **Documento con la merce che parte un altro giorno** («Parte più tardi»): basta correggere la data del trasporto nel DDT o nella fattura accompagnatoria, o serve altro?
2. **Accordo del cliente sul riporto:** la merce che manca esce dall'ordine e va nel prossimo ordine. Serve l'accordo del cliente, e scritto? Oggi il gestionale non registra se il cliente è d'accordo.
3. **DDT già fatturato con il lotto sbagliato:** come si corregge?
4. **Due fatture accompagnatorie lo stesso giorno** allo stesso cliente (due uscite dello stesso ordine): va bene così?
5. **Per quanto tenere** lo storico dei lotti e dei documenti (proposta: almeno 5 anni per i lotti, 10 per i documenti). Il gestionale non cancella lo storico: gli ordini vecchi vanno in archivio.
