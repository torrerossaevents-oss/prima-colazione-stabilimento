/**
 * Revisione PR #89, gruppo r1, M4 (17/12/2026): lotto bloccato in parte. Parziale = 0 < blocked < quantity: avviso giallo
 * «N cartoni di questo lotto sono bloccati: chiedi all'ufficio quali separare», 2 bip, nessun FERMO. Tutto =
 * blocked >= quantity: FERMO rosso come prima. Tabella M4 di revisione-89/gruppo-r1.md e una prova per porta passando da
 * applyAction. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type State } from '../lib/domain.ts';
import { blockedCartons, blockedRows, fixChoice, lotBlock, palletFermo, planMove } from '../lib/pallets-move.ts';
import { checkLoad, guide, planLoad } from '../lib/pallets-load.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { palletIssues } from '../lib/pallets-issues.ts';
import { PEDANE } from '../lib/pedane-parole.ts';

const NOW = '2026-12-17T09:00:00.000Z';
const TODAY = '2026-12-17';
const O = '7128f5f0-1111-4222-8333-944445555666';
const L1 = 'lot-l1', L2 = 'lot-l2';
const A = 'P2612170001', B = 'P2612170002', M = 'P2612170009';

function cella(blocked1: number, opts: { perBox?: number; q1?: number } = {}): State {
  const s = initialState();
  const perBox = opts.perBox ?? 1;
  s.products.push({ id: 'px', code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: perBox > 1 ? 'PZ' : 'CRT', unitsPerBox: perBox, minStock: 0 });
  s.lots.push({ id: L1, productId: 'px', code: '261201', expiry: '2027-12-01', area: 'cella', quantity: opts.q1 ?? 108 * perBox, blocked: blocked1 } as never);
  s.lots.push({ id: L2, productId: 'px', code: '261202', expiry: '2027-12-02', area: 'cella', quantity: 54, blocked: 0 } as never);
  s.orders.push({ id: O, customer: 'Rossi PROVA', destination: 'Via Prova 1', status: 'reserved', lines: [{ lotId: L1, quantity: 54 * perBox, shipped: 0 }], documents: [] } as never);
  s.palletCfg = { on: true, seq: 100, blank: 20 };
  s.pallets = [
    { c: A, s: 'c', r: [[L1, 54]], l: 'LA03', d: '2026-12-16' },
    { c: B, s: 'c', r: [[L1, 54]], l: 'LA04', d: '2026-12-16' },
    { c: M, s: 'c', r: [[L1, 30], [L2, 24]], l: 'LA05', d: '2026-12-16' },
  ];
  return s;
}
const read = (s: State, codes: string[], orderId?: string) => nextStep(s, codes.map(code => ({ at: NOW, code, esito: 'ok' as const })), { now: NOW, ...(orderId ? { orderId } : {}) });
const act = (s: State, a: unknown) => applyAction(s, a as Action, { now: NOW } as never);

test('M4 righe 12-13: lotBlock e blockedCartons (per eccesso, in cartoni)', () => {
  assert.equal(lotBlock(cella(0), L1), 'no');
  assert.equal(lotBlock(cella(6), L1), 'parziale');
  assert.equal(lotBlock(cella(108), L1), 'tutto');
  assert.equal(lotBlock(cella(200), L1), 'tutto');
  assert.equal(blockedCartons(cella(6), L1), 6);
  assert.equal(blockedCartons(cella(6, { perBox: 12 }), L1), 1, '6 unità bloccate, 12 per cartone = 1 cartone');
});

test('M4 riga 1: lotto senza blocco, scheda normale con 1 bip', () => {
  const st = read(cella(0), [A]);
  assert.equal(st.bip, 1); assert.equal(st.card.kind, 'pedana'); assert.equal(st.card.warn, undefined);
});

test('M4 riga 2: 108/108 bloccati, FERMO rosso «al posto BLOCCATI», 3 bip (uguale)', () => {
  const st = read(cella(108), [A]);
  assert.equal(st.bip, 3); assert.equal(st.card.kind, 'fermo'); assert.equal(st.card.title, PEDANE.blockedWhole);
});

test('M4 riga 3: 6/108, scheda con avviso giallo, 2 bip, nessun FERMO', () => {
  const st = read(cella(6), [A]);
  assert.equal(st.bip, 2); assert.equal(st.card.kind, 'pedana');
  assert.equal(st.card.warn, '6 cartoni di questo lotto sono bloccati: chiedi all’ufficio quali separare');
});

test('M4 riga 15: doppia lettura con avviso giallo, stessa scheda, nessun FERMO', () => {
  const st = read(cella(6), [A, A]);
  assert.notEqual(st.card.kind, 'fermo'); assert.notEqual(st.bip, 3);
});

test('M4 righe 4-5: carico guidato con 6/108, Carica con lo stesso avviso giallo e 2 bip; il server accetta', () => {
  const s = cella(6);
  assert.equal(checkLoad(s, O, A, TODAY).esito, 'ok');
  const st = planLoad(s, O, A, undefined, undefined, TODAY);
  assert.ok(st.action, 'Carica');
  assert.equal(st.bip, 2); assert.match(st.card.warn ?? '', /6 cartoni di questo lotto sono bloccati/);
  const r = act(s, st.action);
  assert.equal(r.pallets!.find(p => p.c === A)!.s, 'k');
});

test('M4 riga 6: 108/108, carico: FERMO e il server rifiuta (uguale)', () => {
  const s = cella(108);
  assert.equal(checkLoad(s, O, A, TODAY).esito, 'fermo');
  assert.throws(() => act(s, { type: 'pallet.load', o: O, code: A }));
});

test('M4 righe 7-8: mista con L1 tutto bloccato = FERMO; con L1 6/108 nessun FERMO', () => {
  assert.match(palletFermo(cella(108), M) ?? '', /togli 30 cartoni di 261201/);
  assert.equal(palletFermo(cella(6), M), undefined);
  const st = read(cella(6), [M]);
  assert.notEqual(st.bip, 3); assert.match(st.card.warn ?? '', /bloccati/);
});

test('M4 righe 9-10: Sposta da L1 6/108 su un\'altra pedana è permesso con avviso; 108/108 FERMO', () => {
  const part = planMove(cella(6), A, B, 10);
  assert.ok(part.action); assert.notEqual(part.bip, 3); assert.match(part.card.warn ?? '', /bloccati/);
  const r = act(cella(6), part.action);
  assert.deepEqual(r.pallets!.find(p => p.c === B)!.r, [[L1, 64]]);
  const all = planMove(cella(108), A, B, 10);
  assert.equal(all.bip, 3);
  assert.throws(() => act(cella(108), { type: 'pallet.move', from: A, to: B, n: 10 }));
});

test('M4 riga 11: la proposta del carico con L1 6/108 propone una pedana', () => {
  const g = guide(cella(6), O, TODAY);
  assert.ok(g.rows.some(r => r.pallet), JSON.stringify(g));
  assert.equal(guide(cella(108), O, TODAY).rows.some(r => r.pallet), false);
});

test('M4 riga 14: «Non è così» su lotto 6/108 permette di scegliere il lotto in più', () => {
  const c = fixChoice(cella(6), A, 60);
  assert.ok(c && c.lots.length === 1);
  assert.equal(fixChoice(cella(108), A, 60)?.lots.length, 0);
});

test('M4 riga 16: Pedane da sistemare, una riga per lotto per il blocco parziale; per il blocco intero resta BLOCCATI', () => {
  const part = palletIssues(cella(6), TODAY);
  const rows = part.filter(i => /cartoni bloccati del lotto 261201/.test(i.text));
  assert.equal(rows.length, 1, JSON.stringify(part));
  assert.match(rows[0].text, /6 cartoni bloccati del lotto 261201: chiedi all’ufficio quali separare/);
  assert.equal(part.filter(i => i.kind === 'fermo').length, 0);
  const all = palletIssues(cella(108), TODAY);
  assert.ok(all.some(i => i.kind === 'fermo'));
});

test('M4 contratto: blockedRows vale solo per i lotti bloccati per intero', () => {
  const s = cella(6);
  assert.deepEqual(blockedRows(s, s.pallets![0]), []);
  const t = cella(108);
  assert.deepEqual(blockedRows(t, t.pallets![0]), [[L1, 54]]);
});
