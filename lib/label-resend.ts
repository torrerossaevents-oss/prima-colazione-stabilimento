/**
 * G3-3 «Rimanda etichetta» sulla pagina Linea (Teo, 11/12/2026: sì, anche per i ragazzi in linea; si pubblica spento).
 * Quando la pagina offre il pulsante. Il server controlla da solo interruttore, lavorazione, stampa automatica e ultimo invio
 * dovuto (production.labelResend in lib/domain.ts); qui si aggiungono le regole che dipendono dal ponte, per non fare doppioni:
 * - solo quando il ponte ha detto come è finito proprio l'ultimo invio (printer.lastJob con lo stesso id): mai mentre
 *   aspetta ancora il ponte, mentre il ponte lo riprova da solo o mentre lo sta mandando. Un invio rifiutato e poi scaduto
 *   non basta: il ponte 1.4.6 ricontrolla la scadenza solo prima di partire e l'invio può durare oltre un minuto; quando
 *   non lo sta mandando, alla prima lettura dopo la scadenza il ponte registra «scaduta» e il pulsante compare allora;
 * - mai con il ponte che non risponde, non in stampa automatica sul PC o con un'etichetta del ponte ferma nella coda;
 * - sì dopo «inviata», «scaduta» o un esito finale diverso (non stampata, tolta dalla coda, non riprova);
 * - sì con un esito incerto, un errore dopo l'invio (tolta dalla coda, coda bloccata, non raggiungibile) o «forse stampata
 *   in ritardo», ma la conferma dice che l'ultima potrebbe essere già uscita e chiede prima di guardare l'applicatore.
 * Testi e criteri sono la proposta della #79, da confermare con l'aggiunta del PC reparto.
 */
import { labelJobDue, type Session, type State } from './domain.ts';
import { labelRetrying, refusedJob } from './label-line.ts';
import type { LivePrinter } from './live.ts';

export type ResendOffer = { lastJobId: string; uncertain: boolean };

/** Il pulsante «Rimanda etichetta» per questa lavorazione, oppure null. */
export function resendOffer(state: State, session: Session, printer: LivePrinter | null, serverTime: string | null, silent: boolean): ResendOffer | null {
  if (state.settings?.labelResend !== true || session.status !== 'active' || session.source !== 'device') return null;
  const label = session.label; if (!label?.auto) return null;
  const due = labelJobDue(state, label, session); if (!due || label.jobs.at(-1)?.id !== due.id) return null;
  if (silent || !serverTime || !printer || printer.mode !== 'automatica' || printer.queueSuspect) return null;
  const last = printer.lastJob;
  if (!last || last.id !== due.id || refusedJob(last)) return null;
  if (labelRetrying(last, due, serverTime, printer.mode)) return null;
  const late = Boolean(printer.lateWarning?.at && Date.parse(printer.lateWarning.at) >= Date.parse(last.at ?? ''));
  // Ogni errore dopo l'invio (non riprovato e non «NON RIPROVA», che è prima dell'invio) può avere già dato i dati alla
  // Zebra: «tolta dalla coda», CODA BLOCCATA, NON RAGGIUNGIBILE (G3-1). Anche questi chiedono la conferma più forte.
  const sentError = last.result === 'errore' && !/^NON RIPROVA:/.test(last.message ?? '');
  const maybeOut = last.result === 'incerta' || late || sentError || /forse stampata in ritardo|ESITO INCERTO/.test(last.message ?? '');
  return { lastJobId: due.id, uncertain: maybeOut };
}

/** Testo della conferma: i dati fissati nella lavorazione, che il ponte stampa uguali, e un solo rimedio. */
export function resendConfirmText(session: Session, offer: ResendOffer): string {
  const label = session.label!;
  return `Rimandare l’etichetta di ${session.productCode} · Lotto ${label.lotText} · Scadenza ${label.expiryText} · IDENT. ${label.ident || '—'}?\n\n`
    + (offer.uncertain ? 'L’ultima ha un esito incerto e potrebbe essere già uscita: prima guarda l’applicatore.' : 'Prima guarda l’applicatore.')
    + '\n\n' + RESEND_ONE_WAY;
}

/**
 * Un solo rimedio, per non avere due etichette: rimandarla o stamparla a mano dal PC del reparto (parole di Teo del 15/12,
 * frase A; la riga dell'etichetta lo chiama ancora «ZebraDesigner», che è sul PC del reparto).
 */
export const RESEND_ONE_WAY = 'Usa un solo rimedio: o premi «Sì, rimanda» o la stampi a mano dal PC del reparto, non tutti e due.';
/** L'invio id di questa lavorazione è un «Rimanda etichetta» (per il riquadro «Guarda l'applicatore», che non nomina il pulsante). */
export function resentJob(session: Session, id: string): boolean {
  return session.label?.jobs.find(job => job.id === id)?.kind === 'rimanda';
}

export const RESEND_BUTTON = 'Rimanda etichetta';
export const RESEND_DONE = 'Etichetta rimandata al ponte';
/** Conferma chiusa da sola: esito del ponte, invio, lettura o impostazioni cambiati, o ritorno sulla pagina. Vale in ogni caso. */
export const RESEND_CLOSED = 'Conferma chiusa: guarda di nuovo la riga dell’etichetta prima di rimandarla.';
