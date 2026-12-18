"use client";
/**
 * Ordini: le fasi in alto (Da preparare → Carico confermato → Consegne parziali → Completati),
 * ogni ordine con i passaggi, le righe (richiesto / partito / da consegnare) e il prossimo passo
 * con il pulsante giusto. Le regole restano quelle del dominio: prenotare non scarica, la partenza
 * con DDT scarica, collegare la fattura non scarica di nuovo. Passo 2: la parte «da produrre» (senza lotto), la fase
 * «In attesa di produzione», la scelta «Aspetta tutto» e il registro delle assegnazioni e dei rilasci.
 */
import type { ReactNode } from 'react';
import { Ban, CalendarDays, ChevronRight, CornerDownRight, Layers3, Check, CircleCheck, ClipboardList, Factory, FileText, MapPin, MoreHorizontal, PackageCheck, Plus, Printer, Search, TriangleAlert, Truck } from 'lucide-react';
import { addDays, docReference, nextShipmentNumber, openOrderLines, ORDER_LOG_CAUSES, orderChoicePending, orderDeliveryText, orderSearchText, orderShipments, orderToProduceTotal, orderWaitsProduction, preparedOffPallet, toProduceShown, preparedReasonText, customerRefText, sheetConfirmed, LOAD_PALLET_KIND_NAMES, type Action, type Lot, type Order, type Product } from '../lib/domain';
import { compareClosed, compareOrders } from '../lib/order-head';
import { palletsFixExits, type ExitLoad, type FixKind } from '../lib/dispatch-input';
import { exitsNotFailed, orderFailed, shipmentViews } from '../lib/shipments';
import { tsState } from '../lib/ts-flow';
import { FLOW_STEPS, type FlowStep, type OrderFlow } from '../lib/order-flow';
import type { Dove, Mancanza } from '../lib/ts-mancanze';
import { notLeftExits } from '../lib/not-left-view';
import { openNotLeft } from './order-not-left';
import { AMOUNT_NOTE, orderAmountView } from '../lib/order-amount-view';

export type OrderFilter = 'open' | 'reserved' | 'prepared' | 'partial' | 'waiting' | 'closed' | 'all';
/**
 * onPrepare apre la finestra «Conferma il carico – Uscita n»; onPickSheet / onSign: stampa del foglio di preparazione e del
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
  onTs?: (orderIds?: string[]) => void;
  /** Percorso in 6 passi con il prossimo passo (lib/order-flow.ts, calcolato da tsState): striscia e pulsante principale. */
  flowOf: (order: Order) => OrderFlow;
  /** Cosa manca per compilare bene il documento in TeamSystem (lib/ts-mancanze.ts): etichetta, non blocca niente. */
  mancanze?: (order: Order) => Mancanza[];
  /** Porta dove si sistema la mancanza, con il cursore sul campo; canFix dice se chi guarda può andarci. */
  onFix?: (dove: Dove) => void;
  canFix?: (dove: Dove) => boolean;
  /** Riporti (PR F, F16): mostra da dove viene la merce riportata e cosa è stato messo da parte (solo amministrazione). */
  carryInfo?: boolean };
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
/** F5b: «Pedane confermate v2: 2 pedane · P1 mista, P2 resto», con «proposte in automatico» o «da ricontrollare». */
function palletsLine(x: ExitLoad): string {
  const count = x.last.pallets.length;
  const kinds = x.last.pallets.map((p, i) => `P${i + 1} ${LOAD_PALLET_KIND_NAMES[p.k]}`).join(', ');
  const tail = x.mismatch ? ' · non tornano con i lotti: da ricontrollare (Altro › Correggi le pedane)' : x.last.auto ? ' · proposte in automatico: controlla sul foglio' : '';
  return `Pedane confermate v${x.last.v}: ${n(count)} ${count === 1 ? 'pedana' : 'pedane'} · ${kinds}${tail}`;
}
const shortDate = (d: string) => new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'Europe/Rome' }).format(new Date(d + 'T12:00:00Z'));
const active = (o: Order) => o.status === 'reserved' || o.status === 'prepared' || o.status === 'partial';
/** Per chi legge con lo screen reader: lo stato di ogni passo della striscia. */
const STEP_STATE: Record<FlowStep, string> = { done: 'fatto', current: 'adesso', todo: 'da fare', warn: 'da rifare', stopped: 'fermo' };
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

/** F8b: l'uscita con «Parte più tardi» (senza «Non parte più») che non è ancora partita: giorno da oggi in poi. */
function laterPending(o: Order, today: string): NonNullable<Order['documents'][number]['late']> | undefined {
  return o.documents.find(d => d.quantities?.length && d.late && !d.notLeft && d.late.day >= today)?.late;
}

function due(o: Order, today: string): { label: string; tone: string } {
  if (orderFailed(o)) return { label: 'Consegna non riuscita', tone: 'red' };
  // F8b: merce già scaricata ma ancora qui («Parte più tardi»): fino al giorno della partenza non è «Consegnato».
  const late = laterPending(o, today);
  if (late) return { label: `Parte il ${late.day.slice(8, 10)}/${late.day.slice(5, 7)} · ${late.where === 'cella' ? 'in cella' : 'sul camion'}`, tone: 'amber' };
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

/**
 * Striscia dei 6 passi (Teo, 14/12/2026: «tutto collegato e bene dirigibile»): Ordine → Pedane → Pronto → TeamSystem →
 * Numero → Partito. Sotto 600 px diventa «Passo 4 di 6 · TeamSystem» con una barra a 6 tacche (stessi dati).
 */
function FlowStrip({ flow, label }: { flow: OrderFlow; label: string }) {
  const warn = flow.steps.some(s => s === 'warn');
  const now = flow.current >= 0 ? `Passo ${flow.current + 1} di ${FLOW_STEPS.length} · ${FLOW_STEPS[flow.current]}${warn ? ' · pedane da rifare' : ''}` : flow.label;
  return <div className="oc-flow">
    <ol className="oc-steps oc-flow-steps" aria-label={label}>{FLOW_STEPS.map((name, i) => { const s = flow.steps[i]; return <li key={name} className={s} aria-current={s === 'current' ? 'step' : undefined}>
      <span className="oc-step-dot" aria-hidden="true">{s === 'done' ? <Check size={13}/> : s === 'stopped' ? <Ban size={12}/> : s === 'warn' ? <TriangleAlert size={12}/> : i + 1}</span>
      <span>{name}<span className="sr-only">: {STEP_STATE[s]}</span></span></li>; })}</ol>
    <div className="oc-flow-now"><p>{now}</p><span className="oc-flow-bar" aria-hidden="true">{flow.steps.map((s, i) => <span key={i} className={s}/>)}</span></div>
  </div>;
}

/** «Manca qualcosa (n)»: chiuso di base; ogni riga porta con un clic dove si sistema. Non blocca niente. */
function MissingList({ items, onFix, canFix }: { items: Mancanza[]; onFix?: (dove: Dove) => void; canFix?: (dove: Dove) => boolean }) {
  const go = (m: Mancanza) => Boolean(onFix) && (canFix?.(m.dove) ?? true);
  // Collaudo 14/12: «Un clic porta…» solo se almeno una riga porta davvero da qualche parte (il laboratorio legge e basta).
  const some = items.filter(go).length;
  const hint = some === items.length ? 'Non blocca niente. Un clic porta dove si sistema.' : some ? 'Non blocca niente. Le righe con la freccia portano dove si sistema.' : 'Non blocca niente. Lo sistema l’amministrazione.';
  return <details className="oc-missing">
    <summary><span className="chip amber">Manca qualcosa ({items.length})</span><span className="oc-missing-hint">{hint}</span></summary>
    <ul>{items.map(m => <li key={m.key}>{go(m)
      ? <button type="button" className="oc-missing-fix" onClick={() => onFix?.(m.dove)}><span>{m.testo}</span><ChevronRight size={16} aria-hidden="true"/></button>
      : <span className="oc-missing-text">{m.testo}</span>}</li>)}</ul>
  </details>;
}

export function OrderCard({ order: o, lots, today, product, can, disabled, onPrepare, onOpen, onPickSheet, onSign, printed, superseded, onWaitAll, onPallets, palletsInfo, onTs, flowOf, mancanze, onFix, canFix, carryInfo }: Common & { order: Order; lots: (id: string) => Lot | undefined }) {
  const d = due(o, today); const flow = flowOf(o); const ts = tsState(o); const chip = tsChip(o);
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
  // F8b: «Merce non partita» sulla prima registrazione dell'uscita.
  const notLeftLine = (reference: string) => { const d = o.documents.find(x => x.reference === reference && x.quantities?.length); if (d?.notLeft) return `Merce non partita, non parte più: tornata nel suo lotto, bloccata (${d.notLeft.reason})`; if (d?.late) return `Merce non partita: parte il ${d.late.day.split('-').reverse().join('/')}, ${d.late.where === 'cella' ? 'in cella' : 'sul camion'} (${d.late.reason})`; return ''; };
  // Partito contro pronto di ogni partenza: «Partiti 15 su 18 pronti» quando è partito meno del pronto.
  const sentOf = (sh: (typeof shipments)[number]) => sh.quantities.reduce((t, q) => t + q.quantity, 0);
  const readyOf = (sh: (typeof shipments)[number]) => (sh.prepared?.lines ?? []).reduce((t, l) => t + l.quantity, 0);
  const sheet = printed?.(o.id);
  const pallets = isOpen ? palletsInfo?.(o) : undefined;
  const nothingToPrepare = !openOrderLines(o).length;
  // Importo indicativo (pezzo G3): solo per chi può cambiare i prezzi, cioè l'amministrazione. Il laboratorio non riceve
  // i prezzi dal server; il controllo del profilo vale anche quando i prezzi ci sono (modalità prova, pagina vecchia).
  const amount = can('order.price') && o.status !== 'cancelled' ? orderAmountView(o, id => lots(id)?.productId) : null;
  const missingPrice = amount?.missing.map(id => product(id)?.code ?? 'articolo').join(', ') ?? '';
  // «Prezzo mancante» è una mancanza solo per l'amministrazione: il laboratorio non la vede e non la sistemerebbe.
  const missing = isOpen ? (mancanze?.(o) ?? []).filter(m => can('order.price') || !m.key.startsWith('prezzo:')) : [];
  // Un solo pulsante principale per scheda (Teo, 14/12/2026): azione ed etichetta da orderFlow, gli altri sono secondari.
  const primaryButton: ReactNode = (() => {
    const button = (icon: ReactNode, run: () => void) => <button className="button primary" disabled={disabled} onClick={run}>{icon}{flow.label}</button>;
    switch (flow.primary) {
      case 'prepare': return can('order.prepare') && !nothingToPrepare ? button(<Check size={16}/>, () => onPrepare(o.id)) : undefined;
      case 'pallets': return onPallets && can('order.pallets') ? button(<Layers3 size={16}/>, () => onPallets(o.id)) : undefined;
      case 'ts': return onTs ? button(<FileText size={16}/>, () => onTs([o.id])) : undefined;
      // Numero scritto a mano: stessa finestra «Documento emesso in TeamSystem» di «Altro» (tipo proposto: FA per chi ritira, DDT per la consegna).
      case 'tsNumber': return can('ts.issue') ? button(<FileText size={16}/>, () => onOpen('tsissue', o.id)) : undefined;
      // Carichi 7/9: la partenza solo con il documento emesso in TeamSystem (le correzioni di un'uscita restano possibili).
      case 'dispatch': return can('order.dispatch') ? button(<Truck size={16}/>, () => onOpen('dispatch', o.id)) : undefined;
      default: return undefined;
    }
  })();
  // «Aspetta tutto» con una parte già pronta da preparare: si può segnare pronto lo stesso (pulsante secondario).
  const prepareAnyway = waiting && o.waitAll && !nothingToPrepare && can('order.prepare') ? <button className="button secondary" disabled={disabled} onClick={() => onPrepare(o.id)}><Check size={16}/>Conferma il carico</button> : undefined;
  const invoiced = o.documents.some(doc => !doc.quantities?.length);
  const next: string = (() => {
    if (waiting) return `In attesa di produzione: la merce valida che entra (lavorazione chiusa, entrata, inventario, sblocco) va a questo ordine da sola, prima agli ordini con la data consigliata più vicina.${o.waitAll ? ' Il cliente aspetta tutto: il foglio si stampa quando c’è tutto.' : ''}`;
    if (flow.primary === 'pallets') return 'Le pedane scelte non valgono più: rifalle, poi segna pronto. La giacenza fisica non cambia.';
    if (o.status === 'reserved') return 'Prepara la merce del foglio e segna pronto con le quantità vere. La giacenza fisica non cambia.';
    if (o.status === 'prepared') {
      const held = toProduce ? ' Ordine pronto: finché non parte, la merce che arriva non va a questo ordine. Dopo la partenza il residuo prende la merce libera.' : '';
      // F8b: con il carico confermato il numero scarica da solo; se l'ordine è ancora qui, lo scarico si è fermato.
      // Solo con lo scarico automatico acceso (orderFlow dà «stopped»): spento, il testo è quello della partenza a mano.
      if (ts === 'emesso' && flow.stopped) return `Numero salvato, ma lo scarico automatico non è partito: il motivo è nello storico («Scarico non fatto per…»). Sistemalo, poi registra la partenza a mano.${held}`;
      if (ts === 'emesso') return `Quando la merce è uscita davvero, registra la partenza: il documento è già scritto, scarica il magazzino.${held}`;
      // Chi non è dell'amministrazione non ha il pulsante: il testo dice chi fa cosa, senza ordini che non può eseguire.
      if (!primaryButton) return `${ts === 'da-rifare' ? 'Il pronto è cambiato dopo il documento: l’amministrazione lo corregge in TeamSystem e lo conferma.' : 'In attesa del documento di TeamSystem: l’amministrazione lo emette e ne registra numero e data.'} Poi si registra la partenza.${held}`;
      if (flow.primary === 'tsNumber') return `${ts === 'da-rifare' ? 'Il pronto è cambiato dopo il documento: correggilo in TeamSystem e conferma qui tipo, numero e data.' : 'Il documento è in TeamSystem: salva qui tipo, numero e data che ti dà TeamSystem.'} Poi si registra la partenza.${held}`;
      return `${ts === 'da-rifare' ? 'Il pronto è cambiato dopo il passaggio a TeamSystem: apri la scheda e ricopia i dati.' : 'In attesa del documento di TeamSystem: apri la scheda, copia i dati nel DDT o nella fattura accompagnatoria, poi salva qui il numero.'} Solo dopo la merce parte.${held}`;
    }
    if (o.status === 'partial') return `Partiti ${n(shipped)} su ${n(requested)}. Stampa il foglio del residuo (USCITA ${exitN}), poi segna pronto.`;
    if (o.status === 'dispatched' && orderFailed(o)) return 'Consegna non riuscita: la merce è tornata in quarantena, bloccata. L’amministrazione fa la nota di credito o annulla il documento in TeamSystem.';
    { const late = laterPending(o, today); if (late) return `Merce non partita: parte il ${late.day.split('-').reverse().join('/')} e intanto resta ${late.where === 'cella' ? 'in cella (cartello VENDUTA sulla pedana)' : 'sul camion'}. Prima di farla ripartire controlla la temperatura. Se non parte più: Altro › Merce non partita.`; }
    if (o.status === 'dispatched') return invoiced ? 'Ordine completato e documentato.' : 'Ordine consegnato. Se vuoi, collega la fattura: non scarica di nuovo la merce.';
    if (o.documents.some(d => d.quantities?.length && d.notLeft)) return 'Merce non partita, non parte più: è tornata nel suo lotto, bloccata finché non controlli la catena del freddo. In TeamSystem annulla o correggi il documento (voce in «Da correggere»).';
    return anyShipped ? 'Residuo annullato: le quantità partite restano nello storico.' : 'Ordine annullato: la merce prenotata è tornata disponibile.';
  })();
  // Carichi 7/9: «Altro» della scheda, solo le voci permesse a chi guarda.
  const more: [FixKind | 'sign' | 'unprepare' | 'confirmfix' | 'cancel' | 'notleft', string, string][] = [];
  // Direttore artistico 14/12: in fila solo il pulsante principale e i secondari di tutti i giorni (foglio, pedane).
  // Le azioni che tornano indietro o che si usano poco stanno in «Altro», lontane dal pulsante principale.
  if (isOpen && !nothingToPrepare && onSign) more.push(['sign', 'Stampa cartello ordine', o.id]);
  // Con «Salva il numero» come pulsante principale la stessa voce in «Altro» sarebbe un doppione.
  if (o.status === 'prepared' && can('ts.issue') && flow.primary !== 'tsNumber') more.push(['tsissue', 'Documento emesso in TeamSystem', o.id]);
  // F5b e revisione 17/12 (difetto 3): dopo la conferma del foglio il lotto si cambia con «Correggi la conferma», tranne le righe segnate «ha preso un altro lotto» (altLot): il dominio accetta solo quelle.
  if (o.status === 'prepared' && (!sheetConfirmed(o.prepared) || (o.prepared?.lines ?? []).some(l => l.altLot === true && l.quantity > 0)) && can('order.swapLot')) more.push(['swaplot', 'Lotto preso diverso', o.id]);
  if (shipments.length && can('order.docFix')) more.push(['docfix', 'Correggi documento', o.id]);
  if (shipments.length && can('order.fixShippedLot')) more.push(['fixlot', 'Lotto partito diverso', o.id]);
  // F5b: «Correggi le pedane» (order.palletsFix, solo amministrazione) sulle uscite e sul pronto con le pedane confermate.
  const fixable = palletsFixExits(o);
  if (fixable.length && can('order.palletsFix')) more.push(['palletsfix', 'Correggi le pedane', o.id]);
  // Giro 2 (punti 7 e 17): niente «Consegna non riuscita» su un ritiro o quando tutte le uscite sono già segnate.
  if (o.delivery !== 'ritira' && exitsNotFailed(o).length && can('order.failedDelivery')) more.push(['failed', 'Consegna non riuscita', o.id]);
  // F8b: «Merce non partita» (order.notLeft, solo amministrazione), anche per chi ritira, sulle uscite già scaricate.
  if (shipments.length && can('order.notLeft') && notLeftExits(o).length) more.push(['notleft', 'Merce non partita', o.id]);
  if (o.status !== 'cancelled' && can('order.customerRef')) more.push(['custref', 'Rif. ordine cliente', o.id]);
  if (o.customerId && can('epal.return')) more.push(['epalrese', 'EPAL rese', o.customerId]);
  if (o.customerId && can('epal.adjust')) more.push(['epaladjust', 'Rettifica EPAL', o.customerId]);
  // Conferma del carico (F3): «Correggi la conferma» annulla il pronto e riapre la conferma con le righe di prima.
  if (o.status === 'prepared' && can('order.unprepare') && can('order.prepare')) more.push(['confirmfix', 'Correggi la conferma', o.id]);
  if (o.status === 'prepared' && can('order.unprepare')) more.push(['unprepare', 'Annulla pronto', o.id]);
  if (isOpen && can('order.cancel')) more.push(['cancel', o.status === 'prepared' ? 'Annulla tutto' : anyShipped ? 'Annulla il residuo' : 'Annulla l’ordine', o.id]);
  return <article className={'oc state-' + o.status} aria-label={`Ordine ${o.customer}`}>
    <header className="oc-head">
      <div className="oc-title"><h3>{o.customerCode ? `${o.customerCode} · ` : ''}{o.customer}</h3>{!o.customerId && o.delivery && <p className="oc-free">Cliente non in anagrafica</p>}<p className="oc-delivery"><MapPin size={14} aria-hidden="true"/>{orderDeliveryText(o)}<span className="oc-id">Ordine {o.id.slice(0, 8).toUpperCase()}</span></p></div>
      <div className="oc-when"><span className={'chip ' + d.tone}>{d.label}</span><small><CalendarDays size={13} aria-hidden="true"/>{o.date ? `Data consigliata ${shortDate(o.date)}` : 'Senza data'}</small></div>
    </header>
    {exitN > 1 && isOpen && <p className="oc-exit">Uscita {exitN}</p>}
    {(chip || o.customerRef) && <p className="oc-ts">{chip && <span className={'chip ' + chip.tone}>{chip.text}</span>}{o.customerRef && <span>Rif. vs. ordine {customerRefText(o.customerRef)}</span>}</p>}
    <FlowStrip flow={flow} label={exitN > 1 && isOpen ? `Passaggi dell’uscita ${exitN}` : 'Passaggi dell’ordine'}/>
    {missing.length > 0 && <MissingList items={missing} onFix={onFix} canFix={canFix}/>}
    <div className="table-scroll"><table className="data-table oc-lines">
      <thead><tr><th>Articolo</th><th>Lotto</th><th className="num">Richiesto</th><th className="num">Partito</th><th className="num">Da consegnare</th></tr></thead>
      <tbody>{o.lines.map(l => { const lot = lots(l.lotId); const p = product(lot?.productId ?? ''); const rest = isOpen ? l.quantity - l.shipped : 0; return <tr key={l.lotId}>
        <td>{p ? <>{p.name}<span className="cell-sub">{p.code}</span></> : 'Articolo non disponibile'}</td>
        <td className="nowrap" data-label="Lotto">{lot?.code ?? '—'}<span className="cell-sub">{lot?.expiry ? 'scad. ' + lot.expiry.split('-').reverse().join('/') : lot ? 'senza scadenza' : ''}</span></td>
        <td className="num nowrap" data-label="Richiesto">{n(l.quantity)} {p?.unit}</td>
        <td className="num nowrap" data-label="Partito">{l.shipped ? `${n(l.shipped)} ${p?.unit ?? ''}` : '—'}</td>
        <td className="num nowrap" data-label="Da consegnare">{rest > 0 ? <span className="oc-rest">{n(rest)} {p?.unit}</span> : isOpen ? <CircleCheck size={16} aria-label="completo"/> : '—'}</td>
      </tr>; })}
      {(o.toProduce ?? []).map(x => { const p = product(x.productId); const s = toProduceShown(o, x, p); return <tr key={'tp' + x.productId} className="oc-produce">
        <td>{p ? <>{p.name}<span className="cell-sub">{s.code}</span></> : 'Articolo non disponibile'}</td>
        <td className="nowrap" data-label="Lotto">da produrre<span className="cell-sub">senza lotto, non prenotato</span></td>
        <td className="num nowrap" data-label="Richiesto">{n(x.quantity)} {s.unit}</td>
        <td className="num nowrap" data-label="Partito">—</td>
        <td className="num nowrap" data-label="Da consegnare">{isOpen ? <span className="oc-rest">{n(x.quantity)} {s.unit}</span> : '—'}</td>
      </tr>; })}</tbody>
    </table></div>
    <p className="oc-counts">Richiesti {n(requested)} · partiti {n(shipped)} · pronti {n(ready)} · da preparare {n(isOpen ? residual - ready : 0)}{isOpen && toProduce ? ` · da produrre ${n(toProduce)}` : ''}{o.status === 'cancelled' && residual + toProduce ? ` · annullati ${n(residual + toProduce)}${toProduce ? ` (di cui ${n(toProduce)} da produrre)` : ''}` : ''}{o.cancelNote ? ` (${o.cancelNote})` : ''}</p>
    {amount && <p className="oc-counts oc-amount">Importo indicativo <span className="nowrap">{amount.euro}</span>{missingPrice ? ` senza ${missingPrice} (prezzo mancante)` : ''} · {AMOUNT_NOTE}</p>}
    {carryInfo && (o.carried?.length || o.carriedOut?.length) ? <ul className="oc-carry" aria-label="Riporti di quest’ordine">
      {(o.carried ?? []).map(c => { const p = product(c.productId); return <li key={'in' + c.carryId}><CornerDownRight size={14} aria-hidden="true"/><span>Di cui {n(c.quantity)} {p?.unit ?? ''} di {p?.code ?? 'articolo'} riportati dall’ordine {c.fromCustomerOrderNo ? `n. ${c.fromCustomerOrderNo} ` : ''}del {c.fromDate.split('-').slice(1).reverse().join('/')}{c.times > 1 ? ` (riportati ${n(c.times)} volte)` : ''}. Solo interno, non va sul documento.</span></li>; })}
      {(o.carriedOut ?? []).map(c => { const p = product(c.productId); return <li key={'out' + c.carryId}><CornerDownRight size={14} aria-hidden="true"/><span>Messi da parte per il prossimo ordine del cliente: {n(c.quantity)} {p?.unit ?? ''} di {p?.code ?? 'articolo'}. Non sono di quest’ordine e non vanno sul suo documento.</span></li>; })}
    </ul> : null}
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
      {(() => { const pl = fixable.find(x => !x.departed); return pl ? <p className={pl.mismatch ? 'oc-reduced' : 'oc-load'}>{palletsLine(pl)}</p> : null; })()}
    </div>}
    {shipments.length > 0 && <ul className="oc-docs">{shipments.map((sh, i) => { const totals = new Map<string, number>(); for (const q of sh.quantities) totals.set(unitOf(q.lotId), (totals.get(unitOf(q.lotId)) ?? 0) + q.quantity); return <li key={'s' + i} className="oc-ship"><FileText size={14} aria-hidden="true"/><span>Uscita {sh.n}{sh.correction ? ' · correzione' : ''} · {dayText(sh.at)}{shipTime(sh) ? ` · partito alle ${shipTime(sh)}` : ''} · {sh.reference} · {[...totals].map(([u, q]) => `${n(q)} ${u}`.trim()).join(' + ')}{!sh.correction && failedRef(sh.reference) ? <span className="oc-reduced oc-failed">Consegna non riuscita: merce rientrata in quarantena, bloccata</span> : null}{!sh.correction && notLeftLine(sh.reference) ? <span className="oc-reduced oc-not-left">{notLeftLine(sh.reference)}</span> : null}
      {sh.prepared?.lines.filter(l => l.quantity < l.open && l.reason !== 'correzione').map(l => <span key={l.lotId} className="oc-reduced">{lotLabel(l.lotId)}: {l.reason === 'mancano' ? `mancavano ${n(l.open - l.quantity)}` : `${preparedReasonText(l)} (${n(l.open - l.quantity)})`}</span>)}
      {sh.prepared && sentOf(sh) < readyOf(sh) ? <span className="oc-reduced">Partiti {n(sentOf(sh))} su {n(readyOf(sh))} pronti</span> : null}
      {sh.note && !sh.autoNote ? <span className="oc-reduced">Motivo: {sh.note}</span> : null}
      {!sh.correction && (() => { const v = views.find(x => x.n === sh.n); const pl = fixable.find(x => x.departed && x.n === sh.n); return <>{v?.load && <span className="oc-load">{loadText(v.load)}</span>}{pl && <span className={pl.mismatch ? 'oc-reduced' : 'oc-load'}>{palletsLine(pl)}</span>}{v?.swaps.map((w, j) => <span key={'w' + j} className="oc-reduced">Lotto corretto: L {lots(w.toLotId)?.code ?? '—'} al posto di L {lots(w.fromLotId)?.code ?? '—'} ({n(w.quantity)} {unitOf(w.toLotId)})</span>)}</>; })()}</span></li>; })}
      {o.documents.filter(doc => !doc.quantities?.length).map((doc, i) => <li key={'d' + i}><FileText size={14} aria-hidden="true"/>Documento collegato: {doc.reference}</li>)}</ul>}
    {!shipments.length && o.documents.length > 0 && <ul className="oc-docs">{o.documents.map((doc, i) => <li key={i}><FileText size={14} aria-hidden="true"/>Documento collegato: {doc.reference}</li>)}</ul>}
    <footer className="oc-foot">
      {isOpen && sheet && sheet.n === exitN && <p className="oc-printed">Foglio USCITA {sheet.n} mandato in stampa il {printedText(sheet.at)}</p>}
      {isOpen && o.status !== 'prepared' && superseded?.(o.id) && <p className="oc-printed oc-superseded">Foglio superato: ristampa. Le righe sono cambiate dopo la stampa (merce assegnata o tornata da produrre).</p>}
      <p className="oc-next"><span className="oc-next-label">Prossimo passo</span>{next}{!primaryButton && isOpen && flow.primary !== 'none' && <span className="oc-wait"> In attesa dell’amministrazione.</span>}</p>
      <div className="oc-actions">
        {primaryButton}
        {prepareAnyway}
        {isOpen && !nothingToPrepare && onPickSheet && <button className="button secondary" onClick={() => onPickSheet(o.id)}><Printer size={16}/>Foglio di preparazione</button>}
        {isOpen && onPallets && can('order.pallets') && flow.primary !== 'pallets' && <button className="button secondary" disabled={disabled} onClick={() => onPallets(o.id)}><Layers3 size={16}/>Pedane</button>}
        {anyShipped && can('order.document') && <button className="button secondary" disabled={disabled} onClick={() => onOpen('document', o.id)}><FileText size={16}/>Collega documento</button>}
        {o.status === 'prepared' && ts !== 'emesso' && shipments.length > 0 && can('order.dispatch') && <button className="button secondary" disabled={disabled} onClick={() => onOpen('dispatch', o.id, 'correzione')}><Truck size={16}/>Correggi un’uscita</button>}
        {more.length > 0 && <details className="row-menu oc-more"><summary className="button ghost" aria-label={`Altre operazioni sull’ordine di ${o.customer}`}><MoreHorizontal size={16}/>Altro</summary><div>{more.map(([kind, label, id]) => <button key={kind} type="button" disabled={disabled && kind !== 'sign'} onClick={e => { (e.currentTarget.closest('details') as HTMLDetailsElement).open = false; if (kind === 'sign') onSign?.(id); else if (kind === 'notleft') openNotLeft(id); else if (kind === 'confirmfix') onOpen('unprepare', id, 'correzione'); else onOpen(kind, id); }}>{label}</button>)}</div></details>}
      </div>
    </footer>
  </article>;
}

export default function OrdersPanel(props: Common & { orders: Order[]; lots: (id: string) => Lot | undefined; filter: OrderFilter; onFilter: (f: OrderFilter) => void; search: string; onSearch: (q: string) => void; onNew?: () => void; archived?: ReactNode; onPrintDue?: () => void; printDueDisabled?: boolean; onPrintLoads?: () => void; onPrintPlacards?: () => void;
  /** Riporti in attesa (PR F, F16): elenco con il contatore, solo per l'amministrazione. */
  carryovers?: ReactNode }) {
  const { orders, filter, onFilter, search, onSearch, onNew, archived, today, onPrintDue, printDueDisabled, onPrintLoads, onPrintPlacards, onTs, carryovers } = props;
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
    ['prepared', 'Carico confermato', 'aspettano il DDT', PackageCheck],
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
    {carryovers}
    <div className="toolbar"><label className="search-field"><Search size={17}/><input aria-label="Cerca ordine" placeholder="Cerca cliente, destinazione, DDT o fattura…" value={search} onChange={e => onSearch(e.target.value)}/></label>{filter !== 'all' && <button className="button ghost small" onClick={() => onFilter('all')}>Mostra tutti</button>}{onTs && <button className="button secondary small" onClick={() => onTs()}><FileText size={15}/>TeamSystem</button>}{onPrintDue && <button className="button secondary small" disabled={printDueDisabled} onClick={onPrintDue}><Printer size={15}/>Stampa fogli di oggi, domani e senza data</button>}{onPrintLoads && <button className="button secondary small" disabled={printDueDisabled} onClick={onPrintLoads}><Truck size={15}/>Stampa il carico di oggi</button>}{onPrintPlacards && <button className="button secondary small" disabled={printDueDisabled} onClick={onPrintPlacards}><Layers3 size={15}/>Stampa i cartelli delle pedane di oggi</button>}</div>
    {sections.some(([, list]) => list.length) ? sections.map(([label, list]) => <section key={label || 'list'} className="orders-section" aria-label={label || 'Ordini'}>
      {label && <h2 className="orders-section-head">{label} <span>{n(list.length)}</span></h2>}
      <div className="order-list">{list.map(card)}</div>
    </section>) : <section className="panel"><div className="empty-state"><div className="empty-icon"><Truck size={27}/></div><h3>{orders.length ? 'Nessun ordine in questa fase' : onNew ? 'Registra il primo ordine' : 'Nessun ordine da preparare'}</h3><p>{orders.length ? (words ? 'Nessun ordine corrisponde alla ricerca.' : 'Scegli un’altra fase qui sopra.') : onNew ? 'Prenota la merce per un cliente, preparala e registra la partenza con il DDT. Puoi gestire anche consegne parziali.' : 'Gli ordini inseriti dall’amministrazione compariranno qui, pronti da preparare e far partire.'}</p>{!orders.length && onNew && <button className="button primary" disabled={props.disabled} onClick={onNew}><Plus size={17}/>Nuovo ordine</button>}</div></section>}
    {archived}
    <div className="notice blue" style={{ marginTop: 16 }}><FileText size={20}/><div><b>Come funziona</b><p>Ogni ordine fa sei passi: ordine, pedane, carico confermato, scheda TeamSystem, numero del documento, partenza. La prenotazione tiene da parte la merce: il magazzino non cambia. Stampa il foglio di preparazione: il magazziniere carica, scrive a penna le differenze e lo firma. Con il foglio firmato premi «Conferma il carico» e scrivi il codice del foglio. Con la scheda si copiano i dati in TeamSystem; salvando il numero del documento (DDT o fattura accompagnatoria) la merce parte e il magazzino scende da solo. Collegare la fattura dopo non scarica di nuovo. Ogni uscita ha il suo foglio e il suo pronto; se il cliente non vuole il resto, prima la partenza e poi «Annulla il residuo». La parte che manca resta «da produrre»: la merce valida che entra va agli ordini da sola, mai a quelli pronti.</p></div></div>
  </div>;
}

