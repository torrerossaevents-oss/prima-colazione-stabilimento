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
