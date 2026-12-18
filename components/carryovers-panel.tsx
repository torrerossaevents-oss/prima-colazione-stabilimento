"use client";
/**
 * Riporto al prossimo ordine, le pagine (PR F, pezzo F16; fatti fissi di Teo del 14/12/2026). Solo amministrazione.
 * - CarryoverChoices: nel nuovo ordine, il riquadro «Già aggiunti dall'ordine N del gg/mm» per ogni riporto in attesa del
 *   cliente, con Aggiungi / Lascia in attesa / Togli e annulla (con il motivo). Di base si aggiunge: il riporto entra da solo.
 * - CarryoversPanel: l'elenco «Riporti in attesa» nella pagina Ordini, dal più vecchio, con il contatore nel titolo e
 *   «Annulla» con il motivo (carryover.cancel, resta nello storico).
 * Le regole stanno in lib/domain.ts (order.create con carry, carryover.cancel): qui solo le scelte e i testi.
 * Niente di questo va sul documento: DDT e fattura hanno solo quello che parte quel giorno.
 */
import { useState, type FormEvent } from 'react';
import { CornerDownRight, Undo2 } from 'lucide-react';
import { allocateFefo, type Action, type Carryover, type LinePrice, type Order, type Product, type State } from '../lib/domain';

export type CarryMode = 'take' | 'keep' | 'cancel';
export type CarryChoices = Record<string, { mode: CarryMode; reason: string }>;
type Row = { productId: string; quantity: number };

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
/** «2026-12-14» → «14/12». */
export const carryDay = (day: string) => day.split('-').slice(1).reverse().join('/');
const dayOfIso = (iso: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date(iso));
/** Giorni interi fra due giorni «AAAA-MM-GG». */
const daysBetween = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86_400_000));

/** Riporti in attesa di un cliente, dal più vecchio. */
export function customerCarryovers(state: Pick<State, 'carryovers'>, customerId: string): Carryover[] {
  if (!customerId) return [];
  return (state.carryovers ?? []).filter(c => c.customerId === customerId).sort((a, b) => a.at.localeCompare(b.at));
}
/** «dall'ordine n. 4512 del 14/12» oppure «dall'ordine del 14/12». */
export function carryOrigin(c: Pick<Carryover, 'fromCustomerOrderNo' | 'fromDate'>): string {
  return `dall’ordine ${c.fromCustomerOrderNo ? `n. ${c.fromCustomerOrderNo} ` : ''}del ${carryDay(c.fromDate)}`;
}
const modeOf = (choices: CarryChoices, id: string): CarryMode => choices[id]?.mode ?? 'take';
/** Quantità prese dai riporti, per articolo. */
export function carryTaken(waiting: Carryover[], choices: CarryChoices): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of waiting) if (modeOf(choices, c.id) === 'take') out.set(c.productId, (out.get(c.productId) ?? 0) + c.quantity);
  return out;
}
/** Righe scritte più i riporti presi, sommati per articolo come fa il server: servono per il «da produrre» e le pedane. */
export function carryRows(rows: Row[], waiting: Carryover[], choices: CarryChoices): Row[] {
  const taken = carryTaken(waiting, choices);
  const out = rows.map(r => ({ ...r, quantity: (r.quantity || 0) + (r.productId ? taken.get(r.productId) ?? 0 : 0) }));
  for (const [productId, quantity] of taken) if (!rows.some(r => r.productId === productId)) out.push({ productId, quantity });
  return out;
}
/** Il campo carry di order.create: tutti gli id in attesa, ognuno in una sola lista. */
export function carryInput(waiting: Carryover[], choices: CarryChoices): { take: string[]; keep: string[]; cancel: { id: string; reason: string }[] } {
  return {
    take: waiting.filter(c => modeOf(choices, c.id) === 'take').map(c => c.id),
    keep: waiting.filter(c => modeOf(choices, c.id) === 'keep').map(c => c.id),
    cancel: waiting.filter(c => modeOf(choices, c.id) === 'cancel').map(c => ({ id: c.id, reason: choices[c.id]?.reason.trim() ?? '' })),
  };
}
/** Un riporto tolto senza motivo: il testo dell'errore, altrimenti ''. */
export function carryProblem(waiting: Carryover[], choices: CarryChoices, product: (id: string) => Product | undefined): string {
  const bad = waiting.find(c => modeOf(choices, c.id) === 'cancel' && !(choices[c.id]?.reason ?? '').trim());
  return bad ? `Scrivi perché togli il riporto di ${product(bad.productId)?.code ?? 'questo articolo'}: resta nello storico.` : '';
}
/** «Parte subito e riporta il resto» senza niente in cella: l'ordine resterebbe vuoto (il server lo rifiuta). */
export function carryRestEmpty(state: State, rows: Row[], today: string, date: string): boolean {
  return rows.filter(r => r.productId && r.quantity > 0).every(r => allocateFefo(state, r.productId, r.quantity, today, undefined, date || undefined).lines.length === 0);
}
/** Righe con la sola parte che c'è in cella: le pedane di «Parte subito e riporta il resto» (il resto non è dell'ordine). */
export function carryRestRows(state: State, rows: Row[], today: string, date: string): Row[] {
  return rows.filter(r => r.productId && r.quantity > 0).map(r => ({ productId: r.productId, quantity: r.quantity - allocateFefo(state, r.productId, r.quantity, today, undefined, date || undefined).missing })).filter(r => r.quantity > 0);
}

/** «3,200 €, sconti 10 + 5 %, listino del 14/12»: solo dentro il gestionale, per l'amministrazione. */
export function carryPriceText(price: LinePrice | undefined): string {
  if (!price) return 'prezzo di origine non registrato';
  const euro = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(price.unit);
  return `prezzo di origine ${euro} €${price.discounts?.length ? `, sconti ${price.discounts.map(d => n(d)).join(' + ')} %` : ''}${price.listDate ? `, listino del ${carryDay(price.listDate)}` : ''}`;
}

/**
 * Note interne della scheda TeamSystem (mai dentro un «Copia»): una per riporto entrato negli ordini della bozza e con
 * l'articolo fra le sue righe. «Riporto dall'ordine n. 4512 del 14/12: CRN-01 40 CRT, prezzo di origine 3,20 €…».
 */
export function carryTsNotes(orders: Pick<Order, 'carried'>[], productIds: string[], product: (id: string) => Product | undefined): string[] {
  return orders.flatMap(o => (o.carried ?? []).filter(c => productIds.includes(c.productId)).map(c => {
    const p = product(c.productId);
    return `Riporto ${carryOrigin(c)}: ${p?.code ?? 'articolo'} ${n(c.quantity)} ${p?.unit ?? ''}, ${carryPriceText(c.price)}. Usa questo prezzo e verifica lo sconto del cliente in TeamSystem.`.replace(/ ,/g, ',');
  }));
}

/** Riquadro del nuovo ordine: un riporto per riga, con la scelta e il conto di quanto c'è in cella. */
export function CarryoverChoices({ state, waiting, rows, choices, onChange, today, date, product, disabled }: {
  state: State; waiting: Carryover[]; rows: Row[]; choices: CarryChoices; onChange: (next: CarryChoices) => void;
  today: string; date: string; product: (id: string) => Product | undefined; disabled: boolean;
}) {
  if (!waiting.length) return null;
  const set = (id: string, patch: Partial<{ mode: CarryMode; reason: string }>) => onChange({ ...choices, [id]: { mode: modeOf(choices, id), reason: choices[id]?.reason ?? '', ...patch } });
  const total = carryRows(rows, waiting, choices);
  return <fieldset className="carry-box" disabled={disabled}>
    <legend>Riporti in attesa per questo cliente</legend>
    <p className="carry-lead">Entrano da soli in questo ordine. Se il cliente li ha già riordinati, lasciali in attesa o toglili.</p>
    <ul className="carry-list">{waiting.map(c => {
      const p = product(c.productId); const mode = modeOf(choices, c.id); const name = `carry-${c.id}`;
      const sum = total.find(r => r.productId === c.productId)?.quantity ?? 0;
      const plan = mode === 'take' && p ? allocateFefo(state, p.id, sum, today, undefined, date || undefined) : null;
      return <li key={c.id} className={'carry-item ' + mode}>
        <p className="carry-what"><CornerDownRight size={16} aria-hidden="true"/><span>{mode === 'take' ? 'Già aggiunti' : 'Riporto'} {carryOrigin(c)}: <span className="nowrap">{p?.code ?? 'articolo'} · {p?.name ?? 'non in catalogo'} · {n(c.quantity)} {p?.unit ?? ''}</span>{c.times > 1 ? ` · riportato ${c.times} volte` : ''}</span></p>
        {c.note && <p className="carry-note">{c.note.charAt(0).toUpperCase() + c.note.slice(1)}.</p>}
        <div className="segmented carry-modes" role="radiogroup" aria-label={`Riporto di ${p?.code ?? 'articolo'} ${carryOrigin(c)}`}>
          {([['take', 'Aggiungi'], ['keep', 'Lascia in attesa'], ['cancel', 'Togli e annulla']] as const).map(([m, label]) => <label key={m} className={mode === m ? 'active' : ''}><input type="radio" name={name} checked={mode === m} onChange={() => set(c.id, { mode: m })}/>{label}</label>)}
        </div>
        {mode === 'take' && plan && <p className="carry-sum">Nell’ordine {n(sum)} {p!.unit} di {p!.code}{sum > c.quantity ? ` (${n(sum - c.quantity)} scritti + ${n(c.quantity)} riportati)` : ''}: {plan.missing ? `${n(sum - plan.missing)} in cella, ${n(plan.missing)} da produrre` : 'tutti in cella'}.</p>}
        {mode === 'keep' && <p className="carry-sum">Resta da parte per il prossimo ordine del cliente.</p>}
        {mode === 'cancel' && <label className="field carry-reason"><span>Perché lo togli?</span><input value={choices[c.id]?.reason ?? ''} maxLength={300} required placeholder="Es. il cliente l’ha già riordinato" onChange={e => set(c.id, { reason: e.target.value })}/><small>Il riporto si annulla e resta nello storico.</small></label>}
      </li>;
    })}</ul>
  </fieldset>;
}

/** Elenco «Riporti in attesa» della pagina Ordini: chiuso di base, il titolo fa da contatore. */
export default function CarryoversPanel({ state, today, disabled, onAction }: {
  state: State; today: string; disabled: boolean;
  onAction: (action: Action, message: string) => Promise<boolean>;
}) {
  const [cancelId, setCancelId] = useState('');
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState(false);
  const list = [...(state.carryovers ?? [])].sort((a, b) => a.at.localeCompare(b.at));
  // Interruttore spento e nessun riporto: niente di nuovo nella pagina.
  if (!list.length && !state.carichi?.carryEnabled) return null;
  const customer = (id: string) => (state.customers ?? []).find(c => c.id === id);
  const product = (id: string) => state.products.find(p => p.id === id);
  const oldest = list.length ? daysBetween(dayOfIso(list[0].at), today) : 0;
  async function cancel(e: FormEvent, c: Carryover) {
    e.preventDefault(); if (disabled || !reason.trim()) return;
    const p = product(c.productId);
    if (await onAction({ type: 'carryover.cancel', carryoverId: c.id, reason: reason.trim() }, `Riporto annullato · ${p?.code ?? ''} ${n(c.quantity)} ${p?.unit ?? ''}`.trim())) { setCancelId(''); setReason(''); }
  }
  return <details className="carry-panel" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><span className="carry-panel-title">Riporti in attesa</span><span className={'chip ' + (list.length ? 'blue' : 'gray')}>{n(list.length)}</span><span className="carry-panel-hint">{list.length ? `il più vecchio aspetta da ${oldest === 0 ? 'oggi' : oldest === 1 ? '1 giorno' : `${n(oldest)} giorni`}` : 'nessuno: si mettono da parte quando arriva l’ordine'}</span></summary>
    <div className="carry-panel-body">
      <p className="carry-lead">Merce ancora da produrre, tolta da un ordine e messa da parte: entra da sola nel prossimo ordine del cliente, con il prezzo di allora. Non conta come «da produrre» finché aspetta.</p>
      {list.length > 0 && <ul className="carry-rows">{list.map(c => {
        const cu = customer(c.customerId); const p = product(c.productId); const from = state.orders.find(o => o.id === c.fromOrderId);
        const days = daysBetween(dayOfIso(c.at), today);
        const flags = [cu && !cu.active ? 'cliente disattivato' : '', from?.status === 'cancelled' ? 'ordine di origine annullato' : '', c.note ?? ''].filter(Boolean);
        const asking = cancelId === c.id;
        return <li key={c.id} className="carry-row">
          <div className="carry-row-main">
            <p className="carry-row-who">{cu ? `${cu.code} · ${cu.name}` : 'Cliente non trovato'}</p>
            <p className="carry-row-what">{p ? `${p.code} · ${p.name}` : 'Articolo non in catalogo'} · <span className="nowrap">{n(c.quantity)} {p?.unit ?? ''}</span></p>
            <p className="carry-row-from">{carryOrigin(c).replace(/^d/, 'D')} · in attesa da {days === 0 ? 'oggi' : days === 1 ? '1 giorno' : `${n(days)} giorni`}{c.times > 1 ? ` · riportato ${n(c.times)} volte` : ''}</p>
            {flags.length > 0 && <p className="carry-row-flags">{flags.map(f => <span key={f} className="chip amber">{f}</span>)}</p>}
          </div>
          {!asking ? <button type="button" className="button secondary carry-cancel" disabled={disabled} onClick={() => { setCancelId(c.id); setReason(''); }}><Undo2 size={16} aria-hidden="true"/>Annulla</button>
            : <form className="carry-cancel-form" onSubmit={e => void cancel(e, c)}>
              <label className="field"><span>Perché annulli il riporto?</span><input autoFocus value={reason} maxLength={300} required placeholder="Es. il cliente non lo vuole più" onChange={e => setReason(e.target.value)}/><small>Il riporto sparisce dall’elenco e resta nello storico.</small></label>
              <div className="carry-cancel-actions"><button type="button" className="button ghost" disabled={disabled} onClick={() => setCancelId('')}>Indietro</button><button type="submit" className="button primary" disabled={disabled || !reason.trim()}>Annulla il riporto</button></div>
            </form>}
        </li>;
      })}</ul>}
    </div>
  </details>;
}
