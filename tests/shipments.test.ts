/** Uscite di un ordine viste una volta sola (carichi, dal 11/12/2026). Solo dati inventati, con «PROVA». */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Order, State } from '../lib/domain.ts';
import { lastStopOf, shipmentViews } from '../lib/shipments.ts';

const order = (documents: Order['documents'], extra: Partial<Order> = {}): Order => ({ id: 'o1', customer: 'Bar PROVA', destination: 'Ritira il cliente', status: 'partial', lines: [], documents, ...extra });

test('correzione con lo stesso riferimento: una voce, quantità sommate, documento e carico della prima', () => {
  const load = { pallets: 3, epalOut: 3, epalIn: 0, vehicleName: 'Furgone PROVA 1', plate: 'PROVA01' };
  const views = shipmentViews(order([
    { reference: 'DDT 128 del 11/12/2026', at: '2026-12-11T06:00:00.000Z', quantities: [{ lotId: 'a', quantity: 54 }, { lotId: 'b', quantity: 10 }], n: 1, doc: { kind: 'DDT', number: '128', date: '2026-12-11' }, load },
    { reference: 'DDT 128 del 11/12/2026', at: '2026-12-11T08:00:00.000Z', quantities: [{ lotId: 'b', quantity: 2 }], n: 1, note: 'Correzione PROVA', doc: { kind: 'DDT', number: '128', date: '2026-12-11' }, swaps: [{ at: '2026-12-11T09:00:00.000Z', fromLotId: 'a', toLotId: 'c', quantity: 1, reason: 'Prova', responsible: 'Ufficio PROVA' }] },
    { reference: 'DDT 131 del 12/12/2026', at: '2026-12-12T06:00:00.000Z', quantities: [{ lotId: 'a', quantity: 6 }], n: 2 },
  ]));
  assert.equal(views.length, 2);
  assert.deepEqual(views[0].quantities, [{ lotId: 'a', quantity: 54 }, { lotId: 'b', quantity: 12 }]);
  assert.equal(views[0].at, '2026-12-11T06:00:00.000Z', 'ora della prima registrazione');
  assert.deepEqual(views[0].load, load); assert.equal(views[0].corrections, 1); assert.equal(views[0].note, 'Correzione PROVA');
  assert.equal(views[0].swaps.length, 1);
  assert.deepEqual([views[1].n, views[1].reference, views[1].corrections, views[1].load], [2, 'DDT 131 del 12/12/2026', 0, undefined]);
});

test('documenti di prima senza n; documenti senza quantità esclusi', () => {
  const views = shipmentViews(order([
    { reference: 'DDT PROVA 1', at: '2026-12-01T06:00:00.000Z', quantities: [{ lotId: 'a', quantity: 5 }] },
    { reference: 'Fattura PROVA 9', at: '2026-12-02T06:00:00.000Z', quantities: [] },
    { reference: 'DDT PROVA 2', at: '2026-12-03T06:00:00.000Z', quantities: [{ lotId: 'a', quantity: 3 }] },
    { reference: 'DDT PROVA 1', at: '2026-12-04T06:00:00.000Z', quantities: [{ lotId: 'a', quantity: 1 }] },
  ]));
  assert.deepEqual(views.map(v => [v.n, v.reference, v.quantities[0].quantity, v.corrections]), [[1, 'DDT PROVA 1', 6, 1], [2, 'DDT PROVA 2', 3, 0]]);
  assert.deepEqual(shipmentViews(order([])), []);
});

test('il giro si ricorda: fermata dell’ultima partenza del cliente', () => {
  const state = { orders: [
    order([{ reference: 'DDT 1 del 01/12/2026', at: '2026-12-01T06:00:00.000Z', quantities: [{ lotId: 'a', quantity: 1 }], load: { pallets: 1, epalOut: 0, epalIn: 0, stop: 4 } }], { id: 'o1', customerId: 'c1' }),
    order([{ reference: 'DDT 2 del 03/12/2026', at: '2026-12-03T06:00:00.000Z', quantities: [{ lotId: 'a', quantity: 1 }], load: { pallets: 1, epalOut: 0, epalIn: 0, stop: 2 } }], { id: 'o2', customerId: 'c1' }),
    order([{ reference: 'DDT 3 del 05/12/2026', at: '2026-12-05T06:00:00.000Z', quantities: [{ lotId: 'a', quantity: 1 }], load: { pallets: 1, epalOut: 0, epalIn: 0, stop: 7 } }], { id: 'o3', customerId: 'c2' }),
    order([{ reference: 'DDT 4 del 06/12/2026', at: '2026-12-06T06:00:00.000Z', quantities: [{ lotId: 'a', quantity: 1 }] }], { id: 'o4', customerId: 'c1' }),
  ] } as Pick<State, 'orders'>;
  assert.equal(lastStopOf(state, 'c1'), 2);
  assert.equal(lastStopOf(state, 'c2'), 7);
  assert.equal(lastStopOf(state, 'c9'), undefined);
});
