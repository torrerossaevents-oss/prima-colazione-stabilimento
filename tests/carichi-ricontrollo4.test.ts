/**
 * Ricontrollo del giro 4 (13/12/2026): dopo un conflitto (409) «Salva il piano» salva solo i clienti spostati da te, non
 * quelli scivolati di posizione, e non annulla lo spostamento dell'altra postazione; la barra del conflitto non elenca le
 * fermate solo scivolate. «reso fa 152» nomina un documento. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { docRefTypo, refDoc, type State } from '../lib/domain.ts';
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
    'reso fa 1 giorno', 'reso fa 5 gg', 'reso fa 1 settimana', 'reso fa 1 minuto', 'reso fa 20 min', 'reso fa 3 h', 'reso fa 4 mesi', 'reso fa 1 anno', 'Reso, fa 3 Giorni']) assert.equal(refDoc(ref), undefined, ref);
  for (const ref of ['reso fa 152', 'reso, fa 152', 'reso: fa 152', 'reso – fa 152', 'reso — fa 152', 'reso. fa 152', 'reso (fa 152)', 'reso fa 152 anno 2026']) assert.deepEqual(refDoc(ref), { kind: 'FA', number: '152' }, ref);
  assert.deepEqual(refDoc('reso fa 152 del 01/12/2026'), { kind: 'FA', number: '152', year: '2026' });
});

test('giro 9: «ora» non è una parola di tempo («reso fa 152 ora in cella» è la fattura 152); «h» solo attaccata o in fondo', () => {
  for (const ref of ['reso fa 152 ora in cella', 'reso fa 152, ora rientrato', 'reso fa 152 ora', 'reso fa 1 ora', 'reso: fa 152 ora è in cella', 'reso fa 152 h dopo']) {
    assert.deepEqual(refDoc(ref), { kind: 'FA', number: ref.includes('fa 1 ora') ? '1' : '152' }, ref);
    assert.equal(docRefTypo(ref), undefined, ref);
  }
  for (const ref of ['reso fa 2 ore', 'reso fa 2 ore in cella', 'reso fa 3 h', 'reso fa 3 h.', 'reso (fa 3 h)', 'reso fa 3 giorni']) assert.equal(refDoc(ref), undefined, ref);
});

test('giro 9: parole di tempo attaccate al numero («3gg», «2h», «10min», «3giorni») restano frasi, senza avviso di errore di battitura', () => {
  for (const ref of ['reso fa 3gg', 'reso fa 2h', 'reso fa 10min', 'reso fa 3giorni', 'reso fa 1giorno', 'reso, fa 2h in cella', 'reso (fa 10min)', 'reso fa 2ore', 'reso fa 2settimane', 'reso fa 3mesi', 'reso fa 1anno', 'Reso fa 3GG']) {
    assert.equal(refDoc(ref), undefined, ref);
    assert.equal(docRefTypo(ref), undefined, ref);
  }
  // Una lettera che non fa una parola di tempo resta un possibile errore di battitura; «FA» maiuscolo è sempre un documento.
  assert.equal(docRefTypo('reso fa 152a'), 'fa 152a');
  assert.equal(docRefTypo('reso fa 3O2'), 'fa 3O2');
  assert.equal(docRefTypo('DDT 3O2'), 'DDT 3O2');
  assert.equal(docRefTypo('reso FA 3gg'), 'FA 3gg');
  assert.equal(docRefTypo('reso fa 2ora'), 'fa 2ora');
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

test('giro 9 (C11): sposto B giù e poi su (torna com’era), l’altra porta B sul Furgone 2 -> niente da salvare, «li ha già cambiati»', () => {
  const { s: s0, ids, v1, v2 } = lettered(3); const [A, B, C] = ids;
  const s = lay(s0, [[A, v1, 1], [B, v1, 2], [C, v1, 3]]);
  const start = draftOf(s);
  let mine = moveStop(start, keyOf(start, B), 'dopo'); mine = moveStop(mine, keyOf(mine, B), 'prima');
  const s2 = lay(s, [[B, v2, 1]]);
  // own vuoto: la schermata non manda niente (nemmeno C rinumerato nel buco lasciato da B) e chiude la bozza con l'avviso.
  // Giro 9: niente terzo avviso. Senza miei spostamenti veri conta dove stanno i clienti toccati: B l'ha spostato l'altra.
  const r = rebaseDraft(start, mine, draftOf(s2), [B]);
  assert.deepEqual(r.own, []); assert.deepEqual(r.both, []);
  assert.equal(order(s2, B).plan?.vehicleId, v2);
  assert.equal(nothingToSaveText(mine, draftOf(s2), r, [B]), 'Niente da salvare: i clienti che avevi spostato li ha già cambiati l’altra postazione.');
});

test('giro 8: l’avviso «Niente da salvare» conta solo i miei spostamenti veri', () => {
  const { s, bar, hotel, v2 } = fourStops();
  const start = draftOf(s);
  // Tutte e due portano il Bar in fondo: «coincidono».
  const same = check(savePlan(s, barToEnd(start, bar), start));
  const mineSame = barToEnd(start, bar);
  assert.equal(nothingToSaveText(mineSame, draftOf(same), rebaseDraft(start, mineSame, draftOf(same), [bar]), [bar]), 'Niente da salvare: le tue modifiche coincidono con il piano di adesso.');
  // Io metto l'Hotel sul Furgone 2, l'altra lo manda su «da assegnare»: «li ha già cambiati».
  const other = check(savePlan(s, setVehicle(start, keyOf(start, hotel), undefined), start));
  const mineHotel = setVehicle(start, keyOf(start, hotel), v2);
  assert.equal(nothingToSaveText(mineHotel, draftOf(other), rebaseDraft(start, mineHotel, draftOf(other), [hotel]), [hotel]), 'Niente da salvare: i clienti che avevi spostato li ha già cambiati l’altra postazione.');
  // Giro 9: ho toccato il Bar ma l'ho rimesso com'era; l'altra ha spostato solo l'Hotel. Nessun mio spostamento vero e il
  // Bar sta dove l'avevo lasciato io: «coincidono». Il terzo avviso «non avevi spostato nessun cliente» non c'è più.
  let back = moveStop(start, keyOf(start, bar), 'dopo'); back = moveStop(back, keyOf(back, bar), 'prima');
  const backText = nothingToSaveText(back, draftOf(other), rebaseDraft(start, back, draftOf(other), [bar]), [bar]);
  assert.equal(backText, 'Niente da salvare: le tue modifiche coincidono con il piano di adesso.');
  assert.doesNotMatch(backText, /non avevi spostato/);
});

/** Giro 9: lettere dei clienti di un mezzo, con il nome dato a ogni ordine (per esempio «c» per il secondo ordine di C). */
const named = (s: State, v: string, names: Record<string, string>) => s.orders.filter(o => o.plan?.day === TODAY && o.plan.vehicleId === v && o.status !== 'cancelled' && names[o.id])
  .sort((a, b) => a.plan!.stop! - b.plan!.stop! || (names[a.id] < names[b.id] ? -1 : 1)).map(o => `${names[o.id]}${o.plan!.stop}`).join(' ');

test('giro 9 (D7): l’altra aggiunge un secondo ordine di C alla sua fermata, io porto C in testa e D sul Furgone 2 -> «C1 c1 A2 B3», D sul Furgone 2', () => {
  const { s: s0, ids, v1, v2 } = lettered(4); const [A, B, C, D] = ids;
  let s = lay(s0, [[A, v1, 1], [B, v1, 2], [C, v1, 3], [D, v1, 4]]);
  const start = draftOf(s);
  s = newOrder(s, '8202', [['261207', 1]], { date: TODAY }); const c = lastOrder(s);
  let mine = moveStop(start, keyOf(start, C), 'prima'); mine = moveStop(mine, keyOf(mine, C), 'prima'); mine = setVehicle(mine, keyOf(mine, D), v2);
  const s2 = lay(s, [[c, v1, 3]]);
  const { s3, r } = saveRebased(s2, start, mine, [C, D]);
  assert.deepEqual([...r.own].sort(), [C, D].sort()); assert.deepEqual(r.both, []);
  const names = { [A]: 'A', [B]: 'B', [C]: 'C', [D]: 'D', [c]: 'c' };
  assert.equal(named(s3, v1, names), 'C1 c1 A2 B3', 'il nuovo ordine di C segue il mio cliente C');
  assert.equal(named(s3, v2, names), 'D1');
});

test('giro 9 (D7b): l’altra aggiunge un secondo ordine di C alla sua fermata, io porto solo C in testa -> salvato «C1 c1 A2 B3 D4», nessun avviso', () => {
  const { s: s0, ids, v1 } = lettered(4); const [A, B, C, D] = ids;
  let s = lay(s0, [[A, v1, 1], [B, v1, 2], [C, v1, 3], [D, v1, 4]]);
  const start = draftOf(s);
  s = newOrder(s, '8202', [['261207', 1]], { date: TODAY }); const c = lastOrder(s);
  let mine = moveStop(start, keyOf(start, C), 'prima'); mine = moveStop(mine, keyOf(mine, C), 'prima');
  const s2 = lay(s, [[c, v1, 3]]);
  // Per l'altra il nuovo ordine c è un cambio, ma non rende «spostato» il cliente C: C resta mio.
  assert.deepEqual(planChanges(start, draftOf(s2)).map(x => x.orderId), [c]);
  const { s3, r, entries } = saveRebased(s2, start, mine, [C]);
  assert.deepEqual(r.own, [C]); assert.deepEqual(r.both, []);
  assert.ok(entries.length > 0, 'qualcosa da salvare: niente avviso «li ha già cambiati»');
  const names = { [A]: 'A', [B]: 'B', [C]: 'C', [D]: 'D', [c]: 'c' };
  assert.equal(named(s3, v1, names), 'C1 c1 A2 B3 D4');
});

test('giro 9 (D7c): l’altra aggiunge un secondo ordine di C, io porto C sul Furgone 2 -> il nuovo ordine segue C sul Furgone 2', () => {
  const { s: s0, ids, v1, v2 } = lettered(3); const [A, B, C] = ids;
  let s = lay(s0, [[A, v1, 1], [B, v1, 2], [C, v1, 3]]);
  const start = draftOf(s);
  s = newOrder(s, '8202', [['261207', 1]], { date: TODAY }); const c = lastOrder(s);
  const mine = setVehicle(start, keyOf(start, C), v2);
  const s2 = lay(s, [[c, v1, 3]]);
  const { s3 } = saveRebased(s2, start, mine, [C]);
  const names = { [A]: 'A', [B]: 'B', [C]: 'C', [c]: 'c' };
  assert.equal(named(s3, v1, names), 'A1 B2'); assert.equal(named(s3, v2, names), 'C1 c1');
});

test('giro 9 (D7d): l’altra porta sul Furgone 1 un ordine di C che stava sul Furgone 2, io porto C in testa -> resta all’altra', () => {
  // Un ordine che c'era già e che l'altra ha spostato non segue il mio cliente: il cliente C sul Furgone 1 l'ha cambiato lei.
  const { s: s0, ids, v1, v2 } = lettered(3); const [A, B, C] = ids;
  let s = newOrder(s0, '8202', [['261207', 1]], { date: TODAY }); const c = lastOrder(s);
  s = lay(s, [[A, v1, 1], [B, v1, 2], [C, v1, 3], [c, v2, 1]]);
  const start = draftOf(s);
  let mine = moveStop(start, keyOf(start, C), 'prima'); mine = moveStop(mine, keyOf(mine, C), 'prima');
  const s2 = lay(s, [[c, v1, 3]]);
  const { s3, r } = saveRebased(s2, start, mine, [C]);
  assert.deepEqual(r.own, [C]);
  const names = { [A]: 'A', [B]: 'B', [C]: 'C', [c]: 'c' };
  assert.equal(named(s3, v1, names), 'A1 B2 C3 c3');
  assert.equal(nothingToSaveText(mine, draftOf(s2), r, [C]), 'Niente da salvare: i clienti che avevi spostato li ha già cambiati l’altra postazione.');
});

test('giro 9 (C9): l’altra mette un cliente nuovo in testa (E A B C), io porto C in testa -> «C1 E2 A3 B4», senza buchi', () => {
  const { s: s0, ids, v1 } = lettered(4); const [A, B, C, E] = ids;
  const s = lay(s0, [[A, v1, 1], [B, v1, 2], [C, v1, 3]]);
  const start = draftOf(s);
  let mine = moveStop(start, keyOf(start, C), 'prima'); mine = moveStop(mine, keyOf(mine, C), 'prima');
  const s2 = lay(s, [[E, v1, 1], [A, v1, 2], [B, v1, 3], [C, v1, 4]]);
  assert.deepEqual(planChanges(start, draftOf(s2)).map(x => x.orderId), [E]);
  const { s3 } = saveRebased(s2, start, mine, [C]);
  // E può stare fra C e A: conta che C venga prima di A e di B.
  assert.equal(columnOf(s3, v1, ids), 'C1 D2 A3 B4');
});

test('giro 9 (C10): lo stesso scambio fatto da tutte e due (B A C) -> niente da mandare, avviso «coincidono»', () => {
  const { s: s0, ids, v1 } = lettered(3); const [A, B, C] = ids;
  const s = lay(s0, [[A, v1, 1], [B, v1, 2], [C, v1, 3]]);
  const start = draftOf(s); const mine = moveStop(start, keyOf(start, A), 'dopo');
  const s2 = lay(s, [[B, v1, 1], [A, v1, 2]]);
  // Per l'altra è salito B, quindi A resta mio (own), ma il piano salvato non cambia: niente da mandare.
  const { s3, r, entries, clear } = saveRebased(s2, start, mine, [A]);
  assert.deepEqual(r.own, [A]); assert.deepEqual(entries, []); assert.deepEqual(clear, []);
  assert.equal(columnOf(s3, v1, ids), 'B1 A2 C3');
  assert.equal(placedAsMine(mine, draftOf(s2), [A]), true);
  assert.equal(nothingToSaveText(mine, draftOf(s2), r, [A]), 'Niente da salvare: le tue modifiche coincidono con il piano di adesso.');
});

test('giro 10: una lettera o una sigla dopo il numero non fa sparire la fattura (nel dubbio è un documento, così il controllo parte)', () => {
  const casi: Array<[string, string]> = [
    ['reso fa 152 g.', '152'], ['reso fa 152 G. Rossi', '152'], ['rif. fa 152 g. Rossi', '152'], ['rientro fa 7 g. Bianchi', '7'],
    ['reso fa 45 g. Rossi', '45'], ['reso fa 152 G.R.', '152'], ['reso fa 152 g, 3 CRT', '152'], ['reso fa 152 g: Mario', '152'],
    ['reso fa 152 g!', '152'], ['reso fa 1520 g', '1520'], ['reso ft 12 g.', '12'], ['reso fa 152 sett. B', '152'],
    ['reso fa 152 sett B', '152'], ['reso fa 152 sett.B', '152'], ['reso fa 152 sett.', '152'], ['reso fa 152 sett', '152'],
    ['reso fa 152 h, Mario', '152'], ['reso fa 152 h; ok', '152'], ['reso fa 152 h dopo', '152'], ['reso fa 152 ora in cella', '152'],
  ];
  for (const [ref, number] of casi) assert.equal(refDoc(ref)?.number, number, ref);
});
