/**
 * Pedane P6 (15/12/2026; architetto.md v3.1, «Carico guidato», casi 4-7, 22-26, 29, 31, G1-G21): carico guidato con una
 * sola regola. guide() fa la proposta sull'iPad e la riga «prossima pedana» in Magazzino dal vivo; checkLoad() è la stessa
 * funzione sull'iPad e nel server; planLoad() riceve sempre (da = pedana letta, verso = foglio PEDANA NUOVA se serve una
 * parte), l'ordine delle letture sta solo in nextStep (P4).
 *
 * Regole fisse:
 * - finché non si legge la pedana giusta nessun cartone di quell'ordine entra nel carico (proprietà 1);
 * - caricare cambia solo DOVE stanno i cartoni (pedane in uscita, s = k, con o = ordine): Lot.quantity non si tocca mai,
 *   il lotto scende solo alla partenza con il documento (order.dispatch, come oggi);
 * - nessun documento nasce qui; la conferma del carico resta quella di oggi, solo precompilata (vince la carta).
 */
import { activeOrder, openOrderLines, orderShipments, productionLotDay, todayRome, type Lot, type Order, type State } from './domain.ts';
import { palletRule } from './pallet-plan.ts';
import { classifyScan, SEARCH_WHY } from './pallets-places.ts';
import { normalizeRead, PALLET_CODE, PALLET_KEEP_DAYS, PAPER_GONE, touchRead, type CellPallet, type PalletAction, type PalletOutcome, type PalletRead } from './pallets.ts';
import type { Card, Step } from './pallets-read.ts';
import { PEDANE, shortCode } from './pedane-parole.ts';
import { dayLoads, orderLoadDay } from './day-loads.ts';
import { truckAcross, truckMovedAfterLoad, truckPlan, truckWhere, type TruckAcross } from './truck-plan.ts';
import { lotCartonsToUnits, lotUnitsToCartons } from './pallets-units.ts';
import { lotBlock, partBlockedWarn, reteFermo, reteOf, stornoFermo, stornoOf, stornoWarn } from './pallets-move.ts';

/** Una riga ancora da caricare con la pedana proposta. */
export type GuideRow = { productId: string; lotId?: string; cartons: number; pallet?: string; place?: string };
/** fermo = nessuna pedana giusta in cella per le righe ancora da caricare (mai un vicolo cieco: «chiama l'ufficio»). */
export type Guide = { orderId: string; rows: GuideRow[]; done: boolean; fermo?: string };
export type Verdict = { esito: PalletOutcome; why?: string; dopo?: string };

/**
 * Due interruttori di regola in un solo punto (architetto.md, «Carico guidato»): lotto diverso ma buono = 'att'
 * (consigliata) o 'fermo'; vita residua sotto il minimo del cliente = 'fermo' (consigliata) o 'att'.
 */
export const GUIDE_RULES: { otherLot: 'att' | 'fermo'; residual: 'fermo' | 'att' } = { otherLot: 'att', residual: 'fermo' };

/** «Non la trovo»: la pedana resta in cella ma va in Pedane da sistemare come «da cercare» (P7 la mostra). */
export { SEARCH_WHY };

const cartoni = (n: number) => `${n} ${n === 1 ? 'cartone' : 'cartoni'}`;
/**
 * Scritte di P6. Stesse regole di pedane-parole.ts (nessuna parola vietata, «posto» solo per i cartelli L, sul camion
 * «camion n.»): le controlla tests/pallets-load.test.ts con parolaVietata. Da spostare in pedane-parole.ts all'unione.
 */
export const CARICO = {
  title: PEDANE.loadSheet,
  ofOrder: (n: string) => `È dell’ordine ${n}`,
  loaded: (code: string) => `${shortCode(code)} già caricata`,
  readNew: 'Leggi un foglio PEDANA NUOVA',
  onlyNew: 'Per l’ordine leggi un foglio PEDANA NUOVA',
  goWith: (place: string, code: string, lot: string, n: number) => `${PEDANE.goTo(place, code)} · ${lot} · ${cartoni(n)}`,
  toTruckNoN: (code: string) => `Porta ${shortCode(code)} al camion`,
  otherFrom: (n: number) => `Da dove vengono gli altri ${n}?`,
  tooMany: (max: number) => `Al massimo ${cartoni(max)}`,
  zero: 'Zero cartoni: niente da caricare',
  notFoundDetail: (code: string, order: string) => `${PEDANE.notFound}: ${code} ${SEARCH_WHY} (ordine ${order})`,
  loadDetail: (code: string, order: string, n: number) => `${PEDANE.load}: ${code} con ${cartoni(n)} per l’ordine ${order}`,
  moveDetail: (n: number, from: string, to: string, order: string, lot: string) => `${PEDANE.moveCartons}: ${cartoni(n)} da ${from} a ${to} per l’ordine ${order} (lotto ${lot})`,
  closedDetail: (code: string, into: string) => `${code} chiusa: unita in ${into}`,
  backToCell: (n: number) => `Pedane tornate in cella così come sono: ${n}`,
  gone: (n: number) => `Pedane partite: ${n}`,
  sheetRow: 'lotto ____________ cartoni ________',
  sheetPallet: (k: number) => `Pedana ${k}`,
  sheetNote: 'Scrivi lotto e cartoni di ogni pedana caricata. Vince la carta.',
  prefilled: 'Riempita dalle letture del carico: controlla con il Foglio di carico firmato, vince la carta.',
} as const;

const total = (p: Pick<CellPallet, 'r'>) => p.r.reduce((s, [, n]) => s + n, 0);
/**
 * L'ordine come lo legge una persona: cliente e, se c'è, il numero d'ordine del cliente («Rossi PROVA n. 4521»), mai
 * l'identificativo interno (correzione 2, difetto 13). Ordine sconosciuto: le prime 8 cifre, come prima.
 */
export function orderText(state: Pick<State, 'orders'>, id: string): string {
  const o = state.orders.find(x => x.id === id);
  if (!o) return id.slice(0, 8);
  return o.customerRef?.number ? `${o.customer} n. ${o.customerRef.number}` : o.customer;
}
const find = (state: State, code: string) => state.pallets?.find(p => p.c === code);
const lotOf = (state: State, id: string): Lot | undefined => state.lots.find(l => l.id === id);
const lotName = (state: State, id: string) => lotOf(state, id)?.code ?? id.slice(0, 8);
const days = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);
const clockDay = () => todayRome();

function orderOf(state: State, id: string): Order | undefined {
  const o = state.orders.find(x => x.id === id);
  return o && activeOrder(o) ? o : undefined;
}

/** Vita residua in per cento (stessa formula dell'avviso dei carichi, day-loads.ts): undefined se non si sa. */
export function residualPercent(lot: Pick<Lot, 'code' | 'expiry'>, today: string): number | undefined {
  const made = productionLotDay(lot.code);
  if (!lot.expiry || !made) return;
  const all = days(made, lot.expiry);
  if (all <= 0) return;
  return Math.floor(days(today, lot.expiry) / all * 100);
}
function residualLow(state: State, order: Order, lotId: string, today: string): boolean {
  const min = state.customers?.find(c => c.id === order.customerId)?.minResidualPercent;
  if (!min) return false;
  const lot = lotOf(state, lotId);
  const pct = lot ? residualPercent(lot, today) : undefined;
  return pct !== undefined && pct < min;
}
// Revisione PR #89 (M4): FERMO solo per il lotto bloccato per intero; in parte = avviso giallo (partBlockedWarn).
const blocked = (state: State, lotId: string) => lotBlock(state, lotId) === 'tutto';
/**
 * Revisione 89e, P1 (regola del 18/12: merce stornata mai caricabile): la prima riga della pedana con cartoni stornati
 * noti (sc) di un lotto ancora bloccato, anche se la pedana è stornata solo in parte. Il magazziniere non distingue i
 * cartoni dello stesso lotto, quindi al carico è FERMO (checkLoad) e il guidato non la propone (pick). In cella resta il
 * giallo (M4). Prove: tests/rev89e-p1-carico.test.ts.
 */
const partSto = (state: State, p: CellPallet) => p.r.find(([id, n]) => n > 0 && stornoOf(p, id) > 0 && (lotOf(state, id)?.blocked ?? 0) > 0);

/** Cartoni già sulle pedane in uscita di quest'ordine, per lotto. */
export function loadedByLot(state: State, orderId: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of state.pallets ?? []) if (p.s === 'k' && p.o === orderId) for (const [id, n] of p.r) out.set(id, (out.get(id) ?? 0) + n);
  // A1, secondo giro: i cartoni già partiti dalle pedane «da confermare» non sono più da caricare.
  for (const [id, n] of openByLot(state, orderId)) if (out.has(id)) { const k = out.get(id)! - n; if (k > 0) out.set(id, k); else out.delete(id); }
  return out;
}

/**
 * Cartoni di una quantità d'ordine: con l'unità CRT (o 1 per cartone) è già in cartoni, altrimenti si divide per le unità
 * per cartone dell'articolo, come in lib/day-loads.ts e lib/calendar.ts (correzione 1, D16: ordine in confezioni da 12).
 */
export function orderCartons(state: State, lotId: string, quantity: number): number {
  const p = state.products.find(x => x.id === lotOf(state, lotId)?.productId);
  return !p || p.unit === 'CRT' || !(p.unitsPerBox > 1) ? quantity : Math.floor(quantity / p.unitsPerBox);
}

/** Nome dell'ordine a video: il cliente, mai il codice interno (correzione 1, D7). */
export function orderName(state: State, orderId: string): string {
  return state.orders.find(o => o.id === orderId)?.customer ?? orderId.slice(0, 8);
}

/**
 * Cartoni ancora da caricare per lotto (righe aperte dell'ordine meno quelli già sulle pedane in uscita). Le righe
 * dell'ordine sono in unità di magazzino: si passano in cartoni per eccesso (correzione 2, difetto 8).
 */
export function stillToLoad(state: State, order: Order): Map<string, number> {
  const loaded = loadedByLot(state, order.id);
  const out = new Map<string, number>();
  // Revisione PR #89 (A1, variante): con il pronto il carico si ferma ai cartoni del pronto, senza pronto al residuo.
  const ready = order.status === 'prepared' && order.prepared ? order.prepared.lines.filter(l => l.quantity > 0).map(l => ({ lotId: l.lotId, open: l.quantity })) : undefined;
  const lines = ready ?? openOrderLines(order).map(l => ({ lotId: l.lotId, open: Math.max(0, l.quantity - l.shipped) }));
  for (const l of lines) {
    const open = lotUnitsToCartons(state, l.lotId, l.open, 'up');
    const have = loaded.get(l.lotId) ?? 0;
    const used = Math.min(open, have);
    loaded.set(l.lotId, have - used);
    if (open - used > 0) out.set(l.lotId, (out.get(l.lotId) ?? 0) + open - used);
  }
  return out;
}

/**
 * Pedana proposta per un lotto: fra le pedane in cella (s = c, non «da cercare») con cartoni buoni del lotto, se servono
 * meno cartoni di una intera la pedana con meno cartoni buoni che basta (svuota i resti), altrimenti la più piena; a pari merito il posto in
 * ordine alfabetico, poi il codice. `skip` = pedane già scartate.
 */
function pick(state: State, lotId: string, need: number, skip: Set<string>): CellPallet | undefined {
  const lot = lotOf(state, lotId);
  const product = lot ? state.products.find(p => p.id === lot.productId) : undefined;
  const whole = palletRule(product ?? {}).perPallet;
  // Chiusura 89c (rilievo 3 del ricontrollo dati): si contano solo i cartoni buoni (senza gli stornati). Dal quinto giro
  // (P1, 89e) le stornate in parte con il lotto ancora bloccato non si propongono più (partSto, prove D1-g1…3 cambiate).
  const have = (p: CellPallet) => Math.max(0, (p.r.find(([id]) => id === lotId)?.[1] ?? 0) - stornoOf(p, lotId));
  // Correzione 2 (difetto 10): una mista con un lotto bloccato non si propone mai (darebbe FERMO e poi la stessa proposta).
  const list = (state.pallets ?? []).filter(p => p.s === 'c' && p.why !== SEARCH_WHY && !skip.has(p.c) && have(p) > 0 && !p.r.some(([id, n]) => n > 0 && blocked(state, id)) && !stornoFermo(state, p) && !partSto(state, p));
  const byPlace = (a: CellPallet, b: CellPallet) => (a.l ?? '').localeCompare(b.l ?? '') || a.c.localeCompare(b.c);
  // D1 (terzo giro): prima le pedane senza cartoni stornati; quelle stornate in parte solo se mancano le altre (con P1 restano
  // solo quelle con un segno sc vecchio di un lotto già sbloccato, che palletsStornoTidy toglie).
  const clean = list.filter(p => stornoOf(p, lotId) === 0);
  if (clean.length) list.splice(0, list.length, ...clean);
  if (need < whole) {
    const enough = list.filter(p => have(p) >= need).sort((a, b) => have(a) - have(b) || byPlace(a, b));
    if (enough[0]) return enough[0];
  }
  return list.sort((a, b) => have(b) - have(a) || byPlace(a, b))[0];
}

/**
 * La proposta del carico guidato. Per ogni riga ancora da caricare (lotto del Foglio di carico, il più vecchio prima)
 * la pedana proposta. Un lotto bloccato o sotto la vita residua del cliente non si propone mai. Nessuna pedana giusta
 * = `fermo` «Nessuna pedana giusta in cella: chiama l'ufficio».
 */
export function guide(state: State, orderId: string, today: string, skip: Iterable<string> = []): Guide {
  const order = orderOf(state, orderId);
  if (!order || state.palletCfg?.on !== true) return { orderId, rows: [], done: false };
  const rest = stillToLoad(state, order);
  if (!rest.size) return { orderId, rows: [], done: openOrderLines(order).length > 0 };
  const skipSet = new Set(skip);
  const lots = [...rest.keys()].sort((a, b) => (lotOf(state, a)?.code ?? a).localeCompare(lotOf(state, b)?.code ?? b));
  const rows: GuideRow[] = [];
  for (const lotId of lots) {
    const need = rest.get(lotId)!;
    const productId = lotOf(state, lotId)?.productId ?? '';
    const good = !blocked(state, lotId) && !residualLow(state, order, lotId, today);
    const p = good ? pick(state, lotId, need, skipSet) : undefined;
    if (!p) { rows.push({ productId, lotId, cartons: need }); continue; }
    const n = Math.min(need, p.r.find(([id]) => id === lotId)![1] - stornoOf(p, lotId));
    rows.push({ productId, lotId, cartons: n, pallet: p.c, ...(p.l ? { place: p.l } : {}) });
  }
  const fermo = rows.some(r => r.pallet) ? undefined : PEDANE.noneInCell;
  return { orderId, rows, done: false, ...(fermo ? { fermo } : {}) };
}

/** Testo della proposta: «Vai al posto LA03, pedana …0031 · 261201 · 54 cartoni», oppure il FERMO «chiama l'ufficio». */
export function guideText(state: State, g: Guide): string {
  if (g.done) return PEDANE.orderDoneNext;
  const row = g.rows.find(r => r.pallet && r.place);
  if (row?.pallet && row.place) return CARICO.goWith(row.place, row.pallet, row.lotId ? lotName(state, row.lotId) : '', row.cartons);
  return g.fermo ?? PEDANE.noneInCell;
}
function proposalOf(g: Guide, but?: string): string {
  // Mai «Vai al posto …» verso la pedana appena letta e rifiutata (correzione 1, D17): senza altre giuste, chiama l'ufficio.
  const row = g.rows.find(r => r.pallet && r.place && r.pallet !== but);
  if (row?.pallet && row.place) return PEDANE.goTo(row.place, row.pallet);
  return g.done ? PEDANE.orderDoneNext : (g.fermo ?? PEDANE.noneInCell);
}

/**
 * La lettura di una pedana nel carico guidato, stessa funzione sull'iPad e nel server.
 * FERMO (3 bip): lotto bloccato, articolo non dell'ordine, vita residua sotto il minimo del cliente (GUIDE_RULES).
 * «Non è quella» (2 bip): lotto diverso ma buono (GUIDE_RULES), pedana di un altro ordine, chiusa, partita, ordine completo.
 * Sempre con la proposta «Vai al posto LA03, pedana …0031» in `dopo`.
 */
export function checkLoad(state: State, orderId: string, palletCode: string, today: string): Verdict {
  const order = orderOf(state, orderId);
  const g = guide(state, orderId, today);
  const dopo = proposalOf(g, palletCode);
  const no = (esito: 'att' | 'fermo', why: string): Verdict => ({ esito, why, dopo });
  if (state.palletCfg?.on !== true) return no('att', PEDANE.errOff);
  if (!order) return no('att', PEDANE.errPallet);
  const p = find(state, palletCode);
  if (!p) return no('att', PEDANE.errPallet);
  if (p.s === 'b') return no('att', PEDANE.firstPallet);
  if (p.s === 'z') return no('att', p.why && PALLET_CODE.test(p.why) ? `${shortCode(p.c)} è chiusa: unita in ${shortCode(p.why)}` : `${shortCode(p.c)} è chiusa`);
  if (p.s === 'x') return no('att', `${shortCode(p.c)} è già partita`);
  if (p.s === 'k' && p.o !== orderId) return no('att', CARICO.ofOrder(p.o ? orderText(state, p.o) : '?'));
  if (p.s === 'k') {
    // Correzione 3 89f (difetto E/F del reparto, prova W-35): la pedana già caricata che «Non parte più» ha messo dopo nella
    // rete del lotto non è «già caricata» (1 bip): FERMO, come in cella. L'uscita la rifiuta (exitFermo).
    const sf = stornoFermo(state, p);
    if (sf) return no('fermo', sf);
    return { esito: 'ok', why: CARICO.loaded(p.c), dopo };
  }
  if (g.done) return no('att', PEDANE.orderDone);
  const live = p.r.filter(([, n]) => n > 0);
  if (!live.length) return no('att', PEDANE.errPallet);
  // FERMO prima di tutto: un lotto bloccato sulla pedana non va a nessun cliente.
  // D1 (secondo giro): merce tornata da «Non parte più» con il lotto ancora bloccato: FERMO, anche se il lotto lo è in parte.
  const storno = stornoFermo(state, p);
  if (storno) return no('fermo', storno);
  // P1 (89e): stornata anche solo in parte, con il lotto ancora bloccato: FERMO (il testo dello Sposta, u1).
  const ps = partSto(state, p);
  if (ps) return no('fermo', PEDANE.partBlockedLot(stornoOf(p, ps[0]), lotOf(state, ps[0])?.code ?? ps[0].slice(0, 8)));
  if (live.some(([id]) => blocked(state, id))) return no('fermo', PEDANE.lotBlocked);
  const rest = stillToLoad(state, order);
  const products = new Set(openOrderLines(order).map(l => lotOf(state, l.lotId)?.productId));
  const ofOrder = live.filter(([id]) => products.has(lotOf(state, id)?.productId));
  if (!ofOrder.length) return no('fermo', PEDANE.notInOrder);
  const wanted = ofOrder.find(([id]) => (rest.get(id) ?? 0) > 0);
  if (wanted) {
    if (residualLow(state, order, wanted[0], today)) return no(GUIDE_RULES.residual, PEDANE.expiryTooClose);
    return { esito: 'ok', dopo };
  }
  const other = ofOrder.find(([id]) => !openOrderLines(order).some(l => l.lotId === id));
  if (other) {
    if (residualLow(state, order, other[0], today)) return no(GUIDE_RULES.residual, PEDANE.expiryTooClose);
    return no(GUIDE_RULES.otherLot, PEDANE.otherLot);
  }
  // Lotto dell'ordine ma già tutto caricato.
  return no('att', PEDANE.orderDone);
}

/** Numero sul camion della prossima pedana dell'ordine (truckPlan, P10a), se l'ordine è su un mezzo; altrimenti niente. */
export function truckNumberOf(state: State, orderId: string, today: string, now?: string): number | undefined {
  return truckSpotOf(state, orderId, today, now)?.n;
}

/** Come truckNumberOf, con le pedane affiancate del mezzo per dire fila e lato (P10b: «n. 4 · fila 2, sinistra»). */
export function truckSpotOf(state: State, orderId: string, today: string, now?: string): { n: number; across: TruckAcross } | undefined {
  try {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    const loads = dayLoads(state, orderLoadDay(o) ?? today, today);
    for (const v of loads.vehicles) {
      const stop = v.loadOrder.find(s => s.groups.some(g => g.orderIds.includes(orderId)));
      if (!stop) continue;
      const step = truckPlan(v).sequence.find(x => x.stop === stop.index);
      if (step?.first === undefined) return;
      if (truckMovedAfterLoad(state, v, now).length) return; // piano cambiato dopo il carico: meglio nessun numero che uno sbagliato
      const ids = new Set(stop.groups.flatMap(g => g.orderIds));
      const already = (state.pallets ?? []).filter(p => p.s === 'k' && p.o !== undefined && ids.has(p.o)).length;
      return { n: Math.min(step.first + Math.max(0, already - 1), step.last ?? step.first), across: truckAcross(v.vehicle) };
    }
  } catch { /* stato a metà o mezzo senza piano: niente numero */ }
  return;
}

/** Azione del carico (P1 ha in PalletAction solo il tipo). `missing` = «Non la trovo». `to` = foglio PEDANA NUOVA o la stessa pedana in uscita. */
export type LoadAction = { type: 'pallet.load'; o: string; code: string; to?: string; n?: number; lot?: string; missing?: true; read?: PalletRead };
const asAction = (a: LoadAction) => a as unknown as PalletAction;

function resolveOrder(state: State, sheetCode: string): string | undefined {
  if (state.orders.some(o => o.id === sheetCode)) return sheetCode;
  const scan = classifyScan(state, sheetCode);
  return scan.kind === 'sheet' ? scan.orderId : undefined;
}

/** Cosa si carica dalla pedana letta: il lotto dell'ordine che serve ancora e quanti cartoni. */
function wantedOf(state: State, order: Order, p: CellPallet): { lot: string; need: number; have: number } | undefined {
  const rest = stillToLoad(state, order);
  const row = p.r.find(([id, n]) => n > 0 && (rest.get(id) ?? 0) > 0);
  // P1 (89e): si contano solo i cartoni buoni, come pick() e guide() («54» e «Carica 58» dicono la stessa cosa).
  return row ? { lot: row[0], need: rest.get(row[0])!, have: Math.max(0, row[1] - stornoOf(p, row[0])) } : undefined;
}

/**
 * Carica la pedana così com'è: un solo lotto, non più cartoni di quelli che servono, e o sono proprio quelli che servono
 * o è una pedana intera (caso 7, G9, G16). Un resto che non basta va su un foglio PEDANA NUOVA con gli altri (casi 4 e 5).
 */
function wholeLoad(state: State, orderId: string, p: CellPallet, w: { lot: string; need: number; have: number }): boolean {
  const live = p.r.filter(([, n]) => n > 0);
  // Una mista che l'ordine vuole tutta (ogni lotto, non più cartoni di quelli che servono) si Carica intera:
  // meno gesti, e la pedana è già fatta (correzione 1, D4, caso 19 bis).
  if (live.length > 1) { const order = orderOf(state, orderId); const rest = order ? stillToLoad(state, order) : new Map<string, number>(); return live.every(([id, n]) => (rest.get(id) ?? 0) >= n); }
  if (w.have > w.need) return false;
  const product = state.products.find(x => x.id === lotOf(state, w.lot)?.productId);
  const whole = palletRule(product ?? {}).perPallet;
  if (w.have >= whole) return true;
  // Un resto con una PEDANA NUOVA dell'ordine già aperta che lo tiene: si raccoglie lì («Leggi di nuovo PEDANA NUOVA …»).
  // Pedana nata al carico su un foglio PEDANA NUOVA = senza posto. Vale anche dopo il tocco OK (pallet.confirm): l’OK conferma
  // il numero, non chiude la pedana (caso 4: 2 tocchi, una pedana da 40; tests/pallets-casi.test.ts).
  const open = (state.pallets ?? []).some(x => x.s === 'k' && x.o === orderId && x.c !== p.c && x.l === undefined && total(x) + w.have <= whole);
  return w.have === w.need && !open;
}

/** Copia leggera dello stato con le pedane come sarebbero dopo l'azione (per il «Dopo:»). */
function simulate(state: State, action: LoadAction, today: string): State {
  const copy = { ...state, palletCfg: state.palletCfg ? { ...state.palletCfg } : undefined, pallets: (state.pallets ?? []).map(p => ({ ...p, r: p.r.map(([id, n]) => [id, n] as [string, number]) })) } as State;
  const done = loadRules(copy, action, today);
  if (!('error' in done)) done.apply(today);
  return copy;
}

/** «Dopo:» quando un pezzo è caricato: camion n., e a ordine finito «Ordine completo · Dopo: …». */
function afterLoad(after: State, orderId: string, code: string, today: string): string {
  const spot = truckSpotOf(after, orderId, today, code);
  const truck = spot ? PEDANE.toTruck(code, spot.n, truckWhere(spot.n, spot.across)) : CARICO.toTruckNoN(code);
  const g = guide(after, orderId, today);
  return g.done ? `${truck} · ${PEDANE.orderDoneNext}` : `${truck} · ${proposalOf(g)}`;
}

/**
 * Il passo del carico guidato dopo la lettura della pedana (from) e, se serve una parte, del foglio PEDANA NUOVA (to).
 * Pedana intera che basta = Carica; serve una parte = «Leggi un foglio PEDANA NUOVA», poi Sposta del numero proposto.
 * `sheetCode` = codice del Foglio di carico o id dell'ordine.
 */
export function planLoad(state: State, sheetCode: string, from: string, to?: string, cartons?: number, today: string = clockDay()): Step {
  const orderId = resolveOrder(state, sheetCode);
  const refuse = (bip: 2 | 3, why: string, dopo?: string): Step => ({ card: { kind: bip === 3 ? 'fermo' : 'vuota', title: why, why, code: from }, bip, dopo: dopo ?? PEDANE.readAgain, reads: [] });
  if (!orderId) return refuse(2, PEDANE.errPallet);
  const order = orderOf(state, orderId);
  if (!order) return refuse(2, PEDANE.errPallet);
  const v = checkLoad(state, orderId, from, today);
  if (v.esito !== 'ok') return refuse(v.esito === 'fermo' ? 3 : 2, v.why ?? PEDANE.notThat, v.dopo);
  const p = find(state, from)!;
  // G14: la stessa pedana già caricata letta di nuovo: 1 bip, nessuna seconda azione.
  if (p.s === 'k') return { card: { kind: 'vuota', title: CARICO.loaded(p.c), code: p.c }, bip: 1, dopo: v.dopo ?? PEDANE.readAgain, reads: [] };
  const w = wantedOf(state, order, p)!;
  if (to === undefined) {
    if (wholeLoad(state, orderId, p, w)) {
      const action: LoadAction = { type: 'pallet.load', o: orderId, code: p.c };
      const after = simulate(state, action, today);
      // D1 (terzo giro): pedana con una parte di cartoni stornati: avviso giallo come le miste di M4.
      const warn = stornoWarn(state, p) ?? partBlockedWarn(state, p.r);
      const card: Card = { kind: 'pedana', title: PEDANE.load, code: p.c, n: total(p), ...(p.l ? { place: p.l } : {}), ...(warn ? { warn } : {}) };
      // G16 / caso 31: la pedana giusta ha meno cartoni di quelli che servono (solo pedane di un lotto).
      const short = p.r.filter(([, k]) => k > 0).length === 1 && w.have < w.need ? CARICO.otherFrom(w.need - w.have) : undefined;
      return { card, action: asAction(action), bip: warn ? 2 : 1, dopo: afterLoad(after, orderId, p.c, today), ...(short ? { ask: short } : {}), reads: [] };
    }
    const n = Math.min(w.need, w.have);
    // M4 (secondo giro): anche quando si prende una parte, la pedana di un lotto bloccato in parte dà l'avviso giallo, 2 bip.
    const partWarn = stornoWarn(state, p) ?? partBlockedWarn(state, p.r);
    return { card: { kind: 'pedana', title: String(n), code: p.c, n, ...(p.l ? { place: p.l } : {}), ...(partWarn ? { warn: partWarn } : {}) }, bip: partWarn ? 2 : 1, dopo: CARICO.readNew, ask: CARICO.readNew, reads: [] };
  }
  const dst = find(state, to);
  if (!dst || !(dst.s === 'b' || (dst.s === 'k' && dst.o === orderId))) return refuse(2, CARICO.onlyNew, CARICO.readNew);
  const n = cartons ?? Math.min(w.need, w.have);
  const action: LoadAction = { type: 'pallet.load', o: orderId, code: p.c, to: dst.c, n, lot: w.lot };
  const check = loadRules(state, action, today);
  if ('error' in check) return refuse(2, check.error, CARICO.readNew);
  const after = simulate(state, action, today);
  const g = guide(after, orderId, today);
  const left = total(p) - n;
  // Correzione 1, D2 (caso 6): sulla pedana da cui hai tolto si scrive il numero nuovo, prima del passo dopo.
  const write = left > 0 ? `${PEDANE.writeOn(left, p.c)} · ` : '';
  const dopo = write + (g.done ? afterLoad(after, orderId, dst.c, today) : `${proposalOf(g)} · ${PEDANE.readAgainNew(dst.c)}`);
  // M4 (secondo giro): il passo PEDANA NUOVA di un lotto bloccato in parte ha lo stesso avviso giallo, 2 bip.
  const newWarn = partBlockedWarn(state, [[w.lot, n]]);
  return { card: { kind: 'pedana', title: String(n), code: dst.c, n, ...(newWarn ? { warn: newWarn } : {}) }, action: asAction(action), bip: newWarn ? 2 : 1, dopo, ask: PEDANE.ok, reads: [] };
}

type Rules = { error: string } | { detail: string; apply: (day: string) => void };

/** Le regole del carico, uguali sull'iPad (planLoad) e nel server (applyLoad). Quando sbagliano non cambiano niente. */
function loadRules(state: State, a: LoadAction, today: string): Rules {
  if (state.palletCfg?.on !== true) return { error: PEDANE.errOff };
  if (typeof a.o !== 'string' || typeof a.code !== 'string' || !PALLET_CODE.test(a.code)) return { error: PEDANE.errCode };
  const order = orderOf(state, a.o);
  const p = find(state, a.code);
  if (!order || !p) return { error: PEDANE.errPallet };
  if (a.missing === true) {
    if (p.s !== 'c') return { error: PEDANE.errPallet };
    return { detail: CARICO.notFoundDetail(p.c, orderText(state, a.o)), apply: () => { p.why = SEARCH_WHY; } };
  }
  // Il server rifà checkLoad: un iPad rimasto indietro non carica un lotto bloccato (G19).
  const v = checkLoad(state, a.o, a.code, today);
  if (v.esito !== 'ok') return { error: v.esito === 'fermo' ? `${PEDANE.stop}: ${v.why}. ${v.dopo ?? ''}`.trim() : (v.why ?? PEDANE.notThat) };
  if (p.s === 'k') return { error: CARICO.loaded(p.c) };
  const w = wantedOf(state, order, p);
  if (!w) return { error: PEDANE.orderDone };
  if (a.to === undefined) {
    if (!wholeLoad(state, a.o, p, w)) return { error: CARICO.readNew };
    return { detail: CARICO.loadDetail(p.c, orderText(state, a.o), w.have), apply: day => { p.s = 'k'; p.o = a.o; p.d = day; if (p.why === SEARCH_WHY) delete p.why; } };
  }
  if (typeof a.to !== 'string' || !PALLET_CODE.test(a.to) || a.to === a.code) return { error: PEDANE.errCode };
  const dst = find(state, a.to);
  if (!dst || !(dst.s === 'b' || (dst.s === 'k' && dst.o === a.o))) return { error: CARICO.onlyNew };
  if (a.lot !== undefined && a.lot !== w.lot) return { error: PEDANE.otherLot };
  if (typeof a.n !== 'number' || !Number.isSafeInteger(a.n) || a.n <= 0) return { error: CARICO.zero };
  const max = Math.min(w.need, w.have);
  if (a.n > max) return { error: CARICO.tooMany(max) };
  const n = a.n; const lot = w.lot;
  return {
    detail: CARICO.moveDetail(n, p.c, dst.c, orderText(state, a.o), lotName(state, lot)) + (n === total(p) ? `. ${CARICO.closedDetail(p.c, dst.c)}` : ''),
    apply: day => {
      const row = p.r.find(([id]) => id === lot)!; row[1] -= n;
      p.r = p.r.filter(([, k]) => k > 0); p.d = day;
      if (!p.r.length) { p.s = 'z'; p.why = dst.c; delete p.l; delete p.ok; }
      else if (p.why === SEARCH_WHY) delete p.why;
      // Correzione 2 del sesto giro (prova W-32): come lo Sposta, i cartoni portano con sé i registri dei ritorni e delle scelte.
      copyBack(state, p.c, dst.c, day);
      const drow = dst.r.find(([id]) => id === lot); if (drow) drow[1] += n; else dst.r.push([lot, n]);
      if (dst.s === 'b' && state.palletCfg && state.palletCfg.blank > 0) state.palletCfg.blank -= 1;
      dst.s = 'k'; dst.o = a.o; dst.d = day; delete dst.why;
      // Il numero lo conferma il tocco OK (pallet.confirm, P5): caso 4 = 5 letture + 2 tocchi.
      dst.ok = false;
    },
  };
}

/** Il carico nel server (case pallet.load del blocco // PEDANE). Cambia solo le pedane; mai Lot.quantity, mai documenti. */
export function applyLoad(state: State, action: LoadAction, now: string): { detail: string; read?: PalletRead } | { error: string } {
  let read: PalletRead | undefined;
  if (action.read !== undefined) { const r = normalizeRead(action.read); if (typeof r === 'string') return { error: PEDANE.errRead }; read = r; }
  const day = todayRome(now);
  const done = loadRules(state, action, day);
  if ('error' in done) return done;
  done.apply(day);
  if (read) touchRead(state, read);
  return { detail: done.detail, ...(read ? { read } : {}) };
}

/** «Non la trovo» sulla pedana proposta: va «da cercare» e la scheda propone la successiva (G10); nessuna = FERMO. */
export function notFoundStep(state: State, orderId: string, code: string, today: string): Step {
  const action: LoadAction = { type: 'pallet.load', o: orderId, code, missing: true };
  const g = guide(state, orderId, today, [code]);
  const next = g.rows.find(r => r.pallet && r.place);
  if (next?.pallet && next.place) {
    const title = PEDANE.goTo(next.place, next.pallet);
    return { card: { kind: 'vai', title, code: next.pallet, place: next.place, n: next.cartons }, action: asAction(action), bip: 1, dopo: title, reads: [], order: orderId };
  }
  return { card: { kind: 'fermo', title: PEDANE.noneInCell, why: PEDANE.noneInCell }, action: asAction(action), bip: 3, dopo: PEDANE.noneInCell, reads: [], order: orderId };
}

/** Pronto annullato (anche «Annulla pronto e blocca»): le pedane in uscita tornano in cella così come sono (caso 24). */
export function palletsBackToCell(state: State, orderId: string, day: string): number {
  let n = 0;
  for (const p of state.pallets ?? []) if (p.s === 'k' && p.o === orderId) {
    // Sesto giro 89f: la pedana «da confermare» (q), con uscite incerte (eu) o semplice di un ordine partito poteva essere sul camion (W-8, W-28).
    markReturn(state, p, orderId, day);
    p.s = p.l ? 'c' : 'n'; delete p.o; delete p.q; delete p.eu; p.d = day; n++;
  }
  // A1, terzo giro: l'ordine non ha più pedane in uscita, le sue uscite «da confermare» si tolgono («riconta»).
  tidyOpen(state, orderId);
  return n;
}

export { PAPER_GONE };

/** Le uscite con pedane «da confermare» (A1, secondo giro): cartoni partiti non ancora attribuiti a una pedana. */
function setOpen(state: State, o: string, e: number, rows: Map<string, number>) {
  const cfg = state.palletCfg;
  if (!cfg) return;
  const list = (cfg.open ?? []).filter(x => !(x.o === o && x.e === e));
  const r = [...rows].filter(([, n]) => n > 0).map(([id, n]) => [id, n] as [string, number]);
  if (r.length) list.push({ o, e, r });
  if (list.length) cfg.open = list; else delete cfg.open;
}
const openRows = (state: State, o: string, e: number) => new Map((state.palletCfg?.open ?? []).find(x => x.o === o && x.e === e)?.r ?? []);
/** Cartoni per lotto partiti e non ancora attribuiti a una pedana, di un ordine (o di tutti). */
export function openByLot(state: Pick<State, 'palletCfg'>, orderId?: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const x of state.palletCfg?.open ?? []) if (orderId === undefined || x.o === orderId) for (const [id, n] of x.r) out.set(id, (out.get(id) ?? 0) + n);
  return out;
}
/**
 * Le voci «da confermare» di un ordine si tolgono solo quando l'ordine non ha più pedane in uscita (A1, terzo giro): mai
 * più una voce tolta perché la sua uscita non ha candidate con quel numero. Pedane da sistemare dice «riconta» se il conto
 * non torna.
 */
function tidyOpen(state: State, orderId?: string) {
  const cfg = state.palletCfg;
  if (!cfg?.open) return;
  const keep = cfg.open.filter(x => (orderId !== undefined && x.o !== orderId) || (state.pallets ?? []).some(p => p.s === 'k' && p.o === x.o));
  if (keep.length) cfg.open = keep; else delete cfg.open;
}

/**
 * Revisione 89d, gruppo u1 (R1): registro delle scelte per codice dell'ordine (palletCfg.tw). Una voce per ordine, unita
 * alle precedenti; le voci più vecchie di PALLET_KEEP_DAYS si tolgono quando se ne scrive una. «Annulla pronto»,
 * «Annulla ordine» e «Scarica» tolgono o ed eu alle pedane ma non il registro: palletsNotLeft lo legge per le candidate.
 */
function noteChoice(state: State, orderId: string, day: string, e: number[], c: string[]) {
  const cfg = state.palletCfg;
  const ee = e.filter(x => Number.isSafeInteger(x) && x >= 1);
  if (!cfg || !ee.length || !c.length) return;
  const limit = new Date(Date.parse(day + 'T00:00:00Z') - PALLET_KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const list = (cfg.tw ?? []).filter(x => x.d >= limit);
  const old = list.find(x => x.o === orderId);
  const uni = <T,>(a: T[]) => [...new Set(a)].sort();
  cfg.tw = [...list.filter(x => x !== old), { o: orderId, d: day, e: uni([...(old?.e ?? []), ...ee]).sort((a, b) => a - b), c: uni([...(old?.c ?? []), ...c]) }];
}
/**
 * Sesto giro 89f (rilievo A1 del reparto, 18/12/2026; architetto revisione-89f, «registro dei ritorni»): una pedana
 * dell'ordine che torna in cella da partita (x) o da «da confermare» (k con q o eu) con «È qui», «Scarica» o «Annulla
 * pronto» poteva essere sul camion con le uscite e. Il registro palletCfg.rb la tiene fra le candidate di un «Non parte
 * più» successivo (stornoNet): nel dubbio FERMO. Voci unite per ordine, giorno, uscite e w; le più vecchie di
 * PALLET_KEEP_DAYS si tolgono quando se ne scrive una. Il segno non sta sulla pedana: Annulla e coda non lo toccano.
 * Prove: tests/rev89f-w1-ritorno.test.ts (W-1…W-25) e tests/rev89f-w1-proprieta.test.ts.
 */
export function markBack(state: State, code: string, orderId: string, e: number[], day: string, w = false) {
  const cfg = state.palletCfg;
  if (cfg?.on !== true) return;
  const ee = [...new Set(e.filter(x => Number.isSafeInteger(x) && x >= 1))].sort((a, b) => a - b);
  const limit = new Date(Date.parse(day + 'T00:00:00Z') - PALLET_KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const list = (cfg.rb ?? []).filter(x => x.d >= limit);
  const same = list.find(x => x.o === orderId && x.d === day && !!x.w === w && x.e.join() === ee.join());
  if (same) { if (!same.c.includes(code)) same.c = [...same.c, code].sort(); }
  else list.push({ o: orderId, d: day, e: ee, c: [code], ...(w ? { w: true as const } : {}) });
  cfg.rb = list;
}
/**
 * Sesto giro 89f: una pedana k dell'ordine torna in cella con «Scarica» o «Annulla pronto/ordine». Con q o eu: le uscite
 * dove poteva essere (W-7, W-8, W-10). Correzione del collaudo 89f (piano B «k semplice» dell'architetto; 96025/1,
 * 828282/201): anche la k semplice si segna, con tutte le uscite dell'ordine, perché finché era k era fra le candidate di
 * ogni «Non parte più» dell'ordine (prove W-26…W-28). Ordine mai partito: niente segno (W-9).
 */
export function markReturn(state: State, p: { c: string; q?: number; eu?: number[] }, orderId: string, day: string) {
  const e = [...(p.q !== undefined ? [p.q] : []), ...(p.eu ?? [])];
  if (!e.length) { const order = state.orders.find(o => o.id === orderId); if (order) e.push(...orderShipments(order).map(d => d.n)); }
  if (e.length) markBack(state, p.c, orderId, e, day);
}
/**
 * Sesto giro 89f: «Sposta» da una pedana del registro dei ritorni: la destinazione entra nelle stesse voci (prove W-2, W-3).
 * Correzione del collaudo 89f: anche da una pedana del registro delle scelte (tw): la destinazione entra nel registro dei
 * ritorni con le uscite della voce, perché il magazziniere non distingue i cartoni dello stesso lotto (prove W-26, W-28).
 */
export function copyBack(state: State, from: string, to: string, day: string) {
  for (const x of state.palletCfg?.rb ?? []) if (x.c.includes(from) && !x.c.includes(to)) x.c = [...x.c, to].sort();
  for (const x of state.palletCfg?.tw ?? []) if (x.c.includes(from) && !x.c.includes(to)) markBack(state, to, x.o, x.e, day);
}
/**
 * Sesto giro 89f: «Non è così» in più con il lotto L: i cartoni aggiunti a mano possono essere quelli di una pedana tornata
 * e spostati senza lettura. La pedana entra nelle voci il cui ordine ha L nei documenti delle uscite e (prova W-4).
 */
export function joinBack(state: State, code: string, lotId: string) {
  for (const x of state.palletCfg?.rb ?? []) {
    if (x.c.includes(code)) continue;
    const order = state.orders.find(o => o.id === x.o);
    const docs = order ? orderShipments(order).filter(d => !x.e.length || x.e.includes(d.n)) : [];
    if (docs.some(d => d.quantities.some(q => q.lotId === lotId && q.quantity > 0))) x.c = [...x.c, code].sort();
  }
}
/**
 * Correzione finale 89d (avversario finale, difetto 2; oracolo del collaudo, seme 50021 sequenza 104 e seme 50018
 * sequenza 271; prove U27 e U27b in tests/rev89d-fin-casi.test.ts): la divisione esatta sceglie quali pedane caricate
 * partono, ma un taglio non registrato sul camion può scambiarle con una rimasta caricata. Se dopo la scelta resta almeno
 * una pedana caricata dell'ordine, tutte le pedane in uscita di prima vanno nel registro delle uscite usate: «Non parte
 * più» le mette fra le candidate anche dopo «Scarica» o «Annulla pronto». Nel dubbio FERMO.
 */
function noteLeftBehind(state: State, orderId: string, day: string, K: CellPallet[], exits: number[], need: Map<string, number>, orig: Map<string, [string, number][]>) {
  // Solo le rimaste con un lotto dell'uscita: una pedana senza quei lotti non può aver preso il posto di una partita.
  const left = K.filter(p => p.s === 'k' && (orig.get(p.c) ?? p.r).some(([id, k]) => k > 0 && (need.get(id) ?? 0) > 0));
  const gone = K.filter(p => p.s === 'x');
  if (left.length && gone.length) noteChoice(state, orderId, day, exits, [...gone, ...left].map(p => p.c));
}
/** R1 (a): una classe di pedane uguali con almeno 2 destini diversi (uscite diverse, o partita e rimasta caricata). */
function noteSplitChoices(state: State, orderId: string, day: string, groups: CellPallet[][], exits: number[]) {
  for (const g of groups) {
    if (new Set(g.map(p => p.s === 'x' ? `x${p.e}` : p.s)).size < 2) continue;
    noteChoice(state, orderId, day, g.filter(p => p.s === 'x' && p.e !== undefined).map(p => p.e!), g.map(p => p.c));
    // Collaudo del merge 89d (P2, seme 89031 seq 248): la scelta di una classe uguale cambia anche le somme delle altre uscite
    // (la pedana uguale rimasta in cella può essere partita con un'altra uscita). Nel dubbio tutte le uscite e tutte le pedane in gioco.
    noteChoice(state, orderId, day, exits, groups.flat().map(p => p.c));
  }
}

const MAX_COMBO = 12;
/** Tetto fisso della ricerca della divisione esatta (A1, terzo giro): oltre, dubbio. Uguale per ogni caso. */
export const SETTLE_MAX_STEPS = 10_000;
const add = (m: Map<string, number>, id: string, k: number) => m.set(id, (m.get(id) ?? 0) + k);
const rowsOf = (p: CellPallet) => p.r.filter(([, k]) => k > 0);
const fitsIn = (rows: [string, number][], need: Map<string, number>) => rows.every(([id, k]) => k <= (need.get(id) ?? 0));
type Exit = { e: number; need: Map<string, number> };
type Split = { sets: number; divisions: number; first?: number[][]; over: boolean; steps: number; all?: boolean };
/**
 * Divisione esatta delle pedane (in classi di pedane uguali) fra le uscite: x[j][c] pedane della classe c all'uscita j,
 * con Σ_j a_j(l) = T(l) e a_j(l) ≤ need_j(l). Ricerca in profondità (uscite in ordine, classi in ordine di codice, prima il
 * numero più alto), con tetto fisso di passi e due tagli che tolgono solo rami senza soluzioni (quindi le divisioni si
 * trovano nello stesso ordine di prima, con meno passi):
 * - «quello che resta non basta più»: le pedane rimaste non arrivano a T(l) nelle uscite rimaste;
 * - «spazio vuoto»: i cartoni che le uscite chiuse e l'uscita in corso lasceranno vuoti superano N(l) − T(l)
 *   (con documenti esatti ogni uscita va riempita tutta: è il taglio che chiude il collaudo, seme 122 e 124).
 * Conti su vettori di numeri, non su mappe: un passo costa poco e il tetto vale meno di 10 ms (prova A1-51).
 * Si ferma a 2 insiemi di partenza diversi.
 */
function findSplit(classes: { rows: [string, number][]; n: number }[], exits: Exit[], T: Map<string, number>): Split {
  const J = exits.length, C = classes.length;
  const lots = [...T.keys()]; const L = lots.length;
  const amt = classes.map(c => lots.map(id => c.rows.find(([y]) => y === id)?.[1] ?? 0));
  const cap = exits.map(x => lots.map(id => x.need.get(id) ?? 0));
  const tot = lots.map(id => T.get(id) ?? 0);
  const slack = lots.map((id, l) => exits.reduce((t, x) => t + (x.need.get(id) ?? 0), 0) - tot[l]);
  const rem = classes.map(c => c.n);
  const got = lots.map(() => 0);
  const x = exits.map(() => classes.map(() => 0));
  const out: Split = { sets: 0, divisions: 0, over: false, steps: 0 };
  let firstSet: string | undefined;
  const allLeave = lots.every((_, l) => tot[l] === classes.reduce((t, c, k) => t + c.n * amt[k][l], 0));
  // all[l]: cartoni delle pedane non ancora date a un'uscita; from[j][c][l]: gli stessi, solo delle classi da c in poi
  // (le classi prima di c, all'uscita j, sono già decise). Si aggiornano a ogni scelta: un passo costa O(lotti × uscite).
  const all = lots.map((_, l) => classes.reduce((t, c, k) => t + c.n * amt[k][l], 0));
  const from = exits.map(() => Array.from({ length: C + 1 }, () => lots.map(() => 0)));
  const dead = (j: number, c: number) => {
    const f = from[j][c];
    for (let l = 0; l < L; l++) {
      let room = 0, empty = 0;
      for (let k = 0; k < J; k++) { if (k >= j) room += cap[k][l]; else empty += cap[k][l]; }
      if (got[l] + Math.min(j === J - 1 ? f[l] : all[l], room) < tot[l]) return true;
      if (empty + Math.max(0, cap[j][l] - f[l]) > slack[l]) return true;
    }
    return false;
  };
  const walk = (j: number, c: number): boolean => {
    if (++out.steps > SETTLE_MAX_STEPS) { out.over = true; if (allLeave && out.first) out.divisions = 2; return true; }
    if (j === J) {
      for (let l = 0; l < L; l++) if (got[l] !== tot[l]) return false;
      out.divisions++;
      const key = classes.map((_, k) => x.reduce((t, row) => t + row[k], 0)).join();
      if (firstSet === undefined) { firstSet = key; out.sets = 1; out.first = x.map(row => [...row]); }
      else if (key !== firstSet) { out.sets = 2; return true; }
      // Tutte le pedane partono (T = cartoni delle pedane): l'insieme di partenza è uno solo; basta sapere se le uscite
      // potevano scambiarsi (seconda divisione).
      return allLeave && out.divisions >= 2;
    }
    if (c === C) { if (j + 1 < J) for (let l = 0; l < L; l++) from[j + 1][0][l] = all[l]; return walk(j + 1, 0); }
    if (dead(j, c)) return false;
    const a = amt[c], cj = cap[j];
    let max = rem[c];
    for (let l = 0; l < L; l++) if (a[l] > 0) max = Math.min(max, Math.floor(cj[l] / a[l]));
    for (let m = max; m >= 0; m--) {
      for (let l = 0; l < L; l++) { from[j][c + 1][l] = from[j][c][l] - rem[c] * a[l]; cj[l] -= m * a[l]; got[l] += m * a[l]; all[l] -= m * a[l]; }
      rem[c] -= m; x[j][c] = m;
      const stop = walk(j, c + 1);
      rem[c] += m;
      for (let l = 0; l < L; l++) { cj[l] += m * a[l]; got[l] -= m * a[l]; all[l] += m * a[l]; }
      x[j][c] = 0;
      if (stop) return true;
    }
    return false;
  };
  if (J) for (let l = 0; l < L; l++) from[0][0][l] = all[l];
  walk(0, 0);
  out.all = allLeave;
  return out;
}

/**
 * La regola unica delle uscite (revisione PR #89, terzo giro, gruppo-t1.md «A1 · regola nuova»): partenza, recupero in
 * cella, «Scarica» e «Non parte più». J = uscite aperte dell'ordine (palletCfg.open) più l'uscita nuova `add`; K = tutte
 * le pedane in uscita dell'ordine, con o senza q. T(l) = min(cartoni delle uscite, cartoni delle pedane).
 * - Una sola divisione esatta, o più divisioni con le stesse pedane partite: partono (codici più bassi per classe, la
 *   prima uscita prende i codici più bassi; se le uscite potevano scambiarsi, nota «partite insieme»). Il resto a carta,
 *   ma solo per l'uscita nuova: per le uscite di prima nota «riconta il lotto in cella» (revisione 89e, P2).
 * - Insiemi di partenza diversi, nessuna divisione o tetto superato: dubbio, nessuna pedana parte; q = prima uscita in cui
 *   la pedana da sola sta; i cartoni restano in open, meno la parte che le pedane non hanno (a carta). Con una sola uscita
 *   e un taglio senza scelta (una sola combinazione massima, ogni lotto che manca su una sola pedana) vale la regola di prima.
 * I cartoni di open non si cancellano mai qui: si tolgono quando le pedane partono o non ci sono più pedane in uscita.
 * Cambia solo le pedane, mai Lot.quantity. Restituisce i passi della ricerca. Prove: tests/rev89c-t1-casi.test.ts.
 */
export function settleOrder(state: State, orderId: string, day: string, notes: string[], added?: { e: number; r: Map<string, number> }, skip?: CellPallet, prev?: Map<string, number>, twins?: Set<string>, own?: CellPallet): number {
  const cfg = state.palletCfg;
  const exits: Exit[] = (cfg?.open ?? []).filter(x => x.o === orderId && x.e !== added?.e).map(x => ({ e: x.e, need: new Map(x.r) }));
  if (added) exits.push({ e: added.e, need: new Map(added.r) });
  exits.sort((a, b) => a.e - b.e);
  const K0 = (state.pallets ?? []).filter(p => p.s === 'k' && p.o === orderId).sort((a, b) => a.c.localeCompare(b.c));
  // Correzione 4 89f (difetto ALTO N1 del reparto): quando si rifanno uscite già partite («È qui», «Scarica», «Non parte più»;
  // mai all'uscita nuova, che passa prima da exitFermo) una pedana caricata dopo non può essere su quei camion. Fuori dalla
  // divisione, quindi mai partita «al posto» di un'altra: le pedane caricate senza q (né eu, st, prev, twins) che sono in FERMO
  // per la rete del lotto di un ALTRO ordine (la merce tornata da quel camion può essere su di loro: mai segnarla partita) o
  // caricate dopo l'ora di tutte le uscite da rifare (t della pedana, ora del server). La rete dello stesso ordine non conta:
  // le sue pedane caricate restano candidate come prima (A1-3b-11). Prove N1a, N1b, W-42…W-44.
  const shipped = state.orders.find(o => o.id === orderId);
  const depOf = (e: number) => (shipped ? orderShipments(shipped).filter(d => d.n === e).map(d => d.at).sort()[0] : undefined);
  // Correzione 5 89f (ricontrollo 4, R10b): la pedana in FERMO per la rete di un altro ordine resta fuori anche con q (la
  // tabella delle porte, «È qui / Scarica / Non parte più»): con q prima sceglieva la stornata solo per il codice più basso.
  // Quando le uscite dell'ordine si chiudono (dropOpen) il suo q, che non vale più, si toglie. Prove R10b (W-50), R4 (W-51).
  const after = (p: CellPallet) => added === undefined && !p.eu?.length && p.st === undefined && !prev?.has(p.c) && !twins?.has(p.c)
    && (!!reteOf(state, p, orderId) || (p.q === undefined && !!p.t && exits.every(x => { const t = depOf(x.e); return !!t && p.t! > t; })));
  const K = K0.filter(p => !after(p));
  const out = K0.filter(p => !K.includes(p));
  const dropOpen = () => { for (const p of out) delete p.q; if (cfg?.open) { const list = cfg.open.filter(x => x.o !== orderId); if (list.length) cfg.open = list; else delete cfg.open; } };
  if (!exits.length) { for (const p of K0) delete p.q; return 0; }
  const orig = new Map((state.pallets ?? []).map(p => [p.c, p.r.map(([id, k]) => [id, k] as [string, number])]));
  // Una pedana che parte non porta più il segno st (ricontrollo 89c, difetto 1: candidate tornate «da confermare»).
  const go = (p: CellPallet, e: number) => { p.s = 'x'; p.d = day; delete p.ok; delete p.q; delete p.eu; delete p.st; delete p.sc; p.e = e; };
  const what = (e: number) => `l’uscita ${e}`;
  if (!K.length) {
    // Nessuna pedana in uscita: i cartoni delle uscite «da confermare» non hanno più pedane (avviso «riconta»).
    if (exits.some(x => x !== exits.find(y => y.e === added?.e))) notes.push(PEDANE.openNoPallet(exits.filter(x => x.e !== added?.e).map(x => x.e)));
    for (const x of exits) paperRule(state, orderId, x.e === added?.e ? new Map(x.need) : new Map(), orig, p => go(p, x.e), skip);
    dropOpen();
    return 0;
  }
  const N = new Map<string, number>(); const Kc = new Map<string, number>();
  for (const x of exits) for (const [id, k] of x.need) add(N, id, k);
  for (const p of K) for (const [id, k] of rowsOf(p)) add(Kc, id, k);
  const T = new Map<string, number>();
  for (const id of new Set([...N.keys(), ...Kc.keys()])) T.set(id, Math.min(N.get(id) ?? 0, Kc.get(id) ?? 0));
  // Classi di pedane uguali (stesse righe), in ordine di codice.
  const byKey = new Map<string, CellPallet[]>();
  for (const p of K) { const key = JSON.stringify(rowsOf(p).map(([id, k]) => `${id}:${k}`).sort()); byKey.set(key, [...(byKey.get(key) ?? []), p]); }
  const groups = [...byKey.values()];
  const split = findSplit(groups.map(g => ({ rows: rowsOf(g[0]), n: g.length })), exits, T);
  // Correzione 2 della chiusura 89c: pedane uguali tornate incerte da «Non parte più» (twins), di cui solo una parte riparte:
  // quali siano ripartite non si sa (una può essere sul camion, l'altra in cella). Nessuna scelta per codice: dubbio.
  const twinChoice = !!twins?.size && !!split.first && groups.some((g, c) => {
    const n = split.first!.reduce((t, row) => t + row[c], 0);
    return n > 0 && n < g.length && g.some(p => twins.has(p.c));
  });
  const pend = new Map(K.filter(p => p.eu?.length).map(p => [p.c, p.eu!] as [string, number[]]));
  if (split.sets === 1 && split.first && (!split.over || split.all) && !twinChoice) {
    const got = exits.map(() => new Map<string, number>());
    groups.forEach((g, c) => {
      // prev (ricontrollo 89c, difetto 1): fra pedane uguali, ogni uscita riprende prima quelle che aveva già.
      const left = [...g];
      const take = (e: number) => { const i = prev ? Math.max(0, left.findIndex(p => prev.get(p.c) === e)) : 0; return left.splice(i, 1)[0]; };
      split.first!.forEach((row, j) => { for (let i = 0; i < row[c]; i++) { const p = take(exits[j].e); for (const [id, k] of rowsOf(p)) add(got[j], id, k); go(p, exits[j].e); } });
    });
    const used = exits.filter((_, j) => split.first![j].some(v => v > 0)).map(x => x.e);
    if (split.divisions > 1 && used.length > 1) {
      notes.push(PEDANE.exitsTogether(used));
      // Ricontrollo 89c, difetto 1: l'uscita di queste pedane non è sicura (eu), «Non parte più» non sceglie a caso.
      for (const p of K) if (p.s === 'x' && p.e !== undefined && used.includes(p.e)) p.eu = [...used];
    }
    const noPal: number[] = [];
    exits.forEach((x, j) => {
      const left = new Map([...x.need].map(([id, k]) => [id, k - (got[j].get(id) ?? 0)] as [string, number]));
      // Revisione 89e, pezzo P2 (seme 91039 sequenza 98): la regola a carta vale solo per l'uscita nuova. Per le uscite di
      // prima (Scarica, «È qui», «Non parte più») nessun cartone si toglie dalle pedane in cella di altri ordini: avviso
      // «riconta», come quando non resta nessuna pedana in uscita. Prove: tests/rev89e-p2-scarica.test.ts (P2-1…P2-4).
      // Correzione 89e (collaudo, difetto 2, prova A1-10): per le uscite di prima la carta tocca solo la pedana dello stesso
      // ordine appena tornata in cella da «da confermare» (own): era sul carico, i cartoni mancanti sono partiti da lei.
      if (x.e === added?.e) paperRule(state, orderId, left, orig, p => go(p, x.e), skip);
      else { if (own) paperRule(state, orderId, left, orig, p => go(p, x.e), skip, own); if ([...left.values()].some(k => k > 0)) noPal.push(x.e); }
    });
    if (noPal.length) notes.push(PEDANE.openNoPallet(noPal));
    for (const p of K) if (p.s === 'k') { delete p.q; notes.push(PEDANE.notLeftWith(p.c, what(exits.at(-1)!.e))); }
    markTwins(state, orderId, groups, pend);
    noteSplitChoices(state, orderId, day, groups, exits.map(x => x.e));
    noteLeftBehind(state, orderId, day, K, used, N, orig);
    dropOpen();
    return split.steps;
  }
  // Taglio senza scelta (come prima): una sola uscita, nessuna uscita «da confermare» di prima.
  if (split.sets === 0 && !split.over && exits.length === 1 && (!cfg?.open?.some(x => x.o === orderId) || added === undefined) && K.length <= MAX_COMBO) {
    const only = cutWithoutChoice(K, T);
    if (only) {
      const e = exits[0].e; const left = new Map(exits[0].need);
      for (const p of only) { for (const [id, k] of rowsOf(p)) add(left, id, -k); go(p, e); }
      const stayed = K.filter(p => p.s === 'k'); const cut = new Set<string>();
      for (const [lotId, s] of left) {
        let rest = s;
        for (const p of stayed) {
          if (rest <= 0) break;
          const row = p.r.find(([id]) => id === lotId);
          if (!row || row[1] <= 0) continue;
          const k = Math.min(row[1], rest);
          row[1] -= k; rest -= k; p.r = p.r.filter(([, v]) => v > 0); p.d = day;
          notes.push(PEDANE.leftFrom(k, p.c)); cut.add(p.c);
          if (!p.r.length) { p.r = orig.get(p.c) ?? []; go(p, e); }
        }
        left.set(lotId, rest);
      }
      // Correzione u1 (collaudo 89d, prova U25): la pedana tagliata può essere partita tutta con e. Va nel registro
      // dell'uscita, così «Non parte più» la trova anche dopo «Scarica» o «Annulla ordine».
      if (cut.size) noteChoice(state, orderId, day, [e], [...cut]);
      // Revisione 89e, pezzo P2: come sopra, la carta solo per l'uscita nuova (prova P2-10).
      if (e === added?.e) paperRule(state, orderId, left, orig, p => go(p, e), skip);
      else { if (own) paperRule(state, orderId, left, orig, p => go(p, e), skip, own); if ([...left.values()].some(k => k > 0)) notes.push(PEDANE.openNoPallet([e])); }
      for (const p of stayed) if (p.s === 'k') { delete p.q; notes.push(PEDANE.notLeftWith(p.c, what(e))); }
      markTwins(state, orderId, groups, pend);
      noteSplitChoices(state, orderId, day, groups, exits.map(x => x.e));
      noteLeftBehind(state, orderId, day, K, [e], N, orig);
      dropOpen();
      return split.steps;
    }
  }
  // Dubbio: nessuna pedana parte. La parte che le pedane non hanno (N − K) va a carta, dall'uscita più recente indietro.
  const paper = exits.map(() => new Map<string, number>());
  for (const [id, n] of N) {
    let extra = Math.max(0, n - (Kc.get(id) ?? 0));
    for (let j = exits.length - 1; j >= 0 && extra > 0; j--) { const k = Math.min(extra, exits[j].need.get(id) ?? 0); if (k > 0) { paper[j].set(id, k); extra -= k; } }
  }
  const list = (cfg?.open ?? []).filter(x => x.o !== orderId);
  exits.forEach((x, j) => {
    const r = [...x.need].map(([id, k]) => [id, k - (paper[j].get(id) ?? 0)] as [string, number]).filter(([, k]) => k > 0);
    if (r.length) list.push({ o: orderId, e: x.e, r });
  });
  if (cfg) { if (list.length) cfg.open = list; else delete cfg.open; }
  // Sesto giro 89f (rilievo M1 del reparto, seme 828282 seq 49): come sopra, la carta del dubbio solo per l'uscita nuova;
  // per le uscite di prima solo dalla pedana dello stesso ordine appena tornata (own), se no «riconta». Prova W-19.
  const noPaper: number[] = [];
  exits.forEach((x, j) => {
    if (x.e === added?.e) paperRule(state, orderId, paper[j], orig, p => go(p, x.e), skip);
    else { if (own) paperRule(state, orderId, paper[j], orig, p => go(p, x.e), skip, own); if ([...paper[j].values()].some(k => k > 0)) noPaper.push(x.e); }
  });
  if (noPaper.length) notes.push(PEDANE.openNoPallet(noPaper));
  // R1 (b): dubbio con pedane in uscita: tutte possono essere su ognuna delle uscite.
  noteChoice(state, orderId, day, exits.map(x => x.e), K.map(p => p.c));
  for (const p of K) {
    const q = exits.find(x => fitsIn(rowsOf(p), x.need))?.e;
    if (q !== undefined) p.q = q;
    else if (p.q !== undefined) { delete p.q; notes.push(PEDANE.notLeftWith(p.c, what(exits.at(-1)!.e))); }
  }
  return split.steps;
}

/**
 * Correzione 2 della chiusura 89c (seme 70017 sequenza 4 di oracolo-seq): fra pedane uguali la divisione sceglie per codice
 * quali partono. Quelle rimaste caricate ricordano le uscite delle uguali partite (eu su k). Se una di loro parte con
 * un'altra uscita, le uscite di tutte e due sono incerte: eu su tutte e due, così «Non parte più» non sceglie a caso.
 * `pend` = eu delle pedane caricate prima della divisione. Prove A1-3b-10…13.
 */
function markTwins(state: State, orderId: string, groups: CellPallet[][], pend: Map<string, number[]>) {
  const keyOf = (p: CellPallet) => JSON.stringify(rowsOf(p).map(([id, k]) => `${id}:${k}`).sort());
  const uni = (...l: (number[] | undefined)[]) => [...new Set(l.flatMap(x => x ?? []))].sort((a, b) => a - b);
  for (const g of groups) {
    for (const p of g) {
      const was = pend.get(p.c);
      if (p.s !== 'x' || p.e === undefined || !was) continue;
      const tw = (state.pallets ?? []).filter(x => x !== p && x.s === 'x' && x.o === orderId && x.e !== undefined && was.includes(x.e) && keyOf(x) === keyOf(p));
      const u = uni(was, [p.e], p.eu, ...tw.map(x => [x.e!, ...(x.eu ?? [])]));
      if (tw.length && u.length > 1) for (const x of [p, ...tw]) x.eu = u;
    }
    const left = g.filter(p => p.s === 'k');
    const gone = g.filter(p => p.s === 'x' && p.e !== undefined);
    if (left.length && gone.length) for (const p of left) p.eu = uni(p.eu, ...gone.map(x => [x.e!, ...(x.eu ?? [])]));
  }
}

/** Taglio senza scelta: una sola combinazione massima di pedane che sta nei cartoni, e ogni lotto che manca su una sola pedana rimasta. */
function cutWithoutChoice(K: CellPallet[], T: Map<string, number>): CellPallet[] | undefined {
  const fits: number[] = [];
  for (let mask = 0; mask < 1 << K.length; mask++) {
    const m = new Map<string, number>();
    K.forEach((p, i) => { if (mask & (1 << i)) for (const [id, k] of rowsOf(p)) add(m, id, k); });
    if ([...m].every(([id, k]) => k <= (T.get(id) ?? 0))) fits.push(mask);
  }
  const fitSet = new Set(fits);
  const max = fits.filter(mask => K.every((_, i) => (mask & (1 << i)) || !fitSet.has(mask | (1 << i))));
  if (max.length !== 1) return;
  const pick = K.filter((_, i) => max[0] & (1 << i));
  const rest = K.filter(p => !pick.includes(p));
  const got = new Map<string, number>(); for (const p of pick) for (const [id, k] of rowsOf(p)) add(got, id, k);
  for (const [id, t] of T) if (t - (got.get(id) ?? 0) > 0 && rest.filter(p => p.r.some(([x, k]) => x === id && k > 0)).length !== 1) return;
  return pick;
}

/**
 * Regola a carta: i cartoni partiti che nessuna pedana in uscita copre si tolgono dalle pedane in cella dello stesso lotto,
 * prima le più vuote, poi per posto; una pedana rimasta senza cartoni è partita a carta (PAPER_GONE) con le righe con cui
 * è partita (richiamo del lotto, caso 32).
 */
function paperRule(state: State, orderId: string, left: Map<string, number>, orig: Map<string, [string, number][]>, go: (p: CellPallet) => void, skip?: CellPallet, only?: CellPallet) {
  for (const [lotId, s] of left) {
    let rest = s;
    if (rest <= 0) continue;
    // D1 (terzo giro): la parte stornata (sc) non parte mai a carta; prima le pedane senza merce stornata.
    const have = (p: CellPallet) => Math.max(0, (p.r.find(([id]) => id === lotId)?.[1] ?? 0) - stornoOf(p, lotId));
    // Revisione 89d, gruppo u1: la carta non tocca le candidate della rete del lotto (prova U11).
    const list = (state.pallets ?? []).filter(p => p !== skip && (only === undefined || p === only) && (p.s === 'c' || p.s === 'n') && have(p) > 0 && !reteFermo(state, p))
      .sort((a, b) => Number(a.st !== undefined) - Number(b.st !== undefined) || have(a) - have(b) || (a.l ?? '').localeCompare(b.l ?? '') || a.c.localeCompare(b.c));
    for (const p of list) {
      if (rest <= 0) break;
      const row = p.r.find(([id]) => id === lotId)!;
      const k = Math.min(have(p), rest);
      row[1] -= k; rest -= k;
      p.r = p.r.filter(([, x]) => x > 0);
      if (!p.r.length) { p.r = orig.get(p.c) ?? []; go(p); p.o = orderId; p.why = PAPER_GONE; }
    }
    left.set(lotId, rest);
  }
}

/**
 * Partenza con il documento (caso 25; revisione PR #89, A1, secondo giro). Senza `sent` (chiamate di prima): tutte le
 * pedane in uscita dell'ordine partono. Con `sent` (righe del documento, in unità di magazzino) vale la regola unica
 * settleOrder() (terzo giro): le pedane lette sul camion che fanno una divisione esatta fra le uscite partono; se più partenze sono
 * possibili nessuna parte a caso e tutte le candidate vanno in «Pedane da sistemare» («quali sono partite?»).
 * Un'uscita intera dà lo stesso risultato di prima (prova a seme fisso in tests/rev89-r1-uscita.test.ts).
 * Le note (`notes`) vanno nello storico. Cambia solo le pedane, mai Lot.quantity.
 */
/**
 * Correzione 3 89f (difetto ALTO «E/F» del reparto, 18/12/2026): una pedana tornata dal camion e caricata da un altro
 * ordine prima di «Non parte più» entra nella rete del lotto da caricata (k), ma l'uscita la faceva partire lo stesso:
 * merce stornata a un altro cliente e cartoni bloccati che non esistono. Ogni uscita (dispatchOrder in domain.ts: a mano,
 * vecchio flusso, correzione, scarico automatico al numero) chiede prima questo controllo: se una pedana caricata
 * dell'ordine è in FERMO (stornoFermo, che comprende la rete sv) l'uscita non parte e il motivo dice quale pedana e il
 * passo dopo (Scarica). Le pedane pulite non cambiano (nessun FERMO falso nuovo). Prove: tests/rev89f-uscita.test.ts
 * (W-34…W-41 e proprietà a seme fisso 8934) e tests/rev89f-uscita-reparto.test.ts (F e G del reparto).
 */
export function exitFermo(state: State, orderId: string): string | undefined {
  if (state.palletCfg?.on !== true) return;
  const bad = (state.pallets ?? []).filter(p => p.s === 'k' && p.o === orderId).map(p => [p, stornoFermo(state, p)] as const).filter(([, why]) => why);
  if (!bad.length) return;
  // Correzione 4 89f (M-w del reparto): con la rete su tutte le pedane del lotto (w) Scarica non fa partire niente di giusto:
  // il passo dopo è l'ufficio (prove N2, W-45).
  const office = bad.some(([p]) => reteOf(state, p)?.w === true);
  return `${PEDANE.stop}: ${bad.map(([p, why]) => `${shortCode(p.c)}: ${why}`).join('; ')}. ${office ? PEDANE.exitFermoOffice : PEDANE.exitFermoNext}`;
}

/**
 * Correzione 4 89f (M-w del reparto, caso X5 e N2b): con la rete su tutte le pedane del lotto (w) la regola a carta non trova
 * pedane pulite (sono tutte in FERMO), quindi un'uscita con più cartoni del lotto di quelli sulle pedane caricate pulite
 * partirebbe «senza pedana»: il documento dice partiti, i cartoni sono in cella. Finché la rete w è attiva (lotto bloccato)
 * l'uscita è rifiutata e il passo dopo è l'ufficio. Prove N2, W-46.
 */
export function exitPaperFermo(state: State, orderId: string, quantities: { lotId: string; quantity: number }[], exitN?: number): string | undefined {
  const cfg = state.palletCfg;
  if (cfg?.on !== true || !cfg.sv?.length) return;
  const units = new Map<string, number>();
  for (const q of quantities) if (q && typeof q.quantity === 'number' && q.quantity > 0) add(units, q.lotId, q.quantity);
  const mine = (state.pallets ?? []).filter(p => p.s === 'k' && p.o === orderId && !stornoFermo(state, p));
  for (const [l, u] of units) {
    const E = cfg.sv.find(x => x.l === l && x.w === true && (lotOf(state, l)?.blocked ?? 0) > 0);
    if (!E) continue;
    // Correzione 5 89f (ricontrollo 4, M1/M1b): i cartoni delle uscite «da confermare» dello stesso ordine (palletCfg.open,
    // in cartoni) sono già partiti da queste pedane: non coprono l'uscita nuova. La correzione della stessa uscita (exitN) li
    // sostituisce (settleOrder), quindi non si tolgono. Prove M1, M1b (W-47), W-48, W-49.
    const taken = (cfg.open ?? []).filter(x => x.o === orderId && x.e !== exitN).reduce((t, x) => t + (x.r.find(([id]) => id === l)?.[1] ?? 0), 0);
    const onPallets = mine.reduce((t, p) => t + (p.r.find(([id]) => id === l)?.[1] ?? 0), 0) - taken;
    if (lotUnitsToCartons(state, l, u, 'up') > onPallets) return `${PEDANE.stop}: ${PEDANE.exitPaperFermo(lotName(state, l), E.e)}. ${PEDANE.exitFermoOffice}`;
  }
  return;
}

export function palletsDispatched(state: State, orderId: string, day: string, sent?: { lotId: string; quantity: number }[], exitN?: number, notes: string[] = []): number {
  const mine = (state.pallets ?? []).filter(p => p.s === 'k' && p.o === orderId);
  if (sent === undefined) { for (const p of mine) { p.s = 'x'; p.d = day; delete p.ok; delete p.q; delete p.eu; if (exitN !== undefined) p.e = exitN; } tidyOpen(state, orderId); return mine.length; }
  const r = new Map<string, number>();
  for (const q of sent) if (q.quantity > 0) add(r, q.lotId, q.quantity);
  for (const [lotId, units] of r) r.set(lotId, lotUnitsToCartons(state, lotId, units, 'up'));
  const before = new Set((state.pallets ?? []).filter(p => p.s === 'x').map(p => p.c));
  settleOrder(state, orderId, day, notes, { e: exitN ?? 0, r });
  // Senza numero di uscita (chiamate di prima): le pedane partite non hanno e.
  if (exitN === undefined) { for (const p of state.pallets ?? []) if (p.e === 0) delete p.e; if (state.palletCfg?.open) { const l = state.palletCfg.open.filter(x => x.e !== 0); if (l.length) state.palletCfg.open = l; else delete state.palletCfg.open; } }
  tidyOpen(state, orderId);
  return (state.pallets ?? []).filter(p => p.s === 'x' && !before.has(p.c)).length;
}

/**
 * «È qui: rimettila in cella» (A1, terzo giro): una pedana segnata partita (x) o «da confermare» (k con q) letta in cella
 * con il posto torna in cella. `was` = com'era prima.
 * - era partita con un'uscita non a carta: i suoi cartoni tornano nei cartoni «da confermare» di quell'uscita, poi
 *   settleOrder con tutte le pedane in uscita dell'ordine (mai un ritorno muto: senza pedane in uscita la nota e l'avviso);
 * - era «da confermare»: settleOrder con tutte le pedane in uscita dell'ordine;
 * - era partita a carta o senza uscita: niente da rifare, la differenza la segnala Pedane da sistemare («riconta»).
 * Se era partita «per codice» fra uscite partite insieme (eu), le pedane che partono al suo posto ereditano eu: la loro
 * uscita è incerta come la sua («Non parte più» non sceglie a caso). Prove: tests/rev89c-t1-chiusura.test.ts.
 */
export function palletRecovered(state: State, p: CellPallet, was: Pick<CellPallet, 's' | 'o' | 'e' | 'q' | 'why' | 'eu'>, day: string, here = false): string[] {
  const notes: string[] = [];
  const o = was.o; const n = was.s === 'x' ? was.e : was.q;
  if (!o || n === undefined) return notes;
  if (was.s === 'x') {
    if (was.why === PAPER_GONE) return notes;
    const S = openRows(state, o, n);
    for (const [id, k] of p.r) add(S, id, k);
    setOpen(state, o, n, S);
  }
  const before = new Set((state.pallets ?? []).filter(x => x.s === 'x' && x.o === o).map(x => x.c));
  // Correzione 89e (prova A1-10): la pedana «da confermare» letta in cella con «È qui» (here: il magazziniere ce l'ha
  // davanti) è dell'ordine: la carta delle uscite di prima può togliere da lei, mai dalle pedane di altri ordini (P2).
  // Con «Scarica» (gesto dell'ufficio, senza lettura) resta «riconta» (prove P2-1, P2-10b, P2-11).
  settleOrder(state, o, day, notes, undefined, undefined, undefined, undefined, here && was.s === 'k' ? p : undefined);
  // Chiusura 89c (seme 60601 sequenza 257): la sostituta di una pedana con eu eredita le uscite insieme.
  if (was.s === 'x' && was.eu?.length) for (const x of state.pallets ?? []) {
    if (x.s !== 'x' || x.o !== o || before.has(x.c) || x.e === undefined || !was.eu.includes(x.e)) continue;
    x.eu = [...new Set([...(x.eu ?? []), ...was.eu])].sort((a, b) => a - b);
  }
  tidyOpen(state, o);
  return notes;
}

const codesOf = (list: CellPallet[]) => list.map(p => shortCode(p.c)).join(', ');
// Testo della nota nello storico della rete del lotto (revisione 89d, gruppo u1): costante locale come in pallets-read.ts,
// nessuna frase nuova in pedane-parole.ts (progetto del gruppo u1, «Testi»).
const RETE_NOTE = (lot: string, n: number, codes: string, all: boolean) =>
  `Merce tornata del lotto ${lot} con l’uscita ${n}: non si sa su quale pedana. FERMO su ${all ? 'tutte le pedane del lotto' : codes}${all && codes ? ` (${codes})` : ''} finché l’ufficio non sblocca il lotto`;
/**
 * Revisione 89d, gruppo u1 (R2): nascita della rete del lotto, prima di ogni cambio di «Non parte più». Per ogni lotto del
 * documento n (S = cartoni per eccesso): P = pedane dell'ordine partite o caricate con il lotto, T = pedane del registro
 * delle scelte (tw) per l'uscita n con il lotto. È certo solo se T è vuoto, ogni pedana di P è partita con l'uscita n
 * (non a carta, senza eu) e la somma del lotto su P è S: allora niente rete, tutto come prima (st). Se no, FERMO su P ∪ T
 * (sv); su tutte le pedane del lotto (w) se P ∪ T non basta a S o una pedana di P è partita a carta con n.
 */
function stornoNet(state: State, orderId: string, n: number, day: string, notes: string[]) {
  const cfg = state.palletCfg;
  const order = state.orders.find(o => o.id === orderId);
  const doc = order ? orderShipments(order).find(d => d.n === n) : undefined;
  if (!cfg || !doc) return;
  const units = new Map<string, number>();
  for (const q of doc.quantities) if (q.quantity > 0) add(units, q.lotId, q.quantity);
  const all = state.pallets ?? [];
  const tw = (cfg.tw ?? []).find(x => x.o === orderId && x.e.includes(n));
  const rb = (cfg.rb ?? []).filter(x => x.o === orderId);
  for (const [l, u] of units) {
    const S = lotUnitsToCartons(state, l, u, 'up');
    if (!(S > 0)) continue;
    const of = (p: CellPallet) => p.r.find(([id]) => id === l)?.[1] ?? 0;
    const sum = (list: CellPallet[]) => list.reduce((t, p) => t + of(p), 0);
    // Correzione u1 (collaudo 89d, difetto 2, prove U22 e U24): un taglio può togliere il lotto dalle righe di una pedana
    // che è partita con lui, quindi le candidate non si scelgono dalle righe di adesso: sono le pedane dell'ordine partite
    // o caricate con il lotto, quelle ancora caricate, quelle partite con n (anche per codice, eu) e tutte quelle del
    // registro per n, qualunque siano le loro righe. È certo solo se il registro per n è vuoto.
    const P0 = all.filter(p => p.o === orderId && (p.s === 'x' || p.s === 'k') && of(p) > 0);
    // Correzione 2 del sesto giro (96004/7, 828282/86; prove W-30, W-31): una pedana dei registri chiusa con «Sposta»
    // (z, «unita in …») può avere ancora i cartoni veri, se un taglio ha fatto credere al gestionale che ne restassero
    // pochi. Resta nella rete con il suo codice (righe vuote: non cambia la somma) e la sua lettura dà FERMO.
    const T = tw ? all.filter(p => tw.c.includes(p.c) && p.s !== 'b') : [];
    // Sesto giro 89f (rilievo A1 del reparto): le pedane tornate in cella dal camion (registro dei ritorni, markBack) restano
    // candidate come se fossero ancora dell'ordine: con il lotto nelle righe (come P0) o tornate dall'uscita n (come P).
    const B = all.filter(p => (p.s === 'c' || p.s === 'n' || p.s === 'k' || p.s === 'z') && rb.some(x => x.c.includes(p.c) && (of(p) > 0 || x.e.includes(n))));
    if (!T.length && !B.length && P0.every(p => p.s === 'x' && p.e === n && p.why !== PAPER_GONE && !p.eu?.length) && sum(P0) === S) continue;
    const P = [...P0, ...all.filter(p => !P0.includes(p) && p.o === orderId && (p.s === 'k' || (p.s === 'x' && (p.e === n || !!p.eu?.includes(n)))))];
    const C = [...new Set([...P, ...T, ...B])];
    const w = sum(C) < S || P.some(p => p.e === n && p.why === PAPER_GONE) || rb.some(x => x.w === true && x.e.includes(n));
    const codes = new Set(C.map(p => p.c));
    if (w) for (const p of all) if ((p.s === 'c' || p.s === 'n' || p.s === 'k') && of(p) > 0) codes.add(p.c);
    const sv = (cfg.sv ?? []).filter(x => !(x.o === orderId && x.e === n && x.l === l));
    const cw = w ? [...codes].filter(c => !C.some(p => p.c === c)).sort() : [];
    sv.push({ o: orderId, e: n, l, n: S, c: [...codes].sort(), ...(w ? { w: true as const } : {}), d: day, ...(doc.at ? { t: doc.at } : {}), ...(cw.length ? { cw } : {}) });
    cfg.sv = sv;
    notes.push(RETE_NOTE(lotName(state, l), n, codesOf(all.filter(p => codes.has(p.c))), w));
  }
}
const dmyOf = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

/**
 * «Parte più tardi» / «Non parte più» dell'uscita n (righe 17-19 di A1, revisione PR #89). Con «never» le pedane partite
 * con quell'uscita (e = n) tornano in cella: al loro posto (c) se l'hanno, altrimenti senza posto (n); il lotto stornato è
 * bloccato dal dominio, quindi FERMO/BLOCCATI o avviso giallo come M4. Con «later» niente cambia, solo l'avviso. Le pedane
 * partite prima dell'aggiornamento (senza e) non si toccano: avviso con il giorno. Restituisce le note per lo storico.
 * Prove: tests/rev89-r1-storno.test.ts.
 */
export function palletsNotLeft(state: State, orderId: string, n: number, mode: 'later' | 'never', day: string): string[] {
  const notes: string[] = [];
  if (mode === 'never') stornoNet(state, orderId, n, day, notes);
  const gone = (state.pallets ?? []).filter(p => p.s === 'x' && p.o === orderId);
  // I giorni delle pedane di prima si leggono prima di togliere `e` a quelle che tornano in cella.
  const oldDays = [...new Set(gone.filter(x => x.e === undefined && x.d).map(x => x.d!))].sort();
  // D1 (terzo giro): l'uscita n non ha più cartoni «da confermare»; le altre uscite dell'ordine si rifanno con tutte le
  // pedane in uscita (settleOrder). Le candidate di n che non lo sono più tornano in cella stornate.
  // Ricontrollo 89c, difetto 1 dei dati: pedane divise «per codice» fra l'uscita n e altre (eu). Non si sa quali siano
  // tornate: tornano tutte «da confermare» con il segno st = n; i loro cartoni delle altre uscite tornano in open e
  // settleOrder rifà le altre uscite (le pedane che non ci stanno più tornano in cella stornate; le altre le dice la
  // lettura in cella). Mai FERMO a caso su una pedana che è sul camion. Prove A1-3b-1…5. Se di pedane uguali fra quelle
  // tornate ne riparte solo una parte, nessuna scelta per codice: restano tutte «da confermare» (twins, prova A1-3b-11).
  const amb = mode === 'never' ? gone.filter(x => x.eu?.includes(n)) : [];
  const prev = new Map<string, number>();
  if (amb.length) {
    const others = [...new Set(amb.flatMap(x => x.eu ?? []))].filter(e => e !== n).sort((a, b) => a - b);
    for (const m of others) {
      const S = openRows(state, orderId, m);
      for (const p of amb) if (p.e === m) for (const [id, k] of rowsOf(p)) add(S, id, k);
      setOpen(state, orderId, m, S);
    }
    for (const p of amb) {
      if (p.e !== undefined && p.e !== n) prev.set(p.c, p.e);
      p.s = 'k'; delete p.e; delete p.eu; p.d = day; p.st = n;
      p.sc = p.r.filter(([, k]) => k > 0).map(([id, k]) => [id, k] as [string, number]);
    }
    notes.push(PEDANE.exitsTogetherBack(n, codesOf(amb)));
  }
  const cand = mode === 'never' ? (state.pallets ?? []).filter(p => p.s === 'k' && p.o === orderId && (p.q === n || amb.includes(p))) : [];
  if (mode === 'never') { setOpen(state, orderId, n, new Map()); settleOrder(state, orderId, day, notes, undefined, undefined, prev.size ? prev : undefined, amb.length ? new Set(amb.map(p => p.c)) : undefined); }
  for (const p of [...gone.filter(x => x.e === n && !amb.includes(x)), ...cand.filter(x => x.s === 'k' && x.q === undefined)]) {
    if (mode === 'later') { notes.push(PEDANE.stillGone(p.c, n)); continue; }
    // D1: merce stornata, bloccata dal dominio: sc = i cartoni stornati per lotto (tutte le righe). FERMO finché il lotto
    // è bloccato (stornoFermo); con lo sblocco il segno si toglie (palletsStornoTidy).
    p.s = p.l ? 'c' : 'n'; delete p.o; delete p.e; delete p.q; delete p.why; p.d = day; p.st = n;
    p.sc = p.r.filter(([, k]) => k > 0).map(([id, k]) => [id, k] as [string, number]);
    notes.push(PEDANE.backFromExit(p.c, p.l));
  }
  if (mode === 'never') tidyOpen(state, orderId);
  for (const d of oldDays) notes.push(PEDANE.checkGoneDay(dmyOf(d)));
  // Basso (secondo giro): pedane di quell'uscita già in archivio (oltre 7 giorni): i cartoni tornati sono senza pedana.
  if (mode === 'never' && !gone.some(x => x.e === n) && !cand.length && !amb.length) {
    const order = state.orders.find(o => o.id === orderId);
    const doc = order ? orderShipments(order).find(d => d.n === n) : undefined;
    const at = typeof doc?.at === 'string' ? todayRome(doc.at) : undefined;
    if (doc && at && days(at, day) > PALLET_KEEP_DAYS) {
      const k = doc.quantities.reduce((t, q) => t + (q.quantity > 0 ? lotUnitsToCartons(state, q.lotId, q.quantity, 'up') : 0), 0);
      if (k > 0) notes.push(PEDANE.archivedBack(`${at.slice(8, 10)}/${at.slice(5, 7)}`, k));
    }
  }
  return notes;
}

/**
 * «Lotto partito diverso» (riga 20 di A1): sulle pedane partite con l'uscita n i cartoni del lotto vecchio passano al lotto
 * nuovo, dall'ultima pedana (per codice) all'indietro, come swapInPallets. Se il lotto nuovo è anche su pedane vive, la
 * giacenza scesa non si toglie da sola: avviso «conta». Prove: tests/rev89-r1-storno.test.ts.
 */
export function palletsLotFixed(state: State, orderId: string, n: number, fromLotId: string, toLotId: string, units: number): string[] {
  const notes: string[] = [];
  const all = state.pallets ?? [];
  // Basso (secondo giro): una pedana partita a carta può essere ancora in cella: il suo lotto non si cambia, solo la nota.
  const paper = all.filter(p => p.s === 'x' && p.o === orderId && p.e === n && p.why === PAPER_GONE).sort((a, b) => a.c.localeCompare(b.c));
  for (const p of paper) notes.push(PEDANE.paperNoSwap(p.c));
  const gone = all.filter(p => p.s === 'x' && p.o === orderId && p.e === n && p.why !== PAPER_GONE).sort((a, b) => a.c.localeCompare(b.c));
  const lot = (id: string) => state.lots.find(l => l.id === id)?.code ?? id.slice(0, 8);
  let left = lotUnitsToCartons(state, fromLotId, units, 'up'); let moved = 0; const touched: CellPallet[] = [];
  for (let i = gone.length - 1; i >= 0 && left > 0; i--) {
    const rows = gone[i].r;
    const at = rows.findIndex(([id]) => id === fromLotId);
    if (at < 0) continue;
    const take = Math.min(left, rows[at][1]);
    left -= take; moved += take; rows[at][1] -= take;
    const target = rows.find(([id]) => id === toLotId);
    if (target) target[1] += take; else if (rows[at][1] === 0) rows[at] = [toLotId, take]; else rows.splice(at + 1, 0, [toLotId, take]);
    gone[i].r = rows.filter(([, k]) => k > 0); touched.unshift(gone[i]);
  }
  if (moved) notes.push(PEDANE.lotSwapped(moved, lot(fromLotId), lot(toLotId), codesOf(touched)));
  if (!gone.length) for (const d of [...new Set(all.filter(p => p.s === 'x' && p.o === orderId && p.e === undefined && p.d).map(p => p.d!))].sort()) notes.push(PEDANE.checkGoneDay(dmyOf(d)));
  const alive = all.filter(p => (p.s === 'c' || p.s === 'n' || p.s === 'k') && p.r.some(([id, k]) => id === toLotId && k > 0));
  if (alive.length) notes.push(PEDANE.lotAlsoInCell(lot(toLotId), codesOf(alive)));
  return notes;
}

/**
 * Lotto trasferito in un'altra area (M3): se il lotto vecchio resta a zero, le righe delle pedane vive passano al lotto
 * nuovo; se resta qualcosa, le pedane non cambiano e c'è l'avviso «conta». Prove: tests/rev89-r1-storno.test.ts.
 */
export function palletsLotMoved(state: State, fromLotId: string, toLotId: string, whole: boolean): string[] {
  const alive = (state.pallets ?? []).filter(p => (p.s === 'c' || p.s === 'n' || p.s === 'k') && p.r.some(([id, k]) => id === fromLotId && k > 0));
  if (!alive.length) return [];
  if (!whole) return [PEDANE.lotPartMoved(state.lots.find(l => l.id === fromLotId)?.code ?? fromLotId.slice(0, 8), codesOf(alive))];
  for (const p of alive) {
    const k = p.r.filter(([id]) => id === fromLotId).reduce((t, [, x]) => t + x, 0);
    const at = p.r.findIndex(([id]) => id === fromLotId);
    const rest = p.r.filter(([id]) => id !== fromLotId);
    const target = rest.find(([id]) => id === toLotId);
    if (target) target[1] += k; else rest.splice(at, 0, [toLotId, k]);
    p.r = rest;
  }
  return [PEDANE.lotMoved(codesOf(alive))];
}

/** Conferma del carico precompilata: cartoni per lotto sulle pedane in uscita dell'ordine (vince la carta: si cambiano a mano). */
export function confirmPrefill(state: State, orderId: string): Record<string, number> | undefined {
  if (state.palletCfg?.on !== true) return;
  const m = loadedByLot(state, orderId);
  return m.size ? Object.fromEntries(m) : undefined;
}

/**
 * Caso 26: la bozza di «Ci sono differenze» riempita con i cartoni letti al carico (confirmPrefill), solo sulle righe
 * aperte non ancora scritte a mano. Vince la carta: l'ufficio cambia le righe come dice il foglio firmato.
 * Interruttore spento o niente caricato: la bozza resta com'è (conferma come oggi).
 */
export function prefillDraft<D extends { rows: Record<string, { q: string; reason: string; note: string }> }>(draft: D, state: State, order: Order): { draft: D; prefilled: boolean } {
  const m = confirmPrefill(state, order.id);
  if (!m) return { draft, prefilled: false };
  const rows = { ...draft.rows };
  for (const l of openOrderLines(order)) {
    if (rows[l.lotId]) continue;
    // Cartoni letti al carico passati in unità di magazzino, come le righe dell'ordine (correzione 2, difetto 8).
    rows[l.lotId] = { q: String(Math.min(lotCartonsToUnits(state, l.lotId, m[l.lotId] ?? 0), l.quantity - l.shipped)), reason: '', note: '' };
  }
  return { draft: { ...draft, rows }, prefilled: true };
}
