/**
 * Foglio di preparazione di un ordine (M1, solo lettura): le righe ancora da preparare, nell'ordine in cui il
 * magazziniere le trova in cella (area → codice articolo → scadenza), con il titolo grande dell'etichetta del
 * cartone, il lotto deciso dal gestionale (FEFO), la scadenza da cercare e le quantità. Nessun cambio a stato,
 * regole o API. Decisione di Teo: «è importante che gli diamo da cercare il lotto che scade prima».
 */
import { activeOrder, labelExpiryText, labelsFor, type Order, type State } from './domain.ts';

export type PickRow = {
  lotId: string;
  productId: string;
  /** Codice articolo, come stampato sul cartone. */
  code: string;
  /** Titolo grande dell'etichetta del cartone (modello della lavorazione che ha prodotto il lotto, oppure del catalogo). */
  title?: string;
  /** Nome dell'articolo nel gestionale (testo secondario). */
  name: string;
  lot: string;
  /** Scadenza del lotto come si stampa sull'etichetta (gg/mm/aaaa); vuota se il lotto non ha scadenza. */
  expiry: string;
  /** Scadenza stampata sui cartoni dalla lavorazione, se diversa da quella del lotto (es. cartoni di ZebraDesigner). */
  cartonExpiry?: string;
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
  /** Un lotto più vecchio dello stesso articolo, non scaduto e non bloccato, è prenotato da un altro ordine aperto. */
  olderNote?: string;
};

/** Per la copia dell'ufficio: un lotto dello stesso articolo che scade prima di uno assegnato ma non è sul foglio, con il motivo. */
export type OlderLot = { productId: string; code: string; name: string; lot: string; expiry: string; area: string; quantity: number; unit: string; reason: string };

export type PickList = { rows: PickRow[]; totalRows: number; totalCartons: number; totalLoose: number; olderUnassigned: OlderLot[] };

/** Id corto dell'ordine, come sulla scheda dell'ordine. */
export const shortOrderId = (id: string) => id.slice(0, 8).toUpperCase();

/**
 * Consegna o ritiro, in grande sul foglio. Finché l'ordine non ha la scelta «La consegniamo noi / Ritira il
 * cliente» (PR 2 Clienti) il foglio mostra la destinazione dell'ordine: si cambia solo qui.
 */
export function pickDelivery(order: Order): string { return order.destination; }

const isCrt = (unit: string) => unit.trim().toUpperCase() === 'CRT';
const cmp = (a: string, b: string) => a.localeCompare(b, 'it', { numeric: true, sensitivity: 'base' });

/** Righe aperte di un ordine (richiesto − partito > 0), ordinate per area, codice articolo e scadenza (prima quella che scade prima). */
export function pickList(state: State, order: Order, today: string): PickList {
  const lots = new Map(state.lots.map(l => [l.id, l]));
  const products = new Map(state.products.map(p => [p.id, p]));
  const labels = new Map((state.labels ?? []).map(l => [l.id, l]));
  // Prenotazioni degli ALTRI ordini aperti, per lotto: quantità e id del primo ordine.
  const reservedBy = new Map<string, { orderId: string; quantity: number }>();
  for (const o of state.orders) {
    if (o.id === order.id || !activeOrder(o)) continue;
    for (const line of o.lines) {
      const open = line.quantity - line.shipped; if (open <= 0) continue;
      const prev = reservedBy.get(line.lotId);
      reservedBy.set(line.lotId, { orderId: prev?.orderId ?? o.id, quantity: (prev?.quantity ?? 0) + open });
    }
  }
  const lastSession = (lotId: string) => state.sessions.filter(s => s.loadedLotId === lotId && s.label).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  const titleOf = (lotId: string, code: string): string | undefined => {
    // Il modello della lavorazione che ha caricato il lotto (la più recente), poi il primo del catalogo con un titolo.
    const session = lastSession(lotId);
    const fromSession = session?.label ? labels.get(session.label.templateId)?.title : undefined;
    return fromSession || labelsFor(state, code).find(l => l.title)?.title || undefined;
  };
  const rows: Omit<PickRow, 'firstOfArticle'>[] = [];
  for (const line of order.lines) {
    const quantity = line.quantity - line.shipped;
    if (quantity <= 0) continue;
    const lot = lots.get(line.lotId);
    const product = lot ? products.get(lot.productId) : undefined;
    const unit = product?.unit ?? '';
    const perBox = Math.max(1, product?.unitsPerBox ?? 1);
    const crt = isCrt(unit);
    const expiry = lot?.expiry ? labelExpiryText(lot.expiry) : '';
    const printed = lot ? lastSession(lot.id)?.label?.expiryText : undefined;
    let olderNote: string | undefined;
    if (lot?.expiry) {
      const older = state.lots
        .filter(l => l.id !== lot.id && l.productId === lot.productId && l.expiry && l.expiry < lot.expiry && l.expiry >= today && l.quantity - l.blocked > 0 && reservedBy.has(l.id))
        .sort((a, b) => a.expiry.localeCompare(b.expiry))[0];
      if (older) olderNote = `lotto più vecchio già prenotato (ordine ${shortOrderId(reservedBy.get(older.id)!.orderId)})`;
    }
    rows.push({
      lotId: line.lotId,
      productId: lot?.productId ?? '',
      code: product?.code ?? '—',
      title: product ? titleOf(line.lotId, product.code) : undefined,
      name: product?.name ?? 'Articolo non disponibile',
      lot: lot?.code ?? '—',
      expiry,
      ...(printed && printed !== expiry ? { cartonExpiry: printed } : {}),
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
  // Copia dell'ufficio: lotti presenti dello stesso articolo, non sul foglio, che scadono prima di un lotto assegnato.
  const assigned = new Set(order.lines.map(l => l.lotId));
  const latest = new Map<string, string>();
  for (const id of assigned) { const l = lots.get(id); if (l?.expiry && (!latest.has(l.productId) || l.expiry > latest.get(l.productId)!)) latest.set(l.productId, l.expiry); }
  const olderUnassigned: OlderLot[] = state.lots
    .filter(l => !assigned.has(l.id) && l.quantity > 0 && l.expiry && latest.has(l.productId) && l.expiry < latest.get(l.productId)!)
    .map(l => {
      const product = products.get(l.productId);
      const reasons: string[] = [];
      if (l.expiry < today) reasons.push('scaduto');
      if (l.blocked > 0) reasons.push(l.blocked >= l.quantity ? 'bloccato' : `${l.blocked} bloccati`);
      const reserved = reservedBy.get(l.id);
      if (reserved) reasons.push(`prenotato dall'ordine ${shortOrderId(reserved.orderId)}`);
      if (!reasons.length) reasons.push('libero: arrivato o liberato dopo l’ordine');
      return { productId: l.productId, code: product?.code ?? '—', name: product?.name ?? 'Articolo non disponibile', lot: l.code, expiry: labelExpiryText(l.expiry), area: l.area, quantity: l.quantity, unit: product?.unit ?? '', reason: reasons.join(', ') };
    })
    .sort((a, b) => cmp(a.code, b.code) || a.expiry.split('/').reverse().join('-').localeCompare(b.expiry.split('/').reverse().join('-')) || cmp(a.lot, b.lot));
  return { rows: done, totalRows: done.length, totalCartons: done.reduce((t, r) => t + r.cartons, 0), totalLoose: done.reduce((t, r) => t + r.loose, 0), olderUnassigned };
}

/** Righe per pagina del foglio (A4 verticale, righe ad altezza fissa) e righe sull'ultima pagina, che ha il controllo finale. */
export const PICK_ROWS_PER_PAGE = 4;
export const PICK_ROWS_LAST_PAGE = 2;
/** Righe dell'allegato per l'ufficio (lotti più vecchi non assegnati) per pagina. */
export const PICK_OLDER_PER_PAGE = 12;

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
