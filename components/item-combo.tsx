'use client';
/**
 * Campo «scrivi e scegli» per articoli e lotti (richiesta di Teo del 15/12/2026). Stesso modello accessibile del cliente
 * in components/order-customer.tsx (role=combobox, aria-activedescendant, frecce, Invio, Esc, tocco), riusabile.
 * - Si scrive codice, parte della descrizione, EAN o codice del lotto: il filtro è lib/item-search.ts (searchItems).
 * - Invio prende la voce evidenziata (la prima è la migliore): la pistola lettore, che scrive come una tastiera e poi
 *   manda Invio, sceglie subito l'articolo dell'EAN. Un lotto letto intero sceglie la voce «tutti gli articoli del
 *   lotto»: riempie il lotto e non sceglie nessun articolo (revisione del reparto del 17/12/2026); anche un lotto della
 *   produzione non più in giacenza (spedito tutto, nell'archivio). Con l'elenco chiuso e
 *   una voce scelta, Invio passa al modulo (per esempio «Cerca»).
 * - Aprendo l'elenco con un articolo scelto, la voce evidenziata è quell'articolo: Invio non lo toglie passando per la
 *   voce vuota (comboStartIndex). Cancellando l'articolo (×, o scrivendo) il chiamante riceve cleared.
 * - Dopo una scelta il testo del campo resta selezionato: la lettura successiva della pistola (o quello che si scrive)
 *   lo sostituisce invece di aggiungersi in coda (collaudo del 15/12/2026). Se invece si accorcia il testo della voce,
 *   il «·» non conta e la voce si trova ancora (lib/item-search.ts).
 * - Campo vuoto o freccia: tutti gli articoli. Nessun risultato: «Nessun articolo con «…»».
 * Non cambia dati: dice solo al chiamante cosa è stato scelto (onPick).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { comboStartIndex, isEmptySearch, itemHitText, lotAllText, pickOfHit, searchItems, type ItemHit, type ItemPick } from '../lib/item-search';

type ProductLike = { id: string; code: string; name: string; ean?: string };
type LotLike = { id: string; productId: string; code: string; expiry: string };
export type { ItemPick };
type Option = { key: string; hit?: ItemHit<ProductLike, LotLike>; empty?: true };

export default function ItemCombo({ label, products, lots, value, onPick, onText, emptyOption, placeholder, className, autoFocus }: {
  label: string;
  products: readonly ProductLike[];
  /** Con i lotti il campo trova anche il codice del lotto (e sceglie l'articolo del lotto). */
  lots?: readonly LotLike[];
  /** Id dell'articolo scelto; '' = nessuno. */
  value: string;
  onPick: (pick: ItemPick) => void;
  /** Testo scritto e non ancora scelto ('' dopo una scelta): serve al chiamante per dire «scegli dall'elenco». */
  onText?: (text: string) => void;
  /** Prima voce del campo vuoto, che toglie la scelta (per esempio «Tutti gli articoli»). */
  emptyOption?: string;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
}) {
  const uid = useId();
  const listId = uid + '-list';
  const input = useRef<HTMLInputElement>(null);
  const chosen = products.find(p => p.id === value);
  const chosenText = chosen ? `${chosen.code} · ${chosen.name}` : '';
  const [query, setQuery] = useState(chosenText);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState(0);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  // Scelta arrivata da fuori (per esempio un lotto scelto): il campo mostra l'articolo.
  useEffect(() => { if (chosenText) setQuery(chosenText); }, [chosenText]);
  // Dopo ogni scelta, con il testo già aggiornato: tutto selezionato, se il campo ha ancora il cursore.
  useEffect(() => { if (picked && document.activeElement === input.current) input.current?.select(); }, [picked]);
  const filter = all || (chosen && query === chosenText) ? '' : query;
  const found = useMemo(() => searchItems({ products, lots }, filter), [products, lots, filter]);
  const options: Option[] = [...(isEmptySearch(filter) && emptyOption ? [{ key: 'empty', empty: true as const }] : []), ...found.hits.map(h => ({ key: h.key, hit: h }))];
  const activeIndex = Math.min(active, Math.max(0, options.length - 1));
  useEffect(() => { if (open) document.getElementById(`${uid}-opt-${activeIndex}`)?.scrollIntoView({ block: 'nearest' }); }, [open, activeIndex, uid]);
  const select = (o: Option | undefined) => {
    if (!o) return;
    setOpen(false); setAll(false); onText?.(''); setPicked(n => n + 1);
    if (o.empty || !o.hit) { setQuery(''); onPick({ productId: '' }); return; }
    const h = o.hit;
    setQuery(h.kind === 'lotAll' ? '' : `${h.product.code} · ${h.product.name}`);
    onPick(pickOfHit(h));
  };
  const show = (everything: boolean) => { clearTimeout(blurTimer.current); setAll(everything); setActive(comboStartIndex(found.hits, Boolean(emptyOption) && isEmptySearch(filter), value)); setOpen(true); };
  const what = lots ? 'articolo o lotto' : 'articolo';
  return <div className={'field item-combo' + (className ? ' ' + className : '')}>
    <label htmlFor={uid + '-input'}>{label}</label>
    <div className="combo">
      <input id={uid + '-input'} ref={input} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && options.length ? `${uid}-opt-${activeIndex}` : undefined} autoComplete="off" spellCheck={false} autoFocus={autoFocus}
        value={query} placeholder={placeholder ?? 'Codice, descrizione o EAN'} maxLength={90}
        onFocus={e => { clearTimeout(blurTimer.current); if (chosen && query === chosenText) e.currentTarget.select(); }}
        onClick={() => { if (!open) show(false); }}
        onChange={e => { setQuery(e.target.value); onText?.(e.target.value); setAll(false); setActive(0); setOpen(true); if (value) onPick({ productId: '', cleared: true }); }}
        onBlur={() => { clearTimeout(blurTimer.current); blurTimer.current = setTimeout(() => { setOpen(false); setAll(false); }, 150); }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) show(false); else setActive(Math.min(options.length - 1, activeIndex + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(0, activeIndex - 1)); }
          else if (e.key === 'Enter') {
            if (open && options.length) { e.preventDefault(); select(options[activeIndex]); }
            else if (!chosen && !isEmptySearch(query)) { e.preventDefault(); show(false); }
          }
          else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); setAll(false); }
        }}/>
      {query && <button type="button" className="combo-clear" aria-label={`Cancella ${label.toLowerCase()}`} tabIndex={-1}
        onMouseDown={e => e.preventDefault()} onClick={() => { setQuery(''); onText?.(''); onPick({ productId: '', cleared: true }); show(false); input.current?.focus(); }}><X size={16} aria-hidden="true"/></button>}
      <button type="button" className="combo-toggle" aria-label={`Mostra tutti gli articoli`} tabIndex={-1}
        onMouseDown={e => e.preventDefault()} onClick={() => { if (open && all) setOpen(false); else { show(true); input.current?.focus(); } }}><ChevronDown size={18} aria-hidden="true"/></button>
      {open && <ul id={listId} role="listbox" className="combo-list item-combo-list" aria-label={label} onMouseDown={e => e.preventDefault()}>
        {options.map((o, i) => <li key={o.key} id={`${uid}-opt-${i}`} role="option" aria-selected={i === activeIndex}
          className={'combo-option' + (i === activeIndex ? ' active' : '')} onMouseEnter={() => setActive(i)} onClick={() => select(o)}>
          {o.hit ? <OptionText hit={o.hit}/> : emptyOption}</li>)}
        {!options.length && <li role="presentation" className="combo-more">Nessun {what} con «{query.trim()}».</li>}
        {found.more > 0 && <li role="presentation" className="combo-more">Altri {found.more} risultati: scrivi di più per trovarli.</li>}
      </ul>}
    </div>
  </div>;
}

function OptionText({ hit }: { hit: ItemHit<ProductLike, LotLike> }) {
  if (hit.kind === 'lotAll') return <span className="item-opt"><span className="item-opt-code">L {hit.lotCode}</span>{' '}<span>{lotAllText(hit.count)}</span></span>;
  if (hit.kind === 'product') return <span className="item-opt"><span className="item-opt-code">{hit.product.code}</span>{' '}<span>{hit.product.name}</span></span>;
  const rest = itemHitText(hit).split(' · ').slice(1).join(' · ');
  return <span className="item-opt"><span className="item-opt-code">L {hit.lot.code}</span>{' '}<span>{rest}</span></span>;
}
