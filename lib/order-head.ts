/** Cliente e consegna del «Nuovo ordine» come li tiene il modulo, e i dati che ne escono per order.create. */
import type { Action, Customer, DeliveryMode } from './domain.ts';

/** Valore di addressId per l'indirizzo scritto a mano. */
export const MANUAL_ADDRESS = 'manual';

/**
 * Consegna o ritiro si sceglie ogni volta (decisione di Teo del 02/12/2026: «mettimi la scelta ogni volta che creiamo
 * l'ordine»): niente è proposto, nemmeno dal modo abituale del cliente, che compare solo come suggerimento.
 */
export type OrderHead = {
  who: 'registry' | 'new' | 'free';
  query: string;
  customerId: string;
  newCode: string;
  newName: string;
  freeName: string;
  delivery: '' | DeliveryMode;
  /** Indirizzo del cliente scelto: il suo id, 'manual' = scritto a mano, '' = non ancora scelto (niente è proposto). */
  addressId: string;
  manualAddress: string;
};

export function emptyOrderHead(customers: Customer[]): OrderHead {
  return { who: customers.some(c => c.active) ? 'registry' : 'free', query: '', customerId: '', newCode: '', newName: '', freeName: '', delivery: '', addressId: '', manualAddress: '' };
}

type OrderInput = Extract<Action, { type: 'order.create' }>['order'];
/** Parte dell'ordine che riguarda cliente e consegna, come la vuole order.create. */
export function orderHeadInput(head: OrderHead): Omit<OrderInput, 'date' | 'lines'> {
  const who = head.who === 'registry' ? { customerId: head.customerId } : head.who === 'new' ? { newCustomer: { code: head.newCode, name: head.newName } } : { customer: head.freeName };
  if (head.delivery !== 'noi') return { ...who, ...(head.delivery ? { delivery: head.delivery } : {}) };
  return { ...who, delivery: 'noi', ...(head.who === 'registry' && head.addressId && head.addressId !== MANUAL_ADDRESS ? { deliveryAddressId: head.addressId } : { deliveryAddress: head.manualAddress }) };
}
