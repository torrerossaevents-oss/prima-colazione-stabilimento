/** Cliente e consegna del «Nuovo ordine» come li tiene il modulo, e i dati che ne escono per order.create. */
import { customerMatches, customerMissing, type Action, type Customer, type DeliveryMode, type Order, type State } from './domain.ts';

/** Valore di addressId per l'indirizzo scritto a mano. */
export const MANUAL_ADDRESS = 'manual';
/** Clienti attivi mostrati al massimo nell'elenco a tendina: oltre, si scrive di più. */
export const CUSTOMER_PICK_MAX = 50;

/**
 * Consegna o ritiro si sceglie ogni volta (decisione di Teo del 02/12/2026: «mettimi la scelta ogni volta che creiamo
 * l'ordine»): niente è proposto, nemmeno dal modo abituale del cliente, che compare solo come suggerimento.
 * who: 'registry' = cliente scelto dall'elenco; 'new' = scheda «Nuovo cliente» aperta nella finestra (si salva prima
 * dell'ordine, poi il cliente risulta scelto); 'free' = cliente scritto a mano, non in anagrafica.
 */
export type OrderHead = {
  who: 'registry' | 'new' | 'free';
  customerId: string;
  newCode: string;
  newName: string;
  freeName: string;
  delivery: '' | DeliveryMode;
  /** Indirizzo del cliente scelto: il suo id, 'manual' = scritto a mano, '' = non ancora scelto (niente è proposto). */
  addressId: string;
  manualAddress: string;
  /** Rif. ordine del cliente (OdA, carichi dal 11/12/2026): numero e data facoltativi; vuoto = nessun riferimento. */
  refNumber: string;
  refDate: string;
};

export function emptyOrderHead(customers: Customer[]): OrderHead {
  return { who: customers.some(c => c.active) ? 'registry' : 'free', customerId: '', newCode: '', newName: '', freeName: '', delivery: '', addressId: '', manualAddress: '', refNumber: '', refDate: '' };
}

/**
 * «Cambia cliente»: il cliente scelto, consegna o ritiro e indirizzo si tolgono. Finché non se ne sceglie un altro
 * dall'elenco l'ordine non si registra (mai per il cliente di prima, che la finestra non mostra più).
 */
export function changeCustomer(head: OrderHead): OrderHead {
  return { ...head, who: 'registry', customerId: '', delivery: '', addressId: '', manualAddress: '', refNumber: '', refDate: '' };
}
/** Scheda «Nuovo cliente» dal testo cercato: un codice (cifre, eventualmente /secondario) va nel codice, il resto nel nome. */
export function newCustomerDraft(text: string): { newCode: string; newName: string } {
  const t = text.trim();
  const code = /^(\d+)(?:\/\d+)?$/.exec(t);
  return code ? { newCode: code[1], newName: '' } : { newCode: '', newName: t };
}
/** Voce dell'elenco a tendina: «codice/secondario · ragione sociale · comune». */
export function customerOptionLabel(c: Customer): string {
  return [c.secondaryCode ? `${c.code}/${c.secondaryCode}` : c.code, c.name, c.legalCity].filter(Boolean).join(' · ');
}

/**
 * Elenco a tendina dei clienti (Teo, 02/12/2026: «creami un menu a tendina in modo da agganciare velocemente il
 * cliente»): parole in qualsiasi ordine, come la ricerca della pagina Clienti (codice, codice/secondario, nome, P.IVA,
 * comune…). Si scelgono solo i clienti attivi; i disattivati che corrispondono si mostrano in fondo, non sceglibili.
 */
export function customerPickList(customers: Customer[], query: string, max = CUSTOMER_PICK_MAX): { active: Customer[]; more: number; inactive: Customer[] } {
  const byCode = (a: Customer, b: Customer) => a.code.localeCompare(b.code, 'it', { numeric: true });
  const found = customers.filter(c => customerMatches(c, query));
  const active = found.filter(c => c.active).sort(byCode);
  return { active: active.slice(0, max), more: Math.max(0, active.length - max), inactive: found.filter(c => !c.active).sort(byCode) };
}

/** Cliente scelto ancora valido (attivo, nell'anagrafica): un cliente disattivato nel frattempo non resta scelto. */
export function pickedCustomer(customers: Customer[], head: OrderHead): Customer | undefined {
  return head.who === 'registry' ? customers.find(c => c.id === head.customerId && c.active) : undefined;
}

/** Il cliente dell'ordine per il messaggio di conferma: «codice · ragione sociale» o il nome scritto a mano. */
export function orderHeadName(customers: Customer[], head: OrderHead): string {
  const c = pickedCustomer(customers, head);
  if (c) return `${c.code}${c.secondaryCode ? `/${c.secondaryCode}` : ''} · ${c.name}`;
  return head.who === 'free' ? head.freeName.trim() : '';
}

/** Perché il modulo non si può ancora mandare (cliente e consegna), o '' se è a posto. Il server controlla le stesse cose. */
export function orderHeadProblem(customers: Customer[], head: OrderHead): string {
  if (head.who === 'new') return 'Salva prima il cliente nuovo con «Salva il cliente», oppure annullalo.';
  if (head.who === 'registry' && !pickedCustomer(customers, head)) return 'Scegli il cliente dall’elenco, oppure scrivilo a mano.';
  if (head.who === 'free' && !head.freeName.trim()) return 'Scrivi il nome del cliente.';
  if (!head.delivery) return 'Indica se la merce la ritira il cliente o la consegniamo noi.';
  if (head.delivery === 'noi') {
    const c = pickedCustomer(customers, head);
    if (c?.addresses.length && !head.addressId) return 'Scegli l’indirizzo di consegna o scrivine uno.';
    if ((!c?.addresses.length || head.addressId === MANUAL_ADDRESS) && !head.manualAddress.trim()) return 'Scrivi l’indirizzo di consegna.';
  }
  return '';
}

/** Suggerimento «da completare» per il cliente scelto. */
export function pickedMissing(c: Customer | undefined): string[] { return c ? customerMissing(c) : []; }

type OrderInput = Extract<Action, { type: 'order.create' }>['order'];
/** Parte dell'ordine che riguarda cliente e consegna, come la vuole order.create. */
export function orderHeadInput(head: OrderHead): Omit<OrderInput, 'date' | 'lines'> {
  const who = head.who === 'registry' ? { customerId: head.customerId } : head.who === 'free' ? { customer: head.freeName } : {};
  // Rif. ordine del cliente solo con il numero (la data da sola non dice niente); il server controlla lunghezza e data.
  const number = (head.refNumber ?? '').trim();
  const ref = number ? { customerRef: { number, ...(head.refDate ? { date: head.refDate } : {}) } } : {};
  if (head.delivery !== 'noi') return { ...who, ...(head.delivery ? { delivery: head.delivery } : {}), ...ref };
  return { ...who, delivery: 'noi', ...(head.who === 'registry' && head.addressId && head.addressId !== MANUAL_ADDRESS ? { deliveryAddressId: head.addressId } : { deliveryAddress: head.manualAddress }), ...ref };
}

/**
 * «Copia le righe dell'ultimo ordine» (carichi, 11/12/2026): righe dell'ultimo ordine non annullato del cliente, nell'ordine
 * di creazione degli ordini; le righe per lotto si sommano per articolo, con la parte da produrre. Restano solo gli articoli
 * ancora in catalogo: un ordine che ne resta senza si salta. at = data consigliata di quell'ordine, se c'è (l'ordine non salva il giorno di creazione).
 */
export function lastOrderRows(state: Pick<State, 'orders' | 'lots' | 'products'>, customerId: string): { at?: string; rows: { productId: string; quantity: number }[] } | undefined {
  if (!customerId) return undefined;
  const lotProduct = new Map(state.lots.map(l => [l.id, l.productId]));
  const known = new Set(state.products.map(p => p.id));
  // Dal più recente: un ordine con soli articoli tolti dal catalogo si salta e si passa a quello valido di prima.
  for (let i = state.orders.length - 1; i >= 0; i--) {
    const order = state.orders[i];
    if (order.customerId !== customerId || order.status === 'cancelled') continue;
    const sums = new Map<string, number>();
    const add = (productId: string | undefined, quantity: number) => { if (productId && known.has(productId) && quantity > 0) sums.set(productId, (sums.get(productId) ?? 0) + quantity); };
    for (const line of order.lines) add(lotProduct.get(line.lotId), line.quantity);
    for (const part of order.toProduce ?? []) add(part.productId, part.quantity);
    if (sums.size) return { ...(order.date ? { at: order.date } : {}), rows: [...sums].map(([productId, quantity]) => ({ productId, quantity })) };
  }
  return undefined;
}

/**
 * Ordine degli ordini aperti in elenco (data consigliata facoltativa, Teo 02/12/2026): prima quelli con la data, per
 * data, poi quelli senza data, in fondo, nell'ordine di creazione.
 */
export function compareOrders(orders: Order[]): (a: Order, b: Order) => number {
  const created = new Map(orders.map((o, i) => [o.id, i]));
  return (a, b) => {
    if (a.date && b.date) return a.date.localeCompare(b.date) || a.customer.localeCompare(b.customer, 'it');
    if (a.date) return -1;
    if (b.date) return 1;
    return (created.get(a.id) ?? 0) - (created.get(b.id) ?? 0);
  };
}
/** Ordini completati: per ora di chiusura, il più recente prima (anche senza data consigliata). */
export function compareClosed(orders: Order[]): (a: Order, b: Order) => number {
  const created = new Map(orders.map((o, i) => [o.id, i]));
  const closed = (o: Order) => o.closedAt ?? o.documents.at(-1)?.at ?? '';
  return (a, b) => closed(b).localeCompare(closed(a)) || (created.get(b.id) ?? 0) - (created.get(a.id) ?? 0);
}
