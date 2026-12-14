/**
 * Prezzi di un ordine (PR G, pezzo G1, 14/12/2026). Funzioni pure: le usano pagine, scheda TeamSystem, BOLSEQ e ORDSEQ.
 * Il prezzo sta nell'ordine per articolo (Order.prices), non sulla riga del lotto: le righe si uniscono e si dividono
 * (FEFO, assegnazioni, cambio di lotto) e il prezzo deve restare lo stesso (R9 della v4).
 * Gli importi sono di listino: gli sconti particolari del cliente li applica TeamSystem.
 */
import { PRICE_LISTS, type LinePrice, type Lot, type Order, type PriceListKey, type State } from './domain.ts';

/**
 * Riga con prezzo: una per riga di lotto, più una per ogni «da produrre» (lotId null). price null = prezzo mancante.
 * carryId: la riga (o la sua parte) è coperta da un riporto entrato nell'ordine e ne prende il prezzo di origine (PR F).
 */
export type PricedRow = { productId: string; lotId: string | null; quantity: number; price: LinePrice | null; carryId?: string };
/** Articolo di un lotto: lo stato (lots) oppure una funzione, per i lotti che non sono più nello stato (archivio). */
export type LotProducts = Pick<State, 'lots'> | ((lotId: string) => string | undefined);

function productOfLot(lots: LotProducts): (lotId: string) => string | undefined {
  if (typeof lots === 'function') return lots;
  const index = new Map(lots.lots.map((l: Lot) => [l.id, l.productId]));
  return lotId => index.get(lotId);
}

/**
 * Righe dell'ordine con il prezzo del loro articolo, nell'ordine delle righe e poi del «da produrre».
 * Riporti (PR F, F15): la quantità riportata in questo ordine (order.carried, nell'ordine delle voci) copre per prima le
 * quantità dello stesso articolo, al prezzo dell'ordine di origine (carried.price; senza, quello dell'ordine). Una riga
 * coperta in parte si divide in due: la parte riportata e il resto al prezzo dell'ordine.
 */
export function linePrices(order: Pick<Order, 'lines' | 'toProduce' | 'prices'> & Partial<Pick<Order, 'carried'>>, lots: LotProducts): PricedRow[] {
  const productOf = productOfLot(lots);
  const priceOf = (productId: string | undefined) => (productId ? order.prices?.[productId] ?? null : null);
  const budget = (order.carried ?? []).map(c => ({ ...c, left: c.quantity }));
  const rows: PricedRow[] = [];
  const push = (productId: string, lotId: string | null, quantity: number) => {
    let rest = quantity;
    for (const c of budget) {
      if (rest <= 0) break;
      if (c.productId !== productId || c.left <= 0) continue;
      const q = Math.min(rest, c.left); c.left -= q; rest -= q;
      rows.push({ productId, lotId, quantity: q, price: c.price ?? priceOf(productId), carryId: c.carryId });
    }
    if (rest > 0 || quantity === 0) rows.push({ productId, lotId, quantity: rest, price: priceOf(productId) });
  };
  for (const line of order.lines) push(productOf(line.lotId) ?? '', line.lotId, line.quantity);
  for (const part of order.toProduce ?? []) push(part.productId, null, part.quantity);
  return rows;
}

/** Prezzo netto di listino: unitario con gli sconti di listino a cascata (10 e 5 = × 0,90 × 0,95). */
export function netUnit(price: LinePrice): number {
  return (price.discounts ?? []).reduce((unit, discount) => unit * (1 - discount / 100), price.unit);
}

/**
 * Importo di listino dell'ordine in euro, arrotondato al centesimo alla fine (i prezzi hanno 3 decimali), e gli articoli
 * senza prezzo. Sconti particolari del cliente esclusi.
 */
export function orderAmount(order: Pick<Order, 'lines' | 'toProduce' | 'prices'> & Partial<Pick<Order, 'carried'>>, lots: LotProducts): { amount: number; missing: string[] } {
  let milli = 0; const missing: string[] = [];
  for (const row of linePrices(order, lots)) {
    if (!row.price) { if (row.productId && !missing.includes(row.productId)) missing.push(row.productId); continue; }
    milli += Math.round(netUnit(row.price) * 1000 * row.quantity);
  }
  return { amount: Math.round(milli / 10) / 100, missing };
}

/** Dove viene il listino di un cliente di TeamSystem. */
export type TsListSource = 'articolo' | 'generale' | 'predefinito';
/**
 * Listino di un cliente letto dall'anagrafica di TeamSystem (fascicolo 14/12, ore 13:30; correzioni v4.1, punto 6):
 * «Listino articolo» (un nome, tradotto con i nomi delle impostazioni, oppure «Listino n» o un numero) se c'è, altrimenti
 * «Listino generale», altrimenti il predefinito. Un listino senza prezzi (per esempio il 1) o fuori da 1-8 (il 9) dà il
 * predefinito con check = «da controllare».
 */
export function tsCustomerPriceList(
  input: { articolo?: string; generale?: string | number },
  options: { names?: Partial<Record<PriceListKey, string>>; defaultList: number; listsWithPrices: ReadonlySet<number> },
): { list: number; from: TsListSource; check: boolean; note?: string } {
  const fallback = (note: string) => ({ list: options.defaultList, from: 'predefinito' as const, check: true, note });
  const byNumber = (raw: string) => { const m = /^(?:listino\s*)?(\d{1,2})$/i.exec(raw.trim()); return m ? Number(m[1]) : undefined; };
  const chosen = (list: number, from: TsListSource) => {
    if (list < 1 || list > 8) return fallback(`Il listino ${list} non esiste nel gestionale (vanno da 1 a 8): uso il listino predefinito.`);
    if (!options.listsWithPrices.has(list)) return fallback(`Il listino ${list} non ha prezzi: uso il listino predefinito.`);
    return { list, from, check: false };
  };
  const articolo = String(input.articolo ?? '').trim();
  let unknown: string | undefined;
  if (articolo) {
    const number = byNumber(articolo);
    if (number !== undefined) return chosen(number, 'articolo');
    const wanted = articolo.toLocaleLowerCase('it');
    const key = PRICE_LISTS.find(k => options.names?.[k]?.trim().toLocaleLowerCase('it') === wanted);
    if (key) return chosen(Number(key), 'articolo');
    unknown = `Listino articolo «${articolo}» non trovato fra i nomi dei listini delle impostazioni.`;
  }
  const generale = String(input.generale ?? '').trim();
  if (generale) {
    const number = byNumber(generale);
    const result: { list: number; from: TsListSource; check: boolean; note?: string } = number === undefined ? fallback(`Listino generale «${generale}» non è un numero: uso il listino predefinito.`) : chosen(number, 'generale');
    return unknown ? { ...result, check: true, note: [unknown, result.note].filter(Boolean).join(' ') } : result;
  }
  return unknown ? fallback(`${unknown} Uso il listino predefinito.`) : { list: options.defaultList, from: 'predefinito', check: false };
}
