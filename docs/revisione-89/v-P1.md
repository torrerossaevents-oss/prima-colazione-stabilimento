# Revisione 89, quinto giro: P1, FERMO al carico per la pedana stornata in parte

Regola del 18/12: la merce stornata non si carica mai; il magazziniere non distingue i cartoni dello stesso lotto.

- **Carico.** Una pedana con cartoni stornati che il gestionale conosce (segno `sc`) di un lotto ancora bloccato dà FERMO, 3 bip, «N cartoni bloccati del lotto …: chiedi all’ufficio quali separare», anche se i cartoni stornati sono pochi. Nessuna azione parte e il server rifiuta `pallet.load`, intera o su un foglio PEDANA NUOVA. Prove: `tests/rev89e-p1-carico.test.ts`, P1-1, P1-2, P1-6, P1-7.
- **Carico guidato.** Non propone più una pedana così. Se ci sono solo pedane così dice «Nessuna pedana giusta in cella: chiama l’ufficio». Prove: P1-3, P1-4 e D1-g1…g3 in `tests/rev89c-t1-chiusura.test.ts` (cambiate: prima proponevano i soli cartoni buoni).
- **Conto.** Il carico conta solo i cartoni buoni della riga, come la proposta (prima diceva «54» nella proposta e «Carica 58» alla lettura). Vale per un segno rimasto senza blocco; allo sblocco `palletsStornoTidy` toglie il segno e la pedana torna caricabile intera con 1 bip (P1-5).
- **Non cambia:** in cella la stessa pedana resta gialla con 2 bip (P1-9) e in Pedane da sistemare resta l’avviso del conto (P1-10, come D1t-22); pedana tutta stornata (P1-8), lotto bloccato in parte senza storno (P1-11), lotto bloccato tutto (P1-12), pedana pulita (P1-13), interruttore spento (P1-14).
- **Proprietà:** 300 casi a seme fisso 8901 (pedane semplici e miste, con o senza una pedana pulita): `checkLoad` non è mai ok, il server rifiuta e il guidato non la propone (prova «P1-P»).
- **Telefonate in più:** sono FERMO veri al carico (la merce stornata c'è davvero). Misura con l’oracolo 89e nel resoconto del costruttore.
- **DECIDE TEO (alla consegna):** in cella giallo, al carico FERMO (risposta consigliata del giudice, 18/12).
