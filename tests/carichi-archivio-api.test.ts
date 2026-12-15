/**
 * Carichi 2/9 via API (motori sqlite e d1): correzioni su un ordine archiviato (documento e lotto partito), numero che sta
 * solo in un ordine archiviato rifiutato senza leggere l'archivio, permessi del laboratorio sulle azioni nuove.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, applyAction, initialState, todayRome, validateState, type Action, type Order, type State } from '../lib/domain.ts';
import { resetAccessKeyCache } from '../lib/server/auth.ts';
import { loadRoute, miniflareDb, setEnv, sqliteDb, type TestDb } from './helpers/d1.ts';

type Route = { POST: (r: Request) => Promise<Response> };
type Body = { state?: State; version?: number; error?: string; code?: string };
const origin = 'https://stabilimento.example';

/**
 * Stato di partenza: l'ordine «vecchio» di Bar PROVA Rossi è partito 10 giorni fa con il DDT 77 (ordini caldi 7 giorni,
 * quindi va in archivio al primo salvataggio); oggi quattro ordini di Market PROVA Bianchi: pronto (swap), emesso
 * (partenza), passato (numero) e prenotato (piano).
 */
function seedState() {
  let n = 0; const id = () => `${(++n).toString(16).padStart(8, '0')}-prova-api`;
  const oldNow = new Date(Date.now() - 10 * 86_400_000).toISOString(); const old = todayRome(oldNow);
  const recent = new Date(Date.now() - 3_600_000).toISOString(); const today = todayRome(recent);
  const go = (s: State, a: Action, now = recent) => applyAction(s, a, { now, id });
  let s = go(initialState(), { type: 'product.add', product: { code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, oldNow);
  s = go(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2099-12-31', area: 'Cella PROVA', quantity: 300 } }, oldNow);
  s = go(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261202', expiry: '2099-12-31', area: 'Cella PROVA', quantity: 100 } }, oldNow);
  s = go(s, { type: 'customer.add', customer: { code: '8102', name: 'Bar PROVA Rossi', delivery: 'noi', addresses: [{ address: 'Piazza di Prova 1 (prova)' }] } }, oldNow);
  s = go(s, { type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }] } }, oldNow);
  s = go(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } }, oldNow);
  s = go(s, { type: 'carichi.update', settings: { hotOrderDays: 7 } }, oldNow);
  const [bar, market] = s.customers!; const [l1, l2] = s.lots;
  const create = (st: State, c: typeof bar, quantity: number, now = recent) => go(st, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: [{ lotId: l1.id, quantity }] } }, now);
  s = create(s, bar, 20, oldNow); const first = s.orders.at(-1)!.id;
  s = go(s, { type: 'order.prepare', orderId: first }, oldNow);
  s = go(s, { type: 'ts.send', groups: [{ orderIds: [first], kind: 'DDT' }] }, oldNow);
  s = go(s, { type: 'ts.issue', entries: [{ ref: s.orders.at(-1)!.ts!.ref, number: '77', date: old }], source: 'mano' }, oldNow);
  s = go(s, { type: 'order.dispatch', orderId: first, load: { pallets: 1, epalOut: 1, epalIn: 0, vehicleId: s.vehicles![0].id } }, oldNow);
  s = create(s, market, 10); const swap = s.orders.at(-1)!.id; s = go(s, { type: 'order.prepare', orderId: swap });
  // Pronto «vecchio», senza la conferma del carico (F4b, caso 5): solo lì si registra ancora il lotto preso diverso.
  delete s.orders.at(-1)!.prepared!.confirm;
  s = create(s, market, 12); const ready = s.orders.at(-1)!.id; s = go(s, { type: 'order.prepare', orderId: ready });
  s = go(s, { type: 'ts.send', groups: [{ orderIds: [ready], kind: 'DDT' }] });
  s = go(s, { type: 'ts.issue', entries: [{ ref: s.orders.at(-1)!.ts!.ref, number: '90', date: today }], source: 'mano' });
  s = create(s, market, 8); const passed = s.orders.at(-1)!.id; s = go(s, { type: 'order.prepare', orderId: passed });
  s = go(s, { type: 'ts.send', groups: [{ orderIds: [passed], kind: 'DDT' }] });
  s = create(s, market, 5); const planned = s.orders.at(-1)!.id;
  validateState(s);
  return { state: { ...s, audit: [] }, old, today, ids: { first, swap, ready, passed, planned }, bar: bar.id, market: market.id, l1: l1.id, l2: l2.id, vehicle: s.vehicles![0].id, passedRef: s.orders.find(o => o.id === passed)!.ts!.ref };
}

async function seed(t: TestDb, state: State) {
  await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify(state), 1, '[]', '2026-01-01T00:00:00.000Z').run();
}
const archivedOrder = async (t: TestDb, id: string) => {
  const rows = await t.raw("SELECT payload FROM workspace_archive WHERE kind = 'order' AND id = ?", id);
  return rows.length ? JSON.parse(String(rows[0].payload)) as Order : undefined;
};

for (const engine of ['sqlite', 'd1'] as const) {
  const open = engine === 'sqlite' ? sqliteDb : miniflareDb;

  test(`[${engine}] correzione del documento e del lotto partito su un ordine archiviato; numero solo in archivio rifiutato`, async () => {
    const t = await open();
    let reads = 0;
    const counted = { prepare: (q: string) => { if (/FROM workspace_archive WHERE workspace_id = \? AND kind = \?/.test(q)) reads++; return t.db.prepare(q); }, batch: (list: D1PreparedStatement[]) => t.db.batch(list) } as unknown as D1Database;
    setEnv(counted);
    const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
    const headers = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
    let version = 1;
    const post = async (action: Action) => {
      const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) }));
      const body = await res.json() as Body; if (res.ok && body.version !== undefined) version = body.version;
      return { status: res.status, ...body };
    };
    try {
      const x = seedState(); await seed(t, x.state);
      assert.equal((await post({ type: 'epal.return', customerId: x.market, quantity: 1 })).status, 200);
      assert.ok(await archivedOrder(t, x.ids.first), 'l’ordine vecchio è in archivio');
      // Numero che sta solo nell'ordine archiviato: rifiutato, senza leggere l'archivio; la merce non parte.
      reads = 0;
      const dup = await post({ type: 'ts.issue', entries: [{ ref: x.passedRef, number: '77', date: x.old }], source: 'mano' });
      assert.equal(dup.status, 422);
      assert.equal(dup.error, `Il DDT 77 del ${x.old.slice(0, 4)} è già registrato: non è su nessun ordine aperto o chiuso da poco, quindi è di un ordine annullato, di un ordine archiviato o di un documento sostituito prima. Controlla il numero su TeamSystem.`);
      const blocked = await post({ type: 'order.dispatch', orderId: x.ids.passed });
      assert.equal(blocked.status, 409); assert.equal(blocked.code, 'ts-missing');
      assert.equal(reads, 0, 'nessuna lettura dell’archivio');
      // Correzione del documento dell'ordine archiviato: torna, si corregge, l'indice cambia. Il 77 era sbagliato (casella
      // «Il numero di prima non è di questo ordine», collaudo 3 del 14/12): solo così esce dall'indice.
      const fix = await post({ type: 'order.docFix', orderId: x.ids.first, n: 1, doc: { kind: 'DDT', number: '76', date: x.old }, reason: 'Numero battuto male (prova)', responsible: 'Ufficio PROVA', wrongPrevious: true });
      assert.equal(fix.status, 200, fix.error);
      assert.ok(reads > 0, 'letto per id');
      const fixed = fix.state!.orders.find(o => o.id === x.ids.first) ?? await archivedOrder(t, x.ids.first);
      assert.equal(fixed!.documents.at(-1)!.reference, `DDT 76 del ${x.old.split('-').reverse().join('/')}`);
      assert.deepEqual(fixed!.documents.at(-1)!.load, { pallets: 1, epalOut: 1, epalIn: 0, vehicleId: x.vehicle, vehicleName: 'Furgone PROVA 1', plate: 'PROVA01', atpClass: 'FRC', atpExpiry: '2099-12', day: x.old }, 'carico invariato');
      assert.deepEqual(fix.state!.docIndex![`D|${x.old.slice(0, 4)}`].includes('77'), false, 'il numero sbagliato esce dall’indice');
      // Lotto partito diverso sull'ordine archiviato: due movimenti, documento e righe aggiornati.
      const lot = await post({ type: 'order.fixShippedLot', orderId: x.ids.first, n: 1, fromLotId: x.l1, toLotId: x.l2, quantity: 5, reason: 'In cella hanno preso il 261202 (prova)', responsible: 'Ufficio PROVA' });
      assert.equal(lot.status, 200, lot.error);
      const lots = new Map(lot.state!.lots.map(l => [l.id, l.quantity]));
      assert.equal(lots.get(x.l2), 95);
      const moved = lot.state!.orders.find(o => o.id === x.ids.first) ?? await archivedOrder(t, x.ids.first);
      assert.deepEqual(moved!.documents.at(-1)!.quantities.map(q => [q.lotId === x.l1 ? '261201' : '261202', q.quantity]), [['261201', 15], ['261202', 5]]);
      assert.equal(moved!.status, 'dispatched');
      assert.equal(moved!.documents.at(-1)!.swaps!.length, 1);
      // Il numero sbagliato (77) è uscito dall'indice: ora va bene per un altro ordine.
      const again = await post({ type: 'ts.issue', entries: [{ ref: x.passedRef, number: '77', date: x.old }], source: 'mano' });
      assert.equal(again.status, 200, again.error);
    } finally { await t.close(); }
  });

  test(`[${engine}] laboratorio: 403 sulle azioni dell’amministrazione (anche lotto preso diverso, dal 14/12/2026), 200 su piano, EPAL rese e partenza emessa`, async () => {
    resetAccessKeyCache();
    const team = 'prova-team.cloudflareaccess.com'; const aud = 'aud-tag-di-prova-0123456789abcdef';
    const b64url = (data: Uint8Array | string) => Buffer.from(data).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
    const sign = async (email: string) => {
      const now = Math.floor(Date.now() / 1000);
      const head = b64url(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }));
      const body = b64url(JSON.stringify({ iss: `https://${team}`, aud: [aud], sub: 'utente-prova', email, exp: now + 600, iat: now }));
      const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
      return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
    };
    const t = await open(); setEnv(t.db);
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input) === `https://${team}/cdn-cgi/access/certs` ? Response.json({ keys: [jwk] }) : original(input, init)) as typeof fetch;
    Object.assign((globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!, { AUTH_MODE: 'cloudflare-access', ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, ADMIN_EMAILS: 'ufficio@esempio.it', LAB_EMAILS: 'laboratorio@esempio.it' });
    const site = 'https://gestionale.esempio.it';
    const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
    let version = 1;
    const post = async (email: string, action: unknown) => {
      const res = await workspace.POST(new Request(site + '/api/workspace', { method: 'POST', headers: { 'cf-access-jwt-assertion': await sign(email), origin: site, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) }));
      const body = await res.json() as Body; if (res.ok && body.version !== undefined) version = body.version;
      return { status: res.status, code: body.code, error: body.error };
    };
    try {
      const x = seedState(); await seed(t, x.state);
      const lab = 'laboratorio@esempio.it';
      for (const action of [
        { type: 'ts.send', groups: [{ orderIds: [x.ids.swap], kind: 'DDT' }] },
        { type: 'ts.issue', entries: [{ ref: x.passedRef, number: '95', date: x.today }], source: 'mano' },
        { type: 'ts.cancel', orderIds: [x.ids.passed] },
        { type: 'order.docFix', orderId: x.ids.first, n: 1, doc: { kind: 'DDT', number: '76', date: x.old }, reason: 'Prova', responsible: 'Ufficio PROVA' },
        { type: 'order.fixShippedLot', orderId: x.ids.first, n: 1, fromLotId: x.l1, toLotId: x.l2, quantity: 1, reason: 'Prova', responsible: 'Ufficio PROVA' },
        { type: 'epal.adjust', customerId: x.market, delta: 2, kind: 'rettifica', reason: 'Prova', responsible: 'Ufficio PROVA' },
        // Giro 4: il rilascio di un reso è dell'amministrazione (BRC/IFS: persona autorizzata).
        { type: 'lot.returnRelease', lotId: x.l1, quantity: 1, area: 'Cella PROVA', reason: 'Prova', responsible: 'Laboratorio PROVA' },
        { type: 'lot.returnOutcome', returnDoc: 'DDT|77|2026', outcome: 'release', reason: 'Prova', responsible: 'Laboratorio PROVA' },
        // Flusso completo (A2): il lotto preso diverso si registra dalla conferma del carico, che fa l'amministrazione.
        { type: 'order.swapLot', orderId: x.ids.swap, fromLotId: x.l1, toLotId: x.l2, quantity: 4, reason: 'Pila davanti (prova)' },
      ]) { const r = await post(lab, action); assert.deepEqual([r.status, r.code], [403, 'forbidden'], action.type); }
      for (const action of [
        { type: 'load.plan', day: x.today, entries: [{ orderId: x.ids.planned, vehicleId: x.vehicle, stop: 1 }] },
        { type: 'epal.return', customerId: x.market, quantity: 1 },
        { type: 'order.dispatch', orderId: x.ids.ready, load: { pallets: 1, epalOut: 1, epalIn: 0, vehicleId: x.vehicle, driver: 'Autista PROVA' } },
      ]) { const r = await post(lab, action); assert.equal(r.status, 200, `${action.type}: ${r.error}`); }
      assert.equal((await post('ufficio@esempio.it', { type: 'ts.issue', entries: [{ ref: x.passedRef, number: '95', date: x.today }], source: 'mano' })).status, 200, 'l’amministrazione registra il numero');
      assert.equal((await post('ufficio@esempio.it', { type: 'order.swapLot', orderId: x.ids.swap, fromLotId: x.l1, toLotId: x.l2, quantity: 4, reason: 'Pila davanti (prova)' })).status, 200, 'l’amministrazione registra il lotto preso diverso');
    } finally { globalThis.fetch = original; await t.close(); }
  });
}

for (const engine of ['sqlite', 'd1'] as const) {
  test(`[${engine}] giro 4: reso con il DDT di un ordine archiviato: l’ordine torna dall’archivio e il limite vale`, async () => {
    const t = await (engine === 'sqlite' ? sqliteDb : miniflareDb)();
    setEnv(t.db);
    const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
    const headers = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
    let version = 1;
    const post = async (action: Action) => {
      const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) }));
      const body = await res.json() as Body; if (res.ok && body.version !== undefined) version = body.version;
      return { status: res.status, ...body };
    };
    try {
      const x = seedState(); await seed(t, x.state);
      assert.equal((await post({ type: 'epal.return', customerId: x.market, quantity: 1 })).status, 200);
      assert.ok(await archivedOrder(t, x.ids.first), 'l’ordine del DDT 77 è in archivio');
      const lot = { productId: x.state.products[0].id, code: '261201', expiry: '2099-12-31', area: '' };
      const over = await post({ type: 'lot.return', lot: { ...lot, quantity: 25 }, reason: 'Rientro (prova)', reference: 'DDT 77' });
      assert.equal(over.status, 422);
      assert.equal(over.error, 'Con il DDT 77 sono partiti 20 CRT del lotto 261201: il reso non può superarli. Controlla quantità, lotto e riferimento.');
      const ok = await post({ type: 'lot.return', lot: { ...lot, quantity: 5 }, reason: 'Rientro (prova)', reference: 'DDT 77' });
      assert.equal(ok.status, 200, ok.error);
      const again = await post({ type: 'lot.return', lot: { ...lot, quantity: 16 }, reason: 'Rientro (prova)', reference: 'DDT 77' });
      assert.equal(again.status, 422);
      assert.match(again.error ?? '', /ne sono già tornati 5/);
      const none = await post({ type: 'lot.return', lot: { ...lot, quantity: 1 }, reason: 'Rientro (prova)', reference: 'DDT 320' });
      assert.equal(none.error, 'Il DDT 320 non risulta: controlla il numero.');
    } finally { await t.close(); }
  });
}

test('seedState: date coerenti (ordine vecchio prima della finestra dei 7 giorni)', () => {
  const x = seedState();
  assert.ok(x.old <= addDays(x.today, -8));
});
