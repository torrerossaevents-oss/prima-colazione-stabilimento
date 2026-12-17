/**
 * Ricerca per articolo con periodo (flusso completo, pezzo F9, dal 14/12/2026). Richiesta di Teo (fascicolo 14/12,
 * «Nuove richieste», punto 3): cercare «solo il codice» e sapere quando l'abbiamo venduto, a chi e quanto.
 * Calcolo puro, di sola lettura, come recallLot (lib/lot-recall.ts, che resta il richiamo per lotto e non cambia):
 * niente orologio (today e now arrivano da fuori), niente stato modificato. Lo usa il server (GET /api/workspace/recall
 * con productId e senza lot).
 *
 * - Vendite: una riga per uscita e per lotto dell'articolo, con la data del documento (doc.date, altrimenti il giorno
 *   della registrazione a Roma, come il richiamo), numero + anno, DDT o fattura accompagnatoria, cliente, quantità,
 *   cartoni, mezzo. Il numero non compare mai senza la data («DDT 812/2026 del 14/12/2026»).
 * - Produzione: lavorazioni del periodo ed entrate manuali (movimenti 'receive').
 * - Resi: movimenti 'return' sui lotti dell'articolo, con il cliente del documento a cui il reso si riferisce; se la
 *   vendita non è fra gli ordini letti, la riga resta (anche col filtro del cliente) con una nota.
 * - Filtro del cliente: id, codice oppure una parte del nome.
 * - F10: pedana dell'uscita (come il richiamo, exitTrace), «Merce non partita», voce aperta in TeamSystem, giorno di
 *   produzione del lotto. Un'uscita «non parte più» resta in elenco ma, come una consegna non riuscita, non conta nel venduto.
 * Il periodo dei movimenti usa la data del documento (Move.day) quando c'è, altrimenti l'ora dell'evento a Roma (F10).
 * - Riporti (PR F, pezzo F17): sulla riga di vendita la parte che viene da riporti entrati nell'ordine (carried, una voce
 *   per riporto, senza prezzo), con la regola di carriedOnExits (lib/lot-recall.ts); testo con carriedText.
 */
import { addDays, DOC_KIND_NAMES, refDoc, todayRome, type DocKind, type Lot, type Order, type Session, type State } from './domain.ts';
import { cartonsOf } from './pallet-plan.ts';
import { shipmentViews, type ShipmentView } from './shipments.ts';
import { carriedOnExits, carriedText, csvCell, dayText, exitNotes, exitTrace, palletsText, producedDays, stampText, type ExitCarried, type ExitTrace, type RecallMove } from './lot-recall.ts';

/** Periodo di base: 3 mesi fino a oggi (giudice, criterio 5). */
export const TRACE_DEFAULT_MONTHS = 3;
/** Periodo più lungo che si può chiedere: un anno (il conto di fine anno sta dentro), così la lettura resta limitata. */
export const TRACE_MAX_DAYS = 366;
/**
 * Un ordine archiviato porta il giorno della sua ultima registrazione (archive.ts, orderLastDay). Il server legge gli
 * ordini d'archivio chiusi fino a questi giorni dopo la fine del periodo: un'uscita del periodo con il resto partito più
 * tardi ancora si trova. Oltre, l'ordine non si legge (lo dice TRACE_LATE_TEXT).
 */
export const TRACE_LATE_DAYS = 62;
/** Massimi delle letture del server: oltre, il risultato è segnalato come tagliato. */
export const TRACE_MAX_ORDERS = 2000;
export const TRACE_MAX_MOVES = 5000;
export const TRACE_MAX_SESSIONS = 500;
/**
 * Righe di vendita scritte per intero nella risposta: le più recenti. Totali e riepilogo per cliente contano sempre tutte
 * le righe trovate (salesTotal). Così risposta e CPU del Worker restano piccole anche con mesi di uscite.
 */
export const TRACE_MAX_ROWS = 500;

export type TraceInput = {
  state: State; productId: string; from: string; to: string; customer?: string;
  archivedOrders?: Order[]; archivedLots?: Lot[]; archivedSessions?: Session[]; moves?: RecallMove[];
  archiveIncluded: boolean; truncated?: boolean; today: string; now?: string;
};
export type TraceSale = {
  date: string; document: string; docKind?: DocKind; docNumber?: string; docYear?: string; reference: string;
  customer: string; customerCode?: string; phone?: string; destination: string;
  lot: string; lotId: string; expiry?: string; quantity: number; cartons: number;
  vehicle?: string; plate?: string; orderId: string; n: number;
  /** Lotto corretto dopo la partenza (order.fixShippedLot) su questa uscita. */
  corrected: boolean;
  /** Consegna non riuscita: la riga resta, ma non conta nel venduto. */
  failed?: true;
  /** F10: giorno di produzione del lotto (lavorazioni lette, altrimenti il codice AAMMGG). */
  produced?: string;
  /** Parte della riga che viene da riporti entrati nell'ordine (F17): «di cui 40 riportati dall'ordine … del 14/12». */
  carried?: ExitCarried[];
} & ExitTrace;
export type TraceProduction = { kind: 'lavorazione' | 'entrata'; day: string; lot: string; cartons: number; scrapCartons: number; ident?: string; operator?: string; status?: Session['status']; detail?: string };
/**
 * note: il cliente del reso non si sa perché la vendita non è fra gli ordini letti (TRACE_RETURN_OUTSIDE_TEXT) o il reso
 * non nomina un documento (TRACE_RETURN_NODOC_TEXT). Revisione del reparto del 17/12/2026: col filtro del cliente un reso
 * così resta in elenco e nel totale con la nota, mai tolto in silenzio (tests/trace-resi-fuori.test.ts).
 */
export type TraceReturn = { at: string; day: string; lot: string; quantity: number; reference?: string; document?: string; customer?: string; detail: string; actor?: string; note?: string };
export const TRACE_RETURN_OUTSIDE_TEXT = 'vendita fuori dal periodo cercato, cliente da controllare sul documento';
export const TRACE_RETURN_NODOC_TEXT = 'reso senza documento di vendita, cliente da controllare';
export type TraceTotals = { sold: number; soldCartons: number; customers: number; producedCartons: number; entered: number; returned: number };
/** A chi e quanto (consegne riuscite), dal più grande; documents = uscite diverse. */
export type TraceCustomer = { customer: string; customerCode?: string; quantity: number; cartons: number; documents: number; lastDate: string };
export type TraceResult = {
  kind: 'product'; productId: string; code: string; name: string; unit: string; from: string; to: string; customer?: string;
  /** Le ultime TRACE_MAX_ROWS righe di vendita, dalla più vecchia; salesTotal le conta tutte. */
  sales: TraceSale[]; salesTotal: number; byCustomer: TraceCustomer[];
  production: TraceProduction[]; returns: TraceReturn[]; totals: TraceTotals;
  archiveIncluded: boolean; truncated: boolean; fullTraceSince?: string; generatedAt: string;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (v: string) => DAY.test(v) && addDays(v, 0) === v;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000);

/** Lo stesso giorno 3 mesi prima; se quel giorno non c'è (31/05 → 31/02), l'ultimo del mese. */
export function traceDefaultFrom(to: string): string {
  const [y, m, d] = to.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 - TRACE_DEFAULT_MONTHS, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

export const TRACE_DAY_ERROR = 'Scrivi le date del periodo come AAAA-MM-GG, per esempio 2026-12-14.';
export const TRACE_ORDER_ERROR = 'La data di inizio è dopo la data di fine: scambiale.';
export const TRACE_LONG_ERROR = 'Il periodo è più lungo di un anno: scegli date più vicine.';
/** Periodo della richiesta: assenti = 3 mesi fino a oggi; date vere, inizio non dopo la fine, al massimo un anno. */
export function tracePeriod(raw: { from?: string | null; to?: string | null }, today: string): { from: string; to: string } | { error: string } {
  const to = raw.to || today;
  if (!validDay(to)) return { error: TRACE_DAY_ERROR };
  const from = raw.from || traceDefaultFrom(to);
  if (!validDay(from)) return { error: TRACE_DAY_ERROR };
  if (from > to) return { error: TRACE_ORDER_ERROR };
  if (daysBetween(from, to) + 1 > TRACE_MAX_DAYS) return { error: TRACE_LONG_ERROR };
  return { from, to };
}

/** «DDT 812/2026 del 14/12/2026»; senza numero leggibile, il riferimento scritto, sempre con la data. */
export function traceDocumentText(x: Pick<TraceSale, 'docKind' | 'docNumber' | 'docYear' | 'reference' | 'date'>): string {
  const head = x.docKind && x.docNumber ? `${DOC_KIND_NAMES[x.docKind]} ${x.docNumber}${x.docYear ? '/' + x.docYear : ''}` : x.reference;
  return `${head} del ${dayText(x.date)}`;
}

function destinationOf(o: Order): string {
  if (o.delivery === 'ritira') return 'Ritira il cliente';
  return o.deliveryAddress || o.destination || '';
}

/** Ultima domenica del mese (0-11) alle 01:00 UTC: cambio dell'ora legale nell'Unione europea (dal 1996). */
function lastSundayAt1Utc(year: number, month: number): number {
  const last = new Date(Date.UTC(year, month + 1, 0));
  return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay(), 1);
}
const dstByYear = new Map<number, [number, number]>();
/**
 * Giorno di Roma di un'ora ISO (come todayRome), con la regola europea dell'ora legale invece di Intl: todayRome su
 * migliaia di uscite costa troppa CPU al Worker (10 ms del piano gratuito). Fuori dal 1996-2099 usa todayRome.
 * Uguale a todayRome su ogni ora: prova a caso in tests/trace-search.test.ts.
 */
export function romeDay(at: string): string {
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) return todayRome(at);
  const year = new Date(ms).getUTCFullYear();
  if (year < 1996 || year > 2099) return todayRome(at);
  let dst = dstByYear.get(year);
  if (!dst) { dst = [lastSundayAt1Utc(year, 2), lastSundayAt1Utc(year, 9)]; dstByYear.set(year, dst); }
  const offset = ms >= dst[0] && ms < dst[1] ? 7_200_000 : 3_600_000;
  return new Date(ms + offset).toISOString().slice(0, 10);
}
/**
 * romeDay con la memoria per ora UTC (il giorno di Roma cambia solo allo scoccare di un'ora UTC): una sola conversione
 * per ora anche su migliaia di uscite. Solo per ore ISO in UTC («…T06:00:00.000Z»), altrimenti romeDay.
 */
export function romeDayCache(): (at: string) => string {
  const byHour = new Map<string, string>();
  return (at: string) => {
    if (at.length < 14 || at[10] !== 'T' || !at.endsWith('Z')) return romeDay(at);
    const hour = at.slice(0, 13);
    let d = byHour.get(hour);
    if (d === undefined) { d = romeDay(at); byHour.set(hour, d); }
    return d;
  };
}
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const customerKey = (q: string) => q.trim().toLocaleLowerCase('it');
function customerMatches(o: Order, code: string | undefined, q: string): boolean {
  return o.customerId === q || (code ?? '').toLocaleLowerCase('it') === customerKey(q) || o.customer.toLocaleLowerCase('it').includes(customerKey(q));
}

/**
 * Uscita vista come shipmentViews (lib/shipments.ts) ma solo con quello che serve qui: n come orderShipments (stesso
 * riferimento = stessa uscita), ora, documento e carico della prima registrazione, quantità sommate SOLO sui lotti
 * dell'articolo, lotti corretti. Collaudo fase 1 (F9): shipmentViews su ogni ordine letto era la parte più cara di CPU.
 */
type Exit = Pick<ShipmentView, 'n' | 'reference' | 'at' | 'doc' | 'load' | 'swaps'> & { sums: Map<string, number>; notLeft: boolean };
/** Riga di vendita leggera: l'oggetto completo (TraceSale) si costruisce solo per le righe che vanno nella risposta. */
type SaleRow = { date: string; o: Order; view: Exit; lotId: string; lot: Lot; quantity: number; failed: boolean; notLeft: boolean; carried?: ExitCarried[] };
/** Uscite dell'ordine con quantità sui lotti dati, in ordine di n (uguali a shipmentViews su quei lotti: prova in tests/trace-search.test.ts). */
export function productExits(o: Pick<Order, 'documents'>, lots: { has(lotId: string): boolean }): Exit[] {
  const byRef = new Map<string, number>(); const byN = new Map<number, Exit>(); let hit = false;
  for (const d of o.documents) {
    const qs = d.quantities; if (!qs?.length) continue;
    const seen = byRef.get(d.reference); const n = seen ?? d.n ?? byRef.size + 1; if (seen === undefined) byRef.set(d.reference, n);
    let ex = byN.get(n);
    if (!ex) { ex = { n, reference: d.reference, at: d.at, doc: d.doc, load: d.load, swaps: [], sums: new Map(), notLeft: Boolean(d.notLeft) }; byN.set(n, ex); }
    for (const x of qs) if (lots.has(x.lotId)) { ex.sums.set(x.lotId, (ex.sums.get(x.lotId) ?? 0) + x.quantity); hit = true; }
    if (d.swaps?.length) ex.swaps.push(...d.swaps);
  }
  if (!hit) return [];
  const out = [...byN.values()];
  return out.length > 1 ? out.sort((a, b) => a.n - b.n) : out;
}

/** Tipo, numero e anno del documento di un'uscita: dal documento di TeamSystem, altrimenti letti nel riferimento. */
function docOf(view: Pick<ShipmentView, 'doc' | 'reference'>, date: string): Pick<TraceSale, 'date' | 'reference' | 'docKind' | 'docNumber' | 'docYear'> {
  if (view.doc?.number) return { date, reference: view.reference, docKind: view.doc.kind, docNumber: view.doc.number, docYear: date.slice(0, 4) };
  const parsed = refDoc(view.reference);
  return parsed ? { date, reference: view.reference, docKind: parsed.kind, docNumber: parsed.number, docYear: parsed.year ?? date.slice(0, 4) } : { date, reference: view.reference };
}

export function productHistory(input: TraceInput): TraceResult {
  const { state, productId, from, to } = input;
  const inPeriod = (day: string) => day >= from && day <= to;
  const product = state.products.find(p => p.id === productId);
  const hotLotIds = new Set(state.lots.map(l => l.id));
  const lots = new Map([...state.lots, ...(input.archivedLots ?? []).filter(l => !hotLotIds.has(l.id))].filter(l => l.productId === productId).map(l => [l.id, l]));
  const hotOrderIds = new Set(state.orders.map(o => o.id));
  const orders = [...state.orders, ...(input.archivedOrders ?? []).filter(o => !hotOrderIds.has(o.id))];
  const hotSessionIds = new Set(state.sessions.map(s => s.id));
  const sessions = [...state.sessions, ...(input.archivedSessions ?? []).filter(s => !hotSessionIds.has(s.id))].filter(s => s.productId === productId);
  const unit = product?.unit ?? sessions[0]?.unit ?? '';
  const box = { unit, unitsPerBox: product?.unitsPerBox ?? sessions[0]?.unitsPerBox ?? 1 };
  const customers = new Map((state.customers ?? []).map(c => [c.id, c]));
  const codeOf = (o: Order) => o.customerCode ?? (o.customerId ? customers.get(o.customerId)?.code : undefined);
  const q = input.customer?.trim() || undefined;
  const day = romeDayCache();
  // Riporti (F17): qui ci sono tutti i lotti dell'articolo (stato e archivio), quindi basta sapere se il lotto è suo.
  const productOf = (lotId: string) => (lots.has(lotId) ? productId : undefined);

  // 1. Righe leggere del periodo (e del cliente), senza testi: su mesi di uscite sono migliaia.
  const rows: SaleRow[] = [];
  for (const o of orders) {
    if (!o.documents.length || (q && !customerMatches(o, codeOf(o), q))) continue;
    // Riporti (F17): stessa numerazione delle uscite di shipmentViews (carriedOnExits la usa da sé).
    const carried = o.carried?.length ? carriedOnExits(o, productOf) : undefined;
    for (const view of productExits(o, lots)) {
      const date = view.doc?.date ?? day(view.at);
      if (!inPeriod(date)) continue;
      let failed: boolean | undefined;
      for (const [lotId, quantity] of view.sums) {
        if (quantity <= 0) continue;
        failed ??= o.documents.some(d => d.reference === view.reference && d.quantities?.length && d.failed);
        rows.push({ date, o, view, lotId, lot: lots.get(lotId)!, quantity, failed, notLeft: view.notLeft, carried: carried?.get(`${view.n}|${lotId}`) });
      }
    }
  }
  rows.sort((a, b) => cmp(a.date, b.date) || cmp(a.view.reference, b.view.reference) || cmp(a.lot.code, b.lot.code) || a.view.n - b.view.n);

  // 2. Totali e «a chi e quanto» su tutte le righe; consegne non riuscite e merce non partita escluse.
  const byCustomer = new Map<string, TraceCustomer & { exits: Set<Exit> }>();
  let sold = 0; let soldCartons = 0;
  for (const r of rows) {
    if (r.failed || r.notLeft) continue;
    const cartons = cartonsOf(box, r.quantity).cartons;
    sold += r.quantity; soldCartons += cartons;
    const key = r.o.customerId ?? r.o.customer;
    let c = byCustomer.get(key);
    if (!c) { const code = codeOf(r.o); c = { customer: r.o.customer, ...(code ? { customerCode: code } : {}), quantity: 0, cartons: 0, documents: 0, lastDate: r.date, exits: new Set() }; byCustomer.set(key, c); }
    c.quantity += r.quantity; c.cartons += cartons; c.exits.add(r.view); if (r.date > c.lastDate) c.lastDate = r.date;
  }

  // 3. Righe complete solo per le più recenti.
  // Documento e testo una volta per uscita (più lotti della stessa uscita lo condividono).
  const heads = new Map<Exit, ReturnType<typeof docOf> & { text: string }>();
  const sessionDays = new Map<string, string[]>();
  for (const s of sessions) { const list = sessionDays.get(s.lotCode); if (list) list.push(s.day); else sessionDays.set(s.lotCode, [s.day]); }
  const producedOf = (code: string) => producedDays(code, sessionDays.get(code) ?? []).produced[0];
  const sales = rows.slice(-TRACE_MAX_ROWS).map((r): TraceSale => {
    let head = heads.get(r.view);
    if (!head) { const h = docOf(r.view, r.date); head = { ...h, text: traceDocumentText(h) }; heads.set(r.view, head); }
    const c = r.o.customerId ? customers.get(r.o.customerId) : undefined;
    const code = codeOf(r.o);
    const load = r.view.load;
    // Forma fissa (niente spread di oggetti facoltativi): i campi assenti restano undefined e il JSON non li scrive.
    return {
      date: r.date, document: head.text, docKind: head.docKind, docNumber: head.docNumber, docYear: head.docYear, reference: r.view.reference,
      customer: r.o.customer, customerCode: code || undefined, phone: c?.phone || undefined, destination: destinationOf(r.o),
      lot: r.lot.code, lotId: r.lotId, expiry: r.lot.expiry || undefined, quantity: r.quantity, cartons: cartonsOf(box, r.quantity).cartons,
      vehicle: load?.vehicleName || undefined, plate: load?.plate || undefined, orderId: r.o.id, n: r.view.n,
      corrected: r.view.swaps.some(s => s.fromLotId === r.lotId || s.toLotId === r.lotId), failed: r.failed ? true : undefined,
      produced: producedOf(r.lot.code), ...exitTrace(state.tsFixes, r.o, r.view.n, new Set([r.lotId])),
      carried: r.carried,
    };
  });

  // F10: il giorno di un movimento è la data del documento (Move.day) quando c'è, altrimenti il giorno della registrazione.
  const moveDay = (m: RecallMove) => m.day ?? day(m.at);
  const moves = (input.moves ?? []).filter(m => lots.has(m.lotId) && inPeriod(moveDay(m)));
  const production: TraceProduction[] = [
    ...sessions.filter(s => inPeriod(s.day)).map((s): TraceProduction => ({ kind: 'lavorazione', day: s.day, lot: s.lotCode, cartons: s.cartons, scrapCartons: s.scrapCartons ?? 0, ...(s.ident ? { ident: s.ident } : {}), operator: s.operator, status: s.status })),
    ...moves.filter(m => m.kind === 'receive').map((m): TraceProduction => ({ kind: 'entrata', day: moveDay(m), lot: lots.get(m.lotId)!.code, cartons: cartonsOf(box, m.delta).cartons, scrapCartons: 0, ...(m.actor ? { operator: m.actor } : {}), detail: m.detail })),
  ].sort((a, b) => cmp(a.day, b.day) || cmp(a.lot, b.lot));

  // Resi: il cliente è quello dell'uscita col documento del reso (lot.returnDoc «DDT|812|2026»), cercata fra gli ordini letti.
  const returnMoves = moves.filter(m => m.kind === 'return');
  const wanted = new Set(returnMoves.map(m => lots.get(m.lotId)!.returnDoc).filter(Boolean) as string[]);
  const byDoc = new Map<string, { document: string; order: Order }>();
  if (wanted.size) for (const o of orders) for (const view of shipmentViews(o)) {
    const head = docOf(view, view.doc?.date ?? day(view.at));
    const key = `${head.docKind}|${head.docNumber}|${head.docYear}`;
    if (head.docNumber && wanted.has(key)) byDoc.set(key, { document: traceDocumentText(head), order: o });
  }
  const returns: TraceReturn[] = [];
  for (const m of returnMoves) {
    const l = lots.get(m.lotId)!;
    const sold = l.returnDoc ? byDoc.get(l.returnDoc) : undefined;
    // Col filtro si toglie solo il reso di una vendita letta di un altro cliente; senza vendita letta resta, con la nota.
    if (q && sold && !customerMatches(sold.order, codeOf(sold.order), q)) continue;
    const note = sold ? undefined : l.returnDoc ? TRACE_RETURN_OUTSIDE_TEXT : TRACE_RETURN_NODOC_TEXT;
    returns.push({ at: m.at, day: moveDay(m), lot: l.code, quantity: m.delta, ...(l.returnRef ? { reference: l.returnRef } : {}), ...(sold ? { document: sold.document, customer: sold.order.customer } : {}), detail: m.detail, ...(m.actor ? { actor: m.actor } : {}), ...(note ? { note } : {}) });
  }
  returns.sort((a, b) => cmp(a.at, b.at));

  const totals: TraceTotals = {
    sold, soldCartons, customers: byCustomer.size,
    producedCartons: production.filter(p => p.kind === 'lavorazione').reduce((t, p) => t + p.cartons, 0),
    entered: moves.filter(m => m.kind === 'receive').reduce((t, m) => t + m.delta, 0),
    returned: returns.reduce((t, r) => t + r.quantity, 0),
  };
  const fullTraceSince = state.carichi?.fullTraceSince;
  return {
    kind: 'product', productId, code: product?.code ?? sessions[0]?.productCode ?? '?', name: product?.name ?? sessions[0]?.productName ?? 'Articolo non nel catalogo', unit,
    from, to, ...(q ? { customer: q } : {}), sales, salesTotal: rows.length,
    byCustomer: [...byCustomer.values()].map(({ exits, ...c }) => ({ ...c, documents: exits.size })).sort((a, b) => b.quantity - a.quantity || cmp(a.customer, b.customer)),
    production, returns, totals,
    archiveIncluded: input.archiveIncluded, truncated: Boolean(input.truncated), ...(fullTraceSince ? { fullTraceSince } : {}), generatedAt: input.now ?? input.today,
  };
}

/** Frase sui limiti della ricerca per articolo (sempre una, sotto il risultato). */
export const TRACE_TRUNCATED_TEXT = 'Risultato incompleto: troppe righe da leggere. Scegli un periodo più breve o un cliente e controlla anche i documenti in TeamSystem.';
export const TRACE_LATE_TEXT = `Un ordine rimasto aperto più di ${TRACE_LATE_DAYS} giorni dopo la fine del periodo, e poi archiviato, non è compreso: per quelle uscite controlla anche TeamSystem.`;
export function traceLimitsText(r: Pick<TraceResult, 'truncated' | 'archiveIncluded'>): string {
  if (r.truncated) return TRACE_TRUNCATED_TEXT;
  return r.archiveIncluded ? `Cercato nello stato operativo, negli ordini e nelle lavorazioni archiviati e nello storico dei movimenti. ${TRACE_LATE_TEXT}` : 'In prova l’archivio non si legge: solo i dati di questo browser.';
}

/* ---------- Testi e CSV della ricerca per articolo (F10) ---------- */

const nf = (v: number) => new Intl.NumberFormat('it-IT').format(v);
export const traceTitle = (r: Pick<TraceResult, 'code' | 'name'>) => `STORICO DELL’ARTICOLO ${r.code} · ${r.name}`;
export const tracePeriodText = (r: Pick<TraceResult, 'from' | 'to' | 'customer'>) => `Dal ${dayText(r.from)} al ${dayText(r.to)}${r.customer ? ` · cliente: ${r.customer}` : ''}`;
/** «Venduti 60 CRT a 2 clienti in 3 uscite · prodotti 540 cartoni · resi 10 CRT». */
export function traceTotalsText(r: Pick<TraceResult, 'totals' | 'unit' | 'byCustomer'>): string {
  const u = r.unit ? ' ' + r.unit : '';
  const exits = r.byCustomer.reduce((t, c) => t + c.documents, 0);
  const parts = [r.totals.customers
    ? `Venduti ${nf(r.totals.sold)}${u} a ${r.totals.customers === 1 ? '1 cliente' : `${nf(r.totals.customers)} clienti`} in ${exits === 1 ? '1 uscita' : `${nf(exits)} uscite`}`
    : 'Nessuna vendita nel periodo'];
  if (r.totals.producedCartons) parts.push(`prodotti ${nf(r.totals.producedCartons)} cartoni`);
  if (r.totals.entered) parts.push(`entrati ${nf(r.totals.entered)}${u}`);
  if (r.totals.returned) parts.push(`resi ${nf(r.totals.returned)}${u}`);
  return parts.join(' · ');
}
/** Con più di TRACE_MAX_ROWS uscite la tabella mostra le più recenti; i totali le contano tutte. */
export const traceRowsText = (r: Pick<TraceResult, 'sales' | 'salesTotal'>) => r.salesTotal > r.sales.length ? `In tabella le ${nf(r.sales.length)} righe più recenti su ${nf(r.salesTotal)}: i totali le contano tutte. Il CSV ha le stesse righe della tabella.` : '';
/** Note di una riga di vendita: non partita, più tardi, da correggere, consegna non riuscita, lotto corretto, riporti (F17). */
export const traceSaleNotes = (x: TraceSale) => [...exitNotes(x), x.failed ? 'consegna non riuscita, merce rientrata' : '', x.corrected ? 'lotto corretto dopo la partenza' : '', carriedText(x.carried ?? [])].filter(Boolean);

export function traceCsvName(r: Pick<TraceResult, 'code' | 'from' | 'to'>): string {
  return `prima-colazione-storico-${r.code.replace(/[^A-Za-z0-9_-]/g, '_')}-${r.from}-${r.to}.csv`;
}
/** CSV della ricerca per articolo: come quello del richiamo (; come separatore, CRLF, BOM), una riga per voce con la sezione. */
export function traceCsv(r: TraceResult): string {
  const head = ['Sezione', 'Codice articolo', 'Articolo', 'Data', 'Documento', 'Cliente', 'Codice cliente', 'Destinazione', 'Lotto', 'TMC', 'Prodotto il', 'Quantità', 'Unità', 'Cartoni', 'Mezzo', 'Pedana', 'Note'];
  const base = (section: string) => [section, r.code, r.name];
  const rows: unknown[][] = [];
  for (const x of r.sales) rows.push([...base('Vendita'), dayText(x.date), x.document, x.customer, x.customerCode ?? '', x.destination, x.lot, dayText(x.expiry ?? ''), dayText(x.produced ?? ''), x.quantity, r.unit, x.cartons, [x.vehicle, x.plate].filter(Boolean).join(' · '), palletsText(x), [`ordine ${x.orderId.slice(0, 8).toUpperCase()} uscita ${x.n}`, ...traceSaleNotes(x)].join(' · ')]);
  for (const c of r.byCustomer) rows.push([...base('A chi e quanto'), dayText(c.lastDate), '', c.customer, c.customerCode ?? '', '', '', '', '', c.quantity, r.unit, c.cartons, '', '', `${c.documents} ${c.documents === 1 ? 'uscita' : 'uscite'}, l’ultima il ${dayText(c.lastDate)}`]);
  for (const p of r.production) rows.push([...base(p.kind === 'lavorazione' ? 'Lavorazione' : 'Entrata'), dayText(p.day), '', '', '', '', p.lot, '', '', '', 'cartoni', p.cartons, '', '', [p.ident ? `IDENT. ${p.ident}` : '', p.scrapCartons ? `scarti ${p.scrapCartons}` : '', p.operator ? `operatore ${p.operator}` : '', p.detail ?? ''].filter(Boolean).join(' · ')]);
  for (const x of r.returns) rows.push([...base('Reso'), dayText(x.day), x.document ?? x.reference ?? '', x.customer ?? '', '', '', x.lot, '', '', x.quantity, r.unit, '', '', '', [x.detail, x.note ?? ''].filter(Boolean).join(' · ')]);
  rows.push([...base('Limiti'), stampText(r.generatedAt), '', '', '', '', '', '', '', '', '', '', '', '', `${tracePeriodText(r)}. ${traceTotalsText(r)}. ${traceRowsText(r)} ${traceLimitsText(r)}`.replace(/\s+/g, ' ').trim()]);
  return '\ufeff' + [head, ...rows].map(row => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
}
