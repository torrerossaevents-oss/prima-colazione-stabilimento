/**
 * Stampe del carico (carichi 6/9, decisioni di Teo del 10 e dell'11/12/2026, docs/CARICHI.md): scheda di carico per
 * cliente e giorno (in ordine di carico, un FOGLIO per ordine, «SE DIVERSO, SCRIVI», NON CARICARE, documento di
 * TeamSystem, EPAL, firme), foglio del mezzo (codice del piano, cassone, ATP, pedana da ricontare), cartelli
 * «PEDANA N DI M» (due uguali per A4), riepilogo per la bolla e elenco per l'amministrazione.
 * Niente temperature da scrivere (Teo, 11/12/2026: «la temperatura da inserire la puoi togliere»): sulla carta resta
 * solo «SURGELATO · CONSERVARE A −18 °C». Pedane e cartelli vengono da dayLoads (groupPalletPlan): le pedane scelte nel
 * configuratore, oppure le automatiche. Calcolo puro: today da fuori, nessuna lettura del server, nessuno stato cambiato.
 * Le pagine le divide il programma con altezze fisse in mm (come il foglio di preparazione): il CSS usa le stesse misure.
 */
import { TRUCK_TEXT, truckPlan, truckSpots, type TruckPlan } from './truck-plan.ts';
import { palletsOn } from './pallets.ts';
import { activeOrder, addDays, atpExpiryDay, docReference, labelExpiryText, nextShipmentNumber, openOrderLines, orderSheetCode, productionLotDay, type DocKind, type Order, type State, type Vehicle } from './domain.ts';
import { dayLoads, shortRef, type DayLoads, type Stop, type VehicleLoad } from './day-loads.ts';
import { cartonsOf, palletSummaryText, type Pallet } from './pallet-plan.ts';
import { bollaDrafts, type BollaDraft } from './bolla.ts';
import { defaultKind, tsState, type TsState } from './ts-flow.ts';
import { bigWidthMm, fitText, shortOrderId } from './pick-list.ts';

/* ----- Misure (mm) e testi fissi: le stesse nel CSS (components/carichi-print.tsx le scrive in linea) ----- */

/** Colonne della scheda: PRESO · PEDANA · CODICE · LOTTO · CARTONI · filetto · «SE DIVERSO, SCRIVI»: CARTONI · LOTTO = 187 mm. */
export const LOAD_COL = { preso: 13, pedana: 13, codice: 42, lotto: 40, cartoni: 20, filetto: 1, cartoniPresi: 22, lottoPreso: 36 } as const;
export const LOAD_ROW_MM = 18;
/**
 * Riga con il nome dell'articolo su 2 righe (giro 3, punto 8 dell'osservatore: prima si tagliava, «Cornetto vuoto …»):
 * codice grande (al massimo 24 pt, 9,3 mm) più due righe a 14 pt con interlinea 1,15 (11,4 mm) e il filetto = 24 mm.
 */
export const LOAD_ROW_LONG_MM = 24;
/** Giro 4 (punto 10): nome su 3 righe, mai con i puntini: 9,3 + 3 × 5,7 mm e il filetto = 30 mm. */
export const LOAD_ROW_3_MM = 30;
export const HEAD_FIRST_MM = 58;
export const HEAD_NEXT_MM = 16;
/** Frase fissa su due righe a 14 pt (giro 2, punto 12: su una riga si tagliava). */
export const FIXED_MM = 13;
/**
 * Intestazione delle colonne: 21 mm e non 8. A 14 pt (il minimo) «PRESO» e «PEDANA» sono larghe 15–20 mm e le loro
 * colonne 13 mm: le due parole stanno in verticale; «CARTONI» (21 mm) non sta in 20 mm e diventa «CRT»; a destra
 * «SE DIVERSO, SCRIVI» sopra «CRT» e «LOTTO».
 */
export const TABLE_HEAD_MM = 21;
export const ORDER_HEAD_MM = 9;
/**
 * Riquadro NON CARICARE: fascia da 10 mm più una riga per lotto (al massimo 3 righe più «e altri N»). Giro 2 (punto 3):
 * la riga va a capo invece di tagliarsi; è alta almeno 8 mm e 6,8 mm per ogni riga di testo a 16 pt (interlinea 1,2),
 * con la larghezza stimata in modo prudente (bigEm) nei 182 mm utili del riquadro.
 */
export const NC_TEXT_MM = 182;
export function ncRowMm(line: string): number {
  const lines = Math.max(1, Math.ceil(bigWidthMm(line, 16) / NC_TEXT_MM));
  return Math.max(8, Math.round((lines * 6.8 + 1.2) * 10) / 10);
}
/**
 * Giro 4 (punto 11): «NON STA SUL MEZZO: N PEDANE FUORI — chiedi all’ufficio» è una fascia nera a tutta larghezza sotto il
 * NON CARICARE, a 16 pt come le sue righe: nel riquadro MEZZO da 40 mm non ci stava (collaudo UI del giro 4).
 */
export const overMm = (line?: string) => line ? Math.round((ncRowMm(line) + 2.4) * 10) / 10 : 0;
export const ncMm = (lines: string[]) => lines.length > 0 ? Math.round((10 + lines.reduce((t, l) => t + ncRowMm(l), 0)) * 10) / 10 : 0;
/** Blocco finale: totale 8 · pedane disegnate 26 · tre riquadri 60 × 40 (non 36: il testo del documento e lo spazio
 * per il numero non stanno in 36 mm a 14 pt) · due righe di firme da 12 = 98 mm. */
export const FINAL_MM = 98;
export const PAGE_MM = 277;
/** Margine libero in fondo a ogni pagina, per le stampanti che spostano di poco il foglio. */
export const LOAD_FREE_MM = 3;
/** Riga «MODALITÀ PROVA – NON È UN DOCUMENTO VERO» in testa a ogni pagina, solo in prova. */
export const TRIAL_MM = 8;
export const TRIAL_TEXT = 'MODALITÀ PROVA – NON È UN DOCUMENTO VERO';
export const EXPIRY_WORD = 'TMC';
export const FROZEN_LINE = 'SURGELATO · CONSERVARE A −18 °C';
export const LOAD_FIXED_LINE = 'Prendi solo i lotti scritti. Se ne prendi un altro, scrivilo a destra e avvisa l’ufficio.';
/** Cartelli: due uguali per A4, metà 190 × 131 mm, linea «TAGLIA QUI» da 12 mm (131 + 12 + 131 = 274 mm). */
export const PLACARD_MM = 131;
export const CUT_MM = 12;
export const CUT_TEXT = 'TAGLIA QUI: i due cartelli sono uguali, uno per lato';
/** Larghezza utile del «3 DI 3» sul cartello: 190 − 2 × 1,2 (bordo) − 2 × 6 (interno); «PEDANA» sta sulla riga sopra. */
export const PLACARD_NUMBER_MM = 175;
const MM_PER_PT = 0.3528;
/** Spazio dentro le celle della scheda (1 mm per lato). */
const PAD = 2;
const limit = PAGE_MM - LOAD_FREE_MM;

/* ----- Testi ----- */

const WEEK = ['DOMENICA', 'LUNEDÌ', 'MARTEDÌ', 'MERCOLEDÌ', 'GIOVEDÌ', 'VENERDÌ', 'SABATO'];
const dmy = (day: string) => day.split('-').reverse().join('/');
/** «VENERDÌ 11/12/2026» */
export const dayText = (day: string) => `${WEEK[new Date(day + 'T12:00:00Z').getUTCDay()]} ${dmy(day)}`;
const upper = (s: string) => s.toLocaleUpperCase('it');
const monthText = (m?: string) => m ? m.split('-').reverse().join('/') : '';
const nf = (v: number) => new Intl.NumberFormat('it-IT').format(v);
/** «FURGONE 1 · AB123CD» */
export const vehicleText = (v: Pick<Vehicle, 'name' | 'plate'>) => upper(`${v.name}${v.plate ? ` · ${v.plate}` : ''}`);
/**
 * «ATP FRC fino 03/2027»; il mezzo che non parte (giro 2, punto 5): «NON PARTE · ATP SCADUTO (11/2026)» o «NON PARTE · ATP
 * DA SCRIVERE». expired = il mezzo non parte (ATP scaduto o senza scadenza): sulla carta in grande, su fondo nero.
 */
export function atpText(v: Pick<Vehicle, 'atpClass' | 'atpExpiry'>, day: string): { text: string; expired: boolean } {
  if (!v.atpExpiry) return { text: 'NON PARTE · ATP DA SCRIVERE', expired: true };
  const expired = atpExpiryDay(v.atpExpiry) < day;
  return { text: expired ? `NON PARTE · ATP SCADUTO (${monthText(v.atpExpiry)})` : `ATP${v.atpClass ? ' ' + v.atpClass : ''} fino ${monthText(v.atpExpiry)}`, expired };
}

/* ----- Pedane della fermata ----- */

/** Una pedana della fermata, numerata 1..M su tutta la fermata (gruppi per documento uno dopo l'altro). */
export type StopPallet = Pallet & { number: number; count: number; orderIds: string[] };

/** Pedane da caricare della fermata: solo i gruppi non ancora partiti, numerate di seguito da 1. */
export function stopPallets(stop: Pick<Stop, 'groups'>): StopPallet[] {
  const list = stop.groups.filter(g => !g.departed).flatMap(g => g.plan.pallets.map(p => ({ ...p, orderIds: g.orderIds })));
  return list.map((p, i) => ({ ...p, number: i + 1, count: list.length }));
}

/** «1», «1-2», «1, 3»: numeri di pedana compressi. */
export function palletRange(numbers: number[]): string {
  const s = [...new Set(numbers)].sort((a, b) => a - b); const parts: string[] = [];
  for (let i = 0; i < s.length; i++) { let j = i; while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++; parts.push(j > i ? `${s[i]}-${s[j]}` : String(s[i])); i = j; }
  return parts.join(', ');
}

/** «TOTALE 150 CARTONI · 3 PEDANE: 2 INTERE + 1 DA 42» */
export const LOAD_TOTAL_CHARS = 56;
export function loadTotalText(pallets: StopPallet[]): string {
  const cartons = pallets.reduce((t, p) => t + p.cartons, 0); const full = pallets.filter(p => p.kind === 'intera').length;
  const summary = palletSummaryText({ pallets, count: pallets.length, full });
  const long = upper(`TOTALE ${nf(cartons)} CARTONI · ${summary}`);
  // A 18 pt nei 190 mm entrano circa 60 maiuscole (misurato a video): oltre LOAD_TOTAL_CHARS si passa alla forma
  // corta, i dettagli sono sui cartelli e nei disegni.
  if (long.length <= LOAD_TOTAL_CHARS) return long;
  // Una pedana sola: «1 pedana» (giro 1), altrimenti intere e non intere.
  const short = pallets.length === 1 ? '1 pedana' : `${pallets.length} pedane: ${full ? `${full} ${full === 1 ? 'intera' : 'intere'} + ` : ''}${pallets.length - full} ${pallets.length - full === 1 ? 'non intera' : 'non intere'}`;
  return upper(`TOTALE ${nf(cartons)} CARTONI · ${short}`);
}

/** Didascalia della pedana disegnata: «1 INTERA», «3 DA 42». */
export const palletCaption = (p: Pick<StopPallet, 'number' | 'kind' | 'cartons'>) => p.kind === 'intera' ? `${p.number} INTERA` : `${p.number} DA ${p.cartons}`;

/* ----- Righe della scheda ----- */

export type LoadRow = {
  orderId: string; productId: string; code: string; name: string; lotId: string; lot: string; tmc: string;
  cartons: number; cartonsText: string; pallets: string; toProduce: boolean;
  /** Prima riga di un articolo nell'ordine: filetto spesso (1 mm) sopra. */
  articleStart: boolean;
};
export type LoadBlock = { orderId: string; title: string; n: number; sheetCode: string; rows: LoadRow[]; cartons: number };

/** Righe da caricare di un ordine: il pronto se c'è, altrimenti le righe aperte; il da produrre in fondo all'articolo. */
function orderLines(o: Order): { lotId: string; productId?: string; quantity: number }[] {
  if (o.status === 'prepared' && o.prepared?.lines.length) return o.prepared.lines.filter(l => l.quantity > 0).map(l => ({ lotId: l.lotId, quantity: l.quantity }));
  return [...openOrderLines(o).map(l => ({ lotId: l.lotId, quantity: l.quantity - l.shipped })), ...(o.toProduce ?? []).map(x => ({ lotId: '', productId: x.productId, quantity: x.quantity }))];
}

/**
 * Per ogni ordine ancora da caricare della fermata: il sottotitolo («ORDINE 90B910BE · USCITA 1 · FOGLIO 7KQ3 ·
 * Vs. ordine 4500012345 · 150 cartoni») e le righe (codice, nome, lotto, TMC, cartoni, pedana dai rows delle pedane).
 * Righe per codice, poi TMC (FEFO), il da produrre in fondo all'articolo.
 */
export function loadSheetRows(state: Pick<State, 'orders' | 'products' | 'lots'>, stop: Pick<Stop, 'groups'>): LoadBlock[] {
  const products = new Map(state.products.map(p => [p.id, p])); const lots = new Map(state.lots.map(l => [l.id, l]));
  const byId = new Map(state.orders.map(o => [o.id, o]));
  const pallets = stopPallets(stop);
  const blocks: LoadBlock[] = [];
  for (const g of stop.groups) {
    if (g.departed) continue;
    for (const id of g.orderIds) {
      const o = byId.get(id); if (!o || !activeOrder(o)) continue;
      const sums = new Map<string, { lotId: string; productId: string; quantity: number }>();
      for (const l of orderLines(o)) {
        const productId = l.productId ?? lots.get(l.lotId)?.productId; if (!productId) continue;
        const key = `${productId}|${l.lotId}`; const x = sums.get(key) ?? { lotId: l.lotId, productId, quantity: 0 }; x.quantity += l.quantity; sums.set(key, x);
      }
      const rows: LoadRow[] = [];
      for (const x of sums.values()) {
        const p = products.get(x.productId); const lot = x.lotId ? lots.get(x.lotId) : undefined;
        if (!p || (x.lotId && !lot)) continue;
        const { cartons, loose } = cartonsOf(p, x.quantity);
        const where = pallets.filter(pl => pl.orderIds.includes(id) && pl.rows.some(r => r.productId === p.id && r.lotId === x.lotId)).map(pl => pl.number);
        rows.push({
          orderId: id, productId: p.id, code: p.code, name: p.name, lotId: x.lotId, lot: lot?.code ?? '', tmc: lot?.expiry ? labelExpiryText(lot.expiry) : '',
          cartons, cartonsText: loose ? `${cartons} + ${loose} ${p.unit}` : String(cartons), pallets: palletRange(where), toProduce: !x.lotId, articleStart: false,
        });
      }
      const iso = (r: LoadRow) => r.toProduce ? '9999-12-31' : r.tmc ? r.tmc.split('/').reverse().join('-') : '9999-12-30';
      rows.sort((a, b) => a.code.localeCompare(b.code, 'it', { numeric: true }) || iso(a).localeCompare(iso(b)) || a.lot.localeCompare(b.lot));
      rows.forEach((r, i) => { r.articleStart = i === 0 || rows[i - 1].productId !== r.productId; });
      const n = o.prepared?.n ?? nextShipmentNumber(o); const sheetCode = orderSheetCode(o);
      const cartons = rows.reduce((t, r) => t + r.cartons, 0);
      const ref = o.customerRef?.number;
      const title = `ORDINE ${shortOrderId(o.id)} · USCITA ${n} · FOGLIO ${sheetCode}${ref ? ` · Vs. ordine ${ref}` : ` · ${rows.length} ${rows.length === 1 ? 'riga' : 'righe'}`} · ${nf(cartons)} cartoni`;
      blocks.push({ orderId: id, title, n, sheetCode, rows, cartons });
    }
  }
  return blocks;
}

/**
 * NON CARICARE: lotti degli stessi articoli in giacenza, bloccati o scaduti il giorno del carico (la stessa regola di
 * dayLoads), al massimo 3 righe corte (giro 2, punto 3) «00123 · LOTTO 261204 · 20 CRT DI RESO (DDT 138) · PEDANA CON IL
 * CARTELLO RESO, AREA CELLA 1» (quantità e area: giro 1; riferimento del reso: giro 3; cartello: giro 4), poi «e altri 2: chiedi all'ufficio».
 */
export function doNotLoadLines(state: Pick<State, 'products' | 'lots'>, stop: Pick<Stop, 'groups'>, day: string): string[] {
  const products = new Map(state.products.map(p => [p.id, p]));
  const ids = new Set(stopPallets(stop).flatMap(p => p.rows.map(r => r.productId)));
  const bad = state.lots.filter(l => ids.has(l.productId) && l.quantity > 0 && (l.blocked > 0 || (l.expiry && l.expiry < day)))
    .map(l => { const p = products.get(l.productId); const what = l.expiry && l.expiry < day ? 'SCADUTO' : `${l.blocked} ${p?.unit ?? ''} ${l.returnRef ? `DI RESO (${shortRef(l.returnRef)})` : 'BLOCCATI'}`.replace('  ', ' ');
      // Giro 4: il reso ha lo stesso lotto e la stessa area della merce buona: sullo scaffale lo distingue il cartello RESO.
      return upper(l.returnRef && !(l.expiry && l.expiry < day) ? `${p?.code ?? 'articolo'} · LOTTO ${l.code} · ${what} · PEDANA CON IL CARTELLO RESO, AREA ${l.area}` : `${p?.code ?? 'articolo'} · LOTTO ${l.code} · ${what} · ${l.area}`); });
  return [...bad.slice(0, 3), ...(bad.length > 3 ? [`e altri ${bad.length - 3}: chiedi all’ufficio`] : [])];
}

/* ----- Pagine della scheda ----- */

export type LoadItem = { kind: 'order'; block: number; cont: boolean } | { kind: 'row'; block: number; row: number };
export type LoadPage = { items: LoadItem[]; first: boolean; final: boolean; heightMm: number };

/**
 * Pagine della scheda con le altezze fisse: testa (58 mm la prima, 16 le altre), frase fissa e NON CARICARE solo
 * sulla prima, intestazione delle colonne, sottotitolo dell'ordine (ripetuto con «segue» se l'ordine continua) e righe
 * da 18 mm (24 con il nome dell'articolo su 2 righe); il blocco finale (98 mm) solo sull'ultima pagina, e se non entra una pagina in più con il solo blocco finale.
 * Ogni pagina lascia almeno 3 mm liberi in fondo; in prova 8 mm in più per la riga «MODALITÀ PROVA».
 */
export function loadSheetPages(sheet: { blocks: { rows: unknown[] }[]; nc: string[]; over?: string }, opts: { trial?: boolean } = {}): LoadPage[] {
  const trial = opts.trial ? TRIAL_MM : 0;
  const pages: LoadPage[] = [];
  let cur: LoadPage = { items: [], first: true, final: false, heightMm: trial + HEAD_FIRST_MM + FIXED_MM + ncMm(sheet.nc) + overMm(sheet.over) + TABLE_HEAD_MM };
  const next = (table: boolean) => { pages.push(cur); cur = { items: [], first: false, final: false, heightMm: trial + HEAD_NEXT_MM + (table ? TABLE_HEAD_MM : 0) }; };
  sheet.blocks.forEach((b, block) => {
    let headDone = false;
    if (!b.rows.length) {
      if (cur.heightMm + ORDER_HEAD_MM > limit) next(true);
      cur.items.push({ kind: 'order', block, cont: false }); cur.heightMm += ORDER_HEAD_MM; return;
    }
    b.rows.forEach((r, row) => {
      const rowMm = loadRowMm(r);
      const need = rowMm + (headDone ? 0 : ORDER_HEAD_MM);
      if (cur.heightMm + need > limit) { next(true); headDone = false; }
      if (!headDone) { cur.items.push({ kind: 'order', block, cont: row > 0 }); cur.heightMm += ORDER_HEAD_MM; headDone = true; }
      cur.items.push({ kind: 'row', block, row }); cur.heightMm += rowMm;
    });
  });
  if (cur.heightMm + FINAL_MM > limit) next(false);
  cur.final = true; cur.heightMm += FINAL_MM; pages.push(cur);
  return pages;
}

/**
 * Giro 4 (punto 10, direttore artistico 4): il nome dell'articolo sta sotto PEDANA e CODICE insieme (grid-column 2 / 4,
 * 55 mm), non più nella sola colonna CODICE (42 mm); sotto LOTTO resta il TMC. A 14 pt (il minimo della carta).
 */
export const LOAD_NAME_MM = LOAD_COL.pedana + LOAD_COL.codice - PAD;
/** Righe del nome a 14 pt nei 53 mm (stima prudente bigWidthMm): 1, 2 o 3. Un nome più lungo di 3 righe finisce con «…» (CSS line-clamp, ricontrollo del giro 4). */
export function loadNameLines(name: string): 1 | 2 | 3 { return Math.min(3, Math.max(1, Math.ceil(bigWidthMm(name, 14) / LOAD_NAME_MM))) as 1 | 2 | 3; }
/** Altezza della riga della scheda: 18 mm con il nome su una riga, 24 su due, 30 su tre. */
export function loadRowMm(row: unknown): number {
  const name = row && typeof row === 'object' ? (row as { name?: unknown }).name : undefined;
  const lines = typeof name === 'string' ? loadNameLines(name) : 1;
  return lines === 3 ? LOAD_ROW_3_MM : lines === 2 ? LOAD_ROW_LONG_MM : LOAD_ROW_MM;
}

/* ----- Testo grande che sta nella colonna (fitText di lib/pick-list.ts, con i minimi del design e mai sotto 14 pt) ----- */

const fit = (text: string, widthMm: number, max: number, min: number) => fitText(text, widthMm, max, Math.max(14, min));
export function loadRowLayout(row: Pick<LoadRow, 'code' | 'lot' | 'cartonsText' | 'toProduce'>) {
  return {
    code: fit(row.code, LOAD_COL.codice - PAD, 24, 16),
    lot: fit(row.toProduce ? 'MANCA' : row.lot, LOAD_COL.lotto - PAD, 28, 18),
    cartons: fit(row.cartonsText, LOAD_COL.cartoni - PAD, 32, 20),
  };
}
/**
 * Nome del cliente sul cartello (giro 4, punto 11): nei 27 mm in alto, largo 110 mm accanto alla fermata, da 36 pt in giù
 * finché sta tutto (al massimo 3 righe, interlinea 1,05), mai sotto 20 pt e mai con «…».
 */
export function placardCustomerFit(name: string): { pt: number; lines: number } {
  for (let pt = 36; pt >= 20; pt -= 2) { const lines = Math.ceil(bigWidthMm(name, pt) / 110); if (lines <= 3 && lines * pt * MM_PER_PT * 1.05 <= 27) return { pt, lines }; }
  return { pt: 20, lines: 3 };
}
/** «3 DI 3» sul cartello: da 110 pt fino a 72. */
export const placardNumberFit = (text: string) => fit(text, PLACARD_NUMBER_MM, 110, 72);
/** Larghezza stimata (mm) di un testo a pt, con la stima prudente di bigEm. */
export const estimateMm = (em: number, pt: number) => em * pt * MM_PER_PT;

/* ----- La scheda intera ----- */

export type LoadDoc = { emitted: boolean; lines: string[]; ddt?: string; kind: DocKind };
export type LoadSheet = {
  stop: Stop; day: string; customer: string; customerCode?: string; loadIndex: number; loadCount: number;
  /** Riquadro in alto a destra: «CARICO n DI m» solo sul mezzo; «SENZA MEZZO» o «RITIRO n DI m» (ordine dei ritiri). */
  cornerText: string;
  deliveryText: string; dayLine: string; residualLine?: string; blocks: LoadBlock[]; nc: string[];
  /** Giro 4: le pedane di questa fermata che non stanno sul mezzo, in fascia nera a tutta larghezza. */
  overLine?: string;
  pallets: StopPallet[]; totalText: string; doc: LoadDoc; vehicleLines: string[]; epalExpected: number; epalNote?: string; pages: LoadPage[];
};

/** Riquadro DOCUMENTO: «DDT 128 DEL 11/12/2026» se tutti gli ordini sono emessi in TeamSystem, altrimenti da emettere. */
export function loadDoc(state: Pick<State, 'carichi'>, orders: Order[]): LoadDoc {
  const states = orders.map(o => tsState(o));
  const kind: DocKind = orders[0]?.ts?.kind ?? (orders[0] ? defaultKind(state, orders[0]) : 'DDT');
  if (orders.length && states.every(s => s === 'emesso')) {
    const refs = [...new Set(orders.map(o => upper(docReference({ kind: o.ts!.kind, number: o.ts!.number!, date: o.ts!.date! }))))];
    const ddt = refs.length === 1 ? refs[0] : `${refs[0]} E ALTRI ${refs.length - 1}`;
    return { emitted: true, lines: [ddt, 'EMESSO IN TEAMSYSTEM'], ddt, kind };
  }
  const redo = states.includes('da-rifare');
  return { emitted: false, lines: [`DOCUMENTO DA ${redo ? 'RIFARE' : 'EMETTERE'} IN TEAMSYSTEM: LA MERCE NON PARTE SENZA`], kind };
}

const days = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);

/** «TMC minimo per questo cliente: dopo il 10/04/2027» (vita residua del cliente, solo avviso). */
export function residualLine(state: Pick<State, 'customers' | 'lots'>, stop: Pick<Stop, 'customerId' | 'groups'>, day: string): string | undefined {
  const c = stop.customerId ? (state.customers ?? []).find(x => x.id === stop.customerId) : undefined;
  if (!c?.minResidualPercent) return undefined;
  const lots = new Map(state.lots.map(l => [l.id, l]));
  let total = 0;
  for (const p of stopPallets(stop)) for (const r of p.rows) {
    const lot = lots.get(r.lotId); const made = lot ? productionLotDay(lot.code) : undefined;
    if (lot?.expiry && made) total = Math.max(total, days(made, lot.expiry));
  }
  if (!total) total = 365;
  return `TMC minimo per questo cliente: dopo il ${dmy(addDays(day, Math.ceil(c.minResidualPercent * total / 100) - 1))}`;
}

/** Scheda di carico di una fermata del giorno (vehicle: il mezzo della fermata, se c'è). */
export function loadSheet(state: State, stop: Stop, day: string, opts: { vehicle?: VehicleLoad; trial?: boolean } = {}): LoadSheet {
  const byId = new Map(state.orders.map(o => [o.id, o]));
  const active = stop.groups.filter(g => !g.departed).flatMap(g => g.orderIds).map(id => byId.get(id)).filter((o): o is Order => Boolean(o && activeOrder(o)));
  const blocks = loadSheetRows(state, stop);
  const nc = doNotLoadLines(state, stop, day);
  const pallets = stopPallets(stop);
  const v = opts.vehicle;
  // Giro 4 (punto 4): sulla scheda un numero solo, quello del foglio del mezzo («CARICA 2° DI 3»): niente «FERMATA n DI m».
  const where = stop.delivery === 'ritira' ? `RITIRA IL CLIENTE · ${stop.index} DI ${stop.loadCount}` : v ? vehicleText(v.vehicle) : 'MEZZO DA ASSEGNARE';
  const vehicleLines: string[] = [];
  if (stop.delivery === 'ritira') vehicleLines.push('RITIRA IL CLIENTE', 'Mezzo del cliente: controlla che sia frigorifero.');
  else if (!v) vehicleLines.push('MEZZO DA ASSEGNARE', 'Chiedi all’ufficio su quale mezzo va.');
  else {
    vehicleLines.push(vehicleText(v.vehicle), atpText(v.vehicle, day).text);
    // Giro 4 (punti 4 e 11): «Dopo questa: X» è il cliente da caricare subito dopo. Chi non sta sul mezzo lo dice nella
    // fascia nera sopra la tabella (overLine), e qui non scrive «vicino alle porte»; un mezzo che non parte non ha un dopo.
    const next = v.stops.find(s => s.status !== 'partito' && s.loadIndex === stop.loadIndex + 1);
    const stops = vehicleLines[1].startsWith('NON PARTE');
    if (next && !stops) vehicleLines.push(`Dopo questa: ${upper(next.customer)}`);
    else if (!next && !stops && !stop.outPallets) vehicleLines.push('Ultima: vicino alle porte.');
  }
  const overLine = v && stop.delivery !== 'ritira' && stop.outPallets ? `NON STA SUL MEZZO: ${stop.outPallets} ${stop.outPallets === 1 ? 'PEDANA FUORI' : 'PEDANE FUORI'} — chiedi all’ufficio` : undefined;
  const epal = stop.epal ?? 0;
  // «CARICO n DI m» vale solo fra le fermate dello stesso mezzo: senza mezzo o per chi ritira non c'è un ordine di carico.
  const cornerText = stop.delivery === 'ritira' ? `RITIRO ${stop.index} DI ${stop.loadCount}` : v ? `CARICA ${stop.loadIndex}° DI ${stop.loadCount}` : 'SENZA MEZZO';
  return {
    stop, day, customer: stop.customer, ...(stop.customerCode ? { customerCode: stop.customerCode } : {}), loadIndex: stop.loadIndex, loadCount: stop.loadCount, cornerText,
    deliveryText: stop.delivery === 'ritira' ? 'RITIRA IL CLIENTE' : `CONSEGNIAMO NOI${stop.address ? ` – ${stop.address}` : ''}`,
    dayLine: `${dayText(day)} · ${where}`,
    ...(residualLine(state, stop, day) ? { residualLine: residualLine(state, stop, day) } : {}),
    blocks, nc, ...(overLine ? { overLine } : {}), pallets, totalText: loadTotalText(pallets), doc: loadDoc(state, active), vehicleLines,
    epalExpected: pallets.length, ...(epal > 0 ? { epalNote: stop.delivery === 'ritira' ? `Il cliente ne ha ${epal} nostre: chiedile indietro.` : `Il cliente ne ha ${epal} nostre: le ritira l’autista.` } : {}),
    pages: loadSheetPages({ blocks: blocks.map(b => ({ rows: b.rows })), nc, ...(overLine ? { over: overLine } : {}) }, { trial: opts.trial }),
  };
}

/* ----- Cartelli «PEDANA N DI M» ----- */

export type Placard = {
  customer: string; stopText: string; vehicleText?: string; number: number; count: number; numberText: string; kindText: string;
  rows: string[]; more: number; footText: string; pallet: StopPallet;
};

/** «INTERA · 54 CARTONI», «MISTA · 42 CARTONI», «42 CARTONI · 4 STRATI + 6 SCIOLTI», «36 CARTONI · 4 STRATI». */
export function placardKindText(p: Pick<Pallet, 'kind' | 'cartons' | 'layers'>): string {
  if (p.kind === 'intera') return `INTERA · ${nf(p.cartons)} CARTONI`;
  if (p.kind === 'mista') return `MISTA · ${nf(p.cartons)} CARTONI`;
  const layers = p.layers.filter(l => l.full).length; const loose = p.layers.filter(l => !l.full).reduce((t, l) => t + l.cartons, 0);
  const parts = [layers ? `${layers} ${layers === 1 ? 'STRATO' : 'STRATI'}` : '', loose ? `${loose} ${loose === 1 ? 'SCIOLTO' : 'SCIOLTI'}` : ''].filter(Boolean).join(' + ');
  return `${nf(p.cartons)} CARTONI${parts ? ` · ${parts}` : ''}`;
}

/**
 * Un cartello per pedana della fermata: «PEDANA i DI M», tipo, righe (al massimo 3, poi «+ 2 righe: vedi la scheda di
 * carico»), cliente, fermata o «RITIRA IL CLIENTE», mezzo, giorno, ordini e fogli. Sui cartelli non si scrive.
 */
export function placardsOf(state: Pick<State, 'orders'>, stop: Stop, day: string, vehicle?: Pick<Vehicle, 'name'>): Placard[] {
  const byId = new Map(state.orders.map(o => [o.id, o]));
  const stopText = stop.delivery === 'ritira' ? 'RITIRA IL CLIENTE' : vehicle ? `FERMATA ${stop.index} DI ${stop.loadCount}` : 'MEZZO DA ASSEGNARE';
  return stopPallets(stop).map(p => {
    const lines = p.rows.map(r => `${r.code} · ${r.lotId ? `L ${r.lot}${r.expiry ? ` · ${EXPIRY_WORD} ${labelExpiryText(r.expiry)}` : ''}` : 'DA PRODURRE'} · ${nf(r.cartons)} CRT`);
    const shown = lines.length > 4 ? lines.slice(0, 3) : lines;
    const orders = p.orderIds.map(id => byId.get(id)).filter((o): o is Order => Boolean(o));
    const foot = `${dayText(day)} · ${orders.map(o => `ORDINE ${shortOrderId(o.id)} · FOGLIO ${activeOrder(o) ? orderSheetCode(o) : '—'}`).join(' · ')}`;
    return {
      customer: stop.customer, stopText, ...(vehicle && stop.delivery !== 'ritira' ? { vehicleText: upper(vehicle.name) } : {}),
      number: p.number, count: p.count, numberText: `${p.number} DI ${p.count}`, kindText: placardKindText(p),
      rows: shown, more: lines.length - shown.length, footText: foot, pallet: p,
    };
  });
}
export const placardMoreText = (more: number) => `+ ${more} ${more === 1 ? 'riga' : 'righe'}: vedi la scheda di carico`;

/* ----- Foglio del camion (prima «foglio del mezzo») ----- */

/** Impronta stabile (FNV-1a) di un testo: la pedana da ricontare resta la stessa a ogni ristampa. */
export function stableHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

export type VehicleSheet = {
  title: string; atp: { text: string; expired: boolean }; planCode: string; day: string;
  /** Posti del cassone dalla cabina alle porte (indice = camion n. − 1): numero della fermata o null (libero); over = pedane oltre i posti. */
  slots: (number | null)[]; over: number[];
  /** Lo stesso piano del cassone a schermo (truckPlan, P10a): file, pedane affiancate, sponda, «N pedane non entrano». */
  plan: TruckPlan;
  loadOrder: { n: number; customer: string; pallets: number; stop: number; first?: number; last?: number }[];
  recount?: { customer: string; number: number; count: number; cartons: number };
  epalCustomers: string[];
};

/**
 * Foglio del camion: testa, ATP, codice del piano, cassone (prima si carica l'ultima consegna, verso la cabina), ordine
 * di carico, controlli (solo «Cassone pulito, senza odori» e l'ATP), pedana da ricontare (sorteggiata con l'impronta di
 * giorno e mezzo, uguale a ogni ristampa), EPAL al rientro.
 */
export function vehicleSheet(v: VehicleLoad, day: string, pallets = true): VehicleSheet {
  // Giro 2 (punto 2): nel cassone solo quello che resta da caricare; le fermate già partite non occupano posti.
  // P10a: un solo calcolo con il cassone a schermo (truckPlan).
  // M8 (revisione #89): a interruttore spento (pallets = false) 2 pedane per fila, niente sponda e niente «camion n.».
  const plan = truckPlan(pallets ? v : { ...v, vehicle: { ...v.vehicle, across: 2, lift: false } });
  const slots: (number | null)[] = truckSpots(plan).map(s => s.stop ?? null); const over = plan.over.map(o => o.stop);
  // La consegna non riuscita non è una fermata del giro: fuori dalle EPAL al rientro. Giro 4: l'ordine di carico ha solo
  // le fermate da caricare, con lo stesso numero della scheda («CARICA 2° DI 3»).
  const live = v.loadOrder.filter(s => !s.failed);
  const toLoad = v.loadOrder.filter(s => s.status !== 'partito');
  const all = live.flatMap(s => stopPallets(s).map(p => ({ customer: s.customer, number: p.number, count: p.count, cartons: p.cartons })));
  const recount = all.length ? all[stableHash(`${day}|${v.vehicle.id}`) % all.length] : undefined;
  return {
    title: vehicleText(v.vehicle), atp: atpText(v.vehicle, day), planCode: v.code, day, slots, over, plan,
    loadOrder: toLoad.map((s, i) => { const q = plan.sequence[i]; return { n: s.loadIndex, customer: s.customer, pallets: s.loadPallets, stop: s.index, ...(pallets && q?.first ? { first: q.first, last: q.last } : {}) }; }),
    ...(recount ? { recount } : {}),
    epalCustomers: v.stops.filter(s => !s.failed).map(s => s.customer),
  };
}

/* ----- Impaginazione generica a blocchi (Foglio del camion, bolla, elenco) ----- */

/** Divide blocchi ad altezza fissa in pagine: la prima con base `first` mm già occupati, le altre con `next`. */
export function packBlocks<T>(blocks: { h: number; item: T }[], first: number, next: number): T[][] {
  const pages: T[][] = [[]]; let h = first;
  for (const b of blocks) {
    if (h + b.h > limit && pages.at(-1)!.length) { pages.push([]); h = next; }
    pages.at(-1)!.push(b.item); h += b.h;
  }
  return pages;
}

export const VSHEET_MM = { head: 30, cassone: 42, title: 8, row: 11, checks: 19, recount: 28, departure: 13 } as const;
/**
 * Giro 4 (punto 11): i nomi delle stampe non finiscono più con «…». Righe di testo a `pt` in `widthMm` (stima prudente
 * bigWidthMm), da 1 a 3; la riga stampata è alta quanto serve (interlinea 1,15) e la pagina lo conta.
 */
export function textLines(text: string, pt: number, widthMm: number): 1 | 2 | 3 { return Math.min(3, Math.max(1, Math.ceil(bigWidthMm(text, pt) / widthMm))) as 1 | 2 | 3; }
const linesMm = (lines: number, pt: number) => Math.round((lines * pt * MM_PER_PT * 1.15 + 2) * 10) / 10;
/** Riga dell'ordine di carico nel Foglio del camion: 16 pt in 176 mm (190 meno la casella); P10a: con i numeri sul camion. */
export const vsheetLoadText = (r: VehicleSheet['loadOrder'][number]) => `${r.n} · ${upper(r.customer)} · ${r.pallets} ${r.pallets === 1 ? 'PEDANA' : 'PEDANE'} · FERMATA ${r.stop}${r.first ? ` · ${upper(TRUCK_TEXT.numbers(r.first, r.last ?? r.first))}` : ''}`;
export function vsheetLoadMm(r: VehicleSheet['loadOrder'][number]): number { const n = textLines(vsheetLoadText(r), 16, 176); return n === 1 ? VSHEET_MM.row : linesMm(n, 16); }
/** Due clienti per riga nel rientro EPAL: 14 pt in 80 mm ciascuno; la riga è alta quanto il nome più lungo. */
export function vsheetEpalMm(customers: string[]): number { const n = Math.max(1, ...customers.map(c => textLines(upper(c), 14, 80))); return n === 1 ? VSHEET_MM.row : linesMm(n, 14); }
export type VehicleBlock = { kind: 'cassone' } | { kind: 'title'; text: string } | { kind: 'load'; row: number } | { kind: 'checks' } | { kind: 'recount' } | { kind: 'departure' } | { kind: 'epal'; customers: string[] };
/** Pagine del foglio del mezzo (di solito una; con tanti clienti le righe continuano). */
export function vehicleSheetPages(sheet: VehicleSheet, opts: { trial?: boolean } = {}): VehicleBlock[][] {
  const t = opts.trial ? TRIAL_MM : 0;
  const blocks: { h: number; item: VehicleBlock }[] = [
    { h: VSHEET_MM.cassone, item: { kind: 'cassone' } },
    { h: VSHEET_MM.title, item: { kind: 'title', text: 'ORDINE DI CARICO' } },
    ...sheet.loadOrder.map((r, row) => ({ h: vsheetLoadMm(r), item: { kind: 'load', row } as VehicleBlock })),
    { h: VSHEET_MM.checks, item: { kind: 'checks' } },
    ...(sheet.recount ? [{ h: VSHEET_MM.recount, item: { kind: 'recount' } as VehicleBlock }] : []),
    { h: VSHEET_MM.departure, item: { kind: 'departure' } },
    { h: VSHEET_MM.title, item: { kind: 'title', text: 'AL RIENTRO: EPAL ritirate' } },
  ];
  for (let i = 0; i < sheet.epalCustomers.length; i += 2) { const customers = sheet.epalCustomers.slice(i, i + 2); blocks.push({ h: vsheetEpalMm(customers), item: { kind: 'epal', customers } }); }
  return packBlocks(blocks, t + VSHEET_MM.head, t + HEAD_NEXT_MM);
}

/* ----- Riepilogo per la bolla (non è un DDT) ----- */

export const BOLLA_MM = { head: 104, tableHead: 9, row: 9, foot: 44 } as const;
export const bollaTsText = (d: Pick<BollaDraft, 'tsState'>, o?: Order) => {
  const s: TsState = d.tsState;
  if (s === 'emesso' && o?.ts?.number && o.ts.date) return `Documento emesso in TeamSystem: ${docReference({ kind: o.ts.kind, number: o.ts.number, date: o.ts.date })}`;
  return s === 'passato' ? 'Passato a TeamSystem: numero non ancora registrato' : s === 'da-rifare' ? 'Documento da rifare in TeamSystem: il pronto è cambiato' : s === 'partito' ? 'Partito' : 'Da passare a TeamSystem';
};
/** Pagine di un riepilogo: righe da 9 mm; testa completa e piede (totale, EPAL, pesi, numero) solo dove servono. */
export function bollaPages(d: Pick<BollaDraft, 'rows'>, opts: { trial?: boolean } = {}): number[][] {
  const t = opts.trial ? TRIAL_MM : 0;
  const rows = d.rows.map((_, i) => ({ h: BOLLA_MM.row, item: i }));
  const pages = packBlocks(rows, t + BOLLA_MM.head + BOLLA_MM.tableHead, t + HEAD_NEXT_MM + BOLLA_MM.tableHead);
  // Il piede sta solo sull'ultima pagina: se non entra, pagina in più con il solo piede.
  const last = pages.at(-1)!; const base = pages.length === 1 ? t + BOLLA_MM.head + BOLLA_MM.tableHead : t + HEAD_NEXT_MM + BOLLA_MM.tableHead;
  if (base + last.length * BOLLA_MM.row + BOLLA_MM.foot > limit) pages.push([]);
  return pages;
}

/* ----- Elenco per l'amministrazione ----- */

export type AdminRow = { orderIds: string[]; stopText: string; customer: string; code?: string; kind: DocKind; customerRef?: string; pallets: number; cartons: number; epal?: number; tsText: string; issued: boolean; number?: string; date?: string };
export const ADMIN_MM = { head: 22, tableHead: 13, row: 14, foot: 12 } as const;
/** Giro 4 (punto 11): il cliente va a capo (14 pt in 78 mm, fino a 3 righe); ogni riga in più alza la riga di 5,7 mm. */
export function adminRowMm(r: Pick<AdminRow, 'customer' | 'code'>): number { return ADMIN_MM.row + (textLines(adminCustomerText(r), 14, 78) - 1) * 5.7; }
/** Cliente nell'elenco: prima il codice di TeamSystem, poi il nome, così il codice resta leggibile quando il nome lungo si taglia. */
export function adminCustomerText(r: Pick<AdminRow, 'customer' | 'code'>): string {
  return r.code ? `${r.code} · ${r.customer}` : r.customer;
}

/**
 * «DOCUMENTI DA FARE IN TEAMSYSTEM»: una riga per documento (bollaDrafts: cliente + indirizzo + rif. + tipo) degli ordini
 * del giorno ancora da far partire, in ordine di mezzo e di fermata, con lo stato in TeamSystem.
 */
export function adminList(state: State, loads: DayLoads, today: string): AdminRow[] {
  const byId = new Map(state.orders.map(o => [o.id, o]));
  const out: AdminRow[] = [];
  const add = (s: Stop, where: string) => {
    const ids = s.groups.filter(g => !g.departed).flatMap(g => g.orderIds).filter(id => { const o = byId.get(id); return o && activeOrder(o); });
    if (!ids.length) return;
    for (const d of bollaDrafts(state, ids, today)) {
      const o = byId.get(d.orderIds[0]); const st = tsState(o!);
      const issued = st === 'emesso' && Boolean(o?.ts?.number);
      const tsText = issued ? 'emesso' : st === 'passato' ? 'passato' : st === 'da-rifare' ? 'da rifare' : 'da passare';
      const pallets = stopPallets({ groups: s.groups.filter(g => !g.departed && g.orderIds.some(id => d.orderIds.includes(id))) }).length;
      out.push({
        orderIds: d.orderIds, stopText: where, customer: d.customer.name, ...(d.customer.code ? { code: d.customer.code } : {}), kind: d.kind,
        ...(d.customerRef ? { customerRef: d.customerRef.number } : {}), pallets: d.pallets || pallets, cartons: d.pieces, ...(s.epal ? { epal: s.epal } : {}),
        tsText, issued, ...(issued ? { number: o!.ts!.number, date: dmy(o!.ts!.date!) } : {}),
      });
    }
  };
  for (const v of loads.vehicles) for (const s of v.stops) add(s, s.index ? `${upper(v.vehicle.name)} · ${s.index}` : upper(v.vehicle.name));
  for (const s of loads.unassigned) add(s, 'DA ASSEGNARE');
  for (const s of loads.pickups) add(s, 'RITIRA');
  return out;
}
export function adminPages(rows: AdminRow[], opts: { trial?: boolean } = {}): number[][] {
  const t = opts.trial ? TRIAL_MM : 0;
  const pages = packBlocks(rows.map((r, i) => ({ h: adminRowMm(r), item: i })), t + ADMIN_MM.head + ADMIN_MM.tableHead, t + ADMIN_MM.head + ADMIN_MM.tableHead);
  const last = pages.at(-1)!;
  if (t + ADMIN_MM.head + ADMIN_MM.tableHead + last.reduce((h, i) => h + adminRowMm(rows[i]), 0) + ADMIN_MM.foot > limit) pages.push([]);
  return pages;
}

/* ----- Lavoro di stampa ----- */

/**
 * Lavoro di stampa dei carichi: 'carico' = per ogni mezzo il foglio del mezzo e le schede in ordine di carico, poi
 * «da assegnare», poi i ritiri, poi i cartelli se chiesti; 'cartelli' = solo i cartelli; 'bolla' = riepiloghi per la
 * bolla degli ordini dati; 'elenco' = elenco per l'amministrazione.
 */
export type CarichiJob =
  | { kind: 'carico'; day: string; vehicleIds?: string[]; stopKeys?: string[]; withVehicleSheets: boolean; withPlacards: boolean }
  | { kind: 'cartelli'; day: string; stopKeys?: string[] }
  | { kind: 'bolla'; day: string; orderIds: string[] }
  | { kind: 'elenco'; day: string };

export type CarichiDoc =
  | { kind: 'vehicle'; load: VehicleLoad; sheet: VehicleSheet; pages: VehicleBlock[][] }
  | { kind: 'load'; sheet: LoadSheet }
  | { kind: 'placards'; placards: Placard[] }
  | { kind: 'bolla'; draft: BollaDraft; pages: number[][] }
  | { kind: 'elenco'; rows: AdminRow[]; pages: number[][] };

/**
 * Fermate da stampare del lavoro, ognuna con il suo mezzo (solo quelle con qualcosa ancora da caricare): i mezzi in
 * ordine di carico; poi le fermate senza mezzo nell'ordine di consegna (come nella schermata dei carichi e nell'elenco);
 * poi i ritiri nell'ordine in cui passano i clienti («RITIRO 1 DI 2» prima di «RITIRO 2 DI 2»).
 */
function jobStops(loads: DayLoads, job: { vehicleIds?: string[]; stopKeys?: string[] }): { stop: Stop; vehicle?: VehicleLoad }[] {
  const keep = (s: Stop) => (!job.stopKeys || job.stopKeys.includes(s.key)) && s.groups.some(g => !g.departed);
  const out: { stop: Stop; vehicle?: VehicleLoad }[] = [];
  for (const v of loads.vehicles) if (!job.vehicleIds || job.vehicleIds.includes(v.vehicle.id)) for (const s of v.loadOrder) if (keep(s)) out.push({ stop: s, vehicle: v });
  if (!job.vehicleIds) { for (const s of loads.unassigned) if (keep(s)) out.push({ stop: s }); for (const s of loads.pickups) if (keep(s)) out.push({ stop: s }); }
  return out;
}

/** Documenti del lavoro, nell'ordine di stampa. */
export function carichiDocs(state: State, job: CarichiJob, today: string, opts: { trial?: boolean } = {}): CarichiDoc[] {
  if (job.kind === 'bolla') return bollaDrafts(state, job.orderIds, today).map(draft => ({ kind: 'bolla', draft, pages: bollaPages(draft, opts) }));
  const loads = dayLoads(state, job.day, today);
  if (job.kind === 'elenco') { const rows = adminList(state, loads, today); return [{ kind: 'elenco', rows, pages: adminPages(rows, opts) }]; }
  const stops = jobStops(loads, job);
  const placards = stops.flatMap(({ stop, vehicle }) => placardsOf(state, stop, job.day, vehicle?.vehicle));
  if (job.kind === 'cartelli') return placards.length ? [{ kind: 'placards', placards }] : [];
  const docs: CarichiDoc[] = [];
  let shown: VehicleLoad | undefined;
  for (const { stop, vehicle } of stops) {
    if (vehicle && vehicle !== shown && job.withVehicleSheets) { const sheet = vehicleSheet(vehicle, job.day, palletsOn(state)); docs.push({ kind: 'vehicle', load: vehicle, sheet, pages: vehicleSheetPages(sheet, opts) }); }
    shown = vehicle ?? shown;
    docs.push({ kind: 'load', sheet: loadSheet(state, stop, job.day, { vehicle, trial: opts.trial }) });
  }
  if (job.withPlacards && placards.length) docs.push({ kind: 'placards', placards });
  return docs;
}

/** Ordini la cui scheda di carico va in stampa (per il promemoria «mandato in stampa»): solo il lavoro 'carico'. */
export function jobOrderIds(state: State, job: CarichiJob, today: string): string[] {
  if (job.kind !== 'carico') return [];
  return carichiDocs(state, job, today).flatMap(d => d.kind === 'load' ? d.sheet.blocks.map(b => b.orderId) : []);
}

/** Piani dei mezzi stampati con il foglio del mezzo: chiave «giorno|mezzo» e codice del piano. */
export function jobPlans(state: State, job: CarichiJob, today: string): { key: string; code: string }[] {
  if (job.kind !== 'carico' || !job.withVehicleSheets) return [];
  return carichiDocs(state, job, today).flatMap(d => d.kind === 'vehicle' ? [{ key: `${job.day}|${d.load.vehicle.id}`, code: d.sheet.planCode }] : []);
}

/** Numeri per il menu della stampa: schede, fogli dei mezzi, cartelli, riepiloghi e pagine A4 in tutto. */
export function sheetsCount(state: State, job: CarichiJob, today: string): { schede: number; mezzi: number; cartelli: number; riepiloghi: number; pagine: number } {
  const docs = carichiDocs(state, job, today);
  const out = { schede: 0, mezzi: 0, cartelli: 0, riepiloghi: 0, pagine: 0 };
  for (const d of docs) {
    if (d.kind === 'load') { out.schede++; out.pagine += d.sheet.pages.length; }
    else if (d.kind === 'vehicle') { out.mezzi++; out.pagine += d.pages.length; }
    else if (d.kind === 'placards') { out.cartelli += d.placards.length; out.pagine += d.placards.length; }
    else if (d.kind === 'bolla') { out.riepiloghi++; out.pagine += d.pages.length; }
    else out.pagine += d.pages.length;
  }
  return out;
}
