/**
 * Carichi 2/9 · calcoli puri del flusso TeamSystem (lib/ts-flow.ts): stato del documento, riferimento PC, gruppi per
 * «Passa a TeamSystem» e controllo di fine giornata dell'amministrazione. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultKind, eveningCheck, EVENING_LISTS, tsGroups, tsRef, tsState, TS_STATE_NAMES } from '../lib/ts-flow.ts';
import { act, base, customer, dispatch, emitted, lotId, lastOrder, newOrder, order, prepare, send, TODAY } from './helpers/carichi-prova.ts';

test('tsState nei cinque casi: nessuno, passato, emesso, da rifare, partito', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20], ['261206', 10]]); const a = lastOrder(s);
  assert.equal(tsState(order(s, a)), 'nessuno');
  s = prepare(s, a);
  assert.equal(tsState(order(s, a)), 'nessuno');
  s = send(s, [a]);
  assert.equal(tsState(order(s, a)), 'passato');
  s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '128', date: TODAY }], source: 'mano' });
  assert.equal(tsState(order(s, a)), 'emesso');
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Cartone rotto (prova)' });
  s = act(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: lotId(s, '261204'), quantity: 20 }, { lotId: lotId(s, '261206'), quantity: 9, reason: 'mancano' }] });
  assert.equal(tsState(order(s, a)), 'da-rifare');
  s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '128', date: TODAY }], source: 'mano' });
  assert.equal(tsState(order(s, a)), 'emesso', 'confermato');
  s = dispatch(s, a, { note: 'Un cartone in meno (prova)' });
  assert.equal(tsState(order(s, a)), 'nessuno', 'parziale: l’uscita 2 non ha ancora documento');
  s = act(s, { type: 'order.cancel', orderId: a });
  assert.equal(tsState(order(s, a)), 'nessuno');
  s = newOrder(s, '8102', [['261207', 5]]); const b = lastOrder(s);
  s = emitted(s, [b], '129'); s = dispatch(s, b);
  assert.equal(tsState(order(s, b)), 'partito');
  assert.equal(TS_STATE_NAMES.emesso, 'Documento emesso');
});

test('tsRef: prime 8 lettere del primo ordine, uscita e numero degli altri ordini', () => {
  assert.equal(tsRef(['90b910be-0000-4000-8000-000000000001'], 1), 'PC 90B910BE-1');
  assert.equal(tsRef(['90b910be-0000-4000-8000-000000000001', '1a2b3c4d-0000-4000-8000-000000000002', 'ffffffff-0000'], 2), 'PC 90B910BE-2+2');
});

test('tsGroups e defaultKind: un documento per cliente, indirizzo e OdA; fattura accompagnatoria di base per chi ritira', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 10]]); const b = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 5]], { deliveryAddressId: customer(s, '8101').addresses[1].id }); const c = lastOrder(s);
  s = newOrder(s, '8103', [['261207', 5]]); const r = lastOrder(s);
  const groups = tsGroups(s, [r, c, b, a]);
  assert.deepEqual(groups.map(g => [g.orderIds, g.kind]), [[[a, b], 'DDT'], [[c], 'DDT'], [[r], 'FA']]);
  assert.equal(defaultKind(s, order(s, r)), 'FA');
  s = act(s, { type: 'carichi.update', settings: { pickupKind: 'DDT' } });
  assert.equal(defaultKind(s, order(s, r)), 'DDT');
});

test('eveningCheck: emesso non partito, partenza con il solo riferimento, passato senza numero, partenza diversa dal pronto', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]]); const b = lastOrder(s);
  s = newOrder(s, '8103', [['261206', 10]]); const c = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 30]], { deliveryAddressId: customer(s, '8101').addresses[1].id }); const d = lastOrder(s);
  s = emitted(s, [a], '128');
  s = prepare(s, b); s = dispatch(s, b, { documentRef: 'Bolla a mano PROVA 3' });
  s = prepare(s, c); s = send(s, [c]);
  s = emitted(s, [d], '130'); s = dispatch(s, d, { quantities: [{ lotId: lotId(s, '261205'), quantity: 25 }], note: 'Una pedana dopo (prova)' });
  const out = eveningCheck(s, TODAY, TODAY);
  assert.deepEqual(out.emessiNonPartiti.map(x => x.text), ['DDT 128 del 11/12/2026 · Market PROVA Bianchi: emesso in TeamSystem, merce non ancora partita.']);
  assert.deepEqual(out.partitiSenzaDocumento.map(x => x.text), ['Bar PROVA Rossi · uscita 1 del 11/12/2026: partita con il riferimento «Bolla a mano PROVA 3», senza documento di TeamSystem.']);
  assert.deepEqual(out.passatiSenzaNumero.map(x => x.text), [`Forno PROVA Verdi (rif. ${order(s, c).ts!.ref}): passato a TeamSystem il 11/12/2026, numero non ancora registrato.`]);
  assert.deepEqual(out.partitiDiversi.map(x => x.text), ['Market PROVA Bianchi · DDT 130 del 11/12/2026: partito diverso dal pronto (00123 lotto 261205: 25 invece di 30). Correggi il documento in TeamSystem.']);
  // Un altro giorno: niente partenze diverse; le partenze senza documento restano per 7 giorni.
  const later = eveningCheck(s, '2026-12-18', '2026-12-18');
  assert.equal(later.partitiDiversi.length, 0);
  assert.equal(later.partitiSenzaDocumento.length, 0, 'oltre i 7 giorni');
  assert.equal(eveningCheck(s, '2026-12-17', '2026-12-17').partitiSenzaDocumento.length, 1);
});

test('eveningCheck, quinta lista: partenza col riferimento libero mentre c’era un documento emesso (dati di prima)', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]]); const b = lastOrder(s);
  s = emitted(s, [a], '128');
  // Oggi il server lo impedisce: la partenza col solo riferimento si costruisce come l'avrebbe scritta il codice di prima.
  const old = structuredClone(s); const o = order(old, a);
  const lines = o.prepared!.lines.map(l => ({ lotId: l.lotId, quantity: l.quantity }));
  for (const l of o.lines) l.shipped = l.quantity;
  o.documents.push({ reference: 'Bolla a mano PROVA 7', at: '2026-12-11T10:00:00.000Z', quantities: lines, n: 1, prepared: { ...o.prepared!, n: 1 } });
  o.status = 'dispatched'; o.closedAt = '2026-12-11T10:00:00.000Z'; delete o.prepared;
  // Una partenza col solo riferimento senza documento emesso resta nella seconda lista.
  s = prepare(old, b); s = dispatch(s, b, { documentRef: 'Bolla a mano PROVA 8' });
  const out = eveningCheck(s, TODAY, TODAY);
  assert.deepEqual(out.riferimentoConEmesso.map(x => x.text), ['Market PROVA Bianchi · uscita 1 del 11/12/2026: partita con il riferimento «Bolla a mano PROVA 7» mentre c’era il DDT 128 del 11/12/2026 emesso in TeamSystem. Controlla quale documento ha accompagnato la merce.']);
  assert.deepEqual(out.partitiSenzaDocumento.map(x => x.orderId), [b], 'non contata due volte');
  assert.deepEqual(EVENING_LISTS.map(l => l.key), ['emessiNonPartiti', 'partitiSenzaDocumento', 'passatiSenzaNumero', 'partitiDiversi', 'riferimentoConEmesso']);
});
