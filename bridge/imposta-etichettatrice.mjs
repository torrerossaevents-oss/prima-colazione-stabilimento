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
import { copyFileSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadPlantConfig, validatePrinter } from './core/config.mjs';

const here = dirname(fileURLToPath(import.meta.url));

export function setPrinterBlock(file, { modo, cartella, coda }, stamp = new Date()) {
  const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const input = JSON.parse(raw);
  if (input.mode !== 'impianto') throw new Error('ponte.local.json non è in modalità impianto: non lo modifico.');
  const before = input.printer ?? {};
  const block = modo === 'spenta'
    ? { mode: 'spenta', ...(before.templatesDir ? { templatesDir: before.templatesDir } : {}), ...(before.queue ? { queue: before.queue } : {}) }
    : { mode: modo, templatesDir: String(cartella ?? before.templatesDir ?? '').replace(/\\/g, '/'), queue: coda ?? before.queue ?? null };
  for (const k of ['statusEveryMs', 'sendTimeoutMs', 'queueWaitMs']) if (before[k] !== undefined) block[k] = before[k];
  validatePrinter(block); // stesso controllo del ponte: errore chiaro prima di scrivere
  const next = { ...input, printer: block };
  const dir = dirname(file);
  const check = join(dir, 'ponte.verifica.local.json');
  writeFileSync(check, JSON.stringify(next, null, 2) + '\n', 'utf8');
  try {
    const { config } = loadPlantConfig(check);
    if (config.printer?.error) throw new Error(`blocco printer non valido: ${config.printer.error}`);
  } catch (error) { rmSync(check, { force: true }); throw error; }
  const pad = n => String(n).padStart(2, '0');
  const backup = join(dir, `ponte.prima-${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())}.local.json`);
  copyFileSync(file, backup);
  renameSync(check, file);
  return { backup, block };
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const { values } = parseArgs({ options: { modo: { type: 'string' }, cartella: { type: 'string' }, coda: { type: 'string' } }, strict: true, allowPositionals: false });
    if (!['spenta', 'anteprima', 'automatica'].includes(values.modo)) throw new Error('Indicare --modo spenta, anteprima oppure automatica.');
    const { backup, block } = setPrinterBlock(join(here, 'ponte.local.json'), values);
    console.log(`Etichettatrice impostata: modo ${block.mode}${block.templatesDir ? `, cartella ${block.templatesDir}` : ''}${block.queue ? `, coda «${block.queue}»` : ''}.`);
    console.log(`Copia del file di prima: ${backup}`);
    console.log('Ora riavviare il ponte: nel log deve comparire «Avvio servizio ponte … Etichettatrice: ' + block.mode + '».');
  } catch (error) {
    console.error(`NON MODIFICATO: ${error.message}`);
    process.exitCode = 1;
  }
}
