/**
 * Device credentials for the local LOGO! bridge. Tokens are random, shown once and
 * stored only as SHA-256. A revoked device is refused immediately.
 */
import { LABEL_HALT_CAUSES, LABEL_HALT_STATES, PRODUCTION_LINE, type LabelHalt } from '../domain.ts';
import { sha256, WORKSPACE_ID } from './workspace.ts';

export type DeviceRecord = { id: string; name: string; line: string; createdAt: string; revokedAt: string | null; lastSeenAt: string | null; status: Record<string, unknown> | null };
const TOKEN = /^pcd_[A-Za-z0-9_-]{43}$/;
const base64url = (data: Uint8Array) => btoa(String.fromCharCode(...data)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export async function activeDeviceCount(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT count(*) AS n FROM devices WHERE workspace_id = ? AND revoked_at IS NULL').bind(WORKSPACE_ID).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function listDevices(db: D1Database): Promise<DeviceRecord[]> {
  const { results } = await db.prepare('SELECT d.id, d.name, d.line, d.created_at, d.revoked_at, s.last_seen_at, s.payload FROM devices d LEFT JOIN device_status s ON s.device_id = d.id WHERE d.workspace_id = ? ORDER BY d.created_at DESC').bind(WORKSPACE_ID).all<{ id: string; name: string; line: string; created_at: string; revoked_at: string | null; last_seen_at: string | null; payload: string | null }>();
  return results.map(r => ({ id: r.id, name: r.name, line: r.line, createdAt: r.created_at, revokedAt: r.revoked_at, lastSeenAt: r.last_seen_at, status: r.payload ? JSON.parse(r.payload) : null }));
}

export async function createDevice(db: D1Database, name: string, actor: string): Promise<{ device: DeviceRecord; token: string }> {
  const clean = name.trim();
  if (!clean || clean.length > 60) throw new RangeError('Nome dispositivo: da 1 a 60 caratteri.');
  if ((await activeDeviceCount(db)) >= 3) throw new RangeError('Sono previsti al massimo 3 dispositivi attivi: revoca prima quelli non più usati.');
  const random = crypto.getRandomValues(new Uint8Array(32));
  const token = 'pcd_' + base64url(random);
  const id = 'dev_' + Array.from(crypto.getRandomValues(new Uint8Array(8))).map(b => b.toString(16).padStart(2, '0')).join('');
  const now = new Date().toISOString();
  await db.prepare('INSERT INTO devices (id, workspace_id, name, line, token_hash, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, WORKSPACE_ID, clean, PRODUCTION_LINE, await sha256(token), now, actor).run();
  return { token, device: { id, name: clean, line: PRODUCTION_LINE, createdAt: now, revokedAt: null, lastSeenAt: null, status: null } };
}

export async function revokeDevice(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('UPDATE devices SET revoked_at = ? WHERE id = ? AND workspace_id = ? AND revoked_at IS NULL').bind(new Date().toISOString(), id, WORKSPACE_ID).run();
  return result.meta.changes === 1;
}

export async function authenticateDevice(db: D1Database, request: Request): Promise<{ id: string; line: string } | null> {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!TOKEN.test(token)) return null;
  return db.prepare('SELECT id, line FROM devices WHERE token_hash = ? AND workspace_id = ? AND revoked_at IS NULL').bind(await sha256(token), WORKSPACE_ID).first<{ id: string; line: string }>();
}

/** Stores only known, bounded heartbeat fields; never touches the operational state. */
/** Blocco facoltativo dell'etichettatrice nel heartbeat: solo campi brevi in elenco, il resto si scarta. */
function cleanPrinter(value: unknown): PrinterStatus | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const str = (x: unknown, max: number) => typeof x === 'string' ? x.slice(0, max) : null;
  // Solo i valori del contratto 1.1: altro diventa null, così la pagina non mostra «inviata» per un esito sconosciuto.
  const oneOf = (x: unknown, values: string[]) => typeof x === 'string' && values.includes(x) ? x : null;
  const when = (x: unknown) => typeof x === 'string' && x.length <= 40 && Number.isFinite(Date.parse(x)) ? x : null;
  const job = v.lastJob && typeof v.lastJob === 'object' ? v.lastJob as Record<string, unknown> : null;
  return {
    mode: oneOf(v.mode, ['spenta', 'anteprima', 'automatica']), state: oneOf(v.state, ['pronta', 'da-verificare', 'non-raggiungibile', 'errore', 'in-verifica']), message: str(v.message, 200),
    templates: typeof v.templates === 'number' && Number.isSafeInteger(v.templates) && v.templates >= 0 ? v.templates : null,
    lastSentAt: when(v.lastSentAt),
    // Etichetta del ponte forse ferma nella coda di Windows (dal ponte 1.4.3): solo l'ora.
    queueSuspect: v.queueSuspect && typeof v.queueSuspect === 'object' ? { at: when((v.queueSuspect as Record<string, unknown>).at) } : null,
    // Etichetta forse stampata in ritardo (dal ponte 1.4.4), solo l'ora. Dal ponte 1.4.6 resta 30 minuti anche dopo un'etichetta
    // uscita; state e message lo dicono solo finché l'avviso è più nuovo dell'ultima etichetta uscita (il riquadro torna «Pronta»).
    lateWarning: v.lateWarning && typeof v.lateWarning === 'object' ? { at: when((v.lateWarning as Record<string, unknown>).at) } : null,
    lastJob: job ? { id: str(job.id, 100), at: when(job.at), result: oneOf(job.result, ['inviata', 'anteprima', 'errore', 'scaduta', 'incerta']), message: str(job.message, 200), lotText: str(job.lotText, 10), ident: str(job.ident, 30) } : null,
    // «Ultima etichetta» (G4): solo se il ponte lo manda; il ponte 1.4.6 non lo manda e la riga resta quella di prima.
    ...(has(v, 'halt') ? { halt: cleanHalt(v.halt) } : {}),
  };
}
/**
 * printer.halt (G4, docs/CONTRATTO-PONTE-SERVER.md): null, oppure un oggetto con campi brevi; stato e causa in elenco
 * chiuso (altro → null); at e pausedSince con la regola delle ore del contratto 1.2. Un valore non oggetto → null.
 */
function cleanHalt(x: unknown): LabelHalt | null {
  const v = record(x); if (!v) return null;
  const pick = <T extends string>(y: unknown, values: readonly T[]) => typeof y === 'string' && (values as readonly string[]).includes(y) ? y as T : null;
  return { stopId: text(v.stopId, 80), sessionId: text(v.sessionId, 80), state: pick(v.state, LABEL_HALT_STATES), cause: pick(v.cause, LABEL_HALT_CAUSES), at: when(v.at), pausedSince: when(v.pausedSince), message: text(v.message, 200) };
}
/**
 * Contratto 1.2 (docs/CONTRATTO-PONTE-SERVER.md, G1-2). Every new field is optional: an absent field is «not known»
 * and is not written. A value out of format becomes null, strings are cut, capabilities outside the list are dropped.
 * closePending is the exception: null means «no CHIUDI pending», so a value out of format is not written (not known).
 */
// labelStop (G4): il ponte può fermare e far ripartire la Zebra per «Ultima etichetta» (chiave printer.lastLabelStop accesa).
export const BRIDGE_CAPABILITIES = ['closePending', 'sensors', 'unattributed', 'total', 'anom', 'lastClose', 'clockSkew', 'bridgeStartedAt', 'labelStop'] as const;
const has = (o: Record<string, unknown> | null | undefined, key: string) => Boolean(o) && Object.prototype.hasOwnProperty.call(o, key);
const record = (x: unknown) => x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : null;
// Times of contratto 1.2: complete ISO 8601 with date, time and zone (what toISOString() gives), and a real date.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
function when(x: unknown) {
  if (typeof x !== 'string' || !ISO_TIME.test(x) || !Number.isFinite(Date.parse(x))) return null;
  const [y, m, d] = x.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d ? x : null; // 31/02 is not a day
}
const count = (x: unknown) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : null;
const flag = (x: unknown) => typeof x === 'boolean' ? x : null;
const text = (x: unknown, max: number) => typeof x === 'string' ? x.slice(0, max) : null;
function cleanCapabilities(x: unknown): string[] | null {
  if (!Array.isArray(x)) return null;
  const known: readonly string[] = BRIDGE_CAPABILITIES;
  return [...new Set(x.slice(0, 64).filter((c): c is string => typeof c === 'string' && known.includes(c)))].slice(0, 16);
}
/** null = no CHIUDI pending (known); an object = CHIUDI pending; anything else = not known, so not written. */
function closePendingField(x: unknown): { closePending?: LiveClosePending | null } {
  if (x === null) return { closePending: null };
  const v = record(x); if (!v) return {};
  const sensors = record(v.sensors);
  return { closePending: { requestValue: count(v.requestValue), since: when(v.since), sessionId: text(v.sessionId, 80), sensors: sensors ? { a: flag(sensors.a), b: flag(sensors.b) } : null } };
}
function cleanSensors(x: unknown): LiveSensors | null {
  const v = record(x); if (!v) return null;
  const one = (y: unknown) => { const s = record(y); return s ? { covered: flag(s.covered), since: when(s.since) } : null; };
  return { a: one(v.a), b: one(v.b) };
}
function cleanUnattributed(x: unknown): LiveUnattributed | null { const v = record(x); return v ? { count: count(v.count), firstAt: when(v.firstAt), lastAt: when(v.lastAt) } : null; }
function cleanAnom(x: unknown): LiveAnom | null { const v = record(x); return v ? { total: count(v.total), atFollow: count(v.atFollow) } : null; }
function cleanLastClose(x: unknown): LiveLastClose | null { const v = record(x); return v ? { sessionId: text(v.sessionId, 80), anomDelta: count(v.anomDelta), waitedMs: count(v.waitedMs) } : null; }
const skew = (x: unknown) => typeof x === 'number' && Number.isSafeInteger(x) && Math.abs(x) <= 86_400_000 ? x : null;

/** Only the fields of contratto 1.2 that the bridge actually sent (absent = not known): none with the bridge 1.4.6. */
function bridgeFields(body: Record<string, unknown>) {
  return {
    ...(has(body, 'capabilities') ? { capabilities: cleanCapabilities(body.capabilities) } : {}),
    ...(has(body, 'closePending') ? closePendingField(body.closePending) : {}),
    ...(has(body, 'unattributed') ? { unattributed: cleanUnattributed(body.unattributed) } : {}),
    ...(has(body, 'anom') ? { anom: cleanAnom(body.anom) } : {}),
    ...(has(body, 'lastClose') ? { lastClose: cleanLastClose(body.lastClose) } : {}),
    ...(has(body, 'clockSkewMs') ? { clockSkewMs: skew(body.clockSkewMs) } : {}),
    ...(has(body, 'bridgeStartedAt') ? { bridgeStartedAt: when(body.bridgeStartedAt) } : {}),
  };
}

export async function recordHeartbeat(db: D1Database, deviceId: string, body: Record<string, unknown>) {
  const plc = (body.plc && typeof body.plc === 'object' ? body.plc : {}) as Record<string, unknown>;
  const session = (body.session && typeof body.session === 'object' ? body.session : null) as Record<string, unknown> | null;
  const str = (v: unknown, max = 60) => typeof v === 'string' ? v.slice(0, max) : null;
  const int = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
  const status = {
    at: str(body.at, 40), bridgeVersion: str(body.bridgeVersion, 20), queueLength: int(body.queueLength),
    plc: { reachable: plc.reachable === true, lastReadAt: str(plc.lastReadAt, 40), ...(has(plc, 'sensors') ? { sensors: cleanSensors(plc.sensors) } : {}), ...(has(plc, 'total') ? { total: count(plc.total) } : {}) },
    session: session ? { id: str(session.id, 80), cartons: int(session.cartons) } : null,
    printer: cleanPrinter(body.printer),
    ...bridgeFields(body),
  };
  const now = new Date();
  const nowIso = now.toISOString();
  // Contratto 1.2: hookedAt and cartonsChangedAt come from the row saved before (one D1 read more, no migration).
  const previousRow = await db.prepare('SELECT payload FROM device_status WHERE device_id = ?').bind(deviceId).first<{ payload: string | null }>();
  let previous: Record<string, unknown> | null = null;
  try { previous = record(previousRow?.payload ? JSON.parse(previousRow.payload) : null); } catch { previous = null; }
  const before = previous ? record(previous.session) : null;
  const beforeId = before && typeof before.id === 'string' ? before.id : null;
  const beforeCartons = before ? count(before.cartons) : null;
  const id = status.session?.id ?? null, cartons = status.session?.cartons ?? null;
  const hookedAt = id === null ? null : (beforeId === id ? when(previous?.hookedAt) : null) ?? nowIso;
  const cartonsChangedAt = (previous && beforeId === id && beforeCartons === cartons ? when(previous.cartonsChangedAt) : null) ?? nowIso;
  const saved = { ...status, hookedAt, cartonsChangedAt };
  // At most one stored heartbeat every 5 s per device: a flood costs one cheap conditional write.
  const minPrevious = new Date(now.getTime() - 5_000).toISOString();
  const result = await db.prepare('INSERT INTO device_status (device_id, last_seen_at, payload) VALUES (?, ?, ?) ON CONFLICT (device_id) DO UPDATE SET last_seen_at = excluded.last_seen_at, payload = excluded.payload WHERE device_status.last_seen_at <= ?').bind(deviceId, nowIso, JSON.stringify(saved), minPrevious).run();
  return { ...saved, stored: result.meta.changes === 1 };
}

/** Lettura dal vivo per chi è dentro il gestionale (anche laboratorio): solo campi limitati dell'ultimo heartbeat,
 * nessun identificativo o nome del dispositivo. Il numero è un conteggio in corso, non un carico di magazzino. */
import type { LiveAnom, LiveBridgeFields, LiveClosePending, LiveLastClose, LivePrinter, LiveSensors, LiveUnattributed } from '../live.ts';
/** Stato dell'etichettatrice riferito dal ponte (dal ponte 1.4.0; assente con i ponti precedenti). */
export type PrinterStatus = LivePrinter;
export type LiveStatus = { lastSeenAt: string; at: string | null; plcReachable: boolean; sessionId: string | null; cartons: number | null; queueLength: number | null; bridgeVersion: string | null; printer: PrinterStatus | null } & LiveBridgeFields;
export async function liveStatus(db: D1Database): Promise<LiveStatus | null> {
  const row = await db.prepare('SELECT s.last_seen_at, s.payload FROM device_status s JOIN devices d ON d.id = s.device_id WHERE d.workspace_id = ? AND d.revoked_at IS NULL ORDER BY s.last_seen_at DESC LIMIT 1').bind(WORKSPACE_ID).first<{ last_seen_at: string; payload: string | null }>();
  if (!row) return null;
  let status: { at?: unknown; queueLength?: unknown; bridgeVersion?: unknown; printer?: PrinterStatus | null; plc?: { reachable?: unknown; sensors?: unknown; total?: unknown }; session?: { id?: unknown; cartons?: unknown } | null; hookedAt?: unknown; cartonsChangedAt?: unknown } & Record<string, unknown> = {};
  try { status = record(row.payload ? JSON.parse(row.payload) : null) ?? {}; } catch { status = {}; }
  const cartons = status.session?.cartons;
  const plc = record(status.plc);
  return {
    lastSeenAt: row.last_seen_at,
    at: typeof status.at === 'string' ? status.at : null,
    plcReachable: status.plc?.reachable === true,
    sessionId: typeof status.session?.id === 'string' ? status.session.id : null,
    cartons: typeof cartons === 'number' && Number.isSafeInteger(cartons) && cartons >= 0 ? cartons : null,
    queueLength: typeof status.queueLength === 'number' && Number.isSafeInteger(status.queueLength) && status.queueLength >= 0 ? status.queueLength : null,
    bridgeVersion: typeof status.bridgeVersion === 'string' ? status.bridgeVersion : null,
    printer: status.printer && typeof status.printer === 'object' ? status.printer : null,
    // Contratto 1.2: only what was saved (absent = not known); never the id or the name of the device.
    ...(has(status, 'hookedAt') ? { hookedAt: when(status.hookedAt) } : {}),
    ...(has(status, 'cartonsChangedAt') ? { cartonsChangedAt: when(status.cartonsChangedAt) } : {}),
    ...(has(plc, 'sensors') ? { sensors: cleanSensors(plc!.sensors) } : {}),
    ...(has(plc, 'total') ? { total: count(plc!.total) } : {}),
    ...bridgeFields(status),
  };
}
