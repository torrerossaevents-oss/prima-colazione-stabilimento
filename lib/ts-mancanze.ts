/**
 * Che cosa manca per compilare bene il documento in TeamSystem, e dove si sistema con un clic (richiesta di Teo del
 * 14/12/2026: «ogni passo dice cosa manca e porta con un clic dove si sistema»). È un'etichetta calcolata al momento:
 * non blocca niente, non disattiva mai «Copia», non è uno stato nuovo. Calcolo puro.
 */
import { atpExpiryDay, atpStatus, customerMissing, openBroken, openOrderLines, productPriceLists, type Order, type PreparedLine, type State } from './domain.ts';
import { orderLoadDay, orderVehicle } from './day-loads.ts';
import { orderAmount } from './order-price.ts';
import { orderPalletsInfo } from './pallet-config.ts';

/** Dove si sistema: la schermata e il campo su cui mettere il cursore. */
export type Dove =
  | { kind: 'cliente'; customerId?: string; campo: 'code' | 'vatNumber' | 'taxCode' | 'legalAddress' | 'addresses' }
  | { kind: 'articolo'; itemId: string; campo: string }
  | { kind: 'pedane'; orderId: string }
  | { kind: 'mezzo'; orderId: string }
  | { kind: 'atp'; vehicleName: string }
  | { kind: 'lotto'; lotCode: string }
  /** Riga del pronto spuntata «ha preso un altro lotto» senza il cambio registrato: apre «Lotto preso diverso» su quella riga. */
  | { kind: 'lottoPreso'; orderId: string; lotId: string }
  /** Conferma del carico dell'ordine (flusso completo, F1b): pronto senza conferma o «da chiarire». */
  | { kind: 'conferma'; orderId: string }
  /** Scarto del cartone rotto (lot.scrap con brokenOf {orderId, n}) del lotto lotId. */
  | { kind: 'scarto'; orderId: string; n: number; lotId: string }
  | { kind: 'impostazioni'; campo: 'tsCustomerCode' };

export type Mancanza = { key: string; testo: string; dove: Dove };

const SEDE: Record<string, string> = { 'indirizzo della sede legale': 'indirizzo', CAP: 'CAP', comune: 'comune', provincia: 'provincia' };

/** Lotti dell'uscita in corso: quelli del pronto, altrimenti le righe ancora aperte. */
function lotIdsOf(o: Order): string[] {
  if (o.status === 'prepared' && o.prepared) return o.prepared.lines.filter(l => l.quantity > 0).map(l => l.lotId);
  return openOrderLines(o).map(l => l.lotId);
}

const dmy = (day: string) => day.split('-').reverse().join('/');

/**
 * Righe del pronto spuntate «il magazziniere ha preso un altro lotto» e non ancora cambiate con «Lotto preso diverso»
 * (collaudo 14/12): finché ce n'è una, lotti e quantità non sono quelli confermati dal magazzino.
 */
export function altPending(o: Order | undefined): PreparedLine[] {
  return o?.status === 'prepared' ? (o.prepared?.lines ?? []).filter(l => l.altLot === true && l.quantity > 0) : [];
}

/** Riga riaperta per il resto: la regola sta nel dominio, così pulsante e server dicono lo stesso (collaudo 5). */
export { swapReopened } from './domain.ts';

type Ctx = { state: State; customers: Map<string, NonNullable<State['customers']>[number]>; lots: Map<string, State['lots'][number]>; products: Map<string, State['products'][number]>; today?: string; pricedSince?: string };
/**
 * pricedSince: da quando vale l'avviso «prezzo mancante». Solo con «Prezzo a TeamSystem» acceso (carichi.tsPriceSince,
 * la data dell'accensione) e il catalogo con almeno un prezzo: vale per gli ordini creati da quel momento, gli unici con
 * il prezzo congelato pensato per TeamSystem. Gli ordini di prima (anche quelli della versione precedente, con i vecchi
 * campi dei listini nel catalogo, LEGACY_PRICE_FIELDS) non hanno l'avviso (revisione del reparto 17/12/2026;
 * prova tests/prezzo-mancante-interruttore.test.ts). Il laboratorio riceve lo stato senza prezzi (lib/price-privacy.ts),
 * quindi per lui l'avviso non c'è mai.
 */
const ctxOf = (state: State, today?: string): Ctx => ({ state, today, customers: new Map((state.customers ?? []).map(c => [c.id, c])), lots: new Map(state.lots.map(l => [l.id, l])), products: new Map(state.products.map(p => [p.id, p])), pricedSince: state.carichi?.tsPriceEnabled === true && state.products.some(p => Object.keys(productPriceLists(p)).length > 0) ? state.carichi.tsPriceSince : undefined });

/** Mancanze di un ordine (senza quella delle impostazioni, che vale per tutti). */
function orderMancanze({ state, customers, lots, products, today, pricedSince }: Ctx, o: Order, add: (m: Mancanza) => void): void {
  const c = o.customerId ? customers.get(o.customerId) : undefined;
  if (!c) add({ key: `cliente-nuovo:${o.customer.toLocaleLowerCase('it').trim()}`, testo: `Manca ${o.customer} in anagrafica`, dove: { kind: 'cliente', campo: 'code' } });
  else {
    if (!c.code?.trim()) add({ key: `cliente:${c.id}:code`, testo: `Manca il codice cliente TeamSystem di ${c.name}`, dove: { kind: 'cliente', customerId: c.id, campo: 'code' } });
    const missing = customerMissing(c);
    if (missing.includes('partita IVA') && missing.includes('codice fiscale')) add({ key: `cliente:${c.id}:vatNumber`, testo: `Manca la partita IVA o il codice fiscale di ${c.name}`, dove: { kind: 'cliente', customerId: c.id, campo: 'vatNumber' } });
    const sede = missing.filter(x => x in SEDE).map(x => SEDE[x]);
    if (sede.length) add({ key: `cliente:${c.id}:legalAddress`, testo: `Manca nella sede legale di ${c.name}: ${sede.join(', ')}`, dove: { kind: 'cliente', customerId: c.id, campo: 'legalAddress' } });
  }
  if (o.delivery === 'noi') {
    if (!o.deliveryAddress?.trim()) add({ key: `indirizzo:${o.id}`, testo: `Manca l’indirizzo di consegna di ${o.customer}`, dove: { kind: 'cliente', ...(c ? { customerId: c.id } : {}), campo: 'addresses' } });
    // F6: il mezzo vale anche se viene dalle pedane confermate (ultima versione), non solo dal piano di carico.
    // Altrimenti quello proposto (orderVehicle, la regola di vehicleProposal: l'unico mezzo attivo con l'ATP valido).
    // Senza proposta perché l'unico mezzo attivo ha l'ATP scaduto o senza scadenza, la mancanza resta quella dell'ATP di quel
    // mezzo (collaudo dell'unione, difetto 2; prova tests/mezzo-unica-regola.test.ts).
    const loadVehicleId = o.prepared?.loads?.at(-1)?.vehicleId;
    const loadDay = orderLoadDay(o); const day = today && loadDay && loadDay > today ? loadDay : today;
    const active = (state.vehicles ?? []).filter(x => x.active);
    const v = (loadVehicleId ? (state.vehicles ?? []).find(x => x.id === loadVehicleId) : undefined) ?? orderVehicle(state, o, day)
      ?? (active.length === 1 ? active[0] : undefined);
    if (!v) add({ key: `mezzo:${o.id}`, testo: `Manca il mezzo nel piano di carico di ${o.customer}`, dove: { kind: 'mezzo', orderId: o.id } });
    else if (day) {
      const atp = atpStatus(v, day);
      if (atp === 'expired') add({ key: `atp:${v.id}`, testo: `Manca l’ATP valido del mezzo ${v.name}: scaduto il ${dmy(atpExpiryDay(v.atpExpiry!))}, così non parte`, dove: { kind: 'atp', vehicleName: v.name } });
      else if (atp === 'missing') add({ key: `atp:${v.id}`, testo: `Manca la scadenza dell’ATP del mezzo ${v.name}: senza non parte`, dove: { kind: 'atp', vehicleName: v.name } });
    }
  }
  // Conferma del carico (F1b): i pronti salvati da questa versione l'hanno sempre; quelli di prima no.
  if (o.status === 'prepared' && !o.prepared?.confirm) add({ key: `conferma:${o.id}`, testo: `Manca la conferma del carico di ${o.customer}`, dove: { kind: 'conferma', orderId: o.id } });
  if (o.unclear) add({ key: `chiarire:${o.id}`, testo: `Da chiarire: ${o.unclear.row !== undefined ? `riga R${o.unclear.row} di` : 'ordine di'} ${o.customer} (${o.unclear.note})`, dove: { kind: 'conferma', orderId: o.id } });
  for (const b of openBroken(o)) {
    const lot = lots.get(b.lotId); const p = lot ? products.get(lot.productId) : undefined;
    const label = `${p ? `${p.code} ` : ''}lotto ${lot?.code ?? '—'} × ${b.quantity} (cartone rotto)`;
    add({ key: `scarto:${o.id}:${b.n}:${b.lotId}`, testo: b.decide ? `Scarto da registrare dall’amministrazione: ${label}` : `Scarto non registrato: ${label}`, dove: { kind: 'scarto', orderId: o.id, n: b.n, lotId: b.lotId } });
  }
  if (orderPalletsInfo(state, o).stale) add({ key: `pedane:${o.id}`, testo: `Da rifare: le pedane di ${o.customer}`, dove: { kind: 'pedane', orderId: o.id } });
  for (const lotId of lotIdsOf(o)) {
    const lot = lots.get(lotId); if (!lot) continue;
    const p = products.get(lot.productId);
    if (p && !p.code.trim()) add({ key: `articolo:${p.id}`, testo: `Manca il codice dell’articolo ${p.name}`, dove: { kind: 'articolo', itemId: p.id, campo: 'code' } });
    if (!lot.expiry) add({ key: `lotto:${lot.code}`, testo: `Manca il TMC del lotto ${lot.code}`, dove: { kind: 'lotto', lotCode: lot.code } });
  }
  // Prezzo mancante (pezzo G3, caso 37): un articolo dell'ordine senza prezzo congelato. Non blocca niente: nel documento
  // il prezzo lo propone TeamSystem; qui l'importo indicativo resta senza quella riga. Solo per gli ordini creati con
  // l'interruttore acceso (pricedSince, sopra).
  if (pricedSince && o.createdAt && o.createdAt >= pricedSince) {
    const { missing } = orderAmount(o, id => lots.get(id)?.productId);
    if (missing.length && !c) add({ key: `prezzo:${o.id}`, testo: `Manca il prezzo: ${o.customer} non è in anagrafica, l’ordine è senza listino (prezzo mancante, non blocca)`, dove: { kind: 'cliente', campo: 'code' } });
    else for (const productId of missing) {
      const p = products.get(productId);
      add({ key: `prezzo:${o.id}:${productId}`, testo: `Manca il prezzo di ${p?.code ?? 'un articolo'} per ${o.customer} (prezzo mancante, non blocca)`, dove: { kind: 'articolo', itemId: productId, campo: 'listini' } });
    }
  }
  // Collaudo 14/12: finché il cambio non è registrato, nel documento andrebbe il lotto proposto e non quello caricato.
  for (const l of altPending(o)) {
    const lot = lots.get(l.lotId); const p = lot ? products.get(lot.productId) : undefined;
    add({ key: `lotto-preso:${o.id}:${l.lotId}`, testo: `Manca il lotto preso davvero al posto del lotto ${lot?.code ?? '?'}${p?.code ? ` (${p.code})` : ''}`, dove: { kind: 'lottoPreso', orderId: o.id, lotId: l.lotId } });
  }
}

/**
 * Mancanze degli ordini dati, senza doppioni (stesso cliente, stesso lotto, stesso articolo una volta sola). Con `today`
 * controlla anche l'ATP del mezzo al giorno di carico (mai prima di oggi): il server rifiuta la partenza con l'ATP scaduto
 * o senza scadenza, e il documento in TeamSystem non deve nascere per un mezzo che non parte (simulazione lunga, 14/12).
 */
export function tsMancanze(state: State, orderIds: string[], today?: string): Mancanza[] {
  const out = new Map<string, Mancanza>();
  const add = (m: Mancanza) => { if (!out.has(m.key)) out.set(m.key, m); };
  const ctx = ctxOf(state, today); const wanted = new Set(orderIds); let found = false;
  for (const o of state.orders) { if (!wanted.has(o.id)) continue; found = true; orderMancanze(ctx, o, add); }
  if (found && !state.carichi?.tsCustomerCode) add({ key: 'impostazioni:tsCustomerCode', testo: 'Manca la conferma che i codici dei clienti sono quelli di TeamSystem', dove: { kind: 'impostazioni', campo: 'tsCustomerCode' } });
  return [...out.values()];
}

/**
 * Mancanze per la scheda di ogni ordine, con le tabelle di clienti, lotti e articoli fatte una volta sola (l'elenco degli
 * ordini non rilegge tutto per ogni scheda: simulazione lunga, 413 ms con 1.121 ordini). Senza la conferma delle
 * impostazioni: vale per tutti i clienti e si dice una volta, nella finestra TeamSystem (osservatore, 14/12).
 */
export function tsMancanzeDiOrdine(state: State, today?: string): (o: Order) => Mancanza[] {
  const ctx = ctxOf(state, today);
  return o => { const out = new Map<string, Mancanza>(); orderMancanze(ctx, o, m => { if (!out.has(m.key)) out.set(m.key, m); }); return [...out.values()]; };
}
