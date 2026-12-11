/**
 * Modalità prova: l'archivio di esempio è costruito con le regole vere, è riconoscibile
 * («PROVA» in ogni articolo, autore «modalità prova») e non contiene orari futuri.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSession, addDays, applyAction, productionDay, todayRome, validateState } from '../lib/domain.ts';
import { buildTrialState, readTrialState, TRIAL_ACTOR, trialWorkday } from '../lib/trial.ts';
import { isSunday, italianHoliday } from '../lib/calendar.ts';
import { tsState } from '../lib/ts-flow.ts';

const moments = ['2026-11-13T23:00:20Z', '2026-11-14T02:10:00Z', '2026-11-14T09:30:00Z', '2026-11-14T22:50:00Z', '2026-03-29T05:00:00Z', '2026-10-25T13:00:00Z'];

test('archivio di prova valido a qualsiasi ora, anche nei giorni del cambio d’ora', () => {
  for (const moment of moments) {
    const now = new Date(moment); const state = buildTrialState(now); const today = todayRome(now);
    validateState(state);
    assert.ok(state.products.every(p => p.name.includes('PROVA')), 'articoli riconoscibili');
    assert.ok(state.audit.every(a => a.actor === TRIAL_ACTOR), 'autore riconoscibile');
    assert.ok(state.audit.every(a => a.at <= now.toISOString()), `nessun orario futuro (${moment})`);
    assert.ok(state.lots.every(l => l.quantity >= 0 && l.blocked >= 0));
    const open = activeSession(state); assert.ok(open, 'una lavorazione aperta da far avanzare'); assert.equal(open.day, today);
    for (let d = 1; d <= 6; d++) assert.ok(productionDay(state.sessions, addDays(today, -d)).totals.runs >= 2, 'produzione nei giorni precedenti');
  }
});

test('giornata con lo stesso prodotto lavorato più volte, scarti e carico esplicito', () => {
  const now = new Date('2026-11-14T09:30:00Z'); const state = buildTrialState(now);
  const days = Array.from({ length: 6 }, (_, i) => productionDay(state.sessions, addDays(todayRome(now), -1 - i)));
  assert.ok(days.some(d => d.totals.repeated > 0), 'un prodotto ripetuto nello stesso giorno');
  assert.ok(state.sessions.some(s => (s.scrapCartons ?? 0) > 0), 'almeno uno scarto');
  assert.ok(state.audit.some(a => a.action === 'lot.receive' && a.moves?.length), 'carico a magazzino come operazione esplicita');
  assert.ok(state.orders.some(o => o.status === 'dispatched') && state.orders.some(o => o.status === 'reserved'));
  assert.ok(state.sessions.some(s => s.corrections?.length), 'un esempio di correzione con causale');
  assert.ok(state.sessions.filter(s => s.status === 'closed').every(s => s.stockLoaded && s.lotCode === s.day.slice(2).replaceAll('-', '')), 'lotto AAMMGG e carico a ogni chiusura');
});

test('nella prova la chiusura salva la lavorazione e carica i cartoni buoni', () => {
  const now = new Date('2026-11-14T09:30:00Z'); const state = buildTrialState(now); const open = activeSession(state)!;
  const counted = applyAction(state, { type: 'production.count', sessionId: open.id, cartons: 5 }, { now: now.toISOString(), actor: TRIAL_ACTOR });
  const closed = applyAction(counted, { type: 'production.close', sessionId: open.id }, { now: now.toISOString(), actor: TRIAL_ACTOR });
  const loaded = closed.sessions.find(s => s.id === open.id)!; assert.equal(loaded.stockLoaded, true);
  assert.equal(closed.lots.find(l => l.id === loaded.loadedLotId)!.quantity - (state.lots.find(l => l.id === loaded.loadedLotId)?.quantity ?? 0), loaded.cartons, 'carico dei cartoni letti');
  assert.equal(closed.sessions.find(s => s.id === open.id)!.status, 'closed');
  assert.equal(activeSession(closed), undefined, 'la nuova lavorazione ripartirà da zero');
});

test('lettura dell’archivio di prova salvato: valido ripreso, illeggibile ricostruito', () => {
  const now = new Date('2026-11-14T09:30:00Z'); const state = buildTrialState(now);
  assert.deepEqual(readTrialState(JSON.stringify(state), now), state);
  assert.equal(readTrialState('{non valido', now).products.length, state.products.length);
  assert.equal(readTrialState(JSON.stringify({ products: 'x' }), now).products.length, state.products.length);
  assert.equal(readTrialState(null, now).audit.length, state.audit.length);
  const tomorrow = new Date('2026-11-15T09:30:00Z');
  assert.notDeepEqual(readTrialState(JSON.stringify(state), tomorrow), state, 'una prova del giorno prima viene rigenerata con date attuali');
  assert.equal(activeSession(readTrialState(JSON.stringify(state), tomorrow))!.day, '2026-11-15');
});

test('calendario della prova: ordini arrivati in giorni diversi, consegne sparse nel mese su tutti e due i furgoni', () => {
  for (const moment of moments) {
    const now = new Date(moment); const state = buildTrialState(now); const today = todayRome(now);
    const dated = state.orders.filter(o => o.date && o.status !== 'cancelled');
    const days = new Set(dated.map(o => o.plan?.day ?? o.date));
    assert.ok(days.size >= 10, `consegne in almeno 10 giorni diversi (${moment}: ${days.size})`);
    assert.ok([...days].some(d => d! > addDays(today, 15)), 'consegne anche fra più di due settimane');
    assert.ok(dated.some(o => o.status !== 'dispatched' && o.date! < today), 'un ordine in ritardo');
    assert.ok([...days].every(d => new Date(d + 'T12:00:00Z').getUTCDay() !== 0 || d === today), 'niente consegne di domenica');
    const vans = new Set(state.orders.map(o => o.plan?.vehicleId).filter(Boolean));
    assert.equal(vans.size, 2, 'tutti e due i furgoni nel piano');
    const arrived = new Set(state.orders.filter(o => o.createdAt).map(o => todayRome(o.createdAt!)));
    assert.ok(arrived.size >= 6, `ordini arrivati in almeno 6 giorni (${arrived.size})`);
    assert.ok(state.orders.every(o => o.id.startsWith('prova-')), 'identificativi della prova');
    assert.ok(state.orders.every(o => o.customer.includes('PROVA')), 'solo clienti PROVA');
  }
});

test('prova: un pronto non ancora passato a TeamSystem, così «Da passare» non è vuota', () => {
  for (const moment of moments) {
    const state = buildTrialState(new Date(moment));
    const toPass = state.orders.filter(o => o.status === 'prepared' && tsState(o) === 'nessuno');
    assert.equal(toPass.length, 1, `un pronto da passare (${moment})`);
    assert.ok(toPass[0].id.startsWith('prova-') && toPass[0].customer.includes('PROVA'));
    assert.ok(state.orders.some(o => o.status === 'prepared' && tsState(o) === 'passato'), 'resta anche il pronto già passato');
  }
});

test('prova: le consegne non cadono di domenica né nelle feste italiane; quella in ritardo resta in ritardo', () => {
  assert.equal(trialWorkday('2026-12-25', '2026-12-20'), '2026-12-28', 'Natale, Santo Stefano e domenica → lunedì');
  assert.equal(trialWorkday('2027-03-28', '2027-03-20'), '2027-03-30', 'Pasqua e Lunedì dell’Angelo → martedì');
  assert.equal(trialWorkday('2026-12-25', '2026-12-27'), '2026-12-24', 'in ritardo: va indietro, non a oggi');
  assert.equal(trialWorkday('2026-12-10', '2026-12-11'), '2026-12-10');
  for (const moment of [...moments, '2026-12-23T09:00:00Z', '2026-12-27T10:00:00Z', '2027-03-26T09:00:00Z', '2026-04-28T08:00:00Z']) {
    const now = new Date(moment); const state = buildTrialState(now); const today = todayRome(now);
    const days = new Set(state.orders.filter(o => o.date && o.status !== 'cancelled' && o.status !== 'dispatched').map(o => o.plan?.day ?? o.date!));
    for (const d of days) assert.ok(d === today || (!isSunday(d) && !italianHoliday(d)), `consegna di prova in un giorno chiuso: ${d} (${moment})`);
    assert.ok(state.orders.some(o => o.status !== 'dispatched' && o.date! < today), `un ordine in ritardo (${moment})`);
  }
});

test('prova su 400 date: nessuna festa negli ordini (anche quello partito 3 giorni fa), sempre un ritardo e un pronto da passare', () => {
  const start = Date.parse('2026-01-01T09:30:00Z');
  for (let k = 0; k < 400; k++) {
    const now = new Date(start + k * 86_400_000); const state = buildTrialState(now); const today = todayRome(now);
    const closed = (d: string) => d !== today && (isSunday(d) || Boolean(italianHoliday(d)));
    const open = state.orders.filter(o => o.date && o.status !== 'cancelled' && o.status !== 'dispatched');
    for (const o of open) assert.ok(!closed(o.plan?.day ?? o.date!), `ordine aperto in un giorno chiuso: ${o.plan?.day ?? o.date} (${today})`);
    const gone = state.orders.filter(o => o.status === 'dispatched');
    assert.ok(gone.length >= 1, `c’è l’ordine partito (${today})`);
    for (const o of gone) assert.ok(!closed(o.date!) && !closed(o.documents[0]?.doc?.date ?? o.date!), `ordine partito in un giorno chiuso: ${o.date} (${today})`);
    assert.ok(open.some(o => o.date! < today), `un ordine in ritardo (${today})`);
    assert.ok(state.orders.some(o => o.status === 'prepared' && tsState(o) === 'nessuno'), `un pronto da passare (${today})`);
  }
});
