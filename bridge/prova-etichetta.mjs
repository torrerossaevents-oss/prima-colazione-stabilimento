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
import { powershellSender, QUEUE_SUSPECT, sendTimeout } from './core/printer.mjs';
import { validatePrinter } from './core/config.mjs';

const here = dirname(fileURLToPath(import.meta.url));
// Argomenti letti in modo rigoroso: un valore come «--invia» scritto nell'IDENT. non diventa un'opzione.
const { values: opts } = parseArgs({ options: { modello: { type: 'string' }, lotto: { type: 'string' }, scadenza: { type: 'string' }, ident: { type: 'string' }, cartella: { type: 'string' }, invia: { type: 'boolean' } }, strict: true, allowPositionals: false });
const arg = name => opts[name];
try {
  const local = JSON.parse(readFileSync(join(here, 'ponte.local.json'), 'utf8').replace(/^\uFEFF/, ''));
  // Stesse regole e stessi tempi del ponte (validatePrinter); la prova si fa anche con la stampa del ponte spenta.
  const raw = local.printer ?? {};
  let printer;
  try { printer = validatePrinter({ ...raw, mode: raw.mode === 'automatica' ? 'automatica' : 'anteprima', templatesDir: raw.templatesDir ?? arg('cartella') }); }
  // Il blocco printer sbagliato riguarda solo la stampa: il ponte e il conteggio funzionano lo stesso.
  catch (error) { throw new Error(`blocco printer di ponte.local.json da correggere (con IMPOSTA-ETICHETTATRICE.cmd o --cartella): ${String(error.message).replace(/\s*Il servizio in modalità impianto non parte\./, '')}`); }
  const templatesDir = printer.templatesDir;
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
  // Senza uno stato recente del ponte non si sa se c'è una lavorazione: la prova non parte (il ponte va tenuto acceso, anche in anteprima).
  const statusFile = resolve(here, 'data', 'impianto', 'stato.json');
  if (!existsSync(statusFile)) throw new Error('stato del ponte non trovato: avviare il ponte (anche in anteprima) e riprovare.');
  const st = JSON.parse(readFileSync(statusFile, 'utf8').replace(/^\uFEFF/, ''));
  if (!(Date.now() - Date.parse(st.aggiornato ?? '') < 120_000)) throw new Error('il ponte non aggiorna il suo stato da più di 2 minuti: avviarlo e riprovare.');
  if (st.lavorazione) throw new Error(`il ponte sta seguendo la lavorazione ${st.lavorazione.id}: chiuderla e fermare la linea prima della prova.`);
  console.log('Controllare anche nel gestionale (Produzione) che non ci siano lavorazioni manuali aperte sulla linea.');
  if (!printer.queue) throw new Error('Manca printer.queue in ponte.local.json.');
  const r = await powershellSender({ action: 'Invia', queue: printer.queue, file, waitMs: printer.queueWaitMs, timeoutMs: sendTimeout(printer) });
  // Esiti distinti per la prova finale (E5): stampata, tolta, forse ancora in coda, incerta, rifiutata.
  if (r.ok) console.log(`INVIATA E USCITA DALLA CODA «${printer.queue}»: ${r.message}. Controllare l'etichetta stampata.`);
  else if (QUEUE_SUSPECT.test(r.message)) console.log(`ATTENZIONE, ETICHETTA FORSE ANCORA IN CODA: ${r.message} Toglierla dalla coda di Windows prima di accendere la Zebra.`);
  else if (/ESITO INCERTO/.test(r.message)) console.log(`ESITO INCERTO: ${r.message}`);
  else if (/NON RAGGIUNGIBILE/.test(r.message)) console.log(`NON STAMPATA, TOLTA DALLA CODA: ${r.message}`);
  else if (/^RIFIUTATA:/.test(r.message)) console.log(`NON INVIATA (rifiutata prima dell'invio, niente è partito): ${r.message}`);
  // Un errore dopo la creazione del lavoro (scrittura a metà, byte mancanti): può essere uscita un'etichetta, anche rovinata.
  else console.log(`ESITO INCERTO, NON RIPETERE SUBITO: ${r.message} Controllare la Zebra e la coda di Windows prima di un'altra prova.`);
  process.exit(r.ok ? 0 : 1);
} catch (error) {
  console.error(`Prova non riuscita: ${error.message}`);
  process.exit(1);
}
