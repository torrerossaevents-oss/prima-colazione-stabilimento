/**
 * Prova dell'etichetta A LINEA FERMA (fase E4/E5, docs/ETICHETTE-ZEBRA.md). Compone un'etichetta da un modello,
 * la salva su file per controllarla e, solo se richiesto espressamente, la manda alla coda di Windows.
 *
 *   node bridge/prova-etichetta.mjs --modello NOME.zpl --lotto 261128 --scadenza 28/11/2027 --ident 63/1 [--invia]
 *
 * Usa printer.templatesDir e printer.queue di bridge/ponte.local.json. Non cambia impostazioni della Zebra:
 * parte solo il blocco dell'etichetta, ricontrollato (core/zpl.mjs), mai il blocco con ^JUS.
 * I controlli (ponte acceso, nessuna lavorazione seguita, coda indicata) si fanno PRIMA della domanda S/N.
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeLabel } from './core/zpl.mjs';
import { powershellSender, QUEUE_SUSPECT, sendTimeout } from './core/printer.mjs';
import { readJsonFile, validatePrinter } from './core/config.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Solo a linea ferma: se il ponte sta seguendo una lavorazione, la prova non parte (finirebbe sui cartoni veri).
 * Senza uno stato recente del ponte non si sa se c'è una lavorazione: la prova non parte (il ponte va tenuto acceso, anche in anteprima).
 * Dal ponte 1.4.4 non parte nemmeno con una lavorazione del ponte (con le fotocellule) attiva sul gestionale che il ponte non
 * segue (per esempio con il LOGO! giù: l'etichetta della lavorazione parte lo stesso), né in automatica con il LOGO! o il
 * gestionale non raggiungibili. Dal ponte 1.4.5, in tutti i modi, non parte se il ponte non ha una lettura valida del gestionale
 * (rete, token rifiutato, token di un'altra linea, mai letto): non si sa se c'è una lavorazione attiva.
 * Le lavorazioni manuali il ponte non le vede: si controllano nel gestionale, in Produzione, prima di rispondere S.
 */
export function checkBridgeIdle(statusFile, now = Date.now()) {
  if (!existsSync(statusFile)) throw new Error('stato del ponte non trovato: avviare il ponte (anche in anteprima) e riprovare.');
  const st = readJsonFile(statusFile);
  if (!(now - Date.parse(st.aggiornato ?? '') < 120_000)) throw new Error('il ponte non aggiorna il suo stato da più di 2 minuti: avviarlo e riprovare.');
  if (st.lavorazione) throw new Error(`il ponte sta seguendo la lavorazione ${st.lavorazione.id}: chiuderla e fermare la linea prima della prova.`);
  // Token rifiutato (dal ponte 1.4.6 detto per primo): la lavorazione dell'ultima lettura non vale, qualunque sia.
  if (st.gestionale?.tokenRifiutato === true) throw new Error('il gestionale rifiuta il token del ponte (401): l’ultima lettura delle lavorazioni non vale. Controllare il token in Configurazione, riavviare il ponte e riprovare.');
  const remote = st.gestionale?.lavorazioneAttiva;
  if (remote) throw new Error(`sul gestionale è attiva la lavorazione ${remote.id ?? '(senza codice)'}: chiuderla e fermare la linea prima della prova.`);
  if (st.etichettatrice?.modalita === 'automatica') {
    // In automatica il ponte manda da solo l'etichetta di una lavorazione nuova: senza LOGO! o gestionale non si sa se ce n'è una.
    if (st.plc?.raggiungibile !== true) throw new Error('il ponte è in automatica e il LOGO! non risulta raggiungibile: non si sa se c’è una lavorazione in corso. Controllare il LOGO! e riprovare.');
    if (st.gestionale?.raggiungibile !== true) throw new Error('il ponte è in automatica e il gestionale non risulta raggiungibile: non si sa se c’è una lavorazione attiva. Controllare la rete e riprovare.');
  }
  if (st.etichettatrice?.etichettaFermaInCoda) throw new Error('il ponte segnala un’etichetta forse ferma nella coda di Windows: toglierla prima della prova.');
  // In tutti i modi (dal ponte 1.4.5): senza una lettura valida del gestionale non si sa se c'è una lavorazione attiva.
  const g = st.gestionale;
  if (!g || g.tokenRifiutato === true || g.raggiungibile !== true || !('lavorazioneAttiva' in g)) throw new Error('il ponte non riesce a leggere il gestionale (rete, token o linea): non si sa se c’è una lavorazione attiva. Controllare e riprovare.');
  return st;
}

/** Testo per il tecnico, uno per esito (E5): stampata, tolta, forse ancora in coda, incerta, rifiutata. */
export function outcomeText(r, queue) {
  if (r.ok && /^INVIATA\b/.test(r.message ?? '')) return `INVIATA E USCITA DALLA CODA «${queue}»: ${r.message}. Controllare l'etichetta stampata.`;
  if (r.ok) return `ESITO INCERTO, NON RIPETERE SUBITO: risposta non riconosciuta (${r.message}). Controllare la Zebra e la coda di Windows prima di un'altra prova.`;
  if (QUEUE_SUSPECT.test(r.message)) return `ATTENZIONE, ETICHETTA FORSE ANCORA IN CODA: ${r.message} Toglierla dalla coda di Windows prima di accendere la Zebra.`;
  if (/ESITO INCERTO/.test(r.message)) return `ESITO INCERTO, NON RIPETERE SUBITO: ${r.message}`;
  if (/NON RAGGIUNGIBILE/.test(r.message)) return `NON STAMPATA, TOLTA DALLA CODA: ${r.message}`;
  if (/^RIFIUTATA:/.test(r.message)) return `NON INVIATA (rifiutata prima dell'invio, niente è partito): ${r.message}`;
  // Un errore dopo la creazione del lavoro (scrittura a metà, byte mancanti): può essere uscita un'etichetta, anche rovinata.
  return `ESITO INCERTO, NON RIPETERE SUBITO: ${r.message} Controllare la Zebra e la coda di Windows prima di un'altra prova.`;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  // Argomenti letti in modo rigoroso: un valore come «--invia» scritto nell'IDENT. non diventa un'opzione.
  const { values: opts } = parseArgs({ options: { modello: { type: 'string' }, lotto: { type: 'string' }, scadenza: { type: 'string' }, ident: { type: 'string' }, cartella: { type: 'string' }, invia: { type: 'boolean' } }, strict: true, allowPositionals: false });
  const arg = name => opts[name];
  try {
    const local = readJsonFile(join(here, 'ponte.local.json'), `Configurazione assente: ${join(here, 'ponte.local.json')}.`);
    // Stesse regole e stessi tempi del ponte (validatePrinter); la prova si fa anche con la stampa del ponte spenta.
    const raw = local.printer ?? {};
    let printer;
    try { printer = validatePrinter({ ...raw, mode: raw.mode === 'automatica' ? 'automatica' : 'anteprima', templatesDir: raw.templatesDir ?? arg('cartella') }); }
    // Il blocco printer sbagliato riguarda solo la stampa: il ponte e il conteggio funzionano lo stesso.
    catch (error) { throw new Error(`blocco printer di ponte.local.json da correggere (con IMPOSTA-ETICHETTATRICE.cmd o --cartella): ${String(error.message).replace(/\s*Il servizio in modalità impianto non parte\./, '')}`); }
    // Controlli prima di comporre e prima della domanda S/N.
    checkBridgeIdle(resolve(here, 'data', 'impianto', 'stato.json'));
    if (!printer.queue) throw new Error('Manca printer.queue in ponte.local.json (IMPOSTA-ETICHETTATRICE.cmd con la coda TERMICO DIRETTO).');
    const modello = arg('modello');
    if (!modello || /[\\/]/.test(modello)) throw new Error('Indicare --modello con il solo nome del file .zpl.');
    const zpl = composeLabel(readFileSync(join(printer.templatesDir, modello), 'utf8'), { lotText: arg('lotto'), expiryText: arg('scadenza'), ident: arg('ident') });
    const dir = resolve(here, 'data', 'impianto', 'etichette');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `prova-${new Date().toISOString().replace(/[:.]/g, '-')}.zpl`);
    writeFileSync(file, zpl, 'utf8');
    console.log(`Etichetta composta e controllata: ${file}`);
    if (!opts.invia) {
      console.log(`Prima di rispondere S: linea ferma; nel gestionale nessuna lavorazione aperta, anche manuale; finestra della coda «${printer.queue}» aperta; Zebra accesa o spenta secondo il passo della prova.`);
      process.exit(0);
    }
    const r = await powershellSender({ action: 'Invia', queue: printer.queue, file, waitMs: printer.queueWaitMs, timeoutMs: sendTimeout(printer) });
    console.log(outcomeText(r, printer.queue));
    process.exit(r.ok && /^INVIATA\b/.test(r.message ?? '') ? 0 : 1);
  } catch (error) {
    console.error(`Prova non riuscita (prova non fatta): ${error.message}`);
    process.exit(1);
  }
}
