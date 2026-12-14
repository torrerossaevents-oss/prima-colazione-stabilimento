/**
 * Letture del richiamo di un lotto (carichi 5/9, dal 11/12/2026). Sola lettura: niente scritture, niente migrazioni.
 * Cinque letture in UN solo db.batch (una transazione D1, come il backup), così un ordine che passa fra stato caldo e
 * archivio non si perde e non si conta due volte: stato caldo, lotti archiviati, ordini archiviati con almeno una
 * quantità su quei lotti, lavorazioni archiviate con quel lotto, movimenti dello storico su quei lotti.
 * Parametri sempre con bind e mai uno per id: gli id dei lotti li calcola il database con json_each (D1 accetta al
 * massimo 100 parametri per istruzione). Ogni istruzione comincia con SELECT (il motore di prova sqlite lo richiede).
 */
import type { Lot, Order, Session } from '../domain.ts';
import { RECALL_MAX_MOVES, RECALL_MAX_ORDERS, RECALL_MAX_SESSIONS, type RecallMove } from '../lot-recall.ts';
import { parseState, WORKSPACE_ID } from './workspace.ts';

const like = (value: string) => value.replace(/[\\%_]/g, m => '\\' + m);

export type RecallRead = {
  state: ReturnType<typeof parseState>; version: number;
  archivedLots: Lot[]; archivedOrders: Order[]; archivedSessions: Session[]; moves: RecallMove[]; truncated: boolean;
};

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
    db.prepare(`SELECT a.id, a.at, a.action, a.detail, a.actor, json_extract(m.value, '$.lotId') AS lot_id, json_extract(m.value, '$.delta') AS delta, json_extract(m.value, '$.kind') AS kind FROM workspace_audit a, json_each(a.moves) m WHERE a.workspace_id = ? AND a.moves IS NOT NULL AND json_extract(m.value, '$.lotId') IN (${ids}) ORDER BY a.at, a.id LIMIT ?`)
      .bind(WORKSPACE_ID, ...idBinds, RECALL_MAX_MOVES + 1),
  ]);
  const rows = <T>(r: D1Result<unknown>) => (r.results ?? []) as T[];
  const stateRow = rows<{ version: number; payload: string }>(stateRes)[0];
  const state = parseState(stateRow?.payload ?? null);
  const orderRows = rows<{ payload: string }>(ordersRes);
  const sessionRows = rows<{ payload: string }>(sessionsRes);
  const moveRows = rows<{ id: string; at: string; action: string; detail: string; actor: string | null; lot_id: string; delta: number; kind: RecallMove['kind'] }>(movesRes);
  const moves: RecallMove[] = moveRows.slice(0, RECALL_MAX_MOVES).map(m => ({ at: m.at, action: m.action, detail: m.detail, ...(m.actor ? { actor: m.actor } : {}), lotId: m.lot_id, delta: Number(m.delta), kind: m.kind }));
  // Voci vecchie dello storico rimaste nello stato (prima dell'archivio dello storico): contano anche loro, senza doppioni.
  const seen = new Set(moveRows.map(m => m.id));
  if (state.audit.length) {
    for (const a of state.audit) if (!seen.has(a.id)) for (const m of a.moves ?? []) moves.push({ at: a.at, action: a.action, detail: a.detail, ...(a.actor ? { actor: a.actor } : {}), lotId: m.lotId, delta: m.delta, kind: m.kind });
    moves.sort((x, y) => x.at.localeCompare(y.at));
  }
  return {
    state, version: stateRow?.version ?? 0,
    archivedLots: rows<{ payload: string }>(lotsRes).map(r => JSON.parse(r.payload) as Lot),
    archivedOrders: orderRows.slice(0, RECALL_MAX_ORDERS).map(r => JSON.parse(r.payload) as Order),
    archivedSessions: sessionRows.slice(0, RECALL_MAX_SESSIONS).map(r => JSON.parse(r.payload) as Session),
    moves,
    truncated: orderRows.length > RECALL_MAX_ORDERS || moveRows.length > RECALL_MAX_MOVES || sessionRows.length > RECALL_MAX_SESSIONS,
  };
}
