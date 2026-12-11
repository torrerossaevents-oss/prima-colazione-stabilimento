/**
 * Uscite di un ordine viste una volta sola (carichi, dal 11/12/2026): una correzione con lo stesso riferimento è la
 * stessa uscita, quindi una voce con le quantità sommate per lotto; documento e carico (pedane, EPAL, mezzo,
 * temperature) sono quelli della prima registrazione. I documenti senza quantità («Collega documento») non sono uscite.
 * Calcolo puro: niente orologio, niente stato modificato.
 */
import { orderShipments, type DispatchLoad, type DocInfo, type DocSwap, type Order, type State } from './domain.ts';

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
