/**
 * Cambia SOLO il blocco "printer" (etichettatrice) di bridge/ponte.local.json, senza toccare il resto.
 *
 *   node bridge/imposta-etichettatrice.mjs --modo spenta|anteprima|automatica [--cartella C:/Users/.../ZPL-etichette] [--coda "TERMICO DIRETTO"]
 *
 * - legge il file anche se salvato con il BOM;
 * - salva prima una copia (ponte.prima-AAAAMMGG-hhmmss.local.json, nella stessa cartella: resta solo sul PC);
 * - controlla il risultato con le stesse regole del ponte (loadPlantConfig) e scrive senza BOM;
 * - non stampa token, password o indirizzi: solo la modalità, la cartella e la coda.
 * Dopo: riavviare il ponte (vedi docs/ETICHETTE-ZEBRA.md, «Come si riavvia il ponte»).
 */
import { constants, copyFileSync, existsSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadPlantConfig, readJsonFile, validatePrinter } from './core/config.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/** Cartella scritta dal tecnico: senza virgolette, con le barre dritte, senza barra finale. */
export function normalizeDir(text) {
  const v = String(text).trim();
  if (/["']/.test(v)) throw new Error('la cartella non può contenere virgolette.');
  return v.replace(/\\/g, '/').replace(/\/+$/, '');
}

export function setPrinterBlock(file, { modo, cartella, coda }, stamp = new Date()) {
  const input = readJsonFile(file);
  if (input.mode !== 'impianto') throw new Error('ponte.local.json non è in modalità impianto: non lo modifico.');
  const before = input.printer ?? {};
  const dirText = cartella === undefined ? before.templatesDir : normalizeDir(cartella);
  const queueText = coda === undefined ? before.queue : String(coda).trim();
  if (/["']/.test(String(queueText ?? ''))) throw new Error('il nome della coda non può contenere virgolette.');
  if (modo !== 'spenta' && (!dirText || !existsSync(dirText))) throw new Error(`la cartella dei modelli ${dirText ?? '(non indicata)'} non esiste su questo PC.`);
  const block = modo === 'spenta'
    ? { mode: 'spenta', ...(before.templatesDir ? { templatesDir: before.templatesDir } : {}), ...(before.queue ? { queue: before.queue } : {}) }
    : { mode: modo, templatesDir: dirText, queue: queueText || null };
  // Anche la chiave di «Ultima etichetta» (G4, printer.lastLabelStop): la decide Teo, lo strumento non la tocca.
  for (const k of ['statusEveryMs', 'sendTimeoutMs', 'queueWaitMs', 'lastLabelStop']) if (before[k] !== undefined) block[k] = before[k];
  try { validatePrinter(block); } // stesso controllo del ponte: errore chiaro prima di scrivere
  // Il blocco printer sbagliato riguarda solo la stampa: il ponte parte lo stesso, quindi niente «non parte».
  catch (error) { throw new Error(String(error.message).replace(/\s*Il servizio in modalità impianto non parte\./, '')); }
  const next = { ...input, printer: block };
  const dir = dirname(file);
  const check = join(dir, 'ponte.verifica.local.json');
  writeFileSync(check, JSON.stringify(next, null, 2) + '\n', 'utf8');
  try {
    const { config } = loadPlantConfig(check);
    if (config.printer?.error) throw new Error(`blocco printer non valido: ${config.printer.error}`);
  } catch (error) { rmSync(check, { force: true }); throw error; }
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
  return { backup, block };
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const { values } = parseArgs({ options: { modo: { type: 'string' }, cartella: { type: 'string' }, coda: { type: 'string' } }, strict: true, allowPositionals: false });
    if (!['spenta', 'anteprima', 'automatica'].includes(values.modo)) throw new Error('Indicare --modo spenta, anteprima oppure automatica.');
    const file = join(here, 'ponte.local.json');
    const { backup } = setPrinterBlock(file, values);
    // Riletto dal file con le regole del ponte: un valore perso (per esempio la coda) si vede subito.
    const p = loadPlantConfig(file).config.printer;
    console.log(`Etichettatrice impostata (riletta dal file): modo ${p.mode}, cartella ${p.templatesDir ?? 'nessuna'}, coda ${p.queue ? `«${p.queue}»` : 'nessuna'}${p.lastLabelStop ? ', «Ultima etichetta» accesa (chiave conservata)' : ''}.`);
    if (p.mode !== 'spenta' && !p.queue) console.log('ATTENZIONE: nessuna coda di Windows. In anteprima va bene; per la prova di stampa e per «automatica» serve «TERMICO DIRETTO».');
    console.log(`Copia del file di prima: ${backup}`);
    console.log('Ora riavviare il ponte: in bridge\\data\\impianto\\log\\ponte.log deve comparire «Avvio servizio ponte … Etichettatrice: ' + p.mode + '» (ora UTC).');
  } catch (error) {
    console.error(`NON MODIFICATO: ${error.message}`);
    process.exitCode = 1;
  }
}
