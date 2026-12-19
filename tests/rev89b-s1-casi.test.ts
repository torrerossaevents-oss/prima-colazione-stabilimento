/**
 * Revisione PR #89, secondo giro del reparto, gruppo s1 (18/12/2026): tabelle dei casi A1 (uscita parziale senza
 * indovinare), D1 (pedane tornate da «Non parte più»), M4 (avviso giallo nel prendere una parte) e bassi del dominio.
 * Ogni riga della tabella è una prova; tutto passa da applyAction e nextStep, come l'iPad e l'ufficio. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { palletIssues } from '../lib/pallets-issues.ts';
import { lotBlock } from '../lib/pallets-move.ts';
import { checkPalletShape, PAPER_GONE, type CellPallet, type PalletRead } from '../lib/pallets.ts';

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
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: lines.map(([lotId, quantity]) => ({ lotId, quantity })) } });
  const o = g.s.orders.at(-1)!;
  // Il lotto ha esattamente i cartoni delle pedane: il conto del lotto parte giusto.
  const sum = new Map<string, number>();
  for (const [, r] of [...k, ...cella.map(([n, r]) => [n, r] as [number, [string, number][]])]) for (const [id, n] of r) sum.set(id, (sum.get(id) ?? 0) + n);
  for (const [id, n] of sum) { const q = g.s.lots.find(l => l.id === id)!.quantity; if (q !== n) g.s = act(g.s, { type: 'lot.adjust', lotId: id, delta: n - q, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' }); }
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

// ---------- A1 ----------
test('A1-1: A 54, uscita 54 → A x e1', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 54]], [[3, [[g.L1, 54]]]]);
  dispatch(g, o.id, [[g.L1, 54]]);
  assert.equal(get(g.s, 3).s, 'x'); assert.equal(get(g.s, 3).e, 1); shape(g);
});

test('A1-2: A 54 + B 54, uscita 108 → tutte e due x', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 108]], [[3, [[g.L1, 54]]], [4, [[g.L1, 54]]]]);
  dispatch(g, o.id, [[g.L1, 108]]);
  assert.equal(get(g.s, 3).s, 'x'); assert.equal(get(g.s, 4).s, 'x');
  assert.equal(g.s.palletCfg!.open, undefined);
});

function caso3() {
  const g = giornata(); const o = ordine(g, [[g.L1, 108]], [[3, [[g.L1, 54]]], [4, [[g.L1, 54]]]]);
  dispatch(g, o.id, [[g.L1, 54]]);
  return { g, o };
}
test('A1-3: A 54 + B 54, uscita 54 → A x e1, B k «non partita»', () => {
  const { g } = caso3();
  assert.equal(get(g.s, 3).s, 'x'); assert.equal(get(g.s, 3).e, 1);
  assert.equal(get(g.s, 4).s, 'k'); assert.equal(get(g.s, 4).q, undefined);
  assert.ok(issues(g).some(i => /…0004 caricata ma non partita con l’uscita 1/.test(i.text)));
});

test('A1-4: come 3, poi A letta in cella + posto → A c LA03, B x e1, nessun avviso di conto', () => {
  const { g } = caso3();
  const steps = cella(g, [P(3), 'LA03']);
  assert.equal(steps[0].bip, 2); assert.match(steps[0].card.warn ?? '', /risulta partita con l’uscita 1/);
  assert.equal(get(g.s, 3).s, 'c'); assert.equal(get(g.s, 3).l, 'LA03'); assert.equal(get(g.s, 3).e, undefined);
  assert.equal(get(g.s, 4).s, 'x'); assert.equal(get(g.s, 4).e, 1);
  assert.deepEqual(recount(g), []); assert.equal(issues(g).filter(i => /non partita|quali/.test(i.text)).length, 0); shape(g);
});

test('A1-5: A 54 + B 24, uscita 24 → B x, A k', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 78]], [[3, [[g.L1, 54]]], [4, [[g.L1, 24]]]]);
  dispatch(g, o.id, [[g.L1, 24]]);
  assert.equal(get(g.s, 4).s, 'x'); assert.equal(get(g.s, 3).s, 'k'); assert.equal(get(g.s, 3).q, undefined);
});

function caso6() {
  const g = giornata(); const o = ordine(g, [[g.L1, 108]], [[3, [[g.L1, 54]]], [4, [[g.L1, 30]]], [5, [[g.L1, 24]]]]);
  dispatch(g, o.id, [[g.L1, 54]]);
  return { g, o };
}
test('A1-6: 54 + 30 + 24, uscita 54 → nessuna partita, tutte q=1, open 54, un avviso «quali sono partite?», conto giusto', () => {
  const { g, o } = caso6();
  for (const n of [3, 4, 5]) { assert.equal(get(g.s, n).s, 'k'); assert.equal(get(g.s, n).q, 1); }
  assert.deepEqual(g.s.palletCfg!.open, [{ o: o.id, e: 1, r: [[g.L1, 54]] }]);
  const which = issues(g).filter(i => /quali sono partite/.test(i.text));
  assert.equal(which.length, 1); assert.match(which[0].text, /…0003, …0004, …0005/); assert.match(which[0].remedy ?? '', /leggi/i);
  assert.deepEqual(recount(g), []);
  assert.equal(issues(g).filter(i => /non partita con/.test(i.text)).length, 0);
  assert.doesNotMatch(g.s.audit.at(-1)!.detail, /: conta/);
  shape(g);
});

test('A1-7: come 6, poi 0003 letta + posto → 0003 c; 0004 e 0005 x e1; open vuoto; avviso sparito', () => {
  const { g } = caso6();
  const steps = cella(g, [P(3), 'LA07']);
  assert.equal(steps[0].bip, 2); assert.match(steps[0].card.warn ?? '', /Da confermare/);
  assert.equal(get(g.s, 3).s, 'c'); assert.equal(get(g.s, 3).q, undefined);
  for (const n of [4, 5]) { assert.equal(get(g.s, n).s, 'x'); assert.equal(get(g.s, n).e, 1); assert.equal(get(g.s, n).q, undefined); }
  assert.equal(g.s.palletCfg!.open, undefined);
  assert.equal(issues(g).filter(i => /quali sono partite/.test(i.text)).length, 0);
  assert.deepEqual(recount(g), []); shape(g);
});

test('A1-8: come 6, poi 0004 letta + posto → 0003 x e1; 0005 senza q, «non partita»', () => {
  const { g } = caso6();
  cella(g, [P(4), 'LA07']);
  assert.equal(get(g.s, 4).s, 'c');
  assert.equal(get(g.s, 3).s, 'x'); assert.equal(get(g.s, 3).e, 1);
  assert.equal(get(g.s, 5).s, 'k'); assert.equal(get(g.s, 5).q, undefined);
  assert.equal(g.s.palletCfg!.open, undefined);
  assert.ok(issues(g).some(i => /…0005 caricata ma non partita/.test(i.text)));
  assert.deepEqual(recount(g), []);
});

test('A1-9: A 54 + B 24, uscita 60 (taglio) → A e B q=1, open 60, nessun «conta»', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 78]], [[3, [[g.L1, 54]]], [4, [[g.L1, 24]]]]);
  dispatch(g, o.id, [[g.L1, 60]]);
  assert.equal(get(g.s, 3).q, 1); assert.equal(get(g.s, 4).q, 1);
  assert.deepEqual(get(g.s, 4).r, [[g.L1, 24]]);
  assert.deepEqual(g.s.palletCfg!.open, [{ o: o.id, e: 1, r: [[g.L1, 60]] }]);
  assert.doesNotMatch(g.s.audit.at(-1)!.detail, /: conta/);
  assert.deepEqual(recount(g), []);
});

test('A1-10: come 9, poi B letta + posto → B c, A x e1, 6 cartoni con la regola a carta (da B)', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 78]], [[3, [[g.L1, 54]]], [4, [[g.L1, 24]]]]);
  dispatch(g, o.id, [[g.L1, 60]]);
  cella(g, [P(4), 'LA07']);
  assert.equal(get(g.s, 3).s, 'x'); assert.equal(get(g.s, 3).e, 1);
  assert.equal(get(g.s, 4).s, 'c'); assert.deepEqual(get(g.s, 4).r, [[g.L1, 18]]);
  assert.equal(g.s.palletCfg!.open, undefined);
  assert.deepEqual(recount(g), []);
});

test('A1-12: mista M (L1 30 + L2 24), uscita solo L1 30 → M resta k con L2 24, «conta» (come prima)', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 30], [g.L2, 24]], [[3, [[g.L1, 30], [g.L2, 24]]]]);
  dispatch(g, o.id, [[g.L1, 30]]);
  assert.equal(get(g.s, 3).s, 'k'); assert.deepEqual(get(g.s, 3).r, [[g.L2, 24]]); assert.equal(get(g.s, 3).q, undefined);
  assert.match(g.s.audit.at(-1)!.detail, /30 cartoni partiti da …0003: conta/);
});

test('A1-13: nessuna k; A c 54 LA03, B c 54 LA04; uscita 54 → A x a carta', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 54]], [], [[3, [[g.L1, 54]], 'LA03'], [4, [[g.L1, 54]], 'LA04']]);
  dispatch(g, o.id, [[g.L1, 54]]);
  assert.equal(get(g.s, 3).s, 'x'); assert.equal(get(g.s, 3).why, PAPER_GONE); assert.equal(get(g.s, 4).s, 'c');
});

test('A1-16: A x e1 senza k dell’ordine, letta in cella + posto → A c; avviso «riconta»', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 54]], [[3, [[g.L1, 54]]]]);
  dispatch(g, o.id, [[g.L1, 54]]);
  cella(g, [P(3), 'LA07']);
  assert.equal(get(g.s, 3).s, 'c'); assert.equal(get(g.s, 3).e, undefined); assert.equal(get(g.s, 3).o, undefined);
  assert.equal(g.s.palletCfg!.open, undefined);
  // Il lotto è a zero: l'avviso è «non è più in giacenza: conta la pedana» (goneLotIssues), mai una differenza in silenzio.
  assert.ok(issues(g).some(i => i.code === P(3) || /…0003|riconta/.test(i.text)), JSON.stringify(issues(g)));
});

test('A1-17: A x a carta letta in cella + posto → A c, why tolto; avviso «riconta»', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 54]], [], [[3, [[g.L1, 54]], 'LA03'], [4, [[g.L1, 54]], 'LA04']]);
  dispatch(g, o.id, [[g.L1, 54]]);
  cella(g, [P(3), 'LA05']);
  assert.equal(get(g.s, 3).s, 'c'); assert.equal(get(g.s, 3).why, undefined);
  assert.equal(recount(g).length, 1);
});

test('A1-18: 54, 54, 30, 24 k, uscita 54 → tutte e quattro q=1', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 162]], [[3, [[g.L1, 54]]], [4, [[g.L1, 54]]], [5, [[g.L1, 30]]], [6, [[g.L1, 24]]]]);
  dispatch(g, o.id, [[g.L1, 54]]);
  for (const n of [3, 4, 5, 6]) { assert.equal(get(g.s, n).s, 'k'); assert.equal(get(g.s, n).q, 1); }
});

test('A1-20: come 6, poi pronto annullato → tutte c senza q; open tolto', () => {
  const { g, o } = caso6();
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id }, AFTER);
  g.s = act(g.s, { type: 'order.unprepare', orderId: o.id, reason: 'PROVA' }, AFTER);
  for (const n of [3, 4, 5]) { assert.equal(get(g.s, n).s, 'c'); assert.equal(get(g.s, n).q, undefined); }
  assert.equal(g.s.palletCfg!.open, undefined); shape(g);
});

test('A1-22: come 6, carico guidato legge 0004 → «già caricata», 1 bip', () => {
  const { g, o } = caso6();
  // Il Foglio di carico era già letto prima della partenza: il carico guidato resta su quell'ordine.
  const steps = cella(g, [P(4)], AFTER, o.id);
  assert.equal(steps[0].bip, 1, JSON.stringify(steps[0])); assert.match(steps[0].card.title, /già caricata/);
});

test('A1-23: interruttore spento → nessun q, nessun open', () => {
  const g = giornata(false);
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: 108 }] } });
  const o = g.s.orders.at(-1)!; g.s = act(g.s, { type: 'order.prepare', orderId: o.id });
  dispatch(g, o.id, [[g.L1, 54]]);
  assert.equal(g.s.pallets, undefined); assert.equal(g.s.palletCfg, undefined);
});

// ---------- D1 ----------
function storno() {
  const g = giornata(); const o = ordine(g, [[g.L1, 54]], [[3, [[g.L1, 54]]]], [[4, [[g.L1, 54]], 'LA02']]);
  dispatch(g, o.id, [[g.L1, 54]]);
  g.s = act(g.s, { type: 'order.notLeft', orderId: o.id, n: 1, mode: 'never', reason: 'Cliente chiuso PROVA' }, AFTER);
  return { g, o };
}
test('D1-1: «Non parte più» → A c LA01 st=1; lotto 108, bloccati 54', () => {
  const { g } = storno();
  const a = get(g.s, 3); assert.equal(a.s, 'c'); assert.equal(a.l, 'LA01'); assert.equal(a.st, 1);
  const lot = g.s.lots.find(l => l.id === g.L1)!; assert.equal(lot.quantity, 108); assert.equal(lot.blocked, 54);
  shape(g);
});
test('D1-2: A letta da sola → FERMO rosso, 3 bip, «portala al posto BLOCCATI»; il posto si può leggere', () => {
  const { g } = storno();
  const steps = cella(g, [P(3), 'LA09']);
  assert.equal(steps[0].bip, 3); assert.equal(steps[0].card.kind, 'fermo'); assert.match(steps[0].card.title, /non partita con l’uscita 1.*BLOCCATI/);
  assert.equal(get(g.s, 3).l, 'LA09');
});
test('D1-3/4: nel carico guidato A dà FERMO; il guidato propone B, senza avviso giallo', () => {
  const { g } = storno();
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: 54 }] } });
  const o2 = g.s.orders.at(-1)!;
  const steps = cella(g, [orderSheetCode(o2), P(3)]);
  assert.equal(steps[0].card.code, P(4)); assert.equal(steps[1].bip, 3);
  const b = cella(g, [orderSheetCode(o2), P(4)]);
  assert.equal(b[1].bip, 1); assert.equal(b[1].card.warn, undefined);
  assert.equal(lotBlock(g.s, g.L1), 'no');
});
test('D1-5: B partita (lotto 54, bloccati 54) → nessun FERMO su altre pedane; A sempre FERMO', () => {
  const { g } = storno();
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: 54 }] } });
  const o2 = g.s.orders.at(-1)!;
  cella(g, [orderSheetCode(o2), P(4)]);
  g.s = act(g.s, { type: 'order.prepare', orderId: o2.id }, AFTER);
  dispatch(g, o2.id, [[g.L1, 54]], '2026-12-15T11:00:00.000Z');
  assert.equal(get(g.s, 4).s, 'x');
  g.s = { ...g.s, pallets: [...g.s.pallets!, { c: P(8), s: 'c', r: [[g.L2, 10]], l: 'LA08', d: DAY } as CellPallet] };
  assert.equal(cella(g, [P(8)])[0].bip, 1);
  assert.equal(cella(g, [P(3)])[0].bip, 3);
});
test('D1-6: ufficio sblocca il lotto → A senza FERMO', () => {
  const { g } = storno();
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 0 }, AFTER);
  assert.equal(g.s.lots.find(l => l.id === g.L1)!.blocked, 0);
  assert.equal(cella(g, [P(3)])[0].bip, 1);
});
test('D1-7: bloccati 60 (54 stornati + 6 dall’ufficio) → B avviso giallo «6 cartoni bloccati», 2 bip', () => {
  const { g } = storno();
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 60 }, AFTER);
  const st = cella(g, [P(4)])[0];
  assert.equal(st.bip, 2); assert.match(st.card.warn ?? '', /^6 cartoni/);
});
test('D1-12: candidate q=1 e «Non parte più» → tutte c con st=1, FERMO su tutte, open tolto', () => {
  const { g, o } = caso6();
  g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'PROVA' }, AFTER);
  g.s = act(g.s, { type: 'order.notLeft', orderId: o.id, n: 1, mode: 'never', reason: 'Cliente chiuso PROVA' }, AFTER);
  for (const n of [3, 4, 5]) { assert.equal(get(g.s, n).s, 'c'); assert.equal(get(g.s, n).st, 1); assert.equal(get(g.s, n).q, undefined); }
  assert.equal(g.s.palletCfg!.open, undefined);
  assert.equal(cella(g, [P(5)])[0].bip, 3);
});
test('D1-13: Sposta da A (st) a un foglio PEDANA NUOVA → la nuova ha st=1, FERMO', () => {
  const { g } = storno();
  g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(91), n: 10, lot: g.L1 }, AFTER);
  assert.equal(get(g.s, 91).st, 1);
  assert.equal(cella(g, [P(91)])[0].bip, 3);
});

// ---------- M4 ----------
test('M4-2/3: pedana 54 di L1 in parte bloccato, l’ordine vuole 30 → «Leggi un foglio PEDANA NUOVA» con avviso, 2 bip, gesto aperto; poi foglio → Sposta 30, avviso, 2 bip', () => {
  const g = giornata();
  g.s = { ...g.s, pallets: [...g.s.pallets!, { c: P(3), s: 'c', r: [[g.L1, 54]], l: 'LA01', d: DAY } as CellPallet] };
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 6 });
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: 30 }] } });
  const o = g.s.orders.at(-1)!;
  const steps = cella(g, [orderSheetCode(o), P(3), P(91)]);
  assert.equal(steps[1].bip, 2); assert.match(steps[1].card.warn ?? '', /6 cartoni/); assert.equal(steps[1].reads.length, 1);
  assert.equal(steps[2].bip, 2); assert.match(steps[2].card.warn ?? '', /6 cartoni/);
  assert.deepEqual(get(g.s, 91).r, [[g.L1, 30]]);
});

// ---------- Bassi ----------
test('Basso: «Lotto partito diverso» non cambia il lotto a una pedana partita a carta; nota', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 54]], [], [[3, [[g.L1, 54]], 'LA03']]);
  dispatch(g, o.id, [[g.L1, 54]]);
  assert.equal(get(g.s, 3).why, PAPER_GONE);
  g.s = act(g.s, { type: 'order.fixShippedLot', orderId: o.id, n: 1, fromLotId: g.L1, toLotId: g.L2, quantity: 54, reason: 'Preso il lotto sbagliato PROVA', responsible: 'Ufficio PROVA' }, AFTER);
  assert.deepEqual(get(g.s, 3).r, [[g.L1, 54]]);
  assert.match(g.s.audit.at(-1)!.detail, /…0003 era segnata partita a carta/);
});
test('Basso: «Non parte più» oltre 7 giorni (pedane in archivio) → nota chiara', () => {
  const g = giornata(); const o = ordine(g, [[g.L1, 54]], [[3, [[g.L1, 54]]]]);
  dispatch(g, o.id, [[g.L1, 54]], '2026-12-01T09:00:00.000Z');
  g.s = { ...g.s, pallets: g.s.pallets!.filter(p => p.c !== P(3)) };
  g.s = act(g.s, { type: 'order.notLeft', orderId: o.id, n: 1, mode: 'never', reason: 'Cliente chiuso PROVA' }, AFTER);
  assert.match(g.s.audit.at(-1)!.detail, /partite il 01\/12 sono già in archivio: i 54 cartoni tornati sono senza pedana\. Stampa un foglio PEDANA NUOVA e mettili al posto BLOCCATI/);
});
test('Forma: q, st e open sbagliati sono rifiutati da checkPalletShape', () => {
  assert.match(checkPalletShape({ pallets: [{ c: P(3), s: 'k', r: [], q: 0 }] } as never) ?? '', /0003/);
  assert.match(checkPalletShape({ pallets: [{ c: P(3), s: 'c', r: [], st: -1 }] } as never) ?? '', /0003/);
  assert.ok(checkPalletShape({ palletCfg: { on: true, seq: 0, blank: 0, open: [{ o: 1 }] }, pallets: [] } as never));
});

test('A1 porta pallet.unload: come 6, «Scarica» di 0004 → come il caso 8 (0003 x e1, 0005 senza q)', () => {
  const { g } = caso6();
  g.s = act(g.s, { type: 'pallet.unload', code: P(4) }, AFTER);
  assert.equal(get(g.s, 4).s, 'c'); assert.equal(get(g.s, 4).q, undefined);
  assert.equal(get(g.s, 3).s, 'x'); assert.equal(get(g.s, 3).e, 1);
  assert.equal(get(g.s, 5).q, undefined); assert.equal(g.s.palletCfg!.open, undefined);
  assert.deepEqual(recount(g), []); shape(g);
});

test('Basso Annulla: il giorno della pedana resta quello del server, mai quello mandato dall’iPad', () => {
  const g = giornata();
  g.s = { ...g.s, pallets: [...g.s.pallets!, { c: P(3), s: 'c', r: [[g.L1, 54]], l: 'LA01', d: '2026-12-14' } as CellPallet] };
  const prev = structuredClone(g.s.pallets!.filter(p => p.c === P(3) || p.c === P(91)));
  g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(91), n: 10, lot: g.L1 }, AFTER);
  const cur = structuredClone(g.s.pallets!.filter(p => p.c === P(3) || p.c === P(91)));
  const fake = prev.map(p => ({ ...p, d: '2026-01-01' }));
  g.s = act(g.s, { type: 'pallet.undo', at: AFTER, prev: fake, cur }, AFTER);
  assert.deepEqual(get(g.s, 3).r, [[g.L1, 54]]);
  assert.equal(get(g.s, 3).d, DAY);
});

// ---------- Correzione dopo il collaudo s1 (righe nuove della tabella A1: 24, 25, 26; basso R6) ----------
const goneOn = (s: State, o: string, e: number, lot: string) => (s.pallets ?? []).filter(p => p.s === 'x' && p.o === o && p.e === e).reduce((a, p) => a + (p.r.find(([x]) => x === lot)?.[1] ?? 0), 0);
const liveOf = (s: State, lot: string) => (s.pallets ?? []).filter(p => p.s === 'c' || p.s === 'n' || p.s === 'k').reduce((a, p) => a + (p.r.find(([x]) => x === lot)?.[1] ?? 0), 0);
const openOf = (s: State, lot: string) => (s.palletCfg?.open ?? []).reduce((a, x) => a + (x.r.find(([id]) => id === lot)?.[1] ?? 0), 0);

test('A1-24: oltre 12 pedane uguali (13 da 10), uscita 50 → terzo giro: una classe, divisione unica: partono le 5 con i codici più bassi', () => {
  // Cambia nel terzo giro (gruppo-t1.md, A1 punto 3: pedane con righe uguali sono una classe, si conta quante ne partono).
  const g = giornata(); const ks: [number, [string, number][]][] = []; for (let i = 3; i < 16; i++) ks.push([i, [[g.L1, 10]]]);
  const o = ordine(g, [[g.L1, 130]], ks);
  dispatch(g, o.id, [[g.L1, 50]]);
  assert.equal(goneOn(g.s, o.id, 1, g.L1), 50);
  for (let i = 3; i < 16; i++) { assert.equal(get(g.s, i).s, i < 8 ? 'x' : 'k'); assert.equal(get(g.s, i).q, undefined); }
  assert.equal(g.s.palletCfg!.open, undefined);
  assert.deepEqual(recount(g), []); shape(g);
});

test('A1-24b: oltre 12 pedane diverse (13 da 10 a 22), uscita 54 → nessuna oltre il documento, open 54', () => {
  const g = giornata(); const ks: [number, [string, number][]][] = []; for (let i = 3; i < 16; i++) ks.push([i, [[g.L1, 7 + i]]]);
  const o = ordine(g, [[g.L1, ks.reduce((a, [, r]) => a + r[0][1], 0)]], ks);
  dispatch(g, o.id, [[g.L1, 54]]);
  assert.equal(goneOn(g.s, o.id, 1, g.L1), 0);
  // Le pedane che da sole superano 54 non possono essere partite: nessuna lo è qui (la più grande è 22).
  for (let i = 3; i < 16; i++) assert.equal(get(g.s, i).q, 1);
  assert.equal(openOf(g.s, g.L1), 54);
  assert.equal(liveOf(g.s, g.L1) - openOf(g.s, g.L1), g.s.lots.find(l => l.id === g.L1)!.quantity);
  assert.deepEqual(recount(g), []); shape(g);
});

test('A1-25: come 6, poi seconda uscita del resto (54) → tutte x, ogni uscita entro il suo documento, conto giusto', () => {
  const { g, o } = caso6();
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id }, AFTER);
  dispatch(g, o.id, [[g.L1, 54]], AFTER);
  for (const n of [3, 4, 5]) { assert.equal(get(g.s, n).s, 'x', `…000${n}`); assert.equal(get(g.s, n).q, undefined); }
  assert.ok(goneOn(g.s, o.id, 1, g.L1) <= 54); assert.ok(goneOn(g.s, o.id, 2, g.L1) <= 54);
  assert.equal(goneOn(g.s, o.id, 1, g.L1) + goneOn(g.s, o.id, 2, g.L1), 108);
  assert.equal(g.s.palletCfg!.open, undefined);
  assert.equal(g.s.lots.find(l => l.id === g.L1)!.quantity, 0);
  assert.equal(issues(g).filter(i => /conta la pedana|quali sono partite|non partita/.test(i.text)).length, 0);
  shape(g);
});

test('A1-26: come 6, poi seconda uscita da 30 → 0003 x e1, 0004 x e2, 0005 k «non partita» (una sola combinazione da 84)', () => {
  const { g, o } = caso6();
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id }, AFTER);
  dispatch(g, o.id, [[g.L1, 30]], AFTER);
  assert.equal(get(g.s, 3).s, 'x'); assert.equal(get(g.s, 3).e, 1);
  assert.equal(get(g.s, 4).s, 'x'); assert.equal(get(g.s, 4).e, 2);
  assert.equal(get(g.s, 5).s, 'k'); assert.equal(get(g.s, 5).q, undefined);
  assert.equal(g.s.palletCfg!.open, undefined);
  assert.equal(liveOf(g.s, g.L1), g.s.lots.find(l => l.id === g.L1)!.quantity);
  assert.deepEqual(recount(g), []); shape(g);
});

test('Basso R6: candidata letta e poi un’altra candidata → la seconda ha la sua scheda «Da confermare», niente rifiuto sulla prima', () => {
  const { g } = caso6();
  const st = cella(g, [P(3), P(4)]);
  assert.equal(st[1].bip, 2); assert.equal(st[1].card.code, P(4)); assert.match(st[1].card.warn ?? '', /Da confermare/);
  assert.doesNotMatch(st[1].card.title, /0003/);
  // Poi il posto: torna in cella la 0004 (caso 8).
  cella(g, [P(4), 'LA07']);
  assert.equal(get(g.s, 4).s, 'c'); assert.equal(get(g.s, 3).s, 'x');
});

test('D1-16: «Annulla l’ultima» con prev senza st → st resta quello del server', () => {
  const g = giornata();
  g.s = { ...g.s, pallets: [...g.s.pallets!, { c: P(3), s: 'c', r: [[g.L1, 54]], l: 'LA01', d: DAY, st: 1 } as CellPallet] };
  // Terzo giro (D1): st vale finché il lotto è bloccato; senza blocco il dominio lo toglierebbe.
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 54 });
  // Metti al posto (una sola pedana), poi «Annulla l’ultima» con la pedana di prima mandata senza st.
  const prev = structuredClone(g.s.pallets!.filter(p => p.c === P(3)));
  g.s = act(g.s, { type: 'pallet.place', code: P(3), l: 'LA02' }, AFTER);
  const cur = structuredClone(g.s.pallets!.filter(p => p.c === P(3)));
  const fake = prev.map(p => { const { st: _st, sc: _sc, ...rest } = p; return rest; });
  g.s = act(g.s, { type: 'pallet.undo', at: AFTER, prev: fake, cur }, AFTER);
  assert.equal(get(g.s, 3).l, 'LA01');
  assert.equal(get(g.s, 3).st, 1);
});
