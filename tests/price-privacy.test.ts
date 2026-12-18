/**
 * Riservatezza dei prezzi (architetto v4 R3, caso 35; correzioni v4.1, punto 5): il laboratorio non riceve nessun
 * prezzo, né listini, né prezzi degli ordini, né sconti dei clienti, in nessuna risposta dell'API; l'amministrazione sì.
 * Funzione pura stripPrices con una prova a caso (seme fisso, 400 casi) e prove delle rotte con l'accesso del
 * laboratorio (lettura, salvataggio, doppione, conflitto, archivio, storico, richiamo, ricerca per articolo). Pezzo G3:
 * le stesse rotte su uno stato passato per tutta la catena A-D (conferma del carico con pedane e mezzo, documento,
 * scarico automatico, lotto partito diverso, riporti, prezzo cambiato a mano, ordine e lotti in archivio), più live e
 * ricevuta: 0 chiavi di prezzo, nessun importo nel testo, nessun indizio dalla ricerca, e una scrittura del laboratorio
 * non cancella i prezzi che non vede. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, applyAction, initialState, orderSheetCode, todayRome, LEGACY_PRICE_FIELDS, type Action, type Context, type LoadPallet, type State } from '../lib/domain.ts';
import { forRole, newPriceKeysIn, PRICE_KEYS, priceKeysIn, stripPrices } from '../lib/price-privacy.ts';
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
  // Listino spento: l'amministrazione riceve tutto; il laboratorio quello che riceveva su main (revisione del reparto
  // del 17/12/2026), mai i dati nuovi del listino rimasti da quando era acceso (seconda revisione, PR #86).
  assert.equal(forRole('amministrazione', s, false), s);
  for (const role of ['laboratorio', 'sconosciuto']) assert.deepEqual(priceKeysIn(forRole(role, s, false)), [], role);
});

/** Campo di prima del listino 5 (i nomi dei campi non si scrivono nelle prove: tests/listino.test.ts). */
const LIST5 = Object.keys(LEGACY_PRICE_FIELDS).find(k => LEGACY_PRICE_FIELDS[k as keyof typeof LEGACY_PRICE_FIELDS] === '5') as keyof typeof LEGACY_PRICE_FIELDS;

/** Stato come su main: un articolo con i tre prezzi di prima, un cliente, un ordine. Niente dati del listino. */
function mainState(): State {
  let s = act(initialState(), { type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, ...Object.fromEntries(Object.keys(LEGACY_PRICE_FIELDS).map((k, i) => [k, 3 + i / 10])) } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 50 } });
  s = act(s, { type: 'customer.add', customer: { code: '9001', name: 'Bar PROVA' } });
  return act(s, { type: 'order.create', order: { customerId: s.customers![0].id, delivery: 'ritira', waitAll: false, lines: [{ productId: s.products[0].id, quantity: 4 }] } } as Action);
}
const legacyIn = (v: unknown) => JSON.stringify(v ?? null).match(new RegExp(`"(${Object.keys(LEGACY_PRICE_FIELDS).join('|')})"`, 'g')) ?? [];

test('forRole, seconda revisione del reparto (PR #86): i dati nuovi del listino mai al laboratorio, qualunque sia l’interruttore', () => {
  // 1) Listino mai acceso: uguale a main (i tre prezzi di prima compresi).
  const never = mainState(); assert.equal(legacyIn(never).length, 3, 'la prova parte con i tre prezzi di prima');
  assert.deepEqual(forRole('laboratorio', never, false), never, 'mai acceso: come main');
  // 2) Acceso: il laboratorio senza i dati nuovi (e, come oggi, senza nessun prezzo).
  const on = pricedState(); assert.ok(priceKeysIn(on).length >= 7);
  assert.deepEqual(priceKeysIn(forRole('laboratorio', on, true)), []);
  // 3) Acceso poi spento con i dati rimasti: il laboratorio senza i dati nuovi; i tre prezzi di prima restano come su main.
  const left = { ...on, carichi: { ...on.carichi, tsPriceEnabled: undefined }, products: on.products.map(p => ({ ...p, [LIST5]: 3.2 })) } as State;
  const lab = forRole('laboratorio', left, false);
  assert.deepEqual(newPriceKeysIn(lab), [], 'spento dopo acceso: niente listini, sconti, prezzi degli ordini');
  assert.equal(lab.products[0][LIST5], 3.2, 'il prezzo di prima resta come su main');
  assert.equal(lab.orders.length, 1); assert.equal(lab.customers![0].name, 'Bar Listino PROVA');
  // 4) Amministrazione: riceve tutto, acceso o spento.
  assert.equal(forRole('amministrazione', left, false), left); assert.equal(forRole('amministrazione', on, true), on);
});

test('prova a caso (seme 20261217, 400 casi): forRole per ogni profilo e interruttore', () => {
  const rnd = random(20261217); const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
  const keys = [...PRICE_KEYS, 'id', 'code', 'name', 'quantity', 'lines', 'orders', 'carried', 'carryovers', 'customers', 'products', 'state', 'tsPriceEnabled', 'epalValueCents', '0'];
  const leaf = () => pick([1.5, 0, -2, 'PROVA', '', null, true, false, 3.2]);
  const tree = (depth: number): unknown => {
    if (depth <= 0 || rnd() < 0.25) return leaf();
    if (rnd() < 0.3) return Array.from({ length: Math.floor(rnd() * 4) }, () => tree(depth - 1));
    const o: Record<string, unknown> = {}; for (let i = Math.floor(rnd() * 5); i > 0; i--) o[pick(keys)] = tree(depth - 1); return o;
  };
  // Riferimento indipendente: JSON.stringify con un filtro; a listino spento si tolgono solo le chiavi che main non aveva.
  const legacy = new Set(Object.keys(LEGACY_PRICE_FIELDS));
  const without = (x: unknown, drop: (k: string) => boolean) => JSON.parse(JSON.stringify(x, (k, v) => k && drop(k) ? undefined : v) ?? 'null');
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x) ?? 'null');
  let withNew = 0; let withLegacy = 0;
  for (let i = 0; i < 400; i++) {
    const input = tree(5); const before = JSON.stringify(input) ?? 'null';
    if (newPriceKeysIn(input).length) withNew++; if (legacyIn(input).length) withLegacy++;
    for (const role of ['laboratorio', 'sconosciuto']) {
      assert.deepEqual(plain(forRole(role, input, false)), without(input, k => PRICE_KEYS.has(k) && !legacy.has(k)), `caso ${i} ${role} spento`);
      assert.deepEqual(plain(forRole(role, input, true)), without(input, k => PRICE_KEYS.has(k)), `caso ${i} ${role} acceso`);
      assert.deepEqual(newPriceKeysIn(forRole(role, input, false)), [], `caso ${i} ${role}: mai i dati nuovi`);
    }
    for (const on of [false, true]) assert.equal(forRole('amministrazione', input, on), input, `caso ${i} amministrazione`);
    assert.equal(JSON.stringify(input) ?? 'null', before, `caso ${i}: originale intatto`);
  }
  assert.ok(withNew > 150 && withLegacy > 30, `i casi hanno davvero dati da togliere (${withNew}) e prezzi di prima da tenere (${withLegacy})`);
});

/** Generatore con seme fisso (mulberry32): stessi casi a ogni prova. */
function random(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('prova a caso (seme 20261214, 400 casi): nessuna chiave di prezzo a nessuna profondità, tutto il resto uguale', () => {
  const rnd = random(20261214); const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
  const keys = [...PRICE_KEYS, 'id', 'code', 'name', 'quantity', 'lines', 'orders', 'carried', 'carryovers', 'customers', 'note', 'tsPriceEnabled', 'epalValueCents', 'prezzo PROVA', '0'];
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
    // Listino acceso e poi rispento con i dati rimasti (seconda revisione del reparto, PR #86): ogni lettura del
    // laboratorio è quella dell'amministrazione senza i dati nuovi del listino (listini, sconti, prezzi degli ordini);
    // i tre prezzi di prima restano, come su main 8e04a3f.
    const row = await t.db.prepare('SELECT payload FROM workspaces WHERE id = ?').bind('prima-colazione').first<{ payload: string }>();
    const off = JSON.parse(row!.payload) as State; delete off.carichi!.tsPriceEnabled; off.products[0][LIST5] = 3.2;
    await t.db.prepare('UPDATE workspaces SET payload = ? WHERE id = ?').bind(JSON.stringify(off), 'prima-colazione').run();
    const legacy = new Set(Object.keys(LEGACY_PRICE_FIELDS));
    const onlyMain = (v: unknown) => JSON.parse(JSON.stringify(v, (k, val) => k === 'role' || k === 'generatedAt' || (PRICE_KEYS.has(k) && !legacy.has(k)) ? undefined : val));
    for (const [route, path] of [[workspace, '/api/workspace'], [workspace, '/api/workspace?leggero=1'], [archive, '/api/workspace/archive?kind=order'], [history, '/api/workspace/history'], [recall, '/api/workspace/recall?lot=261201'], [recall, productPath]] as const) {
      const lab = await get(route, path, LAB); const adm = await get(route, path, ADMIN);
      assert.equal(lab.status, 200, path);
      assert.deepEqual(newPriceKeysIn(lab.body), [], `${path}: spento dopo acceso, niente dati nuovi del listino`);
      assert.deepEqual(onlyMain(lab.body), onlyMain(adm.body), `${path}: il resto come l’amministrazione`);
    }
    const labOff = (await get(workspace, '/api/workspace', LAB)).body.state as State;
    assert.equal(labOff.products[0][LIST5], 3.2, 'spento: il prezzo di prima arriva come su main');
    assert.ok(newPriceKeysIn((await get(workspace, '/api/workspace', ADMIN)).body).length >= 7, 'l’amministrazione riceve ancora tutto');
  } finally { globalThis.fetch = original; await t.close(); }
});

// ---- Pezzo G3: tutte le risposte con lo stato della catena A-D (caso 35, criterio 3 del giudice del listino) ----
/** Prezzi che non si confondono con altri numeri: nella risposta del laboratorio non devono comparire in nessuna forma. */
const PRICE_X = 7.391; const PRICE_Y = 13.457; const PRICE_HAND = 21.913;
const PRICE_TEXTS = ['7.391', '7,391', '7,39', '13.457', '13,457', '13,46', '21.913', '21,913', '21,91'];
const priceTextsIn = (body: unknown) => { const t = JSON.stringify(body); return PRICE_TEXTS.filter(x => t.includes(x)); };

/**
 * Stato passato per tutta la catena: 60 giorni fa l'ordine A (consegniamo noi) con conferma del carico, pedane e mezzo,
 * documento emesso, scarico automatico e lotto partito diverso; oggi l'ordine B con «parte subito e riporta il resto»
 * (riporto in attesa, con il prezzo), l'ordine C che prende il riporto e ha un prezzo cambiato a mano, B confermato.
 */
function chainState() {
  const today = todayRome(); const old = addDays(today, -60);
  let seq = 0; let s = initialState();
  const run = (a: Action, day: string, h: number) => { s = applyAction(s, a, { now: `${day}T${String(h).padStart(2, '0')}:00:00.000Z`, id: () => `${(++seq).toString(16).padStart(8, '0')}-g3`, actor: 'Ufficio PROVA' }); };
  run({ type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, old, 6);
  run({ type: 'product.add', product: { code: 'Y02', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, old, 6);
  const [x, y] = s.products;
  // Listino spento di base (flusso-g5): catalog.prices, customer.prices e order.price si accettano solo acceso (unione 17/12).
  run({ type: 'carichi.update', settings: { tsPriceEnabled: true } }, old, 6);
  run({ type: 'catalog.prices', updatedAt: old, rows: [{ productId: x.id, lists: { '5': PRICE_X }, vatRate: 10, tsUnit: 'CR' }, { productId: y.id, lists: { '5': PRICE_Y }, vatRate: 10, tsUnit: 'CR' }] }, old, 6);
  // Scarico automatico al numero acceso: dalla revisione #78 (difetto 6) è spento di base e la catena lo usa per l'ordine A.
  run({ type: 'carichi.update', settings: { carryEnabled: true, priceListNames: { '5': 'Listino cinque PROVA' }, defaultPriceList: 5, autoUnload: true } }, old, 6);
  run({ type: 'customer.add', customer: { code: '9201', name: 'Market Catena PROVA', delivery: 'noi', priceList: 5, addresses: [{ address: 'Via della Catena 1 (prova)' }] } }, old, 6);
  run({ type: 'customer.add', customer: { code: '9202', name: 'Bar Catena PROVA', delivery: 'ritira', priceList: 5 } }, old, 6);
  const [market, bar] = s.customers!;
  run({ type: 'customer.prices', file: 'clienti-PROVA.csv', rows: [{ customerId: bar.id, discounts: [5] }] }, old, 6);
  run({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } }, old, 6);
  for (const [productId, code, quantity] of [[x.id, '260901', 120], [x.id, '260902', 30], [y.id, '260903', 40]] as const)
    run({ type: 'lot.receive', lot: { productId, code, expiry: addDays(today, 300), area: 'Cella PROVA', quantity } }, old, 6);
  const lotOf = (code: string) => s.lots.find(l => l.code === code)!.id;
  // Ordine A: conferma del carico con pedane e mezzo, documento, scarico automatico, poi lotto partito diverso.
  run({ type: 'order.create', order: { customerId: market.id, delivery: 'noi', deliveryAddressId: market.addresses[0].id, lines: [{ lotId: lotOf('260901'), quantity: 54 }, { lotId: lotOf('260903'), quantity: 10 }] } }, old, 7);
  const a = s.orders.at(-1)!.id;
  const pallets: LoadPallet[] = [{ k: 'intera', r: [[lotOf('260901'), 54]] }, { k: 'strati', r: [[lotOf('260903'), 10]] }];
  run({ type: 'order.prepare', orderId: a, load: { pallets, vehicleId: s.vehicles![0].id, epalOut: 2, driver: 'Autista PROVA' } } as Action, old, 8);
  run({ type: 'ts.send', groups: [{ orderIds: [a], kind: 'DDT' }] }, old, 9);
  run({ type: 'ts.issue', entries: [{ ref: s.orders.find(o => o.id === a)!.ts!.ref, number: '901', date: old }], source: 'mano' }, old, 10);
  run({ type: 'order.fixShippedLot', orderId: a, n: 1, fromLotId: lotOf('260901'), toLotId: lotOf('260902'), quantity: 5, reason: 'Preso un altro lotto PROVA', responsible: 'Magazzino PROVA' }, old, 11);
  // Oggi: B riporta quello che manca, C prende il riporto e ha un prezzo cambiato a mano; B confermato.
  run({ type: 'order.create', order: { customerId: bar.id, delivery: 'ritira', lines: [{ productId: x.id, quantity: 100 }], carryRest: true } }, today, 7);
  const b = s.orders.at(-1)!.id;
  const carryId = s.carryovers![0].id;
  run({ type: 'order.create', order: { customerId: bar.id, delivery: 'ritira', waitAll: false, lines: [{ productId: y.id, quantity: 3 }], carry: { take: [carryId], keep: [], cancel: [] } } } as Action, today, 8);
  const c = s.orders.at(-1)!.id;
  run({ type: 'order.price', orderId: c, productId: y.id, unit: PRICE_HAND, reason: 'Accordo di prova' }, today, 8);
  run({ type: 'order.carry', orderId: c, productId: x.id, quantity: 1 }, today, 8);
  run({ type: 'order.prepare', orderId: b }, today, 9);
  return { s, a, b, c, x, y };
}

test('G3, caso 35: lo stato della catena ha prezzi in tutti i posti nuovi (la prova parte da qui)', () => {
  const { s, a, b, c } = chainState();
  const keys = priceKeysIn(s);
  const order = (id: string) => s.orders.findIndex(o => o.id === id);
  for (const k of [`.orders[${order(a)}].prices`, `.orders[${order(b)}].prices`, `.orders[${order(c)}].prices`, `.orders[${order(c)}].carried[0].price`, '.carryovers[0].price', '.priceListUpdatedAt', '.products[0].pricesAt', '.carichi.defaultPriceList'])
    assert.ok(keys.includes(k), `la prova parte con ${k}`);
  const oa = s.orders[order(a)];
  assert.equal(oa.status, 'dispatched', 'A partito con lo scarico automatico');
  assert.ok(oa.documents.some(d => d.load?.vehicleName === 'Furgone PROVA 1'), 'A con il mezzo');
  assert.ok((s.tsFixes ?? []).length > 0, 'lotto partito diverso: voce «da correggere in TeamSystem»');
  assert.equal(s.orders[order(b)].status, 'prepared'); assert.ok(s.orders[order(b)].prepared?.confirm, 'B con la conferma del carico');
  assert.deepEqual(priceKeysIn(stripPrices(s)), []); assert.deepEqual(priceTextsIn(stripPrices(s)), []);
});

test('G3, caso 35: con la catena A-D il laboratorio riceve 0 chiavi di prezzo da ogni rotta; scrivere non cancella i prezzi', async () => {
  resetAccessKeyCache();
  const { jwk, sign } = await accessKeys();
  const t: TestDb = await sqliteDb(); setEnv(t.db);
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input) === `https://${team}/cdn-cgi/access/certs` ? Response.json({ keys: [jwk] }) : original(input, init)) as typeof fetch;
  Object.assign((globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!, { AUTH_MODE: 'cloudflare-access', ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, ADMIN_EMAILS: ADMIN, LAB_EMAILS: LAB });
  try {
    const { s, a, b, x } = chainState();
    /** Ogni chiave di prezzo con il suo valore, senza l'ordine A (va in archivio al primo salvataggio). */
    const priceView = (st: State) => {
      const view = { ...st, orders: st.orders.filter(o => o.id !== a), audit: [] };
      const at = (path: string) => [...path.matchAll(/\.([^.[\]]+)|\[(\d+)\]/g)].reduce<unknown>((v, m) => (v as Record<string, unknown>)?.[m[1] ?? m[2]], view);
      return Object.fromEntries(priceKeysIn(view).map(p => [p, at(p)]));
    };
    await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify(s), 20, '[]', '2026-01-01T00:00:00.000Z').run();
    const route = async (file: string) => loadRoute<Route>(file);
    const workspace = await route('app/api/workspace/route.ts');
    const [archive, history, recall, live, receipt] = await Promise.all(['archive', 'history', 'recall', 'live', 'receipt'].map(f => route(`app/api/workspace/${f}/route.ts`)));
    const get = async (r: Route, path: string, email: string) => { const res = await r.GET(new Request(site + path, { headers: { 'cf-access-jwt-assertion': await sign(email) } })); return { status: res.status, body: await res.json() as Record<string, unknown> }; };
    const post = async (email: string, action: Action, requestId: string) => {
      const version = Number((await get(workspace, '/api/workspace?leggero=1', ADMIN)).body.version);
      const res = await workspace.POST(new Request(site + '/api/workspace', { method: 'POST', headers: { 'cf-access-jwt-assertion': await sign(email), origin: site, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: version, requestId }) }));
      return { status: res.status, body: await res.json() as Record<string, unknown> };
    };
    // Scritture del laboratorio (azioni sue): la prima archivia l'ordine A partito 60 giorni fa, con i suoi lotti e lo storico.
    const lot = s.lots.find(l => l.code === '260903')!;
    const before = priceView((await get(workspace, '/api/workspace', ADMIN)).body.state as State);
    assert.ok(Object.keys(before).length >= 12, 'la prova parte con i prezzi di articoli, clienti, ordini e riporti');
    let last: State | undefined;
    for (const [i, action] of ([
      { type: 'lot.transfer', lotId: lot.id, area: 'Cella 2 PROVA', quantity: 1 },
      { type: 'order.unprepare', orderId: b, reason: 'Ricontrollo del foglio PROVA' },
      { type: 'order.prepare', orderId: b },
    ] as Action[]).entries()) {
      // Correzione giro 1: dall'API il pronto vuole il codice del foglio (calcolato dallo stato appena salvato).
      const sent = action.type === 'order.prepare' && last ? { ...action, sheet: orderSheetCode(last.orders.find(o => o.id === b)!) } : action;
      const saved = await post(LAB, sent, `req-g3-${i}`); last = saved.body.state as State;
      assert.equal(saved.status, 200, `${action.type}: ${JSON.stringify(saved.body.error)}`);
      assert.deepEqual(priceKeysIn(saved.body), [], `risposta di ${action.type}`); assert.deepEqual(priceTextsIn(saved.body), [], `testo di ${action.type}`);
    }
    assert.ok(Number((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE kind = 'order'"))[0].n) >= 1, 'l’ordine A è in archivio');
    const admin = await get(workspace, '/api/workspace', ADMIN);
    assert.deepEqual(priceView(admin.body.state as State), before, 'le scritture del laboratorio non cancellano né cambiano i prezzi che non vede');
    assert.ok(priceTextsIn(admin.body).length > 0, 'l’amministrazione vede i prezzi');
    // Tutte le letture del laboratorio: 0 chiavi di prezzo, nessun prezzo nel testo, e lo stesso contenuto
    // dell'amministrazione senza le chiavi di prezzo (niente altro tolto o aggiunto).
    const x01 = encodeURIComponent(x.id);
    const paths: [Route, string][] = [
      [workspace, '/api/workspace'], [workspace, '/api/workspace?leggero=1'],
      [archive, '/api/workspace/archive?kind=order'], [archive, '/api/workspace/archive?kind=lot'], [archive, '/api/workspace/archive?kind=session'],
      [history, '/api/workspace/history'], [history, '/api/workspace/history?group=orders'], [history, '/api/workspace/history?group=catalog'], [history, '/api/workspace/history?limit=500'],
      [recall, '/api/workspace/recall?lot=260901'], [recall, '/api/workspace/recall?lot=260902'], [recall, `/api/workspace/recall?lot=260901&productId=${x01}`],
      [recall, `/api/workspace/recall?productId=${x01}&from=${addDays(todayRome(), -90)}&to=${todayRome()}`],
      [live, '/api/workspace/live'], [receipt, '/api/workspace/receipt?id=req-g3-0'],
    ];
    const vary = new Set(['now', 'serverTime', 'generatedAt']);
    const same = (v: unknown) => JSON.parse(JSON.stringify(v, (k, val) => vary.has(k) || k === 'role' ? undefined : val));
    // Con i prezzi per l'amministrazione: lettura normale e leggera e archivio degli ordini. Richiamo, ricerca e storico
    // non portano prezzi nemmeno all'amministrazione (F17; testi dello storico senza importi, G1): restano nella prova
    // perché un prezzo che ci arrivasse in futuro sarebbe tolto al laboratorio.
    const withPrices: string[] = [];
    for (const [r, path] of paths) {
      const lab = await get(r, path, LAB); const own = await get(r, path, ADMIN);
      assert.equal(lab.status, 200, `${path}: ${JSON.stringify(lab.body.error)}`);
      assert.deepEqual(priceKeysIn(lab.body), [], path);
      assert.deepEqual(priceTextsIn(lab.body), [], `${path}: nessun prezzo nel testo`);
      assert.deepEqual(same(lab.body), same(stripPrices(own.body)), `${path}: al laboratorio manca solo il prezzo`);
      if (priceKeysIn(own.body).length) withPrices.push(path);
    }
    assert.deepEqual(withPrices, ['/api/workspace', '/api/workspace?leggero=1', '/api/workspace/archive?kind=order'], 'risposte dell’amministrazione con i prezzi');
    // La ricerca non fa da spia: cercando un prezzo il laboratorio non trova niente, né in archivio né nello storico.
    for (const q of ['7,391', '7.391', '13,457', '21,913']) {
      for (const path of [`/api/workspace/archive?kind=order&q=${encodeURIComponent(q)}`, `/api/workspace/history?q=${encodeURIComponent(q)}`]) {
        const found = await get(path.includes('archive') ? archive : history, path, LAB);
        assert.deepEqual(found.body.items, [], `${path}: nessun risultato`);
      }
    }
  } finally { globalThis.fetch = original; await t.close(); }
});
