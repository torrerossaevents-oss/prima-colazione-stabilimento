/**
 * Richiamo di un lotto (carichi 5/9, dal 11/12/2026): chi ha ricevuto il lotto X, con telefono, documento, data e
 * cartoni, anche negli ordini archiviati; cosa resta in magazzino, quali ordini aperti lo prenotano, le lavorazioni e
 * gli altri movimenti; il conto del lotto. Calcolo puro, di sola lettura: niente orologio (today e now arrivano da
 * fuori), niente stato modificato. Lo usano il server (GET /api/workspace/recall) e, in modalità prova, il browser.
 *
 * Il richiamo è per articolo + codice lotto: lo stesso codice AAMMGG vale per tutti gli articoli fatti quel giorno e
 * lo stesso lotto può stare su più righe (una per area). Senza articolo si cercano tutti gli articoli con quel codice.
 */
import { autoPalletMulti, orderShipments, palletsMismatch, productionLotDay, todayRome, type Lot, type Move, type NotLeftWhere, type Order, type Session, type State } from './domain.ts';
import { cartonsOf } from './pallet-plan.ts';
import { shipmentViews, type ShipmentView } from './shipments.ts';
import { bigWidthMm } from './pick-list.ts';
import { isEmptySearch } from './item-search.ts';

/** Movimento dello storico su un lotto, come lo legge il server da workspace_audit (json_each dei moves). */
/** day (F6): data del documento dello scarico al numero, se diversa dal giorno dell'evento (Move.day). */
export type RecallMove = { at: string; action: string; detail: string; actor?: string; lotId: string; delta: number; kind: Move['kind']; day?: string };
export type RecallInput = {
  state: State; lot: string; productId?: string;
  archivedOrders?: Order[]; archivedLots?: Lot[]; archivedSessions?: Session[]; moves?: RecallMove[];
  /** true se la ricerca ha letto anche l'archivio (server); false in prova. */
  archiveIncluded: boolean;
  /** true se una lettura ha superato il suo limite: il risultato è incompleto. */
  truncated?: boolean;
  today: string;
  /** Ora della ricerca (ISO); assente = today. */
  now?: string;
  /**
   * Articolo dei lotti che non sono né nello stato né fra i lotti d'archivio letti (il server li legge solo quando
   * servono ai riporti: recallUnknownLots). Senza, un lotto sconosciuto non conta per i riporti.
   */
  lotProducts?: Record<string, string>;
};
export type RecallReceived = {
  customer: string; customerCode?: string; phone?: string; email?: string; destination: string; document: string; date: string;
  cartons: number; quantity: number; vehicle?: string; plate?: string; tempC?: number; nc: boolean; orderId: string; n: number;
  /** Il lotto partito è stato corretto dopo la partenza (order.fixShippedLot). */
  corrected: boolean;
  /** Consegna non riuscita (giro 2, punto 2): la riga resta, con la nota «consegna non riuscita, merce rientrata». */
  failed?: true;
  /** Ora vera di partenza (load.time, giro 2 punto 10), se scritta. */
  time?: string;
  /** Parte di questa uscita che viene da riporti entrati nell'ordine (PR F, F17): una voce per riporto. */
  carried?: ExitCarried[];
} & ExitTrace;
/**
 * Pedane, «Merce non partita» e voce aperta in TeamSystem di un'uscita (flusso completo, F10), per il richiamo e la
 * ricerca per articolo. Tutto facoltativo: le uscite di prima non hanno niente di questo.
 */
export type ExitTrace = {
  /** Pedane dell'ultima versione confermata con i lotti cercati, in cartoni: «P1 (30), P2 (10)». */
  pallets?: string;
  /** L'ultima versione delle pedane non torna con l'uscita (palletsMismatch): «pedane da ricontrollare», nessuna pedana. */
  palletsCheck?: true;
  /** Ultima versione proposta in automatico con il lotto vecchio su più pedane (autoPalletMulti). */
  palletsAuto?: true;
  /** Voce «partito-diverso» ancora aperta per l'ordine (A1 della v4): «da correggere in TeamSystem». */
  tsFix?: true;
  /** «Merce non partita» (F7): parte più tardi (giorno e posto) oppure non parte più. */
  late?: { day: string; where: NotLeftWhere };
  notLeft?: true;
};
export type RecallStock = { lotId: string; area: string; expiry: string; quantity: number; blocked: number; reserved: number };
export type RecallOpenOrder = { orderId: string; customer: string; quantity: number; status: Order['status'] };
export type RecallSession = { day: string; ident?: string; cartons: number; scrapCartons: number; operator: string; status: Session['status'] };
/** day (F10): data del documento del movimento (Move.day), se diversa dal giorno della registrazione. */
export type RecallOtherMove = { at: string; kind: Move['kind']; delta: number; detail: string; actor?: string; day?: string };
export type RecallBalance = { produced: number; shipped: number; stock: number; scrapped: number; consumed: number; adjusted: number; returned: number; diff: number; ok: boolean; entered: boolean };
export type RecallItem = {
  productId: string; code: string; name: string; unit: string; lot: string; expiries: string[]; ids: string[];
  /** Giorni di produzione (F10): quelli delle lavorazioni del lotto; senza lavorazioni, il giorno scritto nel lotto AAMMGG. */
  produced: string[]; producedFromCode: boolean;
  received: RecallReceived[]; inStock: RecallStock[]; openOrders: RecallOpenOrder[]; sessions: RecallSession[]; otherMoves: RecallOtherMove[];
  balance: RecallBalance;
};
export type RecallResult = { lot: string; productId?: string; items: RecallItem[]; archiveIncluded: boolean; truncated: boolean; fullTraceSince?: string; generatedAt: string };

/** Lotto da cercare: senza spazi e senza una «L» davanti se il resto sono cifre («L 261204» → «261204»). */
/**
 * Controllo di «Cerca» nel richiamo (lot = lotto già normalizzato, normalizeLotQuery): '' = si cerca, se no il messaggio.
 * Il campo «Articolo» con solo spazi o «·» vale come vuoto, come nell'elenco del campo (isEmptySearch, revisione del
 * reparto del 17/12/2026, tests/ritocchi-correzioni.test.ts).
 */
export function recallFormError(f: { lot: string; productId: string; productText: string }): string {
  if (!f.productId && !isEmptySearch(f.productText)) return `Scegli l’articolo dall’elenco sotto il campo: «${f.productText.trim()}» non è ancora scelto.`;
  if (!f.lot && !f.productId) return 'Scrivi il lotto oppure scegli l’articolo, per esempio 261204 o 00123.';
  if (f.lot.length > 80) return 'Scrivi il lotto da cercare, per esempio 261204.';
  return '';
}

export function normalizeLotQuery(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.replace(/\s+/g, '') : '';
  return /^[Ll]\d+$/.test(s) ? s.slice(1) : s;
}

/** Forma accettata per l'articolo nella richiesta (id dello stato). */
export const RECALL_PRODUCT_ID = /^[A-Za-z0-9_:.|-]{1,160}$/;
/** Massimi delle letture del server: oltre, il risultato è segnalato come tagliato. */
export const RECALL_MAX_ORDERS = 2000;
export const RECALL_MAX_MOVES = 5000;
export const RECALL_MAX_SESSIONS = 500;

/** Movimenti che non sono uscite verso i clienti, prodotti o spostamenti: vanno in «Altri movimenti». */
const OTHER_KINDS: ReadonlySet<Move['kind']> = new Set(['receive', 'return', 'adjust', 'scrap', 'consume', 'production-adjust']);
export const MOVE_KIND_NAMES: Record<Move['kind'], string> = {
  receive: 'Entrata', return: 'Reso', dispatch: 'Partenza', transfer: 'Spostamento', adjust: 'Rettifica', scrap: 'Scarto',
  consume: 'Consumo interno', produce: 'Produzione', 'production-adjust': 'Correzione della produzione',
};
export const ORDER_STATUS_NAMES: Record<Order['status'], string> = { reserved: 'Prenotato', prepared: 'Pronto', partial: 'Partito in parte', dispatched: 'Partito', cancelled: 'Annullato' };

/** Audit dello stato (prova, voci vecchie rimaste nello stato) → movimenti sui lotti. */
export function movesFromAudit(audit: State['audit']): RecallMove[] {
  const out: RecallMove[] = [];
  for (const a of audit) for (const m of a.moves ?? []) out.push({ at: a.at, action: a.action, detail: a.detail, ...(a.actor ? { actor: a.actor } : {}), lotId: m.lotId, delta: m.delta, kind: m.kind, ...(m.day ? { day: m.day } : {}) });
  return out;
}

function destinationOf(o: Order): string {
  if (o.delivery === 'ritira') return 'Ritira il cliente';
  return o.deliveryAddress || o.destination || '';
}

/* ---------- Pedane, merce non partita, voce in TeamSystem (flusso completo, F10) ---------- */

const nfIt = (v: number) => new Intl.NumberFormat('it-IT').format(v);
/**
 * Uscita n vista per la ricerca. Pedane (R1 della v3): dall'ultima versione confermata sulla prima registrazione
 * dell'uscita, solo se le somme tornano con l'uscita (palletsMismatch): altrimenti «pedane da ricontrollare» e nessuna
 * pedana, così non compare mai un lotto che non è partito con quell'uscita. lots: i lotti cercati.
 */
export function exitTrace(fixes: State['tsFixes'], o: Order, n: number, lots: { has(lotId: string): boolean }): ExitTrace {
  const docs = o.documents.filter(d => d.quantities?.length);
  const i = orderShipments(o).findIndex(x => x.n === n);
  const first = i < 0 ? undefined : docs[i];
  const out: ExitTrace = {};
  const last = first?.prepared?.loads?.at(-1);
  if (last) {
    if (palletsMismatch(o, n)) out.palletsCheck = true;
    else {
      const on = last.pallets.map((p, k) => [k + 1, p.r.reduce((t, [lotId, q]) => t + (lots.has(lotId) ? q : 0), 0)] as const).filter(([, q]) => q > 0);
      if (on.length) out.pallets = on.map(([k, q]) => `P${k} (${nfIt(q)})`).join(', ');
      if (autoPalletMulti(o, n)) out.palletsAuto = true;
    }
  }
  if (fixes?.some(f => f.kind === 'partito-diverso' && f.orderId === o.id)) out.tsFix = true;
  if (first?.late) out.late = { day: first.late.day, where: first.late.where };
  if (first?.notLeft) out.notLeft = true;
  return out;
}
export const PALLETS_CHECK_TEXT = 'pedane da ricontrollare';
export const PALLETS_AUTO_TEXT = 'pedana proposta in automatico';
export const TS_FIX_TEXT = 'da correggere in TeamSystem';
export const NOT_LEFT_TEXT = 'non partita: non conta come consegnata';
export const lateText = (late: NonNullable<ExitTrace['late']>) => `parte più tardi, il ${late.day.split('-').reverse().join('/')}, ferma ${late.where === 'cella' ? 'in cella' : 'sul camion'}`;
/** Pedana a video e in stampa: «P1 (30), P2 (10)», «pedane da ricontrollare», con «pedana proposta in automatico». */
export function palletsText(x: ExitTrace): string {
  if (x.palletsCheck) return PALLETS_CHECK_TEXT;
  return [x.pallets ? 'pedana ' + x.pallets : '', x.palletsAuto ? PALLETS_AUTO_TEXT : ''].filter(Boolean).join(' · ');
}
/** Note dell'uscita che contano per la ricerca: non partita, parte più tardi, da correggere in TeamSystem. */
export function exitNotes(x: ExitTrace): string[] {
  return [x.notLeft ? NOT_LEFT_TEXT : '', x.late && !x.notLeft ? lateText(x.late) : '', x.tsFix ? TS_FIX_TEXT : ''].filter(Boolean);
}
/** Giorni di produzione (F10): lavorazioni del lotto, altrimenti il giorno del codice AAMMGG. */
export function producedDays(lot: string, sessionDays: string[]): { produced: string[]; producedFromCode: boolean } {
  const days = [...new Set(sessionDays)].sort();
  if (days.length) return { produced: days, producedFromCode: false };
  const day = productionLotDay(lot);
  return { produced: day ? [day] : [], producedFromCode: Boolean(day) };
}
/** «Prodotto il 04/12/2026», «Prodotto il 04/12/2026 e il 05/12/2026», «… (dal codice del lotto)». */
export function producedText(x: { produced: string[]; producedFromCode: boolean }): string {
  if (!x.produced.length) return 'Giorno di produzione non noto';
  const days = x.produced.map(d => d.split('-').reverse().join('/'));
  const list = days.length === 1 ? days[0] : `${days.slice(0, -1).join(', il ')} e il ${days.at(-1)}`;
  return `Prodotto il ${list}${x.producedFromCode ? ' (dal codice del lotto)' : ''}`;
}

/* ---------- Origine dei riporti (PR F, pezzo F17, 14/12/2026) ---------- */

/**
 * Parte di un'uscita (per lotto) coperta da un riporto entrato nell'ordine: da quale ordine viene, di che giorno, quante
 * volte è stato riportato. Senza prezzo: la ricerca la vede anche il laboratorio, che i prezzi non li vede.
 */
export type ExitCarried = { carryId: string; fromOrderId: string; fromCustomerOrderNo?: string; fromDate: string; quantity: number; times: number };

/**
 * Riporti sulle uscite di un ordine, per chiave «n|lotId». Regola (criterio 3 del giudice degli ordini parziali, come
 * order.cancel e linePrices): per ogni articolo la merce partita copre per prima i riporti, nell'ordine delle voci di
 * order.carried, uscita dopo uscita (n crescente) e, dentro l'uscita, nell'ordine dei suoi lotti. Conta anche
 * un'uscita poi non riuscita: la merce era partita (order.cancel fa lo stesso con shipped). Bastano order.carried e i
 * documenti dell'ordine: l'ordine di origine può essere archiviato o non esserci più. productOf dice l'articolo di un
 * lotto; un lotto sconosciuto non conta. Calcolo puro.
 */
export function carriedOnExits(order: Pick<Order, 'documents'> & Partial<Pick<Order, 'carried'>>, productOf: (lotId: string) => string | undefined, views?: ShipmentView[]): Map<string, ExitCarried[]> {
  const out = new Map<string, ExitCarried[]>();
  const carried = Array.isArray(order.carried) ? order.carried : [];
  if (!carried.length) return out;
  const budget = carried.map(c => ({ c, left: c.quantity }));
  for (const view of views ?? shipmentViews(order)) {
    for (const { lotId, quantity } of view.quantities) {
      if (quantity <= 0) continue;
      const productId = productOf(lotId);
      if (!productId) continue;
      let rest = quantity;
      for (const b of budget) {
        if (rest <= 0) break;
        if (b.c.productId !== productId || b.left <= 0) continue;
        const q = Math.min(rest, b.left); b.left -= q; rest -= q;
        const key = `${view.n}|${lotId}`;
        const list = out.get(key) ?? [];
        if (!list.length) out.set(key, list);
        list.push({ carryId: b.c.carryId, fromOrderId: b.c.fromOrderId, ...(b.c.fromCustomerOrderNo ? { fromCustomerOrderNo: b.c.fromCustomerOrderNo } : {}), fromDate: b.c.fromDate, quantity: q, times: b.c.times });
      }
    }
  }
  return out;
}

/** Voci uguali (stesso riporto) sommate, nell'ordine in cui compaiono: per una riga che unisce più lotti. */
function mergeCarried(lists: ExitCarried[][]): ExitCarried[] {
  const byId = new Map<string, ExitCarried>();
  for (const list of lists) for (const x of list) {
    const seen = byId.get(x.carryId);
    if (seen) seen.quantity += x.quantity; else byId.set(x.carryId, { ...x });
  }
  return [...byId.values()];
}

/**
 * «di cui 40 riportati dall’ordine n. 4501 del 14/12» (numero dell'ordine del cliente) oppure «dall’ordine 3F2A9C1B
 * del 14/12» (codice del gestionale); più riporti separati da virgola; «, riportato 2 volte» se è passato per più ordini.
 * Testo solo interno (ricerca e richiamo): mai sul documento.
 */
export function carriedText(list: ExitCarried[]): string {
  if (!list.length) return '';
  return 'di cui ' + list.map(x => {
    const order = x.fromCustomerOrderNo ? `n. ${x.fromCustomerOrderNo}` : x.fromOrderId.slice(0, 8).toUpperCase();
    return `${new Intl.NumberFormat('it-IT').format(x.quantity)} riportati dall’ordine ${order} del ${x.fromDate.split('-').slice(1).reverse().join('/')}${x.times > 1 ? ` (riportato ${x.times} volte)` : ''}`;
  }).join(', ');
}

/**
 * Lotti di cui il richiamo non sa l'articolo e che servono ai riporti: uscite degli ordini con order.carried che
 * toccano il lotto cercato, su lotti che non sono né nello stato né fra i lotti d'archivio letti (il server legge solo
 * quelli con il codice cercato). Il server ne legge l'articolo dopo il batch: l'articolo di un lotto non cambia mai e
 * un lotto passa solo dallo stato all'archivio, quindi la lettura in più non può contraddire il batch.
 */
export function recallUnknownLots(input: Pick<RecallInput, 'state' | 'lot' | 'productId' | 'archivedOrders' | 'archivedLots'>): string[] {
  const { state } = input;
  const lot = normalizeLotQuery(input.lot);
  const known = new Set([...state.lots, ...(input.archivedLots ?? [])].map(l => l.id));
  const wanted = new Set([...state.lots, ...(input.archivedLots ?? [])].filter(l => l.code === lot && (!input.productId || l.productId === input.productId)).map(l => l.id));
  const hotIds = new Set(state.orders.map(o => o.id));
  const out = new Set<string>();
  for (const o of [...state.orders, ...(input.archivedOrders ?? []).filter(o => !hotIds.has(o.id))]) {
    if (!Array.isArray(o.carried) || !o.carried.length) continue;
    const lotIds = o.documents.flatMap(d => (d.quantities ?? []).map(q => q.lotId));
    if (!lotIds.some(id => wanted.has(id))) continue;
    for (const id of lotIds) if (!known.has(id)) out.add(id);
  }
  return [...out];
}

export function recallLot(input: RecallInput): RecallResult {
  const { state, today } = input;
  const lot = normalizeLotQuery(input.lot);
  const generatedAt = input.now ?? today;
  const archivedLots = input.archivedLots ?? [];
  const hotIds = new Set(state.lots.map(l => l.id));
  // Lotti con quel codice: prima i caldi, poi quelli d'archivio che non sono già nello stato.
  const allLots = [...state.lots, ...archivedLots.filter(l => !hotIds.has(l.id))].filter(l => l.code === lot && (!input.productId || l.productId === input.productId));
  const hotSessionIds = new Set(state.sessions.map(s => s.id));
  const allSessions = [...state.sessions, ...(input.archivedSessions ?? []).filter(s => !hotSessionIds.has(s.id))].filter(s => s.lotCode === lot && (!input.productId || s.productId === input.productId));
  const hotOrderIds = new Set(state.orders.map(o => o.id));
  const allOrders = [...state.orders, ...(input.archivedOrders ?? []).filter(o => !hotOrderIds.has(o.id))];
  const productIds = [...new Set([...allLots.map(l => l.productId), ...allSessions.map(s => s.productId)])];
  const customers = new Map((state.customers ?? []).map(c => [c.id, c]));
  const reserved = new Map<string, number>();
  for (const o of state.orders) if (o.status !== 'cancelled' && o.status !== 'dispatched') for (const l of o.lines) { const open = l.quantity - l.shipped; if (open > 0) reserved.set(l.lotId, (reserved.get(l.lotId) ?? 0) + open); }
  const moves = input.moves ?? [];
  // Articolo di ogni lotto, per i riporti (F17): stato, lotti d'archivio letti, poi quelli letti apposta dal server.
  const lotProduct = new Map<string, string>(Object.entries(input.lotProducts ?? {}));
  for (const l of [...archivedLots, ...state.lots]) lotProduct.set(l.id, l.productId);
  const productOf = (lotId: string) => lotProduct.get(lotId);
  const carriedByOrder = new Map<string, Map<string, ExitCarried[]>>();
  const carriedOf = (o: Order) => {
    let m = carriedByOrder.get(o.id);
    if (!m) { m = carriedOnExits(o, productOf); carriedByOrder.set(o.id, m); }
    return m;
  };

  const items = productIds.map((productId): RecallItem => {
    const product = state.products.find(p => p.id === productId);
    const lots = allLots.filter(l => l.productId === productId);
    const ids = new Set(lots.map(l => l.id));
    const sessions = allSessions.filter(s => s.productId === productId);
    const unit = product?.unit ?? sessions[0]?.unit ?? '';
    const box = { unit, unitsPerBox: product?.unitsPerBox ?? sessions[0]?.unitsPerBox ?? 1 };
    const received: RecallReceived[] = [];
    for (const o of allOrders) {
      for (const view of shipmentViews(o)) {
        const quantity = view.quantities.filter(q => ids.has(q.lotId)).reduce((t, q) => t + q.quantity, 0);
        if (quantity <= 0) continue;
        const c = o.customerId ? customers.get(o.customerId) : undefined;
        const load = view.load;
        const temp = load?.tempC2 ?? load?.tempC;
        const carried = o.carried?.length ? mergeCarried(view.quantities.filter(q => ids.has(q.lotId)).map(q => carriedOf(o).get(`${view.n}|${q.lotId}`) ?? [])) : [];
        received.push({
          customer: o.customer, ...(o.customerCode ?? c?.code ? { customerCode: o.customerCode ?? c?.code } : {}),
          ...(c?.phone ? { phone: c.phone } : {}), ...(c?.email ? { email: c.email } : {}),
          destination: destinationOf(o), document: view.reference, date: view.doc?.date ?? todayRome(view.at),
          cartons: cartonsOf(box, quantity).cartons, quantity,
          ...(load?.vehicleName ? { vehicle: load.vehicleName } : {}), ...(load?.plate ? { plate: load.plate } : {}),
          ...(typeof temp === 'number' ? { tempC: temp } : {}), nc: Boolean(load?.nc), orderId: o.id, n: view.n,
          corrected: view.swaps.some(s => ids.has(s.fromLotId) || ids.has(s.toLotId)),
          ...(o.documents.some(d => d.reference === view.reference && d.quantities?.length && d.failed) ? { failed: true as const } : {}),
          ...(load?.time ? { time: load.time } : {}),
          ...exitTrace(state.tsFixes, o, view.n, ids),
          ...(carried.length ? { carried } : {}),
        });
      }
    }
    received.sort((a, b) => a.date.localeCompare(b.date) || a.customer.localeCompare(b.customer, 'it') || a.n - b.n);
    const inStock = state.lots.filter(l => ids.has(l.id) && (l.quantity > 0 || l.blocked > 0))
      .map(l => ({ lotId: l.id, area: recallArea(l), expiry: l.expiry, quantity: l.quantity, blocked: l.blocked, reserved: reserved.get(l.id) ?? 0 }))
      .sort((a, b) => a.area.localeCompare(b.area, 'it'));
    const openOrders: RecallOpenOrder[] = [];
    for (const o of state.orders) {
      if (o.status === 'cancelled' || o.status === 'dispatched') continue;
      const quantity = o.lines.filter(l => ids.has(l.lotId)).reduce((t, l) => t + Math.max(0, l.quantity - l.shipped), 0);
      if (quantity > 0) openOrders.push({ orderId: o.id, customer: o.customer, quantity, status: o.status });
    }
    const itemMoves = moves.filter(m => ids.has(m.lotId));
    const sum = (kinds: Move['kind'][]) => itemMoves.filter(m => kinds.includes(m.kind)).reduce((t, m) => t + m.delta, 0);
    const produced = sum(['receive', 'produce', 'production-adjust']);
    const shipped = -sum(['dispatch']);
    const scrapped = -sum(['scrap']);
    const consumed = -sum(['consume']);
    const adjusted = sum(['adjust']);
    const returned = sum(['return']);
    const stock = state.lots.filter(l => ids.has(l.id)).reduce((t, l) => t + l.quantity, 0);
    const diff = stock - (produced + adjusted + returned - shipped - scrapped - consumed);
    const expiries = [...new Set([...lots.map(l => l.expiry), ...sessions.map(s => s.expiry)].filter(Boolean))].sort();
    return {
      productId, code: product?.code ?? sessions[0]?.productCode ?? '?', name: product?.name ?? sessions[0]?.productName ?? 'Articolo non nel catalogo', unit, lot, expiries, ids: [...ids],
      ...producedDays(lot, sessions.map(s => s.day)),
      received, inStock, openOrders,
      sessions: sessions.map(s => ({ day: s.day, ...(s.ident ? { ident: s.ident } : {}), cartons: s.cartons, scrapCartons: s.scrapCartons ?? 0, operator: s.operator, status: s.status }))
        .sort((a, b) => a.day.localeCompare(b.day)),
      otherMoves: itemMoves.filter(m => OTHER_KINDS.has(m.kind)).map(m => ({ at: m.at, kind: m.kind, delta: m.delta, detail: m.detail, ...(m.actor ? { actor: m.actor } : {}), ...(m.day ? { day: m.day } : {}) })),
      balance: { produced, shipped, stock, scrapped, consumed, adjusted, returned, diff, ok: diff === 0, entered: sum(['produce', 'production-adjust']) === 0 && produced > 0 },
    };
  }).sort((a, b) => a.code.localeCompare(b.code, 'it'));

  const fullTraceSince = state.carichi?.fullTraceSince;
  return { lot, ...(input.productId ? { productId: input.productId } : {}), items, archiveIncluded: input.archiveIncluded, truncated: Boolean(input.truncated), ...(fullTraceSince ? { fullTraceSince } : {}), generatedAt };
}

/* ---------- Testi comuni a schermata, stampa e CSV ---------- */

const nf = (v: number) => new Intl.NumberFormat('it-IT').format(v);
export const dayText = (day: string) => day ? day.split('-').reverse().join('/') : '';
/** «10/12/2026 alle 16:42» (ora di Roma). Con un giorno senza ora: solo il giorno. */
export function stampText(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return dayText(iso);
  return new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso)).replace(', ', ' alle ');
}
/** «16:42» (ora di Roma). */
export function timeText(iso: string): string {
  return new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(iso));
}
/** «−21,5 °C» (meno U+2212, virgola). */
export function recallTempText(v: number): string { return (v < 0 ? '−' : '') + Math.abs(v).toFixed(1).replace('.', ',') + ' °C'; }

export function recallTitle(lot: string): string { return `RICHIAMO DEL LOTTO L ${lot}`; }
/**
 * Avviso sul lotto scritto (collaudo C+D, F10): i lotti della produzione sono una data di 6 cifre AAMMGG. Un'altra forma
 * («2612», «abc!») non si rifiuta, perché i lotti ricevuti (materie prime, imballi) possono essere scritti diversamente,
 * ma si dice prima della ricerca e accanto a «non è nel gestionale». Vuoto = lotto AAMMGG con una data vera.
 */
export function lotFormatNote(q: string): string {
  if (!q) return '';
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec(q);
  if (m) { const y = 2000 + Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]); const dt = new Date(Date.UTC(y, mo - 1, d)); if (dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) return ''; }
  return `«${q}» non è un lotto della produzione: quelli sono una data di 6 cifre AAMMGG, per esempio 261204. Si cerca lo stesso fra i lotti scritti così (materie prime, imballi).`;
}
export function recallItemLine(item: Pick<RecallItem, 'code' | 'name' | 'expiries'>): string {
  return [item.code, item.name, item.expiries.length ? 'TMC ' + item.expiries.map(dayText).join(', ') : ''].filter(Boolean).join(' · ');
}
export function recallSearchLine(r: Pick<RecallResult, 'generatedAt' | 'archiveIncluded'>): string {
  return `Ricerca del ${stampText(r.generatedAt)} · comprende gli ordini archiviati: ${r.archiveIncluded ? 'SÌ' : 'NO'}`;
}
/**
 * Clienti del richiamo senza telefono né email (collaudo giro 1). Giro 2 (punto 12): un totale unico in cima al richiamo,
 * per tutti gli articoli, senza l'elenco (che si tagliava): l'elenco è nel CSV. «» se ci sono tutti.
 */
export function recallNoContactText(r: Pick<RecallResult, 'items'>): string {
  const names = new Set(r.items.flatMap(it => it.received.filter(x => !x.phone && !x.email && !x.notLeft).map(x => x.customer)));
  if (!names.size) return '';
  return `Senza recapito: ${names.size} ${names.size === 1 ? 'cliente' : 'clienti'}, elenco nel CSV. Cerca telefono o email prima di chiamare.`;
}
export function fullTraceText(since?: string): string {
  return since
    ? `Il gestionale vede tutte le uscite dal ${dayText(since)}. Prima di quella data, e per i lotti che non conosce, controlla anche i DDT in TeamSystem.`
    : 'Non è ancora indicato da quando tutte le uscite passano dal gestionale: controlla anche i DDT in TeamSystem.';
}
export const RECALL_TRIAL_TEXT = 'In prova l’archivio non si legge: solo i dati di questo browser.';
export const RECALL_TRUNCATED_TEXT = 'Risultato incompleto: troppe righe da leggere. Scegli l’articolo per restringere la ricerca e controlla anche i DDT in TeamSystem.';
/** Frase sui limiti della ricerca (sempre una, sotto il risultato). */
export function recallLimitsText(r: Pick<RecallResult, 'archiveIncluded' | 'truncated'>): string {
  if (r.truncated) return RECALL_TRUNCATED_TEXT;
  return r.archiveIncluded ? 'Cercato nello stato operativo, negli ordini e nelle lavorazioni archiviati e nello storico dei movimenti.' : RECALL_TRIAL_TEXT;
}

/** Conto del lotto: «Prodotti 540 = partiti 420 + in magazzino 108 + scartati 12: il conto torna» oppure con la differenza. */
export function balanceText(b: RecallBalance, unit: string): { equation: string; verdict: string } {
  const left = [`${b.entered ? 'Entrati' : 'Prodotti'} ${nf(b.produced)}`];
  if (b.returned) left.push(`resi ${nf(b.returned)}`);
  if (b.adjusted > 0) left.push(`rettifiche in più ${nf(b.adjusted)}`);
  const right = [`partiti ${nf(b.shipped)}`, `in magazzino ${nf(b.stock)}`];
  if (b.scrapped) right.push(`scartati ${nf(b.scrapped)}`);
  if (b.consumed) right.push(`consumati ${nf(b.consumed)}`);
  if (b.adjusted < 0) right.push(`rettifiche in meno ${nf(-b.adjusted)}`);
  const u = unit ? ' ' + unit : '';
  if (b.ok) return { equation: `${left.join(' + ')} = ${right.join(' + ')}`, verdict: 'il conto torna' };
  return { equation: `${left.join(' + ')} ≠ ${right.join(' + ')}`, verdict: b.diff < 0 ? `Mancano ${nf(-b.diff)}${u}: da verificare` : `Ci sono ${nf(b.diff)}${u} in più: da verificare` };
}
export function balanceLine(b: RecallBalance, unit: string): string {
  const t = balanceText(b, unit);
  return b.ok ? `${t.equation}: ${t.verdict}` : `${t.equation}. ${t.verdict}.`;
}
export function vehicleText(r: Pick<RecallReceived, 'vehicle' | 'plate'>): string { return [r.vehicle, r.plate].filter(Boolean).join(' · '); }
export function simulationText(startedAt: string, endedAt: string): string {
  return `SIMULAZIONE – NON È UN RICHIAMO · inizio ${timeText(startedAt)} · fine ${timeText(endedAt)}`;
}

/* ---------- CSV ---------- */

export const csvCell = (v: unknown) => '"' + String(v ?? '').replaceAll('"', '""').replace(/^[=+\-@\t\r]/, "'$&") + '"';
/** Nome del file: in simulazione porta «SIMULAZIONE», così non si confonde con un richiamo vero. */
export function recallCsvName(r: Pick<RecallResult, 'lot' | 'generatedAt'>, opts: { simulation?: boolean } = {}): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(r.generatedAt) ? r.generatedAt : todayRome(r.generatedAt);
  return `prima-colazione-richiamo-${opts.simulation ? 'SIMULAZIONE-' : ''}${r.lot.replace(/[^A-Za-z0-9_-]/g, '_')}-${day}.csv`;
}
/** CSV del richiamo: ; come separatore, righe CRLF, BOM all'inizio (Excel in italiano). Una riga per voce, con la sezione.
 *  In simulazione la prima riga è «SIMULAZIONE – NON È UN RICHIAMO · inizio … · fine …», come la fascia della stampa. */
export function recallCsv(r: RecallResult, opts: { simulation?: { startedAt: string; endedAt: string } } = {}): string {
  const head = ['Sezione', 'Codice articolo', 'Articolo', 'Lotto', 'TMC', 'Cliente', 'Codice cliente', 'Telefono', 'Email', 'Destinazione', 'Documento', 'Data', 'Quantità', 'Unità', 'Cartoni', 'Mezzo', 'Temperatura', 'Non conforme', 'Note'];
  const rows: unknown[][] = [];
  for (const it of r.items) {
    const base = (section: string) => [section, it.code, it.name, it.lot, it.expiries.map(dayText).join(', ')];
    for (const x of it.received) rows.push([...base('Ricevuto'), x.customer, x.customerCode ?? '', x.phone ?? '', x.email ?? '', x.destination, x.document, dayText(x.date), x.quantity, it.unit, x.cartons, vehicleText(x), typeof x.tempC === 'number' ? recallTempText(x.tempC) : '', x.nc ? 'SÌ' : '', [`ordine ${x.orderId.slice(0, 8).toUpperCase()} uscita ${x.n}`, x.time ? `partito alle ${x.time}` : '', x.failed ? 'consegna non riuscita, merce rientrata' : '', x.corrected ? 'lotto corretto dopo la partenza' : '', ...exitNotes(x), palletsText(x), carriedText(x.carried ?? [])].filter(Boolean).join(' · ')]);
    for (const s of it.inStock) rows.push([...base('In magazzino'), '', '', '', '', s.area, '', '', s.quantity, it.unit, '', '', '', '', [s.blocked ? `bloccati ${s.blocked}` : '', s.reserved ? `prenotati ${s.reserved}` : ''].filter(Boolean).join(' · ')]);
    for (const o of it.openOrders) rows.push([...base('Ordine aperto'), o.customer, '', '', '', '', '', '', o.quantity, it.unit, '', '', '', '', `${ORDER_STATUS_NAMES[o.status]} · ordine ${o.orderId.slice(0, 8).toUpperCase()}`]);
    for (const s of it.sessions) rows.push([...base('Lavorazione'), '', '', '', '', '', '', dayText(s.day), s.cartons, 'cartoni', s.cartons, '', '', '', [s.ident ? `IDENT. ${s.ident}` : '', s.scrapCartons ? `scarti ${s.scrapCartons}` : '', s.operator ? `operatore ${s.operator}` : ''].filter(Boolean).join(' · ')]);
    for (const m of it.otherMoves) rows.push([...base(MOVE_KIND_NAMES[m.kind]), '', '', '', '', '', '', stampText(m.at), m.delta, it.unit, '', '', '', '', m.day ? `${m.detail} · documento del ${dayText(m.day)}` : m.detail]);
    rows.push([...base('Conto del lotto'), '', '', '', '', '', '', '', it.balance.diff, it.unit, '', '', '', '', balanceLine(it.balance, it.unit)]);
  }
  rows.push(['Limiti', '', '', r.lot, '', '', '', '', '', '', '', stampText(r.generatedAt), '', '', '', '', '', '', `${recallLimitsText(r)} ${fullTraceText(r.fullTraceSince)} Ordini archiviati compresi: ${r.archiveIncluded ? 'sì' : 'no'}.`]);
  const top: unknown[][] = opts.simulation ? [[simulationText(opts.simulation.startedAt, opts.simulation.endedAt)]] : [];
  return '﻿' + [...top, head, ...rows].map(row => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

/* ---------- Pagine della stampa (A4 verticale, 190 × 277 mm): blocchi ad altezza fissa, divisi dal programma ---------- */

export const RECALL_PAGE_MM = 277;
/**
 * Area nella tabella «Ancora in magazzino» (giro 4, punto 16): un reso lo dice, «Cella PROVA · reso DDT 130», così tre righe
 * della stessa area non sembrano uguali. Senza documento, il riferimento scritto (al massimo 24 caratteri).
 */
export function recallArea(l: Pick<Lot, 'area' | 'returnRef' | 'returnDoc'>): string {
  if (!l.returnRef) return l.area;
  const [kind, number] = (l.returnDoc ?? '').split('|');
  const ref = kind && number ? `${kind === 'FA' ? 'fattura' : 'DDT'} ${number}` : l.returnRef.length > 24 ? `${l.returnRef.slice(0, 23).trimEnd()}…` : l.returnRef;
  return `${l.area} · reso ${ref}`;
}
/** Giro 4 (punto 11): il nome del cliente va a capo (14 pt, fino a 3 righe); ogni riga in più alza la riga di 5,7 mm. */
export const recallNameExtraMm = (name: string, widthMm: number) => (Math.min(3, Math.max(1, Math.ceil(bigWidthMm(name, 14) / widthMm))) - 1) * 5.7;
export const recallReceivedName = (x: Pick<RecallReceived, 'customer' | 'customerCode'>) => `${x.customer}${x.customerCode ? ` (${x.customerCode})` : ''}`;
/** Testa di ogni pagina: titolo 20 pt + «Stampato il … · pag. x di y» 12 pt + filetto. */
export const RECALL_HEAD_MM = 18;
export const RECALL_TRIAL_MM = 9;
export const RECALL_SIM_MM = 14;
/** Piede dell'ultima pagina: «Verificato da ______ il ______». */
export const RECALL_SIGN_MM = 18;
export type RecallBlock =
  | { kind: 'intro'; item: number; mm: number }
  | { kind: 'section'; item: number; title: string; head: string[]; mm: number }
  | { kind: 'received' | 'stock' | 'open' | 'session' | 'move'; item: number; index: number; mm: number }
  | { kind: 'empty'; item: number; text: string; mm: number };
export const RECALL_ROW_MM = 14;
/** Riga di una sola linea (giacenza, ordini aperti, lavorazioni): 8 mm. */
export const RECALL_ROW1_MM = 8;
/** Riga con una terza linea (NON CONFORME, lotto corretto, email): 20 mm. */
export const RECALL_ROW3_MM = 20;
export const RECALL_SECTION_MM = 20;
export const RECALL_EMPTY_MM = 8;
/** Introduzione dell'articolo: articolo, giorno di produzione (F10, 6 mm), ricerca, frase sulle uscite (2 righe), conto (2 righe), conta in cella. */
export const RECALL_INTRO_MM = 68;
/** Con un risultato tagliato l'introduzione ha due righe in più per dirlo. */
export const RECALL_TRUNC_MM = 12;

export const RECALL_SECTIONS = {
  received: { title: 'CHI L’HA RICEVUTO', head: ['Cliente (codice) / Telefono', 'Destinazione / Documento', 'Partito il / Mezzo', 'CRT / °C'], empty: 'Nessuna uscita registrata nel gestionale.' },
  stock: { title: 'ANCORA IN MAGAZZINO', head: ['Area', 'TMC', 'Giacenza', 'Bloccati / prenotati'], empty: 'Niente in magazzino.' },
  open: { title: 'ORDINI APERTI CHE LO PRENOTANO', head: ['Cliente', 'Ordine', 'Stato', 'Quantità'], empty: 'Nessun ordine aperto.' },
  session: { title: 'LAVORAZIONI', head: ['Giorno', 'IDENT.', 'Operatore', 'Cartoni / scarti'], empty: 'Nessuna lavorazione con questo lotto.' },
  move: { title: 'ALTRI MOVIMENTI', head: ['Quando', 'Tipo', 'Motivo e dettaglio', 'Quantità'], empty: 'Nessuno scarto, consumo, rettifica, reso o entrata.' },
} as const;

/** Una terza riga serve se l'uscita è NON CONFORME, corretta dopo la partenza, non partita o da correggere (F10), con riporti (F17) o se c'è l'email del cliente. */
export const receivedThirdLine = (x: RecallReceived) => x.nc || x.corrected || Boolean(x.failed) || Boolean(x.email) || exitNotes(x).length > 0 || Boolean(x.palletsCheck || x.palletsAuto) || Boolean(x.carried?.length);
export const RECALL_FAILED_TEXT = 'consegna non riuscita, merce rientrata';
/** Terza riga della stampa: NON CONFORME, non partita, consegna non riuscita, lotto corretto, note F10, riporti (F17), email. */
export const receivedThirdText = (x: RecallReceived) => [x.nc ? 'NON CONFORME' : '', x.notLeft ? 'NON PARTITA' : '', x.failed ? RECALL_FAILED_TEXT : '', x.corrected ? 'lotto corretto dopo la partenza' : '', ...exitNotes(x).filter(t => t !== NOT_LEFT_TEXT), x.palletsCheck ? PALLETS_CHECK_TEXT : '', x.palletsAuto ? PALLETS_AUTO_TEXT : '', carriedText(x.carried ?? []), x.email ?? ''].filter(Boolean).join(' · ');

/**
 * Pagine della stampa: per ogni articolo l'introduzione e le cinque tabelle, con righe ad altezza fissa; una tabella
 * che continua sulla pagina dopo ripete il titolo. Il piede «Verificato da» sta sull'ultima pagina.
 */
export function recallPages(r: RecallResult, opts: { trial: boolean; simulation: boolean }): RecallBlock[][] {
  const room = RECALL_PAGE_MM - RECALL_HEAD_MM - (opts.trial ? RECALL_TRIAL_MM : 0) - (opts.simulation ? RECALL_SIM_MM : 0);
  const pages: RecallBlock[][] = [];
  if (!r.items.length) return [[{ kind: 'empty', item: -1, text: `Il lotto ${r.lot} non è nel gestionale (né nello stato operativo${r.archiveIncluded ? ' né nell’archivio' : ''}): controlla i DDT in TeamSystem.`, mm: RECALL_EMPTY_MM * 2 }]];
  r.items.forEach((it, item) => {
    // Collaudo giro 1: la riga «Senza recapito: …» (al massimo 2 righe) ha la stessa altezza di quella del risultato tagliato.
    const intro = RECALL_INTRO_MM + (r.truncated ? RECALL_TRUNC_MM : 0) + (item === 0 && recallNoContactText(r) ? RECALL_TRUNC_MM : 0);
    let page: RecallBlock[] = [{ kind: 'intro', item, mm: intro }]; let used = intro;
    const push = (b: RecallBlock, section?: RecallBlock) => {
      if (used + b.mm > room) { pages.push(page); page = section ? [section] : []; used = section ? section.mm : 0; }
      page.push(b); used += b.mm;
    };
    const table = (kind: keyof typeof RECALL_SECTIONS, rows: number, mmOf: (i: number) => number) => {
      const s = RECALL_SECTIONS[kind];
      const section: RecallBlock = { kind: 'section', item, title: s.title, head: [...s.head], mm: RECALL_SECTION_MM };
      // Il titolo non resta da solo in fondo alla pagina: va giù con la prima riga.
      const first = rows ? mmOf(0) : RECALL_EMPTY_MM;
      if (used + section.mm + first > room) { pages.push(page); page = []; used = 0; }
      page.push(section); used += section.mm;
      if (!rows) { page.push({ kind: 'empty', item, text: s.empty, mm: RECALL_EMPTY_MM }); used += RECALL_EMPTY_MM; return; }
      for (let i = 0; i < rows; i++) push({ kind: kind as 'received', item, index: i, mm: mmOf(i) }, section);
    };
    table('received', it.received.length, i => (receivedThirdLine(it.received[i]) ? RECALL_ROW3_MM : RECALL_ROW_MM) + recallNameExtraMm(recallReceivedName(it.received[i]), 57));
    table('stock', it.inStock.length, i => RECALL_ROW1_MM + recallNameExtraMm(it.inStock[i].area, 69));
    table('open', it.openOrders.length, i => RECALL_ROW1_MM + recallNameExtraMm(it.openOrders[i].customer, 75));
    table('session', it.sessions.length, () => RECALL_ROW1_MM);
    table('move', it.otherMoves.length, () => RECALL_ROW_MM);
    if (item === r.items.length - 1 && used + RECALL_SIGN_MM > room) { pages.push(page); page = []; }
    pages.push(page);
  });
  return pages;
}
