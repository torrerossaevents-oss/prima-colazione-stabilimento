/**
 * G2-2: /api/workspace/live porta anche la versione dell'archivio (una riga senza payload, lib/server/version.ts) e la
 * versione del programma, così la pagina Linea rilegge tutto solo quando l'archivio cambia e una pagina vecchia se ne
 * accorge alla prima lettura. request() con il segnale di chi chiama (una lettura alla volta) e jsonWithin() (anche il
 * corpo entro il tempo massimo). Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Action } from '../lib/domain.ts';
import { APP_VERSION } from '../lib/app-version.ts';
import { readVersionRow } from '../lib/server/version.ts';
import { jsonWithin, request, TimeoutError } from '../lib/client-api.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
type LiveBody = { serverTime: string; live: null | Record<string, unknown>; version: number | null; appVersion: string; error?: string };
const origin = 'http://127.0.0.1';
const admin = { 'oai-authenticated-user-id': 'admin-prova', 'content-type': 'application/json' };
const lab = { 'oai-authenticated-user-id': 'lab-prova' };

test('/api/workspace/live: version come la GET, +1 a ogni salvataggio, invariata con i heartbeat (anche non salvati)', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  Object.assign((globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!, { ADMIN_EMAILS: 'admin-prova', LAB_EMAILS: 'lab-prova' });
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  const live = await loadRoute<Route>('app/api/workspace/live/route.ts');
  let version = 0;
  const post = async (action: Action) => { const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: { ...admin, origin }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) })); const body = await res.json() as { version: number; error?: string; state: { sessions: { id: string }[] } }; assert.equal(res.status, 200, body.error); version = body.version; return body; };
  const read = async (headers: Record<string, string>) => { const res = await live.GET(new Request(origin + '/api/workspace/live', { headers })); return { status: res.status, body: await res.json() as LiveBody }; };
  const full = async () => (await (await workspace.GET(new Request(origin + '/api/workspace', { headers: admin }))).json()) as { version: number };
  try {
    const denied = await read({});
    assert.equal(denied.status, 401, 'senza accesso: 401 come oggi');
    assert.equal(denied.body.error, 'Accedi per consultare lo stabilimento.');
    assert.equal(denied.body.version, undefined, 'il 401 non dice la versione');
    // Archivio mai salvato: nessuna riga, version null.
    const empty = await read(lab);
    assert.equal(empty.status, 200);
    assert.equal(empty.body.version, null, 'senza la riga: null');
    assert.equal(empty.body.appVersion, APP_VERSION);
    assert.equal(empty.body.live, null);
    assert.ok(Number.isFinite(Date.parse(empty.body.serverTime)));
    assert.equal(await readVersionRow(t.db), null);
    // Primo salvataggio: la versione di /live è quella della GET completa, e sale di 1 a ogni salvataggio.
    await post({ type: 'product.add', product: { code: 'P1', name: 'Articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    const first = (await read(lab)).body.version;
    assert.equal(first, (await full()).version);
    assert.equal(first, version);
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...admin, origin }, body: '{"op":"create","name":"PC prova"}' }))).json() as { token: string };
    const started = await post({ type: 'production.start', ident: 'P1', code: 'P1', operator: 'Operatore prova', counting: 'device' });
    assert.equal((await read(admin)).body.version, first! + 1, '+1 dopo un salvataggio');
    assert.equal((await read(admin)).body.version, (await full()).version);
    // Heartbeat del ponte: version invariata, anche per un heartbeat non salvato (stored:false, meno di 5 s dopo).
    const beat = async (cartons: number) => (await (await production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' }, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.4.6', queueLength: 0, plc: { reachable: true, lastReadAt: new Date().toISOString() }, session: { id: started.state.sessions[0].id, cartons } }) }))).json()) as { status: { stored: boolean } };
    assert.equal((await beat(3)).status.stored, true);
    const afterBeat = await read(lab);
    assert.equal(afterBeat.body.version, first! + 1, 'heartbeat salvato: versione invariata');
    assert.equal(afterBeat.body.live?.cartons, 3, 'con i dati del ponte');
    assert.equal((await beat(4)).status.stored, false, 'secondo heartbeat entro 5 s: non salvato');
    assert.equal((await read(lab)).body.version, first! + 1, 'stored:false: versione invariata');
    const row = await readVersionRow(t.db);
    assert.equal(row?.version, first! + 1);
    assert.ok(row && typeof row.updatedAt === 'string' && typeof row.lastRequestId === 'string', 'riga della versione con updatedAt e lastRequestId, senza payload');
    assert.deepEqual(Object.keys(row!).sort(), ['lastRequestId', 'updatedAt', 'version']);
    // La lettura della versione non legge il payload.
    const queries: string[] = [];
    const counted = { prepare: (q: string) => { queries.push(q); return t.db.prepare(q); }, batch: (s: D1PreparedStatement[]) => t.db.batch(s) } as unknown as D1Database;
    await readVersionRow(counted);
    assert.equal(queries.length, 1);
    assert.match(queries[0], /^SELECT version, updated_at, last_request_id FROM workspaces WHERE id = \?$/);
    // Lettura della versione che dà errore: version null, risposta 200 con i dati del ponte.
    const broken = { prepare: (q: string) => q.startsWith('SELECT version, updated_at, last_request_id FROM workspaces') ? { bind: () => ({ first: async () => { throw new Error('D1 non disponibile (prova)'); } }) } : t.db.prepare(q), batch: (s: D1PreparedStatement[]) => t.db.batch(s) } as unknown as D1Database;
    setEnv(broken); Object.assign((globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!, { ADMIN_EMAILS: 'admin-prova', LAB_EMAILS: 'lab-prova' });
    const failed = await read(lab);
    assert.equal(failed.status, 200);
    assert.equal(failed.body.version, null, 'errore nella lettura della versione: null');
    assert.equal(failed.body.live?.cartons, 3, 'i dati del ponte ci sono');
    assert.equal(failed.body.appVersion, APP_VERSION);
  } finally { await t.close(); }
});

test('request(): senza signal come prima (testo del tempo scaduto); con un abort esterno l’AbortError di fetch', async () => {
  const realFetch = globalThis.fetch;
  try {
    // Senza signal: la richiesta parte con no-store e il segnale interno; alla scadenza TimeoutError con il testo di oggi.
    // fetch finto che risponde solo all'abort, come fetch: subito se il segnale è già fermato.
    let seen: RequestInit | undefined;
    const never = (init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const fail = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
      if (init?.signal?.aborted) fail(); else init?.signal?.addEventListener('abort', fail);
    });
    globalThis.fetch = ((_url: string, init?: RequestInit) => { seen = init; return never(init); }) as typeof fetch;
    await assert.rejects(request('/api/workspace/live', {}, 50), (e: unknown) => e instanceof TimeoutError && e.message === 'Nessuna risposta dal server entro 0 secondi.');
    assert.equal(seen?.cache, 'no-store');
    await assert.rejects(request('/x', {}, 1_000), (e: unknown) => e instanceof TimeoutError && e.message === 'Nessuna risposta dal server entro 1 secondi.');
    // Risposta in tempo: la stessa risposta.
    globalThis.fetch = (async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
    assert.deepEqual(await (await request('/x')).json(), { ok: true });
    // Errore di rete: l'errore di fetch, come prima.
    globalThis.fetch = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
    await assert.rejects(request('/x'), (e: unknown) => e instanceof TypeError && !(e instanceof TimeoutError));
    // Abort esterno: ferma anche il controllo interno e arriva l'AbortError, non TimeoutError; il listener si toglie.
    globalThis.fetch = ((_url: string, init?: RequestInit) => never(init)) as typeof fetch;
    const outer = new AbortController();
    let listeners = 0;
    const add = outer.signal.addEventListener.bind(outer.signal), remove = outer.signal.removeEventListener.bind(outer.signal);
    outer.signal.addEventListener = ((...a: Parameters<typeof add>) => { listeners++; return add(...a); }) as typeof add;
    outer.signal.removeEventListener = ((...a: Parameters<typeof remove>) => { listeners--; return remove(...a); }) as typeof remove;
    const pending = request('/x', { signal: outer.signal }, 5_000);
    outer.abort();
    await assert.rejects(pending, (e: unknown) => e instanceof DOMException && e.name === 'AbortError' && !(e instanceof TimeoutError));
    assert.equal(listeners, 0, 'fermata prima della risposta: listener tolto');
    // Segnale già fermato prima della chiamata: AbortError subito.
    const done = new AbortController(); done.abort();
    await assert.rejects(request('/x', { signal: done.signal }, 5_000), (e: unknown) => e instanceof DOMException && e.name === 'AbortError');
    // Con un segnale che non si ferma: la scadenza resta TimeoutError e il listener si toglie lo stesso.
    const idle = new AbortController();
    await assert.rejects(request('/x', { signal: idle.signal }, 30), (e: unknown) => e instanceof TimeoutError);
    // Dopo la risposta il segnale di chi chiama resta collegato: l'abort ferma la richiesta e chiude il corpo ancora in
    // arrivo (corpo fermo a metà). Il tempo massimo vale solo fino alla risposta.
    let sent: AbortSignal | undefined;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      sent = init?.signal ?? undefined;
      return new Response(new ReadableStream({ start(c) {
        c.enqueue(new TextEncoder().encode('{"serverTime":'));
        init?.signal?.addEventListener('abort', () => c.error(new DOMException('The operation was aborted.', 'AbortError')));
      } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const reading = new AbortController();
    const res = await request('/x', { signal: reading.signal }, 30);
    await new Promise(ok => setTimeout(ok, 80));
    assert.equal(sent?.aborted, false, 'risposta arrivata: il tempo massimo non chiude il corpo');
    const body = res.text();
    reading.abort();
    assert.equal(sent?.aborted, true, 'abort dopo la risposta: richiesta fermata');
    await assert.rejects(body, (e: unknown) => e instanceof DOMException && e.name === 'AbortError', 'corpo fermo a metà chiuso');
  } finally { globalThis.fetch = realFetch; }
});

test('jsonWithin(): il corpo entro il tempo che resta; un corpo fermo a metà dà TimeoutError con il testo di request()', { timeout: 10_000 }, async () => {
  const json = (text: string) => new Response(text, { status: 200, headers: { 'content-type': 'application/json' } });
  assert.deepEqual(await jsonWithin(json('{"serverTime":"2026-12-12T08:00:00.000Z"}'), 1_000, 8_000), { serverTime: '2026-12-12T08:00:00.000Z' });
  assert.equal(await jsonWithin(json('<!doctype html><title>Accesso</title>'), 1_000, 8_000), null, 'non JSON: null');
  assert.equal(await jsonWithin(new Response(null, { status: 500 }), 1_000, 8_000), null, 'senza corpo: null');
  // Corpo che comincia e non finisce mai (connessione ferma a metà): si ferma al tempo che resta, non dopo.
  const stuck = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"serverTime":')); } }), { status: 200, headers: { 'content-type': 'application/json' } });
  const from = performance.now();
  await assert.rejects(jsonWithin(stuck(), 50, 8_000), (e: unknown) => e instanceof TimeoutError && e.message === 'Nessuna risposta dal server entro 8 secondi.');
  const took = performance.now() - from;
  assert.ok(took >= 40 && took < 2_000, `fermata dopo ${Math.round(took)} ms (50 ms che restavano)`);
  // Tempo già finito: TimeoutError subito, con lo stesso testo.
  await assert.rejects(jsonWithin(stuck(), -100, 8_000), (e: unknown) => e instanceof TimeoutError && e.message === 'Nessuna risposta dal server entro 8 secondi.');
});
