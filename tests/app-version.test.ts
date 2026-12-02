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

test('una pagina di un’altra versione non salva: il server rifiuta l’invio senza registrare niente', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  try {
    const route = await loadRoute<Route>('app/api/workspace/route.ts');
    const product = (code: string) => ({ type: 'product.add', product: { code, name: 'Articolo PROVA ' + code, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    const post = (body: Record<string, unknown>) => route.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify(body) }));
    const old = await post({ action: product('W01'), expectedVersion: 0, requestId: 'old-page', appVersion: 'versione-vecchia' });
    assert.equal(old.status, 409);
    const body = await old.json() as { code?: string; error?: string; appVersion?: string; state?: unknown };
    assert.deepEqual([body.code, body.error, body.appVersion, body.state], ['page-outdated', PAGE_OUTDATED_TEXT, APP_VERSION, undefined]);
    const read = await (await route.GET(new Request(origin + '/api/workspace', { headers: owner }))).json() as { version: number; state: { products: unknown[] } };
    assert.deepEqual([read.version, read.state.products.length], [0, 0], 'niente salvato');
    assert.equal(Number((await t.raw('SELECT count(*) AS n FROM workspace_requests'))[0].n), 0, 'nessuna ricevuta: dopo la ricarica la stessa operazione si può mandare');
    // Stessa versione, versione vuota o assente (pagine di prima del controllo): si salva.
    assert.equal((await post({ action: product('W01'), expectedVersion: 0, requestId: 'old-page', appVersion: APP_VERSION })).status, 200);
    assert.equal((await post({ action: product('W02'), expectedVersion: 1, requestId: 'empty-version', appVersion: '' })).status, 200);
    assert.equal((await post({ action: product('W03'), expectedVersion: 2, requestId: 'no-version' })).status, 200);
  } finally { await t.close(); }
});
