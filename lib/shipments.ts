/**
 * Uscite di un ordine viste una volta sola (carichi, dal 11/12/2026): una correzione con lo stesso riferimento è la
 * stessa uscita, quindi una voce con le quantità sommate per lotto; documento e carico (pedane, EPAL, mezzo,
 * temperature) sono quelli della prima registrazione. I documenti senza quantità («Collega documento») non sono uscite.
 * Calcolo puro: niente orologio, niente stato modificato.
 */
import { docSeriesKey, orderShipments, todayRome, type DispatchLoad, type DocInfo, type DocSwap, type Order, type OrderDocument, type State } from './domain.ts';

export type ShipmentView = {
  n: number; reference: string; at: string;
  quantities: { lotId: string; quantity: number }[];
  doc?: DocInfo; load?: DispatchLoad;
  /** Registrazioni di correzione dopo la prima. */
  corrections: number;
  swaps: DocSwap[];
  note?: string;
};

export function shipmentViews(order: Pick<Order, 'documents'>): ShipmentView[] {
  // orderShipments tiene solo i documenti con quantità, nello stesso ordine: l'i-esima uscita è l'i-esimo documento.
  const docs = order.documents.filter(d => d.quantities?.length);
  const shipments = orderShipments(order);
  const byN = new Map<number, ShipmentView & { sums: Map<string, number>; notes: string[] }>();
  shipments.forEach((sh, i) => {
    const d = docs[i];
    let view = byN.get(sh.n);
    if (!view) {
      view = { n: sh.n, reference: sh.reference, at: sh.at, quantities: [], ...(d.doc ? { doc: d.doc } : {}), ...(d.load ? { load: d.load } : {}), corrections: 0, swaps: [], sums: new Map(), notes: [] };
      byN.set(sh.n, view);
    } else view.corrections++;
    for (const q of sh.quantities) view.sums.set(q.lotId, (view.sums.get(q.lotId) ?? 0) + q.quantity);
    if (d.swaps?.length) view.swaps.push(...d.swaps);
    if (sh.note && !view.notes.includes(sh.note)) view.notes.push(sh.note);
  });
  return [...byN.values()].sort((a, b) => a.n - b.n).map(({ sums, notes, ...view }) => ({
    ...view,
    quantities: [...sums].map(([lotId, quantity]) => ({ lotId, quantity })),
    ...(notes.length ? { note: notes.join(' · ') } : {}),
  }));
}

/** Fermata dell'ultima partenza (stato operativo) del cliente: «il giro si ricorda». */
export function lastStopOf(state: Pick<State, 'orders'>, customerId: string): number | undefined {
  let best: { at: string; stop: number } | undefined;
  for (const order of state.orders) {
    if (order.customerId !== customerId) continue;
    for (const d of order.documents) {
      const stop = d.load?.stop;
      if (typeof stop === 'number' && (!best || d.at > best.at)) best = { at: d.at, stop };
    }
  }
  return best?.stop;
}

/**
 * Consegna non riuscita (giro 2, punto 2): failed sta sulla prima registrazione dell'uscita; con order vale anche per le
 * correzioni della stessa uscita (stesso riferimento). Una consegna non riuscita non è mai una consegna fatta.
 */
export function isFailed(doc: Pick<OrderDocument, 'failed' | 'reference' | 'quantities'>, order?: Pick<Order, 'documents'>): boolean {
  if (doc.failed) return true;
  return Boolean(order?.documents.some(d => d.reference === doc.reference && d.quantities?.length && d.failed));
}
/** L'ordine ha almeno un'uscita la cui consegna non è riuscita (scheda: «Consegna non riuscita» in rosso). */
export function orderFailed(order: Pick<Order, 'documents'>): boolean { return order.documents.some(d => d.quantities?.length && d.failed); }
/** Uscite registrate la cui consegna non è ancora segnata come non riuscita (menu «Consegna non riuscita»). */
export function exitsNotFailed(order: Pick<Order, 'documents'>): number[] {
  return shipmentViews(order).filter(x => !order.documents.some(d => d.reference === x.reference && d.quantities?.length && d.failed)).map(x => x.n);
}

/** Una registrazione con quantità, con il giorno della partenza e il carico della prima registrazione dello stesso documento. failed: consegna non riuscita. */
export type DepartedDoc = { doc: OrderDocument; day: string; load?: DispatchLoad; correction: boolean; failed: boolean };

/**
 * Giorno di una partenza registrata (giro 1, punto 7, stessa regola per Calendario e Carichi): load.day, poi la data del
 * documento, poi il giorno della registrazione a Roma. Le correzioni (stesso riferimento) stanno nel giorno della prima.
 */
export function shipmentDay(d: Pick<OrderDocument, 'load' | 'doc' | 'at'>): string { return d.load?.day ?? d.doc?.date ?? todayRome(d.at); }

/**
 * Registrazioni con quantità dell'ordine: giorno (shipmentDay della prima registrazione), carico (pedane, mezzo, fermata)
 * della prima registrazione dello stesso riferimento; per un documento condiviso (doc.shared) quello dell'ordine che l'ha
 * registrato per primo, cercato nello stato. Le correzioni hanno correction = true e non ripetono le pedane.
 */
export function departedDocs(state: Pick<State, 'orders'>, order: Pick<Order, 'documents'>): DepartedDoc[] {
  const first = new Map<string, OrderDocument>(); const out: DepartedDoc[] = [];
  for (const d of order.documents) {
    if (!d.quantities?.length) continue;
    const head = first.get(d.reference);
    if (!head) first.set(d.reference, d);
    let load = (head ?? d).load;
    if (!load && d.doc?.shared && d.doc.number) {
      const key = docSeriesKey(d.doc.kind, d.doc.date);
      for (const o of state.orders) { const x = o.documents.find(y => y.load && y.doc && y.doc.number === d.doc!.number && docSeriesKey(y.doc.kind, y.doc.date) === key); if (x) { load = x.load; break; } }
    }
    out.push({ doc: d, day: shipmentDay(head ?? d), ...(load ? { load } : {}), correction: Boolean(head), failed: isFailed(head ?? d) || isFailed(d) });
  }
  return out;
}
