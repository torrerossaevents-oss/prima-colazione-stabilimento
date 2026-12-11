/**
 * Righe dell'etichetta sulla pagina Linea: cosa deve fare l'operatore, confrontando l'invio del gestionale con quello
 * che il ponte dice di aver fatto. Solo lettura dello stato e del segnale del ponte.
 * Regola fissa: nessuna riga dice di stampare a mano mentre il ponte può ancora stampare lo stesso invio
 * (ponte che riprova o ponte muto prima di notAfter), altrimenti si avrebbero due etichette.
 */
import { LABEL_PRINTABLE, activeSession, labelJobDue, type LabelJob, type Session, type SessionLabel, type State } from './domain.ts';
import type { LivePrinter } from './live.ts';

/** Riga dell'etichetta: mai verde (G3-1), un invio alla coda non dice che l'etichetta è uscita. */
export type LabelLine = { text: string; tone: 'info' | 'amber' | 'bad' };
type PrinterJob = NonNullable<LivePrinter['lastJob']>;

/** Etichetta del ponte forse ferma nella coda di Windows (stessa frase del ponte). */
export const QUEUE_SUSPECT_TEXT = 'Un’etichetta del ponte può essere ferma nella coda di Windows: toglierla e non accendere la Zebra finché c’è un lavoro del ponte, anche «Eliminazione in corso».';
/** Con il ponte muto la stampa a mano aspetta notAfter: qui si dice solo di togliere l'etichetta ferma, mai di stampare. */
export const QUEUE_SILENT_TEXT = 'C’è un’etichetta del ponte ferma nella coda di Windows: toglierla e accendere la Zebra solo quando nella coda non resta nessun lavoro del ponte, neanche «Eliminazione in corso».';
/** Un'etichetta del ponte è uscita dalla coda senza conferma (dal ponte 1.4.4, campo lateWarning). */
export const LATE_WARNING_TEXT = 'Un’etichetta del ponte è sparita dalla coda senza conferma: forse stampata in ritardo. Controllare l’etichetta sull’applicatore.';
/**
 * Riquadro dello stato del ponte con l'ultimo invio (G3-1, «parole vere»). La coda di Windows dice solo che i dati sono
 * usciti dal PC, non che l'etichetta è uscita dalla Zebra: un invio non è mai verde né «Pronta». «Ultima etichetta»
 * resta libero per G4. Il ponte 1.4.6 (STATO-PONTE.cmd e le sue due frasi) dice ancora «Ultima etichetta».
 */
export const LAST_SEND_BOX = 'Ultimo invio alla Zebra';
/** Mandata alla coda e tolta, o ferma nella coda (NON RAGGIUNGIBILE): «tolta dalla coda» non garantisce «non stampata». */
export const NOT_LEFT_TEXT = 'non partita: guarda l’applicatore; se manca, stampala da ZebraDesigner';

/** Le frasi del ponte 1.4.6 che rimandano al riquadro «Ultima etichetta» lo chiamano con il nome della pagina (G3-1). */
export function bridgeText(message: string): string {
  return message.replaceAll('(vedi «Ultima etichetta»)', `(vedi «${LAST_SEND_BOX}»)`);
}

/**
 * Ora di un invio già fatto: «alle 10:15», o «il 10/12 alle 18:20» se è di un altro giorno rispetto a now (ora italiana,
 * senza arrotondare). Testo vuoto se l'ora non è valida.
 */
export function sentWhen(at: string | null | undefined, now: number): string {
  const t = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(t)) return '';
  const day = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  const time = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(t));
  const d = day(t);
  return Number.isFinite(now) && d !== day(now) ? `il ${d.slice(8, 10)}/${d.slice(5, 7)} alle ${time}` : `alle ${time}`;
}

/** «Ultimo invio alla Zebra alle 10:15: guarda l’applicatore»: testo neutro per un'etichetta solo inviata alla coda. */
export function lastSendText(at: string | null | undefined, now: number): string {
  const when = sentWhen(at, now);
  return `${LAST_SEND_BOX}${when ? ` ${when}` : ''}: guarda l’applicatore`;
}

/**
 * Messaggio del ponte nel riquadro «Etichettatrice», con il nome nuovo del riquadro dell'ultimo invio. Subito dopo «tolta
 * dalla coda» (NON RAGGIUNGIBILE) la Zebra può avere già ricevuto i dati: si toglie «NON stampata» e si rimanda al riquadro
 * dell'ultimo invio, che dice cosa fare. Gli altri messaggi restano come li scrive il ponte.
 */
export function printerText(message: string): string {
  const text = bridgeText(message);
  return /NON RAGGIUNGIBILE/.test(text) && /tolta dalla coda, NON stampata/.test(text) ? `${text.replace(/,\s*NON stampata/, '')} Vedi «${LAST_SEND_BOX}».` : text;
}

/**
 * Riquadro «Etichettatrice» dello stato del ponte in parole semplici: ultimo invio, stampa spenta o problema. Un'etichetta
 * solo inviata alla coda non è mai verde né «Pronta» (G3-1): la coda di Windows dice solo che i dati sono usciti dal PC,
 * si guarda l'applicatore. La data dell'invio si confronta con l'ora del server dell'ultima lettura, se c'è.
 */
export function printerView(printer: LivePrinter, serverTime: string | null | undefined, browserNow = Date.now()): { tone: '' | 'ok' | 'bad'; text: string } {
  if (printer.mode === 'spenta') return { tone: '', text: 'Stampa spenta' };
  // In anteprima «pronta» vuol dire solo cartella dei modelli leggibile: non si invia niente alla Zebra.
  if (printer.state === 'pronta') return printer.mode === 'anteprima' ? { tone: 'ok', text: 'Pronta (solo anteprima, nessun invio)' } : { tone: '', text: lastSendText(printer.lastSentAt, confirmNow(serverTime, browserNow)) };
  // Windows dice «pronta» anche con la Zebra spenta: la conferma arriva solo da un'etichetta uscita dalla coda.
  if (printer.state === 'da-verificare') return { tone: '', text: 'Da verificare: la coda di Windows è libera, la stampante si conferma con la prima etichetta' };
  if (printer.state === 'in-verifica') return { tone: '', text: 'In verifica' };
  return { tone: 'bad', text: printer.message ? printerText(printer.message) : 'Non risponde' };
}

/**
 * hh:mm nell'ora italiana, arrotondata per eccesso al minuto: ogni uso è «fino alle» o «non prima delle», quindi
 * 09:10:37 si scrive 09:11 (con 09:10 alle 09:10:05 si riaccenderebbe mentre l'invio vale ancora). 09:10:00 resta 09:10.
 */
export function hhmm(v: string): string {
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(Math.ceil(t / 60_000) * 60_000)) : '—';
}

/**
 * Riga ambra a parte dell'avviso «forse stampata in ritardo», con l'ora dell'avviso (ora italiana con i secondi): dal
 * ponte 1.4.6 l'avviso resta 30 minuti anche dopo un'etichetta uscita (e il riquadro «Etichettatrice» torna a dire
 * l'ultimo invio), quindi è l'ora che dice se l'avviso è nuovo. Senza ora valida, niente ora; senza avviso, null.
 */
export function lateWarningText(w: { at: string | null } | null | undefined): string | null {
  if (!w) return null;
  const t = w.at ? Date.parse(w.at) : NaN;
  const when = Number.isFinite(t) ? `avviso delle ${new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(t))}; ` : '';
  return `${LATE_WARNING_TEXT} (${when}resta 30 minuti, anche dopo un’etichetta uscita)`;
}

/** Ora per la conferma dell'accensione: l'ora del server dell'ultima lettura, se c'è e valida, altrimenti del browser. */
export function confirmNow(serverTime: string | null | undefined, browserNow: number): number {
  const t = serverTime ? Date.parse(serverTime) : NaN;
  return Number.isFinite(t) ? t : browserNow;
}

/**
 * Avviso della conferma quando si accende la stampa automatica (L1, F17 aperta): con una lavorazione aperta e un invio
 * che riaccendendo tornerebbe valido, il ponte può stamparlo. now è l'ora del server dell'ultima lettura se c'è (confirmNow),
 * altrimenti quella del browser: mai le due nello stesso confronto. Testo vuoto se non serve.
 */
export function switchOnWarning(state: State, now: number): string {
  const run = activeSession(state);
  const due = run?.label ? labelJobDue({ ...state, settings: { ...state.settings, labelPrint: 'automatica' } }, run.label, run) : null;
  return due && Date.parse(due.notAfter) > now ? `C’è una lavorazione aperta con un invio valido fino alle ${hhmm(due.notAfter)}: accendendo ora il ponte può stamparlo. Se l’etichetta è già stata stampata da ZebraDesigner, non accendere prima di quell’ora.` : '';
}

/**
 * Errore che il ponte riprova da solo finché vale l'invio: rifiutata prima di partire (RIFIUTATA) e, dal ponte 1.4.4
 * (85c1c78), ogni «errore» prima della creazione del lavoro (cartella dei modelli non pronta, modello diverso, nome non
 * valido, composizione), registrati come «errore». Non si riprovano gli esiti dopo l'invio: «NON RAGGIUNGIBILE» (tolta o
 * ferma in coda) ed «ESITO INCERTO».
 */
const refusedJob = (job: PrinterJob | null | undefined) => Boolean(job && job.result === 'errore' && !notRetried(job) && !/NON RAGGIUNGIBILE|ESITO INCERTO|CODA BLOCCATA/.test(job.message ?? ''));
/**
 * Errore prima dell'invio che il ponte segna fatto e non riprova (proposta F1 (NON RIPROVA, ramo claude/ponte-1-4-6-proposta-20261129), non approvata da Teo): solo i
 * messaggi che iniziano con «NON RIPROVA:». I ponti 1.4.4, 1.4.5 e 1.4.6 non li scrivono mai, quindi con loro non cambia niente.
 */
const notRetried = (job: PrinterJob) => job.result === 'errore' && /^NON RIPROVA:/.test(job.message ?? '');
/** Mandata alla coda e poi tolta, o ferma nella coda (NON RAGGIUNGIBILE): la Zebra può avere già ricevuto i dati. */
const leftInQueue = (job: PrinterJob) => job.result === 'errore' && /NON RAGGIUNGIBILE/.test(job.message ?? '');
const pastDeadline = (serverTime: string | null | undefined, notAfter: string) => Boolean(serverTime && Date.parse(serverTime) > Date.parse(notAfter));
/** Causa dell'errore come la scrive il ponte (al massimo 200 caratteri), senza il prefisso. */
const causeOf = (job: PrinterJob) => (job.message ?? '').replace(/^(?:RIFIUTATA|ERRORE):\s*/, '').slice(0, 200);

/**
 * «Il ponte riprova» solo se è vero: ponte in stampa automatica sul PC (in anteprima o spento non stampa mai), rifiutata
 * prima di partire, proprio l'invio ancora aperto (labelJobDue) e prima della sua scadenza sull'ora del server.
 * Stessa regola per la riga dell'etichetta e per il riquadro «Ultimo invio alla Zebra».
 */
export function labelRetrying(job: PrinterJob | null | undefined, due: LabelJob | null | undefined, serverTime: string | null | undefined, mode: LivePrinter['mode'] | null | undefined): boolean {
  return Boolean(mode === 'automatica' && job && due && refusedJob(job) && job.id === due.id && !pastDeadline(serverTime, due.notAfter));
}

/** Riquadro «Ultimo invio alla Zebra» dello stato del ponte; mode è quello del ponte (printer.mode). */
export function lastJobView(job: PrinterJob, due: LabelJob | null | undefined, serverTime: string | null | undefined, mode: LivePrinter['mode'] | null | undefined): { text: string; tone: '' | 'warn' | 'bad' } {
  const retrying = labelRetrying(job, due, serverTime, mode);
  const text = job.result === 'inviata' ? 'inviata' : job.result === 'anteprima' ? 'anteprima, non stampata' : job.result === 'scaduta' ? 'scaduta, non stampata'
    : refusedJob(job) ? (retrying ? 'non ancora partita, il ponte riprova' : 'non partita, non stampata')
    : notRetried(job) ? 'non partita, non stampata'
    : job.result === 'incerta' ? 'esito incerto, guardare l’applicatore'
    : leftInQueue(job) ? NOT_LEFT_TEXT : 'non inviata';
  const tone = job.result === 'inviata' || job.result === 'anteprima' ? '' : retrying || job.result === 'incerta' ? 'warn' : 'bad';
  return { text, tone };
}

/**
 * Messaggio del ponte accanto al riquadro «Ultimo invio alla Zebra», con il nome nuovo del riquadro; null se non serve.
 * Dopo «tolta dalla coda» non si mostra: la pagina non ripete «NON stampata» come se fosse certo
 * (docs/ETICHETTE-ZEBRA.md, «Rischio che resta»). Con la coda bloccata si mostra (dice da dove toglierla).
 */
export function lastJobDetail(job: PrinterJob): string | null {
  return job.result !== 'inviata' && job.message && !(leftInQueue(job) && /NON stampata/.test(job.message)) ? bridgeText(job.message) : null;
}

/** Aggiunge, una sola volta, la frase dell'etichetta ferma nella coda; un tono blu diventa ambra. */
function withQueue(printer: LivePrinter | null): (line: LabelLine) => LabelLine {
  if (!printer?.queueSuspect) return line => line;
  return line => ({ text: `${line.text} ${QUEUE_SUSPECT_TEXT}`, tone: line.tone === 'bad' ? 'bad' : 'amber' });
}

/** Riga di oggi con la stampa automatica spenta in Configurazione. */
export const SWITCHED_OFF_TEXT = 'stampa automatica spenta in Configurazione: si stampa da ZebraDesigner.';

/**
 * Stampa automatica spenta in Configurazione (L1 e L2, ricontrollo del PC reparto del 29/11/2026). Lo spegnimento non
 * chiude l'invio già fatto: il ponte può avere già in invio l'etichetta (fine fino a circa 1-2 minuti dopo) e, riaccesa
 * prima di notAfter con la stessa lavorazione e lo stesso IDENT., stampa un invio non chiuso (decisione F17 di Teo
 * aperta: fino ad allora vale questo comportamento, con gli avvisi). expected è l'invio attuale (null se superato).
 * silent: ponte muto, «Ultimo invio alla Zebra» non si vede e si guarda l'applicatore. resend: riaccendendo ora, il gestionale
 * ridarebbe al ponte proprio questo invio (con un catalogo cambiato no: allora niente «Non riaccendere»).
 */
function switchedOff(expected: LabelJob | null, label: SessionLabel, last: PrinterJob | null, printer: LivePrinter | null, serverTime: string | null, silent: boolean, resend: boolean): LabelLine {
  const today: LabelLine = { text: SWITCHED_OFF_TEXT, tone: 'info' };
  if (!expected) return today;
  const same = last?.id === expected.id ? last : null;
  if (same?.result === 'inviata') return { text: `${lastSendText(same.at, confirmNow(serverTime, Date.parse(same.at ?? '')))} (IDENT. ${expected.ident}). Stampa automatica spenta in Configurazione: le prossime si stampano da ZebraDesigner.`, tone: 'info' };
  const lateAt = printer?.lateWarning?.at ?? null;
  const sentToQueue = same && (same.result === 'incerta' || (same.result === 'errore' && /NON RAGGIUNGIBILE/.test(same.message ?? '')));
  if (same && (same.result === 'incerta' || (lateAt && sentToQueue && (/forse stampata in ritardo/.test(same.message ?? '') || Date.parse(lateAt) >= Date.parse(same.at ?? ''))))) {
    return { text: `esito incerto: guardare se sull’applicatore c’è l’etichetta con IDENT. ${expected.ident} e lotto ${label.lotText} prima di stamparla da ZebraDesigner (stampa automatica spenta in Configurazione).`, tone: 'amber' };
  }
  const open = !last || last.id !== expected.id || refusedJob(last);
  if (printer?.mode === 'automatica' && !pastDeadline(serverTime, expected.notAfter) && open) {
    const look = silent
      ? `Il ponte non risponde e l’esito non si vede: dopo 2 minuti dallo spegnimento guardare se sull’applicatore c’è l’etichetta con IDENT. ${expected.ident} e lotto ${label.lotText} prima di stamparla da ZebraDesigner.`
      : `Prima aspettare 2 minuti dallo spegnimento e guardare «${LAST_SEND_BOX}»: il ponte può avere già in invio questa etichetta.`;
    const relight = resend ? ` Non riaccendere la stampa automatica prima delle ${hhmm(expected.notAfter)} con questa lavorazione aperta: il ponte la stamperebbe anche lui.` : '';
    return { text: `${SWITCHED_OFF_TEXT} ${look}${relight}`, tone: 'amber' };
  }
  return today;
}

/**
 * Esito dell'ultima etichetta attesa per una lavorazione con stampa automatica.
 * Mai verde (G3-1): un'etichetta inviata alla coda dice solo l'ora dell'invio e di guardare l'applicatore. Ambra quando
 * va stampata da ZebraDesigner (anche se il ponte non può stamparla).
 */
export function labelProgress(label: SessionLabel, session: Session, state: State, printer: LivePrinter | null, serverTime: string | null, liveKnown: boolean, silent = false): LabelLine {
  const q = withQueue(printer);
  const expected = label.jobs.at(-1);
  // Un invio creato prima dell'ultimo cambio di IDENT. non è quello attuale, anche se l'IDENT. è tornato uguale (A → B → A).
  const lastChange = session.identChanges?.at(-1)?.at;
  const current = Boolean(expected && expected.ident === label.ident && !(lastChange && Date.parse(expected.at) < Date.parse(lastChange)));
  const last = printer?.lastJob ?? null;
  if (state.settings?.labelPrint !== 'automatica') {
    // Riaccendendo ora, il gestionale ridarebbe al ponte lo stesso invio? (come la conferma dell'accensione)
    const resend = Boolean(current && labelJobDue({ ...state, settings: { ...state.settings, labelPrint: 'automatica' } }, label, session)?.id === expected!.id);
    return q(switchedOff(current ? expected! : null, label, last, printer, serverTime, silent, resend));
  }
  const manual = q({ text: `etichetta attuale (IDENT. ${label.ident}) non inviata: stamparla da ZebraDesigner.`, tone: 'amber' });
  if (!expected || !current) return manual;
  const due = labelJobDue(state, label, session);
  const until = hhmm(expected.notAfter);
  // Finché l'invio vale (notAfter) un ponte muto può ancora tornare e stamparlo: niente stampa a mano prima, o si avrebbero due etichette.
  const beforeDeadline = !pastDeadline(serverTime, expected.notAfter);
  // Ponte muto con l'ultima modalità anteprima (o spenta): se riparte in automatica prima di notAfter stampa lo stesso invio.
  const waitOther: LabelLine = { text: `ponte non risponde (ultima modalità: ${printer?.mode === 'anteprima' ? 'anteprima' : 'spenta'}): non stamparla a mano prima delle ${until}. Dopo quell’ora, stamparla da ZebraDesigner (IDENT. ${expected.ident}).${printer?.queueSuspect ? ` ${QUEUE_SILENT_TEXT}` : ''}`, tone: 'amber' };
  const otherMode = Boolean(printer && printer.mode !== 'automatica');
  const waitSilent: LabelLine = { text: `ponte non risponde: se torna entro le ${until} l’etichetta parte da sola, quindi non stamparla a mano prima. Dopo quell’ora, stamparla da ZebraDesigner (IDENT. ${expected.ident}).${printer?.queueSuspect ? ` ${QUEUE_SILENT_TEXT}` : ''}`, tone: 'amber' };
  if (last?.id === expected.id) {
    if (last.result === 'inviata') return q({ text: `${lastSendText(last.at, confirmNow(serverTime, Date.parse(last.at ?? '')))} (IDENT. ${expected.ident}).`, tone: 'info' });
    // In anteprima il ponte compone solo un file: l'etichetta va stampata a mano.
    if (last.result === 'anteprima') return q({ text: 'etichetta composta in anteprima sul PC, non stampata: stamparla da ZebraDesigner.', tone: 'amber' });
    // Rifiutata prima di partire (coda occupata, stampante non pronta, cartella o modello): il ponte in automatica riprova
    // da solo finché vale l'invio.
    if (labelRetrying(last, due, serverTime, printer?.mode)) {
      if (silent) return waitSilent;
      // Coda occupata da un'etichetta del ponte ferma: il ponte riprova quando la coda è libera, quindi niente stampa a mano
      // prima di notAfter. Solo per «RIFIUTATA:»; gli altri errori dicono la loro causa, con la frase della coda.
      if (printer?.queueSuspect && /^RIFIUTATA:/.test(last.message ?? '')) return { text: `etichetta non ancora partita: un’etichetta del ponte è ferma nella coda di Windows. Toglierla (Annulla) e accendere la Zebra solo quando nella coda non resta nessun lavoro del ponte, neanche «Eliminazione in corso»: il ponte riprova da solo fino alle ${until}. Non stamparla da ZebraDesigner prima di quell’ora, a meno che non si spenga la stampa automatica in Configurazione: dopo lo spegnimento aspettare 2 minuti e non riaccenderla prima delle ${until}.`, tone: 'amber' };
      return q({ text: `etichetta non ancora partita (${causeOf(last)}): il ponte riprova da solo fino alle ${until}, poi stamparla da ZebraDesigner.`, tone: 'amber' });
    }
    // «NON RIPROVA:»: il ponte ha segnato fatto questo invio e non lo stamperà più; si stampa subito e si avvisa l'amministrazione.
    if (notRetried(last)) return q({ text: `etichetta NON stampata (${(last.message ?? '').replace(/^NON RIPROVA:\s*/, '').slice(0, 200)}): il ponte non la riprova. Stamparla da ZebraDesigner (IDENT. ${expected.ident}) e avvisare l’amministrazione.`, tone: 'bad' });
    // Ponte muto, ultima modalità anteprima o spenta, prima di notAfter: ripartito in automatica stamperebbe lo stesso invio.
    if (refusedJob(last) && silent && beforeDeadline && otherMode) return waitOther;
    // Rifiutata con il ponte in anteprima o spento sul PC: il ponte non la stamperà, si stampa da ZebraDesigner.
    if (refusedJob(last) && printer && printer.mode !== 'automatica') return q({ text: `stampa del ponte ${printer.mode === 'anteprima' ? 'in anteprima' : 'spenta'} sul PC: stampare da ZebraDesigner (IDENT. ${expected.ident}).`, tone: 'amber' });
    // Etichetta mandata alla coda e sparita senza rimozione confermata (lateWarning): forse stampata in ritardo. Solo per un
    // invio partito (incerta o NON RAGGIUNGIBILE) e se l'avviso non è più vecchio di questo invio, o il ponte lo dice per lui.
    const lateAt = printer?.lateWarning?.at ?? null;
    const sentToQueue = last.result === 'incerta' || (last.result === 'errore' && /NON RAGGIUNGIBILE/.test(last.message ?? ''));
    if (lateAt && sentToQueue && (/forse stampata in ritardo/.test(last.message ?? '') || Date.parse(lateAt) >= Date.parse(last.at ?? ''))) return q({ text: `forse stampata in ritardo: guardare se sull’applicatore c’è l’etichetta con IDENT. ${expected.ident} e lotto ${label.lotText}; se manca, stamparla da ZebraDesigner.`, tone: 'amber' });
    // Esito incerto: non si sa se l'etichetta è uscita. Si guarda l'applicatore prima di ristamparla.
    if (last.result === 'incerta') return q({ text: 'esito incerto: guardare se l’etichetta è uscita prima di ristamparla da ZebraDesigner.', tone: 'amber' });
    // Errore prima dell'invio dopo notAfter: la causa resta scritta (per esempio il file del modello mancante).
    if (refusedJob(last)) return q({ text: `etichetta NON stampata (${causeOf(last)}): stampare da ZebraDesigner.`, tone: 'bad' });
    // Tolta dalla coda o ferma nella coda (NON RAGGIUNGIBILE): la Zebra può avere già ricevuto i dati, quindi niente
    // «NON stampata» come se fosse certo. L'azione resta quella di oggi: se manca, si stampa da ZebraDesigner.
    if (leftInQueue(last)) return q({ text: `${NOT_LEFT_TEXT} (IDENT. ${expected.ident}).`, tone: 'bad' });
    return q({ text: 'etichetta NON stampata: stampare da ZebraDesigner.', tone: 'bad' });
  }
  // Modello reso non stampabile o tolto dal catalogo dopo l'avvio: il ponte non riceve l'invio.
  if (!due) return manual;
  // Ponte che non risponde: prima di notAfter si aspetta, dopo si stampa a mano.
  if (silent && beforeDeadline) return otherMode ? waitOther : waitSilent;
  if (silent) return q({ text: `ponte non risponde e invio scaduto: stampare da ZebraDesigner (IDENT. ${expected.ident}).`, tone: 'amber' });
  // Un ponte che non stampa (versione vecchia, stampa spenta o in anteprima sul PC) non toglierebbe mai l'attesa.
  if (liveKnown && !printer) return { text: `il ponte non stampa etichette (versione vecchia o stampa spenta sul PC): stampare da ZebraDesigner (IDENT. ${expected.ident}).`, tone: 'amber' };
  if (printer && printer.mode !== 'automatica') return q({ text: `stampa del ponte ${printer.mode === 'anteprima' ? 'in anteprima' : 'spenta'} sul PC: stampare da ZebraDesigner (IDENT. ${expected.ident}).`, tone: 'amber' });
  if (!beforeDeadline) return q({ text: `invio scaduto senza conferma dal ponte: stampare da ZebraDesigner (IDENT. ${expected.ident}).`, tone: 'amber' });
  return q({ text: `etichetta in attesa del ponte (IDENT. ${expected.ident}).`, tone: 'info' });
}

/** Riga dell'etichetta nel riquadro della lavorazione in corso, oppure null senza etichetta. */
export function sessionLabelLine(session: Session, state: State, printer: LivePrinter | null, serverTime: string | null, liveKnown: boolean, silent = false): LabelLine | null {
  const label = session.label;
  if (!label) return null;
  const q = withQueue(printer);
  if (!LABEL_PRINTABLE.includes(label.status)) return q({ text: 'da stampare da ZebraDesigner (modello bloccato o mancante).', tone: 'amber' });
  if (label.fileMismatch) return q({ text: 'file caricato diverso dal catalogo: stampare da ZebraDesigner e rifare il catalogo sul PC del reparto.', tone: 'amber' });
  if (label.auto) return labelProgress(label, session, state, printer, serverTime, liveKnown, silent);
  return q({ text: 'stampa automatica spenta: si stampa da ZebraDesigner come oggi.', tone: 'info' });
}
