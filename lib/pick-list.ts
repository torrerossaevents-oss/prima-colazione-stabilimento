/**
 * Foglio di preparazione di un ordine (M1, solo lettura): le righe ancora da preparare, per codice articolo e poi
 * per scadenza (prima quella che scade prima), con l'area scritta su ogni riga, il titolo grande dell'etichetta del
 * cartone, il lotto deciso dal gestionale (FEFO) e le quantità. Nessun cambio a stato, regole o API.
 * Decisione di Teo: «è importante che gli diamo da cercare il lotto che scade prima».
 */
import { activeOrder, labelExpiryText, labelsFor, lastExitPrepared, nextShipmentNumber, openOrderLines, orderDateText, orderSheetCode, orderShipments, orderWaitsProduction, planMark, stockIndex, toProduceShown, type Lot, type Order, type Session, type State } from './domain.ts';
import { itemsOfOrder, shipmentPalletPlan } from './pallet-config.ts';
import { palletSummaryText, type Pallet, type PalletPlan } from './pallet-plan.ts';

export type PickRow = {
  lotId: string;
  productId: string;
  /** Codice articolo, come stampato sul cartone. */
  code: string;
  /** Titolo grande dell'etichetta del cartone (modello delle lavorazioni del lotto, oppure l'unico titolo del catalogo). */
  title?: string;
  /** Altri titoli usati dalle lavorazioni dello stesso lotto: «etichette diverse». */
  otherTitles?: string[];
  /** Nessuna lavorazione trovata e più titoli nel catalogo per l'articolo: «titolo non certo: …». */
  uncertainTitles?: string[];
  /** Nome dell'articolo nel gestionale (testo secondario). */
  name: string;
  lot: string;
  /** Scadenza del lotto come si stampa sull'etichetta (gg/mm/aaaa); vuota se il lotto non ha scadenza. */
  expiry: string;
  /** Lotto scaduto oggi: non si prepara, si avvisa l'ufficio. */
  expired: boolean;
  /** Prima riga dell'articolo con una scadenza valida: il lotto che scade prima. */
  firstOfArticle: boolean;
  area: string;
  /** Quantità da preparare (richiesto − partito), nell'unità dell'articolo. */
  quantity: number;
  unit: string;
  /** Cartoni interi della riga: la quantità se l'unità è CRT, altrimenti quantità ÷ unità per cartone. */
  cartons: number;
  /** Unità sciolte oltre i cartoni interi (solo per unità diverse da CRT). */
  loose: number;
  /** Un lotto più vecchio dello stesso articolo, non scaduto e senza merce libera, è prenotato da un altro ordine aperto. */
  olderNote?: string;
  /** Uscite parziali: all'uscita precedente di questa riga mancavano dei cartoni in cella (motivo «mancano»). */
  missingNote?: string;
};
/** Uscita del foglio (uscite parziali): n e le partenze già registrate, con data, riferimento e totale per unità. */
export type PickExit = { n: number; previous: { n: number; at: string; reference: string; totals: LooseTotal[] }[] };

/** Per la copia dell'ufficio: un lotto dello stesso articolo che scade prima di uno assegnato ma non è sul foglio, con i motivi e le quantità. */
export type OlderLot = { productId: string; code: string; name: string; lot: string; expiry: string; area: string; quantity: number; unit: string; reason: string };

/** Sciolti per unità: unità diverse non si sommano. */
export type LooseTotal = { unit: string; quantity: number };
/**
 * Totali del foglio: righe, cartoni e sciolti SOLO delle righe da preparare. Le righe di lotti scaduti (da non
 * preparare) sono a parte, con la quantità per unità.
 */
/** Parte «da produrre» dell'ordine (passo 2): articolo e quantità, senza lotto. Sul foglio: «DA PRODURRE – NON PREPARARE». */
export type PickToProduce = { code: string; name: string; quantity: number; unit: string };
/**
 * toProduce: riquadro «DA PRODURRE – NON PREPARARE» (B9); partOnly: intestazione «PARTE SOLO QUESTO» solo con «Parte
 * subito» scelto davvero (E1; con la scelta ancora da fare no); sheetCode: codice del foglio (B7), stampato sul foglio e sul cartello e salvato nel promemoria di stampa.
 */
export type PickList = { rows: PickRow[]; totalRows: number; totalCartons: number; loose: LooseTotal[]; expiredRows: number; expired: LooseTotal[]; olderUnassigned: OlderLot[]; exit: PickExit; toProduce: PickToProduce[]; partOnly: boolean; sheetCode: string };
/** Righe in più nella testa del foglio: «PARTE SOLO QUESTO» e «RESIDUO – già partiti …» (dall'uscita 2). */
export const headExtraLines = (list: Pick<PickList, 'partOnly' | 'exit'>) => (list.partOnly ? 1 : 0) + (list.exit.n > 1 && list.exit.previous.length ? 1 : 0);
/** Codice del foglio come si stampa (B7): «Codice foglio 7KQ3». */
export const orderSheetCodeText = (list: Pick<PickList, 'sheetCode'>) => `Codice foglio ${list.sheetCode}`;
/** Intestazione del foglio di un ordine che parte in parte (B9, solo con «Parte subito quello che c'è»). */
export const PICK_PART_ONLY_TEXT = 'PARTE SOLO QUESTO: il resto è da produrre';
export const PICK_TO_PRODUCE_TITLE = 'DA PRODURRE – NON PREPARARE';
/** Righe del riquadro «da produrre» sulla copia dell'ufficio (oltre: «e altri N articoli»). */
export const PICK_TO_PRODUCE_MAX = 14;

/** Id corto dell'ordine, come sulla scheda dell'ordine. */
export const shortOrderId = (id: string) => id.slice(0, 8).toUpperCase();

/**
 * Consegna o ritiro, in grande sul foglio e sul cartello (decisione di Teo: scelta esplicita su ogni ordine, PR 51).
 * `mode` è «CONSEGNIAMO NOI» o «RITIRA IL CLIENTE»; `address` l'indirizzo di consegna. Gli ordini di prima, senza
 * la scelta, non hanno `mode` e mostrano la destinazione scritta allora.
 */
export function pickDelivery(order: Order): { mode: string; address: string } {
  if (order.delivery === 'ritira') return { mode: 'RITIRA IL CLIENTE', address: '' };
  if (order.delivery === 'noi') return { mode: 'CONSEGNIAMO NOI', address: order.deliveryAddress ?? order.destination };
  return { mode: '', address: order.destination };
}

/** Data dell'ordine sul foglio e sul cartello, con l'aiuto della PR 51: «Data consigliata gg/mm/aaaa» oppure «Senza data». */
export const pickDateText = (order: Order) => orderDateText(order);
/**
 * Residuo con «senti il cliente»: all'ultima uscita almeno una riga aveva il motivo «il cliente ne vuole meno adesso».
 * Prima di preparare il residuo l'ufficio sente il cliente: il foglio non va nella stampa di oggi e domani.
 */
export function asksCustomer(o: Order): boolean {
  if (o.status !== 'partial') return false;
  return Boolean(lastExitPrepared(o)?.lines.some(l => l.reason === 'cliente' && l.quantity < l.open));
}
/** Promemoria di stampa del foglio (solo nel browser): ora, uscita, partenze già registrate allora e codice del foglio (B7). */
/** plan (giro 4, punto 9): mezzo e fermata della scheda di carico stampata ('mezzo:fermata' o '-'); senza, non si controllano. */
export type PickPrinted = { at: string; n: number; docs?: number; code?: string; plan?: string };
/** Uscita del foglio: quella del pronto in corso, altrimenti la prossima. */
export const pickExitNumber = (o: Order) => o.prepared?.n ?? nextShipmentNumber(o);
/**
 * Il promemoria vale solo per la stessa uscita e le stesse partenze: una partenza dopo la stampa, anche una correzione
 * con lo stesso riferimento, lo rende superato. Senza `docs` (promemoria di prima) si contano n − 1 partenze.
 */
export function pickPrintedCurrent(p: PickPrinted | undefined, o: Order): p is PickPrinted {
  return Boolean(p && p.n === pickExitNumber(o) && (p.docs ?? p.n - 1) === orderShipments(o).length && pickCodeCurrent(p, o));
}
/**
 * Codice del foglio stampato ancora valido (B7): uguale a quello attuale. Un ordine pronto ha le righe ferme, quindi il
 * foglio vale. Un promemoria di prima, senza codice, vale finché l'ordine non ha assegnazioni o rilasci nel registro.
 */
export function pickCodeCurrent(p: PickPrinted, o: Order): boolean {
  // Giro 4 (punto 9): una scheda di carico con un altro mezzo o un'altra fermata è superata, anche a ordine pronto.
  if (p.plan !== undefined && p.plan !== planMark(o)) return false;
  if (o.status === 'prepared') return true;
  return p.code === undefined ? !o.log?.length : p.code === orderSheetCode(o);
}
/** Foglio della stessa uscita già stampato, ma le righe sono cambiate dopo (assegnazione o rilascio): «Foglio superato: ristampa». */
export function pickSheetSuperseded(p: PickPrinted | undefined, o: Order): boolean {
  return Boolean(p && p.n === pickExitNumber(o) && (p.docs ?? p.n - 1) === orderShipments(o).length && !pickCodeCurrent(p, o));
}
/** Ordini da preparare per la stampa: prenotati, e residui delle uscite parziali (non quelli «senti il cliente»). */
export function pickBatch(orders: Order[], tomorrow: string): Order[] {
  const key = (o: Order) => o.date || '9999-12-31';
  // Passo 2: niente fogli per gli ordini «in attesa di produzione» (nessuna riga da preparare, oppure «Aspetta tutto»).
  return orders.filter(o => (o.status === 'reserved' || (o.status === 'partial' && !asksCustomer(o))) && !orderWaitsProduction(o) && openOrderLines(o).length > 0 && (!o.date || o.date <= tomorrow))
    .sort((a, b) => key(a).localeCompare(key(b)) || a.customer.localeCompare(b.customer, 'it'));
}

/** Sciolti del foglio come testo: «6 PZ + 5 KG». */
export const looseText = (loose: LooseTotal[]) => loose.map(l => `${new Intl.NumberFormat('it-IT').format(l.quantity)} ${l.unit}`).join(' + ');
const count = (v: number) => new Intl.NumberFormat('it-IT').format(v);
/** Cartoni e sciolti da preparare: «150 cartoni + 18 PZ sciolti». */
export function pickCartonsText(list: PickList): string {
  return `${count(list.totalCartons)} ${list.totalCartons === 1 ? 'cartone' : 'cartoni'}${list.loose.length ? ` + ${looseText(list.loose)} sciolti` : ''}`;
}
/**
 * Uscite parziali: riga in testa al foglio del residuo (uscita 2 e successive), con il totale già partito e le uscite
 * precedenti: «RESIDUO – già partiti 78 CRT: uscita 1 del 03/12 (FT PROVA 12)». Vuota per l'uscita 1.
 */
export function pickResidualText(list: PickList): string {
  if (list.exit.n <= 1 || !list.exit.previous.length) return '';
  const totals = new Map<string, number>();
  for (const p of list.exit.previous) for (const t of p.totals) totals.set(t.unit, (totals.get(t.unit) ?? 0) + t.quantity);
  const day = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso));
  return `RESIDUO – già partiti ${looseText([...totals].map(([unit, quantity]) => ({ unit, quantity })))}: ${list.exit.previous.map(p => `uscita ${p.n} del ${day(p.at)} (${p.reference})`).join(', ')}`;
}
/**
 * Riga corta del residuo per la COPIA CELLA (uscita 2 e successive): «RESIDUO – già partiti 78 CRT (uscita 1 del
 * 03/12)», con più uscite «(uscite 1, 2)». Vuota per l'uscita 1. Il documento è solo nella copia dell'ufficio.
 */
export function cellResidualText(list: PickList): string {
  if (list.exit.n <= 1 || !list.exit.previous.length) return '';
  const totals = new Map<string, number>();
  for (const p of list.exit.previous) for (const t of p.totals) totals.set(t.unit, (totals.get(t.unit) ?? 0) + t.quantity);
  const day = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso));
  const exits = list.exit.previous.length === 1 ? `uscita ${list.exit.previous[0].n} del ${day(list.exit.previous[0].at)}` : `uscite ${list.exit.previous.map(p => p.n).join(', ')}`;
  return `RESIDUO – già partiti ${looseText([...totals].map(([unit, quantity]) => ({ unit, quantity })))} (${exits})`;
}
/** Righe e cartoni da preparare in testa al foglio; con lotti scaduti «(+ 10 CRT di lotti scaduti: non preparare)». */
export function pickTotalsText(list: PickList): string {
  const rows = `${count(list.totalRows)} ${list.totalRows === 1 ? 'riga' : 'righe'}${list.expiredRows ? ' da preparare' : ''}`;
  return `${rows} · ${pickCartonsText(list)}${list.expired.length ? ` (+ ${looseText(list.expired)} di lotti scaduti: non preparare)` : ''}`;
}

const isCrt = (unit: string) => unit.trim().toUpperCase() === 'CRT';
/** Ordine «umano» (numeri, maiuscole) con spareggio esatto: T01 e T1 restano due codici diversi. */
const cmp = (a: string, b: string) => a.localeCompare(b, 'it', { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);
const open = (line: Order['lines'][number]) => line.quantity - line.shipped;

/** Righe aperte di un ordine (richiesto − partito > 0), per codice articolo, scadenza (prima quella che scade prima, senza scadenza in fondo) e area. */
export function pickList(state: State, order: Order, today: string): PickList {
  const lots = new Map(state.lots.map(l => [l.id, l]));
  const products = new Map(state.products.map(p => [p.id, p]));
  const labels = new Map((state.labels ?? []).map(l => [l.id, l]));
  const stock = stockIndex(state, today);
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
  // Uscite parziali: l'uscita di questo foglio, le partenze già registrate e, per riga, quanti mancavano all'ultima uscita.
  const shipments = orderShipments(order);
  const previous = [...new Map(shipments.map(sh => [sh.n, sh])).values()].map(sh => {
    const totals = new Map<string, number>();
    for (const sh2 of shipments.filter(x => x.n === sh.n)) for (const q of sh2.quantities) { const unit = products.get(lots.get(q.lotId)?.productId ?? '')?.unit ?? ''; totals.set(unit, (totals.get(unit) ?? 0) + q.quantity); }
    return { n: sh.n, at: sh.at, reference: sh.reference, totals: [...totals].map(([unit, quantity]) => ({ unit, quantity })) };
  });
  const lastPrepared = lastExitPrepared(order);
  const missingAt = new Map((lastPrepared?.lines ?? []).filter(l => l.reason === 'mancano' && l.quantity < l.open).map(l => [l.lotId, l.open - l.quantity]));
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
    // Titoli delle lavorazioni del lotto (dalla più recente). Senza lavorazioni (anche archiviate dopo 30 giorni):
    // l'unico titolo del catalogo, oppure «titolo non certo» se l'articolo ne ha più di uno.
    const runTitles = lot ? [...new Set(runsOf(lot).map(s => labels.get(s.label!.templateId)?.title).filter((t): t is string => Boolean(t)))] : [];
    const catalogTitles = product ? [...new Set(labelsFor(state, product.code).map(l => l.title).filter((t): t is string => Boolean(t)))] : [];
    const title = runTitles[0] ?? (catalogTitles.length === 1 ? catalogTitles[0] : undefined);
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
      ...(!runTitles.length && catalogTitles.length > 1 ? { uncertainTitles: catalogTitles } : {}),
      name: product?.name ?? 'Articolo non disponibile',
      lot: lot?.code ?? '—',
      expiry,
      expired: lot ? stock.lot(lot.id).expired : false,
      area: lot?.area ?? '',
      quantity, unit,
      cartons: crt ? quantity : Math.floor(quantity / perBox),
      loose: crt ? 0 : quantity % perBox,
      ...(olderNote ? { olderNote } : {}),
      ...(missingAt.has(line.lotId) ? { missingNote: `ALL’USCITA ${lastPrepared!.n} MANCAVANO ${missingAt.get(line.lotId)}: SE NON LI TROVI SCRIVI trovati E AVVISA L’UFFICIO` } : {}),
    });
  }
  const iso = (gma: string) => gma ? gma.split('/').reverse().join('-') : '9999-12-31';
  // Ultimo spareggio sull'id del lotto: i numeri R1, R2… (sheetRows) non dipendono dall'ordine delle righe nell'ordine.
  rows.sort((a, b) => cmp(a.code, b.code) || iso(a.expiry).localeCompare(iso(b.expiry)) || cmp(a.area, b.area) || cmp(a.lot, b.lot) || (a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0));
  // «SCADE PRIMA»: la prima riga dell'articolo con una scadenza ancora valida (mai su «senza scadenza» o su un lotto scaduto).
  const firstRow = new Map<string, number>();
  rows.forEach((r, i) => { const key = r.productId || r.lotId; if (r.expiry && !r.expired && !firstRow.has(key)) firstRow.set(key, i); });
  const done: PickRow[] = rows.map((r, i) => ({ ...r, firstOfArticle: firstRow.get(r.productId || r.lotId) === i }));
  // Totali solo delle righe da preparare; i lotti scaduti si contano a parte (non si preparano).
  const toPrepare = done.filter(r => !r.expired);
  const loose = new Map<string, number>();
  for (const r of toPrepare) if (r.loose) loose.set(r.unit, (loose.get(r.unit) ?? 0) + r.loose);
  const expired = new Map<string, number>();
  for (const r of done) if (r.expired) expired.set(r.unit, (expired.get(r.unit) ?? 0) + r.quantity);
  const byUnit = (m: Map<string, number>) => [...m].map(([unit, quantity]) => ({ unit, quantity })).sort((a, b) => cmp(a.unit, b.unit));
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
  const toProduce: PickToProduce[] = (order.toProduce ?? []).map(x => { const p = products.get(x.productId); const s = toProduceShown(order, x, p); return { code: s.code ?? '—', name: p?.name ?? 'Articolo non disponibile', quantity: x.quantity, unit: s.unit ?? '' }; })
    .sort((a, b) => cmp(a.code, b.code));
  return { rows: done, totalRows: toPrepare.length, totalCartons: toPrepare.reduce((t, r) => t + r.cartons, 0), loose: byUnit(loose), expiredRows: done.length - toPrepare.length, expired: byUnit(expired), olderUnassigned, exit: { n: nextShipmentNumber(order), previous },
    toProduce, partOnly: toProduce.length > 0 && order.waitAll === false, sheetCode: orderSheetCode(order) };
}

/**
 * Righe del foglio con il loro numero (R1, R2…), nell'ordine in cui si stampano nelle due copie: la pagina «Conferma
 * del carico» le mostra nello stesso ordine, così l'ufficio riporta il foglio riga per riga (flusso di Teo, passo 5).
 * Anche le righe dei lotti scaduti hanno il loro numero (si stampano con «NON PREPARARE»). Niente prezzi.
 */
export type SheetRow = { r: string; lotId: string; productId: string; code: string; lot: string; expiry: string; quantity: number; unit: string; cartons: number; loose: number; expired: boolean };
export const sheetRowLabel = (index: number) => `R${index + 1}`;
export function sheetRowsOf(list: Pick<PickList, 'rows'>): SheetRow[] {
  return list.rows.map((x, i) => ({ r: sheetRowLabel(i), lotId: x.lotId, productId: x.productId, code: x.code, lot: x.lot, expiry: x.expiry, quantity: x.quantity, unit: x.unit, cartons: x.cartons, loose: x.loose, expired: x.expired }));
}
export function sheetRows(state: State, order: Order, today: string): SheetRow[] { return sheetRowsOf(pickList(state, order, today)); }

/** Righe per pagina del foglio (A4 verticale, righe ad altezza fissa) e righe sull'ultima pagina, che ha il controllo finale. */
export const PICK_ROWS_PER_PAGE = 4;
export const PICK_ROWS_LAST_PAGE = 2;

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
 * Pagine con il riquadro «da produrre» in fondo (indici ≥ count): occupa `slots` posti riga e non si divide fra due
 * pagine. Se l'ultima pagina non ha posto, il riquadro va su una pagina sua (con il controllo finale).
 */
export function pagesWithBox(count: number, slots: number, perPage: number, lastPage: number): number[][] {
  const pages = pickPages(count, perPage, lastPage);
  if (!slots) return pages;
  const box = Array.from({ length: slots }, (_, i) => count + i);
  const last = pages[pages.length - 1];
  if (last.length + slots <= lastPage) last.push(...box); else pages.push(box);
  return pages;
}
/** Altezza (mm) del riquadro «da produrre»: bordi e margini, titolo (16 pt) e una riga per articolo (12 pt). */
export const toProduceBoxMm = (items: number) => 11 + 5.4 * items;
/** Posti riga del riquadro «da produrre» (lo spazio riservato nella pagina); il riquadro è alto solo quanto serve. */
export function toProduceSlots(items: number, rowMm: number, max = Infinity): number {
  if (!items) return 0;
  return Math.min(max, Math.ceil(toProduceBoxMm(items) / rowMm));
}

/** Allegato dell'ufficio diviso per altezza: righe di tabella stimate dalle parole che vanno a capo. */
export const PICK_OLDER_PAGE_MM = 215;
export function olderRowMm(lot: OlderLot): number {
  const lines = Math.max(1, Math.ceil(lot.reason.length / 24), Math.ceil(lot.area.length / 11), Math.ceil(lot.code.length / 7), Math.ceil(lot.lot.length / 8));
  return 3 + lines * 6.2;
}
export function olderPages(lots: OlderLot[], pageMm = PICK_OLDER_PAGE_MM): OlderLot[][] {
  const pages: OlderLot[][] = [];
  let page: OlderLot[] = []; let used = 0;
  for (const lot of lots) {
    const h = olderRowMm(lot);
    if (page.length && used + h > pageMm) { pages.push(page); page = []; used = 0; }
    page.push(lot); used += h;
  }
  if (page.length) pages.push(page);
  return pages;
}

const MM_PER_PT = 0.3528;
/**
 * Larghezza prudente (em) di un testo della riga grande: maiuscole, cifre e «/» 0,72 em (M 0,95, W 1,05), minuscole
 * 0,56, spazio 0,3, altri segni 0,45. Misure di riferimento in tests/pick-list.test.ts: la stima resta sopra la
 * larghezza vera in Edge (PC reparto), con Arial (Liberation Sans) e con DejaVu Sans, più largo.
 */
export function bigEm(text: string): number {
  return [...text].reduce((t, c) => t + (c === 'W' ? 1.05 : c === 'M' ? 0.95 : /[A-ZÀ-Ý0-9/\\]/.test(c) ? 0.72 : /[a-zà-ÿ]/.test(c) ? 0.56 : c === ' ' ? 0.3 : 0.45), 0);
}
/** Larghezza stimata (mm) di un testo della riga grande a `pt`. */
export const bigWidthMm = (text: string, pt: number) => bigEm(text) * pt * MM_PER_PT;
/**
 * Carattere (pt) perché un testo stia su una riga sola in una colonna larga `widthMm`: al massimo `max`, al minimo
 * `min`. `fits` è falso se nemmeno al minimo ci sta: allora il foglio mostra «…» e ripete il testo intero sotto.
 */
export function fitText(text: string, widthMm: number, max = 30, min = 14): { pt: number; fits: boolean } {
  const em = Math.max(0.72, bigEm(text));
  const pt = Math.max(min, Math.min(max, Math.floor(widthMm / (em * MM_PER_PT))));
  return { pt, fits: em * MM_PER_PT * pt <= widthMm };
}
export function fitPt(text: string, widthMm: number, max = 30, min = 14): number { return fitText(text, widthMm, max, min).pt; }

/**
 * Riga del foglio ad altezza fissa (mm). Il contenuto ha l'altezza della riga meno il bordo (0,8 mm), i margini
 * interni (1,5 + 1,5 mm) e 0,2 mm di sicurezza.
 */
export const PICK_ROW_MM = 47;
export const PICK_ROW_CONTENT_MM = PICK_ROW_MM - 4;
/** Colonne della riga grande (mm): codice, lotto e quantità stanno sempre su una riga, con il carattere che scende se serve. */
export const PICK_COL = { code: 42, lot: 42, qty: 37 } as const;
/**
 * Altezze stimate (mm) dentro la riga: riga grande (30 pt; 24 pt sul lotto scaduto), «SCADE IL» (24 pt), riquadro
 * del lotto scaduto (16 pt su due righe), una riga a 14 pt, una riga di titolo a 18 pt.
 */
export const PICK_LINE_MM = { big: 12, bigExpired: 9.5, when: 9.5, expired: 15, small: 6.1, title: 7.3 } as const;
export const PICK_EXPIRED_TEXT = 'LOTTO SCADUTO: NON PREPARARE, AVVISA L’UFFICIO';
export const PICK_EXPIRED_OFFICE = 'Ufficio: annullare il residuo e reinserire l’ordine.';
export const PICK_OTHER_TITLES_SHORT = 'ETICHETTE DIVERSE';

/** Larghezza stimata (em) di un testo a 14 pt: maiuscole e cifre più larghe (calibrata sugli esempi, con margine per Arial). */
export function smallEm(text: string): number {
  return [...text].reduce((t, c) => t + (/[MW]/.test(c) ? 0.9 : /[A-ZÀ-Ý]/.test(c) ? 0.68 : /\d/.test(c) ? 0.6 : /[a-zà-ÿ]/.test(c) ? 0.5 : c === ' ' ? 0.27 : 0.35), 0);
}
/** Righe stimate di un testo a 14 pt nella colonna centrale (circa 25,5 em per riga; nell'esempio la colonna ne tiene 25,8). */
export const smallLines = (text: string) => Math.max(1, Math.ceil(smallEm(text) / 25.5));

export type RowLayout = {
  qty: string;
  code: { pt: number; fits: boolean }; lot: { pt: number; fits: boolean }; amount: { pt: number; fits: boolean };
  /** Area, cartoni e sciolti; `showInfo` falso solo sul lotto scaduto senza spazio. */
  info: string; showInfo: boolean;
  /** Note sotto la riga, nell'ordine in cui si stampano. */
  notes: string[];
  titleText: string; titleLines: number;
  /** Altezza stimata del contenuto (mm), titolo compreso: mai oltre `PICK_ROW_CONTENT_MM`. */
  usedMm: number;
};

type Slot = 'others' | 'older' | 'missing' | 'info' | 'whole';

/**
 * Cosa entra in una riga del foglio. Con poco spazio si toglie prima il titolo, poi «etichette diverse» (prima
 * accorciata in «ETICHETTE DIVERSE»), poi la nota del lotto più vecchio (la copia dell'ufficio lo elenca comunque),
 * poi la nota «all'uscita n mancavano» (prima accorciata a «ALL’USCITA n MANCAVANO x»),
 * e per ultimo il testo intero di codice, lotto o quantità che non entrano nella colonna. Sul lotto scaduto, che
 * non si prepara, anche l'area si toglie prima del testo intero. Mai la nota dell'ufficio sul lotto scaduto e il
 * nome del gestionale.
 */
export function pickRowLayout(row: PickRow, office: boolean): RowLayout {
  const split = row.unit.trim().toUpperCase() !== 'CRT' && (row.cartons > 0 || row.loose > 0);
  const qty = `${count(row.quantity)} ${row.unit}`.trim();
  // Lotto scaduto: codice, lotto e quantità al massimo a 24 pt per lasciare spazio all'avviso.
  const max = row.expired ? 24 : 30;
  const code = fitText(row.code, PICK_COL.code, max); const lot = fitText(row.lot, PICK_COL.lot, max); const amount = fitText(qty, PICK_COL.qty, max);
  const info = [row.area ? `Area ${row.area}` : '', split ? `${count(row.cartons)} cartoni${row.loose ? ` + ${count(row.loose)} ${row.unit} sciolti` : ''}` : ''].filter(Boolean).join(' · ');
  // Testo intero di quello che non entra nella colonna (con «…»), su una riga.
  const whole = [!code.fits ? row.code : '', !lot.fits ? row.lot : '', !amount.fits ? qty : ''].filter(Boolean).join(' · ');
  const officeNote = row.expired && office ? PICK_EXPIRED_OFFICE : '';
  const others = row.otherTitles ? `etichette diverse: ${row.otherTitles.join(' / ')}` : '';
  const wholeNote = whole ? `intero: ${whole}` : '';
  // Testi che si possono togliere, ognuno con le sue versioni dalla più lunga: si accorcia o si toglie dal primo.
  const slots: { key: Slot; versions: string[] }[] = [
    { key: 'others', versions: others ? [others, PICK_OTHER_TITLES_SHORT] : [] },
    { key: 'older', versions: row.olderNote ? [row.olderNote] : [] },
    // «All'uscita 1 mancavano 3»: intera, oppure solo la prima parte (le istruzioni sono anche a destra e in fondo).
    { key: 'missing', versions: row.missingNote ? [row.missingNote, row.missingNote.split(':')[0]] : [] },
    ...(row.expired ? [{ key: 'info' as const, versions: info ? [info] : [] }] : []),
    { key: 'whole', versions: wholeNote ? [wholeNote] : [] },
  ];
  const height = (texts: string[]) => texts.filter(Boolean).reduce((t, x) => t + smallLines(x) * PICK_LINE_MM.small, 0);
  const fixed = (row.expired ? PICK_LINE_MM.bigExpired + PICK_LINE_MM.expired : PICK_LINE_MM.big + PICK_LINE_MM.when)
    + height(row.expired ? [officeNote] : [info]) + PICK_LINE_MM.small;
  const current = () => slots.map(slot => slot.versions[0] ?? '');
  while (fixed + height(current()) > PICK_ROW_CONTENT_MM) {
    const slot = slots.find(x => x.versions.length);
    if (!slot) break;
    slot.versions.shift();
  }
  const kept = (key: Slot) => slots.find(x => x.key === key)?.versions[0] ?? '';
  const showInfo = row.expired ? Boolean(kept('info')) : Boolean(info);
  const notes = [kept('whole'), officeNote, kept('missing'), kept('older'), kept('others')].filter(Boolean);
  // Correzione giro 1 (osservatore): senza titolo dell'etichetta nel catalogo la riga non stampa un avviso tecnico.
  const titleText = row.title ?? (row.uncertainTitles ? `titolo non certo: ${row.uncertainTitles.join(' / ')}` : '');
  const usedNoTitle = fixed + height(current());
  const titleLines = titleText ? Math.max(0, Math.min(2, Math.floor((PICK_ROW_CONTENT_MM - usedNoTitle) / PICK_LINE_MM.title))) : 0;
  return { qty, code, lot, amount, info, showInfo, notes, titleText, titleLines, usedMm: usedNoTitle + titleLines * PICK_LINE_MM.title };
}

/*
 * COPIA CELLA: il foglio che il magazziniere conferma a penna (flusso di Teo del 14/12/2026, passo 4: «su questo foglio
 * cartaceo il magazziniere conferma i prodotti, i lotti e così via»; in cella solo carta). Sostituisce la copia senza
 * moduli del 03/12/2026. Una riga per lotto, numerata R1, R2… nello stesso ordine della pagina «Conferma del carico»
 * (`sheetRows`): a sinistra quello che il gestionale propone (codice, lotto con la scadenza, cartoni), a destra le
 * caselle da scrivere: OK, «SE DIVERSO, SCRIVI» lotto preso e cartoni, e la pedana. In fondo le pedane (intera / resto /
 * mista), quante pedane e quanti colli in tutto, le note e la firma. Nessun prezzo. La COPIA UFFICIO e il cartello
 * restano come prima, con il numero R anche nella copia dell'ufficio.
 */
/** Altezza di una riga della copia della cella (mm): codice e lotto a 22 pt e caselle alte 9 mm per la penna. */
export const CELL_ROW_MM = 16;
/** Spazio della pagina (277 mm) per le righe: meno la testa, la frase fissa, l'intestazione delle colonne e 5 mm liberi. */
export const CELL_TOP_MM = 60;
export const CELL_ROWS_MM = 277 - CELL_TOP_MM - 5;
/** Ogni riga in più della testa («PARTE SOLO QUESTO», «RESIDUO») toglie 7 mm alle righe. */
export const CELL_HEAD_EXTRA_MM = 7;
/** Righe per pagina senza righe in più nella testa: 13. */
export const CELL_ROWS_PER_PAGE = Math.floor(CELL_ROWS_MM / CELL_ROW_MM);
/** Righe delle pedane in fondo: al massimo 5 proposte più una vuota. */
export const CELL_PALLET_LINES_MAX = 6;
export const CELL_PALLET_LINE_MM = 10;
/** Fondo dell'ultima pagina (mm): totale, titolo delle pedane, una riga per pedana, «in tutto», note e firma. */
export const cellFootMm = (palletLines: number) => 56 + palletLines * CELL_PALLET_LINE_MM;
/** Larghezza del testo (mm) delle colonne grandi: codice, lotto, cartoni (22 pt, il carattere scende se serve). */
export const CELL_COL = { code: 35, lot: 32, qty: 21 } as const;
/** Colonne della riga (mm), 190 in tutto: R · CODICE · LOTTO · CARTONI | OK · LOTTO PRESO · CARTONI · PEDANA. */
export const CELL_GRID = { r: 11, code: 38, lot: 35, qty: 24, ok: 12, lotTaken: 37, cartonsTaken: 18, pallet: 15 } as const;
export const CELL_BIG_PT = 22;
/** Caselle del lotto preso: 6, come il lotto AAMMGG. */
export const CELL_LOT_DIGITS = 6;
export const CELL_FIXED_LINE = 'Prendi i lotti scritti. Lotto e cartoni giusti: spunta OK. Diversi: scrivi a destra il lotto e i cartoni che hai preso. Su ogni riga scrivi il numero della pedana.';
export const CELL_EXPIRED_TEXT = 'LOTTO SCADUTO – NON PREPARARE';
export const CELL_DIFF_TITLE = 'SE DIVERSO, SCRIVI';

/** Righe per pagina della copia della cella: sulle pagine piene e sull'ultima, che ha il fondo con pedane e firma. */
export function cellRowsPerPage(extraHeadLines: number, palletLines: number): { perPage: number; lastPage: number } {
  const room = CELL_ROWS_MM - extraHeadLines * CELL_HEAD_EXTRA_MM;
  return { perPage: Math.floor(room / CELL_ROW_MM), lastPage: Math.max(1, Math.floor((room - cellFootMm(palletLines)) / CELL_ROW_MM)) };
}
/** Pagine della copia della cella (indici delle righe); il fondo con pedane e firma è sull'ultima. */
export function cellPages(count: number, extraHeadLines = 0, palletLines = 2): number[][] {
  const { perPage, lastPage } = cellRowsPerPage(extraHeadLines, palletLines);
  return pickPages(count, perPage, lastPage);
}

/** «RITIRA IL CLIENTE», «CONSEGNIAMO NOI – indirizzo», o la destinazione di un ordine di prima della scelta. */
export function cellDeliveryText(order: Order): string {
  const { mode, address } = pickDelivery(order);
  return mode && address ? `${mode} – ${address}` : mode || address;
}
/** «Data consigliata gg/mm» oppure «Senza data». */
export function cellDateText(order: Order): string {
  return order.date ? `Data consigliata ${order.date.slice(8, 10)}/${order.date.slice(5, 7)}` : 'Senza data';
}
/** Cartoni della riga: «6» per i CRT; per le altre unità cartoni interi e sciolti, «4 + 6 PZ» (o solo «6 PZ»). */
export function cellCartonsText(row: PickRow): string {
  if (row.unit.trim().toUpperCase() === 'CRT') return count(row.quantity);
  if (!row.loose) return count(row.cartons);
  return row.cartons ? `${count(row.cartons)} + ${count(row.loose)} ${row.unit}` : `${count(row.loose)} ${row.unit}`;
}
/** L'area si scrive sulla riga solo se le righe dell'ordine sono in più di un'area. */
export const cellShowArea = (list: PickList) => new Set(list.rows.map(r => r.area)).size > 1;
/** Totale in fondo alla copia della cella: solo le righe da preparare; i lotti scaduti a parte. */
export function cellTotalText(list: PickList): string {
  return `Totale: ${pickCartonsText(list)}${list.expired.length ? ` (lotti scaduti, da non preparare: ${looseText(list.expired)})` : ''}`;
}
/** Scadenza sotto il lotto: «scade 15/09/2027» oppure «senza scadenza». */
export const cellExpiryText = (row: Pick<PickRow, 'expiry'>) => row.expiry ? `scade ${row.expiry}` : 'senza scadenza';

export type CellRowLayout = {
  code: { pt: number; fits: boolean }; lot: { pt: number; fits: boolean }; cartons: string; cartonsFit: { pt: number; fits: boolean };
  /**
   * Riga piccola sotto il codice: il codice intero se non entra; altrimenti il titolo dell'etichetta o il nome, su due
   * righe (correzione giro 1, direttore artistico: con l'area davanti del nome restava una lettera).
   */
  codeSub: string;
  /** Riga piccola sotto il lotto: la scadenza e, se le aree sono più di una, l'area; il lotto intero se non entra (allora la scadenza va sotto il codice). */
  lotSub: string;
  /** Righe piccole che vanno a capo (al massimo due righe da CELL_WRAP_PT): il nome sotto il codice, scadenza e area sotto il lotto. */
  codeSubWrap: boolean; lotSubWrap: boolean;
  /** Riga piccola sotto i cartoni: i cartoni interi se non entrano. */
  cartonsSub: string;
  /** Carattere (pt) delle righe piccole: 11, oppure meno (fino a 8) quando portano un codice o un lotto intero troppo lungo. */
  codeSubPt: number; lotSubPt: number;
};
/** Righe piccole della copia della cella: 11 pt; un testo intero lungo scende fino a 8 pt per stare nella colonna. */
export const CELL_SMALL_PT = 11;
/** Righe piccole su due righe (nome dell'articolo; scadenza e area): 10 pt, così due righe e il codice grande stanno in CELL_ROW_MM. */
export const CELL_WRAP_PT = 10;
export function cellSmallPt(text: string, widthMm: number): number {
  return Math.max(8, Math.min(CELL_SMALL_PT, Math.floor(widthMm / (Math.max(0.5, smallEm(text)) * MM_PER_PT))));
}
/** Cosa va in una riga della copia della cella. Con «…» nella colonna grande il testo intero è sulla riga piccola sotto. */
export function cellRowLayout(row: PickRow, showArea = false): CellRowLayout {
  const code = fitText(row.code, CELL_COL.code, CELL_BIG_PT);
  const lot = fitText(row.lot, CELL_COL.lot, CELL_BIG_PT);
  const cartons = cellCartonsText(row);
  const cartonsFit = fitText(cartons, CELL_COL.qty, CELL_BIG_PT);
  const name = row.title ?? row.name;
  const codeSubWrap = code.fits && lot.fits;
  const codeSub = !code.fits ? row.code : lot.fits ? name : cellExpiryText(row);
  const lotSubWrap = lot.fits && showArea;
  const lotSub = lot.fits ? [cellExpiryText(row), showArea ? row.area : ''].filter(Boolean).join(' · ') : row.lot;
  return { code, lot, cartons, cartonsFit, codeSub, lotSub, cartonsSub: cartonsFit.fits ? '' : cartons, codeSubWrap, lotSubWrap,
    codeSubPt: codeSubWrap ? CELL_WRAP_PT : code.fits ? CELL_SMALL_PT : cellSmallPt(codeSub, CELL_COL.code), lotSubPt: lotSubWrap ? CELL_WRAP_PT : lot.fits ? CELL_SMALL_PT : cellSmallPt(lotSub, CELL_COL.lot) };
}

/** Parole delle pedane sul foglio e a video (architetto v3): nei dati resta 'strati', sulla carta «resto». */
export const PALLET_WORDS: Record<Pallet['kind'], string> = { intera: 'intera', strati: 'resto', mista: 'mista' };
export const PALLET_KINDS_TEXT = 'intera / resto / mista';
export type CellPalletLine = { n?: number; text: string };
/**
 * Pedane proposte per la copia della cella: le scelte nel configuratore se valgono ancora, altrimenti le automatiche
 * (shipmentPalletPlan, come la scheda di carico), solo con i lotti da caricare (niente «da produrre», niente lotti
 * scaduti). Una riga per pedana proposta (al massimo 5) e una vuota per una pedana in più.
 */
export function cellPallets(state: State, order: Order, today: string): { summary: string; lines: CellPalletLine[]; more: number } {
  const lots = new Map(state.lots.map(l => [l.id, l]));
  const items = itemsOfOrder(state, order, 'aperte')
    .map(i => ({ ...i, lots: i.lots.filter(l => l.lotId && !(lots.get(l.lotId)?.expiry && lots.get(l.lotId)!.expiry < today)) }))
    .filter(i => i.lots.length);
  const { plan } = shipmentPalletPlan(state, order, items);
  return cellPalletLines(plan);
}
export function cellPalletLines(plan: Pick<PalletPlan, 'pallets' | 'count' | 'full'>): { summary: string; lines: CellPalletLine[]; more: number } {
  const shown = plan.pallets.slice(0, CELL_PALLET_LINES_MAX - 1);
  const lines: CellPalletLine[] = shown.map(p => ({ n: p.index, text: `${PALLET_WORDS[p.kind]} · ${count(p.cartons)} ${p.cartons === 1 ? 'cartone' : 'cartoni'} · ${[...new Set(p.rows.map(r => r.code))].sort(cmp).join(', ')}` }));
  lines.push({ text: '' });
  if (lines.length < 2) lines.push({ text: '' });
  return { summary: `Proposta: ${palletSummaryText(plan)}`, lines, more: plan.pallets.length - shown.length };
}

/**
 * Collaudo giro 1: un nome di cliente oltre 28 caratteri non si taglia con i puntini sulla carta. Va su due righe, al 70%
 * della grandezza (classe «long» in app/globals.css, per .pick-customer e .cell-customer).
 */
export const PRINT_NAME_LONG = 28;
export function printNameClass(name: string): '' | ' long' { return name.trim().length > PRINT_NAME_LONG ? ' long' : ''; }
