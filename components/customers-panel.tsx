'use client';
/**
 * Pagina «Clienti» (richiesta di Teo dal PC reparto, 02/12/2026): elenco con ricerca per codice o nome, scheda,
 * modifica, indirizzi di consegna, disattivazione. Solo l'amministrazione modifica; i controlli sono quelli di
 * normalizeCustomer (lib/domain.ts), gli stessi del server. In prova niente arriva al server.
 */
import { lockScroll } from '../lib/scroll-lock';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CircleAlert, Pencil, Plus, Search, Trash2, Upload, Users, X } from 'lucide-react';
import { addressText, customerChanges, customerMatches, customerMissing, customerNoContact, customerMissingText, normalizeCustomer, normalizeTaxCode, normalizeVatNumber, CUSTOMER_ADDRESSES_MAX, DELIVERY_NAMES, PRICE_LISTS, defaultPriceList, priceListName, type Action, type Customer, type CustomerInput, type State } from '../lib/domain';

type Draft = { code: string; secondaryCode: string; name: string; vatNumber: string; taxCode: string; legalAddress: string; legalCap: string; legalCity: string; legalProvince: string; delivery: '' | 'noi' | 'ritira'; addresses: { id?: string; label: string; address: string }[]; note: string;
  /** Carichi (dal 11/12/2026): contatti per il richiamo, GDO, vita residua minima (testo del campo) e orario di consegna. */
  phone: string; email: string; gdo: boolean; minResidualPercent: string; deliveryWindow: string;
  /** Listino (PR G, pezzo G2): da 1 a 8, vuoto = predefinito. Gli sconti di TeamSystem non sono nella scheda. */
  priceList: string };
const empty: Draft = { code: '', secondaryCode: '', name: '', vatNumber: '', taxCode: '', legalAddress: '', legalCap: '', legalCity: '', legalProvince: '', delivery: '', addresses: [], note: '', phone: '', email: '', gdo: false, minResidualPercent: '', deliveryWindow: '', priceList: '' };
const draftOf = (c: Customer): Draft => ({ code: c.code, secondaryCode: c.secondaryCode ?? '', name: c.name, vatNumber: c.vatNumber ?? '', taxCode: c.taxCode ?? '', legalAddress: c.legalAddress ?? '', legalCap: c.legalCap ?? '', legalCity: c.legalCity ?? '', legalProvince: c.legalProvince ?? '', delivery: c.delivery ?? '', addresses: c.addresses.map(a => ({ id: a.id, label: a.label ?? '', address: a.address })), note: c.note ?? '', phone: c.phone ?? '', email: c.email ?? '', gdo: c.gdo === true, minResidualPercent: c.minResidualPercent ? String(c.minResidualPercent) : '', deliveryWindow: c.deliveryWindow ?? '', priceList: c.priceList ? String(c.priceList) : '' });
// Tutte le righe degli indirizzi, anche vuote: così il messaggio dice il numero giusto della riga senza indirizzo.
// Vita residua: vuoto = nessun limite (null); un testo che non è un numero arriva come NaN e lo rifiuta normalizeCustomer con il suo messaggio.
const inputOf = (d: Draft): CustomerInput => ({ ...d, priceList: d.priceList ? Number(d.priceList) : null, minResidualPercent: d.minResidualPercent.trim() ? Number(d.minResidualPercent.trim()) : null, addresses: d.addresses.map(a => ({ ...(a.id ? { id: a.id } : {}), label: a.label, address: a.address })) });
function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) { return <label className={'field ' + (wide ? 'span-2' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }
const legal = (c: Customer) => [c.legalAddress, [c.legalCap, c.legalCity, c.legalProvince && `(${c.legalProvince})`].filter(Boolean).join(' ')].filter(Boolean).join(', ');

export default function CustomersPanel({ state, canEdit, busy, disabled, saveError, pending = false, onClearError, onAction, onImport, onDialogChange, focusRequest, onFocusHandled }: {
  state: State; canEdit: boolean; busy: boolean; disabled: boolean; saveError?: string;
  /** Un'operazione aspetta la conferma del server: il riquadro arancione è dietro la scheda, quindi lo dice la scheda. */
  pending?: boolean; onClearError?: () => void;
  onAction: (action: Action, message: string) => Promise<boolean>;
  /** Apre l'import da file (lo stesso di Configurazione). */
  onImport?: () => void;
  /** La scheda aperta conta come una finestra aperta per i messaggi della pagina. */
  onDialogChange?: (open: boolean, dirty: boolean) => void;
  /**
   * «Manca…» della scheda dell'ordine (14/12/2026, stesso schema di catalog-panel): apre il cliente (o «Nuovo cliente» se
   * non è in anagrafica) con il cursore sul campo che manca (data-campo).
   */
  focusRequest?: { customerId?: string; campo: string; nonce: number } | null;
  /** Richiesta usata: chi la manda la toglie, così rientrando in Clienti non si riapre niente (revisione del reparto, UI-2). */
  onFocusHandled?: () => void;
}) {
  const customers = state.customers ?? [];
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'active' | 'incomplete' | 'inactive' | 'all'>('active');
  const [dialog, setDialog] = useState<{ mode: 'new' | 'edit' | 'view'; id?: string } | null>(null);
  const [draft, setDraft] = useState<Draft>(empty);
  // La scheda com'era all'apertura: «modifiche non salvate» si misura da qui, non dallo stato che può cambiare da un'altra postazione.
  const [base, setBase] = useState<Draft>(empty);
  const dialogRef = useRef<HTMLElement>(null);
  /** Campo su cui mettere il cursore alla prossima apertura della scheda (focusRequest). */
  const focusField = useRef<string | null>(null);
  const selected = dialog?.id ? customers.find(c => c.id === dialog.id) : undefined;
  const matches = useMemo(() => customers.filter(c => (filter === 'all' || (filter === 'incomplete' ? c.active && customerMissing(c).length > 0 : (filter === 'active') === c.active)) && customerMatches(c, query)).sort((a, b) => a.code.localeCompare(b.code, 'it', { numeric: true })), [customers, filter, query]);
  // «Da completare» (decisione di Teo del 02/12/2026): clienti attivi a cui manca qualcosa (customerMissing).
  const counts = { active: customers.filter(c => c.active).length, incomplete: customers.filter(c => c.active && customerMissing(c).length > 0).length, inactive: customers.filter(c => !c.active).length, all: customers.length };
  const lock = busy || disabled || pending;
  const draftMissing = dialog ? customerMissing({ vatNumber: normalizeVatNumber(draft.vatNumber.trim()), taxCode: normalizeTaxCode(draft.taxCode.trim()), legalAddress: draft.legalAddress.trim(), legalCap: draft.legalCap.trim(), legalCity: draft.legalCity.trim(), legalProvince: draft.legalProvince.trim(), delivery: draft.delivery, addresses: draft.addresses.filter(a => a.address.trim()) }) : [];
  const dirty = Boolean(dialog && dialog.mode !== 'view' && JSON.stringify(draft) !== JSON.stringify(base));
  // Il cliente salvato è cambiato dopo l'apertura della scheda (un'altra postazione, un import).
  const changedElsewhere = Boolean(dialog && dialog.mode !== 'new' && selected && JSON.stringify(draftOf(selected)) !== JSON.stringify(base));
  // Il cliente salvato è uguale alla scheda (per esempio un nostro salvataggio incerto che il server aveva registrato):
  // la scheda riparte da lì, quindi né «modifiche non salvate» né «cambiato da un'altra postazione».
  const savedEqualsDraft = useMemo(() => {
    if (!dialog || dialog.mode === 'new' || !selected) return false;
    try { return customerChanges(normalizeCustomer(selected), normalizeCustomer({ ...inputOf(draft), discounts: selected.discounts })).length === 0; } catch { return false; }
  }, [dialog, selected, draft]);
  useEffect(() => {
    if (!savedEqualsDraft || !selected) return;
    const saved = draftOf(selected);
    if (JSON.stringify(saved) !== JSON.stringify(base)) { setBase(saved); setDraft(saved); }
  }, [savedEqualsDraft, selected, base]);
  useEffect(() => { onDialogChange?.(Boolean(dialog), dirty); }, [dialog, dirty, onDialogChange]);
  useEffect(() => () => onDialogChange?.(false, false), [onDialogChange]);
  function open(mode: 'new' | 'edit' | 'view', c?: Customer) { onClearError?.(); const start = c ? draftOf(c) : empty; setDraft(start); setBase(start); setDialog({ mode, id: c?.id }); }
  function close() { if (busy) return; if (dirty && !confirm('Chiudere senza salvare le modifiche?')) return; onClearError?.(); setDialog(null); }
  const closeRef = useRef(close); closeRef.current = close;
  // Rimandata a dopo il disegno: la richiesta arriva da un'altra schermata (stesso schema di catalog-panel.tsx).
  useEffect(() => {
    if (!focusRequest) return;
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      onFocusHandled?.();
      const c = focusRequest.customerId ? customers.find(x => x.id === focusRequest.customerId) : undefined;
      if (focusRequest.customerId && !c) return;
      if (!c && !canEdit) return;
      focusField.current = canEdit ? focusRequest.campo : null;
      open(c ? (canEdit ? 'edit' : 'view') : 'new', c);
    });
    return () => { live = false; };
  }, [focusRequest?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!dialog) return;
    const before = document.activeElement as HTMLElement | null;
    const el = dialogRef.current;
    // In sola lettura il primo campo non si può attivare: prende il fuoco la scheda.
    const first = dialog.mode === 'view' ? null : el?.querySelector<HTMLElement>('[data-autofocus]:not(:disabled)');
    // Dalla mancanza: il campo indicato; per la sede legale il primo dei quattro ancora vuoto.
    const wanted = focusField.current; focusField.current = null;
    const fields = wanted && dialog.mode !== 'view' ? Array.from(el?.querySelectorAll<HTMLInputElement>(wanted === 'legalAddress' ? '[data-campo^="legal"]' : `[data-campo="${wanted}"]`) ?? []).filter(x => !x.disabled) : [];
    const target = fields.find(x => 'value' in x && !String(x.value).trim()) ?? fields[0];
    target?.scrollIntoView({ block: 'center' });
    (target ?? first ?? el)?.focus();
    const focusable = () => Array.from(el?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]') ?? []).filter(x => !x.closest('fieldset:disabled'));
    const key = (e: KeyboardEvent) => {
      // Esc della ricerca (Ctrl K) chiude solo la ricerca, non la scheda.
      if (e.key === 'Escape') { if (!document.querySelector('.palette')) closeRef.current(); return; }
      if (e.key !== 'Tab' || !el) return;
      // Il fuoco resta nella scheda, come nelle altre finestre.
      const items = focusable(); if (!items.length) { e.preventDefault(); el.focus(); return; }
      const firstItem = items[0], lastItem = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === firstItem || document.activeElement === el)) { e.preventDefault(); lastItem.focus(); }
      else if (!e.shiftKey && document.activeElement === lastItem) { e.preventDefault(); firstItem.focus(); }
    };
    document.addEventListener('keydown', key);
    const unlock = lockScroll();
    return () => { document.removeEventListener('keydown', key); unlock(); before?.focus(); };
  }, [dialog?.mode, dialog?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(d => ({ ...d, [key]: value }));
  const changeAddress = (i: number, key: 'label' | 'address', value: string) => setDraft(d => ({ ...d, addresses: d.addresses.map((a, k) => k === i ? { ...a, [key]: value } : a) }));
  async function save(e: FormEvent) {
    e.preventDefault();
    if (lock || !dialog) return;
    const action: Action = dialog.mode === 'edit' && selected ? { type: 'customer.update', customerId: selected.id, customer: inputOf(draft) } : { type: 'customer.add', customer: inputOf(draft) };
    const ok = await onAction(action, dialog.mode === 'edit' ? `Cliente ${draft.code.trim().toUpperCase()} aggiornato` : `Cliente ${draft.code.trim().toUpperCase()} aggiunto`);
    if (ok) setDialog(null);
  }
  async function toggleActive(c: Customer) {
    if (lock || dirty) return;
    if (!confirm(c.active ? `Disattivare il cliente ${c.code} · ${c.name}? Non comparirà più nei nuovi ordini; i dati e lo storico restano e si può riattivare.` : `Riattivare il cliente ${c.code} · ${c.name}? Tornerà a comparire nei nuovi ordini.`)) return;
    const ok = await onAction({ type: 'customer.active', customerId: c.id, active: !c.active }, c.active ? `Cliente ${c.code} disattivato` : `Cliente ${c.code} riattivato`);
    if (ok) setDialog(null);
  }
  return <section className="customers-panel" aria-label="Anagrafica clienti">
    <div className="catalog-heading">
      <div className="catalog-heading-copy"><span className="catalog-heading-icon"><Users size={24}/></span><div><h2>Clienti <span>{counts.active}</span></h2><p>Codice di TeamSystem, dati fiscali, sede legale, consegna abituale e indirizzi di consegna.</p></div></div>
      {canEdit && <div className="catalog-actions">{onImport && <button className="button secondary" onClick={() => { onClearError?.(); onImport(); }} disabled={lock}><Upload size={17}/>Importa da file</button>}<button className="button primary" onClick={() => open('new')} disabled={lock}><Plus size={17}/>Nuovo cliente</button></div>}
    </div>
    {!dialog && saveError && <div className="catalog-error" role="alert"><CircleAlert size={19}/><span>{saveError}</span></div>}
    <div className="catalog-searchbar"><div className="catalog-search-area"><div className="catalog-search-input"><Search size={21}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Cerca per codice, nome, P.IVA, codice fiscale o comune…" aria-label="Cerca clienti"/></div></div></div>
    <div className="catalog-filters"><div className="tabs" role="group" aria-label="Filtra clienti">{([['active', 'Attivi'], ['incomplete', 'Da completare'], ['inactive', 'Disattivati'], ['all', 'Tutti']] as const).map(([k, label]) => <button key={k} type="button" className={'tab ' + (filter === k ? 'active' : '')} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}<span>{counts[k]}</span></button>)}</div></div>
    {matches.length ? <div className="catalog-table-scroll"><table className="catalog-table customers-table"><caption className="sr-only">Clienti con codice, ragione sociale, dati fiscali, sede, consegna e indirizzi</caption><thead><tr><th>Codice</th><th>Ragione sociale</th><th>P.IVA / Cod. fiscale</th><th>Sede legale</th><th>Consegna</th><th>Indirizzi di consegna</th><th><span className="sr-only">Azioni</span></th></tr></thead><tbody>
      {matches.map(c => <tr key={c.id}>
        <td className="mono" data-label="Codice">{c.secondaryCode ? `${c.code}/${c.secondaryCode}` : c.code}</td>
        <td data-label="Ragione sociale"><button type="button" className="text-button customer-name" onClick={() => open(canEdit ? 'edit' : 'view', c)}>{c.name}</button>{c.gdo && <span className="chip blue plain customer-gdo" title="Cliente della grande distribuzione">GDO</span>}{!c.active && <small>Disattivato</small>}{/* Giro 2 (punto 17): un solo segno con quello che manca, staccato dal nome. */}{(customerMissing(c).length > 0 || customerNoContact(c)) && <span className="row-flag warn customer-incomplete">Da completare: {[...customerMissing(c).map(x => x === 'partita IVA' ? 'P.IVA' : x), ...(customerNoContact(c) ? ['recapito'] : [])].join(', ')}</span>}</td>
        <td className="mono" data-label="P.IVA / Cod. fiscale">{c.vatNumber || '—'}{c.taxCode && c.taxCode !== c.vatNumber && <small>{c.taxCode}</small>}</td>
        <td data-label="Sede legale">{legal(c) || '—'}</td>
        <td data-label="Consegna">{c.delivery ? DELIVERY_NAMES[c.delivery] : 'Non indicata'}{canEdit && <small>Listino {c.priceList ?? `predefinito (${defaultPriceList(state)})`}{c.discounts?.length ? ` · sconti ${c.discounts.map(d => `${d.toLocaleString('it-IT')}%`).join(' + ')}` : ''}</small>}</td>
        <td data-label="Indirizzi di consegna">{c.addresses.length ? c.addresses.map(a => <small key={a.id}>{addressText(a)}</small>) : '—'}</td>
        <td><button type="button" className="button ghost small" onClick={() => open(canEdit ? 'edit' : 'view', c)} aria-label={`${canEdit ? 'Modifica' : 'Apri'} il cliente ${c.code}`}>{canEdit ? <><Pencil size={15}/>Modifica</> : 'Apri'}</button></td>
      </tr>)}
    </tbody></table></div> : <div className="catalog-empty"><Users size={28}/><div><b>{customers.length ? 'Nessun cliente con questi filtri' : 'Nessun cliente in anagrafica'}</b><p>{customers.length ? 'Cambia la ricerca o il filtro.' : canEdit ? 'Importa il file dei clienti da Configurazione o da «Importa da file», oppure aggiungi un cliente a mano.' : 'L’anagrafica la gestisce l’amministrazione.'}</p></div></div>}
    <p className="catalog-section-hint">Il codice è quello di TeamSystem (il numero prima della barra); il codice secondario è il numero dopo la barra. Gli indirizzi di consegna non sono la sede legale. Un cliente disattivato non compare nei nuovi ordini; i suoi dati restano.</p>

    {dialog && <div className="modal-backdrop catalog-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}><section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="customer-dialog-title" className="modal catalog-modal customer-modal">
      <header><div><h2 id="customer-dialog-title">{dialog.mode === 'new' ? 'Nuovo cliente' : dialog.mode === 'edit' ? 'Modifica cliente' : 'Scheda cliente'}</h2><p>{selected ? `${selected.code} · ${selected.name}${selected.active ? '' : ' · disattivato'}` : 'Codice di TeamSystem e ragione sociale sono obbligatori; il resto si può completare dopo.'}</p></div><button type="button" className="modal-close" onClick={close} disabled={busy} aria-label="Chiudi la scheda cliente"><X size={20}/></button></header>
      {saveError && <div className="catalog-error" role="alert"><CircleAlert size={19}/><span>{saveError}</span></div>}
      {changedElsewhere && <div className="catalog-import-warnings customer-pending" role="status"><span>Il cliente è stato cambiato da un’altra postazione dopo l’apertura della scheda. {dialog.mode === 'view' ? 'Chiudi e riapri la scheda per vedere i dati nuovi.' : 'Chiudi e riapri la scheda per vedere i dati nuovi; salvando adesso, i dati di questa scheda sostituiscono quelli nuovi.'}</span></div>}
      {draftMissing.length > 0 && <div className="catalog-import-warnings customer-pending" role="status"><span>{customerMissingText(draftMissing)} Il cliente si salva lo stesso e resta «da completare».</span></div>}
      {pending && dialog.mode !== 'view' && <div className="catalog-import-warnings customer-pending" role="status"><span>Un’operazione aspetta la conferma del server: chiudi la scheda e usa «Verifica sul server» nel riquadro arancione in alto.{dirty ? ' Le modifiche di questa scheda non sono salvate.' : ''}</span></div>}
      <form onSubmit={save} className="product-form" autoComplete="off">
        <fieldset className={'catalog-form-fields' + (dialog.mode === 'view' ? ' customer-readonly' : '')} disabled={lock || dialog.mode === 'view'}>
          <section className="form-section"><div className="form-section-head"><h3>Identificazione</h3><p>Come in TeamSystem, report «Progressivi IVA clienti per elenchi».</p></div><div className="form-section-body form-grid">
            <Field label="Codice cliente *" hint="Il numero prima della barra."><input data-autofocus data-campo="code" value={draft.code} maxLength={20} required onChange={e => change('code', e.target.value)} spellCheck={false} placeholder="Es. 1234"/></Field>
            <Field label="Codice secondario" hint="Il numero dopo la barra: solo da conservare."><input value={draft.secondaryCode} maxLength={20} onChange={e => change('secondaryCode', e.target.value)} spellCheck={false}/></Field>
            <Field label="Ragione sociale *" wide><input value={draft.name} maxLength={120} required onChange={e => change('name', e.target.value)}/></Field>
            <Field label="Partita IVA" hint="11 cifre, controllate."><input data-campo="vatNumber" value={draft.vatNumber} maxLength={20} inputMode="numeric" onChange={e => change('vatNumber', e.target.value)} spellCheck={false}/></Field>
            <Field label="Codice fiscale" hint="16 caratteri oppure 11 cifre, controllato."><input data-campo="taxCode" value={draft.taxCode} maxLength={20} onChange={e => change('taxCode', e.target.value)} spellCheck={false}/></Field>
          </div></section>
          <section className="form-section"><div className="form-section-head"><h3>Sede legale</h3><p>Non è un indirizzo di consegna.</p></div><div className="form-section-body form-grid">
            <Field label="Indirizzo" wide><input data-campo="legalAddress" value={draft.legalAddress} maxLength={160} onChange={e => change('legalAddress', e.target.value)}/></Field>
            <Field label="CAP"><input data-campo="legalCap" value={draft.legalCap} maxLength={5} inputMode="numeric" onChange={e => change('legalCap', e.target.value)}/></Field>
            <Field label="Comune"><input data-campo="legalCity" value={draft.legalCity} maxLength={80} onChange={e => change('legalCity', e.target.value)}/></Field>
            <Field label="Provincia" hint="2 lettere, es. RM."><input data-campo="legalProvince" value={draft.legalProvince} maxLength={2} onChange={e => change('legalProvince', e.target.value.toUpperCase())}/></Field>
          </div></section>
          <section className="form-section"><div className="form-section-head"><h3>Consegna</h3><p>Facoltativa. Nel nuovo ordine compare solo come suggerimento: consegna o ritiro si sceglie ogni volta.</p></div><div className="form-section-body">
            <fieldset className="field segmented-field"><legend>Consegna abituale</legend><div className="segmented" role="radiogroup">{([['noi', DELIVERY_NAMES.noi], ['ritira', DELIVERY_NAMES.ritira], ['', 'Non indicata']] as const).map(([key, label]) => <label key={key || 'none'} className={draft.delivery === key ? 'active' : ''}><input type="radio" name="customer-delivery" value={key} checked={draft.delivery === key} onChange={() => change('delivery', key)}/>{label}</label>)}</div></fieldset>
            <div className="customer-addresses">{draft.addresses.map((a, i) => <div className="customer-address-row" key={a.id ?? `new-${i}`}>
              <Field label={`Nome dell’indirizzo ${i + 1}`}><input value={a.label} maxLength={60} onChange={e => changeAddress(i, 'label', e.target.value)} placeholder="Es. Magazzino"/></Field>
              <Field label={`Indirizzo di consegna ${i + 1}`} wide><input data-campo={i === 0 ? 'addresses' : undefined} value={a.address} maxLength={200} onChange={e => changeAddress(i, 'address', e.target.value)} placeholder="Via, numero, CAP, comune"/></Field>
              {dialog.mode !== 'view' && <button type="button" className="button ghost small" onClick={() => setDraft(d => ({ ...d, addresses: d.addresses.filter((_, k) => k !== i) }))} aria-label={`Togli l’indirizzo ${i + 1}`}><Trash2 size={15}/>Togli</button>}
            </div>)}
              {!draft.addresses.length && <p className="form-help">Nessun indirizzo di consegna.</p>}
              {dialog.mode !== 'view' && draft.addresses.length < CUSTOMER_ADDRESSES_MAX && <button type="button" className="button secondary small" data-campo={draft.addresses.length ? undefined : 'addresses'} onClick={() => setDraft(d => ({ ...d, addresses: [...d.addresses, { label: '', address: '' }] }))}><Plus size={15}/>Aggiungi indirizzo di consegna</button>}
            </div>
          </div></section>
          <section className="form-section"><div className="form-section-head"><h3>Contatti per il richiamo</h3><p>Servono per avvisare il cliente in caso di richiamo di un lotto.</p></div><div className="form-section-body form-grid">
            <Field label="Telefono"><input type="tel" value={draft.phone} maxLength={40} inputMode="tel" autoComplete="off" onChange={e => change('phone', e.target.value)}/></Field>
            <Field label="Email"><input type="email" value={draft.email} maxLength={120} autoComplete="off" spellCheck={false} onChange={e => change('email', e.target.value)}/></Field>
          </div></section>
          <section className="form-section"><div className="form-section-head"><h3>Grande distribuzione e consegna</h3></div><div className="form-section-body form-grid">
            <label className="check-label span-2 customer-gdo-check"><input type="checkbox" checked={draft.gdo} onChange={e => change('gdo', e.target.checked)}/>Cliente della grande distribuzione (GDO)</label>
            <Field label="Vita residua minima alla consegna (%)" hint="Es. 70: alla consegna deve restare almeno il 70 % della durata. Vuoto = nessun limite. Per ora è solo un avviso sulla scheda di carico."><div className="unit-input"><input type="number" inputMode="numeric" min="1" max="100" step="1" value={draft.minResidualPercent} onChange={e => change('minResidualPercent', e.target.value)}/><span>%</span></div></Field>
            <Field label="Orario di consegna" hint="Serve a mettere in ordine il giro."><input value={draft.deliveryWindow} maxLength={60} onChange={e => change('deliveryWindow', e.target.value)} placeholder="06:00-08:00"/></Field>
          </div></section>
          {canEdit && <section className="form-section"><div className="form-section-head"><h3>Listino</h3><p>Come in TeamSystem. Senza listino vale il predefinito; il prezzo si fissa nell’ordine quando arriva.</p></div><div className="form-section-body form-grid">
            <Field label="Listino" hint={draft.priceList ? undefined : `Vuoto: listino predefinito ${defaultPriceList(state)} · ${priceListName(state, defaultPriceList(state))}.`}><select data-campo="priceList" value={draft.priceList} onChange={e => change('priceList', e.target.value)}><option value="">Predefinito ({defaultPriceList(state)} · {priceListName(state, defaultPriceList(state))})</option>{PRICE_LISTS.map(k => <option key={k} value={k}>{k} · {priceListName(state, Number(k))}</option>)}</select></Field>
            <div className="field"><span>Sconti di TeamSystem</span><p className="form-help">{selected?.discounts?.length ? `${selected.discounts.map(d => `${d.toLocaleString('it-IT')}%`).join(' + ')}, a cascata. ` : 'Nessuno. '}Si copiano con «Importa listino» del catalogo e li applica TeamSystem: gli importi del gestionale sono di listino.</p></div>
          </div></section>}
          <section className="form-section"><div className="form-section-head"><h3>Note</h3></div><div className="form-section-body"><Field label="Note" wide><textarea rows={2} value={draft.note} maxLength={300} onChange={e => change('note', e.target.value)}/></Field></div></section>
        </fieldset>
        <footer>{dirty && <span className="chip amber customer-dirty" role="status">Modifiche non salvate</span>}{dialog.mode === 'edit' && selected && <button type="button" className="button secondary" disabled={lock || dirty} title={dirty ? 'Prima salva o chiudi le modifiche' : undefined} onClick={() => toggleActive(selected)}>{selected.active ? 'Disattiva cliente' : 'Riattiva cliente'}</button>}<button type="button" className="button secondary" onClick={close} disabled={busy}>Chiudi</button>{dialog.mode !== 'view' && <button type="submit" className="button primary" disabled={lock}>{busy ? 'Salvataggio…' : dialog.mode === 'new' ? 'Aggiungi cliente' : 'Salva modifiche'}</button>}</footer>
      </form>
    </section></div>}
  </section>;
}
