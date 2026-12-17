/**
 * Contratto ponte 1.2 lato server (docs/CONTRATTO-PONTE-SERVER.md, G1-2): hookedAt e cartonsChangedAt calcolati dalla riga
 * salvata prima; campi facoltativi del ponte nuovo puliti come il blocco printer; con il ponte 1.4.6 la riga di stato è
 * quella di prima più i due campi. Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRoute, miniflareDb, setEnv, sqliteDb } from './helpers/d1.ts';
import { classifyResponse } from '../bridge/core/transmitter.mjs';
import { VERSION_SQL } from '../lib/server/version.ts';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
const origin = 'http://127.0.0.1';
const admin = { 'oai-authenticated-user-id': 'admin-prova', 'content-type': 'application/json' };
const OLD = '2000-01-01T00:00:00.000Z';
/**
 * Riga che salvava il codice di prima di G1-2 (recordHeartbeat su main fino all'11/12/2026), per un heartbeat senza blocco
 * printer: copia letterale della sua conversione, per confrontare i VALORI e non solo le chiavi.
 */
function before146(b: Record<string, unknown>) {
  const plc = (b.plc && typeof b.plc === 'object' ? b.plc : {}) as Record<string, unknown>;
  const session = (b.session && typeof b.session === 'object' ? b.session : null) as Record<string, unknown> | null;
  const str = (v: unknown, max = 60) => typeof v === 'string' ? v.slice(0, max) : null;
  const int = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
  return { at: str(b.at, 40), bridgeVersion: str(b.bridgeVersion, 20), queueLength: int(b.queueLength), plc: { reachable: plc.reachable === true, lastReadAt: str(plc.lastReadAt, 40) }, session: session ? { id: str(session.id, 80), cartons: int(session.cartons) } : null, printer: null };
}

for (const engine of ['sqlite', 'd1'] as const) {
  test(`[${engine}] contratto 1.2: ponte 1.4.6 = riga di prima + hookedAt e cartonsChangedAt; calcolo dalla riga salvata prima; una sola lettura D1 in più`, async () => {
    const t = await (engine === 'sqlite' ? sqliteDb : miniflareDb)();
    const statements: string[] = [];
    const counted = { prepare: (q: string) => { statements.push(q); return t.db.prepare(q); }, batch: (s: D1PreparedStatement[]) => t.db.batch(s) } as unknown as D1Database;
    setEnv(counted);
    const devices = await loadRoute<Route>('app/api/devices/route.ts');
    const production = await loadRoute<Route>('app/api/devices/production/route.ts');
    const live = await loadRoute<Route>('app/api/workspace/live/route.ts');
    try {
      const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...admin, origin }, body: '{"op":"create","name":"PC PROVA"}' }))).json() as { token: string; device: { id: string; name: string } };
      const bearer = { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' };
      const row = async () => { const r = (await t.raw('SELECT last_seen_at, payload FROM device_status'))[0]; return { seen: String(r.last_seen_at), payload: JSON.parse(String(r.payload)) as Record<string, unknown> }; };
      // Oltre i 5 s tra due heartbeat. Prima aspetta che l'orologio superi l'ora salvata: il heartbeat dopo ha sempre un'ora diversa.
      const age = async () => {
        const last = (await row()).seen;
        while (new Date().toISOString() <= last) await new Promise(r => setTimeout(r, 1));
        await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind(OLD).run();
      };
      const beat = async (body: Record<string, unknown>) => {
        const res = await production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: bearer, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', ...body }) }));
        assert.equal(res.status, 200); return (await res.json()) as { ok: boolean; status: Record<string, unknown> & { stored: boolean } };
      };
      const readLive = async () => ((await (await live.GET(new Request(origin + '/api/workspace/live', { headers: admin }))).json()) as { live: Record<string, unknown> }).live;
      const at = '2026-12-11T08:00:00.000Z';
      // Heartbeat uguale a quello del ponte 1.4.6 (bridge/core/service.mjs, #transmit), con il blocco printer.
      const printer = { mode: 'automatica', state: 'pronta', message: null, templates: 3, lastSentAt: null, queueSuspect: null, lateWarning: null, lastJob: null };
      const v146 = (session: { id: string; cartons: number } | null) => ({ at, bridgeVersion: '1.4.6', plc: { reachable: true, lastReadAt: at }, queueLength: 0, session, printer });

      statements.length = 0;
      await beat(v146(null));
      // Lettura del token, lettura della riga di prima (una sola in più), versione dell'archivio per stateKey (A3, una riga
      // senza payload), scrittura condizionata.
      assert.deepEqual(statements.map(q => q.trim().split(/\s+/)[0]), ['SELECT', 'SELECT', 'SELECT', 'INSERT'], 'una lettura della riga di prima e una della versione per heartbeat');
      assert.equal(statements.filter(q => q === VERSION_SQL).length, 1, 'la versione senza payload (stateKey)');
      assert.equal(statements.filter(q => /payload/.test(q) && /workspaces/.test(q)).length, 0, 'mai il payload dell’archivio');
      let saved = await row();
      assert.deepEqual(Object.keys(saved.payload), ['at', 'bridgeVersion', 'queueLength', 'plc', 'session', 'printer', 'hookedAt', 'cartonsChangedAt'], 'stessa riga di prima più i due campi, nell’ordine di prima');
      assert.deepEqual(saved.payload.plc, { reachable: true, lastReadAt: at });
      assert.equal(saved.payload.hookedAt, null, 'senza lavorazione nessun aggancio');
      assert.equal(saved.payload.cartonsChangedAt, saved.seen, 'primo heartbeat: l’ora del server di quel heartbeat');
      const first = await readLive();
      assert.deepEqual(Object.keys(first).sort(), ['at', 'bridgeVersion', 'cartons', 'cartonsChangedAt', 'hookedAt', 'lastSeenAt', 'plcReachable', 'printer', 'queueLength', 'sessionId'], 'con il ponte 1.4.6 nessun campo nuovo oltre i due');
      assert.equal(JSON.stringify(first).includes(created.device.id), false, 'nessun identificativo del dispositivo nel dato dal vivo');
      assert.equal(JSON.stringify(first).includes('PC PROVA'), false, 'nessun nome del dispositivo nel dato dal vivo');

      // Aggancio: lavorazione nuova → hookedAt e cartonsChangedAt ripartono.
      await age(); await beat(v146({ id: 'sess-1', cartons: 0 }));
      saved = await row(); const hooked = String(saved.payload.hookedAt);
      assert.equal(hooked, saved.seen); assert.equal(saved.payload.cartonsChangedAt, saved.seen);
      // Stessa lavorazione, stesso numero: restano uguali.
      await age(); await beat(v146({ id: 'sess-1', cartons: 0 }));
      saved = await row();
      assert.equal(saved.payload.hookedAt, hooked); assert.equal(saved.payload.cartonsChangedAt, hooked, 'numero fermo: cartonsChangedAt non si muove');
      assert.notEqual(saved.seen, hooked);
      // Il numero cambia: cartonsChangedAt = ora di quel heartbeat; l'aggancio resta.
      await age(); await beat(v146({ id: 'sess-1', cartons: 3 }));
      saved = await row(); const changed = saved.seen;
      assert.equal(saved.payload.hookedAt, hooked); assert.equal(saved.payload.cartonsChangedAt, changed);
      // Un heartbeat entro 1 s non viene salvato e non cambia niente, anche con un numero diverso (A2: con un cambio 1 s, senza 5 s).
      const skipped = await beat(v146({ id: 'sess-1', cartons: 9 }));
      assert.equal(skipped.status.stored, false);
      saved = await row(); assert.equal(saved.payload.cartonsChangedAt, changed); assert.deepEqual(saved.payload.session, { id: 'sess-1', cartons: 3 });
      await age(); await beat(v146({ id: 'sess-1', cartons: 3 }));
      saved = await row(); assert.equal(saved.payload.cartonsChangedAt, changed, 'stesso numero di quello salvato: resta');
      // Lavorazione diversa con lo stesso numero: cambia anche così.
      await age(); await beat(v146({ id: 'sess-2', cartons: 3 }));
      saved = await row(); assert.equal(saved.payload.hookedAt, saved.seen); assert.equal(saved.payload.cartonsChangedAt, saved.seen);
      // Riga di prima senza i due campi (salvata prima della pubblicazione): si parte dall'ora di questo heartbeat.
      await t.db.prepare('UPDATE device_status SET last_seen_at = ?, payload = ?').bind(OLD, JSON.stringify({ at, bridgeVersion: '1.4.6', queueLength: 0, plc: { reachable: true, lastReadAt: at }, session: { id: 'sess-2', cartons: 3 }, printer: null })).run();
      await beat(v146({ id: 'sess-2', cartons: 3 }));
      saved = await row(); assert.equal(saved.payload.hookedAt, saved.seen); assert.equal(saved.payload.cartonsChangedAt, saved.seen);
      const liveNow = await readLive();
      assert.equal(liveNow.hookedAt, saved.seen); assert.equal(liveNow.cartonsChangedAt, saved.seen);
      // La lavorazione si chiude (session null): niente aggancio, cartonsChangedAt = ora di quel heartbeat.
      await age(); await beat(v146(null));
      saved = await row(); const closed = saved.seen;
      assert.equal(saved.payload.hookedAt, null); assert.equal(saved.payload.cartonsChangedAt, closed);
      // Ancora senza lavorazione: cartonsChangedAt resta.
      await age(); await beat(v146(null));
      saved = await row();
      assert.equal(saved.payload.hookedAt, null); assert.equal(saved.payload.cartonsChangedAt, closed, 'ancora senza lavorazione: resta');
      assert.notEqual(saved.seen, closed);
      // Riga salvata illeggibile: nessun errore, il heartbeat si salva e i due campi partono dall'ora di questo heartbeat.
      await t.db.prepare('UPDATE device_status SET last_seen_at = ?, payload = ?').bind(OLD, '{not json').run();
      assert.equal((await beat(v146({ id: 'sess-3', cartons: 7 }))).status.stored, true);
      saved = await row(); assert.equal(saved.payload.hookedAt, saved.seen); assert.equal(saved.payload.cartonsChangedAt, saved.seen);
      // Ponte 1.4.6 con la stampa «spenta»: il heartbeat non ha il blocco printer (bridge/core/service.mjs, #transmit).
      // La risposta ha ok:true, l'unico campo che il ponte 1.4.6 legge (classifyResponse); la riga ha gli stessi VALORI
      // del codice di prima, nello stesso ordine, più le due ore.
      const spenta = { at, bridgeVersion: '1.4.6', plc: { reachable: false, lastReadAt: null }, queueLength: 2, session: { id: 'sess-4', cartons: 41 } };
      await age(); const answer = await beat(spenta);
      assert.equal(answer.ok, true); assert.equal(classifyResponse(200, answer).outcome, 'confermato', 'il ponte 1.4.6 conferma il heartbeat');
      saved = await row();
      const { hookedAt: hooked4, cartonsChangedAt: changed4, ...rest } = saved.payload;
      assert.deepEqual(rest, before146(spenta), 'stessi valori del codice di prima');
      assert.deepEqual(Object.keys(rest), Object.keys(before146(spenta)), 'stesso ordine del codice di prima');
      assert.equal(hooked4, saved.seen); assert.equal(changed4, saved.seen);
    } finally { setEnv(t.db); await t.close(); }
  });
}

for (const engine of ['sqlite', 'd1'] as const) test(`[${engine}] contratto 1.2: campi del ponte nuovo puliti (fuori formato → null, testi tagliati, capability sconosciute scartate), assenti = non noti, 413 oltre 16.000 byte`, async () => {
  const t = await (engine === 'sqlite' ? sqliteDb : miniflareDb)(); setEnv(t.db);
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  const live = await loadRoute<Route>('app/api/workspace/live/route.ts');
  try {
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...admin, origin }, body: '{"op":"create","name":"PC PROVA"}' }))).json() as { token: string };
    const bearer = { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' };
    const post = (body: unknown) => production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: bearer, body: JSON.stringify(body) }));
    const payload = async () => JSON.parse(String((await t.raw('SELECT payload FROM device_status'))[0].payload)) as Record<string, unknown>;
    const at = '2026-12-11T10:19:00.000Z';
    const full = {
      eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at, bridgeVersion: '1.4.8', queueLength: 1,
      plc: { reachable: true, lastReadAt: at, sensors: { a: { covered: true, since: at, extra: 'x' }, b: { covered: false, since: null } }, total: 5414 },
      session: { id: 'sess-1', cartons: 120 },
      capabilities: ['closePending', 'sensors', 'unattributed', 'total', 'anom', 'lastClose', 'clockSkew', 'bridgeStartedAt', 'sensors', 'suono', 7, 'restart'],
      closePending: { requestValue: 4, since: at, sessionId: 'sess-1', sensors: { a: true, b: false }, extra: 'scartato' },
      unattributed: { count: 32, firstAt: '2026-12-11T11:23:00.000Z', lastAt: '2026-12-11T11:40:00.000Z' },
      anom: { total: 12, atFollow: 10 },
      lastClose: { sessionId: 'sess-0', anomDelta: 2, waitedMs: 420000 },
      clockSkewMs: -1500,
      bridgeStartedAt: '2026-12-11T06:00:00.000Z',
      restart: { at, clean: false }, labelStop: true, printer: { mode: 'spenta', halt: true },
    };
    assert.equal((await post(full)).status, 200);
    let p = await payload();
    assert.deepEqual(p.capabilities, ['closePending', 'sensors', 'unattributed', 'total', 'anom', 'lastClose', 'clockSkew', 'bridgeStartedAt'], 'elenco chiuso, senza doppioni');
    assert.deepEqual(p.closePending, { requestValue: 4, since: at, sessionId: 'sess-1', sensors: { a: true, b: false } });
    assert.deepEqual((p.plc as Record<string, unknown>).sensors, { a: { covered: true, since: at }, b: { covered: false, since: null } });
    assert.equal((p.plc as Record<string, unknown>).total, 5414);
    assert.deepEqual(p.unattributed, { count: 32, firstAt: '2026-12-11T11:23:00.000Z', lastAt: '2026-12-11T11:40:00.000Z' });
    assert.deepEqual(p.anom, { total: 12, atFollow: 10 });
    assert.deepEqual(p.lastClose, { sessionId: 'sess-0', anomDelta: 2, waitedMs: 420000 });
    assert.equal(p.clockSkewMs, -1500); assert.equal(p.bridgeStartedAt, '2026-12-11T06:00:00.000Z');
    for (const key of ['restart', 'labelStop']) assert.equal(key in p, false, `${key} non fa parte del contratto 1.2`);
    assert.equal('halt' in (p.printer as Record<string, unknown>), false, 'printer.halt aspetta Teo');
    const l = ((await (await live.GET(new Request(origin + '/api/workspace/live', { headers: admin }))).json()) as { live: Record<string, unknown> }).live;
    assert.deepEqual(l.sensors, { a: { covered: true, since: at }, b: { covered: false, since: null } });
    assert.equal(l.total, 5414); assert.deepEqual(l.closePending, p.closePending); assert.deepEqual(l.unattributed, p.unattributed);
    assert.deepEqual(l.capabilities, p.capabilities); assert.deepEqual(l.lastClose, p.lastClose); assert.equal(l.clockSkewMs, -1500);

    // Fuori formato → null; testi tagliati. Ore: solo ISO completa con data, ora e fuso, e un giorno che esiste.
    await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind(OLD).run();
    assert.equal((await post({
      eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at, bridgeVersion: '1.4.8',
      plc: { reachable: true, lastReadAt: at, sensors: { a: { covered: true, since: '2026-12-11' }, b: { covered: 'no', since: '2026-12-11T11:19:00+01:00' } }, total: -3 },
      session: { id: 'sess-1', cartons: 120 },
      capabilities: 'sensors',
      closePending: { requestValue: 1.5, since: 'ieri', sessionId: 'x'.repeat(200), sensors: { a: 'sì', b: null } },
      unattributed: { count: 'tanti', firstAt: '2026-02-31T10:00:00.000Z', lastAt: '2026-12-11T10:19' },
      anom: [], lastClose: { sessionId: 12, anomDelta: -1, waitedMs: 2 ** 60 },
      clockSkewMs: 86_400_001, bridgeStartedAt: '11/12/2026 07:00',
    })).status, 200);
    p = await payload();
    assert.deepEqual((p.plc as Record<string, unknown>).sensors, { a: { covered: true, since: null }, b: { covered: null, since: '2026-12-11T11:19:00+01:00' } }, 'solo data → null; ora con fuso → resta');
    assert.equal((p.plc as Record<string, unknown>).total, null);
    assert.equal(p.capabilities, null);
    assert.deepEqual(p.closePending, { requestValue: null, since: null, sessionId: 'x'.repeat(80), sensors: { a: null, b: null } });
    assert.deepEqual(p.unattributed, { count: null, firstAt: null, lastAt: null }, '31 febbraio e ora senza fuso → null');
    assert.equal(p.anom, null); assert.deepEqual(p.lastClose, { sessionId: null, anomDelta: null, waitedMs: null });
    assert.equal(p.clockSkewMs, null); assert.equal(p.bridgeStartedAt, null, 'data all’italiana, anche se leggibile → null');
    // closePending che non è né null né un oggetto: non noto, non scritto (null vorrebbe dire «nessun CHIUDI in attesa»).
    for (const odd of ['sì', 3, true, []]) {
      await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind(OLD).run();
      assert.equal((await post({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at, bridgeVersion: '1.4.8', plc: { reachable: true, lastReadAt: at }, session: null, capabilities: ['closePending'], closePending: odd })).status, 200);
      p = await payload(); assert.equal('closePending' in p, false, `closePending ${JSON.stringify(odd)}: non scritto`);
      const l2 = ((await (await live.GET(new Request(origin + '/api/workspace/live', { headers: admin }))).json()) as { live: Record<string, unknown> }).live;
      assert.equal('closePending' in l2, false, `closePending ${JSON.stringify(odd)}: assente anche nel dato dal vivo`);
    }
    // closePending: null = nessun CHIUDI in attesa (noto); campo assente = non noto (non scritto).
    await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind(OLD).run();
    assert.equal((await post({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at, bridgeVersion: '1.4.8', plc: { reachable: true, lastReadAt: at }, session: null, capabilities: ['closePending'], closePending: null })).status, 200);
    p = await payload(); assert.equal(p.closePending, null); assert.equal('unattributed' in p, false); assert.equal('sensors' in (p.plc as Record<string, unknown>), false);
    // Corpo oltre 16.000 byte: 413 come oggi, niente salvato.
    const before = await payload();
    assert.equal((await post({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at, capabilities: ['x'.repeat(16_100)] })).status, 413);
    assert.deepEqual(await payload(), before);
  } finally { await t.close(); }
});

for (const engine of ['sqlite', 'd1'] as const) test(`[${engine}] contratto 1.2: errore D1 sulla lettura della riga di prima → 500, heartbeat non salvato, nessun «token rifiutato»`, async () => {
  const t = await (engine === 'sqlite' ? sqliteDb : miniflareDb)();
  let broken = false;
  // Solo la lettura nuova di G1-2 fallisce: il controllo del token e la scrittura restano quelli veri.
  const db = { prepare: (q: string) => broken && q.trim().startsWith('SELECT payload FROM device_status') ? { bind: () => ({ first: async () => { throw new Error('D1 non disponibile (prova)'); } }) } : t.db.prepare(q), batch: (s: D1PreparedStatement[]) => t.db.batch(s) } as unknown as D1Database;
  setEnv(db);
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  try {
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...admin, origin }, body: '{"op":"create","name":"PC PROVA"}' }))).json() as { token: string };
    const bearer = { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' };
    const at = '2026-12-11T09:00:00.000Z';
    const heartbeat = (cartons: number) => production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: bearer, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at, bridgeVersion: '1.4.6', plc: { reachable: true, lastReadAt: at }, queueLength: 0, session: { id: 'sess-1', cartons } }) }));
    assert.equal((await heartbeat(5)).status, 200);
    await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind(OLD).run(); // il prossimo si salverebbe
    const before = await t.raw('SELECT last_seen_at, payload FROM device_status');
    broken = true;
    const failed = await heartbeat(9);
    assert.equal(failed.status, 500);
    assert.notEqual(failed.status, 401);
    assert.equal(classifyResponse(failed.status, await failed.json()).outcome, 'ritenta', 'il ponte 1.4.6 ritenta da solo: nessun «token rifiutato»');
    assert.deepEqual(await t.raw('SELECT last_seen_at, payload FROM device_status'), before, 'heartbeat non salvato');
    broken = false;
    assert.equal((await heartbeat(9)).status, 200, 'tornato l’archivio, il heartbeat si salva di nuovo');
    assert.deepEqual((JSON.parse(String((await t.raw('SELECT payload FROM device_status'))[0].payload)) as { session: unknown }).session, { id: 'sess-1', cartons: 9 });
  } finally { setEnv(t.db); await t.close(); }
});
