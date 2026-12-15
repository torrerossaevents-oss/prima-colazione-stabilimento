"use client";
/**
 * Finestre della scheda dell'ordine › «Altro» (Carichi 7/9, 11/12/2026). Solo i campi: l'azione la costruisce fixAction
 * (lib/dispatch-input.ts) e le regole stanno nel dominio. Campi non controllati dove si può, così dopo un rifiuto del
 * server quello che è scritto resta.
 * - TsIssueFields: documento emesso in TeamSystem scritto a mano (amministrazione, riserva quando il file non si usa);
 * - DocFixFields: correggi il documento di un'uscita; SwapLotFields: lotto preso diverso sul pronto;
 * - FixShippedFields: lotto partito diverso dopo la partenza; CustomerRefFields: rif. ordine del cliente;
 * - EpalFields: EPAL rese oppure saldo iniziale e rettifiche;
 * - FailedFields: consegna non riuscita (giro 1): reso in quarantena, EPAL rientrate, promemoria per TeamSystem.
 */
import { useState, type ReactNode } from 'react';
import { availableForLot, DOC_KIND_NAMES, docReference, docReplaces, docReuseText, docUsedOnlyInIndex, normalizeDocNumber, orderShipments, sameDocumentExits, type DocKind, type EpalBalance, type Order, type Product, type State } from '../lib/domain';
import { sameDocumentOrders, tsIssueKind } from '../lib/dispatch-input';
import { shipmentViews } from '../lib/shipments';
import { altPending, swapReopened } from '../lib/ts-mancanze';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const dmy = (d: string) => d.split('-').reverse().join('/');
const signed = (v: number) => v < 0 ? `−${n(-v)}` : n(v);

function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return <label className={'field' + (wide ? ' span-2' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function KindChoice({ value, onChange }: { value: DocKind; onChange: (k: DocKind) => void }) {
  return <fieldset className="field segmented-field"><legend>Tipo di documento</legend>
    <div className="segmented two" role="radiogroup" aria-label="Tipo di documento">{(['DDT', 'FA'] as const).map(k => <label key={k} className={value === k ? 'active' : ''}><input type="radio" name="kind" value={k} checked={value === k} onChange={() => onChange(k)}/>{DOC_KIND_NAMES[k]}</label>)}</div>
  </fieldset>;
}

/** «Sarà registrato come «DDT 128 del 11/12/2026».», solo con un numero valido e una data. */
function willBe(kind: DocKind, number: string, date: string): string {
  const num = normalizeDocNumber(number);
  return num && date ? `Sarà registrato come «${docReference({ kind, number: num, date })}».` : '';
}

const lotText = (state: State, lotId: string, product: (id: string) => Product | undefined) => { const lot = state.lots.find(l => l.id === lotId); const p = product(lot?.productId ?? ''); return `${p?.code ?? '—'} · lotto ${lot?.code ?? '—'}`; };

/**
 * Un numero, un tipo o un anno diverso sostituisce il documento salvato (docReplaces). Il vecchio torna libero solo con
 * questa casella (collaudo finale e collaudo 3, 14/12): senza, resta fra i numeri usati. Revisione del reparto (S1): vale
 * anche per i numeri scambiati fra due uscite, non solo per quelli battuti male.
 */
export const WRONG_PREVIOUS_LABEL = 'Il numero di prima non è di questo ordine (era sbagliato o è di un’altra uscita)';
/** In «Correggi documento» si parla dell'uscita (collaudo 8): il numero di prima può essere di un'altra uscita dello stesso ordine. */
export const WRONG_PREVIOUS_EXIT_LABEL = 'Il numero di prima non è di questa uscita (era sbagliato o è di un’altra uscita)';
export function WrongPrevious({ previous, checked, onChange, exit }: { previous: string; checked?: boolean; onChange?: (v: boolean) => void; exit?: boolean }) {
  return <div className="wrong-previous">
    <label className="check-label"><input type="checkbox" name="wrongPrevious" value="si" {...(onChange ? { checked: Boolean(checked), onChange: e => onChange(e.target.checked) } : {})}/>{exit ? WRONG_PREVIOUS_EXIT_LABEL : WRONG_PREVIOUS_LABEL}</label>
    <p className="form-help">{exit
      ? <>Spunta se {previous} non è di questa uscita: torna libero e l’uscita giusta potrà prenderlo. Se non la spunti resta fra i numeri usati: un’altra uscita lo prende solo confermando che è sua.</>
      : <>Spunta se {previous} non è di questo ordine: torna libero e l’ordine giusto potrà prenderlo. Se non la spunti resta fra i numeri usati: un altro ordine lo prende solo confermando che è suo.</>}</p>
  </div>;
}

/**
 * Numero rimasto solo fra i numeri usati dopo una correzione (S1, revisione del reparto): la conferma esplicita «Sì, il DDT
 * … è di questo ordine: usalo qui» (reuse), con dove era. Senza la casella il server rifiuta.
 */
export function ReuseNumber({ kind, number, where }: { kind: DocKind; number: string; where: string }) {
  return <div className="wrong-previous reuse-number">
    <p className="form-help">{DOC_KIND_NAMES[kind]} {number} è fra i numeri già usati: {where}. Nessun documento del gestionale lo usa adesso.</p>
    <label className="check-label"><input type="checkbox" name="reuse" value="si"/>{docReuseText(kind, number)}</label>
  </div>;
}

export function TsIssueFields({ order, state, today }: { order: Order; state: State; today: string }) {
  const ts = order.ts;
  const [kind, setKind] = useState<DocKind>(() => tsIssueKind(state, order));
  const [number, setNumber] = useState(ts?.number ?? '');
  const [date, setDate] = useState(ts?.date ?? today);
  const others = sameDocumentOrders(state, order).slice(1).map(id => state.orders.find(o => o.id === id)!);
  // S1: il numero scritto è rimasto solo fra i numeri usati dopo una correzione (non è di questo ordine già).
  const where = docUsedOnlyInIndex(state, kind, date, number);
  return <>
    <p className="fix-head">{order.customer} · ordine {order.id.slice(0, 8).toUpperCase()} · uscita {order.prepared?.n ?? '—'}{ts ? ` · rif. ${ts.ref}` : ''}</p>
    {ts?.number && ts.date && <p className="notice amber dispatch-note">Già registrato: {docReference({ kind: ts.kind, number: ts.number, date: ts.date })}. Lo stesso numero lo conferma dopo una correzione del pronto; un numero o un tipo diverso lo sostituisce.</p>}
    <KindChoice value={kind} onChange={setKind}/>
    <div className="form-grid">
      <Field label="Numero"><input name="number" required maxLength={20} spellCheck={false} autoComplete="off" inputMode="text" value={number} onChange={e => setNumber(e.target.value)} data-autofocus placeholder="es. 128"/></Field>
      <Field label="Data"><input name="date" type="date" required max={today} value={date} onChange={e => setDate(e.target.value)}/></Field>
    </div>
    <p className="fix-preview" aria-live="polite">{willBe(kind, number, date)}</p>
    {ts?.number && ts.date && docReplaces({ kind: ts.kind, number: ts.number, date: ts.date }, kind, number, date) && <WrongPrevious previous={docReference({ kind: ts.kind, number: ts.number, date: ts.date })}/>}
    {where && <ReuseNumber key={`${kind}|${number}|${date}`} kind={kind} number={normalizeDocNumber(number)!} where={where}/>}
    {others.length > 0 && <p className="form-help">Vale anche per {others.map(o => `${o.customer} (ordine ${o.id.slice(0, 8).toUpperCase()})`).join(', ')}: stesso documento.</p>}
    <p className="form-help">Scrivilo solo dopo averlo emesso in TeamSystem: è la riserva quando il file non si usa.</p>
  </>;
}

export function DocFixFields({ order, state, today }: { order: Order; state: State; today: string }) {
  const exits = shipmentViews(order);
  const [exit, setExit] = useState(() => String(exits.at(-1)?.n ?? ''));
  const current = exits.find(x => String(x.n) === exit);
  const [kind, setKind] = useState<DocKind>(current?.doc?.kind ?? 'DDT');
  const [number, setNumber] = useState('');
  const [date, setDate] = useState(current?.doc?.date ?? today);
  // Collaudo 7: numero tolto da un'altra uscita senza casella (numeri scambiati): si riprende con la conferma, come in ts.issue.
  const where = docUsedOnlyInIndex(state, kind, date, number);
  // Collaudo 8: documento unico con altri ordini: la correzione vale anche lì.
  const same = current ? sameDocumentExits(state, order, current.n) : { exits: [], pending: [] };
  const alsoFor = [...new Set([...same.exits.map(({ o, d }) => `${o.customer} (ordine ${o.id.slice(0, 8).toUpperCase()}, uscita ${d.n})`), ...same.pending.map(o => `${o.customer} (ordine ${o.id.slice(0, 8).toUpperCase()}, non ancora partito)`)])];
  return <>
    <Field label="Uscita"><select name="exit" value={exit} onChange={e => setExit(e.target.value)}>{exits.map(x => <option key={x.n} value={String(x.n)}>Uscita {x.n} · {x.reference}</option>)}</select></Field>
    <KindChoice value={kind} onChange={setKind}/>
    <div className="form-grid">
      <Field label="Numero"><input name="number" required maxLength={20} spellCheck={false} value={number} onChange={e => setNumber(e.target.value)} data-autofocus placeholder="es. 128"/></Field>
      <Field label="Data"><input name="date" type="date" required max={today} value={date} onChange={e => setDate(e.target.value)}/></Field>
    </div>
    <p className="fix-preview" aria-live="polite">{willBe(kind, number, date)}</p>
    {current?.doc?.number && docReplaces({ kind: current.doc.kind, number: current.doc.number, date: current.doc.date }, kind, number, date) && <WrongPrevious key={exit} exit previous={docReference({ kind: current.doc.kind, number: current.doc.number, date: current.doc.date })}/>}
    {where && <ReuseNumber key={`${exit}|${kind}|${number}|${date}`} kind={kind} number={normalizeDocNumber(number)!} where={where}/>}
    {alsoFor.length > 0 && <p className="form-help">Vale anche per {alsoFor.join(', ')}: stesso documento.</p>}
    <div className="form-grid">
      <Field label="Motivo della correzione" wide><textarea name="reason" required maxLength={300}/></Field>
      <Field label="Responsabile"><input name="responsible" required maxLength={100}/></Field>
    </div>
    <p className="form-help">Cambia solo tipo, numero e data. Pedane, EPAL e mezzo restano come registrati.</p>
  </>;
}

export function SwapLotFields({ order, state, today, product, initialFrom, busy, onKeep }: { order: Order; state: State; today: string; product: (id: string) => Product | undefined; initialFrom?: string; busy?: boolean; onKeep?: (lotId: string) => void }) {
  const ready = (order.prepared?.lines ?? []).filter(l => l.quantity > 0);
  const [from, setFrom] = useState(ready.find(l => l.lotId === initialFrom)?.lotId ?? ready[0]?.lotId ?? '');
  const fromLot = state.lots.find(l => l.id === from);
  const unit = product(fromLot?.productId ?? '')?.unit ?? '';
  const choices = state.lots.filter(l => fromLot && l.productId === fromLot.productId && l.id !== from && !(l.expiry && l.expiry < today) && l.quantity - l.blocked > 0)
    .sort((a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999') || a.code.localeCompare(b.code));
  const fromLine = ready.find(l => l.lotId === from);
  const max = fromLine?.quantity ?? 0;
  const [qty, setQty] = useState('');
  // Riga spuntata cambiata solo in parte: si chiede se il resto è davvero del lotto scritto (collaudo 3, 14/12).
  const q = Number(qty); const rest = fromLine?.altLot && Number.isInteger(q) && q >= 1 && q < max ? max - q : 0;
  // Righe spuntate «ha preso un altro lotto» ancora da cambiare: si dice quante restano (collaudo 14/12).
  const pending = altPending(order);
  const others = pending.filter(l => l.lotId !== from).length;
  // Riga riaperta per il resto (collaudo 4, 14/12): se il resto è davvero del lotto scritto si dice senza registrare un cambio.
  const reopened = Boolean(onKeep) && swapReopened(order, from);
  return <>
    <p className="fix-head">{order.customer} · pronto dell’uscita {order.prepared?.n ?? '—'}</p>
    {pending.length > 0 && <p className="notice amber dispatch-note swap-pending" role="status">{others === 0 ? 'Ultima riga spuntata «ha preso un altro lotto».' : others === 1 ? 'Dopo questa resta 1 riga spuntata «ha preso un altro lotto»: si apre subito dopo.' : `Dopo questa restano ${n(others)} righe spuntate «ha preso un altro lotto»: si aprono una dopo l’altra.`} {pending.length === 1 ? 'Finché non la registri' : 'Finché non le registri'}, la scheda per TeamSystem dice «Manca il lotto preso davvero».</p>}
    {reopened && fromLine && <div className="swap-keep">
      <p className="form-help">Una parte di questa riga è già cambiata. Se per i rimanenti il magazziniere ha preso proprio il lotto scritto, confermalo qui: non si registra nessun cambio.</p>
      <button type="button" className="button secondary" disabled={busy} onClick={() => onKeep!(from)}>I rimanenti {n(fromLine.quantity)} {unit} sono del lotto {fromLot?.code}: nessun cambio</button>
    </div>}
    <div className="form-grid">
      <Field label="Lotto scritto nel pronto" wide><select name="fromLotId" required value={from} onChange={e => { setFrom(e.target.value); setQty(''); }}>{ready.map(l => <option key={l.lotId} value={l.lotId}>{lotText(state, l.lotId, product)} · {n(l.quantity)} {product(state.lots.find(x => x.id === l.lotId)?.productId ?? '')?.unit}</option>)}</select></Field>
      <Field label="Lotto preso davvero" wide>{choices.length ? <select name="toLotId" required key={from}>{choices.map(l => <option key={l.id} value={l.id}>L {l.code} · TMC {l.expiry ? dmy(l.expiry) : '—'} · {l.area} · {n(Math.max(0, availableForLot(state, l.id, today)))} liberi</option>)}</select> : <p className="form-help">Nessun altro lotto valido di questo articolo in magazzino.</p>}</Field>
      <Field label="Quantità" hint={`Al massimo ${n(max)} ${unit}.`}><span className="unit-input"><input name="quantity" type="number" min="1" max={max} step="1" required inputMode="numeric" value={qty} onChange={e => setQty(e.target.value)}/><span>{unit}</span></span></Field>
      <Field label="Motivo" wide><textarea name="reason" required maxLength={300} placeholder="es. il lotto scritto era dietro, preso quello davanti"/></Field>
    </div>
    {rest > 0 && <div className="wrong-previous">
      <label className="check-label"><input type="checkbox" name="restSame" value="si"/>Gli altri {n(rest)} {unit} sono davvero del lotto {fromLot?.code}</label>
      <p className="form-help">Se non la spunti, la riga resta «ha preso un altro lotto» e si riapre per il resto: la scheda per TeamSystem aspetta.</p>
    </div>}
    <p className="form-help">Il pronto cambia lotto, la giacenza no. Il lotto scritto torna libero.</p>
  </>;
}

export function FixShippedFields({ order, state, product }: { order: Order; state: State; product: (id: string) => Product | undefined }) {
  const exits = shipmentViews(order);
  const [exit, setExit] = useState(() => String(exits.at(-1)?.n ?? ''));
  const sent = (exits.find(x => String(x.n) === exit)?.quantities ?? []).filter(q => q.quantity > 0);
  const [from, setFrom] = useState(sent[0]?.lotId ?? '');
  const fromId = sent.some(q => q.lotId === from) ? from : sent[0]?.lotId ?? '';
  const fromLot = state.lots.find(l => l.id === fromId);
  const unit = product(fromLot?.productId ?? '')?.unit ?? '';
  const choices = state.lots.filter(l => fromLot && l.productId === fromLot.productId && l.id !== fromId && l.quantity - l.blocked > 0).sort((a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999'));
  const max = sent.find(q => q.lotId === fromId)?.quantity ?? 0;
  return <>
    <div className="form-grid">
      <Field label="Uscita" wide><select name="exit" value={exit} onChange={e => setExit(e.target.value)}>{exits.map(x => <option key={x.n} value={String(x.n)}>Uscita {x.n} · {x.reference}</option>)}</select></Field>
      <Field label="Lotto scritto nel documento" wide><select name="fromLotId" required value={fromId} onChange={e => setFrom(e.target.value)}>{sent.map(q => <option key={q.lotId} value={q.lotId}>{lotText(state, q.lotId, product)} · partiti {n(q.quantity)} {product(state.lots.find(x => x.id === q.lotId)?.productId ?? '')?.unit}</option>)}</select></Field>
      <Field label="Lotto partito davvero" wide>{choices.length ? <select name="toLotId" required key={fromId}>{choices.map(l => <option key={l.id} value={l.id}>L {l.code} · TMC {l.expiry ? dmy(l.expiry) : '—'} · {l.area} · {n(l.quantity - l.blocked)} in magazzino</option>)}</select> : <p className="form-help">Nessun altro lotto di questo articolo in magazzino.</p>}</Field>
      <Field label="Quantità" hint={`Al massimo ${n(max)} ${unit}.`}><span className="unit-input"><input name="quantity" type="number" min="1" max={max} step="1" required inputMode="numeric"/><span>{unit}</span></span></Field>
      <Field label="Responsabile"><input name="responsible" required maxLength={100}/></Field>
      <Field label="Motivo" wide><textarea name="reason" required maxLength={300}/></Field>
    </div>
    <p className="form-help">Il lotto scritto torna in magazzino, quello partito davvero esce: serve per il richiamo.</p>
  </>;
}

export function CustomerRefFields({ order, today }: { order: Order; today: string }) {
  return <>
    <div className="form-grid">
      <Field label="Numero dell’ordine del cliente (OdA)" hint="Vuoto = togli il riferimento."><input name="refNumber" maxLength={40} spellCheck={false} defaultValue={order.customerRef?.number ?? ''} data-autofocus placeholder="es. 4500012345"/></Field>
      <Field label="Data dell’ordine del cliente (facoltativa)"><input name="refDate" type="date" max={today} defaultValue={order.customerRef?.date ?? ''}/></Field>
    </div>
    <p className="form-help">Esce sulla scheda di carico e nel documento per TeamSystem. La GDO lo chiede sempre.</p>
  </>;
}

export function FailedFields({ order }: { order: Order }) {
  const exits = shipmentViews(order).filter(x => !order.documents.find(d => d.reference === x.reference && d.quantities?.length)?.failed);
  const [exit, setExit] = useState(() => String(exits.at(-1)?.n ?? ''));
  const current = exits.find(x => String(x.n) === exit);
  return <>
    <p className="fix-head">{order.customer} · ordine {order.id.slice(0, 8).toUpperCase()}</p>
    {!exits.length ? <p className="notice amber dispatch-note">Nessuna uscita da segnare come non riuscita.</p> : <>
      <Field label="Uscita"><select name="exit" value={exit} onChange={e => setExit(e.target.value)}>{exits.map(x => <option key={x.n} value={String(x.n)}>Uscita {x.n} · {x.reference}</option>)}</select></Field>
      <div className="form-grid">
        <Field label="Perché non è riuscita" wide><textarea name="reason" required maxLength={300} data-autofocus placeholder="es. cliente chiuso, merce rifiutata"/></Field>
      </div>
      {(current?.load?.epalOut ?? 0) > 0 && <label className="check-label"><input type="checkbox" name="epalBack" value="si" defaultChecked/>Sono tornate anche le {n(current!.load!.epalOut)} EPAL consegnate</label>}
      <p className="form-help">Tutta la merce dell’uscita torna in quarantena, bloccata, nell’area del suo lotto, su righe separate dalla merce buona. Se per questo documento c’è già un «Reso», usa «Reso» anche per il resto. L’amministrazione trova la voce in «Da correggere in TeamSystem» per la nota di credito.</p>
    </>}
  </>;
}

export function EpalFields({ kind, name, balance }: { kind: 'rese' | 'rettifica'; name: string; balance?: EpalBalance }) {
  const canStart = !balance?.started;
  const [rese, setRese] = useState(0);
  const [epalKind, setEpalKind] = useState<'iniziale' | 'rettifica'>(canStart ? 'iniziale' : 'rettifica');
  const [direction, setDirection] = useState<'piu' | 'meno'>('piu');
  const now = balance ? `${name}: saldo ${signed(balance.balance)} EPAL${balance.started ? '' : ', saldo iniziale da registrare'}.` : `${name}: saldo EPAL da avviare.`;
  if (kind === 'rese') return <>
    <p className="fix-head">{now}</p>
    <div className="form-grid">
      <Field label="EPAL rese"><span className="unit-input"><input name="quantity" type="number" min="1" max="999" step="1" required inputMode="numeric" data-autofocus onInput={e => setRese(Number((e.target as HTMLInputElement).value) || 0)}/><span>EPAL</span></span></Field>
      <Field label="Nota (facoltativa)" wide><input name="note" maxLength={300} placeholder="es. riportate dall’autista"/></Field>
    </div>
    {balance && rese > Math.max(0, balance.balance) && <p className="notice amber dispatch-note" role="status">Rese più EPAL di quelle che ha ({signed(balance.balance)}): controlla il numero.</p>}
    <p className="form-help">Il saldo scende delle EPAL rese; può andare sotto zero (allora le dobbiamo noi).</p>
  </>;
  return <>
    <p className="fix-head">{now}</p>
    <fieldset className="field segmented-field"><legend>Che cosa registri</legend>
      <div className="segmented two" role="radiogroup" aria-label="Che cosa registri">
        {canStart && <label className={epalKind === 'iniziale' ? 'active' : ''}><input type="radio" name="epalKind" value="iniziale" checked={epalKind === 'iniziale'} onChange={() => setEpalKind('iniziale')}/>Saldo iniziale firmato</label>}
        <label className={epalKind === 'rettifica' ? 'active' : ''}><input type="radio" name="epalKind" value="rettifica" checked={epalKind === 'rettifica'} onChange={() => setEpalKind('rettifica')}/>Rettifica</label>
      </div>
    </fieldset>
    {epalKind === 'rettifica' && <fieldset className="field segmented-field"><legend>Aggiungi o togli</legend>
      <div className="segmented two" role="radiogroup" aria-label="Aggiungi o togli">
        <label className={direction === 'piu' ? 'active' : ''}><input type="radio" name="direction" value="piu" checked={direction === 'piu'} onChange={() => setDirection('piu')}/>Aggiungi</label>
        <label className={direction === 'meno' ? 'active' : ''}><input type="radio" name="direction" value="meno" checked={direction === 'meno'} onChange={() => setDirection('meno')}/>Togli</label>
      </div>
    </fieldset>}
    <div className="form-grid">
      <Field label={epalKind === 'iniziale' ? 'EPAL nostre dal cliente' : 'Quante EPAL'}><span className="unit-input"><input name="quantity" type="number" min={epalKind === 'iniziale' ? 0 : 1} max="999" step="1" required inputMode="numeric" data-autofocus/><span>EPAL</span></span></Field>
      <Field label="Responsabile"><input name="responsible" required maxLength={100}/></Field>
      <Field label="Motivo" wide><textarea name="reason" required maxLength={300} placeholder={epalKind === 'iniziale' ? 'es. foglio firmato dal cliente il 10/12/2026' : 'es. conta al rientro del furgone'}/></Field>
    </div>
    {epalKind === 'iniziale' && <p className="form-help">Scrivi quante EPAL nostre aveva il cliente prima del 11/12/2026, come sul foglio firmato.</p>}
  </>;
}

/** Uscite registrate: serve per sapere se le correzioni dopo la partenza hanno senso. */
export const hasShipments = (order: Order) => orderShipments(order).length > 0;
