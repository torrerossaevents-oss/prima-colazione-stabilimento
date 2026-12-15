/**
 * Importi indicativi a video (PR H, pezzo G3; correzioni v4.1, punto 5): nella scheda dell'ordine e nella conferma del
 * carico, solo per l'amministrazione. Sono importi del listino del gestionale: gli sconti particolari del cliente li
 * applica TeamSystem, quindi accanto all'importo c'è sempre la scritta fissa AMOUNT_NOTE. Funzioni pure, senza importi
 * nello storico e mai sul foglio di carico.
 * Il laboratorio riceve lo stato senza prezzi (lib/price-privacy.ts): per lui amountView dà sempre null, e le pagine non
 * mostrano niente anche se i prezzi ci fossero (controllo del profilo in orders-panel.tsx e order-prepare.tsx).
 */
import { orderAmount, type LotProducts } from './order-price.ts';
import type { Order } from './domain.ts';

/** Scritta fissa accanto a ogni importo. */
export const AMOUNT_NOTE = 'prezzo di listino del gestionale, sconti del cliente esclusi (li applica TeamSystem)';

const euro = (v: number) => `${new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)} €`;

/** Importo da mostrare: «312,40 €» e gli articoli senza prezzo; null se nessuna riga ha un prezzo (niente da mostrare). */
export type AmountView = { euro: string; amount: number; missing: string[] };

type PricedOrder = Pick<Order, 'lines' | 'toProduce' | 'prices'> & Partial<Pick<Order, 'carried'>>;

function view(order: PricedOrder, lots: LotProducts): AmountView | null {
  const { amount, missing } = orderAmount(order, lots);
  const anyPrice = Boolean(order.prices && Object.keys(order.prices).length) || (order.carried ?? []).some(c => c.price);
  if (!anyPrice) return null;
  return { euro: euro(amount), amount, missing };
}

/** Importo di tutto l'ordine: righe con lotto (comprese le parti già partite) più il «da produrre». */
export function orderAmountView(order: PricedOrder, lots: LotProducts): AmountView | null {
  return view(order, lots);
}

/**
 * Importo di un'uscita: le righe che partono adesso (lotto e cartoni, come nella conferma del carico). I riporti entrati
 * nell'ordine coprono per primi le quantità del loro articolo (lib/order-price.ts, linePrices): qui valgono solo per la
 * parte non ancora partita con le uscite di prima, così la seconda uscita non riprende il prezzo del riporto già partito.
 */
export function exitAmountView(order: PricedOrder, lines: readonly { lotId: string; quantity: number }[], lots: LotProducts): AmountView | null {
  const productOf = typeof lots === 'function' ? lots : (id: string) => lots.lots.find(l => l.id === id)?.productId;
  const shipped = new Map<string, number>();
  for (const l of order.lines) { const p = productOf(l.lotId); if (p) shipped.set(p, (shipped.get(p) ?? 0) + l.shipped); }
  const carried = (order.carried ?? []).flatMap(c => {
    const used = Math.min(c.quantity, shipped.get(c.productId) ?? 0);
    shipped.set(c.productId, (shipped.get(c.productId) ?? 0) - used);
    return c.quantity - used > 0 ? [{ ...c, quantity: c.quantity - used }] : [];
  });
  const exit: PricedOrder = { lines: lines.filter(l => l.quantity > 0).map(l => ({ lotId: l.lotId, quantity: l.quantity, shipped: 0 })), toProduce: [], prices: order.prices, carried };
  return view(exit, productOf);
}
