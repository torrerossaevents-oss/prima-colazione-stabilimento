/**
 * «Ordini e disponibilità» (richiesta di Teo del 02/12/2026, passo 1): per ogni articolo, quanto è prenotato
 * dagli ordini aperti, per giorno di consegna, accanto a presenti e disponibili. Solo lettura: non cambia lo
 * stato e non chiama il server; tutti i numeri del magazzino vengono da una sola stockIndex(state, today),
 * così sono gli stessi di Magazzino. Passo 2 (B12): colonna «Da produrre», la parte degli ordini aperti senza lotto
 * (non prenotata), residui compresi, con cliente e uscita. Riporti (PR F, F18, 14/12/2026): la merce messa da parte
 * per il prossimo ordine del cliente (state.carryovers) si vede solo come informazione, «in attesa del prossimo ordine»;
 * non entra in «Da produrre» finché non entra nel nuovo ordine (fatto fisso di Teo; tests/order-demand-carry.test.ts).
 */
import { activeOrder, activeSession, addDays, nextShipmentNumber, orderWaitsProduction, stockIndex, type Order, type State } from './domain.ts';

export type DemandBand = 'ritardo' | 'oggi' | 'domani' | 'fra2e7' | 'oltre' | 'senzaData';
export const DEMAND_BANDS: DemandBand[] = ['ritardo', 'oggi', 'domani', 'fra2e7', 'oltre', 'senzaData'];

/**
 * Data dell'ordine, se c'è. Decisione di Teo del 02/12/2026: la data diventa facoltativa («data consigliata»,
 * il giorno vero lo sceglie il magazziniere). Letta da qui sia prima sia dopo che il tipo `Order.date` diventi
 * facoltativo: un ordine senza data (assente o vuota) va nella colonna «Senza data».
 */
export function orderDate(order: { date?: string | null }): string | undefined {
  return order.date ? order.date : undefined;
}

/** Fascia della data di consegna, in giorni di calendario rispetto a `today` (stesso giorno dell'app). */
export function deliveryBand(date: string | undefined, today: string): DemandBand {
  if (!date) return 'senzaData';
  if (date < today) return 'ritardo';
  if (date === today) return 'oggi';
  if (date === addDays(today, 1)) return 'domani';
  if (date <= addDays(today, 7)) return 'fra2e7';
  return 'oltre';
}

const shortDate = (d: string) => new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'Europe/Rome' }).format(new Date(d + 'T12:00:00Z'));

/**
 * Testo della data dell'ordine. La data è una «data consigliata» (decisione di Teo del 02/12/2026: il giorno
 * vero lo sceglie il magazziniere), quindi vale per consegne e ritiri: Oltre la data consigliata / Consigliato
 * oggi / Consigliato domani / Consigliato + giorno; «Senza data» se manca.
 */
export function deliveryLabel(order: { status: Order['status']; date?: string | null; documents?: Order['documents'] }, today: string): { label: string; tone: 'red' | 'amber' | 'blue' | 'gray' } {
  // Giro 2 (punto 2): una consegna non riuscita non è una consegna fatta.
  if (order.documents?.some(d => d.quantities?.length && d.failed)) return { label: 'Consegna non riuscita', tone: 'red' };
  if (order.status === 'dispatched') return { label: 'Consegnato', tone: 'gray' };
  if (order.status === 'cancelled') return { label: 'Annullato', tone: 'gray' };
  const date = orderDate(order);
  if (!date) return { label: 'Senza data', tone: 'gray' };
  if (date < today) return { label: 'Oltre la data consigliata', tone: 'red' };
  if (date === today) return { label: 'Consigliato oggi', tone: 'amber' };
  if (date === addDays(today, 1)) return { label: 'Consigliato domani', tone: 'blue' };
  return { label: 'Consigliato ' + shortDate(date), tone: 'gray' };
}

const STATUS_NAMES: Record<string, string> = { reserved: 'Da preparare', prepared: 'Pronto', partial: 'Parziale' };

export type OrderDemandLot = { lotId: string; codice: string; scadenza: string; area: string; residuo: number };
/** `data` vuota = ordine senza data (colonna «Senza data»). */
/** residuo: prenotato da consegnare (con lotto); daProdurre: la parte senza lotto; uscita: la prossima uscita dell'ordine. */
export type OrderDemandOrder = { orderId: string; cliente: string; destinazione: string; data: string; consegna: string; stato: string; residuo: number; daProdurre: number; uscita: number; lotti: OrderDemandLot[] };
export type ReservedOnExpired = { lotId: string; lotto: string; scadenza: string; orderId: string; quantita: number };
export type ExpiresBeforeDelivery = { lotId: string; lotto: string; scadenza: string; orderId: string; dataOrdine: string; quantita: number };
export type OrderDemandRow = {
  productId: string; codice: string; nome: string; unita: string; unitsPerBox: number;
  fasce: Record<DemandBand, number>; totale: number;
  /** Passo 2: somma del «da produrre» degli ordini aperti (non prenotato, fuori da fasce e totale). */
  daProdurre: number;
  /** F18: quantità dei riporti in attesa del prossimo ordine (solo informazione, fuori da daProdurre). */
  inAttesaRiporto: number;
  /** F18: quante volte è stata riportata la merce in attesa (il massimo di times; 0 senza riporti). */
  riportatoVolte: number;
  presenti: number; prenotati: number; disponibili: number; bloccati: number; scaduti: number;
  minStock: number; sottoScorta: boolean; primaConsegna: string | null; lavorazioneAperta: boolean;
  ordini: OrderDemandOrder[];
  avvisi: { prenotatiSuScaduti: ReservedOnExpired[]; scadePrimaDellaConsegna: ExpiresBeforeDelivery[] };
};

/** Righe per articolo: quelli con residuo da consegnare o con riporti in attesa, più i finiti sotto la scorta minima anche senza ordini. */
export function orderDemand(state: State, today: string): OrderDemandRow[] {
  const index = stockIndex(state, today);
  const lots = new Map(state.lots.map(l => [l.id, l]));
  const products = new Map(state.products.map(p => [p.id, p]));
  const session = activeSession(state);
  const rows = new Map<string, OrderDemandRow>();
  const undated = new Set<string>();
  const rowFor = (productId: string): OrderDemandRow | undefined => {
    const existing = rows.get(productId); if (existing) return existing;
    const p = products.get(productId); if (!p) return undefined;
    const t = index.totals(productId);
    const row: OrderDemandRow = {
      productId, codice: p.code, nome: p.name, unita: p.unit, unitsPerBox: p.unitsPerBox,
      fasce: { ritardo: 0, oggi: 0, domani: 0, fra2e7: 0, oltre: 0, senzaData: 0 }, totale: 0, daProdurre: 0, inAttesaRiporto: 0, riportatoVolte: 0,
      presenti: t.present, prenotati: t.reserved, disponibili: t.available, bloccati: t.blocked, scaduti: t.expired,
      minStock: p.minStock, sottoScorta: p.minStock > 0 && t.available < p.minStock, primaConsegna: null,
      lavorazioneAperta: session?.productId === productId, ordini: [], avvisi: { prenotatiSuScaduti: [], scadePrimaDellaConsegna: [] },
    };
    rows.set(productId, row); return row;
  };
  for (const order of state.orders) {
    if (!activeOrder(order)) continue;
    const date = orderDate(order);
    const perProduct = new Map<string, OrderDemandOrder>();
    const entryFor = (row: OrderDemandRow): OrderDemandOrder => {
      let entry = perProduct.get(row.productId);
      if (!entry) { entry = { orderId: order.id, cliente: order.customer, destinazione: order.destination, data: date ?? '', consegna: deliveryLabel(order, today).label, stato: orderWaitsProduction(order) ? 'In attesa di produzione' : STATUS_NAMES[order.status] ?? order.status, residuo: 0, daProdurre: 0, uscita: order.prepared?.n ?? nextShipmentNumber(order), lotti: [] }; perProduct.set(row.productId, entry); row.ordini.push(entry); }
      return entry;
    };
    for (const line of order.lines) {
      const open = line.quantity - line.shipped; if (open <= 0) continue;
      const lot = lots.get(line.lotId); if (!lot) continue; // lotto non trovato: riga saltata senza errore
      const row = rowFor(lot.productId); if (!row) continue;
      row.fasce[deliveryBand(date, today)] += open; row.totale += open;
      if (date && (!row.primaConsegna || date < row.primaConsegna)) row.primaConsegna = date;
      if (!date) undated.add(row.productId);
      const entry = entryFor(row);
      entry.residuo += open;
      entry.lotti.push({ lotId: lot.id, codice: lot.code, scadenza: lot.expiry, area: lot.area, residuo: open });
      if (index.lot(lot.id).expired) row.avvisi.prenotatiSuScaduti.push({ lotId: lot.id, lotto: lot.code, scadenza: lot.expiry, orderId: order.id, quantita: open });
      else if (date && lot.expiry && today <= lot.expiry && lot.expiry < date) row.avvisi.scadePrimaDellaConsegna.push({ lotId: lot.id, lotto: lot.code, scadenza: lot.expiry, orderId: order.id, dataOrdine: date, quantita: open });
    }
    for (const x of order.toProduce ?? []) {
      const row = rowFor(x.productId); if (!row) continue;
      row.daProdurre += x.quantity; entryFor(row).daProdurre += x.quantity;
      if (date && (!row.primaConsegna || date < row.primaConsegna)) row.primaConsegna = date;
      if (!date) undated.add(row.productId);
    }
  }
  // Riporti in attesa (F18): solo informazione; un articolo con soli riporti ha la riga, in fondo come i «sotto scorta».
  for (const c of state.carryovers ?? []) {
    const row = rowFor(c.productId); if (!row) continue;
    row.inAttesaRiporto += c.quantity; row.riportatoVolte = Math.max(row.riportatoVolte, c.times);
  }
  // Articoli finiti sotto la scorta minima, anche senza ordini (più stretto dell'elenco «sotto scorta» di Panoramica).
  for (const p of state.products) if (p.kind === 'finished' && p.minStock > 0 && index.totals(p.id).available < p.minStock) rowFor(p.id);
  for (const row of rows.values()) {
    // Prima gli ordini con la data (dalla più vicina), poi quelli senza data; a parità, per cliente.
    row.ordini.sort((a, b) => (a.data ? 0 : 1) - (b.data ? 0 : 1) || a.data.localeCompare(b.data) || a.cliente.localeCompare(b.cliente, 'it'));
    for (const o of row.ordini) o.lotti.sort((a, b) => (a.scadenza || '9999-12-31').localeCompare(b.scadenza || '9999-12-31') || a.codice.localeCompare(b.codice));
  }
  // Articoli con ordini datati (dalla prima consegna), poi quelli con soli ordini senza data, in fondo i soli «sotto scorta».
  const rank = (r: OrderDemandRow) => r.primaConsegna ? 0 : undated.has(r.productId) ? 1 : 2;
  return [...rows.values()].sort((a, b) => rank(a) - rank(b) || (a.primaConsegna ?? '').localeCompare(b.primaConsegna ?? '') || a.codice.localeCompare(b.codice));
}

/** Frase in cima a «Ordini e disponibilità» (testo di main 8e04a3f). */
export const DEMAND_INTRO = 'Ogni ordine qui sotto ha già la sua merce prenotata in magazzino, salvo i lotti con un avviso di scadenza. «Disponibili» è la merce che resta libera per nuovi ordini: non va tolta dai prenotati. «Da produrre» è la parte degli ordini che manca: non è prenotata e la prende da sola la merce valida che entra, prima agli ordini con la data consigliata più vicina.';
/**
 * Con la spiegazione dei riporti (F18) solo se in tabella c'è un riporto in attesa (revisione del reparto 17/12, punto 1):
 * con l'interruttore spento e nessun riporto la pagina è identica a main (prova in tests/order-demand-carry.test.ts).
 */
export function demandIntro(rows: Pick<OrderDemandRow, 'inAttesaRiporto'>[]): string {
  return rows.some(r => r.inAttesaRiporto > 0) ? `${DEMAND_INTRO} «In attesa del prossimo ordine» è la merce che un cliente riceverà con il suo prossimo ordine: non è ancora da produrre e lo diventa quando l’ordine arriva.` : DEMAND_INTRO;
}

/** Cartoni interi dalle unità dell'articolo: per eccesso per quanto va consegnato, per difetto per quanto c'è. */
export function cartons(quantity: number, unitsPerBox: number, mode: 'up' | 'down'): number | null {
  if (!(unitsPerBox > 1)) return null;
  return mode === 'up' ? Math.ceil(quantity / unitsPerBox) : Math.floor(quantity / unitsPerBox);
}
