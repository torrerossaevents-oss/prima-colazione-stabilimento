"use client";
/**
 * Ordini: le fasi in alto (Da preparare → Pronti alla partenza → Consegne parziali → Completati),
 * ogni ordine con i passaggi, le righe (richiesto / partito / da consegnare) e il prossimo passo
 * con il pulsante giusto. Le regole restano quelle del dominio: prenotare non scarica, la partenza
 * con DDT scarica, collegare la fattura non scarica di nuovo. Passo 2: la parte «da produrre» (senza lotto), la fase
 * «In attesa di produzione», la scelta «Aspetta tutto» e il registro delle assegnazioni e dei rilasci.
 */
import type { ReactNode } from 'react';
import { Ban, CalendarDays, Layers3, Check, CircleCheck, ClipboardList, Factory, FileText, MapPin, MoreHorizontal, PackageCheck, Plus, Printer, Search, StickyNote, Truck } from 'lucide-react';
import { addDays, docReference, nextShipmentNumber, openOrderLines, ORDER_LOG_CAUSES, orderChoicePending, orderDeliveryText, orderSearchText, orderShipments, orderToProduceTotal, orderWaitsProduction, preparedOffPallet, toProduceShown, preparedReasonText, customerRefText, type Action, type Lot, type Order, type Product } from '../lib/domain';
import { compareClosed, compareOrders } from '../lib/order-head';
import type { FixKind } from '../lib/dispatch-input';
import { exitsNotFailed, orderFailed, shipmentViews } from '../lib/shipments';
import { tsState } from '../lib/ts-flow';

export type OrderFilter = 'open' | 'reserved' | 'prepared' | 'partial' | 'waiting' | 'closed' | 'all';
/**
 * onPrepare apre la finestra «Segna pronto – Uscita n»; onPickSheet / onSign: stampa del foglio di preparazione e del
 * cartello (solo lettura, anche per il laboratorio); printed: ultima stampa del foglio in questo browser, con l'uscita.
 */
type Common = { today: string; product: (id: string) => Product | undefined; can: (type: Action['type']) => boolean; disabled: boolean; onPrepare: (orderId: string) => void; onOpen: (type: 'dispatch' | 'document' | 'cancel' | 'unprepare' | FixKind, orderId: string, mode?: 'correzione') => void; onPickSheet?: (orderId: string) => void; onSign?: (orderId: string) => void; printed?: (orderId: string) => { at: string; n: number } | undefined;
  /** Foglio della stessa uscita già stampato ma superato (codice cambiato, B7). */
  superseded?: (orderId: string) => boolean;
  /** Scelta E1 dalla scheda (solo amministrazione). */
  onWaitAll?: (orderId: string, waitAll: boolean) => void;
  /** Configuratore delle pedane (11/12/2026): apre la finestra «Pedane»; palletsInfo dice scelte o automatiche e se vanno rifatte. */
  onPallets?: (orderId: string) => void;
  palletsInfo?: (order: Order) => { text: string; count: number; source: 'scelte' | 'automatiche'; stale: boolean };
  /** Finestra «TeamSystem» (solo amministrazione): senza ordini apre tutto, con un ordine lo sceglie in «Da passare». */
  onTs?: (orderIds?: string[]) => void };
const printedText = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso)).replace(', ', ' alle ');

const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
/** Carichi 7/9: cause del registro dell'ordine, con il lotto preso diverso (il dominio non lo nomina). */
const LOG_CAUSES: Record<string, string> = { ...ORDER_LOG_CAUSES, 'order.swapLot': 'lotto preso diverso' };
/** Stato del documento in TeamSystem sulla scheda (Carichi 7/9): «DDT 128 emesso» con il numero. */
function tsChip(o: Order): { text: string; tone: string } | undefined {
  const st = tsState(o);
  if (st === 'partito' || (st === 'nessuno' && o.status !== 'prepared')) return undefined;
  // Giro 2 (punto 17): con il documento emesso il chip dice anche la data; la riga sotto non lo ripete.
  if (st === 'emesso' && o.ts?.number) return { text: `${o.ts.kind === 'FA' ? 'FA' : 'DDT'} ${o.ts.number}${o.ts.date ? ` del ${o.ts.date.split('-').reverse().join('/')}` : ''} emess${o.ts.kind === 'FA' ? 'a' : 'o'}`, tone: 'teal' };
  return st === 'nessuno' ? { text: 'Da passare a TeamSystem', tone: 'gray' } : st === 'passato' ? { text: 'In TeamSystem', tone: 'blue' } : { text: 'Da rifare in TeamSystem', tone: 'amber' };
}
/** «3 pedane · EPAL 3 consegnate / 0 rese · Furgone PROVA 1 · Autista PROVA A». */
function loadText(l: NonNullable<Order['documents'][number]['load']>): string {
  return [`${n(l.pallets)} ${l.pallets === 1 ? 'pedana' : 'pedane'}`, `EPAL ${n(l.epalOut)} consegnate / ${n(l.epalIn)} rese`, l.vehicleName ?? (l.plate ? `targa ${l.plate}` : ''), l.driver ?? ''].filter(Boolean).join(' · ');
}
const shortDate = (d: string) => new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'Europe/Rome' }).format(new Date(d + 'T12:00:00Z'));
const active = (o: Order) => o.status === 'reserved' || o.status === 'prepared' || o.status === 'partial';
const stepNames = ['Prenotato', 'Pronto', 'Partito', 'Documento'];
const dayText = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso));
const timeText = (iso: string) => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso));

/** Documento di TeamSystem dell'uscita in corso, in parole (scheda dell'ordine). */
function tsCardText(o: Order): string {
  const ts = o.ts!; const st = tsState(o);
  const doc = ts.number && ts.date ? docReference({ kind: ts.kind, number: ts.number, date: ts.date }) : '';
  if (st === 'emesso') return `${doc} emesso in TeamSystem.`;
  if (st === 'da-rifare') return doc ? `${doc}: il pronto è cambiato dopo l’emissione, l’amministrazione deve correggerlo e confermarlo.` : 'Passato a TeamSystem, poi il pronto è cambiato: va passato di nuovo.';
  return `In TeamSystem (rif. ${ts.ref}): numero da registrare quando il documento è emesso.`;
}

function due(o: Order, today: string): { label: string; tone: string } {
  if (orderFailed(o)) return { label: 'Consegna non riuscita', tone: 'red' };
  if (o.status === 'dispatched') return { label: 'Consegnato', tone: 'gray' };
  if (o.status === 'cancelled') return { label: 'Annullato', tone: 'gray' };
  if (orderWaitsProduction(o)) return { label: 'In attesa di produzione', tone: 'blue' };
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

export function OrderCard({ order: o, lots, today, product, can, disabled, onPrepare, onOpen, onPickSheet, onSign, printed, superseded, onWaitAll, onPallets, palletsInfo, onTs }: Common & { order: Order; lots: (id: string) => Lot | undefined }) {
  const d = due(o, today); const state = steps(o); const ts = tsState(o); const chip = tsChip(o);
  // Passo 2: richiesti = righe con lotto + «da produrre» (senza lotto, non prenotato).
  const toProduce = orderToProduceTotal(o); const waiting = orderWaitsProduction(o);
  const requested = o.lines.reduce((t, l) => t + l.quantity, 0) + toProduce; const shipped = o.lines.reduce((t, l) => t + l.shipped, 0);
  const anyShipped = shipped > 0; const isOpen = active(o);
  // Conti della scheda: richiesti = partiti + pronti + da preparare (+ annullati).
  const residual = o.lines.reduce((t, l) => t + l.quantity - l.shipped, 0);
  const ready = o.status === 'prepared' ? (o.prepared ? o.prepared.lines.reduce((t, l) => t + l.quantity, 0) : residual) : 0;
  const exitN = o.prepared?.n ?? nextShipmentNumber(o);
  const lotLabel = (lotId: string) => { const lot = lots(lotId); const p = product(lot?.productId ?? ''); return `${p?.code ?? '—'} lotto ${lot?.code ?? '—'}`; };
  const unitOf = (lotId: string) => product(lots(lotId)?.productId ?? '')?.unit ?? '';
  const shipments = orderShipments(o); const views = shipmentViews(o);
  // Giro 2 (punti 2 e 10): ora vera di partenza (load.time) e consegna non riuscita nello storico delle uscite.
  const shipTime = (sh: { reference: string; correction: boolean }) => sh.correction ? '' : o.documents.find(d => d.reference === sh.reference && d.quantities?.length)?.load?.time ?? '';
  const failedRef = (reference: string) => o.documents.some(d => d.reference === reference && d.quantities?.length && d.failed);
  // Partito contro pronto di ogni partenza: «Partiti 15 su 18 pronti» quando è partito meno del pronto.
  const sentOf = (sh: (typeof shipments)[number]) => sh.quantities.reduce((t, q) => t + q.quantity, 0);
  const readyOf = (sh: (typeof shipments)[number]) => (sh.prepared?.lines ?? []).reduce((t, l) => t + l.quantity, 0);
  const sheet = printed?.(o.id);
  const pallets = isOpen ? palletsInfo?.(o) : undefined;
  const nothingToPrepare = !openOrderLines(o).length;
  const prepareButton = can('order.prepare') && !nothingToPrepare ? <button className="button primary" disabled={disabled} onClick={() => onPrepare(o.id)}><Check size={16}/>Segna pronto</button> : undefined;
  const next: { text: string; action?: ReactNode } = (() => {
    if (waiting) return { text: `In attesa di produzione: la merce valida che entra (lavorazione chiusa, entrata, inventario, sblocco) va a questo ordine da sola, prima agli ordini con la data consigliata più vicina.${o.waitAll ? ' Il cliente aspetta tutto: il foglio si stampa quando c’è tutto.' : ''}`, action: o.waitAll && !nothingToPrepare ? prepareButton : undefined };
    if (o.status === 'reserved') return { text: 'Prepara la merce del foglio e segna pronto con le quantità vere. La giacenza fisica non cambia.', action: prepareButton };
    if (o.status === 'prepared') {
      const held = toProduce ? ' Ordine pronto: finché non parte, la merce che arriva non va a questo ordine. Dopo la partenza il residuo prende la merce libera.' : '';
      // Carichi 7/9: la partenza solo con il documento emesso in TeamSystem (le correzioni di un'uscita restano possibili).
      if (ts === 'emesso') return { text: `Quando la merce è uscita davvero, registra la partenza: il documento è già scritto, scarica il magazzino.${held}`, action: can('order.dispatch') ? <button className="button primary" disabled={disabled} onClick={() => onOpen('dispatch', o.id)}><Truck size={16}/>Registra la partenza</button> : undefined };
      return { text: `${ts === 'da-rifare' ? 'Il pronto è cambiato dopo il documento: l’amministrazione lo corregge in TeamSystem e lo conferma, poi si registra la partenza.' : 'In attesa del documento di TeamSystem: l’amministrazione lo emette e ne registra numero e data, poi si registra la partenza.'}${held}` };
    }
    if (o.status === 'partial') return { text: `Partiti ${n(shipped)} su ${n(requested)}. Stampa il foglio del residuo (USCITA ${exitN}), poi segna pronto.`, action: prepareButton };
    if (o.status === 'dispatched' && orderFailed(o)) return { text: 'Consegna non riuscita: la merce è tornata in quarantena, bloccata. L’amministrazione fa la nota di credito o annulla il documento in TeamSystem.' };
    if (o.status === 'dispatched') return { text: state[3] === 'done' ? 'Ordine completato e documentato.' : 'Ordine consegnato. Se vuoi, collega la fattura: non scarica di nuovo la merce.' };
    return { text: anyShipped ? 'Residuo annullato: le quantità partite restano nello storico.' : 'Ordine annullato: la merce prenotata è tornata disponibile.' };
  })();
  // Carichi 7/9: «Altro» della scheda, solo le voci permesse a chi guarda.
  const more: [FixKind, string, string][] = [];
  if (o.status === 'prepared' && can('ts.issue')) more.push(['tsissue', 'Documento emesso in TeamSystem', o.id]);
  if (o.status === 'prepared' && can('order.swapLot')) more.push(['swaplot', 'Lotto preso diverso', o.id]);
  if (shipments.length && can('order.docFix')) more.push(['docfix', 'Correggi documento', o.id]);
  if (shipments.length && can('order.fixShippedLot')) more.push(['fixlot', 'Lotto partito diverso', o.id]);
  // Giro 2 (punti 7 e 17): niente «Consegna non riuscita» su un ritiro o quando tutte le uscite sono già segnate.
  if (o.delivery !== 'ritira' && exitsNotFailed(o).length && can('order.failedDelivery')) more.push(['failed', 'Consegna non riuscita', o.id]);
  if (o.status !== 'cancelled' && can('order.customerRef')) more.push(['custref', 'Rif. ordine cliente', o.id]);
  if (o.customerId && can('epal.return')) more.push(['epalrese', 'EPAL rese', o.customerId]);
  if (o.customerId && can('epal.adjust')) more.push(['epaladjust', 'Rettifica EPAL', o.customerId]);
  return <article className={'oc state-' + o.status} aria-label={`Ordine ${o.customer}`}>
    <header className="oc-head">
      <div className="oc-title"><h3>{o.customerCode ? `${o.customerCode} · ` : ''}{o.customer}</h3>{!o.customerId && o.delivery && <p className="oc-free">Cliente non in anagrafica</p>}<p className="oc-delivery"><MapPin size={14} aria-hidden="true"/>{orderDeliveryText(o)}<span className="oc-id">Ordine {o.id.slice(0, 8).toUpperCase()}</span></p></div>
      <div className="oc-when"><span className={'chip ' + d.tone}>{d.label}</span><small><CalendarDays size={13} aria-hidden="true"/>{o.date ? `Data consigliata ${shortDate(o.date)}` : 'Senza data'}</small></div>
    </header>
    {exitN > 1 && isOpen && <p className="oc-exit">Uscita {exitN}</p>}
    {(chip || o.customerRef) && <p className="oc-ts">{chip && <span className={'chip ' + chip.tone}>{chip.text}</span>}{o.customerRef && <span>Rif. vs. ordine {customerRefText(o.customerRef)}</span>}</p>}
    <ol className="oc-steps" aria-label={exitN > 1 && isOpen ? `Passaggi dell’uscita ${exitN}` : 'Passaggi dell’ordine'}>{stepNames.map((name, i) => <li key={name} className={state[i]} aria-current={state[i] === 'current' ? 'step' : undefined}><span className="oc-step-dot" aria-hidden="true">{state[i] === 'done' ? <Check size={13}/> : state[i] === 'stopped' ? <Ban size={12}/> : i + 1}</span><span>{name}{i === 3 ? <small> (fattura, facoltativo)</small> : null}</span></li>)}</ol>
    <div className="table-scroll"><table className="data-table oc-lines">
      <thead><tr><th>Articolo</th><th>Lotto</th><th className="num">Richiesto</th><th className="num">Partito</th><th className="num">Da consegnare</th></tr></thead>
      <tbody>{o.lines.map(l => { const lot = lots(l.lotId); const p = product(lot?.productId ?? ''); const rest = isOpen ? l.quantity - l.shipped : 0; return <tr key={l.lotId}>
        <td>{p ? <>{p.name}<span className="cell-sub">{p.code}</span></> : 'Articolo non disponibile'}</td>
        <td className="nowrap">{lot?.code ?? '—'}<span className="cell-sub">{lot?.expiry ? 'scad. ' + lot.expiry.split('-').reverse().join('/') : lot ? 'senza scadenza' : ''}</span></td>
        <td className="num nowrap">{n(l.quantity)} {p?.unit}</td>
        <td className="num nowrap">{l.shipped ? `${n(l.shipped)} ${p?.unit ?? ''}` : '—'}</td>
        <td className="num nowrap">{rest > 0 ? <span className="oc-rest">{n(rest)} {p?.unit}</span> : isOpen ? <CircleCheck size={16} aria-label="completo"/> : '—'}</td>
      </tr>; })}
      {(o.toProduce ?? []).map(x => { const p = product(x.productId); const s = toProduceShown(o, x, p); return <tr key={'tp' + x.productId} className="oc-produce">
        <td>{p ? <>{p.name}<span className="cell-sub">{s.code}</span></> : 'Articolo non disponibile'}</td>
        <td className="nowrap">da produrre<span className="cell-sub">senza lotto, non prenotato</span></td>
        <td className="num nowrap">{n(x.quantity)} {s.unit}</td>
        <td className="num nowrap">—</td>
        <td className="num nowrap">{isOpen ? <span className="oc-rest">{n(x.quantity)} {s.unit}</span> : '—'}</td>
      </tr>; })}</tbody>
    </table></div>
    <p className="oc-counts">Richiesti {n(requested)} · partiti {n(shipped)} · pronti {n(ready)} · da preparare {n(isOpen ? residual - ready : 0)}{isOpen && toProduce ? ` · da produrre ${n(toProduce)}` : ''}{o.status === 'cancelled' && residual + toProduce ? ` · annullati ${n(residual + toProduce)}${toProduce ? ` (di cui ${n(toProduce)} da produrre)` : ''}` : ''}{o.cancelNote ? ` (${o.cancelNote})` : ''}</p>
    {isOpen && pallets && pallets.count > 0 && <p className="oc-pallets">Pedane: {pallets.text} · {pallets.source === 'scelte' ? 'scelte a mano' : 'proposta automatica'}{pallets.stale && <span className="chip amber">Pedane da rifare</span>}</p>}
    {isOpen && o.ts && tsState(o) !== 'emesso' && <p className={'oc-tsdoc ' + tsState(o)}><FileText size={14} aria-hidden="true"/>{tsCardText(o)}</p>}
    {isOpen && toProduce > 0 && (orderChoicePending(o)
      // Scelta mai fatta (la parte da produrre è arrivata con un rilascio): si chiede, con i due pulsanti.
      ? <p className="oc-wait-choice">Il cliente non ha ancora scelto: parte subito quello che c’è o aspetta tutto?{onWaitAll && can('order.waitAll') && <><button type="button" className="button secondary small" disabled={disabled} onClick={() => onWaitAll(o.id, false)}>Parte subito quello che c’è</button><button type="button" className="button secondary small" disabled={disabled} onClick={() => onWaitAll(o.id, true)}>Aspetta tutto</button></>}</p>
      : <p className="oc-wait-choice">{o.waitAll === true ? 'Il cliente aspetta tutto.' : 'Parte subito quello che c’è; il resto quando è prodotto.'}{onWaitAll && can('order.waitAll') && <button type="button" className="button ghost small" disabled={disabled} onClick={() => onWaitAll(o.id, o.waitAll !== true)}>{o.waitAll === true ? 'Cambia: parte subito quello che c’è' : 'Cambia: aspetta tutto'}</button>}</p>)}
    {(o.log ?? []).length > 0 && <details className="oc-log"><summary>Registro dell’ordine: assegnazioni e rilasci ({n(o.log!.length)})</summary><ul>{[...o.log!].reverse().map((e, i) => { const lot = lots(e.lotId); const p = product(e.productId ?? lot?.productId ?? ''); const moved = e.cause === 'lot.transfer'; return <li key={i}>{dayText(e.at)} {timeText(e.at)} · {moved ? (e.delta > 0 ? 'prenotazione spostata qui:' : 'prenotazione spostata via:') : e.cause === 'order.swapLot' ? (e.delta > 0 ? 'lotto preso:' : 'lotto scritto tolto:') : e.delta > 0 ? 'assegnati' : 'tornati da produrre'} {n(Math.abs(e.delta))} {p?.unit ?? ''} {p?.code ?? ''} lotto {e.lotCode ?? lot?.code ?? '(archiviato)'}{lot ? ` (${lot.area})` : ''} · {LOG_CAUSES[e.cause] ?? e.cause}{e.choicePending ? ' (scelta del cliente da fare)' : ''}</li>; })}</ul></details>}
    {o.status === 'prepared' && <div className="oc-ready" role="note">
      <p className="oc-ready-title">Pronto per l’uscita {exitN}{o.prepared ? ` alle ${timeText(o.prepared.at)}` : ''}</p>
      {o.prepared ? <ul>{o.prepared.lines.filter(l => l.quantity > 0).map(l => { const lot = lots(l.lotId); const p = product(lot?.productId ?? ''); return <li key={l.lotId}>{p?.code} · {p?.name} · lotto {lot?.code}{lot?.expiry ? ` · scad. ${lot.expiry.split('-').reverse().join('/')}` : ''} · <span className="nowrap">{n(l.quantity)} {p?.unit}</span></li>; })}
        {o.prepared.lines.filter(l => l.quantity < l.open).map(l => <li key={'r' + l.lotId} className="oc-reduced">{lotLabel(l.lotId)}: {n(l.quantity)} su {n(l.open)}, {preparedReasonText(l)}</li>)}
        {preparedOffPallet(o.prepared).map(x => <li key={'t' + x.lotId} className="oc-reduced">Tolti dalla pedana: {n(x.quantity)} {unitOf(x.lotId)} di {lotLabel(x.lotId)}</li>)}</ul>
        : <p>Tutto il residuo, come da foglio.</p>}
    </div>}
    {shipments.length > 0 && <ul className="oc-docs">{shipments.map((sh, i) => { const totals = new Map<string, number>(); for (const q of sh.quantities) totals.set(unitOf(q.lotId), (totals.get(unitOf(q.lotId)) ?? 0) + q.quantity); return <li key={'s' + i} className="oc-ship"><FileText size={14} aria-hidden="true"/><span>Uscita {sh.n}{sh.correction ? ' · correzione' : ''} · {dayText(sh.at)}{shipTime(sh) ? ` · partito alle ${shipTime(sh)}` : ''} · {sh.reference} · {[...totals].map(([u, q]) => `${n(q)} ${u}`.trim()).join(' + ')}{!sh.correction && failedRef(sh.reference) ? <span className="oc-reduced oc-failed">Consegna non riuscita: merce rientrata in quarantena, bloccata</span> : null}
      {sh.prepared?.lines.filter(l => l.quantity < l.open && l.reason !== 'correzione').map(l => <span key={l.lotId} className="oc-reduced">{lotLabel(l.lotId)}: {l.reason === 'mancano' ? `mancavano ${n(l.open - l.quantity)}` : `${preparedReasonText(l)} (${n(l.open - l.quantity)})`}</span>)}
      {sh.prepared && sentOf(sh) < readyOf(sh) ? <span className="oc-reduced">Partiti {n(sentOf(sh))} su {n(readyOf(sh))} pronti</span> : null}
      {sh.note && !sh.autoNote ? <span className="oc-reduced">Motivo: {sh.note}</span> : null}
      {!sh.correction && (() => { const v = views.find(x => x.n === sh.n); return <>{v?.load && <span className="oc-load">{loadText(v.load)}</span>}{v?.swaps.map((w, j) => <span key={'w' + j} className="oc-reduced">Lotto corretto: L {lots(w.toLotId)?.code ?? '—'} al posto di L {lots(w.fromLotId)?.code ?? '—'} ({n(w.quantity)} {unitOf(w.toLotId)})</span>)}</>; })()}</span></li>; })}
      {o.documents.filter(doc => !doc.quantities?.length).map((doc, i) => <li key={'d' + i}><FileText size={14} aria-hidden="true"/>Documento collegato: {doc.reference}</li>)}</ul>}
    {!shipments.length && o.documents.length > 0 && <ul className="oc-docs">{o.documents.map((doc, i) => <li key={i}><FileText size={14} aria-hidden="true"/>Documento collegato: {doc.reference}</li>)}</ul>}
    <footer className="oc-foot">
      {isOpen && sheet && sheet.n === exitN && <p className="oc-printed">Foglio USCITA {sheet.n} mandato in stampa il {printedText(sheet.at)}</p>}
      {isOpen && o.status !== 'prepared' && superseded?.(o.id) && <p className="oc-printed oc-superseded">Foglio superato: ristampa. Le righe sono cambiate dopo la stampa (merce assegnata o tornata da produrre).</p>}
      <p className="oc-next"><span className="oc-next-label">Prossimo passo</span>{next.text}{!next.action && isOpen && !waiting && <span className="oc-wait"> In attesa dell’amministrazione.</span>}</p>
      <div className="oc-actions">
        {next.action}
        {o.status === 'prepared' && onTs && (tsState(o) === 'nessuno' || (tsState(o) === 'da-rifare' && !o.ts?.number)) && <button className="button secondary" disabled={disabled} onClick={() => onTs([o.id])}><FileText size={16}/>Passa a TeamSystem</button>}
        {o.status === 'prepared' && can('order.unprepare') && <button className="button secondary" disabled={disabled} onClick={() => onOpen('unprepare', o.id)}>Annulla pronto</button>}
        {isOpen && !nothingToPrepare && onPickSheet && <button className="button secondary" onClick={() => onPickSheet(o.id)}><Printer size={16}/>Foglio di preparazione</button>}
        {isOpen && onPallets && can('order.pallets') && <button className="button secondary" disabled={disabled} onClick={() => onPallets(o.id)}><Layers3 size={16}/>Pedane</button>}
        {isOpen && !nothingToPrepare && onSign && <button className="button secondary" onClick={() => onSign(o.id)}><StickyNote size={16}/>Stampa cartello ordine</button>}
        {anyShipped && can('order.document') && <button className="button secondary" disabled={disabled} onClick={() => onOpen('document', o.id)}><FileText size={16}/>Collega documento</button>}
        {o.status === 'prepared' && ts !== 'emesso' && shipments.length > 0 && can('order.dispatch') && <button className="button secondary" disabled={disabled} onClick={() => onOpen('dispatch', o.id, 'correzione')}><Truck size={16}/>Correggi un’uscita</button>}
        {isOpen && can('order.cancel') && <button className="button ghost" disabled={disabled} onClick={() => onOpen('cancel', o.id)}>{o.status === 'prepared' ? 'Annulla tutto' : anyShipped ? 'Annulla il residuo' : 'Annulla l’ordine'}</button>}
        {more.length > 0 && <details className="row-menu oc-more"><summary className="button ghost" aria-label={`Altre operazioni sull’ordine di ${o.customer}`}><MoreHorizontal size={16}/>Altro</summary><div>{more.map(([kind, label, id]) => <button key={kind} type="button" disabled={disabled} onClick={e => { (e.currentTarget.closest('details') as HTMLDetailsElement).open = false; onOpen(kind, id); }}>{label}</button>)}</div></details>}
      </div>
    </footer>
  </article>;
}

export default function OrdersPanel(props: Common & { orders: Order[]; lots: (id: string) => Lot | undefined; filter: OrderFilter; onFilter: (f: OrderFilter) => void; search: string; onSearch: (q: string) => void; onNew?: () => void; archived?: ReactNode; onPrintDue?: () => void; printDueDisabled?: boolean; onPrintLoads?: () => void; onPrintPlacards?: () => void }) {
  const { orders, filter, onFilter, search, onSearch, onNew, archived, today, onPrintDue, printDueDisabled, onPrintLoads, onPrintPlacards, onTs } = props;
  const words = search.trim().toLowerCase();
  const visible = orders.filter(o => !words || `${orderSearchText(o)} ${o.id.slice(0, 8)} ${o.documents.map(d => d.reference).join(' ')}`.toLowerCase().includes(words));
  const count = (f: OrderFilter) => visible.filter(o => match(o, f)).length;
  const late = visible.filter(o => active(o) && o.date !== undefined && o.date < today).length;
  const failedCount = visible.filter(o => !active(o) && o.documents.some(d => d.failed)).length;
  // Passo 2 (B11): «In attesa di produzione» è una fase a sé, tolta da «Da preparare» e «Consegne parziali».
  // Giro 4 (punto 11): una consegna non riuscita non è «completata»: fuori da Completati, si trova con «Mostra tutti».
  const failedOut = (o: Order) => o.documents.some(d => d.failed);
  function match(o: Order, f: OrderFilter) { return f === 'all' || (f === 'open' ? active(o) : f === 'closed' ? !active(o) && !failedOut(o) : f === 'waiting' ? orderWaitsProduction(o) : o.status === f && !orderWaitsProduction(o)); }
  // Aperti: prima con la data consigliata, per data; senza data in fondo. Completati: il chiuso più di recente prima.
  const byDate = compareOrders(orders);
  const byClosing = compareClosed(orders);
  const card = (o: Order) => <OrderCard key={o.id} order={o} {...props}/>;
  const stages: [OrderFilter, string, string, typeof Truck][] = [
    ['reserved', 'Da preparare', 'merce prenotata, da preparare', ClipboardList],
    ['prepared', 'Pronti alla partenza', 'aspettano il DDT', PackageCheck],
    ['partial', 'Consegne parziali', 'residuo: foglio e pronto per l’uscita successiva', Truck],
    ['waiting', 'In attesa di produzione', 'la merce da produrre arriva da sola', Factory],
    ['closed', 'Completati', failedCount ? `consegnati o annullati · ${failedCount} non ${failedCount === 1 ? 'riuscito' : 'riusciti'} in «Mostra tutti»` : 'consegnati o annullati', CircleCheck],
  ];
  const sections: [string, Order[]][] = filter === 'open'
    ? stages.slice(0, 4).map(([f, label]) => [label, visible.filter(o => match(o, f)).sort(byDate)] as [string, Order[]]).filter(([, list]) => list.length)
    : [['', visible.filter(o => match(o, filter)).sort(filter === 'closed' ? byClosing : byDate)]];
  return <div className="orders">
    <div className="orders-stages" role="group" aria-label="Fasi degli ordini">
      <button className={'stage ' + (filter === 'open' ? 'active' : '')} aria-pressed={filter === 'open'} onClick={() => onFilter('open')}><span className="stage-count">{n(count('open'))}</span><span className="stage-name">Da completare</span><small>{late ? `${late} oltre la data consigliata` : 'tutti gli ordini aperti'}</small></button>
      {stages.map(([f, label, hint, Icon], i) => <button key={f} className={'stage ' + (filter === f ? 'active' : '')} aria-pressed={filter === f} onClick={() => onFilter(f)}><span className="stage-count"><Icon size={16} aria-hidden="true"/>{n(count(f))}</span><span className="stage-name">{i < 3 ? `${i + 1}. ` : ''}{label}</span><small>{hint}</small></button>)}
    </div>
    <div className="toolbar"><label className="search-field"><Search size={17}/><input aria-label="Cerca ordine" placeholder="Cerca cliente, destinazione, DDT o fattura…" value={search} onChange={e => onSearch(e.target.value)}/></label>{filter !== 'all' && <button className="button ghost small" onClick={() => onFilter('all')}>Mostra tutti</button>}{onTs && <button className="button secondary small" onClick={() => onTs()}><FileText size={15}/>TeamSystem</button>}{onPrintDue && <button className="button secondary small" disabled={printDueDisabled} onClick={onPrintDue}><Printer size={15}/>Stampa fogli di oggi, domani e senza data</button>}{onPrintLoads && <button className="button secondary small" disabled={printDueDisabled} onClick={onPrintLoads}><Truck size={15}/>Stampa il carico di oggi</button>}{onPrintPlacards && <button className="button secondary small" disabled={printDueDisabled} onClick={onPrintPlacards}><Layers3 size={15}/>Stampa i cartelli delle pedane di oggi</button>}</div>
    {sections.some(([, list]) => list.length) ? sections.map(([label, list]) => <section key={label || 'list'} className="orders-section" aria-label={label || 'Ordini'}>
      {label && <h2 className="orders-section-head">{label} <span>{n(list.length)}</span></h2>}
      <div className="order-list">{list.map(card)}</div>
    </section>) : <section className="panel"><div className="empty-state"><div className="empty-icon"><Truck size={27}/></div><h3>{orders.length ? 'Nessun ordine in questa fase' : onNew ? 'Registra il primo ordine' : 'Nessun ordine da preparare'}</h3><p>{orders.length ? (words ? 'Nessun ordine corrisponde alla ricerca.' : 'Scegli un’altra fase qui sopra.') : onNew ? 'Prenota la merce per un cliente, preparala e registra la partenza con il DDT. Puoi gestire anche consegne parziali.' : 'Gli ordini inseriti dall’amministrazione compariranno qui, pronti da preparare e far partire.'}</p>{!orders.length && onNew && <button className="button primary" disabled={props.disabled} onClick={onNew}><Plus size={17}/>Nuovo ordine</button>}</div></section>}
    {archived}
    <div className="notice blue" style={{ marginTop: 16 }}><FileText size={20}/><div><b>Come funziona</b><p>1. La prenotazione tiene da parte la merce: il magazzino non cambia. 2. «Segna pronto» quando è preparata. 3. La partenza con il documento (FT o DDT) scarica il magazzino. 4. Collegare la fattura non scarica di nuovo. Ogni uscita ha il suo foglio e il suo pronto; se il cliente non vuole il resto, prima la partenza e poi «Annulla il residuo». La parte che manca resta «da produrre»: la merce valida che entra va agli ordini da sola, mai a quelli pronti.</p></div></div>
  </div>;
}

