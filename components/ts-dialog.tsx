'use client';
/**
 * Finestra «TeamSystem» (TeamSystem Azienda Cloud, decisione di Teo dell'11/12/2026: «il DDT deve passare tutti i dati a
 * teamsystem… l'amministratore fa come revisore e la manda»). Tre schede:
 * - «Da passare»: per ogni pronto senza documento la scheda con «Copia» e «Copia tutto», il CSV e il file BOLSEQ per
 *   IMPASCII (spento finché il Test in TeamSystem non va bene, e sempre in prova); un solo ts.send per gruppo di documenti,
 *   e il file si scarica solo dopo che il passaggio è registrato;
 * - «In TeamSystem»: i documenti passati senza numero, con il numero scritto a mano (ts.issue) o «Annulla il passaggio»;
 * - «Fine giornata»: i cinque elenchi del controllo di fine giornata;
 * - «Da correggere»: i promemoria che restano (giro 1): annullati, spostati, partiti diversi, resi; si chiudono con
 *   «Fatto» e il motivo (solo amministrazione, ts.fixDone).
 * Nessuna lettura del server e nessun aggiornamento periodico: usa lo stato della pagina. Questa finestra non stampa.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, ClipboardCopy, Download, FileText, X } from 'lucide-react';
import { DOC_KIND_NAMES, docReference, type Action, type DocKind, type Order, type State, type TsFix } from '../lib/domain';
import { bollaDrafts, type BollaDraft } from '../lib/bolla';
import { eveningCheck, EVENING_LISTS, tsState } from '../lib/ts-flow';
import { BOLSEQ_FORMATO, bolseqBytes, bolseqFile } from '../lib/teamsystem-bolseq';
import { BOLSEQ_LAST_KEY, bolseqAgainQuestion, bolseqLastText, copiaTutto, ddtCsv, exportFileName, rowValues, schedaVoci, TS_IMPASCII_PROMEMORIA, TS_RIGHE_COLONNE } from '../lib/teamsystem-export';
import { downloadBytes } from '../lib/catalog-io';

type Tab = 'passare' | 'sistema' | 'sera' | 'correggere';
export type TsRequest = { orderIds?: string[]; tab?: 'correggere' };
type Props = {
  state: State; today: string; trial: boolean; isAdmin: boolean; request: TsRequest; busy: boolean; disabled: boolean; error?: string;
  onAction: (action: Action, message: string, options?: { keepOpen?: boolean }) => Promise<boolean>; onClose: () => void; onOpenOrder?: (orderId: string) => void;
};

export const TS_FILE_OFF_TEXT = 'Prima l’amministrazione prova il file in TeamSystem con «Test» = Sì, poi lo accende in Configurazione.';
export const TS_FILE_TRIAL_TEXT = 'In prova il file non si scarica: importato per errore senza Test, in TeamSystem consumerebbe un numero vero e creerebbe un cliente finto.';
export const TS_FILE_NOT_SENT_TEXT = 'Il file non è stato scaricato: il passaggio a TeamSystem non risulta registrato. Leggi il messaggio in alto e riprova.';
export const TS_FILE_NOT_SAVED_TEXT = 'Il passaggio è registrato ma il browser non ha scaricato il file: annulla il passaggio nella scheda «In TeamSystem» e riprova, oppure usa «Copia».';
export const TS_SECOND_PERSON_TEXT = 'In TeamSystem una seconda persona dell’ufficio deve poter emettere i documenti: controllate che ci sia (consiglio del commercialista).';

const dmy = (day: string) => day.split('-').reverse().join('/');
const short = (id: string) => id.slice(0, 8).toUpperCase();
const timeText = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso)).replace(', ', ' alle ');

/** Ordini pronti senza documento da passare: mai passati, oppure passati e cambiati prima dell'emissione. */
export function tsToPass(state: Pick<State, 'orders'>): Order[] {
  return state.orders.filter(o => o.status === 'prepared' && (tsState(o) === 'nessuno' || (tsState(o) === 'da-rifare' && !o.ts?.number)));
}
/** Documenti in TeamSystem senza numero (o con il numero da confermare dopo un cambio del pronto), uno per riferimento PC. */
export function tsWaiting(state: Pick<State, 'orders'>): { ref: string; orders: Order[]; confirm: boolean }[] {
  const out = new Map<string, { ref: string; orders: Order[]; confirm: boolean }>();
  for (const o of state.orders) {
    const st = tsState(o); if (!o.ts || (st !== 'passato' && !(st === 'da-rifare' && o.ts.number))) continue;
    const g = out.get(o.ts.ref) ?? { ref: o.ts.ref, orders: [], confirm: false };
    g.orders.push(o); g.confirm ||= st === 'da-rifare'; out.set(o.ts.ref, g);
  }
  return [...out.values()];
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const area = document.createElement('textarea'); area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
    document.body.appendChild(area); area.select(); const ok = document.execCommand('copy'); area.remove(); return ok;
  }
}

/** Pulsante «Copia»: «Copiato» per due secondi dopo il clic. */
function CopyButton({ text, label, children = 'Copia', className = 'button ghost small ts-copy', iconOnly = false }: { text: string; label: string; children?: string; className?: string; iconOnly?: boolean }) {
  const [done, setDone] = useState(false);
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(false), 2000); return () => clearTimeout(t); }, [done]);
  return <button type="button" className={className} aria-label={done ? `${label}: copiato` : `Copia ${label}`} disabled={!text} onClick={() => { void copyText(text).then(ok => setDone(ok)); }}>
    {done ? <Check size={15} aria-hidden="true"/> : <ClipboardCopy size={15} aria-hidden="true"/>}{done ? 'Copiato' : iconOnly ? null : children}
  </button>;
}

function download(name: string, text: string) { downloadBytes(name, new TextEncoder().encode(text), 'text/csv;charset=utf-8'); }

function DraftCard({ draft, chosen, onChoose, kind, onKind, refusals, notes, isAdmin, trial, lock }: { draft: BollaDraft; chosen: boolean; onChoose: (v: boolean) => void; kind: DocKind; onKind: (k: DocKind) => void; refusals: string[]; notes: string[]; isAdmin: boolean; trial: boolean; lock: boolean }) {
  const voci = schedaVoci(draft);
  const warnings = draft.warnings.filter(w => !(/partita IVA/i.test(w) && [...refusals, ...notes].some(r => /partita IVA/i.test(r))));
  const titleId = `ts-draft-${draft.id.replace(/[^A-Za-z0-9-]/g, '')}`;
  return <article className="ts-draft" aria-labelledby={titleId}>
    <header className="ts-draft-head">
      <label className="check-label ts-draft-pick"><input type="checkbox" checked={chosen} disabled={lock} onChange={e => onChoose(e.target.checked)}/><span className="sr-only">Scegli </span><span id={titleId} className="ts-draft-title">{draft.customer.name}</span></label>
      <p className="ts-draft-sub">Ordine {draft.orderIds.map(short).join(', ')} · uscita {draft.n} · rif. {draft.ref}</p>
      {isAdmin && <div className="segmented two ts-kind" role="radiogroup" aria-label={`Documento per ${draft.customer.name}`}>{(['DDT', 'FA'] as const).map(k => <label key={k} className={kind === k ? 'active' : ''}><input type="radio" name={`${titleId}-kind`} checked={kind === k} disabled={lock} onChange={() => onKind(k)}/>{DOC_KIND_NAMES[k]}</label>)}</div>}
    </header>
    {/* Giro 4 (punto 16): la mancanza di partita IVA e codice fiscale si dice una volta sola, nel riquadro del file. */}
    {warnings.length > 0 && <div className="notice amber"><CircleAlert size={19} aria-hidden="true"/><div>{warnings.map(w => <p key={w}>{w}</p>)}</div></div>}
    {refusals.length > 0 && <div className="notice amber ts-refusal"><CircleAlert size={19} aria-hidden="true"/><div><p>Non va nel file per TeamSystem:</p>{refusals.map(w => <p key={w}>{w}</p>)}</div></div>}
    {notes.length > 0 && <div className="notice amber"><CircleAlert size={19} aria-hidden="true"/><div><p>Nel file per TeamSystem:</p>{notes.map(w => <p key={w}>{w}</p>)}</div></div>}
    <dl className="ts-fields">{voci.map(v => <div key={v.key} className="ts-field"><dt>{v.label}</dt><dd>{v.value || <span className="ts-missing">non c’è</span>}</dd><div className="ts-field-copy">{v.value ? <CopyButton text={v.value} label={v.label}/> : null}</div></div>)}</dl>
    <div className="table-scroll"><table className="data-table ts-rows">
      <thead><tr><th className="num">N.</th>{TS_RIGHE_COLONNE.map(c => <th key={c} className={c === 'Quantità' ? 'num' : undefined}>{c}</th>)}<th><span className="sr-only">Copia la riga</span></th></tr></thead>
      <tbody>{draft.rows.map((r, i) => { const values = rowValues(r); return <tr key={r.lotId}>
        <td className="num">{i + 1}</td>
        {values.map((v, k) => <td key={k} className={k === 2 ? 'num' : undefined}><span className="ts-cell">{v || '—'}{k !== 1 && v ? <CopyButton text={k === 2 ? String(r.unit === 'CRT' ? r.quantity : r.cartons) : v} label={`${TS_RIGHE_COLONNE[k].toLowerCase()}, riga ${i + 1}`} className="ts-copy-icon" iconOnly/> : null}</span></td>)}
        <td><CopyButton text={values.join('\t')} label={`riga ${i + 1}`}>Copia la riga</CopyButton></td>
      </tr>; })}</tbody>
    </table></div>
    <div className="ts-draft-actions">
      <CopyButton text={copiaTutto({ ...draft, kind, kindName: DOC_KIND_NAMES[kind] })} label={`tutto per ${draft.customer.name}`} className="button secondary small">Copia tutto</CopyButton>
      <button type="button" className="button ghost small" onClick={() => download(exportFileName({ draft }, trial), ddtCsv([{ ...draft, kind, kindName: DOC_KIND_NAMES[kind] }]))}><Download size={15} aria-hidden="true"/>CSV di quest’uscita</button>
    </div>
  </article>;
}

function WaitingCard({ group, today, isAdmin, lock, onAction }: { group: { ref: string; orders: Order[]; confirm: boolean }; today: string; isAdmin: boolean; lock: boolean; onAction: Props['onAction'] }) {
  const ts = group.orders[0].ts!;
  const [mode, setMode] = useState<'' | 'numero' | 'annulla'>('');
  const [kind, setKind] = useState<DocKind>(ts.kind);
  const [number, setNumber] = useState(ts.number ?? '');
  const [day, setDay] = useState(ts.date ?? today);
  const [reason, setReason] = useState('');
  const issued = ts.number && ts.date ? docReference({ kind: ts.kind, number: ts.number, date: ts.date }) : '';
  const id = `ts-wait-${ts.ref.replace(/[^A-Za-z0-9]/g, '')}`;
  async function issue() {
    if (!number.trim() || !day) return;
    await onAction({ type: 'ts.issue', entries: [{ ref: ts.ref, kind, number: number.trim(), date: day }], source: 'mano' }, `Numero registrato: ${DOC_KIND_NAMES[kind]} ${number.trim()} del ${dmy(day)}`, { keepOpen: true });
  }
  async function cancel() {
    if (issued && !reason.trim()) return;
    await onAction({ type: 'ts.cancel', orderIds: group.orders.map(o => o.id), ...(reason.trim() ? { reason: reason.trim() } : {}) }, 'Passaggio a TeamSystem annullato', { keepOpen: true });
  }
  return <article className="ts-wait" aria-labelledby={id}>
    <div className="ts-wait-head">
      <div><h4 id={id}>{group.orders[0].customer}</h4><p>{DOC_KIND_NAMES[ts.kind]} · rif. {ts.ref} · ordine {group.orders.map(o => short(o.id)).join(', ')}{ts.sentAt ? ` · passato il ${timeText(ts.sentAt)}` : ''}</p></div>
      <span className={'chip ' + (group.confirm ? 'amber' : 'blue')}>{group.confirm ? 'Da confermare' : 'In TeamSystem'}</span>
    </div>
    {group.confirm && <div className="notice amber"><CircleAlert size={19} aria-hidden="true"/><div><p>Il pronto è cambiato dopo l’emissione {issued ? `del ${issued}` : ''}: correggi il documento in TeamSystem, poi conferma il numero.</p></div></div>}
    {isAdmin && !mode && <div className="ts-wait-actions">
      <button type="button" className="button secondary small" disabled={lock} onClick={() => setMode('numero')}>{group.confirm ? 'Conferma il numero' : 'Scrivi il numero a mano'}</button>
      <button type="button" className="button ghost small" disabled={lock} onClick={() => setMode('annulla')}>Annulla il passaggio</button>
    </div>}
    {mode === 'numero' && <form className="ts-number" onSubmit={e => { e.preventDefault(); void issue(); }}>
      <div className="segmented two" role="radiogroup" aria-label="Tipo di documento">{(['DDT', 'FA'] as const).map(k => <label key={k} className={kind === k ? 'active' : ''}><input type="radio" name={`${id}-kind`} checked={kind === k} disabled={lock} onChange={() => setKind(k)}/>{DOC_KIND_NAMES[k]}</label>)}</div>
      <label className="field"><span>Numero di TeamSystem</span><input value={number} onChange={e => setNumber(e.target.value)} required maxLength={20} inputMode="text" autoFocus placeholder="es. 128" disabled={lock}/></label>
      <label className="field"><span>Data del documento</span><input type="date" value={day} max={today} onChange={e => setDay(e.target.value)} required disabled={lock}/></label>
      <div className="ts-number-actions"><button type="button" className="button ghost small" disabled={lock} onClick={() => setMode('')}>Indietro</button><button type="submit" className="button primary small" disabled={lock || !number.trim() || !day}>{lock ? 'Salvataggio…' : 'Registra il numero'}</button></div>
    </form>}
    {mode === 'annulla' && <form className="ts-number" onSubmit={e => { e.preventDefault(); void cancel(); }}>
      <label className="field ts-reason"><span>Motivo{issued ? '' : ' (facoltativo)'}</span><textarea rows={2} value={reason} maxLength={300} required={Boolean(issued)} onChange={e => setReason(e.target.value)} disabled={lock}/></label>
      {issued && <p className="form-help">Il {issued} resta in TeamSystem: annullalo lì.</p>}
      <div className="ts-number-actions"><button type="button" className="button ghost small" disabled={lock} onClick={() => setMode('')}>Indietro</button><button type="submit" className="button secondary small" disabled={lock || Boolean(issued && !reason.trim())}>Annulla il passaggio</button></div>
    </form>}
  </article>;
}

/** Una voce di «Da correggere in TeamSystem»: testo, quando, ordine; «Fatto» chiede il motivo (amministrazione). */
function FixCard({ fix, isAdmin, lock, onAction, onOpenOrder }: { fix: TsFix; isAdmin: boolean; lock: boolean; onAction: Props['onAction']; onOpenOrder?: (orderId: string) => void }) {
  const [open, setOpen] = useState(false); const [reason, setReason] = useState('');
  return <li className="ts-fix">
    <div className="ts-fix-text"><span>{fix.text}</span><small>{fix.customer ? `${fix.customer} · ` : ''}dal {timeText(fix.at)}</small></div>
    {!open && <div className="ts-fix-actions">{fix.orderId && onOpenOrder && <button type="button" className="button ghost small" onClick={() => onOpenOrder(fix.orderId!)}>Apri l’ordine</button>}{isAdmin && <button type="button" className="button secondary small" disabled={lock} onClick={() => setOpen(true)}>Fatto</button>}</div>}
    {open && <form className="ts-number" onSubmit={e => { e.preventDefault(); if (reason.trim()) void Promise.resolve(onAction({ type: 'ts.fixDone', fixId: fix.id, reason: reason.trim() }, 'Voce chiusa: corretto in TeamSystem', { keepOpen: true })).then(() => { /* Giro 2 (punto 17): la voce chiusa sparisce; il fuoco resta nella finestra, così Esc la chiude. */ const title = document.getElementById('ts-dialog-title'); if (title && !title.closest('form')) title.focus(); }); }}>
      <label className="field ts-reason"><span>Cosa hai corretto in TeamSystem</span><textarea rows={2} value={reason} maxLength={300} required autoFocus onChange={e => setReason(e.target.value)} disabled={lock} placeholder="es. DDT 170 corretto a 50 cartoni"/></label>
      <div className="ts-number-actions"><button type="button" className="button ghost small" disabled={lock} onClick={() => setOpen(false)}>Indietro</button><button type="submit" className="button primary small" disabled={lock || !reason.trim()}>Chiudi la voce</button></div>
    </form>}
  </li>;
}

export function TsDialog({ state, today, trial, isAdmin, request, busy, disabled, error, onAction, onClose, onOpenOrder }: Props) {
  const ref = useRef<HTMLElement>(null);
  const toPass = useMemo(() => tsToPass(state), [state]);
  const drafts = useMemo(() => bollaDrafts(state, toPass.map(o => o.id), today), [state, toPass, today]);
  const waiting = useMemo(() => tsWaiting(state), [state]);
  const evening = useMemo(() => eveningCheck(state, today, today), [state, today]);
  const fixes = state.tsFixes ?? [];
  const [tab, setTab] = useState<Tab>(() => request.tab ?? (request.orderIds?.length && !drafts.some(d => d.orderIds.some(id => request.orderIds!.includes(id))) && waiting.length ? 'sistema' : 'passare'));
  const [kinds, setKinds] = useState<Record<string, DocKind>>({});
  const [chosen, setChosen] = useState<Record<string, boolean>>(() => Object.fromEntries(drafts.map(d => [d.id, !request.orderIds?.length || d.orderIds.some(id => request.orderIds!.includes(id))])));
  const lock = busy || disabled;
  const sending = useRef(false);
  const [fileFailed, setFileFailed] = useState('');
  // Collaudo giro 1: l'ultimo file scaricato da questo browser; prima di un secondo file la pagina chiede conferma.
  const [lastFile, setLastFile] = useState<string | null>(() => { try { return localStorage.getItem(BOLSEQ_LAST_KEY); } catch { return null; } });
  const withKind = (d: BollaDraft): BollaDraft => { const k = kinds[d.id] ?? d.kind; return k === d.kind ? d : { ...d, kind: k, kindName: DOC_KIND_NAMES[k] }; };
  const shown = drafts.map(withKind);
  const picked = shown.filter(d => chosen[d.id] ?? true);
  const settings = { codiciClienti: state.carichi?.tsCustomerCode === true, ...(state.carichi?.footNotes ? { nota: state.carichi.footNotes } : {}) };
  const check = bolseqFile(shown, settings);
  const fileOn = state.carichi?.bolseqEnabled === true;
  const inFile = picked.filter(d => check.inclusi.includes(d.id));
  const fileBlock = trial ? TS_FILE_TRIAL_TEXT : !fileOn ? TS_FILE_OFF_TEXT : !inFile.length ? 'Nessuna bozza scelta può andare nel file: usa «Copia».' : '';
  const eveningCount = EVENING_LISTS.reduce((t, l) => t + evening[l.key].length, 0);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    return () => before?.focus();
  }, []);
  /**
   * Prima si registra il passaggio (ts.send), poi si scarica il file con i byte calcolati prima dell'invio: se la registrazione
   * non riesce (versione cambiata, rete, ordine cambiato da un'altra persona) il file non esce, così non si importa due volte
   * in TeamSystem. Ripetere la stessa operazione dopo un esito incerto non la duplica (stesso identificativo in act).
   * sending blocca subito il doppio clic, prima che busy arrivi al pulsante.
   */
  async function sendFile() {
    if (fileBlock || lock || sending.current) return;
    if (lastFile && bolseqLastText(lastFile) && !confirm(bolseqAgainQuestion(lastFile))) return;
    sending.current = true; setFileFailed('');
    try {
      const bytes = bolseqBytes(bolseqFile(inFile, settings).testo);
      const ok = await onAction({ type: 'ts.send', groups: inFile.map(d => ({ orderIds: d.orderIds, kind: d.kind })) }, `File per TeamSystem scaricato: ${inFile.length} ${inFile.length === 1 ? 'documento passato' : 'documenti passati'}`, { keepOpen: true });
      if (!ok) { setFileFailed(TS_FILE_NOT_SENT_TEXT); return; }
      try {
        downloadBytes(BOLSEQ_FORMATO.nomeFile, bytes, 'text/plain');
        const at = new Date().toISOString(); setLastFile(at);
        try { localStorage.setItem(BOLSEQ_LAST_KEY, at); } catch { /* segno solo in memoria */ }
      }
      catch { setFileFailed(TS_FILE_NOT_SAVED_TEXT); }
    } finally { sending.current = false; }
  }
  async function sendManual() {
    if (!picked.length || lock || sending.current) return;
    sending.current = true; setFileFailed('');
    try { await onAction({ type: 'ts.send', groups: picked.map(d => ({ orderIds: d.orderIds, kind: d.kind })), manual: true }, `Segnati come passati: ${picked.length} ${picked.length === 1 ? 'documento' : 'documenti'}`, { keepOpen: true }); }
    finally { sending.current = false; }
  }
  const tabs: [Tab, string, number][] = [['passare', 'Da passare', drafts.length], ['sistema', 'In TeamSystem', waiting.length], ['correggere', 'Da correggere', fixes.length], ['sera', 'Fine giornata', eveningCount]];
  return <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section ref={ref} className="modal ts-modal" role="dialog" aria-modal="true" aria-labelledby="ts-dialog-title" onKeyDown={e => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose(); } }}>
      <header><div><h2 id="ts-dialog-title" tabIndex={-1}>TeamSystem</h2><p>I dati dei pronti da copiare nel DDT o nella fattura accompagnatoria. Il numero lo dà TeamSystem: poi scrivilo qui.</p></div><button type="button" className="modal-close" aria-label="Chiudi la finestra TeamSystem" disabled={busy} onClick={onClose}><X size={20}/></button></header>
      <div className="panel-body stack ts-body">
        <div className="tabs ts-tabs" role="tablist" aria-label="TeamSystem">{tabs.map(([key, label, count]) => <button key={key} type="button" role="tab" id={`ts-tab-${key}`} aria-controls={`ts-panel-${key}`} aria-selected={tab === key} className={'tab ' + (tab === key ? 'active' : '')} onClick={() => setTab(key)}>{label} <span>({count})</span></button>)}</div>
        {error && <div role="alert" className="alert-error"><CircleAlert size={19} aria-hidden="true"/><span>{error}</span></div>}

        {tab === 'passare' && <div role="tabpanel" id="ts-panel-passare" aria-labelledby="ts-tab-passare" className="ts-panel">
          {!drafts.length ? <p className="ts-empty">Nessun pronto da passare a TeamSystem. Quando il magazzino segna pronto un ordine, i suoi dati compaiono qui.</p> : <>
            <p className="ts-lead">Scegli le bozze, copia i dati in TeamSystem con «Copia», poi segnale come passate. Il numero lo scrivi nella scheda «In TeamSystem» quando il documento è emesso.</p>
            {shown.map(d => <DraftCard key={d.id} draft={d} chosen={chosen[d.id] ?? true} onChoose={v => setChosen(c => ({ ...c, [d.id]: v }))} kind={d.kind} onKind={k => setKinds(m => ({ ...m, [d.id]: k }))} refusals={check.rifiuti[d.id] ?? []} notes={check.avvisi[d.id] ?? []} isAdmin={isAdmin} trial={trial} lock={lock}/>)}
          </>}
        </div>}

        {tab === 'sistema' && <div role="tabpanel" id="ts-panel-sistema" aria-labelledby="ts-tab-sistema" className="ts-panel">
          {!waiting.length ? <p className="ts-empty">Nessun documento in attesa del numero.</p> : <>
            <p className="ts-lead">Documenti passati a TeamSystem: quando l’amministrazione li ha emessi, scrivi tipo, numero e data. Solo dopo la merce può partire.</p>
            {waiting.map(g => <WaitingCard key={g.ref + (g.orders[0].ts?.sig ?? '')} group={g} today={today} isAdmin={isAdmin} lock={lock} onAction={onAction}/>)}
          </>}
        </div>}

        {tab === 'correggere' && <div role="tabpanel" id="ts-panel-correggere" aria-labelledby="ts-tab-correggere" className="ts-panel">
          {!fixes.length ? <p className="ts-empty">Niente da correggere in TeamSystem.</p> : <>
            <p className="ts-lead">Documenti già emessi da correggere o annullare in TeamSystem. Le voci restano finché qualcuno dell’amministrazione non scrive cosa ha fatto.</p>
            <ul className="ts-fixes">{[...fixes].reverse().map(f => <FixCard key={f.id} fix={f} isAdmin={isAdmin} lock={lock} onAction={onAction} onOpenOrder={onOpenOrder}/>)}</ul>
          </>}
        </div>}

        {tab === 'sera' && <div role="tabpanel" id="ts-panel-sera" aria-labelledby="ts-tab-sera" className="ts-panel">
          <p className="ts-lead">Controllo di oggi, {dmy(today)}.</p>
          {EVENING_LISTS.map(l => <section key={l.key} className="ts-evening" aria-label={l.title}>
            <h4>{l.title} <span>({evening[l.key].length})</span></h4>
            {evening[l.key].length ? <ul>{evening[l.key].map((x, i) => <li key={x.orderId + i}><span>{x.text}</span>{onOpenOrder && <button type="button" className="button ghost small" onClick={() => onOpenOrder(x.orderId)}>Apri l’ordine</button>}</li>)}</ul> : <p className="ts-empty">{l.empty}</p>}
          </section>)}
          <div className="notice"><FileText size={19} aria-hidden="true"/><div><p>{TS_SECOND_PERSON_TEXT}</p></div></div>
        </div>}
      </div>
      {tab === 'passare' && drafts.length > 0 && <footer className="ts-foot">
        <div className="ts-file">
          {/* Collaudo giro 1: con il file spento in Configurazione il pulsante non si vede, resta solo la frase che spiega perché. */}
          {(fileOn || trial) && <button type="button" className="button primary" disabled={lock || Boolean(fileBlock)} aria-describedby="ts-file-note" onClick={() => { void sendFile(); }}><Download size={16} aria-hidden="true"/>Scarica il file per TeamSystem</button>}
          <p id="ts-file-note" className="ts-file-note">{fileBlock || `${inFile.length} ${inFile.length === 1 ? 'documento' : 'documenti'} nel file ${BOLSEQ_FORMATO.nomeFile}.`}</p>
          {fileOn && !trial && bolseqLastText(lastFile) && <p className="ts-file-note ts-file-last">{bolseqLastText(lastFile)}</p>}
          <p className="ts-file-note">{TS_IMPASCII_PROMEMORIA}</p>
          {fileFailed && <div className="notice amber ts-file-failed" role="status"><CircleAlert size={19} aria-hidden="true"/><div><p>{fileFailed}</p></div></div>}
        </div>
        <div className="ts-foot-actions">
          <button type="button" className="button secondary" disabled={!picked.length} onClick={() => download(exportFileName({ day: today }, trial), ddtCsv(picked))}><Download size={16} aria-hidden="true"/>Scarica CSV</button>
          {isAdmin && <button type="button" className="button secondary" disabled={lock || !picked.length} onClick={() => { void sendManual(); }}>{busy ? 'Salvataggio…' : 'Segna come passati (copiati a mano)'}</button>}
        </div>
      </footer>}
    </section>
  </div>;
}
