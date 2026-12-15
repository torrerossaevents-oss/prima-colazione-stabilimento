/**
 * G3-3 «Rimanda etichetta» sulla pagina Linea (Teo, 11/12/2026: sì, anche per i ragazzi in linea; si pubblica spento).
 * Quando la pagina offre il pulsante. Il server controlla da solo interruttore, lavorazione, stampa automatica e ultimo invio
 * (production.labelResend in lib/domain.ts); qui si aggiungono le regole che dipendono dal ponte, per non fare doppioni:
 * - mai mentre l'ultimo invio aspetta ancora il ponte o il ponte lo riprova da solo (fino a notAfter);
 * - mai con il ponte che non risponde, non in stampa automatica sul PC o con un'etichetta del ponte ferma nella coda;
 * - sì dopo «inviata», dopo un esito finale diverso (non stampata, tolta dalla coda, non riprova) o a invio scaduto;
 * - sì con un esito incerto o «forse stampata in ritardo», ma la conferma chiede prima di guardare l'applicatore.
 * Testi e criteri sono la proposta della #79, da confermare con l'aggiunta del PC reparto.
 */
import { labelJobDue, type Session, type State } from './domain.ts';
import { labelRetrying } from './label-line.ts';
import type { LivePrinter } from './live.ts';

export type ResendOffer = { lastJobId: string; uncertain: boolean };

/** Il pulsante «Rimanda etichetta» per questa lavorazione, oppure null. */
export function resendOffer(state: State, session: Session, printer: LivePrinter | null, serverTime: string | null, silent: boolean): ResendOffer | null {
  if (state.settings?.labelResend !== true || session.status !== 'active' || session.source !== 'device') return null;
  const label = session.label; if (!label?.auto) return null;
  const due = labelJobDue(state, label, session); if (!due || label.jobs.at(-1)?.id !== due.id) return null;
  if (silent || !serverTime || !printer || printer.mode !== 'automatica' || printer.queueSuspect) return null;
  const last = printer.lastJob;
  const expired = Date.parse(serverTime) > Date.parse(due.notAfter);
  if (!last || last.id !== due.id) return expired ? { lastJobId: due.id, uncertain: false } : null;
  if (labelRetrying(last, due, serverTime, printer.mode)) return null;
  const late = Boolean(printer.lateWarning?.at && Date.parse(printer.lateWarning.at) >= Date.parse(last.at ?? ''));
  return { lastJobId: due.id, uncertain: last.result === 'incerta' || late || /forse stampata in ritardo/.test(last.message ?? '') };
}

/** Testo della conferma: i dati fissati nella lavorazione, che il ponte stampa uguali. */
export function resendConfirmText(session: Session, offer: ResendOffer): string {
  const label = session.label!;
  return `Rimandare l’etichetta di ${session.productCode} · Lotto ${label.lotText} · Scadenza ${label.expiryText} · IDENT. ${label.ident || '—'}?\n\n`
    + (offer.uncertain ? 'L’ultima ha un esito incerto e potrebbe essere già uscita: prima guarda l’applicatore.' : 'Prima guarda l’applicatore.');
}

export const RESEND_BUTTON = 'Rimanda etichetta';
export const RESEND_DONE = 'Etichetta rimandata al ponte';
