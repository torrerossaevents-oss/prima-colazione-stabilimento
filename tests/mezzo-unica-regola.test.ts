/**
 * Una sola regola per il mezzo (collaudo dell'unione finale, difetto 2, 15/12/2026). La bozza per TeamSystem (bollaDrafts),
 * le mancanze (tsMancanze) e la conferma del carico (vehicleProposal) danno lo stesso mezzo: quello attivo del piano di
 * carico, altrimenti l'unico mezzo attivo con l'ATP valido (decisione 1 del capo-squadra: «un solo camion»). Un mezzo con
 * l'ATP scaduto o senza scadenza non si propone mai; chi ritira non ha un nostro mezzo (correzioni v4.1, punto 1).
 * Prima rossa su 96c2662: con un solo mezzo, ATP scaduto, la bozza scriveva «Furgone PROVA 1» e la targa.
 * Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State, Vehicle } from '../lib/domain.ts';
import { atpStatus, vehicleProposal } from '../lib/domain.ts';
import { bollaDrafts } from '../lib/bolla.ts';
import { orderVehicle } from '../lib/day-loads.ts';
import { tsMancanze } from '../lib/ts-mancanze.ts';
import { base, lastOrder, newOrder, NOW, TODAY } from './helpers/carichi-prova.ts';

/** Stato con un ordine di Market PROVA Bianchi (consegniamo noi) e i mezzi dati. */
function withVehicles(vehicles: Vehicle[], change: (o: State['orders'][number]) => void = () => {}): { s: State; id: string } {
  let s = newOrder(base(), '8101', [['261204', 2]]); const id = lastOrder(s);
  s = structuredClone(s); s.vehicles = vehicles; change(s.orders.find(o => o.id === id)!);
  return { s, id };
}
const v = (id: string, atpExpiry: string | undefined, active = true): Vehicle => ({ id, name: `Furgone PROVA ${id}`, plate: `PR${id}000`, slots: 8, active, ...(atpExpiry ? { atpExpiry } : {}) }) as Vehicle;
const draft = (s: State, id: string) => bollaDrafts(s, [id], TODAY)[0];
const vehicleTexts = (s: State, id: string) => tsMancanze(s, [id], TODAY).filter(m => /mezzo|ATP/.test(m.testo)).map(m => m.testo);

test('un solo mezzo con l’ATP scaduto: nessun mezzo nella bozza, la mancanza dice l’ATP (rompi 3)', () => {
  const { s, id } = withVehicles([v('1', '2026-11')]);
  assert.equal(vehicleProposal(s, { delivery: 'noi' }, TODAY).vehicleId, undefined);
  assert.equal(orderVehicle(s, { delivery: 'noi' }, TODAY), undefined);
  const d = draft(s, id);
  assert.equal(d.vehicleName, undefined); assert.equal(d.plate, undefined);
  assert.deepEqual(vehicleTexts(s, id), ['Manca l’ATP valido del mezzo Furgone PROVA 1: scaduto il 30/11/2026, così non parte']);
});

test('un solo mezzo senza scadenza dell’ATP: nessun mezzo nella bozza, la mancanza chiede la scadenza', () => {
  const { s, id } = withVehicles([v('1', undefined)]);
  assert.equal(draft(s, id).vehicleName, undefined);
  assert.deepEqual(vehicleTexts(s, id), ['Manca la scadenza dell’ATP del mezzo Furgone PROVA 1: senza non parte']);
});

test('un mezzo valido e uno con l’ATP scaduto: la bozza ha quello valido, nessuna mancanza del mezzo', () => {
  const { s, id } = withVehicles([v('1', '2027-03'), v('2', '2026-11')]);
  assert.equal(draft(s, id).vehicleName, 'Furgone PROVA 1');
  assert.equal(draft(s, id).plate, 'PR1000');
  assert.deepEqual(vehicleTexts(s, id), []);
});

test('mezzo scelto nel piano: resta quello, anche con l’ATP scaduto, e la mancanza lo dice', () => {
  const { s, id } = withVehicles([v('1', '2027-03'), v('2', '2026-11')], o => { o.plan = { day: TODAY, vehicleId: '2', at: NOW }; });
  assert.equal(draft(s, id).vehicleName, 'Furgone PROVA 2');
  assert.deepEqual(vehicleTexts(s, id), ['Manca l’ATP valido del mezzo Furgone PROVA 2: scaduto il 30/11/2026, così non parte']);
});

test('piano su un mezzo spento o chi ritira: nessun mezzo spento e nessun nostro mezzo nella bozza', () => {
  const spento = withVehicles([v('1', '2027-03', false), v('2', '2027-03')], o => { o.plan = { day: TODAY, vehicleId: '1', at: NOW }; });
  assert.equal(draft(spento.s, spento.id).vehicleName, 'Furgone PROVA 2');
  const ritira = withVehicles([v('1', '2027-03')], o => { o.delivery = 'ritira'; o.plan = { day: TODAY, vehicleId: '1', at: NOW }; });
  assert.equal(draft(ritira.s, ritira.id).vehicleName, undefined);
  assert.equal(draft(ritira.s, ritira.id).carrier, 'Destinatario');
});

/** Generatore con seme fisso (mulberry32). */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('400 casi a caso (seme 20261215): bozza, mancanze e conferma del carico seguono la stessa regola del mezzo', () => {
  const r = rng(20261215); const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  for (let i = 0; i < 400; i++) {
    const n = Math.floor(r() * 4);
    const vehicles = Array.from({ length: n }, (_, k) => v(String(k + 1), pick(['2027-06', '2026-11', undefined]), r() < 0.75));
    const delivery = pick(['noi', 'noi', 'ritira'] as const); const planId = pick([undefined, '1', '2', '9']);
    const { s, id } = withVehicles(vehicles, o => { o.delivery = delivery; if (planId) o.plan = { day: TODAY, vehicleId: planId, at: NOW }; else delete o.plan; });
    const o = s.orders.find(x => x.id === id)!;
    const active = vehicles.filter(x => x.active);
    const planned = planId ? active.find(x => x.id === planId) : undefined;
    const usable = active.filter(x => { const a = atpStatus(x, TODAY); return a !== 'expired' && a !== 'missing'; });
    // Il modello della regola, scritto a parte dal codice.
    const expected = delivery === 'ritira' ? undefined : planned ?? (usable.length === 1 ? usable[0] : undefined);
    const where = `caso ${i}: ${vehicles.map(x => `${x.id}:${x.active ? 'attivo' : 'spento'}:${x.atpExpiry ?? 'senza'}`).join(',')} consegna ${delivery} piano ${planId ?? '-'}`;
    assert.equal(draft(s, id).vehicleName, expected?.name, where);
    assert.equal(orderVehicle(s, o, TODAY)?.id, expected?.id, where);
    if (delivery === 'noi' && !planned) assert.equal(vehicleProposal(s, o, TODAY).vehicleId, expected?.id, where);
    // Mai un mezzo con l'ATP scaduto o senza scadenza, se non scelto a mano nel piano.
    if (expected && !planned) assert.ok(usable.includes(expected), where);
    // La mancanza «Manca il mezzo» c'è solo se non c'è un mezzo e non c'è un unico mezzo attivo di cui dire l'ATP.
    if (delivery === 'noi') {
      const texts = vehicleTexts(s, id);
      assert.equal(texts.some(t => t.startsWith('Manca il mezzo')), !expected && active.length !== 1, where);
    }
  }
});
