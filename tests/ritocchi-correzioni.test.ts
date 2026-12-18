/**
 * Ritocchi dopo la revisione del PC del reparto (17/12/2026, PR #87): nel richiamo il campo «Articolo» con solo spazi o
 * «·» vale come vuoto anche per «Cerca», come nell'elenco (isEmptySearch). Tabella entrata → uscita. Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { recallFormError } from '../lib/lot-recall.ts';

test('«Cerca» del richiamo: tabella entrata → messaggio («» = si cerca)', () => {
  const choose = (t: string) => `Scegli l’articolo dall’elenco sotto il campo: «${t}» non è ancora scelto.`;
  const nothing = 'Scrivi il lotto oppure scegli l’articolo, per esempio 261204 o 00123.';
  const table: [lot: string, productId: string, productText: string, want: string, why: string][] = [
    // Cambiano: «·» (anche con spazi o ripetuto) è come il campo vuoto.
    ['261204', '', '·', '', 'lotto e «·»: cerca il lotto in tutti gli articoli'],
    ['261204', '', ' · · ', '', 'lotto e «·» ripetuto'],
    ['', '', '·', nothing, 'solo «·»: come il campo vuoto'],
    // Non cambiano.
    ['261204', '', '', '', 'solo lotto'],
    ['261204', '', '   ', '', 'lotto e spazi'],
    ['', '', '', nothing, 'tutto vuoto'],
    ['', 'p1', '', '', 'articolo scelto'],
    ['261204', '', 'cornetto', choose('cornetto'), 'testo scritto e non scelto'],
    ['', '', ' K8171 · Ciam ', choose('K8171 · Ciam'), 'voce accorciata non scelta'],
    ['9'.repeat(81), '', '', 'Scrivi il lotto da cercare, per esempio 261204.', 'lotto troppo lungo'],
  ];
  for (const [lot, productId, productText, want, why] of table) assert.equal(recallFormError({ lot, productId, productText }), want, why);
});
