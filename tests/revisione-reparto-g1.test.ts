/**
 * Revisione del PC del reparto del 17/12/2026 sulla PR #76 (gruppo 1), tre difetti medi. Ogni prova ha la sua tabella
 * entrata → uscita, con i casi che NON devono cambiare. Solo dati inventati, con «PROVA».
 * 1) «Il cliente non vuole il resto» con un cartone rotto «da decidere» si rifiuta (prima l'ordine restava bloccato).
 * 2) «Correggi la conferma» non chiede la ristampa per i cambi della conferma stessa; «Annulla pronto» riporta l'ordine
 *    com'era prima della conferma e dice quello che non torna (cartone rotto già scartato, merce andata ad altri).
 * 3) «Lotto preso diverso» funziona come su main finché il foglio non è confermato (codice del foglio o differenze).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALT_LOT_WITH_CONFIRM_TEXT, checkSheetCode, confirmUndoPlan, orderSheetCode, sheetConfirmed, SWAP_CONFIRMED_TEXT, CLOSE_REST_DECIDE_TEXT, type Action, type State } from '../lib/domain.ts';
import { act, base, check, lastOrder, lotId, newOrder, order, rejects, TODAY } from './helpers/carichi-prova.ts';

const P = (s: State, orderId: string, extra: Record<string, unknown>) => act(s, { type: 'order.prepare', orderId, ...extra } as Action);
const lines = (s: State, id: string) => order(s, id).lines.map(l => [s.lots.find(x => x.id === l.lotId)!.code, l.quantity]).sort();
const scrap = (s: State, orderId: string, code: string, quantity: number, later?: boolean) =>
  act(s, { type: 'lot.scrap', lotId: lotId(s, code), quantity, fromBlocked: false, reason: 'Cartone rotto (prova)', responsible: 'Ufficio PROVA', brokenOf: { orderId, n: 1, ...(later !== undefined ? { later } : {}) } } as Action);

/** Ordine A (8101): 40 cartoni 261204 e 10 cartoni 261205 (articolo 00123). */
function scenario() {
  let s = base();
  s = newOrder(s, '8101', [['261204', 40], ['261205', 10]]); const a = lastOrder(s);
  return { s, a };
}

// ---------- Difetto 1 ----------
const t1: { name: string; broken?: Record<string, unknown>[]; closeRest: boolean; out: 'ok' | string | RegExp }[] = [
  { name: 'senza rotto, resto chiuso', closeRest: true, out: 'ok' },
  { name: 'rotto «non lo vuole», resto chiuso', broken: [{ quantity: 1, later: false }], closeRest: true, out: 'ok' },
  { name: 'rotto «lo vuole dopo», resto chiuso', broken: [{ quantity: 1, later: true }], closeRest: true, out: '«Il cliente non vuole il resto» e «lo vuole dopo» insieme: scegli una sola strada.' },
  { name: 'rotto «da decidere», resto chiuso (difetto)', broken: [{ quantity: 1, decide: true }], closeRest: true, out: CLOSE_REST_DECIDE_TEXT },
  { name: 'rotto «da decidere», resto aperto', broken: [{ quantity: 1, decide: true }], closeRest: false, out: 'ok' },
  { name: 'rotto «lo vuole dopo», resto aperto', broken: [{ quantity: 1, later: true }], closeRest: false, out: 'ok' },
];
for (const c of t1) test(`difetto 1: ${c.name} → ${c.out === 'ok' ? 'salvato' : 'rifiutato'}`, () => {
  const { s: s0, a } = scenario();
  const run = () => P(s0, a, {
    lines: [{ lotId: lotId(s0, '261204'), quantity: 37, reason: 'altro', note: 'cartone rotto' }, { lotId: lotId(s0, '261205'), quantity: 10 }],
    ...(c.broken ? { broken: c.broken.map(b => ({ lotId: lotId(s0, '261204'), ...b })) } : {}),
    ...(c.closeRest ? { closeRest: true } : {}),
  });
  if (c.out === 'ok') check(run()); else rejects(run, c.out);
});

// ---------- Difetto 2 ----------
type Case2 = { name: string; confirm: (s: State, a: string) => State; sheetBack: boolean; linesBack: [string, number][]; notes: RegExp[] };
const conferme: Case2[] = [
  { name: 'conferma pulita', confirm: (s, a) => P(s, a, { sheet: orderSheetCode(order(s, a)) }), sheetBack: true, linesBack: [['261204', 40], ['261205', 10]], notes: [] },
  { name: 'lotto diverso', confirm: (s, a) => P(s, a, { sheet: orderSheetCode(order(s, a)), swaps: [{ fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261206x'), quantity: 5 }] }), sheetBack: true, linesBack: [['261204', 40], ['261205', 10]], notes: [/torna com’era prima/] },
  { name: 'rotto deciso (scartato prima di annullare)', confirm: (s, a) => {
    s = P(s, a, { sheet: orderSheetCode(order(s, a)), lines: [{ lotId: lotId(s, '261204'), quantity: 38, reason: 'altro', note: 'cartone rotto' }, { lotId: lotId(s, '261205'), quantity: 10 }], broken: [{ lotId: lotId(s, '261204'), quantity: 2, later: false }] });
    return scrap(s, a, '261204', 2);
  }, sheetBack: true, linesBack: [['261204', 38], ['261205', 10]], notes: [/cartone rotto del lotto 261204 \(2\) è già scartato/] },
  { name: 'resto chiuso', confirm: (s, a) => P(s, a, { sheet: orderSheetCode(order(s, a)), closeRest: true, lines: [{ lotId: lotId(s, '261204'), quantity: 30, reason: 'cliente' }, { lotId: lotId(s, '261205'), quantity: 10 }] }), sheetBack: true, linesBack: [['261204', 40], ['261205', 10]], notes: [/torna com’era prima/] },
];
/** Base con un secondo lotto dello stesso articolo 00123 (261206x), così il lotto diverso è possibile. */
function scenario2() {
  let { s, a } = scenario();
  const p = s.products.find(x => x.code === '00123')!.id;
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261206x', expiry: '2027-12-06', area: 'Cella PROVA', quantity: 20 } });
  return { s, a };
}
for (const c of conferme) test(`difetto 2: ${c.name} → «Annulla pronto» riporta l’ordine e il foglio resta valido`, () => {
  const { s: s0, a } = scenario2();
  const code = orderSheetCode(order(s0, a));
  const s1 = c.confirm(s0, a);
  const plan = confirmUndoPlan(s1, order(s1, a), TODAY);
  const s2 = act(s1, { type: 'order.unprepare', orderId: a, reason: 'Correzione della conferma del carico' });
  check(s2);
  assert.deepEqual(lines(s2, a), [...c.linesBack].sort(), 'righe dell’ordine dopo «Annulla pronto»');
  assert.equal(order(s2, a).toProduce, undefined, 'niente «da produrre»');
  // Il foglio stampato prima della conferma non chiede ristampa.
  assert.notEqual(checkSheetCode(order(s2, a), code).status, 'reprint', 'il foglio della conferma non è vecchio');
  // Si rifà la conferma con lo stesso codice: si salva.
  check(P(s2, a, { sheet: code }));
  const detail = s2.audit.at(-1)!.detail;
  for (const r of c.notes) assert.match(detail, r);
  assert.equal(plan.scrapped.length > 0, c.name.startsWith('rotto'));
});

test('difetto 2: un rilascio vero fatto da altri dopo la stampa chiede ancora la ristampa', () => {
  const { s: s0, a } = scenario2();
  const code = orderSheetCode(order(s0, a));
  let s = P(s0, a, { sheet: code });
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Prova' });
  s = act(s, { type: 'lot.block', lotId: lotId(s, '261205'), blocked: 100 });
  assert.equal(checkSheetCode(order(s, a), code).status, 'reprint');
});

test('difetto 2: merce andata ad altri dopo il «resto chiuso» → torna «da produrre» e lo storico lo dice', () => {
  const { s: s0, a } = scenario2();
  let s = P(s0, a, { closeRest: true, lines: [{ lotId: lotId(s0, '261204'), quantity: 30, reason: 'cliente' }, { lotId: lotId(s0, '261205'), quantity: 10 }] });
  // Un altro ordine prende tutto il 261204 libero (200 − 30 = 170).
  s = newOrder(s, '8102', [['261204', 170]]);
  const plan = confirmUndoPlan(s, order(s, a), TODAY);
  assert.deepEqual(plan.lost.map(l => l.quantity), [10]);
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Prova' });
  check(s);
  assert.match(s.audit.at(-1)!.detail, /10 cartoni del lotto 261204 sono già andati ad altri ordini/);
  assert.equal(lines(s, a).find(l => l[0] === '261204')![1], 30);
});

// ---------- Difetto 3 ----------
const t3: { name: string; prep: (s: State, a: string) => State; ok: boolean; confirmed: boolean }[] = [
  { name: 'pronto semplice, senza codice (come main)', prep: (s, a) => P(s, a, {}), ok: true, confirmed: false },
  { name: 'pronto con codice del foglio', prep: (s, a) => P(s, a, { sheet: orderSheetCode(order(s, a)) }), ok: false, confirmed: true },
  { name: 'pronto con riga ridotta (differenza dal foglio)', prep: (s, a) => P(s, a, { lines: [{ lotId: lotId(s, '261204'), quantity: 39, reason: 'mancano' }, { lotId: lotId(s, '261205'), quantity: 10 }] }), ok: false, confirmed: true },
];
// Il quarto caso della tabella («pronto con codice e riga «ha preso un altro lotto»» accettato) non si può più costruire:
// dal collaudo dell'unione (difetto 3 del 15/12/2026, tests/altlot-solo-prima.test.ts) la riga altLot con il codice del foglio
// si rifiuta già al salvataggio. L'eccezione di «Lotto preso diverso» per altLot resta nel dominio per i pronti salvati prima.
test('difetto 3 e altLot: pronto con codice del foglio e riga «ha preso un altro lotto» rifiutato al salvataggio', () => {
  const { s, a } = scenario2();
  rejects(() => P(s, a, { sheet: orderSheetCode(order(s, a)), lines: [{ lotId: lotId(s, '261204'), quantity: 40, altLot: true }, { lotId: lotId(s, '261205'), quantity: 10 }] }), ALT_LOT_WITH_CONFIRM_TEXT);
});
for (const c of t3) test(`difetto 3: ${c.name} → lotto preso diverso ${c.ok ? 'registrato' : 'rifiutato con «Correggi la conferma»'}`, () => {
  const { s: s0, a } = scenario2();
  const s1 = c.prep(s0, a);
  const swap = () => act(s1, { type: 'order.swapLot', orderId: a, fromLotId: lotId(s1, '261204'), toLotId: lotId(s1, '261206x'), quantity: 5, reason: 'Prova' } as Action);
  assert.equal(sheetConfirmed(order(s1, a).prepared), c.confirmed);
  if (c.ok) { const s2 = check(swap()); assert.deepEqual(lines(s2, a), [['261204', 35], ['261205', 10], ['261206x', 5]]); }
  else rejects(swap, SWAP_CONFIRMED_TEXT);
});
