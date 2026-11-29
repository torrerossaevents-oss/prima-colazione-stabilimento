/**
 * Righe dell'etichetta sulla pagina Linea: cosa deve fare l'operatore, confrontando l'invio del gestionale con quello
 * che il ponte dice di aver fatto. Solo lettura dello stato e del segnale del ponte.
 * Regola fissa: nessuna riga dice di stampare a mano mentre il ponte può ancora stampare lo stesso invio
 * (ponte che riprova o ponte muto prima di notAfter), altrimenti si avrebbero due etichette.
 */
import { LABEL_PRINTABLE, labelJobDue, type LabelJob, type Session, type SessionLabel, type State } from './domain.ts';
import type { LivePrinter } from './live.ts';

export type LabelLine = { text: string; tone: 'info' | 'ok' | 'amber' | 'bad' };
type PrinterJob = NonNullable<LivePrinter['lastJob']>;

/** Etichetta del ponte forse ferma nella coda di Windows (stessa frase del ponte). */
export const QUEUE_SUSPECT_TEXT = 'Un’etichetta del ponte può essere ferma nella coda di Windows: toglierla e non accendere la Zebra finché c’è un lavoro del ponte, anche «Eliminazione in corso».';
/** Con il ponte muto la stampa a mano aspetta notAfter: qui si dice solo di togliere l'etichetta ferma. */
export const QUEUE_SILENT_TEXT = 'C’è un’etichetta del ponte ferma nella coda di Windows: toglierla prima di accendere la Zebra.';
/** Un'etichetta del ponte è uscita dalla coda senza conferma (dal ponte 1.4.4, campo lateWarning). */
export const LATE_WARNING_TEXT = 'Un’etichetta del ponte è sparita dalla coda senza conferma: forse stampata in ritardo. Controllare l’etichetta sull’applicatore.';

/** hh:mm nell'ora italiana. */
export function hhmm(v: string): string {
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(d) : '—';
}

/**
 * Errore che il ponte riprova da solo finché vale l'invio: rifiutata prima di partire (RIFIUTATA) e ogni errore prima
 * della creazione del lavoro (cartella dei modelli non pronta, modello diverso, nome non valido), registrati come «errore».
 * Non si riprovano gli esiti dopo l'invio: «NON RAGGIUNGIBILE» (tolta o ferma in coda) ed «ESITO INCERTO».
 */
const refusedJob = (job: PrinterJob | null | undefined) => Boolean(job && job.result === 'errore' && !/NON RAGGIUNGIBILE|ESITO INCERTO|CODA BLOCCATA/.test(job.message ?? ''));
const pastDeadline = (serverTime: string | null | undefined, notAfter: string) => Boolean(serverTime && Date.parse(serverTime) > Date.parse(notAfter));

/**
 * «Il ponte riprova» solo se è vero: rifiutata prima di partire, proprio l'invio ancora aperto (labelJobDue) e prima
 * della sua scadenza sull'ora del server. Stessa regola per la riga dell'etichetta e per il riquadro «Ultima etichetta».
 */
export function labelRetrying(job: PrinterJob | null | undefined, due: LabelJob | null | undefined, serverTime: string | null | undefined): boolean {
  return Boolean(job && due && refusedJob(job) && job.id === due.id && !pastDeadline(serverTime, due.notAfter));
}

/** Riquadro «Ultima etichetta» dello stato del ponte. */
export function lastJobView(job: PrinterJob, due: LabelJob | null | undefined, serverTime: string | null | undefined): { text: string; tone: '' | 'warn' | 'bad' } {
  const retrying = labelRetrying(job, due, serverTime);
  const text = job.result === 'inviata' ? 'inviata' : job.result === 'anteprima' ? 'anteprima, non stampata' : job.result === 'scaduta' ? 'scaduta, non stampata'
    : refusedJob(job) ? (retrying ? 'non ancora partita, il ponte riprova' : 'non partita, non stampata')
    : job.result === 'incerta' ? 'esito incerto, guardare l’applicatore' : 'non inviata';
  const tone = job.result === 'inviata' || job.result === 'anteprima' ? '' : retrying || job.result === 'incerta' ? 'warn' : 'bad';
  return { text, tone };
}

/** Aggiunge, una sola volta, la frase dell'etichetta ferma nella coda; un tono blu o verde diventa ambra. */
function withQueue(printer: LivePrinter | null): (line: LabelLine) => LabelLine {
  if (!printer?.queueSuspect) return line => line;
  return line => ({ text: `${line.text} ${QUEUE_SUSPECT_TEXT}`, tone: line.tone === 'bad' ? 'bad' : 'amber' });
}

/**
 * Esito dell'ultima etichetta attesa per una lavorazione con stampa automatica.
 * Verde solo se è partita l'etichetta attuale; ambra quando va stampata da ZebraDesigner (anche se il ponte non può stamparla).
 */
export function labelProgress(label: SessionLabel, session: Session, state: State, printer: LivePrinter | null, serverTime: string | null, liveKnown: boolean, silent = false): LabelLine {
  const q = withQueue(printer);
  if (state.settings?.labelPrint !== 'automatica') return q({ text: 'stampa automatica spenta in Configurazione: si stampa da ZebraDesigner.', tone: 'info' });
  const expected = label.jobs.at(-1);
  const manual = q({ text: `etichetta attuale (IDENT. ${label.ident}) non inviata: stamparla da ZebraDesigner.`, tone: 'amber' });
  // Un invio creato prima dell'ultimo cambio di IDENT. non è quello attuale, anche se l'IDENT. è tornato uguale (A → B → A).
  const lastChange = session.identChanges?.at(-1)?.at;
  if (!expected || expected.ident !== label.ident || (lastChange && Date.parse(expected.at) < Date.parse(lastChange))) return manual;
  const last = printer?.lastJob ?? null;
  const due = labelJobDue(state, label, session);
  const until = hhmm(expected.notAfter);
  // Finché l'invio vale (notAfter) un ponte muto può ancora tornare e stamparlo: niente stampa a mano prima, o si avrebbero due etichette.
  const beforeDeadline = !pastDeadline(serverTime, expected.notAfter);
  const waitSilent: LabelLine = { text: `ponte non risponde: se torna entro le ${until} l’etichetta parte da sola, quindi non stamparla a mano prima. Dopo quell’ora, stamparla da ZebraDesigner (IDENT. ${expected.ident}).${printer?.queueSuspect ? ` ${QUEUE_SILENT_TEXT}` : ''}`, tone: 'amber' };
  if (last?.id === expected.id) {
    if (last.result === 'inviata') return q({ text: `etichetta inviata (IDENT. ${expected.ident}).`, tone: 'ok' });
    // In anteprima il ponte compone solo un file: l'etichetta va stampata a mano.
    if (last.result === 'anteprima') return q({ text: 'etichetta composta in anteprima sul PC, non stampata: stamparla da ZebraDesigner.', tone: 'amber' });
    // Rifiutata prima di partire (coda occupata, stampante non pronta): il ponte riprova da solo finché vale l'invio.
    if (labelRetrying(last, due, serverTime)) {
      if (silent) return waitSilent;
      // Etichetta ferma nella coda: il ponte riprova quando la coda è libera, quindi niente stampa a mano prima di notAfter.
      if (printer?.queueSuspect) return { text: `etichetta non ancora partita: un’etichetta del ponte è ferma nella coda di Windows. Toglierla (Annulla), poi accendere la Zebra: il ponte riprova da solo fino alle ${until}. Non stamparla da ZebraDesigner prima di quell’ora, a meno che non si spenga la stampa automatica in Configurazione.`, tone: 'amber' };
      return { text: `etichetta non ancora partita (${(last.message ?? '').replace(/^(?:RIFIUTATA|ERRORE):\s*/, '').slice(0, 120)}): il ponte riprova da solo fino alle ${until}, poi stamparla da ZebraDesigner.`, tone: 'amber' };
    }
    // Etichetta sparita dalla coda senza rimozione confermata (lateWarning): forse stampata in ritardo, non dire di stamparla.
    if (printer?.lateWarning && last.result !== 'inviata') return q({ text: 'forse stampata in ritardo: guardare l’etichetta sull’applicatore prima di ristamparla da ZebraDesigner.', tone: 'amber' });
    // Esito incerto: non si sa se l'etichetta è uscita. Si guarda l'applicatore prima di ristamparla.
    if (last.result === 'incerta') return q({ text: 'esito incerto: guardare se l’etichetta è uscita prima di ristamparla da ZebraDesigner.', tone: 'amber' });
    return q({ text: 'etichetta NON stampata: stampare da ZebraDesigner.', tone: 'bad' });
  }
  // Modello reso non stampabile o tolto dal catalogo dopo l'avvio: il ponte non riceve l'invio.
  if (!due) return manual;
  // Ponte che non risponde: prima di notAfter si aspetta, dopo si stampa a mano.
  if (silent && beforeDeadline) return waitSilent;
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
