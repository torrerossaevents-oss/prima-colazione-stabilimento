"use client";
/**
 * Finestra «Merce non partita» (flusso completo, pezzo F8b; progetto v2/v3/v4, correzione A7). Si apre dalla scheda
 * dell'ordine › Altro, solo per l'amministrazione (order.notLeft, F7), anche per chi ritira. Due strade:
 * - «Parte più tardi»: giorno e «dove resta la merce: in cella o sul camion»; l'avviso sulla catena del freddo si legge
 *   prima di salvare. In cella c'è «Stampa il cartello VENDUTA» (components/sold-sign.tsx): si stampa e basta;
 * - «Non parte più»: la merce torna nel suo lotto, bloccata; in TeamSystem il documento si annulla o si corregge.
 * Un solo POST per salvataggio (act della pagina, con il suo requestId). Le regole vere stanno nel dominio: qui si
 * dicono prima con lib/not-left-view.ts. Con un errore quello che è scritto resta.
 *
 * La pagina monta una volta NotLeftHost; la scheda dell'ordine la apre con openNotLeft(id), senza passare altre props.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from 'react';
import { CircleAlert, Printer, Snowflake, X } from 'lucide-react';
import { addDays, type Action, type NotLeftWhere, type Order, type State } from '../lib/domain';
import { coldText, lateExpiring, notLeftAction, notLeftExits, soldSignJob, type NotLeftExit, type SoldSignJob } from '../lib/not-left-view';
import SoldSignPrint from './sold-sign';

/* ----- Apertura dalla scheda dell'ordine: un solo ordine alla volta ----- */
let openId: string | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
/** Apre la finestra per l'ordine (scheda dell'ordine › Altro › «Merce non partita»). */
export function openNotLeft(orderId: string) { openId = orderId; emit(); }
function closeNotLeft() { openId = null; emit(); }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

type HostProps = {
  state: State; today: string; trial: boolean; busy: boolean; disabled: boolean; error?: string;
  onAction: (action: Action, message: string) => Promise<boolean>; onClearError: () => void;
};

/** Montata una volta nella pagina: mostra la finestra quando una scheda la apre. */
export function NotLeftHost(props: HostProps) {
  const id = useSyncExternalStore(subscribe, () => openId, () => null);
  const order = id ? props.state.orders.find(o => o.id === id) : undefined;
  // Un errore di prima (di un'altra operazione) non si mostra nella finestra appena aperta.
  const { onClearError } = props;
  useEffect(() => { if (id) onClearError(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!order) return null;
  return <OrderNotLeftDialog key={order.id} {...props} order={order} onClose={() => { closeNotLeft(); props.onClearError(); }}/>;
}

const nf = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const dm = (day: string) => day.slice(8, 10) + '/' + day.slice(5, 7);
const short = (id: string) => id.slice(0, 8).toUpperCase();
const WHERE_TEXT: Record<NotLeftWhere, string> = { cella: 'In cella', camion: 'Sul camion' };
/** Telefono o schermo stretto: pulsanti, scelte e campi di almeno 44 px (come le finestre di F5b, .fx-window). */
const NL_CSS = `
.not-left-exit ul { margin: 4px 0 0; padding-left: 20px; }
@media (max-width: 560px), (pointer: coarse) {
  .not-left-modal .button, .not-left-modal .segmented label, .not-left-modal .field input, .not-left-modal .field select, .not-left-modal .field textarea { min-height: 44px; }
  .not-left-modal .modal-close { min-width: 44px; min-height: 44px; }
}`;

function OrderNotLeftDialog({ state, order, today, trial, busy, disabled, error, onAction, onClose }: HostProps & { order: Order; onClose: () => void }) {
  const exits = useMemo(() => notLeftExits(order), [order]);
  const [n, setN] = useState(() => exits.at(-1)?.n ?? 0);
  const exit: NotLeftExit | undefined = exits.find(x => x.n === n) ?? exits.at(-1);
  const [mode, setMode] = useState<'' | 'later' | 'never'>('');
  const [day, setDay] = useState(() => addDays(today, 1));
  const [where, setWhere] = useState<'' | NotLeftWhere>('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(false);
  const [job, setJob] = useState<SoldSignJob | null>(null);
  // Funzione stabile: SoldSignPrint rimanda in stampa se cambia (un aggiornamento della pagina non deve ristampare).
  const signDone = useCallback(() => setJob(null), []);
  const sending = useRef(false);
  const ref = useRef<HTMLElement>(null);
  const lot = (id: string) => state.lots.find(l => l.id === id);
  const product = (id: string) => state.products.find(p => p.id === id);
  const lock = busy || disabled;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('select, input, textarea, button:not(.modal-close)')?.focus();
    return () => before?.focus();
  }, []);
  // Tab resta dentro la finestra (come la finestra principale della pagina).
  function trap(e: KeyboardEvent) {
    if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab' || !ref.current) return;
    const all = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href]')].filter(x => x.getClientRects().length);
    if (!all.length) return;
    const first = all[0]; const last = all.at(-1)!;
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  const sign = exit ? soldSignJob(state, order, exit, new Date().toISOString(), trial) : undefined;
  const printSign = () => { const j = exit ? soldSignJob(state, order, exit, new Date().toISOString(), trial) : undefined; if (j) setJob(j); };
  const expiring = exit && mode === 'later' ? lateExpiring(lot, product, exit, day) : [];
  const blocked = mode === 'later' ? exit?.laterBlock : mode === 'never' ? exit?.neverBlock : undefined;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!exit || lock || sending.current) return;
    const r = notLeftAction(order, exit, { mode, day, where, reason }, today);
    if ('error' in r) { setProblem(r.error); return; }
    setProblem(''); sending.current = true;
    try {
      const ok = await onAction(r.action, r.message);
      if (!ok) return;
      // In cella la finestra resta aperta con il cartello da stampare; negli altri casi si chiude.
      if (mode === 'later' && where === 'cella') setSaved(true); else onClose();
    } finally { sending.current = false; }
  }
  const lotsText = (x: NotLeftExit) => x.lots.map(q => { const l = lot(q.lotId); const p = product(l?.productId ?? ''); return `${p?.code ?? '—'} lotto ${l?.code ?? '—'} × ${nf(q.quantity)} ${p?.unit ?? ''}`.trim(); });
  const title = `Merce non partita – ${order.customer}`;
  return <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section ref={ref} className="modal not-left-modal" role="dialog" aria-modal="true" aria-labelledby="not-left-title" onKeyDown={trap}>
      <style>{NL_CSS}</style>
      <header><div><h2 id="not-left-title">{title}</h2><p>Ordine {short(order.id)}{exit ? ` · uscita ${exit.n} · ${exit.docText}` : ''}</p></div><button type="button" className="modal-close" aria-label="Chiudi la finestra Merce non partita" disabled={busy} onClick={onClose}><X size={20}/></button></header>
      {!exit ? <>
        <div className="panel-body stack"><p>Nessuna uscita di quest’ordine può avere «Merce non partita»: per le uscite con la consegna non riuscita, un reso o «Non parte più» già registrato la merce è partita oppure è già tornata.</p></div>
        <footer><button type="button" className="button secondary" onClick={onClose}>Chiudi</button></footer>
      </> : saved ? <>
        <div className="panel-body stack">
          <div className="notice" role="status"><Printer size={19} aria-hidden="true"/><div><p>Registrato: la merce parte il {exit.late ? dm(exit.late.day) : dm(day)} e resta in cella. Il magazzino non cambia: è già scaricata.</p><p>Stampa il cartello «VENDUTA» e mettilo sulla pedana, così in cella nessuno la prende per merce libera.</p></div></div>
          <SignNote job={sign}/>
        </div>
        <footer><button type="button" className="button secondary" onClick={onClose}>Chiudi</button><button type="button" className="button primary" disabled={!sign} onClick={printSign}><Printer size={16} aria-hidden="true"/>Stampa il cartello VENDUTA</button></footer>
      </> : <form onSubmit={e => { void submit(e); }} noValidate>
        <div className="panel-body stack">
          {(error || problem) && <div role="alert" className="alert-error"><CircleAlert size={19} aria-hidden="true"/><span>{problem || error}</span></div>}
          {exits.length > 1 && <label className="field"><span>Uscita</span><select value={exit.n} disabled={lock} onChange={e => { setN(Number(e.target.value)); setProblem(''); }}>{exits.map(x => <option key={x.n} value={x.n}>Uscita {x.n} · {x.docText}</option>)}</select></label>}
          <div className="not-left-exit">
            <p className="fix-head">Merce scaricata con {exit.docText}:</p>
            <ul>{lotsText(exit).map(t => <li key={t}>{t}</li>)}</ul>
          </div>
          {exit.late && <div className="notice amber"><Snowflake size={19} aria-hidden="true"/><div><p>Già registrato: parte il {dm(exit.late.day)}, {exit.late.where === 'cella' ? 'in cella' : 'sul camion'}. Motivo: {exit.late.reason}</p>{sign && <div className="page-actions"><button type="button" className="button secondary small" onClick={printSign}><Printer size={15} aria-hidden="true"/>Stampa il cartello VENDUTA</button></div>}</div></div>}
          <fieldset className="field segmented-field" disabled={lock}><legend>Che cosa succede alla merce</legend>
            <div className="segmented two" role="radiogroup" aria-label="Che cosa succede alla merce">
              {(['later', 'never'] as const).map(m => <label key={m} className={mode === m ? 'active' : ''}><input type="radio" name="notLeftMode" value={m} checked={mode === m} onChange={() => { setMode(m); setProblem(''); }}/>{m === 'later' ? 'Parte più tardi' : 'Non parte più'}</label>)}
            </div>
          </fieldset>
          {blocked && <p className="notice amber" role="status">{blocked}</p>}
          {mode === 'later' && !blocked && <>
            <div className="form-grid">
              <label className="field"><span>Giorno della partenza</span><input type="date" required min={today} max={addDays(today, 180)} value={day} disabled={lock} onChange={e => setDay(e.target.value)}/></label>
              <fieldset className="field segmented-field" disabled={lock}><legend>Dove resta la merce</legend>
                <div className="segmented two" role="radiogroup" aria-label="Dove resta la merce">
                  {(['cella', 'camion'] as const).map(w => <label key={w} className={where === w ? 'active' : ''}><input type="radio" name="notLeftWhere" value={w} checked={where === w} onChange={() => { setWhere(w); setProblem(''); }}/>{WHERE_TEXT[w]}</label>)}
                </div>
              </fieldset>
            </div>
            {where ? <div className="notice amber not-left-cold" role="note"><Snowflake size={19} aria-hidden="true"/><div><p>{coldText(where)}</p>{expiring.map(t => <p key={t}>{t}</p>)}</div></div>
              : expiring.length > 0 && <div className="notice amber" role="note"><CircleAlert size={19} aria-hidden="true"/><div>{expiring.map(t => <p key={t}>{t}</p>)}</div></div>}
            <p className="form-help">Nessun movimento: la merce resta scaricata dal magazzino. In TeamSystem correggi la data del trasporto (la voce resta in «Da correggere»).{where === 'cella' ? ' Dopo il salvataggio stampi il cartello VENDUTA per la pedana.' : ''}</p>
          </>}
          {mode === 'never' && !blocked && <div className="notice amber" role="note"><CircleAlert size={19} aria-hidden="true"/><div><p>La merce torna nel suo lotto, bloccata: prima di sbloccarla controlla la catena del freddo. In TeamSystem annulla {exit.docText} (o correggilo, se dentro c’è merce di altri ordini): la voce resta in «Da correggere».</p></div></div>}
          {mode && !blocked && <label className="field"><span>Motivo</span><textarea required maxLength={300} rows={2} value={reason} disabled={lock} onChange={e => setReason(e.target.value)} placeholder={mode === 'later' ? 'es. il cliente non è passato a ritirare' : 'es. il cliente ha annullato la consegna'}/></label>}
        </div>
        <footer><button type="button" className="button secondary" disabled={busy} onClick={onClose}>Indietro</button><button type="submit" className="button primary" disabled={lock || !mode || Boolean(blocked) || !reason.trim() || (mode === 'later' && (!where || !day))}>{busy ? 'Salvataggio…' : mode === 'never' ? 'Registra: non parte più' : 'Registra: parte più tardi'}</button></footer>
      </form>}
      <SoldSignPrint job={job} onDone={signDone}/>
    </section>
  </div>;
}

/** Cosa c'è sul cartello, in parole: si controlla prima di stampare. */
function SignNote({ job }: { job?: SoldSignJob }) {
  if (!job) return null;
  return <p className="form-help">Sul cartello: VENDUTA · {job.customer} · {job.doc} · parte il {job.day}. Si stampa e basta: non resta nessun file.</p>;
}
