/**
 * Etichettatrice (decisioni di Teo del 28/11/2026, docs/ETICHETTE-ZEBRA.md).
 * Modulo separato dal conteggio: il ciclo del ponte chiama solo offer(), che è sincrona e veloce;
 * lettura dei modelli, composizione e invio avvengono qui, in una coda propria che il ciclo non aspetta mai.
 * Un problema della stampante non ferma né rallenta il conteggio.
 *
 * Regole:
 * - si stampa solo un invio (job) mandato dal gestionale, una volta sola per id, mai dopo notAfter;
 * - l'id si segna come fatto PRIMA dell'invio: un esito incerto non si ritenta da solo (meglio un'etichetta in meno
 *   che una doppia); la ristampa è un nuovo invio dal gestionale (per esempio un nuovo IDENT.);
 * - il modello deve avere l'impronta SHA-256 registrata nel catalogo: se è cambiato, non si stampa;
 * - si invia solo il blocco dell'etichetta composto e ricontrollato (core/zpl.mjs), mai il blocco con ^JUS.
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeLabel } from './zpl.mjs';

const DONE_KEPT = 200;
const SAFE_ZPL = /^[^\\/:*?"<>|]{1,155}\.zpl$/i;
const PS1 = fileURLToPath(new URL('../stampa-raw.ps1', import.meta.url));

/** Invio con PowerShell e winspool.drv (stessa strada di ZebraDesigner). Asincrono, con tempo massimo. */
export function powershellSender({ action, queue, file, timeoutMs }) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS1, '-Azione', action, '-Coda', queue, ...(file ? ['-File', file] : [])];
  return new Promise(resolve => {
    execFile('powershell.exe', args, { timeout: timeoutMs, windowsHide: true, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
      const message = String(stdout || stderr || error?.message || '').trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '';
      if (error) resolve({ ok: false, message: error.killed ? `Nessuna risposta entro ${Math.round(timeoutMs / 1000)} s.` : message || 'Errore della stampante.' });
      else resolve({ ok: true, message });
    });
  });
}

export class LabelPrinter {
  constructor({ config, dataDir, store, log, now = Date.now, sender = powershellSender }) {
    this.config = config;
    this.dir = join(dataDir, 'etichette');
    this.store = store;
    this.log = log;
    this.now = now;
    this.sender = sender;
    this.done = new Set(store.getState('labelJobsDone') ?? []);
    this.queue = [];
    this.busy = false;
    this.state = config.mode === 'spenta' ? null : 'in-verifica';
    this.message = null;
    this.templates = null;
    this.lastJob = store.getState('labelLastJob') ?? null;
    this.lastStatusAt = -Infinity;
    this.idle = Promise.resolve();
  }

  /** Blocco "printer" per il heartbeat (contratto 1.1). */
  status() {
    return { mode: this.config.mode, state: this.state, message: this.message, templates: this.templates, lastJob: this.lastJob };
  }

  /** Chiamata dal ciclo con la lavorazione attiva del gestionale. Sincrona: non legge file e non stampa. */
  offer(session) {
    try {
      if (this.config.mode === 'spenta') return;
      this.#maybeCheck();
      const label = session?.label; const job = label?.job;
      if (!job || typeof job.id !== 'string' || this.done.has(job.id) || this.queue.some(q => q.job.id === job.id)) return;
      if (!(Date.parse(job.notAfter) > this.now())) {
        this.#markDone(job.id);
        this.#record(job, label, 'scaduta', 'Invio arrivato troppo tardi: non stampato (stampare da ZebraDesigner se serve).');
        this.log('AVVISO', `Etichetta ${job.id} non stampata: richiesta scaduta alle ${job.notAfter}.`);
        return;
      }
      this.queue.push({ job, label, productCode: session.productCode });
      this.#kick();
    } catch (error) { this.log('ERRORE', `Etichettatrice: ${error.message}`); }
  }

  #kick() {
    if (this.busy) return;
    this.busy = true;
    this.idle = (async () => {
      try { while (this.queue.length) await this.#print(this.queue.shift()); }
      catch (error) { this.log('ERRORE', `Etichettatrice: ${error.message}`); }
      finally { this.busy = false; }
    })();
  }

  async #print({ job, label }) {
    // Segnato prima di tutto: niente doppioni anche se il PC si spegne a metà.
    this.#markDone(job.id);
    try {
      if (!label.zplFile || !SAFE_ZPL.test(label.zplFile) || basename(label.zplFile) !== label.zplFile) throw new Error('nome del modello non valido');
      const bytes = await readFile(join(this.config.templatesDir, label.zplFile));
      const sha = createHash('sha256').update(bytes).digest('hex');
      if (sha !== label.zplSha256) throw new Error('il modello sul PC è diverso da quello del catalogo: rifare il catalogo');
      const zpl = composeLabel(bytes.toString('utf8'), { lotText: label.lotText, expiryText: label.expiryText, ident: job.ident });
      await mkdir(this.dir, { recursive: true });
      const file = join(this.dir, `${job.id.replace(/[^A-Za-z0-9_-]/g, '_')}.zpl`);
      await writeFile(file, zpl, 'utf8');
      if (this.config.mode !== 'automatica') {
        this.#record(job, label, 'anteprima', 'Composta, non inviata (modalità anteprima).');
        this.log('INFO', `Etichetta ${job.id} composta in anteprima (lotto ${label.lotText}, IDENT. ${job.ident}): ${file}`);
        return;
      }
      const result = await this.sender({ action: 'Invia', queue: this.config.queue, file, timeoutMs: this.config.sendTimeoutMs });
      if (!result.ok) throw new Error(result.message);
      this.state = 'pronta'; this.message = null;
      this.#record(job, label, 'inviata', result.message || null);
      this.log('INFO', `Etichetta ${job.id} inviata alla coda «${this.config.queue}» (lotto ${label.lotText}, scadenza ${label.expiryText}, IDENT. ${job.ident}).`);
    } catch (error) {
      this.#record(job, label, 'errore', String(error.message).slice(0, 200));
      this.log('ALLARME', `Etichetta ${job.id} NON stampata: ${error.message}. Il conteggio continua; stampare da ZebraDesigner.`);
    }
  }

  /** Stato della stampante e numero dei modelli, al massimo ogni statusEveryMs; mai in attesa nel ciclo. */
  #maybeCheck() {
    const now = this.now();
    if (now - this.lastStatusAt < this.config.statusEveryMs) return;
    this.lastStatusAt = now;
    void (async () => {
      try {
        this.templates = (await readdir(this.config.templatesDir)).filter(f => f.toLowerCase().endsWith('.zpl')).length;
        if (this.config.mode !== 'automatica') { this.state = 'pronta'; this.message = null; return; }
        const r = await this.sender({ action: 'Stato', queue: this.config.queue, timeoutMs: this.config.sendTimeoutMs });
        this.state = r.ok && /normal|idle|0$/i.test(r.message) ? 'pronta' : r.ok ? 'errore' : 'non-raggiungibile';
        this.message = this.state === 'pronta' ? null : (r.message || 'Stampante non disponibile.').slice(0, 200);
      } catch (error) { this.state = 'errore'; this.message = `Cartella dei modelli non leggibile: ${error.code ?? error.message}`.slice(0, 200); }
    })();
  }

  #markDone(id) {
    this.done.add(id);
    const list = [...this.done].slice(-DONE_KEPT);
    this.done = new Set(list);
    this.store.setState('labelJobsDone', list);
  }

  #record(job, label, result, message) {
    this.lastJob = { id: job.id, at: new Date(this.now()).toISOString(), result, message, lotText: label.lotText ?? null, ident: job.ident ?? null };
    this.store.setState('labelLastJob', this.lastJob);
  }
}
