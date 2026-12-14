/**
 * Giacenze «in cella, già venduta, parte il…» (flusso completo, pezzo F8c; progetto v3/v4, R5).
 * Con «Parte più tardi» (order.notLeft later, F7) e la merce in cella il magazzino è già sceso al numero del documento:
 * la giacenza del gestionale resta quella scaricata, ma in cella i cartoni ci sono ancora. Qui si calcolano, senza
 * salvare niente nello stato, le righe da mostrare sotto l'articolo nella pagina delle giacenze.
 * Una riga per lotto di ogni uscita con late.where = 'cella', senza «Non parte più» e senza segni che la merce sia
 * partita (consegna non riuscita o resi con quel documento). Con `today` restano solo le uscite con il giorno da oggi in
 * poi: il giorno dopo la merce si considera partita (come l'avviso ambra di F8a, che vale fino al giorno nuovo).
 * Prove: tests/late-stock.test.ts.
 */
import { orderShipments, type Order, type OrderDocument, type State } from './domain.ts';

export type LateRow = {
  productId: string; lotId: string; quantity: number;
  /** Giorno in cui la merce parte (AAAA-MM-GG). */
  day: string;
  customer: string;
  /** «DDT 812 del 11/12/2026», «fattura accompagnatoria 45 del 11/12/2026» oppure il riferimento libero dell'uscita. */
  reference: string;
  orderId: string; n: number;
};

const dmy = (day: string) => day.split('-').reverse().join('/');
const dm = (day: string) => dmy(day).slice(0, 5);

function exitDocs(order: Order): Map<number, OrderDocument[]> {
  const docs = order.documents.filter(d => d.quantities?.length); const shipments = orderShipments(order);
  const out = new Map<number, OrderDocument[]>();
  docs.forEach((d, i) => { const n = shipments[i].n; out.set(n, [...(out.get(n) ?? []), d]); });
  return out;
}

export function lateInCell(state: Pick<State, 'orders' | 'lots'>, today?: string): LateRow[] {
  const productOfLot = new Map(state.lots.map(l => [l.id, l.productId]));
  const rows: LateRow[] = [];
  for (const order of state.orders) {
    for (const [n, docs] of exitDocs(order)) {
      const first = docs[0]; const late = first.late;
      if (!late || late.where !== 'cella' || first.notLeft || first.failed || first.returned?.some(r => r.quantity > 0)) continue;
      if (today && late.day < today) continue;
      const doc = first.doc;
      const reference = doc?.number ? `${doc.kind === 'DDT' ? 'DDT' : 'fattura accompagnatoria'} ${doc.number} del ${dmy(doc.date)}` : first.reference;
      const sums = new Map<string, number>();
      for (const d of docs) for (const q of d.quantities) sums.set(q.lotId, (sums.get(q.lotId) ?? 0) + q.quantity);
      for (const [lotId, quantity] of sums) {
        const productId = productOfLot.get(lotId);
        if (quantity > 0 && productId) rows.push({ productId, lotId, quantity, day: late.day, customer: order.customer, reference, orderId: order.id, n });
      }
    }
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day) || a.customer.localeCompare(b.customer, 'it') || a.reference.localeCompare(b.reference) || a.n - b.n);
}

/**
 * Testo della riga sotto l'articolo, dopo il segno «in cella, già venduta»: «parte il 16/12 – cliente, documento: 30 CRT
 * del lotto 261205, fuori dai presenti.» (la giacenza del gestionale non li conta: sono già scaricati).
 */
export function lateText(row: LateRow, lotCode: string, unit: string): string {
  const q = new Intl.NumberFormat('it-IT').format(row.quantity);
  return `parte il ${dm(row.day)} – ${row.customer}, ${row.reference}: ${q} ${unit} del lotto ${lotCode}, fuori dai presenti.`;
}
