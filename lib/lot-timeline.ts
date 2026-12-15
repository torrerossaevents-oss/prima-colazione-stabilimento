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

/** Parole della vista (una sola fonte; con le pedane P1 le sposta in lib/pedane-parole.ts). */
export const TIMELINE_WORDS = {
  title: 'A chi, quando, quanto',
  balance: 'Dove è andato il lotto',
  when: 'Quando',
  who: 'A chi e quanto',
  produced: 'Prodotto',
  fromCodeNote: 'giorno dal codice del lotto',
  producedUnknown: 'Giorno di produzione non noto',
  noneLeft: 'nessuna partenza',
  departed: 'Partito',
  shipped: 'partiti',
  stock: 'in magazzino',
  scrapped: 'scartati',
  consumed: 'consumati',
  adjustedOut: 'rettifiche in meno',
  missing: 'mancano: da verificare',
  noDepartures: 'Nessuna partenza registrata per questo lotto.',
  inProgress: 'lavorazione in corso',
} as const;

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
