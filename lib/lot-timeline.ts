/**
 * Cerca il lotto, vista a colpo d'occhio (pedane P0, 15/12/2026). Richiesta di Teo: «quando cerco il lotto devo poter
 * vedere quello prodotto e quelli che sono partiti, vedendo a chi, quando e quanto».
 *
 * Calcolo puro su un articolo del richiamo (RecallItem di lib/lot-recall.ts): nessun orologio, nessuna lettura in più,
 * nessuno stato cambiato. Dà tre cose, tutte dagli stessi numeri del richiamo:
 * - il conto (bilancio): quanto è entrato e dove è andato, in parti che si sommano (partiti, in magazzino, scartati…);
 * - i giorni (quando): produzione e partenze in ordine di data;
 * - i clienti (a chi e quanto): cartoni per cliente, con DDT e camion di ogni partenza.
 * Un'uscita «non parte più» (notLeft) resta in elenco con la sua nota ma non conta come partita (come il richiamo, F10).
 */
import { PEDANE, shortCode, TIMELINE_WORDS } from './pedane-parole.ts';
import { PAPER_GONE, palletsOn, type CellPallet, type PalletState, type PalletStatus } from './pallets.ts';
import { exitNotes, NOT_LEFT_TEXT, RECALL_FAILED_TEXT, vehicleText, type RecallItem, type RecallReceived } from './lot-recall.ts';

export type TimelineDeparture = {
  date: string; customer: string; customerKey: string; document: string; cartons: number; quantity: number;
  /** Camion e targa della partenza («Furgone 1 · AB123CD»), vuoto se non registrato. */
  truck: string;
  /** false per l'uscita che non parte più: resta scritta ma non conta. */
  counted: boolean;
  notes: string[]; orderId: string; n: number;
};
export type TimelineProduction = { cartons: number; scrapCartons: number; ident?: string; active: boolean };
export type TimelineDay = {
  day: string;
  /** Lavorazioni di quel giorno; vuoto se il giorno viene solo dal codice del lotto (fromCode). */
  production: TimelineProduction[];
  /** true: giorno di produzione ricavato dal codice AAMMGG, senza lavorazione registrata. */
  fromCode: boolean;
  /** Quanto è entrato il lotto, sulla riga del giorno dal codice (quando e quanto sulla stessa riga); 0 negli altri giorni. */
  codeQuantity: number;
  departures: TimelineDeparture[];
  /** Cartoni partiti quel giorno (solo le uscite che contano). */
  cartonsOut: number;
};
export type TimelineCustomer = { key: string; name: string; cartons: number; quantity: number; departures: TimelineDeparture[]; first: string; last: string };
export type BalancePartKey = 'shipped' | 'stock' | 'scrapped' | 'consumed' | 'adjustedOut' | 'missing';
export type BalancePart = { key: BalancePartKey; label: string; value: number };
export type TimelineBalance = {
  /** Entrato: prodotti (o entrati) + resi + rettifiche in più. */
  entered: number;
  enteredLabel: string;
  /** Dove è andato: partiti + in magazzino + scartati + consumati + rettifiche in meno. */
  out: number;
  /** Parti del disegno: le uscite e, se il conto non torna per difetto, la parte che manca. Sommano max(entrato, uscito). */
  parts: BalancePart[];
  ok: boolean;
  /** Come RecallBalance.diff: uscito − entrato (negativo = mancano). */
  diff: number;
  /** Il totale del disegno: max(entrato, uscito). */
  scale: number;
};
export type LotTimeline = {
  productId: string; code: string; name: string; unit: string; lot: string;
  balance: TimelineBalance; days: TimelineDay[]; customers: TimelineCustomer[];
  totals: { customers: number; departures: number; cartonsOut: number; days: number };
};

/** Parole della vista: stanno in lib/pedane-parole.ts (P1); riesportate qui per chi le importava già. */
export { TIMELINE_WORDS };

const keyOf = (x: Pick<RecallReceived, 'customer' | 'customerCode'>) => x.customerCode ?? x.customer;

function departureOf(x: RecallReceived): TimelineDeparture {
  const notes = [...(x.failed ? [RECALL_FAILED_TEXT] : []), ...exitNotes(x)];
  return {
    date: x.date, customer: x.customer + (x.customerCode ? ` (${x.customerCode})` : ''), customerKey: keyOf(x), document: x.document,
    cartons: x.cartons, quantity: x.quantity, truck: vehicleText(x), counted: !x.notLeft, notes, orderId: x.orderId, n: x.n,
  };
}

export function timelineBalance(item: Pick<RecallItem, 'balance'>): TimelineBalance {
  const b = item.balance;
  const entered = b.produced + b.returned + Math.max(0, b.adjusted);
  const outs: BalancePart[] = [
    { key: 'shipped', label: TIMELINE_WORDS.shipped, value: b.shipped },
    { key: 'stock', label: TIMELINE_WORDS.stock, value: b.stock },
    { key: 'scrapped', label: TIMELINE_WORDS.scrapped, value: b.scrapped },
    { key: 'consumed', label: TIMELINE_WORDS.consumed, value: b.consumed },
    { key: 'adjustedOut', label: TIMELINE_WORDS.adjustedOut, value: Math.max(0, -b.adjusted) },
  ];
  const out = outs.reduce((t, p) => t + p.value, 0);
  const parts = outs.filter(p => p.value > 0);
  // Mancano (uscito < entrato): la parte che manca si disegna a parte, così il disegno resta lungo quanto l'entrato.
  if (out < entered) parts.push({ key: 'missing', label: TIMELINE_WORDS.missing, value: entered - out });
  return { entered, enteredLabel: b.entered ? 'Entrati' : 'Prodotti', out, parts, ok: b.ok, diff: b.diff, scale: Math.max(entered, out) };
}

/** Vista a colpo d'occhio di un articolo del richiamo: conto, giorni, clienti. */
export function lotTimeline(item: RecallItem): LotTimeline {
  const departures = item.received.map(departureOf);
  const byDay = new Map<string, TimelineDay>();
  const day = (d: string) => {
    let x = byDay.get(d);
    if (!x) { x = { day: d, production: [], fromCode: false, codeQuantity: 0, departures: [], cartonsOut: 0 }; byDay.set(d, x); }
    return x;
  };
  for (const s of item.sessions) day(s.day).production.push({ cartons: s.cartons - s.scrapCartons, scrapCartons: s.scrapCartons, ...(s.ident ? { ident: s.ident } : {}), active: s.status === 'active' });
  // Senza lavorazioni registrate il giorno di produzione viene dal codice del lotto (producedDays).
  if (!item.sessions.length && item.producedFromCode) for (const d of item.produced) Object.assign(day(d), { fromCode: true, codeQuantity: Math.max(0, item.balance.produced) });
  for (const x of departures) {
    const d = day(x.date);
    d.departures.push(x);
    if (x.counted) d.cartonsOut += x.cartons;
  }
  const days = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));

  const byCustomer = new Map<string, TimelineCustomer>();
  for (const x of departures) {
    if (!x.counted) continue;
    let c = byCustomer.get(x.customerKey);
    if (!c) { c = { key: x.customerKey, name: x.customer, cartons: 0, quantity: 0, departures: [], first: x.date, last: x.date }; byCustomer.set(x.customerKey, c); }
    c.cartons += x.cartons; c.quantity += x.quantity; c.departures.push(x);
    if (x.date < c.first) c.first = x.date;
    if (x.date > c.last) c.last = x.date;
  }
  const customers = [...byCustomer.values()].sort((a, b) => b.cartons - a.cartons || a.name.localeCompare(b.name, 'it'));
  const counted = departures.filter(x => x.counted);
  return {
    productId: item.productId, code: item.code, name: item.name, unit: item.unit, lot: item.lot,
    balance: timelineBalance(item), days, customers,
    totals: { customers: customers.length, departures: counted.length, cartonsOut: counted.reduce((t, x) => t + x.cartons, 0), days: days.length },
  };
}

/**
 * Riga del «Quando» senza giorno di produzione (né lavorazioni né data nel codice del lotto, es. «ABC-PROVA»):
 * «Giorno di produzione non noto», più «· nessuna partenza» se il lotto non è mai partito. Vuoto se il giorno si conosce.
 */
export function unknownDayText(t: Pick<LotTimeline, 'days'>): string {
  if (t.days.some(d => d.production.length || d.fromCode)) return '';
  return TIMELINE_WORDS.producedUnknown + (t.days.some(d => d.departures.length) ? '' : ` · ${TIMELINE_WORDS.noneLeft}`);
}

/** Percentuale (0-100, una cifra decimale) di una parte sul totale del disegno; 0 se il totale è 0. */
export function partPercent(value: number, scale: number): number {
  return scale > 0 ? Math.round((value / scale) * 1000) / 10 : 0;
}

/** «non partita» resta la stessa scritta del richiamo. */
export const TIMELINE_NOT_LEFT = NOT_LEFT_TEXT;

/* ---------- Pedane del lotto (pezzo P8, 15/12/2026) ----------
 * Con le pedane accese, «Cerca il lotto» dice anche su quali pedane sta il lotto: quelle partite (cliente, documento,
 * data, «pedana mista 2 di 3», cartoni e gli altri lotti sulla stessa pedana), quelle ancora in cella (posto e ultima
 * lettura) e, quando le pedane non tornano con il magazzino, «Da controllare: pedane non lette» con l'elenco.
 * Regola (architetto.md v3.1, «Rischi e piano B», caso 32): se sulle pedane vive ci sono più cartoni del lotto di quanti
 * ne ha il magazzino, una pedana è stata spostata senza leggerla: nessuna di quelle pedane si dice «in cella». Lo stesso
 * se il lotto è partito con un ordine che ha pedane partite ma nessuna con quel lotto. Interruttore spento: niente.
 * Calcolo puro: lo usano il server (lib/server/recall.ts) e la prova nel browser; il lotto non cambia mai qui.
 */

/** Pedane che servono alla ricerca di un lotto e codice di ogni lotto che c'è sopra. Assente = interruttore spento. */
/** unitsPerBox: unità di magazzino per cartone dell'articolo (correzione 2, difetto 8); assente = 1. */
/** perLot (revisione PR #89, M5): unità per cartone dell'articolo di ogni lotto, perché un codice di lotto può avere più articoli. */
export type RecallPallets = { pallets: CellPallet[]; lotCodes: Record<string, string>; unitsPerBox?: number; perLot?: Record<string, number> };

/** Stati delle pedane «vive» (ancora qui): senza posto, in cella, in uscita. */
const LIVE: readonly PalletStatus[] = ['n', 'c', 'k'];

/**
 * Pedane con il lotto (id in ids), più le altre pedane partite con gli stessi ordini o con gli ordini in cui il lotto è
 * partito (orderIds: servono per «2 di 3» e per l'unione non letta), dallo stato e dall'archivio, senza doppioni;
 * codici dei lotti dallo stato e da codes (letti dal server). Spento: undefined.
 */
export function recallPalletData(state: PalletState & { lots: { id: string; code: string; productId?: string }[]; products?: { id: string; unitsPerBox: number }[] }, ids: Iterable<string>, orderIds: Iterable<string> = [], archived: CellPallet[] = [], codes: Record<string, string> = {}): RecallPallets | undefined {
  if (!palletsOn(state)) return undefined;
  const want = new Set(ids);
  const hot = (state.pallets ?? []).filter(p => p.s !== 'b');
  const hotCodes = new Set(hot.map(p => p.c));
  const all = [...hot, ...archived.filter(p => p && p.s !== 'b' && !hotCodes.has(p.c))];
  const has = (p: CellPallet) => p.r.some(([lotId]) => want.has(lotId));
  const orders = new Set([...orderIds, ...all.filter(p => p.s === 'x' && p.o && has(p)).map(p => p.o as string)]);
  const pallets = all.filter(p => has(p) || (p.s === 'x' && !!p.o && orders.has(p.o)));
  const lotCodes: Record<string, string> = {};
  const known = new Map(state.lots.map(l => [l.id, l.code]));
  for (const p of pallets) for (const [lotId] of p.r) { const code = known.get(lotId) ?? codes[lotId]; if (code) lotCodes[lotId] = code; }
  const productId = state.lots.find(l => want.has(l.id))?.productId;
  const upb = state.products?.find(x => x.id === productId)?.unitsPerBox;
  const perLot: Record<string, number> = {};
  for (const l of state.lots) if (want.has(l.id)) { const n = state.products?.find(x => x.id === l.productId)?.unitsPerBox; if (typeof n === 'number' && n > 1) perLot[l.id] = n; }
  return { pallets: pallets.sort((a, b) => a.c.localeCompare(b.c)), lotCodes, ...(typeof upb === 'number' && upb > 1 ? { unitsPerBox: upb } : {}), ...(Object.keys(perLot).length ? { perLot } : {}) };
}

/** Lotti di cui il server deve leggere il codice dall'archivio: quelli sulle pedane che lo stato non conosce. */
export function palletLotsWithoutCode(data: RecallPallets): string[] {
  return [...new Set(data.pallets.flatMap(p => p.r.map(([lotId]) => lotId)))].filter(id => !(id in data.lotCodes)).sort();
}

export type LotPalletRow = {
  code: string; status: PalletStatus;
  /** Cartoni del lotto cercato su questa pedana. */
  cartons: number;
  place?: string; lastRead?: string; orderId?: string;
  /** Più di un lotto sulla pedana. */
  mixed: boolean;
  /** Codici degli altri lotti sulla stessa pedana («altro lotto» se il codice non si conosce). */
  others: string[];
  /** Gesto ancora da confermare (ok: false). */
  pending: boolean;
};
export type LotPalletOut = LotPalletRow & { customer?: string; document?: string; date?: string; index: number; of: number };
export type LotPalletDeparture = { customer: string; document: string; date: string; cartons: number };
export type LotPalletCheck = {
  /** Pedane vive con il lotto che non si possono dire «in cella». */
  rows: LotPalletRow[];
  /** Partenze del lotto con pedane partite, ma nessuna con questo lotto (unione non letta). */
  departures: LotPalletDeparture[];
  onPallets: number; stock: number;
};
export type LotPallets = { departed: LotPalletOut[]; inCell: LotPalletRow[]; check: LotPalletCheck | null; withoutPallet: number };

const customerText = (x: Pick<RecallReceived, 'customer' | 'customerCode'>) => x.customer + (x.customerCode ? ` (${x.customerCode})` : '');

/** Ordini in cui il lotto è partito (per recallPalletData). */
export const recallOrderIds = (items: Pick<RecallItem, 'received'>[]) => [...new Set(items.flatMap(i => i.received.map(x => x.orderId)))];

/** Pedane di un articolo del richiamo. null = interruttore spento (la vista resta quella di P0). */
export function lotPallets(item: Pick<RecallItem, 'ids' | 'lot' | 'received' | 'balance'>, data: RecallPallets | undefined): LotPallets | null {
  if (!data) return null;
  const ids = new Set(item.ids);
  const codeOf = (lotId: string) => data.lotCodes[lotId] ?? TIMELINE_WORDS.otherLot;
  const rowOf = (p: CellPallet): LotPalletRow => {
    const lots = [...new Set(p.r.filter(([, n]) => n > 0).map(([lotId]) => lotId))];
    const others = [...new Set(lots.filter(id => !ids.has(id)).map(codeOf))].sort((a, b) => a.localeCompare(b, 'it'));
    return {
      code: p.c, status: p.s, cartons: p.r.filter(([lotId]) => ids.has(lotId)).reduce((t, [, n]) => t + n, 0),
      ...(p.l ? { place: p.l } : {}), ...(p.u ? { lastRead: p.u } : {}), ...(p.o ? { orderId: p.o } : {}),
      mixed: lots.length > 1, others, pending: p.ok === false,
    };
  };
  const mine = data.pallets.filter(p => p.r.some(([lotId, n]) => ids.has(lotId) && n > 0));
  const departedAll = data.pallets.filter(p => p.s === 'x');
  // Correzione 2 (difetto 4): le pedane chiuse dalla partenza a carta non sono state lette al carico: restano in
  // «Da controllare: pedane non lette» come il caso 32, mai fra le partite sicure né «in cella».
  const paper = mine.filter(p => p.s === 'x' && p.why === PAPER_GONE);
  const departed: LotPalletOut[] = mine.filter(p => p.s === 'x' && p.why !== PAPER_GONE).map(p => {
    const same = departedAll.filter(q => q.o === p.o).map(q => q.c).sort();
    const exits = item.received.filter(x => x.orderId === p.o && !x.notLeft);
    // Più uscite dello stesso ordine: quella del giorno in cui la pedana è partita, altrimenti l'ultima.
    const x = exits.find(e => p.d && e.date === p.d) ?? exits.at(-1);
    return { ...rowOf(p), ...(x ? { customer: customerText(x), document: x.document, date: x.date } : {}), index: same.indexOf(p.c) + 1, of: same.length };
  }).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.code.localeCompare(b.code));
  const live = mine.filter(p => LIVE.includes(p.s)).map(rowOf);
  const onPallets = live.reduce((t, r) => t + r.cartons, 0);
  // Giacenza in cartoni interi come le pedane (correzione 2, difetto 8): balance.stock è in unità di magazzino.
  // M5: le unità per cartone dell'articolo di questo item (i suoi lotti), non del primo lotto del richiamo.
  const upb = data.perLot ? (item.ids.map(id => data.perLot![id]).find(n => n !== undefined) ?? 1) : data.unitsPerBox;
  const stock = upb && upb > 1 ? Math.floor(item.balance.stock / upb) : item.balance.stock;
  const tooMany = onPallets > stock;
  const ordersWithPallets = new Set(departedAll.map(p => p.o).filter(Boolean));
  const ordersWithLot = new Set(departed.map(p => p.orderId));
  const departures = item.received.filter(x => !x.notLeft && ordersWithPallets.has(x.orderId) && !ordersWithLot.has(x.orderId))
    .map(x => ({ customer: customerText(x), document: x.document, date: x.date, cartons: x.cartons }));
  // Caso 32: pedane oltre il magazzino, oppure una partenza del lotto su un ordine con pedane che non lo portano
  // (unione non letta): nessuna pedana del lotto è sicura, vanno tutte in «Da controllare», mai «in cella».
  // Con cartoni ancora senza pedana i numeri da soli non bastano (54 sulle pedane, 176 in magazzino).
  const doubt = tooMany || departures.length > 0 || paper.length > 0;
  const rows = [...live.filter(r => doubt || r.pending), ...paper.map(rowOf)];
  const inCell = doubt ? [] : live.filter(r => !r.pending);
  return {
    departed, inCell,
    check: rows.length || departures.length ? { rows, departures, onPallets, stock } : null,
    withoutPallet: Math.max(0, stock - onPallets),
  };
}

/** «Cliente A PROVA, DDT 7, 15/12/2026, pedana mista 2 di 3 (…0031), 24 cartoni; sulla stessa pedana L1, L3» (caso 19). */
export function palletOutText(x: LotPalletOut): string {
  const day = x.date ? x.date.split('-').reverse().join('/') : '';
  // Il documento dice già la data («DDT 101 del 12/12/2026»): non la si ripete.
  const head = [x.customer, x.document, x.document?.includes(day) ? '' : day].filter(Boolean);
  const which = `${TIMELINE_WORDS.palletOf(x.mixed, x.index, x.of)} (${shortCode(x.code)})`;
  return [...head, which, PEDANE.cartons(x.cartons)].join(', ') + (x.others.length ? `; ${TIMELINE_WORDS.samePallet} ${x.others.join(', ')}` : '');
}

/** Ora di una lettura come la legge Teo: «15/12 alle 10:30» (ora di Roma). */
export function readTimeText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' }).format(d);
  const time = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(d);
  return `${day} alle ${time}`;
}

/** «Pedana …0031, posto LA03, 24 cartoni, ultima lettura 15/12 alle 10:30» (caso 20); mista con gli altri lotti. */
export function palletRowText(r: LotPalletRow): string {
  const where = r.status === 'k' ? PEDANE.outgoing : r.status === 'n' || !r.place ? PEDANE.noPlace : PEDANE.placeOf(r.place);
  const parts = [`${TIMELINE_WORDS.palletWord(r.mixed)} ${shortCode(r.code)}`, where, PEDANE.cartons(r.cartons), r.lastRead ? `${TIMELINE_WORDS.lastRead} ${readTimeText(r.lastRead)}` : TIMELINE_WORDS.neverRead];
  return parts.join(', ') + (r.others.length ? `; ${TIMELINE_WORDS.samePallet} ${r.others.join(', ')}` : '') + (r.pending ? ` (${TIMELINE_WORDS.pending})` : '');
}

/** «L2: Da controllare: pedane non lette» (caso 32). */
export const checkTitle = (lot: string) => `${lot}: ${PEDANE.notRead}`;
