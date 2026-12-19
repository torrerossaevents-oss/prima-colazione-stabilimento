/**
 * Pedane P11 (15/12/2026): la lettura di Magazzino dal vivo (GET /api/workspace/magazzino-vivo). Legge solo la versione
 * dell'archivio (readVersionRow, come /live) e le righe `pallet.*` dello storico dopo il segno, al massimo 100, con
 * l'indice workspace_audit_events. Non apre mai lo stato (nessuna query sulla colonna payload): costa una riga di
 * versione più le righe nuove, anche a 3 s.
 *
 * Interruttore spento = risposta vuota. Senza leggere lo stato lo si sa dallo storico: a interruttore spento il server
 * rifiuta ogni `pallet.*` tranne `pallet.config`, quindi dopo uno «spente» non arrivano letture finché non torna «accese».
 * Alla prima lettura (senza segno) si cerca l'ultimo `pallet.config` di oggi: se dice «spente» si parte da lì; dentro un
 * giro si tiene solo quello che viene dopo l'ultimo «spente».
 */
import { readVersionRow } from './version.ts';
import { WORKSPACE_ID } from './workspace.ts';
import { romeDayStart, todayRome } from '../domain.ts';
import { PEDANE } from '../pedane-parole.ts';
import { VIVO_RITMO, type LiveRow } from '../pallets-live.ts';

export type LiveAnswer = { serverTime: string; version: number | null; letture: LiveRow[]; dopo: string };

/** Le query (le guarda anche la prova: nessuna legge payload). */
/**
 * Revisione 89 (M6): `at >= ?` davanti, così l'indice workspace_audit_events lavora sull'intervallo di `at` invece di scorrere
 * tutto lo storico; `(at > ? OR id > ?)` toglie le righe con la stessa ora già viste. Stesse righe e stesso ordine di prima
 * (prova tests/rev89-r3-live.test.ts, anche con righe della stessa ora).
 */
export const LIVE_SQL = 'SELECT id, at, action, detail, actor FROM workspace_audit WHERE workspace_id = ? AND continuation = 0 AND at >= ? AND (at > ? OR id > ?) AND action LIKE \'pallet.%\' ORDER BY at, id LIMIT ?';
export const LIVE_CONFIG_SQL = 'SELECT id, at, detail FROM workspace_audit WHERE workspace_id = ? AND continuation = 0 AND at >= ? AND action = \'pallet.config\' ORDER BY at DESC, id DESC LIMIT 1';

/** «spente» nel testo dell'interruttore (domain.ts, case 'pallet.config'). */
const switchedOff = (detail: string) => detail.startsWith(`${PEDANE.switchLabel}: ${PEDANE.switchOff}`);

/** Segno «<at>|<id>»: valido solo con un'ora ISO e un id senza «|». Un segno rovinato vale «da mezzanotte». */
export function parseMark(value: string | null | undefined): { at: string; id: string } | undefined {
  if (!value) return;
  const cut = value.indexOf('|');
  if (cut < 1) return;
  const at = value.slice(0, cut), id = value.slice(cut + 1);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(at) || Number.isNaN(Date.parse(at)) || id.length > 120 || id.includes('|')) return;
  return { at, id };
}

export async function readLive(db: D1Database, dopo: string | null | undefined, now: Date = new Date()): Promise<LiveAnswer> {
  const serverTime = now.toISOString();
  const midnight = romeDayStart(todayRome(now));
  let mark = parseMark(dopo);
  // Un segno di ieri (pagina aperta da prima di mezzanotte) riparte da oggi: solo le letture di oggi (V10).
  if (mark && mark.at < midnight) mark = undefined;
  const version = await readVersionRow(db).then(row => row?.version ?? null, () => null);
  if (!mark) {
    mark = { at: midnight, id: '' };
    const last = await db.prepare(LIVE_CONFIG_SQL).bind(WORKSPACE_ID, midnight).first<{ id: string; at: string; detail: string }>();
    if (last && switchedOff(last.detail)) mark = { at: last.at, id: last.id };
  }
  const { results } = await db.prepare(LIVE_SQL).bind(WORKSPACE_ID, mark.at, mark.at, mark.id, VIVO_RITMO.page).all<LiveRow>();
  const rows = results ?? [];
  const lastRow = rows[rows.length - 1];
  const next = lastRow ? `${lastRow.at}|${lastRow.id}` : `${mark.at}|${mark.id}`;
  // Dentro il giro: tutto quello che viene dopo l'ultimo «spente» (e niente se l'ultimo cambio è «spente»).
  let off = -1;
  rows.forEach((r, i) => { if (r.action === 'pallet.config' && switchedOff(r.detail)) off = i; });
  const kept = rows.slice(off + 1);
  return { serverTime, version, letture: kept.filter(r => r.action !== 'pallet.config').map(r => ({ id: r.id, at: r.at, action: r.action, detail: r.detail, ...(r.actor ? { actor: r.actor } : {}) })), dopo: next };
}
