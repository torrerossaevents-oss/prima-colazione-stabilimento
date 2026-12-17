/**
 * Riporti, revisione del reparto del 17/12/2026 (PR #84, punto 3): la parte riportata resta contata giusta quando
 * - l'ordine riporta di nuovo una parte (order.carry): order.carried scende della parte riportata che esce;
 * - al carico «il cliente non vuole il resto» (closeRest): la parte riportata che non parte torna in attesa;
 * - «Non parte più» (order.notLeft never): la parte riportata che non è partita torna in attesa.
 * Regola unica, la stessa di order.cancel (caso 30): la merce dell'ordine copre per prima i riporti; quello che dei
 * riporti non è più nell'ordine (né partito) torna in attesa, con origine, prezzo, times e ora della prima messa da parte.
 * Ogni prova ha la tabella entrata → uscita, con i casi che NON devono cambiare. Solo dati inventati con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, validateState, type Action, type Context, type Order, type State } from '../lib/domain.ts';
import { linePrices } from '../lib/order-price.ts';
import { trialVat } from '../lib/trial.ts';

let sequence = 0;
const DAY = '2026-12-14';
const NOW = `${DAY}T09:00:00.000Z`;
const at = (now: string): Context => ({ now, id: () => `${(++sequence).toString(16).padStart(8, '0')}-corr`, actor: 'Ufficio PROVA' });
const act = (s: State, a: Action, now = NOW) => applyAction(s, a, at(now));
const pid = (s: State, code: string) => s.products.find(p => p.code === code)!.id;
const cid = (s: State, code: string) => s.customers!.find(c => c.code === code)!.id;
const lotOf = (s: State, code: string) => s.lots.find(l => l.code === code)!.id;
const last = (s: State) => s.orders.at(-1)!;
const byId = (s: State, id: string) => s.orders.find(o => o.id === id)!;
const pending = (s: State) => (s.carryovers ?? []).map(c => ({ q: c.quantity, times: c.times, from: c.fromOrderId, unit: c.price?.unit, note: c.note ?? '' }));
const carriedSum = (o: Order) => (o.carried ?? []).reduce((t, c) => t + c.quantity, 0);
const total = (s: State, o: Order) => o.lines.reduce((t, l) => t + l.quantity, 0) + (o.toProduce ?? []).reduce((t, x) => t + x.quantity, 0);

/** X01 3,20 € sul listino 2; in cella 60 CRT; cliente K (9101, ritira, listino 2); riporti e scarico al numero accesi. */
function base(): State {
  let s = act(initialState(), { type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  // Listino acceso: spento di base, i prezzi esistono solo con l'interruttore (flusso-g5, revisione del reparto 17/12; unione 17/12).
  s = act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true } });
  s = act(s, { type: 'catalog.prices', updatedAt: DAY, rows: [{ productId: pid(s, 'X01'), lists: { '2': 3.2 }, vatRate: 10, tsUnit: 'CR' }] });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, 'X01'), code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 60 } });
  s = act(s, { type: 'customer.add', customer: { code: '9101', name: 'Bar Rossi PROVA', priceList: 2, delivery: 'ritira', vatNumber: trialVat('9000000077'), legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM' } });
  // Scarico al numero acceso: è spento di base (revisione #78, difetto 6; unione 17/12).
  return act(s, { type: 'carichi.update', settings: { carryEnabled: true, autoUnload: true } });
}
const create = (s: State, quantity: number, extra: Record<string, unknown>) => act(s, { type: 'order.create', order: { customerId: cid(s, '9101'), delivery: 'ritira', lines: [{ productId: pid(s, 'X01'), quantity }], ...extra } } as Action);
/** A: X01 100 con «Parte subito e riporta il resto» (A tiene i 60 in cella, 40 in attesa); poi B chiede X01 50 e prende i 40. */
function withB(stock: number): { s: State; a: string; b: string } {
  let s = create(base(), 100, { carryRest: true }); const a = last(s).id;
  if (stock) s = act(s, { type: 'lot.receive', lot: { productId: pid(s, 'X01'), code: '261299', expiry: '2027-12-31', area: 'Cella PROVA', quantity: stock } });
  const take = (s.carryovers ?? []).map(c => c.id);
  s = create(s, 50, { waitAll: true, carry: { take, keep: [], cancel: [] } });
  const b = last(s);
  assert.equal(carriedSum(b), 40); assert.equal(total(s, b), 90);
  return { s, a, b: b.id };
}
/** Ogni stato: valido, mai più riportato che merce nell'ordine (finché è aperto) e linePrices che somma come l'ordine. */
function sane(s: State) {
  validateState(s);
  for (const o of s.orders) {
    assert.equal(linePrices(o, s).reduce((t, r) => t + r.quantity, 0), total(s, o));
    if (o.status === 'reserved' || o.status === 'prepared') assert.ok(carriedSum(o) <= total(s, o), 'riportato non oltre la merce dell’ordine');
  }
}

test('order.carry da un ordine con riporti: order.carried scende della parte riportata che esce (tabella)', () => {
  // entrata: quanto riporta B (90 tutto da produrre, di cui 40 riportati da A) → B.carried, B resta, in attesa (q/times)
  const table: [number, number, number, [number, number][]][] = [
    [50, 40, 40, [[50, 1]]], // NON cambia: esce solo la parte propria di B, i 40 di A restano in B
    [70, 20, 20, [[50, 1], [20, 2]]], // esce anche una parte dei 40: B ne tiene 20
    [89, 1, 1, [[50, 1], [39, 2]]],
  ];
  for (const [q, carried, left, waiting] of table) {
    const made = withB(0); let { s } = made;
    s = act(s, { type: 'order.carry', orderId: made.b, productId: pid(s, 'X01'), quantity: q });
    const b = byId(s, made.b);
    assert.equal(carriedSum(b), carried, `riporta ${q}: B.carried`);
    assert.equal(total(s, b), left);
    assert.deepEqual(pending(s).map(x => [x.q, x.times]).sort((x, y) => x[1] - y[1]), waiting, `riporta ${q}: in attesa`);
    // Conteggio: 40 + 50 entrati = quello che resta in B + quello in attesa.
    assert.equal(left + pending(s).reduce((t, x) => t + x.q, 0), 90);
    sane(s);
  }
});

test('«Il cliente non vuole il resto» su un ordine con riporti: la parte riportata che non parte torna in attesa (tabella)', () => {
  // entrata: cartoni pronti di B (90 in cella, di cui 40 riportati) → B.carried, in attesa
  const table: [number, number, number][] = [
    [90, 40, 0], // NON cambia: parte tutto
    [60, 40, 0], // NON cambia: i 60 coprono i 40 riportati, il resto chiuso è di B
    [40, 40, 0], // NON cambia: limite
    [30, 30, 10], // 10 dei 40 riportati non partono: tornano in attesa
    [1, 1, 39],
  ];
  for (const [ready, carried, back] of table) {
    const made = withB(200); let { s } = made;
    const before = structuredClone(s.carryovers ?? []);
    s = act(s, { type: 'order.prepare', orderId: made.b, lines: [{ lotId: lotOf(s, '261299'), quantity: ready, ...(ready < 90 ? { reason: 'cliente' } : {}) }], closeRest: ready < 90 } as Action);
    const b = byId(s, made.b);
    assert.equal(carriedSum(b), carried, `pronti ${ready}: B.carried`);
    const now = pending(s);
    assert.equal(now.reduce((t, x) => t + x.q, 0), back, `pronti ${ready}: in attesa`);
    if (back) {
      assert.deepEqual(now.map(x => [x.times, x.from, x.unit]), [[1, made.a, 3.2]], 'stesso riporto di A, stesso prezzo');
      assert.match(now[0].note, /il cliente non vuole il resto/);
      assert.match(s.audit.at(-1)!.detail, new RegExp(`tornano in attesa per il prossimo ordine: X01 ${back} CRT`));
    } else {
      assert.deepEqual(s.carryovers ?? [], before);
      assert.doesNotMatch(s.audit.at(-1)!.detail, /tornano in attesa/);
    }
    sane(s);
  }
});

test('«Non parte più» su un ordine con riporti: la parte riportata che non è partita torna in attesa (tabella)', () => {
  const ship = (s: State, id: string, ready: number) => {
    s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotOf(s, '261299'), quantity: ready, ...(ready < 90 ? { reason: 'mancano' } : {}) }], ...(ready < 90 ? { confirmPartial: true } : {}) } as Action);
    s = act(s, { type: 'ts.send', groups: [{ orderIds: [id], kind: 'FA' }] });
    return act(s, { type: 'ts.issue', entries: [{ ref: byId(s, id).ts!.ref, number: '45', date: DAY }], source: 'mano' });
  };
  // entrata: partiti (di 90, di cui 40 riportati), poi resto annullato e «Non parte più» → in attesa dopo l'annullamento, dopo «Non parte più»
  const table: [number, number, number][] = [
    [90, 0, 40], // tutto partito, poi non parte: i 40 riportati tornano
    [60, 0, 40], // il resto annullato non ridà niente (i 60 coprivano i 40); con «Non parte più» tornano i 40
    [30, 10, 40], // l'annullamento ridà 10, «Non parte più» gli altri 30: mai più di 40
  ];
  for (const [shipped, afterCancel, afterNotLeft] of table) {
    const made = withB(200); let { s } = made;
    s = ship(s, made.b, shipped);
    assert.equal(byId(s, made.b).lines.reduce((t, l) => t + l.shipped, 0), shipped);
    if (shipped < 90) s = act(s, { type: 'order.cancel', orderId: made.b, reason: 'Resto annullato PROVA' });
    assert.equal(pending(s).reduce((t, x) => t + x.q, 0), afterCancel, `partiti ${shipped}: dopo l'annullamento`);
    s = act(s, { type: 'order.notLeft', orderId: made.b, n: 1, mode: 'never', reason: 'Camion guasto (prova)' } as Action);
    const now = pending(s);
    assert.equal(now.reduce((t, x) => t + x.q, 0), afterNotLeft, `partiti ${shipped}: dopo «Non parte più»`);
    for (const x of now) assert.deepEqual([x.times, x.from, x.unit], [1, made.a, 3.2]);
    assert.match(now.at(-1)!.note, /non parte più/);
    assert.match(s.audit.at(-1)!.detail, new RegExp(`tornano in attesa per il prossimo ordine: X01 ${afterNotLeft - afterCancel} CRT`));
    sane(s);
  }
});

test('NON cambia: ordine senza riporti, «Non parte più» e «non vuole il resto» non toccano i riporti di nessuno', () => {
  let s = create(base(), 100, { carryRest: true });
  const waiting = structuredClone(s.carryovers);
  // Ordine di K senza prendere il riporto (lasciato in attesa): 30 dalla cella.
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, 'X01'), code: '261299', expiry: '2027-12-31', area: 'Cella PROVA', quantity: 200 } });
  s = create(s, 30, { waitAll: true, carry: { take: [], keep: waiting!.map(c => c.id), cancel: [] } }); const c = last(s).id;
  s = act(s, { type: 'order.prepare', orderId: c, lines: [{ lotId: lotOf(s, '261299'), quantity: 10, reason: 'cliente' }], closeRest: true } as Action);
  assert.deepEqual(s.carryovers, waiting);
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [c], kind: 'FA' }] });
  s = act(s, { type: 'ts.issue', entries: [{ ref: byId(s, c).ts!.ref, number: '46', date: DAY }], source: 'mano' });
  s = act(s, { type: 'order.notLeft', orderId: c, n: 1, mode: 'never', reason: 'Camion guasto (prova)' } as Action);
  assert.deepEqual(s.carryovers, waiting);
  assert.doesNotMatch(s.audit.at(-1)!.detail, /tornano in attesa/);
  sane(s);
});
