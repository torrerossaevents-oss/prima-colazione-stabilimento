/**
 * Pedane, correzione 2 (17/12/2026, difetto 8): le righe degli ordini e Lot.quantity sono in unità di magazzino (pezzi),
 * le righe delle pedane in cartoni. Ogni confronto fra i due passa da qui, con la stessa regola di cartons()
 * (order-demand.ts): per eccesso per quanto va consegnato, per difetto per quanto c'è. Con 1 unità per cartone
 * (articoli in CRT) i numeri sono uguali a prima. Prova: tests/pallets-corr2.test.ts («12 pezzi per cartone»).
 */
import type { State } from './domain.ts';
import { cartons } from './order-demand.ts';

/** Unità di magazzino per cartone dell'articolo del lotto (1 se non si sa). */
export function unitsPerBoxOfLot(state: Pick<State, 'lots' | 'products'>, lotId: string): number {
  const lot = state.lots.find(l => l.id === lotId);
  const product = lot ? state.products.find(p => p.id === lot.productId) : undefined;
  const n = product?.unitsPerBox;
  return typeof n === 'number' && n > 1 ? n : 1;
}

/** Unità del lotto in cartoni: 'up' per quanto va consegnato, 'down' per quanto c'è in magazzino. */
export function lotUnitsToCartons(state: Pick<State, 'lots' | 'products'>, lotId: string, units: number, mode: 'up' | 'down'): number {
  return cartons(units, unitsPerBoxOfLot(state, lotId), mode) ?? units;
}

/** Cartoni del lotto in unità di magazzino. */
export function lotCartonsToUnits(state: Pick<State, 'lots' | 'products'>, lotId: string, n: number): number {
  return n * unitsPerBoxOfLot(state, lotId);
}
