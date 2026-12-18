/**
 * Pedane P5 (15/12/2026; architetto.md v3.1, «Ordine delle letture», casi 1-3, 8-18, 21, 30, 33 e la parte di P5 del 34): Sposta cartoni,
 * «Non è così», OK, «Annulla l'ultima» e la scheda della pedana.
 *
 * Regole fisse:
 * - planMove riceve sempre (da = pedana da cui togli, verso = dove metti): l'ordine delle letture sta solo in nextStep (P4);
 * - spostare, correggere, annullare cambiano solo DOVE stanno i cartoni sulle pedane: Lot.quantity non si tocca mai
 *   (proprietà 3, tests/pallets-move.test.ts, 300 giri a seme fisso);
 * - lotto bloccato in una pedana letta: FERMO (mai FERMA o STOP), 3 bip; i suoi cartoni si spostano solo su un foglio
 *   PEDANA NUOVA bianco (che va al posto BLOCCATI), mai su un'altra pedana (caso 21);
 * - miste in cella permesse con avviso giallo (Teo, fascicolo r.32); articoli diversi = «Pedane miste da sciogliere» (P7);
 * - Sposta cartoni salva subito con la scansione che chiude il gesto e lascia la pedana «da confermare» (ok:false) finché
 *   non si tocca OK (pallet.confirm): così il caso 1 è 2 letture + 1 tocco e il caso 33 finisce nel Riepilogo.
 *
 * Le funzioni apply* sono le regole del server (stesso schema di applyPlace di P4): ritornano il testo dello storico o un
 * errore, e quando sbagliano non cambiano niente. L'aggancio nel blocco // PEDANE di lib/domain.ts non è un file di P5.
 */
import { todayRome, type Lot, type State } from './domain.ts';
import { palletRule } from './pallet-plan.ts';
import { checkPalletShape, normalizeRead, PALLET_CODE, touchRead, type CellPallet, type PalletAction, type PalletRead, type PalletStorno } from './pallets.ts';
import type { Card, Step } from './pallets-read.ts';
import { PEDANE, shortCode } from './pedane-parole.ts';
import { lotUnitsToCartons } from './pallets-units.ts';
import { SEARCH_WHY } from './pallets-places.ts';
import { copyBack, joinBack, markReturn, palletRecovered } from './pallets-load.ts';

const cartoni = (n: number) => `${n} ${n === 1 ? 'cartone' : 'cartoni'}`;
/** Fine del segno «Non so» (caso 30): `why` = «N cartoni in più: lotto da controllare». */
const DONT_KNOW_TAIL = ' in più: lotto da controllare';
/** Fine del segno «Non so» con cartoni in meno su una mista (collaudo P5); anche questo si toglie ricontando (P7). */
const DONT_KNOW_LESS_TAIL = ' in meno: lotto da controllare';

/**
 * Scritte di P5. Stesse regole di pedane-parole.ts (nessuna parola vietata, «posto» solo per i cartelli L): le controlla
 * tests/pallets-move.test.ts con parolaVietata. Da spostare in pedane-parole.ts quando si uniscono i pezzi (come P10a).
 */
export const SPOSTA = {
  toss: (code: string) => `Butta il foglio di ${shortCode(code)} nella cassetta`,
  write: (n: number, code: string) => `Scrivi ${n} su ${shortCode(code)}`,
  writeRows: (code: string) => `Scrivi lotto e cartoni sulle righe di ${shortCode(code)}`,
  putNew: (code: string) => `Metti al posto ${shortCode(code)}: leggila, poi il posto`,
  olderOnTop: 'Pedana mista: lotti diversi, metti il più vecchio sopra',
  mixedProducts: `Pedana mista: articoli diversi, va in ${PEDANE.mixedToSplit}`,
  closedInto: (code: string, into?: string) => into && PALLET_CODE.test(into) ? `${shortCode(code)} è chiusa: unita in ${shortCode(into)}` : `${shortCode(code)} è chiusa`,
  alreadyIn: (code: string, into: string) => `${shortCode(code)} è già in ${shortCode(into)}: niente da fare`,
  gone: (code: string) => `${shortCode(code)} è già partita`,
  outgoing: (code: string) => `${shortCode(code)} è in uscita: prima il ${PEDANE.loadSheet}`,
  same: 'Stessa pedana: leggi dove metti',
  zero: 'Zero cartoni: niente da spostare',
  tooMany: (max: number) => `Al massimo ${cartoni(max)}`,
  whichLot: 'Di che lotto sono i cartoni da spostare?',
  whichLotMore: (n: number) => `Di che lotto sono gli altri ${cartoni(n)}?`,
  whichLotLess: (n: number) => `Di che lotto sono i ${cartoni(n)} in meno?`,
  dontKnow: 'Non so',
  dontKnowWhy: (n: number) => `${cartoni(n)}${DONT_KNOW_TAIL}`,
  dontKnowLess: (n: number) => `${cartoni(n)}${DONT_KNOW_LESS_TAIL}`,
  recounted: 'Ricontata: i cartoni scritti sono giusti',
  fermo: (n: number, lot: string) => `FERMO: togli ${cartoni(n)} di ${lot}, mettili su un foglio PEDANA NUOVA al posto BLOCCATI (circa 5 minuti)`,
  fermoOnto: (code: string) => `FERMO: su ${shortCode(code)} c’è un lotto bloccato, non aggiungere cartoni`,
  whereGone: (n: number, code: string) => `Dove sono andati i ${n} cartoni di ${shortCode(code)}? Leggi la pedana`,
  noPallet: (lot: string, n: number) => `${lot}: ${cartoni(n)} senza pedana`,
  recount: (lot: string) => `${lot}: conta da rifare`,
  toSearch: (code: string) => `${shortCode(code)} da cercare`,
  toConfirm: 'Da confermare: tocca OK',
  noChange: 'Nessuna modifica: i cartoni sono gli stessi',
  empty: 'vuota',
  undoLate: 'Sono passati più di 2 minuti: chiama l’ufficio',
  undoChanged: 'La pedana è cambiata dopo: chiama l’ufficio',
  undoOnlyMove: `Annulla l’ultima vale solo per ${PEDANE.moveCartons} e ${PEDANE.putAway}: per i cartoni contati tocca «${PEDANE.notSo}»`,
  closeWhy: 'Scrivi il motivo della chiusura',
  closedOffice: (code: string, why: string) => `${code} chiusa dall’ufficio: ${why}`,
  cannotClose: (code: string) => `${shortCode(code)} non si può chiudere da qui`,
  cancelOnlyEmpty: (code: string) => `${shortCode(code)} ha cartoni: chiudila con un motivo`,
  cancelled: (code: string) => `${code} annullata`,
  cannotRevive: (code: string) => `${shortCode(code)} non è chiusa`,
  revived: (code: string) => `${code} riaperta, senza posto: leggila, poi il posto`,
  notOutgoing: (code: string) => `${shortCode(code)} non è in uscita`,
  unloaded: (code: string) => `${code} tolta dal camion: torna in cella`,
  undone: (codes: string[]) => `Annulla l’ultima: ${codes.join(', ')} come prima`,
  confirmed: (code: string, n: number) => `OK: ${code} con ${cartoni(n)}`,
  moved: (n: number, from: string, to: string, lot?: string) => `${PEDANE.moveCartons}: ${cartoni(n)} da ${from} a ${to}${lot ? ` (lotto ${lot})` : ''}`,
  closedDetail: (code: string, into: string) => `${code} chiusa: unita in ${into}`,
  fixed: (code: string, before: number, after: number) => `${PEDANE.notSo}: ${code} da ${before} a ${after} cartoni`,
  status: { b: PEDANE.newPallet, n: PEDANE.noPlace, c: PEDANE.inCell, k: PEDANE.outgoing, x: 'partita', z: 'chiusa' } as Record<CellPallet['s'], string>,
  lotHead: 'Lotto',
  productHead: 'Articolo',
  cartonsHead: 'Cartoni',
  blockedMark: 'bloccato',
  title: (code: string) => `Pedana ${shortCode(code)}`,
} as const;

/** Azioni di P5 (P1 ha in PalletAction solo il tipo; si passano come PalletAction, come fa P4 con pallet.place). */
export type MoveAction = { type: 'pallet.move'; from: string; to: string; n: number; lot?: string; ok?: true; read?: PalletRead };
export type FixAction = { type: 'pallet.fix'; code: string; n: number; lot?: string; unknown?: true; read?: PalletRead };
export type ConfirmAction = { type: 'pallet.confirm'; code: string };
export type UndoAction = { type: 'pallet.undo'; at: string; prev: CellPallet[]; cur: CellPallet[] };
/** Carta della scheda con i campi in più che la Cella (P4) sa mostrare. */
export type MoveCard = Card & { n?: number; place?: string; why?: string; warn?: string };

/** «Annulla l'ultima»: solo entro 2 minuti (caso 17). */
export const UNDO_LIMIT_MS = 2 * 60_000;

const total = (p: Pick<CellPallet, 'r'>) => p.r.reduce((s, [, n]) => s + n, 0);
const lotOf = (state: State, id: string): Lot | undefined => state.lots.find(l => l.id === id);
/** Codice del lotto a video (il codice vero, mai l'identificativo interno se il lotto c'è). */
export const lotLabel = (state: State, id: string) => lotOf(state, id)?.code ?? id.slice(0, 8);
/**
 * Cartoni stornati del lotto su una pedana (D1, terzo giro): sc, oppure tutte le righe per le pedane con st e senza sc
 * (stati di prova di prima). Mai più delle righe.
 */
export function stornoOf(p: Pick<CellPallet, 'st' | 'sc' | 'r'>, lotId: string): number {
  if (p.st === undefined) return 0;
  const have = p.r.find(([id]) => id === lotId)?.[1] ?? 0;
  const sc = p.sc === undefined ? have : (p.sc.find(([id]) => id === lotId)?.[1] ?? 0);
  return Math.max(0, Math.min(have, sc));
}
// Ricontrollo 89c, difetto 1 dei dati: le candidate «da confermare» (k con q) con st non contano nel blocco effettivo:
// quali siano tornate davvero lo dice la lettura in cella (prova A1-3b-5).
const liveSt = (p: CellPallet) => p.st !== undefined && (p.s === 'c' || p.s === 'n' || (p.s === 'k' && p.q === undefined));
type BlockState = Pick<State, 'lots'> & Partial<Pick<State, 'products' | 'pallets'>>;
const cartonsOf = (state: BlockState, lotId: string, units: number, way: 'up' | 'down') => lotUnitsToCartons({ lots: state.lots, products: state.products ?? [] }, lotId, units, way);
/**
 * Cartoni del lotto stornati da «Non parte più» sulle pedane vive (D1, terzo giro): Σ sc, mai più dei cartoni bloccati del
 * lotto. Sono una parte del blocco: il FERMO resta sulle pedane tutte stornate (stornoFermo).
 */
export function stornoCartons(state: BlockState, lotId: string): number {
  let n = 0;
  for (const p of state.pallets ?? []) if (liveSt(p)) n += stornoOf(p, lotId);
  if (!n) return 0;
  return Math.min(n, cartonsOf(state, lotId, state.lots.find(l => l.id === lotId)?.blocked ?? 0, 'up'));
}
/**
 * Fine del segno st (D1, terzo giro): per ogni lotto senza merce bloccata il lotto esce da tutti gli sc; sc vuoto = via
 * anche st. Un blocco nuovo dopo lo sblocco si conta da zero. Lo chiama il dominio dopo ogni azione, a pedane accese.
 */
export function palletsStornoTidy(state: Pick<State, 'lots' | 'pallets'> & Partial<Pick<State, 'palletCfg'>>): void {
  // Revisione 89d, gruppo u1: la rete del lotto finisce quando il lotto non c'è più o non ha più merce bloccata.
  const cfg = state.palletCfg;
  if (cfg?.sv) { const sv = cfg.sv.filter(x => (state.lots.find(l => l.id === x.l)?.blocked ?? 0) > 0); if (sv.length) cfg.sv = sv; else delete cfg.sv; }
  for (const p of state.pallets ?? []) {
    if (p.st === undefined) continue;
    const sc = (p.sc ?? p.r).map(([id]) => [id, stornoOf(p, id)] as [string, number])
      .filter(([id, k]) => k > 0 && (state.lots.find(l => l.id === id)?.blocked ?? 0) > 0);
    if (sc.length) p.sc = sc; else { delete p.st; delete p.sc; }
  }
}
/**
 * Revisione PR #89 (M4, decisione del 17/12 notte, da confermare con Teo): un solo posto per la regola del blocco.
 * 'parziale' = 0 < blocked < quantity (avviso giallo, 2 bip, nessun FERMO); 'tutto' = blocked >= quantity (FERMO rosso).
 * D1: conta il blocco effettivo, cioè senza i cartoni stornati (sc), che hanno il loro FERMO o il loro avviso: così il
 * FERMO non cade sulla pedana buona. Senza pedane stornate il risultato è quello di prima.
 */
export function lotBlock(state: BlockState, lotId: string): 'no' | 'parziale' | 'tutto' {
  const lot = state.lots.find(l => l.id === lotId);
  const b = lot?.blocked ?? 0;
  if (!(b > 0)) return 'no';
  const st = stornoCartons(state, lotId);
  if (!st) return b >= (lot?.quantity ?? 0) ? 'tutto' : 'parziale';
  const eb = cartonsOf(state, lotId, b, 'up') - st;
  if (eb <= 0) return 'no';
  return eb >= cartonsOf(state, lotId, lot?.quantity ?? 0, 'down') - st ? 'tutto' : 'parziale';
}
/** Cartoni bloccati del lotto, per eccesso (6 unità con 12 per cartone = 1 cartone), meno quelli stornati (D1). */
export function blockedCartons(state: Pick<State, 'lots' | 'products'> & Partial<Pick<State, 'pallets'>>, lotId: string): number {
  return Math.max(0, lotUnitsToCartons(state, lotId, state.lots.find(l => l.id === lotId)?.blocked ?? 0, 'up') - stornoCartons(state, lotId));
}
/** Avviso giallo della pedana: il primo lotto bloccato in parte fra le sue righe, oppure undefined. */
export function partBlockedWarn(state: State, rows: [string, number][]): string | undefined {
  const row = rows.find(([id, n]) => n > 0 && lotBlock(state, id) === 'parziale');
  return row ? PEDANE.partBlocked(blockedCartons(state, row[0])) : undefined;
}
/**
 * FERMO della pedana tornata da «Non parte più» (D1, terzo giro): solo se TUTTE le sue righe sono stornate e un lotto
 * stornato ha ancora merce bloccata. Una pedana stornata solo in parte segue la regola delle miste (stornoWarn).
 */
export function stornoFermo(state: Pick<State, 'lots'> & Partial<Pick<State, 'palletCfg'>>, p: Pick<CellPallet, 'st' | 'sc' | 's' | 'r'> & Partial<Pick<CellPallet, 'c'>>): string | undefined {
  const rete = reteFermo(state, p);
  if (rete) return rete;
  if (p.st === undefined || !(p.s === 'c' || p.s === 'n' || p.s === 'k')) return;
  const live = p.r.filter(([, n]) => n > 0);
  if (!live.length || live.some(([id, n]) => stornoOf(p, id) < n)) return;
  return live.some(([id]) => (state.lots.find(l => l.id === id)?.blocked ?? 0) > 0) ? PEDANE.stornoFermo(p.st) : undefined;
}
/**
 * Revisione 89d, gruppo u1 (ALTO del reparto): rete di sicurezza del lotto. Merce tornata con «Non parte più» che il
 * gestionale non sa su quale pedana stia (palletCfg.sv, nata in palletsNotLeft): FERMO su ogni candidata in cella, senza
 * posto o in uscita, finché il lotto ha merce bloccata. Dipende solo dai codici (mai dalle righe di adesso né da eu o q),
 * così vale qualunque sia la strada da cui la pedana è tornata. Con w, FERMO su ogni pedana con il lotto.
 * Prove: tests/rev89d-u1-casi.test.ts e tests/rev89d-u1-proprieta.test.ts.
 */
export function reteFermo(state: Pick<State, 'lots'> & Partial<Pick<State, 'palletCfg'>>, p: Pick<CellPallet, 's' | 'r'> & Partial<Pick<CellPallet, 'c' | 'o' | 't'>>): string | undefined {
  return reteOf(state, p)?.why;
}
/**
 * Correzione 4 89f (FERMO falsi all'uscita, caso X5 del reparto): con w una pedana caricata (k) per un altro ordine e mai
 * toccata dopo la partenza stornata (t della pedana prima di t della rete) non può avere merce tornata da quel camion: non è
 * nella rete. Vale solo per w (con il codice nella rete resta FERMO) e solo con le due ore del server. Prova W-34d (tabella, riga 25).
 */
export const cleanBefore = (x: Pick<PalletStorno, 'o' | 't' | 'w' | 'c' | 'cw'>, p: Partial<Pick<CellPallet, 's' | 'o' | 't' | 'c'>>) =>
  x.w === true && p.s === 'k' && p.o !== undefined && p.o !== x.o && !!x.t && !!p.t && p.t < x.t && (p.c === undefined || !x.c.includes(p.c) || !!x.cw?.includes(p.c));
/** La voce della rete che ferma la pedana (w = la rete è su tutte le pedane del lotto) e il motivo; notOf = salta le reti di quell'ordine. */
export function reteOf(state: Pick<State, 'lots'> & Partial<Pick<State, 'palletCfg'>>, p: Pick<CellPallet, 's' | 'r'> & Partial<Pick<CellPallet, 'c' | 'o' | 't'>>, notOf?: string): { why: string; w: boolean; lot: string; e: number } | undefined {
  const cfg = state.palletCfg;
  if (cfg?.on !== true || !cfg.sv?.length || !(p.s === 'c' || p.s === 'n' || p.s === 'k')) return;
  const live = (x: PalletStorno) => (state.lots.find(l => l.id === x.l)?.blocked ?? 0) > 0;
  const E = cfg.sv.find(x => live(x) && x.o !== notOf && ((p.c !== undefined && x.c.includes(p.c)) || (x.w === true && p.r.some(([id, n]) => id === x.l && n > 0))) && !cleanBefore(x, p));
  return E ? { why: PEDANE.stornoFermo(E.e), w: E.w === true, lot: E.l, e: E.e } : undefined;
}
/**
 * Avviso giallo della pedana con dentro solo una parte di cartoni stornati (D1, terzo giro, regola delle miste di M4):
 * «N cartoni di questo lotto sono bloccati: chiedi all'ufficio quali separare», N = cartoni stornati sulla pedana, mai più
 * dei cartoni bloccati del lotto (collaudo 89c, difetto 5: blocco sceso sotto N; prova D1t-23). Lo dicono la cella, il
 * carico e Pedane da sistemare (prova D1t-22).
 */
export function stornoWarn(state: BlockState, p: Pick<CellPallet, 'st' | 'sc' | 's' | 'r'>): string | undefined {
  if (p.st === undefined || stornoFermo(state, p)) return;
  const row = p.r.find(([id, n]) => n > 0 && stornoOf(p, id) > 0 && (state.lots.find(l => l.id === id)?.blocked ?? 0) > 0);
  if (!row) return;
  return PEDANE.partBlocked(Math.min(stornoOf(p, row[0]), cartonsOf(state, row[0], state.lots.find(l => l.id === row[0])?.blocked ?? 0, 'up')));
}
const isBlocked = (state: State, id: string) => lotBlock(state, id) === 'tutto';
const productsOf = (state: State, rows: [string, number][]) => new Set(rows.map(([id]) => lotOf(state, id)?.productId ?? `?${id}`));
const find = (state: State, code: string) => state.pallets?.find(p => p.c === code);
/**
 * Codice della pedana letto dall'iPad (caso 34, parte di P5): la pistola può scrivere minuscole, spazi o un a capo.
 * Si toglie solo questo; prefissi, codici tagliati o posti restano non validi (mai indovinare una lettura).
 */
export function palletCodeOf(raw: string): string {
  const code = typeof raw === 'string' ? raw.replace(/\s+/g, '').toUpperCase() : '';
  return PALLET_CODE.test(code) ? code : raw;
}
const asAction = (a: MoveAction | FixAction | ConfirmAction | UndoAction) => a as unknown as PalletAction;

/** Righe di un lotto bloccato sulla pedana (FERMO, caso 21). */
export function blockedRows(state: State, p: Pick<CellPallet, 'r'>): [string, number][] {
  return p.r.filter(([id, n]) => n > 0 && isBlocked(state, id));
}

/** Testo del FERMO di una pedana letta (3 bip), oppure undefined. */
export function palletFermo(state: State, code: string): string | undefined {
  const p = find(state, code);
  if (!p || p.s === 'x' || p.s === 'z' || p.s === 'b') return;
  const row = blockedRows(state, p)[0];
  return row ? SPOSTA.fermo(row[1], lotLabel(state, row[0])) : undefined;
}

/** Avviso giallo per righe miste: lotti diversi dello stesso articolo, oppure articoli diversi (Pedane miste da sciogliere). */
export function mixedWarning(state: State, rows: [string, number][]): string | undefined {
  const live = rows.filter(([, n]) => n > 0);
  if (new Set(live.map(([id]) => id)).size < 2) return;
  return productsOf(state, live).size > 1 ? SPOSTA.mixedProducts : SPOSTA.olderOnTop;
}

/** Intera / resto / mista, calcolata dal gestionale (nessuno la sceglie). */
export function palletKindName(state: State, p: Pick<CellPallet, 'r'>): string {
  const live = p.r.filter(([, n]) => n > 0);
  if (new Set(live.map(([id]) => id)).size > 1) return PEDANE.mixed;
  const lot = live[0] ? lotOf(state, live[0][0]) : undefined;
  const product = lot ? state.products.find(x => x.id === lot.productId) : undefined;
  return total(p) >= palletRule(product ?? {}).perPallet ? PEDANE.whole : PEDANE.rest;
}

/** Righe dopo lo spostamento (senza toccare lo stato): togli da `from`, aggiungi a `to`, stesso lotto sulla stessa riga. */
function moveRows(from: [string, number][], to: [string, number][], n: number, lot?: string): { from: [string, number][]; to: [string, number][] } {
  const src = from.map(([id, k]) => [id, k] as [string, number]);
  const dst = to.map(([id, k]) => [id, k] as [string, number]);
  const add = (id: string, k: number) => { const row = dst.find(r => r[0] === id); if (row) row[1] += k; else dst.push([id, k]); };
  if (lot !== undefined) { const row = src.find(r => r[0] === lot)!; row[1] -= n; add(lot, n); }
  else for (const row of src) { if (row[1] > 0) add(row[0], row[1]); row[1] = 0; }
  return { from: src.filter(([, k]) => k > 0), to: dst.filter(([, k]) => k > 0) };
}

type Plan = { ok: true; n: number; lot?: string; fermo?: string; warn?: string; rest: number; after: number; closes: boolean } | { ok: false; bip: 1 | 2 | 3; why: string; ask?: string };

/** Le regole di Sposta cartoni, uguali sull'iPad (planMove) e nel server (applyMove). */
function rules(state: State, fromCode: string, toCode: string, cartons?: number, lot?: string): Plan {
  const src = find(state, fromCode);
  const dst = find(state, toCode);
  if (!src || !dst) return { ok: false, bip: 2, why: PEDANE.errPallet };
  if (src.s === 'b') return { ok: false, bip: 2, why: PEDANE.firstPallet };
  if (src.c === dst.c) return { ok: false, bip: 2, why: SPOSTA.same };
  // Caso 9: la stessa coppia letta di nuovo dopo «Tutta» = nessuna seconda azione. Caso 11: DA già chiusa.
  if (src.s === 'z') return src.why === dst.c ? { ok: false, bip: 1, why: SPOSTA.alreadyIn(src.c, dst.c) } : { ok: false, bip: 2, why: SPOSTA.closedInto(src.c, src.why) };
  if (src.s === 'x') return { ok: false, bip: 2, why: SPOSTA.gone(src.c) };
  if (dst.s === 'z') return { ok: false, bip: 2, why: SPOSTA.closedInto(dst.c, dst.why) };
  if (dst.s === 'x') return { ok: false, bip: 2, why: SPOSTA.gone(dst.c) };
  // Da o verso una pedana in uscita decide il carico guidato (P6: planLoad, e checkLoad nel server).
  if (src.s === 'k') return { ok: false, bip: 2, why: SPOSTA.outgoing(src.c) };
  if (dst.s === 'k') return { ok: false, bip: 2, why: SPOSTA.outgoing(dst.c) };
  // Revisione 89d, gruppo u1: da o verso una candidata della rete del lotto niente si sposta (nessuna eredità dei segni).
  const rete = reteFermo(state, src) ?? reteFermo(state, dst);
  if (rete) return { ok: false, bip: 3, why: rete };
  const have = total(src);
  if (have <= 0 || cartons === 0) return { ok: false, bip: 2, why: SPOSTA.zero };
  if (cartons !== undefined && (!Number.isSafeInteger(cartons) || cartons < 0)) return { ok: false, bip: 2, why: SPOSTA.zero };
  if (lot !== undefined && !src.r.some(([id, k]) => id === lot && k > 0)) return { ok: false, bip: 2, why: SPOSTA.whichLot, ask: SPOSTA.whichLot };
  const blocked = blockedRows(state, src);
  const toNew = dst.s === 'b';
  // Caso 21: lotto bloccato sulla pedana letta. Verso un foglio PEDANA NUOVA si propone di togliere proprio quel lotto.
  if (blocked.length && toNew && lot === undefined && cartons === undefined) lot = blocked[0][0];
  const live = src.r.filter(([, k]) => k > 0);
  if (lot === undefined && live.length === 1) lot = live[0][0];
  const max = lot !== undefined ? src.r.find(([id]) => id === lot)![1] : have;
  const n = cartons ?? max;
  // Pedana mista, solo una parte e nessun lotto scelto: si chiede di che lotto (mai indovinare).
  if (lot === undefined && n !== have) return { ok: false, bip: 2, why: SPOSTA.whichLot, ask: SPOSTA.whichLot };
  if (n > max) return { ok: false, bip: 2, why: SPOSTA.tooMany(max) };
  // Correzione u1 (collaudo 89d, difetto 1, prova U21): da una pedana con solo una parte del lotto stornata non si sposta
  // una parte di quel lotto: il magazziniere non distingue i cartoni dello stesso lotto, quindi non si sa dove vadano i
  // cartoni stornati. FERMO, niente si muove; tutto il lotto (o tutta la pedana) sì, perché il segno lo segue intero.
  if (lot !== undefined && (lotOf(state, lot)?.blocked ?? 0) > 0) {
    const sto = stornoOf(src, lot);
    if (sto > 0 && sto < max && n < max) return { ok: false, bip: 3, why: PEDANE.partBlockedLot(sto, lotLabel(state, lot)) };
  }
  const moving = lot !== undefined ? [lot] : live.map(([id]) => id);
  const movesBlocked = moving.some(id => isBlocked(state, id));
  const fermoSrc = blocked[0] ? SPOSTA.fermo(blocked[0][1], lotLabel(state, blocked[0][0])) : undefined;
  // Un lotto bloccato non va su un'altra pedana: solo su un foglio PEDANA NUOVA (al posto BLOCCATI).
  if (movesBlocked && !toNew) return { ok: false, bip: 3, why: fermoSrc! };
  if (!toNew && blockedRows(state, dst).length) return { ok: false, bip: 3, why: SPOSTA.fermoOnto(dst.c) };
  const rows = moveRows(src.r, dst.r, n, lot);
  const warn = partBlockedWarn(state, moving.map(id => [id, 1] as [string, number])) ?? mixedWarning(state, rows.to);
  return { ok: true, n, ...(lot !== undefined ? { lot } : {}), ...(movesBlocked && fermoSrc ? { fermo: fermoSrc } : {}), ...(warn ? { warn } : {}),
    rest: have - n, after: total({ r: rows.to }), closes: rows.from.length === 0 };
}

/** Cosa scrivere e fare dopo, nella riga «Dopo:» (frasi separate da « · »). */
function afterText(src: CellPallet, dst: CellPallet, plan: Extract<Plan, { ok: true }>): string {
  const out: string[] = [plan.closes ? SPOSTA.toss(src.c) : SPOSTA.write(plan.rest, src.c)];
  out.push(dst.s === 'b' || plan.warn ? SPOSTA.writeRows(dst.c) : SPOSTA.write(plan.after, dst.c));
  if (dst.s === 'b') out.push(SPOSTA.putNew(dst.c));
  return out.join(' · ');
}

/**
 * Sposta cartoni: da = pedana da cui togli, verso = dove metti (pedana o foglio PEDANA NUOVA). Senza `cartons` propone
 * «Tutta» (tutti i cartoni del lotto, o tutta la pedana). `lot` = lotto da spostare per le pedane miste.
 */
export function planMove(state: State, fromRead: string, toRead: string, cartons?: number, lot?: string): Step {
  const from = palletCodeOf(fromRead), to = palletCodeOf(toRead);
  const plan = rules(state, from, to, cartons, lot);
  if (!plan.ok) {
    const card: MoveCard = { kind: plan.bip === 3 ? 'fermo' : 'vuota', title: plan.why, code: from, why: plan.why };
    return { card, bip: plan.bip, dopo: plan.bip === 1 ? PEDANE.readWhere : plan.ask ?? PEDANE.readAgain, ...(plan.ask ? { ask: plan.ask } : {}), reads: [] };
  }
  const src = find(state, from)!; const dst = find(state, to)!;
  const action: MoveAction = { type: 'pallet.move', from, to, n: plan.n, ...(plan.lot !== undefined ? { lot: plan.lot } : {}) };
  const card: MoveCard = { kind: plan.fermo ? 'fermo' : 'pedana', title: plan.fermo ?? String(plan.n), code: to, n: plan.n, ...(dst.l ? { place: dst.l } : {}), ...(plan.fermo ? { why: plan.fermo } : {}), ...(plan.warn ? { warn: plan.warn } : {}) };
  const partWarn = !plan.fermo && plan.lot !== undefined ? partBlockedWarn(state, [[plan.lot, 1]]) : !plan.fermo ? partBlockedWarn(state, src.r) : undefined;
  return { card, action: asAction(action), bip: plan.fermo ? 3 : partWarn ? 2 : 1, dopo: afterText(src, dst, plan), ask: plan.warn ?? SPOSTA.toConfirm, reads: [] };
}

type Done = { detail: string; read?: PalletRead } | { error: string };

function cleanRead(raw: unknown): PalletRead | undefined | string {
  if (raw === undefined) return;
  const r = normalizeRead(raw);
  return typeof r === 'string' ? PEDANE.errRead : r;
}

/** Sposta cartoni nel server. Cambia solo righe, stato, giorno, ok e ultima lettura delle due pedane; mai Lot.quantity. */
export function applyMove(state: State, action: MoveAction, now: string): Done {
  if (typeof action.from !== 'string' || typeof action.to !== 'string' || !PALLET_CODE.test(action.from) || !PALLET_CODE.test(action.to)) return { error: PEDANE.errCode };
  if (typeof action.n !== 'number' || !Number.isSafeInteger(action.n) || action.n <= 0) return { error: SPOSTA.zero };
  if (action.lot !== undefined && typeof action.lot !== 'string') return { error: SPOSTA.whichLot };
  const read = cleanRead(action.read);
  if (typeof read === 'string') return { error: read };
  const plan = rules(state, action.from, action.to, action.n, action.lot);
  if (!plan.ok) return { error: plan.why };
  const src = find(state, action.from)!; const dst = find(state, action.to)!;
  const day = todayRome(now);
  const rows = moveRows(src.r, dst.r, plan.n, plan.lot);
  const wasNew = dst.s === 'b';
  const srcBefore = src.r.map(([id, k]) => [id, k] as [string, number]); const dstBefore = dst.r.map(([id, k]) => [id, k] as [string, number]);
  const srcSc0 = src.sc; const srcSt = src.st;
  src.r = rows.from; dst.r = rows.to; src.d = day; dst.d = day;
  if (plan.closes) { src.s = 'z'; src.why = dst.c; delete src.l; delete src.ok; }
  if (wasNew) { dst.s = 'n'; delete dst.why; if (state.palletCfg && state.palletCfg.blank > 0) state.palletCfg.blank -= 1; }
  // D1 (terzo giro): il segno segue solo i cartoni stornati spostati. Si spostano prima quelli: m = min(spostati, sc).
  if (src.st !== undefined) {
    const was = new Map(srcBefore.map(([id, k]) => [id, k] as const));
    const srcSc: [string, number][] = []; const dstSc = new Map((dst.st !== undefined ? dst.sc ?? dstBefore : []).map(([id]) => [id, stornoOf({ st: dst.st, sc: dst.sc, r: dstBefore }, id)] as [string, number]));
    let moved = false;
    for (const [id] of srcBefore) {
      const sc = stornoOf({ st: src.st, sc: srcSc0, r: srcBefore }, id);
      const m = Math.min(Math.max(0, (was.get(id) ?? 0) - (src.r.find(([x]) => x === id)?.[1] ?? 0)), sc);
      if (sc - m > 0) srcSc.push([id, sc - m]);
      if (m > 0) { dstSc.set(id, (dstSc.get(id) ?? 0) + m); moved = true; }
    }
    if (srcSc.length) src.sc = srcSc; else { delete src.st; delete src.sc; }
    if (moved) { dst.st = dst.st ?? srcSt; dst.sc = [...dstSc].filter(([, k]) => k > 0); }
  }
  if (action.ok === true) delete dst.ok; else dst.ok = false;
  // Sesto giro 89f: i cartoni di una pedana tornata dal camion portano con sé il registro dei ritorni (W-2, W-3).
  copyBack(state, src.c, dst.c, day);
  if (read) touchRead(state, { ...read, code: dst.c });
  const lot = plan.lot !== undefined ? lotLabel(state, plan.lot) : undefined;
  const parts = [SPOSTA.moved(plan.n, src.c, dst.c, lot)];
  if (plan.closes) parts.push(SPOSTA.closedDetail(src.c, dst.c));
  if (plan.fermo) parts.push(plan.fermo);
  if (plan.warn) parts.push(plan.warn);
  return { detail: parts.join('. ') + '.', ...(read ? { read } : {}) };
}

/**
 * «Non è così»: i cartoni contati sulla pedana sono `n`. In meno: si toglie dal lotto della pedana (o da `lot` se è
 * mista); quelli tolti sono «senza pedana» per Pedane da sistemare (caso 15). In più: serve il lotto (`lot`), oppure
 * «Non so» (`unknown`): le righe restano quelle e la pedana resta da controllare in Pedane da sistemare (caso 30).
 * Dopo un «Non so», un «Non è così» con il conto certo (in meno, in più con il lotto, o uguale a quello scritto) toglie il
 * segno: la pedana è stata ricontata (collaudo P7, difetto 2; prove in tests/pallets-issues.test.ts, «rimedio caso 30»).
 * Vale anche per il «Non so» con cartoni in meno su una mista (prove «rimedio «Non so» in meno sulla mista»).
 * Mai Lot.quantity.
 */
export function applyFix(state: State, action: FixAction, now: string): Done {
  if (typeof action.code !== 'string' || !PALLET_CODE.test(action.code)) return { error: PEDANE.errCode };
  if (typeof action.n !== 'number' || !Number.isSafeInteger(action.n) || action.n < 0 || action.n > 10_000) return { error: PEDANE.errRead };
  const read = cleanRead(action.read);
  if (typeof read === 'string') return { error: read };
  const p = find(state, action.code);
  if (!p) return { error: PEDANE.errPallet };
  if (p.s !== 'c' && p.s !== 'n') return { error: p.s === 'z' ? SPOSTA.closedInto(p.c, p.why) : p.s === 'x' ? SPOSTA.gone(p.c) : p.s === 'k' ? SPOSTA.outgoing(p.c) : PEDANE.firstPallet };
  const wasUnknown = p.ok === false && typeof p.why === 'string' && (p.why.endsWith(DONT_KNOW_TAIL) || p.why.endsWith(DONT_KNOW_LESS_TAIL));
  const before = total(p);
  const delta = action.n - before;
  if (delta === 0 && (!wasUnknown || action.unknown === true)) return { error: SPOSTA.noChange };
  const live = p.r.filter(([, k]) => k > 0);
  let note: string;
  let counted = true;
  if (delta === 0) {
    note = SPOSTA.recounted;
  } else if (delta < 0 && action.n === 0 && (action.lot === undefined || (live.length === 1 && live[0][0] === action.lot))) {
    // Zero cartoni: tutti i lotti della pedana sono «senza pedana», nessun lotto da scegliere (un lotto mandato insieme
    // a 0 su una mista non si indovina: va per la strada normale e il server chiede o rifiuta).
    note = live.map(([id, k]) => SPOSTA.noPallet(lotLabel(state, id), k)).join('. ');
    p.r = []; p.s = 'z'; p.why = SPOSTA.empty; delete p.l; delete p.ok;
  } else if (delta < 0) {
    const lot = action.lot ?? (live.length === 1 ? live[0][0] : undefined);
    const row = lot !== undefined ? p.r.find(([id]) => id === lot) : undefined;
    if (!row && action.unknown === true && action.lot === undefined) {
      // «Non so» con cartoni in meno su una pedana mista: righe uguali, pedana da controllare (come il caso 30).
      p.ok = false; p.why = SPOSTA.dontKnowLess(-delta);
      note = p.why;
      counted = false;
    } else {
      if (!row) return { error: SPOSTA.whichLotLess(-delta) };
      if (row[1] + delta < 0) return { error: SPOSTA.tooMany(row[1]) };
      row[1] += delta;
      p.r = p.r.filter(([, k]) => k > 0);
      note = SPOSTA.noPallet(lotLabel(state, row[0]), -delta);
      if (!p.r.length) { p.s = 'z'; p.why = SPOSTA.empty; delete p.l; delete p.ok; }
    }
  } else if (action.unknown === true) {
    p.ok = false; p.why = SPOSTA.dontKnowWhy(delta);
    note = p.why;
    counted = false;
  } else {
    if (typeof action.lot !== 'string' || !lotOf(state, action.lot)) return { error: SPOSTA.whichLotMore(delta) };
    if (isBlocked(state, action.lot) || (p.r.some(([id]) => id !== action.lot) && blockedRows(state, p).length)) return { error: SPOSTA.fermoOnto(p.c) };
    const row = p.r.find(([id]) => id === action.lot);
    if (row) row[1] += delta; else p.r.push([action.lot, delta]);
    note = mixedWarning(state, p.r) ?? SPOSTA.write(action.n, p.c);
    joinBack(state, p.c, action.lot);
    const net = joinNet(state, p.c, action.lot);
    if (net !== undefined) note += `. ${PEDANE.stornoFermo(net)}`;
  }
  if (wasUnknown && counted && p.s !== 'z') { delete p.ok; delete p.why; }
  p.d = todayRome(now);
  if (read) touchRead(state, { ...read, code: p.c });
  return { detail: `${SPOSTA.fixed(p.c, before, action.n)}. ${note}.`, ...(read ? { read } : {}) };
}

/**
 * Correzione finale 89d (avversario finale, difetto 1, prove U26 e U26b in tests/rev89d-fin-casi.test.ts): con la rete
 * del lotto attiva (palletCfg.sv, merce tornata che il gestionale non sa dove sia) i cartoni del lotto aggiunti a mano con
 * «Non è così» possono essere proprio quelli tornati: la pedana entra nella rete (FERMO) finché l'ufficio non sblocca il
 * lotto. Nel dubbio FERMO. Restituisce l'uscita della rete, oppure undefined.
 */
function joinNet(state: State, code: string, lotId: string): number | undefined {
  const cfg = state.palletCfg;
  if (cfg?.on !== true || !cfg.sv?.length || !((lotOf(state, lotId)?.blocked ?? 0) > 0)) return;
  let e: number | undefined;
  for (const x of cfg.sv) if (x.l === lotId) { if (!x.c.includes(code)) x.c = [...x.c, code].sort(); e ??= x.e; }
  return e;
}

/**
 * Domanda della scheda dopo «Non è così» (casi 15 e 30): undefined se il server non ha niente da chiedere, altrimenti la
 * domanda e i lotti che si possono scegliere; «Non so» c'è sempre (FixAction.unknown). In meno: solo i lotti della pedana
 * con abbastanza cartoni. In più: i lotti della pedana, nessuno se c'è un lotto bloccato (FERMO).
 */
export function fixChoice(state: State, read: string, n: number): { ask: string; lots: { id: string; label: string }[] } | undefined {
  const p = find(state, palletCodeOf(read));
  if (!p || !Number.isSafeInteger(n) || n < 0) return;
  const delta = n - total(p);
  const live = p.r.filter(([, k]) => k > 0);
  if (delta === 0 || n === 0 || (delta < 0 && live.length === 1)) return;
  const pickable = delta < 0 ? live.filter(([, k]) => k >= -delta) : blockedRows(state, p).length ? [] : live;
  return { ask: delta < 0 ? SPOSTA.whichLotLess(-delta) : SPOSTA.whichLotMore(delta), lots: pickable.map(([id]) => ({ id, label: lotLabel(state, id) })) };
}

/**
 * OK sulla scheda dopo Sposta cartoni: la pedana non è più «da confermare». Una pedana con «Non so» (caso 30) resta da
 * controllare: la sistema l'ufficio in Pedane da sistemare, non l'OK della cella.
 */
export function applyConfirm(state: State, action: ConfirmAction): Done {
  if (typeof action.code !== 'string' || !PALLET_CODE.test(action.code)) return { error: PEDANE.errCode };
  const p = find(state, action.code);
  if (!p) return { error: PEDANE.errPallet };
  if (p.ok !== false) return { error: SPOSTA.noChange };
  if (p.why && p.s !== 'z') return { error: p.why };
  delete p.ok;
  return { detail: SPOSTA.confirmed(p.c, total(p)) + '.' };
}

// u (ultima lettura) e t (ora del server del gesto) non sono il gesto: l'iPad non li conosce.
const strip = (p: CellPallet) => { const { u: _u, t: _t, ...rest } = p; return JSON.stringify(rest); };

/** Pedane prima di un gesto (revisione PR #89): servono a stampGesture per sapere quali ha cambiato. */
export function palletSnap(state: Pick<State, 'pallets'>): Map<string, string> {
  return new Map((state.pallets ?? []).map(p => [p.c, snapOf(p)]));
}
/**
 * Ora del server (t) sulle pedane cambiate dal gesto: «Annulla l'ultima» misura i 2 minuti da qui (applyUndo). Il solo
 * segno «da confermare» (q) tolto a una candidata non è un gesto su quella pedana (A1, secondo giro): t resta l'ora del
 * carico, che serve a «caricata ma non partita» (notLeftIssues).
 */
export function stampGesture(state: Pick<State, 'pallets'>, before: Map<string, string>, now: string): void {
  for (const p of state.pallets ?? []) if (before.get(p.c) !== snapOf(p)) p.t = now;
}
const snapOf = (p: CellPallet) => { const { u: _u, t: _t, q: _q, ...rest } = p; return JSON.stringify(rest); };

/** Prepara «Annulla l'ultima» sull'iPad: le pedane come erano prima (`prev`) e come sono dopo il gesto (`cur`). */
export function undoAction(prev: CellPallet[], cur: CellPallet[], at: string): PalletAction {
  return asAction({ type: 'pallet.undo', at, prev: structuredClone(prev), cur: structuredClone(cur) });
}

/**
 * Il server rifà il gesto: da `prev` uno Sposta cartoni vero (stesse regole di applyMove) deve dare proprio `cur`.
 * Così un «prima» inventato dall'iPad (cartoni dal nulla, lotto cambiato, pedana partita o in uscita riaperta) non passa
 * (collaudo P5 R1 e R1b). Ritorna true se `prev` → `cur` è uno Sposta cartoni possibile.
 */
function isMoveOf(state: State, prev: CellPallet[], cur: CellPallet[], now: string): boolean {
  if (prev.length === 1 && cur.length === 1) {
    // Metti al posto (caso 17): stessa pedana, stessi cartoni, cambia solo il posto.
    const a = prev[0], b = cur[0];
    return (a.s === 'c' || a.s === 'n') && b.s === 'c' && typeof b.l === 'string' && b.l !== a.l && JSON.stringify(a.r) === JSON.stringify(b.r);
  }
  if (prev.length !== 2) return false;
  const byLot = (rows: [string, number][]) => new Map(rows.map(([id, k]) => [id, k] as const));
  for (const [i, j] of [[0, 1], [1, 0]]) {
    const src = prev[i], dst = prev[j];
    const after = cur.find(p => p.c === src.c)!;
    const was = byLot(src.r), left = byLot(after.r);
    const gone = [...was].filter(([id, k]) => k > (left.get(id) ?? 0));
    if (!gone.length) continue;
    const n = gone.reduce((t, [id, k]) => t + k - (left.get(id) ?? 0), 0);
    const lot = gone.length === 1 ? gone[0][0] : undefined;
    // Stato di prova con le due pedane com'erano: lotti e articoli veri, niente scritto nello stato vero.
    const trial = { ...state, palletCfg: state.palletCfg ? { ...state.palletCfg } : undefined,
      pallets: (state.pallets ?? []).map(p => p.c === src.c ? structuredClone(src) : p.c === dst.c ? structuredClone(dst) : p) } as State;
    if ('error' in applyMove(trial, { type: 'pallet.move', from: src.c, to: dst.c, n, ...(lot !== undefined ? { lot } : {}) }, now)) continue;
    const same = (a: CellPallet, b: CellPallet) => { const { d: _d, ok: _o, u: _u, t: _t, ...x } = a; const { d: _e, ok: _p, u: _v, t: _w, ...y } = b; return JSON.stringify(x, Object.keys(x).sort()) === JSON.stringify(y, Object.keys(y).sort()); };
    if (cur.every(c => same(trial.pallets!.find(p => p.c === c.c)!, c))) return true;
  }
  return false;
}

/**
 * «Annulla l'ultima» nel server (caso 17): solo uno Sposta cartoni (due pedane; «Non è così» si corregge con un altro
 * «Non è così», che resta nello storico), solo entro 2 minuti dal gesto, solo se le pedane sono ancora come le ha
 * lasciate il gesto (nessuno le ha cambiate dopo) e solo se da `prev` lo stesso gesto rifatto dal server dà `cur`
 * (isMoveOf). Mai Lot.quantity.
 */
export function applyUndo(state: State, action: UndoAction, now: string): Done {
  if (typeof action.at !== 'string' || Number.isNaN(Date.parse(action.at)) || !Array.isArray(action.prev) || !Array.isArray(action.cur)) return { error: PEDANE.errRead };
  // Revisione PR #89: l'età del gesto si misura dall'ora del server scritta sulle pedane (t); action.at (ora dell'iPad)
  // vale solo per le pedane di prima, senza t.
  if (!action.prev.length || action.prev.length > 50 || action.prev.length !== action.cur.length) return { error: PEDANE.errRead };
  if (checkPalletShape({ pallets: action.prev }) || checkPalletShape({ pallets: action.cur })) return { error: PEDANE.errRead };
  if (action.prev.map(p => p.c).sort().join() !== action.cur.map(p => p.c).sort().join()) return { error: PEDANE.errRead };
  // L'iPad può mandare più pedane del gesto: contano solo quelle che il gesto ha cambiato (stesse a parte l'ultima lettura).
  const changed = new Set(action.cur.filter(c => strip(c) !== strip(action.prev.find(p => p.c === c.c)!)).map(c => c.c));
  action = { ...action, prev: action.prev.filter(p => changed.has(p.c)), cur: action.cur.filter(p => changed.has(p.c)) };
  // Secondo giro (basso): l'ora del gesto si legge solo sulle pedane che il gesto ha cambiato, dopo il filtro: una pedana
  // in più mandata dall'iPad, con un gesto più recente, non allunga i 2 minuti.
  const stamps = action.cur.map(c => find(state, c.c)?.t).filter((t): t is string => typeof t === 'string' && !Number.isNaN(Date.parse(t)));
  const from = stamps.length ? Math.max(...stamps.map(t => Date.parse(t))) : Date.parse(action.at);
  const age = Date.parse(now) - from;
  if (age > UNDO_LIMIT_MS || age < -5_000) return { error: SPOSTA.undoLate };
  if (!action.prev.length || action.prev.length > 2) return { error: SPOSTA.undoOnlyMove };
  for (const c of action.cur) { const live = find(state, c.c); if (!live || strip(live) !== strip(c)) return { error: SPOSTA.undoChanged }; }
  if (action.prev.some(p => p.r.some(([id]) => !lotOf(state, id)))) return { error: PEDANE.errRead };
  if (!isMoveOf(state, action.prev, action.cur, now)) return { error: SPOSTA.undoOnlyMove };
  for (const prev of action.prev) {
    const i = state.pallets!.findIndex(p => p.c === prev.c);
    const u = state.pallets![i].u;
    const back: CellPallet = structuredClone(prev);
    if (u && (!back.u || back.u < u)) back.u = u;
    // L'ora del gesto annullato resta quella del server (mai quella mandata dall'iPad): un secondo «Annulla» misura da lì.
    const t = state.pallets![i].t; if (t) back.t = t; else delete back.t;
    // Secondo giro (basso): il giorno e i segni dell'uscita restano quelli del server, mai quelli mandati dall'iPad
    // (isMoveOf non li confronta). Con una sola pedana (Metti al posto) anche o, e, q, st e il motivo.
    const live = state.pallets![i];
    if (live.d) back.d = live.d; else delete back.d;
    const keys = action.prev.length === 1 ? (['o', 'e', 'q', 'st', 'sc'] as const) : (['o', 'e', 'q'] as const);
    for (const k of keys) { if (live[k] !== undefined) (back as Record<string, unknown>)[k] = live[k]; else delete back[k]; }
    if (action.prev.length === 1 && back.why !== live.why && back.why !== SEARCH_WHY) { if (live.why !== undefined) back.why = live.why; else delete back.why; }
    if (prev.s === 'b' && state.pallets![i].s !== 'b' && state.palletCfg) state.palletCfg.blank += 1;
    state.pallets![i] = back;
  }
  return { detail: SPOSTA.undone(action.prev.map(p => p.c)) + '.' };
}

/** Azioni dell'ufficio (Pedane da sistemare) e «tolta dal camion» (laboratorio). */
export type OfficeAction = { type: 'pallet.close' | 'pallet.cancel' | 'pallet.revive' | 'pallet.unload'; code: string; why?: string };
const WHY_MAX = 200;

/**
 * Chiudi con un motivo (caso 14: pedana non trovata dopo la conta): la pedana va chiusa e i suoi cartoni diventano
 * «senza pedana» in Pedane da sistemare. Annulla: solo una pedana senza cartoni (foglio PEDANA NUOVA perso o stampato
 * per sbaglio). Riapri: una pedana chiusa torna «senza posto» (vuota: i cartoni si contano con «Non è così»).
 * Tolta dal camion: una pedana in uscita torna in cella così com'è. Mai Lot.quantity (prove in tests/pallets-casi.test.ts).
 */
export function applyOffice(state: State, action: OfficeAction, now: string): Done {
  if (typeof action.code !== 'string' || !PALLET_CODE.test(action.code)) return { error: PEDANE.errCode };
  const p = find(state, action.code);
  if (!p) return { error: PEDANE.errPallet };
  const day = todayRome(now);
  if (action.type === 'pallet.close') {
    const why = typeof action.why === 'string' ? action.why.replace(/\s+/g, ' ').trim().slice(0, WHY_MAX) : '';
    if (why.length < 3) return { error: SPOSTA.closeWhy };
    if (p.s !== 'c' && p.s !== 'n') return { error: p.s === 'z' ? SPOSTA.closedInto(p.c, p.why) : SPOSTA.cannotClose(p.c) };
    const lost = p.r.filter(([, k]) => k > 0).map(([id, k]) => SPOSTA.noPallet(lotLabel(state, id), k));
    p.r = []; p.s = 'z'; p.why = why; p.d = day; delete p.l; delete p.ok;
    return { detail: [SPOSTA.closedOffice(p.c, why), ...lost].join('. ') + '.' };
  }
  if (action.type === 'pallet.cancel') {
    if (p.s === 'z' || p.s === 'x' || p.s === 'k') return { error: SPOSTA.cannotClose(p.c) };
    if (total(p) > 0) return { error: SPOSTA.cancelOnlyEmpty(p.c) };
    if (p.s === 'b' && state.palletCfg && state.palletCfg.blank > 0) state.palletCfg.blank -= 1;
    p.r = []; p.s = 'z'; p.why = SPOSTA.cancelled(p.c); p.d = day; delete p.l; delete p.ok;
    return { detail: SPOSTA.cancelled(p.c) + '.' };
  }
  if (action.type === 'pallet.revive') {
    if (p.s !== 'z') return { error: SPOSTA.cannotRevive(p.c) };
    p.s = 'n'; p.d = day; delete p.why; delete p.l; delete p.ok;
    return { detail: SPOSTA.revived(p.c) + '.' };
  }
  if (p.s !== 'k') return { error: SPOSTA.notOutgoing(p.c) };
  const was = { s: p.s, o: p.o, e: p.e, q: p.q, why: p.why };
  // Sesto giro 89f: una pedana «da confermare» (q), con uscite incerte (eu) o semplice di un ordine già partito poteva
  // essere sul camion: registro dei ritorni (prove W-7, W-10, W-26, W-27; ordine mai partito: niente segno, W-9).
  if (p.o) markReturn(state, p, p.o, day);
  p.s = p.l ? 'c' : 'n'; delete p.o; delete p.eu; p.d = day;
  // A1, secondo giro: una pedana «da confermare» scaricata è in cella: si rifà la regola dell'uscita sulle altre candidate.
  const notes = was.q !== undefined ? (delete p.q, palletRecovered(state, p, was, day)) : [];
  return { detail: [SPOSTA.unloaded(p.c), ...notes].join('. ') + '.' };
}

/** Foglio letto dalla cassetta a fine turno (caso 12): se la pedana ha ancora cartoni, qualcuno l'ha unita senza leggere. */
export function cassettaStep(state: State, read: string): Step {
  const p = find(state, palletCodeOf(read));
  if (!p) return { card: { kind: 'vuota', title: PEDANE.errPallet }, bip: 2, dopo: PEDANE.readAgain, reads: [] };
  const n = total(p);
  if ((p.s === 'c' || p.s === 'n') && n > 0) {
    const title = SPOSTA.whereGone(n, p.c);
    const card: MoveCard = { kind: 'pedana', title, code: p.c, n, why: title };
    return { card, bip: 2, dopo: title, reads: [] };
  }
  return { card: { kind: 'vuota', title: p.s === 'z' ? SPOSTA.closedInto(p.c, p.why) : SPOSTA.status[p.s], code: p.c }, bip: 1, dopo: PEDANE.summary, reads: [] };
}

/** Conta del posto (caso 14): le pedane del posto che non sono state lette diventano «da cercare». */
export function countPlace(state: State, place: string, read: string[]): { code: string; text: string }[] {
  const seen = new Set(read);
  return (state.pallets ?? []).filter(p => p.s === 'c' && p.l === place && !seen.has(p.c)).map(p => ({ code: p.c, text: SPOSTA.toSearch(p.c) }));
}

/** Lotti con più cartoni sulle pedane che in magazzino (caso 16): «conta da rifare», nessun blocco. Legge Lot.quantity, non la cambia. */
export function recountLots(state: State): { lotId: string; extra: number; text: string }[] {
  const sums = new Map<string, number>();
  for (const p of state.pallets ?? []) if (p.s === 'n' || p.s === 'c' || p.s === 'k') for (const [id, n] of p.r) sums.set(id, (sums.get(id) ?? 0) + n);
  const out: { lotId: string; extra: number; text: string }[] = [];
  for (const [id, n] of sums) { const lot = lotOf(state, id); if (lot && n > lot.quantity) out.push({ lotId: id, extra: n - lot.quantity, text: SPOSTA.recount(lot.code) }); }
  return out;
}

/** Riepilogo (caso 33): pedane spostate senza OK (iPad non a vista), da confermare. */
export function toConfirm(state: State): CellPallet[] {
  return (state.pallets ?? []).filter(p => p.ok === false && p.s !== 'z' && p.s !== 'x');
}

/** Dati della scheda della pedana (Magazzino e Cella): solo lettura. */
export type PalletView = {
  code: string; title: string; status: string; kind: string; total: number; place?: string;
  rows: { lot: string; product: string; n: number; blocked: boolean }[];
  fermo?: string; warn?: string; toConfirm: boolean; why?: string; layer: number;
};
export function palletView(state: State, code: string): PalletView | undefined {
  const p = find(state, code);
  if (!p) return;
  const firstLot = p.r[0] ? lotOf(state, p.r[0][0]) : undefined;
  const product = firstLot ? state.products.find(x => x.id === firstLot.productId) : undefined;
  const fermo = palletFermo(state, code);
  const warn = mixedWarning(state, p.r);
  return {
    code: p.c, title: SPOSTA.title(p.c), status: SPOSTA.status[p.s], kind: p.s === 'b' ? PEDANE.newPallet : palletKindName(state, p), total: total(p),
    ...(p.l ? { place: p.l } : {}),
    rows: p.r.map(([id, n]) => ({ lot: lotLabel(state, id), product: state.products.find(x => x.id === lotOf(state, id)?.productId)?.name ?? '', n, blocked: isBlocked(state, id) })),
    ...(fermo ? { fermo } : {}), ...(warn ? { warn } : {}),
    toConfirm: p.ok === false, ...(p.why && p.s !== 'z' ? { why: p.why } : {}), layer: palletRule(product ?? {}).perLayer,
  };
}
