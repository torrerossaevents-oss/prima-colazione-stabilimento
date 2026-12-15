/**
 * Ricerca per articolo con periodo (flusso completo, pezzo F9): calcolo puro productHistory. Vendite con la data del
 * documento (numero + anno, DDT o fattura accompagnatoria, cliente, quantità, cartoni, mezzo), lavorazioni ed entrate,
 * resi; filtro del cliente; ordini d'archivio uniti senza doppioni; periodo di base 3 mesi. Più una prova a caso con
 * seme fisso (400 casi) contro un conto fatto a mano. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, todayRome, type Lot, type Order, type OrderDocument, type Session, type State } from '../lib/domain.ts';
import type { RecallMove } from '../lib/lot-recall.ts';
import { shipmentViews } from '../lib/shipments.ts';
import { productExits, productHistory, romeDay, romeDayCache, traceDefaultFrom, tracePeriod, TRACE_LATE_DAYS, TRACE_MAX_DAYS, TRACE_MAX_ROWS, type TraceInput } from '../lib/trace-search.ts';

const product = (id: string, code: string, unit = 'CRT', unitsPerBox = 1) => ({ id, code, name: `Articolo PROVA ${code}`, kind: 'finished' as const, unit, unitsPerBox, minStock: 0, inUse: true });
const lot = (id: string, productId: string, code: string, extra: Partial<Lot> = {}): Lot => ({ id, productId, code, expiry: '2027-12-31', area: 'Cella PROVA', quantity: 0, blocked: 0, ...extra });
const doc = (reference: string, at: string, quantities: [string, number][], extra: Partial<OrderDocument> = {}): OrderDocument => ({ reference, at, n: 1, quantities: quantities.map(([lotId, quantity]) => ({ lotId, quantity })), ...extra });
const order = (id: string, customer: string, documents: OrderDocument[], extra: Partial<Order> = {}): Order => ({
  id, customer, destination: 'Via PROVA', delivery: 'noi', deliveryAddress: 'Via PROVA 1', status: 'dispatched', closedAt: documents.at(-1)?.at,
  lines: [], documents, ...extra,
});
const session = (id: string, productId: string, day: string, lotCode: string, cartons: number, extra: Partial<Session> = {}): Session => ({
  id, productId, productCode: '00100', productName: 'Articolo PROVA 00100', unitsPerBox: 1, day, operator: 'Operatore PROVA', lotCode, expiry: '2027-12-31',
  status: 'closed', cartons, startedAt: `${day}T05:00:00.000Z`, source: 'manual', stockLoaded: true, ...extra,
});

function base(): State {
  return {
    ...initialState(),
    products: [product('p1', '00100'), product('p2', '00200')],
    customers: [{ id: 'c1', code: 'C0001', name: 'Market PROVA Uno', addresses: [], phone: '045 0000001', active: true } as unknown as NonNullable<State['customers']>[number]],
    lots: [lot('l1', 'p1', '261101'), lot('l2', 'p1', '261120', { quantity: 30 }), lot('x1', 'p2', '261101')],
  };
}
const input = (state: State, extra: Partial<TraceInput> = {}): TraceInput => ({ state, productId: 'p1', from: '2026-10-01', to: '2026-12-31', archiveIncluded: true, today: '2026-12-31', ...extra });

test('vendite: data del documento, numero con anno e data, tipo, cliente, quantità, mezzo; solo il lotto dell\'articolo', () => {
  const s = base();
  s.orders = [
    order('o1', 'Market PROVA Uno', [doc('DDT 812', '2026-12-14T09:00:00.000Z', [['l1', 40], ['x1', 5]], {
      doc: { kind: 'DDT', number: '812', date: '2026-12-14' }, load: { pallets: 1, epalOut: 0, epalIn: 0, vehicleName: 'Furgone PROVA', plate: 'AB123CD' },
    })], { customerId: 'c1', customerCode: 'C0001' }),
    order('o2', 'Bar PROVA Due', [doc('FA 33', '2026-12-15T09:00:00.000Z', [['l2', 6]], { doc: { kind: 'FA', number: '33', date: '2026-12-15' } })], { delivery: 'ritira', deliveryAddress: '' }),
  ];
  const r = productHistory(input(s));
  assert.equal(r.kind, 'product');
  assert.deepEqual([r.code, r.name, r.unit, r.from, r.to], ['00100', 'Articolo PROVA 00100', 'CRT', '2026-10-01', '2026-12-31']);
  assert.deepEqual(r.sales.map(x => [x.date, x.docKind, x.docNumber, x.docYear, x.document, x.customer, x.lot, x.quantity, x.cartons]), [
    ['2026-12-14', 'DDT', '812', '2026', 'DDT 812/2026 del 14/12/2026', 'Market PROVA Uno', '261101', 40, 40],
    ['2026-12-15', 'FA', '33', '2026', 'Fattura accompagnatoria 33/2026 del 15/12/2026', 'Bar PROVA Due', '261120', 6, 6],
  ]);
  assert.deepEqual([r.sales[0].vehicle, r.sales[0].plate, r.sales[0].customerCode, r.sales[0].phone, r.sales[0].orderId, r.sales[0].n], ['Furgone PROVA', 'AB123CD', 'C0001', '045 0000001', 'o1', 1]);
  assert.equal(r.sales[1].destination, 'Ritira il cliente');
  assert.deepEqual(r.totals, { sold: 46, soldCartons: 46, customers: 2, producedCartons: 0, entered: 0, returned: 0 });
});

test('numero sempre con la data: riferimento libero senza documento di TeamSystem', () => {
  const s = base();
  s.orders = [order('o1', 'Market PROVA Uno', [doc('DDT 41', '2026-11-13T10:00:00.000Z', [['l1', 10]])])];
  const [sale] = productHistory(input(s)).sales;
  assert.equal(sale.document, 'DDT 41/2026 del 13/11/2026');
  assert.deepEqual([sale.docKind, sale.docNumber, sale.docYear, sale.date], ['DDT', '41', '2026', '2026-11-13']);
  // Riferimento senza numero leggibile: resta il testo scritto, sempre con la data.
  for (const reference of ['DDT PROVA 41', 'Consegna PROVA']) {
    s.orders = [order('o1', 'Market PROVA Uno', [doc(reference, '2026-11-13T10:00:00.000Z', [['l1', 10]])])];
    const [free] = productHistory(input(s)).sales;
    assert.equal(free.document, `${reference} del 13/11/2026`);
    assert.equal(free.docNumber, undefined);
  }
});

test('periodo: conta la data del documento, non l\'ora della registrazione', () => {
  const s = base();
  // DDT del 31/12 registrato il 2/1: è del periodo che finisce il 31/12, non di quello che parte il 1/1.
  s.orders = [order('o1', 'Market PROVA Uno', [doc('DDT 900', '2027-01-02T09:00:00.000Z', [['l1', 12]], { doc: { kind: 'DDT', number: '900', date: '2026-12-31' } })])];
  assert.equal(productHistory(input(s, { from: '2026-12-01', to: '2026-12-31' })).sales.length, 1);
  assert.equal(productHistory(input(s, { from: '2027-01-01', to: '2027-01-31', today: '2027-01-31' })).sales.length, 0);
  // Il primo e l'ultimo giorno del periodo sono compresi.
  assert.equal(productHistory(input(s, { from: '2026-12-31', to: '2026-12-31' })).sales.length, 1);
  assert.equal(productHistory(input(s, { from: '2026-10-01', to: '2026-12-30' })).sales.length, 0);
});

test('filtro del cliente: per id, per codice o per una parte del nome', () => {
  const s = base();
  s.orders = [
    order('o1', 'Market PROVA Uno', [doc('DDT 1', '2026-12-01T09:00:00.000Z', [['l1', 1]], { doc: { kind: 'DDT', number: '1', date: '2026-12-01' } })], { customerId: 'c1', customerCode: 'C0001' }),
    order('o2', 'Bar PROVA Due', [doc('DDT 2', '2026-12-02T09:00:00.000Z', [['l1', 2]], { doc: { kind: 'DDT', number: '2', date: '2026-12-02' } })]),
  ];
  const names = (customer: string) => productHistory(input(s, { customer })).sales.map(x => x.customer);
  assert.deepEqual(names('c1'), ['Market PROVA Uno']);
  assert.deepEqual(names('c0001'), ['Market PROVA Uno']);
  assert.deepEqual(names('bar prova'), ['Bar PROVA Due']);
  assert.deepEqual(names('nessuno'), []);
  assert.equal(productHistory(input(s, { customer: 'bar' })).customer, 'bar');
});

test('archivio: ordini archiviati compresi, una sola volta anche se ancora nello stato', () => {
  const s = base();
  const hot = order('o1', 'Market PROVA Uno', [doc('DDT 1', '2026-12-01T09:00:00.000Z', [['l1', 5]], { doc: { kind: 'DDT', number: '1', date: '2026-12-01' } })]);
  s.orders = [hot];
  const archived = order('o9', 'Bar PROVA Due', [doc('DDT 2', '2026-10-20T09:00:00.000Z', [['old', 7]], { doc: { kind: 'DDT', number: '2', date: '2026-10-20' } })]);
  const r = productHistory(input(s, { archivedOrders: [archived, { ...hot, customer: 'Copia vecchia' }], archivedLots: [lot('old', 'p1', '261001')] }));
  assert.deepEqual(r.sales.map(x => [x.customer, x.lot, x.quantity]), [['Bar PROVA Due', '261001', 7], ['Market PROVA Uno', '261101', 5]]);
});

test('lavorazioni, entrate e resi del periodo; il reso porta il cliente del documento', () => {
  const s = base();
  s.lots.push(lot('r1', 'p1', '261101', { quantity: 3, blocked: 3, returnRef: 'Reso DDT 812', returnDoc: 'DDT|812|2026', returnQty: 3 }));
  s.orders = [order('o1', 'Market PROVA Uno', [doc('DDT 812', '2026-12-14T09:00:00.000Z', [['l1', 40]], { doc: { kind: 'DDT', number: '812', date: '2026-12-14' } })], { customerId: 'c1' })];
  s.sessions = [session('s1', 'p1', '2026-11-01', '261101', 54, { scrapCartons: 2, ident: 'IMP PROVA' }), session('s2', 'p2', '2026-11-01', '261101', 99), session('s0', 'p1', '2026-09-01', '260901', 10)];
  const moves: RecallMove[] = [
    { at: '2026-11-20T08:00:00.000Z', action: 'lot.receive', detail: 'Entrata PROVA', lotId: 'l2', delta: 30, kind: 'receive' },
    { at: '2026-12-16T08:00:00.000Z', action: 'lot.receive', detail: 'Reso PROVA', actor: 'Ufficio PROVA', lotId: 'r1', delta: 3, kind: 'return' },
    { at: '2026-12-16T08:00:00.000Z', action: 'lot.receive', detail: 'Reso altro articolo', lotId: 'x1', delta: 9, kind: 'return' },
    { at: '2026-09-16T08:00:00.000Z', action: 'lot.receive', detail: 'Fuori periodo', lotId: 'l2', delta: 4, kind: 'receive' },
  ];
  const r = productHistory(input(s, { archivedSessions: [session('s3', 'p1', '2026-10-05', '261005', 20)], moves }));
  assert.deepEqual(r.production.map(x => [x.kind, x.day, x.lot, x.cartons, x.scrapCartons]), [['lavorazione', '2026-10-05', '261005', 20, 0], ['lavorazione', '2026-11-01', '261101', 54, 2], ['entrata', '2026-11-20', '261120', 30, 0]]);
  assert.equal(r.production[1].ident, 'IMP PROVA');
  assert.deepEqual(r.returns.map(x => [x.day, x.lot, x.quantity, x.reference, x.document, x.customer]), [['2026-12-16', '261101', 3, 'Reso DDT 812', 'DDT 812/2026 del 14/12/2026', 'Market PROVA Uno']]);
  assert.deepEqual([r.totals.producedCartons, r.totals.entered, r.totals.returned], [74, 30, 3]);
  // Col filtro di un altro cliente il reso non c'è.
  assert.equal(productHistory(input(s, { moves, customer: 'Bar' })).returns.length, 0);
});

test('consegna non riuscita: la riga resta segnata e non conta nel venduto', () => {
  const s = base();
  s.orders = [order('o1', 'Market PROVA Uno', [doc('DDT 5', '2026-12-01T09:00:00.000Z', [['l1', 8]], { doc: { kind: 'DDT', number: '5', date: '2026-12-01' }, failed: { at: '2026-12-01T15:00:00.000Z', reason: 'chiuso' } })])];
  const r = productHistory(input(s));
  assert.equal(r.sales[0].failed, true);
  assert.equal(r.totals.sold, 0);
});

test('periodo: di base 3 mesi fino a oggi; date sbagliate, inizio dopo la fine e oltre un anno rifiutati', () => {
  assert.equal(traceDefaultFrom('2026-12-14'), '2026-09-14');
  assert.equal(traceDefaultFrom('2026-05-31'), '2026-02-28');
  assert.deepEqual(tracePeriod({}, '2026-12-14'), { from: '2026-09-14', to: '2026-12-14' });
  assert.deepEqual(tracePeriod({ to: '2026-06-30' }, '2026-12-14'), { from: '2026-03-30', to: '2026-06-30' });
  assert.deepEqual(tracePeriod({ from: '2026-01-01', to: '2026-12-31' }, '2026-12-14'), { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(TRACE_MAX_DAYS, 366);
  assert.ok('error' in tracePeriod({ from: '2026-02-30' }, '2026-12-14'));
  assert.ok('error' in tracePeriod({ from: '14/12/2026' }, '2026-12-14'));
  assert.ok('error' in tracePeriod({ from: '2026-12-15', to: '2026-12-14' }, '2026-12-14'));
  assert.ok('error' in tracePeriod({ from: '2025-01-01', to: '2026-01-02' }, '2026-12-14'));
  assert.ok(TRACE_LATE_DAYS >= 31);
});

/* ---------- Prova a caso con seme fisso: 400 casi contro un conto fatto a mano ---------- */

function rng(seed: number) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; }; }
const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (offset: number) => { const d = new Date(Date.UTC(2026, 8, 1 + offset)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };

test('prova a caso (seme 20261214, 400 casi): venduto e righe come il conto a mano, sempre numero con data', () => {
  const rand = rng(20261214); const pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)];
  const customers = ['Market PROVA Uno', 'Bar PROVA Due', 'Forno PROVA Tre'];
  let withSales = 0;
  for (let k = 0; k < 400; k++) {
    const s = base();
    const lotsP1 = ['l1', 'l2', 'a1']; const lotsAll = [...lotsP1, 'x1'];
    const orders: Order[] = []; const archived: Order[] = [];
    const nOrders = 1 + Math.floor(rand() * 8);
    for (let i = 0; i < nOrders; i++) {
      const docs: OrderDocument[] = [];
      const exits = 1 + Math.floor(rand() * 2);
      for (let e = 1; e <= exits; e++) {
        const d = Math.floor(rand() * 120); const at = `${dayOf(d)}T${pad(6 + Math.floor(rand() * 10))}:00:00.000Z`;
        const withDoc = rand() < 0.7; const late = rand() < 0.3 ? Math.floor(rand() * 4) : 0;
        const qs: [string, number][] = [...new Set([pick(lotsAll), pick(lotsAll)])].map(l => [l, 1 + Math.floor(rand() * 20)]);
        const ref = withDoc ? `DDT ${100 * i + e}` : `Rif PROVA ${i}-${e}`;
        docs.push(doc(ref, at, qs, { n: e, ...(withDoc ? { doc: { kind: rand() < 0.5 ? 'DDT' : 'FA', number: String(100 * i + e), date: dayOf(d - late) } } : {}) }));
        if (rand() < 0.15) docs.push(doc(ref, at.replace('T', 'T').slice(0, 11) + '20:00:00.000Z', [[qs[0][0], 1 + Math.floor(rand() * 3)]], { n: e }));
      }
      const o = order(`o${i}`, pick(customers), docs);
      const where = rand();
      if (where < 0.5) orders.push(o); else if (where < 0.85) archived.push(o); else { orders.push(o); archived.push({ ...o, customer: 'Copia PROVA vecchia' }); }
    }
    s.orders = orders;
    const from = dayOf(Math.floor(rand() * 90)); const to = dayOf(Math.floor(rand() * 30) + 90);
    const customer = rand() < 0.3 ? pick(customers).slice(0, 6) : undefined;
    const r = productHistory(input(s, { from, to, ...(customer ? { customer } : {}), archivedOrders: archived, archivedLots: [lot('a1', 'p1', '260801')] }));

    // Conto a mano: per ogni ordine (lo stato vince sull'archivio), per ogni riferimento la prima registrazione dà la data.
    const seen = new Set(orders.map(o => o.id)); let sold = 0; let rows = 0;
    for (const o of [...orders, ...archived.filter(o => !seen.has(o.id))]) {
      if (customer && !o.customer.toLowerCase().includes(customer.toLowerCase())) continue;
      const byRef = new Map<string, { date: string; sums: Map<string, number> }>();
      for (const d of o.documents) {
        const cur = byRef.get(d.reference) ?? { date: d.doc?.date ?? d.at.slice(0, 10), sums: new Map() };
        byRef.set(d.reference, cur);
        for (const q of d.quantities) if (lotsP1.includes(q.lotId)) cur.sums.set(q.lotId, (cur.sums.get(q.lotId) ?? 0) + q.quantity);
      }
      for (const v of byRef.values()) if (v.date >= from && v.date <= to) for (const q of v.sums.values()) { sold += q; rows++; }
    }
    assert.equal(r.totals.sold, sold, `caso ${k}: venduto`);
    if (sold > 0) withSales++;
    assert.equal(r.sales.length, rows, `caso ${k}: righe`);
    for (const x of r.sales) {
      assert.match(x.document, / del \d{2}\/\d{2}\/\d{4}$/, `caso ${k}: numero senza data`);
      assert.ok(x.date >= from && x.date <= to, `caso ${k}: fuori periodo`);
      assert.notEqual(x.customer, 'Copia PROVA vecchia', `caso ${k}: doppione d'archivio`);
      assert.ok(x.lotId !== 'x1', `caso ${k}: lotto di un altro articolo`);
    }
    for (let i = 1; i < r.sales.length; i++) assert.ok(r.sales[i - 1].date <= r.sales[i].date, `caso ${k}: ordine per data`);
  }
  assert.ok(withSales > 200, `casi con vendite: ${withSales}`);
});

test('giorno di Roma senza Intl: uguale a todayRome (seme 1412, 5.000 ore a caso più i cambi dell\'ora)', () => {
  const rand = rng(1412);
  const at: string[] = [];
  for (let i = 0; i < 5000; i++) at.push(new Date(Date.UTC(2020, 0, 1) + Math.floor(rand() * 16 * 365 * 86_400_000)).toISOString());
  // Attorno ai cambi dell'ora e alla mezzanotte di Roma, minuto per minuto.
  for (const edge of ['2026-03-29T00:30:00.000Z', '2026-10-25T00:30:00.000Z', '2026-12-31T22:30:00.000Z', '2027-06-30T21:30:00.000Z']) {
    for (let m = 0; m < 120; m++) at.push(new Date(Date.parse(edge) + m * 60_000).toISOString());
  }
  const cached = romeDayCache();
  for (const x of at) { assert.equal(romeDay(x), todayRome(x), x); assert.equal(cached(x), todayRome(x), x); }
});

test('molte righe: nella risposta solo le 500 più recenti; totali e «a chi e quanto» le contano tutte', () => {
  const s = base();
  s.orders = [];
  for (let i = 0; i < 300; i++) {
    const day = `2026-${i < 150 ? '11' : '12'}-${String(1 + (i % 28)).padStart(2, '0')}`;
    s.orders.push(order(`o${i}`, i % 3 ? 'Market PROVA Uno' : 'Bar PROVA Due', [doc(`DDT ${i + 1}`, `${day}T09:00:00.000Z`, [['l1', 2], ['l2', 1]], { doc: { kind: 'DDT', number: String(i + 1), date: day } })], i % 3 ? { customerId: 'c1' } : {}));
  }
  const r = productHistory(input(s));
  assert.equal(TRACE_MAX_ROWS, 500);
  assert.equal(r.salesTotal, 600);
  assert.equal(r.sales.length, 500);
  assert.equal(r.sales.at(-1)!.date, '2026-12-28');
  const all = s.orders.flatMap(o => [o.documents[0].doc!.date, o.documents[0].doc!.date]).sort();
  assert.ok(r.sales.every(x => x.date >= all[100]), 'tagliate le più vecchie');
  assert.equal(r.sales[0].date, all[100]);
  assert.deepEqual(r.totals, { sold: 900, soldCartons: 900, customers: 2, producedCartons: 0, entered: 0, returned: 0 });
  assert.deepEqual(r.byCustomer.map(c => [c.customer, c.customerCode, c.quantity, c.documents, c.lastDate]), [
    ['Market PROVA Uno', 'C0001', 600, 200, '2026-12-28'],
    ['Bar PROVA Due', undefined, 300, 100, '2026-12-28'],
  ]);
  // Nel JSON i campi assenti non ci sono.
  assert.equal('phone' in JSON.parse(JSON.stringify(r.sales.find(x => x.customer === 'Bar PROVA Due'))), false);
});

/**
 * Collaudo fase 1 (F9, CPU): productHistory non chiama più shipmentViews su ogni ordine ma productExits, che raggruppa
 * solo i lotti dell'articolo. Prova a caso (seme 15122026, 400 ordini) contro shipmentViews: stesse uscite (n, riferimento,
 * ora, documento, carico, lotti corretti) e stesse quantità sui lotti dell'articolo, anche con correzioni, n mancanti o
 * ripetuti, «Collega documento» senza quantità e lotti di altri articoli.
 */
test('uscite leggere uguali a shipmentViews sui lotti dell’articolo (seme 15122026, 400 ordini)', () => {
  const rand = rng(15122026); const pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)];
  const mine = new Set(['l1', 'l2', 'a1']); const all = ['l1', 'l2', 'a1', 'x1', 'x2'];
  let compared = 0;
  for (let k = 0; k < 400; k++) {
    const docs: OrderDocument[] = [];
    for (let i = 0, nDocs = Math.floor(rand() * 6); i < nDocs; i++) {
      const ref = pick(['DDT 1', 'DDT 2', 'FA 3', 'Rif PROVA 4']);
      const qs: [string, number][] = rand() < 0.15 ? [] : [...new Set([pick(all), pick(all), pick(all)])].map(l => [l, Math.floor(rand() * 20) - 2]);
      const extra: Partial<OrderDocument> = {};
      if (rand() < 0.5) extra.doc = { kind: rand() < 0.5 ? 'DDT' : 'FA', number: String(i + 1), date: dayOf(Math.floor(rand() * 30)) };
      if (rand() < 0.3) extra.load = { pallets: 1, epalOut: 0, epalIn: 0, vehicleName: `Furgone PROVA ${i}`, plate: 'AB123CD' };
      if (rand() < 0.2) extra.swaps = [{ fromLotId: pick(all), toLotId: pick(all), quantity: 1 }] as OrderDocument['swaps'];
      const d = doc(ref, `${dayOf(Math.floor(rand() * 30))}T0${Math.floor(rand() * 9)}:00:00.000Z`, qs, extra);
      if (rand() < 0.3) delete (d as Partial<OrderDocument>).n; else d.n = 1 + Math.floor(rand() * 3);
      if (!qs.length && rand() < 0.5) delete (d as Partial<OrderDocument>).quantities;
      docs.push(d);
    }
    const o = order(`o${k}`, 'Market PROVA Uno', docs);
    const want = shipmentViews(o).filter(v => v.quantities.some(q => mine.has(q.lotId))).map(v => ({
      n: v.n, reference: v.reference, at: v.at, doc: v.doc, load: v.load, swaps: v.swaps,
      sums: Object.fromEntries(v.quantities.filter(q => mine.has(q.lotId)).map(q => [q.lotId, q.quantity])),
    }));
    const got = productExits(o, mine).filter(e => e.sums.size).map(e => ({ n: e.n, reference: e.reference, at: e.at, doc: e.doc, load: e.load, swaps: e.swaps, sums: Object.fromEntries(e.sums) }));
    assert.deepEqual(got, want, `ordine ${k}`);
    if (want.length) compared++;
  }
  assert.ok(compared >= 200, `ordini con uscite dell’articolo: ${compared}`);
});
