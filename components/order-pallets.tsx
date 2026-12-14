"use client";
/**
 * Configuratore delle pedane (decisione di Teo dell'11/12/2026: «metti il configuratore di pedane quando fai l'ordine.
 * per esempio se è un misto metti quali prodotti metti o solo il codice che lo trova»).
 * - OrderPallets: la sezione «Pedane» del nuovo ordine (value null = automatiche, non si salva niente).
 * - OrderPalletsDialog: la stessa sezione dalla scheda dell'ordine, con un solo salvataggio (order.pallets).
 * Gli errori sono quelli del server (collectPalletErrors), dal vivo.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Layers3, Plus, RotateCcw, X } from 'lucide-react';
import { orderPalletNeed, type Action, type Order, type OrderPallet, type OrderPalletNeed, type State } from '../lib/domain';
import { addItem, addPallet, collectPalletErrors, configuredPlan, findNeedProduct, orderPalletsInfo, palletHeadText, placeRemaining, proposeOrderPallets, remaining, removeItem, removePallet, setCartons } from '../lib/pallet-config';
import { palletRule } from '../lib/pallet-plan';
import PalletFigure from './pallet-figure';

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const same = (a: OrderPallet[] | null, b: OrderPallet[] | null) => JSON.stringify(a) === JSON.stringify(b);

type SectionProps = { state: State; need: OrderPalletNeed; value: OrderPallet[] | null; onChange: (v: OrderPallet[] | null) => void; disabled?: boolean };

/** Sezione «Pedane»: testa con il riassunto e la scelta, schede delle pedane, ancora da mettere, errori dal vivo. */
export function OrderPallets({ state, need, value, onChange, disabled }: SectionProps) {
  const proposal = useMemo(() => proposeOrderPallets(state, need), [state, need]);
  const draft = value ?? proposal;
  const manual = value !== null;
  const problems = useMemo(() => manual ? collectPalletErrors(state, need, draft) : [], [manual, state, need, draft]);
  const products = useMemo(() => new Map(state.products.map(p => [p.id, p])), [state.products]);
  const codes = useMemo(() => [...need.values()].map(x => x.code), [need]);
  const left = manual ? remaining(need, draft) : [];
  const loose = [...need].filter(([, x]) => x.loose > 0);
  // Disegno: i cartoni scritti male contano 0 finché non si correggono.
  const plan = useMemo(() => configuredPlan(state, draft.map(p => ({ items: p.items.map(x => ({ ...x, cartons: Number.isSafeInteger(x.cartons) && x.cartons > 0 ? x.cartons : 0 })) })), []), [state, draft]);
  const listId = useId().replace(/:/g, '');
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [missing, setMissing] = useState<Record<number, string>>({});
  // Toccare una pedana passa da solo a «Scelte a mano».
  const change = (next: OrderPallet[]) => onChange(next);
  const setMode = (toManual: boolean) => {
    if (toManual === manual) return;
    if (!toManual && !same(value, proposal) && !confirm('Rifare la proposta? Le pedane scelte a mano si perdono.')) return;
    onChange(toManual ? proposal.map(p => ({ items: p.items.map(x => ({ ...x })) })) : null);
  };
  const redo = () => {
    if (manual && !same(value, proposal) && !confirm('Rifare la proposta? Le pedane scelte a mano si perdono.')) return;
    onChange(null); setTyped({}); setMissing({});
  };
  const enter = (i: number) => {
    const text = (typed[i] ?? '').trim();
    if (!text) return;
    // Il codice esatto, oppure il nome dell'articolo scritto per intero.
    const byName = [...need.keys()].find(id => products.get(id)?.name.trim().toLowerCase() === text.toLowerCase());
    const r = addItem(state, need, draft, i, findNeedProduct(need, text) ?? byName ?? text);
    if (r.error) { setMissing(m => ({ ...m, [i]: r.error! })); return; }
    setMissing(m => ({ ...m, [i]: '' })); setTyped(t => ({ ...t, [i]: '' }));
    change(r.draft);
  };
  if (!need.size) return <section className="pal-section" aria-labelledby={listId + '-title'}><div className="pal-head"><h3 id={listId + '-title'}>Pedane</h3></div><p className="pal-empty">Scegli i prodotti e le quantità: la proposta delle pedane compare qui.</p></section>;
  return <section className="pal-section" aria-labelledby={listId + '-title'}>
    <div className="pal-head">
      <h3 id={listId + '-title'}>Pedane</h3>
      <span className="pal-summary">{palletHeadText(state, draft)}</span>
      <fieldset className="pal-mode" disabled={disabled}>
        <legend className="sr-only">Pedane automatiche o scelte a mano</legend>
        <div className="segmented two">
          <label className={!manual ? 'active' : ''}><input type="radio" name={listId + '-mode'} checked={!manual} onChange={() => setMode(false)}/>Automatiche</label>
          <label className={manual ? 'active' : ''}><input type="radio" name={listId + '-mode'} checked={manual} onChange={() => setMode(true)}/>Scelte a mano</label>
        </div>
      </fieldset>
    </div>
    {problems.length > 0 && <div className="pal-alert" role="alert"><p>Da sistemare prima di salvare:</p><ul>{problems.map((e, i) => <li key={i}>{e.text}</li>)}</ul></div>}
    {!manual && <p className="pal-help">Proposta automatica: prima le pedane intere di ogni articolo, poi i resti insieme quando hanno la stessa base. Tocca una pedana per cambiarla.</p>}
    {loose.map(([id, x]) => <p key={id} className="pal-loose">{x.code}: {n(x.loose)} {products.get(id)?.unit ?? ''} sciolti, fuori dalle pedane.</p>)}
    <datalist id={listId}>{[...need].map(([id, x]) => <option key={id} value={x.code}>{products.get(id)?.name ?? ''}</option>)}</datalist>
    <div className="pal-grid">
      {draft.map((pallet, i) => {
        const p = plan.pallets[i];
        const rules = pallet.items.map(x => palletRule(products.get(x.productId) ?? {}));
        const perLayer = rules[0]?.perLayer ?? 9; const layers = rules.length ? Math.min(...rules.map(r => r.layers)) : 6;
        const total = pallet.items.reduce((t, x) => t + (Number.isFinite(x.cartons) ? Math.max(0, x.cartons) : 0), 0);
        const cap = perLayer * layers;
        const kind = pallet.items.length > 1 ? 'mista' : pallet.items.length && total === cap ? 'intera' : pallet.items.length ? 'a strati' : 'vuota';
        const own = problems.filter(e => e.pallet === i + 1);
        const touch = (next: OrderPallet[]) => change(next);
        return <fieldset key={i} className={'pal-card' + (own.length ? ' has-error' : '')} disabled={disabled}>
          <legend>Pedana {i + 1} · {kind} · {n(total)} CRT</legend>
          <div className="pal-card-top">
            <PalletFigure pallet={p ?? { kind: 'strati', cartons: 0, layers: [] }} perLayer={perLayer} layers={layers} size="big" label={`Pedana ${i + 1} di ${draft.length}`} codes={codes}/>
            <div className="pal-capacity"><span className={'meter' + (total > cap ? ' stop' : '')}><span style={{ width: `${Math.min(100, Math.round(total / cap * 100))}%` }}/></span><span className="pal-capacity-text">{n(total)} di {n(cap)}</span>{manual && <button type="button" className="button ghost small" onClick={() => touch(removePallet(draft, i))} aria-label={`Togli la pedana ${i + 1}`}><X size={15}/>Togli la pedana</button>}</div>
          </div>
          <ul className="pal-items">{pallet.items.map(x => { const pr = products.get(x.productId); return <li key={x.productId}>
            <span className="pal-item-name"><span className="pal-swatch" data-color={Math.min(codes.indexOf(pr?.code ?? ''), 4)} aria-hidden="true"/>{pr?.code ?? 'articolo'} {pr?.name ?? ''}</span>
            <span className="unit-input pal-cartons"><input type="number" inputMode="numeric" min="1" step="1" aria-label={`Cartoni di ${pr?.code ?? 'articolo'} sulla pedana ${i + 1}`} value={Number.isFinite(x.cartons) ? x.cartons : ''} onChange={e => touch(setCartons(draft, i, x.productId, e.target.value === '' ? NaN : Number(e.target.value)))}/><span>CRT</span></span>
            <button type="button" className="button ghost small" onClick={() => touch(removeItem(draft, i, x.productId))} aria-label={`Togli ${pr?.code ?? 'articolo'} dalla pedana ${i + 1}`}>Togli</button>
          </li>; })}</ul>
          <label className="pal-add"><span>Scrivi il codice o il nome</span><input list={listId} value={typed[i] ?? ''} onChange={e => { setTyped(t => ({ ...t, [i]: e.target.value })); setMissing(m => ({ ...m, [i]: '' })); }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); enter(i); } }} aria-describedby={missing[i] ? `${listId}-miss-${i}` : undefined}/></label>
          {missing[i] && <p id={`${listId}-miss-${i}`} className="pal-miss">{missing[i]}</p>}
          {own.length > 0 && <div className="notice amber pal-errors">{own.map((e, k) => <p key={k}>{e.text}</p>)}</div>}
        </fieldset>;
      })}
    </div>
    <div className="pal-actions">
      <button type="button" className="button secondary" disabled={disabled} onClick={() => change(addPallet(draft))}><Plus size={16}/>Aggiungi pedana mista</button>
      <button type="button" className="button ghost" disabled={disabled || !manual} onClick={redo}><RotateCcw size={16}/>Rifai la proposta</button>
    </div>
    {left.length > 0 && <div className="pal-left"><p className="pal-left-title">Ancora da mettere</p><ul>{left.map(x => <li key={x.productId}><span>{x.code} · {n(x.cartons)} CRT</span><button type="button" className="button secondary small" disabled={disabled} onClick={() => change(placeRemaining(state, need, draft, x.productId))}><Layers3 size={15}/>Metti su una pedana nuova</button></li>)}</ul></div>}
  </section>;
}

/** Bisogno, pedane e problemi del nuovo ordine per il pulsante «Conferma e prenota». */
export function orderPalletsBlock(state: State, need: OrderPalletNeed, value: OrderPallet[] | null): string {
  if (!value) return '';
  const problems = collectPalletErrors(state, need, value);
  return problems.length ? `Sistema le pedane: ${problems[0].text}` : '';
}

/** Finestra «Pedane – cliente» dalla scheda dell'ordine: una bozza e un solo salvataggio. */
export function OrderPalletsDialog({ state, order, busy, disabled, error, onAction, onClose }: { state: State; order: Order; today?: string; busy: boolean; disabled: boolean; error?: string; onAction: (action: Action, message: string) => Promise<boolean>; onClose: () => void }) {
  const need = useMemo(() => orderPalletNeed(state, order), [state, order]);
  const info = useMemo(() => orderPalletsInfo(state, order), [state, order]);
  const saved = info.source === 'scelte' ? info.pallets : null;
  const [value, setValue] = useState<OrderPallet[] | null>(saved);
  const ref = useRef<HTMLElement>(null);
  const titleId = useId().replace(/:/g, '');
  const changed = !same(value, order.pallets ?? null);
  const block = orderPalletsBlock(state, need, value);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, button')?.focus();
    return () => before?.focus();
  }, []);
  async function save() {
    if (busy || disabled || block || !changed) return;
    const ok = await onAction({ type: 'order.pallets', orderId: order.id, pallets: value }, value ? 'Pedane scelte a mano salvate' : 'Pedane di nuovo in automatico');
    if (ok) onClose();
  }
  return <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section ref={ref} className="modal pal-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={e => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose(); } }}>
      <header><div><h2 id={titleId}>Pedane – {order.customer}</h2><p>Ordine {order.id.slice(0, 8).toUpperCase()} · {info.source === 'scelte' ? 'pedane scelte a mano' : 'proposta automatica'}</p></div><button type="button" className="icon-button" aria-label="Chiudi finestra" disabled={busy} onClick={onClose}><X size={20}/></button></header>
      <div className="panel-body stack">
        {error && <div role="alert" className="alert-error">{error}</div>}
        {info.stale && <div className="notice amber"><div><p>Le pedane scelte a mano non valgono più: i cartoni dell’ordine sono cambiati (uscita parziale, pronto ridotto o righe nuove). Per adesso si usa la proposta automatica: rifai le pedane oppure salva le automatiche.</p></div></div>}
        <OrderPallets state={state} need={need} value={value} onChange={setValue} disabled={busy || disabled}/>
      </div>
      <footer>{block && <p className="pal-block">{block}</p>}<button type="button" className="button secondary" disabled={busy} onClick={onClose}>Indietro</button><button type="button" className="button primary" disabled={busy || disabled || Boolean(block) || !changed} onClick={() => { void save(); }}>{busy ? 'Salvataggio…' : 'Salva le pedane'}</button></footer>
    </section>
  </div>;
}
