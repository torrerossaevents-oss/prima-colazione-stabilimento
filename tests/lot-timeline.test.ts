/** Cerca il lotto, vista a colpo d'occhio (pedane P0): conto, giorni e clienti dal richiamo. Solo dati inventati, con «PROVA». */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type State } from '../lib/domain.ts';
import { movesFromAudit, recallLot, type RecallItem, type RecallReceived } from '../lib/lot-recall.ts';
import { lotTimeline, partPercent, timelineBalance, TIMELINE_WORDS, unknownDayText } from '../lib/lot-timeline.ts';

let seq = 0;
const act = (s: State, action: Action, at: string) => applyAction(s, action, { now: at, id: () => `id-${++seq}`, actor: 'Ufficio PROVA', legacyDispatch: true });

/** Lotto 261204 del Cornetto PROVA: 540 entrati, 4 clienti in 3 giorni (uno riceve due volte), uno scarto. */
function fixture() {
  let s = initialState();
  const t0 = '2026-12-04T08:00:00.000Z';
  s = act(s, { type: 'product.add', product: { code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, t0);
  const [p] = s.products;
  for (const [code, name] of [['C01', 'Market PROVA'], ['C02', 'Bar PROVA'], ['C03', 'Hotel PROVA'], ['C04', 'Forno PROVA']]) {
    s = act(s, { type: 'customer.add', customer: { code, name, addresses: [{ address: `Via ${name} 1, Verona` }] } }, t0);
  }
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } }, t0);
  s = act(s, { type: 'lot.receive', lot: { productId: p.id, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 540 } }, t0);
  const [lot] = s.lots;
  const vehicleId = s.vehicles![0].id;
  const [market, bar, hotel, forno] = s.customers!;
  // giorno 1 (10/12): Market 108 e Bar 54; giorno 2 (11/12): Hotel 72; giorno 3 (12/12): Forno 54 e di nuovo Market 54.
  const plan: [typeof market, number, string, string][] = [
    [market, 108, 'DDT PROVA 1', '2026-12-10T07:00:00.000Z'], [bar, 54, 'DDT PROVA 2', '2026-12-10T08:00:00.000Z'],
    [hotel, 72, 'DDT PROVA 3', '2026-12-11T07:00:00.000Z'],
    [forno, 54, 'DDT PROVA 4', '2026-12-12T07:00:00.000Z'], [market, 54, 'DDT PROVA 5', '2026-12-12T08:00:00.000Z'],
  ];
  for (const [c, q, ref, at] of plan) {
    s = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: [{ lotId: lot.id, quantity: q }] } }, at);
    const id = s.orders.at(-1)!.id;
    s = act(s, { type: 'order.prepare', orderId: id }, at);
    s = act(s, { type: 'order.dispatch', orderId: id, documentRef: ref, load: { pallets: 1, epalOut: 0, vehicleId } } as Action, at);
  }
  s = act(s, { type: 'lot.scrap', lotId: lot.id, quantity: 6, fromBlocked: false, reason: 'Cartoni rotti PROVA', responsible: 'Resp PROVA' }, '2026-12-12T09:00:00.000Z');
  return s;
}

const recallItem = (s: State) => recallLot({ state: s, lot: '261204', moves: movesFromAudit(s.audit), archiveIncluded: false, today: '2026-12-15' }).items[0];

test('C6: lotto PROVA con 3 giorni di partenze e 4 clienti, conto che torna', () => {
  const t = lotTimeline(recallItem(fixture()));
  assert.equal(t.totals.customers, 4);
  assert.equal(t.totals.departures, 5);
  assert.equal(t.totals.cartonsOut, 342);
  // Giorni in ordine: il giorno del lotto (dal codice) e i 3 giorni di partenza.
  assert.deepEqual(t.days.map(d => d.day), ['2026-12-04', '2026-12-10', '2026-12-11', '2026-12-12']);
  assert.equal(t.days[0].fromCode, true);
  assert.deepEqual(t.days.slice(1).map(d => d.cartonsOut), [162, 72, 108]);
  // A chi e quanto: il più grande in alto, con le sue due partenze.
  assert.deepEqual(t.customers.map(c => [c.name, c.cartons, c.departures.length]), [
    ['Market PROVA (C01)', 162, 2], ['Hotel PROVA (C03)', 72, 1], ['Bar PROVA (C02)', 54, 1], ['Forno PROVA (C04)', 54, 1],
  ]);
  const market = t.customers[0];
  assert.deepEqual([market.first, market.last], ['2026-12-10', '2026-12-12']);
  assert.deepEqual(market.departures.map(d => [d.document, d.truck]), [['DDT PROVA 1', 'Furgone PROVA 1 · PROVA01'], ['DDT PROVA 5', 'Furgone PROVA 1 · PROVA01']]);
  // Conto: 540 entrati = 342 partiti + 192 in magazzino + 6 scartati.
  assert.equal(t.balance.ok, true);
  assert.equal(t.balance.entered, 540);
  assert.equal(t.balance.out, 540);
  assert.deepEqual(t.balance.parts.map(p => [p.key, p.value]), [['shipped', 342], ['stock', 192], ['scrapped', 6]]);
  // Le partenze per cliente sommano quanto dice il conto del richiamo.
  assert.equal(t.customers.reduce((n, c) => n + c.quantity, 0), t.balance.parts.find(p => p.key === 'shipped')!.value);
});

test('uscita che non parte più: resta scritta nel suo giorno, non conta né per il cliente né nel totale', () => {
  const item = recallItem(fixture());
  const r = { ...item, received: item.received.map(x => x.customer === 'Bar PROVA' ? { ...x, notLeft: true as const } : x) };
  const t = lotTimeline(r);
  assert.equal(t.totals.customers, 3);
  assert.equal(t.totals.cartonsOut, 342 - 54);
  const d = t.days.find(x => x.day === '2026-12-10')!;
  assert.equal(d.departures.length, 2);
  assert.equal(d.cartonsOut, 108);
  assert.ok(d.departures.some(x => !x.counted && x.notes.length > 0));
});

test('lavorazioni registrate: il giorno viene dalla lavorazione, con cartoni buoni e scarti', () => {
  const item = recallItem(fixture());
  const t = lotTimeline({ ...item, sessions: [{ day: '2026-12-04', cartons: 550, scrapCartons: 10, operator: 'Op PROVA', status: 'closed' }], produced: ['2026-12-04'], producedFromCode: false });
  assert.deepEqual(t.days[0].production, [{ cartons: 540, scrapCartons: 10, active: false }]);
  assert.equal(t.days[0].fromCode, false);
});

test('conto che non torna: la parte che manca si disegna e le parti sommano l’entrato', () => {
  const b = timelineBalance({ balance: { produced: 100, shipped: 60, stock: 30, scrapped: 0, consumed: 0, adjusted: 0, returned: 0, diff: -10, ok: false, entered: false } });
  assert.deepEqual(b.parts.map(p => [p.key, p.value]), [['shipped', 60], ['stock', 30], ['missing', 10]]);
  assert.equal(b.parts.at(-1)!.label, TIMELINE_WORDS.missing);
  assert.equal(b.scale, 100);
  const more = timelineBalance({ balance: { produced: 100, shipped: 70, stock: 40, scrapped: 0, consumed: 0, adjusted: 0, returned: 0, diff: 10, ok: false, entered: true } });
  assert.equal(more.scale, 110);
  assert.equal(more.enteredLabel, 'Entrati');
  assert.equal(partPercent(70, 110), 63.6);
  assert.equal(partPercent(5, 0), 0);
});

/** Generatore con seme fisso (mulberry32): stessi casi a ogni giro. */
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('proprietà su 300 richiami a caso (seme 20261215): giorni, clienti e conto sempre coerenti', () => {
  const r = rng(20261215);
  const int = (n: number) => Math.floor(r() * n);
  for (let k = 0; k < 300; k++) {
    const received: RecallReceived[] = [];
    const n = int(12);
    for (let i = 0; i < n; i++) {
      const c = int(5);
      received.push({ customer: `Cliente PROVA ${c}`, ...(c % 2 ? { customerCode: `C${c}` } : {}), destination: '', document: `DDT PROVA ${i}`, date: `2026-12-${String(1 + int(9)).padStart(2, '0')}`,
        cartons: 1 + int(80), quantity: 0, nc: false, orderId: `o${i}`, n: 1, corrected: false, ...(r() < 0.15 ? { notLeft: true as const } : {}), ...(r() < 0.5 ? { vehicle: 'Furgone PROVA', plate: 'PROVA01' } : {}) });
      received[i].quantity = received[i].cartons;
    }
    const shipped = received.filter(x => !x.notLeft).reduce((t, x) => t + x.quantity, 0);
    const stock = int(300); const scrapped = int(10); const consumed = int(5); const adjusted = int(11) - 5; const returned = int(4);
    const produced = shipped + stock + scrapped + consumed - adjusted - returned + (r() < 0.2 ? int(21) - 10 : 0);
    const diff = stock - (produced + adjusted + returned - shipped - scrapped - consumed);
    const sessions = r() < 0.5 ? [{ day: '2026-12-01', cartons: 100, scrapCartons: int(5), operator: 'Op PROVA', status: 'closed' as const }] : [];
    const item: RecallItem = { productId: 'p', code: '00123', name: 'Cornetto PROVA', unit: 'CRT', lot: '261201', expiries: [], ids: [], produced: ['2026-12-01'], producedFromCode: !sessions.length,
      received, inStock: [], openOrders: [], sessions, otherMoves: [], balance: { produced, shipped, stock, scrapped, consumed, adjusted, returned, diff, ok: diff === 0, entered: false } };
    const t = lotTimeline(item);
    const where = `caso ${k}`;
    // 1. Giorni in ordine e senza doppioni; ogni uscita compare una sola volta, nel suo giorno.
    assert.deepEqual(t.days.map(d => d.day), [...new Set(t.days.map(d => d.day))].sort(), where);
    assert.equal(t.days.reduce((x, d) => x + d.departures.length, 0), received.length, where);
    for (const d of t.days) for (const x of d.departures) assert.equal(x.date, d.day, where);
    // 2. Clienti: solo le uscite che contano, ognuna una volta; i cartoni dei clienti = cartoni dei giorni = totale.
    const counted = received.filter(x => !x.notLeft);
    assert.equal(t.customers.reduce((x, c) => x + c.departures.length, 0), counted.length, where);
    assert.equal(t.customers.reduce((x, c) => x + c.cartons, 0), t.totals.cartonsOut, where);
    assert.equal(t.days.reduce((x, d) => x + d.cartonsOut, 0), t.totals.cartonsOut, where);
    assert.equal(t.customers.reduce((x, c) => x + c.quantity, 0), shipped, where);
    for (let i = 1; i < t.customers.length; i++) assert.ok(t.customers[i - 1].cartons >= t.customers[i].cartons, where);
    // 3. Conto: uscito − entrato = diff del richiamo; le parti sommano il totale del disegno; torna solo se diff = 0.
    assert.equal(t.balance.out - t.balance.entered, diff, where);
    assert.equal(t.balance.parts.reduce((x, p) => x + p.value, 0), t.balance.scale, where);
    assert.equal(t.balance.ok, diff === 0, where);
    assert.ok(t.balance.parts.every(p => p.value > 0), where);
    assert.equal(t.balance.parts.some(p => p.key === 'missing'), diff < 0, where);
  }
});

test('Quando: il giorno dal codice dice anche quanto; senza giorno né partenze una riga «non noto» (collaudo P0 del 15/12)', () => {
  const t = lotTimeline(recallItem(fixture()));
  assert.equal(t.days[0].codeQuantity, 540);
  assert.deepEqual(t.days.slice(1).map(d => d.codeQuantity), [0, 0, 0]);
  assert.equal(unknownDayText(t), '');
  // Lotto con un codice senza data (ABC-PROVA), mai partito.
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: '00777', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, '2026-12-04T08:00:00.000Z');
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: 'ABC-PROVA', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 40 } }, '2026-12-04T08:00:00.000Z');
  const item = recallLot({ state: s, lot: 'ABC-PROVA', moves: movesFromAudit(s.audit), archiveIncluded: false, today: '2026-12-15' }).items[0];
  const u = lotTimeline(item);
  assert.deepEqual(u.days, []);
  assert.equal(unknownDayText(u), 'Giorno di produzione non noto · nessuna partenza');
  // Stesso lotto partito: resta «non noto», senza «nessuna partenza».
  const withExit = { ...u, days: [{ day: '2026-12-10', production: [], fromCode: false, codeQuantity: 0, departures: [{} as never], cartonsOut: 1 }] };
  assert.equal(unknownDayText(withExit), 'Giorno di produzione non noto');
});
