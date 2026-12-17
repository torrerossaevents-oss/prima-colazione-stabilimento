/**
 * Versione dell'archivio senza il payload (G2-2): una riga della tabella workspaces, solo version, updated_at e
 * last_request_id. La legge /api/workspace/live a ogni lettura della pagina Linea, così la pagina sa quando l'archivio
 * è cambiato senza rileggerlo tutto. La useranno anche G2-4 e G2-5 (ponte nuovo). Non legge mai il payload.
 */
import { WORKSPACE_ID } from './workspace.ts';

export type VersionRow = { version: number; updatedAt: string | null; lastRequestId: string | null };

/** La query, una riga senza il payload (la misura in scripts/bench-version-row.ts usa la stessa). */
export const VERSION_SQL = 'SELECT version, updated_at, last_request_id FROM workspaces WHERE id = ?';

/** null se la riga non c'è (archivio mai salvato). Gli errori del database arrivano a chi chiama. */
export async function readVersionRow(db: D1Database): Promise<VersionRow | null> {
  const row = await db.prepare(VERSION_SQL).bind(WORKSPACE_ID).first<{ version: number; updated_at: string | null; last_request_id: string | null }>();
  return row ? { version: row.version, updatedAt: row.updated_at ?? null, lastRequestId: row.last_request_id ?? null } : null;
}

/**
 * Impronta dell'archivio nella risposta al heartbeat del ponte (A3, 17/12): cambia a ogni salvataggio (versione e ora
 * dell'ultimo salvataggio), quindi anche all'Avvia, al cambio di IDENT., alla chiusura e a ogni cambio di Configurazione.
 * Il ponte nuovo potrà rileggere la lavorazione attiva solo quando cambia (C2); il ponte 1.4.6 la ignora (legge solo ok).
 * Si confronta solo uguale o diverso. Una riga sola, senza payload; se non si legge vale null (il ponte rilegge come oggi).
 */
export async function readStateKey(db: D1Database): Promise<string | null> {
  try {
    const row = await readVersionRow(db);
    return row ? `${row.version}:${row.updatedAt ?? ''}` : '0:';
  } catch { return null; }
}
