/**
 * Ricerca scrivendo di articoli e lotti (richiesta di Teo del 15/12/2026: «quando ricerco un prodotto o un lotto posso
 * inserirlo tramite codice o descrizione invece di stare solo a scegliere»). Funzione pura, la usa components/item-combo.tsx.
 * - Si scrive il codice articolo, parte della descrizione (più parole in qualsiasi ordine, maiuscole, accenti e
 *   punteggiatura non contano), l'EAN o il codice del lotto (anche «L 261204»). La punteggiatura vale come uno spazio:
 *   il testo di una voce scelta e poi accorciato («K8171 · Ciambella PROVA glass») trova ancora la voce. Nel codice
 *   articolo trattini, punti e barre non contano: «a12» trova «A-12» (collaudo del 15/12/2026).
 * - Ordine: grado 0 = codice esatto, EAN esatto o lotto esatto; grado 1 = inizio del codice articolo o del lotto;
 *   grado 2 = tutte le parole nel codice, nella descrizione o nell'EAN. A parità: prima gli articoli, poi per codice.
 * - I lotti compaiono solo con il codice del lotto (esatto o inizio), uno per articolo, con la scadenza più vicina.
 * - Lotto esatto (la pistola legge il lotto intero): in testa ai lotti la voce «L 261204 · tutti gli articoli del lotto»,
 *   che non sceglie nessun articolo. Il lotto AAMMGG è di tutti i prodotti del giorno: con Invio il richiamo cerca in
 *   tutti gli articoli (anche quelli solo nell'archivio). Un codice articolo o un EAN esatti restano prima e scelgono
 *   l'articolo (revisione del reparto del 17/12/2026, tests/item-search-correzioni.test.ts).
 * - Lotto della produzione (AAMMGG, data vera) che non è fra i lotti in giacenza, per esempio spedito tutto e quindi
 *   nell'archivio: la voce «L 261130 · cerca in tutti gli articoli, anche nell'archivio» lo mette nel campo Lotto
 *   (revisione del reparto del 17/12/2026, tests/item-search-correzioni.test.ts).
 * - Campo vuoto (anche solo spazi e «·», isEmptySearch): tutti gli articoli in ordine di codice, nessun lotto. Solo segni
 *   («%%%»): nessun risultato. Con un testo: al massimo `limit` risultati
 *   (ITEM_SEARCH_LIMIT), e `more` dice quanti ne restano fuori.
 * Prove: tests/item-search.test.ts.
 */
import { productionLotDay } from './domain.ts';

export const ITEM_SEARCH_LIMIT = 50;

type ProductLike = { id: string; code: string; name: string; ean?: string };
type LotLike = { id: string; productId: string; code: string; expiry: string };

export type ItemHit<P extends ProductLike = ProductLike, L extends LotLike = LotLike> =
  | { kind: 'product'; key: string; rank: number; product: P }
  | { kind: 'lot'; key: string; rank: number; product: P; lot: L }
  | { kind: 'lotAll'; key: string; rank: 0; lotCode: string; count: number };

/** Cosa sceglie una voce: l'articolo, l'articolo con il lotto, oppure solo il lotto (productId ''). */
export type ItemPick = { productId: string; lotCode?: string; cleared?: true };

export function pickOfHit(h: ItemHit): ItemPick {
  if (h.kind === 'lotAll') return { productId: '', lotCode: h.lotCode };
  return h.kind === 'lot' ? { productId: h.product.id, lotCode: h.lot.code } : { productId: h.product.id };
}

/**
 * Voce evidenziata quando si apre l'elenco: con un articolo scelto e il campo che lo mostra, quell'articolo; se no la
 * prima. Così Invio (anche quello della pistola) non toglie la scelta passando per «Tutti gli articoli».
 */
export function comboStartIndex(hits: readonly ItemHit[], withEmpty: boolean, value: string): number {
  const i = value ? hits.findIndex(h => h.kind === 'product' && h.product.id === value) : -1;
  return i < 0 ? 0 : i + (withEmpty ? 1 : 0);
}

/**
 * Campo Lotto dopo una scelta nel campo «Articolo»: un lotto scelto lo riempie (e si ricorda che l'ha messo la scelta);
 * cancellando l'articolo (cleared) lo svuota, ma solo se è ancora quello messo dalla scelta. «Tutti gli articoli» o un
 * lotto scritto a mano non si toccano.
 */
export function lotAfterPick(lot: string, fromPick: string, pick: ItemPick): { lot: string; fromPick: string } {
  if (pick.lotCode) return { lot: pick.lotCode, fromPick: pick.lotCode };
  if (pick.cleared && fromPick && lot === fromPick) return { lot: '', fromPick: '' };
  return { lot, fromPick };
}

/**
 * Minuscole, senza accenti, spazi semplici. Punteggiatura: dentro una parola sparisce («A-12» → «a12», «1/2» → «12»),
 * fra le parole vale come uno spazio («K8171 · Ciambella» → «k8171 ciambella», «crema,» → «crema»).
 */
export function foldSearchText(raw: string): string {
  return raw.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    // Senza lookbehind (lo sguardo indietro delle espressioni regolari): Safari prima della 16.4 (iPad non aggiornati) non lo conosce e la pagina non partirebbe.
    .replace(/([\p{L}\p{N}])[^\p{L}\p{N}\s]+(?=[\p{L}\p{N}])/gu, '$1').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Codice del lotto come lo scrive l'etichetta o la pistola: senza spazi, senza la «L» davanti ai numeri. */
function lotKey(raw: string): string {
  const s = foldSearchText(raw).replace(/ /g, '');
  return /^l\d+$/.test(s) ? s.slice(1) : s;
}

/**
 * Campo vuoto: niente, spazi o solo «·» (il separatore delle voci scelte), anche ripetuto. Con questo vero il combo
 * mostra la voce del campo vuoto (per esempio «Tutti gli articoli»), come con il campo davvero vuoto (collaudo del
 * 15/12/2026). Un testo vero con «·» non è vuoto. Prove: tests/item-search.test.ts, «campo con solo «·»».
 */
export function isEmptySearch(raw: string): boolean {
  return /^[\s·]*$/u.test(raw);
}

const dmy = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d;

/** Testo della voce «tutti gli articoli del lotto»; count 0 = lotto non fra quelli in giacenza (forse nell'archivio). */
export function lotAllText(count: number): string {
  return count ? `tutti gli articoli del lotto (${count})` : 'cerca in tutti gli articoli, anche nell’archivio';
}

/** Testo della voce nell'elenco e nel campo: codice in testa, poi descrizione; per il lotto anche articolo e scadenza. */
export function itemHitText(h: ItemHit): string {
  if (h.kind === 'lotAll') return `L ${h.lotCode} · ${lotAllText(h.count)}`;
  if (h.kind === 'product') return `${h.product.code} · ${h.product.name}`;
  return `L ${h.lot.code} · ${h.product.code} · ${h.product.name}${h.lot.expiry ? ` · TMC ${dmy(h.lot.expiry)}` : ''}`;
}

export function searchItems<P extends ProductLike, L extends LotLike>(
  source: { products: readonly P[]; lots?: readonly L[] },
  query: string,
  opts: { limit?: number } = {},
): { hits: ItemHit<P, L>[]; more: number } {
  const byCode = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code, 'it', { numeric: true });
  const q = foldSearchText(query);
  // Solo segni («%%%»): nessun risultato, non tutto l'elenco. Spazi e «·» (il separatore delle voci, resto di una
  // voce scelta e cancellata) valgono ancora come campo vuoto (prova «punteggiatura» di tests/item-search.test.ts).
  if (!q && query.replace(/[\s·]+/g, '')) return { hits: [], more: 0 };
  if (!q) return { hits: [...source.products].sort(byCode).map(p => ({ kind: 'product' as const, key: 'p:' + p.id, rank: 0, product: p })), more: 0 };
  const words = q.split(' ');
  const compact = q.replace(/ /g, '');
  const hits: ItemHit<P, L>[] = [];
  for (const p of source.products) {
    const code = foldSearchText(p.code).replace(/ /g, ''); const ean = foldSearchText(p.ean ?? '').replace(/ /g, '');
    const rank = code === compact || (ean && ean === compact) ? 0 : code.startsWith(compact) ? 1
      : words.every(w => `${code} ${foldSearchText(p.name)} ${ean}`.includes(w)) ? 2 : -1;
    if (rank >= 0) hits.push({ kind: 'product', key: 'p:' + p.id, rank, product: p });
  }
  const lq = lotKey(query);
  if (source.lots && lq) {
    const products = new Map(source.products.map(p => [p.id, p]));
    const seen = new Map<string, ItemHit<P, L> & { kind: 'lot' }>();
    for (const l of source.lots) {
      const p = products.get(l.productId); const code = lotKey(l.code);
      if (!p || !code.startsWith(lq)) continue;
      const key = 'l:' + l.productId + ':' + l.code;
      const prev = seen.get(key);
      if (!prev) seen.set(key, { kind: 'lot', key, rank: code === lq ? 0 : 1, product: p, lot: l });
      else if (l.expiry && (!prev.lot.expiry || l.expiry < prev.lot.expiry)) prev.lot = l;
    }
    const exact = [...seen.values()].filter(h => h.rank === 0).sort((a, b) => byCode(a.product, b.product));
    if (exact.length) hits.push({ kind: 'lotAll', key: 'L:' + exact[0].lot.code, rank: 0, lotCode: exact[0].lot.code, count: exact.length });
    // Lotto della produzione non più fra i lotti in giacenza (spedito tutto: è nell'archivio). La voce lo mette lo stesso nel campo Lotto.
    else if (productionLotDay(lq)) hits.push({ kind: 'lotAll', key: 'L:' + lq, rank: 0, lotCode: lq, count: 0 });
    hits.push(...seen.values());
  }
  const order = { product: 0, lotAll: 1, lot: 2 } as const;
  hits.sort((a, b) => a.rank - b.rank || order[a.kind] - order[b.kind]
    || (a.kind === 'lot' && b.kind === 'lot' ? byCode(a.lot, b.lot) : 0) || (a.kind !== 'lotAll' && b.kind !== 'lotAll' ? byCode(a.product, b.product) : 0));
  const limit = opts.limit ?? ITEM_SEARCH_LIMIT;
  return { hits: hits.slice(0, limit), more: Math.max(0, hits.length - limit) };
}
