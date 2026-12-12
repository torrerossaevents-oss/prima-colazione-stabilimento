/**
 * Richiamo di un lotto via API (carichi 5/9), motori sqlite e d1: ordine archiviato da oltre 30 giorni trovato con
 * telefono e documento, 401, 400, una sola chiamata a db.batch, laboratorio 200, un anno finto di 7.300 ordini
 * archiviati misurato. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, applyAction, initialState, todayRome, type Action, type State } from '../lib/domain.ts';
import { resetAccessKeyCache } from '../lib/server/auth.ts';
import type { RecallResult } from '../lib/lot-recall.ts';
import { loadRoute, miniflareDb, setEnv, sqliteDb, type TestDb } from './helpers/d1.ts';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
type RecallBody = RecallResult & { error?: string; appVersion?: string };
const origin = 'https://stabilimento.example';
const owner = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };

async function seed(t: TestDb, state: State, version: number) {
  await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify(state), version, '[]', '2026-01-01T00:00:00.000Z').run();
}

/** Stato con un'uscita di 40 giorni fa (lotto PROVA1 tutto partito) e un lotto ancora in cella; lo storico è ancora nello stato. */
function oldShipment() {
  const today = todayRome(); const old = addDays(today, -40);
  let seq = 0; const at = (day: string, h: number) => `${day}T${String(h).padStart(2, '0')}:00:00.000Z`;
  let s = initialState();
  const run = (a: Action, when: string) => { s = applyAction(s, a, { now: when, id: () => `prova-${++seq}`, actor: 'Ufficio PROVA', legacyDispatch: true }); };
  run({ type: 'product.add', product: { code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, at(old, 6));
  run({ type: 'customer.add', customer: { code: 'C0123', name: 'Market PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }], phone: '045 1234567' } }, at(old, 6));
  const p = s.products[0]; const c = s.customers![0];
  run({ type: 'lot.receive', lot: { productId: p.id, code: 'PROVA1', expiry: addDays(today, 300), area: 'Cella PROVA', quantity: 54 } }, at(old, 7));
  run({ type: 'lot.receive', lot: { productId: p.id, code: 'PROVA2', expiry: addDays(today, 301), area: 'Cella PROVA', quantity: 30 } }, at(old, 7));
  run({ type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: [{ lotId: s.lots[0].id, quantity: 54 }] } }, at(old, 8));
  const id = s.orders[0].id;
  run({ type: 'order.prepare', orderId: id }, at(old, 9));
  run({ type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 41' }, at(old, 10));
  return { s, p, seq };
}

for (const engine of ['sqlite', 'd1'] as const) {
  const open = engine === 'sqlite' ? sqliteDb : miniflareDb;

  test(`[${engine}] richiamo: ordine archiviato da oltre 30 giorni, 401, 400, una sola lettura in batch`, async () => {
    const t = await open(); setEnv(t.db);
    const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
    const recall = await loadRoute<Route>('app/api/workspace/recall/route.ts');
    const get = async (query: string, headers: Record<string, string> = owner) => { const res = await recall.GET(new Request(`${origin}/api/workspace/recall?${query}`, { headers })); return { status: res.status, body: await res.json() as RecallBody }; };
    try {
      const f = oldShipment();
      await seed(t, f.s, 9);
      // Un salvataggio qualsiasi archivia l'ordine chiuso da 40 giorni, il lotto vuoto e lo storico.
      const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify({ action: { type: 'product.add', product: { code: '00999', name: 'Articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, expectedVersion: 9, requestId: 'prova-recall-0001' }) }));
      assert.equal(res.status, 200);
      assert.deepEqual((await t.raw("SELECT kind, count(*) AS n FROM workspace_archive GROUP BY kind ORDER BY kind")).map(r => [r.kind, Number(r.n)]), [['lot', 1], ['order', 1]]);
      assert.ok(Number((await t.raw('SELECT count(*) AS n FROM workspace_audit WHERE moves IS NOT NULL'))[0].n) >= 3);

      // Spia: una sola chiamata a db.batch, nessuna lettura fuori dal batch (first, all, run, raw).
      let batches = 0; let outside = 0; const real = new WeakMap<object, D1PreparedStatement>();
      const wrap = (st: D1PreparedStatement): D1PreparedStatement => {
        const proxy = new Proxy(st, { get: (target, key) => {
          const v = Reflect.get(target, key); if (typeof v !== 'function') return v;
          if (key === 'bind') return (...a: unknown[]) => wrap(v.apply(target, a));
          if (key === 'first' || key === 'all' || key === 'run' || key === 'raw') return (...a: unknown[]) => { outside++; return v.apply(target, a); };
          return v.bind(target);
        } });
        real.set(proxy, st); return proxy;
      };
      const spy = { prepare: (q: string) => wrap(t.db.prepare(q)), batch: (list: D1PreparedStatement[]) => { batches++; return t.db.batch(list.map(x => real.get(x) ?? x)); } } as unknown as D1Database;
      setEnv(spy);
      const found = await get('lot=PROVA1');
      setEnv(t.db);
      assert.equal(found.status, 200, found.body.error);
      assert.deepEqual([batches, outside], [1, 0], 'tutte le letture in un solo db.batch');
      assert.equal(found.body.archiveIncluded, true);
      assert.equal(found.body.truncated, false);
      assert.equal(found.body.appVersion, 'sviluppo');
      const item = found.body.items[0];
      assert.deepEqual(item.received.map(x => [x.customer, x.customerCode, x.phone, x.document, x.cartons, x.destination]), [['Market PROVA', 'C0123', '045 1234567', 'DDT PROVA 41', 54, 'Via PROVA 1, Verona']]);
      assert.deepEqual([item.balance.produced, item.balance.shipped, item.balance.stock, item.balance.ok], [54, 54, 0, true]);
      assert.deepEqual(item.inStock, []);
      // Con l'articolo (spazi tolti): stesso risultato. Il lotto ancora in cella non ha uscite.
      const byProduct = await get(`lot=${encodeURIComponent(' PROVA1 ')}&productId=${f.p.id}`);
      assert.equal(byProduct.status, 200);
      assert.equal(byProduct.body.items.length, 1);
      const inCell = await get('lot=PROVA2');
      assert.deepEqual([inCell.body.items[0].received.length, inCell.body.items[0].inStock[0].quantity, inCell.body.items[0].balance.ok], [0, 30, true]);
      assert.equal((await get('lot=999999')).body.items.length, 0);

      assert.equal((await get('lot=PROVA1', {})).status, 401);
      assert.equal((await get('lot=PROVA1', {})).body.error, 'Accedi per consultare il richiamo.');
      for (const q of ['lot=', 'lot=%20%20', '', `lot=${'9'.repeat(81)}`]) {
        const bad = await get(q); assert.equal(bad.status, 400, q); assert.equal(bad.body.error, 'Scrivi il lotto da cercare, per esempio 261204.');
      }
      for (const q of ['lot=PROVA1&productId=a%20b', "lot=PROVA1&productId=a'b", `lot=PROVA1&productId=${'x'.repeat(161)}`]) {
        const bad = await get(q); assert.equal(bad.status, 400, q); assert.equal(bad.body.error, 'Articolo non valido.');
      }
      // Un lotto con i caratteri di LIKE non trova altro.
      assert.equal((await get('lot=PROVA%25')).body.items.length, 0);
      assert.equal((await t.raw('SELECT version FROM workspaces'))[0].version, 10, 'il richiamo non scrive niente');
    } finally { setEnv(t.db); await t.close(); }
  });

  test(`[${engine}] richiamo: un anno finto di 7.300 ordini archiviati`, async () => {
    const t = await open(); setEnv(t.db);
    const recall = await loadRoute<Route>('app/api/workspace/recall/route.ts');
    try {
      const today = todayRome();
      const state: State = { ...initialState(), products: [{ id: 'p-prova', code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, inUse: true }] };
      await seed(t, state, 1);
      // 365 giorni × 20 ordini; ogni giorno il suo lotto (AAMMGG finto); 3 righe per ordine; storico con i movimenti.
      const lotRows: unknown[] = []; const orderRows: unknown[] = []; const auditRows: unknown[] = [];
      for (let d = 0; d < 365; d++) {
        const day = addDays(today, -400 + d); const code = 'P' + day.replaceAll('-', '');
        lotRows.push({ kind: 'lot', id: `lot-${d}`, day, ref: `p-prova|${code}`, search: code.toLowerCase(), payload: JSON.stringify({ id: `lot-${d}`, productId: 'p-prova', code, expiry: addDays(day, 365), area: 'Cella PROVA', quantity: 0, blocked: 0 }) });
        for (let k = 0; k < 20; k++) {
          const id = `ord-${d}-${k}`; const lots = [d, Math.max(0, d - 1), Math.max(0, d - 2)].map(x => `lot-${x}`);
          const at = `${day}T06:${String(k).padStart(2, '0')}:00.000Z`;
          const order = { id, customer: `Cliente PROVA ${k}`, destination: 'Via PROVA', delivery: 'noi', deliveryAddress: 'Via PROVA', status: 'dispatched', closedAt: at, lines: lots.map(lotId => ({ lotId, quantity: 10, shipped: 10 })), documents: [{ reference: `DDT PROVA ${d * 20 + k}`, at, n: 1, quantities: lots.map(lotId => ({ lotId, quantity: 10 })) }] };
          orderRows.push({ kind: 'order', id, day, ref: '', search: `cliente prova ${k}`, payload: JSON.stringify(order) });
          auditRows.push({ id: `aud-${d}-${k}`, at, action: 'order.dispatch', detail: `Partenza PROVA ${id}`, actor: 'Ufficio PROVA', moves: JSON.stringify(lots.map(lotId => ({ lotId, delta: -10, kind: 'dispatch' }))) });
        }
      }
      const insert = async (rows: unknown[], sql: string) => { for (let i = 0; i < rows.length; i += 1000) await t.db.prepare(sql).bind(JSON.stringify(rows.slice(i, i + 1000))).run(); };
      await insert([...lotRows, ...orderRows], "INSERT INTO workspace_archive (workspace_id, kind, id, day, ref, search, payload, archived_version) SELECT 'prima-colazione', json_extract(value, '$.kind'), json_extract(value, '$.id'), json_extract(value, '$.day'), json_extract(value, '$.ref'), json_extract(value, '$.search'), json_extract(value, '$.payload'), 1 FROM json_each(?)");
      await insert(auditRows, "INSERT INTO workspace_audit (id, workspace_id, at, action, detail, actor, moves, version, continuation) SELECT json_extract(value, '$.id'), 'prima-colazione', json_extract(value, '$.at'), json_extract(value, '$.action'), json_extract(value, '$.detail'), json_extract(value, '$.actor'), json_extract(value, '$.moves'), 1, 0 FROM json_each(?)");
      assert.equal(Number((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE kind = 'order'"))[0].n), 7300);
      const code = 'P' + addDays(today, -400 + 200).replaceAll('-', '');
      // Righe lette (NOTA V2, punto 3): una spia somma meta.rows_read dei 5 risultati del batch. Solo d1 le dà; il motore
      // sqlite di prova non le conta.
      let rowsRead: number[] = []; let lastBatch: D1Result[] = [];
      const live = { prepare: (q: string) => t.db.prepare(q), batch: async (list: D1PreparedStatement[]) => {
        lastBatch = await t.db.batch(list); rowsRead = lastBatch.map(r => Number(r.meta?.rows_read ?? NaN)); return lastBatch;
      } } as unknown as D1Database;
      // CPU (NOTA V2, punto 4): la stessa GET con il batch già letto (risposta del database tenuta da parte), così si
      // misura solo il lavoro del Worker (accesso, analisi dello stato e dell'archivio, recallLot, risposta JSON) e non
      // il motore di prova; su Cloudflare l'attesa del database non conta nella CPU. Media di 20 giri dopo un giro di
      // riscaldamento: su Windows il contatore della CPU va a scatti di circa 16 ms.
      // Istruzioni finte e copia semplice dei risultati: con d1 anche prepare, bind e i risultati del motore di prova
      // passano da un proxy verso l'altro processo, e quel lavoro non è del Worker.
      let copy: D1Result[] = [];
      const statement = { bind: () => statement };
      const cached = { prepare: () => statement, batch: async () => copy } as unknown as D1Database;
      const ask = (query: string) => recall.GET(new Request(`${origin}/api/workspace/recall?${query}`, { headers: owner }));
      const times: number[] = []; const cpu: number[] = []; const rows: number[][] = [];
      for (const query of [`lot=${code}`, `lot=${code}&productId=p-prova`]) {
        setEnv(live);
        const start = performance.now();
        const res = await ask(query);
        times.push(Math.round(performance.now() - start)); rows.push(rowsRead);
        assert.equal(res.status, 200); const body = await res.json() as RecallBody;
        // Il lotto del giorno 200 è partito nei 20 ordini dei giorni 200, 201 e 202.
        assert.equal(body.items[0].received.length, 60);
        assert.equal(body.items[0].balance.shipped, 600);
        assert.equal(body.truncated, false);
        copy = JSON.parse(JSON.stringify(lastBatch)) as D1Result[]; setEnv(cached);
        assert.equal((await ask(query)).status, 200);
        const cpuStart = process.cpuUsage();
        for (let round = 0; round < 20; round++) assert.equal((await ask(query)).status, 200);
        const used = process.cpuUsage(cpuStart);
        cpu.push(Math.round((used.user + used.system) / 1000 / 20 * 10) / 10);
      }
      setEnv(t.db);
      const sum = (r: number[]) => r.reduce((a, b) => a + b, 0);
      const rowsText = engine === 'd1' ? `; righe lette ${rows.map(r => `${sum(r)} (${r.join(' + ')})`).join(' e ')}` : '';
      console.log(`[${engine}] richiamo su 7.300 ordini archiviati (senza e con l'articolo): ${times.join(' ms e ')} ms; CPU del Worker ${cpu.join(' ms e ')} ms${rowsText}`);
      assert.ok(Math.max(...times) < 5000, `troppo lento: ${times.join(', ')} ms`);
      if (engine === 'd1') for (const r of rows) assert.ok(r.length === 5 && r.every(Number.isFinite), `meta.rows_read di tutte e 5 le letture: ${r.join(', ')}`);
    } finally { setEnv(t.db); await t.close(); }
  });
}

test('[sqlite] richiamo: il laboratorio legge (200), un indirizzo sconosciuto no (401)', async () => {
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
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => String(input) === `https://${team}/cdn-cgi/access/certs` ? Response.json({ keys: [jwk] }) : original(input)) as typeof fetch;
  const t = await sqliteDb(); setEnv(t.db);
  Object.assign((globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!, { AUTH_MODE: 'cloudflare-access', ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, ADMIN_EMAILS: 'ufficio@esempio.it', LAB_EMAILS: 'laboratorio@esempio.it' });
  try {
    await seed(t, oldShipment().s, 9);
    const recall = await loadRoute<Route>('app/api/workspace/recall/route.ts');
    const site = 'https://gestionale.esempio.it';
    const as = async (email: string) => recall.GET(new Request(`${site}/api/workspace/recall?lot=PROVA1`, { headers: { 'cf-access-jwt-assertion': await sign(email) } }));
    const lab = await as('laboratorio@esempio.it');
    assert.equal(lab.status, 200);
    assert.equal(((await lab.json()) as RecallBody).items[0].received[0].customer, 'Market PROVA', 'lo storico ancora nello stato conta anche lui');
    assert.equal((await as('ufficio@esempio.it')).status, 200);
    assert.equal((await as('sconosciuto@esempio.it')).status, 401);
  } finally { globalThis.fetch = original; resetAccessKeyCache(); await t.close(); }
});
