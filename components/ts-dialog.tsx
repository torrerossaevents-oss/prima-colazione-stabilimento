'use client';
/**
 * Finestra «TeamSystem» (TeamSystem Azienda Cloud, decisione di Teo dell'11/12/2026: «il DDT deve passare tutti i dati a
 * teamsystem… l'amministratore fa come revisore e la manda»). Tre schede:
 * - «Da passare»: per ogni pronto senza documento la scheda a sezioni nell'ordine della maschera FATTRA (SchedaView,
 *   components/ts-scheda-view.tsx, dall'elenco unico TS_SCHEDA), le mancanze con il pulsante che porta dove si sistemano,
 *   «Copia tutto», il CSV e, per l'amministrazione, «Numero del documento» (una sola ts.issue con gli ordini; 14/12/2026).
 *   Il file BOLSEQ per IMPASCII resta spento finché il Test in TeamSystem non va bene, e sempre in prova; un solo ts.send
 *   per gruppo di documenti, e il file si scarica solo dopo che il passaggio è registrato. Prezzo (PR H, G4): solo per
 *   l'amministrazione, nella colonna Prezzo il prezzo atteso del gestionale (draftPrices) e, per le parti riportate,
 *   l'avviso interno fuori da ogni «Copia»; nel file il prezzo va solo con l'interruttore «Prezzo a TeamSystem» acceso.
 *   File ORDSEQ (F12): solo per l'amministrazione e solo con «File degli ordini per TeamSystem» acceso (spento = nessun
 *   pulsante e nessun file; in prova nessun file); dentro solo i documenti con tutti gli ordini confermati dal magazzino;
 *   prima ts.send con via 'ordseq', poi il file;
 * - «In TeamSystem»: i documenti passati senza numero, con il numero scritto a mano (ts.issue), «Rivedi i dati» (la
 *   stessa scheda) o «Annulla il passaggio»;
 * - «Fine giornata»: i cinque elenchi del controllo di fine giornata;
 * - «Da correggere»: i promemoria che restano (giro 1): annullati, spostati, partiti diversi, resi; si chiudono con
 *   «Fatto» e il motivo (solo amministrazione, ts.fixDone).
 * Nessuna lettura del server e nessun aggiornamento periodico: usa lo stato della pagina. Questa finestra non stampa.
 */
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Check, CircleAlert, Download, FileText, X } from 'lucide-react';
import { DOC_KIND_NAMES, docReference, docReplaces, docReuseText, docUsedOnlyInIndex, normalizeDocNumber, TS_SEND_MAX, TS_SEND_MAX_TEXT, type Action, type DocKind, type Order, type State, type TsFix } from '../lib/domain';
import { bollaDrafts, type BollaDraft } from '../lib/bolla';
import { defaultKind, eveningCheck, EVENING_LISTS, farNumberText, tsState } from '../lib/ts-flow';
import { BOLSEQ_FORMATO, bolseqBytes, bolseqFile } from '../lib/teamsystem-bolseq';
import { ORDSEQ_FORMATO, ORDSEQ_IMPASCII_PROMEMORIA, ORDSEQ_LAST_KEY, ordseqAvvisiScheda, ordseqBytes, ordseqDocumenti, ordseqSegnaposto } from '../lib/teamsystem-ordseq';
import { BOLSEQ_LAST_KEY, bolseqAgainQuestion, bolseqLastText, carryPriceNotes, copiaTutto, ddtCsv, draftPrices, exportFileName, TS_IMPASCII_PROMEMORIA, type PrezzoParte } from '../lib/teamsystem-export';
import { tsMancanze, type Dove, type Mancanza } from '../lib/ts-mancanze';
import { CopyButton, MancanzeList, SchedaView } from './ts-scheda-view';
import { WrongPrevious } from './order-fix';
import { issuedOfText } from '../lib/dispatch-input';
import { downloadBytes } from '../lib/catalog-io';
import { unloadPreview, type UnloadPreview } from '../lib/unload-preview';
import { ITALIAN_VALIDITY } from './form-validity';

type Tab = 'passare' | 'sistema' | 'sera' | 'correggere';
export type TsRequest = { orderIds?: string[]; tab?: 'correggere' };
type Props = {
  state: State; today: string; trial: boolean; isAdmin: boolean; request: TsRequest; busy: boolean; disabled: boolean; error?: string;
  onAction: (action: Action, message: string, options?: { keepOpen?: boolean }) => Promise<boolean>; onClose: () => void; onOpenOrder?: (orderId: string) => void;
  /** Porta dove si sistema una mancanza (cliente, articolo, pedane, mezzo, lotto, Configurazione). Senza, le mancanze sono solo un elenco. */
  onFix?: (dove: Dove) => void;
  /** Se chi guarda può andare a sistemare quella mancanza (il laboratorio non apre anagrafica, catalogo e Configurazione). */
  canFix?: (dove: Dove) => boolean;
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

function download(name: string, text: string) { downloadBytes(name, new TextEncoder().encode(text), 'text/csv;charset=utf-8'); }

/** Avvisi della bozza che le mancanze dicono già (con il pulsante che porta dove si sistemano): non si ripetono. */
function warningsNotInMancanze(draft: BollaDraft, mancanze: Mancanza[], fileText: string[]): string[] {
  const has = (re: RegExp) => mancanze.some(m => re.test(m.key));
  return draft.warnings.filter(w =>
    !(/partita IVA/i.test(w) && (has(/:vatNumber$/) || fileText.some(r => /partita IVA/i.test(r))))
    && !(/^Pedane da rifare/.test(w) && has(/^pedane:/))
    && !(/^Cliente non in anagrafica/.test(w) && has(/^cliente-nuovo:/)));
}

export type SavedNumber = { text: string; orderId: string };
/** Dopo «Salva il numero» (unione finale): con il carico confermato il numero ha già scaricato (pezzo F6) e l'ordine non è
 * più pronto; altrimenti resta la partenza a mano. Prova a video: tests/ui/scheda-teamsystem.mjs. */
export const SAVED_UNLOADED_TEXT = 'Il magazzino è sceso da solo con il numero: l’ordine risulta partito.';
export const SAVED_DISPATCH_TEXT = 'Ora la merce può partire: registra la partenza dall’ordine.';
function savedNextText(state: State, orderId: string): string {
  const o = state.orders.find(x => x.id === orderId);
  return o && o.status !== 'prepared' ? SAVED_UNLOADED_TEXT : SAVED_DISPATCH_TEXT;
}

/** Spazi delle righe del riepilogo (F8b): il resto viene dalle classi della pagina. */
const UNLOAD_CSS = `.ts-unload { display: grid; gap: 10px; }
.ts-unload-order { display: grid; gap: 4px; padding: 10px 12px; border: 1px solid var(--line-strong); border-radius: var(--radius-s); background: #fff; }
.ts-unload-order ul { margin: 0; padding-left: 18px; font-size: 14px; }
.ts-unload-order p { margin: 0; font-size: 14px; }
.ts-unload .notice { margin: 0; }`;

/**
 * F8b: riepilogo prima di salvare il numero, per ogni ordine del documento: cliente, lotti, pedane e mezzo, e «si scarica
 * adesso: sì/no, perché» (lib/unload-preview.ts, la stessa regola di ts.issue). Non blocca niente: il numero si salva lo
 * stesso e, se non si scarica, la partenza si registra a mano.
 */
function UnloadSummary({ items }: { items: UnloadPreview[] }) {
  if (!items.length) return null;
  return <div className="ts-unload" role="group" aria-label="Riepilogo prima del numero">
    <style>{UNLOAD_CSS}</style>
    {items.map(p => <div key={p.orderId} className="ts-unload-order">
      <p>{p.customer} · ordine {p.orderId.slice(0, 8).toUpperCase()} · {p.total}</p>
      <ul aria-label={`Lotti per ${p.customer}`}>{p.lots.map(t => <li key={t}>{t}</li>)}</ul>
      <p>Pedane: {p.pallets}</p>
      <div className={'notice' + (p.unload ? '' : ' amber')}>{p.unload ? <Check size={19} aria-hidden="true"/> : <CircleAlert size={19} aria-hidden="true"/>}<div><p>{p.unload ? `Si scarica adesso: sì, ${p.why}` : `Si scarica adesso: no. Perché: ${p.why}`}</p></div></div>
    </div>)}
  </div>;
}

/** Numero scritto che TeamSystem non dà mai («abc», «0», «-5», «12 a»): si dice subito, prima del riepilogo (collaudo finale, 14/12). */
export const TS_NUMBER_FORMAT_TEXT = 'Scrivi il numero di TeamSystem, per esempio 128 oppure 128/A.';
/** Messaggio del campo numero: vuoto se il formato va bene (lo stesso controllo del server, normalizeDocNumber). */
const numberMessage = (raw: string) => raw.trim() && !normalizeDocNumber(raw) ? TS_NUMBER_FORMAT_TEXT : '';
/** Prima di andare avanti: il messaggio sul campo, in italiano, come gli altri del modulo. */
function numberOk(input: HTMLInputElement | null, raw: string): boolean {
  const text = numberMessage(raw); if (!input) return !text;
  input.setCustomValidity(text); if (text) { input.reportValidity(); return false; }
  return true;
}

/** «Vs. ordine ODA-502 · ordine 90B910BE»: distingue i blocchi dello stesso cliente (simulazione breve, 14/12). */
export function blockRef(customerRef: { number: string } | undefined, orderIds: string[]): string {
  return [customerRef ? `Vs. ordine ${customerRef.number}` : '', `ordine ${orderIds.map(short).join(', ')}`].filter(Boolean).join(' · ');
}


/**
 * «Salva il numero» dentro la scheda (solo amministrazione). Il tipo si propone da solo (decisione di Teo: fattura
 * accompagnatoria per chi ritira, DDT per chi riceve la consegna) e si cambia con la scelta in alto nella scheda.
 * Prima di salvare si legge il riepilogo «DDT n. 128 del 14/12/2026 · cliente». Una sola azione ts.issue con gli ordini:
 * se l'ordine non è ancora passato, il server lo passa nello stesso evento (lib/domain.ts, ts.issue). Solo se il passaggio
 * è di un'uscita di prima serve prima ts.send. Con un errore (numero già usato) numero e data restano scritti.
 */
type Numbers = Pick<State, 'orders' | 'docIndex' | 'docWhere'>;

function SaveNumber({ state, draft, kind, proposed, today, numbers, lock, resend, error, onAction, onSaved, onFailed }: { state: State; draft: BollaDraft; kind: DocKind; proposed: DocKind; today: string; numbers: Numbers; lock: boolean; resend: boolean; error: string; onAction: Props['onAction']; onSaved: (s: SavedNumber) => void; onFailed: (failed: boolean) => void }) {
  const docIndex = numbers.docIndex;
  const [number, setNumber] = useState('');
  const [day, setDay] = useState(today);
  const [asking, setAsking] = useState(false);
  /** Tipo, numero e data dell'ultimo rifiuto: la conferma «usalo qui» vale solo per quelli (revisione del reparto, S1). */
  const [refused, setRefused] = useState('');
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const id = `ts-save-${draft.id.replace(/[^A-Za-z0-9-]/g, '')}`;
  const n = number.trim();
  const shownNumber = normalizeDocNumber(n) ?? n;
  const summary = `${DOC_KIND_NAMES[kind]} n. ${shownNumber} del ${dmy(day)} · ${draft.customer.name} · ${blockRef(draft.customerRef, draft.orderIds)}`;
  const far = n && day ? farNumberText(docIndex, kind, day, n) : '';
  // Decisione di Teo: fattura accompagnatoria per chi ritira, DDT per chi riceve la consegna. Per chi ritira vale la scelta
  // di Configurazione («Documento per chi ritira», pickupKind): revisione del reparto, UI-4.
  const fromSettings = draft.delivery === 'ritira' && proposed !== 'FA';
  const kindNote = kind === proposed
    ? `Proposto perché ${draft.delivery === 'ritira' ? 'ritira il cliente' : 'consegniamo noi'}${fromSettings ? ' (scelta di Configurazione)' : ''}.`
    : `Scelto a mano: per chi ${draft.delivery === 'ritira' ? 'ritira' : 'riceve la consegna'} si propone ${proposed === 'FA' ? 'la fattura accompagnatoria' : 'il DDT'}.`;
  const tried = `${kind}|${shownNumber}|${day}`;
  const where = error && refused === tried ? docUsedOnlyInIndex(numbers, kind, day, n) : undefined;
  // «cambia»: porta alla scelta DDT / fattura accompagnatoria in cima alla scheda.
  const changeKind = (e: MouseEvent<HTMLButtonElement>) => {
    const radio = e.currentTarget.closest('.ts-draft')?.querySelector<HTMLInputElement>('.ts-kind input:checked');
    radio?.scrollIntoView({ block: 'center' }); radio?.focus();
  };
  const heading = <h3 id={id}>{DOC_KIND_NAMES[kind]} n. {n || <><span className="ts-save-blank" aria-hidden="true">___</span><span className="sr-only">da scrivere</span></>} del {dmy(day)}</h3>;
  const errorBox = error ? <div role="alert" className="alert-error ts-save-error"><CircleAlert size={19} aria-hidden="true"/><span>Numero non salvato. {error} Numero e data che hai scritto sono ancora qui.</span></div> : null;
  // S1: numero rimasto solo fra i numeri usati dopo una correzione: la conferma esplicita, con il riepilogo.
  const reuseBox = where ? <div className="ts-number-actions ts-save-reuse"><button type="button" className="button secondary small" disabled={lock} onClick={() => { void save(true); }}>{docReuseText(kind, shownNumber)}</button></div> : null;
  const back = () => { setAsking(false); requestAnimationFrame(() => input.current?.focus()); };
  async function run(action: Action, message: string): Promise<boolean> {
    if (lock || busy.current) return false;
    busy.current = true; onFailed(false);
    try { const ok = await onAction(action, message, { keepOpen: true }); if (!ok) onFailed(true); return ok; }
    finally { busy.current = false; }
  }
  async function save(reuse = false) {
    if (!n || !day) return;
    const ok = await run({ type: 'ts.issue', entries: [{ orderIds: draft.orderIds, kind, number: n, date: day, ...(reuse ? { reuse: true } : {}) }], source: 'mano' }, `Numero salvato: ${docReference({ kind, number: n, date: day })} per ${draft.customer.name}`);
    if (ok) { setRefused(''); onSaved({ text: `${docReference({ kind, number: n, date: day })} ${kind === 'FA' ? 'salvata' : 'salvato'} per ${draft.customer.name}.`, orderId: draft.orderIds[0] }); }
    else { setRefused(tried); back(); }
  }
  // Raro: agli ordini è rimasto il passaggio di un'altra uscita. Prima si rifà il passaggio, poi il numero si salva in «In TeamSystem».
  if (resend) return <div className="ts-save" role="group" aria-labelledby={id}>
    <div className="ts-save-head">
      <h3 id={id}>Numero del documento</h3>
      <p>Il passaggio a TeamSystem di questi ordini è di un’uscita di prima. Rifallo, poi salva il numero nella scheda «In TeamSystem».</p>
    </div>
    {errorBox}
    <div className="ts-number-actions"><button type="button" className="button primary small" disabled={lock} onClick={() => { void run({ type: 'ts.send', groups: [{ orderIds: draft.orderIds, kind }], manual: true }, `Passaggio rifatto per ${draft.customer.name}: salva il numero nella scheda «In TeamSystem»`); }}>Rifai il passaggio</button></div>
  </div>;
  return <form className="ts-save" aria-labelledby={id} {...ITALIAN_VALIDITY} onSubmit={e => { e.preventDefault(); if (asking) void save(); else if (n && day && numberOk(input.current, n)) setAsking(true); }}>
    <div className="ts-save-head">
      <div className="ts-save-title">{heading}<button type="button" className="link-button ts-save-change" disabled={lock} onClick={changeKind}>cambia</button></div>
      <p className="ts-save-kind">{kindNote}</p>
      <p>Quando TeamSystem ha emesso il documento, scrivi qui numero e data. Dopo la merce può partire.</p>
    </div>
    {errorBox}
    {!asking && reuseBox}
    {!asking ? <div className="ts-save-fields">
      <label className="field"><span>Numero di TeamSystem</span><input ref={input} value={number} onChange={e => setNumber(e.target.value)} required maxLength={20} inputMode="text" autoComplete="off" placeholder="es. 128" disabled={lock}/></label>
      <label className="field"><span>Data del documento</span><input type="date" value={day} max={today} onChange={e => setDay(e.target.value)} required disabled={lock}/></label>
      <button type="submit" className="button primary small" disabled={lock || !n || !day}>Salva il numero</button>
    </div> : <div className="ts-save-confirm" role="group" aria-label="Conferma il numero">
      <UnloadSummary items={unloadPreview(state, draft.orderIds, kind, n, day, today)}/>
      <p><span className="ts-save-summary">«{summary}»</span> Confermi?</p>
      {far && <p className="notice amber ts-save-far" role="status">{far}</p>}
      <div className="ts-number-actions">
        <button type="button" className="button ghost small" disabled={lock} onClick={back}>Correggi</button>
        <button type="submit" className="button primary small" disabled={lock} autoFocus>{lock ? 'Salvataggio…' : 'Sì, salva il numero'}</button>
      </div>
    </div>}
  </form>;
}

function DraftCard({ state, draft, prezzi, chosen, onChoose, kind, proposed, onKind, refusals, notes, fileOn, mancanze, isAdmin, trial, today, numbers, lock, resend, error, onAction, onFix, canFix, onSaved, onFailed, carryNotes = [], ordseqNotes = [] }: { carryNotes?: string[]; ordseqNotes?: string[]; state: State; prezzi?: PrezzoParte[][]; draft: BollaDraft; numbers: Numbers; proposed: DocKind; chosen: boolean; fileOn: boolean; onChoose: (v: boolean) => void; kind: DocKind; onKind: (k: DocKind) => void; refusals: string[]; notes: string[]; mancanze: Mancanza[]; isAdmin: boolean; trial: boolean; today: string; lock: boolean; resend: boolean; error: string; onAction: Props['onAction']; onFix?: (dove: Dove) => void; canFix?: (dove: Dove) => boolean; onSaved: (s: SavedNumber) => void; onFailed: (failed: boolean) => void }) {
  const warnings = warningsNotInMancanze(draft, mancanze, fileOn ? [...refusals, ...notes] : []);
  const titleId = `ts-draft-${draft.id.replace(/[^A-Za-z0-9-]/g, '')}`;
  return <article className="ts-draft" aria-labelledby={titleId}>
    <header className="ts-draft-head">
      <label className="check-label ts-draft-pick"><input type="checkbox" checked={chosen} disabled={lock} onChange={e => onChoose(e.target.checked)}/><span className="sr-only">Scegli </span><span id={titleId} className="ts-draft-title">{draft.customer.name}{draft.customerRef ? ` · Vs. ordine ${draft.customerRef.number}` : ''}</span></label>
      <p className="ts-draft-sub">Ordine {draft.orderIds.map(short).join(', ')} · uscita {draft.n} · rif. {draft.ref}</p>
      {isAdmin && <div className="segmented two ts-kind" role="radiogroup" aria-label={`Documento per ${draft.customer.name}`}>{(['DDT', 'FA'] as const).map(k => <label key={k} className={kind === k ? 'active' : ''}><input type="radio" name={`${titleId}-kind`} checked={kind === k} disabled={lock} onChange={() => onKind(k)}/>{DOC_KIND_NAMES[k]}</label>)}</div>}
    </header>
    <MancanzeList items={mancanze} onFix={onFix} canFix={canFix}/>
    {warnings.length > 0 && <div className="notice amber"><CircleAlert size={19} aria-hidden="true"/><div>{warnings.map(w => <p key={w}>{w}</p>)}</div></div>}
    {/* Gli avvisi sul file servono solo con il file acceso: chi copia a mano non li legge (direttore artistico, 14/12). */}
    {fileOn && refusals.length > 0 && <div className="notice amber ts-refusal"><CircleAlert size={19} aria-hidden="true"/><div><p>Non va nel file per TeamSystem:</p>{refusals.map(w => <p key={w}>{w}</p>)}</div></div>}
    {fileOn && notes.length > 0 && <div className="notice amber"><CircleAlert size={19} aria-hidden="true"/><div><p>Nel file per TeamSystem:</p>{notes.map(w => <p key={w}>{w}</p>)}</div></div>}
    {/* Revisione del reparto (17/12): gli avvisi ORDSEQ si vedono prima di scaricare, come quelli del BOLSEQ (vuoti se spento). */}
    {ordseqNotes.length > 0 && <div className="notice amber ts-ordseq-notes"><CircleAlert size={19} aria-hidden="true"/><div><p>Nel file degli ordini (ORDSEQ):</p>{ordseqNotes.map(w => <p key={w}>{w}</p>)}</div></div>}
    {/* Riporti (PR F, F16): nota solo interna, fuori da ogni «Copia»: sul documento va solo quello che parte oggi. */}
    {isAdmin && carryNotes.length > 0 && <div className="ts-carry" role="note"><p className="ts-carry-title">Solo per te, non va nel documento</p><ul>{carryNotes.map(t => <li key={t}>{t}</li>)}</ul></div>}
    <SchedaView draft={draft} idPrefix={titleId} prezzi={prezzi} mancanze={mancanze} onFix={onFix} canFix={canFix}/>
    <div className="ts-draft-actions">
      <CopyButton text={copiaTutto({ ...draft, kind, kindName: DOC_KIND_NAMES[kind] })} label={`tutto per ${draft.customer.name}`} className="button secondary small">Copia tutto</CopyButton>
      <button type="button" className="button ghost small" onClick={() => download(exportFileName({ draft }, trial), ddtCsv([{ ...draft, kind, kindName: DOC_KIND_NAMES[kind] }]))}><Download size={15} aria-hidden="true"/>CSV di quest’uscita</button>
    </div>
    {isAdmin && <SaveNumber state={state} draft={draft} kind={kind} proposed={proposed} today={today} numbers={numbers} lock={lock} resend={resend} error={error} onAction={onAction} onSaved={onSaved} onFailed={onFailed}/>}
  </article>;
}

function WaitingCard({ state, group, draft, prezzi, mancanze, today, numbers, isAdmin, lock, error, onAction, onFix, canFix }: { state: State; group: { ref: string; orders: Order[]; confirm: boolean }; draft?: BollaDraft; prezzi?: PrezzoParte[][]; numbers: Numbers; error: string; mancanze: Mancanza[]; today: string; isAdmin: boolean; lock: boolean; onAction: Props['onAction']; onFix?: (dove: Dove) => void; canFix?: (dove: Dove) => boolean }) {
  const ts = group.orders[0].ts!;
  const [mode, setMode] = useState<'' | 'numero' | 'annulla'>('');
  const [review, setReview] = useState(false);
  const [kind, setKind] = useState<DocKind>(ts.kind);
  const [number, setNumber] = useState(ts.number ?? '');
  const [day, setDay] = useState(ts.date ?? today);
  const [reason, setReason] = useState('');
  const [wrong, setWrong] = useState(false);
  const [refused, setRefused] = useState('');
  const docIndex = numbers.docIndex;
  const issued = ts.number && ts.date ? docReference({ kind: ts.kind, number: ts.number, date: ts.date }) : '';
  // Numero, tipo o anno diverso da quello salvato: lo sostituisce (docReplaces, la regola di ts.issue); il vecchio torna
  // libero solo con «non è di questo ordine» (collaudo finale e collaudo 3, 14/12: anche fattura 9101 → DDT 9101).
  const replaces = Boolean(issued && docReplaces({ kind: ts.kind, number: ts.number!, date: ts.date! }, kind, number, day));
  // Come nelle altre due finestre (collaudo 4): quando la casella sparisce, ricompare vuota.
  if (!replaces && wrong) setWrong(false);
  const id = `ts-wait-${ts.ref.replace(/[^A-Za-z0-9]/g, '')}`;
  // S1 (revisione del reparto): rifiutato perché il numero è rimasto solo fra i numeri usati: la conferma esplicita.
  const tried = `${kind}|${normalizeDocNumber(number) ?? number.trim()}|${day}`;
  const where = error && refused === tried ? docUsedOnlyInIndex(numbers, kind, day, number) : undefined;
  async function issue(reuse = false) {
    if (!number.trim() || !day) return;
    const ok = await onAction({ type: 'ts.issue', entries: [{ ref: ts.ref, kind, number: number.trim(), date: day, ...(replaces && wrong ? { wrongPrevious: true } : {}), ...(reuse ? { reuse: true } : {}) }], source: 'mano' }, `Numero registrato: ${DOC_KIND_NAMES[kind]} ${number.trim()} del ${dmy(day)}`, { keepOpen: true });
    setRefused(ok ? '' : tried);
  }
  async function cancel() {
    if (issued && !reason.trim()) return;
    await onAction({ type: 'ts.cancel', orderIds: group.orders.map(o => o.id), ...(reason.trim() ? { reason: reason.trim() } : {}) }, 'Passaggio a TeamSystem annullato', { keepOpen: true });
  }
  return <article className="ts-wait" aria-labelledby={id}>
    <div className="ts-wait-head">
      <div><h4 id={id}>{group.orders[0].customer}{group.orders.find(o => o.customerRef) ? ` · Vs. ordine ${group.orders.find(o => o.customerRef)!.customerRef!.number}` : ''}</h4><p>{DOC_KIND_NAMES[ts.kind]} · rif. {ts.ref} · ordine {group.orders.map(o => short(o.id)).join(', ')}{ts.sentAt ? ` · passato il ${timeText(ts.sentAt)}` : ''}</p></div>
      <span className={'chip ' + (group.confirm ? 'amber' : 'blue')}>{group.confirm ? 'Da confermare' : 'In TeamSystem'}</span>
    </div>
    {group.confirm && <div className="notice amber"><CircleAlert size={19} aria-hidden="true"/><div><p>Il pronto è cambiato dopo l’emissione{ts.number && ts.date ? ` ${issuedOfText({ kind: ts.kind, number: ts.number, date: ts.date })}` : ''}: correggi il documento in TeamSystem, poi conferma il numero.</p></div></div>}
    {!mode && <div className="ts-wait-actions">
      {isAdmin && <button type="button" className="button secondary small" disabled={lock} onClick={() => setMode('numero')}>{group.confirm ? 'Conferma il numero' : 'Scrivi il numero a mano'}</button>}
      {draft && <button type="button" className="button ghost small" aria-expanded={review} aria-controls={`${id}-scheda`} onClick={() => setReview(v => !v)}>{review ? 'Nascondi i dati' : 'Rivedi i dati'}</button>}
      {isAdmin && <button type="button" className="button ghost small" disabled={lock} onClick={() => setMode('annulla')}>Annulla il passaggio</button>}
    </div>}
    {draft && review && <div id={`${id}-scheda`} className="ts-wait-scheda"><MancanzeList items={mancanze} onFix={onFix} canFix={canFix}/><SchedaView draft={draft} idPrefix={`${id}-scheda`} prezzi={prezzi} mancanze={mancanze} onFix={onFix} canFix={canFix}/></div>}
    {mode === 'numero' && <form className="ts-number" {...ITALIAN_VALIDITY} onSubmit={e => { e.preventDefault(); if (numberOk(e.currentTarget.querySelector<HTMLInputElement>('input[name="number"]'), number)) void issue(); }}>
      <div className="segmented two" role="radiogroup" aria-label="Tipo di documento">{(['DDT', 'FA'] as const).map(k => <label key={k} className={kind === k ? 'active' : ''}><input type="radio" name={`${id}-kind`} checked={kind === k} disabled={lock} onChange={() => setKind(k)}/>{DOC_KIND_NAMES[k]}</label>)}</div>
      <label className="field"><span>Numero di TeamSystem</span><input name="number" value={number} onChange={e => setNumber(e.target.value)} required maxLength={20} inputMode="text" autoFocus placeholder="es. 128" disabled={lock}/></label>
      <label className="field"><span>Data del documento</span><input type="date" value={day} max={today} onChange={e => setDay(e.target.value)} required disabled={lock}/></label>
      {number.trim() && day && farNumberText(docIndex, kind, day, number.trim()) && <p className="notice amber ts-save-far" role="status">{farNumberText(docIndex, kind, day, number.trim())}</p>}
      {replaces && <WrongPrevious previous={issued} checked={wrong} onChange={setWrong}/>}
      {where && <div className="ts-number-actions ts-save-reuse"><button type="button" className="button secondary small" disabled={lock} onClick={() => { void issue(true); }}>{docReuseText(kind, normalizeDocNumber(number) ?? number.trim())}</button></div>}
      {number.trim() && day && <div className="ts-number-actions"><UnloadSummary items={unloadPreview(state, group.orders.map(o => o.id), kind, number, day, today)}/></div>}
      <div className="ts-number-actions"><button type="button" className="button ghost small" disabled={lock} onClick={() => setMode('')}>Indietro</button><button type="submit" className="button primary small" disabled={lock || !number.trim() || !day}>{lock ? 'Salvataggio…' : 'Registra il numero'}</button></div>
    </form>}
    {mode === 'annulla' && <form className="ts-number" {...ITALIAN_VALIDITY} onSubmit={e => { e.preventDefault(); void cancel(); }}>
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

export function TsDialog({ state, today, trial, isAdmin, request, busy, disabled, error, onAction, onClose, onOpenOrder, onFix, canFix }: Props) {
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
  const shown = useMemo(() => drafts.map(d => { const k = kinds[d.id] ?? d.kind; return k === d.kind ? d : { ...d, kind: k, kindName: DOC_KIND_NAMES[k] }; }), [drafts, kinds]);
  const picked = useMemo(() => shown.filter(d => chosen[d.id] ?? true), [shown, chosen]);
  // Prezzo atteso per bozza: solo l'amministrazione (il laboratorio non riceve i prezzi dal server e non li vede neanche in prova).
  const prezziOf = useMemo(() => isAdmin ? new Map(drafts.map(d => [d.id, draftPrices(state, d)])) : new Map<string, PrezzoParte[][]>(), [state, drafts, isAdmin]);
  // Interruttore «Prezzo a TeamSystem» (carichi.tsPriceEnabled), spento fino al Test con Teo: spento, il file è quello di prima.
  const priceOn = isAdmin && state.carichi?.tsPriceEnabled === true;
  const settings = useMemo(() => ({ codiciClienti: state.carichi?.tsCustomerCode === true, ...(state.carichi?.footNotes ? { nota: state.carichi.footNotes } : {}), ...(priceOn ? { prezzi: Object.fromEntries(prezziOf) } : {}) }), [state.carichi, priceOn, prezziOf]);
  const check = useMemo(() => bolseqFile(shown, settings), [shown, settings]);
  const fileOn = state.carichi?.bolseqEnabled === true;
  const inFile = picked.filter(d => check.inclusi.includes(d.id));
  const fileBlock = trial ? TS_FILE_TRIAL_TEXT : !fileOn ? TS_FILE_OFF_TEXT : !inFile.length ? 'Nessuna bozza scelta può andare nel file: usa «Copia».' : inFile.length > TS_SEND_MAX ? TS_SEND_MAX_TEXT : '';
  // File ORDSEQ (F12): il pulsante c'è solo per l'amministrazione con l'interruttore acceso; il prezzo con le stesse regole del BOLSEQ.
  const ordseqOn = isAdmin && state.carichi?.ordseqEnabled === true;
  const ordseq = useMemo(() => ordseqOn ? ordseqDocumenti(state, picked, today, { trial, prezzi: isAdmin }) : null, [ordseqOn, state, picked, today, trial, isAdmin]);
  const ordseqIn = ordseq ? picked.filter(d => ordseq.inclusi.includes(d.id)) : [];
  const ordseqBlock = !ordseq ? '' : ordseq.blocco || (!ordseqIn.length ? 'Nessun documento scelto può andare nel file degli ordini: servono il carico confermato dal magazzino e i dati del cliente. Usa «Copia».' : '');
  const [lastOrdseq, setLastOrdseq] = useState<string | null>(() => { try { return localStorage.getItem(ORDSEQ_LAST_KEY); } catch { return null; } });
  const eveningCount = EVENING_LISTS.reduce((t, l) => t + evening[l.key].length, 0);
  // Mancanze per scheda; la conferma dei codici di TeamSystem riguarda tutti i clienti e si dice una volta sola, in alto.
  const mancanzeOf = (ids: string[]) => tsMancanze(state, ids, today).filter(m => m.dove.kind !== 'impostazioni');
  const general = useMemo(() => tsMancanze(state, [...toPass, ...waiting.flatMap(g => g.orders)].map(o => o.id)).filter(m => m.dove.kind === 'impostazioni'), [state, toPass, waiting]);
  const waitingDrafts = useMemo(() => new Map(waiting.map(g => [g.ref, bollaDrafts(state, g.orders.map(o => o.id), today)[0]])), [state, waiting, today]);
  const waitingPrezzi = useMemo(() => new Map(isAdmin ? [...waitingDrafts].flatMap(([ref, d]) => d ? [[ref, draftPrices(state, d)] as const] : []) : []), [state, waitingDrafts, isAdmin]);
  // Agli ordini è rimasto il passaggio di un'altra uscita (raro): «Salva il numero» chiede prima di rifare il passaggio.
  const resendOf = (d: BollaDraft) => d.orderIds.some(id => { const o = state.orders.find(x => x.id === id); return Boolean(o?.ts && o.ts.n !== d.n); });
  const [saved, setSaved] = useState<SavedNumber | null>(null);
  const [saveFailed, setSaveFailed] = useState('');
  const inlineError = tab === 'passare' && saveFailed && error && shown.some(d => d.id === saveFailed) ? error : '';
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
    sending.current = true; setFileFailed(''); setSaveFailed('');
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
  /** Come sendFile: prima ts.send con via 'ordseq' (il server controlla interruttore e conferma), poi il file. */
  async function sendOrdseq() {
    if (!ordseq || ordseqBlock || lock || sending.current) return;
    if (lastOrdseq && bolseqLastText(lastOrdseq) && !confirm(bolseqAgainQuestion(lastOrdseq, ORDSEQ_FORMATO.nomeFile))) return;
    sending.current = true; setFileFailed('');
    try {
      const bytes = ordseqBytes(ordseq.testo);
      const ok = await onAction({ type: 'ts.send', groups: ordseqIn.map(d => ({ orderIds: d.orderIds, kind: d.kind })), via: 'ordseq' }, `File degli ordini per TeamSystem scaricato: ${ordseqIn.length} ${ordseqIn.length === 1 ? 'documento passato' : 'documenti passati'}`, { keepOpen: true });
      if (!ok) { setFileFailed(TS_FILE_NOT_SENT_TEXT); return; }
      try {
        downloadBytes(ORDSEQ_FORMATO.nomeFile, bytes, 'text/plain');
        const at = new Date().toISOString(); setLastOrdseq(at);
        try { localStorage.setItem(ORDSEQ_LAST_KEY, at); } catch { /* segno solo in memoria */ }
      }
      catch { setFileFailed(TS_FILE_NOT_SAVED_TEXT); }
    } finally { sending.current = false; }
  }
  async function sendManual() {
    if (!picked.length || lock || sending.current) return;
    sending.current = true; setFileFailed(''); setSaveFailed('');
    try { await onAction({ type: 'ts.send', groups: picked.map(d => ({ orderIds: d.orderIds, kind: d.kind })), manual: true }, `Segnati come passati: ${picked.length} ${picked.length === 1 ? 'documento' : 'documenti'}`, { keepOpen: true }); }
    finally { sending.current = false; }
  }
  const tabs: [Tab, string, number][] = [['passare', 'Da passare', drafts.length], ['sistema', 'In TeamSystem', waiting.length], ['correggere', 'Da correggere', fixes.length], ['sera', 'Fine giornata', eveningCount]];
  return <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section ref={ref} className="modal ts-modal" role="dialog" aria-modal="true" aria-labelledby="ts-dialog-title" onKeyDown={e => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose(); } }}>
      <header><div><h2 id="ts-dialog-title" tabIndex={-1}>TeamSystem</h2><p>I dati dei pronti da copiare nel DDT o nella fattura accompagnatoria. Il numero lo dà TeamSystem: poi scrivilo qui.</p></div><button type="button" className="modal-close" aria-label="Chiudi la finestra TeamSystem" disabled={busy} onClick={onClose}><X size={20}/></button></header>
      <div className="panel-body stack ts-body">
        <div className="tabs ts-tabs" role="tablist" aria-label="TeamSystem">{tabs.map(([key, label, count]) => <button key={key} type="button" role="tab" id={`ts-tab-${key}`} aria-controls={`ts-panel-${key}`} aria-selected={tab === key} className={'tab ' + (tab === key ? 'active' : '')} onClick={() => setTab(key)}>{label} <span>({count})</span></button>)}</div>
        {error && !inlineError && <div role="alert" className="alert-error"><CircleAlert size={19} aria-hidden="true"/><span>{error}</span></div>}

        {tab === 'passare' && <div role="tabpanel" id="ts-panel-passare" aria-labelledby="ts-tab-passare" className="ts-panel">
          {saved && <div className="notice ts-saved" role="status"><Check size={19} aria-hidden="true"/><div><p>{saved.text} {savedNextText(state, saved.orderId)}</p>{onOpenOrder && <div className="ts-number-actions ts-saved-actions"><button type="button" className="button secondary small" onClick={() => onOpenOrder(saved.orderId)}>Apri l’ordine</button></div>}</div></div>}
          <MancanzeList items={general} onFix={onFix} canFix={canFix} lead="Da sistemare una volta sola, in Configurazione: accendi l’interruttore e premi «Salva le impostazioni»."/>
          {!drafts.length ? <p className="ts-empty">Nessun pronto da passare a TeamSystem. Quando il magazzino segna pronto un ordine, i suoi dati compaiono qui.</p> : <>
            <p className="ts-lead">{isAdmin
              ? 'Apri in TeamSystem la procedura del documento e copia i campi nell’ordine della scheda. Quando TeamSystem ha emesso il documento, salva qui il numero.'
              : 'I dati da copiare in TeamSystem, nell’ordine della maschera. Il numero lo salva l’amministrazione quando il documento è emesso.'}</p>
            {shown.map(d => <DraftCard key={d.id} state={state} prezzi={prezziOf.get(d.id)} carryNotes={carryPriceNotes(d, prezziOf.get(d.id) ?? [])} draft={d} chosen={chosen[d.id] ?? true} onChoose={v => setChosen(c => ({ ...c, [d.id]: v }))} kind={d.kind} proposed={defaultKind(state, d)} onKind={k => setKinds(m => ({ ...m, [d.id]: k }))} refusals={check.rifiuti[d.id] ?? []} notes={check.avvisi[d.id] ?? []} ordseqNotes={ordseqAvvisiScheda(ordseq, d.id, fileOn ? check.avvisi[d.id] ?? [] : [])} fileOn={fileOn} mancanze={mancanzeOf(d.orderIds)} isAdmin={isAdmin} trial={trial} today={today} numbers={state} lock={lock} resend={resendOf(d)} error={saveFailed === d.id ? inlineError : ''} onAction={onAction} onFix={onFix} canFix={canFix} onSaved={v => { setSaved(v); setSaveFailed(''); }} onFailed={f => { setSaveFailed(f ? d.id : ''); if (!f) setSaved(null); }}/>)}
          </>}
        </div>}

        {tab === 'sistema' && <div role="tabpanel" id="ts-panel-sistema" aria-labelledby="ts-tab-sistema" className="ts-panel">
          {!waiting.length ? <p className="ts-empty">Nessun documento in attesa del numero.</p> : <>
            <p className="ts-lead">Documenti passati a TeamSystem: quando l’amministrazione li ha emessi, scrivi tipo, numero e data. Solo dopo la merce può partire.</p>
            {waiting.map(g => <WaitingCard key={g.ref + (g.orders[0].ts?.sig ?? '')} state={state} group={g} draft={waitingDrafts.get(g.ref)} prezzi={waitingPrezzi.get(g.ref)} mancanze={mancanzeOf(g.orders.map(o => o.id))} today={today} numbers={state} isAdmin={isAdmin} lock={lock} error={error ?? ''} onAction={onAction} onFix={onFix} canFix={canFix}/>)}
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
          {/* Con il file spento in Configurazione il pulsante non si vede (collaudo giro 1) e le istruzioni stanno in un
              riquadro chiuso: chi copia a mano vede solo i due pulsanti che gli servono (direttore artistico, 14/12). */}
          {fileOn && <button type="button" className="button primary" disabled={lock || Boolean(fileBlock)} aria-describedby="ts-file-note" onClick={() => { void sendFile(); }}><Download size={16} aria-hidden="true"/>Scarica il file per TeamSystem</button>}
          {fileOn && <p id="ts-file-note" className="ts-file-note">{fileBlock || `${inFile.length} ${inFile.length === 1 ? 'documento' : 'documenti'} nel file ${BOLSEQ_FORMATO.nomeFile}.`}</p>}
          {fileOn && !trial && bolseqLastText(lastFile) && <p className="ts-file-note ts-file-last">{bolseqLastText(lastFile)}</p>}
          <details className="ts-file-how"><summary>Come si importa il file</summary>{!fileOn && <p className="ts-file-note">{fileBlock}</p>}<p className="ts-file-note">{TS_IMPASCII_PROMEMORIA}</p></details>
          {ordseq && <div className="ts-file-ordseq">
            <button type="button" className="button secondary" disabled={lock || Boolean(ordseqBlock)} aria-describedby="ts-ordseq-note" onClick={() => { void sendOrdseq(); }}><Download size={16} aria-hidden="true"/>Scarica il file degli ordini (ORDSEQ)</button>
            {ordseqSegnaposto() && <div className="notice amber ts-ordseq-segnaposto"><CircleAlert size={19} aria-hidden="true"/><div><p>{ordseqSegnaposto()}</p></div></div>}
            <p id="ts-ordseq-note" className="ts-file-note">{ordseqBlock || `${ordseqIn.length} ${ordseqIn.length === 1 ? 'documento' : 'documenti'} nel file ${ORDSEQ_FORMATO.nomeFile}.`}</p>
            {!trial && bolseqLastText(lastOrdseq) && <p className="ts-file-note ts-file-last">{bolseqLastText(lastOrdseq, ORDSEQ_FORMATO.nomeFile)}</p>}
            {picked.some(d => ordseq.rifiuti[d.id]) && <details className="ts-file-how"><summary>Fuori dal file degli ordini</summary><ul className="ts-ordseq-out">{picked.filter(d => ordseq.rifiuti[d.id]).map(d => <li key={d.id}>{d.customer.name}: {ordseq.rifiuti[d.id].join(' ')}</li>)}</ul></details>}
            <details className="ts-file-how"><summary>Come si importa il file degli ordini</summary><p className="ts-file-note">{ORDSEQ_IMPASCII_PROMEMORIA}</p></details>
          </div>}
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
