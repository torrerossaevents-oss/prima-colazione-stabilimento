/**
 * Carichi 1/9 via API (motori sqlite e d1): misura dello stato nella lettura, valvola di emergenza a 1,8 MB nel
 * salvataggio (con la voce nello storico), chiusura dal ponte con i dati nuovi presenti e con uno stato grande (1,3–1,5 MB e vicino a 1,8 MB), backup → ripristino con i dati nuovi, permessi del
 * laboratorio. Rifinitura 2 (11/12/2026): chiusura dal ponte oltre i vecchi limiti di quantità; valvola mai nel ponte,
 * solo al salvataggio dall'ufficio; una valvola che fallisce non fa fallire il salvataggio. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, applyAction, initialState, romeDayStart, todayRome, validateState, type Action, type Order, type State } from '../lib/domain.ts';
import { EMERGENCY_STATE_BYTES, emergencyValve, OFFICE_STATE_BYTES } from '../lib/server/workspace.ts';
import { resetAccessKeyCache } from '../lib/server/auth.ts';
import { loadRoute, miniflareDb, setEnv, sqliteDb, type TestDb } from './helpers/d1.ts';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
type Body = { state: State; version: number; duplicate?: boolean; error?: string; code?: string; stateBytes?: number; stateMaxBytes?: number; token?: string };
const origin = 'https://stabilimento.example';
const owner = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
const product = (code: string): Action => ({ type: 'product.add', product: { code, name: 'Cornetto PROVA ' + code, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });

async function routes() {
  return {
    workspace: await loadRoute<Route>('app/api/workspace/route.ts'),
    devices: await loadRoute<Route>('app/api/devices/route.ts'),
    production: await loadRoute<Route>('app/api/devices/production/route.ts'),
    backup: await loadRoute<Route>('app/api/workspace/backup/route.ts'),
  };
}
function client(r: Awaited<ReturnType<typeof routes>>) {
  const post = async (action: Action, expectedVersion: number, requestId: string) => {
    const res = await r.workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify({ action, expectedVersion, requestId }) }));
    return { status: res.status, body: await res.json() as Body };
  };
  const get = async () => (await r.workspace.GET(new Request(origin + '/api/workspace', { headers: owner }))).json() as Promise<Body>;
  return { post, get };
}
async function seed(t: TestDb, state: State, version: number) {
  await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify(state), version, '[]', '2026-01-01T00:00:00.000Z').run();
}
const payloadBytes = async (t: TestDb) => Buffer.byteLength(String((await t.raw('SELECT payload FROM workspaces'))[0].payload));

/** Stato con tutti i dati nuovi dei carichi: mezzi, impostazioni, cliente con contatti, ordine con OdA e piano, EPAL, numeri. */
function carichiState(): State {
  let seq = 0; const now = new Date(Date.now() - 3_600_000).toISOString(); const today = todayRome();
  const act = (s: State, a: Action) => applyAction(s, a, { now, id: () => `prova-carichi-${++seq}` });
  let s = act(initialState(), { type: 'product.add', product: { code: 'A1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, cartonsPerLayer: 8, layersPerPallet: 5 } });
  s = act(s, { type: 'settings.update', settings: { productionArea: 'Cella PROVA' } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2099-12-31', area: 'Cella PROVA', quantity: 100 } });
  s = act(s, { type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }], phone: '06 000 0001', email: 'ordini@prova.invalid', gdo: true, minResidualPercent: 70, deliveryWindow: '06:00-08:00' } });
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } });
  s = act(s, { type: 'carichi.update', settings: { hotOrderDays: 21, epalValueCents: 850, pickupKind: 'DDT' } });
  const c = s.customers![0];
  s = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, customerRef: { number: '4500012345' }, lines: [{ productId: s.products[0].id, quantity: 10 }] } });
  s.orders[0].plan = { day: today, vehicleId: s.vehicles![0].id, stop: 1, doc: { kind: 'DDT', number: '128', date: today }, at: now };
  s.epal = { [c.id]: { balance: 4, firstAt: today, lastAt: today, started: true } };
  s.docIndex = { [`D|${today.slice(0, 4)}`]: ['127'] };
  s.docsPending = [{ orderId: s.orders[0].id, n: 1, at: now, customer: c.name, kind: 'DDT' }];
  validateState(s);
  return { ...s, audit: [] };
}

/**
 * Aggiunge a `s` ordini partiti con documento e carico (30 righe), chiusi da `from` a `from + span − 1` giorni fa, finché lo
 * stato pesa `until` byte. Restituisce quanti ordini ha aggiunto.
 */
function addClosedOrders(s: State, until: number, from: number, span: number): number {
  const today = todayRome();
  s.products.push({ id: 'prod-prova-1', code: 'PROVA-1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, inUse: true });
  for (let l = 0; l < 60; l++) s.lots.push({ id: `lotto-prova-${String(l).padStart(30, '0')}`, productId: 'prod-prova-1', code: '261201', expiry: '2099-12-31', area: 'Cella PROVA', quantity: 1000, blocked: 0 });
  let k = 0;
  while (Buffer.byteLength(JSON.stringify(s)) < until) {
    const day = addDays(today, -(from + (k % span))); const at = new Date(Date.parse(romeDayStart(day)) + 10 * 3_600_000).toISOString();
    const lines = Array.from({ length: 30 }, (_, i) => ({ lotId: s.lots[(k + i) % 60].id, quantity: 6 }));
    const reference = `DDT ${1000 + k} del ${day.split('-').reverse().join('/')}`;
    const order: Order = { id: `ordine-prova-${String(k).padStart(23, '0')}`, customer: 'Market PROVA Bianchi', destination: 'Via di Prova 9 (prova)', delivery: 'noi', deliveryAddress: 'Via di Prova 9 (prova)', date: day, status: 'dispatched', closedAt: at, documentRef: reference,
      lines: lines.map(l => ({ ...l, shipped: 6 })), documents: [{ reference, at, n: 1, quantities: lines, prepared: { n: 1, at, lines: lines.map(l => ({ lotId: l.lotId, quantity: 6, open: 6 })), pallets: 1 }, doc: { kind: 'DDT', number: String(1000 + k), date: day }, load: { pallets: 1, epalOut: 1, epalIn: 0, tempC: -21.5 } }] };
    s.orders.push(order); k++;
  }
  return k;
}

/** Ordini chiusi da 8 a 29 giorni fa, abbastanza da passare 1,8 MB senza arrivare a 2 MB. */
function heavyState(): { state: State; orders: number } {
  // 30 giorni scelti in Configurazione (dal collaudo giro 1 la base è 14): la partition di sempre non sposta niente.
  const s: State = { ...initialState(), products: [], carichi: { hotOrderDays: 30 } };
  const orders = addClosedOrders(s, 1_880_000, 8, 22);
  validateState(s);
  return { state: s, orders };
}

/** Fa crescere lo stato salvato con ordini chiusi, senza passare dal salvataggio (come dopo settimane di lavoro). */
async function grow(t: TestDb, until: number, from: number, span: number, mutate?: (s: State) => void): Promise<number> {
  const s = JSON.parse(String((await t.raw('SELECT payload FROM workspaces'))[0].payload)) as State;
  mutate?.(s);
  const orders = addClosedOrders(s, until, from, span);
  validateState(s);
  await t.db.prepare('UPDATE workspaces SET payload = ? WHERE id = ?').bind(JSON.stringify(s), 'prima-colazione').run();
  return orders;
}

/** Stato dei carichi, ponte registrato e lavorazione partita con il conteggio del ponte: pronta per la chiusura dal pulsante. */
async function deviceRun(t: TestDb, r: Awaited<ReturnType<typeof routes>>) {
  const { post } = client(r);
  await seed(t, carichiState(), 1);
  const created = await (await r.devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: owner, body: '{"op":"create","name":"PC linea PROVA"}' }))).json() as Body;
  const started = await post({ type: 'production.start', ident: 'P1', code: 'A1', operator: 'Operatore PROVA', lotCode: '261101', expiry: '2099-12-31', counting: 'device' }, 1, 'richiesta-avvio-ponte');
  assert.equal(started.status, 200, started.body.error);
  const sessionId = started.body.state.sessions[0].id;
  const closedAt = new Date().toISOString();
  const close = async (eventId: string) => {
    const event = { eventId, type: 'session.close', sessionId, closeRequestId: 'req_' + eventId, counterStart: 1000, counterEnd: 1040, cartons: 40, closedAt };
    const res = await r.production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' }, body: JSON.stringify(event) }));
    return { status: res.status, body: await res.json() as { ok?: boolean; duplicate?: boolean; error?: string } };
  };
  return { sessionId, close };
}
const emergencyAudit = async (t: TestDb) => (await t.raw("SELECT detail, actor FROM workspace_audit WHERE action = 'order.archiveEmergency'")) as { detail: string; actor: string | null }[];

for (const engine of ['sqlite', 'd1'] as const) {
  const open = engine === 'sqlite' ? sqliteDb : miniflareDb;

  test(`[${engine}] lettura con stateBytes e stateMaxBytes; valvola di emergenza oltre 1,8 MB`, async () => {
    const t = await open(); setEnv(t.db); const { post, get } = client(await routes());
    try {
      const empty = await get();
      assert.equal(empty.stateBytes, 0); assert.equal(empty.stateMaxBytes, 2_000_000);
      const { state, orders } = heavyState();
      await seed(t, state, 5);
      const before = await get();
      assert.ok(before.stateBytes! > EMERGENCY_STATE_BYTES && before.stateBytes! < 2_000_000, `stato seminato: ${before.stateBytes} byte`);
      assert.equal(before.stateBytes, await payloadBytes(t), 'stateBytes = byte salvati');
      const saved = await post(product('PROVA-2'), 5, 'richiesta-valvola-1');
      assert.equal(saved.status, 200, saved.body.error);
      const after = await payloadBytes(t);
      assert.ok(after < EMERGENCY_STATE_BYTES, `stato caldo dopo la valvola: ${after} byte`);
      assert.equal(Number((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE kind = 'order'"))[0].n), orders, 'ordini chiusi da più di 7 giorni in archivio');
      assert.equal(saved.body.state.orders.length, 0); assert.equal(saved.body.state.products.length, 2);
      assert.equal((await get()).stateBytes, after);
      const [entry, ...more] = await emergencyAudit(t);
      assert.equal(more.length, 0, 'una sola voce nello storico per la valvola');
      assert.match(entry.detail, new RegExp(`^Archiviazione automatica: lo stato operativo pesava 1,8\\d MB \\(il limite è 2 MB\\), quindi ${orders} ordini chiusi da più di 7 giorni sono andati in archivio subito, invece di restare 30 giorni a portata di mano\\.`));
      assert.match(entry.detail, /\nOrdini: Market PROVA Bianchi \(DDT \d+ del \d\d\/\d\d\/\d{4}\); .*; e altri \d+\.$/);
      assert.ok(entry.detail.length <= 4000, 'entra in una riga dello storico');
      assert.equal(entry.actor, null, 'operazione automatica, senza autore');
      // Il salvataggio dopo non ha più niente da archiviare in fretta: nessuna voce nuova.
      assert.equal((await post(product('PROVA-3'), 6, 'richiesta-valvola-2')).status, 200);
      assert.equal((await emergencyAudit(t)).length, 1);
    } finally { await t.close(); }
  });

  test(`[${engine}] ponte sicuro con stato grande (1,3–1,5 MB, ordini chiusi da 1 a 20 giorni): la chiusura riesce e la misura del peso c'è`, async () => {
    const t = await open(); setEnv(t.db); const r = await routes(); const { get } = client(r);
    try {
      const { sessionId, close } = await deviceRun(t, r);
      const orders = await grow(t, 1_420_000, 1, 20);
      const before = await get();
      assert.ok(before.stateBytes! >= 1_300_000 && before.stateBytes! <= 1_500_000, `stato grande: ${before.stateBytes} byte`);
      assert.equal(before.stateMaxBytes, 2_000_000, 'misura del peso nella lettura');
      const closed = await close('evt_grande_1');
      assert.deepEqual([closed.status, closed.body.ok, closed.body.duplicate], [200, true, false], closed.body.error);
      const again = await close('evt_grande_1');
      assert.deepEqual([again.status, again.body.duplicate], [200, true], 'stesso evento ripetuto dal ponte: nessun doppione');
      const after = await get();
      const session = after.state.sessions.find(s => s.id === sessionId)!;
      assert.deepEqual([session.status, session.closedBy, session.cartons], ['closed', 'device', 40]);
      assert.equal(after.state.orders.length, orders + 1, 'nessun ordine archiviato: tutti dentro i 21 giorni scelti');
      assert.ok(after.stateBytes! >= 1_300_000 && after.stateBytes! <= 1_500_000, `dopo la chiusura: ${after.stateBytes} byte`);
      assert.equal(after.stateMaxBytes, 2_000_000);
      assert.equal((await emergencyAudit(t)).length, 0, 'sotto 1,8 MB la valvola non scatta');
      validateState(after.state);
    } finally { await t.close(); }
  });

  test(`[${engine}] oltre 1,8 MB: la chiusura dal ponte riesce senza valvola; la valvola parte al salvataggio dall'ufficio`, async () => {
    const t = await open(); setEnv(t.db); const r = await routes(); const { get, post } = client(r);
    try {
      const { sessionId, close } = await deviceRun(t, r);
      // Ordini chiusi da 8 a 29 giorni, con 30 giorni scelti: la partition di sempre non ne sposta nessuno.
      const orders = await grow(t, 1_880_000, 8, 22, s => { s.carichi!.hotOrderDays = 30; });
      const before = await get();
      assert.ok(before.stateBytes! > EMERGENCY_STATE_BYTES && before.stateBytes! < 2_000_000, `stato oltre la soglia: ${before.stateBytes} byte`);
      const closed = await close('evt_valvola_1');
      assert.deepEqual([closed.status, closed.body.ok], [200, true], closed.body.error);
      const after = await get();
      const session = after.state.sessions.find(s => s.id === sessionId)!;
      assert.deepEqual([session.status, session.closedBy], ['closed', 'device']);
      assert.equal(after.state.orders.length, orders + 1, 'chiusura dal ponte: nessun ordine spostato');
      assert.equal(Number((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE kind = 'order'"))[0].n), 0, 'archivio degli ordini vuoto');
      assert.equal((await emergencyAudit(t)).length, 0, 'nessuna voce order.archiveEmergency dal ponte');
      assert.ok(after.stateBytes! > EMERGENCY_STATE_BYTES, `dopo la chiusura: ${after.stateBytes} byte`);
      validateState(after.state);
      // Primo salvataggio dall'ufficio: la valvola parte e lo scrive nello storico.
      const saved = await post({ type: 'carichi.update', settings: { epalValueCents: 900 } }, after.version, 'richiesta-valvola-ufficio');
      assert.equal(saved.status, 200, saved.body.error);
      assert.equal(saved.body.state.orders.length, 1, 'resta solo l’ordine aperto dei carichi');
      assert.equal(Number((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE kind = 'order'"))[0].n), orders, 'ordini chiusi da più di 7 giorni in archivio');
      assert.ok(await payloadBytes(t) < EMERGENCY_STATE_BYTES, 'stato caldo sotto la soglia');
      const [entry, ...more] = await emergencyAudit(t);
      assert.equal(more.length, 0);
      assert.match(entry.detail, new RegExp(`quindi ${orders} ordini chiusi da più di 7 giorni sono andati in archivio subito, invece di restare 30 giorni a portata di mano`));
      validateState((await get()).state);
    } finally { await t.close(); }
  });

  test(`[${engine}] collaudo giro 1, punto 5: valvola a scalini, 7 giorni non bastano e passa a 3`, async () => {
    const t = await open(); setEnv(t.db); const r = await routes(); const { get, post } = client(r);
    try {
      await deviceRun(t, r);
      // Ordini chiusi da 4 a 6 giorni fa: con 7 giorni la valvola non ne sposta nessuno, con 3 tutti.
      const orders = await grow(t, 1_880_000, 4, 3);
      const before = await get();
      assert.ok(before.stateBytes! > EMERGENCY_STATE_BYTES, `stato oltre la soglia: ${before.stateBytes} byte`);
      const saved = await post({ type: 'carichi.update', settings: { epalValueCents: 900 } }, before.version, 'richiesta-scalini-1');
      assert.equal(saved.status, 200, saved.body.error);
      assert.equal(Number((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE kind = 'order'"))[0].n), orders, 'ordini chiusi da più di 3 giorni in archivio');
      assert.ok(await payloadBytes(t) < EMERGENCY_STATE_BYTES, 'stato caldo sotto la soglia');
      const [entry, ...more] = await emergencyAudit(t);
      assert.equal(more.length, 0, 'una sola voce');
      assert.match(entry.detail, new RegExp(`quindi ${orders} ordini chiusi da più di 3 giorni sono andati in archivio subito, invece di restare 21 giorni a portata di mano`));
    } finally { await t.close(); }
  });

  test(`[${engine}] collaudo giro 1, punto 5: oltre 1,9 MB l'ufficio si ferma, il ponte chiude fino a 2 MB`, async () => {
    const t = await open(); setEnv(t.db); const r = await routes(); const { get, post } = client(r);
    try {
      const { sessionId, close } = await deviceRun(t, r);
      // Ordini chiusi oggi: nessuna valvola li può spostare.
      await grow(t, 1_930_000, 0, 1);
      const before = await get();
      assert.ok(before.stateBytes! > OFFICE_STATE_BYTES && before.stateBytes! < 2_000_000, `stato fra 1,9 e 2 MB: ${before.stateBytes} byte`);
      const office = await post({ type: 'carichi.update', settings: { epalValueCents: 900 } }, before.version, 'richiesta-ufficio-pieno');
      assert.equal(office.status, 413);
      assert.match(office.body.error!, /1,9 MB/); assert.match(office.body.error!, /la linea continua[\s\S]*scrivi su carta[\s\S]*«Scarica backup completo»/, 'il messaggio dice cosa fare (correzione giro 1)');
      // Revisione del reparto 17/12/2026 (PR #86): l'iPad della Linea salva dalle pagine come l'ufficio, quindi oltre 1,9 MB
      // anche avvio, cartoni e chiusura a mano si fermano. Il testo è per la Linea, non quello dell'ufficio.
      const line = await post({ type: 'production.close', sessionId, override: 'Ponte fermo PROVA', cartons: 40 }, before.version, 'richiesta-linea-pieno');
      assert.equal(line.status, 413);
      // Decisione di Teo (seconda revisione, PR #86): agli operatori della Linea non si chiede niente di nuovo, solo di avvisare l'ufficio.
      assert.match(line.body.error!, /1,9 MB/); assert.match(line.body.error!, /iPad della linea[\s\S]*Avvisa subito l’ufficio\.$/, 'testo per la Linea');
      assert.doesNotMatch(line.body.error!, /dall’ufficio non si salva|carta|backup|assistenza/, 'niente compiti nuovi per la Linea');
      const closed = await close('evt_quasi_pieno_1');
      assert.deepEqual([closed.status, closed.body.ok], [200, true], closed.body.error);
      assert.equal((await get()).state.sessions.find(s => s.id === sessionId)!.closedBy, 'device', 'la chiusura della linea passa');
    } finally { await t.close(); }
  });

  test(`[${engine}] stato oltre i vecchi limiti (11 serie di numeri, 401 saldi EPAL): lettura 200, chiusura dal ponte 200, stato valido`, async () => {
    const t = await open(); setEnv(t.db); const r = await routes(); const { get } = client(r);
    try {
      const { sessionId, close } = await deviceRun(t, r);
      const row = JSON.parse(String((await t.raw('SELECT payload FROM workspaces'))[0].payload)) as State;
      row.docIndex = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`D|${2016 + i}`, [String(i + 1)]]));
      row.epal = Object.fromEntries(Array.from({ length: 401 }, (_, i) => [`cliente-prova-${i}`, { balance: i % 5, firstAt: '2026-12-01', lastAt: '2026-12-10' }]));
      await t.db.prepare('UPDATE workspaces SET payload = ? WHERE id = ?').bind(JSON.stringify(row), 'prima-colazione').run();
      const read = await r.workspace.GET(new Request(origin + '/api/workspace', { headers: owner }));
      assert.equal(read.status, 200, await read.clone().text());
      const closed = await close('evt_limiti_1');
      assert.deepEqual([closed.status, closed.body.ok], [200, true], closed.body.error);
      const after = await get();
      validateState(after.state);
      assert.equal(after.state.sessions.find(s => s.id === sessionId)!.closedBy, 'device');
      assert.equal(Object.keys(after.state.docIndex!).length, 11); assert.equal(Object.keys(after.state.epal!).length, 401);
    } finally { await t.close(); }
  });

  test(`[${engine}] valvola che lancia un errore: il salvataggio dall'ufficio riesce con la partition di sempre`, async () => {
    const t = await open(); setEnv(t.db); const { post, get } = client(await routes());
    const original = emergencyValve.partition; const warn = console.warn; const warnings: unknown[][] = [];
    try {
      const { state } = heavyState();
      await seed(t, state, 5);
      emergencyValve.partition = () => { throw new Error('partition finta PROVA'); };
      console.warn = (...args: unknown[]) => { warnings.push(args); };
      const saved = await post(product('PROVA-2'), 5, 'richiesta-valvola-guasta');
      assert.equal(saved.status, 200, saved.body.error);
      assert.equal(saved.body.state.products.length, 2, 'il salvataggio è andato');
      assert.deepEqual(warnings, [['valvola di emergenza non riuscita', 'Error: partition finta PROVA']]);
      assert.equal((await emergencyAudit(t)).length, 0, 'nessuna voce della valvola');
      assert.equal(Number((await t.raw("SELECT count(*) AS n FROM workspace_archive WHERE kind = 'order'"))[0].n), 0, 'partition di sempre: ordini dentro i 30 giorni restano');
      const after = await get();
      assert.equal(after.version, 6); assert.ok(after.stateBytes! > EMERGENCY_STATE_BYTES);
      validateState(after.state);
    } finally { emergencyValve.partition = original; console.warn = warn; await t.close(); }
  });

  test(`[${engine}] chiusura dal ponte con i dati dei carichi presenti: 200 e stato valido`, async () => {
    const t = await open(); setEnv(t.db); const r = await routes(); const { post, get } = client(r);
    try {
      await seed(t, carichiState(), 1);
      const created = await (await r.devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: owner, body: '{"op":"create","name":"PC linea PROVA"}' }))).json() as Body;
      const started = await post({ type: 'production.start', ident: 'P1', code: 'A1', operator: 'Operatore PROVA', lotCode: '261101', expiry: '2099-12-31', counting: 'device' }, 1, 'richiesta-avvio-ponte');
      assert.equal(started.status, 200, started.body.error);
      const sessionId = started.body.state.sessions[0].id;
      const close = { eventId: 'evt_carichi_1', type: 'session.close', sessionId, closeRequestId: 'req_carichi_1', counterStart: 1000, counterEnd: 1040, cartons: 40, closedAt: new Date().toISOString() };
      const res = await r.production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' }, body: JSON.stringify(close) }));
      assert.equal(res.status, 200, await res.clone().text());
      const after = await get();
      validateState(after.state);
      assert.equal(after.state.sessions[0].closedBy, 'device');
      assert.equal(after.state.vehicles!.length, 1); assert.equal(after.state.carichi!.hotOrderDays, 21);
      assert.equal(after.state.epal![after.state.customers![0].id].balance, 4); assert.deepEqual(Object.values(after.state.docIndex!), [['127']]);
      assert.equal(after.state.orders[0].customerRef!.number, '4500012345'); assert.equal(after.state.orders[0].plan!.stop, 1);
    } finally { await t.close(); }
  });

  test(`[${engine}] backup → ripristino in un archivio vuoto con mezzi, EPAL, numeri e impostazioni: stessa impronta`, async () => {
    const source = await open(); const target = await open();
    setEnv(source.db); const r = await routes(); const { post, get } = client(r);
    try {
      await seed(source, carichiState(), 1);
      const updated = await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 2', plate: 'PROVA02', slots: 6 } }, 1, 'richiesta-backup-1');
      assert.equal(updated.status, 200, updated.body.error);
      const original = (await get()).state;
      const text = await (await r.backup.GET(new Request(origin + '/api/workspace/backup', { headers: owner }))).text();
      const backup = JSON.parse(text) as { digest: string };
      setEnv(target.db);
      const restored = await r.backup.POST(new Request(origin + '/api/workspace/backup', { method: 'POST', headers: owner, body: text }));
      const out = await restored.json() as { digest: string; error?: string };
      assert.equal(restored.status, 200, out.error); assert.equal(out.digest, backup.digest, 'stessa impronta');
      const copy = (await get()).state;
      for (const key of ['vehicles', 'epal', 'docIndex', 'docsPending', 'carichi', 'customers', 'orders', 'products'] as const) assert.deepEqual(copy[key], original[key], key);
    } finally { await source.close(); await target.close(); }
  });

  test(`[${engine}] laboratorio: 403 su mezzi, impostazioni dei carichi, rettifica EPAL e correzione del documento`, async () => {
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
    let version = 0;
    const post = async (email: string, action: unknown) => {
      const res = await workspace.POST(new Request(site + '/api/workspace', { method: 'POST', headers: { 'cf-access-jwt-assertion': await sign(email), origin: site, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) }));
      const body = await res.json() as { version?: number; code?: string }; if (res.ok && body.version !== undefined) version = body.version;
      return { status: res.status, code: body.code };
    };
    try {
      const lab = 'laboratorio@esempio.it';
      for (const action of [
        { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA', plate: 'PROVA01', slots: 8 } },
        { type: 'carichi.update', settings: { hotOrderDays: 7 } },
        { type: 'epal.adjust', customerId: 'c1', delta: 2, kind: 'rettifica', reason: 'Prova', responsible: 'Ufficio PROVA' },
        { type: 'order.docFix', orderId: 'o1', n: 1, doc: { kind: 'DDT', number: '128', date: '2026-12-11' }, reason: 'Prova', responsible: 'Ufficio PROVA' },
      ]) assert.deepEqual(await post(lab, action), { status: 403, code: 'forbidden' }, action.type);
      // EPAL rese: il laboratorio passa il controllo dei permessi; la regola del pezzo 2 risponde 422 perché il cliente c1 non c'è.
      const epal = await post(lab, { type: 'epal.return', customerId: 'c1', quantity: 1 });
      assert.equal(epal.status, 422, 'EPAL rese: permesso al laboratorio, cliente inesistente rifiutato dalla regola');
      assert.notEqual(epal.code, 'forbidden', 'EPAL rese: non è un rifiuto per permessi');
      assert.equal((await post('ufficio@esempio.it', { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA', plate: 'PROVA01', slots: 8 } })).status, 200, 'l’amministrazione aggiunge il mezzo');
    } finally { globalThis.fetch = original; await t.close(); }
  });
}
