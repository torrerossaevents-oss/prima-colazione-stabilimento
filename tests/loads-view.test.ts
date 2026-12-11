/**
 * Carichi 9/9 · schermata «Carichi del giorno» (lib/loads-view.ts): bozza del piano, frecce ai bordi, cambio di mezzo,
 * ordini messi nel giorno o tolti, voci per load.plan (fermate numerate, clear, mai il documento), bozza cambiata,
 * cassone (8 posti e 10 pedane: 2 fuori), toni degli stati, stato del documento e pulsante principale, avvisi.
 * Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../lib/domain.ts';
import { dayLoads } from '../lib/day-loads.ts';
import {
  addOrders, applyDraft, cassone, checkItems, departedText, draftDirty, draftEntries, draftFromLoads, loadsHeading, moveStop, nextStep, openStopsCount, palletBreakdown,
  removeOrders, setVehicle, stopDoc, stopStatusText, stopTone, STOP_STATUS_NAMES, type PlanDraft,
} from '../lib/loads-view.ts';
import { act, base, customer, dispatch, emitted, issue, lastOrder, newOrder, order, prepare, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

/** Furgone 1 con tre fermate (Market, Bar, occasionale), un ordine da assegnare, un ritiro, uno senza giorno. */
function scene() {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const m = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]], { date: TODAY }); const b = lastOrder(s);
  s = act(s, { type: 'order.create', order: { customer: 'Cliente PROVA occasionale', delivery: 'noi', deliveryAddress: 'Via Occasionale 1 (prova)', date: TODAY, lines: [{ productId: s.products[0].id, quantity: 3 }] } });
  const f = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 5]], { date: TODAY, deliveryAddressId: customer(s, '8101').addresses[1].id }); const u = lastOrder(s);
  s = newOrder(s, '8103', [['261206', 10]], { date: TODAY }); const r = lastOrder(s);
  s = newOrder(s, '8102', [['261205', 5]]); const nd = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: m, vehicleId: van, stop: 4 }, { orderId: b, vehicleId: van, stop: 7 }, { orderId: f, vehicleId: van, stop: 9 }] });
  return { s, van, van2: vehicleId(s, 'Furgone PROVA 2'), m, b, f, u, r, nd };
}
const cols = (d: PlanDraft) => d.stops.map(x => [x.orderIds.join('+'), x.vehicleId ?? (x.pickup ? 'ritira' : '-'), x.position]);

test('bozza dai carichi: mezzi, da assegnare e ritiri, posizioni da 1 nell’ordine di consegna', () => {
  const { s, van, m, b, f, u, r } = scene();
  const d = draftFromLoads(dayLoads(s, TODAY, TODAY));
  assert.deepEqual(cols(d), [[m, van, 1], [b, van, 2], [f, van, 3], [u, '-', 1], [r, 'ritira', 1]]);
  assert.equal(draftDirty(d, d), false);
});

test('moveStop: frecce ai bordi senza effetto, in mezzo scambia le posizioni', () => {
  const { s, van, m, b, f } = scene();
  const d = draftFromLoads(dayLoads(s, TODAY, TODAY));
  const first = d.stops[0].key, last = d.stops[2].key;
  assert.equal(moveStop(d, first, 'prima'), d, 'la prima non sale');
  assert.equal(moveStop(d, last, 'dopo'), d, 'l’ultima non scende');
  const moved = moveStop(d, first, 'dopo');
  assert.deepEqual(cols(moved).slice(0, 3), [[m, van, 2], [b, van, 1], [f, van, 3]]);
  assert.equal(draftDirty(moved, d), true);
  assert.equal(draftDirty(moveStop(moved, first, 'prima'), d), false, 'tornata com’era: niente da salvare');
});

test('setVehicle: in fondo alla colonna nuova, colonna vecchia rinumerata; i ritiri restano ritiri; stesso cliente si unisce', () => {
  const { s, van, van2, m, b, f, u, r } = scene();
  const d = draftFromLoads(dayLoads(s, TODAY, TODAY));
  const key = (id: string) => d.stops.find(x => x.orderIds.includes(id))!.key;
  const a = setVehicle(d, key(b), van2);
  assert.deepEqual(cols(a), [[m, van, 1], [f, van, 2], [u, '-', 1], [r, 'ritira', 1], [b, van2, 1]]);
  const c = setVehicle(a, key(u), van);
  assert.deepEqual(cols(c).find(x => x[0] === u), [u, van, 3], 'in fondo al Furgone 1');
  assert.equal(setVehicle(d, key(r), van), d, 'chi ritira non va su un nostro mezzo');
  assert.equal(setVehicle(d, key(m), van), d, 'stesso mezzo: niente cambia');
  const back = setVehicle(d, key(f), undefined);
  assert.deepEqual(cols(back).find(x => x[0] === f), [f, '-', 2], 'da assegnare, dopo quello che c’era');
});

test('addOrders e removeOrders: ordini senza giorno o in ritardo nel giorno, da assegnare; tolti e rinumerati', () => {
  const { s, van, m, b, f, u, nd } = scene();
  const base0 = draftFromLoads(dayLoads(s, TODAY, TODAY));
  const added = addOrders(base0, [order(s, nd)]);
  assert.deepEqual(cols(added).at(-1), [nd, '-', 2]);
  assert.deepEqual(cols(addOrders(added, [order(s, nd)])), cols(added), 'già nella bozza: niente di nuovo');
  const removed = removeOrders(added, [b]);
  assert.deepEqual(cols(removed).slice(0, 2), [[m, van, 1], [f, van, 2]]);
  const { entries, clear } = draftEntries(removed, base0, s.orders);
  assert.deepEqual(clear, [b], 'tolto dal giorno: piano cancellato');
  assert.ok(entries.some(e => e.orderId === nd && e.vehicleId === undefined && e.stop === undefined), 'senza giorno messo nel giorno');
  assert.ok(!entries.some(e => e.orderId === u), 'già nel giorno con la data consigliata: nessuna voce');
});

test('draftEntries: fermate numerate in ordine di consegna, solo gli ordini cambiati, mai il documento; il server le accetta', () => {
  const { s, van, van2, m, b, f } = scene();
  const loads = dayLoads(s, TODAY, TODAY); const base0 = draftFromLoads(loads);
  assert.deepEqual(draftEntries(base0, base0, s.orders).entries, [{ orderId: m, vehicleId: van, stop: 1 }, { orderId: b, vehicleId: van, stop: 2 }, { orderId: f, vehicleId: van, stop: 3 }], 'le fermate 4, 7, 9 diventano 1, 2, 3');
  let d = moveStop(base0, base0.stops[2].key, 'prima');
  d = setVehicle(d, d.stops.find(x => x.orderIds.includes(m))!.key, van2);
  const { entries, clear } = draftEntries(d, base0, s.orders);
  const byOrder = (x: { orderId: string }) => [m, b, f].indexOf(x.orderId);
  assert.deepEqual([...entries].sort((x, y) => byOrder(x) - byOrder(y)), [{ orderId: m, vehicleId: van2, stop: 1 }, { orderId: b, vehicleId: van, stop: 2 }, { orderId: f, vehicleId: van, stop: 1 }]);
  assert.deepEqual(clear, []);
  assert.ok(entries.every(e => !('doc' in e)));
  const saved = act(s, { type: 'load.plan', day: TODAY, entries, clear });
  const after = dayLoads(saved, TODAY, TODAY);
  assert.deepEqual(after.vehicles.find(v => v.vehicle.id === van)!.stops.map(x => x.orderIds[0]), [f, b]);
  assert.equal(draftEntries(draftFromLoads(after), draftFromLoads(after), saved.orders).entries.length, 0, 'dopo il salvataggio: niente da salvare');
  // Anteprima della bozza = carichi dopo il salvataggio.
  const preview = dayLoads(applyDraft(s, d, base0), TODAY, TODAY);
  assert.deepEqual(preview.vehicles.map(v => v.stops.map(x => x.customer)), after.vehicles.map(v => v.stops.map(x => x.customer)));
});

test('cassone: 8 posti e 10 pedane, dalla cabina in ordine di carico, 2 fuori', () => {
  const stop = (index: number, pallets: number, customer: string) => ({ index, pallets, customer }) as never;
  const c = cassone({ vehicle: { id: 'v', name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, active: true }, loadOrder: [stop(3, 4, 'Bar PROVA'), stop(2, 3, 'Forno PROVA'), stop(1, 3, 'Market PROVA')] });
  assert.equal(c.total, 8); assert.equal(c.used, 10); assert.equal(c.cols, 4);
  assert.deepEqual(c.slots.map(x => x.stop), [3, 3, 3, 3, 2, 2, 2, 1]);
  assert.deepEqual(c.slots.slice(0, 3).map(x => [x.col, x.row]), [[0, 0], [0, 1], [1, 0]], 'due file dalla cabina');
  assert.deepEqual(c.over, [{ stop: 1, customer: 'Market PROVA' }, { stop: 1, customer: 'Market PROVA' }]);
  const counted = cassone({ vehicle: { id: 'v', name: 'F', plate: 'X', slots: 6, active: true }, loadOrder: [{ index: 1, pallets: 3, counted: 2, customer: 'A' } as never] });
  assert.deepEqual(counted.slots.map(x => x.stop ?? null), [1, 1, null, null, null, null], 'conta le pedane del pronto');
});

test('toni degli stati', () => {
  assert.deepEqual(['da-preparare', 'pronto', 'da-controllare', 'non-parte', 'troppo-pieno', 'partito'].map(x => stopTone(x as never)), ['blue', 'teal', 'amber', 'red', 'amber', 'gray']);
  assert.equal(stopStatusText({ status: 'non-parte', statusNote: 'ATP scaduto' }), 'Non parte: ATP scaduto');
  assert.equal(stopStatusText({ status: 'troppo-pieno', statusNote: '2 pedane fuori' }), 'Troppo pieno: 2 pedane fuori');
  assert.equal(Object.values(STOP_STATUS_NAMES).includes('Bloccato'), false, '«Bloccato» resta solo per i lotti');
});

test('stato del documento e pulsante principale per amministrazione e laboratorio', () => {
  const sc = scene(); const { m } = sc; let { s } = sc;
  const stopOf = () => dayLoads(s, TODAY, TODAY).vehicles[0].stops[0];
  assert.deepEqual(stopDoc(s, stopOf()), { kind: 'non-pronto', text: '' });
  assert.deepEqual(nextStep(s, stopOf(), false), { kind: 'prepare', orderId: m });
  s = prepare(s, m, 1);
  assert.equal(stopDoc(s, stopOf()).text, 'Pronto · da passare a TeamSystem');
  assert.deepEqual(nextStep(s, stopOf(), true), { kind: 'ts', orderIds: [m] });
  assert.deepEqual(nextStep(s, stopOf(), false), { kind: 'wait' }, 'il laboratorio aspetta il documento');
  s = send(s, [m]);
  assert.equal(stopDoc(s, stopOf()).text, 'In TeamSystem');
  s = issue(s, m, '128');
  assert.equal(stopDoc(s, stopOf()).text, 'Documento emesso · DDT 128');
  assert.deepEqual(nextStep(s, stopOf(), false), { kind: 'dispatch', orderId: m });
  assert.deepEqual(nextStep(s, stopOf(), true), { kind: 'dispatch', orderId: m });
  // Pronto cambiato dopo l'emissione: da rifare, con l'avviso per TeamSystem.
  s = act(s, { type: 'order.unprepare', orderId: m, reason: 'Prova PROVA' } as never);
  s = prepare(s, m, 2);
  assert.equal(stopDoc(s, stopOf()).text, 'Da rifare in TeamSystem');
  const items = checkItems(s, dayLoads(s, TODAY, TODAY));
  assert.ok(items.some(i => i.text === 'Market PROVA Bianchi: pronto cambiato dopo il DDT 128: da rifare in TeamSystem.'), JSON.stringify(items));
  assert.ok(!items.some(i => i.text.endsWith('il pronto è cambiato dopo il passaggio a TeamSystem.')));
});

test('partenza: «Partito 10:00 · DDT 128», poi EPAL rese se il cliente ha EPAL', () => {
  const sc = scene(); const { m, van } = sc; let { s } = sc;
  s = emitted(s, [m], '128', 1);
  s = dispatch(s, m, { load: { pallets: 1, epalOut: 2, epalIn: 0, vehicleId: van, driver: 'Autista PROVA A' } });
  const loads = dayLoads(s, TODAY, TODAY);
  const stop = loads.vehicles[0].stops.find(x => x.status === 'partito')!;
  assert.equal(departedText(s, stop, TODAY), 'Partito 10:00 · DDT 128');
  assert.deepEqual(nextStep(s, stop, false), { kind: 'epal', customerId: customer(s, '8101').id });
  assert.equal(openStopsCount(loads), 4);
});

test('avvisi: schede superate e piano cambiato dopo la stampa; testata del giorno', () => {
  const { s, m, van } = scene();
  const loads = dayLoads(s, TODAY, TODAY);
  const v = loads.vehicles.find(x => x.vehicle.id === van)!;
  assert.deepEqual(checkItems(s, loads, { printed: { [`${TODAY}|${van}`]: { code: v.code } } }).filter(i => i.key.startsWith('plan')), [], 'stesso codice: niente');
  const changed = checkItems(s, loads, { superseded: new Set([m]), printed: { [`${TODAY}|${van}`]: { code: 'XXXX' } } });
  assert.ok(changed.some(i => i.text === 'Piano cambiato dopo la stampa: ristampa il foglio del Furgone PROVA 1.' && i.print?.vehicleIds?.[0] === van));
  assert.ok(changed.some(i => i.text === 'Market PROVA Bianchi: scheda superata, le righe sono cambiate.'));
  assert.equal(loadsHeading(loads), `Venerdì 11 dicembre · 1 mezzo · 4 clienti · ${loads.totals.pallets} pedane`);
  assert.match(loadsHeading(dayLoads(s, addDays(TODAY, 1), addDays(TODAY, 1))), /^Sabato 12 dicembre · 0 mezzi · 0 clienti · 0 pedane$/);
});

test('pedane a parole come sulla carta: 150 cartoni → 3 pedane: 2 intere + 1 da 42', () => {
  let s = base();
  s = newOrder(s, '8102', [['261204', 150]], { date: TODAY });
  s = newOrder(s, '8101', [['261206', 40]], { date: TODAY });
  const loads = dayLoads(s, TODAY, TODAY);
  const all = [...loads.vehicles.flatMap(v => v.stops), ...loads.unassigned, ...loads.pickups];
  const of = (name: string) => all.find(x => x.customer === name)!.groups.flatMap(g => g.plan.pallets);
  assert.equal(palletBreakdown(of('Bar PROVA Rossi')), '2 intere + 1 da 42');
  assert.doesNotMatch(palletBreakdown(of('Market PROVA Bianchi')), /cartoni/, 'una pedana sola: niente cartoni ripetuti');
  assert.equal(palletBreakdown([]), '');
});

test('dopo il cambio di mezzo la fermata si tocca ancora: frecce e mezzo con la chiave della schermata', () => {
  const { s, van, van2, m, b, nd } = scene();
  const d = draftFromLoads(dayLoads(s, TODAY, TODAY));
  // La chiave è quella che la schermata disegna dalla bozza applicata (o dai carichi, se la bozza è uguale).
  const shown = (x: PlanDraft, id: string) => {
    const l = dayLoads(applyDraft(s, x, d), TODAY, TODAY);
    return [...l.vehicles.flatMap(v => v.stops), ...l.unassigned, ...l.pickups].find(st => st.orderIds.includes(id))!.key;
  };
  let x = setVehicle(d, shown(d, b), van2);
  x = setVehicle(x, shown(x, m), van2);
  assert.deepEqual(cols(x).filter(c => c[1] === van2), [[b, van2, 1], [m, van2, 2]]);
  const up = moveStop(x, shown(x, m), 'prima');
  assert.notEqual(up, x, 'la freccia sposta la fermata arrivata da un altro mezzo');
  assert.deepEqual(cols(up).filter(c => c[1] === van2).sort((p, q) => Number(p[2]) - Number(q[2])), [[m, van2, 1], [b, van2, 2]]);
  const free = setVehicle(up, shown(up, b), undefined);
  assert.notEqual(free, up, 'si mette anche fra quelli da assegnare');
  assert.deepEqual(cols(free).find(c => c[0] === b)?.slice(1), ['-', 2]);
  const back = setVehicle(free, shown(free, b), van);
  assert.deepEqual(cols(back).find(c => c[0] === b)?.slice(1), [van, 2], 'e da lì torna su un mezzo, dopo l’occasionale');
  // Ordine messo nel giorno, poi su un mezzo, poi spostato.
  let y = addOrders(d, [order(s, nd)]);
  y = setVehicle(y, shown(y, nd), van2);
  y = setVehicle(y, shown(y, m), van2);
  assert.deepEqual(cols(y).filter(c => c[1] === van2).map(c => c[2]), [1, 2]);
  assert.deepEqual(cols(moveStop(y, shown(y, nd), 'dopo')).find(c => c[0] === nd)?.slice(1), [van2, 2], 'messo nel giorno, sul mezzo, poi spostato');
});

test('fermate prese da ordini che la schermata non mostra (in attesa di produzione): i numeri si saltano e il piano si salva', () => {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = act(s, { type: 'order.create', order: { customerId: customer(s, '8102').id, delivery: 'noi', deliveryAddressId: customer(s, '8102').addresses[0].id, waitAll: true, lines: [{ productId: s.products[2].id, quantity: 900 }] } });
  const w = lastOrder(s);
  s = newOrder(s, '8101', [['261204', 20]]); const m = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 5]], { deliveryAddressId: customer(s, '8101').addresses[1].id }); const u = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: w, vehicleId: van, stop: 1 }, { orderId: m, vehicleId: van, stop: 2 }, { orderId: u, vehicleId: van, stop: 3 }] });
  const loads = dayLoads(s, TODAY, TODAY);
  assert.deepEqual(loads.waiting.map(o => o.id), [w], 'l’ordine in attesa non è sulla schermata');
  const d = draftFromLoads(loads);
  assert.deepEqual(draftEntries(d, d, s.orders).entries, [], 'bozza com’era: niente da salvare');
  const x = moveStop(d, d.stops.find(st => st.orderIds.includes(u))!.key, 'prima');
  const { entries, clear } = draftEntries(x, d, s.orders);
  assert.deepEqual([...entries].sort((p, q) => (p.stop ?? 0) - (q.stop ?? 0)), [{ orderId: u, vehicleId: van, stop: 2 }, { orderId: m, vehicleId: van, stop: 3 }], 'la fermata 1 resta all’ordine in attesa');
  const saved = act(s, { type: 'load.plan', day: TODAY, entries, clear });
  assert.equal(order(saved, w).plan?.stop, 1);
  assert.deepEqual(dayLoads(saved, TODAY, TODAY).vehicles[0].stops.map(st => st.orderIds[0]), [u, m]);
  // Anteprima uguale al salvato; lo stesso cliente può stare nella fermata dell'ordine in attesa.
  assert.deepEqual(dayLoads(applyDraft(s, x, d), TODAY, TODAY).vehicles[0].stops.map(st => st.orderIds[0]), [u, m]);
  s = newOrder(s, '8102', [['261204', 5]]); const b = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: b, vehicleId: van, stop: 4 }] });
  const d2 = draftFromLoads(dayLoads(s, TODAY, TODAY));
  const kb = d2.stops.find(st => st.orderIds.includes(b))!.key;
  let first = d2; for (let i = 0; i < 3; i++) first = moveStop(first, kb, 'prima');
  const e2 = draftEntries(first, d2, s.orders).entries;
  assert.deepEqual(e2.find(e => e.orderId === b), { orderId: b, vehicleId: van, stop: 1 }, 'Bar PROVA Rossi con il suo ordine in attesa');
  act(s, { type: 'load.plan', day: TODAY, entries: e2 });
});

test('giro 1, piccolo 2: in bozza la testata conta i mezzi della bozza e dice che non è salvata', () => {
  const { s, van2, b } = scene();
  const d = draftFromLoads(dayLoads(s, TODAY, TODAY));
  const x = setVehicle(d, d.stops.find(st => st.orderIds.includes(b))!.key, van2);
  const preview = dayLoads(applyDraft(s, x, d), TODAY, TODAY);
  assert.match(loadsHeading(preview, true), /^Venerdì 11 dicembre · 2 mezzi · \d+ clienti · \d+ pedane · bozza non salvata$/);
  assert.doesNotMatch(loadsHeading(dayLoads(s, TODAY, TODAY)), /bozza/);
});
