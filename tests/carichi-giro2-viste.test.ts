/**
 * Collaudo giro 2, viste: la consegna non riuscita non sembra una consegna fatta (punto 2), l'ora vera di partenza si
 * vede (punto 10), Calendario con gli ordini in attesa e i mezzi non validi (punto 9). Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDays } from '../lib/calendar.ts';
import { dayLoads } from '../lib/day-loads.ts';
import { departedText } from '../lib/loads-view.ts';
import { vehicleSheet } from '../lib/load-sheet.ts';
import { recallLot } from '../lib/lot-recall.ts';
import { deliveryLabel } from '../lib/order-demand.ts';
import { departedDocs, isFailed, orderFailed } from '../lib/shipments.ts';
import { act, base, check, dispatch, emitted, lastOrder, newOrder, order, TODAY, vehicleId } from './helpers/carichi-prova.ts';

function failedScenario() {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }] });
  s = emitted(s, [a], '130');
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 1, vehicleId: van, time: '05:40' } });
  s = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)', epalBack: true });
  return { s, a, van };
}

test('punto 2: la consegna non riuscita è segnata in partenze, Carichi, foglio del mezzo, Calendario, richiamo e scheda', () => {
  const { s, a, van } = failedScenario();
  const o = order(s, a);
  assert.equal(isFailed(o.documents[0]), true);
  assert.equal(orderFailed(o), true);
  assert.deepEqual(departedDocs(s, o).map(x => x.failed), [true]);
  // Carichi del giorno: la fermata dice «Non consegnato», non occupa posti.
  const v = dayLoads(s, TODAY, TODAY).vehicles.find(x => x.vehicle.id === van)!;
  assert.equal(v.stops[0].failed, true);
  assert.equal(v.stops[0].statusNote, 'Non consegnato');
  assert.equal(v.slotsUsed, 0);
  assert.equal(departedText(s, v.stops[0], TODAY), 'Non consegnato · DDT 130 · merce in Resi – quarantena');
  // Foglio del mezzo: fuori da ordine di carico, cassone ed EPAL al rientro.
  const sheet = vehicleSheet(v, TODAY);
  assert.deepEqual(sheet.loadOrder, []);
  assert.deepEqual(sheet.epalCustomers, []);
  assert.ok(sheet.slots.every(x => x === null));
  // Calendario: non è una partenza e non conta nei posti.
  const [cell] = calendarDays(s, TODAY, TODAY, TODAY);
  assert.equal(cell.deliveries.filter(e => e.kind === 'partito').length, 0);
  assert.equal(cell.totals.slotsUsed, 0);
  // Richiamo: la riga resta, con la nota e l'ora vera.
  const r = recallLot({ state: s, lot: '261204', archiveIncluded: false, today: TODAY });
  const got = r.items[0].received.find(x => x.orderId === a)!;
  assert.deepEqual([got.failed, got.time], [true, '05:40']);
  // Stato dell'ordine: «Consegna non riuscita» in rosso.
  assert.deepEqual(deliveryLabel(o, TODAY), { label: 'Consegna non riuscita', tone: 'red' });
  check(s);
});

test('punto 10: la fermata partita mostra l’ora vera di partenza, non quella della registrazione', () => {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }] });
  s = emitted(s, [a], '131');
  // Registrata alle 10 (NOW), partita davvero alle 05:35.
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 0, vehicleId: van, time: '05:35' } });
  const stop = dayLoads(s, TODAY, TODAY).vehicles.find(x => x.vehicle.id === van)!.stops[0];
  assert.equal(departedText(s, stop, TODAY), 'Partito 05:35 · DDT 131');
});

test('punto 9: Calendario con l’ordine «aspetta tutto» e con un mezzo con l’ATP scaduto', () => {
  let s = base();
  const c = s.customers!.find(x => x.code === '8102')!;
  const plum = s.products.find(p => p.code === '00210')!;
  // 150 CRT di plumcake, 100 in cella: 50 da produrre, il cliente aspetta tutto.
  s = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, date: TODAY, waitAll: true, lines: [{ productId: plum.id, quantity: 150 }] } });
  // Un ordine sul mezzo con l'ATP scaduto e uno da assegnare.
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: vehicleId(s, 'Furgone PROVA 2'), stop: 1 }] });
  s = newOrder(s, '8101', [['261205', 10]], { date: TODAY, deliveryAddressId: s.customers!.find(x => x.code === '8101')!.addresses[1].id });
  const [cell] = calendarDays(s, TODAY, TODAY, TODAY);
  assert.equal(cell.totals.waitingCrt, 150, 'i 150 CRT in attesa si vedono');
  assert.equal(cell.totals.toProduce, 50);
  assert.equal(cell.totals.slotsUsed, 0, 'posti usati: solo i mezzi con l’ATP valido');
  assert.equal(cell.totals.slotsOff, 1);
  assert.equal(cell.totals.slotsUnassigned, 1);
});
