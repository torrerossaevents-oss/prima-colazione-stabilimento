/**
 * D1 persistence for the workspace. One commit = one D1 batch (a transaction):
 * hot state + durable receipt + audit rows + archive moves, all conditioned on the
 * same compare-and-swap result, so either everything is stored or nothing is.
 */
import { applyAction, auditBounds, orderLotIds, auditFilter, AUDIT_CONTINUATION_PREFIX, AUDIT_GROUP_PREFIX, DomainError, hotOrderDaysOf, initialState, isAuditContinuation, todayRome, upgradeState, validateState, type Action, type Audit, type AuditGroup, type State } from '../domain.ts';
import { PALLET_LAB_ACTIONS, palletsOn } from '../pallets.ts';
import { archiveNeeds, emergencyArchiveAudit, partition, rehydrate, type ArchiveKind, type ArchiveRow } from '../archive.ts';

export const WORKSPACE_ID = 'prima-colazione';
export const MAX_STATE_BYTES = 2_000_000;
/**
 * Valvola di emergenza (carichi, 11/12/2026): sopra questo peso il salvataggio tiene solo 7 giorni di ordini chiusi;
 * se non basta 3, poi 1 (collaudo giro 1).
 */
export const EMERGENCY_STATE_BYTES = 1_800_000;
export const EMERGENCY_STEPS = [7, 3, 1] as const;
/**
 * Collaudo giro 1: i salvataggi dall'ufficio si fermano sopra 1,9 MB; le chiusure della linea (ponte) arrivano fino a
 * 2 MB, così una giornata piena non resta mai senza spazio per chiudere le lavorazioni.
 */
export const OFFICE_STATE_BYTES = 1_900_000;
/**
 * Rifiuto oltre OFFICE_STATE_BYTES per l'iPad della Linea (avvio, cartoni, chiusura a mano): parole per chi è alla linea.
 * Decisione di Teo: agli operatori non si chiede niente di nuovo, solo di avvisare l'ufficio (che ha il suo testo con i
 * passi da fare). Prova in tests/carichi-api.test.ts, «oltre 1,9 MB».
 */
export const LINE_FULL_TEXT = 'Dati operativi oltre 1,9 MB: dall’iPad della linea non si salva (avvio, cartoni, chiusura). Avvisa subito l’ufficio.';
export const MAX_REQUEST_BYTES = 500_000;
/** Max bytes of JSON bound to a single statement (D1 limit per value is 2 MB). */
const CHUNK_BYTES = 800_000;
const RECENT_AUDIT = 20;
/** Lettura pura della pistola: cambia solo il campo u della pedana e lo storico (domain.ts, case 'pallet.read'). */
const PURE_READ = 'pallet.read';
/** Colonna continuation (1 = riga «(continua …)»), calcolata nel database dal dettaglio scritto da splitAuditDetail. */
export const CONTINUATION_SQL = `CASE WHEN substr(json_extract(value, '$.detail'), 1, ${AUDIT_CONTINUATION_PREFIX.length}) = '${AUDIT_CONTINUATION_PREFIX}' THEN 1 ELSE 0 END`;

type Row = { payload: string; version: number; last_request_id: string | null; updated_at?: string | null };
type Receipt = { id: string; digest: string; version: number };
export type AuditRow = Audit;
export type CommitInput = { action: Action; expectedVersion: number | null; requestId: string; actor: string; device?: { id: string; line?: string }; devicesEnabled?: boolean;
  /** Profilo di chi registra: alcune regole cambiano dalla Linea (laboratorio), vedi Context.role in lib/domain.ts. */
  role?: 'amministrazione' | 'laboratorio';
  /** Correzione giro 1: richieste delle pagine (rotta dell'API): la conferma del carico vuole il codice del foglio. */
  sheetRequired?: true };
export type CommitResult =
  | { ok: true; state: State; version: number; duplicate?: boolean; recentAudit: Audit[] }
  | { ok: false; status: number; error: string; code?: string; state?: State; version?: number; recentAudit?: Audit[] };

/**
 * Pezzi della valvola di emergenza, in un oggetto: commit li chiama sempre da qui, così una prova può sostituirli per
 * simulare una valvola che fallisce (tests/carichi-api.test.ts). Il codice non li cambia mai.
 */
export const emergencyValve = { partition, audit: emergencyArchiveAudit };

const encoder = new TextEncoder();
const bytes = (value: string) => encoder.encode(value).length;
export const REQUEST_ID = /^[a-zA-Z0-9_-]{8,128}$/;

export async function sha256(value: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function readRow(db: D1Database): Promise<Row | null> {
  return db.prepare('SELECT payload, version, last_request_id, updated_at FROM workspaces WHERE id = ?').bind(WORKSPACE_ID).first<Row>();
}
async function readReceipt(db: D1Database, id: string) {
  return db.prepare('SELECT id, digest, version FROM workspace_requests WHERE id = ? AND workspace_id = ?').bind(id, WORKSPACE_ID).first<Receipt>();
}
/**
 * Collaudo giro 2 (punto 13): la stessa riga (versione, ora e ultima richiesta uguali) si legge, si aggiorna e si
 * controlla una volta sola per isolato del Worker; le letture dopo riusano il risultato. Solo per le risposte di sola
 * lettura (readWorkspace): commit rilegge e ricontrolla sempre la riga. Nessuno modifica lo stato restituito.
 */
const parsedCache = new WeakMap<D1Database, { key: string; payload: string; state: State }>();
function parsedOnce(db: D1Database, row: Row | null): State {
  if (!row) return parseState(null);
  const key = `${row.version}|${row.updated_at ?? ''}|${row.last_request_id ?? ''}`;
  const hit = parsedCache.get(db);
  // Stessa chiave e stesso testo (il confronto di due stringhe uguali costa molto meno di parse + upgrade + validate).
  if (hit && hit.key === key && hit.payload === row.payload) return hit.state;
  const state = parseState(row.payload);
  parsedCache.set(db, { key, payload: row.payload, state });
  return state;
}
/** Parses, upgrades (idempotent, no balance change) and validates a stored state. */
export function parseState(payload: string | null): State {
  const state = upgradeState(payload ? JSON.parse(payload) as State : initialState());
  validateState(state);
  return state;
}
function auditFromRow(row: { id: string; at: string; action: string; detail: string; actor: string | null; moves: string | null }): Audit {
  return { id: row.id, at: row.at, action: row.action, detail: row.detail, ...(row.actor ? { actor: row.actor } : {}), ...(row.moves ? { moves: JSON.parse(row.moves) } : {}) };
}

/** Latest audit entries: archived table plus any legacy entries still inside the hot payload. */
/** heads: solo la prima riga di ogni evento (attività recenti), senza le righe «(continua …)»; la ricerca le trova sempre. */
export async function auditPage(db: D1Database, options: { before?: { at: string; id: string }; limit?: number; q?: string; from?: string; to?: string; group?: AuditGroup; legacy?: Audit[]; heads?: boolean; noReads?: boolean } = {}): Promise<{ items: Audit[]; next: { at: string; id: string } | null }> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const q = options.q?.trim().toLocaleLowerCase('it') || '';
  const where = ['workspace_id = ?']; const binds: unknown[] = [WORKSPACE_ID];
  if (options.before) { where.push('(at < ? OR (at = ? AND id < ?))'); binds.push(options.before.at, options.before.at, options.before.id); }
  if (q) { where.push("lower(detail) LIKE ? ESCAPE '\\'"); binds.push(`%${q.replace(/[\\%_]/g, m => '\\' + m)}%`); }
  // Rome calendar days (both included) and operation type; validated in auditBounds.
  const { fromAt, toAt } = auditBounds(options);
  if (fromAt) { where.push('at >= ?'); binds.push(fromAt); }
  if (toAt) { where.push('at < ?'); binds.push(toAt); }
  if (options.heads) where.push('continuation = 0');
  // Revisione 89: le attività recenti non si riempiono di letture della pistola (pallet.read); la ricerca le trova sempre.
  if (options.noReads) where.push("action <> 'pallet.read'");
  if (options.group) { const prefixes = AUDIT_GROUP_PREFIX[options.group]; where.push('(' + prefixes.map(() => 'action LIKE ?').join(' OR ') + ')'); binds.push(...prefixes.map(p => p + '%')); }
  const { results } = await db.prepare(`SELECT id, at, action, detail, actor, moves FROM workspace_audit WHERE ${where.join(' AND ')} ORDER BY at DESC, id DESC LIMIT ?`).bind(...binds, limit + 1).all<Parameters<typeof auditFromRow>[0]>();
  let items = results.map(auditFromRow);
  if (options.legacy?.length) {
    const before = options.before; const matches = auditFilter({ q, from: options.from, to: options.to, group: options.group });
    const extra = options.legacy.filter(a => (!before || a.at < before.at || (a.at === before.at && a.id < before.id)) && matches(a) && !(options.heads && isAuditContinuation(a)) && !(options.noReads && a.action === PURE_READ));
    items = [...items, ...extra].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  }
  const page = items.slice(0, limit);
  return { items: page, next: items.length > limit ? { at: page.at(-1)!.at, id: page.at(-1)!.id } : null };
}

export type ArchiveQuery = { kind: ArchiveKind; before?: { day: string; id: string }; from?: string; to?: string; q?: string; ref?: string; limit?: number };
export async function archivePage(db: D1Database, query: ArchiveQuery) {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 500);
  const where = ['workspace_id = ?', 'kind = ?']; const binds: unknown[] = [WORKSPACE_ID, query.kind];
  if (query.before) { where.push('(day < ? OR (day = ? AND id < ?))'); binds.push(query.before.day, query.before.day, query.before.id); }
  if (query.from) { where.push('day >= ?'); binds.push(query.from); }
  if (query.to) { where.push('day <= ?'); binds.push(query.to); }
  if (query.ref) { where.push('ref = ?'); binds.push(query.ref); }
  const q = query.q?.trim().toLocaleLowerCase('it');
  if (q) { where.push("search LIKE ? ESCAPE '\\'"); binds.push(`%${q.replace(/[\\%_]/g, m => '\\' + m)}%`); }
  const { results } = await db.prepare(`SELECT id, day, payload FROM workspace_archive WHERE ${where.join(' AND ')} ORDER BY day DESC, id DESC LIMIT ?`).bind(...binds, limit + 1).all<{ id: string; day: string; payload: string }>();
  const page = results.slice(0, limit);
  const items = page.map(r => JSON.parse(r.payload));
  // Archived orders refer to lots that may be archived too: return them so quantities keep article and unit.
  let lots: unknown[] = [];
  if (query.kind === 'order') {
    const ids = [...new Set(items.flatMap((o: State['orders'][number]) => orderLotIds(o)))];
    if (ids.length) lots = (await db.prepare("SELECT payload FROM workspace_archive WHERE workspace_id = ? AND kind = 'lot' AND id IN (SELECT value FROM json_each(?))").bind(WORKSPACE_ID, JSON.stringify(ids)).all<{ payload: string }>()).results.map(r => JSON.parse(r.payload));
  }
  return { items, lots, next: results.length > limit ? { day: page.at(-1)!.day, id: page.at(-1)!.id } : null };
}

export async function archiveCounts(db: D1Database) {
  const { results } = await db.prepare('SELECT kind, count(*) AS n FROM workspace_archive WHERE workspace_id = ? GROUP BY kind').bind(WORKSPACE_ID).all<{ kind: string; n: number }>();
  // Operazioni, non righe: le righe «(continua …)» di un evento diviso non contano.
  // Con l'indice workspace_audit_events (migrazione 0003): si contano senza leggere il dettaglio.
  const audit = await db.prepare('SELECT count(*) AS n FROM workspace_audit WHERE workspace_id = ? AND continuation = 0').bind(WORKSPACE_ID).first<{ n: number }>();
  const counts: Record<string, number> = { order: 0, session: 0, lot: 0, audit: audit?.n ?? 0 };
  for (const r of results) counts[r.kind] = r.n;
  return counts;
}

/** Hot state only (no log, no counts): for frequent readers such as the bridge. */
export async function readState(db: D1Database): Promise<State> { return parseState((await readRow(db))?.payload ?? null); }

/** Digest of a receipt that marks an abandoned request id: no SHA-256 of a real action equals it. */
export const ABANDONED = '0'.repeat(64);
/**
 * «Scarta»: burns a request id that never got a confirmed outcome, so a late arrival of the
 * original request cannot commit any more. Returns committed=true if it had in fact been saved.
 */
export async function abandonRequest(db: D1Database, id: string): Promise<{ committed: boolean }> {
  await db.prepare('INSERT OR IGNORE INTO workspace_requests (id, workspace_id, digest, version, created_at) VALUES (?, ?, ?, 0, ?)').bind(id, WORKSPACE_ID, ABANDONED, new Date().toISOString()).run();
  const row = await readReceipt(db, id);
  return { committed: Boolean(row && row.digest !== ABANDONED) };
}

/**
 * Snapshot for the interface: hot state, version, recent activity and archive sizes. With counts: false (the page's
 * 15 s re-read, collaudo giro 1) the archive is not counted: one GROUP BY less on every poll; the page keeps the last counts.
 */
export async function readWorkspace(db: D1Database, options: { counts?: boolean } = {}) {
  const row = await readRow(db);
  const state = parsedOnce(db, row);
  const recent = await auditPage(db, { limit: RECENT_AUDIT, legacy: state.audit, heads: true, noReads: palletsOn(state) });
  return { state: { ...state, audit: [] }, version: row?.version ?? 0, recentAudit: recent.items, ...(options.counts === false ? {} : { archive: await archiveCounts(db) }), stateBytes: bytes(row?.payload ?? ''), stateMaxBytes: MAX_STATE_BYTES };
}

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = []; let current: T[] = []; let size = 2;
  for (const item of items) {
    const n = bytes(JSON.stringify(item)) + 1;
    if (current.length && size + n > CHUNK_BYTES) { out.push(current); current = []; size = 2; }
    current.push(item); size += n;
  }
  if (current.length) out.push(current);
  return out;
}

/**
 * Ordini archiviati che nominano un documento (giro 4, reso di un DDT oltre i giorni caldi): al massimo 5 per modello, i più
 * recenti. Solo quando un reso nomina un documento che non è fra gli ordini caldi: nessuna lettura periodica.
 */
async function loadArchivedSearch(db: D1Database, patterns: string[]) {
  const out: { kind: ArchiveKind; id: string; payload: string }[] = [];
  for (const pattern of [...new Set(patterns)].slice(0, 2)) {
    const { results } = await db.prepare("SELECT kind, id, payload FROM workspace_archive WHERE workspace_id = ? AND kind = 'order' AND search LIKE ? ORDER BY day DESC LIMIT 5").bind(WORKSPACE_ID, pattern).all<{ kind: ArchiveKind; id: string; payload: string }>();
    out.push(...results);
  }
  return out;
}

async function loadArchived(db: D1Database, kind: ArchiveKind, column: 'id' | 'ref', values: string[]) {
  if (!values.length) return [];
  const { results } = await db.prepare(`SELECT kind, id, payload FROM workspace_archive WHERE workspace_id = ? AND kind = ? AND ${column} IN (SELECT value FROM json_each(?))`).bind(WORKSPACE_ID, kind, JSON.stringify([...new Set(values)])).all<{ kind: ArchiveKind; id: string; payload: string }>();
  return results;
}

/**
 * Pedane, correzione 2 (difetto 15): ogni gesto in cella cambia la versione (le letture pure no, revisione 89 M7), e durante il carico l'ufficio riceveva
 * «Un altro dispositivo ha aggiornato i dati» senza nessun conflitto vero. Se fra la versione dell'ufficio e quella
 * attuale ci sono state solo azioni della cella (PALLET_LAB_ACTIONS: letture, posti, spostamenti, carico) e l'azione
 * dell'ufficio non è delle pedane, il server la applica sullo stato nuovo come farebbe dopo una ricarica. Al massimo
 * REBASE_MAX versioni; ogni versione deve avere la sua riga nello storico. Prova: tests/pallets-rebase.test.ts.
 */
const CELL_ONLY = new Set<string>(PALLET_LAB_ACTIONS);
/**
 * Revisione 89 (A1): azioni dell'ufficio che dipendono dal carico (partenza, pronto e conferma del foglio, annulla pronto,
 * correzione delle pedane, documento con scarico automatico, «non è partito», blocco di un lotto che annulla i pronti).
 * Se in mezzo c'è un carico, uno scarico o uno spostamento della cella, non si applicano su uno stato che chi le ha
 * fatte non ha visto: 409 e la pagina si ricarica. Prova: tests/rev89-r3-server.test.ts (#2-#4 e la proprietà a 300 casi).
 * Correzione r3 (collaudo): anche le altre azioni che cambiano il pronto, le pedane, il giorno o il camion di un ordine, o il
 * documento di un'uscita (annulla ordine, lotto diverso, pedane scelte, sposta consegna, piano di carico, TeamSystem, correzioni
 * dopo la partenza, merce tornata). Restano libere le azioni che non toccano il carico (ordine nuovo, prezzi, anagrafiche,
 * entrate, stampa registrata): prove «#4 (correzione)», «#5 (correzione)» e la proprietà a seme 20261218.
 */
const LOAD_DEPENDENT = new Set<string>([
  'order.dispatch', 'order.prepare', 'order.unprepare', 'order.palletsFix', 'ts.issue', 'order.notLeft', 'lot.block',
  'order.cancel', 'order.swapLot', 'order.keepLot', 'order.pallets', 'order.reschedule', 'order.fixShippedLot', 'order.docFix',
  'order.failedDelivery', 'load.plan', 'ts.send', 'ts.cancel',
]);
const LOAD_GESTURES = new Set<string>(['pallet.load', 'pallet.unload', 'pallet.move']);
const REBASE_MAX = 200;
/** Usa l'indice workspace_audit_version (migrazione 0004). */
export const REBASE_SQL = 'SELECT version, action FROM workspace_audit WHERE workspace_id = ? AND version > ? AND version <= ?';
async function onlyCellSince(db: D1Database, action: Action, from: number, to: number): Promise<boolean> {
  const type = (action as { type?: unknown }).type;
  if (typeof type !== 'string' || type.startsWith('pallet.')) return false;
  if (!Number.isSafeInteger(from) || to <= from || to - from > REBASE_MAX) return false;
  let results: { version: number; action: string }[];
  // Revisione 89 (M9): se la query non riesce resta il 409 di sempre, mai un 500 (prova #8).
  try { ({ results } = await db.prepare(REBASE_SQL).bind(WORKSPACE_ID, from, to).all<{ version: number; action: string }>()); }
  catch (error) { console.warn('rebase: storico non letto, resta il 409', String(error)); return false; }
  const versions = new Set(results.map(r => Number(r.version)));
  if (versions.size !== to - from || !results.every(r => CELL_ONLY.has(r.action))) return false;
  return !(LOAD_DEPENDENT.has(type) && results.some(r => LOAD_GESTURES.has(r.action)));
}

/** Applies one action. expectedVersion null = server-side retry on version conflicts (devices). */
export async function commit(db: D1Database, input: CommitInput): Promise<CommitResult> {
  const digest = await sha256(JSON.stringify(input.action));
  for (let attempt = 0; attempt < (input.expectedVersion === null ? 3 : 1); attempt++) {
    const repeated = await readReceipt(db, input.requestId);
    if (repeated) {
      if (repeated.digest === digest) return { ok: true, duplicate: true, ...(await readWorkspace(db, { counts: false })) };
      if (repeated.digest === ABANDONED) return { ok: false, status: 409, code: 'request-abandoned', error: 'Questa operazione era stata scartata: non è stata registrata. Inseriscila di nuovo se serve.' };
      return { ok: false, status: 409, code: 'event-id-reused', error: 'Identificativo operazione già utilizzato. Ricarica e riprova.' };
    }
    // A brand-new archive has no row yet: it is created by the first VALID commit, inside the batch,
    // so a rejected attempt never makes an empty database look «used».
    const stored_row = await readRow(db);
    const fresh = !stored_row;
    const row: Row = stored_row ?? { payload: JSON.stringify(initialState()), version: 0, last_request_id: null };
    // Revisione 89 (M9): a pedane spente nessuna query del rebase (prova #7); parsedOnce è lo stesso stato che il 409 rilegge.
    if (input.expectedVersion !== null && row.version !== input.expectedVersion && !(palletsOn(parsedOnce(db, stored_row)) && await onlyCellSince(db, input.action, input.expectedVersion, row.version))) {
      return { ok: false, status: 409, error: 'Un altro dispositivo ha aggiornato i dati. Sono stati ricaricati: controlla e ripeti l’operazione.', ...(await readWorkspace(db, { counts: false })) };
    }
    // Strictly after the previous commit: operations saved within the same millisecond keep their order in the log.
    const previous = Date.parse(row.updated_at ?? '');
    const now = new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0)).toISOString();
    const stored = parseState(row.payload);
    // Bring back archived rows the action refers to (e.g. a document for an old order).
    const needs = archiveNeeds(input.action, stored);
    const loaded = [
      ...(await loadArchived(db, 'order', 'id', needs.order)),
      ...(await loadArchived(db, 'session', 'id', needs.session)),
      ...(await loadArchived(db, 'lot', 'id', needs.lot)),
      ...(await loadArchived(db, 'lot', 'ref', needs.lotRef)),
      ...(await loadArchivedSearch(db, needs.orderSearch)),
    ];
    let working = rehydrate(stored, loaded);
    const orderLots = loaded.filter(r => r.kind === 'order').flatMap(r => orderLotIds(JSON.parse(r.payload) as State['orders'][number])).filter(id => !working.lots.some(l => l.id === id));
    if (orderLots.length) { const more = await loadArchived(db, 'lot', 'id', orderLots); loaded.push(...more); working = rehydrate(working, more); }
    // An archived run being corrected brings back the lot its close loaded.
    const sessionLots = loaded.filter(r => r.kind === 'session').map(r => (JSON.parse(r.payload) as State['sessions'][number]).loadedLotId).filter((id): id is string => !!id && !working.lots.some(l => l.id === id));
    if (sessionLots.length) { const more = await loadArchived(db, 'lot', 'id', sessionLots); loaded.push(...more); working = rehydrate(working, more); }

    const next = applyAction(working, input.action, { now, actor: input.actor, device: input.device, devicesEnabled: input.devicesEnabled, ...(input.role ? { role: input.role } : {}), ...(input.sheetRequired ? { sheetRequired: true as const } : {}) });
    let { hot, rows, audit } = partition(next, todayRome(now));
    let payload = JSON.stringify(hot);
    // Valvola di emergenza (carichi, 11/12/2026): vicino al limite gli ordini chiusi da più di 7 giorni vanno in archivio.
    // Archivia e basta: non rifiuta mai un salvataggio. Se sposta ordini in più lo scrive nello storico, così l'ufficio sa perché.
    // Il ponte (1.4.6) aspetta al massimo 10 s (httpTimeoutMs, bridge/core/config.mjs:19) e sul piano gratuito il Worker ha 10 ms di CPU:
    // la valvola non gira mai in una chiusura del ponte; parte al primo salvataggio dall'ufficio.
    const weight = bytes(payload);
    if (!input.device && weight > EMERGENCY_STATE_BYTES) {
      try {
        const usual = new Set(rows.filter(r => r.kind === 'order').map(r => r.id));
        // A scalini: 7 giorni; se lo stato resta sopra la soglia, 3; poi 1. Una sola voce nello storico, con i giorni usati.
        let valve = emergencyValve.partition(next, todayRome(now), { orderDays: EMERGENCY_STEPS[0] }); let days: number = EMERGENCY_STEPS[0];
        let valvePayload = JSON.stringify(valve.hot);
        for (const step of EMERGENCY_STEPS.slice(1)) {
          if (bytes(valvePayload) <= EMERGENCY_STATE_BYTES) break;
          valve = emergencyValve.partition(next, todayRome(now), { orderDays: step }); days = step; valvePayload = JSON.stringify(valve.hot);
        }
        const kept = new Set(valve.hot.orders.map(o => o.id));
        const moved = next.orders.filter(o => !kept.has(o.id) && !usual.has(o.id));
        const valveAudit = moved.length ? [...valve.audit, emergencyValve.audit(moved, weight, hotOrderDaysOf(next), days, now, crypto.randomUUID())] : valve.audit;
        ({ hot, rows } = valve); audit = valveAudit; payload = valvePayload;
      } catch (error) {
        // Si tiene il risultato della prima partition: il salvataggio va avanti.
        console.warn('valvola di emergenza non riuscita', String(error));
      }
    }
    if (bytes(payload) > MAX_STATE_BYTES) return { ok: false, status: 413, error: 'Archivio operativo al limite anche dopo l’archiviazione dello storico. Esporta un backup e contatta l’assistenza prima di continuare.' };
    // Revisione del reparto 17/12/2026: l'iPad della Linea salva dalle pagine (senza device), quindi qui si ferma anche lui.
    // Il limite non cambia; cambia solo il testo, per la Linea (prova in tests/carichi-api.test.ts, «oltre 1,9 MB»).
    if (!input.device && bytes(payload) > OFFICE_STATE_BYTES && input.action.type.startsWith('production.')) return { ok: false, status: 413, error: LINE_FULL_TEXT };
    if (!input.device && bytes(payload) > OFFICE_STATE_BYTES) return { ok: false, status: 413, error: 'Dati operativi oltre 1,9 MB anche dopo l’archiviazione: dall’ufficio non si salva, la linea continua a chiudere le lavorazioni. Succede con molti ordini aperti per i giorni dopo. Adesso: scrivi su carta gli ordini e i movimenti di oggi, scarica il backup (Configurazione › «Scarica backup completo») e chiama l’assistenza, che alleggerisce gli ordini aperti.' };
    // Revisione 89 (M7): una lettura pura della pistola non crea una versione nuova, così la Linea (che rilegge quando la
    // versione di /api/workspace/live cambia) non rilegge mentre la cella legge. Salva lo stato (campo u) e lo storico; la
    // riga si aggiorna solo se versione, ora e ultima richiesta sono quelle lette prima (prova #11-#14).
    const pureRead = input.action.type === PURE_READ;
    const version = pureRead ? row.version : row.version + 1;
    // A pedane accese ogni salvataggio controlla anche ora e ultima richiesta: una lettura pura in mezzo non va persa (#13).
    // A pedane spente non ci sono letture pure (il dominio le rifiuta) e l'UPDATE resta quello di prima (#16).
    const strict = !fresh && palletsOn(stored);
    const hotIds = new Set([...hot.orders.map(o => 'order:' + o.id), ...hot.sessions.map(s => 'session:' + s.id), ...hot.lots.map(l => 'lot:' + l.id)]);
    const restored = [...new Set(loaded.map(r => `${r.kind}:${r.id}`))].filter(key => hotIds.has(key));
    const guard = 'EXISTS (SELECT 1 FROM workspaces WHERE id = ? AND version = ? AND last_request_id = ?)';
    const guardBinds = [WORKSPACE_ID, version, input.requestId];
    const statements: D1PreparedStatement[] = [
      fresh
        ? db.prepare("INSERT INTO workspaces (id, payload, version, request_ids, updated_at, last_request_id) SELECT ?, ?, ?, '[]', ?, ? WHERE NOT EXISTS (SELECT 1 FROM workspaces WHERE id = ?) AND NOT EXISTS (SELECT 1 FROM workspace_requests WHERE id = ?)").bind(WORKSPACE_ID, payload, version, now, input.requestId, WORKSPACE_ID, input.requestId)
        : strict
          ? db.prepare('UPDATE workspaces SET payload = ?, version = ?, updated_at = ?, last_request_id = ? WHERE id = ? AND version = ? AND updated_at IS ? AND last_request_id IS ? AND NOT EXISTS (SELECT 1 FROM workspace_requests WHERE id = ?)').bind(payload, version, now, input.requestId, WORKSPACE_ID, row.version, row.updated_at ?? null, row.last_request_id ?? null, input.requestId)
          : db.prepare('UPDATE workspaces SET payload = ?, version = ?, updated_at = ?, last_request_id = ? WHERE id = ? AND version = ? AND NOT EXISTS (SELECT 1 FROM workspace_requests WHERE id = ?)').bind(payload, version, now, input.requestId, WORKSPACE_ID, row.version, input.requestId),
      db.prepare(`INSERT OR IGNORE INTO workspace_requests (id, workspace_id, digest, version, created_at) SELECT ?, ?, ?, ?, ? WHERE ${guard}`).bind(input.requestId, WORKSPACE_ID, digest, version, now, ...guardBinds),
    ];
    // A legacy payload still holding the full log: keep a recovery copy before moving it.
    if (stored.audit.length) statements.push(db.prepare(`INSERT OR IGNORE INTO workspace_snapshots (id, workspace_id, version, reason, payload, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE ${guard}`).bind(`pre-archivio-${row.version}`, WORKSPACE_ID, row.version, 'Copia prima del trasferimento dello storico in archivio', row.payload, now, ...guardBinds));
    for (const part of chunks(audit.map(a => ({ id: a.id, at: a.at, action: a.action, detail: a.detail, actor: a.actor ?? null, moves: a.moves ? JSON.stringify(a.moves) : null })))) {
      statements.push(db.prepare(`INSERT OR IGNORE INTO workspace_audit (id, workspace_id, at, action, detail, actor, moves, version, continuation) SELECT json_extract(value, '$.id'), ?, json_extract(value, '$.at'), json_extract(value, '$.action'), json_extract(value, '$.detail'), json_extract(value, '$.actor'), json_extract(value, '$.moves'), ?, ${CONTINUATION_SQL} FROM json_each(?) WHERE ${guard}`).bind(WORKSPACE_ID, version, JSON.stringify(part), ...guardBinds));
    }
    for (const part of chunks<ArchiveRow>(rows)) {
      statements.push(db.prepare(`INSERT INTO workspace_archive (workspace_id, kind, id, day, ref, search, payload, archived_version) SELECT ?, json_extract(value, '$.kind'), json_extract(value, '$.id'), json_extract(value, '$.day'), json_extract(value, '$.ref'), json_extract(value, '$.search'), json_extract(value, '$.payload'), ? FROM json_each(?) WHERE ${guard} ON CONFLICT (workspace_id, kind, id) DO UPDATE SET day = excluded.day, ref = excluded.ref, search = excluded.search, payload = excluded.payload, archived_version = excluded.archived_version`).bind(WORKSPACE_ID, version, JSON.stringify(part), ...guardBinds));
    }
    if (restored.length) statements.push(db.prepare(`DELETE FROM workspace_archive WHERE workspace_id = ? AND (kind || ':' || id) IN (SELECT value FROM json_each(?)) AND ${guard}`).bind(WORKSPACE_ID, JSON.stringify(restored), ...guardBinds));

    const results = await db.batch(statements);
    if (results[0].meta.changes !== 1) {
      const completed = await readReceipt(db, input.requestId);
      if (completed) return completed.digest === digest ? { ok: true, duplicate: true, ...(await readWorkspace(db, { counts: false })) } : { ok: false, status: 409, code: 'event-id-reused', error: 'Identificativo operazione già utilizzato.' };
      if (input.expectedVersion === null) continue;
      return { ok: false, status: 409, error: 'Dati aggiornati da un altro dispositivo. Controlla le quantità e riprova.', ...(await readWorkspace(db, { counts: false })) };
    }
    if (results[1].meta.changes !== 1) throw new Error('Durable receipt was not committed');
    // Correzione r3: il filtro delle letture solo a pedane accese; a spento la query è quella di f585c06 (prova «#16 (correzione)»).
    const recent = await auditPage(db, { limit: RECENT_AUDIT, heads: true, noReads: palletsOn(hot) });
    return { ok: true, state: hot, version, recentAudit: recent.items };
  }
  return { ok: false, status: 503, error: 'Archivio molto occupato: riprova fra poco con lo stesso identificativo.' };
}

export function domainStatus(error: unknown): { status: number; error: string; code?: string } | null {
  if (!(error instanceof DomainError)) return null;
  return { status: error.code ? 409 : 422, error: error.message, ...(error.code ? { code: error.code } : {}) };
}
