/**
 * Carichi 2/9 · bozze per la bolla (lib/bolla.ts): tipo di base, riferimento PC, righe dal pronto, colli = cartoni,
 * pedane, giorno del trasporto, note in fondo e avvisi. Il numero lo dà solo TeamSystem. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../lib/domain.ts';
import { bollaDrafts, FOOT_NOTES_DEFAULT } from '../lib/bolla.ts';
import { tsRef } from '../lib/ts-flow.ts';
import { act, base, customer, dispatch, emitted, lotId, lastOrder, newOrder, order, prepare, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';
import { trialVat } from '../lib/trial.ts';

test('un documento per cliente, indirizzo e OdA; DDT con la consegna, fattura accompagnatoria per chi ritira', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 10]]); const b = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 10]], { customerRef: { number: '4500000123', date: '2026-12-09' } }); const c = lastOrder(s);
  s = newOrder(s, '8103', [['261207', 5]]); const r = lastOrder(s);
  const drafts = bollaDrafts(s, [a, b, c, r], TODAY);
  assert.deepEqual(drafts.map(d => [d.orderIds, d.kind, d.carrier]), [[[a, b], 'DDT', 'Mittente'], [[c], 'DDT', 'Mittente'], [[r], 'FA', 'Destinatario']]);
  assert.equal(drafts[0].id, `${[a, b].sort().join('+')}-U1`);
  assert.equal(drafts[0].ref, tsRef([a, b], 1));
  assert.equal(drafts[0].kindName, 'DDT'); assert.equal(drafts[2].kindName, 'Fattura accompagnatoria');
  assert.equal(drafts[0].transportReason, 'Vendita');
  assert.equal(drafts[0].destination, 'Via di Prova 9 (prova)'); assert.equal(drafts[2].destination, undefined);
  assert.equal(drafts[1].footNotes, `${FOOT_NOTES_DEFAULT} Vs. ordine n. 4500000123 del 09/12/2026.`);
  assert.equal(FOOT_NOTES_DEFAULT, 'Prodotto surgelato – conservare a −18 °C o più freddo.');
});

test('righe dal pronto, colli = cartoni, pedane contate al pronto, tipo e riferimento del passaggio', () => {
  let s = base();
  s = newOrder(s, '8101', [['261205', 30], ['261204', 54], ['261206', 10]]); const a = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: lotId(s, '261205'), quantity: 30 }, { lotId: lotId(s, '261204'), quantity: 50, reason: 'mancano' }, { lotId: lotId(s, '261206'), quantity: 10 }], pallets: 3 });
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a], kind: 'FA' }] });
  const [d] = bollaDrafts(s, [a], TODAY);
  assert.deepEqual(d.rows.map(x => [x.code, x.lot, x.quantity, x.cartons]), [['00123', '261204', 50, 50], ['00123', '261205', 30, 30], ['00124', '261206', 10, 10]]);
  assert.equal(d.pieces, 90, 'colli = cartoni');
  assert.equal(d.pallets, 3); assert.equal(d.appearance, 'Cartoni su 3 pedane EPAL');
  assert.equal(d.kind, 'FA', 'tipo del passaggio'); assert.equal(d.ref, order(s, a).ts!.ref);
  assert.equal(d.tsState, 'passato');
  assert.deepEqual(d.warnings, ['Mancano partita IVA e codice fiscale.']);
});

test('prima del pronto: righe aperte con l’avviso, pedane dal piano delle pedane, giorno del trasporto dal piano di carico', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 60]], { date: addDays(TODAY, 2) }); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: addDays(TODAY, 1), entries: [{ orderId: a, vehicleId: vehicleId(s, 'Furgone PROVA 1'), stop: 1 }] });
  const [d] = bollaDrafts(s, [a], TODAY);
  assert.deepEqual(d.rows.map(x => [x.lot, x.quantity]), [['261204', 60]]);
  assert.equal(d.pallets, 2, '60 cartoni con la regola 9 × 6');
  assert.equal(d.transportDay, addDays(TODAY, 1), 'giorno di carico, non la data consigliata');
  assert.equal(d.vehicleName, 'Furgone PROVA 1'); assert.equal(d.plate, 'AB123CD');
  assert.ok(d.warnings.includes('Ordine non ancora pronto: righe da preparare.'));
});

test('avvisi: cliente non in anagrafica, lotto scaduto il giorno del trasporto; dati del cliente completi', () => {
  let s = base();
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '251220', expiry: '2026-12-20', area: 'Cella PROVA', quantity: 10 } });
  s = act(s, { type: 'order.create', order: { customer: 'Cliente PROVA occasionale', delivery: 'noi', deliveryAddress: 'Via Occasionale 1 (prova)', date: '2026-12-19', lines: [{ lotId: lotId(s, '251220'), quantity: 5 }] } });
  // Il carico slitta al 22/12, dopo la scadenza del lotto.
  s = act(s, { type: 'load.plan', day: '2026-12-22', entries: [{ orderId: s.orders.at(-1)!.id }] });
  const [d] = bollaDrafts(s, [s.orders.at(-1)!.id], TODAY);
  assert.deepEqual(d.customer, { known: false, name: 'Cliente PROVA occasionale' });
  assert.deepEqual(d.warnings, ['Ordine non ancora pronto: righe da preparare.', 'Lotto scaduto: non può partire.', 'Cliente non in anagrafica: in TeamSystem va scelto a mano.']);
  const vat = trialVat('9000000077');
  s = act(s, { type: 'customer.update', customerId: customer(s, '8102').id, customer: { code: '8102', name: 'Bar PROVA Rossi', delivery: 'noi', vatNumber: vat, legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', addresses: [{ address: 'Piazza di Prova 1 (prova)' }] } });
  s = newOrder(s, '8102', [['261207', 5]]); const b = lastOrder(s);
  const [e] = bollaDrafts(s, [b], TODAY);
  assert.deepEqual(e.customer, { known: true, name: 'Bar PROVA Rossi', code: '8102', vatNumber: vat, address: 'Via Legale 3 (prova)', cap: '00100', city: 'Città di Prova', province: 'RM' });
  assert.ok(!e.warnings.includes('Mancano partita IVA e codice fiscale.'));
});

test('ordine partito: righe dell’ultima uscita, pedane, EPAL e mezzo della partenza, nota EPAL in fondo', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '128', 1);
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 2, epalIn: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1'), driver: 'Autista PROVA A' } });
  const [d] = bollaDrafts(s, [a], TODAY);
  assert.deepEqual(d.rows.map(x => [x.lot, x.quantity]), [['261204', 20]]);
  assert.equal(d.pallets, 1); assert.equal(d.epalOut, 2); assert.equal(d.driver, 'Autista PROVA A');
  assert.equal(d.footNotes, `${FOOT_NOTES_DEFAULT} EPAL a rendere: consegnate 2.`);
  assert.equal(d.tsState, 'partito');
  assert.equal(d.transportDay, TODAY);
});

test('note in fondo e causale dalle impostazioni dei carichi', () => {
  let s = base();
  s = act(s, { type: 'carichi.update', settings: { footNotes: 'Surgelato PROVA: −18 °C.', transportReason: 'Conto vendita' } });
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a); s = send(s, [a]);
  const [d] = bollaDrafts(s, [a], TODAY);
  assert.equal(d.footNotes, 'Surgelato PROVA: −18 °C.'); assert.equal(d.transportReason, 'Conto vendita');
});
