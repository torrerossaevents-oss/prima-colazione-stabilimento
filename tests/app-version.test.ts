/** Controllo della versione: una pagina aperta prima di una pubblicazione lo scopre e non salva più (lib/app-version.ts). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_VERSION, pageOutdated, PAGE_OUTDATED_TEXT } from '../lib/app-version.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
const origin = 'https://stabilimento.example';
const owner = { 'origin': origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };

test('pagina e server con versioni diverse: pagina non aggiornata; stessa versione o versione assente: niente avviso', () => {
  assert.equal(pageOutdated('abc123def456', 'abc123def456'), false);
  assert.equal(pageOutdated('abc123def456', '000000000000'), true, 'pubblicata una versione nuova');
  assert.equal(pageOutdated(undefined, 'abc123def456'), false, 'risposta senza versione (server di prima): nessun blocco');
  assert.equal(pageOutdated('', 'abc123def456'), false);
  assert.equal(pageOutdated(42, 'abc123def456'), false);
  // Senza compilazione (test, node) la versione è «sviluppo» e si confronta come le altre.
  assert.equal(APP_VERSION, 'sviluppo');
  assert.equal(pageOutdated(APP_VERSION), false);
  assert.equal(pageOutdated('abc123def456'), true);
  assert.match(PAGE_OUTDATED_TEXT, /Ricarica la pagina \(F5\)/);
});

test('/api/workspace manda la versione nella lettura, nel salvataggio e negli errori', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  try {
    const route = await loadRoute<Route>('app/api/workspace/route.ts');
    const read = await (await route.GET(new Request(origin + '/api/workspace', { headers: owner }))).json() as { appVersion?: string };
    assert.equal(read.appVersion, APP_VERSION);
    const post = (action: unknown, expectedVersion: number, requestId: string) => route.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify({ action, expectedVersion, requestId }) }));
    const ok = await post({ type: 'product.add', product: { code: 'V01', name: 'Articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, 0, 'version-ok');
    assert.equal(ok.status, 200); assert.equal((await ok.json() as { appVersion?: string }).appVersion, APP_VERSION);
    const refused = await post({ type: 'product.add', product: { code: 'V01', name: 'Doppio PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, 1, 'version-refused');
    assert.equal(refused.status, 422);
    assert.equal((await refused.json() as { appVersion?: string }).appVersion, APP_VERSION);
    const stale = await post({ type: 'product.add', product: { code: 'V02', name: 'Altro PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, 0, 'version-stale');
    assert.equal(stale.status, 409); assert.equal((await stale.json() as { appVersion?: string }).appVersion, APP_VERSION);
  } finally { await t.close(); }
});
