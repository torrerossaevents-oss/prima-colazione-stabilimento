"use client";
/**
 * «Ultima etichetta» sulla pagina Linea (G4-2): il pulsante con la conferma (nella lavorazione in corso) e la riga
 * dell'avviso nella fascia degli avvisi (S1-S4, E1-E3) con «Annulla: non era l'ultima» e «Fatto». La logica e i testi
 * stanno in lib/last-label.ts; qui solo l'interfaccia. Ogni invio passa dal flusso della pagina (send): doppio invio
 * disattivato, errore mostrato senza cancellare niente.
 */
import { useEffect, useState } from 'react';
import { Check, CircleAlert, PauseCircle, X } from 'lucide-react';
import type { Action } from '../lib/domain';
import { LAST_LABEL_BACK, LAST_LABEL_BUTTON, LAST_LABEL_CANCEL, LAST_LABEL_CANCEL_TEXT, LAST_LABEL_CANCEL_YES, LAST_LABEL_CONFIRM_TEXT, LAST_LABEL_DONE, LAST_LABEL_RULE_TEXT, LAST_LABEL_YES, lastLabelCancelTitle, lastLabelConfirmTitle, type LastLabelAlert } from '../lib/last-label';

type Send = (a: Action, m: string) => Promise<boolean>;

/** Nome dell'operatore: quello ricordato dalla schermata di avvio (stessa chiave), altrimenti quello proposto. */
function useOperator(operatorKey: string, fallback: string) {
  const [operator, setOperator] = useState(fallback);
  useEffect(() => { try { const saved = localStorage.getItem(operatorKey); if (saved) queueMicrotask(() => setOperator(saved)); } catch { /* non ricordato */ } }, [operatorKey]);
  return [operator, setOperator] as const;
}

/** Pulsante «Ultima etichetta» con la conferma. visible: tutte le condizioni (lastLabelButtonVisible) e il permesso. */
export function LastLabelButton({ visible, sessionId, code, operator: proposed, operatorKey, busy, send }: { visible: boolean; sessionId: string; code: string; operator: string; operatorKey: string; busy: boolean; send: Send }) {
  const [open, setOpen] = useState(false);
  const [operator, setOperator] = useOperator(operatorKey, proposed);
  useEffect(() => { if (!visible) queueMicrotask(() => setOpen(false)); }, [visible]);
  if (!visible) return null;
  if (!open) return <button className="ipad-btn last-label-btn" disabled={busy} onClick={() => setOpen(true)}><PauseCircle size={22}/>{LAST_LABEL_BUTTON}</button>;
  return <div className="ipad-close last-label-confirm" role="dialog" aria-label={lastLabelConfirmTitle(code)}>
    <h2>{lastLabelConfirmTitle(code)}</h2>
    <p>{LAST_LABEL_CONFIRM_TEXT}</p>
    <p className="last-label-rule">{LAST_LABEL_RULE_TEXT}</p>
    <label className="ipad-field"><span>Operatore</span><input value={operator} onChange={e => setOperator(e.target.value)} placeholder="Nome di chi lavora sulla linea" autoComplete="name"/></label>
    <div className="ipad-row">
      <button className="ipad-btn" disabled={busy} onClick={() => setOpen(false)}>{LAST_LABEL_BACK}</button>
      <button className="ipad-btn primary" disabled={busy || !operator.trim()} onClick={() => void send({ type: 'production.labelLast', sessionId, operator: operator.trim() }, '"Ultima etichetta" richiesta').then(ok => { if (ok) setOpen(false); })}><Check size={22}/>{LAST_LABEL_YES}</button>
    </div>
  </div>;
}

/**
 * Riga dell'avviso nella fascia degli avvisi della Linea. Niente «Ho visto»: S1, S2 ed E1 cambiano da soli con il
 * ponte; E2 ed E3 finiscono solo con «Fatto». canCancel/canDone: il permesso del ruolo per le due azioni.
 */
export function LastLabelAlertRow({ alert, canCancel, canDone, operator: proposed, operatorKey, busy, send }: { alert: LastLabelAlert; canCancel: boolean; canDone: boolean; operator: string; operatorKey: string; busy: boolean; send: Send }) {
  const [asking, setAsking] = useState<'cancel' | 'done' | null>(null);
  const [operator, setOperator] = useOperator(operatorKey, proposed);
  const cancel = alert.canCancel && canCancel && alert.sessionId ? alert.sessionId : null;
  const done = alert.done && canDone ? alert.done : null;
  const shown = asking === 'cancel' && cancel ? 'cancel' : asking === 'done' && done ? 'done' : null;
  async function confirm() {
    const who = operator.trim(); if (!who) return;
    const ok = shown === 'cancel' && cancel ? await send({ type: 'production.labelLastCancel', sessionId: cancel, operator: who }, '"Ultima etichetta" annullata')
      : shown === 'done' && done ? await send({ type: 'production.labelLastDone', sessionId: done.sessionId, stopId: done.stopId, operator: who }, 'Avviso dell’etichettatrice chiuso') : false;
    if (ok) setAsking(null);
  }
  // «Fatto» con il nome già noto parte subito; senza nome chiede prima chi è.
  const tapDone = () => { if (operator.trim() && done) void send({ type: 'production.labelLastDone', sessionId: done.sessionId, stopId: done.stopId, operator: operator.trim() }, 'Avviso dell’etichettatrice chiuso'); else setAsking('done'); };
  return <div className={`line-alert last-label-alert ${alert.tone}`} data-kind={alert.kind}>
    <div className="line-alert-row">
      {alert.tone === 'green' ? <Check size={26} aria-hidden="true"/> : <CircleAlert size={26} aria-hidden="true"/>}
      <span className="line-alert-text">{alert.text}</span>
      {cancel && shown !== 'cancel' && <button className="ipad-btn" disabled={busy} onClick={() => setAsking('cancel')}>{LAST_LABEL_CANCEL}</button>}
      {done && shown !== 'done' && <button className="ipad-btn" disabled={busy} onClick={tapDone}><Check size={20}/>{LAST_LABEL_DONE}</button>}
    </div>
    {shown && <div className="last-label-ask">
      {shown === 'cancel' && <><p className="last-label-ask-title">{lastLabelCancelTitle(alert.code ?? '')}</p><p>{LAST_LABEL_CANCEL_TEXT}</p></>}
      <label className="ipad-field"><span>Operatore</span><input value={operator} onChange={e => setOperator(e.target.value)} placeholder="Nome di chi lavora sulla linea" autoComplete="name"/></label>
      <div className="ipad-row">
        <button className="ipad-btn" disabled={busy} onClick={() => setAsking(null)}><X size={20}/>{LAST_LABEL_BACK}</button>
        <button className="ipad-btn primary" disabled={busy || !operator.trim()} onClick={() => void confirm()}><Check size={20}/>{shown === 'cancel' ? LAST_LABEL_CANCEL_YES : LAST_LABEL_DONE}</button>
      </div>
    </div>}
  </div>;
}
