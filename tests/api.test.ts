import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, type Action, type State } from '../lib/domain.ts';
import { loadRoute, miniflareDb, setEnv, sqliteDb, type TestDb } from './helpers/d1.ts';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
type Body = { state: State; version: number; duplicate?: boolean; error?: string; code?: string; recentAudit: State['audit']; archive: Record<string, number>; token?: string; device?: { id: string }; items?: unknown[]; next?: unknown; ok?: boolean };
const origin = 'https://stabilimento.example';
const owner = { 'origin': origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
const product = (code: string): Action => ({ type: 'product.add', product: { code, name: 'Articolo fittizio ' + code, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });

async function routes() {
  return {
    workspace: await loadRoute<Route>('app/api/workspace/route.ts'),
    history: await loadRoute<Route>('app/api/workspace/history/route.ts'),
    archive: await loadRoute<Route>('app/api/workspace/archive/route.ts'),
    devices: await loadRoute<Route>('app/api/devices/route.ts'),
    production: await loadRoute<Route>('app/api/devices/production/route.ts'),
  };
}
function client(r: Awaited<ReturnType<typeof routes>>) {
  const post = async (action: Action, expectedVersion: number, requestId: string, headers: Record<string, string> = {}) => {
    const res = await r.workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: { ...owner, ...headers }, body: JSON.stringify({ action, expectedVersion, requestId }) }));
    return { status: res.status, body: await res.json() as Body };
  };
  const get = async () => (await r.workspace.GET(new Request(origin + '/api/workspace', { headers: owner }))).json() as Promise<Body>;
  return { post, get };
}
async function seed(t: TestDb, state: State, version: number) {
  await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify(state), version, '[]', '2026-01-01T00:00:00.000Z').run();
}
const count = async (t: TestDb, table: string) => Number((await t.raw(`SELECT count(*) AS n FROM ${table}`))[0].n);

for (const engine of ['sqlite', 'd1'] as const) {
  const open = engine === 'sqlite' ? sqliteDb : miniflareDb;

  test(`[${engine}] authentication, origin, CAS conflicts, permanent receipts and old retries`, async () => {
    const t = await open(); setEnv(t.db); const r = await routes(); const { post, get } = client(r);
    try {
      assert.equal((await r.workspace.GET(new Request(origin + '/api/workspace'))).status, 401);
      assert.equal((await post(product('TEST-API'), 0, 'request-one', { origin: 'https://other.example' })).status, 403);
      const first = await post(product('TEST-API'), 0, 'request-one'); assert.equal(first.status, 200); assert.equal(first.body.version, 1);
      const repeated = await post(product('TEST-API'), 0, 'request-one'); assert.equal(repeated.status, 200); assert.equal(repeated.body.duplicate, true); assert.equal(repeated.body.state.products.length, 1);
      assert.equal((await post(product('DIFFERENT'), 1, 'request-one')).body.code, 'event-id-reused');
      const stale = await post(product('SECOND'), 0, 'request-two'); assert.equal(stale.status, 409); assert.equal(stale.body.version, 1, 'conflict returns fresh data to recover');
      const started = await post({ type: 'production.start', ident: 'P1', code: 'TEST-API', operator: 'Test', lotCode: '261101', expiry: '2099-12-31' }, 1, 'request-start');
      const sessionId = started.body.state.sessions[0].id;
      for (let n = 0; n < 205; n++) assert.equal((await post({ type: 'production.count', sessionId, cartons: 1 }, n + 2, `request-count-${n}`)).status, 200);
      const old = await post({ type: 'production.start', ident: 'P1', code: 'TEST-API', operator: 'Test', lotCode: '261101', expiry: '2099-12-31' }, 1, 'request-start');
      assert.equal(old.status, 200); assert.equal(old.body.duplicate, true); assert.equal(old.body.state.sessions.length, 1); assert.equal(old.body.state.sessions[0].cartons, 205); assert.equal(old.body.version, 207);
      assert.equal(await count(t, 'workspace_requests'), 207); assert.equal(await count(t, 'workspace_audit'), 207);
      // Even 207 saves in a burst get distinct, increasing times: the log order never depends on random ids.
      assert.equal(new Set((await t.raw('SELECT at FROM workspace_audit')).map(r => r.at)).size, 207, 'one distinct time per operation');
      const snapshot = await get(); assert.equal(snapshot.state.audit.length, 0, 'audit lives in its table'); assert.equal(snapshot.recentAudit.length, 20); assert.match(snapshot.recentAudit[0].detail, /parziale 205/);
    } finally { await t.close(); }
  });

  test(`[${engine}] scenario 6: two clients from the same version, double click and lost response`, async () => {
    const t = await open(); setEnv(t.db); const { post } = client(await routes());
    try {
      await post(product('BASE'), 0, 'request-base');
      const [a, b] = await Promise.all([post(product('CLIENT-A'), 1, 'request-a'), post(product('CLIENT-B'), 1, 'request-b')]);
      assert.deepEqual([a.status, b.status].sort(), [200, 409]);
      // Double click: the same request id sent twice in parallel produces one effect.
      const loser = a.status === 409 ? 'A' : 'B';
      const clicks = await Promise.all([post(product('CLIENT-' + loser), 2, 'request-retry'), post(product('CLIENT-' + loser), 2, 'request-retry')]);
      assert.ok(clicks.every(c => c.status === 200 || c.status === 409), JSON.stringify(clicks.map(c => c.status)));
      // Response lost after commit: the client retries with the same id and old version.
      const retry = await post(product('CLIENT-' + loser), 2, 'request-retry');
      assert.equal(retry.status, 200); assert.equal(retry.body.duplicate, true);
      assert.deepEqual(retry.body.state.products.map(p => p.code).sort(), ['BASE', 'CLIENT-A', 'CLIENT-B']);
      assert.equal(await count(t, 'workspace_requests'), 3);
    } finally { await t.close(); }
  });

  test(`[${engine}] legacy payload: full log moved once to the audit table with a recovery snapshot`, async () => {
    const t = await open(); setEnv(t.db); const r = await routes(); const { post, get } = client(r);
    try {
      const legacy = initialState();
      legacy.audit = Array.from({ length: 3000 }, (_, i) => ({ id: `legacy-${String(i).padStart(5, '0')}`, at: `2026-03-01T08:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`, action: 'lot.receive', detail: `Evento storico fittizio ${i}` }));
      await seed(t, legacy, 12);
      const before = await get(); assert.equal(before.recentAudit.length, 20, 'legacy entries readable before migration');
      const res = await post(product('NEW'), 12, 'request-after-legacy'); assert.equal(res.status, 200);
      assert.equal(await count(t, 'workspace_audit'), 3001); assert.equal(await count(t, 'workspace_snapshots'), 1);
      const stored = JSON.parse(String((await t.raw('SELECT payload FROM workspaces'))[0].payload)) as State; assert.equal(stored.audit.length, 0);
      const snap = JSON.parse(String((await t.raw('SELECT payload FROM workspace_snapshots'))[0].payload)) as State; assert.equal(snap.audit.length, 3000);
      // Pagination over the archived log, newest first, with search.
      const page1 = await (await r.history.GET(new Request(origin + '/api/workspace/history?limit=50', { headers: owner }))).json() as { items: { id: string; at: string }[]; next: { at: string; id: string } };
      assert.equal(page1.items.length, 50); assert.ok(page1.next);
      const page2 = await (await r.history.GET(new Request(origin + `/api/workspace/history?limit=50&before=${encodeURIComponent(page1.next.at + '|' + page1.next.id)}`, { headers: owner }))).json() as { items: { id: string }[] };
      assert.equal(new Set([...page1.items, ...page2.items].map(i => i.id)).size, 100);
      const found = await (await r.history.GET(new Request(origin + '/api/workspace/history?q=' + encodeURIComponent('fittizio 2999'), { headers: owner }))).json() as { items: unknown[] };
      assert.equal(found.items.length, 1);
      // Filters by Rome day (both ends included) and by operation type.
      const history = async (query: string) => { const res = await r.history.GET(new Request(origin + '/api/workspace/history?' + query, { headers: owner })); return { status: res.status, ...(await res.json() as { items: { action: string }[]; next: unknown }) }; };
      const day = await history('from=2026-03-01&to=2026-03-01&limit=50'); assert.equal(day.items.length, 50); assert.ok(day.next);
      assert.equal((await history('from=2026-03-02&to=2026-03-02')).items.length, 0);
      const catalog = await history('group=catalog'); assert.deepEqual(catalog.items.map(i => i.action), ['product.add']);
      assert.equal((await history('group=catalog&from=2026-03-01&to=2026-03-01')).items.length, 0);
      assert.equal((await history('group=constructor')).status, 400);
      assert.equal((await history('from=2026-02-30')).status, 400);
      assert.equal((await history('from=2026-03-02&to=2026-03-01')).status, 400);
      await post(product('AGAIN'), 13, 'request-again'); assert.equal(await count(t, 'workspace_snapshots'), 1, 'snapshot taken only once');
    } finally { await t.close(); }
  });

  test(`[${engine}] archive: old closed orders and empty lots leave the hot state; a late invoice brings the order back without a new deduction`, async () => {
    const t = await open(); setEnv(t.db); const r = await routes(); const { post, get } = client(r);
    try {
      const state = initialState();
      state.products.push({ id: 'p1', code: '00123', name: 'Articolo fittizio', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, inUse: true });
      state.areas = ['Area A'];
      for (let i = 0; i < 40; i++) {
        state.lots.push({ id: `lot-${i}`, productId: 'p1', code: `L${i}`, expiry: '2099-12-31', area: 'Area A', quantity: i === 0 ? 5 : 0, blocked: 0 });
        state.orders.push({ id: `order-${String(i).padStart(2, '0')}`, customer: 'Cliente fittizio', destination: 'Destinazione', date: '2026-01-10', status: 'dispatched', lines: [{ lotId: `lot-${i}`, quantity: 10, shipped: 10 }], documentRef: 'DDT-' + i, documents: [{ reference: 'DDT-' + i, at: '2026-01-10T09:00:00.000Z', quantities: [{ lotId: `lot-${i}`, quantity: 10 }] }], closedAt: '2026-01-10T09:00:00.000Z' });
      }
      await seed(t, state, 3);
      const res = await post({ type: 'lot.block', lotId: 'lot-0', blocked: 0 }, 3, 'request-trigger-archive'); assert.equal(res.status, 200, res.body.error);
      assert.equal(res.body.state.orders.length, 0); assert.deepEqual(res.body.state.lots.map(l => l.id), ['lot-0']);
      assert.deepEqual((await get()).archive, { order: 40, session: 0, lot: 39, audit: 1 });
      const page = await (await r.archive.GET(new Request(origin + '/api/workspace/archive?kind=order&limit=25', { headers: owner }))).json() as { items: { id: string }[]; next: { day: string; id: string } };
      assert.equal(page.items.length, 25); assert.ok(page.next);
      const rest = await (await r.archive.GET(new Request(origin + `/api/workspace/archive?kind=order&limit=25&before=${page.next.day}|${page.next.id}`, { headers: owner }))).json() as { items: { id: string }[] };
      assert.equal(new Set([...page.items, ...rest.items].map(o => o.id)).size, 40);
      const linked = await post({ type: 'order.document', orderId: 'order-07', documentRef: 'FATTURA-7' }, 4, 'request-invoice');
      assert.equal(linked.status, 200, linked.body.error);
      const order = linked.body.state.orders.find(o => o.id === 'order-07')!; assert.equal(order.documents.at(-1)!.reference, 'FATTURA-7');
      assert.equal(linked.body.state.lots.find(l => l.id === 'lot-7')!.quantity, 0, 'no second deduction');
      assert.deepEqual((await get()).archive, { order: 39, session: 0, lot: 38, audit: 2 });
      // Collaudo giro 1, punto 4: la rilettura dei 15 s («?leggero=1») non conta l'archivio (meno CPU e letture D1);
      // stato, versione e attività recenti arrivano lo stesso. La lettura completa li conta ancora.
      const light = await (await r.workspace.GET(new Request(origin + '/api/workspace?leggero=1', { headers: owner }))).json() as Body;
      assert.equal('archive' in light, false, 'niente conteggi nella rilettura leggera');
      assert.equal(light.version, 5); assert.ok(light.state.orders.some(o => o.id === 'order-07')); assert.ok(light.recentAudit.length >= 1);
      // A new receipt of an archived lot code merges with the same lot (expiry check kept).
      const conflict = await post({ type: 'lot.receive', lot: { productId: 'p1', code: 'L9', expiry: '2098-01-01', area: 'Area A', quantity: 1 } }, 5, 'request-conflict');
      assert.equal(conflict.status, 422); assert.match(conflict.body.error!, /scadenza diversa/);
      const received = await post({ type: 'lot.receive', lot: { productId: 'p1', code: 'L9', expiry: '2099-12-31', area: 'Area A', quantity: 3 } }, 5, 'request-receive');
      assert.equal(received.body.state.lots.find(l => l.code === 'L9')!.id, 'lot-9');
    } finally { await t.close(); }
  });

  test(`[${engine}] state over 2 MB is refused and nothing changes`, async () => {
    const t = await open(); setEnv(t.db); const { post } = client(await routes());
    try {
      const state = initialState();
      state.products.push({ id: 'p1', code: 'BIG', name: 'Imballo fittizio', kind: 'packaging', unit: 'pezzi', unitsPerBox: 1, minStock: 0, inUse: true });
      state.areas = ['Area A'];
      let size = JSON.stringify(state).length;
      for (let i = 0; size < 1_999_900; i++) { const lot = { id: `l-${i}`, productId: 'p1', code: `LOTTO-FITTIZIO-${i}`, expiry: '', area: 'Area A', quantity: 1, blocked: 0 }; state.lots.push(lot); size += JSON.stringify(lot).length + 1; }
      assert.ok(JSON.stringify(state).length <= 2_000_000);
      await seed(t, state, 1);
      const before = String((await t.raw('SELECT payload FROM workspaces'))[0].payload);
      const res = await post({ type: 'lot.receive', lot: { productId: 'p1', code: 'LOTTO-NUOVO-CHE-SUPERA-IL-LIMITE', expiry: '', area: 'Area A', quantity: 1 } }, 1, 'request-too-big');
      assert.equal(res.status, 413);
      assert.equal(String((await t.raw('SELECT payload FROM workspaces'))[0].payload), before); assert.equal(await count(t, 'workspace_requests'), 0);
    } finally { await t.close(); }
  });

  test(`[${engine}] bridge device: dedicated token, one close per event, revocation`, async () => {
    const t = await open(); setEnv(t.db); const r = await routes(); const { post } = client(r);
    try {
      const deviceCall = (method: 'GET' | 'POST', token: string, body?: unknown) => (method === 'GET' ? r.production.GET : r.production.POST)(new Request(origin + '/api/devices/production', { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }));
      assert.equal((await r.devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...owner, origin: 'https://evil.example' }, body: '{"op":"create","name":"PC linea"}' }))).status, 403);
      assert.equal((await r.devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: '{"op":"create","name":"PC linea"}' }))).status, 401);
      await post(product('A1'), 0, 'request-product');
      assert.equal((await post({ type: 'settings.update', settings: { productionArea: 'Cella' } }, 1, 'request-settings')).status, 200);
      assert.equal((await post({ type: 'production.start', ident: 'P1', code: 'A1', operator: 'O', lotCode: '261101', expiry: '2099-12-31', counting: 'device' }, 2, 'request-no-device')).status, 422);
      const created = await (await r.devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: owner, body: '{"op":"create","name":"PC linea"}' }))).json() as Body;
      const token = created.token!; assert.match(token, /^pcd_/);
      assert.equal(String((await t.raw('SELECT token_hash FROM devices'))[0].token_hash).includes(token), false, 'only the hash is stored');
      assert.equal((await deviceCall('GET', 'pcd_' + 'x'.repeat(43))).status, 401);
      assert.equal(((await (await deviceCall('GET', token)).json()) as { activeSession: unknown }).activeSession, null);
      const started = await post({ type: 'production.start', ident: 'P1', code: 'A1', operator: 'O', lotCode: '261101', expiry: '2099-12-31', counting: 'device' }, 2, 'request-device-start');
      assert.equal(started.status, 200, started.body.error); const sessionId = started.body.state.sessions[0].id;
      assert.equal(((await (await deviceCall('GET', token)).json()) as { activeSession: { id: string } }).activeSession.id, sessionId);
      assert.equal((await deviceCall('POST', token, { eventId: 'hb_0000001', type: 'heartbeat', at: '2026-11-13T08:00:00.000Z', plc: { reachable: true }, queueLength: 0, session: { id: sessionId, cartons: 57 }, extra: 'x'.repeat(100) })).status, 200);
      const close = { eventId: 'evt_0000001', type: 'session.close', sessionId, closeRequestId: 'req_1', counterStart: 1000, counterEnd: 1200, cartons: 200, closedAt: '2026-11-13T09:00:00.000Z' };
      const results = await Promise.all([deviceCall('POST', token, close), deviceCall('POST', token, close)]);
      const bodies = await Promise.all(results.map(x => x.json() as Promise<Body>));
      assert.deepEqual(results.map(x => x.status), [200, 200]); assert.equal(bodies.filter(b => b.duplicate).length, 1);
      const after = await client(r).get(); assert.equal(after.state.sessions[0].cartons, 200); assert.equal(after.state.sessions[0].closedBy, 'device');
      // Closing from the line loads the good cartons once, with an explicit move (rule of 14/11/2026).
      assert.equal(after.state.lots.length, 1); assert.equal(after.state.lots[0].quantity, 200); assert.equal(after.state.sessions[0].stockLoaded, true);
      assert.equal(((await (await deviceCall('POST', token, { ...close, cartons: 199, counterEnd: 1199 })).json()) as Body).code, 'event-id-reused');
      const late = await deviceCall('POST', token, { ...close, eventId: 'evt_0000002' }); assert.equal(late.status, 409); assert.equal(((await late.json()) as Body).code, 'session-closed');
      assert.equal((await deviceCall('POST', token, { eventId: 'evt_0000003', type: 'lot.adjust' })).status, 400);
      const list = await (await r.devices.GET(new Request(origin + '/api/devices', { headers: owner }))).json() as { devices: { id: string; status: { session: { cartons: number } }; lastSeenAt: string }[] };
      assert.equal(list.devices[0].status.session.cartons, 57); assert.ok(list.devices[0].lastSeenAt); assert.equal(JSON.stringify(list).includes('token_hash'), false);
      assert.equal((await r.devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: owner, body: JSON.stringify({ op: 'revoke', id: list.devices[0].id }) }))).status, 200);
      assert.equal((await deviceCall('GET', token)).status, 401);
    } finally { await t.close(); }
  });

  test(`[${engine}] G4: labelStop in cima alla GET anche dopo CHIUDI e con B attiva; printer.halt e capability puliti; dato dal vivo senza il dispositivo`, async () => {
    const t = await open(); setEnv(t.db); const r = await routes();
    const live = await loadRoute<Route>('app/api/workspace/live/route.ts');
    let version = 0;
    const post = async (action: Action) => { const res = await r.workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) })); const body = await res.json() as Body; assert.equal(res.status, 200, body.error); version = body.version; return body.state; };
    try {
      const labels = ['PROVA-A', 'PROVA-B'].map((code, i) => ({ id: 'prova-' + i, folder: 'PROVA', name: code + '.nlbl', codes: [code], status: 'ok' as const, zplFile: `PROVA__${i}.zpl`, zplSha256: String(i).repeat(64) }));
      for (const a of [product('PROVA-A'), product('PROVA-B'), { type: 'labels.import', labels } as Action, { type: 'settings.update', settings: { productionArea: 'Cella', labelPrint: 'automatica', lastLabelButton: true } } as Action]) await post(a);
      const created = await (await r.devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: owner, body: '{"op":"create","name":"PC PROVA G4"}' }))).json() as Body;
      const bearer = { authorization: 'Bearer ' + created.token!, 'content-type': 'application/json' };
      const read = async () => (await (await r.production.GET(new Request(origin + '/api/devices/production', { headers: bearer }))).json()) as Record<string, unknown> & { labelStop: Record<string, unknown> | null; activeSession: { id: string } | null };
      const heartbeat = async (extra: Record<string, unknown>) => {
        await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind('2000-01-01T00:00:00.000Z').run(); // un heartbeat salvato ogni 5 s
        const res = await r.production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: bearer, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.4.6.4', plc: { reachable: true }, queueLength: 0, session: null, ...extra }) }));
        assert.equal(res.status, 200);
        return JSON.parse(String((await t.raw('SELECT payload FROM device_status'))[0].payload)) as { printer: Record<string, unknown>; capabilities?: string[] };
      };
      assert.equal((await read()).labelStop, null, 'nessuno stop: null, ma il campo c’è');
      const a = (await post({ type: 'production.start', code: 'PROVA-A', operator: 'Operatore PROVA', ident: '1/A', counting: 'device' })).sessions[0];
      const saved = await heartbeat({ capabilities: ['labelStop', 'sensors', 'suono'], printer: { mode: 'automatica', state: 'pronta', halt: null } });
      assert.deepEqual(saved.capabilities, ['labelStop', 'sensors'], 'labelStop nell’elenco chiuso');
      assert.equal(saved.printer.halt, null);
      const stop = (await post({ type: 'production.labelLast', sessionId: a.id, operator: 'Operatore PROVA' })).sessions[0].label!.stop!;
      const expected = { id: `${a.id}:u1`, sessionId: a.id, at: stop.at, notAfter: stop.notAfter, cancelled: false, next: null };
      let got = await read();
      assert.equal(Object.keys(got)[0], 'labelStop', 'primo campo della risposta');
      assert.deepEqual(got.labelStop, expected); assert.equal(got.activeSession!.id, a.id); assert.equal('labelStop' in (got.activeSession as object), false, 'fuori da activeSession');
      // CHIUDI dal pulsante della linea: activeSession null, lo stop resta.
      const closed = await r.production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: bearer, body: JSON.stringify({ eventId: 'evt_g4_0001', type: 'session.close', sessionId: a.id, closeRequestId: 'req_g4_1', counterStart: 0, counterEnd: 13, cartons: 13, closedAt: new Date().toISOString() }) }));
      assert.equal(closed.status, 200); version = (await client(r).get()).version;
      got = await read(); assert.equal(Object.keys(got)[0], 'labelStop'); assert.equal(got.activeSession, null); assert.deepEqual(got.labelStop, expected, 'dopo CHIUDI');
      // «Avvia» di B prima della lettura del ponte: lo stop di A resta, con next = B.
      const b = (await post({ type: 'production.start', code: 'PROVA-B', operator: 'Operatore PROVA', ident: '2/B', counting: 'device' })).sessions.find(s => s.status === 'active')!;
      got = await read(); assert.equal(got.activeSession!.id, b.id); assert.deepEqual(got.labelStop, { ...expected, next: { sessionId: b.id, source: 'device' } }, 'con B già attiva');

      // printer.halt pulito dal server: stato e causa fuori elenco → null, stringhe tagliate, ore solo ISO complete.
      const at = '2026-12-14T09:00:00.000Z';
      let p = (await heartbeat({ capabilities: ['labelStop'], printer: { mode: 'automatica', state: 'pronta', halt: { stopId: 'x'.repeat(120), sessionId: 'y'.repeat(120), state: 'ferma-per-sempre', cause: 'boh', at: '2026-12-14T09:00:00', pausedSince: at, message: 'm'.repeat(300), extra: 'scartato' } } })).printer;
      assert.deepEqual(p.halt, { stopId: 'x'.repeat(80), sessionId: 'y'.repeat(80), state: null, cause: null, at: null, pausedSince: at, message: 'm'.repeat(200) });
      const good = { stopId: expected.id, sessionId: a.id, state: 'in-pausa', cause: null, at, pausedSince: '2026-12-14T08:59:58.000+01:00', message: 'Comando di pausa uscito dalla coda di Windows' };
      p = (await heartbeat({ capabilities: ['labelStop'], printer: { mode: 'automatica', state: 'pronta', halt: good } })).printer;
      assert.deepEqual(p.halt, good);
      p = (await heartbeat({ capabilities: ['labelStop'], printer: { mode: 'automatica', state: 'pronta', halt: { ...good, state: 'ripresa-mancata', cause: 'ripresa-non-riuscita', at: '2026-02-31T10:00:00.000Z', pausedSince: '2026-12-14', stopId: 7 } } })).printer;
      assert.deepEqual(p.halt, { ...good, state: 'ripresa-mancata', cause: 'ripresa-non-riuscita', at: null, pausedSince: null, stopId: null });
      for (const odd of ['in-pausa', 5, true, ['in-pausa']]) assert.equal((await heartbeat({ printer: { mode: 'automatica', halt: odd } })).printer.halt, null, `non oggetto: ${JSON.stringify(odd)}`);
      p = (await heartbeat({ printer: { mode: 'automatica', state: 'pronta' } })).printer;
      assert.equal('halt' in p, false, 'ponte 1.4.6: nessun campo halt, riga come prima');

      // Dato dal vivo: printer.halt e capability, senza identificativo né nome del dispositivo.
      await heartbeat({ capabilities: ['labelStop'], printer: { mode: 'automatica', state: 'pronta', halt: good } });
      const body = await (await live.GET(new Request(origin + '/api/workspace/live', { headers: owner }))).json() as { live: { printer: { halt: unknown }; capabilities: string[] } };
      assert.deepEqual(body.live.printer.halt, good); assert.deepEqual(body.live.capabilities, ['labelStop']);
      const list = await (await r.devices.GET(new Request(origin + '/api/devices', { headers: owner }))).json() as { devices: { id: string }[] };
      const text = JSON.stringify(body);
      assert.equal(text.includes(list.devices[0].id), false, 'nessun id del dispositivo'); assert.equal(text.includes('PC PROVA G4'), false, 'nessun nome del dispositivo');
    } finally { await t.close(); }
  });

  test(`[${engine}] G1-1: an archive error while checking the device token is 503 (the bridge retries); a missing, malformed or revoked token is still 401; a valid token gets the same answer as before`, async () => {
    const t = await open();
    // Only the device lookup fails; every other query uses the real test database.
    let failDevices = false;
    const flaky = {
      prepare: (query: string) => failDevices && /FROM devices WHERE token_hash/.test(query) ? { bind: () => ({ first: () => Promise.reject(new Error('D1_ERROR: injected failure')) }) } : t.db.prepare(query),
      batch: (statements: D1PreparedStatement[]) => t.db.batch(statements),
    } as unknown as D1Database;
    setEnv(flaky); const r = await routes(); const { post, get } = client(r);
    const call = (method: 'GET' | 'POST', authorization: string | null, body?: unknown) => (method === 'GET' ? r.production.GET : r.production.POST)(new Request(origin + '/api/devices/production', { method, headers: { ...(authorization ? { authorization } : {}), 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }));
    const withoutTime = async (res: Response) => { const body = await res.json() as Record<string, unknown>; delete body.serverTime; return body; };
    const quiet = console.error; console.error = () => {};
    try {
      await post(product('A1'), 0, 'request-product');
      assert.equal((await post({ type: 'settings.update', settings: { productionArea: 'Cella' } }, 1, 'request-settings')).status, 200);
      const created = await (await r.devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: owner, body: '{"op":"create","name":"PC linea"}' }))).json() as Body;
      const bearer = 'Bearer ' + created.token!;
      const started = await post({ type: 'production.start', ident: 'P1', code: 'A1', operator: 'O', lotCode: '261101', expiry: '2099-12-31', counting: 'device' }, 2, 'request-device-start');
      assert.equal(started.status, 200, started.body.error); const sessionId = started.body.state.sessions[0].id;
      const before = await call('GET', bearer); assert.equal(before.status, 200);
      const expected = await withoutTime(before);

      failDevices = true;
      const get503 = await call('GET', bearer); assert.equal(get503.status, 503);
      assert.match(String(((await get503.json()) as Body).error), /Archivio non disponibile/);
      assert.equal((await call('POST', bearer, { eventId: 'hb_0000001', type: 'heartbeat', at: '2026-12-11T08:00:00.000Z', plc: { reachable: true }, queueLength: 1, session: { id: sessionId, cartons: 5 } })).status, 503);
      const close = { eventId: 'evt_0000001', type: 'session.close', sessionId, closeRequestId: 'req_1', counterStart: 1000, counterEnd: 1010, cartons: 10, closedAt: '2026-12-11T09:00:00.000Z' };
      assert.equal((await call('POST', bearer, close)).status, 503);
      assert.equal((await get()).state.sessions[0].status, 'active', 'nothing is saved while the token cannot be checked');
      // A missing or malformed token is refused without reading the archive: still 401, also during the failure.
      assert.equal((await call('GET', null)).status, 401);
      assert.equal((await call('GET', 'Bearer pcd_corto')).status, 401);
      assert.equal((await call('POST', 'Bearer non-un-token', close)).status, 401);
      // No database binding at all: also 503, not 401.
      setEnv(undefined as unknown as D1Database);
      assert.equal((await call('GET', bearer)).status, 503);
      assert.equal((await call('POST', bearer, close)).status, 503);

      setEnv(flaky); failDevices = false;
      const after = await call('GET', bearer); assert.equal(after.status, 200);
      assert.deepEqual(await withoutTime(after), expected, 'with a valid token the answer is the same as before the failure');
      const closed = await call('POST', bearer, close); assert.equal(closed.status, 200);
      assert.equal(((await closed.json()) as Body).ok, true);
      assert.equal((await get()).state.sessions[0].cartons, 10);

      const list = await (await r.devices.GET(new Request(origin + '/api/devices', { headers: owner }))).json() as { devices: { id: string }[] };
      assert.equal((await r.devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: owner, body: JSON.stringify({ op: 'revoke', id: list.devices[0].id }) }))).status, 200);
      assert.equal((await call('GET', bearer)).status, 401, 'a revoked token is still 401');
      assert.equal((await call('POST', bearer, { ...close, eventId: 'evt_0000002' })).status, 401);
    } finally { console.error = quiet; setEnv(t.db); await t.close(); }
  });
}

test('[sqlite] a failing statement inside the batch rolls back state, receipt and audit together', async () => {
  const t = await sqliteDb(); setEnv(t.db); const { post, get } = client(await routes());
  try {
    await post(product('FIRST'), 0, 'request-first');
    t.failOn = q => q.startsWith('INSERT OR IGNORE INTO workspace_audit');
    const original = console.error; console.error = () => {};
    try { assert.equal((await post(product('SECOND'), 1, 'request-failure')).status, 500); } finally { console.error = original; }
    t.failOn = undefined;
    const unchanged = await get(); assert.equal(unchanged.version, 1); assert.equal(unchanged.state.products.length, 1);
    assert.equal(await count(t, 'workspace_requests'), 1); assert.equal(await count(t, 'workspace_audit'), 1);
    const retried = await post(product('SECOND'), 1, 'request-failure'); assert.equal(retried.status, 200); assert.equal(retried.body.duplicate, undefined, 'the uncertain request is applied exactly once on retry');
  } finally { await t.close(); }
});

for (const engine of ['sqlite', 'd1'] as const) {
  test(`[${engine}] scenario 14: backup → restore into an empty database → identical digest; never over existing data`, async () => {
    const source = await (engine === 'sqlite' ? sqliteDb : miniflareDb)(); setEnv(source.db); const r = await routes(); const { post, get } = client(r);
    const backupRoute = await loadRoute<Route>('app/api/workspace/backup/route.ts');
    const target = await (engine === 'sqlite' ? sqliteDb : miniflareDb)();
    try {
      await post(product('00123'), 0, 'request-b1');
      const pid = (await get()).state.products[0].id;
      await post({ type: 'lot.receive', lot: { productId: pid, code: 'L1', expiry: '2099-01-01', area: 'Area A', quantity: 150 } }, 1, 'request-b2');
      assert.equal((await backupRoute.GET(new Request(origin + '/api/workspace/backup'))).status, 401);
      const res = await backupRoute.GET(new Request(origin + '/api/workspace/backup', { headers: owner }));
      assert.match(res.headers.get('content-disposition')!, /attachment/);
      const text = await res.text(); const backup = JSON.parse(text);
      assert.deepEqual(backup.counts, { version: 2, receipts: 2, audit: 2, events: 2, archive: 0, snapshots: 0 });
      // Restoring over existing data is refused.
      assert.equal((await backupRoute.POST(new Request(origin + '/api/workspace/backup', { method: 'POST', headers: owner, body: text }))).status, 422);
      // A tampered backup is refused.
      setEnv(target.db);
      const tampered = JSON.parse(text); tampered.data.receipts.pop();
      assert.match(((await (await backupRoute.POST(new Request(origin + '/api/workspace/backup', { method: 'POST', headers: owner, body: JSON.stringify(tampered) }))).json()) as Body).error!, /impronta/);
      const restored = await backupRoute.POST(new Request(origin + '/api/workspace/backup', { method: 'POST', headers: owner, body: text }));
      const out = await restored.json() as { ok: boolean; digest: string }; assert.equal(restored.status, 200); assert.equal(out.digest, backup.digest);
      // The restored archive keeps receipts: an old retry stays a duplicate, balances are unchanged.
      const retry = await post({ type: 'lot.receive', lot: { productId: pid, code: 'L1', expiry: '2099-01-01', area: 'Area A', quantity: 150 } }, 1, 'request-b2');
      assert.equal(retry.body.duplicate, true); assert.equal(retry.body.state.lots[0].quantity, 150);
    } finally { await source.close(); await target.close(); }
  });
}

test('[sqlite] receipt check tells whether an uncertain request was committed', async () => {
  const t = await sqliteDb(); setEnv(t.db); const { post } = client(await routes());
  const receipt = await loadRoute<Route>('app/api/workspace/receipt/route.ts');
  try {
    const check = async (id: string) => (await receipt.GET(new Request(origin + '/api/workspace/receipt?id=' + id, { headers: owner }))).json() as Promise<{ committed: boolean }>;
    assert.equal((await check('request-x1')).committed, false);
    await post(product('X1'), 0, 'request-x1');
    assert.equal((await check('request-x1')).committed, true);
    assert.equal((await receipt.GET(new Request(origin + '/api/workspace/receipt?id=request-x1'))).status, 401);
  } finally { await t.close(); }
});

test('[sqlite] forged backup with a recomputed digest is validated row by row and nothing is written', async () => {
  const source = await sqliteDb(); setEnv(source.db); const { post } = client(await routes());
  const backupRoute = await loadRoute<Route>('app/api/workspace/backup/route.ts');
  const target = await sqliteDb();
  try {
    await post(product('00123'), 0, 'request-f1');
    const backup = JSON.parse(await (await backupRoute.GET(new Request(origin + '/api/workspace/backup', { headers: owner }))).text());
    const { digestOf } = await import('../lib/server/backup.ts');
    const forge = async (mutate: (b: typeof backup) => void) => { const b = structuredClone(backup); mutate(b); b.digest = await digestOf(b.data); return JSON.stringify(b); };
    setEnv(target.db);
    for (const body of [
      await forge(b => { b.data.archive.push({ kind: 'order', id: 'x1', day: '2026-01-01', ref: '', search: '', payload: 'non-json', archived_version: 1 }); }),
      await forge(b => { b.data.workspace.version = 'abc'; }),
      await forge(b => { b.data.audit[0].moves = '[{"lotId":1}]'; }),
    ]) {
      const res = await backupRoute.POST(new Request(origin + '/api/workspace/backup', { method: 'POST', headers: owner, body }));
      assert.equal(res.status, 422); assert.match(((await res.json()) as Body).error!, /Nessun dato è stato scritto/);
      assert.equal(await count(target, 'workspaces'), 0); assert.equal(await count(target, 'workspace_audit'), 0);
    }
    assert.equal((await backupRoute.POST(new Request(origin + '/api/workspace/backup', { method: 'POST', headers: owner, body: JSON.stringify(backup) }))).status, 200, 'the genuine backup still restores');
  } finally { await source.close(); await target.close(); }
});

test('[sqlite] OWNER_USER_IDS restricts owner routes; unset keeps the previous behaviour', async () => {
  const t = await sqliteDb(); setEnv(t.db); const r = await routes();
  try {
    (globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!.OWNER_USER_IDS = 'owner-a, owner-b';
    const as = (id: string) => r.workspace.GET(new Request(origin + '/api/workspace', { headers: { ...owner, 'oai-authenticated-user-id': id } }));
    assert.equal((await as('owner-b')).status, 200);
    assert.equal((await as('someone-else')).status, 401);
    assert.equal((await r.devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...owner, 'oai-authenticated-user-id': 'someone-else' }, body: '{"op":"create","name":"x"}' }))).status, 401);
    delete (globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!.OWNER_USER_IDS;
    assert.equal((await as('someone-else')).status, 200);
  } finally { await t.close(); }
});

test('[sqlite] request bodies are counted while streaming, also without Content-Length', async () => {
  const t = await sqliteDb(); setEnv(t.db); const r = await routes();
  try {
    const big = new ReadableStream({ start(c) { for (let i = 0; i < 6; i++) c.enqueue(new TextEncoder().encode('x'.repeat(100_000))); c.close(); } });
    const res = await r.workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: big, duplex: 'half' } as RequestInit));
    assert.equal(res.status, 413);
  } finally { await t.close(); }
});

for (const engine of ['sqlite', 'd1'] as const) {
  test(`[${engine}] review fixes: abandoned id refuses a late arrival; rejected first save keeps the archive restorable`, async () => {
    const t = await (engine === 'sqlite' ? sqliteDb : miniflareDb)(); setEnv(t.db); const { post } = client(await routes());
    const receipt = await loadRoute<Route>('app/api/workspace/receipt/route.ts');
    try {
      // A rejected first operation must not create the workspace row.
      assert.equal((await post({ type: 'order.prepare', orderId: 'missing' }, 0, 'request-rejected')).status, 422);
      assert.equal(await count(t, 'workspaces'), 0);
      await post(product('BASE'), 0, 'request-base');
      // «Scarta» burns the id: the original request arriving late is refused, nothing is saved.
      const abandon = await receipt.POST(new Request(origin + '/api/workspace/receipt', { method: 'POST', headers: owner, body: JSON.stringify({ id: 'request-late' }) }));
      assert.deepEqual(await abandon.json(), { committed: false });
      const late = await post(product('LATE'), 1, 'request-late');
      assert.equal(late.status, 409); assert.equal(late.body.code, 'request-abandoned');
      assert.equal((await client(await routes()).get()).state.products.length, 1);
      // Abandoning an id that WAS committed reports it, and changes nothing.
      const done = await receipt.POST(new Request(origin + '/api/workspace/receipt', { method: 'POST', headers: owner, body: JSON.stringify({ id: 'request-base' }) }));
      assert.deepEqual(await done.json(), { committed: true });
      assert.equal(((await (await receipt.GET(new Request(origin + '/api/workspace/receipt?id=request-late', { headers: owner }))).json()) as { committed: boolean }).committed, false);
    } finally { await t.close(); }
  });

  test(`[${engine}] A56-2: a late invoice on an archived order closed with a «da produrre» part (old program) is saved, cleaned like the hot state`, async () => {
    const t = await (engine === 'sqlite' ? sqliteDb : miniflareDb)(); setEnv(t.db); const { post, get } = client(await routes());
    try {
      const state = initialState();
      state.products.push({ id: 'p1', code: 'PROVA-81', name: 'Articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, inUse: true });
      state.areas = ['Cella PROVA'];
      await seed(t, state, 1);
      const lot = { id: 'lot-old', productId: 'p1', code: '261001', expiry: '2027-10-01', area: 'Cella PROVA', quantity: 0, blocked: 0 };
      const order = { id: 'order-old', customer: 'Bar PROVA', destination: 'Ritira', delivery: 'ritira', status: 'dispatched', lines: [{ lotId: 'lot-old', quantity: 6, shipped: 6 }],
        documents: [{ reference: 'DDT PROVA 3', at: '2026-10-01T09:00:00.000Z', quantities: [{ lotId: 'lot-old', quantity: 6 }] }], documentRef: 'DDT PROVA 3', closedAt: '2026-10-01T09:00:00.000Z',
        toProduce: [{ productId: 'p1', quantity: 2 }], waitAll: false };
      const insert = 'INSERT INTO workspace_archive (workspace_id, kind, id, day, ref, search, payload, archived_version) VALUES (?, ?, ?, ?, ?, ?, ?, 1)';
      await t.db.prepare(insert).bind('prima-colazione', 'order', 'order-old', '2026-10-01', '', 'bar prova', JSON.stringify(order)).run();
      await t.db.prepare(insert).bind('prima-colazione', 'lot', 'lot-old', '2026-10-01', 'p1|261001', '261001', JSON.stringify(lot)).run();
      const linked = await post({ type: 'order.document', orderId: 'order-old', documentRef: 'FATTURA PROVA 3' }, 1, 'request-late-invoice');
      assert.equal(linked.status, 200, linked.body.error);
      // The new document keeps the order in the hot state for 30 days: the stored copy is the cleaned one.
      assert.equal(Number((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE kind = 'order'"))[0].n), 0);
      const stored = (await get()).state.orders.find(o => o.id === 'order-old')!;
      assert.equal(stored.toProduce, undefined);
      assert.equal(stored.cancelNote, 'Da produrre annullato al caricamento (ordine chiuso dal programma di prima): PROVA-81 2 CRT');
      assert.equal(stored.documents.at(-1)!.reference, 'FATTURA PROVA 3');
    } finally { await t.close(); }
  });

  test(`[${engine}] transfer into an archived empty lot of the same code reuses that row`, async () => {
    const t = await (engine === 'sqlite' ? sqliteDb : miniflareDb)(); setEnv(t.db); const { post } = client(await routes());
    try {
      const state = initialState();
      state.products.push({ id: 'p1', code: 'P1', name: 'Articolo fittizio', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, inUse: true });
      state.areas = ['Area A', 'Area B'];
      state.lots.push({ id: 'la', productId: 'p1', code: 'X', expiry: '2099-12-31', area: 'Area A', quantity: 10, blocked: 0 }, { id: 'lb', productId: 'p1', code: 'X', expiry: '2099-12-31', area: 'Area B', quantity: 0, blocked: 0 });
      await seed(t, state, 1);
      await post({ type: 'lot.block', lotId: 'la', blocked: 0 }, 1, 'request-archive-lb');
      assert.equal(Number((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE id = 'lb'"))[0].n), 1);
      const moved = await post({ type: 'lot.transfer', lotId: 'la', quantity: 4, area: 'Area B' }, 2, 'request-transfer');
      assert.equal(moved.status, 200, moved.body.error);
      assert.deepEqual(moved.body.state.lots.map(l => [l.id, l.quantity]).sort(), [['la', 6], ['lb', 4]]);
      assert.equal(Number((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE id = 'lb'"))[0].n), 0);
    } finally { await t.close(); }
  });
}

test('[sqlite] backup tables are read in one transaction (no mixed backup under a concurrent commit)', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  try {
    const { exportBackup } = await import('../lib/server/backup.ts');
    type Stmt = { query: string; all: (...a: unknown[]) => unknown; first: (...a: unknown[]) => unknown; bind: (...a: unknown[]) => Stmt };
    const db = t.db as unknown as { batch: (s: Stmt[]) => Promise<unknown>; prepare: (q: string) => Stmt };
    const original = db.batch.bind(db); const originalPrepare = db.prepare.bind(db);
    const outside: string[] = []; const inBatch: string[] = [];
    db.batch = async s => { inBatch.push(...s.map(x => x.query)); return original(s); };
    db.prepare = q => { const stmt = originalPrepare(q); const track = (fn: (...a: unknown[]) => unknown) => (...a: unknown[]) => { if (/FROM workspace/.test(q)) outside.push(q); return fn(...a); }; stmt.all = track(stmt.all.bind(stmt)); stmt.first = track(stmt.first.bind(stmt)); return stmt; };
    await exportBackup(t.db);
    assert.deepEqual(outside, [], 'no table read outside the batch');
    assert.equal(inBatch.filter(q => /^SELECT/.test(q)).length, 5);
  } finally { await t.close(); }
});

test('[sqlite] Sites «Esporta archivio» → backup → restore into an empty database; the first save moves the log', async () => {
  const { sitesExportToBackup } = await import('../lib/server/sites-export.ts');
  const { restoreBackup } = await import('../lib/server/backup.ts');
  const legacy = initialState();
  legacy.products.push({ id: 'p1', code: '00123', name: 'Articolo fittizio', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 });
  legacy.lots.push({ id: 'l1', productId: 'p1', code: 'L1', expiry: '2099-12-31', area: 'Area A', quantity: 150, blocked: 0 });
  legacy.audit = [{ id: 'a1', at: '2026-11-10T08:00:00.000Z', action: 'lot.receive', detail: 'Carico manuale fittizio' }];
  const backup = await sitesExportToBackup({ exportedAt: '2026-11-13T12:00:00.000Z', version: 9, state: legacy });
  await assert.rejects(sitesExportToBackup({ version: 1 }), /non riconosciuto/);
  const t = await sqliteDb(); setEnv(t.db); const { post, get } = client(await routes());
  try {
    await restoreBackup(t.db, JSON.parse(JSON.stringify(backup)));
    const read = await get(); assert.equal(read.version, 9); assert.equal(read.state.lots[0].quantity, 150); assert.equal(read.recentAudit[0].detail, 'Carico manuale fittizio');
    assert.equal((await post({ type: 'lot.block', lotId: 'l1', blocked: 1 }, 9, 'request-after-migration')).status, 200);
    assert.equal(await count(t, 'workspace_audit'), 2); assert.equal(await count(t, 'workspace_snapshots'), 1);
  } finally { await t.close(); }
});
