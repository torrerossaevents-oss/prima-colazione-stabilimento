/**
 * Ricerca: origine dei riporti (PR F, pezzo F17, 14/12/2026). Criterio 3 del giudice degli ordini parziali: nella
 * ricerca del lotto di X uscito con B si legge «di cui 40 riportati dall'ordine A del 14/12»; con due riporti dello
 * stesso articolo due voci; si legge anche con A (e con B) archiviato, perché i dati vengono da B.carried, che basta da
 * solo. Regola: la merce partita copre per prima i riporti, uscita dopo uscita (come order.cancel e linePrices).
 * Nella ricerca niente prezzi (il laboratorio la vede). Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type Order, type State } from '../lib/domain.ts';
import { partition } from '../lib/archive.ts';
import { shipmentViews } from '../lib/shipments.ts';
import {
  carriedOnExits, carriedText, recallCsv, recallLot, recallPages, recallUnknownLots, receivedThirdLine, receivedThirdText, type ExitCarried,
} from '../lib/lot-recall.ts';
import { productHistory, traceCsv, traceSaleNotes } from '../lib/trace-search.ts';

let seq = 0;
const act = (s: State, a: Action, now: string) => applyAction(s, a, { now, id: () => `${(++seq).toString(16).padStart(8, '0')}-prova`, actor: 'Ufficio PROVA', legacyDispatch: true });
const lotId = (s: State, code: string) => s.lots.find(l => l.code === code)!.id;
const short = (id: string) => id.slice(0, 8).toUpperCase();

/**
 * Cliente K dell'anagrafica (ritira). A del 14/12 (rif. del cliente «4501» se withRef): X 100, 60 in cella (261201),
 * 40 da produrre, riportati; A parte con i suoi 60. Poi entra 261210 (150). B del 21/12: X 50 + il riporto = 90, tutto
 * dal 261210, una sola uscita. twoExits: entra anche 261205 (30, scade prima), B prende 261205 30 e 261210 60 e parte in
 * due uscite (30 di 261205 il 21/12, 60 di 261210 il 22/12).
 * second: un secondo riporto (A2 del 15/12, X 35 da produrre, 30 riportati) entra anche lui in B, che chiede allora X 120.
 */
function scenario(opts: { withRef?: boolean; twoExits?: boolean; second?: boolean } = {}) {
  let s = act(initialState(), { type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, '2026-12-01T08:00:00.000Z');
  const p = s.products[0].id;
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 60 } }, '2026-12-01T08:00:00.000Z');
  s = act(s, { type: 'customer.add', customer: { code: '9101', name: 'Bar PROVA', delivery: 'ritira', phone: '045 0000000' } }, '2026-12-01T08:00:00.000Z');
  s = act(s, { type: 'carichi.update', settings: { carryEnabled: true } }, '2026-12-01T08:00:00.000Z');
  const k = s.customers![0].id;
  s = act(s, { type: 'order.create', order: { customerId: k, delivery: 'ritira', lines: [{ productId: p, quantity: 100 }], waitAll: false, ...(opts.withRef ? { customerRef: { number: '4501' } } : {}) } } as Action, '2026-12-14T09:00:00.000Z');
  const a = s.orders.at(-1)!.id;
  s = act(s, { type: 'order.carry', orderId: a, productId: p, quantity: 40 }, '2026-12-14T09:05:00.000Z');
  // A parte con i suoi 60 (261201): nessun riporto sulla sua uscita.
  s = act(s, { type: 'order.prepare', orderId: a }, '2026-12-14T10:00:00.000Z');
  s = act(s, { type: 'order.dispatch', orderId: a, documentRef: 'DDT PROVA 10' }, '2026-12-14T11:00:00.000Z');
  let a2: string | undefined;
  if (opts.second) {
    s = act(s, { type: 'order.create', order: { customerId: k, delivery: 'ritira', lines: [{ productId: p, quantity: 35 }], waitAll: false, carry: { take: [], keep: s.carryovers!.map(c => c.id), cancel: [] } } } as Action, '2026-12-15T09:00:00.000Z');
    a2 = s.orders.at(-1)!.id;
    s = act(s, { type: 'order.carry', orderId: a2, productId: p, quantity: 30 }, '2026-12-15T09:05:00.000Z');
  }
  if (opts.twoExits) s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261205', expiry: '2027-12-05', area: 'Cella PROVA', quantity: 30 } }, '2026-12-16T08:00:00.000Z');
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 150 } }, '2026-12-16T08:00:00.000Z');
  s = act(s, { type: 'order.create', order: { customerId: k, delivery: 'ritira', lines: [{ productId: p, quantity: 50 }], waitAll: true, carry: { take: s.carryovers!.map(c => c.id), keep: [], cancel: [] } } } as Action, '2026-12-21T09:00:00.000Z');
  const b = s.orders.at(-1)!.id;
  if (opts.twoExits) {
    const l1 = lotId(s, '261205'); const l2 = lotId(s, '261210');
    const second = s.orders.find(o => o.id === b)!.lines.find(l => l.lotId === l2)!.quantity;
    s = act(s, { type: 'order.prepare', orderId: b, lines: [{ lotId: l1, quantity: 30 }, { lotId: l2, quantity: 0, reason: 'cliente' }], confirmPartial: true }, '2026-12-21T09:30:00.000Z');
    s = act(s, { type: 'order.dispatch', orderId: b, documentRef: 'DDT PROVA 21', quantities: [{ lotId: l1, quantity: 30 }] }, '2026-12-21T10:00:00.000Z');
    s = act(s, { type: 'order.prepare', orderId: b }, '2026-12-22T09:30:00.000Z');
    s = act(s, { type: 'order.dispatch', orderId: b, documentRef: 'DDT PROVA 22', quantities: [{ lotId: l2, quantity: second }] }, '2026-12-22T10:00:00.000Z');
  } else {
    s = act(s, { type: 'order.prepare', orderId: b }, '2026-12-21T09:30:00.000Z');
    s = act(s, { type: 'order.dispatch', orderId: b, documentRef: 'DDT PROVA 21' }, '2026-12-21T10:00:00.000Z');
  }
  return { s, p, a, a2, b };
}
const recall = (s: State, lot: string, extra: Partial<Parameters<typeof recallLot>[0]> = {}) => recallLot({ state: s, lot, archiveIncluded: false, today: '2026-12-22', ...extra });
const strip = (list: ExitCarried[] | undefined) => (list ?? []).map(({ carryId, ...rest }) => rest);

test('criterio 3: nella riga dell’uscita di B «di cui 40 riportati dall’ordine A del 14/12»; l’uscita di A senza', () => {
  const f = scenario();
  const [row] = recall(f.s, '261210').items[0].received;
  assert.equal(row.orderId, f.b); assert.equal(row.quantity, 90);
  assert.deepEqual(strip(row.carried), [{ fromOrderId: f.a, fromDate: '2026-12-14', quantity: 40, times: 1 }]);
  assert.equal(carriedText(row.carried!), `di cui 40 riportati dall’ordine ${short(f.a)} del 14/12`);
  const [fromA] = recall(f.s, '261201').items[0].received;
  assert.equal(fromA.orderId, f.a); assert.equal(fromA.carried, undefined);
  // Ricerca per articolo: la stessa voce sulla riga di vendita di B.
  const h = productHistory({ state: f.s, productId: f.p, from: '2026-12-01', to: '2026-12-31', archiveIncluded: false, today: '2026-12-22' });
  assert.deepEqual(h.sales.map(x => [x.lot, x.orderId === f.b, x.quantity, strip(x.carried)]), [
    ['261201', false, 60, []],
    ['261210', true, 90, [{ fromOrderId: f.a, fromDate: '2026-12-14', quantity: 40, times: 1 }]],
  ]);
  assert.equal(JSON.parse(JSON.stringify(h.sales[0])).carried, undefined, 'senza riporti il campo non c’è');
  // Unione finale con F10: la schermata e il CSV della ricerca per articolo dicono il riporto (note della riga di vendita).
  assert.deepEqual(traceSaleNotes(h.sales[1]), [`di cui 40 riportati dall’ordine ${short(f.a)} del 14/12`]);
  assert.deepEqual(traceSaleNotes(h.sales[0]), []);
  assert.match(traceCsv(h), new RegExp(`uscita 1 · di cui 40 riportati dall’ordine ${short(f.a)} del 14/12`));
});

test('con il numero d’ordine del cliente: «dall’ordine n. 4501 del 14/12»', () => {
  const f = scenario({ withRef: true });
  const [row] = recall(f.s, '261210').items[0].received;
  assert.equal(row.carried![0].fromCustomerOrderNo, '4501');
  assert.equal(carriedText(row.carried!), 'di cui 40 riportati dall’ordine n. 4501 del 14/12');
});

test('due riporti dello stesso articolo: due voci, nell’ordine in cui sono entrati in B', () => {
  const f = scenario({ second: true });
  const b = f.s.orders.find(o => o.id === f.b)!;
  assert.equal(b.carried!.length, 2);
  // B chiede 120 (50 + 40 + 30), tutto dal 261210 con l’uscita 1: i 70 riportati sono due voci, nell’ordine.
  const r2 = recall(f.s, '261210').items[0].received[0];
  assert.equal(r2.quantity, 120);
  assert.deepEqual(strip(r2.carried), [
    { fromOrderId: f.a, fromDate: '2026-12-14', quantity: 40, times: 1 },
    { fromOrderId: f.a2, fromDate: '2026-12-15', quantity: 30, times: 1 },
  ]);
  assert.equal(carriedText(r2.carried!), `di cui 40 riportati dall’ordine ${short(f.a)} del 14/12, 30 riportati dall’ordine ${short(f.a2!)} del 15/12`);
});

test('due uscite: i riporti partono con la prima (30), il resto con la seconda (10)', () => {
  const f = scenario({ twoExits: true });
  const r1 = recall(f.s, '261205').items[0].received;
  const r2 = recall(f.s, '261210').items[0].received;
  assert.deepEqual(r1.map(x => [x.n, x.quantity, strip(x.carried).map(c => c.quantity)]), [[1, 30, [30]]]);
  assert.deepEqual(r2.map(x => [x.n, x.quantity, strip(x.carried).map(c => c.quantity)]), [[2, 60, [10]]]);
});

test('A archiviato: l’origine si legge lo stesso (basta B.carried); anche con B archiviato e il suo primo lotto non letto', () => {
  const f = scenario({ twoExits: true });
  // Oltre i giorni dello stato caldo, A (partito) va in archivio; i suoi lotti vuoti anche.
  const { hot, rows } = partition(f.s, '2027-01-20', { orderDays: 14 });
  assert.ok(!hot.orders.some(o => o.id === f.a), 'A è archiviato');
  const archivedOrders = rows.filter(r => r.kind === 'order').map(r => JSON.parse(r.payload) as Order);
  const archivedLotsAll = rows.filter(r => r.kind === 'lot').map(r => JSON.parse(r.payload));
  // Anche B è archiviato qui: si passa con gli ordini letti dal server.
  const fromArchive = (lot: string, lots = archivedLotsAll.filter(l => l.code === lot)) => recall(hot, lot, { archivedOrders, archivedLots: lots, archiveIncluded: true });
  const rowB = fromArchive('261210').items[0].received.find(x => x.orderId === f.b)!;
  assert.ok(archivedOrders.some(o => o.id === f.b), 'B è archiviato');
  // Il server legge solo i lotti con il codice cercato: il 261205 della prima uscita di B resta sconosciuto.
  const missing = recallUnknownLots({ state: hot, lot: '261210', archivedOrders, archivedLots: archivedLotsAll.filter(l => l.code === '261210') });
  assert.ok(!hot.lots.some(l => l.code === '261205'), 'il lotto vuoto 261205 è archiviato');
  assert.deepEqual(missing, [lotId(f.s, '261205')]);
  // Con l’articolo dei lotti sconosciuti (lettura in più del server) il conto è giusto: 10 sulla seconda uscita.
  const known = recall(hot, '261210', { archivedOrders, archivedLots: archivedLotsAll.filter(l => l.code === '261210'), archiveIncluded: true, lotProducts: Object.fromEntries(missing.map(id => [id, f.p])) });
  assert.deepEqual(strip(known.items[0].received.find(x => x.orderId === f.b)!.carried), [{ fromOrderId: f.a, fromDate: '2026-12-14', quantity: 10, times: 1 }]);
  assert.ok(rowB);
});

test('stampa e CSV del richiamo: la frase sta nella terza riga e nelle note; nessun prezzo nel risultato', () => {
  const f = scenario({ withRef: true });
  const r = recall(f.s, '261210');
  const [row] = r.items[0].received;
  assert.equal(receivedThirdLine(row), true);
  assert.match(receivedThirdText(row), /di cui 40 riportati dall’ordine n\. 4501 del 14\/12/);
  assert.match(recallCsv(r), /di cui 40 riportati dall’ordine n\. 4501 del 14\/12/);
  assert.ok(recallPages(r, { trial: false, simulation: false }).length >= 1);
  assert.doesNotMatch(JSON.stringify(r), /"price"|listDate/);
  const h = productHistory({ state: f.s, productId: f.p, from: '2026-12-01', to: '2026-12-31', archiveIncluded: false, today: '2026-12-22' });
  assert.doesNotMatch(JSON.stringify(h), /"price"|listDate/);
});

/* ---------- Prova a caso (seme fisso, 300 casi): stessa regola di un conto unità per unità ---------- */

function rng(seed: number) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; }; }

test('prova a caso, seme 20261217, 300 casi: carriedOnExits = riporti assegnati unità per unità alle uscite in ordine', () => {
  const r = rng(20261217);
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const products = ['P1', 'P2'];
  const lots = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6'];
  const productOf = (id: string) => (id === 'L9' ? undefined : Number(id.slice(1)) % 2 ? 'P1' : 'P2');
  for (let c = 0; c < 300; c++) {
    const documents: Order['documents'] = [];
    const exits = int(0, 4);
    for (let n = 1; n <= exits; n++) {
      const regs = int(1, 2); // a volte una correzione con lo stesso riferimento
      for (let k = 0; k < regs; k++) {
        const quantities = [...new Set(Array.from({ length: int(1, 3) }, () => (r() < 0.05 ? 'L9' : lots[int(0, lots.length - 1)])))].map(lotId => ({ lotId, quantity: int(0, 40) }));
        documents.push({ reference: `DDT PROVA ${c}-${n}`, at: `2026-12-${String(10 + n).padStart(2, '0')}T08:0${k}:00.000Z`, n, quantities });
      }
    }
    const carried = Array.from({ length: int(0, 4) }, (_, i) => ({ carryId: `c${i}`, fromOrderId: `o${i}`, fromDate: `2026-12-0${1 + i}`, productId: products[int(0, 1)], quantity: int(1, 60), times: int(1, 3) }));
    const order = { documents, ...(carried.length ? { carried } : {}) };
    const got = carriedOnExits(order, productOf);
    // Conto di riferimento, unità per unità: per articolo la fila delle unità partite (uscita, poi lotto) e la fila dei riporti.
    const want = new Map<string, Map<string, number>>();
    for (const p of products) {
      const units: string[] = [];
      for (const v of shipmentViews(order)) for (const q of v.quantities) if (productOf(q.lotId) === p) for (let u = 0; u < q.quantity; u++) units.push(`${v.n}|${q.lotId}`);
      const tokens: string[] = [];
      for (const x of carried.filter(y => y.productId === p)) for (let u = 0; u < x.quantity; u++) tokens.push(x.carryId);
      for (let i = 0; i < Math.min(units.length, tokens.length); i++) {
        const m = want.get(units[i]) ?? new Map<string, number>(); want.set(units[i], m); m.set(tokens[i], (m.get(tokens[i]) ?? 0) + 1);
      }
    }
    const flat = (m: Map<string, ExitCarried[]>) => [...m].map(([key, list]) => [key, list.map(x => [x.carryId, x.quantity])]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const flatWant = [...want].map(([key, m]) => [key, [...m]]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    assert.deepEqual(flat(got), flatWant, `caso ${c}`);
    // Mai più del partito della riga e mai più del riporto; l'origine copiata dalla voce.
    for (const [key, list] of got) {
      const [n, lot] = key.split('|');
      const q = shipmentViews(order).find(v => v.n === Number(n))!.quantities.find(x => x.lotId === lot)!.quantity;
      assert.ok(list.reduce((t, x) => t + x.quantity, 0) <= q, `caso ${c}: ${key}`);
      for (const x of list) { const src = carried.find(y => y.carryId === x.carryId)!; assert.deepEqual([x.fromOrderId, x.fromDate, x.times], [src.fromOrderId, src.fromDate, src.times]); }
    }
  }
});
