/**
 * Peso dell'archivio e dello stato in un anno di lavoro (flusso completo, pezzo F13; criteri: archivio sotto 25 MB l'anno,
 * stato sotto 1,2 MB). Lavoro simulato con le azioni vere (applyAction), dal 01/01/2026, dal lunedì al sabato:
 * - catalogo di 350 articoli con prezzi sul listino 5, 300 clienti (2 su 3 con la consegna), un solo camion;
 * - ogni mattina le lavorazioni che servono (avvio, conteggio, chiusura con carico), lotto del giorno;
 * - ORDINI ordini al giorno da RIGHE righe: ordine, conferma del carico con due pedane, passaggio a TeamSystem, numero
 *   (scarico automatico); una uscita con la consegna su 5 con la seconda versione delle pedane; ogni settimana un lotto
 *   partito diverso (versione automatica e voce «Da correggere»), un «Parte più tardi» in cella e un riporto che dopo 7
 *   giorni si annulla; le voci «Da correggere» si chiudono il giorno dopo.
 * Come il server (lib/server/workspace.ts, commit): dopo ogni azione partition(); lo storico va in workspace_audit, gli
 * ordini, le lavorazioni e i lotti chiusi in workspace_archive, una ricevuta per azione in workspace_requests. Database
 * SQLite in memoria con le migrazioni vere (tests/helpers/d1.ts, lo stesso motore di D1): la misura è pagine × dimensione
 * della pagina, indici compresi.
 * Anno intero: le prime VERI giornate (di base 35) girano con le azioni vere (circa 85 azioni al giorno con 30 ordini; ogni
 * azione clona e controlla tutto lo stato, per questo l'anno intero così richiederebbe ore). Le giornate dopo ripetono, a
 * turno, le ultime 6 giornate lavorative vere (storico, ordini, lavorazioni e lotti nati quel giorno, ricevute) con
 * identificativi e date nuovi; l'indice dei numeri dei documenti dello stato cresce come nell'anno vero. Alla fine il
 * database ha le righe di un anno intero.
 * Solo dati inventati.
 * Uso: node --experimental-strip-types scripts/bench-archive.ts [--giorni 365] [--veri 35] [--ordini 30] [--righe 8]
 *      [--caldi 14] (giorni degli ordini chiusi a portata di mano, come in Configurazione)
 */
import { pathToFileURL } from 'node:url';
import { addDays, applyAction, docSeriesKey, initialState, type Action, type LoadPallet, type State } from '../lib/domain.ts';
import { lotRow, orderRow, partition, sessionRow, type ArchiveRow } from '../lib/archive.ts';
import { sqliteDb, type TestDb } from '../tests/helpers/d1.ts';

export const START = '2026-01-01';
const ACTIVE = 40; const HORIZON = 10; const WS = 'prima-colazione';
export const STATE_LIMIT = 1_200_000; export const ARCHIVE_LIMIT = 25_000_000;
const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
export const workdaysOf = (days: number) => Array.from({ length: days }, (_, d) => addDays(START, d)).filter(day => new Date(`${day}T12:00:00Z`).getUTCDay() !== 0);

/** Generatore a caso con seme fisso (mulberry32): ogni esecuzione fa lo stesso anno. */
function random(seed: number) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export type SimOptions = { realDays: number; perDay: number; lines: number; hotDays: number; db?: TestDb };
export type SimResult = { state: State; workdays: string[]; actions: number; times: number[]; maxState: number; maxStateDay: string; setupVersion: number };

/**
 * Le giornate vere: anagrafiche, poi realDays giorni di calendario con le azioni vere. Con db, ogni azione scrive come il
 * server (storico, archivio, ricevuta). Usata anche da scripts/bench-workspace.ts (stato del flusso completo).
 */
export async function simulate(opts: SimOptions): Promise<SimResult> {
  const rnd = random(20261215); const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  let state = initialState(); let clock = 0; let n = 0; let version = 0; let today = START;
  let maxState = 0; let maxStateDay = START; const times: number[] = [];
  async function store(rows: ArchiveRow[], audit: State['audit']) {
    const db = opts.db!.db;
    const stmts = [db.prepare('INSERT INTO workspace_requests (id, workspace_id, digest, version, created_at) VALUES (?, ?, ?, ?, ?)').bind(`bench-${crypto.randomUUID()}`, WS, 'f'.repeat(64), version, new Date(clock).toISOString())];
    for (const a of audit) stmts.push(db.prepare('INSERT OR IGNORE INTO workspace_audit (id, workspace_id, at, action, detail, actor, moves, version, continuation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)').bind(a.id, WS, a.at, a.action, a.detail, a.actor ?? null, a.moves ? JSON.stringify(a.moves) : null, version));
    for (const r of rows) stmts.push(db.prepare('INSERT INTO workspace_archive (workspace_id, kind, id, day, ref, search, payload, archived_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (workspace_id, kind, id) DO UPDATE SET day = excluded.day, ref = excluded.ref, search = excluded.search, payload = excluded.payload, archived_version = excluded.archived_version').bind(WS, r.kind, r.id, r.day, r.ref, r.search, r.payload, version));
    await db.batch(stmts as never);
  }
  /** Un'azione come la salva il server: applyAction, partition, righe d'archivio e storico nelle tabelle. */
  async function act(action: Action): Promise<State> {
    clock += 30_000; version++;
    const t0 = performance.now();
    const next = applyAction(state, action, { now: new Date(clock).toISOString(), id: () => `b${(++n).toString(36).padStart(7, '0')}-0000-4000-8000-000000000000`, actor: 'Ufficio PROVA' });
    const split = partition(next, today);
    times.push(performance.now() - t0);
    state = split.hot;
    if (opts.db) await store(split.rows, split.audit);
    return state;
  }
  const morning = (day: string) => { clock = Date.parse(`${day}T05:00:00.000Z`); };

  // Anagrafiche (prima dell'anno: catalogo, clienti e camion ci sono già).
  morning(addDays(START, -1));
  await act({ type: 'settings.update', settings: { productionArea: 'Cella PROVA' } });
  await act({ type: 'product.import', mode: 'skip', products: Array.from({ length: 350 }, (_, p) => ({ code: `PRV${String(p).padStart(5, '0')}`, name: `Articolo PROVA ${p} 12 x 50 g`, kind: 'finished' as const, unit: 'CRT', unitsPerBox: 1, minStock: 0, category: 'Prova', priceLists: { '5': 2 + (p % 30) / 10 }, vatRate: 10 })) } as Action);
  for (let c = 0; c < 300; c++) {
    const noi = c % 3 !== 2;
    await act({ type: 'customer.add', customer: { code: String(8000 + c), name: `Cliente PROVA ${c}`, priceList: 5, delivery: noi ? 'noi' : 'ritira', addresses: noi ? [{ address: `Via delle Consegne PROVA ${c}, 00100 Città di prova` }] : [], ...(noi ? { deliveryWindow: '06:00-08:00' } : {}) } } as Action);
  }
  await act({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA', plate: 'PR000VA', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } });
  // Riporti accesi solo nella simulazione (nel gestionale vero restano spenti fino al collaudo).
  await act({ type: 'carichi.update', settings: { carryEnabled: true, ...(opts.hotDays !== 14 ? { hotOrderDays: opts.hotDays } : {}) } } as Action);
  const setupVersion = version;
  const products = state.products.slice(0, ACTIVE).map(p => p.id);
  const rare = state.products[ACTIVE].id;
  const truck = state.vehicles![0].id;

  const workdays = workdaysOf(opts.realDays);
  const plan = workdays.map(() => Array.from({ length: opts.perDay }, () => {
    const picked = new Set<string>(); while (picked.size < opts.lines) picked.add(products[int(0, ACTIVE - 1)]);
    return [...picked].map(productId => ({ productId, quantity: int(6, 30) }));
  }));
  // Piano dei giorni dopo (per le lavorazioni degli ultimi giorni veri): stessi numeri, ripetuti.
  const demand = (from: number, to: number, productId: string) => { let s = 0; for (let w = from; w < to; w++) for (const o of plan[w % plan.length]) for (const l of o) if (l.productId === productId) s += l.quantity; return s; };
  const free = (productId: string) => {
    const lots = new Map(state.lots.filter(l => l.productId === productId).map(l => [l.id, l]));
    let s = 0; for (const l of lots.values()) s += l.quantity - l.blocked;
    for (const o of state.orders) if (o.status !== 'dispatched' && o.status !== 'cancelled') for (const l of o.lines) if (lots.has(l.lotId)) s -= l.quantity - l.shipped;
    return s;
  };

  let pendingCarry: { id: string; day: string }[] = [];
  for (let w = 0; w < workdays.length; w++) {
    today = workdays[w]; morning(today);
    // 1. Lavorazioni del mattino: per ogni articolo che non basta per oggi, un lotto per i prossimi HORIZON giorni.
    for (const productId of products) {
      const need = demand(w, w + HORIZON, productId); const today0 = demand(w, w + 1, productId); const have = free(productId);
      if (have >= today0) continue;
      const code = state.products.find(p => p.id === productId)!.code;
      await act({ type: 'production.start', ident: 'P1', code, operator: 'Operatore PROVA' } as Action);
      const session = state.sessions.find(s => s.status === 'active')!.id;
      await act({ type: 'production.count', sessionId: session, cartons: Math.max(need - Math.max(have, 0), today0) });
      await act({ type: 'production.close', sessionId: session });
    }
    // 2. Ordini, conferma del carico con due pedane, passaggio a TeamSystem e numero (scarico automatico).
    const ids: string[] = [];
    for (let o = 0; o < opts.perDay; o++) {
      const c = state.customers![(w * opts.perDay + o) % 300];
      const waiting = (state.carryovers ?? []).filter(x => x.customerId === c.id).map(x => x.id);
      const weeklyCarry = w % 6 === 3 && o === 0;
      const lines = weeklyCarry ? [...plan[w][o], { productId: rare, quantity: 5 }] : plan[w][o];
      await act({ type: 'order.create', order: { customerId: c.id, delivery: c.delivery!, ...(c.delivery === 'noi' ? { deliveryAddressId: c.addresses[0].id } : {}), waitAll: false, lines, ...(waiting.length ? { carry: { take: [], keep: waiting, cancel: [] } } : {}) } } as Action);
      const id = state.orders.at(-1)!.id; ids.push(id);
      if (weeklyCarry) { await act({ type: 'order.carry', orderId: id, productId: rare, quantity: 5 }); pendingCarry.push({ id: state.carryovers!.at(-1)!.id, day: today }); }
      const rows = state.orders.find(x => x.id === id)!.lines.map(l => [l.lotId, l.quantity] as [string, number]);
      const half = Math.ceil(rows.length / 2);
      const pallets: LoadPallet[] = [{ k: 'mista', r: rows.slice(0, half) }, { k: 'mista', r: rows.slice(half) }];
      await act({ type: 'order.prepare', orderId: id, ...(c.delivery === 'noi' ? { load: { pallets, vehicleId: truck, epalOut: 2 } } : {}) } as Action);
    }
    await act({ type: 'ts.send', groups: ids.map(id => ({ orderIds: [id], kind: state.orders.find(o => o.id === id)!.delivery === 'noi' ? 'DDT' as const : 'FA' as const })) });
    clock += 3_600_000;
    await act({ type: 'ts.issue', entries: ids.map((id, i) => ({ ref: state.orders.find(o => o.id === id)!.ts!.ref, number: String(w * opts.perDay + i + 1), date: today })), source: 'mano' });
    // 3. Correzioni: le voci «Da correggere» di ieri si chiudono; una uscita su 5 con la seconda versione delle pedane;
    //    ogni settimana un lotto partito diverso e un «Parte più tardi» in cella; i riporti in attesa da 7 giorni si annullano.
    for (const f of (state.tsFixes ?? []).filter(x => x.at < `${today}T00:00`)) await act({ type: 'ts.fixDone', fixId: f.id, reason: 'Corretto in TeamSystem (prova)' });
    for (const [i, id] of ids.entries()) {
      const o = state.orders.find(x => x.id === id)!;
      if (o.delivery !== 'noi' || i % 5 !== 0) continue;
      await act({ type: 'order.palletsFix', orderId: id, n: 1, load: { pallets: [{ k: 'mista', r: o.documents[0].quantities.map(q => [q.lotId, q.quantity] as [string, number]) }] }, reason: 'Tutto su una pedana (prova)' } as Action);
    }
    if (w % 6 === 2 && ids.length > 2) {
      const o = state.orders.find(x => x.id === ids[1])!; const q = o.documents[0].quantities[0];
      const from = state.lots.find(l => l.id === q.lotId)!;
      const other = state.lots.find(l => l.productId === from.productId && l.id !== from.id && l.quantity - l.blocked > 2);
      if (other) await act({ type: 'order.fixShippedLot', orderId: o.id, n: 1, fromLotId: from.id, toLotId: other.id, quantity: 2, reason: 'Lotto letto male (prova)', responsible: 'Ufficio PROVA' } as Action);
      await act({ type: 'order.notLeft', orderId: ids[2], n: 1, mode: 'later', day: addDays(today, 1), where: 'cella', reason: 'Ritiro rimandato (prova)' } as Action);
    }
    for (const c of pendingCarry.filter(x => addDays(x.day, 7) <= today)) await act({ type: 'carryover.cancel', carryoverId: c.id, reason: 'Il cliente non lo vuole più (prova)' });
    pendingCarry = pendingCarry.filter(x => addDays(x.day, 7) > today);
    const size = bytes(JSON.stringify(state));
    if (size > maxState) { maxState = size; maxStateDay = today; }
  }
  return { state, workdays, actions: version, times, maxState, maxStateDay, setupVersion };
}

/**
 * Le giornate dopo quelle vere: ognuna ripete una delle ultime 6 giornate lavorative vere (template), con identificativi e
 * date nuovi. Ogni riga dell'archivio è quella del giorno vero con gli id cambiati: lo storico del giorno, gli ordini, le
 * lavorazioni e i lotti nati quel giorno, una ricevuta per evento dello storico.
 */
async function repeatDays(t: TestDb, sim: SimResult, days: string[]) {
  const templates = sim.workdays.slice(-6);
  const archived = (await t.raw("SELECT kind, id, payload FROM workspace_archive")) as { kind: string; id: string; payload: string }[];
  const orders = [...sim.state.orders, ...archived.filter(r => r.kind === 'order').map(r => JSON.parse(r.payload))] as State['orders'];
  const sessions = [...sim.state.sessions, ...archived.filter(r => r.kind === 'session').map(r => JSON.parse(r.payload))] as State['sessions'];
  const lots = [...sim.state.lots, ...archived.filter(r => r.kind === 'lot').map(r => JSON.parse(r.payload))] as State['lots'];
  const byDay = new Map(templates.map(day => [day, {
    audit: [] as Record<string, unknown>[],
    orders: orders.filter(o => o.createdAt?.startsWith(day)),
    sessions: sessions.filter(s => s.day === day),
    lots: lots.filter(l => l.code === day.slice(2).replaceAll('-', '')),
  }]));
  for (const day of templates) byDay.get(day)!.audit = await t.raw('SELECT * FROM workspace_audit WHERE at LIKE ?', `${day}%`);
  let k = 0;
  for (const day of days) {
    const tpl = byDay.get(templates[k % templates.length])!; const from = templates[k % templates.length]; k++;
    const re = (s: string) => s.replaceAll(from, day).replaceAll('-0000-4000-8000-', `-${String(k).padStart(4, '0')}-4000-8000-`);
    const stmts = [];
    for (const a of tpl.audit) {
      stmts.push(t.db.prepare('INSERT INTO workspace_audit (id, workspace_id, at, action, detail, actor, moves, version, continuation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)').bind(re(String(a.id)), WS, re(String(a.at)), a.action as string, a.detail as string, (a.actor as string) ?? null, a.moves ? re(String(a.moves)) : null, Number(a.version)));
      stmts.push(t.db.prepare('INSERT INTO workspace_requests (id, workspace_id, digest, version, created_at) VALUES (?, ?, ?, ?, ?)').bind(`bench-${crypto.randomUUID()}`, WS, 'f'.repeat(64), Number(a.version), re(String(a.at))));
    }
    const rows: ArchiveRow[] = [
      ...tpl.orders.map(o => orderRow(JSON.parse(re(JSON.stringify(o))))),
      ...tpl.sessions.map(s => sessionRow(JSON.parse(re(JSON.stringify(s))))),
      ...tpl.lots.map(l => lotRow(JSON.parse(re(JSON.stringify(l))), day)),
    ];
    for (const r of rows) stmts.push(t.db.prepare('INSERT OR REPLACE INTO workspace_archive (workspace_id, kind, id, day, ref, search, payload, archived_version) VALUES (?, ?, ?, ?, ?, ?, ?, 0)').bind(WS, r.kind, r.id, r.day, r.ref, r.search, r.payload));
    await t.db.batch(stmts as never);
  }
}

/** Numeri dei documenti usati in un anno, come li tiene lo stato (docIndex): uno per ordine di ogni giorno lavorativo. */
export function yearDocIndex(state: State, perDay: number, workdays: number): State {
  const next = structuredClone(state);
  next.docIndex = { [docSeriesKey('DDT', '2026-12-31')]: Array.from({ length: perDay * workdays }, (_, i) => String(i + 1)) };
  return next;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name: string, fallback: number) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : fallback; };
  const DAYS = arg('giorni', 365); const REAL = Math.min(arg('veri', 35), DAYS);
  const opts = { realDays: REAL, perDay: arg('ordini', 30), lines: arg('righe', 8), hotDays: arg('caldi', 14) };
  const t = await sqliteDb();
  try {
    const t0 = performance.now();
    const sim = await simulate({ ...opts, db: t });
    const allWorkdays = workdaysOf(DAYS);
    const later = allWorkdays.slice(sim.workdays.length);
    await repeatDays(t, sim, later);
    const yearState = yearDocIndex(sim.state, opts.perDay, allWorkdays.length);
    const pageSize = Number((await t.raw('PRAGMA page_size'))[0].page_size);
    const dbBytes = pageSize * Number((await t.raw('PRAGMA page_count'))[0].page_count);
    const count = async (table: string) => Number((await t.raw(`SELECT count(*) AS n FROM ${table}`))[0].n);
    const sum = async (sql: string) => Number((await t.raw(sql))[0].b ?? 0);
    const mb = (b: number) => +(b / 1e6).toFixed(2);
    const final = bytes(JSON.stringify(yearState));
    const times = [...sim.times].sort((a, b) => a - b);
    const v0 = performance.now(); partition(yearState, allWorkdays.at(-1)!, { orderDays: 7 }); const valveMs = performance.now() - v0;
    const yearFactor = 365 / DAYS;
    console.log(`Anno: ${allWorkdays.length} giorni lavorativi su ${DAYS} (${sim.workdays.length} con le azioni vere, ${later.length} ripetuti), ${opts.perDay} ordini al giorno da ${opts.lines} righe, ordini chiusi a portata di mano ${opts.hotDays} giorni; ${sim.actions} azioni vere in ${Math.round((performance.now() - t0) / 1000)} s.`);
    console.log('Stato operativo (MB = milioni di byte; limite del criterio 1,2 MB, valvola di emergenza 1,8 MB, limite 2 MB)');
    console.table([{
      statoMassimoGiorniVeriMB: mb(sim.maxState), giorno: sim.maxStateDay, statoFineAnnoMB: mb(final), sotto12: Math.max(sim.maxState, final) < STATE_LIMIT,
      ordiniCaldi: sim.state.orders.length, lottiCaldi: sim.state.lots.length, numeriUsatiFineAnno: Object.values(yearState.docIndex ?? {}).reduce((s, v) => s + v.length, 0),
    }]);
    console.log('Archivio su SQLite (pagine × dimensione, indici compresi)');
    console.table([{
      archivioMBAnno: mb(dbBytes * yearFactor), dieciAnniMB: mb(dbBytes * yearFactor * 10), sotto25: dbBytes * yearFactor < ARCHIVE_LIMIT,
      righeStorico: await count('workspace_audit'), righeArchivio: await count('workspace_archive'), ricevute: await count('workspace_requests'),
      storicoTestoMB: mb(await sum("SELECT sum(length(detail) + length(coalesce(moves, ''))) AS b FROM workspace_audit")),
      archivioTestoMB: mb(await sum('SELECT sum(length(payload) + length(search)) AS b FROM workspace_archive')),
    }]);
    console.log('Tempi in Node su questo PC (ms): azione = applyAction + partition; valvola = partition a 7 giorni sullo stato di fine anno');
    console.table([{ azioneMediana: +times[Math.floor(times.length / 2)].toFixed(1), azione95: +times[Math.floor(times.length * 0.95)].toFixed(1), valvola: +valveMs.toFixed(1) }]);
    if (Math.max(sim.maxState, final) >= STATE_LIMIT || dbBytes * yearFactor >= ARCHIVE_LIMIT) process.exitCode = 1;
  } finally { await t.close(); }
}
