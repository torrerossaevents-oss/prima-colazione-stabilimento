/**
 * End-to-end on one machine: the real bridge modules (SQLite queue + transmitter)
 * talk over HTTP to the real gestionale routes backed by a test database.
 * Simulated plant only: this does not certify the LOGO! or the line.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Action, State } from '../lib/domain.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';
import { BridgeStore } from '../bridge/core/store.mjs';
import { Transmitter, requestJson } from '../bridge/core/transmitter.mjs';
import { BRIDGE_VERSION } from '../bridge/core/service.mjs';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
const owner = { 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };

test('bridge transmitter ↔ /api/devices/production: close once, lost response deduplicated, heartbeat, revoked token pauses', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    const request = new Request('http://127.0.0.1' + req.url, { method: req.method, headers: req.headers as Record<string, string>, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) });
    const response = req.url === '/api/devices/production' ? await (req.method === 'GET' ? production.GET : production.POST)(request) : new Response('not found', { status: 404 });
    res.writeHead(response.status, { 'content-type': 'application/json' }); res.end(await response.text());
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;
  const dir = await mkdtemp(join(tmpdir(), 'ponte e2e '));
  let version = 0;
  const post = async (action: Action) => { const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: { ...owner, origin }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) })); const body = await res.json() as { state: State; version: number; error?: string }; assert.equal(res.status, 200, body.error); version = body.version; return body.state; };
  const store = new BridgeStore(join(dir, 'ponte.sqlite'), { mode: 'simulazione', line: 'linea-1' });
  try {
    await post({ type: 'product.add', product: { code: '00123', name: 'Articolo fittizio', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    await post({ type: 'settings.update', settings: { productionArea: 'Cella' } });
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...owner, origin }, body: '{"op":"create","name":"PC prova"}' }))).json() as { token: string; device: { id: string } };
    const state = await post({ type: 'production.start', ident: 'P1', code: '00123', operator: 'Operatore prova', lotCode: '261101', expiry: '2099-12-31', counting: 'device' });
    const tx = new Transmitter({ store, baseUrl: origin, token: created.token, timeoutMs: 5000, retry: { baseMs: 10, maxMs: 50 } });
    const active = await tx.getActiveSession();
    assert.equal(active.ok, true); assert.equal(active.activeSession.id, state.sessions[0].id);

    store.followSession(active.activeSession, { baseline: 5000, at: new Date().toISOString(), counterState: { value: 5000 } });
    const { event } = store.closeSession({ sessionId: active.activeSession.id, closeRequestId: 'linea-1-1-5000', requestValue: 1, counterStart: 5000, counterEnd: 5200, cartons: 200, closedAt: new Date().toISOString(), anomalies: [], modulo: 4294967296, newCounterState: { value: 5200 } });
    const summary = await tx.flush();
    assert.equal(summary.confirmed, 1);
    // The response is lost after commit: the same event is sent again with the same id.
    const again = await requestJson({ url: origin + '/api/devices/production', method: 'POST', token: created.token, body: event, timeoutMs: 5000 });
    assert.equal(again.status, 200); assert.equal(again.json.duplicate, true);
    const read = await (await workspace.GET(new Request(origin + '/api/workspace', { headers: owner }))).json() as { state: State };
    assert.equal(read.state.sessions[0].cartons, 200); assert.equal(read.state.sessions[0].status, 'closed'); assert.equal(read.state.lots.length, 1, 'one automatic load at the close'); assert.equal(read.state.lots[0].quantity, 200, 'loaded once despite the retried delivery');

    store.setHeartbeat({ eventId: 'hb_' + Date.now(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.0.0', plc: { reachable: true, lastReadAt: new Date().toISOString() }, queueLength: 0, session: null }, new Date().toISOString());
    assert.equal(await tx.sendHeartbeat(), true);
    assert.equal(Number((await t.raw('SELECT count(*) AS n FROM device_status'))[0].n), 1);
    assert.equal(Number((await t.raw("SELECT count(*) AS n FROM workspace_requests WHERE id LIKE 'd%'"))[0].n), 1, 'heartbeats create no receipts');

    await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...owner, origin }, body: JSON.stringify({ op: 'revoke', id: created.device.id }) }));
    const after = await tx.getActiveSession();
    assert.equal(after.ok, false); assert.equal(after.reason, 'auth');
  } finally {
    store.close(); server.close(); await t.close(); await rm(dir, { recursive: true, force: true });
  }
});

test('G1-1: il ponte 1.4.6 contro un archivio che non risponde per 5 minuti (503): nessun «token rifiutato», niente perso né «da verificare», ripresa da sola', async () => {
  const t = await sqliteDb();
  // Solo la lettura del dispositivo fallisce (errore D1 durante il controllo del token); il resto usa il database di prova.
  let down = false;
  const flaky = {
    prepare: (query: string) => down && /FROM devices WHERE token_hash/.test(query) ? { bind: () => ({ first: () => Promise.reject(new Error('D1_ERROR: injected failure')) }) } : t.db.prepare(query),
    batch: (statements: D1PreparedStatement[]) => t.db.batch(statements),
  } as unknown as D1Database;
  setEnv(flaky);
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    const request = new Request('http://127.0.0.1' + req.url, { method: req.method, headers: req.headers as Record<string, string>, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) });
    const response = req.url === '/api/devices/production' ? await (req.method === 'GET' ? production.GET : production.POST)(request) : new Response('not found', { status: 404 });
    res.writeHead(response.status, { 'content-type': 'application/json' }); res.end(await response.text());
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const dir = await mkdtemp(join(tmpdir(), 'ponte 503 '));
  let version = 0;
  const post = async (action: Action) => { const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: { ...owner, origin }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) })); const body = await res.json() as { state: State; version: number; error?: string }; assert.equal(res.status, 200, body.error); version = body.version; return body.state; };
  const read = async () => (await (await workspace.GET(new Request(origin + '/api/workspace', { headers: owner }))).json() as { state: State }).state;
  const store = new BridgeStore(join(dir, 'ponte.sqlite'), { mode: 'simulazione', line: 'linea-1' });
  const quiet = console.error; console.error = () => {};
  try {
    await post({ type: 'product.add', product: { code: '00123', name: 'Articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    await post({ type: 'settings.update', settings: { productionArea: 'Cella' } });
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...owner, origin }, body: '{"op":"create","name":"PC prova"}' }))).json() as { token: string };
    await post({ type: 'production.start', ident: 'P1', code: '00123', operator: 'Operatore prova', lotCode: '261101', expiry: '2099-12-31', counting: 'device' });
    // Orologio finto del ponte; i tempi sono quelli predefiniti del ponte 1.4.6 (config.mjs): GET ogni 10 s, heartbeat ogni 30 s, attesa da 5 s a 5 min.
    const syncMs = 10_000, heartbeatMs = 30_000, retry = { baseMs: 5_000, maxMs: 300_000 };
    let clock = Date.now();
    const statuses: number[] = [];
    const fetchImpl: typeof fetch = async (input, init) => { const res = await fetch(input, init); statuses.push(res.status); return res; };
    const tx = new Transmitter({ store, baseUrl: origin, token: created.token, timeoutMs: 5000, retry, now: () => clock, fetchImpl });
    const active = await tx.getActiveSession();
    assert.equal(active.ok, true);
    store.followSession(active.activeSession, { baseline: 5000, at: new Date(clock).toISOString(), counterState: { value: 5000 } });
    let hb = 0;
    // Un passo di un secondo del ciclo del ponte: GET ogni syncMs, heartbeat ogni heartbeatMs, coda a ogni passo.
    const step = async (second: number) => {
      clock += 1000;
      const sync = second % (syncMs / 1000) === 0 ? await tx.getActiveSession() : null;
      if (second % (heartbeatMs / 1000) === 0) {
        store.setHeartbeat({ eventId: 'hb_' + String(++hb).padStart(7, '0'), type: 'heartbeat', at: new Date(clock).toISOString(), bridgeVersion: '1.4.6', plc: { reachable: true, lastReadAt: new Date(clock).toISOString() }, queueLength: store.counts()['in-coda'], session: null }, new Date(clock).toISOString());
        await tx.sendHeartbeat();
      }
      await tx.flush();
      return sync;
    };

    // L'archivio non risponde per 5 minuti, mentre in coda c'è una chiusura da 200 cartoni.
    down = true; statuses.length = 0;
    store.closeSession({ sessionId: active.activeSession.id, closeRequestId: 'linea-1-1-5200', requestValue: 1, counterStart: 5000, counterEnd: 5200, cartons: 200, closedAt: new Date(clock).toISOString(), anomalies: [], modulo: 4294967296, newCounterState: { value: 5200 } });
    for (let second = 1; second <= 300; second++) {
      const sync = await step(second);
      if (sync) { assert.equal(sync.ok, false); assert.equal(sync.reason, 'risposta'); assert.equal(sync.status, 503); }
      assert.equal(tx.authPaused, false, `nessun «token rifiutato» al secondo ${second}`);
    }
    assert.equal(statuses.includes(401), false, 'nessun 401 durante il guasto');
    assert.ok(statuses.length > 0 && statuses.every(s => s === 503), 'durante il guasto il ponte riceve solo 503');
    assert.deepEqual(store.counts(), { 'in-coda': 1, confermato: 0, 'da-verificare': 0 }, 'la chiusura resta in coda: né persa né «da verificare»');
    assert.ok(store.events()[0].attempts >= 3, 'il ponte ha ritentato da solo');
    assert.equal((await read()).sessions[0].status, 'active', 'niente registrato mentre il token non si può controllare');

    // L'archivio torna: il ponte riprende da solo, senza riavvio, entro l'attesa massima (5 minuti).
    down = false;
    let syncBackAt: number | null = null, confirmedAt: number | null = null;
    for (let second = 301; second <= 300 + retry.maxMs / 1000 + 10 && confirmedAt === null; second++) {
      const sync = await step(second);
      if (sync?.ok && syncBackAt === null) syncBackAt = second;
      if (store.counts().confermato === 1) confirmedAt = second;
    }
    assert.ok(syncBackAt !== null && syncBackAt - 300 <= syncMs / 1000, 'la lettura della lavorazione riprende al ciclo successivo');
    assert.ok(confirmedAt !== null, 'la chiusura viene confermata senza riavviare il ponte');
    assert.equal(tx.authPaused, false);
    assert.deepEqual(store.counts(), { 'in-coda': 0, confermato: 1, 'da-verificare': 0 });
    const state = await read();
    assert.equal(state.sessions[0].status, 'closed'); assert.equal(state.sessions[0].cartons, 200);
    assert.equal(state.lots.length, 1); assert.equal(state.lots[0].quantity, 200, 'caricati una sola volta');
  } finally {
    console.error = quiet; store.close(); server.close(); await t.close(); await rm(dir, { recursive: true, force: true });
  }
});

test('etichette di punta a punta: catalogo e stampa nel gestionale vero → GET del ponte → composizione e invio (finto)', async () => {
  const { LabelPrinter } = await import('../bridge/core/printer.mjs');
  const { createHash } = await import('node:crypto');
  const { writeFile, readFile } = await import('node:fs/promises');
  const t = await sqliteDb(); setEnv(t.db);
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  const server = createServer(async (req, res) => {
    const request = new Request('http://127.0.0.1' + req.url, { method: req.method, headers: req.headers as Record<string, string> });
    const response = req.url === '/api/devices/production' ? await production.GET(request) : new Response('not found', { status: 404 });
    res.writeHead(response.status, { 'content-type': 'application/json' }); res.end(await response.text());
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const dir = await mkdtemp(join(tmpdir(), 'ponte etichette e2e '));
  const zpl = '﻿\x10CT~~CD,~CC^~CT~\r\n^XA~TA000^MTD~SD21^JUS^XZ\r\n^XA\r\n^MMT\r\n^PW1181\r\n^LL945\r\n^LS0\r\n^FT1100,900^A0I,60,60^FH\\^CI28^FDCORNETTO PROVA -18°C^FS^CI27\r\n^SLS,5^SO2,0,0,1,0,0,0\r\n^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27\r\n^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27\r\n^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27\r\n^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27\r\n^PQ1,0,1,Y^XZ\r\n';
  await writeFile(join(dir, 'PROVA__CORNETTO.zpl'), zpl, 'utf8');
  const sha = createHash('sha256').update(Buffer.from(zpl, 'utf8')).digest('hex');
  let version = 0;
  const post = async (action: Action) => { const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: { ...owner, origin }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) })); const body = await res.json() as { state: State; version: number; error?: string }; assert.equal(res.status, 200, body.error); version = body.version; return body.state; };
  const store = new BridgeStore(join(dir, 'ponte.sqlite'), { mode: 'simulazione', line: 'linea-1' });
  try {
    await post({ type: 'product.add', product: { code: 'C1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    await post({ type: 'labels.import', labels: [{ id: 'prova-cornetto', folder: 'PROVA', name: 'CORNETTO.nlbl', codes: ['C1'], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: sha }] });
    await post({ type: 'settings.update', settings: { labelPrint: 'automatica' } });
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...owner, origin }, body: '{"op":"create","name":"PC prova"}' }))).json() as { token: string };
    const state = await post({ type: 'production.start', ident: '63/1', code: 'C1', operator: 'Operatore prova', counting: 'device' });
    const tx = new Transmitter({ store, baseUrl: origin, token: created.token, timeoutMs: 5000, retry: { baseMs: 10, maxMs: 50 } });
    const sent: string[] = [];
    const printer = new LabelPrinter({ config: { mode: 'automatica', templatesDir: dir, queue: 'TERMICO PROVA', statusEveryMs: 60_000, sendTimeoutMs: 5000 }, dataDir: dir, store, log: () => {}, sender: async ({ action, file }: { action: string; file?: string }) => { if (action === 'Invia') sent.push(await readFile(file!, 'utf8')); return { ok: true, message: action === 'Stato' ? 'PRONTA' : 'INVIATA' }; } });
    const offer = async () => { const a = await tx.getActiveSession(); assert.equal(a.ok, true); printer.offer(a.activeSession, a.serverTime); await new Promise(r => setTimeout(r, 50)); await printer.idle; };
    await offer();
    assert.equal(sent.length, 1);
    const lot = state.sessions[0].lotCode; const expiry = state.sessions[0].expiry.split('-').reverse().join('/');
    assert.ok(sent[0].startsWith('^XA') && !/\^JU|~SD|\^MTD|\^FC|\^SO|\^SL/.test(sent[0]));
    assert.ok(sent[0].includes(`^FD${lot}^FS`) && sent[0].includes(`^FD${expiry}^FS`) && sent[0].includes('^FD63/1^FS') && sent[0].includes('-18°C'));
    await offer();
    assert.equal(sent.length, 1, 'stesso invio: una sola stampa');
    await post({ type: 'production.ident', sessionId: state.sessions[0].id, ident: '72' });
    await offer();
    assert.equal(sent.length, 2); assert.ok(sent[1].includes('^FD72^FS'));
    await post({ type: 'settings.update', settings: { labelPrint: 'spenta' } });
    await post({ type: 'production.ident', sessionId: state.sessions[0].id, ident: '80' });
    await offer();
    assert.equal(sent.length, 2, 'stampa spenta nel gestionale: nessun invio');
  } finally { store.close(); server.close(); await rm(dir, { recursive: true, force: true }); await t.close(); }
});

test('G4-3: «Ultima etichetta» con il ponte nuovo e la chiave printer.lastLabelStop SPENTA = come il ponte 1.4.6: azione rifiutata senza la capability; labelStop letto ma nessun comando e nessun invio in più', async () => {
  const { LabelPrinter } = await import('../bridge/core/printer.mjs');
  const { createHash } = await import('node:crypto');
  const { writeFile, readFile } = await import('node:fs/promises');
  const t = await sqliteDb(); setEnv(t.db);
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    const request = new Request('http://127.0.0.1' + req.url, { method: req.method, headers: req.headers as Record<string, string>, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) });
    const response = req.url === '/api/devices/production' ? await (req.method === 'GET' ? production.GET : production.POST)(request) : new Response('not found', { status: 404 });
    res.writeHead(response.status, { 'content-type': 'application/json' }); res.end(await response.text());
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const dir = await mkdtemp(join(tmpdir(), 'ponte ultima etichetta '));
  const zpl = '﻿\x10CT~~CD,~CC^~CT~\r\n^XA~TA000^MTD~SD21^JUS^XZ\r\n^XA\r\n^MMT\r\n^PW1181\r\n^LL945\r\n^LS0\r\n^FT1100,900^A0I,60,60^FH\\^CI28^FDCORNETTO PROVA -18°C^FS^CI27\r\n^SLS,5^SO2,0,0,1,0,0,0\r\n^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27\r\n^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27\r\n^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27\r\n^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27\r\n^PQ1,0,1,Y^XZ\r\n';
  await writeFile(join(dir, 'PROVA__CORNETTO.zpl'), zpl, 'utf8');
  const sha = createHash('sha256').update(Buffer.from(zpl, 'utf8')).digest('hex');
  let version = 0;
  const send = async (action: Action) => { const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: { ...owner, origin }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) })); const body = await res.json() as { state: State; version: number; error?: string; code?: string }; if (res.status === 200) version = body.version; return { status: res.status, body }; };
  const post = async (action: Action) => { const r = await send(action); assert.equal(r.status, 200, r.body.error); return r.body.state; };
  const store = new BridgeStore(join(dir, 'ponte.sqlite'), { mode: 'simulazione', line: 'linea-1' });
  try {
    await post({ type: 'product.add', product: { code: 'C1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    await post({ type: 'labels.import', labels: [{ id: 'prova-cornetto', folder: 'PROVA', name: 'CORNETTO.nlbl', codes: ['C1'], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: sha }] });
    await post({ type: 'settings.update', settings: { productionArea: 'Cella', labelPrint: 'automatica', lastLabelButton: true } });
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...owner, origin }, body: '{"op":"create","name":"PC prova"}' }))).json() as { token: string };
    const a = (await post({ type: 'production.start', ident: '63/1', code: 'C1', operator: 'Operatore prova', counting: 'device' })).sessions[0];
    const tx = new Transmitter({ store, baseUrl: origin, token: created.token, timeoutMs: 5000, retry: { baseMs: 10, maxMs: 50 } });
    const sent: string[] = []; const actions: string[] = [];
    // Chiave non scritta nella configurazione (come sul PC del reparto): spenta.
    const printer = new LabelPrinter({ config: { mode: 'automatica', templatesDir: dir, queue: 'TERMICO PROVA', statusEveryMs: 60_000, sendTimeoutMs: 5000 }, dataDir: dir, store, log: () => {}, sender: async ({ action, file }: { action: string; file?: string }) => { actions.push(action); if (action === 'Invia') sent.push(await readFile(file!, 'utf8')); return { ok: true, message: action === 'Stato' ? 'PRONTA' : 'INVIATA' }; } });
    // Come #sync del servizio: labelStop passato nella stessa chiamata di offer.
    const offer = async () => { const r = await tx.getActiveSession(); assert.equal(r.ok, true); printer.offer(r.activeSession, r.serverTime, r.labelStop); await new Promise(res => setTimeout(res, 50)); await printer.idle; return r; };
    await offer();
    assert.equal(sent.length, 1, 'etichetta di avvio di A, come oggi');
    assert.equal(printer.haltCapable(), false, 'chiave spenta: nessuna capability');

    // Heartbeat del ponte con la chiave spenta: nessuna capability (come il 1.4.6), quindi il server rifiuta «Ultima etichetta».
    store.setHeartbeat({ eventId: 'hb_' + Date.now(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: BRIDGE_VERSION, plc: { reachable: true, lastReadAt: new Date().toISOString() }, queueLength: 0, session: { id: a.id, cartons: 10 }, printer: printer.status() }, new Date().toISOString());
    assert.equal(await tx.sendHeartbeat(), true);
    const refused = await send({ type: 'production.labelLast', sessionId: a.id, operator: 'Operatore prova' });
    assert.equal(refused.status, 409); assert.equal(refused.body.code, 'label-stop-unavailable');

    // Uno stop registrato con un heartbeat fatto a mano (capability labelStop), poi il ponte 1.4.6 vero rilegge.
    await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind('2000-01-01T00:00:00.000Z').run();
    const hb = await production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' }, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.4.6.4', plc: { reachable: true }, queueLength: 0, session: { id: a.id, cartons: 10 }, capabilities: ['labelStop'], printer: { mode: 'automatica', state: 'pronta', halt: null } }) }));
    assert.equal(hb.status, 200);
    await post({ type: 'production.labelLast', sessionId: a.id, operator: 'Operatore prova' });
    const raw = await requestJson({ url: origin + '/api/devices/production', method: 'GET', token: created.token, body: undefined, timeoutMs: 5000 });
    assert.equal(Object.keys(raw.json)[0], 'labelStop'); assert.equal(raw.json.labelStop.id, `${a.id}:u1`);
    assert.equal(raw.json.activeSession.label.job, null, 'nessun invio dovuto dopo lo stop');
    const read = await offer();
    assert.deepEqual(Object.keys(read).sort(), ['activeSession', 'labelStop', 'line', 'ok', 'serverTime'], 'il trasmettitore nuovo espone labelStop');
    assert.equal(read.labelStop?.id, `${a.id}:u1`); assert.equal('labelStop' in read.activeSession, false);
    assert.equal(sent.length, 1, 'nessun invio in più dopo lo stop');
    assert.equal(printer.status().halt, null, 'chiave spenta: printer.halt null');
    await post({ type: 'production.ident', sessionId: a.id, ident: '72' });
    await offer();
    assert.equal(sent.length, 1, 'IDENT. cambiato dopo lo stop: nessun invio');
    assert.equal(actions.filter(x => x !== 'Invia' && x !== 'Stato').length, 0, 'solo le azioni di sempre: nessun Comando');

    // Prodotto dopo: CHIUDI e avvio; il ponte 1.4.6 stampa l'etichetta nuova come oggi, lo stop di A resta solo nella GET.
    await post({ type: 'production.close', sessionId: a.id, override: 'Chiusura PROVA a mano', cartons: 10 });
    const b = (await post({ type: 'production.start', ident: '64/1', code: 'C1', operator: 'Operatore prova', counting: 'device' })).sessions.find(s => s.status === 'active')!;
    const next = await offer();
    assert.equal(next.activeSession.id, b.id);
    assert.equal(sent.length, 2); assert.ok(sent[1].includes('^FD64/1^FS'), 'etichetta della lavorazione dopo');
    await offer();
    assert.equal(sent.length, 2, 'una sola stampa per invio');
    assert.deepEqual([...new Set(actions)].sort(), ['Invia'], 'nessun comando alla Zebra con la chiave spenta');
  } finally { store.close(); server.close(); await rm(dir, { recursive: true, force: true }); await t.close(); }
});

test('G4-3: chiave printer.lastLabelStop ACCESA contro le route vere: capability nel heartbeat, ~PP, printer.halt accettato com’è; elenchi uguali al contratto', async () => {
  const { LabelPrinter } = await import('../bridge/core/printer.mjs');
  const { HALT_CAUSES, HALT_STATES } = await import('../bridge/core/halt.mjs');
  const { LABEL_HALT_CAUSES, LABEL_HALT_STATES } = await import('../lib/domain.ts');
  assert.deepEqual([...HALT_STATES], [...LABEL_HALT_STATES], 'stati del ponte = elenco chiuso del gestionale');
  assert.deepEqual([...HALT_CAUSES], [...LABEL_HALT_CAUSES], 'cause del ponte = elenco chiuso del gestionale');
  const { createHash } = await import('node:crypto');
  const { writeFile, readFile } = await import('node:fs/promises');
  const t = await sqliteDb(); setEnv(t.db);
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    const request = new Request('http://127.0.0.1' + req.url, { method: req.method, headers: req.headers as Record<string, string>, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) });
    const response = req.url === '/api/devices/production' ? await (req.method === 'GET' ? production.GET : production.POST)(request) : new Response('not found', { status: 404 });
    res.writeHead(response.status, { 'content-type': 'application/json' }); res.end(await response.text());
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const dir = await mkdtemp(join(tmpdir(), 'ponte ultima etichetta chiave '));
  const zpl = '^XA\r\n^PW1181\r\n^FT1100,900^A0I,60,60^FH\\^CI28^FDCORNETTO PROVA^FS^CI27\r\n^SLS,5^SO2,0,0,1,0,0,0\r\n^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27\r\n^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27\r\n^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27\r\n^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27\r\n^PQ1,0,1,Y^XZ\r\n';
  await writeFile(join(dir, 'PROVA__CORNETTO.zpl'), zpl, 'utf8');
  const sha = createHash('sha256').update(Buffer.from(zpl, 'utf8')).digest('hex');
  let version = 0;
  const post = async (action: Action) => { const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: { ...owner, origin }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) })); const body = await res.json() as { state: State; version: number; error?: string }; assert.equal(res.status, 200, body.error); version = body.version; return body.state; };
  const store = new BridgeStore(join(dir, 'ponte.sqlite'), { mode: 'simulazione', line: 'linea-1' });
  try {
    await post({ type: 'product.add', product: { code: 'C1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    await post({ type: 'labels.import', labels: [{ id: 'prova-cornetto', folder: 'PROVA', name: 'CORNETTO.nlbl', codes: ['C1'], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: sha }] });
    await post({ type: 'settings.update', settings: { productionArea: 'Cella', labelPrint: 'automatica', lastLabelButton: true } });
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...owner, origin }, body: '{"op":"create","name":"PC prova"}' }))).json() as { token: string };
    const a = (await post({ type: 'production.start', ident: '63/1', code: 'C1', operator: 'Operatore prova', counting: 'device' })).sessions[0];
    const tx = new Transmitter({ store, baseUrl: origin, token: created.token, timeoutMs: 5000, retry: { baseMs: 10, maxMs: 50 } });
    const actions: string[] = [];
    const printer = new LabelPrinter({ config: { mode: 'automatica', templatesDir: dir, queue: 'TERMICO PROVA', statusEveryMs: 60_000, sendTimeoutMs: 5000, lastLabelStop: true }, dataDir: dir, store, log: () => {}, sender: async ({ action, command, file }: { action: string; command?: string; file?: string }) => { actions.push(action === 'Comando' ? `Comando ${command}` : action); if (action === 'Invia') await readFile(file!, 'utf8'); return { ok: true, message: action === 'Stato' ? 'PRONTA' : 'INVIATA 900 byte' }; } });
    const offer = async () => { const r = await tx.getActiveSession(); assert.equal(r.ok, true); printer.offer(r.activeSession, r.serverTime, r.labelStop); await new Promise(res => setTimeout(res, 50)); await printer.idle; return r; };
    // Heartbeat come #transmit del servizio; il server ne salva al massimo uno ogni 5 s: l'ultimo si porta indietro.
    const heartbeat = async () => {
      await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind('2000-01-01T00:00:00.000Z').run();
      store.setHeartbeat({ eventId: 'hb_' + crypto.randomUUID().replaceAll('-', ''), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: BRIDGE_VERSION, plc: { reachable: true, lastReadAt: new Date().toISOString() }, queueLength: 0, session: { id: a.id, cartons: 10 }, printer: printer.status(), ...(printer.haltCapable() ? { capabilities: ['labelStop'] } : {}) }, new Date().toISOString());
      assert.equal(await tx.sendHeartbeat(), true);
      const rows = await t.raw('SELECT payload FROM device_status');
      return JSON.parse(String(rows[0].payload)) as { capabilities?: string[]; printer?: { halt?: Record<string, unknown> | null } };
    };
    await offer();
    assert.equal(printer.haltCapable(), true);
    let stored = await heartbeat();
    assert.deepEqual(stored.capabilities, ['labelStop']); assert.equal(stored.printer?.halt, null);
    await post({ type: 'production.labelLast', sessionId: a.id, operator: 'Operatore prova' });
    await offer();
    assert.deepEqual(actions.filter(x => x !== 'Stato'), ['Invia', 'Comando Pausa']);
    const halt = printer.status().halt!;
    assert.equal(halt.state, 'in-pausa');
    stored = await heartbeat();
    assert.deepEqual(stored.printer?.halt, halt, 'printer.halt accettato dal server senza campi tolti o messi a null');
  } finally { store.close(); server.close(); await rm(dir, { recursive: true, force: true }); await t.close(); }
});
