import { env } from 'cloudflare:workers';
import { activeSession, labelJobDue, type Action, type SessionLabel, type State } from '../../../../lib/domain.ts';

/**
 * Etichetta fissata nella lavorazione (contratto 1.1, solo campi in più: il ponte 1.3.1 li ignora).
 * job = ultimo invio da stampare, solo con la stampa automatica accesa all'avvio E adesso; il ponte non lo stampa dopo notAfter.
 */
function deviceLabel(label: SessionLabel, state: State) {
  return { templateId: label.templateId, status: label.status, zplFile: label.zplFile ?? null, zplSha256: label.zplSha256 ?? null, lotText: label.lotText, expiryText: label.expiryText, ident: label.ident, auto: label.auto, job: labelJobDue(state, label) };
}
import { authenticateDevice, HEARTBEAT_CHANGED_GAP_MS, HEARTBEAT_SAME_GAP_MS, recordHeartbeat } from '../../../../lib/server/devices.ts';
import { readStateKey } from '../../../../lib/server/version.ts';
import { commit, domainStatus, readState, REQUEST_ID, sha256 } from '../../../../lib/server/workspace.ts';
import { json, readLimited, serverError, requireDb } from '../../../../lib/server/http.ts';
export const dynamic = 'force-dynamic';
/**
 * Bridge endpoint (docs/CONTRATTO-PONTE.md; server changes already valid with the bridge 1.4.6 are in
 * docs/CONTRATTO-PONTE-SERVER.md until the next bridge package). Authenticated only by a dedicated
 * device token; it can read the active session of its line and close it once.
 */
type Device = { id: string; line: string };
/**
 * Intervalli minimi fra due heartbeat salvati (A2, 17/12): 1 s se lavorazione seguita o cartoni cambiano, altrimenti 5 s.
 * Nella lettura e nella risposta al heartbeat: serviranno allo strumento degli intervalli del ponte (punto B, non ancora
 * fatto) per sapere se il server li ha (un heartbeatMs sotto 5000 serve solo con questo server). Il ponte 1.4.6 li ignora.
 */
const HEARTBEAT_GAP = { changed: HEARTBEAT_CHANGED_GAP_MS, same: HEARTBEAT_SAME_GAP_MS };
/**
 * 401 only for a missing, malformed, wrong or revoked token. An archive error while checking the token is 503:
 * the bridge 1.4.6 retries a 5xx by itself, while a 401 stops it until the service restarts (G1-1, 11/12/2026).
 */
async function deviceOrError(request: Request): Promise<Device | Response> {
 let device: Device | null;
 try { device = await authenticateDevice(requireDb(env.DB), request); }
 catch (error) {
  console.error('Device authentication unavailable:', error instanceof Error ? error.message : 'unknown');
  return json({ error: 'Archivio non disponibile: il controllo della credenziale non è riuscito. Ritenta.' }, 503);
 }
 return device ?? json({ error: 'Credenziale dispositivo non valida o revocata.' }, 401);
}
export async function GET(request: Request) {
 const device = await deviceOrError(request);
 if (device instanceof Response) return device;
 try {
  const state = await readState(requireDb(env.DB)); const session = activeSession(state);
  const active = session && session.source === 'device' && (session.line ?? 'linea-1') === device.line ? session : null;
  return json({ serverTime: new Date().toISOString(), line: device.line, deviceId: device.id, heartbeatGapMs: HEARTBEAT_GAP, activeSession: active && { id: active.id, productCode: active.productCode, productName: active.productName, lotCode: active.lotCode, expiry: active.expiry, unitsPerBox: active.unitsPerBox, startedAt: active.startedAt, operator: active.operator, source: active.source, ...(active.label ? { label: deviceLabel(active.label, state) } : {}) } });
 } catch (error) { return serverError(error, 'Archivio non disponibile.'); }
}
export async function POST(request: Request) {
 const device = await deviceOrError(request);
 if (device instanceof Response) return device;
 const raw = await readLimited(request, 16_000); if (raw === null) return json({ error: 'Richiesta troppo grande.' }, 413);
 let body: Record<string, unknown>; try { body = JSON.parse(raw); } catch { return json({ error: 'Richiesta non valida.' }, 400); }
 if (!body || typeof body !== 'object' || typeof body.eventId !== 'string' || !REQUEST_ID.test(body.eventId)) return json({ error: 'Identificativo evento mancante o non valido.' }, 400);
 try {
  if (body.type === 'heartbeat') {
   // stateKey (A3): impronta dell'archivio, letta insieme al salvataggio del heartbeat; il ponte 1.4.6 legge solo ok.
   const db = requireDb(env.DB);
   const [status, stateKey] = await Promise.all([recordHeartbeat(db, device.id, body), readStateKey(db)]);
   return json({ ok: true, status, stateKey, heartbeatGapMs: HEARTBEAT_GAP });
  }
  if (body.type !== 'session.close') return json({ error: 'Tipo di evento non supportato.' }, 400);
  const action: Action = { type: 'production.deviceClose', sessionId: String(body.sessionId ?? ''), eventId: body.eventId, cartons: body.cartons as number, counterStart: body.counterStart as number, counterEnd: body.counterEnd as number, ...(body.counterModulo !== undefined ? { counterModulo: body.counterModulo as number } : {}), closedAt: String(body.closedAt ?? ''), anomalies: body.anomalies as string[] | undefined };
  // Device event ids live in their own namespace inside the durable receipts.
  const requestId = 'd' + (await sha256(device.id + ':' + body.eventId)).slice(0, 40);
  const result = await commit(requireDb(env.DB), { action, expectedVersion: null, requestId, actor: 'dispositivo:' + device.id, device: { id: device.id, line: device.line }, devicesEnabled: true });
  if (!result.ok) return json({ error: result.error, ...(result.code ? { code: result.code } : {}) }, result.status);
  return json({ ok: true, duplicate: Boolean(result.duplicate), sessionId: action.sessionId });
 } catch (error) { const known = domainStatus(error); return known ? json(known, known.status) : serverError(error, 'Registrazione non confermata: ritenta con lo stesso identificativo.'); }
}
