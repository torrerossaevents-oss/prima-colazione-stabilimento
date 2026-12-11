/**
 * Carichi 2/9 · piano di carico (giorno, mezzo, fermata) e pedane del pronto. Il piano non tocca righe, prenotazioni, FEFO
 * né codice del foglio; il numero del documento non sta nel piano (si registra in «TeamSystem»). Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, orderSheetCode, reservationIndex } from '../lib/domain.ts';
import { act, base, check, lastOrder, newOrder, order, prepare, rejects, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const DAY = 'Giorno di carico: scegli un giorno fra ieri e i prossimi 60 giorni.';

test('load.plan: ieri e oggi + 60 ammessi; oggi − 2 e oggi + 61 rifiutati; liste e fermate controllate', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  const van = vehicleId(s, 'Furgone PROVA 1');
  for (const day of [addDays(TODAY, -1), addDays(TODAY, 60)]) assert.equal(order(act(s, { type: 'load.plan', day, entries: [{ orderId: a, vehicleId: van, stop: 1 }] }), a).plan!.day, day);
  for (const day of [addDays(TODAY, -2), addDays(TODAY, 61), '2026-02-30', '']) rejects(() => act(s, { type: 'load.plan', day, entries: [{ orderId: a }] }), DAY);
  rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: [] }), 'Piano di carico non valido.');
  rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: Array.from({ length: 351 }, (_, i) => ({ orderId: `o${i}` })) }), 'Piano di carico non valido.');
  rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a }], clear: [a] }), 'Lo stesso ordine compare due volte nel piano.');
  rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: 'non-esiste' }] }), 'Ordine non trovato.');
  for (const stop of [0, 100, 1.5]) rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop }] }), 'Fermata: un numero da 1 a 99.');
  check(s);
});

test('load.plan: ordine chiuso, ritiro sul mezzo, mezzo disattivato, documento nel piano: rifiutati', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8103', [['261206', 10]]); const r = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]]); const x = lastOrder(s);
  s = act(s, { type: 'order.cancel', orderId: x });
  const van = vehicleId(s, 'Furgone PROVA 1');
  rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: x }] }), 'L’ordine di Bar PROVA Rossi è chiuso: non va in un carico.');
  rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: r, vehicleId: van }] }), 'Forno PROVA Verdi ritira la merce: non va su un nostro mezzo.');
  rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, doc: { kind: 'DDT', number: '128', date: TODAY } }] }), 'Il numero del documento si registra in «TeamSystem», non nel piano.');
  const off = act(s, { type: 'vehicle.active', vehicleId: van, active: false });
  rejects(() => act(off, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van }] }), 'Mezzo non trovato o disattivato: ricarica la pagina.');
  rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: 'non-esiste' }] }), 'Mezzo non trovato o disattivato: ricarica la pagina.');
  check(s);
});

test('load.plan: stessa fermata dello stesso mezzo solo per lo stesso cliente e indirizzo; clear toglie dal giorno', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 10]]); const b = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]]); const c = lastOrder(s);
  s = newOrder(s, '8103', [['261205', 5]]); const r = lastOrder(s);
  s = newOrder(s, '8102', [['261205', 5]]); const f = lastOrder(s);
  const van = vehicleId(s, 'Furgone PROVA 1');
  rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 2 }, { orderId: c, vehicleId: van, stop: 2 }] }), 'Fermata 2 del Furgone PROVA 1: ci sono due clienti diversi, Market PROVA Bianchi e Bar PROVA Rossi. Dai a ciascuno la sua fermata.');
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: c, vehicleId: van, stop: 2 }, { orderId: a, vehicleId: van, stop: 1 }, { orderId: b, vehicleId: van, stop: 1 }, { orderId: f }, { orderId: r }] });
  assert.equal(s.audit.at(-1)!.detail, 'Piano di carico di venerdì 11/12/2026 – Furgone PROVA 1 · AB123CD: 1 Market PROVA Bianchi, 2 Bar PROVA Rossi; da assegnare: Bar PROVA Rossi; ritira il cliente: Forno PROVA Verdi.');
  assert.deepEqual(order(s, a).plan, { day: TODAY, vehicleId: van, stop: 1, at: '2026-12-11T09:00:00.000Z' });
  // Un altro salvataggio non può mettere un altro cliente sulla fermata 1.
  rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: f, vehicleId: van, stop: 1 }] }), 'Fermata 1 del Furgone PROVA 1: ci sono due clienti diversi, Market PROVA Bianchi e Bar PROVA Rossi. Dai a ciascuno la sua fermata.');
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: f, vehicleId: van, stop: 3 }], clear: [c] });
  assert.equal(order(s, c).plan, undefined);
  assert.match(s.audit.at(-1)!.detail, /; tolti dal giorno: Bar PROVA Rossi\.$/);
  check(s);
});

test('il piano non cambia righe, prenotazioni, FEFO né codice del foglio, e non muove merce', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20], ['261206', 10]]); const a = lastOrder(s);
  const before = { lines: structuredClone(order(s, a).lines), reserved: [...reservationIndex(s)], code: orderSheetCode(order(s, a)), lots: structuredClone(s.lots) };
  s = act(s, { type: 'load.plan', day: addDays(TODAY, 1), entries: [{ orderId: a, vehicleId: vehicleId(s, 'Furgone PROVA 1'), stop: 4 }] });
  assert.deepEqual(order(s, a).lines, before.lines);
  assert.deepEqual([...reservationIndex(s)], before.reserved);
  assert.equal(orderSheetCode(order(s, a)), before.code);
  assert.deepEqual(s.lots, before.lots);
  assert.equal(s.audit.at(-1)!.moves, undefined, 'nessun movimento');
  check(s);
});

test('order.prepare con le pedane: salvate nel pronto e nel dettaglio; fuori misura rifiutate', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 150]]); const a = lastOrder(s);
  for (const bad of [-1, 100, 2.5, '3']) rejects(() => act(s, { type: 'order.prepare', orderId: a, pallets: bad as number }), 'Pedane: un numero intero da 0 a 99.');
  s = prepare(s, a, 3);
  assert.equal(order(s, a).prepared!.pallets, 3);
  assert.equal(s.audit.at(-1)!.detail, 'Ordine Market PROVA Bianchi: pronto per l’uscita 1, 150 su 150, su 3 pedane. Giacenza fisica invariata.');
  s = newOrder(s, '8102', [['261207', 5]]); const b = lastOrder(s);
  s = prepare(s, b);
  assert.equal('pallets' in order(s, b).prepared!, false, 'senza pedane: campo assente');
  check(s);
});

test('giro 1: fermata occupata da un ordine nascosto (in attesa di produzione) e mezzo con l’ATP scaduto nel piano', () => {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1'); const old = vehicleId(s, 'Furgone PROVA 2');
  // Ordine che aspetta tutto: nella schermata non si vede fra le fermate, ma ha il suo posto nel piano.
  s = newOrder(s, '8102', [['261207', 5]], { waitAll: true }); const w = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: w, vehicleId: van, stop: 2 }] });
  s = structuredClone(s); order(s, w).toProduce = [{ productId: s.products[2].id, quantity: 50 }]; order(s, w).waitAll = true;
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  rejects(() => act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 2 }] }), 'Fermata 2 del Furgone PROVA 1: ci sono due clienti diversi, Bar PROVA Rossi (in attesa di produzione, non si vede fra le fermate) e Market PROVA Bianchi. Dai a ciascuno la sua fermata.');
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: old, stop: 1 }] });
  assert.match(s.audit.at(-1)!.detail, / ATP scaduto: questo mezzo non parte \(Furgone PROVA 2\)\.$/);
});
