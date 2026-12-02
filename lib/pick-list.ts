/**
 * Foglio di preparazione di un ordine (M1, solo lettura): le righe ancora da preparare, nell'ordine in cui il
 * magazziniere le trova in cella (area → codice articolo → scadenza), con il titolo grande dell'etichetta del
 * cartone, il lotto deciso dal gestionale (FEFO), la scadenza da cercare e le quantità. Nessun cambio a stato,
 * regole o API. Decisione di Teo: «è importante che gli diamo da cercare il lotto che scade prima».
 */
import { activeOrder, DEFAULT_SHELF_LIFE_MONTHS, labelExpiryText, labelsFor, productionExpiry, type Lot, type Order, type Session, type State } from './domain.ts';

export type PickRow = {
  lotId: string;
  productId: string;
  /** Codice articolo, come stampato sul cartone. */
  code: string;
  /** Titolo grande dell'etichetta del cartone (modello delle lavorazioni del lotto, oppure del catalogo). */
  title?: string;
  /** Altri titoli usati dalle lavorazioni dello stesso lotto: «etichette diverse». */
  otherTitles?: string[];
  /** Nome dell'articolo nel gestionale (testo secondario). */
  name: string;
  lot: string;
  /** Scadenza del lotto come si stampa sull'etichetta (gg/mm/aaaa); vuota se il lotto non ha scadenza. */
  expiry: string;
  /**
   * Scadenze stampate a mano sui cartoni diverse da quella del lotto: modello con una durata diversa da quella della
   * scheda (voce «bloccata» nel catalogo, stampata da ZebraDesigner) → giorno di produzione + mesi del modello.
   */
  cartonExpiry?: string[];
  /** Prima riga dell'articolo nel foglio: il lotto che scade prima. */
  firstOfArticle: boolean;
  area: string;
  /** Quantità da preparare (richiesto − partito), nell'unità dell'articolo. */
  quantity: number;
  unit: string;
  /** Cartoni interi della riga: la quantità se l'unità è CRT, altrimenti quantità ÷ unità per cartone. */
  cartons: number;
  /** Pezzi sciolti oltre i cartoni interi (solo per unità diverse da CRT). */
  loose: number;
  /** Un lotto più vecchio dello stesso articolo, non scaduto e senza merce libera, è prenotato da un altro ordine aperto. */
  olderNote?: string;
};

/** Per la copia dell'ufficio: un lotto dello stesso articolo che scade prima di uno assegnato ma non è sul foglio, con i motivi e le quantità. */
export type OlderLot = { productId: string; code: string; name: string; lot: string; expiry: string; area: string; quantity: number; unit: string; reason: string };

export type PickList = { rows: PickRow[]; totalRows: number; totalCartons: number; totalLoose: number; olderUnassigned: OlderLot[] };

/** Id corto dell'ordine, come sulla scheda dell'ordine. */
export const shortOrderId = (id: string) => id.slice(0, 8).toUpperCase();

/**
 * Consegna o ritiro, in grande sul foglio. Finché l'ordine non ha la scelta «La consegniamo noi / Ritira il
 * cliente» (PR 2 Clienti) il foglio mostra la destinazione dell'ordine: si cambia solo qui.
 */
export function pickDelivery(order: Order): string { return order.destination; }

/**
 * Data dell'ordine (decisione di Teo: «Data consigliata», facoltativa; il giorno vero lo sceglie il magazziniere).
 * Letta così compila sia con `date` obbligatoria sia con `date` facoltativa.
 */
export function orderDate(order: Order): string | undefined {
  const value = (order as { date?: unknown }).date;
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}
/** Testo della data sul foglio e sul cartello: «Data consigliata: gg/mm» oppure «Senza data». */
export function pickDateText(order: Order): string {
  const day = orderDate(order);
  return day ? `Data consigliata: ${day.slice(8, 10)}/${day.slice(5, 7)}` : 'Senza data';
}
/**
 * Ordini di «Stampa fogli di oggi, domani e senza data»: da preparare, con data fino a domani (anche in ritardo)
 * oppure senza data. Prima quelli con la data (dalla più vicina), poi quelli senza; a parità per cliente.
 */
export function pickBatch(orders: Order[], tomorrow: string): Order[] {
  const key = (o: Order) => orderDate(o) ?? '9999-12-31';
  return orders.filter(o => o.status === 'reserved' && (!orderDate(o) || orderDate(o)! <= tomorrow))
    .sort((a, b) => key(a).localeCompare(key(b)) || a.customer.localeCompare(b.customer, 'it'));
}

const isCrt = (unit: string) => unit.trim().toUpperCase() === 'CRT';
const cmp = (a: string, b: string) => a.localeCompare(b, 'it', { numeric: true, sensitivity: 'base' });
const open = (line: Order['lines'][number]) => line.quantity - line.shipped;

/** Righe aperte di un ordine (richiesto − partito > 0), ordinate per area, codice articolo e scadenza (prima quella che scade prima). */
export function pickList(state: State, order: Order, today: string): PickList {
  const lots = new Map(state.lots.map(l => [l.id, l]));
  const products = new Map(state.products.map(p => [p.id, p]));
  const labels = new Map((state.labels ?? []).map(l => [l.id, l]));
  // Prenotazioni aperte di tutti gli ordini aperti (questo compreso), per lotto e per ordine.
  const reserved = new Map<string, Map<string, number>>();
  for (const o of state.orders) {
    if (!activeOrder(o)) continue;
    for (const line of o.lines) {
      const q = open(line); if (q <= 0) continue;
      const byOrder = reserved.get(line.lotId) ?? new Map<string, number>(); byOrder.set(o.id, (byOrder.get(o.id) ?? 0) + q); reserved.set(line.lotId, byOrder);
    }
  }
  const reservedTotal = (lotId: string) => [...(reserved.get(lotId)?.values() ?? [])].reduce((t, q) => t + q, 0);
  const reservedByOthers = (lotId: string) => [...(reserved.get(lotId)?.entries() ?? [])].filter(([id]) => id !== order.id);
  /** Merce libera di un lotto: presente − bloccata − prenotata da tutti gli ordini aperti; zero se scaduto. */
  const freeOf = (l: Lot) => l.expiry && l.expiry < today ? 0 : Math.max(0, l.quantity - l.blocked - reservedTotal(l.id));
  // Lavorazioni di un lotto: per identità (articolo, codice, scadenza), così vale anche dopo uno spostamento d'area.
  const runsOf = (l: Lot): Session[] => state.sessions
    .filter(s => s.label && (s.loadedLotId === l.id || (s.productId === l.productId && s.lotCode === l.code && s.expiry === l.expiry)))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const rows: Omit<PickRow, 'firstOfArticle'>[] = [];
  for (const line of order.lines) {
    const quantity = open(line);
    if (quantity <= 0) continue;
    const lot = lots.get(line.lotId);
    const product = lot ? products.get(lot.productId) : undefined;
    const unit = product?.unit ?? '';
    const perBox = Math.max(1, product?.unitsPerBox ?? 1);
    const crt = isCrt(unit);
    const expiry = lot?.expiry ? labelExpiryText(lot.expiry) : '';
    const runs = lot ? runsOf(lot) : [];
    // Titoli delle lavorazioni del lotto (dalla più recente); senza lavorazioni, il primo del catalogo con un titolo.
    const runTitles = [...new Set(runs.map(s => labels.get(s.label!.templateId)?.title).filter((t): t is string => Boolean(t)))];
    const title = runTitles[0] ?? (product ? labelsFor(state, product.code).find(l => l.title)?.title : undefined);
    // Scadenza sui cartoni stampati a mano: solo con un modello che ha una durata diversa da quella della scheda.
    const months = product?.shelfLifeMonths ?? DEFAULT_SHELF_LIFE_MONTHS;
    const cartonExpiry = [...new Set(runs.flatMap(s => {
      const template = labels.get(s.label!.templateId);
      if (!template?.expiryMonths || template.expiryMonths === months) return [];
      const printed = labelExpiryText(productionExpiry(s.day, template.expiryMonths));
      return printed === expiry ? [] : [printed];
    }))];
    let olderNote: string | undefined;
    if (lot?.expiry) {
      const older = state.lots
        .filter(l => l.id !== lot.id && l.productId === lot.productId && l.expiry && l.expiry < lot.expiry && l.expiry >= today && freeOf(l) === 0 && reservedByOthers(l.id).length)
        .sort((a, b) => a.expiry.localeCompare(b.expiry))[0];
      if (older) olderNote = `lotto più vecchio già prenotato (ordine ${shortOrderId(reservedByOthers(older.id)[0][0])})`;
    }
    rows.push({
      lotId: line.lotId,
      productId: lot?.productId ?? '',
      code: product?.code ?? '—',
      ...(title ? { title } : {}),
      ...(runTitles.length > 1 ? { otherTitles: runTitles.slice(1) } : {}),
      name: product?.name ?? 'Articolo non disponibile',
      lot: lot?.code ?? '—',
      expiry,
      ...(cartonExpiry.length ? { cartonExpiry } : {}),
      area: lot?.area ?? '',
      quantity, unit,
      cartons: crt ? quantity : Math.floor(quantity / perBox),
      loose: crt ? 0 : quantity % perBox,
      ...(olderNote ? { olderNote } : {}),
    });
  }
  const iso = (gma: string) => gma ? gma.split('/').reverse().join('-') : '9999-12-31';
  rows.sort((a, b) => cmp(a.area, b.area) || cmp(a.code, b.code) || iso(a.expiry).localeCompare(iso(b.expiry)) || cmp(a.lot, b.lot));
  // «SCADE PRIMA»: la riga dell'articolo con la scadenza più vicina (a parità, la prima del foglio).
  const firstRow = new Map<string, number>();
  rows.forEach((r, i) => { const key = r.productId || r.lotId; const at = firstRow.get(key); if (at === undefined || iso(r.expiry) < iso(rows[at].expiry)) firstRow.set(key, i); });
  const done: PickRow[] = rows.map((r, i) => ({ ...r, firstOfArticle: firstRow.get(r.productId || r.lotId) === i }));
  // Copia dell'ufficio: lotti presenti dello stesso articolo, non sul foglio, che scadono prima di un lotto ancora da preparare.
  const assigned = new Set(order.lines.filter(l => open(l) > 0).map(l => l.lotId));
  const latest = new Map<string, string>();
  for (const id of assigned) { const l = lots.get(id); if (l?.expiry && (!latest.has(l.productId) || l.expiry > latest.get(l.productId)!)) latest.set(l.productId, l.expiry); }
  const olderUnassigned: OlderLot[] = state.lots
    .filter(l => !assigned.has(l.id) && l.quantity > 0 && l.expiry && latest.has(l.productId) && l.expiry < latest.get(l.productId)!)
    .map(l => {
      const product = products.get(l.productId); const unit = product?.unit ?? '';
      const reasons: string[] = [];
      if (l.expiry < today) reasons.push(`${l.quantity} scaduti`);
      else {
        const free = freeOf(l);
        if (free > 0) reasons.push(`${free} liberi: arrivati o liberati dopo l’ordine`);
        for (const [id, q] of reservedByOthers(l.id)) reasons.push(`${q} prenotati dall'ordine ${shortOrderId(id)}`);
        if (l.blocked > 0) reasons.push(`${l.blocked} bloccati`);
      }
      return { productId: l.productId, code: product?.code ?? '—', name: product?.name ?? 'Articolo non disponibile', lot: l.code, expiry: labelExpiryText(l.expiry), area: l.area, quantity: l.quantity, unit, reason: reasons.join('; ') };
    })
    .sort((a, b) => cmp(a.code, b.code) || a.expiry.split('/').reverse().join('-').localeCompare(b.expiry.split('/').reverse().join('-')) || cmp(a.lot, b.lot) || cmp(a.area, b.area));
  return { rows: done, totalRows: done.length, totalCartons: done.reduce((t, r) => t + r.cartons, 0), totalLoose: done.reduce((t, r) => t + r.loose, 0), olderUnassigned };
}

/** Righe per pagina del foglio (A4 verticale, righe ad altezza fissa) e righe sull'ultima pagina, che ha il controllo finale. */
export const PICK_ROWS_PER_PAGE = 4;
export const PICK_ROWS_LAST_PAGE = 2;
/** Righe dell'allegato per l'ufficio (lotti più vecchi non assegnati) per pagina. */
export const PICK_OLDER_PER_PAGE = 10;

/**
 * Divisione in pagine fatta dal programma, non dal browser: ogni pagina al massimo `perPage` righe, l'ultima al
 * massimo `lastPage` (lascia il posto al controllo finale) e almeno una riga. Restituisce gli indici delle righe.
 */
export function pickPages(count: number, perPage = PICK_ROWS_PER_PAGE, lastPage = PICK_ROWS_LAST_PAGE): number[][] {
  const pages: number[][] = [];
  let next = 0; let remaining = count;
  while (remaining > lastPage) {
    const take = Math.min(perPage, remaining - 1);
    pages.push(Array.from({ length: take }, (_, i) => next + i)); next += take; remaining -= take;
  }
  pages.push(Array.from({ length: remaining }, (_, i) => next + i));
  return pages;
}

/**
 * Carattere (pt) perché un testo stia su una riga sola in una colonna larga `widthMm`: al massimo `max`, al minimo
 * `min`. Stima prudente della larghezza media di un carattere maiuscolo o di una cifra: 0,6 em.
 */
export function fitPt(text: string, widthMm: number, max = 30, min = 14): number {
  const mmPerPt = 0.3528; const em = 0.6;
  const pt = Math.floor(widthMm / (Math.max(1, [...text].length) * em * mmPerPt));
  return Math.max(min, Math.min(max, pt));
}
