/**
 * Pedane P11 (15/12/2026): GET /api/workspace/magazzino-vivo con un D1 di prova (node:sqlite con le migrazioni vere).
 * Criterio C16 (architetto.md v3.1): 401 senza accesso; interruttore spento = vuoto (V8); solo le righe di oggi (V10);
 * 101 letture in due giri, nessuna persa, nessun doppione (V12); due pagine aperte = stessi dati e nessun salvataggio
 * (V4); spia: nessuna query legge lo stato (colonna payload); V11 accesso del laboratorio (Cloudflare Access simulato come
 * tests/price-privacy.test.ts): legge, nessun prezzo, nessun salvataggio. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, romeDayStart, todayRome, type Action } from '../lib/domain.ts';
import { readDetail, type PalletRead } from '../lib/pallets.ts';
import { PEDANE } from '../lib/pedane-parole.ts';
import { priceKeysIn } from '../lib/price-privacy.ts';
import { resetAccessKeyCache } from '../lib/server/auth.ts';
import { LIVE_CONFIG_SQL, LIVE_SQL, parseMark, readLive } from '../lib/server/pallet-live.ts';
import { loadRoute, setEnv, sqliteDb, type TestDb } from './helpers/d1.ts';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
type Answer = { serverTime: string; version: number | null; letture: { id: string; at: string; action: string; detail: string; actor?: string }[]; dopo: string; error?: string };
const origin = 'https://stabilimento.example';
const owner = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
const WS = 'prima-colazione';

/** Spia sulle query: ogni SQL passato a prepare finisce in `seen`. */
function spy(t: TestDb) {
  const seen: string[] = []; const writes: string[] = [];
  const db = new Proxy(t.db, { get(target, key) {
    if (key === 'prepare') return (q: string) => { seen.push(q); if (!/^\s*SELECT/i.test(q)) writes.push(q); return target.prepare(q); };
    if (key === 'batch') return (...a: unknown[]) => { writes.push('batch'); return (target.batch as (...x: unknown[]) => unknown)(...a); };
    return Reflect.get(target, key);
  } }) as D1Database;
  return { db, seen, writes };
}
let n = 0;
async function row(t: TestDb, at: string, action: string, detail: string, actor: string | null = 'magazzino@esempio.it') {
  const id = `riga-${String(++n).padStart(5, '0')}`;
  await t.db.prepare('INSERT INTO workspace_audit (id, workspace_id, at, action, detail, actor, moves, version, continuation) VALUES (?, ?, ?, ?, ?, ?, NULL, 1, 0)').bind(id, WS, at, action, detail, actor).run();
  return id;
}
const read = (at: string, code: string, esito: PalletRead['esito'] = 'ok', extra: Partial<PalletRead> = {}): string => readDetail({ at, code, esito, ...extra });
const on = `${PEDANE.switchLabel}: ${PEDANE.switchOn}.`;
const off = `${PEDANE.switchLabel}: ${PEDANE.switchOff}.`;
const NOW = new Date();
const today = todayRome(NOW);
const t0 = Date.parse(romeDayStart(today));
const at = (min: number) => new Date(Math.min(t0 + min * 60_000, NOW.getTime() - 1000)).toISOString();

test('il segno «<at>|<id>»: rovinato = da mezzanotte', () => {
  assert.deepEqual(parseMark('2026-12-15T08:00:00.000Z|abc'), { at: '2026-12-15T08:00:00.000Z', id: 'abc' });
  for (const bad of ['', '|x', 'ieri|x', '2026-12-15T08:00:00.000Z', '2026-12-15|x', "2026-12-15T08:00:00.000Z|a|b"]) assert.equal(parseMark(bad), undefined, bad);
  assert.doesNotMatch(LIVE_SQL + LIVE_CONFIG_SQL, /payload/i, 'le query non toccano lo stato');
  assert.match(LIVE_SQL, /continuation = 0/); assert.match(LIVE_SQL, /LIMIT \?/);
});

test('V8 interruttore mai acceso: risposta vuota; spia: nessuna query legge lo stato, nessuna scrittura', async () => {
  const t = await sqliteDb();
  try {
    const s = spy(t);
    const a = await readLive(s.db, null, NOW);
    assert.deepEqual(a.letture, []);
    assert.equal(a.version, null);
    assert.ok(s.seen.length >= 2);
    for (const q of s.seen) assert.doesNotMatch(q, /payload/i, q);
    assert.deepEqual(s.writes, []);
  } finally { await t.close(); }
});

test('V1/V13: le righe pallet.* di oggi, in ordine, anche a metà gesto; le altre azioni no', async () => {
  const t = await sqliteDb();
  try {
    await row(t, at(1), 'pallet.config', on);
    await row(t, at(2), 'pallet.read', read(at(2), 'SPROVA125', 'ok', { o: '125' }));
    await row(t, at(3), 'lot.receive', 'Carico manuale di prova');
    await row(t, at(4), 'pallet.read', read(at(4), 'P2612150007'));
    const a = await readLive(t.db, null, NOW);
    assert.deepEqual(a.letture.map(r => r.action), ['pallet.read', 'pallet.read'], 'config e lot.receive fuori');
    assert.match(a.letture[0].detail, /^SPROVA125 · esito=ok/);
    assert.equal(a.letture[0].actor, 'magazzino@esempio.it');
    // Il giro dopo, dal segno: niente di nuovo.
    const b = await readLive(t.db, a.dopo, NOW);
    assert.deepEqual(b.letture, []);
    assert.equal(b.dopo, a.dopo);
    // Una lettura nuova arriva sola.
    const id = await row(t, at(5), 'pallet.read', read(at(5), 'P2612150091'));
    const c = await readLive(t.db, b.dopo, NOW);
    assert.deepEqual(c.letture.map(r => r.id), [id]);
  } finally { await t.close(); }
});

test('V8: spente oggi = vuoto, anche con letture di prima; riaccese = solo quelle dopo', async () => {
  const t = await sqliteDb();
  try {
    await row(t, at(1), 'pallet.config', on);
    await row(t, at(2), 'pallet.read', read(at(2), 'P2612150031'));
    await row(t, at(3), 'pallet.config', off);
    const a = await readLive(t.db, null, NOW);
    assert.deepEqual(a.letture, [], 'spente: vuoto');
    // Una pagina aperta prima dello spegnimento: nel giro c'è lo «spente» → vuoto.
    const first = (await t.raw('SELECT at, id FROM workspace_audit ORDER BY at, id LIMIT 1'))[0] as { at: string; id: string };
    const b = await readLive(t.db, `${first.at}|${first.id}`, NOW);
    assert.deepEqual(b.letture, []);
    await row(t, at(4), 'pallet.config', on);
    const id = await row(t, at(5), 'pallet.read', read(at(5), 'P2612150040'));
    const c = await readLive(t.db, null, NOW);
    assert.deepEqual(c.letture.map(r => r.id), [id], 'riaccese: solo dopo');
  } finally { await t.close(); }
});

test('V10: un nuovo giorno: solo le letture di oggi; un segno di ieri riparte da mezzanotte', async () => {
  const t = await sqliteDb();
  try {
    const yesterday = new Date(t0 - 60 * 60_000).toISOString();
    const old = await row(t, yesterday, 'pallet.read', read(yesterday, 'P2612140001'));
    const id = await row(t, at(10), 'pallet.read', read(at(10), 'P2612150001'));
    const a = await readLive(t.db, null, NOW);
    assert.deepEqual(a.letture.map(r => r.id), [id]);
    const b = await readLive(t.db, `${yesterday}|${old}`, NOW);
    assert.deepEqual(b.letture.map(r => r.id), [id]);
    assert.ok(addDays(today, -1) < today);
  } finally { await t.close(); }
});

test('V12: 101 letture dopo il segno arrivano in due giri, nessuna persa, nessun doppione (anche alla stessa ora)', async () => {
  const t = await sqliteDb();
  try {
    const ids: string[] = [];
    // 60 nello stesso salvataggio (stessa ora di riga, coda dell'iPad), poi 41 una per una.
    for (let i = 0; i < 60; i++) ids.push(await row(t, at(20), 'pallet.read', read(at(19), 'P26121500' + String(i).padStart(2, '0'))));
    for (let i = 0; i < 41; i++) ids.push(await row(t, at(21 + i), 'pallet.read', read(at(21 + i), 'P26121501' + String(i).padStart(2, '0'))));
    const a = await readLive(t.db, null, NOW);
    assert.equal(a.letture.length, 100);
    const b = await readLive(t.db, a.dopo, NOW);
    assert.equal(b.letture.length, 1);
    const got = [...a.letture, ...b.letture].map(r => r.id);
    assert.equal(new Set(got).size, 101);
    assert.deepEqual([...got].sort(), [...ids].sort());
    const c = await readLive(t.db, b.dopo, NOW);
    assert.deepEqual(c.letture, []);
  } finally { await t.close(); }
});

test('rotta vera: 401 senza accesso; V4 due pagine = stessi dati, nessuna scrittura; letture dal salvataggio vero', async () => {
  const t = await sqliteDb();
  try {
    setEnv(t.db);
    const live = await loadRoute<Route>('app/api/workspace/magazzino-vivo/route.ts');
    const ws = await loadRoute<Route>('app/api/workspace/route.ts');
    const none = await live.GET(new Request(origin + '/api/workspace/magazzino-vivo'));
    assert.equal(none.status, 401);
    const post = async (action: Action, expectedVersion: number) => (await ws.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify({ action, expectedVersion, requestId: crypto.randomUUID() }) }))).status;
    assert.equal(await post({ type: 'pallet.config', on: true } as Action, 0), 200);
    const r1: PalletRead = { at: new Date(Date.now() - 5_000).toISOString(), code: 'SPROVA125', esito: 'ok', o: '125' };
    const r2: PalletRead = { at: new Date(Date.now() - 4_000).toISOString(), code: 'P2612150007', esito: 'fermo', why: PEDANE.lotBlocked };
    assert.equal(await post({ type: 'pallet.read', read: r2, earlier: [r1] } as Action, 1), 200);
    const before = await t.raw('SELECT version FROM workspaces');
    const get = async () => (await live.GET(new Request(origin + '/api/workspace/magazzino-vivo', { headers: owner }))).json() as Promise<Answer>;
    const [a, b] = await Promise.all([get(), get()]);
    assert.deepEqual(a.letture, b.letture);
    // Revisione 89 (M7): una lettura pura non crea una versione nuova (resta la 1 del pallet.config).
    assert.equal(a.version, 1);
    assert.equal(a.letture.length, 2);
    assert.deepEqual(a.letture.map(r => r.detail).sort(), [readDetail(r1), readDetail(r2)].sort());
    assert.deepEqual(await t.raw('SELECT version FROM workspaces'), before, 'nessun salvataggio');
    const src = await (await import('node:fs/promises')).readFile(new URL('../app/api/workspace/magazzino-vivo/route.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(src, /export async function (POST|PUT|DELETE)/, 'solo GET');
  } finally { await t.close(); }
});

test('V11 accesso del laboratorio: legge le letture; nessun prezzo; né la rotta né la pagina salvano', async () => {
  // Cloudflare Access simulato come tests/price-privacy.test.ts: chiave RSA di prova, email di prova.
  const team = 'prova-team.cloudflareaccess.com'; const aud = 'aud-tag-di-prova-0123456789abcdef'; const site = 'https://gestionale.esempio.it';
  const LAB = 'laboratorio@esempio.it'; const ADMIN = 'ufficio@esempio.it';
  const b64url = (data: Uint8Array | string) => Buffer.from(data).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  const sign = async (email: string) => {
    const t = Math.floor(Date.now() / 1000);
    const head = b64url(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }));
    const body = b64url(JSON.stringify({ iss: `https://${team}`, aud: [aud], sub: 'utente-prova', email, exp: t + 600, iat: t }));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
  };
  resetAccessKeyCache();
  const t = await sqliteDb(); setEnv(t.db);
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input) === `https://${team}/cdn-cgi/access/certs` ? Response.json({ keys: [jwk] }) : original(input, init)) as typeof fetch;
  Object.assign((globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!, { AUTH_MODE: 'cloudflare-access', ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, ADMIN_EMAILS: ADMIN, LAB_EMAILS: LAB });
  try {
    const live = await loadRoute<Route>('app/api/workspace/magazzino-vivo/route.ts');
    const ws = await loadRoute<Route>('app/api/workspace/route.ts');
    const post = async (action: Action, expectedVersion: number) => (await ws.POST(new Request(site + '/api/workspace', { method: 'POST', headers: { 'cf-access-jwt-assertion': await sign(ADMIN), origin: site, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion, requestId: crypto.randomUUID() }) }))).status;
    assert.equal(await post({ type: 'pallet.config', on: true } as Action, 0), 200);
    const r1: PalletRead = { at: new Date(Date.now() - 5_000).toISOString(), code: 'SPROVA125', esito: 'ok', o: '125' };
    const r2: PalletRead = { at: new Date(Date.now() - 4_000).toISOString(), code: 'P2612150007', esito: 'fermo', why: PEDANE.lotBlocked };
    assert.equal(await post({ type: 'pallet.read', read: r2, earlier: [r1] } as Action, 1), 200);
    const before = await t.raw('SELECT version, updated_at FROM workspaces');
    const audit = await t.raw('SELECT COUNT(*) AS n FROM workspace_audit');
    const res = await live.GET(new Request(site + '/api/workspace/magazzino-vivo', { headers: { 'cf-access-jwt-assertion': await sign(LAB) } }));
    assert.equal(res.status, 200, 'il laboratorio legge Magazzino dal vivo');
    const text = await res.text(); const body = JSON.parse(text) as Answer;
    assert.equal(body.letture.length, 2);
    assert.deepEqual(priceKeysIn(body), [], 'nessuna chiave di prezzo');
    assert.doesNotMatch(text, /€|prezz|listin|sconto/i, 'nessun importo nel testo');
    assert.deepEqual(await t.raw('SELECT version, updated_at FROM workspaces'), before, 'nessun salvataggio');
    assert.deepEqual(await t.raw('SELECT COUNT(*) AS n FROM workspace_audit'), audit, 'nessuna riga nuova nello storico');
    // Un'email fuori da ADMIN_EMAILS e LAB_EMAILS non legge.
    const stranger = await live.GET(new Request(site + '/api/workspace/magazzino-vivo', { headers: { 'cf-access-jwt-assertion': await sign('altro@esempio.it') } }));
    assert.notEqual(stranger.status, 200);
    // La pagina non salva: nessun POST e nessun «method» nel componente.
    const page = await (await import('node:fs/promises')).readFile(new URL('../components/magazzino-vivo.tsx', import.meta.url), 'utf8');
    assert.doesNotMatch(page, /method\s*:|['"](POST|PUT|PATCH|DELETE)['"]/, 'la pagina non salva');
  } finally { globalThis.fetch = original; resetAccessKeyCache(); await t.close(); }
});
