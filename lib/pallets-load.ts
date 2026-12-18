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
import { lotBlock, partBlockedWarn, stornoFermo } from './pallets-move.ts';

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
 * Pedana proposta per un lotto: fra le pedane in cella (s = c, non «da cercare») con quel lotto, se servono meno cartoni
 * di una intera la pedana con meno cartoni che basta (svuota i resti), altrimenti la più piena; a pari merito il posto in
 * ordine alfabetico, poi il codice. `skip` = pedane già scartate.
 */
function pick(state: State, lotId: string, need: number, skip: Set<string>): CellPallet | undefined {
  const lot = lotOf(state, lotId);
  const product = lot ? state.products.find(p => p.id === lot.productId) : undefined;
  const whole = palletRule(product ?? {}).perPallet;
  const have = (p: CellPallet) => p.r.find(([id]) => id === lotId)?.[1] ?? 0;
  // Correzione 2 (difetto 10): una mista con un lotto bloccato non si propone mai (darebbe FERMO e poi la stessa proposta).
  const list = (state.pallets ?? []).filter(p => p.s === 'c' && p.why !== SEARCH_WHY && !skip.has(p.c) && have(p) > 0 && !p.r.some(([id, n]) => n > 0 && blocked(state, id)) && !stornoFermo(state, p));
  const byPlace = (a: CellPallet, b: CellPallet) => (a.l ?? '').localeCompare(b.l ?? '') || a.c.localeCompare(b.c);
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
    const n = Math.min(need, p.r.find(([id]) => id === lotId)![1]);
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
  if (p.s === 'k') return { esito: 'ok', why: CARICO.loaded(p.c), dopo };
  if (g.done) return no('att', PEDANE.orderDone);
  const live = p.r.filter(([, n]) => n > 0);
  if (!live.length) return no('att', PEDANE.errPallet);
  // FERMO prima di tutto: un lotto bloccato sulla pedana non va a nessun cliente.
  // D1 (secondo giro): merce tornata da «Non parte più» con il lotto ancora bloccato: FERMO, anche se il lotto lo è in parte.
  const storno = stornoFermo(state, p);
  if (storno) return no('fermo', storno);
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
  return row ? { lot: row[0], need: rest.get(row[0])!, have: row[1] } : undefined;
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
      const warn = partBlockedWarn(state, p.r);
      const card: Card = { kind: 'pedana', title: PEDANE.load, code: p.c, n: total(p), ...(p.l ? { place: p.l } : {}), ...(warn ? { warn } : {}) };
      // G16 / caso 31: la pedana giusta ha meno cartoni di quelli che servono (solo pedane di un lotto).
      const short = p.r.filter(([, k]) => k > 0).length === 1 && w.have < w.need ? CARICO.otherFrom(w.need - w.have) : undefined;
      return { card, action: asAction(action), bip: warn ? 2 : 1, dopo: afterLoad(after, orderId, p.c, today), ...(short ? { ask: short } : {}), reads: [] };
    }
    const n = Math.min(w.need, w.have);
    // M4 (secondo giro): anche quando si prende una parte, la pedana di un lotto bloccato in parte dà l'avviso giallo, 2 bip.
    const partWarn = partBlockedWarn(state, p.r);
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
  for (const p of state.pallets ?? []) if (p.s === 'k' && p.o === orderId) { p.s = p.l ? 'c' : 'n'; delete p.o; delete p.q; p.d = day; n++; }
  // A1, secondo giro: le uscite «da confermare» dell'ordine non hanno più candidate.
  tidyOpen(state);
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
/** Un'uscita «da confermare» senza più pedane candidate si toglie (le candidate sono partite, tornate o scaricate). */
function tidyOpen(state: State) {
  const cfg = state.palletCfg;
  if (!cfg?.open) return;
  const keep = cfg.open.filter(x => (state.pallets ?? []).some(p => p.s === 'k' && p.o === x.o && p.q === x.e));
  if (keep.length) cfg.open = keep; else delete cfg.open;
}

const MAX_COMBO = 12;
const rowsKey = (list: CellPallet[]) => list.map(p => JSON.stringify(p.r.filter(([, k]) => k > 0).map(([id, k]) => `${id}:${k}`).sort())).sort().join('|');
const codesKey = (list: CellPallet[]) => list.map(p => p.c).sort().join();
/**
 * Le combinazioni di pedane candidate K che coprono T (cartoni per lotto): prima quelle esatte; se non ce n'è, quelle
 * «massime che stanno» (nessuna pedana si può aggiungere senza superare T). Oltre 12 pedane: undefined (dubbio).
 */
function combos(K: CellPallet[], T: Map<string, number>): CellPallet[][] | undefined {
  if (K.length > MAX_COMBO) return undefined;
  const fits: number[] = []; const exact: number[] = [];
  const sumOf = (mask: number) => { const m = new Map<string, number>(); K.forEach((p, i) => { if (mask & (1 << i)) for (const [id, k] of p.r) m.set(id, (m.get(id) ?? 0) + k); }); return m; };
  for (let mask = 0; mask < 1 << K.length; mask++) {
    const m = sumOf(mask);
    if ([...m].some(([id, k]) => k > (T.get(id) ?? 0))) continue;
    fits.push(mask);
    if ([...T].every(([id, t]) => (m.get(id) ?? 0) === t)) exact.push(mask);
  }
  const fitSet = new Set(fits);
  const masks = exact.length ? exact : fits.filter(mask => K.every((_, i) => (mask & (1 << i)) || !fitSet.has(mask | (1 << i))));
  return masks.map(mask => K.filter((_, i) => mask & (1 << i)));
}

/**
 * La regola unica di A1 (revisione PR #89, secondo giro; gruppo-s1.md, «A1 · regola nuova»), usata dalla partenza e dal
 * recupero in cella. S = cartoni partiti per lotto (per eccesso), K = pedane in uscita candidate.
 * 1. Se S copre tutte le K, lotto per lotto, partono tutte; il resto con la regola a carta (come prima).
 * 2. Altrimenti si cercano le combinazioni di K che fanno esattamente min(S, K) per ogni lotto (o, se non ce n'è, le
 *    massime che stanno). Una sola, o tutte con le stesse righe (54 e 54): parte quella con i codici più bassi, il resto
 *    come prima (nota «conta», poi regola a carta).
 * 3. Combinazioni con righe diverse (54 oppure 30 + 24): il gestionale non indovina. Partono solo le pedane presenti in
 *    tutte; le altre restano in uscita «da confermare» (q = uscita) e i cartoni non attribuiti restano nell'uscita
 *    (palletCfg.open), finché il magazziniere legge in cella quelle rimaste (applyPlace → palletRecovered).
 * Cambia solo le pedane, mai Lot.quantity. Prove: tests/rev89b-s1-casi.test.ts, tests/rev89b-s1-proprieta.test.ts.
 */
function settle(state: State, orderId: string, day: string, S: Map<string, number>, K: CellPallet[], exitN: number | undefined, notes: string[]): number {
  let n = 0;
  const orig = new Map((state.pallets ?? []).map(p => [p.c, p.r.map(([id, k]) => [id, k] as [string, number])]));
  const go = (p: CellPallet) => { p.s = 'x'; p.d = day; delete p.ok; delete p.q; if (exitN !== undefined) p.e = exitN; n++; };
  const left = new Map(S);
  const take = (p: CellPallet) => { for (const [id, k] of p.r) left.set(id, (left.get(id) ?? 0) - k); go(p); };
  const kSum = new Map<string, number>();
  for (const p of K) for (const [id, k] of p.r) kSum.set(id, (kSum.get(id) ?? 0) + k);
  const sorted = [...K].sort((a, b) => total(b) - total(a) || a.c.localeCompare(b.c));
  let stayed: CellPallet[];
  if ([...kSum].every(([id, k]) => (S.get(id) ?? 0) >= k)) { for (const p of sorted) take(p); stayed = []; }
  else {
    const T = new Map([...kSum].map(([id, k]) => [id, Math.min(S.get(id) ?? 0, k)] as [string, number]));
    const E = combos(K, T);
    const same = E && E.length > 0 && E.every(x => rowsKey(x) === rowsKey(E[0]));
    if (exitN !== undefined && !same) {
      // Oltre 12 pedane (E undefined) è tutto dubbio: nessuna è certa; candidate quelle che da sole stanno nei cartoni
      // partiti (collaudo s1, A1-24: prima partivano tutte).
      const certain = E && E.length ? K.filter(p => E.every(x => x.includes(p))) : [];
      const cand = E && E.length ? K.filter(p => !certain.includes(p) && E.some(x => x.includes(p)))
        : K.filter(p => p.r.every(([id, k]) => k <= (T.get(id) ?? 0)));
      for (const p of certain) take(p);
      const open = new Map<string, number>();
      for (const [id, t] of T) { const c = certain.reduce((a, p) => a + (p.r.find(([x]) => x === id)?.[1] ?? 0), 0); open.set(id, t - c); left.set(id, (left.get(id) ?? 0) - (t - c)); }
      for (const p of cand) p.q = exitN;
      setOpen(state, orderId, exitN, open);
      stayed = [];
      paperRule(state, orderId, left, orig, go);
      for (const p of K) if (p.s === 'k' && p.q !== exitN) { delete p.q; notes.push(PEDANE.notLeftWith(p.c, `l’uscita ${exitN}`)); }
      return n;
    }
    const pickOne = E && E.length ? [...E].sort((a, b) => codesKey(a).localeCompare(codesKey(b)))[0] : [];
    for (const p of [...pickOne].sort((a, b) => a.c.localeCompare(b.c))) take(p);
    stayed = sorted.filter(p => p.s === 'k');
  }
  const what = exitN !== undefined ? `l’uscita ${exitN}` : 'l’uscita';
  for (const [lotId, s] of left) {
    let rest = s;
    if (rest <= 0) continue;
    // Prima dalle pedane in uscita dell'ordine che non sono partite intere: restano in uscita, da contare.
    for (const p of stayed) {
      if (rest <= 0) break;
      const row = p.r.find(([id]) => id === lotId);
      if (!row || row[1] <= 0) continue;
      const k = Math.min(row[1], rest);
      row[1] -= k; rest -= k;
      p.r = p.r.filter(([, x]) => x > 0); p.d = day;
      notes.push(PEDANE.leftFrom(k, p.c));
      if (!p.r.length) { p.r = orig.get(p.c) ?? []; go(p); }
    }
    left.set(lotId, rest);
  }
  paperRule(state, orderId, left, orig, go);
  // Le pedane rimaste in uscita non sono più «da confermare» (anche quelle di un'uscita di prima contata insieme).
  for (const p of K) if (p.s === 'k') delete p.q;
  if (exitN !== undefined) setOpen(state, orderId, exitN, new Map());
  for (const p of stayed) if (p.s === 'k') notes.push(PEDANE.notLeftWith(p.c, what));
  return n;
}

/**
 * Regola a carta: i cartoni partiti che nessuna pedana in uscita copre si tolgono dalle pedane in cella dello stesso lotto,
 * prima le più vuote, poi per posto; una pedana rimasta senza cartoni è partita a carta (PAPER_GONE) con le righe con cui
 * è partita (richiamo del lotto, caso 32).
 */
function paperRule(state: State, orderId: string, left: Map<string, number>, orig: Map<string, [string, number][]>, go: (p: CellPallet) => void) {
  for (const [lotId, s] of left) {
    let rest = s;
    if (rest <= 0) continue;
    const have = (p: CellPallet) => p.r.find(([id]) => id === lotId)?.[1] ?? 0;
    const list = (state.pallets ?? []).filter(p => (p.s === 'c' || p.s === 'n') && have(p) > 0)
      .sort((a, b) => have(a) - have(b) || (a.l ?? '').localeCompare(b.l ?? '') || a.c.localeCompare(b.c));
    for (const p of list) {
      if (rest <= 0) break;
      const row = p.r.find(([id]) => id === lotId)!;
      const k = Math.min(row[1], rest);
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
 * settle(): le pedane lette sul camion che coprono esattamente i cartoni partiti partono; se più combinazioni sono
 * possibili nessuna parte a caso e tutte le candidate vanno in «Pedane da sistemare» («quali sono partite?»).
 * Un'uscita intera dà lo stesso risultato di prima (prova a seme fisso in tests/rev89-r1-uscita.test.ts).
 * Le note (`notes`) vanno nello storico. Cambia solo le pedane, mai Lot.quantity.
 */
export function palletsDispatched(state: State, orderId: string, day: string, sent?: { lotId: string; quantity: number }[], exitN?: number, notes: string[] = []): number {
  const mine = (state.pallets ?? []).filter(p => p.s === 'k' && p.o === orderId);
  if (sent === undefined) { for (const p of mine) { p.s = 'x'; p.d = day; delete p.ok; delete p.q; if (exitN !== undefined) p.e = exitN; } tidyOpen(state); return mine.length; }
  const left = new Map<string, number>();
  for (const q of sent) if (q.quantity > 0) left.set(q.lotId, (left.get(q.lotId) ?? 0) + q.quantity);
  for (const [lotId, units] of left) left.set(lotId, lotUnitsToCartons(state, lotId, units, 'up'));
  // Uscite in più volte (collaudo s1, A1-25/26): i cartoni di un'uscita di prima ancora «da confermare» si contano insieme
  // a quelli di questa, sulle stesse pedane in uscita; poi ogni pedana partita va all'uscita a cui torna (splitExits).
  const prev = exitN === undefined ? [] : (state.palletCfg?.open ?? []).filter(x => x.o === orderId && x.e !== exitN).sort((a, b) => a.e - b.e);
  for (const x of prev) for (const [id, k] of x.r) left.set(id, (left.get(id) ?? 0) + k);
  const n = settle(state, orderId, day, left, mine, exitN, notes);
  if (prev.length && exitN !== undefined) splitExits(state, mine, prev, exitN);
  tidyOpen(state);
  return n;
}

/** Oltre 12 pedane: la prima combinazione esatta per codice (ricerca con un tetto di passi), altrimenti undefined. */
function exactSubset(pool: CellPallet[], T: Map<string, number>): CellPallet[] | undefined {
  const list = [...pool].sort((a, b) => a.c.localeCompare(b.c));
  const left = new Map(T); const pick: CellPallet[] = []; let steps = 0;
  const done = () => [...left.values()].every(v => v === 0);
  const walk = (i: number): boolean => {
    if (done()) return true;
    if (i >= list.length || ++steps > 200000) return false;
    const p = list[i];
    if (p.r.every(([id, k]) => k <= (left.get(id) ?? 0))) {
      for (const [id, k] of p.r) left.set(id, (left.get(id) ?? 0) - k); pick.push(p);
      if (walk(i + 1)) return true;
      for (const [id, k] of p.r) left.set(id, (left.get(id) ?? 0) + k); pick.pop();
    }
    return walk(i + 1);
  };
  return walk(0) ? pick : undefined;
}
/** Una alla volta per codice, finché stanno. */
function greedySubset(pool: CellPallet[], T: Map<string, number>): CellPallet[] {
  const pick: CellPallet[] = []; const left = new Map(T);
  for (const p of [...pool].sort((a, b) => a.c.localeCompare(b.c))) {
    if (p.r.every(([id, k]) => k <= (left.get(id) ?? 0))) { pick.push(p); for (const [id, k] of p.r) left.set(id, (left.get(id) ?? 0) - k); }
  }
  return pick;
}

/**
 * Dopo una partenza che ha contato insieme i cartoni «da confermare» di uscite di prima (prev) e quelli dell'uscita n:
 * fra le pedane partite ora con n, quelle che fanno i cartoni di un'uscita di prima passano a quell'uscita (prima la
 * combinazione esatta con i codici più bassi; oltre 12 pedane, la prima esatta per codice o, se non c'è, una alla
 * volta per codice finché stanno). Così ogni
 * uscita resta entro il suo documento (proprietà 1). Le pedane ancora «da confermare» restano dell'uscita n.
 */
function splitExits(state: State, K: CellPallet[], prev: { e: number; r: [string, number][] }[], exitN: number) {
  let pool = K.filter(p => p.s === 'x' && p.e === exitN && p.why === undefined);
  for (const x of prev) {
    const T = new Map(x.r);
    const E = combos(pool, T);
    let pick: CellPallet[];
    if (E && E.length) pick = [...E].sort((a, b) => codesKey(a).localeCompare(codesKey(b)))[0];
    else pick = exactSubset(pool, T) ?? greedySubset(pool, T);
    for (const p of pick) p.e = x.e;
    pool = pool.filter(p => !pick.includes(p));
  }
}

/**
 * «È qui: rimettila in cella» (A1, secondo giro): una pedana segnata partita (x) o «da confermare» (k con q) letta in
 * cella con il posto torna in cella (la mette applyPlace o «Scarica»). `was` = com'era prima. Poi:
 * - era partita con un'uscita (e) non a carta e l'ordine ha ancora pedane in uscita: i suoi cartoni tornano fra quelli
 *   partiti non attribuiti e le pedane in uscita dell'ordine diventano candidate (settle);
 * - era «da confermare»: settle sulle candidate rimaste;
 * - era partita a carta o senza uscita: niente da rifare, la differenza la segnala Pedane da sistemare («riconta»).
 */
export function palletRecovered(state: State, p: CellPallet, was: Pick<CellPallet, 's' | 'o' | 'e' | 'q' | 'why'>, day: string): string[] {
  const notes: string[] = [];
  const o = was.o; const n = was.s === 'x' ? was.e : was.q;
  if (!o || n === undefined) return notes;
  if (was.s === 'x') {
    if (was.why === PAPER_GONE) return notes;
    const K = (state.pallets ?? []).filter(x => x !== p && x.s === 'k' && x.o === o && (x.q === undefined || x.q === n));
    if (!K.length) return notes;
    const S = openRows(state, o, n);
    for (const [id, k] of p.r) S.set(id, (S.get(id) ?? 0) + k);
    settle(state, o, day, S, K, n, notes);
  } else {
    const K = (state.pallets ?? []).filter(x => x !== p && x.s === 'k' && x.o === o && x.q === n);
    if (K.length) settle(state, o, day, openRows(state, o, n), K, n, notes);
    else setOpen(state, o, n, new Map());
  }
  tidyOpen(state);
  return notes;
}

const codesOf = (list: CellPallet[]) => list.map(p => shortCode(p.c)).join(', ');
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
  const gone = (state.pallets ?? []).filter(p => p.s === 'x' && p.o === orderId);
  // I giorni delle pedane di prima si leggono prima di togliere `e` a quelle che tornano in cella.
  const oldDays = [...new Set(gone.filter(x => x.e === undefined && x.d).map(x => x.d!))].sort();
  // D1 (secondo giro): tornano anche le pedane «da confermare» di quell'uscita (prudenza: FERMO su tutte).
  const cand = mode === 'never' ? (state.pallets ?? []).filter(p => p.s === 'k' && p.o === orderId && p.q === n) : [];
  for (const p of [...gone.filter(x => x.e === n), ...cand]) {
    if (mode === 'later') { notes.push(PEDANE.stillGone(p.c, n)); continue; }
    // D1: merce stornata, bloccata dal dominio: FERMO su queste pedane finché il lotto è bloccato (stornoFermo).
    p.s = p.l ? 'c' : 'n'; delete p.o; delete p.e; delete p.q; delete p.why; p.d = day; p.st = n;
    notes.push(PEDANE.backFromExit(p.c, p.l));
  }
  if (mode === 'never') { setOpen(state, orderId, n, new Map()); tidyOpen(state); }
  for (const d of oldDays) notes.push(PEDANE.checkGoneDay(dmyOf(d)));
  // Basso (secondo giro): pedane di quell'uscita già in archivio (oltre 7 giorni): i cartoni tornati sono senza pedana.
  if (mode === 'never' && !gone.some(x => x.e === n) && !cand.length) {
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
