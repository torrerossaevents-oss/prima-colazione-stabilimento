/**
 * Conteggio più immediato (A2 e A3, 17/12, consegna del PC reparto). A2: un heartbeat con lavorazione seguita o cartoni
 * diversi dalla riga salvata si salva già dopo 1 s (uguale: sempre 5 s), nella stessa scrittura condizionata. A3: la
 * risposta al heartbeat porta stateKey, l'impronta dell'archivio, che cambia all'Avvia e al cambio di IDENT.; il ponte
 * 1.4.6 la ignora (classifyResponse legge solo ok). Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRoute, miniflareDb, setEnv, sqliteDb } from './helpers/d1.ts';
import { classifyResponse } from '../bridge/core/transmitter.mjs';
import { VERSION_SQL } from '../lib/server/version.ts';
import type { Action, State } from '../lib/domain.ts';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
const origin = 'http://127.0.0.1';
const owner = { 'oai-authenticated-user-id': 'admin-prova', 'content-type': 'application/json' };

for (const engine of ['sqlite', 'd1'] as const) {
  test(`[${engine}] A2: cambiato si salva dopo 1 s, uguale dopo 5 s; hookedAt e cartonsChangedAt come nel contratto 1.2`, async () => {
    const t = await (engine === 'sqlite' ? sqliteDb : miniflareDb)(); setEnv(t.db);
    const devices = await loadRoute<Route>('app/api/devices/route.ts');
    const production = await loadRoute<Route>('app/api/devices/production/route.ts');
    try {
      const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...owner, origin }, body: '{"op":"create","name":"PC PROVA"}' }))).json() as { token: string };
      const bearer = { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' };
      const row = async () => { const r = (await t.raw('SELECT last_seen_at, payload FROM device_status'))[0]; return { seen: String(r.last_seen_at), payload: JSON.parse(String(r.payload)) as Record<string, unknown> }; };
      // L'ultimo heartbeat salvato è di ms fa (ora del server).
      const savedAgo = (ms: number) => t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind(new Date(Date.now() - ms).toISOString()).run();
      const at = '2026-12-17T08:00:00.000Z';
      const beat = async (session: { id: string; cartons: number } | null) => {
        const res = await production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: bearer, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at, bridgeVersion: '1.4.6', plc: { reachable: true, lastReadAt: at }, queueLength: 0, session }) }));
        assert.equal(res.status, 200); return ((await res.json()) as { status: { stored: boolean } }).status.stored;
      };
      assert.equal(await beat({ id: 'sess-1', cartons: 0 }), true, 'primo heartbeat');
      const hooked = (await row()).seen;
      // Cambiato dopo 1,5 s: si salva.
      await savedAgo(1_500);
      assert.equal(await beat({ id: 'sess-1', cartons: 1 }), true, 'un cartone in più dopo 1,5 s: salvato');
      let saved = await row(); const changed = saved.seen;
      assert.equal(saved.payload.hookedAt, hooked, 'stessa lavorazione: l’aggancio resta');
      assert.equal(saved.payload.cartonsChangedAt, changed, 'cartonsChangedAt = ora di questo heartbeat');
      // Uguale dopo 2 s: non si salva, niente cambia.
      await savedAgo(2_000); const before = (await row()).seen;
      assert.equal(await beat({ id: 'sess-1', cartons: 1 }), false, 'uguale dopo 2 s: non salvato');
      saved = await row(); assert.equal(saved.seen, before); assert.equal(saved.payload.cartonsChangedAt, changed);
      // Uguale dopo 5 s: si salva, cartonsChangedAt resta.
      await savedAgo(5_000);
      assert.equal(await beat({ id: 'sess-1', cartons: 1 }), true, 'uguale dopo 5 s: salvato');
      saved = await row(); assert.notEqual(saved.seen, before); assert.equal(saved.payload.cartonsChangedAt, changed, 'numero fermo: cartonsChangedAt non si muove'); assert.equal(saved.payload.hookedAt, hooked);
      // Cambiato dopo 0,5 s: non si salva; il heartbeat dopo, ancora diverso dalla riga salvata, si salva dopo 1 s.
      await savedAgo(500); const kept = await row();
      assert.equal(await beat({ id: 'sess-1', cartons: 2 }), false, 'cambiato dopo 0,5 s: non salvato');
      saved = await row(); assert.equal(saved.seen, kept.seen); assert.deepEqual(saved.payload.session, { id: 'sess-1', cartons: 1 });
      await savedAgo(1_000);
      assert.equal(await beat({ id: 'sess-1', cartons: 2 }), true, 'ancora diverso dalla riga salvata dopo 1 s: salvato');
      saved = await row(); assert.equal(saved.payload.cartonsChangedAt, saved.seen); assert.equal(saved.payload.hookedAt, hooked);
      // Lavorazione diversa (stesso numero) dopo 1,5 s: salvata, aggancio e cambio ripartono.
      await savedAgo(1_500);
      assert.equal(await beat({ id: 'sess-2', cartons: 2 }), true);
      saved = await row(); assert.equal(saved.payload.hookedAt, saved.seen); assert.equal(saved.payload.cartonsChangedAt, saved.seen);
      // La lavorazione si chiude (session null) dopo 1,5 s: salvata; senza lavorazione nessun aggancio.
      await savedAgo(1_500);
      assert.equal(await beat(null), true);
      saved = await row(); assert.equal(saved.payload.hookedAt, null); assert.equal(saved.payload.cartonsChangedAt, saved.seen);
      // Ancora senza lavorazione dopo 2 s: uguale, non si salva.
      await savedAgo(2_000);
      assert.equal(await beat(null), false);
    } finally { setEnv(t.db); await t.close(); }
  });

  test(`[${engine}] A3: stateKey nella risposta al heartbeat, cambia all’Avvia e al cambio di IDENT.; il ponte 1.4.6 conferma`, async () => {
    const t = await (engine === 'sqlite' ? sqliteDb : miniflareDb)();
    let failVersion = false;
    const db = { prepare: (q: string) => { if (failVersion && q === VERSION_SQL) throw new Error('prova: versione non leggibile'); return t.db.prepare(q); }, batch: (s: D1PreparedStatement[]) => t.db.batch(s) } as unknown as D1Database;
    setEnv(db);
    const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
    const devices = await loadRoute<Route>('app/api/devices/route.ts');
    const production = await loadRoute<Route>('app/api/devices/production/route.ts');
    let version = 0;
    const post = async (action: Action) => { const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: { ...owner, origin }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) })); const body = await res.json() as { state: State; version: number; error?: string }; assert.equal(res.status, 200, body.error); version = body.version; return body.state; };
    try {
      const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...owner, origin }, body: '{"op":"create","name":"PC PROVA"}' }))).json() as { token: string };
      const bearer = { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' };
      const beat = async () => {
        const res = await production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: bearer, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.4.6', plc: { reachable: true, lastReadAt: null }, queueLength: 0, session: null }) }));
        assert.equal(res.status, 200); const body = await res.json() as { ok: boolean; stateKey: unknown; status: Record<string, unknown> };
        assert.equal(classifyResponse(200, body).outcome, 'confermato', 'il ponte 1.4.6 conferma il heartbeat con stateKey');
        return body;
      };
      const empty = await beat();
      assert.equal(typeof empty.stateKey, 'string', 'archivio mai salvato: c’è comunque');
      // Intervalli di A2 dichiarati nella risposta al heartbeat e nella lettura del ponte (per lo strumento degli intervalli).
      assert.deepEqual((empty as unknown as { heartbeatGapMs: unknown }).heartbeatGapMs, { changed: 1_000, same: 5_000 });
      const read = await (await production.GET(new Request(origin + '/api/devices/production', { headers: bearer }))).json() as { heartbeatGapMs: unknown; activeSession: unknown };
      assert.deepEqual(read.heartbeatGapMs, { changed: 1_000, same: 5_000 }); assert.equal(read.activeSession, null);
      await post({ type: 'product.add', product: { code: '00123', name: 'Articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
      await post({ type: 'settings.update', settings: { productionArea: 'Cella' } });
      const idle = (await beat()).stateKey;
      assert.equal(typeof idle, 'string'); assert.notEqual(idle, empty.stateKey);
      assert.equal((await beat()).stateKey, idle, 'nessun salvataggio: stessa impronta');
      const state = await post({ type: 'production.start', ident: 'P1', code: '00123', operator: 'Operatore prova', lotCode: '261217', expiry: '2099-12-31', counting: 'device' });
      const started = (await beat()).stateKey;
      assert.notEqual(started, idle, 'cambia all’Avvia');
      assert.equal((await beat()).stateKey, started);
      await post({ type: 'production.ident', sessionId: state.sessions.find(s => s.status === 'active')!.id, ident: 'P2' });
      const changed = (await beat()).stateKey;
      assert.notEqual(changed, started, 'cambia al cambio di IDENT.');
      assert.equal(JSON.stringify(changed).includes('req-'), false, 'nessun identificativo di richiesta');
      // Versione non leggibile: il heartbeat si salva lo stesso, stateKey null (il ponte rilegge come oggi).
      failVersion = true;
      await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind('2000-01-01T00:00:00.000Z').run();
      const blind = await beat();
      assert.equal(blind.stateKey, null); assert.equal(blind.status.stored, true);
    } finally { setEnv(t.db); await t.close(); }
  });
}
