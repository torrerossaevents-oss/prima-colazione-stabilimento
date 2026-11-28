/**
 * Prova dell'etichetta A LINEA FERMA (fase E4/E5, docs/ETICHETTE-ZEBRA.md). Compone un'etichetta da un modello,
 * la salva su file per controllarla e, solo se richiesto espressamente, la manda alla coda di Windows.
 *
 *   node bridge/prova-etichetta.mjs --modello NOME.zpl --lotto 261128 --scadenza 28/11/2027 --ident 63/1 [--invia]
 *
 * Usa printer.templatesDir e printer.queue di bridge/ponte.local.json. Non cambia impostazioni della Zebra:
 * parte solo il blocco dell'etichetta, ricontrollato (core/zpl.mjs), mai il blocco con ^JUS.
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeLabel } from './core/zpl.mjs';
import { powershellSender } from './core/printer.mjs';

const here = dirname(fileURLToPath(import.meta.url));
// Argomenti letti in modo rigoroso: un valore come «--invia» scritto nell'IDENT. non diventa un'opzione.
const { values: opts } = parseArgs({ options: { modello: { type: 'string' }, lotto: { type: 'string' }, scadenza: { type: 'string' }, ident: { type: 'string' }, cartella: { type: 'string' }, invia: { type: 'boolean' } }, strict: true, allowPositionals: false });
const arg = name => opts[name];
try {
  const local = JSON.parse(readFileSync(join(here, 'ponte.local.json'), 'utf8'));
  const printer = local.printer ?? {};
  const templatesDir = printer.templatesDir ?? arg('cartella');
  if (!templatesDir) throw new Error('Manca printer.templatesDir in ponte.local.json.');
  const modello = arg('modello');
  if (!modello || /[\\/]/.test(modello)) throw new Error('Indicare --modello con il solo nome del file .zpl.');
  const zpl = composeLabel(readFileSync(join(templatesDir, modello), 'utf8'), { lotText: arg('lotto'), expiryText: arg('scadenza'), ident: arg('ident') });
  const dir = resolve(here, 'data', 'impianto', 'etichette');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `prova-${new Date().toISOString().replace(/[:.]/g, '-')}.zpl`);
  writeFileSync(file, zpl, 'utf8');
  console.log(`Etichetta composta e controllata: ${file}`);
  if (!opts.invia) { console.log('Non inviata (manca --invia).'); process.exit(0); }
  // Solo a linea ferma: se il ponte sta seguendo una lavorazione, la prova non parte (finirebbe sui cartoni veri).
  const statusFile = resolve(here, 'data', 'impianto', 'stato.json');
  if (existsSync(statusFile)) {
    const st = JSON.parse(readFileSync(statusFile, 'utf8'));
    const fresh = Date.now() - Date.parse(st.aggiornato ?? '') < 120_000;
    if (fresh && st.lavorazione) throw new Error(`il ponte sta seguendo la lavorazione ${st.lavorazione.id}: chiuderla e fermare la linea prima della prova.`);
  }
  if (!printer.queue) throw new Error('Manca printer.queue in ponte.local.json.');
  const waitMs = printer.queueWaitMs ?? 15_000;
  const r = await powershellSender({ action: 'Invia', queue: printer.queue, file, waitMs, timeoutMs: 30_000 + waitMs });
  console.log(r.ok ? `Inviata alla coda «${printer.queue}»: ${r.message}` : `NON inviata: ${r.message}`);
  process.exit(r.ok ? 0 : 1);
} catch (error) {
  console.error(`Prova non riuscita: ${error.message}`);
  process.exit(1);
}
