/**
 * «Ultima etichetta» (G4, ponte di prova 1.4.6.4; docs/ETICHETTE-ZEBRA.md e docs/CONTRATTO-PONTE-SERVER.md, «G4: labelStop e
 * printer.halt»). Pausa (~PP) e ripresa (~PS) della Zebra, chiamate da core/printer.mjs.
 *
 * Regole:
 * - il gestionale manda solo la richiesta (labelStop nella GET); i comandi sono un elenco chiuso di due, Pausa (~PP) e
 *   Ripresa (~PS), e i byte li costruisce stampa-raw.ps1 (azione Comando): il ponte non manda mai byte presi dal gestionale;
 * - comandi ed etichette passano dalla stessa coda seriale di printer.mjs: un invio e un comando non si incrociano mai;
 * - il «segno di pausa» (mark) è la memoria «la Zebra può essere in pausa per un comando mio»: si mette subito prima del ~PP
 *   e solo con il segno il ponte può mandare ~PS; si cancella con ~PS e negli stati in cui la ripresa la fa una persona;
 * - stato, segno, stop visti e lavorazioni con un'etichetta inviata si salvano subito (store.setState) e si ricaricano
 *   all'avvio; un comando interrotto da una chiusura del ponte vale incerto;
 * - con la chiave printer.lastLabelStop spenta non si fa niente: nessun comando, nessuna capability, halt null;
 * - un errore qui non ferma e non rallenta il conteggio: tutto è sincrono e veloce, chiamato dentro try/catch;
 * - i 60 s di tentativi usano un orologio che non torna indietro (mono); le ore mandate al gestionale sono in ora del server.
 * Il ponte non legge la Zebra: «in pausa» vuol dire solo «il comando di pausa è uscito dalla coda di Windows».
 */

/** Stati e cause: elenchi chiusi del contratto (lib/domain.ts, LABEL_HALT_STATES e LABEL_HALT_CAUSES). */
export const HALT_STATES = Object.freeze(['in-corso', 'in-pausa', 'non-eseguita', 'incerta', 'ripresa', 'annullata', 'ripresa-mancata', 'ferma-a-mano', 'superata']);
export const HALT_CAUSES = Object.freeze(['etichetta-non-partita', 'ripresa-non-riuscita', 'senza-invio', 'etichetta-partita', 'ripresa-inviata', 'senza-comando']);
/** I soli due comandi, con i byte che stampa-raw.ps1 costruisce da sé (qui solo per i documenti e le prove). */
export const HALT_COMMANDS = Object.freeze({ Pausa: '~PP', Ripresa: '~PS' });
/** Tentativi dell'etichetta del prodotto dopo, con il segno di pausa, prima di lasciare la ripresa a una persona. */
export const RESUME_TRY_MS = 60_000;
const SEEN_KEPT = 200;
const SENT_KEPT = 50;
/** Stati con il segno di pausa (pausedSince valorizzato). */
const MARKED = Object.freeze(['in-pausa', 'incerta']);

/** Esito di stampa-raw.ps1 per un comando: inviata | rifiutata | non-raggiungibile | incerta (come per le etichette). */
export function commandOutcome(result) {
  const message = String(result?.message ?? '');
  if (result?.ok && /^INVIATA\b/.test(message)) return 'inviata';
  if (!result?.ok && /^RIFIUTATA:/.test(message)) return 'rifiutata';
  // Un comando forse ancora nella coda di Windows (CODA BLOCCATA) può uscire più tardi: vale incerto, non «non partito».
  if (/ESITO INCERTO|CODA BLOCCATA|Nessuna risposta/.test(message)) return 'incerta';
  if (!result?.ok && /NON RAGGIUNGIBILE/.test(message)) return 'non-raggiungibile';
  return 'incerta';
}

/** Data e ora italiana di un'ora ISO, per il registro: «14/12/2026 18:00». */
function italian(iso) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return 'n.d.';
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
    return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
  } catch { return `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} (UTC)`; }
}

export class LabelHalt {
  /**
   * host: funzioni di printer.mjs (la coda è sua): enqueue(command, stopId, front), dropCommand(stopId), hasCommand(stopId),
   * dropLabels(sessionId), labelsQueued(sessionId, exceptJobId), jobQueued(jobId), jobPending(jobId), jobFailed(jobId), lastJobSent(sessionId), skewMs().
   */
  constructor({ config, store, log, now, mono, host }) {
    this.enabled = config.lastLabelStop === true;
    this.store = store; this.log = log; this.now = now; this.mono = mono; this.host = host;
    this.h = store.getState('labelHalt') ?? null;
    this.seen = new Set(store.getState('labelStopsSeen') ?? []);
    this.sent = store.getState('labelSentSessions') ?? [];
    this.failedJobs = new Set();
    this.lastRead = null;
    this.skewKnown = false;   // fino alla prima lettura vale lo scarto salvato con lo stato
    this.tryingSince = null;  // primo tentativo non riuscito dell'etichetta che fa riprendere (orologio mono)
    this.newStopNoticed = null;
    const h = this.h;
    if (!h) return;
    // Comando interrotto dalla chiusura del ponte: l'esito non si conosce (come labelInFlight per le etichette).
    if (h.inFlight === 'Pausa') {
      // Un Annulla già letto mentre il ~PP era in invio aspettava l'esito: cancelSeen torna falso, così la prima lettura con lo
      // stop annullato lo applica (regola 6, «incerta» vale come «in-pausa»).
      this.#set({ state: 'incerta', mark: true, inFlight: null, cancelSeen: false, pausedSince: this.#serverIso() }, 'ALLARME', `«Ultima etichetta» ${h.stopId}: comando di pausa interrotto dalla chiusura del ponte, esito non verificato.`);
    } else if (h.inFlight === 'Ripresa') {
      this.#set({ state: 'ripresa-mancata', cause: 'ripresa-non-riuscita', mark: false, inFlight: null }, 'ALLARME', `«Ultima etichetta» ${h.stopId}: comando di ripresa interrotto dalla chiusura del ponte, esito non verificato. La ripresa la fa una persona: guardare la spia PAUSE della Zebra.`);
    }
    if (this.h.mark) {
      this.log('ALLARME', `Zebra in pausa dal ${italian(this.h.pausedSince ?? this.h.at)} per "Ultima etichetta": riparte al primo invio di un altro prodotto.`);
      if (!this.enabled) this.log('ALLARME', 'Chiave printer.lastLabelStop spenta: il ponte non manda il comando di ripresa. Guardare la spia PAUSE della Zebra: se è gialla premere PAUSE, se è spenta non toccarla.');
    }
  }

  /** Blocco printer.halt del heartbeat: null con la chiave spenta o senza stop visti. */
  status() {
    const h = this.h;
    if (!this.enabled || !h) return null;
    return { stopId: h.stopId, sessionId: h.sessionId, state: h.state, cause: h.cause ?? null, at: h.at, pausedSince: h.pausedSince ?? null, message: h.message ?? null };
  }

  /**
   * La lavorazione ha mandato almeno un'etichetta «inviata»: si segna sempre, anche con la chiave spenta; per un ponte appena
   * aggiornato vale anche l'ultima etichetta salvata dal ponte di prima (labelLastJob).
   */
  labelSent(sessionId) { return this.sent.includes(sessionId) || this.host.lastJobSent(sessionId); }

  /**
   * Lettura del gestionale, chiamata da printer.offer PRIMA dell'invio offerto nella stessa lettura.
   * session = activeSession (le manuali sono già null), labelStop = campo della GET (pulito dal trasmettitore).
   */
  onRead({ session, labelStop, automatic }) {
    if (!this.enabled) return;
    this.skewKnown = true;
    this.lastRead = { session: session ?? null, labelStop: labelStop ?? null };
    const h = this.h; const stop = labelStop ?? null;
    if (h?.owed === 'Ripresa' && !this.host.hasCommand(h.stopId)) {
      // Ripresa dovuta rimasta senza coda (ponte riavviato o fermato prima di mandarla): di nuovo in testa, salvo il ~PS di
      // Annulla con A non più attiva in questa lettura (regola normale, vedi #dropCancelResume).
      if (!this.#dropCancelResume(session)) {
        this.log('INFO', `«Ultima etichetta» ${h.stopId}: comando di ripresa dovuto da prima, di nuovo in coda.`);
        this.host.enqueue('Ripresa', h.stopId, true);
      }
    }
    if (h?.owed === 'Pausa' && !this.host.hasCommand(h.stopId)) {
      // Pausa in coda persa con un riavvio: si rifà la scelta sulla lettura nuova; senza lo stop nella lettura non si manda.
      if (stop?.id === h.stopId) this.#decide(stop, session, automatic);
      else this.#set({ state: 'non-eseguita', owed: null, mark: false }, 'ALLARME', `«Ultima etichetta» ${h.stopId} non eseguita: richiesta non più nella lettura del gestionale.`);
    }
    if (this.h && stop && stop.id === this.h.stopId) {
      if (stop.cancelled && !this.h.cancelSeen) this.#cancel(session);
    } else if (stop && !this.seen.has(stop.id)) {
      if (this.h?.mark || this.h?.owed || this.h?.inFlight) {
        // Il gestionale permette un solo stop aperto per linea: qui non dovrebbe succedere. Si aspetta che il primo si chiuda.
        if (this.newStopNoticed !== stop.id) this.log('AVVISO', `«Ultima etichetta» ${stop.id} in attesa: la pausa ${this.h.stopId} non è ancora chiusa.`);
        this.newStopNoticed = stop.id;
      } else {
        this.#markSeen(stop.id);
        this.#decide(stop, session, automatic);
      }
    }
    this.#evaluate();
  }

  /** Controllo a ogni ciclo, anche con il gestionale giù: i 60 s di tentativi per la ripresa. */
  tick() {
    if (!this.enabled || this.tryingSince === null) return;
    const h = this.h;
    if (!h || !h.mark || !MARKED.includes(h.state) || h.owed || h.inFlight) { this.tryingSince = null; return; }
    if (this.mono() - this.tryingSince >= RESUME_TRY_MS) this.#missed('etichetta-non-partita', `etichetta del prodotto dopo non inviata dopo ${Math.round(RESUME_TRY_MS / 1000)} s di tentativi`);
  }

  /**
   * Esito di un'etichetta (printer.#print): 'inviata', 'retry' (rifiutata prima del lavoro o errore prima dell'invio: la
   * stampa si riprova alla lettura seguente), 'failed' (non si riprova: esito incerto, non stampata, scaduta) o 'superata'
   * (non mandata: un invio più recente, la lavorazione chiusa o la stampa spenta mentre aspettava nella coda).
   */
  onLabelResult(sessionId, jobId, outcome) {
    if (outcome === 'inviata' && sessionId && !this.sent.includes(sessionId)) {
      this.sent = [...this.sent, sessionId].slice(-SENT_KEPT);
      this.store.setState('labelSentSessions', this.sent);
    }
    if (outcome === 'failed') this.failedJobs.add(jobId);
    const h = this.h;
    if (!this.enabled || !h) return;
    // Etichetta superata (invio più recente, lavorazione chiusa o stampa spenta) mentre aspettava nella coda: non è un esito
    // della Zebra. Conta solo se era l'invio atteso dopo Annulla (waitFor): lo decide #evaluate.
    if (outcome === 'superata') { this.#evaluate(jobId); return; }
    if (h.mark && MARKED.includes(h.state) && !h.owed && !h.inFlight) {
      const target = h.waitFor ? sessionId === h.waitFor : sessionId !== h.sessionId;
      if (!target) return;
      if (outcome === 'inviata') {
        // Etichetta di A attesa dopo Annulla (waitFor) uscita quando l'ultima lettura non ha più A attiva: è nella Zebra in
        // pausa e un ~PS la farebbe uscire sul primo cartone del prodotto dopo. Nessun ~PS: la ripresa la fa una persona.
        if (h.waitFor && this.lastRead?.session?.id !== h.waitFor) return this.#missedHeld(jobId);
        // Prima «inviata» dopo la pausa: ~PS subito dopo, in testa alla coda. Il segno si cancella all'esito del ~PS.
        this.tryingSince = null;
        this.#set({ owed: 'Ripresa' }, 'INFO', `«Ultima etichetta» ${h.stopId}: etichetta ${jobId} inviata, comando di ripresa (~PS) in coda.`, { keepMessage: true });
        this.host.enqueue('Ripresa', h.stopId, true);
      } else if (outcome === 'retry') {
        if (this.tryingSince === null) this.tryingSince = this.mono();
        else if (this.mono() - this.tryingSince >= RESUME_TRY_MS) this.#missed('etichetta-non-partita', `etichetta ${jobId} non inviata dopo ${Math.round(RESUME_TRY_MS / 1000)} s di tentativi`);
      } else this.#missed('etichetta-non-partita', `etichetta ${jobId} non partita o con esito incerto`);
    } else if (h.state === 'non-eseguita' && !h.cancelSeen && outcome === 'inviata' && sessionId !== h.sessionId) {
      // Nessun ~PP partito: la pausa, se c'è, l'ha messa una persona dopo E1, e la toglie una persona (E3, secondo testo).
      this.#set({ state: 'ferma-a-mano', cause: 'etichetta-partita', mark: false }, 'AVVISO', `«Ultima etichetta» ${h.stopId}: etichetta del prodotto dopo partita senza pausa del ponte. Se la Zebra è in pausa, la ripresa la fa una persona.`);
    }
  }

  /** Ricontrollo subito prima di un comando, quando tocca a lui nella coda. false = non si manda. */
  beforeCommand(command, stopId) {
    const h = this.h;
    if (!this.enabled || !h || h.stopId !== stopId) return false;
    if (command === 'Ripresa') {
      if (h.owed !== 'Ripresa' || !h.mark) { if (h.owed === 'Ripresa') this.#set({ owed: null }, null, null, { keepMessage: true }); return false; }
      // ~PS di Annulla rimasto in coda (dietro un controllo di stato o un invio) mentre una lettura mostra A chiusa: non parte,
      // decide la regola normale (l'#evaluate di quella lettura si è fermato sul ~PS dovuto).
      if (this.lastRead && this.#dropCancelResume(this.lastRead.session)) { this.#evaluate(); return false; }
      this.#set({ owed: null, inFlight: 'Ripresa' }, 'INFO', `«Ultima etichetta» ${stopId}: comando di ripresa (~PS) in invio.`, { keepMessage: true });
      return true;
    }
    if (h.owed !== 'Pausa') return false;
    const read = this.lastRead;
    const stop = read?.labelStop?.id === stopId ? read.labelStop : null;
    if (h.cancelSeen || stop?.cancelled) {
      this.#set({ state: 'annullata', cause: 'senza-comando', owed: null, mark: false, cancelSeen: true }, 'INFO', `«Ultima etichetta» ${stopId} annullata prima del comando di pausa: nessun comando mandato alla Zebra.`);
      return false;
    }
    const other = read?.session && read.session.id !== h.sessionId ? read.session : null;
    if (other && this.labelSent(other.id)) {
      this.#set({ state: 'superata', owed: null, mark: false }, 'INFO', `«Ultima etichetta» ${stopId} non eseguita: l'etichetta del prodotto dopo era già partita.`);
      return false;
    }
    // Segno di pausa messo prima dell'invio: da qui un'interruzione vale incerta.
    this.#set({ owed: null, inFlight: 'Pausa', mark: true }, 'INFO', `«Ultima etichetta» ${stopId}: comando di pausa (~PP) in invio.`, { keepMessage: true });
    return true;
  }

  /**
   * Comando non partito per un errore del ponte dopo il ricontrollo (per esempio lo stato non salvato): nessun byte è uscito.
   * Senza questa uscita lo stato resterebbe «in invio» in memoria e la pausa non avrebbe più uscite.
   */
  commandNotSent(command, stopId, why) {
    const h = this.h;
    if (!h || h.stopId !== stopId || h.inFlight !== command) return;
    this.afterCommand(command, stopId, 'non-partito', `errore del ponte prima dell'invio: ${String(why ?? '')}`);
  }

  /** Esito di un comando (commandOutcome), dopo l'invio. */
  afterCommand(command, stopId, outcome, message) {
    const h = this.h;
    if (!h || h.stopId !== stopId) return;
    const why = String(message ?? '').slice(0, 120);
    if (command === 'Ripresa') {
      if (outcome === 'inviata') {
        // annullata solo se il ~PS è quello di Annulla (regola 6 applicata con A attiva); dopo B è la ripresa normale.
        if (h.cancelResume) this.#set({ state: 'annullata', cause: 'ripresa-inviata', mark: false, inFlight: null, waitFor: null, waitJob: null, cancelResume: false }, 'INFO', `«Ultima etichetta» ${stopId} annullata: comando di ripresa (~PS) uscito dalla coda di Windows.`);
        else this.#set({ state: 'ripresa', cause: null, mark: false, inFlight: null, waitFor: null, waitJob: null, cancelResume: false }, 'INFO', `«Ultima etichetta» ${stopId}: comando di ripresa (~PS) uscito dalla coda di Windows dopo l'etichetta del prodotto dopo.`);
      } else this.#missed('ripresa-non-riuscita', `comando di ripresa non riuscito: ${why}`);
      return;
    }
    if (outcome === 'inviata') this.#set({ state: 'in-pausa', mark: true, inFlight: null, pausedSince: this.#serverIso() }, 'INFO', `«Ultima etichetta» ${stopId}: comando di pausa (~PP) uscito dalla coda di Windows. La Zebra si ferma dopo l'etichetta in corso.`);
    else if (outcome === 'incerta') this.#set({ state: 'incerta', mark: true, inFlight: null, pausedSince: this.#serverIso() }, 'ALLARME', `«Ultima etichetta» ${stopId}: comando di pausa con esito incerto (${why}). Guardare la spia PAUSE della Zebra.`);
    else this.#set({ state: 'non-eseguita', mark: false, inFlight: null }, 'ALLARME', `«Ultima etichetta» ${stopId} non eseguita: comando di pausa non partito (${why}). La Zebra non è ferma: guardare la spia PAUSE.`);
    if (this.h.cancelSeen) this.#applyCancel(this.lastRead?.session ?? null);
    this.#evaluate();
  }

  // --- interni ---------------------------------------------------------------------------------------------------------

  /** Scelta per uno stop nuovo (regola 3): annullato, superato, scaduto o da eseguire. */
  #decide(stop, session, automatic) {
    const base = { stopId: stop.id, sessionId: stop.sessionId, cause: null, mark: false, cancelSeen: Boolean(stop.cancelled), cancelResume: false, waitFor: null, waitJob: null, owed: null, inFlight: null };
    const other = session && session.id !== stop.sessionId ? session : null;
    this.tryingSince = null;
    // Decisione 3: annullato prima che il ponte lo leggesse. Registrato come annullata, senza comandi.
    if (stop.cancelled) return this.#set({ ...base, state: 'annullata', cause: 'senza-comando' }, 'INFO', `«Ultima etichetta» ${stop.id} annullata prima della lettura del ponte: nessun comando.`);
    if (!automatic) return this.#set({ ...base, state: 'non-eseguita' }, 'ALLARME', `«Ultima etichetta» ${stop.id} non eseguita: la stampa del ponte non è in modalità automatica. Nessun comando mandato alla Zebra.`);
    // Prima della scadenza: con l'etichetta di B già partita la Zebra stampa già B.
    if (other && this.labelSent(other.id)) return this.#set({ ...base, state: 'superata' }, 'INFO', `«Ultima etichetta» ${stop.id} non eseguita: l'etichetta del prodotto dopo era già partita.`);
    if (!(Date.parse(stop.notAfter) > this.#serverMs())) return this.#set({ ...base, state: 'non-eseguita' }, 'ALLARME', `«Ultima etichetta» ${stop.id} non eseguita: richiesta letta dopo la scadenza (${stop.notAfter}). Nessun comando mandato alla Zebra: guardare la spia PAUSE.`);
    // Un'etichetta della lavorazione fermata ancora in attesa si scarta prima del ~PP.
    this.host.dropLabels(stop.sessionId);
    this.#set({ ...base, state: 'in-corso', owed: 'Pausa' }, 'INFO', `«Ultima etichetta» ${stop.id}: comando di pausa (~PP) in coda${other ? `, poi l'etichetta di ${other.productCode ?? other.id} e il comando di ripresa` : ''}.`);
    this.host.enqueue('Pausa', stop.id, false);
  }

  /** Annulla letto per la prima volta (regola 6). */
  #cancel(session) {
    this.#set({ cancelSeen: true }, null, null, { keepMessage: true });
    const h = this.h;
    if (h.state === 'in-corso' && h.owed === 'Pausa' && this.host.dropCommand(h.stopId)) {
      this.#set({ state: 'annullata', cause: 'senza-comando', owed: null, mark: false }, 'INFO', `«Ultima etichetta» ${h.stopId} annullata: comando di pausa tolto dalla coda, nessun comando mandato alla Zebra.`);
      return;
    }
    if (h.inFlight === 'Pausa') return; // ~PP in invio: si aspetta l'esito (afterCommand)
    this.#applyCancel(session);
  }

  /**
   * Annulla da applicare (letto con il ~PP già uscito, oppure all'esito del ~PP che si aspettava). session = lavorazione
   * attiva nell'ultima lettura. Con il segno la regola 6 vale solo se è ancora la lavorazione dello stop (A): con A già
   * chiusa (Annulla, CHIUDI e avvio di B nello stesso intervallo di lettura, oppure con la rete giù) si segue la regola
   * normale di ripresa (regole 5 e 7): ~PS solo dopo la prima «inviata» di un'altra lavorazione, ferma-a-mano se la
   * lavorazione dopo non ha invio, in pausa finché non parte. Mai un ~PS mentre i cartoni di B non hanno l'etichetta di B.
   */
  #applyCancel(session) {
    const h = this.h;
    if (h.state === 'non-eseguita') {
      // Nessun comando partito dal ponte: annullata con qualunque lavorazione attiva (tabella degli stati).
      this.#set({ state: 'annullata', cause: 'senza-comando', mark: false }, 'INFO', `«Ultima etichetta» ${h.stopId} annullata: nessun comando mandato dal ponte (se la Zebra è in pausa l'ha messa una persona).`);
      return;
    }
    if (!h.mark || !MARKED.includes(h.state) || h.owed || h.inFlight || h.waitFor) return;
    if (session?.id !== h.sessionId) {
      this.log('INFO', `«Ultima etichetta» ${h.stopId}: Annulla letto con la lavorazione ${h.sessionId} già chiusa. Vale la ripresa normale: comando di ripresa solo dopo l'etichetta del prodotto dopo.`);
      return;
    }
    const job = session?.label?.job;
    if (session && this.#jobToSend(job)) {
      // Invio da fare nella stessa lettura (l'etichetta con il nuovo IDENT. creata da Annulla): prima l'invio, ~PS dopo «inviata».
      this.#set({ waitFor: session.id, waitJob: job.id, cancelResume: true }, 'INFO', `«Ultima etichetta» ${h.stopId} annullata: comando di ripresa dopo l'etichetta ${job.id}.`, { keepMessage: true });
      return;
    }
    this.#resumeAfterCancel();
  }

  /**
   * ~PS di Annulla (cancelResume) ancora da mandare, con una lettura in cui la lavorazione dello stop (A) non è più attiva
   * (B attiva, B manuale o nessuna lavorazione): il ~PS si toglie e non si manda niente. Un ~PS mandato prima dell'etichetta
   * di B farebbe uscire l'etichetta di A sui cartoni di B. true = ~PS tolto.
   * - Senza un invio di A atteso (waitFor): vale la regola normale di ripresa, come per l'Annulla letto con A già chiusa
   *   (#applyCancel): ~PS solo dopo la prima «inviata» di B, ferma-a-mano se la lavorazione dopo non ha invio, in pausa senza
   *   nessuna lavorazione.
   * - Con waitFor: il ~PS dovuto insieme a waitFor nasce solo da onLabelResult (#resumeAfterCancel azzera waitFor), quindi
   *   l'etichetta di A attesa (waitJob) è già «inviata» ed è nella Zebra in pausa: ripresa-mancata, come in onLabelResult.
   */
  #dropCancelResume(session) {
    const h = this.h;
    if (!h?.cancelResume || h.owed !== 'Ripresa' || session?.id === h.sessionId) return false;
    if (h.waitFor) { this.#missedHeld(h.waitJob); return true; }
    this.tryingSince = null;
    this.#set({ owed: null, cancelResume: false }, 'INFO', `«Ultima etichetta» ${h.stopId}: comando di ripresa di Annulla non mandato, la lavorazione ${h.sessionId} non è più attiva. Vale la ripresa normale: comando di ripresa solo dopo l'etichetta del prodotto dopo.`, { keepMessage: true });
    return true;
  }

  /** Annulla senza un invio da fare: ~PS senza etichetta nuova (regola 6, «altrimenti ~PS»). */
  #resumeAfterCancel() {
    this.tryingSince = null;
    this.#set({ owed: 'Ripresa', waitFor: null, waitJob: null, cancelResume: true }, 'INFO', `«Ultima etichetta» ${this.h.stopId} annullata: comando di ripresa (~PS) in coda.`, { keepMessage: true });
    this.host.enqueue('Ripresa', this.h.stopId, false);
  }

  /**
   * Invio ancora da fare: non già fatto (o in coda, o in invio) e, se non è ancora nella coda, non scaduto sull'ora del server.
   * Il gestionale rimanda l'ultimo invio anche scaduto (Annulla senza cambio di IDENT.): quello non parte più.
   */
  #jobToSend(job) {
    if (!job || typeof job.id !== 'string') return false;
    if (this.host.jobQueued(job.id)) return true; // la scadenza la ricontrolla printer.mjs subito prima dell'invio
    return this.host.jobPending(job.id) && Date.parse(job.notAfter) > this.#serverMs();
  }

  /**
   * Dopo ogni lettura, ogni esito del ~PP e ogni etichetta superata (doneJobId, già tolta dalla coda): lavorazione dopo senza
   * invio (regola 7), etichetta dopo già fallita, invio atteso dopo Annulla che non c'è più.
   */
  #evaluate(doneJobId = null) {
    const h = this.h;
    if (!h || h.owed || h.inFlight) return;
    const marked = h.mark && MARKED.includes(h.state);
    if (!marked && !(h.state === 'non-eseguita' && !h.cancelSeen)) return;
    const read = this.lastRead;
    const session = read?.session ?? null;
    const stop = read?.labelStop?.id === h.stopId ? read.labelStop : null;
    const other = session && session.id !== h.sessionId ? session : null;
    if (!h.waitFor && (stop?.next?.source === 'manual' || (other && !other.label?.job))) {
      // Lavorazione dopo manuale, o da contapezzi senza invio (stampa automatica spenta, modello non stampabile).
      this.#set({ state: 'ferma-a-mano', cause: 'senza-invio', mark: false }, 'AVVISO', `«Ultima etichetta» ${h.stopId}: la lavorazione dopo non manda l'etichetta alla Zebra. Nessun comando di ripresa: la ripresa la fa una persona.`);
      return;
    }
    if (!marked) return;
    const target = h.waitFor ? (session?.id === h.waitFor ? session : null) : other;
    const job = target?.label?.job;
    if (job && typeof job.id === 'string' && (this.failedJobs.has(job.id) || this.host.jobFailed(job.id))) return this.#missed('etichetta-non-partita', `etichetta ${job.id} già non partita o con esito incerto`);
    if (!h.waitFor) return;
    // Dopo Annulla si aspetta l'invio della stessa lavorazione (waitFor). Se non c'è più niente da mandare per lei (etichetta
    // superata, stampa spenta, ponte riavviato durante l'invio), la pausa non deve restare senza uscita.
    if ((job?.id !== doneJobId && this.#jobToSend(job)) || this.host.labelsQueued(h.waitFor, doneJobId)) return;
    if (target) return this.#resumeAfterCancel(); // la stessa lavorazione è attiva e non ha invii: ~PS senza etichetta nuova
    if (doneJobId && doneJobId === h.waitJob) {
      // L'etichetta attesa dopo Annulla è stata superata nella coda (lavorazione chiusa o invio più recente) senza che ne
      // uscisse un byte, e la lavorazione non è più attiva: la Zebra in pausa non ha etichette di A da stampare. Vale la
      // regola normale di ripresa, come per l'Annulla letto con A già chiusa.
      this.#set({ waitFor: null, waitJob: null, cancelResume: false }, 'INFO', `«Ultima etichetta» ${h.stopId}: etichetta ${doneJobId} non mandata, la lavorazione ${h.sessionId} non è più attiva. Vale la ripresa normale: comando di ripresa solo dopo l'etichetta del prodotto dopo.`, { keepMessage: true });
      return this.#evaluate();
    }
    // La lavorazione non è più attiva e la sua etichetta non è partita (o ha un esito incerto, o il ponte si è riavviato
    // durante l'invio: può essere nella Zebra in pausa): la ripresa la fa una persona (E2).
    this.#missed('etichetta-non-partita', `etichetta ${h.waitJob ?? 'attesa dopo Annulla'} non partita: lavorazione ${h.waitFor} non più attiva`);
  }

  #missed(cause, why) {
    const h = this.h;
    this.tryingSince = null;
    this.#set({ state: 'ripresa-mancata', cause, mark: false, owed: null, inFlight: null, waitFor: null, waitJob: null, cancelResume: false }, 'ALLARME', `«Ultima etichetta» ${h.stopId}: ${why}. Nessun comando di ripresa: la Zebra può essere ancora in pausa, la ripresa la fa una persona (spia PAUSE).`);
  }

  /**
   * L'etichetta di A attesa dopo Annulla (jobId) è uscita con A già chiusa (B attiva, B manuale o nessuna lavorazione): è
   * nella Zebra in pausa. Nessun ~PS, come per il riavvio durante quell'invio; cause ripresa-non-riuscita perché l'etichetta
   * è partita e a mancare è il comando di ripresa (con etichetta-non-partita la Linea chiederebbe di ristampare da
   * ZebraDesigner un'etichetta che invece è già nella Zebra).
   */
  #missedHeld(jobId) {
    this.#missed('ripresa-non-riuscita', `etichetta ${jobId ?? 'di Annulla'} nella Zebra in pausa con ${this.h.sessionId} già chiusa: alla ripresa esce per prima`);
  }

  #markSeen(id) {
    this.seen.add(id);
    const list = [...this.seen].slice(-SEEN_KEPT);
    this.seen = new Set(list);
    this.store.setState('labelStopsSeen', list);
  }

  #serverMs() { return this.now() + (this.skewKnown ? this.host.skewMs() : (this.h?.skewMs ?? 0)); }
  #serverIso() { return new Date(this.#serverMs()).toISOString(); }

  /** Cambio di stato salvato subito. message = text (per il registro del gestionale), level/text anche in ponte.log. */
  #set(patch, level, text, { keepMessage = false } = {}) {
    const prev = this.h ?? {};
    const next = { ...prev, ...patch };
    // Anche uno stop nuovo che parte nello stesso stato del precedente (annullata → annullata) ha la sua ora.
    const changed = next.state !== prev.state || next.stopId !== prev.stopId;
    next.at = changed || !prev.at ? this.#serverIso() : prev.at;
    // pausedSince: ora dell'esito del ~PP, solo negli stati con il segno; null negli altri, compreso in-corso.
    next.pausedSince = MARKED.includes(next.state) ? (patch.pausedSince ?? prev.pausedSince ?? null) : null;
    if (!keepMessage && text) next.message = String(text).slice(0, 200);
    next.skewMs = this.skewKnown ? this.host.skewMs() : (prev.skewMs ?? 0);
    this.h = next;
    this.store.setState('labelHalt', next);
    if (level && text) this.log(level, text);
  }
}
