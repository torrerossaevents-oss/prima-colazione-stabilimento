/**
 * Revisione PR #89, gruppo r1, correzione del collaudo (17/12/2026): righe 17-20 della tabella A1 (storno «Non parte più»,
 * «Lotto partito diverso» sulle pedane partite), M3 (lotto trasferito per intero, archivio) e l'avviso per le pedane
 * caricate prima dell'aggiornamento (senza `t`). Tutte le prove passano da applyAction, come l'iPad e l'ufficio.
 * Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { palletIssues } from '../lib/pallets-issues.ts';
import { partition } from '../lib/archive.ts';
import type { CellPallet, PalletRead } from '../lib/pallets.ts';

const NOW = '2026-12-15T09:00:00.000Z';
const LATER = '2026-12-15T09:30:00.000Z';
const DAY = '2026-12-15';
let seq = 0;
const act = (s: State, action: unknown, at = NOW): State => applyAction(s, action as never, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const A = 'P2612150003', B = 'P2612150007', N = 'P2612150091';
type G = { s: State; L1: string; L2: string; cliente: string; addr: string };

function giornata(on = true): G {
  seq = 0;
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const px = s.products[0];
  s = act(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
  s = act(s, { type: 'lot.receive', lot: { productId: px.id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 200 } });
  const L1 = s.lots.at(-1)!.id;
  s = act(s, { type: 'lot.receive', lot: { productId: px.id, code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 100 } });
  const L2 = s.lots.at(-1)!.id;
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } });
  if (on) {
    s = act(s, { type: 'pallet.config', on: true });
    s = { ...s, palletCfg: { ...s.palletCfg!, blank: 20 }, pallets: [{ c: N, s: 'b', r: [] },
      { c: A, s: 'c', r: [[L1, 54]], l: 'LA01', d: '2026-12-14', f: 1 }, { c: B, s: 'c', r: [[L1, 54]], l: 'LA02', d: '2026-12-14', f: 1 }] as CellPallet[] };
  }
  const c = s.customers![0] as { id: string; addresses: { id: string }[] };
  return { s, L1, L2, cliente: c.id, addr: c.addresses[0].id };
}
const ordine = (g: G, q: number) => {
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: q }] } });
  return g.s.orders.at(-1)!;
};
const get = (s: State, c: string) => s.pallets!.find(p => p.c === c)!;
function cella(g: G, codes: string[], at = NOW) {
  let reads: PalletRead[] = []; let order: string | undefined;
  for (const code of codes) {
    const st = nextStep(g.s, [...reads, { at, code, esito: 'ok' } as PalletRead], { now: at, ...(order ? { orderId: order } : {}) });
    reads = st.reads; order = st.order ?? order;
    if (st.action) g.s = act(g.s, st.action, at); else if (st.read) g.s = act(g.s, { type: 'pallet.read', read: st.read }, at);
  }
}
const dispatch = (g: G, orderId: string, q: number, ref = 'DDT PROVA 1', at = LATER) => {
  if (g.s.orders.find(x => x.id === orderId)!.status !== 'prepared') g.s = act(g.s, { type: 'order.prepare', orderId }, at);
  g.s = act(g.s, { type: 'order.dispatch', orderId, documentRef: ref, quantities: [{ lotId: g.L1, quantity: q }], load: { pallets: 1, epalOut: 0, vehicleId: g.s.vehicles![0].id }, note: 'PROVA' }, at);
};
const lastDetail = (s: State) => s.audit.at(-1)!.detail;

/** Ordine di 54 caricato con A e partito con l'uscita 1: A è x con e = 1. */
function partita(on = true) {
  const g = giornata(on); const o = ordine(g, 54);
  if (on) cella(g, [orderSheetCode(o), A]);
  dispatch(g, o.id, 54);
  if (on) { assert.equal(get(g.s, A).s, 'x'); assert.equal(get(g.s, A).e, 1); }
  return { g, o };
}

test('A1 riga 17: «Non parte più» dell’uscita 1 → A torna in cella al suo posto, con avviso; lotto stornato bloccato', () => {
  const { g, o } = partita();
  g.s = act(g.s, { type: 'order.notLeft', orderId: o.id, n: 1, mode: 'never', reason: 'Cliente chiuso PROVA' }, LATER);
  const a = get(g.s, A);
  assert.equal(a.s, 'c'); assert.equal(a.l, 'LA01'); assert.equal(a.e, undefined); assert.equal(a.o, undefined);
  assert.match(lastDetail(g.s), /…0003 torna in cella/);
  assert.doesNotMatch(lastDetail(g.s), /Controlla le pedane partite il/, 'la pedana tornata non è «di prima»');
  // Il lotto ha 200 - 54 + 54 = 200, di cui 54 bloccati: sono proprio i cartoni di A, tornata da «Non parte più».
  // Secondo giro (D1, tests/rev89b-s1-casi.test.ts): FERMO rosso su A in Pedane da sistemare, nessun avviso giallo sul lotto
  // (il FERMO non cade sulla pedana buona B).
  assert.equal(a.st, 1);
  assert.ok(palletIssues(g.s, DAY).some(i => i.kind === 'fermo' && /…0003: Merce non partita con l’uscita 1/.test(i.text)), JSON.stringify(palletIssues(g.s, DAY)));
  assert.ok(!palletIssues(g.s, DAY).some(i => /cartoni bloccati del lotto 261201/.test(i.text)));
});

test('A1 riga 17: pedana partita senza posto → torna «senza posto» (n)', () => {
  const { g, o } = partita();
  delete get(g.s, A).l;
  g.s = act(g.s, { type: 'order.notLeft', orderId: o.id, n: 1, mode: 'never', reason: 'Cliente chiuso PROVA' }, LATER);
  assert.equal(get(g.s, A).s, 'n');
  assert.match(lastDetail(g.s), /…0003 torna in cella senza posto/);
});

test('A1 riga 18: «Parte più tardi» → pedane invariate, avviso', () => {
  const { g, o } = partita();
  const before = JSON.stringify(g.s.pallets);
  g.s = act(g.s, { type: 'order.notLeft', orderId: o.id, n: 1, mode: 'later', reason: 'Camion guasto PROVA', day: '2026-12-16', where: 'cella' }, LATER);
  assert.equal(JSON.stringify(g.s.pallets), before);
  assert.match(lastDetail(g.s), /…0003 resta segnata partita con l’uscita 1/);
});

test('A1 riga 19: «Non parte più» su pedana partita senza e (di prima) → pedane invariate, avviso con il giorno', () => {
  const { g, o } = partita();
  delete get(g.s, A).e;
  const before = JSON.stringify(g.s.pallets);
  g.s = act(g.s, { type: 'order.notLeft', orderId: o.id, n: 1, mode: 'never', reason: 'Cliente chiuso PROVA' }, LATER);
  assert.equal(JSON.stringify(g.s.pallets), before);
  assert.match(lastDetail(g.s), /controlla le pedane partite il 15\/12/i);
});

test('A1 riga 17-19 a interruttore spento: storico identico a prima, nessuna pedana', () => {
  const { g, o } = partita(false);
  g.s = act(g.s, { type: 'order.notLeft', orderId: o.id, n: 1, mode: 'never', reason: 'Cliente chiuso PROVA' }, LATER);
  assert.equal(g.s.pallets, undefined);
  assert.doesNotMatch(lastDetail(g.s), /pedan|…0003/i);
});

test('A1 riga 20: «Lotto partito diverso» da L1 a L2 → le righe di A passano a L2; L2 su pedana in cella → avviso «conta»', () => {
  const { g, o } = partita();
  g.s = { ...g.s, pallets: [...g.s.pallets!, { c: 'P2612150011', s: 'c', r: [[g.L2, 30]], l: 'LA03', d: '2026-12-14', f: 1 } as CellPallet] };
  g.s = act(g.s, { type: 'order.fixShippedLot', orderId: o.id, n: 1, fromLotId: g.L1, toLotId: g.L2, quantity: 54, reason: 'Preso il lotto sbagliato PROVA', responsible: 'Ufficio PROVA' }, LATER);
  assert.deepEqual(get(g.s, A).r, [[g.L2, 54]]);
  assert.equal(get(g.s, A).s, 'x');
  assert.match(lastDetail(g.s), /…0011/);
  assert.match(lastDetail(g.s), /conta/);
});

test('A1 riga 20: correzione di una parte (20 su 54) → A con L1 34 e L2 20', () => {
  const { g, o } = partita();
  g.s = act(g.s, { type: 'order.fixShippedLot', orderId: o.id, n: 1, fromLotId: g.L1, toLotId: g.L2, quantity: 20, reason: 'Preso il lotto sbagliato PROVA', responsible: 'Ufficio PROVA' }, LATER);
  assert.deepEqual(get(g.s, A).r, [[g.L1, 34], [g.L2, 20]]);
});

test('M3: lot.transfer di tutto il lotto → le righe delle pedane vive passano al lotto nuovo; nessun avviso «lotto sparito»', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'lot.transfer', lotId: g.L1, quantity: 200, area: 'Cella 2 PROVA' });
  const to = g.s.lots.find(l => l.area === 'Cella 2 PROVA')!;
  assert.deepEqual(get(g.s, A).r, [[to.id, 54]]); assert.deepEqual(get(g.s, B).r, [[to.id, 54]]);
  assert.equal(palletIssues(g.s, DAY).filter(i => /non è più in giacenza/.test(i.text)).length, 0);
  assert.match(lastDetail(g.s), /…0003/);
});

test('M3: lot.transfer di una parte → pedane invariate, avviso «conta»', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'lot.transfer', lotId: g.L1, quantity: 50, area: 'Cella 2 PROVA' });
  assert.deepEqual(get(g.s, A).r, [[g.L1, 54]]);
  assert.match(lastDetail(g.s), /conta/);
});

test('M3: l’archivio non chiude un lotto a zero usato da una pedana viva', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'lot.adjust', lotId: g.L1, delta: -200, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' });
  const lot = g.s.lots.find(l => l.id === g.L1)!;
  assert.equal(lot.quantity, 0);
  const { hot } = partition(g.s, '2027-03-01');
  assert.ok(hot.lots.some(l => l.id === g.L1), 'il lotto resta: la pedana A lo usa ancora');
  // A interruttore spento l'archivio resta quello di prima.
  const off = partition({ ...g.s, palletCfg: { ...g.s.palletCfg!, on: false } }, '2027-03-01');
  assert.equal(off.hot.lots.some(l => l.id === g.L1), false);
});

test('A1 basso: pedane caricate prima dell’aggiornamento (senza t), uscita parziale lo stesso giorno → avviso', () => {
  const g = giornata(); const o = ordine(g, 108);
  cella(g, [orderSheetCode(o), A, B]);
  for (const p of g.s.pallets!) delete p.t;
  dispatch(g, o.id, 54);
  assert.equal(palletIssues(g.s, DAY).filter(i => /non partita/.test(i.text)).length, 1);
});

// Correzione finale della revisione 89 (18/12/2026): lo scarto totale e la rettifica a 0, riprodotti dal reparto (M3),
// non avevano una prova. Pedane A e B in cella con 54 cartoni del lotto 261201 (200 in giacenza).
const avvisiLotto = (s: State) => palletIssues(s, DAY).filter(i => /lotto 261201 non è più in giacenza/.test(i.text)).map(i => i.code).sort();

test('M3: lot.scrap di tutto il lotto → avviso «non è più in giacenza» su ogni pedana viva che lo usa', () => {
  const g = giornata();
  assert.deepEqual(avvisiLotto(g.s), [], 'prima dello scarto nessun avviso');
  g.s = act(g.s, { type: 'lot.scrap', lotId: g.L1, quantity: 200, fromBlocked: false, reason: 'Rotti PROVA', responsible: 'Ufficio PROVA' });
  assert.equal(g.s.lots.find(l => l.id === g.L1)?.quantity ?? 0, 0);
  assert.deepEqual(avvisiLotto(g.s), [A, B].sort());
  // A spento nessun avviso, come f585c06.
  assert.deepEqual(palletIssues({ ...g.s, palletCfg: { ...g.s.palletCfg!, on: false } }, DAY), []);
});

test('M3: lot.adjust a 0 → avviso «non è più in giacenza» su ogni pedana viva che lo usa', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'lot.adjust', lotId: g.L1, delta: -200, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' });
  assert.equal(g.s.lots.find(l => l.id === g.L1)!.quantity, 0);
  assert.deepEqual(avvisiLotto(g.s), [A, B].sort());
});

test('M3: scarto di 54 su 200 → il lotto c\'è ancora, nessun avviso «non è più in giacenza»', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'lot.scrap', lotId: g.L1, quantity: 54, fromBlocked: false, reason: 'Rotti PROVA', responsible: 'Ufficio PROVA' });
  assert.deepEqual(avvisiLotto(g.s), []);
});
