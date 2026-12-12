/**
 * Collaudo giro 2, punto 1, e giro 3: lo stato scritto da questo ramo si legge ancora con il codice di main (regola per
 * tornare indietro di STATO.md). Il codice di main si prende con `git archive origin/main lib`; senza origin/main (copia senza
 * storia, per esempio in CI) la prova si salta. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { State } from '../lib/domain.ts';
import { act, base, dispatch, emitted, lastOrder, newOrder, vehicleId } from './helpers/carichi-prova.ts';

type MainDomain = { validateState: (s: State) => void; upgradeState?: (s: State) => State };

function mainLib(): { dir: string; domain: string } | undefined {
  try { execFileSync('git', ['rev-parse', '--verify', '--quiet', 'origin/main'], { stdio: 'ignore' }); } catch { return undefined; }
  const tar = execFileSync('git', ['archive', '--format=tar', 'origin/main', 'lib'], { maxBuffer: 64 * 1024 * 1024 });
  const dir = mkdtempSync(join(tmpdir(), 'main-lib-'));
  const out = spawnSync('tar', ['-x', '-C', dir], { input: tar });
  if (out.status !== 0) { rmSync(dir, { recursive: true, force: true }); return undefined; }
  return { dir, domain: join(dir, 'lib', 'domain.ts') };
}
const lib = mainLib();
const skip = lib ? false : 'origin/main non disponibile in questa copia';
const readsWith = (main: MainDomain, s: State) => { const copy = structuredClone(s); main.validateState(main.upgradeState ? main.upgradeState(copy) : copy); };

/**
 * Uno stato del ramo con carichi veri: mezzo, partenza con il carico, consegna non riuscita, reso con un DDT, voci
 * «Da correggere in TeamSystem» e, se date, altre aree (fino a 3 in tutto). Dal giro 3 i resi sono record di lotto
 * con returnRef nelle aree che ci sono: nessuna quarta area.
 */
function branchState(extraAreas: string[]): State {
  let s = base();
  const p = s.products[0].id;
  extraAreas.forEach((area, i) => { s = act(s, { type: 'lot.receive', lot: { productId: p, code: `26129${i}`, expiry: `2027-12-2${i}`, area, quantity: 5 } }); });
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '140');
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 1, vehicleId: vehicleId(s, 'Furgone PROVA 1'), time: '05:40' } });
  s = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)', epalBack: true });
  s = newOrder(s, '8102', [['261205', 10]]); const b = lastOrder(s);
  s = emitted(s, [b], '141');
  s = dispatch(s, b, { load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1'), time: '05:50' } });
  s = act(s, { type: 'lot.return', lot: { productId: p, code: '261205', expiry: '2027-12-05', area: extraAreas.at(-1) ?? '', quantity: 4 }, reason: 'Cartoni schiacciati (prova)', reference: 'DDT 141' });
  return s;
}

test('stato del ramo letto da main: una sola area, resi in quarantena e consegna non riuscita', { skip }, async () => {
  const main = await import(pathToFileURL(lib!.domain).href) as MainDomain;
  const s = branchState([]);
  assert.equal(s.lots.filter(l => l.returnRef).length, 2);
  assert.deepEqual(s.tsFixes?.map(f => f.kind), ['non-riuscita', 'reso']);
  assert.doesNotThrow(() => readsWith(main, s));
});

test('stato del ramo letto da main: tre aree, resi in quarantena, consegne non riuscite e voci «Da correggere»', { skip }, async () => {
  const main = await import(pathToFileURL(lib!.domain).href) as MainDomain;
  const s = branchState(['Cella 2 PROVA', 'Banchina PROVA']);
  assert.equal(s.areas?.length, 3);
  assert.deepEqual(s.lots.filter(l => l.returnRef).map(l => l.area), ['Cella PROVA', 'Banchina PROVA']);
  assert.ok(s.orders.some(o => o.documents.some(d => d.failed)));
  assert.equal(s.tsFixes?.length, 2);
  assert.doesNotThrow(() => readsWith(main, s));
});

test.after(() => { if (lib) rmSync(lib.dir, { recursive: true, force: true }); });
