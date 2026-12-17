/**
 * Riservatezza dei prezzi (architetto v4, R3, e correzioni v4.1, punto 5): il profilo laboratorio non riceve nessun
 * prezzo dal server, nemmeno leggendo l'API a mano. Il server passa a stripPrices ogni risposta per il laboratorio
 * (lettura e salvataggio di /api/workspace, archivio, richiamo del lotto e ricerca per articolo, storico);
 * l'amministrazione riceve tutto.
 *
 * Funzione pura e generica: toglie le chiavi qui sotto a ogni profondità (articoli, clienti, ordini, riporti, archivio),
 * così un campo di prezzo che finisce in un posto nuovo dello stato non sfugge. Non cambia l'oggetto ricevuto.
 */
import { LEGACY_PRICE_FIELDS } from './domain.ts';

/**
 * Chiavi tolte al laboratorio:
 * - articolo: listini 1-8 (`priceLists`), i tre campi di prima, IVA;
 * - cliente: listino (`priceList`) e sconti di TeamSystem (`discounts`), anche se sono solo da mostrare;
 * - ordine: prezzi congelati (`prices`) e data del listino (`priceDate`); riporti: `price` di `carried` e `carryovers`;
 * - impostazioni: nomi dei listini (possono contenere nomi di clienti) e mappatura delle colonne del listino;
 * - stato: elenco «da sistemare» dell'ultima importazione del listino (i motivi possono citare un prezzo).
 */
export const PRICE_KEYS: ReadonlySet<string> = new Set([
  'priceLists', ...Object.keys(LEGACY_PRICE_FIELDS), 'vatRate',
  'priceList', 'discounts',
  'prices', 'priceDate', 'price',
  'priceListNames', 'priceImportMap',
  'priceListToFix',
]);

/** Copia del valore senza le chiavi di prezzo, a ogni profondità. Stringhe, numeri e date restano come sono. */
export function stripPrices<T>(value: T): T {
  return strip(value) as T;
}
function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) if (!PRICE_KEYS.has(key)) out[key] = strip(inner);
  return out;
}

/** Chiavi di prezzo rimaste (percorsi), per le prove: deve essere vuoto per ogni risposta al laboratorio. */
export function priceKeysIn(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => priceKeysIn(v, `${path}[${i}]`));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => [...(PRICE_KEYS.has(k) ? [`${path}.${k}`] : []), ...priceKeysIn(v, `${path}.${k}`)]);
}

/**
 * Corpo della risposta per il profilo: con il listino acceso (carichi.tsPriceEnabled) il laboratorio senza prezzi,
 * l'amministrazione tutto. Con il listino spento la risposta resta com'è, come su main 8e04a3f (revisione del reparto del
 * 17/12/2026, prova in tests/listino-spento.test.ts).
 */
export function forRole<T>(role: string, body: T, pricesOn: boolean): T {
  return role === 'amministrazione' || !pricesOn ? body : stripPrices(body);
}
/** Listino acceso in uno stato (o in un payload salvato): stesso controllo di tsPricesOn di lib/domain.ts. */
export function pricesOnIn(state: unknown): boolean {
  return (state as { carichi?: { tsPriceEnabled?: unknown } } | null | undefined)?.carichi?.tsPriceEnabled === true;
}
