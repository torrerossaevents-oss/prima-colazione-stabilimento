/**
 * Prova dell'etichetta A LINEA FERMA (fase E4/E5, docs/ETICHETTE-ZEBRA.md). Compone un'etichetta da un modello,
 * la salva su file per controllarla e, solo se richiesto espressamente, la manda alla coda di Windows.
 *
 *   node bridge/prova-etichetta.mjs --modello NOME.zpl --lotto 261128 --scadenza 28/11/2027 --ident 63/1 [--invia]
 *
 * Usa printer.templatesDir e printer.queue di bridge/ponte.local.json. Non cambia impostazioni della Zebra:
 * parte solo il blocco dell'etichetta, ricontrollato (core/zpl.mjs), mai il blocco con ^JUS.
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeLabel } from './core/zpl.mjs';
import { powershellSender } from './core/printer.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const arg = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : undefined; };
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
  if (!process.argv.includes('--invia')) { console.log('Non inviata (manca --invia).'); process.exit(0); }
  if (!printer.queue) throw new Error('Manca printer.queue in ponte.local.json.');
  const r = await powershellSender({ action: 'Invia', queue: printer.queue, file, timeoutMs: 30_000 });
  console.log(r.ok ? `Inviata alla coda «${printer.queue}»: ${r.message}` : `NON inviata: ${r.message}`);
  process.exit(r.ok ? 0 : 1);
} catch (error) {
  console.error(`Prova non riuscita: ${error.message}`);
  process.exit(1);
}
