/**
 * Riservatezza dei prezzi (architetto v4, R3, e correzioni v4.1, punto 5): il profilo laboratorio non riceve nessun
 * prezzo dal server, nemmeno leggendo l'API a mano. Il server passa a stripPrices ogni risposta per il laboratorio
 * (lettura e salvataggio di /api/workspace, archivio, richiamo del lotto e ricerca per articolo, storico); le altre due
 * letture aperte al laboratorio, /api/workspace/live e /api/workspace/receipt, non hanno campi di prezzo (prova in
 * tests/price-privacy.test.ts). L'amministrazione riceve tutto.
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
 * - impostazioni: nomi dei listini (possono contenere nomi di clienti), listino predefinito e mappatura delle colonne;
 * - stato: elenco «da sistemare» dell'ultima importazione del listino (i motivi possono citare un prezzo);
 * - date del listino (pezzo G3): `pricesAt` sull'articolo e `priceListUpdatedAt` sullo stato. Non sono importi, ma dicono
 *   al laboratorio che ci sono prezzi e quando sono cambiati.
 * Le altre chiavi restano (per esempio `tsPriceEnabled`, un interruttore, ed `epalValueCents`, il valore della pedana
 * EPAL, che non è un prezzo di vendita).
 */
export const PRICE_KEYS: ReadonlySet<string> = new Set([
  'priceLists', ...Object.keys(LEGACY_PRICE_FIELDS), 'vatRate', 'pricesAt',
  'priceList', 'discounts',
  'prices', 'priceDate', 'price',
  'priceListNames', 'priceImportMap', 'defaultPriceList',
  'priceListToFix', 'priceListUpdatedAt',
]);

/** Copia del valore senza le chiavi di prezzo, a ogni profondità. Stringhe, numeri e date restano come sono. */
export function stripPrices<T>(value: T): T {
  return strip(value, PRICE_KEYS) as T;
}
function strip(value: unknown, keys: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map(v => strip(v, keys));
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) if (!keys.has(key)) out[key] = strip(inner, keys);
  return out;
}

/**
 * Dati nuovi del listino: tutte le chiavi di prezzo tranne i tre campi di prima, gli unici che c'erano già su main
 * (seconda revisione del reparto, PR #86). Non arrivano mai al laboratorio, qualunque sia l'interruttore.
 */
export const NEW_PRICE_KEYS: ReadonlySet<string> = new Set([...PRICE_KEYS].filter(k => !(k in LEGACY_PRICE_FIELDS)));

/** Chiavi di prezzo rimaste (percorsi), per le prove: deve essere vuoto per ogni risposta al laboratorio. */
export function priceKeysIn(value: unknown, path = '', keys: ReadonlySet<string> = PRICE_KEYS): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => priceKeysIn(v, `${path}[${i}]`, keys));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => [...(keys.has(k) ? [`${path}.${k}`] : []), ...priceKeysIn(v, `${path}.${k}`, keys)]);
}
/** Dati nuovi del listino rimasti (percorsi), per le prove: vuoto per ogni risposta al laboratorio, acceso o spento. */
export function newPriceKeysIn(value: unknown): string[] {
  return priceKeysIn(value, '', NEW_PRICE_KEYS);
}

/**
 * Corpo della risposta per il profilo. L'amministrazione riceve tutto. Il laboratorio (e ogni altro profilo):
 * - listino acceso (carichi.tsPriceEnabled): senza nessun prezzo;
 * - listino spento: quello che riceveva su main 8e04a3f, cioè i tre prezzi di prima restano (revisione del reparto del
 *   17/12/2026, tests/listino-spento.test.ts), ma mai i dati nuovi del listino rimasti da quando era acceso: listini,
 *   sconti dei clienti, prezzi fissati sugli ordini (seconda revisione, PR #86; prove in tests/price-privacy.test.ts,
 *   anche per richiamo del lotto e ricerca per articolo).
 */
export function forRole<T>(role: string, body: T, pricesOn: boolean): T {
  if (role === 'amministrazione') return body;
  return strip(body, pricesOn ? PRICE_KEYS : NEW_PRICE_KEYS) as T;
}
/** Listino acceso in uno stato (o in un payload salvato): stesso controllo di tsPricesOn di lib/domain.ts. */
export function pricesOnIn(state: unknown): boolean {
  return (state as { carichi?: { tsPriceEnabled?: unknown } } | null | undefined)?.carichi?.tsPriceEnabled === true;
}
