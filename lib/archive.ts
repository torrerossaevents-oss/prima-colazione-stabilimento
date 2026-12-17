/**
 * Hot/cold split of the workspace. The hot state (one JSON row, version-checked)
 * keeps what daily work needs; closed history moves to indexed archive tables in
 * the same D1 transaction. Pure functions: no I/O, deterministic for a given day.
 */
import { palletsToArchive, type CellPallet } from './pallets.ts';
import { activeOrder, addDays, AUDIT_DETAIL_MAX, closeLegacyToProduce, DOC_KIND_NAMES, hotOrderDaysOf, normalizeDocNumber, orderLotIds, orderSearchText, refDoc, safeSlice, todayRome, type Action, type Audit, type Lot, type Order, type Session, type State } from './domain.ts';

/** Closed orders and sessions stay in the hot state for this many calendar days. */
export const HOT_DAYS = 30;
/** pallet (P1, 15/12/2026): pedane partite o chiuse da più di 7 giorni; id = codice della pedana. */
export type ArchiveKind = 'order' | 'session' | 'lot' | 'pallet';
export type ArchiveRow = { kind: ArchiveKind; id: string; day: string; ref: string; search: string; payload: string };
/** orderSearch (giro 4): modelli LIKE sulla colonna search degli ordini archiviati, per il documento nominato da un reso. */
export type ArchiveNeeds = { order: string[]; session: string[]; lot: string[]; lotRef: string[]; orderSearch: string[] };

const lower = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' ').toLocaleLowerCase('it');
export const lotRef = (productId: string, code: string) => `${productId}|${code}`;

function orderLastDay(order: Order): string {
  const stamps = [order.closedAt, ...order.documents.map(d => d.at)].filter(Boolean) as string[];
  // Un ordine archiviato è chiuso, quindi ha closedAt; la data consigliata è facoltativa (Teo, 02/12/2026).
  if (!stamps.length) return order.date ?? todayRome();
  return todayRome(stamps.sort().at(-1)!);
}

/** search: solo per la ricerca (LIKE), tagliato come il ripristino del backup accetta (AUDIT_DETAIL_MAX). */
export function orderRow(order: Order): ArchiveRow {
  return { kind: 'order', id: order.id, day: orderLastDay(order), ref: '', search: safeSlice(lower(orderSearchText(order), ...order.documents.map(d => d.reference)), AUDIT_DETAIL_MAX), payload: JSON.stringify(order) };
}
export function sessionRow(session: Session): ArchiveRow {
  return { kind: 'session', id: session.id, day: session.day, ref: session.productId, search: lower(session.productCode, session.productName, session.lotCode, session.operator), payload: JSON.stringify(session) };
}
/** Pedana (P1): id = codice; ref = ordine (se c'era); search = codice e lotti, per Cerca il lotto. */
export function palletRow(p: CellPallet): ArchiveRow {
  return { kind: 'pallet', id: p.c, day: p.d ?? todayRome(), ref: p.o ?? '', search: lower(p.c, ...p.r.map(r => r[0])), payload: JSON.stringify(p) };
}
export function lotRow(lot: Lot, day: string): ArchiveRow {
  return { kind: 'lot', id: lot.id, day, ref: lotRef(lot.productId, lot.code), search: lower(lot.code, lot.area), payload: JSON.stringify(lot) };
}

/**
 * Moves out: every audit entry; closed orders and sessions older than HOT_DAYS;
 * lots with no stock, no block and no reference from a hot order.
 * Balances are unaffected: archived lots hold zero quantity by construction.
 * Ordini chiusi (carichi, dal 11/12/2026): restano i giorni scelti in Configurazione (hotOrderDaysOf, 7–30, di base 14 dal collaudo giro 1)
 * oppure options.orderDays (valvola di emergenza); lavorazioni e lotti come prima (HOT_DAYS).
 */
export function partition(state: State, today: string, options: { orderDays?: number } = {}): { hot: State; rows: ArchiveRow[]; audit: Audit[] } {
  const cutoff = addDays(today, -HOT_DAYS);
  const orderCutoff = addDays(today, -(options.orderDays ?? hotOrderDaysOf(state)));
  const rows: ArchiveRow[] = [];
  const orders = state.orders.filter(order => {
    if (activeOrder(order) || orderLastDay(order) >= orderCutoff) return true;
    rows.push(orderRow(order));
    return false;
  });
  const sessions = state.sessions.filter(session => {
    if (session.status === 'active' || session.day >= cutoff) return true;
    rows.push(sessionRow(session));
    return false;
  });
  // F3: anche i lotti delle copie del pronto (uscite registrate) restano, altrimenti il foglio mostra «— lotto —».
  const referenced = new Set(orders.flatMap(orderLotIds));
  // Revisione PR #89 (M3): un lotto a zero ancora sulle pedane vive (in cella, senza posto, in uscita) resta, così la pedana
  // dice ancora il suo lotto. Solo con l'interruttore acceso: spento, l'archivio è quello di prima (tests/rev89-r1-storno.test.ts).
  if (state.palletCfg?.on === true) for (const p of state.pallets ?? []) if (p.s === 'c' || p.s === 'n' || p.s === 'k') for (const [id, k] of p.r) if (k > 0) referenced.add(id);
  const lots = state.lots.filter(lot => {
    if (lot.quantity > 0 || lot.blocked > 0 || referenced.has(lot.id)) return true;
    rows.push(lotRow(lot, today));
    return false;
  });
  // PEDANE (P1): partite e chiuse restano 7 giorni, poi archivio. Senza pedane (interruttore mai acceso) niente cambia.
  const hot: State = { ...state, orders, sessions, lots, audit: [] };
  if (state.pallets) {
    const out = new Set(palletsToArchive(state, today).map(p => p.c));
    if (out.size) { for (const p of state.pallets) if (out.has(p.c)) rows.push(palletRow(p)); hot.pallets = state.pallets.filter(p => !out.has(p.c)); }
  }
  return { hot, rows, audit: state.audit };
}

/** Nome dell'operazione nello storico per l'archiviazione della valvola di emergenza (scheda «Ordini»). */
export const EMERGENCY_AUDIT_ACTION = 'order.archiveEmergency';

/**
 * Voce dello storico della valvola di emergenza (carichi, 11/12/2026): dice all'ufficio perché degli ordini chiusi sono
 * andati in archivio prima dei giorni scelti. Un solo evento, entro AUDIT_DETAIL_MAX: oltre, «e altri N».
 */
export function emergencyArchiveAudit(orders: Pick<Order, 'customer' | 'date' | 'documentRef'>[], stateBytes: number, usualDays: number, keptDays: number, at: string, id: string): Audit {
  const mb = (stateBytes / 1_000_000).toFixed(2).replace('.', ',');
  const n = orders.length; const one = n === 1;
  const head = `Archiviazione automatica: lo stato operativo pesava ${mb} MB (il limite è 2 MB), quindi ${n} ${one ? 'ordine chiuso' : 'ordini chiusi'} da più di ${keptDays} ${keptDays === 1 ? 'giorno' : 'giorni'} ${one ? 'è andato' : 'sono andati'} in archivio subito, invece di restare ${usualDays} giorni a portata di mano. ${one ? 'Si ritrova' : 'Si ritrovano'} con la ricerca nell'archivio degli ordini. Nessun dato è stato cancellato.`;
  const label = (o: (typeof orders)[number]) => `${o.customer}${o.documentRef ? ` (${o.documentRef})` : o.date ? ` del ${o.date.split('-').reverse().join('/')}` : ''}`;
  const names: string[] = []; let size = head.length + 12;
  for (const o of orders) {
    const text = label(o);
    if (size + text.length + 2 > AUDIT_DETAIL_MAX - 40) break;
    names.push(text); size += text.length + 2;
  }
  const others = n - names.length;
  if (others) names.push(names.length ? `e altri ${others}` : `${others}`);
  return { id, at, action: EMERGENCY_AUDIT_ACTION, detail: `${head}\n${one ? 'Ordine' : 'Ordini'}: ${names.join('; ')}.` };
}

/** Archived rows an action may need back in the hot state to be applied with full context. */
export function archiveNeeds(action: Action, state: State): ArchiveNeeds {
  const needs: ArchiveNeeds = { order: [], session: [], lot: [], lotRef: [], orderSearch: [] };
  const hasLot = new Set(state.lots.map(l => l.id));
  const addLot = (id: unknown) => { if (typeof id === 'string' && !hasLot.has(id)) needs.lot.push(id); };
  const a = action as Record<string, unknown>;
  switch (action.type) {
    case 'lot.block': case 'lot.adjust': case 'lot.scrap': case 'lot.consume': addLot(a.lotId); break;
    case 'lot.returnOutcome': {
      // Esito per documento (giro 4): la merce buona di ogni lotto torna su un record buono, anche archiviato vuoto.
      for (const l of state.lots) if (l.returnRef && l.returnDoc === a.returnDoc) needs.lotRef.push(lotRef(l.productId, l.code));
      break;
    }
    case 'lot.transfer': case 'lot.returnRelease': {
      addLot(a.lotId);
      // The destination may be an archived empty row of the same lot: bring it back instead of creating a twin.
      const source = state.lots.find(l => l.id === a.lotId);
      if (source) needs.lotRef.push(lotRef(source.productId, source.code));
      break;
    }
    case 'lot.receive': case 'lot.return': {
      const lot = a.lot as { productId?: unknown; code?: unknown } | undefined;
      if (lot && typeof lot.productId === 'string' && typeof lot.code === 'string') needs.lotRef.push(lotRef(lot.productId, lot.code.trim()));
      // Giro 4: un reso che nomina un documento di un ordine già archiviato riporta l'ordine (e i suoi lotti), così il
      // limite dei cartoni partiti vale anche dopo i giorni caldi. Il riferimento del documento è nella colonna search.
      const want = action.type === 'lot.return' && typeof a.reference === 'string' ? refDoc(a.reference) : undefined;
      if (want && !hotDocument(state, want)) needs.orderSearch.push(`%${DOC_KIND_NAMES[want.kind].toLocaleLowerCase('it')} ${want.number} del ${want.year ? `__/__/${want.year}` : ''}%`);
      break;
    }
    case 'inventory.import': {
      // Inventario iniziale: per ogni riga, una riga vuota archiviata dello stesso lotto torna indietro (stessa scadenza, nessun doppione).
      const rows = a.rows;
      if (!Array.isArray(rows)) break;
      const byCode = new Map(state.products.map(p => [p.code.toUpperCase(), p.id]));
      for (const row of rows.slice(0, 350)) {
        const r = row as { code?: unknown; lot?: unknown } | null;
        const productId = typeof r?.code === 'string' ? byCode.get(r.code.trim().toUpperCase()) : undefined;
        if (productId && typeof r?.lot === 'string' && r.lot.trim()) needs.lotRef.push(lotRef(productId, r.lot.trim()));
      }
      break;
    }
    case 'order.create': {
      const lines = (a.order as { lines?: unknown } | undefined)?.lines;
      if (Array.isArray(lines)) for (const line of lines.slice(0, 350)) addLot((line as { lotId?: unknown } | null)?.lotId);
      break;
    }
    case 'order.prepare': case 'order.unprepare': case 'order.cancel': case 'order.dispatch': case 'order.document': case 'order.waitAll': case 'order.customerRef': case 'order.pallets':
    case 'order.docFix': case 'order.fixShippedLot': case 'order.failedDelivery': case 'order.palletsFix': case 'order.notLeft':
      if (typeof a.orderId === 'string' && !state.orders.some(o => o.id === a.orderId)) needs.order.push(a.orderId);
      // Lotto preso diverso su un ordine partito: tutti e due i lotti possono essere righe vuote archiviate.
      if (action.type === 'order.fixShippedLot') { addLot(a.fromLotId); addLot(a.toLotId); }
      // Pedane corrette (F4; F4b anche con la correzione del lotto): i lotti scritti sulle pedane, per i nomi nello storico
      // (al massimo 99 pedane × 50 lotti).
      if (action.type === 'order.palletsFix' || action.type === 'order.fixShippedLot') {
        const pallets = (a.load as { pallets?: unknown } | undefined)?.pallets;
        if (Array.isArray(pallets)) for (const p of pallets.slice(0, 99)) { const r = (p as { r?: unknown } | null)?.r; if (Array.isArray(r)) for (const row of r.slice(0, 50)) if (Array.isArray(row)) addLot(row[0]); }
      }
      break;
    case 'production.count': case 'production.close': case 'production.deviceClose': {
      if (typeof a.sessionId !== 'string') break;
      const hot = state.sessions.find(s => s.id === a.sessionId);
      if (!hot) needs.session.push(a.sessionId);
      // The close loads into the day's lot: an archived empty row of that lot is brought back instead of creating a twin.
      else if (action.type !== 'production.count') needs.lotRef.push(lotRef(hot.productId, hot.lotCode));
      break;
    }
    case 'production.adjust': {
      // An old closed run and the lot it loaded may both be archived: bring them back to correct them.
      if (typeof a.sessionId !== 'string') break;
      const hot = state.sessions.find(s => s.id === a.sessionId);
      if (!hot) needs.session.push(a.sessionId); else addLot(hot.loadedLotId);
      break;
    }
  }
  return needs;
}

/** Il documento nominato è in un ordine caldo (stesso tipo e numero e, se scritto, anno). */
function hotDocument(state: State, want: { kind: string; number: string; year?: string }): boolean {
  return state.orders.some(o => o.documents.some(d => {
    if (!d.quantities?.length) return false;
    if (d.doc?.number) return d.doc.kind === want.kind && (normalizeDocNumber(d.doc.number) ?? d.doc.number) === want.number && (!want.year || d.doc.date.startsWith(want.year));
    const r = refDoc(d.reference); return Boolean(r && r.kind === want.kind && r.number === want.number && (!want.year || (r.year ?? d.at.slice(0, 4)) === want.year));
  }));
}

/**
 * Puts archived rows back into a copy of the hot state (never duplicating an id). Un ordine che torna dall'archivio
 * riceve la stessa pulizia del caricamento (A56-2): partito con una parte «da produrre» dal programma di prima.
 */
export function rehydrate(state: State, rows: { kind: ArchiveKind; payload: string }[]): State {
  const next = { ...state, orders: [...state.orders], sessions: [...state.sessions], lots: [...state.lots] };
  for (const row of rows) {
    const value = JSON.parse(row.payload);
    if (row.kind === 'order' && value && typeof value === 'object') closeLegacyToProduce(state.products, value);
    if (row.kind === 'pallet') {
      const pallets = next.pallets = [...(next.pallets ?? [])];
      if (value && typeof value === 'object' && !pallets.some(p => p.c === value.c)) pallets.push(value);
      continue;
    }
    const list = row.kind === 'order' ? next.orders : row.kind === 'session' ? next.sessions : next.lots;
    if (!(list as { id: string }[]).some(item => item.id === value.id)) (list as unknown[]).push(value);
  }
  return next;
}
