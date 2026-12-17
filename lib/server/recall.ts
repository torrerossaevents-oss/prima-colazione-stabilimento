/**
 * Letture del richiamo di un lotto (carichi 5/9, dal 11/12/2026). Sola lettura: niente scritture, niente migrazioni.
 * Cinque letture in UN solo db.batch (una transazione D1, come il backup), così un ordine che passa fra stato caldo e
 * archivio non si perde e non si conta due volte: stato caldo, lotti archiviati, ordini archiviati con almeno una
 * quantità su quei lotti, lavorazioni archiviate con quel lotto, movimenti dello storico su quei lotti.
 * Parametri sempre con bind e mai uno per id: gli id dei lotti li calcola il database con json_each (D1 accetta al
 * massimo 100 parametri per istruzione). Ogni istruzione comincia con SELECT (il motore di prova sqlite lo richiede).
 * Riporti (PR F, pezzo F17): solo se un ordine letto con order.carried è partito anche con lotti che il batch non conosce
 * (archiviati, con un altro codice), una lettura in più ne prende l'articolo (recallUnknownLots). È sicura fuori dal
 * batch: l'articolo di un lotto non cambia e un lotto passa solo dallo stato all'archivio. Senza riporti: un solo batch.
 */
import { addDays, romeDayStart, type Lot, type Order, type Session } from '../domain.ts';
import { RECALL_MAX_MOVES, RECALL_MAX_ORDERS, RECALL_MAX_SESSIONS, recallUnknownLots, type RecallMove } from '../lot-recall.ts';
import { TRACE_LATE_DAYS, TRACE_MAX_MOVES, TRACE_MAX_ORDERS, TRACE_MAX_SESSIONS } from '../trace-search.ts';
import { parseState, WORKSPACE_ID } from './workspace.ts';
import { palletsOn, type CellPallet } from '../pallets.ts';
import { palletLotsWithoutCode, recallPalletData, type RecallPallets } from '../lot-timeline.ts';

const like = (value: string) => value.replace(/[\\%_]/g, m => '\\' + m);

export type RecallRead = {
  state: ReturnType<typeof parseState>; version: number;
  archivedLots: Lot[]; archivedOrders: Order[]; archivedSessions: Session[]; moves: RecallMove[]; truncated: boolean;
  /** Articolo dei lotti sconosciuti che servono ai riporti (F17); vuoto quasi sempre. */
  lotProducts?: Record<string, string>;
  /** Pedane del lotto (P8): solo con l'interruttore delle pedane acceso; spento = assente, letture come prima. */
  pallets?: RecallPallets;
};

/** Pedane d'archivio lette al massimo da una ricerca (30 al giorno = circa 11.000 in un anno). */
export const RECALL_MAX_PALLETS = 2000;

/**
 * Pedane del lotto (P8), solo a interruttore acceso: le vive e le partite degli ultimi 7 giorni sono nello stato, le più
 * vecchie nell'archivio (kind 'pallet', ref = ordine). Due letture in più, fuori dal batch e solo da accese: le pedane
 * d'archivio con il lotto o partite con un ordine in cui il lotto è partito, poi (solo se serve) il codice dei lotti
 * d'archivio che stanno sulle stesse pedane. Fuori dal batch è sicuro: una pedana passa solo dallo stato all'archivio
 * (si legge dopo, quindi non si perde) e i doppioni si tolgono.
 */
async function readRecallPallets(db: D1Database, state: RecallRead['state'], lotIds: string[], orderIds: string[]): Promise<{ pallets: RecallPallets; truncated: boolean }> {
  const res = await db.prepare("SELECT payload FROM workspace_archive WHERE workspace_id = ? AND kind = 'pallet' AND (ref IN (SELECT value FROM json_each(?)) OR EXISTS (SELECT 1 FROM json_each(payload, '$.r') r WHERE json_extract(r.value, '$[0]') IN (SELECT value FROM json_each(?)))) ORDER BY day DESC, id DESC LIMIT ?")
    .bind(WORKSPACE_ID, JSON.stringify(orderIds), JSON.stringify(lotIds), RECALL_MAX_PALLETS + 1).all<{ payload: string }>();
  const found = res.results ?? [];
  const archived = found.slice(0, RECALL_MAX_PALLETS).map(r => JSON.parse(r.payload) as CellPallet);
  let pallets = recallPalletData(state, lotIds, orderIds, archived) as RecallPallets;
  const missing = palletLotsWithoutCode(pallets);
  if (missing.length) {
    const codes = await db.prepare("SELECT id, json_extract(payload, '$.code') AS code FROM workspace_archive WHERE workspace_id = ? AND kind = 'lot' AND id IN (SELECT value FROM json_each(?))")
      .bind(WORKSPACE_ID, JSON.stringify(missing)).all<{ id: string; code: string | null }>();
    const map: Record<string, string> = {};
    for (const r of codes.results ?? []) if (typeof r.code === 'string') map[r.id] = r.code;
    pallets = recallPalletData(state, lotIds, orderIds, archived, map) as RecallPallets;
  }
  return { pallets, truncated: found.length > RECALL_MAX_PALLETS };
}

/** day (F10): data del documento del movimento (Move.day), null se non c'è. */
type MoveRow = { id: string; at: string; action: string; detail: string; actor: string | null; lot_id: string; delta: number; kind: RecallMove['kind']; day: string | null };
const rows = <T>(r: D1Result<unknown>) => (r.results ?? []) as T[];

/**
 * Movimenti letti dallo storico più le voci vecchie rimaste nello stato (prima dell'archivio dello storico): contano
 * anche loro, senza doppioni. keep sceglie quali voci dello stato tenere (la ricerca per articolo tiene solo il periodo).
 */
function withStateMoves(moveRows: MoveRow[], seen: Set<string>, audit: ReturnType<typeof parseState>['audit'], keep: (m: RecallMove) => boolean = () => true): RecallMove[] {
  const moves: RecallMove[] = moveRows.map(m => ({ at: m.at, action: m.action, detail: m.detail, ...(m.actor ? { actor: m.actor } : {}), lotId: m.lot_id, delta: Number(m.delta), kind: m.kind, ...(m.day ? { day: m.day } : {}) }));
  if (!audit.length) return moves;
  for (const a of audit) if (!seen.has(a.id)) for (const m of a.moves ?? []) {
    const move: RecallMove = { at: a.at, action: a.action, detail: a.detail, ...(a.actor ? { actor: a.actor } : {}), lotId: m.lotId, delta: m.delta, kind: m.kind, ...(m.day ? { day: m.day } : {}) };
    if (keep(move)) moves.push(move);
  }
  return moves.sort((x, y) => x.at.localeCompare(y.at));
}

export async function readRecall(db: D1Database, query: { lot: string; productId?: string }): Promise<RecallRead> {
  const { lot, productId } = query;
  // Lotti d'archivio di quell'articolo e lotto (indice workspace_archive_ref), oppure di tutti gli articoli con quel lotto.
  const refWhere = productId ? 'ref = ?' : "ref LIKE ? ESCAPE '\\'";
  const refBind = productId ? `${productId}|${lot}` : `%|${like(lot)}`;
  const archivedLotWhere = `workspace_id = ? AND kind = 'lot' AND ${refWhere} AND json_extract(payload, '$.code') = ?`;
  const archivedLotBinds = [WORKSPACE_ID, refBind, lot];
  const hotLotWhere = `w.id = ? AND json_extract(l.value, '$.code') = ?${productId ? " AND json_extract(l.value, '$.productId') = ?" : ''}`;
  const hotLotBinds = [WORKSPACE_ID, lot, ...(productId ? [productId] : [])];
  const ids = `SELECT json_extract(l.value, '$.id') FROM workspaces w, json_each(w.payload, '$.lots') l WHERE ${hotLotWhere} UNION SELECT id FROM workspace_archive WHERE ${archivedLotWhere}`;
  const idBinds = [...hotLotBinds, ...archivedLotBinds];
  const [stateRes, lotsRes, ordersRes, sessionsRes, movesRes] = await db.batch([
    db.prepare('SELECT version, payload FROM workspaces WHERE id = ?').bind(WORKSPACE_ID),
    db.prepare(`SELECT payload FROM workspace_archive WHERE ${archivedLotWhere}`).bind(...archivedLotBinds),
    db.prepare(`SELECT a.payload FROM workspace_archive a WHERE a.workspace_id = ? AND a.kind = 'order' AND EXISTS (SELECT 1 FROM json_each(a.payload, '$.documents') d, json_each(d.value, '$.quantities') q WHERE json_extract(q.value, '$.lotId') IN (${ids})) ORDER BY a.day DESC, a.id DESC LIMIT ?`)
      .bind(WORKSPACE_ID, ...idBinds, RECALL_MAX_ORDERS + 1),
    db.prepare(`SELECT payload FROM workspace_archive WHERE workspace_id = ? AND kind = 'session' AND json_extract(payload, '$.lotCode') = ?${productId ? ' AND ref = ?' : ''} ORDER BY day DESC, id DESC LIMIT ?`)
      .bind(WORKSPACE_ID, lot, ...(productId ? [productId] : []), RECALL_MAX_SESSIONS + 1),
    db.prepare(`SELECT a.id, a.at, a.action, a.detail, a.actor, json_extract(m.value, '$.lotId') AS lot_id, json_extract(m.value, '$.delta') AS delta, json_extract(m.value, '$.kind') AS kind, json_extract(m.value, '$.day') AS day FROM workspace_audit a, json_each(a.moves) m WHERE a.workspace_id = ? AND a.moves IS NOT NULL AND json_extract(m.value, '$.lotId') IN (${ids}) ORDER BY a.at, a.id LIMIT ?`)
      .bind(WORKSPACE_ID, ...idBinds, RECALL_MAX_MOVES + 1),
  ]);
  const stateRow = rows<{ version: number; payload: string }>(stateRes)[0];
  const state = parseState(stateRow?.payload ?? null);
  const orderRows = rows<{ payload: string }>(ordersRes);
  const sessionRows = rows<{ payload: string }>(sessionsRes);
  const moveRows = rows<MoveRow>(movesRes);
  const moves = withStateMoves(moveRows.slice(0, RECALL_MAX_MOVES), new Set(moveRows.map(m => m.id)), state.audit);
  const archivedLots = rows<{ payload: string }>(lotsRes).map(r => JSON.parse(r.payload) as Lot);
  const archivedOrders = orderRows.slice(0, RECALL_MAX_ORDERS).map(r => JSON.parse(r.payload) as Order);
  const unknown = recallUnknownLots({ state, lot, productId, archivedOrders, archivedLots });
  const lotProducts: Record<string, string> = {};
  if (unknown.length) {
    const found = await db.prepare("SELECT id, json_extract(payload, '$.productId') AS product_id FROM workspace_archive WHERE workspace_id = ? AND kind = 'lot' AND id IN (SELECT value FROM json_each(?))")
      .bind(WORKSPACE_ID, JSON.stringify(unknown)).all<{ id: string; product_id: string | null }>();
    for (const r of found.results ?? []) if (typeof r.product_id === 'string') lotProducts[r.id] = r.product_id;
  }
  // Pedane (P8): solo a interruttore acceso; spento, nessuna lettura in più.
  let pallets: { pallets: RecallPallets; truncated: boolean } | undefined;
  if (palletsOn(state)) {
    const lotIds = [...new Set([...state.lots, ...archivedLots].filter(l => l.code === lot && (!productId || l.productId === productId)).map(l => l.id))];
    const idSet = new Set(lotIds);
    const orderIds = [...new Set([...state.orders, ...archivedOrders].filter(o => o.documents?.some(d => d.quantities?.some(q => idSet.has(q.lotId)))).map(o => o.id))];
    pallets = await readRecallPallets(db, state, lotIds, orderIds);
  }
  return {
    state, version: stateRow?.version ?? 0,
    archivedLots, archivedOrders,
    archivedSessions: sessionRows.slice(0, RECALL_MAX_SESSIONS).map(r => JSON.parse(r.payload) as Session),
    moves,
    truncated: orderRows.length > RECALL_MAX_ORDERS || moveRows.length > RECALL_MAX_MOVES || sessionRows.length > RECALL_MAX_SESSIONS || Boolean(pallets?.truncated),
    ...(Object.keys(lotProducts).length ? { lotProducts } : {}),
    ...(pallets ? { pallets: pallets.pallets } : {}),
  };
}

export type ProductHistoryRead = Omit<RecallRead, 'version'>;

/**
 * Letture della ricerca per articolo con periodo (flusso completo, pezzo F9): come readRecall, in UN solo db.batch, ma
 * sempre dentro il periodo e con gli indici, così non si scorre tutto l'archivio (il richiamo per lotto ne legge circa
 * 66.000 righe su un anno finto di 7.300 ordini, STATO.md):
 * - lotti d'archivio dell'articolo: indice workspace_archive_ref, con ref fra «articolo|» e «articolo}» («}» viene
 *   subito dopo «|»), senza LIKE;
 * - ordini d'archivio: indice workspace_archive_day, dal giorno prima dell'inizio (TRACE_EARLY_DAYS, per un documento
 *   datato dopo la registrazione) a TRACE_LATE_DAYS dopo la fine, con almeno un'uscita registrata nello stesso intervallo
 *   su un lotto dell'articolo; al massimo TRACE_MAX_ORDERS, poi «tagliato»;
 * - lavorazioni d'archivio dell'articolo nel periodo;
 * - storico: indice workspace_audit_time, solo entrate e resi. F10: un movimento con la data del documento (Move.day) conta
 *   in quel giorno, anche se registrato dopo (fino a TRACE_LATE_DAYS) o prima (fino a TRACE_EARLY_DAYS); senza, conta
 *   l'ora dell'evento nel periodo (giorni di Roma).
 */
const TRACE_EARLY_DAYS = 7;
/**
 * Ordine d'archivio ridotto dal database ai soli campi che usa productHistory (cliente, consegna e, per ogni
 * registrazione, riferimento, ora, n, quantità, documento, mezzo, lotti corretti, consegna non riuscita), nell'ordine
 * delle registrazioni, più i riporti entrati (carried, senza il prezzo: F17): il Worker analizza molto meno JSON (CPU).
 * I campi che mancano non si scrivono (json_patch su un oggetto vuoto toglie i null: collaudo fase 1, meno JSON da
 * leggere); carried senza riporti è un elenco vuoto.
 */
const docField = (name: string) => `'${name}', json(json_extract(d.value, '$.${name}'))`;
/**
 * F10: anche late, notLeft e le pedane confermate (solo prepared.loads: v1 e ultime 4, per pedana, «da ricontrollare» e
 * «proposta in automatico»).
 */
const SLIM_ORDER = `json_patch('{}', json_object('id', json_extract(a.payload, '$.id'), 'customer', json_extract(a.payload, '$.customer'), 'customerId', json_extract(a.payload, '$.customerId'), 'customerCode', json_extract(a.payload, '$.customerCode'), 'delivery', json_extract(a.payload, '$.delivery'), 'deliveryAddress', json_extract(a.payload, '$.deliveryAddress'), 'destination', json_extract(a.payload, '$.destination'), 'documents', json((SELECT json_group_array(json(x)) FROM (SELECT json_patch('{}', json_object('reference', json_extract(d.value, '$.reference'), 'at', json_extract(d.value, '$.at'), 'n', json_extract(d.value, '$.n'), ${docField('quantities')}, ${docField('doc')}, 'load', json_object('vehicleName', json_extract(d.value, '$.load.vehicleName'), 'plate', json_extract(d.value, '$.load.plate')), ${docField('swaps')}, ${docField('failed')}, ${docField('late')}, ${docField('notLeft')}, 'prepared', json_object('loads', json(json_extract(d.value, '$.prepared.loads'))))) AS x FROM json_each(a.payload, '$.documents') d ORDER BY d.key))), 'carried', json((SELECT json_group_array(json(x)) FROM (SELECT json_remove(c.value, '$.price') AS x FROM json_each(a.payload, '$.carried') c ORDER BY c.key)))))`;
export async function readProductHistory(db: D1Database, query: { productId: string; from: string; to: string }): Promise<ProductHistoryRead> {
  const { productId, from, to } = query;
  const refFrom = `${productId}|`; const refTo = `${productId}}`;
  const dayFrom = addDays(from, -TRACE_EARLY_DAYS); const dayTo = addDays(to, TRACE_LATE_DAYS);
  const atFrom = romeDayStart(dayFrom); const atTo = romeDayStart(addDays(dayTo, 1));
  const atStart = romeDayStart(from); const atEnd = romeDayStart(addDays(to, 1));
  const ids = `SELECT json_extract(l.value, '$.id') FROM workspaces w, json_each(w.payload, '$.lots') l WHERE w.id = ? AND json_extract(l.value, '$.productId') = ? UNION SELECT id FROM workspace_archive WHERE workspace_id = ? AND kind = 'lot' AND ref > ? AND ref < ?`;
  const idBinds = [WORKSPACE_ID, productId, WORKSPACE_ID, refFrom, refTo];
  const [stateRes, lotsRes, ordersRes, sessionsRes, movesRes] = await db.batch([
    db.prepare('SELECT version, payload FROM workspaces WHERE id = ?').bind(WORKSPACE_ID),
    db.prepare("SELECT payload FROM workspace_archive WHERE workspace_id = ? AND kind = 'lot' AND ref > ? AND ref < ?").bind(WORKSPACE_ID, refFrom, refTo),
    db.prepare(`SELECT ${SLIM_ORDER} AS payload FROM workspace_archive a WHERE a.workspace_id = ? AND a.kind = 'order' AND a.day >= ? AND a.day <= ? AND EXISTS (SELECT 1 FROM json_each(a.payload, '$.documents') d, json_each(d.value, '$.quantities') q WHERE json_extract(d.value, '$.at') >= ? AND json_extract(d.value, '$.at') < ? AND json_extract(q.value, '$.lotId') IN (${ids})) ORDER BY a.day DESC, a.id DESC LIMIT ?`)
      .bind(WORKSPACE_ID, dayFrom, dayTo, atFrom, atTo, ...idBinds, TRACE_MAX_ORDERS + 1),
    db.prepare("SELECT payload FROM workspace_archive WHERE workspace_id = ? AND kind = 'session' AND ref = ? AND day >= ? AND day <= ? ORDER BY day DESC, id DESC LIMIT ?")
      .bind(WORKSPACE_ID, productId, from, to, TRACE_MAX_SESSIONS + 1),
    db.prepare(`SELECT a.id, a.at, a.action, a.detail, a.actor, json_extract(m.value, '$.lotId') AS lot_id, json_extract(m.value, '$.delta') AS delta, json_extract(m.value, '$.kind') AS kind, json_extract(m.value, '$.day') AS day FROM workspace_audit a, json_each(a.moves) m WHERE a.workspace_id = ? AND a.at >= ? AND a.at < ? AND a.moves IS NOT NULL AND json_extract(m.value, '$.kind') IN ('receive', 'return') AND CASE WHEN json_extract(m.value, '$.day') IS NULL THEN a.at >= ? AND a.at < ? ELSE json_extract(m.value, '$.day') BETWEEN ? AND ? END AND json_extract(m.value, '$.lotId') IN (${ids}) ORDER BY a.at, a.id LIMIT ?`)
      .bind(WORKSPACE_ID, atFrom, atTo, atStart, atEnd, from, to, ...idBinds, TRACE_MAX_MOVES + 1),
  ]);
  const state = parseState(rows<{ payload: string }>(stateRes)[0]?.payload ?? null);
  const orderRows = rows<{ payload: string }>(ordersRes);
  const sessionRows = rows<{ payload: string }>(sessionsRes);
  const moveRows = rows<MoveRow>(movesRes);
  const moves = withStateMoves(moveRows.slice(0, TRACE_MAX_MOVES), new Set(moveRows.map(m => m.id)), state.audit, m => m.day ? m.day >= from && m.day <= to : m.at >= atStart && m.at < atEnd);
  return {
    state,
    archivedLots: rows<{ payload: string }>(lotsRes).map(r => JSON.parse(r.payload) as Lot),
    archivedOrders: orderRows.slice(0, TRACE_MAX_ORDERS).map(r => JSON.parse(r.payload) as Order),
    archivedSessions: sessionRows.slice(0, TRACE_MAX_SESSIONS).map(r => JSON.parse(r.payload) as Session),
    moves,
    truncated: orderRows.length > TRACE_MAX_ORDERS || moveRows.length > TRACE_MAX_MOVES || sessionRows.length > TRACE_MAX_SESSIONS,
  };
}
