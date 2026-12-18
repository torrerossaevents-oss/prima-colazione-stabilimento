/**
 * Flusso completo, pezzo F1: permessi controllati dal server (R3 di architetto-v3/v4, correzioni v4.1 punto 4).
 * Il laboratorio non toglie merce ad altri ordini, non cambia lotti, non aggiunge cartoni, non chiude residui e non decide
 * sul cartone rotto: può solo il pronto semplice, le righe ridotte, «da chiarire» e il cartone rotto «da decidere».
 * Casi 5b, 14, 16, 23 e 23b, anche dall'API con l'accesso del laboratorio. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { canRecord, canRecordAction, LAB_ACTIONS } from '../lib/permissions.ts';
import { applyAction, initialState, orderSheetCode, validateState, type Action, type State } from '../lib/domain.ts';
import { resetAccessKeyCache } from '../lib/server/auth.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';

const L = 'lotto-prova-1';
const prepare = (extra: Record<string, unknown> = {}) => ({ type: 'order.prepare', orderId: 'o1', ...extra }) as Action;

test('LAB_ACTIONS: «cambia lotto» esce, «da chiarire» entra', () => {
  assert.equal(LAB_ACTIONS.has('order.swapLot'), false);
  assert.equal(LAB_ACTIONS.has('order.unclear'), true);
  assert.equal(canRecord('laboratorio', 'order.swapLot'), false);
});

test('canRecordAction: il laboratorio solo con il pronto semplice; l’amministrazione sempre', () => {
  const lab = (a: unknown) => canRecordAction('laboratorio', a);
  // Caso 16 (non cambia): pronto semplice, righe ridotte, codice del foglio, pedane.
  assert.equal(lab(prepare()), true);
  assert.equal(lab(prepare({ lines: [{ lotId: L, quantity: 3, reason: 'mancano' }], sheet: '7KQ3', pallets: 1, accept: [], extra: [], swaps: [], broken: [], closeRest: false })), true);
  // Caso 23b: cartone rotto «da decidere».
  assert.equal(lab(prepare({ broken: [{ lotId: L, quantity: 1, decide: true }] })), true);
  assert.equal(lab({ type: 'order.unclear', orderId: 'o1', note: 'Prova' }), true);
  // Casi 14 e 23, e A2: tutto quello che tocca altri ordini, lotti o residui.
  for (const extra of [
    { extra: [{ lotId: L, quantity: 2, agreed: true }] },
    { accept: ['o2'] },
    { closeRest: true },
    { swaps: [{ fromLotId: L, toLotId: 'lotto-prova-2', quantity: 1 }] },
    { broken: [{ lotId: L, quantity: 1, later: true }] },
    { broken: [{ lotId: L, quantity: 1, later: false }] },
    { broken: [{ lotId: L, quantity: 1, decide: true, later: false }] },
    { broken: [{ lotId: L, quantity: 1, decide: 'sì' }] },
    { broken: 'tutti' },
    { extra: 'tutti' },
  ]) assert.equal(lab(prepare(extra)), false, JSON.stringify(extra));
  assert.equal(lab({ type: 'order.swapLot', orderId: 'o1' }), false, 'caso 5b');
  assert.equal(lab({ type: 'lot.scrap', lotId: L, quantity: 1, brokenOf: { orderId: 'o1', n: 1 } }), false);
  assert.equal(lab(null), false); assert.equal(lab('order.prepare'), false);
  for (const extra of [{}, { extra: [{ lotId: L, quantity: 2, agreed: true }] }, { closeRest: true }, { broken: [{ lotId: L, quantity: 1, later: true }] }])
    assert.equal(canRecordAction('amministrazione', prepare(extra)), true);
  assert.equal(canRecordAction('amministrazione', { type: 'order.swapLot' }), true);
  assert.equal(canRecordAction('amministrazione', { type: 'production.deviceClose' }), false, 'solo il ponte');
});

/** Stato con l'ordine o1 di 10 CRT prenotati sul lotto, non pronto, e o2 pronto (per swapLot). */
function stato(): State {
  let seq = 0; const now = new Date(Date.now() - 3_600_000).toISOString();
  const act = (s: State, a: Action) => applyAction(s, a, { now, id: () => `prova-perm-${++seq}` });
  let s = act(initialState(), { type: 'product.add', product: { code: 'A1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'settings.update', settings: { productionArea: 'Cella PROVA' } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2099-12-31', area: 'Cella PROVA', quantity: 100 } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261202', expiry: '2099-12-31', area: 'Cella PROVA', quantity: 100 } });
  s = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', lines: [{ lotId: s.lots[0].id, quantity: 10 }] } });
  s = act(s, { type: 'order.create', order: { customer: 'Forno PROVA', delivery: 'ritira', lines: [{ lotId: s.lots[0].id, quantity: 10 }] } });
  s = act(s, { type: 'order.prepare', orderId: s.orders[1].id });
  // Pronto «vecchio», senza la conferma del carico (F4b, caso 5): solo lì si registra ancora il lotto preso diverso.
  delete s.orders[1].prepared!.confirm;
  validateState(s);
  return { ...s, audit: [] };
}

test('[sqlite] API con l’accesso del laboratorio: 403 per swapLot, cartoni in più e cartone rotto deciso; 200 per il pronto semplice e «da decidere»', async () => {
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
  const t = await sqliteDb(); setEnv(t.db);
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input) === `https://${team}/cdn-cgi/access/certs` ? Response.json({ keys: [jwk] }) : original(input, init)) as typeof fetch;
  Object.assign((globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!, { AUTH_MODE: 'cloudflare-access', ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, ADMIN_EMAILS: 'ufficio@esempio.it', LAB_EMAILS: 'laboratorio@esempio.it' });
  const site = 'https://gestionale.esempio.it';
  type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const seed = stato();
  await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify(seed), 1, '[]', '2026-01-01T00:00:00.000Z').run();
  let version = 1;
  const post = async (email: string, action: unknown) => {
    const res = await workspace.POST(new Request(site + '/api/workspace', { method: 'POST', headers: { 'cf-access-jwt-assertion': await sign(email), origin: site, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) }));
    const body = await res.json() as { version?: number; code?: string; error?: string; state?: State }; if (res.ok && body.version !== undefined) version = body.version;
    return { status: res.status, code: body.code, error: body.error, state: body.state };
  };
  const read = async () => (await (await workspace.GET(new Request(site + '/api/workspace', { headers: { 'cf-access-jwt-assertion': await sign('ufficio@esempio.it') } }))).json()) as { state: State; version: number };
  try {
    const lab = 'laboratorio@esempio.it';
    const [o1, o2] = seed.orders.map(o => o.id); const [l1, l2] = seed.lots.map(l => l.id);
    const before = await read();
    // Caso 5b: swapLot del laboratorio, 403 dall'API e stato invariato.
    assert.deepEqual(await post(lab, { type: 'order.swapLot', orderId: o2, fromLotId: l1, toLotId: l2, quantity: 5, reason: 'Pila davanti (prova)' }).then(r => [r.status, r.code]), [403, 'forbidden']);
    // Casi 14 e 23: cartoni in più, chiusura del resto, lotto diverso, cartone rotto deciso.
    for (const extra of [
      { extra: [{ lotId: l1, quantity: 2, agreed: true }] },
      { closeRest: true, lines: [{ lotId: l1, quantity: 5, reason: 'cliente' }] },
      { swaps: [{ fromLotId: l1, toLotId: l2, quantity: 5 }] },
      { lines: [{ lotId: l1, quantity: 9, reason: 'altro', note: 'cartone rotto' }], broken: [{ lotId: l1, quantity: 1, later: true }] },
    ]) assert.deepEqual(await post(lab, { type: 'order.prepare', orderId: o1, ...extra }).then(r => [r.status, r.code]), [403, 'forbidden'], JSON.stringify(extra));
    const after = await read();
    assert.equal(after.version, before.version, 'nessun salvataggio');
    assert.deepEqual(after.state.orders, before.state.orders, 'stato invariato');
    // Caso 16: il pronto semplice passa, e senza cartoni rotti anche «Annulla pronto».
    // Correzione giro 1: anche il laboratorio scrive il codice del foglio.
    const sheetOf = async () => orderSheetCode((await read()).state.orders.find(o => o.id === o1)!);
    const simple = await post(lab, { type: 'order.prepare', orderId: o1, sheet: await sheetOf() });
    assert.equal(simple.status, 200, simple.error);
    assert.equal((await post(lab, { type: 'order.unprepare', orderId: o1, reason: 'Prova' })).status, 200);
    // Caso 23b: «da decidere» passa e resta finché l'amministrazione risponde (collaudo F1, difetto 2): «Annulla pronto»
    // del laboratorio si rifiuta, così il cartone rotto non riparte come merce buona con un pronto semplice.
    const decide = await post(lab, { type: 'order.prepare', orderId: o1, sheet: await sheetOf(), lines: [{ lotId: l1, quantity: 9, reason: 'altro', note: 'cartone rotto' }], broken: [{ lotId: l1, quantity: 1, decide: true }] });
    assert.equal(decide.status, 200, decide.error);
    assert.deepEqual(await post(lab, { type: 'order.unprepare', orderId: o1, reason: 'Prova' }).then(r => [r.status, r.error]), [422, 'Nel pronto c’è un cartone rotto con lo scarto da registrare (A1 lotto 261201 × 1): registra prima lo scarto, poi annulla il pronto.']);
    // L'amministrazione risponde Sì con lo scarto; poi «Annulla pronto» passa: il cartone rotto è uscito dal lotto (99) e
    // quello che il cliente vuole dopo torna da merce buona libera, con l'assegnazione da sola (riga di nuovo 10).
    const yes = await post('ufficio@esempio.it', { type: 'lot.scrap', lotId: l1, quantity: 1, fromBlocked: false, reason: 'Cartone rotto (prova)', responsible: 'Ufficio PROVA', brokenOf: { orderId: o1, n: 1, later: true } });
    assert.equal(yes.status, 200, yes.error);
    assert.equal((await post(lab, { type: 'order.unprepare', orderId: o1, reason: 'Prova' })).status, 200);
    const end = (await read()).state;
    assert.equal(end.lots.find(l => l.id === l1)!.quantity, 99);
    assert.deepEqual(end.orders.find(o => o.id === o1)!.lines.map(l => l.quantity), [10]);
    assert.equal(end.orders.find(o => o.id === o1)!.toProduce, undefined);
    // L'amministrazione può tutto quello che il laboratorio non può.
    assert.equal((await post('ufficio@esempio.it', { type: 'order.swapLot', orderId: o2, fromLotId: l1, toLotId: l2, quantity: 5, reason: 'Pila davanti (prova)' })).status, 200);
  } finally { globalThis.fetch = original; await t.close(); }
});
