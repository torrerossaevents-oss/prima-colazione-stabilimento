/**
 * Giacenza per prodotto (Magazzino → Giacenze e lotti → Per prodotto). Una regola sola (02/12/2026):
 * i numeri dell'articolo (presenti, prenotati, disponibili, prossima scadenza, lotto che esce per primo)
 * vengono da TUTTI i suoi lotti nell'area scelta e cambiano solo con l'area; il filtro di stato e la
 * ricerca scelgono soltanto quali articoli e lotti elencare. Prima la riga sommava i soli lotti filtrati:
 * con «Disponibili» o la ricerca di un lotto i numeri dell'articolo risultavano più bassi del vero.
 */
import type { Lot } from './domain.ts';

export type LotInfo = { reserved: number; available: number };
export type StockRow = {
  productId: string;
  /** Lotti elencati (filtro e ricerca), in ordine di scadenza. */
  listed: Lot[];
  /** Lotti con merce presente: tutti quelli dell'articolo nell'area scelta (`total`) e quelli elencati (`listedStocked`). */
  total: number; listedStocked: number;
  present: number; reserved: number; blocked: number; available: number;
  /** Lotto che esce per primo negli ordini, fra tutti i lotti dell'area; `firstListed` se è anche nell'elenco. */
  first?: Lot; firstListed: boolean;
  next?: string;
};

/** Stesso ordine di allocateFefo (scadenza, codice, area): lo stesso codice lotto in due aree resta distinto. */
const byExpiry = (a: Lot, b: Lot) => (a.expiry || '9999').localeCompare(b.expiry || '9999') || a.code.localeCompare(b.code) || a.area.localeCompare(b.area) || a.id.localeCompare(b.id);

/**
 * `listed`: i lotti dopo area, filtro di stato e ricerca (l'elenco); `areaLots`: i lotti filtrati solo per area.
 * Una riga per ogni articolo con almeno un lotto nell'elenco.
 */
export function productStockRows(listed: Lot[], areaLots: Lot[], lotInfo: (lotId: string) => LotInfo, today: string): StockRow[] {
  const all = new Map<string, Lot[]>();
  for (const l of areaLots) all.set(l.productId, [...(all.get(l.productId) ?? []), l]);
  const shown = new Map<string, Lot[]>();
  for (const l of listed) shown.set(l.productId, [...(shown.get(l.productId) ?? []), l]);
  return [...shown.entries()].map(([productId, list]) => {
    const everything = [...(all.get(productId) ?? list)].sort(byExpiry);
    const sum = (k: keyof LotInfo) => everything.reduce((t, l) => t + lotInfo(l.id)[k], 0);
    const first = everything.find(l => lotInfo(l.id).available > 0 && !(l.expiry && l.expiry < today));
    const sorted = [...list].sort(byExpiry);
    // «N di M» e prossima scadenza contano solo i lotti con merce presente (un lotto a zero non è una giacenza).
    const stocked = everything.filter(l => l.quantity > 0);
    return {
      productId, listed: sorted, total: stocked.length, listedStocked: sorted.filter(l => l.quantity > 0).length,
      present: everything.reduce((t, l) => t + l.quantity, 0), reserved: sum('reserved'), blocked: everything.reduce((t, l) => t + l.blocked, 0), available: sum('available'),
      first, firstListed: Boolean(first && sorted.some(l => l.id === first.id)),
      next: stocked.find(l => l.expiry && l.expiry >= today)?.expiry,
    };
  });
}
