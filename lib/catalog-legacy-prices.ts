/**
 * Scheda dell'articolo con l'interruttore del listino SPENTO (revisione del reparto del 17/12/2026, difetti 1 e 2 del
 * secondo giro): come su main 8e04a3f, i tre prezzi di prima si scrivono a mano nella scheda e «Importa listino» non si
 * vede (il server lo rifiuta con TS_PRICES_OFF). I nomi dei listini non stanno nel codice: le etichette sono
 * priceListName (impostazioni dei carichi, altrimenti «Listino n»). Prove: tests/revisione-reparto-g5.test.ts.
 */
import { LEGACY_PRICE_FIELDS, priceListName, tsPricesOn, type Product, type State } from './domain.ts';

export type LegacyList = '3' | '7' | '5';
export type LegacyField = keyof typeof LEGACY_PRICE_FIELDS;
/** Ordine dei tre campi e delle tre colonne su main 8e04a3f. */
export const LEGACY_LISTS: readonly LegacyList[] = ['3', '7', '5'];
export type LegacyPriceDraft = Record<LegacyList, string>;

export function legacyField(list: LegacyList): LegacyField {
  return (Object.keys(LEGACY_PRICE_FIELDS) as LegacyField[]).find(f => LEGACY_PRICE_FIELDS[f] === list)!;
}
/** Cosa mostra il catalogo: spento = tre prezzi modificabili e niente «Importa listino»; acceso = il listino. */
export function catalogPriceMode(state: Pick<State, 'carichi'>): { legacy: boolean; importList: boolean } {
  const on = tsPricesOn(state);
  return { legacy: !on, importList: on };
}
export function legacyLabel(state: Pick<State, 'carichi'>, list: LegacyList): string {
  return priceListName(state, Number(list));
}
/** Valori dei tre campi per la finestra: vuoto = prezzo non inserito, virgola decimale (come su main). */
export function legacyPriceDraft(p?: Pick<Product, LegacyField>): LegacyPriceDraft {
  const one = (list: LegacyList) => { const v = p?.[legacyField(list)]; return v == null ? '' : String(v).replace('.', ','); };
  return { '3': one('3'), '7': one('7'), '5': one('5') };
}
/** Come parsePrice di main: vuoto = null; positivo o zero, al massimo 3 decimali e 999999,999. */
export function parseLegacyPrice(value: string, label: string): number | null {
  const text = value.trim();
  if (!text) return null;
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(text)) throw new Error(`${label}: inserisci un prezzo positivo o zero, con massimo 3 decimali.`);
  const amount = Number(text.replace(',', '.'));
  if (amount > 999999.999) throw new Error(`${label}: prezzo troppo alto.`);
  return amount;
}
/** I tre campi da mandare con product.add / product.update a interruttore spento (null = nessun prezzo). */
export function legacyPriceInput(state: Pick<State, 'carichi'>, draft: LegacyPriceDraft): Partial<Record<LegacyField, number | null>> {
  const out: Partial<Record<LegacyField, number | null>> = {};
  for (const list of LEGACY_LISTS) out[legacyField(list)] = parseLegacyPrice(draft[list], legacyLabel(state, list));
  return out;
}
