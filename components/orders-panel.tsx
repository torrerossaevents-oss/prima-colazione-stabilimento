"use client";
/**
 * Ordini: le fasi in alto (Da preparare → Pronti alla partenza → Consegne parziali → Completati),
 * ogni ordine con i passaggi, le righe (richiesto / partito / da consegnare) e il prossimo passo
 * con il pulsante giusto. Le regole restano quelle del dominio: prenotare non scarica, la partenza
 * con DDT scarica, collegare la fattura non scarica di nuovo.
 */
import type { ReactNode } from 'react';
import { Ban, CalendarDays, Check, CircleCheck, ClipboardList, FileText, MapPin, PackageCheck, Plus, Printer, Search, StickyNote, Truck } from 'lucide-react';
import { addDays, nextShipmentNumber, orderDeliveryText, orderSearchText, orderShipments, preparedOffPallet, preparedReasonText, type Action, type Lot, type Order, type Product } from '../lib/domain';
import { compareClosed, compareOrders } from '../lib/order-head';

export type OrderFilter = 'open' | 'reserved' | 'prepared' | 'partial' | 'closed' | 'all';
/**
 * onPrepare apre la finestra «Segna pronto – Uscita n»; onPickSheet / onSign: stampa del foglio di preparazione e del
 * cartello (solo lettura, anche per il laboratorio); printed: ultima stampa del foglio in questo browser, con l'uscita.
 */
type Common = { today: string; product: (id: string) => Product | undefined; can: (type: Action['type']) => boolean; disabled: boolean; onPrepare: (orderId: string) => void; onOpen: (type: 'dispatch' | 'document' | 'cancel' | 'unprepare', orderId: string) => void; onPickSheet?: (orderId: string) => void; onSign?: (orderId: string) => void; printed?: (orderId: string) => { at: string; n: number } | undefined };
const printedText = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso)).replace(', ', ' alle ');

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
const shortDate = (d: string) => new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'Europe/Rome' }).format(new Date(d + 'T12:00:00Z'));
const active = (o: Order) => o.status === 'reserved' || o.status === 'prepared' || o.status === 'partial';
const stepNames = ['Prenotato', 'Pronto', 'Partito', 'Documento'];
const dayText = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso));
const timeText = (iso: string) => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso));

function due(o: Order, today: string): { label: string; tone: string } {
  if (o.status === 'dispatched') return { label: 'Consegnato', tone: 'gray' };
  if (o.status === 'cancelled') return { label: 'Annullato', tone: 'gray' };
  // Data consigliata facoltativa (Teo, 02/12/2026): senza data niente «in ritardo», decide il magazziniere.
  // Uscite parziali: con almeno un'uscita registrata conta da quando c'è il residuo.
  const first = orderShipments(o)[0];
  if (first && o.status !== 'reserved') return { label: `Residuo dal ${dayText(first.at)}`, tone: 'amber' };
  if (!o.date) return { label: 'Senza data', tone: 'gray' };
  if (o.date < today) return { label: 'Oltre la data consigliata', tone: 'red' };
  if (o.date === today) return { label: 'Consigliato oggi', tone: 'amber' };
  if (o.date === addDays(today, 1)) return { label: 'Consigliato domani', tone: 'blue' };
  return { label: 'Data consigliata ' + shortDate(o.date), tone: 'gray' };
}

/** Which step is done, current or still to do; the invoice step is optional. */
function steps(o: Order): ('done' | 'current' | 'todo' | 'stopped')[] {
  const invoice = o.documents.some(d => !d.quantities?.length);
  switch (o.status) {
    case 'reserved': return ['done', 'current', 'todo', 'todo'];
    case 'prepared': return ['done', 'done', 'current', 'todo'];
    // Residuo: l'uscita in corso riparte dal pronto (foglio e pronto per l'uscita successiva).
    case 'partial': return ['done', 'current', 'todo', invoice ? 'done' : 'todo'];
    case 'dispatched': return ['done', 'done', 'done', invoice ? 'done' : 'current'];
    default: return ['done', o.lines.some(l => l.shipped > 0) ? 'done' : 'stopped', o.lines.some(l => l.shipped > 0) ? 'done' : 'stopped', 'stopped'];
  }
}

export function OrderCard({ order: o, lots, today, product, can, disabled, onPrepare, onOpen, onPickSheet, onSign, printed }: Common & { order: Order; lots: (id: string) => Lot | undefined }) {
  const d = due(o, today); const state = steps(o);
  const requested = o.lines.reduce((t, l) => t + l.quantity, 0); const shipped = o.lines.reduce((t, l) => t + l.shipped, 0);
  const anyShipped = shipped > 0; const isOpen = active(o);
  // Conti della scheda: richiesti = partiti + pronti + da preparare (+ annullati).
  const residual = o.lines.reduce((t, l) => t + l.quantity - l.shipped, 0);
  const ready = o.status === 'prepared' ? (o.prepared ? o.prepared.lines.reduce((t, l) => t + l.quantity, 0) : residual) : 0;
  const exitN = o.prepared?.n ?? nextShipmentNumber(o);
  const lotLabel = (lotId: string) => { const lot = lots(lotId); const p = product(lot?.productId ?? ''); return `${p?.code ?? '—'} lotto ${lot?.code ?? '—'}`; };
  const unitOf = (lotId: string) => product(lots(lotId)?.productId ?? '')?.unit ?? '';
  const shipments = orderShipments(o);
  // Partito contro pronto di ogni partenza: «Partiti 15 su 18 pronti» quando è partito meno del pronto.
  const sentOf = (sh: (typeof shipments)[number]) => sh.quantities.reduce((t, q) => t + q.quantity, 0);
  const readyOf = (sh: (typeof shipments)[number]) => (sh.prepared?.lines ?? []).reduce((t, l) => t + l.quantity, 0);
  const sheet = printed?.(o.id);
  const prepareButton = can('order.prepare') ? <button className="button primary" disabled={disabled} onClick={() => onPrepare(o.id)}><Check size={16}/>Segna pronto</button> : undefined;
  const next: { text: string; action?: ReactNode } = (() => {
    if (o.status === 'reserved') return { text: 'Prepara la merce del foglio e segna pronto con le quantità vere. La giacenza fisica non cambia.', action: prepareButton };
    if (o.status === 'prepared') return { text: 'Quando la merce è uscita davvero, registra la partenza con il numero del documento (FT o DDT): scarica il magazzino.', action: can('order.dispatch') ? <button className="button primary" disabled={disabled} onClick={() => onOpen('dispatch', o.id)}><Truck size={16}/>Registra partenza</button> : undefined };
    if (o.status === 'partial') return { text: `Partiti ${n(shipped)} su ${n(requested)}. Stampa il foglio del residuo (USCITA ${exitN}), poi segna pronto.`, action: prepareButton };
    if (o.status === 'dispatched') return { text: state[3] === 'done' ? 'Ordine completato e documentato.' : 'Ordine consegnato. Se vuoi, collega la fattura: non scarica di nuovo la merce.' };
    return { text: anyShipped ? 'Residuo annullato: le quantità partite restano nello storico.' : 'Ordine annullato: la merce prenotata è tornata disponibile.' };
  })();
  return <article className={'oc state-' + o.status} aria-label={`Ordine ${o.customer}`}>
    <header className="oc-head">
      <div className="oc-title"><h3>{o.customerCode ? `${o.customerCode} · ` : ''}{o.customer}</h3>{!o.customerId && o.delivery && <p className="oc-free">Cliente non in anagrafica</p>}<p className="oc-delivery"><MapPin size={14} aria-hidden="true"/>{orderDeliveryText(o)}<span className="oc-id">Ordine {o.id.slice(0, 8).toUpperCase()}</span></p></div>
      <div className="oc-when"><span className={'chip ' + d.tone}>{d.label}</span><small><CalendarDays size={13} aria-hidden="true"/>{o.date ? `Data consigliata ${shortDate(o.date)}` : 'Senza data'}</small></div>
    </header>
    {exitN > 1 && isOpen && <p className="oc-exit">Uscita {exitN}</p>}
    <ol className="oc-steps" aria-label={exitN > 1 && isOpen ? `Passaggi dell’uscita ${exitN}` : 'Passaggi dell’ordine'}>{stepNames.map((name, i) => <li key={name} className={state[i]} aria-current={state[i] === 'current' ? 'step' : undefined}><span className="oc-step-dot" aria-hidden="true">{state[i] === 'done' ? <Check size={13}/> : state[i] === 'stopped' ? <Ban size={12}/> : i + 1}</span><span>{name}{i === 3 ? <small> (fattura, facoltativo)</small> : null}</span></li>)}</ol>
    <div className="table-scroll"><table className="data-table oc-lines">
      <thead><tr><th>Articolo</th><th>Lotto</th><th className="num">Richiesto</th><th className="num">Partito</th><th className="num">Da consegnare</th></tr></thead>
      <tbody>{o.lines.map(l => { const lot = lots(l.lotId); const p = product(lot?.productId ?? ''); const rest = isOpen ? l.quantity - l.shipped : 0; return <tr key={l.lotId}>
        <td>{p ? <>{p.name}<span className="cell-sub">{p.code}</span></> : 'Articolo non disponibile'}</td>
        <td className="nowrap">{lot?.code ?? '—'}<span className="cell-sub">{lot?.expiry ? 'scad. ' + lot.expiry.split('-').reverse().join('/') : lot ? 'senza scadenza' : ''}</span></td>
        <td className="num nowrap">{n(l.quantity)} {p?.unit}</td>
        <td className="num nowrap">{l.shipped ? `${n(l.shipped)} ${p?.unit ?? ''}` : '—'}</td>
        <td className="num nowrap">{rest > 0 ? <span className="oc-rest">{n(rest)} {p?.unit}</span> : isOpen ? <CircleCheck size={16} aria-label="completo"/> : '—'}</td>
      </tr>; })}</tbody>
    </table></div>
    <p className="oc-counts">Richiesti {n(requested)} · partiti {n(shipped)} · pronti {n(ready)} · da preparare {n(isOpen ? residual - ready : 0)}{o.status === 'cancelled' && residual ? ` · annullati ${n(residual)}` : ''}{o.cancelNote ? ` (${o.cancelNote})` : ''}</p>
    {o.status === 'prepared' && <div className="oc-ready" role="note">
      <p className="oc-ready-title">Pronto per l’uscita {exitN}{o.prepared ? ` alle ${timeText(o.prepared.at)}` : ''}</p>
      {o.prepared ? <ul>{o.prepared.lines.filter(l => l.quantity > 0).map(l => { const lot = lots(l.lotId); const p = product(lot?.productId ?? ''); return <li key={l.lotId}>{p?.code} · {p?.name} · lotto {lot?.code}{lot?.expiry ? ` · scad. ${lot.expiry.split('-').reverse().join('/')}` : ''} · <span className="nowrap">{n(l.quantity)} {p?.unit}</span></li>; })}
        {o.prepared.lines.filter(l => l.quantity < l.open).map(l => <li key={'r' + l.lotId} className="oc-reduced">{lotLabel(l.lotId)}: {n(l.quantity)} su {n(l.open)}, {preparedReasonText(l)}</li>)}
        {preparedOffPallet(o.prepared).map(x => <li key={'t' + x.lotId} className="oc-reduced">Tolti dalla pedana: {n(x.quantity)} {unitOf(x.lotId)} di {lotLabel(x.lotId)}</li>)}</ul>
        : <p>Tutto il residuo, come da foglio.</p>}
    </div>}
    {shipments.length > 0 && <ul className="oc-docs">{shipments.map((sh, i) => { const totals = new Map<string, number>(); for (const q of sh.quantities) totals.set(unitOf(q.lotId), (totals.get(unitOf(q.lotId)) ?? 0) + q.quantity); return <li key={'s' + i} className="oc-ship"><FileText size={14} aria-hidden="true"/><span>Uscita {sh.n}{sh.correction ? ' · correzione' : ''} · {dayText(sh.at)} · {sh.reference} · {[...totals].map(([u, q]) => `${n(q)} ${u}`.trim()).join(' + ')}
      {sh.prepared?.lines.filter(l => l.quantity < l.open && l.reason !== 'correzione').map(l => <span key={l.lotId} className="oc-reduced">{lotLabel(l.lotId)}: {l.reason === 'mancano' ? `mancavano ${n(l.open - l.quantity)}` : `${preparedReasonText(l)} (${n(l.open - l.quantity)})`}</span>)}
      {sh.prepared && sentOf(sh) < readyOf(sh) ? <span className="oc-reduced">Partiti {n(sentOf(sh))} su {n(readyOf(sh))} pronti</span> : null}
      {sh.note && !sh.autoNote ? <span className="oc-reduced">Motivo: {sh.note}</span> : null}</span></li>; })}
      {o.documents.filter(doc => !doc.quantities?.length).map((doc, i) => <li key={'d' + i}><FileText size={14} aria-hidden="true"/>Documento collegato: {doc.reference}</li>)}</ul>}
    {!shipments.length && o.documents.length > 0 && <ul className="oc-docs">{o.documents.map((doc, i) => <li key={i}><FileText size={14} aria-hidden="true"/>Documento collegato: {doc.reference}</li>)}</ul>}
    <footer className="oc-foot">
      {isOpen && sheet && sheet.n === exitN && <p className="oc-printed">Foglio USCITA {sheet.n} mandato in stampa il {printedText(sheet.at)}</p>}
      <p className="oc-next"><span className="oc-next-label">Prossimo passo</span>{next.text}{!next.action && isOpen && <span className="oc-wait"> In attesa dell’amministrazione.</span>}</p>
      <div className="oc-actions">
        {next.action}
        {o.status === 'prepared' && can('order.unprepare') && <button className="button secondary" disabled={disabled} onClick={() => onOpen('unprepare', o.id)}>Annulla pronto</button>}
        {isOpen && onPickSheet && <button className="button secondary" onClick={() => onPickSheet(o.id)}><Printer size={16}/>Foglio di preparazione</button>}
        {isOpen && onSign && <button className="button secondary" onClick={() => onSign(o.id)}><StickyNote size={16}/>Stampa cartello ordine</button>}
        {anyShipped && can('order.document') && <button className="button secondary" disabled={disabled} onClick={() => onOpen('document', o.id)}><FileText size={16}/>Collega documento</button>}
        {isOpen && can('order.cancel') && <button className="button ghost" disabled={disabled} onClick={() => onOpen('cancel', o.id)}>{o.status === 'prepared' ? 'Annulla tutto' : anyShipped ? 'Annulla il residuo' : 'Annulla l’ordine'}</button>}
      </div>
    </footer>
  </article>;
}

export default function OrdersPanel(props: Common & { orders: Order[]; lots: (id: string) => Lot | undefined; filter: OrderFilter; onFilter: (f: OrderFilter) => void; search: string; onSearch: (q: string) => void; onNew?: () => void; archived?: ReactNode; onPrintDue?: () => void; printDueDisabled?: boolean }) {
  const { orders, filter, onFilter, search, onSearch, onNew, archived, today, onPrintDue, printDueDisabled } = props;
  const words = search.trim().toLowerCase();
  const visible = orders.filter(o => !words || `${orderSearchText(o)} ${o.id.slice(0, 8)} ${o.documents.map(d => d.reference).join(' ')}`.toLowerCase().includes(words));
  const count = (f: OrderFilter) => visible.filter(o => match(o, f)).length;
  const late = visible.filter(o => active(o) && o.date !== undefined && o.date < today).length;
  function match(o: Order, f: OrderFilter) { return f === 'all' || (f === 'open' ? active(o) : f === 'closed' ? !active(o) : o.status === f); }
  // Aperti: prima con la data consigliata, per data; senza data in fondo. Completati: il chiuso più di recente prima.
  const byDate = compareOrders(orders);
  const byClosing = compareClosed(orders);
  const card = (o: Order) => <OrderCard key={o.id} order={o} {...props}/>;
  const stages: [OrderFilter, string, string, typeof Truck][] = [
    ['reserved', 'Da preparare', 'merce prenotata, da preparare', ClipboardList],
    ['prepared', 'Pronti alla partenza', 'aspettano il DDT', PackageCheck],
    ['partial', 'Consegne parziali', 'residuo: foglio e pronto per l’uscita successiva', Truck],
    ['closed', 'Completati', 'consegnati o annullati', CircleCheck],
  ];
  const sections: [string, Order[]][] = filter === 'open'
    ? stages.slice(0, 3).map(([f, label]) => [label, visible.filter(o => o.status === f).sort(byDate)] as [string, Order[]]).filter(([, list]) => list.length)
    : [['', visible.filter(o => match(o, filter)).sort(filter === 'closed' ? byClosing : byDate)]];
  return <div className="orders">
    <div className="orders-stages" role="group" aria-label="Fasi degli ordini">
      <button className={'stage ' + (filter === 'open' ? 'active' : '')} aria-pressed={filter === 'open'} onClick={() => onFilter('open')}><span className="stage-count">{n(count('open'))}</span><span className="stage-name">Da completare</span><small>{late ? `${late} oltre la data consigliata` : 'tutti gli ordini aperti'}</small></button>
      {stages.map(([f, label, hint, Icon], i) => <button key={f} className={'stage ' + (filter === f ? 'active' : '')} aria-pressed={filter === f} onClick={() => onFilter(f)}><span className="stage-count"><Icon size={16} aria-hidden="true"/>{n(count(f))}</span><span className="stage-name">{i < 3 ? `${i + 1}. ` : ''}{label}</span><small>{hint}</small></button>)}
    </div>
    <div className="toolbar"><label className="search-field"><Search size={17}/><input aria-label="Cerca ordine" placeholder="Cerca cliente, destinazione, DDT o fattura…" value={search} onChange={e => onSearch(e.target.value)}/></label>{filter !== 'all' && <button className="button ghost small" onClick={() => onFilter('all')}>Mostra tutti</button>}{onPrintDue && <button className="button secondary small" disabled={printDueDisabled} onClick={onPrintDue}><Printer size={15}/>Stampa fogli di oggi, domani e senza data</button>}</div>
    {sections.some(([, list]) => list.length) ? sections.map(([label, list]) => <section key={label || 'list'} className="orders-section" aria-label={label || 'Ordini'}>
      {label && <h2 className="orders-section-head">{label} <span>{n(list.length)}</span></h2>}
      <div className="order-list">{list.map(card)}</div>
    </section>) : <section className="panel"><div className="empty-state"><div className="empty-icon"><Truck size={27}/></div><h3>{orders.length ? 'Nessun ordine in questa fase' : onNew ? 'Registra il primo ordine' : 'Nessun ordine da preparare'}</h3><p>{orders.length ? (words ? 'Nessun ordine corrisponde alla ricerca.' : 'Scegli un’altra fase qui sopra.') : onNew ? 'Prenota la merce per un cliente, preparala e registra la partenza con il DDT. Puoi gestire anche consegne parziali.' : 'Gli ordini inseriti dall’amministrazione compariranno qui, pronti da preparare e far partire.'}</p>{!orders.length && onNew && <button className="button primary" disabled={props.disabled} onClick={onNew}><Plus size={17}/>Nuovo ordine</button>}</div></section>}
    {archived}
    <div className="notice blue" style={{ marginTop: 16 }}><FileText size={20}/><div><b>Come funziona</b><p>1. La prenotazione tiene da parte la merce: il magazzino non cambia. 2. «Segna pronto» quando è preparata. 3. La partenza con il documento (FT o DDT) scarica il magazzino. 4. Collegare la fattura non scarica di nuovo. Ogni uscita ha il suo foglio e il suo pronto; se il cliente non vuole il resto, prima la partenza e poi «Annulla il residuo».</p></div></div>
  </div>;
}

