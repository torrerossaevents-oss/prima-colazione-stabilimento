'use client';
/**
 * Cliente e consegna del «Nuovo ordine» (richieste di Teo dal PC reparto, 02/12/2026).
 * - Cliente da un elenco a tendina con ricerca («creami un menu a tendina in modo da agganciare velocemente il
 *   cliente»): parole in qualsiasi ordine (codice, codice/secondario, nome, P.IVA, comune), solo clienti attivi; i
 *   disattivati che corrispondono stanno in fondo, non sceglibili. Tastiera (frecce, Invio, Esc) e tocco.
 * - Ultima voce «Cliente non in elenco: aggiungilo»: apre la scheda «Nuovo cliente» nella stessa finestra (codice e
 *   ragione sociale bastano, il resto risulta «da completare»); salvato, il cliente è già scelto nell'ordine.
 * - Sempre possibile il cliente scritto a mano («cliente non in anagrafica»).
 * - Poi, nella stessa finestra, la scelta obbligatoria «Ritira il cliente / La consegniamo noi», con niente proposto;
 *   con «noi» gli indirizzi del cliente oppure «Scrivi un indirizzo».
 * - Carichi (dal 11/12/2026): «Rif. ordine del cliente» (OdA, facoltativo, per la GDO) e «Copia le righe dell'ultimo ordine».
 * Le stesse regole le controlla il server (order.create in lib/domain.ts).
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { customerMissingText, todayRome, DELIVERY_NAMES, ORDER_ADDRESS_MAX, type Customer, type State } from '../lib/domain';
import { changeCustomer, customerOptionLabel, customerPickList, MANUAL_ADDRESS, newCustomerDraft, pickedCustomer, pickedMissing, lastOrderRows, type OrderHead } from '../lib/order-head';
export { emptyOrderHead, lastOrderRows, orderHeadInput, orderHeadName, orderHeadProblem, type OrderHead } from '../lib/order-head';

function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) { return <label className={'field ' + (wide ? 'span-2' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }

type Option = { key: string; text: string; customer?: Customer; add?: boolean; disabled?: boolean };

export default function OrderCustomer({ customers, head, onChange, onAddCustomer, busy = false, orderHistory, onCopyRows }: {
  customers: Customer[]; head: OrderHead; onChange: (next: OrderHead) => void;
  /** Salva il cliente nuovo (customer.add) senza chiudere la finestra; assente = non permesso a questo profilo. */
  onAddCustomer?: (code: string, name: string) => Promise<boolean>;
  busy?: boolean;
  /** Ordini, lotti e articoli per «Copia le righe dell'ultimo ordine» (lastOrderRows sul cliente scelto). */
  orderHistory?: Pick<State, 'orders' | 'lots' | 'products'>;
  /** Mette le righe dell'ultimo ordine nel modulo (chiede prima se ci sono righe già scritte). */
  onCopyRows?: (rows: { productId: string; quantity: number }[]) => void;
}) {
  const uid = useId();
  const listId = uid + '-list';
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [waitingCode, setWaitingCode] = useState('');
  const input = useRef<HTMLInputElement>(null);
  // Chiusura dell'elenco 150 ms dopo l'uscita dal campo (per lasciare il clic sulla voce). Si annulla quando il fuoco
  // torna nel campo: altrimenti, rientrando e premendo Invio entro quel tempo, l'elenco si chiudeva dopo e l'Invio
  // non sceglieva il cliente (collaudo giro 2, punto 11).
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  const changeButton = useRef<HTMLButtonElement>(null);
  const freeInput = useRef<HTMLInputElement>(null);
  const newCodeInput = useRef<HTMLInputElement>(null);
  // Dove va il fuoco dopo un'azione che toglie il controllo che lo aveva: mai sul <body> dentro la finestra
  // (Esc per chiuderla smetterebbe di funzionare).
  const [focusTo, setFocusTo] = useState<'' | 'change' | 'input' | 'free' | 'newcode'>('');
  useEffect(() => {
    if (!focusTo) return;
    const target = { change: changeButton, input, free: freeInput, newcode: newCodeInput }[focusTo].current;
    if (target) { target.focus(); setFocusTo(''); }
  });
  const chosen = pickedCustomer(customers, head);
  const set = (patch: Partial<OrderHead>) => onChange({ ...head, ...patch });
  const pick = useMemo(() => customerPickList(customers, query), [customers, query]);
  const options: Option[] = [
    ...pick.active.map(c => ({ key: c.id, text: customerOptionLabel(c) + (pickedMissing(c).length ? ' · da completare' : ''), customer: c })),
    ...pick.inactive.map(c => ({ key: c.id, text: customerOptionLabel(c) + ' · disattivato', customer: c, disabled: true })),
    { key: 'add', text: onAddCustomer ? 'Cliente non in elenco: aggiungilo' : 'Cliente non in elenco: scrivilo a mano', add: true },
  ];
  const enabled = options.map((o, i) => o.disabled ? -1 : i).filter(i => i >= 0);
  // Cambiando cliente consegna o ritiro riparte da capo: si sceglie ogni volta (Teo, 02/12/2026).
  const choose = (c: Customer) => { onChange({ ...head, who: 'registry', customerId: c.id, delivery: '', addressId: '', manualAddress: '' }); setQuery(''); setOpen(false); setFocusTo('change'); };
  const select = (o: Option) => {
    if (o.disabled) return;
    if (o.customer) choose(o.customer);
    else if (onAddCustomer) { onChange({ ...head, ...newCustomerDraft(query), who: 'new', customerId: '', delivery: '', addressId: '', manualAddress: '' }); setOpen(false); setFocusTo('newcode'); }
    else { onChange({ ...head, who: 'free', customerId: '', freeName: query.trim(), delivery: '', addressId: '', manualAddress: '' }); setOpen(false); setFocusTo('free'); }
  };
  // Cliente nuovo salvato: appena arriva nell'anagrafica risulta scelto nell'ordine.
  useEffect(() => {
    if (!waitingCode) return;
    const c = customers.find(x => x.code === waitingCode && x.active);
    if (c) { setWaitingCode(''); onChange({ ...head, who: 'registry', customerId: c.id, newCode: '', newName: '', delivery: '', addressId: '', manualAddress: '' }); setFocusTo('change'); }
  }, [customers, waitingCode, head, onChange]);
  const addCustomer = async () => {
    if (!onAddCustomer || busy) return;
    const code = head.newCode.trim().toUpperCase();
    if (await onAddCustomer(head.newCode, head.newName)) setWaitingCode(code);
  };
  const missing = pickedMissing(chosen);
  const lastRows = useMemo(() => chosen && orderHistory ? lastOrderRows(orderHistory, chosen.id) : undefined, [chosen, orderHistory]);
  // Consegna o ritiro solo dopo il cliente: scegliendo il cliente la scelta riparte da capo, quindi prima non serve.
  const deliveryShown = head.who === 'free' || Boolean(chosen);
  // Invio nei campi del cliente nuovo salva il cliente, non manda l'ordine.
  const saveOnEnter = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); if (head.newCode.trim() && head.newName.trim()) void addCustomer(); } };
  const addresses = chosen?.addresses ?? [];
  const activeIndex = enabled.includes(active) ? active : enabled[0] ?? 0;
  // Frecce senza giro: dalla prima voce non si salta all'ultima («aggiungilo»), e la voce attiva resta sempre visibile.
  const move = (step: number) => { const pos = enabled.indexOf(activeIndex); setActive(enabled[Math.min(enabled.length - 1, Math.max(0, pos + step))]); };
  useEffect(() => { if (open) document.getElementById(`${uid}-opt-${activeIndex}`)?.scrollIntoView({ block: 'nearest' }); }, [open, activeIndex, uid]);
  return <div className="order-customer">
    {head.who === 'registry' && <div className="customer-pick">
      <label className="field-label" htmlFor={uid + '-input'}>Cliente</label>
      {chosen && !open ? <div className="customer-picked" role="group" aria-label={`Cliente scelto: ${customerOptionLabel(chosen)}`}>
        <span>{customerOptionLabel(chosen)}</span>
        <button ref={changeButton} type="button" className="button secondary small" onClick={() => { onChange(changeCustomer(head)); setQuery(''); setActive(0); setOpen(true); setFocusTo('input'); }}>Cambia cliente</button>
      </div> : <div className="combo">
        <input id={uid + '-input'} ref={input} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={open ? `${uid}-opt-${activeIndex}` : undefined} autoComplete="off" value={query} placeholder="Codice, nome o comune del cliente"
          onFocus={() => { clearTimeout(blurTimer.current); setOpen(true); }} onChange={e => { setQuery(e.target.value); setOpen(true); setActive(0); }}
          onBlur={() => { clearTimeout(blurTimer.current); blurTimer.current = setTimeout(() => setOpen(false), 150); }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); else move(1); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
            else if (e.key === 'Enter') { e.preventDefault(); if (open) select(options[activeIndex]); else setOpen(true); }
            else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); if (chosen) setFocusTo('change'); }
          }}/>
        {open && <ul id={listId} role="listbox" className="combo-list" aria-label="Clienti" onMouseDown={e => e.preventDefault()}>
          {options.map((o, i) => <li key={o.key} id={`${uid}-opt-${i}`} role="option" aria-selected={i === activeIndex} aria-disabled={o.disabled || undefined}
            className={'combo-option' + (i === activeIndex ? ' active' : '') + (o.disabled ? ' disabled' : '') + (o.add ? ' add' : '')}
            onMouseEnter={() => { if (!o.disabled) setActive(i); }} onClick={() => select(o)}>{o.text}</li>)}
          {pick.more > 0 && <li role="presentation" className="combo-more">Altri {pick.more} clienti: scrivi di più per trovarli.</li>}
        </ul>}
      </div>}
      {chosen && missing.length > 0 && <small className="form-help">Cliente da completare ({customerMissingText(missing).replace(/^Da completare: /, '').replace(/\.$/, '')}): l’ordine si può fare lo stesso; i dati si completano nella pagina Clienti.</small>}
      <button type="button" className="link-button" onClick={() => { onChange({ ...head, who: 'free', customerId: '', freeName: query.trim(), delivery: '', addressId: '', manualAddress: '' }); setFocusTo('free'); }}>Cliente non in anagrafica: scrivilo a mano</button>
    </div>}
    {head.who === 'new' && <section className="customer-new" aria-label="Nuovo cliente">
      <h3>Nuovo cliente</h3>
      <div className="form-grid">
        <Field label="Codice cliente" hint="Il codice di TeamSystem (prima della barra)."><input ref={newCodeInput} value={head.newCode} onChange={e => set({ newCode: e.target.value })} onKeyDown={saveOnEnter}/></Field>
        <Field label="Ragione sociale"><input value={head.newName} onChange={e => set({ newName: e.target.value })} onKeyDown={saveOnEnter}/></Field>
      </div>
      <p className="form-help">Codice e ragione sociale bastano: il resto risulta «da completare» e si aggiunge nella pagina Clienti.</p>
      <div className="page-actions">
        <button type="button" className="button primary small" disabled={busy || !head.newCode.trim() || !head.newName.trim()} onClick={() => void addCustomer()}>{busy ? 'Salvataggio…' : 'Salva il cliente'}</button>
        <button type="button" className="button secondary small" disabled={busy} onClick={() => { set({ who: 'registry', newCode: '', newName: '' }); setFocusTo('input'); }}>Annulla</button>
      </div>
      {/* Simulazione breve 14/12: il pulsante spento dice perché. */}
      {(!head.newCode.trim() || !head.newName.trim()) && <p className="form-help" role="status">{!head.newCode.trim() ? 'Per salvare serve il codice cliente di TeamSystem: se il cliente non c’è ancora, crealo prima in TeamSystem.' : 'Per salvare scrivi la ragione sociale.'}</p>}
    </section>}
    {head.who === 'free' && <div className="form-grid">
      <Field label="Cliente (scritto a mano)" hint="Cliente non in anagrafica." wide><input ref={freeInput} required value={head.freeName} onChange={e => set({ freeName: e.target.value })}/></Field>
      {customers.some(c => c.active) && <button type="button" className="link-button" onClick={() => { set({ who: 'registry', freeName: '', delivery: '', addressId: '', manualAddress: '' }); setFocusTo('input'); }}>Scegli dall’anagrafica</button>}
      {/* Anche senza clienti attivi (prima dell'import, o tutti disattivati) si può aggiungere il cliente all'anagrafica. */}
      {onAddCustomer && <button type="button" className="link-button" onClick={() => { set({ ...newCustomerDraft(head.freeName), who: 'new', delivery: '', addressId: '', manualAddress: '' }); setFocusTo('newcode'); }}>Aggiungi il cliente all’anagrafica</button>}
    </div>}
    {head.who === 'registry' && !chosen && <p className="form-help">Scegli prima il cliente: poi «Ritira il cliente» o «La consegniamo noi».</p>}
    {deliveryShown && <fieldset className="field segmented-field">
      <legend>Consegna o ritiro</legend>
      <div className="segmented two" role="radiogroup" aria-label="Consegna o ritiro">
        {(['ritira', 'noi'] as const).map(mode => <label key={mode} className={head.delivery === mode ? 'active' : ''}><input type="radio" name={uid + '-delivery'} required checked={head.delivery === mode} onChange={() => set({ delivery: mode, addressId: mode === 'noi' && addresses.length === 1 ? addresses[0].id : '' })}/>{DELIVERY_NAMES[mode]}</label>)}
      </div>
      <small>{chosen?.delivery ? `Di solito: ${chosen.delivery === 'ritira' ? 'ritira il cliente' : 'la consegniamo noi'}. ` : ''}Scegli ogni volta: senza la scelta l’ordine non si registra.</small>
    </fieldset>}
    {deliveryShown && head.delivery === 'noi' && <div className="form-grid">
      {addresses.length > 0 && <fieldset className="field span-2">
        <legend>Indirizzo di consegna</legend>
        {addresses.map(a => <label className="check-label" key={a.id}><input type="radio" name={uid + '-address'} required checked={head.addressId === a.id} onChange={() => set({ addressId: a.id })}/>{a.label ? `${a.label}: ` : ''}{a.address}</label>)}
        <label className="check-label"><input type="radio" name={uid + '-address'} required checked={head.addressId === MANUAL_ADDRESS} onChange={() => set({ addressId: MANUAL_ADDRESS })}/>Scrivi un indirizzo</label>
      </fieldset>}
      {(head.addressId === MANUAL_ADDRESS || !addresses.length) && <Field label={addresses.length ? 'Indirizzo scritto a mano' : 'Indirizzo di consegna'} hint={chosen && !addresses.length ? 'Il cliente non ha indirizzi di consegna in anagrafica: scrivilo qui.' : undefined} wide><input required maxLength={ORDER_ADDRESS_MAX} value={head.manualAddress} onChange={e => set({ manualAddress: e.target.value })}/></Field>}
    </div>}
    {deliveryShown && head.delivery === 'ritira' && <p className="form-help">Ritira il cliente, a suo carico: l’ordine non ha un indirizzo di consegna.</p>}
    {deliveryShown && <div className="form-grid order-customer-ref">
      <Field label="Rif. ordine del cliente (facoltativo)" hint="Per la GDO: va in bolla e nel file per TeamSystem."><input value={head.refNumber} maxLength={40} autoComplete="off" spellCheck={false} onChange={e => set({ refNumber: e.target.value })}/></Field>
      <Field label="Data dell’ordine del cliente"><input type="date" value={head.refDate} max={todayRome()} onChange={e => set({ refDate: e.target.value })}/></Field>
    </div>}
    {chosen && lastRows && onCopyRows && <div className="order-copy-last">
      <button type="button" className="button secondary small" disabled={busy} onClick={() => onCopyRows(lastRows.rows)}>Copia le righe dell’ultimo ordine ({lastRows.at ? `${lastRows.at.slice(8, 10)}/${lastRows.at.slice(5, 7)}, ` : ''}{lastRows.rows.length} {lastRows.rows.length === 1 ? 'riga' : 'righe'})</button>
      <small>Stessi articoli e quantità; i lotti si assegnano di nuovo, prima quelli che scadono prima.</small>
    </div>}
  </div>;
}
