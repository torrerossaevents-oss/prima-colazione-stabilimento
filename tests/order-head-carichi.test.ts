/** Nuovo ordine, carichi (dal 11/12/2026): rif. ordine del cliente (OdA) e «Copia le righe dell'ultimo ordine». Solo dati PROVA. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type State } from '../lib/domain.ts';
import { changeCustomer, emptyOrderHead, lastOrderRows, orderHeadInput } from '../lib/order-head.ts';

let sequence = 0;
const now = '2026-12-11T09:00:00.000Z';
const act = (state: State, action: Action) => applyAction(state, action, { now, id: () => `id-${++sequence}` });

function fixture(): State {
  let s = act(initialState(), { type: 'product.add', product: { code: 'T01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'product.add', product: { code: 'T02', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'product.add', product: { code: 'T03', name: 'Sfoglia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  // Due lotti di T01: un ordine da 30 prende 20 dal primo e 10 dal secondo (righe per lotto da sommare).
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-06-01', area: 'Cella PROVA', quantity: 20 } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261202', expiry: '2027-06-02', area: 'Cella PROVA', quantity: 100 } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[1].id, code: '261203', expiry: '2027-06-03', area: 'Cella PROVA', quantity: 100 } });
  s = act(s, { type: 'customer.add', customer: { code: '7001', name: 'Market PROVA', delivery: 'ritira' } });
  s = act(s, { type: 'customer.add', customer: { code: '7002', name: 'Bar PROVA', delivery: 'ritira' } });
  return s;
}
const customerId = (s: State, code: string) => s.customers!.find(c => c.code === code)!.id;

test('orderHeadInput: senza rif. nessun customerRef; con numero e data il riferimento; la data da sola non basta', () => {
  const s = fixture();
  const head = { ...emptyOrderHead(s.customers!), customerId: customerId(s, '7001'), delivery: 'ritira' as const };
  assert.equal(head.refNumber, ''); assert.equal(head.refDate, '');
  assert.equal(Object.hasOwn(orderHeadInput(head), 'customerRef'), false);
  assert.deepEqual(orderHeadInput({ ...head, refNumber: ' 4500012345 ', refDate: '2026-12-05' }).customerRef, { number: '4500012345', date: '2026-12-05' });
  assert.deepEqual(orderHeadInput({ ...head, refNumber: '4500012345' }).customerRef, { number: '4500012345' });
  assert.equal(Object.hasOwn(orderHeadInput({ ...head, refNumber: '  ', refDate: '2026-12-05' }), 'customerRef'), false);
  // Cambiando cliente il riferimento si toglie: era dell'ordine del cliente di prima.
  const changed = changeCustomer({ ...head, refNumber: '4500012345', refDate: '2026-12-05' });
  assert.deepEqual([changed.refNumber, changed.refDate], ['', '']);
  // Il server salva il riferimento nell'ordine.
  const o = act(s, { type: 'order.create', order: { ...orderHeadInput({ ...head, refNumber: '4500012345', refDate: '2026-12-05' }), lines: [{ productId: s.products[1].id, quantity: 5 }] } }).orders.at(-1)!;
  assert.deepEqual(o.customerRef, { number: '4500012345', date: '2026-12-05' });
});

test('lastOrderRows: ultimo ordine non annullato del cliente, righe sommate per articolo, da produrre compreso', () => {
  let s = fixture();
  const a = customerId(s, '7001'), b = customerId(s, '7002');
  assert.equal(lastOrderRows(s, a), undefined, 'nessun ordine');
  assert.equal(lastOrderRows(s, ''), undefined, 'nessun cliente scelto');
  s = act(s, { type: 'order.create', order: { customerId: a, delivery: 'ritira', date: '2026-12-12', lines: [{ productId: s.products[1].id, quantity: 4 }] } });
  // Ultimo ordine di A: T01 su due lotti (20 + 10) e T03 da produrre (12).
  s = act(s, { type: 'order.create', order: { customerId: a, delivery: 'ritira', date: '2026-12-15', waitAll: false, lines: [{ productId: s.products[0].id, quantity: 30 }, { productId: s.products[2].id, quantity: 12 }] } });
  const last = s.orders.at(-1)!;
  assert.equal(last.lines.length, 2, 'due lotti di T01'); assert.equal(last.toProduce?.[0].quantity, 12);
  // Un ordine di un altro cliente dopo non conta.
  s = act(s, { type: 'order.create', order: { customerId: b, delivery: 'ritira', lines: [{ productId: s.products[1].id, quantity: 1 }] } });
  assert.deepEqual(lastOrderRows(s, a), { at: '2026-12-15', rows: [{ productId: s.products[0].id, quantity: 30 }, { productId: s.products[2].id, quantity: 12 }] });
  // Annullato: si torna all'ordine di prima.
  s = act(s, { type: 'order.cancel', orderId: last.id, reason: 'Prova annullamento' });
  assert.deepEqual(lastOrderRows(s, a), { at: '2026-12-12', rows: [{ productId: s.products[1].id, quantity: 4 }] });
  // Senza data consigliata: niente data nel pulsante.
  s = act(s, { type: 'order.create', order: { customerId: a, delivery: 'ritira', lines: [{ productId: s.products[1].id, quantity: 2 }] } });
  assert.deepEqual(lastOrderRows(s, a), { rows: [{ productId: s.products[1].id, quantity: 2 }] });
});

test('lastOrderRows: se l’ultimo ordine ha solo articoli tolti dal catalogo si passa all’ordine valido di prima (revisore anagrafiche, 11/12/2026)', () => {
  let s = fixture();
  const a = customerId(s, '7001');
  s = act(s, { type: 'order.create', order: { customerId: a, delivery: 'ritira', date: '2026-12-12', lines: [{ productId: s.products[1].id, quantity: 4 }] } });
  s = act(s, { type: 'order.create', order: { customerId: a, delivery: 'ritira', lines: [{ productId: s.products[0].id, quantity: 5 }] } });
  // T01 tolto dal catalogo (stato scritto a mano: nessun comando cancella un articolo).
  const without = { ...s, products: s.products.filter(p => p.code !== 'T01') };
  assert.deepEqual(lastOrderRows(without, a), { at: '2026-12-12', rows: [{ productId: s.products[1].id, quantity: 4 }] }, 'il pulsante «come l’ultimo» resta, con l’ordine valido di prima');
  const none = { ...s, products: [] };
  assert.equal(lastOrderRows(none, a), undefined, 'nessun ordine con articoli in catalogo');
});
