/**
 * Cambia SOLO intervals.syncMs e intervals.heartbeatMs di bridge/ponte.local.json, senza toccare il resto.
 *
 *   node bridge/imposta-intervalli.mjs [--heartbeat-ms 2000] [--sync-ms 10000]   (senza valori: mostra quelli di adesso)
 *
 * - stampa solo i due valori, prima e dopo: mai token, password, indirizzi o altri campi;
 * - legge il file anche se salvato con il BOM;
 * - salva prima una copia (ponte.prima-AAAAMMGG-hhmmss.local.json, nella stessa cartella: resta solo sul PC);
 * - controlla il risultato con le stesse regole del ponte (loadPlantConfig) e scrive senza BOM;
 * - heartbeatMs sotto 5000 solo se il gestionale salva già un segnale cambiato dopo 1 s (A2, 17/12/2026): lo chiede al
 *   gestionale con una lettura della lavorazione attiva (heartbeatGapMs). Se il gestionale non risponde o non lo dice, il
 *   file non cambia: con il gestionale di prima un segnale ogni meno di 5 s non verrebbe salvato.
 * Dopo: riavviare il ponte (docs/ETICHETTE-ZEBRA.md, «Come si cambia e si riavvia il ponte»): il ponte legge gli intervalli solo all'avvio.
 * Non cambia il conteggio, la stampa delle etichette o la chiusura: solo ogni quanto il ponte manda il segnale di stato
 * (heartbeat) e ogni quanto chiede al gestionale la lavorazione attiva (sync).
 */
import { constants, copyFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadPlantConfig, readJsonFile } from './core/config.mjs';
import { PATH, requestJson } from './core/transmitter.mjs';

const here = dirname(fileURLToPath(import.meta.url));
/** Sotto questo valore il heartbeat serve solo con il gestionale che salva un segnale cambiato dopo 1 s (A2). */
export const HEARTBEAT_FAST_MS = 5_000;

/** Numero intero scritto dal tecnico (solo cifre), oppure errore chiaro. */
export function parseMs(text, name) {
  if (text === undefined) return undefined;
  const v = String(text).trim();
  if (!/^\d{1,7}$/.test(v)) throw new Error(`${name}: scrivere solo un numero di millisecondi, per esempio 2000.`);
  return Number(v);
}

/** I due valori come li usa il ponte (con i predefiniti se mancano nel file). */
export function currentIntervals(file) {
  const { intervals } = loadPlantConfig(file).config;
  return { syncMs: intervals.syncMs, heartbeatMs: intervals.heartbeatMs };
}

/**
 * Chiede al gestionale se salva un segnale cambiato dopo 1 s (heartbeatGapMs.changed ≤ 1000 nella lettura della
 * lavorazione attiva). Solo lettura: il gestionale non cambia niente. Restituisce { ok, reason }; mai indirizzi o token.
 */
export async function serverHasFastHeartbeat(file, { fetchImpl = globalThis.fetch } = {}) {
  let plant;
  try { plant = loadPlantConfig(file); } catch (error) { return { ok: false, reason: `configurazione non leggibile (${error.message})` }; }
  try {
    const { status, json } = await requestJson({ fetchImpl, url: plant.config.server.baseUrl.replace(/\/$/, '') + PATH, method: 'GET', token: plant.token, access: plant.access, timeoutMs: plant.config.server.timeoutMs });
    if (status !== 200 || !json || typeof json !== 'object') return { ok: false, reason: `il gestionale ha risposto con HTTP ${status}` };
    const changed = json.heartbeatGapMs?.changed;
    if (typeof changed !== 'number' || !Number.isFinite(changed)) return { ok: false, reason: 'il gestionale non ha ancora il salvataggio veloce dei segnali (A2)' };
    if (changed > 1_000) return { ok: false, reason: `il gestionale salva un segnale cambiato solo dopo ${changed} ms` };
    return { ok: true, reason: null };
  } catch (error) {
    return { ok: false, reason: error.kind === 'timeout' ? 'il gestionale non ha risposto in tempo' : 'il gestionale non è raggiungibile da questo PC' };
  }
}

/**
 * Scrive i due valori (quelli non indicati restano). Controlla prima con le regole del ponte, salva una copia del file di
 * prima e sostituisce il file solo alla fine. serverOk: esito di serverHasFastHeartbeat, obbligatorio sotto 5000.
 */
export function setIntervals(file, { heartbeatMs, syncMs }, { serverOk = null, stamp = new Date() } = {}) {
  if (heartbeatMs === undefined && syncMs === undefined) throw new Error('indicare --heartbeat-ms, --sync-ms o tutti e due.');
  const input = readJsonFile(file);
  if (input.mode !== 'impianto') throw new Error('ponte.local.json non è in modalità impianto: non lo modifico.');
  const before = currentIntervals(file);
  if (heartbeatMs !== undefined && heartbeatMs < HEARTBEAT_FAST_MS && !serverOk?.ok) {
    throw new Error(`heartbeatMs ${heartbeatMs} è sotto ${HEARTBEAT_FAST_MS}: ${serverOk?.reason ?? 'il gestionale non è stato controllato'}. Usa ${HEARTBEAT_FAST_MS} o più, oppure riprova quando il gestionale è aggiornato.`);
  }
  const old = input.intervals && typeof input.intervals === 'object' && !Array.isArray(input.intervals) ? input.intervals : {};
  const intervals = { ...old, ...(syncMs !== undefined ? { syncMs } : {}), ...(heartbeatMs !== undefined ? { heartbeatMs } : {}) };
  const next = { ...input, intervals };
  const dir = dirname(file);
  const check = join(dir, 'ponte.verifica.local.json');
  writeFileSync(check, JSON.stringify(next, null, 2) + '\n', 'utf8');
  let after;
  try {
    // Stesse regole del ponte (syncMs 1000…600000, heartbeatMs 1000…85000): un valore fuori dà l'errore del ponte.
    const { intervals: checked } = loadPlantConfig(check).config;
    after = { syncMs: checked.syncMs, heartbeatMs: checked.heartbeatMs };
  } catch (error) { rmSync(check, { force: true }); throw new Error(String(error.message).replace(/\s*Il servizio in modalità impianto non parte\./, '')); }
  const pad = n => String(n).padStart(2, '0');
  const base = `ponte.prima-${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())}`;
  // Mai sovrascrivere una copia: due modifiche nello stesso secondo danno -2, -3…
  let backup;
  for (let n = 1; ; n++) {
    backup = join(dir, `${base}${n > 1 ? `-${n}` : ''}.local.json`);
    try { copyFileSync(file, backup, constants.COPYFILE_EXCL); break; }
    catch (error) { if (error.code !== 'EEXIST' || n > 50) { rmSync(check, { force: true }); throw error; } }
  }
  try { renameSync(check, file); } catch (error) { rmSync(check, { force: true }); throw error; }
  return { before, after, backup };
}

const line = v => `heartbeatMs ${v.heartbeatMs}, syncMs ${v.syncMs}`;

/** Il comando: argomenti come da riga di comando; scrive con log/error. Restituisce il codice di uscita. */
export async function run(file, argv, { fetchImpl = globalThis.fetch, log = console.log, error = console.error, stamp } = {}) {
  try {
    const { values } = parseArgs({ args: argv, options: { 'heartbeat-ms': { type: 'string' }, 'sync-ms': { type: 'string' } }, strict: true, allowPositionals: false });
    const heartbeatMs = parseMs(values['heartbeat-ms'], 'heartbeatMs');
    const syncMs = parseMs(values['sync-ms'], 'syncMs');
    if (heartbeatMs === undefined && syncMs === undefined) { log(`Intervalli di adesso: ${line(currentIntervals(file))}.`); return 0; }
    const serverOk = heartbeatMs !== undefined && heartbeatMs < HEARTBEAT_FAST_MS ? await serverHasFastHeartbeat(file, { fetchImpl }) : null;
    const { before, backup } = setIntervals(file, { heartbeatMs, syncMs }, { serverOk, ...(stamp ? { stamp } : {}) });
    log(`Prima: ${line(before)}.`);
    log(`Dopo (riletto dal file): ${line(currentIntervals(file))}.`);
    log(`Copia del file di prima: ${backup}`);
    log('Ora riavviare il ponte (docs\\ETICHETTE-ZEBRA.md, «Come si cambia e si riavvia il ponte»): legge gli intervalli solo all\'avvio.');
    return 0;
  } catch (e) {
    error(`NON MODIFICATO: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await run(join(here, 'ponte.local.json'), process.argv.slice(2));
}
