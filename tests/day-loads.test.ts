/**
 * Carichi 2/9 · carichi del giorno (lib/day-loads.ts): ordine di consegna e di carico, ritiri, ordini senza giorno e in
 * ritardo, gruppi per OdA, NON CARICARE, vita residua, ATP, pedane scelte e da rifare, totali, codice del piano.
 * Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../lib/domain.ts';
import { configuredPlan, itemsOfOrder } from '../lib/pallet-config.ts';
import { dayLoads, orderLoadDay, planCodeOf, stopKeyOf } from '../lib/day-loads.ts';
import { act, base, customer, dispatch, emitted, lotId, lastOrder, newOrder, order, prepare, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

test('ordine di consegna (fermata del piano, poi orario) e di carico al contrario; ritiri, senza giorno, in ritardo', () => {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const m = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]], { date: TODAY }); const b = lastOrder(s);
  s = newOrder(s, '8103', [['261206', 10]], { date: TODAY }); const r = lastOrder(s);
  s = newOrder(s, '8102', [['261205', 5]]); const u = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 5]], { date: TODAY, deliveryAddressId: customer(s, '8101').addresses[1].id }); const l = lastOrder(s);
  s = act(s, { type: 'order.create', order: { customer: 'Cliente PROVA occasionale', delivery: 'noi', deliveryAddress: 'Via Occasionale 1 (prova)', date: TODAY, lines: [{ lotId: lotId(s, '261205'), quantity: 3 }] } });
  const f = s.orders.at(-1)!.id;
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: m, vehicleId: van, stop: 2 }, { orderId: b, vehicleId: van }, { orderId: l, vehicleId: van, stop: 1 }] });
  const day = dayLoads(s, TODAY, TODAY);
  const v1 = day.vehicles.find(v => v.vehicle.id === van)!;
  assert.deepEqual(v1.stops.map(x => [x.index, x.customer, x.loadIndex]), [[1, 'Market PROVA Bianchi', 3], [2, 'Market PROVA Bianchi', 2], [3, 'Bar PROVA Rossi', 1]]);
  assert.deepEqual(v1.stops.map(x => x.address), ['Via del Deposito 2 (prova)', 'Via di Prova 9 (prova)', 'Piazza di Prova 1 (prova)']);
  assert.deepEqual(v1.loadOrder.map(x => x.index), [3, 2, 1], 'si carica prima l’ultima consegna');
  assert.deepEqual(day.unassigned.map(x => x.customer), ['Cliente PROVA occasionale']);
  assert.deepEqual(day.pickups.map(x => [x.customer, x.delivery]), [['Forno PROVA Verdi', 'ritira']]);
  assert.deepEqual(day.undated.map(o => o.id), [u]);
  assert.equal(day.late.length, 0);
  assert.ok(day.pickups[0].orderIds.includes(r) && day.unassigned[0].orderIds.includes(f));
  // Il giorno dopo, gli ordini di oggi non partiti sono in ritardo.
  const tomorrow = addDays(TODAY, 1);
  assert.deepEqual(dayLoads(s, tomorrow, tomorrow).late.map(o => o.id).sort(), [m, b, r, l, f].sort());
  assert.equal(orderLoadDay(order(s, m)), TODAY);
  assert.equal(stopKeyOf(order(s, r)), `${customer(s, '8103').id}|ritira`);
});

test('gruppi per OdA: con il rif. ordine del cliente un documento per ordine, gli altri insieme', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 10]], { date: TODAY }); const b = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 10]], { date: TODAY, customerRef: { number: '4500000123' } }); const c = lastOrder(s);
  const stop = dayLoads(s, TODAY, TODAY).unassigned[0];
  assert.deepEqual(stop.groups.map(g => [g.orderIds, g.customerRef]), [[[a, b], undefined], [[c], '4500000123']]);
  assert.equal(stop.pallets, 2);
});

test('NON CARICARE con «e altri», vita residua, ATP scaduto: avvisi e fermate bloccate', () => {
  let s = base();
  const p = s.products.find(x => x.code === '00123')!.id;
  for (const [code, expiry] of [['251101', '2026-12-01'], ['251102', '2026-12-02'], ['251103', '2026-12-03']]) s = act(s, { type: 'lot.receive', lot: { productId: p, code, expiry, area: 'Cella PROVA', quantity: 5 } });
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 5 } });
  s = act(s, { type: 'lot.block', lotId: lotId(s, '261210'), blocked: 5 });
  s = act(s, { type: 'customer.add', customer: { code: '8104', name: 'Super PROVA GDO', delivery: 'noi', addresses: [{ address: 'Viale Grande 1 (prova)' }], gdo: true, minResidualPercent: 70 } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products.find(x => x.code === '00124')!.id, code: '260101', expiry: '2027-01-01', area: 'Cella PROVA', quantity: 10 } });
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const a = lastOrder(s);
  s = newOrder(s, '8104', [['260101', 10]], { date: TODAY }); const g = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: vehicleId(s, 'Furgone PROVA 2'), stop: 1 }, { orderId: g, vehicleId: vehicleId(s, 'Furgone PROVA 1'), stop: 1 }] });
  const day = dayLoads(s, TODAY, TODAY);
  const market = day.vehicles.find(v => v.vehicle.name === 'Furgone PROVA 2')!.stops[0];
  // Giro 2 (punto 12): una frase sola per articolo.
  assert.deepEqual(market.doNotLoad, ['00123: lotto 251101 SCADUTO in Cella PROVA; lotto 251102 SCADUTO in Cella PROVA; lotto 251103 SCADUTO in Cella PROVA; lotto 261210 bloccato: 5 CRT in Cella PROVA']);
  assert.deepEqual([market.status, market.statusNote], ['non-parte', 'ATP scaduto'], 'ATP scaduto: «Non parte», non «Bloccato» (giro 1)');
  assert.ok(day.warnings.includes('ATP del Furgone PROVA 2 scaduto il 30/11/2026: con questo mezzo i surgelati non partono.'));
  const gdo = day.vehicles.find(v => v.vehicle.name === 'Furgone PROVA 1')!.stops[0];
  assert.deepEqual(gdo.warnings, ['TMC troppo vicino per Super PROVA GDO: lotto 260101 al 5 %, il cliente vuole almeno il 70 %.']);
  assert.equal(gdo.status, 'da-controllare');
});

test('pedane scelte nel configuratore (numeri uguali) e pedane da rifare (avviso); posti del mezzo superati', () => {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 60], ['261206', 30]], { date: TODAY, pallets: [{ items: [{ code: '00123', cartons: 54 }] }, { items: [{ code: '00123', cartons: 6 }, { code: '00124', cartons: 30 }] }] }); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261205', 40], ['261207', 14]], { date: TODAY, pallets: [{ items: [{ code: '00123', cartons: 40 }, { code: '00210', cartons: 14 }] }] }); const b = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }, { orderId: b, vehicleId: van, stop: 2 }] });
  let day = dayLoads(s, TODAY, TODAY);
  const first = day.vehicles.find(v => v.vehicle.id === van)!.stops[0];
  const expected = configuredPlan(s, order(s, a).pallets!, itemsOfOrder(s, order(s, a), 'aperte'));
  assert.equal(first.pallets, expected.count); assert.equal(first.pallets, 2);
  assert.deepEqual(first.groups[0].plan.pallets.map(p => p.cartons), expected.pallets.map(p => p.cartons));
  assert.deepEqual(first.groups[0].stale, []);
  // Il pronto del secondo ha meno cartoni delle pedane scelte: pedane da rifare.
  s = act(s, { type: 'order.prepare', orderId: b, lines: [{ lotId: lotId(s, '261205'), quantity: 36, reason: 'mancano' }, { lotId: lotId(s, '261207'), quantity: 14 }], pallets: 1 });
  day = dayLoads(s, TODAY, TODAY);
  const second = day.vehicles.find(v => v.vehicle.id === van)!.stops[1];
  assert.deepEqual(second.groups[0].stale, [b]);
  assert.ok(second.warnings.includes('Pedane da rifare: Bar PROVA Rossi'));
  assert.equal(second.status, 'da-controllare');
  assert.equal(second.counted, 1, 'pedane contate al pronto');
  // Più pedane dei posti: «Troppo pieno: N pedane fuori» (ambra), la partenza resta possibile (giro 1). Giro 2 (punto 17):
  // solo sulla fermata caricata per ultima (la prima da consegnare), le altre restano come sono.
  const small = act(s, { type: 'vehicle.update', vehicleId: van, vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 2, atpClass: 'FRC', atpExpiry: '2027-03' } });
  const tight = dayLoads(small, TODAY, TODAY).vehicles.find(v => v.vehicle.id === van)!;
  assert.equal(tight.over, true); assert.equal(tight.slotsUsed, 3);
  assert.deepEqual(tight.stops.map(x => [x.status, x.statusNote ?? '']), [['troppo-pieno', '1 pedana fuori'], ['da-controllare', '']]);
});

test('stato del documento per fermata, fermate partite, totali ed EPAL da ritirare', () => {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = act(s, { type: 'epal.adjust', customerId: customer(s, '8102').id, delta: 3, kind: 'iniziale', reason: 'Saldo firmato (prova)', responsible: 'Ufficio PROVA' });
  s = newOrder(s, '8101', [['261204', 54]], { date: TODAY }); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 10]], { date: TODAY }); const b = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 10]], { date: TODAY, deliveryAddressId: customer(s, '8101').addresses[1].id }); const c = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }, { orderId: b, vehicleId: van, stop: 2 }, { orderId: c, vehicleId: van, stop: 3 }] });
  s = emitted(s, [a], '128', 1); s = prepare(s, b, 1); s = send(s, [b]);
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 1, epalIn: 0, vehicleId: van } });
  const day = dayLoads(s, TODAY, TODAY);
  const stops = day.vehicles.find(v => v.vehicle.id === van)!.stops;
  assert.deepEqual(stops.map(x => [x.customer, x.status, Object.values(x.ts)[0]]), [['Market PROVA Bianchi', 'partito', 'partito'], ['Bar PROVA Rossi', 'pronto', 'passato'], ['Market PROVA Bianchi', 'da-preparare', 'nessuno']]);
  assert.equal(stops[0].position, 1, 'la fermata partita resta al suo posto (load.stop)');
  assert.equal(stops[1].epal, 3);
  assert.deepEqual(day.totals, { vehicles: 1, customers: 2, unassigned: 0, pallets: 3, fullPallets: 1, otherPallets: 2, cartons: 74, toProduce: 0, epalToCollect: 4, epalCustomers: 2 });
});

test('planCodeOf cambia se cambia l’ordine delle fermate o il foglio di un ordine', () => {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]], { date: TODAY }); const b = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }, { orderId: b, vehicleId: van, stop: 2 }] });
  const code = (st: typeof s) => dayLoads(st, TODAY, TODAY).vehicles.find(v => v.vehicle.id === van)!.code;
  const one = code(s);
  assert.match(one, /^[A-Z0-9]{4}$/);
  assert.equal(code(s), one, 'stabile');
  const swapped = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 2 }, { orderId: b, vehicleId: van, stop: 1 }] });
  assert.notEqual(code(swapped), one);
  const changed = act(s, { type: 'order.create', order: { customerId: customer(s, '8101').id, delivery: 'noi', deliveryAddressId: customer(s, '8101').addresses[0].id, date: TODAY, lines: [{ lotId: lotId(s, '261205'), quantity: 1 }] } });
  const more = act(changed, { type: 'load.plan', day: TODAY, entries: [{ orderId: changed.orders.at(-1)!.id, vehicleId: van, stop: 1 }] });
  assert.notEqual(code(more), one, 'un ordine in più nella fermata');
  const v = dayLoads(s, TODAY, TODAY).vehicles.find(x => x.vehicle.id === van)!;
  assert.equal(planCodeOf(v), one);
});

test('giro 1, punto 7: dopo la partenza ritiri, consegne senza piano e correzioni restano nel giorno', () => {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  // Consegna con il piano, consegna senza piano (secondo giro), ritiro senza piano.
  s = newOrder(s, '8101', [['261204', 40]], { date: TODAY }); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }] });
  s = newOrder(s, '8102', [['261205', 30]], { date: TODAY }); const b = lastOrder(s);
  s = newOrder(s, '8103', [['261206', 10]], { date: TODAY }); const r = lastOrder(s);
  const before = dayLoads(s, TODAY, TODAY).totals;
  assert.deepEqual([before.customers, before.cartons], [3, 80]);
  s = emitted(s, [a], '128'); s = dispatch(s, a, { load: { pallets: 1, epalOut: 0, vehicleId: van } });
  s = emitted(s, [b], '129'); s = dispatch(s, b, { quantities: [{ lotId: lotId(s, '261205'), quantity: 25 }], note: 'Cinque dopo (prova)', load: { pallets: 1, epalOut: 0, vehicleId: van } });
  // Correzione dell'uscita: stessa fermata, nessuna pedana in più.
  s = act(s, { type: 'order.prepare', orderId: b, lines: [{ lotId: lotId(s, '261205'), quantity: 5, reason: 'correzione' }] });
  s = dispatch(s, b, { correctionOf: 1 });
  // F6: chi ritira parte da solo al numero del documento.
  s = act(s, { type: 'order.prepare', orderId: r }); s = send(s, [r], 'FA'); s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, r).ts!.ref, number: '7', date: TODAY }], source: 'mano' });
  assert.equal(order(s, b).documents[0].load!.day, TODAY, 'giorno scritto anche senza piano');
  const day = dayLoads(s, TODAY, TODAY);
  assert.deepEqual([day.totals.customers, day.totals.cartons], [3, 80], 'stessi clienti e cartoni di prima della partenza');
  assert.equal(day.unassigned.length, 0, 'niente «da assegnare» per chi è partito');
  const v1 = day.vehicles.find(v => v.vehicle.id === van)!;
  assert.deepEqual(v1.stops.map(x => [x.customer, x.status, x.counted]), [['Market PROVA Bianchi', 'partito', 1], ['Bar PROVA Rossi', 'partito', 1]]);
  assert.deepEqual(day.pickups.map(x => [x.customer, x.status]), [['Forno PROVA Verdi', 'partito']]);
});
