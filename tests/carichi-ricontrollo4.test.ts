/**
 * Ricontrollo del giro 4 (13/12/2026): dopo un conflitto (409) «Salva il piano» salva solo i clienti spostati da te, non
 * quelli scivolati di posizione, e non annulla lo spostamento dell'altra postazione; la barra del conflitto non elenca le
 * fermate solo scivolate. «reso fa 152» nomina un documento. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { refDoc, type State } from '../lib/domain.ts';
import { dayLoads } from '../lib/day-loads.ts';
import { draftEntries, draftFromLoads, moveStop, orderIdsAt, planChanges, rebaseDraft, setVehicle, type PlanDraft } from '../lib/loads-view.ts';
import { act, base, check, lastOrder, newOrder, order, TODAY, vehicleId } from './helpers/carichi-prova.ts';

/** Tre clienti con la consegna sul Furgone PROVA 1 (fermate 1, 2, 3) e il Furgone PROVA 2 vuoto. */
function threeStops() {
  let s = base();
  s = act(s, { type: 'customer.add', customer: { code: '8104', name: 'Hotel PROVA Blu', delivery: 'noi', addresses: [{ address: 'Via di Prova 4 (prova)' }] } });
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const market = lastOrder(s);
  s = newOrder(s, '8102', [['261206', 10]], { date: TODAY }); const bar = lastOrder(s);
  s = newOrder(s, '8104', [['261207', 5]], { date: TODAY }); const hotel = lastOrder(s);
  const v1 = vehicleId(s, 'Furgone PROVA 1'); const v2 = vehicleId(s, 'Furgone PROVA 2');
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: market, vehicleId: v1, stop: 1 }, { orderId: bar, vehicleId: v1, stop: 2 }, { orderId: hotel, vehicleId: v1, stop: 3 }] });
  return { s, market, bar, hotel, v1, v2 };
}
const draftOf = (s: State) => draftFromLoads(dayLoads(s, TODAY, TODAY));
const keyOf = (d: PlanDraft, orderId: string) => d.stops.find(x => x.orderIds.includes(orderId))!.key;
/** Salva una bozza come la schermata senza conflitto. */
function savePlan(s: State, draft: PlanDraft, start: PlanDraft) {
  const { entries, clear } = draftEntries(draft, start, s.orders);
  return act(s, { type: 'load.plan', day: TODAY, entries, ...(clear.length ? { clear } : {}) });
}
const where = (s: State, id: string) => { const p = order(s, id).plan; return `${p?.vehicleId ?? '-'}#${p?.stop ?? '-'}`; };

test('ricontrollo 4: la barra del conflitto elenca solo chi l’altra postazione ha spostato, non chi è scivolato', () => {
  const { s, bar, hotel, v2 } = threeStops();
  const start = draftOf(s);
  // L'altra postazione mette il Bar sul Furgone 2: l'Hotel scivola dalla fermata 3 alla 2, ma nessuno l'ha spostato.
  const other = setVehicle(start, keyOf(start, bar), v2);
  const now = draftOf(check(savePlan(s, other, start)));
  assert.deepEqual(planChanges(start, now).map(c => c.orderId), [bar]);
  assert.equal(planChanges(start, now).some(c => c.orderId === hotel), false, 'l’Hotel è solo scivolato');
});

test('ricontrollo 4: dopo un 409 «Salva il piano» non rimette sul Furgone 1 il cliente spostato dall’altra postazione', () => {
  const { s, market, bar, hotel, v1, v2 } = threeStops();
  const start = draftOf(s);
  // Altra postazione, salvata prima: Bar sul Furgone 2.
  const s2 = check(savePlan(s, setVehicle(start, keyOf(start, bar), v2), start));
  const now = draftOf(s2);
  // Io, partito dal piano vecchio: Hotel «Consegna prima» (scambio con il Bar), poi Market «Consegna dopo».
  const step1 = moveStop(start, keyOf(start, hotel), 'prima');
  const touched = orderIdsAt(start, keyOf(start, hotel));
  const mine = moveStop(step1, keyOf(step1, market), 'dopo');
  touched.push(...orderIdsAt(step1, keyOf(step1, market)));
  assert.deepEqual(touched.sort(), [market, hotel].sort());
  const r = rebaseDraft(start, mine, now, touched);
  assert.deepEqual([...r.own].sort(), [market, hotel].sort(), 'miei: solo i clienti che ho spostato io');
  assert.deepEqual(r.both, []);
  const { entries, clear } = draftEntries(r.draft, now, s2.orders);
  assert.deepEqual(clear, []);
  assert.equal(entries.some(e => e.orderId === bar), false, 'il Bar non è fra i miei: resta dove l’ha messo l’altra postazione');
  const s3 = check(act(s2, { type: 'load.plan', day: TODAY, entries }));
  assert.equal(where(s3, bar), `${v2}#1`, 'Bar resta sul Furgone 2');
  assert.deepEqual([where(s3, hotel), where(s3, market)], [`${v1}#1`, `${v1}#2`], 'il mio ordine: prima l’Hotel, poi il Market');
});

test('ricontrollo 4: dopo un 409 uno scambio salva anche il vicino solo rinumerato, senza toglierlo dal suo posto', () => {
  const { s, market, bar, hotel, v1, v2 } = threeStops();
  const start = draftOf(s);
  // Altra postazione: Market sul Furgone 2. Il Bar scivola alla 1, l'Hotel alla 2.
  const s2 = check(savePlan(s, setVehicle(start, keyOf(start, market), v2), start));
  const now = draftOf(s2);
  assert.deepEqual(planChanges(start, now).map(c => c.orderId), [market]);
  // Io: Hotel prima del Bar.
  const mine = moveStop(start, keyOf(start, hotel), 'prima');
  const r = rebaseDraft(start, mine, now, orderIdsAt(start, keyOf(start, hotel)));
  assert.deepEqual(r.own, [hotel]);
  const { entries } = draftEntries(r.draft, now, s2.orders);
  assert.equal(entries.some(e => e.orderId === market), false, 'il Market resta dell’altra postazione');
  const s3 = check(act(s2, { type: 'load.plan', day: TODAY, entries }));
  assert.deepEqual([where(s3, hotel), where(s3, bar), where(s3, market)], [`${v1}#1`, `${v1}#2`, `${v2}#1`]);
});

test('ricontrollo 4: lo stesso cliente spostato da tutte e due le postazioni resta come l’ha messo l’altra', () => {
  const { s, hotel, v2 } = threeStops();
  const start = draftOf(s);
  const s2 = check(savePlan(s, setVehicle(start, keyOf(start, hotel), v2), start));
  const now = draftOf(s2);
  const mine = moveStop(start, keyOf(start, hotel), 'prima');
  const r = rebaseDraft(start, mine, now, orderIdsAt(start, keyOf(start, hotel)));
  assert.deepEqual(r.own, []);
  assert.deepEqual(r.both, [hotel]);
  assert.deepEqual(draftEntries(r.draft, now, s2.orders), { entries: [], clear: [] }, 'niente da salvare');
});

test('ricontrollo 4: un cliente toccato e poi rimesso al suo posto non è un mio cambio', () => {
  const { s, hotel, bar, v2 } = threeStops();
  const start = draftOf(s);
  const s2 = check(savePlan(s, setVehicle(start, keyOf(start, bar), v2), start));
  const there = moveStop(start, keyOf(start, hotel), 'prima');
  const back = moveStop(there, keyOf(there, hotel), 'dopo');
  const r = rebaseDraft(start, back, draftOf(s2), orderIdsAt(start, keyOf(start, hotel)));
  assert.deepEqual(r.own, []);
});

test('ricontrollo 4: «reso fa 152» nomina la fattura 152; «consegna fa 10», «3 giorni fa 2 CRT», «fa 12» no', () => {
  assert.deepEqual(refDoc('reso fa 152'), { kind: 'FA', number: '152' });
  assert.equal(refDoc('Reso FA 152')?.number, '152');
  assert.equal(refDoc('rientro ft 77 Bar PROVA')?.number, '77');
  for (const ref of ['tornato 3 giorni fa 2 CRT', 'consegna fa 10 cartoni', 'cliente ft 3 pedane', 'fa 12', 'ft 3', 'reso fa 2 CRT', 'reso 3 giorni fa 2 CRT']) assert.equal(refDoc(ref), undefined, ref);
});

/*
 * Giro 6 (13/12/2026): sullo stesso mezzo risulta spostato solo chi esce dalla sequenza più lunga rimasta in ordine. Prove
 * del collaudo del giro 5 (rompi-piano R1-R8): Furgone PROVA 1 con Market 1, Bar 2, Hotel 3, Bistrot 4.
 */
function fourStops() {
  let s = base();
  s = act(s, { type: 'customer.add', customer: { code: '8104', name: 'Hotel PROVA Blu', delivery: 'noi', addresses: [{ address: 'Via di Prova 4 (prova)' }] } });
  s = act(s, { type: 'customer.add', customer: { code: '8105', name: 'Bistrot PROVA', delivery: 'noi', addresses: [{ address: 'Via di Prova 5 (prova)' }] } });
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const market = lastOrder(s);
  s = newOrder(s, '8102', [['261206', 10]], { date: TODAY }); const bar = lastOrder(s);
  s = newOrder(s, '8104', [['261207', 5]], { date: TODAY }); const hotel = lastOrder(s);
  s = newOrder(s, '8105', [['261207', 5]], { date: TODAY }); const bistrot = lastOrder(s);
  const v1 = vehicleId(s, 'Furgone PROVA 1'); const v2 = vehicleId(s, 'Furgone PROVA 2');
  s = act(s, { type: 'load.plan', day: TODAY, entries: [market, bar, hotel, bistrot].map((orderId, i) => ({ orderId, vehicleId: v1, stop: i + 1 })) });
  return { s, market, bar, hotel, bistrot, v1, v2 };
}
/** «Salva il piano» dopo il conflitto, come la schermata: piano di adesso con sopra solo i miei spostamenti. */
function saveRebased(s2: State, start: PlanDraft, mine: PlanDraft, touched: string[]) {
  const now = draftOf(s2); const r = rebaseDraft(start, mine, now, touched);
  const { entries, clear } = draftEntries(r.draft, now, s2.orders);
  const s3 = entries.length || clear.length ? check(act(s2, { type: 'load.plan', day: TODAY, entries, ...(clear.length ? { clear } : {}) })) : s2;
  return { s3, r, entries, clear };
}
/** Il Bar portato in fondo con due «Consegna dopo»: Market, Hotel, Bistrot, Bar. */
const barToEnd = (start: PlanDraft, bar: string) => { const once = moveStop(start, keyOf(start, bar), 'dopo'); return moveStop(once, keyOf(once, bar), 'dopo'); };

test('giro 6 (R8): l’altra porta solo il Bar in fondo, io l’Hotel sul Furgone 2 -> barra con il solo Bar, Hotel salvato sul Furgone 2', () => {
  const { s, market, bar, hotel, bistrot, v1, v2 } = fourStops();
  const start = draftOf(s);
  const s2 = check(savePlan(s, barToEnd(start, bar), start));
  assert.deepEqual(planChanges(start, draftOf(s2)).map(c => c.orderId), [bar], 'Hotel e Bistrot sono solo scivolati');
  const { s3, r } = saveRebased(s2, start, setVehicle(start, keyOf(start, hotel), v2), [hotel]);
  assert.deepEqual(r.own, [hotel]);
  assert.deepEqual(r.both, []);
  assert.deepEqual([market, bistrot, bar, hotel].map(id => where(s3, id)), [`${v1}#1`, `${v1}#2`, `${v1}#3`, `${v2}#1`]);
});

test('giro 6: uno scambio di due vicini conta un solo cliente spostato, sempre lo stesso', () => {
  const { s, bar, hotel } = fourStops();
  const start = draftOf(s);
  // Hotel «Consegna prima»: Market, Hotel, Bar, Bistrot. Due sequenze lunghe uguali: vale quella con i clienti che venivano prima.
  const swapped = moveStop(start, keyOf(start, hotel), 'prima');
  assert.deepEqual(planChanges(start, swapped).map(c => c.orderId), [hotel]);
  assert.deepEqual(planChanges(start, moveStop(start, keyOf(start, bar), 'dopo')).map(c => c.orderId), [hotel], 'stesso piano, stessa risposta');
  assert.deepEqual(planChanges(start, start), []);
});

test('giro 6: «both» solo se anche l’altra ha davvero spostato quel cliente', () => {
  const { s, bar, bistrot, v1 } = fourStops();
  const start = draftOf(s);
  // L'altra porta il Bar in fondo; io porto il Bistrot in testa (3 «Consegna prima»). Il Bistrot per l'altra è solo scivolato.
  const s2 = check(savePlan(s, barToEnd(start, bar), start));
  let mine = start; for (let i = 0; i < 3; i++) mine = moveStop(mine, keyOf(mine, bistrot), 'prima');
  const { s3, r } = saveRebased(s2, start, mine, [bistrot]);
  assert.deepEqual(r.own, [bistrot]); assert.deepEqual(r.both, []);
  assert.equal(where(s3, bistrot), `${v1}#1`, 'il mio Bistrot in testa');
  assert.equal(where(s3, bar), `${v1}#4`, 'il Bar dell’altra resta in fondo');
  // Lo stesso Bar spostato da tutte e due (io lo porto in testa): resta come l'ha messo l'altra.
  const mine2 = moveStop(start, keyOf(start, bar), 'prima');
  const again = saveRebased(s2, start, mine2, [bar]);
  assert.deepEqual(again.r.both, [bar]); assert.deepEqual(again.entries, []);
});

test('giro 6 (R1, R2): l’altra toglie o scambia, io sposto un altro cliente -> restano tutti e due i cambi', () => {
  const { s, market, bar, hotel, bistrot, v1, v2 } = fourStops();
  const start = draftOf(s);
  // R1: l'altra mette il Market sul Furgone 2; io porto il Bistrot in testa (2 frecce).
  const s2 = check(savePlan(s, setVehicle(start, keyOf(start, market), v2), start));
  let m = moveStop(start, keyOf(start, bistrot), 'prima'); m = moveStop(m, keyOf(m, bistrot), 'prima');
  const one = saveRebased(s2, start, m, [bistrot]);
  assert.deepEqual(one.r.own, [bistrot]);
  assert.deepEqual([market, bistrot, bar, hotel].map(id => where(one.s3, id)), [`${v2}#1`, `${v1}#1`, `${v1}#2`, `${v1}#3`]);
  // R2: l'altra scambia Market e Bar; io metto il Bistrot sul Furgone 2.
  const t2 = check(savePlan(s, moveStop(start, keyOf(start, bar), 'prima'), start));
  const two = saveRebased(t2, start, setVehicle(start, keyOf(start, bistrot), v2), [bistrot]);
  assert.deepEqual([bar, market, hotel, bistrot].map(id => where(two.s3, id)), [`${v1}#1`, `${v1}#2`, `${v1}#3`, `${v2}#1`]);
});

test('giro 6 (R4, R6): niente di mio da salvare; cliente tolto dal mezzo dall’altra e mosso da me resta all’altra', () => {
  const { s, market, bar, hotel, v1, v2 } = fourStops();
  const start = draftOf(s);
  const s2 = check(savePlan(s, setVehicle(start, keyOf(start, market), v2), start));
  assert.deepEqual(saveRebased(s2, start, start, [bar]).entries, [], 'R4: niente da salvare');
  const t2 = check(savePlan(s, setVehicle(start, keyOf(start, hotel), undefined), start));
  const r6 = saveRebased(t2, start, moveStop(start, keyOf(start, hotel), 'prima'), [hotel]);
  assert.deepEqual(r6.r.both, [hotel]);
  assert.equal(where(r6.s3, hotel).startsWith(v1), false);
});

test('giro 6: «reso, fa 152» e «reso: fa 152» nominano la fattura 152 come «reso fa 152»; le frasi normali restano frasi', () => {
  for (const ref of ['reso fa 152', 'reso, fa 152', 'reso: fa 152', 'reso; fa 152', 'reso - fa 152', 'Reso,fa 152 Bar PROVA', 'rif.: fa 152']) assert.deepEqual(refDoc(ref), { kind: 'FA', number: '152' }, ref);
  for (const ref of ['consegna fa 10', 'consegna, fa 10 cartoni', '3 giorni fa 2 CRT', 'fa 12', 'reso fa 2 CRT', 'reso, fa 2 CRT', 'reso: fa 2 cartoni', 'tornato, fa 12']) assert.equal(refDoc(ref), undefined, ref);
});
