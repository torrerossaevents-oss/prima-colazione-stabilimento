/**
 * Revisione PR #89, terzo ricontrollo del reparto (gruppo t1, 18/12/2026): tabelle dei casi A1 (uscite in più volte, righe
 * 30-48) e D1 (vita del segno st/sc, righe 1-21). Ogni riga è una prova; tutto passa da applyAction e nextStep, come
 * l'iPad e l'ufficio. I casi del reparto (seme 424243 sequenza 1378, seme 778 sequenza 147) sono scritti con i dati
 * espliciti. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { palletIssues } from '../lib/pallets-issues.ts';
import { lotBlock, stornoCartons } from '../lib/pallets-move.ts';
import { openByLot, settleOrder, SETTLE_MAX_STEPS } from '../lib/pallets-load.ts';
import { checkPalletShape, type CellPallet, type PalletRead } from '../lib/pallets.ts';

const NOW = '2026-12-15T09:00:00.000Z';
const LATER = '2026-12-15T09:30:00.000Z';
const AFTER = '2026-12-15T10:00:00.000Z';
const DAY = '2026-12-15';
let seq = 0;
const act = (s: State, action: unknown, at = NOW): State => applyAction(s, action as never, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const P = (n: number) => `P26121500${String(n).padStart(2, '0')}`;
type G = { s: State; L1: string; L2: string; cliente: string; addr: string };

function giornata(on = true): G {
  seq = 0;
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const px = s.products[0];
  s = act(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
  s = act(s, { type: 'lot.receive', lot: { productId: px.id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 300 } });
  const L1 = s.lots.at(-1)!.id;
  s = act(s, { type: 'lot.receive', lot: { productId: px.id, code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 100 } });
  const L2 = s.lots.at(-1)!.id;
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } });
  if (on) { s = act(s, { type: 'pallet.config', on: true }); s = { ...s, palletCfg: { ...s.palletCfg!, blank: 20 }, pallets: [{ c: P(91), s: 'b', r: [] }] as CellPallet[] }; }
  const c = s.customers![0] as { id: string; addresses: { id: string }[] };
  return { s, L1, L2, cliente: c.id, addr: c.addresses[0].id };
}
/** Ordine pronto con le pedane date già caricate (k) e le altre in cella. lines = [[lotto, quantità]]. */
function ordine(g: G, lines: [string, number][], k: [number, [string, number][]][], cella: [number, [string, number][], string][] = []) {
  // Il lotto ha esattamente i cartoni delle pedane: il conto del lotto parte giusto.
  const sum = new Map<string, number>();
  for (const [, r] of [...k, ...cella.map(([n, r]) => [n, r] as [number, [string, number][]])]) for (const [id, n] of r) sum.set(id, (sum.get(id) ?? 0) + n);
  for (const [id, n] of sum) { const q = g.s.lots.find(l => l.id === id)!.quantity; if (q !== n) g.s = act(g.s, { type: 'lot.adjust', lotId: id, delta: n - q, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' }); }
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: lines.map(([lotId, quantity]) => ({ lotId, quantity })) } });
  const o = g.s.orders.at(-1)!;
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id });
  const ks = k.map(([n, r], i) => ({ c: P(n), s: 'k', r, o: o.id, d: DAY, t: NOW, l: `LA${String(i + 1).padStart(2, '0')}` }) as CellPallet);
  const cs = cella.map(([n, r, l]) => ({ c: P(n), s: 'c', r, l, d: DAY }) as CellPallet);
  g.s = { ...g.s, pallets: [...g.s.pallets!, ...ks, ...cs] };
  return o;
}
const dispatch = (g: G, orderId: string, q: [string, number][], at = LATER) => {
  g.s = act(g.s, { type: 'order.dispatch', orderId, documentRef: `DDT PROVA ${seq}`, quantities: q.map(([lotId, quantity]) => ({ lotId, quantity })), load: { pallets: 1, epalOut: 0, vehicleId: g.s.vehicles![0].id }, note: 'PROVA' }, at);
};
const get = (s: State, n: number) => s.pallets!.find(p => p.c === P(n))!;
function cella(g: G, codes: string[], at = AFTER, orderId?: string) {
  let reads: PalletRead[] = []; let order = orderId; const steps = [];
  for (const code of codes) {
    const st = nextStep(g.s, [...reads, { at, code, esito: 'ok' } as PalletRead], { now: at, ...(order ? { orderId: order } : {}) });
    reads = st.reads; order = st.order ?? order; steps.push(st);
    if (st.action) g.s = act(g.s, st.action, at); else if (st.read) g.s = act(g.s, { type: 'pallet.read', read: st.read }, at);
  }
  return steps;
}
const issues = (g: G) => palletIssues(g.s, DAY);
const recount = (g: G) => issues(g).filter(i => /riconta|senza pedana|in più/i.test(i.text));
const shape = (g: G) => assert.equal(checkPalletShape(g.s), undefined);


const notLeft = (g: G, orderId: string, n: number) => { g.s = act(g.s, { type: 'order.notLeft', orderId, n, mode: 'never', reason: 'Cliente chiuso PROVA' }, AFTER); };
const again = (g: G, orderId: string) => { g.s = act(g.s, { type: 'order.prepare', orderId }, AFTER); };
const L = (g: G, n: number) => [[g.L1, n]] as [string, number][];
const exitsOf = (g: G) => Object.fromEntries((g.s.pallets ?? []).filter(p => p.c !== P(91)).map(p => [p.c.slice(-2), `${p.s}${p.e ?? ''}${p.q !== undefined ? `q${p.q}` : ''}`]));
const openOf = (g: G) => (g.s.palletCfg!.open ?? []).map(x => `${x.e}:${x.r.map(([, n]) => n).join('+')}`).sort();
const audit = (g: G) => g.s.audit.map(a => a.detail).join('\n');

// ---------- A1, uscite in più volte ----------
/** Riga 30: 0003 54, 0004 30, 0005 24; uscita 1 da 54. */
function caso30() { const g = giornata(); const o = ordine(g, L(g, 108), [[3, L(g, 54)], [4, L(g, 30)], [5, L(g, 24)]]); dispatch(g, o.id, L(g, 54)); return { g, o }; }
test('A1-30: due modi di fare 54 → tutte q=1, open e1 54', () => {
  const { g } = caso30();
  assert.deepEqual(exitsOf(g), { '03': 'kq1', '04': 'kq1', '05': 'kq1' }); assert.deepEqual(openOf(g), ['1:54']); shape(g);
});
test('A1-31: poi uscita 2 da 54 → tutte partite, 0003 con e1, 0004+0005 con e2, nota «partite insieme», open vuoto', () => {
  const { g, o } = caso30(); again(g, o.id); dispatch(g, o.id, L(g, 54), AFTER);
  assert.deepEqual(exitsOf(g), { '03': 'x1', '04': 'x2', '05': 'x2' }); assert.equal(g.s.palletCfg!.open, undefined);
  assert.match(audit(g), /Uscite 1 e 2 partite insieme/); shape(g);
});
test('A1-32: poi uscita 2 da 30 → 0003 e1, 0004 e2, 0005 resta k senza q «non partita»', () => {
  const { g, o } = caso30(); again(g, o.id); dispatch(g, o.id, L(g, 30), AFTER);
  assert.deepEqual(exitsOf(g), { '03': 'x1', '04': 'x2', '05': 'k' }); assert.equal(g.s.palletCfg!.open, undefined);
  assert.match(audit(g), /…0005 caricata ma non partita/);
});
function caso33() {
  const g = giornata(); const o = ordine(g, L(g, 162), [[3, L(g, 54)], [6, L(g, 54)], [4, L(g, 30)], [5, L(g, 24)]]);
  dispatch(g, o.id, L(g, 54)); again(g, o.id); dispatch(g, o.id, L(g, 54), AFTER); return { g, o };
}
test('A1-33: 54, 54, 30, 24 e uscite 54 + 54 → partenze diverse: nessuna x, tutte q, open 54 + 54', () => {
  const { g } = caso33();
  assert.deepEqual(exitsOf(g), { '03': 'kq1', '04': 'kq1', '05': 'kq1', '06': 'kq1' }); assert.deepEqual(openOf(g), ['1:54', '2:54']); shape(g);
});
test('A1-34: caso del reparto, seme 424243 sequenza 1378 → ogni uscita entro il suo documento, lotto per lotto', () => {
  const g = giornata();
  const A = g.L1, B = g.L2;
  const pal: [number, [string, number][]][] = [[10, [[A, 24]]], [11, [[B, 24]]], [12, [[A, 40]]], [13, [[A, 54]]], [14, [[B, 30]]], [15, [[B, 54]]], [16, [[A, 54], [B, 54]]], [17, [[A, 60]]], [18, [[A, 54], [B, 54]]]];
  const o = ordine(g, [[A, 286], [B, 216]], pal);
  const docs = [new Map([[A, 154], [B, 108]]), new Map([[A, 108], [B, 54]])];
  dispatch(g, o.id, [...docs[0]]); again(g, o.id); dispatch(g, o.id, [...docs[1]], AFTER);
  for (const e of [1, 2]) for (const id of [A, B]) {
    const gone = g.s.pallets!.filter(p => p.s === 'x' && p.e === e).reduce((t, p) => t + (p.r.find(([x]) => x === id)?.[1] ?? 0), 0);
    assert.ok(gone <= docs[e - 1].get(id)!, `uscita ${e}: ${gone} partiti, documento ${docs[e - 1].get(id)}`);
  }
  cella(g, [P(10), 'LB10', P(11), 'LB11', P(14), 'LB14'], '2026-12-15T11:00:00.000Z');
  cella(g, [P(10), 'LB10', P(11), 'LB11', P(14), 'LB14'], '2026-12-15T11:05:00.000Z');
  for (const n of [12, 15, 16, 17, 13, 18]) assert.equal(get(g.s, n).s, 'x', `P${n}`);
  for (const n of [10, 11, 14]) { assert.notEqual(get(g.s, n).s, 'x'); assert.equal(get(g.s, n).q, undefined); }
  shape(g);
});
test('A1-35: 54 + 54 e uscita da 60 → nessuna scelta: tutte e due q=1, open 60', () => {
  const g = giornata(); const o = ordine(g, L(g, 108), [[3, L(g, 54)], [4, L(g, 54)]]); dispatch(g, o.id, L(g, 60));
  assert.deepEqual(exitsOf(g), { '03': 'kq1', '04': 'kq1' }); assert.deepEqual(openOf(g), ['1:60']);
});
test('A1-36: mista M (L1 30 + L2 24), uscita L1 30 → M resta k, «30 cartoni partiti da M: conta»', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 30], [g.L2, 24]], [[3, [[g.L1, 30], [g.L2, 24]]]]); dispatch(g, o.id, L(g, 30));
  assert.equal(get(g.s, 3).s, 'k'); assert.deepEqual(get(g.s, 3).r, [[g.L2, 24]]); assert.match(audit(g), /30 cartoni partiti da …0003: conta/);
});
test('A1-37: A 54 sola, uscita 30 → A resta k, «30 cartoni partiti da A: conta»', () => {
  const g = giornata(); const o = ordine(g, L(g, 54), [[3, L(g, 54)]]); dispatch(g, o.id, L(g, 30));
  assert.equal(get(g.s, 3).s, 'k'); assert.deepEqual(get(g.s, 3).r, L(g, 24)); assert.match(audit(g), /30 cartoni partiti da …0003: conta/);
});
test('A1-38: M (L1 30 + L2 24), N (L3 54); uscita L1 30 + L3 54 → N x, M conta 30', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'lot.receive', lot: { productId: g.s.products[0].id, code: '261203', expiry: '2027-12-03', area: 'Cella PROVA', quantity: 54 } });
  const L3 = g.s.lots.at(-1)!.id;
  const o = ordine(g, [[g.L1, 30], [g.L2, 24], [L3, 54]], [[3, [[g.L1, 30], [g.L2, 24]]], [4, [[L3, 54]]]]); dispatch(g, o.id, [[g.L1, 30], [L3, 54]]);
  assert.equal(get(g.s, 4).s, 'x'); assert.equal(get(g.s, 3).s, 'k'); assert.match(audit(g), /30 cartoni partiti da …0003: conta/);
});
test('A1-39: 3 pedane da 54, uscita 120 → tutte q=1, open 120', () => {
  const g = giornata(); const o = ordine(g, L(g, 162), [[3, L(g, 54)], [4, L(g, 54)], [5, L(g, 54)]]); dispatch(g, o.id, L(g, 120));
  assert.deepEqual(exitsOf(g), { '03': 'kq1', '04': 'kq1', '05': 'kq1' }); assert.deepEqual(openOf(g), ['1:120']);
});
test('A1-40: come 31, poi 0004 letta in cella col posto → torna c; nessuna k: open tolto, avviso «riconta», nota', () => {
  const { g, o } = caso30(); again(g, o.id); dispatch(g, o.id, L(g, 54), AFTER);
  cella(g, [P(4), 'LB04'], '2026-12-15T11:00:00.000Z');
  assert.equal(get(g.s, 4).s, 'c'); assert.equal(g.s.palletCfg!.open, undefined);
  assert.ok(issues(g).some(i => i.code === P(4) && i.kind === 'conto')); assert.match(audit(g), /nessuna pedana in uscita/);
});
test('A1-41: caso del reparto, seme 778 sequenza 147 → la 0017 partita davvero risulta partita', () => {
  const g = giornata(); const A = g.L1, B = g.L2;
  const pal: [number, [string, number][]][] = [[10, [[B, 54]]], [11, [[A, 24]]], [12, [[A, 60]]], [13, [[A, 54]]], [14, [[A, 24]]], [15, [[A, 54], [B, 60]]], [16, [[A, 18]]], [17, [[A, 54]]], [18, [[A, 54], [B, 40]]]];
  const o = ordine(g, [[A, 342], [B, 154]], pal);
  dispatch(g, o.id, [[A, 162], [B, 100]]); again(g, o.id); dispatch(g, o.id, [[B, 54], [A, 102]], AFTER);
  for (let i = 0; i < 3; i++) for (const n of [13, 14]) if (get(g.s, n).s !== 'c') cella(g, [P(n), `LB${n}`], `2026-12-15T11:0${i}:00.000Z`);
  for (const n of [15, 17, 18, 10, 11, 12, 16]) assert.equal(get(g.s, n).s, 'x', `P${n}`);
  assert.equal(g.s.palletCfg!.open, undefined); shape(g);
});
test('A1-42: come 33, poi 0006 letta in cella → partono 54, 30, 24: 0003 e1, 0004+0005 e2, nota', () => {
  const { g } = caso33();
  cella(g, [P(6), 'LB06']);
  assert.deepEqual(exitsOf(g), { '03': 'x1', '04': 'x2', '05': 'x2', '06': 'c' }); assert.equal(g.s.palletCfg!.open, undefined);
  assert.match(audit(g), /Uscite 1 e 2 partite insieme/);
});
test('A1-43: come 33, poi pronto annullato → tutte c senza q, open tolto, avviso «riconta»', () => {
  const { g, o } = caso33();
  again(g, o.id); g.s = act(g.s, { type: 'order.unprepare', orderId: o.id, reason: 'PROVA' }, AFTER);
  for (const n of [3, 4, 5, 6]) { assert.equal(get(g.s, n).s, 'c'); assert.equal(get(g.s, n).q, undefined); }
  assert.equal(g.s.palletCfg!.open, undefined); assert.ok(recount(g).length > 0);
});
test('A1-44: come 33, poi «Non parte più» dell’uscita 2 → open e2 tolto; e1 ancora dubbia (54 oppure 30+24)', () => {
  const { g, o } = caso33();
  g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'PROVA' }, AFTER);
  notLeft(g, o.id, 2);
  assert.deepEqual(openOf(g), ['1:54']);
  assert.deepEqual(exitsOf(g), { '03': 'kq1', '04': 'kq1', '05': 'kq1', '06': 'kq1' });
});
test('A1-45: 40 pedane (20×54 L1, 12×30 L2, 8× L1 24 + L2 30), 3 uscite → entro il tetto di passi (10 ms solo con TEMPI=1), ogni uscita entro il documento', () => {
  const g = giornata(); const A = g.L1, B = g.L2;
  const pal: [number, [string, number][]][] = [];
  for (let i = 0; i < 20; i++) pal.push([10 + i, [[A, 54]]]);
  for (let i = 0; i < 12; i++) pal.push([30 + i, [[B, 30]]]);
  for (let i = 0; i < 8; i++) pal.push([42 + i, [[A, 24], [B, 30]]]);
  const o = ordine(g, [[A, 1272], [B, 600]], pal);
  const docs = [[[A, 270], [B, 60]], [[A, 324], [B, 120]], [[A, 48], [B, 60]]] as [string, number][][];
  dispatch(g, o.id, docs[0]); again(g, o.id); dispatch(g, o.id, docs[1], AFTER); again(g, o.id);
  const base = structuredClone(g.s);
  dispatch(g, o.id, docs[2], '2026-12-15T10:30:00.000Z');
  for (const [e, d] of docs.entries()) for (const [id, n] of d) {
    const gone = g.s.pallets!.filter(p => p.s === 'x' && p.e === e + 1).reduce((t, p) => t + (p.r.find(([x]) => x === id)?.[1] ?? 0), 0);
    assert.ok(gone <= n, `uscita ${e + 1}: ${gone} > ${n}`);
  }
  // Passi della ricerca: sempre entro il tetto fisso (prova che non dipende dal PC). Tempo: settleOrder sullo stato prima
  // della terza uscita, 10 giri di riscaldamento poi 300 misurati, sempre stampato; la soglia «99% sotto 10 ms» si
  // controlla solo con TEMPI=1 (a PC libero): nella serie intera in parallelo e nel controllo online il tempo dipende dal
  // carico del PC (docs/revisione-89/t1.md).
  const times: number[] = []; let steps = 0;
  for (let i = 0; i < 310; i++) {
    const s = structuredClone(base); const t = performance.now();
    steps = settleOrder(s, o.id, DAY, [], { e: 3, r: new Map(docs[2]) });
    if (i >= 10) times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  console.log(`A1-45: passi ${steps}, mediana ${times[150].toFixed(2)} ms, 99% ${times[296].toFixed(2)} ms, massimo ${times[299].toFixed(2)} ms`);
  assert.ok(steps > 0 && steps <= SETTLE_MAX_STEPS, `passi ${steps}`);
  if (process.env.TEMPI === '1') assert.ok(times[296] < 10, `99% dei giri ${times[296].toFixed(2)} ms`);
});
test('A1-46: oltre il tetto di passi → dubbio: nessuna x, open = documento', () => {
  const g = giornata();
  // 24 pedane tutte diverse (24 classi), nessuna divisione esatta: la ricerca supera il tetto.
  const pal: [number, [string, number][]][] = Array.from({ length: 24 }, (_, i) => [10 + i, L(g, 2 * i + 31)] as [number, [string, number][]]);
  const total = pal.reduce((t, [, r]) => t + r[0][1], 0);
  const o = ordine(g, L(g, total), pal);
  const notes: string[] = [];
  const steps = settleOrder(g.s, o.id, DAY, notes, { e: 1, r: new Map([[g.L1, 401]]) });
  assert.ok(steps > SETTLE_MAX_STEPS || g.s.pallets!.every(p => p.s !== 'x'));
  assert.ok(g.s.pallets!.every(p => p.s !== 'x')); assert.deepEqual(openOf(g), ['1:401']);
});
/** Ogni uscita entro il suo documento, lotto per lotto (proprietà 1 di A1). */
function withinDocs(g: G, docs: [string, number][][]) {
  for (const [e, d] of docs.entries()) for (const [id, n] of d) {
    const gone = g.s.pallets!.filter(p => p.s === 'x' && p.e === e + 1).reduce((t, p) => t + (p.r.find(([x]) => x === id)?.[1] ?? 0), 0);
    assert.ok(gone <= n, `uscita ${e + 1}: ${gone} > ${n}`);
  }
}
test('A1-49: collaudo, seme 122 sequenza 13 → 15 pedane miste, 3 uscite esatte, partono tutte: tutte x, open vuoto', () => {
  const g = giornata(); const A = g.L1, B = g.L2;
  const pal: [number, [string, number][]][] = [[1, [[B, 40]]], [2, [[A, 10]]], [3, [[A, 24]]], [4, [[A, 54]]], [5, [[A, 36], [B, 36]]], [6, [[A, 54]]], [7, [[A, 60], [B, 30]]], [8, [[B, 18]]], [9, [[A, 36], [B, 54]]], [10, [[B, 10]]], [11, [[A, 18], [B, 36]]], [12, [[B, 18]]], [13, [[A, 10]]], [14, [[B, 36]]], [15, [[A, 10]]]];
  const o = ordine(g, [[A, 312], [B, 278]], pal);
  const docs: [string, number][][] = [[[A, 228], [B, 238]], [[B, 40], [A, 74]], [[A, 10]]];
  dispatch(g, o.id, docs[0]); again(g, o.id); dispatch(g, o.id, docs[1], AFTER); again(g, o.id); dispatch(g, o.id, docs[2], '2026-12-15T10:30:00.000Z');
  for (const [n] of pal) assert.equal(get(g.s, n).s, 'x', `P${n}`);
  withinDocs(g, docs); assert.equal(g.s.palletCfg!.open, undefined); shape(g);
});
test('A1-50: collaudo, seme 124 sequenza 195 → 14 di 15 partono in 3 uscite, la 0007 letta in cella: le 14 x, open vuoto', () => {
  const g = giornata(); const A = g.L1, B = g.L2;
  const pal: [number, [string, number][]][] = [[1, [[A, 30]]], [2, [[A, 18], [B, 10]]], [3, [[A, 40], [B, 18]]], [4, [[A, 18]]], [5, [[A, 54]]], [6, [[A, 24], [B, 24]]], [7, [[A, 36]]], [8, [[A, 36]]], [9, [[A, 18], [B, 30]]], [10, [[A, 24]]], [11, [[A, 40], [B, 10]]], [12, [[A, 10], [B, 40]]], [13, [[A, 40]]], [14, [[B, 54]]], [15, [[A, 10]]]];
  const o = ordine(g, [[A, 398], [B, 186]], pal);
  const docs: [string, number][][] = [[[A, 262], [B, 112]], [[A, 72], [B, 24]], [[A, 28], [B, 50]]];
  dispatch(g, o.id, docs[0]); again(g, o.id); dispatch(g, o.id, docs[1], AFTER); again(g, o.id); dispatch(g, o.id, docs[2], '2026-12-15T10:30:00.000Z');
  cella(g, [P(7), 'LB07'], '2026-12-15T11:00:00.000Z');
  assert.equal(get(g.s, 7).s, 'c');
  for (const [n] of pal) if (n !== 7) assert.equal(get(g.s, n).s, 'x', `P${n}`);
  withinDocs(g, docs); assert.equal(g.s.palletCfg!.open, undefined); shape(g);
});
test('A1-51: caso peggiore, 40 pedane tutte diverse e 3 uscite senza divisione esatta → si ferma al tetto di passi, dubbio (10 ms solo con TEMPI=1)', () => {
  const g = giornata(); const A = g.L1, B = g.L2;
  // 40 classi diverse (miste e no), documenti che non si possono dividere esattamente: la ricerca arriva al tetto.
  const pal: [number, [string, number][]][] = Array.from({ length: 40 }, (_, i) => [10 + i, i % 3 === 0 ? [[A, 11 + i], [B, 7 + i]] : i % 3 === 1 ? [[A, 13 + 2 * i]] : [[B, 17 + i]]] as [number, [string, number][]]);
  const sum = (id: string) => pal.reduce((t, [, r]) => t + (r.find(([x]) => x === id)?.[1] ?? 0), 0);
  const o = ordine(g, [[A, sum(A)], [B, sum(B)]], pal);
  const docs: [string, number][][] = [[[A, 401], [B, 333]], [[A, 257], [B, 199]], [[A, 101], [B, 97]]];
  dispatch(g, o.id, docs[0]); again(g, o.id); dispatch(g, o.id, docs[1], AFTER); again(g, o.id);
  const base = structuredClone(g.s);
  const times: number[] = []; let steps = 0;
  for (let i = 0; i < 110; i++) {
    const s = structuredClone(base); const t = performance.now();
    steps = settleOrder(s, o.id, DAY, [], { e: 3, r: new Map(docs[2]) });
    if (i >= 10) times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  console.log(`A1-51: passi ${steps}, mediana ${times[50].toFixed(2)} ms, 99% ${times[98].toFixed(2)} ms, massimo ${times[99].toFixed(2)} ms`);
  // Sempre: la ricerca arriva al tetto fisso e si ferma lì (passi = tetto + 1), nessuna pedana parte. La soglia dei 10 ms
  // solo con TEMPI=1 (a PC libero), come A1-45.
  assert.equal(steps, SETTLE_MAX_STEPS + 1);
  const after = structuredClone(base); settleOrder(after, o.id, DAY, [], { e: 3, r: new Map(docs[2]) });
  assert.ok(after.pallets!.every(p => p.s !== 'x' || p.c === P(91) || base.pallets!.find(b => b.c === p.c)?.s === 'x'));
  if (process.env.TEMPI === '1') assert.ok(times[50] < 10 && times[98] < 10, `mediana ${times[50].toFixed(2)} ms, 99% ${times[98].toFixed(2)} ms`);
});
test('A1-47: uscita 54 con 0003 54 in uscita e una pedana 54 in cella → 0003 x e1', () => {
  const g = giornata(); const o = ordine(g, L(g, 54), [[3, L(g, 54)]], [[4, L(g, 54), 'LA02']]); dispatch(g, o.id, L(g, 54));
  assert.equal(get(g.s, 3).s, 'x'); assert.equal(get(g.s, 3).e, 1); assert.equal(get(g.s, 4).s, 'c');
});
test('A1-48: interruttore spento, due uscite → niente pedane, niente open', () => {
  const g = giornata(false);
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: 108 }] } });
  const o = g.s.orders.at(-1)!; g.s = act(g.s, { type: 'order.prepare', orderId: o.id });
  dispatch(g, o.id, L(g, 54)); again(g, o.id); dispatch(g, o.id, L(g, 54), AFTER);
  assert.equal(g.s.pallets, undefined); assert.equal(g.s.palletCfg, undefined);
});

// ---------- D1, vita del segno st/sc ----------
function storno() {
  const g = giornata(); const o = ordine(g, L(g, 54), [[3, L(g, 54)]], [[4, L(g, 54), 'LA02']]);
  dispatch(g, o.id, L(g, 54)); notLeft(g, o.id, 1); return { g, o };
}
const block = (g: G, n: number) => { g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: n }, AFTER); };
const bip1 = (g: G, n: number) => cella(g, [P(n)])[0];
test('D1t-1: «Non parte più» → A c st=1, sc L1 54; bloccati 54', () => {
  const { g } = storno(); const a = get(g.s, 3);
  assert.equal(a.st, 1); assert.deepEqual(a.sc, L(g, 54)); assert.equal(g.s.lots.find(l => l.id === g.L1)!.blocked, 54); shape(g);
});
test('D1t-2/3: A letta → FERMO 3 bip; B letta → 1 bip', () => {
  const { g } = storno(); assert.equal(bip1(g, 3).bip, 3); assert.equal(bip1(g, 4).bip, 1);
});
test('D1t-4: ufficio sblocca → A senza st e sc; stornoCartons 0', () => {
  const { g } = storno(); block(g, 0);
  assert.equal(get(g.s, 3).st, undefined); assert.equal(get(g.s, 3).sc, undefined); assert.equal(stornoCartons(g.s, g.L1), 0);
});
test('D1t-5/7: dopo lo sblocco, blocco nuovo di 30 → A e B avviso giallo «30 cartoni…», 2 bip, nessun FERMO', () => {
  const { g } = storno(); block(g, 0); block(g, 30);
  for (const n of [4, 3]) { const st = bip1(g, n); assert.equal(st.bip, 2, `P${n}`); assert.match(st.card.warn ?? '', /^30 cartoni/); assert.notEqual(st.card.kind, 'fermo'); }
});
test('D1t-6: dopo lo sblocco, blocco nuovo di 60 → l’avviso dice 60', () => {
  const { g } = storno(); block(g, 0); block(g, 60);
  assert.match(bip1(g, 4).card.warn ?? '', /^60 cartoni/);
});
test('D1t-8: senza sblocco, ufficio porta a 60 → B «6 cartoni»', () => {
  const { g } = storno(); block(g, 60); assert.match(bip1(g, 4).card.warn ?? '', /^6 cartoni/);
});
test('D1t-9: ufficio porta il blocco da 54 a 30 → stornoCartons 30; B nessun avviso; A FERMO', () => {
  const { g } = storno(); block(g, 30);
  assert.equal(stornoCartons(g.s, g.L1), 30); assert.equal(bip1(g, 4).bip, 1); assert.equal(bip1(g, 3).bip, 3);
});
test('D1t-10: Sposta 54 da A (stornata) a B → B sc 54 su 108: avviso giallo 2 bip «54 cartoni», non FERMO', () => {
  const { g } = storno(); g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(4), n: 54, lot: g.L1 }, AFTER);
  assert.deepEqual(get(g.s, 4).sc, L(g, 54));
  const st = bip1(g, 4); assert.equal(st.bip, 2); assert.match(st.card.warn ?? '', /^54 cartoni/);
});
test('D1t-11: Sposta 10 da A a B → A sc 44 FERMO; B sc 10 avviso giallo', () => {
  const { g } = storno(); g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(4), n: 10, lot: g.L1 }, AFTER);
  assert.deepEqual(get(g.s, 3).sc, L(g, 44)); assert.deepEqual(get(g.s, 4).sc, L(g, 10));
  assert.equal(bip1(g, 3).bip, 3); const b = bip1(g, 4); assert.equal(b.bip, 2); assert.match(b.card.warn ?? '', /^10 cartoni/);
});
test('D1t-22: come 10, Pedane da sistemare → B ha l’avviso giallo «54 cartoni…» (conto), mai FERMO', () => {
  const { g } = storno(); g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(4), n: 54, lot: g.L1 }, AFTER);
  const b = issues(g).filter(i => i.code === P(4));
  assert.ok(b.some(i => i.kind === 'conto' && /54 cartoni di questo lotto sono bloccati/.test(i.text)), JSON.stringify(b));
  assert.ok(!b.some(i => i.kind === 'fermo'));
});
test('D1t-23: come 11, poi il blocco scende a 5 → B in cella e in Pedane da sistemare dice «5 cartoni», non 10', () => {
  const { g } = storno(); g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(4), n: 10, lot: g.L1 }, AFTER); block(g, 5);
  assert.match(bip1(g, 4).card.warn ?? '', /^5 cartoni/);
  assert.ok(issues(g).some(i => i.code === P(4) && i.kind === 'conto' && /: 5 cartoni di questo lotto/.test(i.text)));
});
test('D1t-12: Sposta 10 da A a PEDANA NUOVA → nuova sc 10, FERMO', () => {
  const { g } = storno(); g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(91), n: 10, lot: g.L1 }, AFTER);
  assert.deepEqual(get(g.s, 91).sc, L(g, 10)); assert.equal(bip1(g, 91).bip, 3);
});
test('D1t-13: Sposta 10 da B (buona) ad A → A sc 54 su 64: avviso giallo; B niente', () => {
  const { g } = storno(); g.s = act(g.s, { type: 'pallet.move', from: P(4), to: P(3), n: 10, lot: g.L1 }, AFTER);
  assert.deepEqual(get(g.s, 3).sc, L(g, 54)); assert.equal(get(g.s, 4).sc, undefined);
  assert.equal(bip1(g, 3).bip, 2); assert.equal(bip1(g, 4).bip, 1);
});
function carta(g: G, n: number) {
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: n }] } });
  const o2 = g.s.orders.at(-1)!; g.s = act(g.s, { type: 'order.prepare', orderId: o2.id }, AFTER); return o2;
}
test('D1t-14: partenza a carta 54 con A (stornata) e B → parte B; A resta FERMO; B mai FERMO', () => {
  const { g } = storno(); const o2 = carta(g, 54); dispatch(g, o2.id, L(g, 54), '2026-12-15T11:00:00.000Z');
  assert.equal(get(g.s, 4).s, 'x'); assert.equal(get(g.s, 3).s, 'c'); assert.deepEqual(get(g.s, 3).r, L(g, 54));
  assert.equal(bip1(g, 3).bip, 3);
});
test('D1t-16: guidato con A e B → propone B, mai A', () => {
  const { g } = storno();
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: 54 }] } });
  const o2 = g.s.orders.at(-1)!;
  assert.equal(cella(g, [orderSheetCode(o2)])[0].card.code, P(4));
});
test('D1t-18: Annulla dopo Sposta 10 fra due pedane stornate → sc di tutte e due come prima', () => {
  const { g } = storno();
  g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(91), n: 20, lot: g.L1 }, AFTER);
  const prev = structuredClone(g.s.pallets!.filter(p => p.c === P(3) || p.c === P(91)));
  g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(91), n: 10, lot: g.L1 }, '2026-12-15T10:01:00.000Z');
  const cur = structuredClone(g.s.pallets!.filter(p => p.c === P(3) || p.c === P(91)));
  g.s = act(g.s, { type: 'pallet.undo', at: '2026-12-15T10:01:00.000Z', prev, cur }, '2026-12-15T10:01:30.000Z');
  assert.deepEqual(get(g.s, 3).sc, L(g, 34)); assert.deepEqual(get(g.s, 91).sc, L(g, 20));
});
test('D1t-19: Annulla dopo Sposta da A (stornata) a B → B senza sc, A sc 54', () => {
  const { g } = storno();
  const prev = structuredClone(g.s.pallets!.filter(p => p.c === P(3) || p.c === P(4)));
  g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(4), n: 10, lot: g.L1 }, AFTER);
  const cur = structuredClone(g.s.pallets!.filter(p => p.c === P(3) || p.c === P(4)));
  g.s = act(g.s, { type: 'pallet.undo', at: AFTER, prev, cur }, '2026-12-15T10:00:30.000Z');
  assert.equal(get(g.s, 4).sc, undefined); assert.deepEqual(get(g.s, 3).sc, L(g, 54));
});
test('D1t-20: candidate q e «Non parte più» → st e sc su tutte', () => {
  const { g, o } = caso30(); g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'PROVA' }, AFTER); notLeft(g, o.id, 1);
  for (const n of [3, 4, 5]) { assert.equal(get(g.s, n).st, 1); assert.deepEqual(get(g.s, n).sc, get(g.s, n).r); }
});

// ---------- A1-3b, uscite divise per codice e poi «Non parte più» (ricontrollo dati 89c, difetto 1) ----------
/** Riga 31 e poi «Non parte più» di un'uscita: il gestionale non sa quali pedane sono tornate. */
function caso31NonParte(n: number) {
  const { g, o } = caso30(); again(g, o.id); dispatch(g, o.id, L(g, 54), AFTER);
  // Le due uscite coprono tutto l'ordine: è già chiuso, «Non parte più» si dà subito.
  notLeft(g, o.id, n);
  return { g, o };
}
test('A1-3b-1: uscite 1 e 2 divise per codice, «Non parte più» uscita 2 → nessun FERMO a caso: tutte q=1 con st=2, open e1 54', () => {
  const { g } = caso31NonParte(2);
  assert.deepEqual(exitsOf(g), { '03': 'kq1', '04': 'kq1', '05': 'kq1' }); assert.deepEqual(openOf(g), ['1:54']);
  for (const n of [3, 4, 5]) assert.equal(get(g.s, n).st, 2, `P${n}`);
  // Nessuna pedana in cella con il FERMO: quale sia tornata lo dice la lettura in cella.
  assert.equal(g.s.pallets!.filter(p => p.s === 'c' || p.s === 'n').filter(p => p.c !== P(91)).length, 0);
  assert.ok(issues(g).length > 0); shape(g);
});
test('A1-3b-2: poi 0003 letta in cella → 0003 FERMO in cella, 0004+0005 partite con l’uscita 1', () => {
  const { g } = caso31NonParte(2);
  const st = cella(g, [P(3), 'LB03']);
  assert.deepEqual(exitsOf(g), { '03': 'c', '04': 'x1', '05': 'x1' }); assert.equal(g.s.palletCfg!.open, undefined);
  assert.equal(get(g.s, 3).st, 2); assert.equal(get(g.s, 4).st, undefined); assert.equal(get(g.s, 5).st, undefined);
  const again3 = nextStep(g.s, [{ at: AFTER, code: P(3), esito: 'ok' } as PalletRead], { now: AFTER });
  assert.equal(again3.bip, 3, JSON.stringify(st.at(-1)?.card)); shape(g);
});
test('A1-3b-3: poi 0004 letta in cella → 0003 partita con l’uscita 1, 0004 FERMO; 0005 «non partita · Scarica» con st, letta in cella dà il FERMO', () => {
  const { g } = caso31NonParte(2);
  cella(g, [P(4), 'LB04']);
  assert.equal(get(g.s, 3).s, 'x'); assert.equal(get(g.s, 3).e, 1); assert.equal(get(g.s, 4).s, 'c'); assert.equal(get(g.s, 4).st, 2);
  assert.equal(get(g.s, 5).s, 'k'); assert.equal(get(g.s, 5).st, 2);
  assert.equal(get(g.s, 5).q, undefined); assert.match(audit(g), /…0005 caricata ma non partita/);
  // Come ogni pedana «caricata ma non partita» (A1-32): si toglie con «Scarica»; letta in cella dà subito il FERMO.
  const st5 = cella(g, [P(5)]);
  assert.equal(st5[0].bip, 3); assert.equal(st5[0].card?.kind, 'fermo'); shape(g);
});
test('A1-3b-4: «Non parte più» uscita 1 dopo la divisione per codice → nessun FERMO a caso, tutte q=2 con st=1', () => {
  const { g } = caso31NonParte(1);
  assert.deepEqual(exitsOf(g), { '03': 'kq2', '04': 'kq2', '05': 'kq2' }); assert.deepEqual(openOf(g), ['2:54']);
  for (const n of [3, 4, 5]) assert.equal(get(g.s, n).st, 1, `P${n}`);
});
test('A1-3b-5: le candidate con st non contano fra i cartoni stornati: il blocco resta effettivo per le pedane buone (avviso giallo)', () => {
  const { g } = caso31NonParte(2);
  // Blocco del lotto = 54 (lo storno). Nessuna pedana è sicuramente tornata: la merce bloccata è «da trovare».
  assert.equal(stornoCartons(g.s, g.L1), 0);
});
test('A1-3b-6: pedane uguali divise per codice, «Non parte più» uscita 1 → l’uscita 2 riprende le sue pedane, non le uguali dell’uscita 1', () => {
  // 0003 54, 0004 54 (uguali), 0005 30, 0006 24: uscita 1 = 54, uscita 2 = 54 + 30 + 24. Per codice: 0003 → e1, 0004 + 0005 + 0006 → e2
  // oppure 0005 + 0006 → e1. Se dopo «Non parte più» dell'uscita 1 l'uscita 2 ha una divisione sola, tiene le pedane che aveva.
  const g = giornata(); const o = ordine(g, L(g, 162), [[3, L(g, 54)], [4, L(g, 54)], [5, L(g, 30)], [6, L(g, 24)]]);
  dispatch(g, o.id, L(g, 54)); again(g, o.id); dispatch(g, o.id, L(g, 108), AFTER);
  const before = exitsOf(g);
  notLeft(g, o.id, 1);
  for (const [c, v] of Object.entries(before)) if (v === 'x2') assert.equal(exitsOf(g)[c].startsWith('x2') || exitsOf(g)[c].startsWith('kq2'), true, `${c}: ${exitsOf(g)[c]}`);
  shape(g);
});
