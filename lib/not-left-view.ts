/**
 * Flusso completo, pezzo F8b (progetto v2/v3/v4, correzioni v4.1): la finestra «Merce non partita» in parole e numeri.
 * Calcolo puro, niente orologio e niente stato modificato: la finestra (components/order-not-left.tsx) e il cartello
 * «VENDUTA» (components/sold-sign.tsx) leggono solo da qui. Le regole vere restano in order.notLeft (lib/domain.ts, F7):
 * qui si dicono prima, con le stesse parole, così l'amministrazione non scopre il rifiuto solo dopo il salvataggio.
 */
import { activeOrder, addDays, docReference, notLeftColdText, type Action, type Lot, type NotLeftWhere, type Order, type OrderDocument, type Product, type State } from './domain.ts';
import { shipmentViews } from './shipments.ts';

export type NotLeftLot = { lotId: string; quantity: number };
/**
 * Un'uscita già scaricata che può ancora avere «Merce non partita». laterBlock / neverBlock: perché quella strada non si
 * può (assente = si può). Le uscite con «Non parte più», consegna non riuscita o resi non compaiono: lì la merce è
 * partita oppure è già tornata (domain.ts, order.notLeft).
 */
export type NotLeftExit = {
  n: number; reference: string;
  /** «DDT 812 del 14/12/2026», oppure il riferimento libero delle uscite di prima. */
  docText: string;
  /** Data del documento (AAAA-MM-GG), se c'è. */
  docDate?: string;
  lots: NotLeftLot[];
  late?: NonNullable<OrderDocument['late']>;
  laterBlock?: string; neverBlock?: string;
};

const dm = (day: string) => day.slice(8, 10) + '/' + day.slice(5, 7);
const dmy = (day: string) => day.split('-').reverse().join('/');
/** Giorno vero AAAA-MM-GG (niente 31/02): come il controllo della data del dominio. */
const realDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day + 'T12:00:00Z')) && new Date(day + 'T12:00:00Z').toISOString().slice(0, 10) === day;

/** Prima registrazione dell'uscita n (dove il dominio scrive late e notLeft). */
function firstDoc(order: Pick<Order, 'documents'>, reference: string): OrderDocument | undefined {
  return order.documents.find(d => d.quantities?.length && d.reference === reference);
}

/** Come si chiama, nella scheda dell'ordine, il pulsante che annulla il resto (orders-panel.tsx, «Altro»). */
export function cancelRestLabel(order: Pick<Order, 'status' | 'lines'>): string {
  return order.status === 'prepared' ? 'Annulla tutto' : order.lines.some(l => l.shipped > 0) ? 'Annulla il residuo' : 'Annulla l’ordine';
}

export function notLeftExits(order: Order): NotLeftExit[] {
  const open = activeOrder(order);
  const out: NotLeftExit[] = [];
  for (const v of shipmentViews(order)) {
    const first = firstDoc(order, v.reference); if (!first) continue;
    if (first.notLeft || first.failed || first.returned?.some(r => r.quantity > 0)) continue;
    const lots = v.quantities.filter(q => q.quantity > 0);
    if (!lots.length) continue;
    const doc = first.doc?.number ? { kind: first.doc.kind, number: first.doc.number, date: first.doc.date } : undefined;
    const exit: NotLeftExit = { n: v.n, reference: v.reference, docText: doc ? docReference(doc) : v.reference, ...(doc ? { docDate: doc.date } : {}), lots, ...(first.late ? { late: first.late } : {}) };
    if (first.late) exit.laterBlock = `«Parte più tardi» è già registrato: parte il ${dmy(first.late.day)}. Se la merce non partirà, scegli «Non parte più».`;
    if (open) exit.neverBlock = `L’ordine ha ancora merce da far partire: prima «${cancelRestLabel(order)}» (scheda dell’ordine › Altro), poi «Non parte più».`;
    out.push(exit);
  }
  return out;
}

/** Lotti dell'uscita che scadono prima del giorno scelto: lo stesso avviso che il dominio scrive nello storico. */
export function lateExpiring(lots: (id: string) => Lot | undefined, product: (id: string) => Product | undefined, exit: Pick<NotLeftExit, 'lots'>, day: string): string[] {
  if (!realDay(day)) return [];
  return exit.lots.map(q => lots(q.lotId)).filter((l): l is Lot => Boolean(l?.expiry && l.expiry < day))
    .map(l => `Il lotto ${l.code} di ${product(l.productId)?.code ?? '—'} scade il ${dmy(l.expiry)}, prima della partenza.`);
}

/** Avviso sulla catena del freddo: lo stesso testo che il dominio scrive nello storico (F7). */
export const coldText = (where: NotLeftWhere) => notLeftColdText(where);

export type NotLeftFields = { mode: string; day: string; where: string; reason: string };
/**
 * Campi della finestra → azione order.notLeft. Gli stessi controlli del dominio, detti prima (giorno da oggi a 180
 * giorni, cella o camion, motivo); il dominio resta il controllo che conta. Una sola azione per salvataggio.
 */
export function notLeftAction(order: Order, exit: NotLeftExit, f: NotLeftFields, today: string): { action: Action; message: string } | { error: string } {
  const reason = f.reason.trim();
  if (f.mode !== 'later' && f.mode !== 'never') return { error: 'Scegli «Parte più tardi» oppure «Non parte più».' };
  if (f.mode === 'later') {
    if (exit.laterBlock) return { error: exit.laterBlock };
    if (!realDay(f.day)) return { error: 'Scrivi il giorno della partenza.' };
    if (f.day < today) return { error: 'Il giorno della partenza non può essere nel passato.' };
    if (f.day > addDays(today, 180)) return { error: 'Giorno della partenza: al massimo fra 180 giorni.' };
    if (f.where !== 'cella' && f.where !== 'camion') return { error: 'Dove resta la merce: in cella oppure sul camion.' };
  } else if (exit.neverBlock) return { error: exit.neverBlock };
  if (!reason) return { error: 'Motivo: scrivi perché la merce non è partita.' };
  if (reason.length > 300) return { error: 'Motivo: al massimo 300 caratteri.' };
  if (f.mode === 'later') {
    const where = f.where as NotLeftWhere;
    return { action: { type: 'order.notLeft', orderId: order.id, n: exit.n, mode: 'later', day: f.day, where, reason }, message: `Merce non partita: parte il ${dm(f.day)}, resta ${where === 'cella' ? 'in cella' : 'sul camion'}` };
  }
  return { action: { type: 'order.notLeft', orderId: order.id, n: exit.n, mode: 'never', reason }, message: 'Merce non partita: non parte più, tornata nel suo lotto e bloccata' };
}

/** Cartello «VENDUTA» (A7): si stampa e basta, niente file. Testo già pronto da mettere sul foglio. */
export type SoldSignJob = {
  customer: string;
  /** «DDT 812 del 14/12» (senza l'anno: sul cartello basta il giorno). */
  doc: string;
  /** «17/12» e «giovedì 17 dicembre 2026». */
  day: string; dayLong: string;
  /** «00123 · lotto 261204 · 54 CRT» per riga. */
  lots: string[];
  order: string; n: number; printedAt: string; trial: boolean;
};
const longDay = (day: string) => new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(new Date(day + 'T12:00:00Z'));
const nf = (v: number) => new Intl.NumberFormat('it-IT').format(v);

/** Il cartello si fa solo per «Parte più tardi» in cella: sul camion la merce non va in cella e il cartello non serve. */
export function soldSignJob(state: Pick<State, 'lots' | 'products'>, order: Order, exit: NotLeftExit, printedAt: string, trial: boolean): SoldSignJob | undefined {
  const late = exit.late; if (!late || late.where !== 'cella') return undefined;
  const first = firstDoc(order, exit.reference);
  const doc = first?.doc?.number ? `${first.doc.kind === 'FA' ? 'Fattura accompagnatoria' : 'DDT'} ${first.doc.number} del ${dm(first.doc.date)}` : exit.reference;
  const lots = exit.lots.map(q => { const lot = state.lots.find(l => l.id === q.lotId); const p = state.products.find(x => x.id === lot?.productId); return `${p?.code ?? '—'} · lotto ${lot?.code ?? '—'} · ${nf(q.quantity)} ${p?.unit ?? ''}`.trim(); });
  return { customer: order.customer, doc, day: dm(late.day), dayLong: longDay(late.day), lots, order: order.id.slice(0, 8).toUpperCase(), n: exit.n, printedAt, trial };
}
