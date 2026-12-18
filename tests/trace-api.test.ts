/**
 * Ricerca per articolo con periodo via API (flusso completo, pezzo F9), motori sqlite e d1: GET /api/workspace/recall
 * con productId e senza lot. Ordine archiviato (oltre i 14 giorni dello stato) trovato con numero e data, periodo di base
 * 3 mesi, periodo scelto, filtro del cliente, errori 400 e 401, una sola chiamata a db.batch, nessuna scrittura; un anno
 * finto di 7.300 ordini archiviati misurato (righe lette e CPU), con il taglio oltre 2.000 ordini. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, applyAction, initialState, todayRome, type Action, type State } from '../lib/domain.ts';
import { traceDefaultFrom, type TraceResult } from '../lib/trace-search.ts';
import { type RecallResult } from '../lib/lot-recall.ts';
import { loadRoute, miniflareDb, setEnv, sqliteDb, type TestDb } from './helpers/d1.ts';

// CPU del solo filo principale (dove gira la richiesta), senza i fili di servizio di node: process.threadCpuUsage c'è da
// node 23.9 e 22.19; con un node più vecchio (la CI usa 22.13) si ripiega sulla CPU di tutto il processo.
const mainThreadCpu = (since?: NodeJS.CpuUsage) => (process.threadCpuUsage ? process.threadCpuUsage(since) : process.cpuUsage(since));
/**
 * Costo della richiesta da confrontare con il limite: il più basso fra il giro più veloce (tempo trascorso) e la CPU media
 * del filo principale. Il PC carico di altri lavori gonfia il tempo trascorso ma non la CPU (revisione del reparto 17/12/2026:
 * giro più veloce fino a 137 ms con CPU del filo principale 32-35 ms); una pulizia della memoria gonfia la CPU media ma non
 * il giro più veloce. Una lettura davvero più cara le alza tutte e due, quindi il limite la ferma ancora.
 */
const cpuCost = (fastest: number, mainThread: number) => Math.min(fastest, mainThread);

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
type TraceBody = TraceResult & { error?: string; appVersion?: string };
const origin = 'https://stabilimento.example';
const owner = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };

async function seed(t: TestDb, state: State, version: number) {
  await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify(state), version, '[]', '2026-01-01T00:00:00.000Z').run();
}

/** Tre uscite dello stesso articolo: 120 giorni fa (fuori dai 3 mesi), 40 giorni fa e 3 giorni fa; più un altro articolo. */
function threeShipments() {
  const today = todayRome();
  let seq = 0; const at = (day: string, h: number) => `${day}T${String(h).padStart(2, '0')}:00:00.000Z`;
  let s = initialState();
  const run = (a: Action, when: string) => { s = applyAction(s, a, { now: when, id: () => `prova-${++seq}`, actor: 'Ufficio PROVA', legacyDispatch: true }); };
  const first = addDays(today, -130);
  run({ type: 'product.add', product: { code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, at(first, 6));
  run({ type: 'product.add', product: { code: '00456', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, at(first, 6));
  run({ type: 'customer.add', customer: { code: 'C0123', name: 'Market PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }], phone: '045 1234567' } }, at(first, 6));
  run({ type: 'customer.add', customer: { code: 'C0456', name: 'Bar PROVA', addresses: [{ address: 'Via PROVA 2, Verona' }] } }, at(first, 6));
  const [p, other] = s.products; const [c1, c2] = s.customers!;
  const ship = (daysAgo: number, code: string, customer: typeof c1, quantity: number, reference: string, productId = p.id) => {
    const day = addDays(today, -daysAgo);
    run({ type: 'lot.receive', lot: { productId, code, expiry: addDays(today, 300), area: 'Cella PROVA', quantity } }, at(day, 6));
    const lot = s.lots.find(l => l.code === code && l.productId === productId)!;
    run({ type: 'order.create', order: { customerId: customer.id, delivery: 'noi', deliveryAddressId: customer.addresses[0].id, lines: [{ lotId: lot.id, quantity }] } }, at(day, 7));
    const id = s.orders.at(-1)!.id;
    run({ type: 'order.prepare', orderId: id }, at(day, 8));
    run({ type: 'order.dispatch', orderId: id, documentRef: reference }, at(day, 9));
  };
  ship(120, 'PROVA120', c1, 12, 'DDT 120');
  ship(40, 'PROVA040', c1, 54, 'DDT 41');
  ship(40, 'ALTRO040', c1, 9, 'DDT 42', other.id);
  ship(3, 'PROVA003', c2, 6, 'Consegna PROVA tre');
  return { s, p, today };
}

test('limite di CPU della ricerca: il PC carico non lo fa cadere, una lettura più cara sì (revisione del reparto 17/12/2026)', () => {
  // [giro più veloce, CPU del filo principale, limite] → passa? Misure vere della prova sotto, con e senza PC carico.
  const table: [number, number, number, boolean][] = [
    [20.9, 22.7, 30, true],    // 3 mesi, PC libero: come prima
    [48.4, 18.8, 30, true],    // 3 mesi, PC carico: prima cadeva
    [137, 33.6, 60, true],     // un anno, PC carico al 100%: prima cadeva
    [79.5, 35.2, 60, true],    // un anno, PC carico: prima cadeva
    [28.3, 35.2, 60, true],    // un anno, PC libero: come prima
    [25, 70, 60, true],        // pulizia della memoria durante i giri: come prima
    [31, 31, 30, false],       // 3 mesi davvero più cari: cade come prima
    [75, 72, 60, false],       // un anno davvero più caro: cade come prima
    [140, 61, 60, false],      // più caro e PC carico: cade lo stesso
  ];
  for (const [fastest, mainThread, limit, passes] of table) assert.equal(cpuCost(fastest, mainThread) < limit, passes, `${fastest} / ${mainThread} ms, limite ${limit}`);
});

for (const engine of ['sqlite', 'd1'] as const) {
  const open = engine === 'sqlite' ? sqliteDb : miniflareDb;

  test(`[${engine}] ricerca per articolo: archivio oltre i 14 giorni, numero con la data, periodo, cliente, errori, un solo batch`, async () => {
    const t = await open(); setEnv(t.db);
    const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
    const recall = await loadRoute<Route>('app/api/workspace/recall/route.ts');
    const get = async (query: string, headers: Record<string, string> = owner) => { const res = await recall.GET(new Request(`${origin}/api/workspace/recall?${query}`, { headers })); return { status: res.status, body: await res.json() as TraceBody }; };
    try {
      const f = threeShipments();
      await seed(t, f.s, 20);
      // Un salvataggio qualsiasi archivia gli ordini chiusi da più di 14 giorni, i loro lotti vuoti e lo storico.
      const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify({ action: { type: 'product.add', product: { code: '00999', name: 'Articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, expectedVersion: 20, requestId: 'prova-trace-0001' }) }));
      assert.equal(res.status, 200);
      assert.deepEqual((await t.raw("SELECT kind, count(*) AS n FROM workspace_archive GROUP BY kind ORDER BY kind")).map(r => [r.kind, Number(r.n)]), [['lot', 3], ['order', 3]]);

      // Spia: una sola chiamata a db.batch, nessuna lettura fuori dal batch.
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
      const found = await get(`productId=${f.p.id}`);
      setEnv(t.db);
      assert.equal(found.status, 200, found.body.error);
      assert.deepEqual([batches, outside], [1, 0], 'tutte le letture in un solo db.batch');
      const b = found.body;
      assert.deepEqual([b.kind, b.code, b.from, b.to, b.archiveIncluded, b.truncated, b.appVersion], ['product', '00123', traceDefaultFrom(f.today), f.today, true, false, 'sviluppo']);
      // Di base 3 mesi: l'uscita di 40 giorni fa (archiviata) e quella di 3 giorni fa sì, quella di 120 giorni fa no.
      assert.deepEqual(b.sales.map(x => [x.lot, x.customer, x.quantity, x.document]), [
        ['PROVA040', 'Market PROVA', 54, `DDT 41/${addDays(f.today, -40).slice(0, 4)} del ${addDays(f.today, -40).split('-').reverse().join('/')}`],
        ['PROVA003', 'Bar PROVA', 6, `Consegna PROVA tre del ${addDays(f.today, -3).split('-').reverse().join('/')}`],
      ]);
      assert.equal(b.sales[0].phone, '045 1234567');
      assert.deepEqual([b.totals.sold, b.totals.customers], [60, 2]);
      for (const x of b.sales) assert.match(x.document, / del \d{2}\/\d{2}\/\d{4}$/);

      // Periodo scelto: anche l'uscita di 120 giorni fa.
      const longer = await get(`productId=${f.p.id}&from=${addDays(f.today, -200)}&to=${f.today}`);
      assert.deepEqual(longer.body.sales.map(x => x.lot), ['PROVA120', 'PROVA040', 'PROVA003']);
      const before = await get(`productId=${f.p.id}&from=${addDays(f.today, -200)}&to=${addDays(f.today, -100)}`);
      assert.deepEqual(before.body.sales.map(x => x.lot), ['PROVA120']);
      // Filtro del cliente (codice o parte del nome); lot vuoto con l'articolo è la stessa ricerca.
      assert.deepEqual((await get(`productId=${f.p.id}&customer=c0456`)).body.sales.map(x => x.customer), ['Bar PROVA']);
      assert.deepEqual((await get(`lot=&productId=${f.p.id}&customer=${encodeURIComponent(' market ')}`)).body.sales.map(x => x.customer), ['Market PROVA']);
      // Con il lotto resta il richiamo di prima (nessun «kind»).
      const lotRecall = await get(`lot=PROVA040&productId=${f.p.id}`);
      assert.equal(lotRecall.status, 200);
      assert.equal(lotRecall.body.kind, undefined);

      assert.equal((await get(`productId=${f.p.id}`, {})).status, 401);
      const bad = async (query: string, error: string) => { const r = await get(query); assert.equal(r.status, 400, query); assert.equal(r.body.error, error, query); };
      await bad(`productId=${f.p.id}&from=2026-02-30`, 'Scrivi le date del periodo come AAAA-MM-GG, per esempio 2026-12-14.');
      await bad(`productId=${f.p.id}&to=14%2F12%2F2026`, 'Scrivi le date del periodo come AAAA-MM-GG, per esempio 2026-12-14.');
      await bad(`productId=${f.p.id}&from=2026-12-10&to=2026-12-01`, 'La data di inizio è dopo la data di fine: scambiale.');
      await bad(`productId=${f.p.id}&from=2025-01-01&to=2026-01-02`, 'Il periodo è più lungo di un anno: scegli date più vicine.');
      await bad(`productId=${f.p.id}&customer=${'x'.repeat(81)}`, 'Scrivi al massimo 80 caratteri per il cliente.');
      await bad('productId=a%20b', 'Articolo non valido.');
      await bad('', 'Scrivi il lotto da cercare, per esempio 261204.');
      assert.equal((await t.raw('SELECT version FROM workspaces'))[0].version, 21, 'la ricerca non scrive niente');
    } finally { setEnv(t.db); await t.close(); }
  });

  test(`[${engine}] F10: pedana, merce non partita, «da correggere in TeamSystem» e Move.day anche dall'archivio`, async () => {
    const t = await open(); setEnv(t.db);
    const recall = await loadRoute<Route>('app/api/workspace/recall/route.ts');
    const get = async (query: string) => { const res = await recall.GET(new Request(`${origin}/api/workspace/recall?${query}`, { headers: owner })); return { status: res.status, body: await res.json() as TraceBody & RecallResult & { error?: string } }; };
    try {
      const today = todayRome(); const d = addDays(today, -40); const at = (day: string, h: number) => `${day}T${String(h).padStart(2, '0')}:00:00.000Z`;
      // Stato caldo: l'articolo e la voce «partito-diverso» ancora aperta per l'ordine A (archiviato).
      const state: State = { ...initialState(), products: [{ id: 'p-prova', code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, inUse: true }],
        tsFixes: [{ id: 'fix-prova', at: at(d, 12), kind: 'partito-diverso', text: 'Lotto partito diverso nell’uscita 1 (DDT 812 PROVA): correggi il documento in TeamSystem.', orderId: 'ord-a' }] };
      await seed(t, state, 1);
      const lot = (id: string, code: string) => ({ kind: 'lot', id, day: d, ref: `p-prova|${code}`, search: code, payload: JSON.stringify({ id, productId: 'p-prova', code, expiry: addDays(d, 365), area: 'Cella PROVA', quantity: 0, blocked: 0 }) });
      const doc = (number: string, quantities: [string, number][], extra: Record<string, unknown>) => ({ reference: `DDT ${number} del ${d.split('-').reverse().join('/')}`, at: at(d, 9), n: 1, quantities: quantities.map(([lotId, quantity]) => ({ lotId, quantity })), doc: { kind: 'DDT', number, date: d }, load: { pallets: 1, epalOut: 0, epalIn: 0, vehicleName: 'Furgone PROVA 1', plate: 'AB123CD' }, ...extra });
      const loads = (rows: [string, number][]) => ({ prepared: { n: 1, at: at(d, 8), lines: [], loads: [{ v: 1, at: at(d, 8), pallets: [{ k: 'mista', r: rows }] }] } });
      const order = (id: string, customer: string, document: Record<string, unknown>) => ({ kind: 'order', id, day: d, ref: '', search: customer.toLowerCase(), payload: JSON.stringify({ id, customer, destination: 'Via PROVA', delivery: 'noi', deliveryAddress: 'Via PROVA', status: 'dispatched', closedAt: at(d, 9), lines: [], documents: [document] }) });
      const rows = [
        lot('lot-a', '261204'), lot('lot-b', '261205'),
        // A: P1 con 261204 × 30 e 261205 × 10, voce aperta. B: non partita (prima «più tardi»). C: pedane che non tornano (5 su 6).
        order('ord-a', 'Market PROVA', doc('812', [['lot-a', 30], ['lot-b', 10]], loads([['lot-a', 30], ['lot-b', 10]]))),
        order('ord-b', 'Bar PROVA', doc('813', [['lot-a', 6]], { ...loads([['lot-a', 6]]), late: { at: at(d, 10), day: addDays(d, 1), where: 'cella', reason: 'Camion guasto (prova)' }, notLeft: { at: at(d, 11), reason: 'Non la vuole più (prova)' } })),
        order('ord-c', 'Forno PROVA', doc('814', [['lot-a', 6]], loads([['lot-a', 5]]))),
      ];
      await t.db.prepare("INSERT INTO workspace_archive (workspace_id, kind, id, day, ref, search, payload, archived_version) SELECT 'prima-colazione', json_extract(value, '$.kind'), json_extract(value, '$.id'), json_extract(value, '$.day'), json_extract(value, '$.ref'), json_extract(value, '$.search'), json_extract(value, '$.payload'), 1 FROM json_each(?)").bind(JSON.stringify(rows)).run();
      // Storico: entrata con la data del documento (d) registrata 2 giorni dopo; entrata senza data 2 giorni dopo; entrata
      // registrata il giorno d con il documento di 5 giorni dopo.
      const audit = [
        { id: 'aud-1', at: at(addDays(d, 2), 9), action: 'lot.receive', detail: 'Entrata PROVA con documento', moves: JSON.stringify([{ lotId: 'lot-a', delta: 12, kind: 'receive', day: d }]) },
        { id: 'aud-2', at: at(addDays(d, 2), 10), action: 'lot.receive', detail: 'Entrata PROVA senza documento', moves: JSON.stringify([{ lotId: 'lot-a', delta: 5, kind: 'receive' }]) },
        { id: 'aud-3', at: at(d, 7), action: 'lot.receive', detail: 'Entrata PROVA documento dopo', moves: JSON.stringify([{ lotId: 'lot-a', delta: 7, kind: 'receive', day: addDays(d, 5) }]) },
      ];
      await t.db.prepare("INSERT INTO workspace_audit (id, workspace_id, at, action, detail, actor, moves, version, continuation) SELECT json_extract(value, '$.id'), 'prima-colazione', json_extract(value, '$.at'), json_extract(value, '$.action'), json_extract(value, '$.detail'), 'Ufficio PROVA', json_extract(value, '$.moves'), 1, 0 FROM json_each(?)").bind(JSON.stringify(audit)).run();

      // Ricerca per articolo nel periodo che finisce il giorno d: le tre uscite, con pedana e note; l'entrata con la data del documento.
      const h = await get(`productId=p-prova&from=${addDays(d, -10)}&to=${d}`);
      assert.equal(h.status, 200, h.body.error);
      const byDoc = new Map(h.body.sales.map(x => [`${x.docNumber}|${x.lot}`, x]));
      assert.deepEqual([byDoc.get('812|261204')!.pallets, byDoc.get('812|261204')!.tsFix, byDoc.get('812|261205')!.pallets], ['P1 (30)', true, 'P1 (10)']);
      assert.deepEqual([byDoc.get('813|261204')!.notLeft, byDoc.get('813|261204')!.late], [true, { day: addDays(d, 1), where: 'cella' }]);
      assert.deepEqual([byDoc.get('814|261204')!.palletsCheck, byDoc.get('814|261204')!.pallets], [true, undefined]);
      assert.equal(byDoc.get('812|261204')!.produced, '2026-12-04', 'giorno di produzione dal codice del lotto');
      assert.equal(h.body.totals.sold, 30 + 10 + 6, 'la merce non partita non conta');
      assert.deepEqual(h.body.production.map(x => [x.day, x.cartons]), [[d, 12]], 'conta la data del documento, non la registrazione');
      const later = await get(`productId=p-prova&from=${addDays(d, 1)}&to=${addDays(d, 10)}`);
      assert.deepEqual(later.body.production.map(x => [x.day, x.cartons]), [[addDays(d, 2), 5], [addDays(d, 5), 7]]);

      // Richiamo per lotto: la stessa pedana, le note e «Altri movimenti» con la data del documento.
      const r = await get('lot=261204&productId=p-prova');
      assert.equal(r.status, 200, r.body.error);
      const rec = new Map(r.body.items[0].received.map(x => [x.orderId, x]));
      assert.deepEqual([rec.get('ord-a')!.pallets, rec.get('ord-a')!.tsFix, rec.get('ord-b')!.notLeft, rec.get('ord-c')!.palletsCheck], ['P1 (30)', true, true, true]);
      assert.deepEqual(r.body.items[0].otherMoves.map(m => [m.detail, m.day ?? null]), [['Entrata PROVA documento dopo', addDays(d, 5)], ['Entrata PROVA con documento', d], ['Entrata PROVA senza documento', null]]);
      assert.equal((await t.raw('SELECT version FROM workspaces'))[0].version, 1, 'la ricerca non scrive niente');
    } finally { setEnv(t.db); await t.close(); }
  });

  test(`[${engine}] ricerca per articolo: un anno finto di 7.300 ordini archiviati, righe lette e CPU`, async () => {
    const t = await open(); setEnv(t.db);
    const recall = await loadRoute<Route>('app/api/workspace/recall/route.ts');
    try {
      const today = todayRome();
      const state: State = { ...initialState(), products: [{ id: 'p-prova', code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, inUse: true }] };
      await seed(t, state, 1);
      // Come tests/recall-api.test.ts: 365 giorni × 20 ordini, il lotto del giorno, 3 righe per ordine, storico con i
      // movimenti; in più una lavorazione archiviata al giorno.
      const lotRows: unknown[] = []; const orderRows: unknown[] = []; const auditRows: unknown[] = [];
      for (let d = 0; d < 365; d++) {
        const day = addDays(today, -400 + d); const code = 'P' + day.replaceAll('-', '');
        lotRows.push({ kind: 'lot', id: `lot-${d}`, day, ref: `p-prova|${code}`, search: code.toLowerCase(), payload: JSON.stringify({ id: `lot-${d}`, productId: 'p-prova', code, expiry: addDays(day, 365), area: 'Cella PROVA', quantity: 0, blocked: 0 }) });
        lotRows.push({ kind: 'session', id: `ses-${d}`, day, ref: 'p-prova', search: code.toLowerCase(), payload: JSON.stringify({ id: `ses-${d}`, productId: 'p-prova', productCode: '00123', productName: 'Cornetto PROVA', unitsPerBox: 1, day, operator: 'Operatore PROVA', lotCode: code, expiry: addDays(day, 365), status: 'closed', cartons: 600, startedAt: `${day}T05:00:00.000Z`, source: 'manual', stockLoaded: true }) });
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

      let rowsRead: number[] = []; let lastBatch: D1Result[] = [];
      const live = { prepare: (q: string) => t.db.prepare(q), batch: async (list: D1PreparedStatement[]) => {
        lastBatch = await t.db.batch(list); rowsRead = lastBatch.map(r => Number(r.meta?.rows_read ?? NaN)); return lastBatch;
      } } as unknown as D1Database;
      // CPU come in recall-api: la stessa GET con il batch già letto, media di 20 giri dopo un giro di riscaldamento.
      let copy: D1Result[] = [];
      const statement = { bind: () => statement };
      const cached = { prepare: () => statement, batch: async () => copy } as unknown as D1Database;
      const ask = (query: string) => recall.GET(new Request(`${origin}/api/workspace/recall?${query}`, { headers: owner }));
      // Di base 3 mesi; poi l'anno intero (365 giorni), che supera i 2.000 ordini e si taglia.
      const yearFrom = addDays(today, -400); const yearTo = addDays(today, -36);
      const cases = [
        { query: 'productId=p-prova', truncated: false },
        { query: `productId=p-prova&from=${yearFrom}&to=${yearTo}`, truncated: true },
      ];
      const times: number[] = []; const cpu: number[] = []; const main: number[] = []; const fastest: number[] = []; const rows: number[][] = [];
      for (const c of cases) {
        setEnv(live);
        const start = performance.now();
        const res = await ask(c.query);
        times.push(Math.round(performance.now() - start)); rows.push(rowsRead);
        assert.equal(res.status, 200);
        const body = await res.json() as TraceBody;
        assert.equal(body.truncated, c.truncated, c.query);
        if (!c.truncated) {
          // Giorni con ordini dentro i 3 mesi: dal giorno di inizio a 36 giorni fa; 20 ordini × 3 lotti al giorno.
          let days = 0; for (let d = 0; d < 365; d++) { const day = addDays(today, -400 + d); if (day >= body.from && day <= body.to) days++; }
          assert.equal(body.salesTotal, days * 60);
          assert.equal(body.sales.length, 500, 'nella risposta solo le 500 righe più recenti');
          assert.equal(body.sales.at(-1)!.date, body.to > addDays(today, -36) ? addDays(today, -36) : body.to);
          assert.equal(body.totals.sold, days * 600);
          assert.equal(body.byCustomer.length, 20);
          assert.equal(body.byCustomer.reduce((t, c) => t + c.quantity, 0), days * 600);
          assert.equal(body.production.length, days);
          for (const x of body.sales.slice(0, 50)) assert.match(x.document, / del \d{2}\/\d{2}\/\d{4}$/);
        } else assert.ok(body.salesTotal >= 2000 * 3 - 6, `righe: ${body.salesTotal}`);
        copy = JSON.parse(JSON.stringify(lastBatch)) as D1Result[]; setEnv(cached);
        assert.equal((await ask(c.query)).status, 200);
        const cpuStart = process.cpuUsage(); const mainStart = mainThreadCpu(); let best = Infinity;
        for (let round = 0; round < 20; round++) { const t0 = performance.now(); const res2 = await ask(c.query); await res2.text(); best = Math.min(best, performance.now() - t0); assert.equal(res2.status, 200); }
        const used = process.cpuUsage(cpuStart); const usedMain = mainThreadCpu(mainStart);
        cpu.push(Math.round((used.user + used.system) / 1000 / 20 * 10) / 10); fastest.push(Math.round(best * 10) / 10);
        main.push(Math.round((usedMain.user + usedMain.system) / 1000 / 20 * 10) / 10);
      }
      setEnv(t.db);
      const sum = (r: number[]) => r.reduce((a, b) => a + b, 0);
      const rowsText = engine === 'd1' ? `; righe lette ${rows.map(r => `${sum(r)} (${r.join(' + ')})`).join(' e ')}` : '';
      console.log(`[${engine}] ricerca per articolo su 7.300 ordini archiviati (3 mesi e anno intero tagliato): ${times.join(' ms e ')} ms; CPU del Worker ${cpu.join(' ms e ')} ms (solo il filo principale ${main.join(' ms e ')} ms; giro più veloce ${fastest.join(' ms e ')} ms)${rowsText}`);
      assert.ok(Math.max(...times) < 5000, `troppo lento: ${times.join(', ')} ms`);
      // Collaudo fase 1 (F9): limite di CPU su cpuCost (il più basso fra giro più veloce dei 20 e CPU media del filo
      // principale; la CPU di tutto il processo conta anche i fili di servizio e oscilla troppo). Su questo PC 3 mesi
      // costano circa 18-25 ms (prima della correzione 23-29 ms): il limite ferma un ritorno indietro, non garantisce i
      // 10 ms del piano gratuito, che vanno letti nella dashboard di Cloudflare (STATO.md).
      const cost = cases.map((_, i) => cpuCost(fastest[i], main[i]));
      assert.ok(cost[0] < 30, `CPU della ricerca di 3 mesi: ${cost[0]} ms (giro più veloce ${fastest[0]} ms, filo principale ${main[0]} ms; limite 30 ms)`);
      // Revisione del reparto del 17/12/2026: anche il periodo più lungo che si può chiedere (un anno, TRACE_MAX_DAYS) ha
      // un tetto, così una lettura più cara non passa inosservata. Su questo PC circa 27-35 ms.
      assert.ok(cost[1] < 60, `CPU della ricerca di un anno: ${cost[1]} ms (giro più veloce ${fastest[1]} ms, filo principale ${main[1]} ms; limite 60 ms)`);
      if (engine === 'd1') {
        for (const r of rows) assert.ok(r.every(Number.isFinite), `meta.rows_read di tutte le letture: ${r.join(', ')}`);
        // Il richiamo per lotto ne legge circa 66.000 (STATO.md, carichi 5/9): la ricerca per articolo di 3 mesi molto meno.
        assert.ok(sum(rows[0]) < 25_000, `righe lette per 3 mesi: ${sum(rows[0])}`);
        assert.ok(sum(rows[1]) < 50_000, `righe lette per un anno: ${sum(rows[1])}`);
      }
    } finally { setEnv(t.db); await t.close(); }
  });
}

/**
 * Riporti nella ricerca (PR F, pezzo F17): A (rif. del cliente 4501) di 40 giorni fa riporta 40 a B di 35 giorni fa, che
 * parte in due uscite (RIP05 30, poi RIP10 60). Dopo l'archivio A e B sono archiviati, e anche il lotto vuoto RIP05.
 * Richiamo del lotto RIP10: «di cui 10 riportati dall'ordine n. 4501» sulla seconda uscita, letto da B.carried; il lotto
 * RIP05 della prima uscita si legge con UNA lettura in più (solo perché c'è un riporto). Ricerca per articolo: 30 e 10.
 */
function carriedFixture() {
  const today = todayRome();
  let seq = 0; const at = (day: string, h: number) => `${day}T${String(h).padStart(2, '0')}:00:00.000Z`;
  let s = initialState();
  const run = (a: Action, when: string) => { s = applyAction(s, a, { now: when, id: () => `rip-${String(++seq).padStart(4, '0')}`, actor: 'Ufficio PROVA', legacyDispatch: true }); };
  const dA = addDays(today, -40); const dB = addDays(today, -35);
  run({ type: 'product.add', product: { code: '00777', name: 'Brioche PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, at(dA, 6));
  run({ type: 'customer.add', customer: { code: 'C0777', name: 'Forno PROVA', delivery: 'ritira', phone: '045 7654321' } }, at(dA, 6));
  run({ type: 'carichi.update', settings: { carryEnabled: true } }, at(dA, 6));
  const p = s.products[0]; const k = s.customers![0];
  run({ type: 'lot.receive', lot: { productId: p.id, code: 'RIP00', expiry: addDays(today, 300), area: 'Cella PROVA', quantity: 60 } }, at(dA, 6));
  run({ type: 'order.create', order: { customerId: k.id, delivery: 'ritira', lines: [{ productId: p.id, quantity: 100 }], waitAll: false, customerRef: { number: '4501' } } } as Action, at(dA, 7));
  const a = s.orders.at(-1)!.id;
  run({ type: 'order.carry', orderId: a, productId: p.id, quantity: 40 }, at(dA, 7));
  run({ type: 'order.prepare', orderId: a }, at(dA, 8));
  run({ type: 'order.dispatch', orderId: a, documentRef: 'DDT PROVA 400' }, at(dA, 9));
  run({ type: 'lot.receive', lot: { productId: p.id, code: 'RIP05', expiry: addDays(today, 305), area: 'Cella PROVA', quantity: 30 } }, at(dB, 5));
  run({ type: 'lot.receive', lot: { productId: p.id, code: 'RIP10', expiry: addDays(today, 310), area: 'Cella PROVA', quantity: 150 } }, at(dB, 5));
  run({ type: 'order.create', order: { customerId: k.id, delivery: 'ritira', lines: [{ productId: p.id, quantity: 50 }], waitAll: true, carry: { take: s.carryovers!.map(c => c.id), keep: [], cancel: [] } } } as Action, at(dB, 6));
  const b = s.orders.at(-1)!.id;
  const l05 = s.lots.find(l => l.code === 'RIP05')!.id; const l10 = s.lots.find(l => l.code === 'RIP10')!.id;
  run({ type: 'order.prepare', orderId: b, lines: [{ lotId: l05, quantity: 30 }, { lotId: l10, quantity: 0, reason: 'cliente' }], confirmPartial: true }, at(dB, 7));
  run({ type: 'order.dispatch', orderId: b, documentRef: 'DDT PROVA 351', quantities: [{ lotId: l05, quantity: 30 }] }, at(dB, 8));
  run({ type: 'order.prepare', orderId: b }, at(addDays(dB, 1), 7));
  run({ type: 'order.dispatch', orderId: b, documentRef: 'DDT PROVA 352', quantities: [{ lotId: l10, quantity: 60 }] }, at(addDays(dB, 1), 8));
  return { s, p, a, b, today };
}

for (const engine of ['sqlite', 'd1'] as const) {
  const open = engine === 'sqlite' ? sqliteDb : miniflareDb;
  test(`[${engine}] riporti: richiamo e ricerca per articolo dicono da quale ordine vengono, con A e B archiviati`, async () => {
    const t = await open(); setEnv(t.db);
    const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
    const recall = await loadRoute<Route>('app/api/workspace/recall/route.ts');
    try {
      const f = carriedFixture();
      await seed(t, f.s, 30);
      const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify({ action: { type: 'product.add', product: { code: '00998', name: 'Articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, expectedVersion: 30, requestId: 'prova-trace-rip1' }) }));
      assert.equal(res.status, 200);
      const archived = (await t.raw("SELECT kind, id FROM workspace_archive ORDER BY kind, id")).map(r => `${r.kind}:${r.id}`);
      assert.ok(archived.includes(`order:${f.a}`) && archived.includes(`order:${f.b}`), archived.join(', '));
      assert.ok(archived.includes(`lot:${f.s.lots.find(l => l.code === 'RIP05')!.id}`), 'il lotto vuoto RIP05 è archiviato');

      // Spia: batch e letture fuori dal batch.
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
      const get = async (query: string) => {
        batches = 0; outside = 0; setEnv(spy);
        const r = await recall.GET(new Request(`${origin}/api/workspace/recall?${query}`, { headers: owner }));
        setEnv(t.db);
        return { status: r.status, text: await r.clone().text(), body: await r.json() as Record<string, any>, reads: [batches, outside] };
      };
      const dA = addDays(f.today, -40);

      // Richiamo del lotto RIP10: seconda uscita di B, 10 riportati; il lotto RIP05 letto con una lettura in più.
      const r10 = await get(`lot=RIP10&productId=${f.p.id}`);
      assert.equal(r10.status, 200, r10.body.error);
      assert.deepEqual(r10.reads, [1, 1], 'un batch e una lettura in più per il lotto archiviato della prima uscita');
      const [row10] = r10.body.items[0].received;
      assert.deepEqual([row10.orderId, row10.n, row10.quantity], [f.b, 2, 60]);
      assert.deepEqual(row10.carried.map((c: any) => [c.fromOrderId, c.fromCustomerOrderNo, c.fromDate, c.quantity, c.times]), [[f.a, '4501', dA, 10, 1]]);
      // Richiamo del lotto RIP05: prima uscita, 30 riportati; il lotto RIP10 è nello stato, nessuna lettura in più.
      const r05 = await get(`lot=RIP05&productId=${f.p.id}`);
      assert.deepEqual(r05.reads, [1, 0]);
      assert.deepEqual(r05.body.items[0].received.map((x: any) => [x.n, x.quantity, x.carried.map((c: any) => c.quantity)]), [[1, 30, [30]]]);
      // Lotto di A: nessun riporto sulla sua uscita.
      const r00 = await get(`lot=RIP00&productId=${f.p.id}`);
      assert.deepEqual(r00.reads, [1, 0]);
      assert.equal(r00.body.items[0].received[0].carried, undefined);

      // Ricerca per articolo (ordini d'archivio ridotti dal database): le stesse voci, in un solo batch.
      const h = await get(`productId=${f.p.id}`);
      assert.equal(h.status, 200, h.body.error);
      assert.deepEqual(h.reads, [1, 0]);
      assert.deepEqual(h.body.sales.map((x: any) => [x.lot, x.orderId === f.b, x.quantity, (x.carried ?? []).map((c: any) => [c.fromCustomerOrderNo, c.fromDate, c.quantity])]), [
        ['RIP00', false, 60, []],
        ['RIP05', true, 30, [['4501', dA, 30]]],
        ['RIP10', true, 60, [['4501', dA, 10]]],
      ]);
      // Niente prezzi nella ricerca (la vede anche il laboratorio).
      for (const x of [r10, r05, h]) assert.doesNotMatch(x.text, /"price"|listDate/);
      assert.equal((await t.raw('SELECT version FROM workspaces'))[0].version, 31, 'la ricerca non scrive niente');
    } finally { setEnv(t.db); await t.close(); }
  });
}
