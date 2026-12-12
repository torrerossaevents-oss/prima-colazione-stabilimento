/**
 * Calendario degli ordini (decisione di Teo dell'11/12/2026: «creami un bel calendario dove si possono vedere gli ordini
 * per quando sono e quando consegneremo»). Calcolo puro di lib/calendar.ts. Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type State } from '../lib/domain.ts';
import { dayLoads } from '../lib/day-loads.ts';
import { CALENDAR_STATUSES, STATUS_NAMES, calendarDays, calendarNote, deliveryDayOf, easterDay, italianHoliday, isSunday, monthGrid, receivedDayOf, rescheduleWarnings, statusOf, undated, weekOf } from '../lib/calendar.ts';

let seq = 0;
const NOW = '2026-12-11T09:00:00.000Z'; // venerdì 11/12/2026, 10:00 a Roma
const TODAY = '2026-12-11';
const act = (s: State, a: Action, now = NOW) => applyAction(s, a, { now, id: () => `id-${++seq}`, legacyDispatch: true });
const pid = (s: State, code: string) => s.products.find(p => p.code === code)!.id;

function base(): State {
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'product.add', product: { code: '00124', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, '00123'), code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 500 } }, '2026-12-01T09:00:00.000Z');
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, '00124'), code: '261205', expiry: '2027-12-05', area: 'Cella PROVA', quantity: 500 } }, '2026-12-01T09:00:00.000Z');
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03' } });
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 2', plate: 'PROVA02', slots: 6, atpClass: 'FRC', atpExpiry: '2026-11' } });
  s = act(s, { type: 'customer.add', customer: { code: '9101', name: 'Market Bianchi PROVA', delivery: 'noi', addresses: [{ address: 'Via PROVA 1, Verona' }], gdo: true } });
  return s;
}
type Line = [code: string, quantity: number];
function create(s: State, customer: string, lines: Line[], extra: Record<string, unknown> = {}, now = NOW): State {
  return act(s, { type: 'order.create', order: { customer, delivery: 'noi', deliveryAddress: 'Via PROVA 2, Verona', ...extra, lines: lines.map(([code, quantity]) => ({ productId: pid(s, code), quantity })) } as never }, now);
}
const last = (s: State) => s.orders.at(-1)!;

test('monthGrid: dicembre 2026 parte da lunedì 30/11, febbraio 2027 da lunedì 1/2; giorni fuori mese segnati', () => {
  const dec = monthGrid('2026-12');
  assert.equal(dec.length, 5);
  assert.equal(dec[0][0].day, '2026-11-30'); assert.equal(dec[0][0].inMonth, false);
  assert.equal(dec[0][1].day, '2026-12-01'); assert.equal(dec[0][1].inMonth, true);
  assert.equal(dec[4][6].day, '2027-01-03'); assert.equal(dec[4][6].inMonth, false);
  assert.ok(dec.every(w => w.length === 7));
  const feb = monthGrid('2027-02');
  assert.equal(feb.length, 4, '28 giorni da lunedì: 4 settimane esatte');
  assert.equal(feb[0][0].day, '2027-02-01'); assert.equal(feb[3][6].day, '2027-02-28');
  assert.ok(feb.flat().every(d => d.inMonth));
  assert.ok(monthGrid('2026-03').flat().length <= 42, 'al massimo 42 giorni');
});

test('weekOf: i 7 giorni da lunedì, anche a cavallo del mese e da domenica', () => {
  assert.deepEqual(weekOf('2026-12-11'), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
  assert.deepEqual(weekOf('2026-12-13')[0], '2026-12-07', 'la domenica chiude la settimana');
  assert.deepEqual(weekOf('2027-01-01'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
});

test('feste 2026–2028: Pasqua e Lunedì dell’Angelo calcolati, feste fisse, domeniche a parte', () => {
  assert.equal(easterDay(2026), '2026-04-05'); assert.equal(easterDay(2027), '2027-03-28'); assert.equal(easterDay(2028), '2028-04-16');
  assert.equal(italianHoliday('2026-04-05'), 'Pasqua'); assert.equal(italianHoliday('2026-04-06'), 'Lunedì dell’Angelo');
  assert.equal(italianHoliday('2027-03-29'), 'Lunedì dell’Angelo'); assert.equal(italianHoliday('2028-04-17'), 'Lunedì dell’Angelo');
  for (const [d, name] of [['2026-01-01', 'Capodanno'], ['2027-01-06', 'Epifania'], ['2028-04-25', 'Festa della Liberazione'], ['2026-05-01', 'Festa del Lavoro'], ['2026-06-02', 'Festa della Repubblica'], ['2026-08-15', 'Ferragosto'], ['2026-11-01', 'Ognissanti'], ['2026-12-08', 'Immacolata'], ['2026-12-25', 'Natale'], ['2026-12-26', 'Santo Stefano']]) assert.equal(italianHoliday(d), name, d);
  assert.equal(italianHoliday('2026-12-11'), undefined);
  assert.equal(italianHoliday('2026-12-13'), undefined, 'la domenica non è una festa: si segna a parte');
  assert.equal(isSunday('2026-12-13'), true); assert.equal(isSunday('2026-12-12'), false);
});

test('arrivati: createdAt nel giorno di Roma (vicino alla mezzanotte); ordini di prima senza createdAt non arrivano', () => {
  let s = base();
  s = create(s, 'Bar PROVA Notte', [['00123', 5]], { date: '2026-12-14' }, '2026-12-10T23:30:00.000Z'); // 00:30 dell'11 a Roma
  s = create(s, 'Bar PROVA Sera', [['00123', 5]], { date: '2026-12-14' }, '2026-12-10T22:30:00.000Z'); // 23:30 del 10 a Roma
  s = structuredClone(s); s = create(s, 'Bar PROVA Vecchio', [['00123', 5]], { date: '2026-12-14' }); delete last(s).createdAt;
  assert.equal(receivedDayOf(s.orders[0]), '2026-12-11');
  assert.equal(receivedDayOf(s.orders[1]), '2026-12-10');
  assert.equal(receivedDayOf(last(s)), undefined);
  const [d10, d11] = calendarDays(s, '2026-12-10', '2026-12-11', TODAY);
  assert.deepEqual(d10.received.map(o => o.customer), ['Bar PROVA Sera']);
  assert.deepEqual(d11.received.map(o => o.customer), ['Bar PROVA Notte']);
});

test('consegne: giorno = plan.day, altrimenti data; stati a parole; totali CRT, pedane del configuratore, mezzi e posti', () => {
  let s = base();
  const v1 = s.vehicles![0].id, v2 = s.vehicles![1].id;
  // 150 CRT di 00123 = 3 pedane automatiche (2 intere + 1 da 42).
  s = create(s, 'Market PROVA Uno', [['00123', 150]], { date: '2026-12-14' });
  // Pedane scelte nel configuratore: 2 pedane da 20, una per articolo (in automatico sarebbe 1 mista da 40).
  s = create(s, 'Market PROVA Due', [['00123', 20], ['00124', 20]], { date: '2026-12-10', pallets: [{ items: [{ code: '00123', cartons: 20 }] }, { items: [{ code: '00124', cartons: 20 }] }] });
  // Data consigliata 13, ma giorno di carico 14 sul Furgone 2.
  s = create(s, 'Bar PROVA Tre', [['00124', 54]], { date: '2026-12-13' });
  s = structuredClone(s);
  s.orders[0].plan = { day: '2026-12-14', vehicleId: v1, at: NOW };
  last(s).plan = { day: '2026-12-14', vehicleId: v2, at: NOW };
  // Chi ritira: conta nei CRT e nelle pedane, non nei posti dei nostri mezzi.
  s = create(s, 'Bar PROVA Ritira', [['00123', 54]], { delivery: 'ritira', deliveryAddress: undefined, date: '2026-12-14' });
  assert.equal(deliveryDayOf(s.orders[2]), '2026-12-14');
  const [d14] = calendarDays(s, '2026-12-14', '2026-12-14', TODAY);
  assert.deepEqual(d14.deliveries.map(e => e.order.customer), ['Bar PROVA Ritira', 'Bar PROVA Tre', 'Market PROVA Uno']);
  // Posti solo dei mezzi con l'ATP valido (giro 1): il Furgone 2 ha l'ATP scaduto, i suoi 6 posti non contano.
  // Giro 2 (punto 9): la pedana sul mezzo con l'ATP scaduto sta a parte (slotsOff), non nei posti dei mezzi validi.
  assert.deepEqual(d14.totals, { crt: 258, pallets: 5, vehicles: 2, slotsUsed: 3, slotsTotal: 8, toProduce: 0, atpOff: [{ name: 'Furgone PROVA 2', why: 'scaduto' }], waitingCrt: 0, slotsOff: 1, slotsUnassigned: 0 });
  assert.equal(d14.counts['da-preparare'], 3);
  assert.equal(calendarDays(s, '2026-12-13', '2026-12-13', TODAY)[0].deliveries.length, 0, 'la data consigliata cede al giorno di carico');
  // Il secondo ordine (10/12, non partito) è in ritardo, con le pedane scelte (2).
  const [d10] = calendarDays(s, '2026-12-10', '2026-12-10', TODAY);
  assert.equal(d10.late.length, 1); assert.equal(d10.late[0].status, 'in-ritardo'); assert.equal(d10.late[0].pallets, 2, 'pedane scelte, non la proposta'); assert.equal(d10.totals.crt, 40);
  assert.equal(statusOf(s.orders[1], TODAY), 'in-ritardo');
  // Pronto e in attesa di produzione.
  s = act(s, { type: 'order.prepare', orderId: s.orders[0].id });
  assert.equal(statusOf(s.orders[0], TODAY), 'pronto');
  s = create(s, 'Market PROVA Attesa', [['00124', 900]], { date: '2026-12-15', waitAll: true });
  assert.equal(statusOf(last(s), TODAY), 'in-attesa');
  const [d15] = calendarDays(s, '2026-12-15', '2026-12-15', TODAY);
  assert.equal(d15.deliveries[0].crt, 900, 'il da produrre conta nei CRT');
});

test('partiti: nel giorno della partenza (registrazione, data del documento o load.day); annullati nascosti', () => {
  let s = base();
  s = create(s, 'Market PROVA Partito', [['00123', 60]], { date: '2026-12-09' }, '2026-12-08T09:00:00.000Z');
  const id = last(s).id;
  s = act(s, { type: 'order.prepare', orderId: id }, '2026-12-09T07:00:00.000Z');
  s = act(s, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 1' }, '2026-12-09T08:00:00.000Z');
  assert.equal(statusOf(last(s), TODAY), 'partito');
  let [d9] = calendarDays(s, '2026-12-09', '2026-12-09', TODAY);
  assert.deepEqual(d9.deliveries.map(e => [e.kind, e.status, e.crt, e.pallets]), [['partito', 'partito', 60, 2]]);
  assert.equal(d9.late.length, 0, 'partito: non in ritardo');
  // Documento di TeamSystem con la sua data e carico con il giorno: vale load.day.
  s = structuredClone(s);
  last(s).documents[0].doc = { kind: 'DDT', number: '128', date: '2026-12-08' };
  assert.equal(calendarDays(s, '2026-12-08', '2026-12-08', TODAY)[0].deliveries.length, 1, 'data del documento');
  last(s).documents[0].load = { pallets: 3, epalOut: 3, epalIn: 0, vehicleId: s.vehicles![0].id, vehicleName: 'Furgone PROVA 1', day: '2026-12-07' };
  const [d7] = calendarDays(s, '2026-12-07', '2026-12-07', TODAY);
  assert.deepEqual(d7.deliveries.map(e => [e.crt, e.pallets, e.vehicleName]), [[60, 3, 'Furgone PROVA 1']]);
  assert.equal(d7.totals.vehicles, 1);
  [d9] = calendarDays(s, '2026-12-09', '2026-12-09', TODAY);
  assert.equal(d9.deliveries.length, 0);
  // Annullato: non compare né fra le consegne né fra gli arrivati.
  s = create(s, 'Bar PROVA Annullato', [['00123', 5]], { date: '2026-12-14' });
  s = act(s, { type: 'order.cancel', orderId: last(s).id });
  const [d11] = calendarDays(s, TODAY, TODAY, TODAY);
  assert.equal(d11.received.some(o => o.customer === 'Bar PROVA Annullato'), false);
  assert.equal(calendarDays(s, '2026-12-14', '2026-12-14', TODAY)[0].deliveries.length, 0);
  assert.equal(statusOf(last(s), TODAY), null);
});

test('senza data, nota del mese e al massimo 42 giorni', () => {
  let s = base();
  s = create(s, 'Bar PROVA Senza data', [['00123', 5]]);
  s = create(s, 'Bar PROVA Con data', [['00123', 5]], { date: '2026-12-20' });
  assert.deepEqual(undated(s).map(o => o.customer), ['Bar PROVA Senza data']);
  assert.equal(calendarNote(s, '2026-12', TODAY), 'Dicembre 2026 · 1 consegna · 1 senza data');
  assert.equal(calendarDays(s, '2026-01-01', '2026-12-31', TODAY).length, 42);
});

test('il pronto si divide secondo TeamSystem: Pronto, In TeamSystem, Documento emesso (anche da rifare resta in TeamSystem)', () => {
  let s = base();
  s = create(s, 'Market PROVA TS', [['00123', 20], ['00124', 10]], { date: '2026-12-14' });
  const id = last(s).id;
  s = act(s, { type: 'order.prepare', orderId: id });
  assert.equal(statusOf(last(s), TODAY), 'pronto');
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [id], kind: 'DDT' }] });
  assert.equal(statusOf(last(s), TODAY), 'in-teamsystem');
  s = act(s, { type: 'ts.issue', entries: [{ ref: last(s).ts!.ref, number: '128', date: TODAY }], source: 'mano' });
  assert.equal(statusOf(last(s), TODAY), 'documento-emesso');
  const [d14] = calendarDays(s, '2026-12-14', '2026-12-14', TODAY);
  assert.equal(d14.counts['documento-emesso'], 1); assert.equal(d14.counts.pronto, 0);
  assert.deepEqual(calendarDays(s, '2026-12-14', '2026-12-14', TODAY, { status: 'documento-emesso' })[0].deliveries.map(e => e.order.customer), ['Market PROVA TS']);
  assert.deepEqual(calendarDays(s, '2026-12-14', '2026-12-14', TODAY, { status: 'pronto' })[0].deliveries, [], 'il filtro «Pronto» non prende i documenti emessi');
  assert.equal(STATUS_NAMES['in-teamsystem'], 'In TeamSystem'); assert.equal(STATUS_NAMES['documento-emesso'], 'Documento emesso');
  assert.deepEqual(CALENDAR_STATUSES, ['da-preparare', 'in-attesa', 'pronto', 'in-teamsystem', 'documento-emesso', 'partito', 'in-ritardo']);
  // Pronto cambiato dopo l'emissione: il documento va rifatto in TeamSystem.
  s = act(s, { type: 'order.unprepare', orderId: id, reason: 'Cartone rotto (prova)' });
  assert.equal(statusOf(last(s), TODAY), 'da-preparare', 'senza pronto conta il magazzino, non il documento');
  s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: last(s).lines[0].lotId, quantity: 20 }, { lotId: last(s).lines[1].lotId, quantity: 9, reason: 'mancano' }] });
  assert.equal(statusOf(last(s), TODAY), 'in-teamsystem');
  // In ritardo vince su tutto, come prima.
  assert.equal(statusOf(last(s), '2026-12-15'), 'in-ritardo');
});

test('filtri: cliente, consegna o ritiro, stato, solo GDO', () => {
  let s = base();
  const gdo = s.customers![0];
  s = act(s, { type: 'order.create', order: { customerId: gdo.id, delivery: 'noi', deliveryAddressId: gdo.addresses[0].id, date: '2026-12-14', lines: [{ productId: pid(s, '00123'), quantity: 10 }] } });
  s = create(s, 'Bar PROVA Rossi', [['00123', 10]], { delivery: 'ritira', deliveryAddress: undefined, date: '2026-12-14' });
  s = act(s, { type: 'order.prepare', orderId: last(s).id });
  const names = (f: Parameters<typeof calendarDays>[4]) => calendarDays(s, '2026-12-14', '2026-12-14', TODAY, f)[0].deliveries.map(e => e.order.customer);
  assert.deepEqual(names({}), ['Bar PROVA Rossi', 'Market Bianchi PROVA']);
  assert.deepEqual(names({ customer: 'bianchi' }), ['Market Bianchi PROVA']);
  assert.deepEqual(names({ customer: '9101' }), ['Market Bianchi PROVA'], 'anche per codice cliente');
  assert.deepEqual(names({ delivery: 'ritira' }), ['Bar PROVA Rossi']);
  assert.deepEqual(names({ delivery: 'noi' }), ['Market Bianchi PROVA']);
  assert.deepEqual(names({ status: 'pronto' }), ['Bar PROVA Rossi']);
  assert.deepEqual(names({ gdo: true }), ['Market Bianchi PROVA']);
  assert.deepEqual(calendarDays(s, TODAY, TODAY, TODAY, { gdo: true })[0].received.map(o => o.customer), ['Market Bianchi PROVA'], 'i filtri valgono anche per gli arrivati');
});

test('rescheduleWarnings: posti superati, ATP scaduto, festa o domenica, lotto che scade prima', () => {
  let s = base();
  const v2 = s.vehicles![1].id;
  // Venerdì 18/12: 12 pedane già sui mezzi (14 posti); l'ordine da spostare ne porta 3 → 15 per 14.
  s = create(s, 'Market PROVA Pieno', [['00123', 324], ['00124', 324]], { date: '2026-12-18' });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, '00123'), code: '261120', expiry: '2026-12-20', area: 'Cella PROVA', quantity: 200 } }, '2026-11-20T09:00:00.000Z');
  s = create(s, 'Market PROVA Sposta', [['00123', 150]], { date: '2026-12-14' });
  const id = last(s).id;
  assert.deepEqual(rescheduleWarnings(s, id, '2026-12-18', TODAY), ['Venerdì 18/12: 15 pedane per 8 posti dei mezzi con l’ATP valido.']);
  assert.deepEqual(rescheduleWarnings(s, id, '2026-12-25', TODAY), ['Venerdì 25/12 è Natale.', 'Il lotto 261120 di 00123 scade il 20/12/2026, prima della consegna.']);
  assert.deepEqual(rescheduleWarnings(s, id, '2026-12-13', TODAY), ['Domenica 13/12: è domenica.']);
  assert.deepEqual(rescheduleWarnings(s, id, '2026-12-15', TODAY), []);
  // Mezzo del piano con l'ATP scaduto a fine novembre.
  s = structuredClone(s); last(s).plan = { day: '2026-12-14', vehicleId: v2, at: NOW };
  assert.deepEqual(rescheduleWarnings(s, id, '2026-12-15', TODAY), ['ATP del Furgone PROVA 2 scaduto il 30/11/2026: con questo mezzo i surgelati non partono. Scegli un altro mezzo.']);
  assert.deepEqual(rescheduleWarnings(s, 'non-esiste', '2026-12-15', TODAY), []);
});

test('giro 1, punto 8: totali del giorno uguali a «Carichi del giorno», con il da produrre; correzioni nel giorno della prima', () => {
  let s = base();
  const v1 = s.vehicles![0].id;
  // Due ordini dello stesso cliente e indirizzo: in Carichi stanno su una pedana mista, nel calendario anche.
  s = create(s, 'Market PROVA Uno', [['00123', 20]], { date: '2026-12-14' });
  s = create(s, 'Market PROVA Uno', [['00124', 20]], { date: '2026-12-14' });
  s = create(s, 'Bar PROVA Ritira', [['00123', 54]], { delivery: 'ritira', deliveryAddress: undefined, date: '2026-12-14' });
  // Parte subito quello che c'è: 40 da produrre.
  s = create(s, 'Bar PROVA Manca', [['00124', 520]], { date: '2026-12-14', waitAll: false });
  s = structuredClone(s); s.orders[0].plan = { day: '2026-12-14', vehicleId: v1, at: NOW };
  const [cell] = calendarDays(s, '2026-12-14', '2026-12-14', TODAY);
  const loads = dayLoads(s, '2026-12-14', TODAY).totals;
  assert.equal(cell.totals.crt, loads.cartons); assert.equal(cell.totals.pallets, loads.pallets);
  assert.equal(cell.totals.toProduce, loads.toProduce); assert.ok(cell.totals.toProduce > 0, 'di cui da produrre');
  assert.equal(cell.totals.vehicles, loads.vehicles);
  // Con un filtro restano le righe mostrate.
  const [only] = calendarDays(s, '2026-12-14', '2026-12-14', TODAY, { delivery: 'ritira' });
  assert.deepEqual([only.totals.crt, only.totals.pallets], [54, 1]);
});
