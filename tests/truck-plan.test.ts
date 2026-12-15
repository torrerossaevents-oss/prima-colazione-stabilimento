/**
 * P10a · camion disegnato e Foglio del camion (lib/truck-plan.ts): casi T1-T16 del progetto (progetto-pezzi.json v3),
 * più una prova a caso a seme fisso (300 camion) che confronta il calcolo nuovo con quello di prima (2 affiancate) e lo
 * schermo con la stampa. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TRUCK_TEXT, truckAria, truckPlan, truckSpots } from '../lib/truck-plan.ts';
import { cassone, checkItems } from '../lib/loads-view.ts';
import { dayLoads } from '../lib/day-loads.ts';
import { vehicleSheet, vsheetLoadText } from '../lib/load-sheet.ts';
import { act, base, lastOrder, newOrder, prepare, rejects, TODAY, vehicleId } from './helpers/carichi-prova.ts';
import { demoLoad, demoStops, seeded } from './fixtures/truck-demo.ts';

const spots = (p: ReturnType<typeof truckPlan>) => truckSpots(p).map(s => s.stop ?? null);

test('T1: 1 fermata e 3 pedane: camion n. 1-3, «Carica 1°: fermata 1»', () => {
  const p = truckPlan(demoLoad({ slots: 8 }, demoStops([3])));
  assert.deepEqual(truckSpots(p).filter(s => s.stop).map(s => s.n), [1, 2, 3]);
  assert.deepEqual(p.sequence.map(q => [q.k, q.stop, q.first, q.last]), [[1, 1, 1, 3]]);
  assert.equal(TRUCK_TEXT.step(p.sequence[0].k, p.sequence[0].stop), 'Carica 1°: fermata 1');
  assert.equal(TRUCK_TEXT.numbers(1, 3), 'camion n. 1-3');
  assert.equal(TRUCK_TEXT.number(4), 'camion n. 4');
  assert.equal(p.outText, undefined);
});

test('T2: consegne A(2) B(3) C(1): C n. 1, B n. 2-4, A n. 5-6 (prima si carica l’ultima consegna)', () => {
  const p = truckPlan(demoLoad({ slots: 8 }, [{ customer: 'A PROVA', pallets: 2 }, { customer: 'B PROVA', pallets: 3 }, { customer: 'C PROVA', pallets: 1 }]));
  assert.deepEqual(p.sequence.map(q => [q.customer, q.first, q.last]), [['C PROVA', 1, 1], ['B PROVA', 2, 4], ['A PROVA', 5, 6]]);
  assert.deepEqual(spots(p), [3, 2, 2, 2, 1, 1, null, null]);
  assert.deepEqual(p.sequence.map(q => TRUCK_TEXT.step(q.k, q.stop)), ['Carica 1°: fermata 3', 'Carica 2°: fermata 2', 'Carica 3°: fermata 1']);
});

test('T3: 20 pedane su 18 posti: «2 pedane non entrano: fermata 1», niente spostato', () => {
  const p = truckPlan(demoLoad({ slots: 18 }, demoStops([5, 15])));
  assert.equal(p.used, 20); assert.equal(p.over.length, 2);
  assert.equal(p.outText, '2 pedane non entrano: fermata 1');
  assert.deepEqual(p.sequence.map(q => [q.stop, q.first, q.last, q.out]), [[2, 1, 15, 0], [1, 16, 18, 2]]);
  assert.equal(TRUCK_TEXT.out(1, [1]), '1 pedana non entra: fermata 1');
  assert.equal(TRUCK_TEXT.out(3, [1, 2]), '3 pedane non entrano: fermate 1, 2');
});

test('T4: 3 pedane affiancate, 18 posti, 7 pedane: 6 file da 3', () => {
  const p = truckPlan(demoLoad({ slots: 18, across: 3 }, demoStops([4, 3])));
  assert.equal(p.across, 3); assert.equal(p.rows.length, 6);
  assert.ok(p.rows.every(r => r.length === 3));
  assert.deepEqual(p.rows[0].map(s => [s.n, s.side, s.stop]), [[1, 0, 2], [2, 1, 2], [3, 2, 2]]);
  assert.deepEqual(p.rows[2].map(s => [s.n, s.stop ?? null]), [[7, 1], [8, null], [9, null]]);
  assert.equal(truckSpots(p).filter(s => s.stop).length, 7);
});

test('T5: pedane affiancate vuote = il cassone di prima (2 file), prova a caso a seme fisso su 300 camion', () => {
  const rnd = seeded(20261215);
  for (let c = 0; c < 300; c++) {
    const slots = 1 + Math.floor(rnd() * 40);
    const stops = demoStops(Array.from({ length: Math.floor(rnd() * 8) }, () => Math.floor(rnd() * 7)));
    const load = demoLoad({ slots }, stops);
    // Calcolo di prima (loads-view.ts fino a 0d12218): posto i in colonna i/2, fila i%2.
    const queue = load.loadOrder.filter(s => s.status !== 'partito').flatMap(s => Array.from({ length: s.loadPallets }, () => s.index));
    const old = Array.from({ length: slots }, (_, i) => ({ col: Math.floor(i / 2), row: i % 2, stop: queue[i] ?? null }));
    const c2 = cassone(load);
    assert.deepEqual(c2.slots.map(x => ({ col: x.col, row: x.row, stop: x.stop ?? null })), old, `camion ${c}`);
    assert.equal(c2.cols, Math.ceil(slots / 2), `camion ${c}: colonne`);
    assert.equal(c2.over.length, Math.max(0, queue.length - slots), `camion ${c}: fuori`);
    assert.deepEqual(c2.slots.map(x => x.n), Array.from({ length: slots }, (_, i) => i + 1), `camion ${c}: numeri dalla cabina`);
    // Con across 3 stessi numeri e stesse fermate nello stesso ordine: cambia solo la forma.
    const p3 = truckPlan(demoLoad({ slots, across: 3 }, stops));
    assert.deepEqual(spots(p3), old.map(x => x.stop), `camion ${c}: across 3 stesso riempimento`);
  }
});

test('T6: 17 posti e 2 affiancate: 9 file, l’ultima con un posto (n. 17 alle porte)', () => {
  const p = truckPlan(demoLoad({ slots: 17 }, demoStops([17])));
  assert.equal(p.rows.length, 9); assert.equal(p.rows.at(-1)!.length, 1);
  assert.equal(p.rows.at(-1)![0].n, 17); assert.equal(p.over.length, 0);
});

test('T7: la fermata partita non occupa posti né numeri', () => {
  const p = truckPlan(demoLoad({ slots: 8 }, [{ customer: 'Partito PROVA', pallets: 3, status: 'partito' }, { customer: 'Resta PROVA', pallets: 2 }]));
  assert.deepEqual(spots(p), [1, 1, null, null, null, null, null, null]);
  assert.deepEqual(p.sequence.map(q => q.customer), ['Resta PROVA']);
});

test('T8: la consegna non riuscita resta fuori dal cassone e dall’ordine di carico', () => {
  const p = truckPlan(demoLoad({ slots: 6 }, [{ customer: 'Non riuscito PROVA', pallets: 2, status: 'partito', failed: true }, { customer: 'Bar PROVA', pallets: 1 }]));
  assert.deepEqual(spots(p), [1, null, null, null, null, null]);
  assert.equal(p.sequence.length, 1); assert.equal(p.used, 1);
});

test('T9: chi ritira da sé non è su nessun camion', () => {
  let s = base(); const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 60]], { date: TODAY }); const a = lastOrder(s);
  s = newOrder(s, '8103', [['261207', 10]], { date: TODAY });
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }] });
  const loads = dayLoads(s, TODAY, TODAY);
  const p = truckPlan(loads.vehicles.find(v => v.vehicle.id === van)!);
  assert.deepEqual(p.sequence.map(q => q.customer), ['Market PROVA Bianchi']);
  assert.equal(loads.pickups.length, 1);
  assert.ok(!truckSpots(p).some(x => x.customer === 'Forno PROVA Verdi'));
});

test('T10: conta le pedane da caricare (loadPallets), non quelle del piano', () => {
  const p = truckPlan(demoLoad({ slots: 8 }, [{ customer: 'Contato PROVA', pallets: 2, plan: 3 }]));
  assert.equal(p.used, 2);
  // Nel gestionale: 150 cartoni = 3 pedane di piano, pronto con 2 pedane contate.
  let s = base(); const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 150]], { date: TODAY }); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }] });
  s = prepare(s, a, 2);
  const v = dayLoads(s, TODAY, TODAY).vehicles.find(x => x.vehicle.id === van)!;
  assert.equal(v.loadOrder[0].loadPallets, 2);
  assert.equal(truckPlan(v).used, 2);
  assert.deepEqual(vehicleSheet(v, TODAY).slots.filter(x => x !== null).length, 2);
});

test('T11: fermata spostata dopo la stampa: numeri nuovi e Foglio del camion superato', () => {
  let s = base(); const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 150]], { date: TODAY }); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261206', 20]], { date: TODAY }); const b = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }, { orderId: b, vehicleId: van, stop: 2 }] });
  const before = dayLoads(s, TODAY, TODAY); const v1 = before.vehicles.find(x => x.vehicle.id === van)!;
  const printed = { [`${TODAY}|${van}`]: { code: v1.code } };
  assert.equal(checkItems(s, before, { printed }).some(i => i.key === 'plan' + van), false);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: b, vehicleId: van, stop: 1 }, { orderId: a, vehicleId: van, stop: 2 }] });
  const after = dayLoads(s, TODAY, TODAY); const v2 = after.vehicles.find(x => x.vehicle.id === van)!;
  assert.notDeepEqual(spots(truckPlan(v2)), spots(truckPlan(v1)));
  assert.ok(checkItems(s, after, { printed }).some(i => i.key === 'plan' + van && /ristampa/.test(i.text)));
});

test('T12: sponda idraulica: nel piano, nella finestra del mezzo e nello storico', () => {
  assert.equal(truckPlan(demoLoad({ slots: 8, lift: true }, [])).lift, true);
  assert.equal(truckPlan(demoLoad({ slots: 8 }, [])).lift, false);
  assert.equal(TRUCK_TEXT.lift, 'SPONDA IDRAULICA');
  let s = base(); const van = vehicleId(s, 'Furgone PROVA 1');
  s = act(s, { type: 'vehicle.update', vehicleId: van, vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03', lift: true } });
  assert.equal(s.vehicles!.find(v => v.id === van)!.lift, true);
  assert.match(s.audit.at(-1)!.detail, /sponda idraulica no → sì/);
  s = newOrder(s, '8101', [['261204', 60]], { date: TODAY }); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }] });
  assert.equal(vehicleSheet(dayLoads(s, TODAY, TODAY).vehicles.find(x => x.vehicle.id === van)!, TODAY).plan.lift, true);
});

test('T13: nessuna fermata: cassone vuoto, niente ordine di carico', () => {
  const p = truckPlan(demoLoad({ slots: 8 }, []));
  assert.equal(p.used, 0); assert.deepEqual(p.sequence, []); assert.deepEqual(p.over, []);
  assert.ok(truckSpots(p).every(s => s.stop === undefined));
  assert.match(truckAria(p), /camion n\. 1: libero/);
});

test('T14: posti da 18 a 16 con 17 pedane: il mezzo si salva, «1 pedana non entra»', () => {
  const p18 = truckPlan(demoLoad({ slots: 18 }, demoStops([10, 7])));
  const p16 = truckPlan(demoLoad({ slots: 16 }, demoStops([10, 7])));
  assert.equal(p18.outText, undefined);
  assert.equal(p16.outText, '1 pedana non entra: fermata 1');
  let s = base(); const van = vehicleId(s, 'Furgone PROVA 1');
  s = act(s, { type: 'vehicle.update', vehicleId: van, vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 18, atpClass: 'FRC', atpExpiry: '2027-03' } });
  s = act(s, { type: 'vehicle.update', vehicleId: van, vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 16, atpClass: 'FRC', atpExpiry: '2027-03' } });
  assert.equal(s.vehicles!.find(v => v.id === van)!.slots, 16, 'mai bloccare un’azione esistente');
});

test('T15: 20 fermate, 33 posti, 3 affiancate: 11 file, numeri 1-33, ogni fermata nell’ordine di carico', () => {
  const p = truckPlan(demoLoad({ slots: 33, across: 3 }, demoStops(Array.from({ length: 20 }, (_, i) => 1 + (i % 2)))));
  assert.equal(p.rows.length, 11); assert.equal(p.used, 30);
  assert.deepEqual(truckSpots(p).map(s => s.n), Array.from({ length: 33 }, (_, i) => i + 1));
  assert.equal(p.sequence.length, 20);
  assert.deepEqual(p.sequence.map(q => q.k), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.equal(p.sequence.at(-1)!.last, 30);
});

test('T16: pedane affiancate 4 rifiutate; 3 si salva; 2 e vuoto = camion di prima', () => {
  let s = base();
  rejects(() => act(s, { type: 'vehicle.add', vehicle: { name: 'Camion PROVA', plate: 'ZZ999ZZ', slots: 18, across: 4 } }), 'Pedane affiancate: 2 o 3.');
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Camion PROVA', plate: 'ZZ999ZZ', slots: 18, across: 3 } });
  const v = s.vehicles!.at(-1)!;
  assert.equal(v.across, 3); assert.match(s.audit.at(-1)!.detail, /18 posti pedana, 3 pedane affiancate/);
  s = act(s, { type: 'vehicle.update', vehicleId: v.id, vehicle: { name: 'Camion PROVA', plate: 'ZZ999ZZ', slots: 18, across: 2 } });
  assert.equal(s.vehicles!.at(-1)!.across, undefined, 'il 2 non si scrive: è il camion di prima');
  assert.match(s.audit.at(-1)!.detail, /pedane affiancate 3 → 2/);
  assert.equal(base().vehicles!.some(x => 'across' in x || 'lift' in x), false, 'mezzi di oggi senza campi nuovi');
});

test('schermo e Foglio del camion con gli stessi numeri; riga dell’ordine di carico con «CAMION N.»', () => {
  let s = base(); const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 150]], { date: TODAY }); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261206', 20]], { date: TODAY }); const b = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }, { orderId: b, vehicleId: van, stop: 2 }] });
  const v = dayLoads(s, TODAY, TODAY).vehicles.find(x => x.vehicle.id === van)!;
  const screen = cassone(v); const sheet = vehicleSheet(v, TODAY);
  assert.deepEqual(screen.slots.map(x => [x.n, x.stop ?? null]), sheet.slots.map((x, i) => [i + 1, x]));
  assert.deepEqual(sheet.plan, screen.plan);
  assert.deepEqual(sheet.loadOrder.map(vsheetLoadText), ['1 · BAR PROVA ROSSI · 1 PEDANA · FERMATA 2 · CAMION N. 1', '2 · MARKET PROVA BIANCHI · 3 PEDANE · FERMATA 1 · CAMION N. 2-4']);
});

test('parole: mai «posto» accanto a «camion», mai «foglio del mezzo»', () => {
  const texts = [TRUCK_TEXT.sheet, TRUCK_TEXT.sheets, TRUCK_TEXT.number(4), TRUCK_TEXT.numbers(2, 4), TRUCK_TEXT.spot(3, 1, 'Bar PROVA'), TRUCK_TEXT.step(1, 2), TRUCK_TEXT.out(2, [1]), truckAria(truckPlan(demoLoad({ slots: 4, lift: true }, demoStops([5]))))];
  for (const t of texts) { assert.doesNotMatch(t, /camion[^.;]*\bpost[oi]\b|\bpost[oi]\b[^.;]*camion/i, t); assert.doesNotMatch(t, /foglio del mezzo/i, t); }
});
