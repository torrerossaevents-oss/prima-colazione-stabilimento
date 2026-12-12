/**
 * Collaudo giro 2, punto 1: lo stato scritto da questo ramo si legge ancora con il codice di main (regola per tornare
 * indietro di STATO.md). Il codice di main si prende con `git archive origin/main lib`; senza origin/main (copia senza
 * storia, per esempio in CI) la prova si salta. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

/** Uno stato del ramo con carichi veri: mezzo, partenza con il carico, consegna non riuscita (quarantena), voci TeamSystem. */
function branchState(extraAreas: string[]): State {
  let s = base();
  const p = s.products[0].id;
  extraAreas.forEach((area, i) => { s = act(s, { type: 'lot.receive', lot: { productId: p, code: `26129${i}`, expiry: `2027-12-2${i}`, area, quantity: 5 } }); });
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '140');
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 1, vehicleId: vehicleId(s, 'Furgone PROVA 1'), time: '05:40' } });
  s = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)', epalBack: true });
  return s;
}

test('stato del ramo letto da main: una sola area più la quarantena dei resi', { skip }, async () => {
  const main = await import(pathToFileURL(lib!.domain).href) as MainDomain;
  assert.doesNotThrow(() => readsWith(main, branchState([])));
});

test('stato del ramo letto da main: tre aree più la quarantena dei resi (serve la piccola PR su main)', { skip }, async t => {
  const source = readFileSync(lib!.domain, 'utf8');
  // Finché main non esclude «Resi – quarantena» dal limite delle tre aree la prova è «da fare»: la PR va pubblicata prima.
  if (!source.includes('Resi – quarantena')) t.todo('main conta ancora la quarantena fra le tre aree: pubblicare prima la PR di main (STATO.md, regola per tornare indietro)');
  const main = await import(pathToFileURL(lib!.domain).href) as MainDomain;
  assert.doesNotThrow(() => readsWith(main, branchState(['Cella 2 PROVA', 'Banchina PROVA'])));
});

test.after(() => { if (lib) rmSync(lib.dir, { recursive: true, force: true }); });
