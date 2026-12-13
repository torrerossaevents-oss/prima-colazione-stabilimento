/**
 * Ricontrollo del giro 4 (13/12/2026): dopo un conflitto (409) «Salva il piano» salva solo i clienti spostati da te, non
 * quelli scivolati di posizione, e non annulla lo spostamento dell'altra postazione; la barra del conflitto non elenca le
 * fermate solo scivolate. «reso fa 152» nomina un documento. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { refDoc, type State } from '../lib/domain.ts';
import { dayLoads } from '../lib/day-loads.ts';
import { draftEntries, draftFromLoads, moveStop, nothingToSaveText, orderIdsAt, placedAsMine, planChanges, rebaseDraft, setVehicle, type PlanDraft } from '../lib/loads-view.ts';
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

test('giro 7: «reso – fa 152», «reso — fa 152», «reso. fa 152», «reso (fa 152)» nominano la fattura 152; le frasi restano frasi', () => {
  for (const ref of ['reso – fa 152', 'reso — fa 152', 'reso. fa 152', 'reso (fa 152)', 'reso—fa 152', 'Reso – ft 152']) assert.deepEqual(refDoc(ref), { kind: 'FA', number: '152' }, ref);
  for (const ref of ['reso. fa 2 CRT', 'reso (fa 2 cartoni)', 'reso – fa 15 pz', 'consegna. fa 10', '3 giorni fa 2 CRT', 'reso: tornato 3 giorni fa 2']) assert.equal(refDoc(ref), undefined, ref);
});

test('giro 8: «reso fa 3 giorni» e le altre parole di tempo restano frasi; «reso fa 152» resta la fattura 152', () => {
  for (const ref of ['reso fa 3 giorni', 'reso. fa 3 giorni', 'reso – fa 2 settimane', 'reso (fa 10 minuti)', 'reso fa 2 ore', 'reso fa 1 mese', 'reso fa 2 anni',
    'reso fa 1 giorno', 'reso fa 5 gg', 'reso fa 1 settimana', 'reso fa 1 minuto', 'reso fa 20 min', 'reso fa 1 ora', 'reso fa 3 h', 'reso fa 4 mesi', 'reso fa 1 anno', 'Reso, fa 3 Giorni']) assert.equal(refDoc(ref), undefined, ref);
  for (const ref of ['reso fa 152', 'reso, fa 152', 'reso: fa 152', 'reso – fa 152', 'reso — fa 152', 'reso. fa 152', 'reso (fa 152)', 'reso fa 152 anno 2026']) assert.deepEqual(refDoc(ref), { kind: 'FA', number: '152' }, ref);
  assert.deepEqual(refDoc('reso fa 152 del 01/12/2026'), { kind: 'FA', number: '152', year: '2026' });
});

test('giro 7 (N13): l’altra scambia Bar e Bistrot, l’Hotel resta alla fermata 3; io porto l’Hotel sul Furgone 2 -> salvato', () => {
  const { s, market, bar, hotel, bistrot, v1, v2 } = fourStops();
  const start = draftOf(s);
  const s2 = check(act(s, { type: 'load.plan', day: TODAY, entries: [[market, 1], [bistrot, 2], [hotel, 3], [bar, 4]].map(([orderId, stop]) => ({ orderId: orderId as string, vehicleId: v1, stop: stop as number })) }));
  const barra = planChanges(start, draftOf(s2)).map(c => c.orderId);
  assert.equal(barra.includes(hotel), false, 'l’Hotel è rimasto alla fermata 3: non è spostato');
  assert.equal(barra.includes(market), false);
  assert.deepEqual([...barra].sort(), [bar, bistrot].sort(), 'lo scambio dell’altra: Bar e Bistrot');
  const { s3, r } = saveRebased(s2, start, setVehicle(start, keyOf(start, hotel), v2), [hotel]);
  assert.deepEqual(r.own, [hotel]); assert.deepEqual(r.both, []);
  assert.equal(where(s3, hotel), `${v2}#1`);
  assert.deepEqual([market, bistrot, bar].map(id => where(s3, id)), [`${v1}#1`, `${v1}#2`, `${v1}#3`]);
});

test('giro 7: chi resta alla stessa fermata non è mai spostato (giro a tre che lascia il Bar al suo posto)', () => {
  const { s, market, bar, hotel, v1 } = threeStops();
  const start = draftOf(s);
  // Market, Bar, Hotel -> Hotel, Bar, Market: il Bar resta alla fermata 2.
  const s2 = check(act(s, { type: 'load.plan', day: TODAY, entries: [[hotel, 1], [bar, 2], [market, 3]].map(([orderId, stop]) => ({ orderId: orderId as string, vehicleId: v1, stop: stop as number })) }));
  assert.equal(planChanges(start, draftOf(s2)).some(c => c.orderId === bar), false);
});

test('giro 7 (N8): io metto l’Hotel sul Furgone 2, l’altra lo manda su «da assegnare» -> resta all’altra, avviso «li ha già cambiati»', () => {
  const { s, hotel, v2 } = fourStops();
  const start = draftOf(s);
  const s2 = check(savePlan(s, setVehicle(start, keyOf(start, hotel), undefined), start));
  const mine = setVehicle(start, keyOf(start, hotel), v2);
  const { s3, r, entries } = saveRebased(s2, start, mine, [hotel]);
  assert.deepEqual(r.both, [hotel]); assert.deepEqual(r.own, []); assert.deepEqual(entries, []);
  assert.equal(where(s3, hotel).startsWith(v2), false);
  assert.equal(placedAsMine(mine, draftOf(s2), [hotel]), false);
});

test('giro 7 (N10): l’altra sposta il Bar a domani, io lo porto in testa -> il Bar resta a domani, avviso «li ha già cambiati»', () => {
  const { s, bar } = fourStops();
  const start = draftOf(s);
  const s2 = check(act(s, { type: 'order.reschedule', orderId: bar, day: '2026-12-14' }));
  const mine = moveStop(start, keyOf(start, bar), 'prima');
  const { s3, r } = saveRebased(s2, start, mine, [bar]);
  assert.deepEqual(r.both, [bar]); assert.deepEqual(r.own, []);
  assert.notEqual(order(s3, bar).plan?.day, TODAY);
  assert.equal(placedAsMine(mine, draftOf(s2), [bar]), false);
});

test('giro 7 (N11): l’altra annulla l’Hotel, io lo porto in testa -> resta annullato, avviso «li ha già cambiati»', () => {
  const { s, hotel } = fourStops();
  const start = draftOf(s);
  const s2 = check(act(s, { type: 'order.cancel', orderId: hotel, reason: 'prova' }));
  let mine = moveStop(start, keyOf(start, hotel), 'prima'); mine = moveStop(mine, keyOf(mine, hotel), 'prima');
  // Niente di mio (own vuoto): la schermata non manda niente, nemmeno il Bistrot rinumerato nel buco lasciato dall'Hotel.
  const { s3, r } = saveRebased(s2, start, mine, [hotel]);
  assert.deepEqual(r.own, []);
  assert.equal(order(s3, hotel).status, 'cancelled');
  assert.equal(placedAsMine(mine, draftOf(s2), [hotel]), false);
});

test('giro 7 (N1b): l’altra scambia Market e Bar, io metto il Bar sul Furgone 2 -> resta all’altra, avviso «li ha già cambiati»', () => {
  const { s, bar, v2 } = fourStops();
  const start = draftOf(s);
  const s2 = check(savePlan(s, moveStop(start, keyOf(start, bar), 'prima'), start));
  const mine = setVehicle(start, keyOf(start, bar), v2);
  const { r } = saveRebased(s2, start, mine, [bar]);
  assert.deepEqual(r.own, []); assert.deepEqual(r.both, [bar]);
  assert.equal(placedAsMine(mine, draftOf(s2), [bar]), false);
});

test('giro 7: tutte e due portano il Bar in fondo -> niente da salvare e «coincidono» è vero', () => {
  const { s, bar } = fourStops();
  const start = draftOf(s);
  const s2 = check(savePlan(s, barToEnd(start, bar), start));
  const mine = barToEnd(start, bar);
  const { r, entries } = saveRebased(s2, start, mine, [bar]);
  assert.deepEqual(r.own, []); assert.deepEqual(entries, []);
  assert.equal(placedAsMine(mine, draftOf(s2), [bar]), true);
});

/** Giro 8: n clienti PROVA (A, B, C, …) con un ordine ciascuno per oggi, senza piano. */
function lettered(n: number) {
  let s = base(); const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const code = String(8200 + i);
    s = act(s, { type: 'customer.add', customer: { code, name: `Cliente PROVA ${String.fromCharCode(65 + i)}`, delivery: 'noi', addresses: [{ address: `Via di Prova ${i + 10} (prova)` }] } });
    s = newOrder(s, code, [['261207', 1]], { date: TODAY }); ids.push(lastOrder(s));
  }
  return { s, ids, v1: vehicleId(s, 'Furgone PROVA 1'), v2: vehicleId(s, 'Furgone PROVA 2') };
}
const lay = (s: State, rows: [string, string, number][]) => check(act(s, { type: 'load.plan', day: TODAY, entries: rows.map(([orderId, vehicleId, stop]) => ({ orderId, vehicleId, stop })) }));
/** «C1 B2»: lettere e numeri di fermata di un mezzo. */
const columnOf = (s: State, v: string, ids: string[]) => s.orders.filter(o => o.plan?.day === TODAY && o.plan.vehicleId === v && o.status !== 'cancelled')
  .sort((a, b) => a.plan!.stop! - b.plan!.stop!).map(o => `${String.fromCharCode(65 + ids.indexOf(o.id))}${o.plan!.stop}`).join(' ');

test('giro 8 (C1): io porto B giù (A C B D) e poi A sul Furgone 2, l’altra porta D sul Furgone 2 -> Furgone 1 «C1 B2»', () => {
  const { s: s0, ids, v1, v2 } = lettered(4); const [A, B, C, D] = ids;
  const s = lay(s0, [[A, v1, 1], [B, v1, 2], [C, v1, 3], [D, v1, 4]]);
  const start = draftOf(s);
  // B torna al numero 2 dopo che A è uscito, ma adesso viene dopo C: è un mio spostamento.
  let mine = moveStop(start, keyOf(start, B), 'dopo'); mine = setVehicle(mine, keyOf(mine, A), v2);
  const s2 = lay(s, [[D, v2, 1]]);
  const { s3, r } = saveRebased(s2, start, mine, [B, A]);
  assert.deepEqual([...r.own].sort(), [A, B].sort()); assert.deepEqual(r.both, []);
  assert.equal(columnOf(s3, v1, ids), 'C1 B2', 'il mio scambio di B e C non deve perdersi');
  assert.equal(columnOf(s3, v2, ids), 'A1 D2');
});

test('giro 8 (C2): io porto B in testa e poi E dal Furgone 2 in testa al Furgone 1, l’altra manda D su «da assegnare» -> «E1 B2 A3 C4»', () => {
  const { s: s0, ids, v1, v2 } = lettered(5); const [A, B, C, D, E] = ids;
  const s = lay(s0, [[A, v1, 1], [B, v1, 2], [C, v1, 3], [D, v1, 4], [E, v2, 1]]);
  const start = draftOf(s);
  let mine = moveStop(start, keyOf(start, B), 'prima'); mine = setVehicle(mine, keyOf(mine, E), v1);
  for (let i = 0; i < 4; i++) mine = moveStop(mine, keyOf(mine, E), 'prima');
  const s2 = check(act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: D }] }));
  const { s3, r } = saveRebased(s2, start, mine, [B, E]);
  assert.deepEqual([...r.own].sort(), [B, E].sort());
  assert.equal(columnOf(s3, v1, ids), 'E1 B2 A3 C4', 'B doveva restare prima di A');
  assert.equal(order(s3, D).plan?.vehicleId, undefined, 'D resta da assegnare, come l’ha messo l’altra');
});

test('giro 8 (C11): sposto B giù e poi su (torna com’era), l’altra porta B sul Furgone 2 -> «non avevi spostato nessun cliente»', () => {
  const { s: s0, ids, v1, v2 } = lettered(3); const [A, B, C] = ids;
  const s = lay(s0, [[A, v1, 1], [B, v1, 2], [C, v1, 3]]);
  const start = draftOf(s);
  let mine = moveStop(start, keyOf(start, B), 'dopo'); mine = moveStop(mine, keyOf(mine, B), 'prima');
  const s2 = lay(s, [[B, v2, 1]]);
  // own vuoto: la schermata non manda niente (nemmeno C rinumerato nel buco lasciato da B) e chiude la bozza con l'avviso.
  const r = rebaseDraft(start, mine, draftOf(s2), [B]);
  assert.deepEqual(r.own, []); assert.deepEqual(r.both, []);
  assert.equal(order(s2, B).plan?.vehicleId, v2);
  assert.equal(nothingToSaveText(mine, draftOf(s2), r), 'Niente da salvare: non avevi spostato nessun cliente.');
});

test('giro 8: l’avviso «Niente da salvare» conta solo i miei spostamenti veri', () => {
  const { s, bar, hotel, v2 } = fourStops();
  const start = draftOf(s);
  // Tutte e due portano il Bar in fondo: «coincidono».
  const same = check(savePlan(s, barToEnd(start, bar), start));
  const mineSame = barToEnd(start, bar);
  assert.equal(nothingToSaveText(mineSame, draftOf(same), rebaseDraft(start, mineSame, draftOf(same), [bar])), 'Niente da salvare: le tue modifiche coincidono con il piano di adesso.');
  // Io metto l'Hotel sul Furgone 2, l'altra lo manda su «da assegnare»: «li ha già cambiati».
  const other = check(savePlan(s, setVehicle(start, keyOf(start, hotel), undefined), start));
  const mineHotel = setVehicle(start, keyOf(start, hotel), v2);
  assert.equal(nothingToSaveText(mineHotel, draftOf(other), rebaseDraft(start, mineHotel, draftOf(other), [hotel])), 'Niente da salvare: i clienti che avevi spostato li ha già cambiati l’altra postazione.');
  // Ho toccato il Bar ma l'ho rimesso com'era, e anche l'Hotel che l'altra ha spostato: nessun mio spostamento vero.
  let back = moveStop(start, keyOf(start, bar), 'dopo'); back = moveStop(back, keyOf(back, bar), 'prima');
  assert.equal(nothingToSaveText(back, draftOf(other), rebaseDraft(start, back, draftOf(other), [bar])), 'Niente da salvare: non avevi spostato nessun cliente.');
});
