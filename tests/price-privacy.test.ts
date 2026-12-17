/**
 * Riservatezza dei prezzi (architetto v4 R3, caso 35; correzioni v4.1, punto 5): il laboratorio non riceve nessun
 * prezzo, né listini, né prezzi degli ordini, né sconti dei clienti, in nessuna risposta dell'API; l'amministrazione sì.
 * Funzione pura stripPrices con una prova a caso (seme fisso, 400 casi) e prove delle rotte con l'accesso del
 * laboratorio (lettura, salvataggio, doppione, conflitto, archivio, storico, richiamo, ricerca per articolo). Solo dati
 * inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type Context, type State } from '../lib/domain.ts';
import { forRole, PRICE_KEYS, priceKeysIn, stripPrices } from '../lib/price-privacy.ts';
import { resetAccessKeyCache } from '../lib/server/auth.ts';
import { loadRoute, setEnv, sqliteDb, type TestDb } from './helpers/d1.ts';

let sequence = 0;
const now = new Date().toISOString();
const act = (state: State, action: Action, context: Context = {}) => applyAction(state, action, { now, id: () => `id-${++sequence}`, actor: 'Ufficio PROVA', ...context });

/** Stato con tutti i posti dove stanno prezzi: listini sull'articolo, listino e sconti sul cliente, ordine, nomi, elenco da sistemare. */
function pricedState(): State {
  // Listino acceso: con l'interruttore spento non si importa e il laboratorio riceve tutto come su main (listino-spento).
  let s = act(initialState(), { type: 'carichi.update', settings: { tsPriceEnabled: true } });
  s = act(s, { type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 50 } });
  s = act(s, { type: 'customer.add', customer: { code: '9001', name: 'Bar Listino PROVA', priceList: 3 } });
  s = act(s, { type: 'customer.prices', file: 'clienti-PROVA.csv', rows: [{ customerId: s.customers![0].id, discounts: [5, 2] }] });
  s = act(s, { type: 'carichi.update', settings: { priceListNames: { '3': 'Nome del listino PROVA' }, priceImportMap: { aCode: 'codice' } } });
  s = act(s, { type: 'catalog.prices', updatedAt: now.slice(0, 10), rows: [{ productId: s.products[0].id, lists: { '3': 3, '5': 3.2 }, vatRate: 10, tsUnit: 'CR' }],
    toFix: [{ row: 7, code: 'A003', name: 'Articolo PROVA', text: 'Unità di misura diversa: pz nel file, KG nel gestionale.' }] });
  s = act(s, { type: 'order.create', order: { customerId: s.customers![0].id, delivery: 'ritira', waitAll: false, lines: [{ productId: s.products[0].id, quantity: 4 }] } } as Action);
  return s;
}

test('stripPrices: lo stato con prezzi esce senza nessuna chiave di prezzo, il resto uguale, l’originale intatto', () => {
  const s = pricedState(); const before = JSON.stringify(s);
  const keys = priceKeysIn(s);
  for (const k of ['.products[0].priceLists', '.products[0].vatRate', '.customers[0].priceList', '.customers[0].discounts', '.orders[0].prices', '.carichi.priceListNames', '.priceListToFix'])
    assert.ok(keys.includes(k), `la prova parte con ${k}`);
  const out = stripPrices(s);
  assert.deepEqual(priceKeysIn(out), []);
  assert.equal(JSON.stringify(s), before, 'stripPrices non cambia l’oggetto ricevuto');
  assert.equal(out.orders[0].lines[0].quantity, 4); assert.equal(out.customers![0].name, 'Bar Listino PROVA');
  assert.equal(out.products[0].code, 'X01'); assert.equal(out.lots[0].quantity, 50);
  assert.ok(!JSON.stringify(out).includes('3.2'), 'nessun importo nel testo della risposta');
});

test('forRole: l’amministrazione riceve tutto, il laboratorio e un profilo sconosciuto niente prezzi', () => {
  const s = pricedState();
  assert.equal(forRole('amministrazione', s, true), s);
  assert.deepEqual(priceKeysIn(forRole('laboratorio', s, true)), []);
  assert.deepEqual(priceKeysIn(forRole('sconosciuto', s, true)), [], 'un profilo nuovo non vede prezzi finché non si decide');
  // Listino spento: la risposta resta com'è per tutti, come su main 8e04a3f (revisione del reparto del 17/12/2026).
  for (const role of ['amministrazione', 'laboratorio', 'sconosciuto']) assert.equal(forRole(role, s, false), s, role);
});

/** Generatore con seme fisso (mulberry32): stessi casi a ogni prova. */
function random(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('prova a caso (seme 20261214, 400 casi): nessuna chiave di prezzo a nessuna profondità, tutto il resto uguale', () => {
  const rnd = random(20261214); const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
  const keys = [...PRICE_KEYS, 'id', 'code', 'name', 'quantity', 'lines', 'orders', 'carried', 'carryovers', 'customers', 'note', 'priceListUpdatedAt', 'pricesAt', 'prezzo PROVA', '0'];
  const leaf = () => pick([1.5, 0, -2, 'PROVA', '', null, true, false, 3.2]);
  const tree = (depth: number): unknown => {
    if (depth <= 0 || rnd() < 0.25) return leaf();
    if (rnd() < 0.3) return Array.from({ length: Math.floor(rnd() * 4) }, () => tree(depth - 1));
    const o: Record<string, unknown> = {}; for (let i = Math.floor(rnd() * 5); i > 0; i--) o[pick(keys)] = tree(depth - 1); return o;
  };
  // Riferimento indipendente: JSON.stringify con un filtro sulle chiavi (gli indici degli array non sono mai chiavi di prezzo).
  const reference = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => PRICE_KEYS.has(k) ? undefined : v) ?? 'null');
  let withPrices = 0;
  for (let i = 0; i < 400; i++) {
    const input = tree(5); const before = JSON.stringify(input) ?? 'null';
    if (priceKeysIn(input).length) withPrices++;
    const out = stripPrices(input);
    assert.deepEqual(priceKeysIn(out), [], `caso ${i}`);
    assert.deepEqual(JSON.parse(JSON.stringify(out) ?? 'null'), reference(input), `caso ${i}: resto uguale`);
    assert.equal(JSON.stringify(input) ?? 'null', before, `caso ${i}: originale intatto`);
  }
  assert.ok(withPrices > 150, `i casi hanno davvero prezzi da togliere (${withPrices})`);
});

// ---- Rotte con l'accesso vero del laboratorio (Cloudflare Access simulato, come tests/carichi-api.test.ts) ----
type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
const team = 'prova-team.cloudflareaccess.com'; const aud = 'aud-tag-di-prova-0123456789abcdef'; const site = 'https://gestionale.esempio.it';
const LAB = 'laboratorio@esempio.it'; const ADMIN = 'ufficio@esempio.it';
async function accessKeys() {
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
  return { jwk, sign };
}

test('API: il laboratorio riceve 0 chiavi di prezzo da lettura, salvataggio, doppione, conflitto, archivio, storico, richiamo e ricerca per articolo; l’amministrazione le riceve', async () => {
  resetAccessKeyCache();
  const { jwk, sign } = await accessKeys();
  const t: TestDb = await sqliteDb(); setEnv(t.db);
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input) === `https://${team}/cdn-cgi/access/certs` ? Response.json({ keys: [jwk] }) : original(input, init)) as typeof fetch;
  Object.assign((globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!, { AUTH_MODE: 'cloudflare-access', ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, ADMIN_EMAILS: ADMIN, LAB_EMAILS: LAB });
  try {
    const s = pricedState();
    await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify(s), 3, '[]', '2026-01-01T00:00:00.000Z').run();
    const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
    const archive = await loadRoute<Route>('app/api/workspace/archive/route.ts');
    const history = await loadRoute<Route>('app/api/workspace/history/route.ts');
    const recall = await loadRoute<Route>('app/api/workspace/recall/route.ts');
    const get = async (route: Route, path: string, email: string) => { const res = await route.GET(new Request(site + path, { headers: { 'cf-access-jwt-assertion': await sign(email) } })); return { status: res.status, body: await res.json() as Record<string, unknown> }; };
    const post = async (email: string, action: Action, expectedVersion: number, requestId: string) => {
      const res = await workspace.POST(new Request(site + '/api/workspace', { method: 'POST', headers: { 'cf-access-jwt-assertion': await sign(email), origin: site, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion, requestId }) }));
      return { status: res.status, body: await res.json() as Record<string, unknown> };
    };
    // L'amministrazione vede i prezzi (stessa lettura).
    const admin = await get(workspace, '/api/workspace', ADMIN);
    assert.equal(admin.status, 200); assert.ok(priceKeysIn(admin.body).length >= 7, 'l’amministrazione riceve listini, sconti e prezzi');
    // Il laboratorio: lettura normale e leggera.
    for (const path of ['/api/workspace', '/api/workspace?leggero=1']) {
      const lab = await get(workspace, path, LAB);
      assert.equal(lab.status, 200, path); assert.equal(lab.body.role, 'laboratorio'); assert.deepEqual(priceKeysIn(lab.body), [], path);
      assert.equal((lab.body.state as State).orders.length, 1, 'il resto dello stato c’è');
    }
    // Salvataggio del laboratorio (azione permessa), poi lo stesso invio (doppione) e un invio con versione vecchia (conflitto).
    const lot = s.lots[0];
    const move: Action = { type: 'lot.transfer', lotId: lot.id, area: 'Cella 2 PROVA', quantity: 1 } as Action;
    const saved = await post(LAB, move, 3, 'req-prezzi-1');
    assert.equal(saved.status, 200, JSON.stringify(saved.body.error)); assert.deepEqual(priceKeysIn(saved.body), [], 'risposta del salvataggio');
    const again = await post(LAB, move, 3, 'req-prezzi-1');
    assert.equal(again.body.duplicate, true); assert.deepEqual(priceKeysIn(again.body), [], 'risposta del doppione');
    const stale = await post(LAB, move, 1, 'req-prezzi-2');
    assert.equal(stale.status, 409); assert.deepEqual(priceKeysIn(stale.body), [], 'risposta del conflitto');
    // Le altre letture.
    const productPath = `/api/workspace/recall?productId=${encodeURIComponent(s.products[0].id)}`;
    for (const [route, path] of [[archive, '/api/workspace/archive?kind=order'], [history, '/api/workspace/history'], [recall, '/api/workspace/recall?lot=261201'], [recall, productPath]] as const) {
      const lab = await get(route, path, LAB);
      assert.equal(lab.status, 200, path); assert.deepEqual(priceKeysIn(lab.body), [], path);
    }
    // Il richiamo per l'amministrazione resta com'era (stessa forma, nessun campo tolto).
    assert.equal((await get(recall, '/api/workspace/recall?lot=261201', ADMIN)).status, 200);
    const adminProduct = await get(recall, productPath, ADMIN);
    assert.equal(adminProduct.status, 200); assert.equal(adminProduct.body.kind, 'product', 'ricerca per articolo (F9) anche per l’amministrazione');
    // Listino spento (revisione del reparto del 17/12/2026): ogni lettura del laboratorio è uguale a quella
    // dell'amministrazione (a parte il profilo), come su main 8e04a3f dove nessuna risposta toglieva i prezzi.
    const row = await t.db.prepare('SELECT payload FROM workspaces WHERE id = ?').bind('prima-colazione').first<{ payload: string }>();
    const off = JSON.parse(row!.payload) as State; delete off.carichi!.tsPriceEnabled;
    await t.db.prepare('UPDATE workspaces SET payload = ? WHERE id = ?').bind(JSON.stringify(off), 'prima-colazione').run();
    for (const [route, path] of [[workspace, '/api/workspace'], [archive, '/api/workspace/archive?kind=order'], [history, '/api/workspace/history'], [recall, '/api/workspace/recall?lot=261201']] as const) {
      const lab = await get(route, path, LAB); const adm = await get(route, path, ADMIN);
      assert.equal(lab.status, 200, path);
      assert.deepEqual({ ...lab.body, role: undefined, generatedAt: undefined }, { ...adm.body, role: undefined, generatedAt: undefined }, path);
    }
    assert.ok(priceKeysIn((await get(workspace, '/api/workspace', LAB)).body).length > 0, 'spento: il laboratorio riceve lo stato com’è');
  } finally { globalThis.fetch = original; await t.close(); }
});
