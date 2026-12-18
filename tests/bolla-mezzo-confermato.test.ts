/**
 * Mezzo della bozza per TeamSystem: stessa regola delle mancanze (revisione del reparto del 17/12/2026, PR #86, bassa
 * collegata al difetto 3). Prima il mezzo della partenza registrata, poi quello delle pedane confermate dal magazziniere
 * (ultima versione della conferma del carico), poi la regola unica (orderVehicle: piano attivo, altrimenti l'unico mezzo
 * attivo con l'ATP valido). Prima la bozza saltava le pedane confermate e poteva scrivere un mezzo diverso da quello
 * controllato dalle mancanze.
 *
 * Tabella entrata → uscita (mezzo nella bozza):
 * | piano | pedane confermate | mezzi                     | bozza      | cambia? |
 * | -     | mezzo 2           | 1 valido, 2 valido        | Furgone 2  | sì (prima: nessuno, due mezzi validi) |
 * | 1     | mezzo 2           | 1 valido, 2 valido        | Furgone 2  | sì (prima: Furgone 1) |
 * | 1     | nessuna conferma  | 1 valido, 2 valido        | Furgone 1  | no |
 * | -     | nessuna conferma  | 1 valido, 2 ATP scaduto   | Furgone 1  | no |
 * | -     | conferma senza mezzo | 1 valido               | Furgone 1  | no |
 * Quando si chiede il mezzo non cambia: qui si cambia solo da dove la bozza lo legge.
 * Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State, Vehicle } from '../lib/domain.ts';
import { bollaDrafts } from '../lib/bolla.ts';
import { tsMancanze } from '../lib/ts-mancanze.ts';
import { base, lastOrder, newOrder, NOW, TODAY } from './helpers/carichi-prova.ts';

const v = (id: string, atpExpiry: string): Vehicle => ({ id, name: `Furgone PROVA ${id}`, plate: `PR${id}000`, slots: 8, active: true, atpExpiry }) as Vehicle;

function caso(vehicles: Vehicle[], plan: string | undefined, confirmed: string | null | undefined): { s: State; id: string } {
  let s = newOrder(base(), '8101', [['261204', 2]]); const id = lastOrder(s);
  s = structuredClone(s); s.vehicles = vehicles;
  const o = s.orders.find(x => x.id === id)!;
  if (plan) o.plan = { day: TODAY, vehicleId: plan, at: NOW };
  if (confirmed !== undefined) {
    o.status = 'prepared';
    o.prepared = { n: 1, at: NOW, lines: o.lines.map(l => ({ lotId: l.lotId, quantity: l.quantity })), loads: [{ v: 1, at: NOW, pallets: [], ...(confirmed ? { vehicleId: confirmed } : {}) }] } as unknown as typeof o.prepared;
  }
  return { s, id };
}
const bozza = (c: { s: State; id: string }) => bollaDrafts(c.s, [c.id], TODAY)[0].vehicleName;
const mancanzaMezzo = (c: { s: State; id: string }) => tsMancanze(c.s, [c.id], TODAY).filter(m => /mezzo|ATP/.test(m.testo)).map(m => m.testo);

test('pedane confermate su un mezzo: la bozza ha quel mezzo, anche se il piano ne dice un altro', () => {
  assert.equal(bozza(caso([v('1', '2027-06'), v('2', '2027-06')], undefined, '2')), 'Furgone PROVA 2');
  assert.equal(bozza(caso([v('1', '2027-06'), v('2', '2027-06')], '1', '2')), 'Furgone PROVA 2');
});

test('casi che non cambiano: senza mezzo confermato vale la regola unica', () => {
  assert.equal(bozza(caso([v('1', '2027-06'), v('2', '2027-06')], '1', undefined)), 'Furgone PROVA 1');
  assert.equal(bozza(caso([v('1', '2027-06'), v('2', '2026-11')], undefined, undefined)), 'Furgone PROVA 1');
  assert.equal(bozza(caso([v('1', '2027-06')], undefined, null)), 'Furgone PROVA 1');
});

test('bozza e mancanze guardano lo stesso mezzo: con le pedane confermate sul mezzo scaduto lo dicono tutte e due', () => {
  const c = caso([v('1', '2027-06'), v('2', '2026-11')], '1', '2');
  assert.equal(bozza(c), 'Furgone PROVA 2');
  assert.deepEqual(mancanzaMezzo(c), ['Manca l’ATP valido del mezzo Furgone PROVA 2: scaduto il 30/11/2026, così non parte']);
});
