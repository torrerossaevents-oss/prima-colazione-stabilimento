'use client';
/**
 * Cliente e consegna del «Nuovo ordine» (richiesta di Teo dal PC reparto, 02/12/2026).
 * Il cliente si sceglie dall'anagrafica (ricerca per codice o nome), si aggiunge al volo con codice e nome
 * (poi risulta «da completare») oppure si scrive a mano («cliente non in anagrafica»: l'ordine a mano resta possibile).
 * Consegna o ritiro: proposto dal modo abituale del cliente, sempre modificabile. Con «La consegniamo noi» serve
 * l'indirizzo: uno del cliente o scritto a mano. Le stesse regole le controlla il server (order.create in lib/domain.ts).
 */
import { useId, useMemo, type ReactNode } from 'react';
import { customerMatches, customerMissing, customerMissingText, DELIVERY_NAMES, ORDER_ADDRESS_MAX, type Customer } from '../lib/domain';
import { MANUAL_ADDRESS, type OrderHead } from '../lib/order-head';
export { emptyOrderHead, orderHeadInput, type OrderHead } from '../lib/order-head';

function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) { return <label className={'field ' + (wide ? 'span-2' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }

export default function OrderCustomer({ customers, head, onChange }: { customers: Customer[]; head: OrderHead; onChange: (next: OrderHead) => void }) {
  const uid = useId();
  const active = customers.filter(c => c.active);
  const chosen = head.who === 'registry' ? active.find(c => c.id === head.customerId) : undefined;
  const matches = useMemo(() => active.filter(c => customerMatches(c, head.query)).sort((a, b) => a.code.localeCompare(b.code, 'it', { numeric: true })), [active, head.query]);
  // Il cliente scelto resta nell'elenco anche se la ricerca non lo trova più.
  const options = chosen && !matches.includes(chosen) ? [chosen, ...matches] : matches;
  const set = (patch: Partial<OrderHead>) => onChange({ ...head, ...patch });
  const choose = (id: string) => {
    const c = active.find(x => x.id === id);
    // Consegna o ritiro si sceglie ogni volta (Teo, 02/12/2026): cambiando cliente la scelta riparte da capo.
    set({ customerId: id, delivery: '', addressId: '', manualAddress: '' });
  };
  const missing = chosen ? customerMissing(chosen) : [];
  const addresses = head.who === 'registry' ? chosen?.addresses ?? [] : [];
  return <div className="order-customer">
    <fieldset className="field segmented-field">
      <legend>Cliente</legend>
      <div className="segmented" role="radiogroup" aria-label="Da dove viene il cliente">
        {([['registry', 'Dall’anagrafica'], ['new', 'Cliente nuovo'], ['free', 'Scritto a mano']] as const).map(([who, label]) => <label key={who} className={head.who === who ? 'active' : ''}><input type="radio" name={uid + '-who'} checked={head.who === who} disabled={who === 'registry' && !active.length} onChange={() => set({ who, delivery: '', addressId: '' })}/>{label}</label>)}
      </div>
      {!active.length && <small>Nessun cliente attivo nell’anagrafica: aggiungine uno nuovo o scrivi il cliente a mano.</small>}
    </fieldset>
    {head.who === 'registry' && <div className="form-grid">
      <Field label="Cerca cliente" hint="Codice o nome."><input type="search" value={head.query} onChange={e => set({ query: e.target.value })} placeholder="es. 7001 o Bar"/></Field>
      <Field label="Cliente dell’anagrafica"><select required value={head.customerId} onChange={e => choose(e.target.value)}><option value="">{options.length ? 'Scegli il cliente' : 'Nessun cliente trovato'}</option>{options.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}{customerMissing(c).length ? ' · da completare' : ''}</option>)}</select></Field>
      {chosen && missing.length > 0 && <p className="form-help span-2" role="status">Cliente da completare ({customerMissingText(missing).replace(/^Da completare: /, '').replace(/\.$/, '')}): l’ordine si può fare lo stesso; i dati si completano nella pagina Clienti.</p>}
    </div>}
    {head.who === 'new' && <div className="form-grid">
      <Field label="Codice cliente" hint="Il codice di TeamSystem (prima della barra)."><input required value={head.newCode} onChange={e => set({ newCode: e.target.value })}/></Field>
      <Field label="Ragione sociale"><input required value={head.newName} onChange={e => set({ newName: e.target.value })}/></Field>
      <p className="form-help span-2">Il cliente entra nell’anagrafica con l’ordine e risulta «da completare»: gli altri dati si aggiungono nella pagina Clienti.</p>
    </div>}
    {head.who === 'free' && <div className="form-grid">
      <Field label="Cliente (scritto a mano)" hint="Cliente non in anagrafica." wide><input required value={head.freeName} onChange={e => set({ freeName: e.target.value })}/></Field>
    </div>}
    <fieldset className="field segmented-field">
      <legend>Consegna o ritiro</legend>
      <div className="segmented two" role="radiogroup" aria-label="Consegna o ritiro">
        {(['ritira', 'noi'] as const).map(mode => <label key={mode} className={head.delivery === mode ? 'active' : ''}><input type="radio" name={uid + '-delivery'} required checked={head.delivery === mode} onChange={() => set({ delivery: mode, addressId: '' })}/>{DELIVERY_NAMES[mode]}</label>)}
      </div>
      <small>{chosen?.delivery ? `Di solito: ${chosen.delivery === 'ritira' ? 'ritira il cliente' : 'la consegniamo noi'}. ` : ''}Scegli ogni volta: senza la scelta l’ordine non si registra.</small>
    </fieldset>
    {head.delivery === 'noi' && <div className="form-grid">
      {addresses.length > 0 && <fieldset className="field span-2">
        <legend>Indirizzo di consegna</legend>
        {addresses.map(a => <label className="check-label" key={a.id}><input type="radio" name={uid + '-address'} required checked={head.addressId === a.id} onChange={() => set({ addressId: a.id })}/>{a.label ? `${a.label}: ` : ''}{a.address}</label>)}
        <label className="check-label"><input type="radio" name={uid + '-address'} required checked={head.addressId === MANUAL_ADDRESS} onChange={() => set({ addressId: MANUAL_ADDRESS })}/>Scritto a mano</label>
      </fieldset>}
      {(head.addressId === MANUAL_ADDRESS || !addresses.length) && <Field label={addresses.length ? 'Indirizzo scritto a mano' : 'Indirizzo di consegna'} hint={head.who === 'registry' && !addresses.length ? 'Il cliente non ha indirizzi di consegna in anagrafica: scrivilo qui.' : undefined} wide><input required maxLength={ORDER_ADDRESS_MAX} value={head.manualAddress} onChange={e => set({ manualAddress: e.target.value })}/></Field>}
    </div>}
    {head.delivery === 'ritira' && <p className="form-help">Ritira il cliente, a suo carico: l’ordine non ha un indirizzo di consegna.</p>}
  </div>;
}
