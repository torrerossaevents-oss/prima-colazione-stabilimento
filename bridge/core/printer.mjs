/**
 * Etichettatrice (decisioni di Teo del 28/11/2026, docs/ETICHETTE-ZEBRA.md).
 * Modulo separato dal conteggio: il ciclo del ponte chiama solo offer(), che è sincrona e veloce;
 * lettura dei modelli, composizione e invio avvengono qui, in una coda propria che il ciclo non aspetta mai.
 * Un problema della stampante non ferma né rallenta il conteggio.
 *
 * Regole:
 * - si stampa solo un invio (job) mandato dal gestionale, una volta sola per id, mai dopo notAfter;
 * - l'id si segna come fatto subito PRIMA dell'invio: un esito incerto non si ritenta da solo (meglio un'etichetta in meno
 *   che una doppia); un errore certo prima dell'invio (cartella non pronta, modello diverso) si riprova fino a notAfter;
 * - la scadenza si confronta con l'ora del gestionale (serverTime), non con l'orologio del PC, e si ricontrolla prima dell'invio;
 * - prima dell'invio la coda di Windows deve essere pronta e vuota: un'etichetta non resta in attesa per uscire più tardi;
 * - dopo l'invio l'etichetta deve uscire dalla coda entro queueWaitMs: se resta (Zebra spenta o non raggiungibile), si toglie
 *   e vale «non stampata». Windows dice «pronta» anche con la Zebra spenta: lo stato è «pronta» solo se l'ultima etichetta
 *   è uscita dalla coda, altrimenti «da-verificare» (nessuna ancora) o «non-raggiungibile» (l'ultima è rimasta in coda);
 * - il modello deve avere l'impronta SHA-256 registrata nel catalogo: se è cambiato, non si stampa;
 * - si invia solo il blocco dell'etichetta composto e ricontrollato (core/zpl.mjs), mai il blocco con ^JUS;
 * - «Ultima etichetta» (G4, ponte di prova 1.4.6.4, core/halt.mjs): i soli comandi Pausa (~PP) e Ripresa (~PS), con la chiave
 *   printer.lastLabelStop accesa, passano dalla stessa coda delle etichette (azione Comando di stampa-raw.ps1).
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeLabel, zplFileAccepted } from './zpl.mjs';
import { LabelHalt, commandOutcome } from './halt.mjs';

const DONE_KEPT = 200;
/** Esiti di stampa-raw.ps1 dopo i quali un'etichetta del ponte può essere ancora ferma nella coda di Windows. */
export const QUEUE_SUSPECT = /CODA BLOCCATA|Nessuna risposta/;
export const QUEUE_SUSPECT_MESSAGE = 'Un’etichetta del ponte può essere ferma nella coda di Windows: toglierla e non accendere la Zebra finché c’è un lavoro del ponte, anche «Eliminazione in corso».';
export const LATE_SHOW_MS = 30 * 60_000;
export const LATE_MESSAGE = 'Un’etichetta del ponte è sparita dalla coda senza conferma: forse stampata in ritardo. Controllare l’etichetta sull’applicatore.';
/** Tempo massimo di un invio con attesa della coda e conferma della rimozione (avvio di PowerShell lento su Windows). */
export const sendTimeout = config => Math.max(config.sendTimeoutMs ?? 20_000, 20_000) + (config.queueWaitMs ?? 15_000) + 25_000;
const PS1 = fileURLToPath(new URL('../stampa-raw.ps1', import.meta.url));

/**
 * Invio con PowerShell e winspool.drv (stessa strada di ZebraDesigner). Asincrono, con tempo massimo.
 * readOnly (solo per «Stato»): la coda si legge e basta, nessun lavoro del ponte viene tolto (-SoloLettura, dal ponte 1.4.4).
 */
/** Comandi ammessi dall'azione Comando (G4): solo questi due nomi, i byte li costruisce stampa-raw.ps1. */
export const PRINTER_COMMANDS = Object.freeze(['Pausa', 'Ripresa']);
export function powershellArgs({ action, queue, file, waitMs, readOnly, command }) {
  // Azione Comando: solo Pausa o Ripresa e mai un file; un nome fuori elenco non diventa un argomento.
  if (action === 'Comando' && !PRINTER_COMMANDS.includes(command)) throw new Error('comando della stampante non ammesso');
  const commandArgs = action === 'Comando' ? ['-Comando', command] : [];
  if (action === 'Comando') file = undefined;
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS1, '-Azione', action, '-Coda', queue, ...(file ? ['-File', file] : []), ...commandArgs, ...(waitMs ? ['-AttesaSecondi', String(Math.round(waitMs / 1000))] : []), ...(readOnly && action === 'Stato' ? ['-SoloLettura'] : [])];
}
export function powershellSender({ action, queue, file, waitMs, timeoutMs, readOnly, command, onChild }) {
  const args = powershellArgs({ action, queue, file, waitMs, readOnly, command });
  return new Promise(resolve => {
    const child = execFile('powershell.exe', args, { timeout: timeoutMs, windowsHide: true, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
      const message = String(stdout || stderr || error?.message || '').trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '';
      if (error) resolve({ ok: false, message: error.killed ? `Nessuna risposta entro ${Math.round(timeoutMs / 1000)} s.` : message || 'Errore della stampante.' });
      else resolve({ ok: true, message });
    });
    onChild?.(child);
  });
}

export class LabelPrinter {
  constructor({ config, dataDir, store, log, now = Date.now, sender = powershellSender, mono = () => performance.now() }) {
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
    this.skewMs = 0;            // ora del gestionale − ora del PC, dall'ultima lettura
    this.failedOnce = new Set(); // per non ripetere l'allarme a ogni lettura
    this.checking = false;
    this.stopped = false;
    this.children = new Set();
    // Esito dell'ultima etichetta inviata: 'ok' = uscita dalla coda; 'non-raggiungibile' o 'errore' = non stampata; null = nessuna.
    this.sendState = store.getState('labelSendState') ?? null;
    this.latestJobId = undefined; // ultimo invio del gestionale: uno più vecchio, ancora in coda qui, non si stampa più
    // Etichetta del ponte forse ancora nella coda di Windows (rimozione non confermata, invio interrotto): avviso fisso
    // finché un controllo di stato non trova la coda senza lavori del ponte.
    this.queueSuspect = store.getState('labelQueueSuspect') ?? null;
    this.lastSentAt = store.getState('labelLastSentAt') ?? null;
    // Etichetta forse stampata in ritardo (sparita dalla coda senza rimozione confermata): campo a parte (lateWarning, dal ponte
    // 1.4.4). Resta 30 minuti, poi si azzera anche nello stato salvato; dal ponte 1.4.6 un invio riuscito non lo toglie più (la
    // riga a parte della pagina Linea resta i suoi 30 minuti). Lo stato e il messaggio dell'etichettatrice dicono LATE_MESSAGE
    // solo se l'avviso è più nuovo dell'ultimo invio riuscito, come nella 1.4.5 (salvo l'avviso dell'etichetta ferma, che ha la
    // precedenza).
    this.lateWarning = store.getState('labelLateWarning') ?? null;
    this.closing = false;
    // Invio interrotto (ponte chiuso o PC spento durante l'invio): l'esito non si conosce, vale «non stampata».
    const inFlight = store.getState('labelInFlight');
    if (inFlight?.id) {
      // Esito non verificato: «incerta», non «non stampata» (l'etichetta può essere già sull'applicatore).
      this.lastJob = { id: inFlight.id, at: new Date(now()).toISOString(), result: 'incerta', message: 'Invio interrotto dalla chiusura del ponte: esito non verificato. Guardare l’applicatore prima di ristamparla da ZebraDesigner.', lotText: inFlight.lotText ?? null, ident: inFlight.ident ?? null };
      store.setState('labelLastJob', this.lastJob); store.setState('labelInFlight', null);
      this.sendState = 'incerta'; store.setState('labelSendState', 'incerta');
      this.queueSuspect = { id: inFlight.id, at: this.lastJob.at }; store.setState('labelQueueSuspect', this.queueSuspect);
      log('ALLARME', `Etichetta ${inFlight.id}: invio interrotto dalla chiusura del ponte, esito non verificato. Se manca, stampare da ZebraDesigner.`);
    }
    // «Ultima etichetta» (G4): stato della pausa, con le funzioni della coda che gli servono. La coda resta qui.
    this.halt = new LabelHalt({ config, store, log, now, mono, host: {
      enqueue: (command, stopId, front) => { const item = { command, stopId }; if (front) this.queue.unshift(item); else this.queue.push(item); this.#kick(); },
      hasCommand: stopId => this.queue.some(q => q.command && q.stopId === stopId),
      dropCommand: stopId => { const before = this.queue.length; this.queue = this.queue.filter(q => !(q.command && q.stopId === stopId)); return this.queue.length < before; },
      dropLabels: sessionId => {
        const kept = this.queue.filter(q => q.command || q.sessionId !== sessionId);
        for (const q of this.queue) if (!q.command && q.sessionId === sessionId) this.log('INFO', `Etichetta ${q.job.id} in attesa scartata: «Ultima etichetta» della sua lavorazione.`);
        this.queue = kept;
      },
      jobPending: id => !this.done.has(id) || this.current === id || this.queue.some(q => q.job?.id === id),
      jobQueued: id => this.current === id || this.queue.some(q => q.job?.id === id),
      // Etichette della lavorazione in coda o in invio, salvo exceptJobId (quella appena superata, ancora «current» qui).
      labelsQueued: (sessionId, exceptJobId = null) => this.queue.some(q => !q.command && q.sessionId === sessionId && q.job?.id !== exceptJobId)
        || (typeof this.current === 'string' && this.current !== exceptJobId && this.current.startsWith(`${sessionId}:`)),
      jobFailed: id => this.done.has(id) && this.current !== id && this.lastJob?.id === id && this.lastJob.result !== 'inviata',
      lastJobSent: sessionId => this.lastJob?.result === 'inviata' && typeof this.lastJob.id === 'string' && this.lastJob.id.startsWith(`${sessionId}:`),
      skewMs: () => this.skewMs,
    } });
  }

  /** Capability «labelStop» nel heartbeat: solo con la chiave accesa, la modalità automatica e la coda configurata. */
  haltCapable() { return this.halt.enabled && this.config.mode === 'automatica' && Boolean(this.config.queue); }

  #setSendState(value) { this.sendState = value; this.store.setState('labelSendState', value); }
  #setSuspect(value) {
    if (this.queueSuspect && !value) this.log('INFO', 'Coda di Windows senza lavori del ponte: tolto l’avviso dell’etichetta ferma nella coda.');
    if (!this.queueSuspect && value) this.log('ALLARME', QUEUE_SUSPECT_MESSAGE);
    this.queueSuspect = value; this.store.setState('labelQueueSuspect', value);
  }
  #setLate(value) {
    // Un allarme per ogni caso nuovo: anche con l'avviso di prima ancora valido, se nel frattempo un invio è riuscito.
    if (value && (!this.lateWarning || !this.#lateNewerThanSent())) this.log('ALLARME', LATE_MESSAGE);
    this.lateWarning = value; this.store.setState('labelLateWarning', value);
  }
  #lateActive() { return Boolean(this.lateWarning) && this.now() - Date.parse(this.lateWarning.at ?? '') < LATE_SHOW_MS; }
  /** L'avviso «in ritardo» cambia stato e messaggio solo se è più nuovo dell'ultimo invio riuscito (come nella 1.4.5). */
  #lateNewerThanSent() { return !(Date.parse(this.lastSentAt ?? '') >= Date.parse(this.lateWarning?.at ?? '')); }
  /**
   * Messaggio di un invio scaduto (dal ponte 1.4.6): se lo stesso invio aveva avuto un errore prima dell'invio (modello diverso,
   * file mancante, coda occupata…), la causa resta nel messaggio, entro i 200 caratteri.
   */
  #expiredMessage(job, base) {
    const prev = this.lastJob?.id === job.id && this.lastJob.result === 'errore' ? String(this.lastJob.message ?? '') : '';
    if (!prev) return base;
    const head = `${base} Ultimo errore: `;
    return `${head}${prev.slice(0, Math.max(0, 200 - head.length - 1))}.`.slice(0, 200);
  }
  /** Chiamata a ogni ciclo del ponte, anche con il gestionale non raggiungibile: solo il controllo di stato, mai una stampa. */
  tick() {
    try {
      // Avviso «forse stampata in ritardo» scaduto (30 minuti): si azzera anche nello stato salvato, così un caso nuovo riscrive l'ALLARME.
      if (this.lateWarning && !this.#lateActive()) this.#setLate(null);
      if (this.config.mode !== 'spenta' && !this.stopped && !this.closing) this.#maybeCheck();
    } catch (error) { this.log('ERRORE', `Etichettatrice: ${error.message}`); }
    // I 60 s di tentativi della ripresa si controllano anche senza letture (gestionale giù).
    try { this.halt.tick(); } catch (error) { this.log('ERRORE', `«Ultima etichetta»: ${error.message}`); }
  }

  /** Ora del gestionale stimata: le scadenze degli invii sono in ora del server. */
  serverNow() { return this.now() + this.skewMs; }

  /**
   * Prima dell'arresto: nessun invio nuovo, e quello in corso finisce da solo (fino a maxMs), così toglie dalla coda
   * la sua etichetta invece di lasciarla lì per la riaccensione della Zebra.
   */
  async drain(maxMs = sendTimeout(this.config)) {
    this.closing = true; this.queue = [];
    if (!this.busy) return;
    let timer;
    await Promise.race([this.idle, new Promise(r => { timer = setTimeout(r, maxMs); })]);
    clearTimeout(timer);
  }

  /** Arresto del ponte: niente più invii, processi PowerShell figli terminati. */
  stop() {
    this.stopped = true; this.queue = [];
    for (const c of this.children) { try { c.kill('SIGKILL'); } catch { /* già finito */ } }
  }

  #send(args) { return this.sender({ ...args, onChild: c => { this.children.add(c); c.once?.('exit', () => this.children.delete(c)); } }); }

  /** Blocco "printer" per il heartbeat (contratto 1.1). */
  status() {
    // Avviso fisso anche in anteprima: un'etichetta di un invio precedente può essere ancora nella coda.
    const suspect = Boolean(this.queueSuspect) && this.config.mode !== 'spenta';
    // L'avviso «forse stampata in ritardo» è un campo a parte (dal ponte 1.4.4) e vale 30 minuti (dal ponte 1.4.6 anche dopo un
    // invio riuscito). State 'errore' e message LATE_MESSAGE solo finché l'avviso è più nuovo dell'ultimo invio riuscito: serve a
    // guardare l'applicatore. L'ultimo invio resta in lastJob.
    const late = this.config.mode !== 'spenta' && this.#lateActive();
    const lateBox = late && this.#lateNewerThanSent();
    // Il riquadro «Etichettatrice» non deve dire «Pronta» o «non stampata» mentre un'etichetta può essere uscita in ritardo.
    // halt (G4): sempre presente, null con la chiave printer.lastLabelStop spenta o senza stop visti.
    return { mode: this.config.mode, state: suspect ? 'non-raggiungibile' : lateBox ? 'errore' : this.state, message: suspect ? QUEUE_SUSPECT_MESSAGE : lateBox ? LATE_MESSAGE : this.message, templates: this.templates, lastJob: this.lastJob, lastSentAt: this.lastSentAt, queueSuspect: suspect ? { at: this.queueSuspect.at ?? null } : null, lateWarning: late ? { at: this.lateWarning.at ?? null } : null, halt: this.halt.status() };
  }

  /**
   * Chiamata dal ciclo con la lavorazione attiva del gestionale. Sincrona: non legge file e non stampa.
   * labelStop (G4, campo della stessa GET): si tratta PRIMA dell'invio offerto nella stessa lettura.
   * @param {any} session
   * @param {any} serverTime
   * @param {any} [labelStop] labelStop già pulito da cleanLabelStop, oppure null
   */
  offer(session, serverTime, labelStop = null) {
    try {
      if (this.config.mode === 'spenta' || this.stopped || this.closing) return;
      this.latestJobId = session?.label?.job?.id ?? null;
      const st = Date.parse(serverTime ?? '');
      if (Number.isFinite(st)) this.skewMs = st - this.now();
      // «Ultima etichetta»: un errore qui non ferma l'invio dell'etichetta né il conteggio.
      try { this.halt.onRead({ session: session ?? null, labelStop, automatic: this.config.mode === 'automatica' }); }
      catch (error) { this.log('ERRORE', `«Ultima etichetta»: ${error.message}`); }
      // Niente controllo di stato da qui: lo avvia tick() a ogni ciclo, e un invio non parte mentre un controllo è in corso.
      const label = session?.label; const job = label?.job;
      if (!job || typeof job.id !== 'string' || this.done.has(job.id) || this.current === job.id || this.queue.some(q => q.job?.id === job.id)) return;
      if (!(Date.parse(job.notAfter) > this.serverNow())) {
        this.#markDone(job.id);
        this.#record(job, label, 'scaduta', this.#expiredMessage(job, 'Invio arrivato troppo tardi: non stampato (stampare da ZebraDesigner se serve).'));
        this.log('AVVISO', `Etichetta ${job.id} non stampata: richiesta scaduta alle ${job.notAfter}.`);
        this.#haltLabel(session.id, job.id, 'failed');
        return;
      }
      this.queue.push({ job, label, productCode: session.productCode, sessionId: session.id });
      this.#kick();
    } catch (error) { this.log('ERRORE', `Etichettatrice: ${error.message}`); }
  }

  #kick() {
    // Invio e controllo di stato non si incrociano mai (dal ponte 1.4.4): l'invio aspetta la fine del controllo in corso,
    // che lo fa partire dal suo finally. Scadenza e «ultimo invio» si ricontrollano comunque subito prima dell'invio.
    if (this.busy || this.checking || this.stopped || this.closing) return;
    this.busy = true;
    this.idle = (async () => {
      try { while (this.queue.length && !this.stopped) { const item = this.queue.shift(); this.current = item.job?.id ?? null; try { await (item.command ? this.#command(item) : this.#print(item)); } finally { this.current = null; } } }
      catch (error) { this.log('ERRORE', `Etichettatrice: ${error.message}`); }
      finally { this.busy = false; }
    })();
  }

  async #print({ job, label, sessionId }) {
    let sent = false;
    try {
      if (!zplFileAccepted(label.zplFile) || basename(label.zplFile) !== label.zplFile) throw new Error('nome del modello non valido');
      const bytes = await readFile(join(this.config.templatesDir, label.zplFile));
      const sha = createHash('sha256').update(bytes).digest('hex');
      if (sha !== label.zplSha256) throw new Error('il modello sul PC è diverso da quello del catalogo: rifare il catalogo');
      const zpl = composeLabel(bytes.toString('utf8'), { lotText: label.lotText, expiryText: label.expiryText, ident: job.ident });
      await mkdir(this.dir, { recursive: true });
      const file = join(this.dir, `${job.id.replace(/[^A-Za-z0-9_-]/g, '_')}.zpl`);
      await writeFile(file, zpl, 'utf8');
      if (this.stopped) return;
      if (this.config.mode !== 'automatica') {
        this.#markDone(job.id);
        this.#record(job, label, 'anteprima', 'Composta, non inviata (modalità anteprima).');
        this.log('INFO', `Etichetta ${job.id} composta in anteprima (lotto ${label.lotText}, IDENT. ${job.ident}): ${file}`);
        return;
      }
      // Scadenza ricontrollata subito prima dell'invio (un invio lento davanti può averla fatta passare).
      if (!(Date.parse(job.notAfter) > this.serverNow())) { this.#markDone(job.id); this.#record(job, label, 'scaduta', this.#expiredMessage(job, 'Invio scaduto prima di partire: non stampato.')); this.log('AVVISO', `Etichetta ${job.id} non stampata: scaduta prima dell'invio.`); this.#haltLabel(sessionId, job.id, 'failed'); return; }
      // Superato da un invio più recente (nuovo IDENT., lavorazione chiusa o stampa spenta) mentre aspettava qui: non si stampa.
      if (this.latestJobId !== undefined && job.id !== this.latestJobId) { this.#markDone(job.id); this.#record(job, label, 'scaduta', 'Superata da un invio più recente o lavorazione chiusa: non stampata.'); this.log('AVVISO', `Etichetta ${job.id} non stampata: superata da un invio più recente.`); this.#haltLabel(sessionId, job.id, 'superata'); return; }
      // Segnato fatto prima dell'invio: da qui in poi un esito incerto non si ripete (niente doppie etichette).
      this.#markDone(job.id); sent = true;
      this.store.setState('labelInFlight', { id: job.id, lotText: label.lotText ?? null, ident: job.ident ?? null });
      // Tempo massimo: avvio di PowerShell e compilazione (lenti su Windows), invio, attesa della coda, rimozione.
      // Se il processo venisse chiuso durante l'attesa, l'etichetta resterebbe in coda: la toglie il controllo di stato.
      let result = await this.#send({ action: 'Invia', queue: this.config.queue, file, waitMs: this.config.queueWaitMs, timeoutMs: sendTimeout(this.config) });
      if (this.stopped) return; // resta «in invio»: alla ripartenza vale interrotto
      this.store.setState('labelInFlight', null);
      // Rifiutata prima di creare il lavoro (coda occupata, stampante non pronta, file): niente è partito, quindi si riprova
      // alla lettura seguente, finché vale l'invio ed è ancora l'ultimo, con un solo allarme. Mai dopo StartDocPrinter.
      if (!result.ok && /^RIFIUTATA:/.test(result.message)) {
        this.#unmarkDone(job.id); sent = false;
        this.state = 'errore'; this.message = String(result.message).slice(0, 200);
        throw new Error(result.message);
      }
      // Esito «riuscito» ma senza la risposta attesa (INVIATA …): non si sa cosa è successo, vale incerto e avviso fisso.
      if (result.ok && !/^INVIATA\b/.test(result.message ?? '')) result = { ok: false, message: `ESITO INCERTO: risposta non riconosciuta dallo script di stampa (${String(result.message ?? '').slice(0, 80)}). Controllare la coda di Windows e l'applicatore.` };
      if (!result.ok) {
        // Qualsiasi esito non riuscito dopo l'avvio dell'invio: l'etichetta non è stampata e lo stato non torna «pronta» da solo.
        // Dopo la creazione del lavoro: «NON RAGGIUNGIBILE» = non stampata (tolta, o ferma in coda con l'avviso fisso);
        // qualsiasi altro errore (ESITO INCERTO, ERRORE generico, nessuna risposta) = non si sa se è uscita.
        const uncertain = /ESITO INCERTO|Nessuna risposta/.test(result.message) || !/NON RAGGIUNGIBILE/.test(result.message);
        this.#setSendState(uncertain ? 'incerta' : 'non-raggiungibile');
        // Avviso fisso per ogni esito dopo l'avvio che non sia «tolta dalla coda, NON stampata» (rimozione confermata): il lavoro
        // può essere ancora in coda. Lo toglie il primo controllo di stato che trova la coda senza lavori del ponte.
        if (!/tolta dalla coda, NON stampata/.test(result.message)) this.#setSuspect({ id: job.id, at: new Date(this.now()).toISOString() });
        // Sparita dalla coda senza rimozione confermata: forse stampata in ritardo (stesso avviso del controllo di stato).
        if (/forse stampata in ritardo/.test(result.message)) this.#setLate({ at: new Date(this.now()).toISOString() });
        this.state = uncertain ? 'errore' : this.sendState;
        this.message = String(result.message).slice(0, 200);
        const error = new Error(result.message);
        // «incerta»: non si sa se l'etichetta è uscita (guardare l'applicatore prima di ristamparla); «errore»: non stampata.
        error.result = uncertain ? 'incerta' : 'errore';
        throw error;
      }
      // Invio riuscito: stampa-raw.ps1 parte solo con la coda senza lavori in attesa, quindi nessuna etichetta del ponte è ferma lì.
      // L'avviso «in ritardo» di un'etichetta precedente resta i suoi 30 minuti (dal ponte 1.4.6): lo stato torna «pronta» lo stesso.
      this.#setSendState('ok'); this.#setSuspect(null); this.state = 'pronta'; this.message = null;
      this.lastSentAt = new Date(this.now()).toISOString(); this.store.setState('labelLastSentAt', this.lastSentAt);
      this.#record(job, label, 'inviata', result.message || null);
      this.log('INFO', `Etichetta ${job.id} inviata alla coda «${this.config.queue}» (lotto ${label.lotText}, scadenza ${label.expiryText}, IDENT. ${job.ident}).`);
      this.#haltLabel(sessionId, job.id, 'inviata');
    } catch (error) {
      if (this.stopped) return;
      // Errore imprevisto dopo l'avvio dell'invio (per esempio il processo non parte): non si sa se l'etichetta è uscita, quindi
      // «incerta» in tutti e due i riquadri, qualunque fosse l'esito dell'invio precedente, e avviso fisso finché la coda non è
      // senza lavori del ponte. Niente «in invio» appeso.
      if (sent && !error.result) {
        error.result = 'incerta';
        this.#setSendState('incerta'); this.state = 'errore'; this.message = String(error.message).slice(0, 200);
        this.#setSuspect({ id: job.id, at: new Date(this.now()).toISOString() });
      }
      if (sent) this.store.setState('labelInFlight', null);
      this.#record(job, label, error.result ?? 'errore', String(error.message).slice(0, 200));
      // Un allarme per i rifiuti che si riprovano e uno per l'esito finale dopo l'invio: l'ultimo non viene nascosto dal primo.
      const alarmKey = sent ? job.id : `${job.id}:prima`;
      if (!this.failedOnce.has(alarmKey)) {
        this.failedOnce.add(alarmKey);
        this.log('ALLARME', error.result === 'incerta'
          ? `Etichetta ${job.id}: esito incerto: ${error.message} Guardare se l'etichetta è uscita prima di ristamparla da ZebraDesigner. Il conteggio continua.`
          : `Etichetta ${job.id} NON stampata: ${error.message}.${sent ? '' : ' Si riprova alla prossima lettura finché vale l’invio.'} Il conteggio continua; se serve, stampare da ZebraDesigner.`);
      }
      // Prima dell'invio (rifiutata, file, modello): si riprova alla lettura seguente. Dopo l'invio: non si riprova.
      this.#haltLabel(sessionId, job.id, sent ? 'failed' : 'retry');
    }
  }

  /** Esito di un'etichetta per «Ultima etichetta» (ripresa dopo la prima «inviata»). Un errore qui non tocca la stampa. */
  #haltLabel(sessionId, jobId, outcome) {
    try { this.halt.onLabelResult(sessionId ?? String(jobId).replace(/:\d+$/, ''), jobId, outcome); }
    catch (error) { this.log('ERRORE', `«Ultima etichetta»: ${error.message}`); }
  }

  /**
   * Comando Pausa (~PP) o Ripresa (~PS) di «Ultima etichetta», dalla stessa coda delle etichette: ricontrollo subito prima
   * (halt.beforeCommand), stesse attese e stesse risposte dell'invio (azione Comando di stampa-raw.ps1).
   */
  async #command({ command, stopId }) {
    if (this.stopped) return;
    // Un errore della pausa (per esempio lo stato non salvato) non ferma la coda: il comando non parte, le etichette sì.
    let go = false;
    try { go = this.halt.beforeCommand(command, stopId); }
    catch (error) {
      this.log('ERRORE', `«Ultima etichetta»: ${error.message}`);
      try { this.halt.commandNotSent(command, stopId, error.message); } catch (again) { this.log('ERRORE', `«Ultima etichetta»: ${again.message}`); }
    }
    if (!go) return;
    let result;
    try { result = await this.#send({ action: 'Comando', command, queue: this.config.queue, waitMs: this.config.queueWaitMs, timeoutMs: sendTimeout(this.config) }); }
    catch (error) { result = { ok: false, message: `ESITO INCERTO: ${error.message}` }; }
    if (this.stopped) return; // resta «in invio»: alla ripartenza vale incerto (core/halt.mjs)
    try { this.halt.afterCommand(command, stopId, commandOutcome(result), result?.message); }
    catch (error) { this.log('ERRORE', `«Ultima etichetta»: ${error.message}`); }
  }

  /** Stato della stampante e numero dei modelli, al massimo ogni statusEveryMs; mai in attesa nel ciclo. */
  #maybeCheck() {
    const now = this.now();
    // Mai durante un invio (e nessun invio durante un controllo, vedi #kick): il controllo di stato toglie lavori del ponte
    // e non deve incrociarsi con l'attesa della coda.
    if (this.checking || this.stopped || this.busy || now - this.lastStatusAt < this.config.statusEveryMs) return;
    this.lastStatusAt = now;
    this.checking = true;
    void (async () => {
      try {
        this.templates = (await readdir(this.config.templatesDir)).filter(f => f.toLowerCase().endsWith('.zpl')).length;
        const automatic = this.config.mode === 'automatica';
        if (!automatic) {
          this.state = 'pronta'; this.message = null;
          // In anteprima la coda si legge solo per togliere l'avviso di un'etichetta ferma, se la coda è configurata.
          if (!this.queueSuspect || !this.config.queue) return;
        }
        // In automatica lo stato può togliere e ricontrollare lavori del ponte rimasti (fino a 5 s) dopo l'avvio di PowerShell:
        // tempo largo. In anteprima solo lettura (-SoloLettura): un lavoro fermo si toglie a mano con Annulla.
        const r = await this.#send({ action: 'Stato', queue: this.config.queue, waitMs: this.config.queueWaitMs, readOnly: !automatic, timeoutMs: Math.max(this.config.sendTimeoutMs ?? 20_000, 20_000) + 10_000 });
        const queueReady = r.ok && /^PRONTA$/.test(r.message);
        const removed = r.ok ? /tolte dalla coda (\d+)/.exec(r.message ?? '') : null;
        if (removed) this.log('ALLARME', `Controllo di stato: tolte dalla coda di Windows ${removed[1]} etichette del ponte rimaste da un invio interrotto, non stampate. Guardare l’applicatore prima di far ripartire la linea.`);
        // Etichetta ferma letta PRIMA che la riga sotto tolga l'avviso: serve a riconoscere un'etichetta sparita senza conferma.
        const suspectId = this.queueSuspect?.id ?? null;
        // Coda senza lavori del ponte (PRONTA, o «lavori del ponte 0»): l'avviso fisso dell'etichetta ferma si toglie.
        if (r.ok && this.queueSuspect && (queueReady || /lavori del ponte 0\b/.test(r.message))) this.#setSuspect(null);
        if (r.ok && /CODA BLOCCATA/.test(r.message)) this.#setSuspect({ id: this.queueSuspect?.id ?? null, at: new Date(this.now()).toISOString() });
        if (r.ok && /ESITO INCERTO/.test(r.message)) {
          this.#setLate({ at: new Date(this.now()).toISOString() });
          // L'etichetta ferma era l'ultima e non risulta uscita: è sparita senza rimozione confermata, quindi forse stampata in
          // ritardo. Vale «incerta» (guardare l'applicatore), non più «non stampata»: niente ristampa che faccia un doppione.
          if (suspectId && this.lastJob?.id === suspectId && this.lastJob.result !== 'inviata') {
            this.#setSendState('incerta');
            this.lastJob = { ...this.lastJob, result: 'incerta', message: 'Sparita dalla coda senza rimozione confermata: forse stampata in ritardo. Guardare l’applicatore prima di ristamparla.' };
            this.store.setState('labelLastJob', this.lastJob);
            this.log('ALLARME', `Etichetta ${this.lastJob.id} (IDENT. ${this.lastJob.ident ?? 'n.d.'}): sparita dalla coda senza rimozione confermata, ora «incerta» (forse stampata in ritardo): guardare l’applicatore prima di ristamparla.`);
          }
        }
        if (!automatic) return;
        // Esito incerto dell'ultima etichetta (dall'invio o da «Ultima etichetta»): i due riquadri dicono la stessa cosa.
        const lastUncertain = this.sendState === 'incerta' || this.lastJob?.result === 'incerta';
        // La coda di Windows pronta non dice che la Zebra è accesa: vale l'esito dell'ultima etichetta inviata.
        if (queueReady && this.sendState === 'ok') { this.state = 'pronta'; this.message = null; }
        else if (queueReady && lastUncertain) { this.state = 'errore'; this.message = 'L’ultima etichetta ha un esito incerto (vedi «Ultima etichetta»): guardare l’applicatore prima di ristamparla. Si riprova con la prossima.'; }
        else if (queueReady && this.sendState) { this.state = this.sendState; this.message = 'L’ultima etichetta non è stata stampata (vedi «Ultima etichetta»): controllare la Zebra e la coda di Windows. Si riprova con la prossima.'; }
        else if (queueReady) { this.state = 'da-verificare'; this.message = 'Coda di Windows libera; la stampante si conferma con la prima etichetta.'; }
        else {
          // Etichette del ponte rimaste da un invio interrotto e tolte dalla coda: non stampate. Se l'ultima etichetta ha un
          // esito incerto resta «incerta»: l'applicatore va guardato lo stesso.
          if (removed && !lastUncertain) this.#setSendState('non-raggiungibile');
          this.state = !r.ok || removed ? 'non-raggiungibile' : 'errore';
          this.message = (r.message || 'Stampante non disponibile.').slice(0, 200);
        }
      } catch (error) { this.state = 'errore'; this.message = `Cartella dei modelli non leggibile: ${error.code ?? error.message}`.slice(0, 200); }
      finally {
        this.checking = false;
        // Un invio arrivato durante il controllo parte adesso (il ciclo non lo aspetta).
        try { if (this.queue.length) this.#kick(); } catch (error) { this.log('ERRORE', `Etichettatrice: ${error.message}`); }
      }
    })();
  }

  #unmarkDone(id) {
    this.done.delete(id);
    this.store.setState('labelJobsDone', [...this.done]);
  }

  #markDone(id) {
    this.done.add(id);
    const list = [...this.done].slice(-DONE_KEPT);
    this.done = new Set(list);
    this.store.setState('labelJobsDone', list);
  }

  #record(job, label, result, message) {
    if (this.stopped) return;
    this.lastJob = { id: job.id, at: new Date(this.now()).toISOString(), result, message, lotText: label.lotText ?? null, ident: job.ident ?? null };
    this.store.setState('labelLastJob', this.lastJob);
  }
}
