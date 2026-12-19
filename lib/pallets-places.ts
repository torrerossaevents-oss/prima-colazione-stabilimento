/**
 * Pedane P4 (15/12/2026): cosa ha letto la pistola e «Metti al posto».
 *
 * La pistola collegata all'iPad scrive come una tastiera: ogni lettura è testo esterno. Qui si pulisce e si riconosce:
 * - pedana: P + aammgg + 4 cifre (P2612150001); se nello stato è bianca (s = b) è un foglio PEDANA NUOVA;
 * - posto (solo i cartelli L): `LA03`; la pistola può scrivere `L-A03`, `L/A03`, `la03` (caso 34) → LA03;
 * - Foglio di carico: il codice del foglio di un ordine aperto (orderSheetCode, 4 caratteri senza 0 e 1).
 * Un codice che è insieme un posto e il foglio di un ordine aperto vale come Foglio di carico (i posti con 0 o 1, come
 * LA03, non possono esserlo: l'alfabeto dei fogli non li ha).
 */
import { orderSheetCode, todayRome, type State } from './domain.ts';
import { normalizeRead, PALLET_CODE, PAPER_GONE, readDetail, touchRead, type CellPallet, type PalletRead } from './pallets.ts';
import { blockedRows, palletFermo } from './pallets-move.ts';
import { markBack, palletRecovered } from './pallets-load.ts';
import { PEDANE, CELLA } from './pedane-parole.ts';

/** Posto della cella: L + 1-2 lettere + 1-3 cifre, dopo la pulizia. */
export const PLACE_CODE = /^L[A-Z]{1,2}\d{1,3}$/;

export type Scan =
  | { kind: 'pallet'; code: string; pallet: CellPallet }
  | { kind: 'new'; code: string; pallet: CellPallet }
  | { kind: 'place'; code: string }
  | { kind: 'sheet'; code: string; orderId: string }
  | { kind: 'unknown'; code: string };

/**
 * Pulisce il testo della pistola: toglie la sigla davanti (`]C0`), i caratteri di controllo (separatore GS1), spazi,
 * `-` e `/`; mette le maiuscole. Al massimo 40 caratteri (il resto si scarta).
 */
export function cleanScan(raw: string): string {
  return String(raw ?? '')
    .replace(/^\][A-Za-z]\d/, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\s\-/]+/g, '')
    .toUpperCase()
    .slice(0, 40);
}

/** Codice del posto pulito (LA03) o undefined. */
export function placeCode(raw: string): string | undefined {
  const c = cleanScan(raw);
  return PLACE_CODE.test(c) ? c : undefined;
}

/** Ordine aperto (non partito, non annullato) con quel codice del Foglio di carico. */
function orderOfSheet(state: State, code: string): string | undefined {
  if (code.length !== 4) return;
  for (const o of state.orders ?? []) {
    if (o.status === 'dispatched' || o.status === 'cancelled') continue;
    try { if (orderSheetCode(o) === code) return o.id; } catch { /* ordine senza righe aperte */ }
  }
}

/** Riconosce una lettura della pistola. */
export function classifyScan(state: State, raw: string): Scan {
  const code = cleanScan(raw);
  if (PALLET_CODE.test(code)) {
    const pallet = state.pallets?.find(p => p.c === code);
    if (!pallet) return { kind: 'unknown', code };
    return pallet.s === 'b' ? { kind: 'new', code, pallet } : { kind: 'pallet', code, pallet };
  }
  const orderId = orderOfSheet(state, code);
  if (orderId) return { kind: 'sheet', code, orderId };
  if (PLACE_CODE.test(code)) return { kind: 'place', code };
  return { kind: 'unknown', code };
}

/**
 * «Non la trovo» (carico guidato, pallets-load.ts): la pedana resta in cella con questo segno, fuori dalle proposte di
 * carico e in Pedane da sistemare. Sta qui perché lo toglie anche Metti al posto (pallets-load importa già questo file).
 */
export const SEARCH_WHY = 'da cercare';

/**
 * Merce bloccata e «Metti al posto» (revisione del reparto alla #89, M2): una pedana con un lotto bloccato insieme ad altri
 * lotti non va a un posto normale, va separata sul foglio PEDANA NUOVA (FERMO). Una pedana TUTTA bloccata invece sì: è così
 * che va sotto il cartello BLOCCATI, che non ha codice. Il blocco si chiede solo a blockedRows e palletFermo.
 * Ritorna il testo del FERMO oppure undefined. Prova: tests/rev89-r2-posto.test.ts, righe 15 e 16.
 */
export function placeBlocked(state: State, p: Pick<CellPallet, 'c' | 'r'>): string | undefined {
  const rows = blockedRows(state, p);
  if (!rows.length) return;
  const blocked = rows.reduce((a, [, k]) => a + k, 0);
  const all = p.r.reduce((a, [, k]) => a + Math.max(0, k), 0);
  return blocked < all ? palletFermo(state, p.c) : undefined;
}

/** Azione «Metti al posto»: `read` = la scansione del posto, salvata come riga pallet.read nello stesso salvataggio. */
export type PlaceAction = { type: 'pallet.place'; code: string; l: string; read?: PalletRead };

/**
 * Metti al posto (nel server e nella prova sul browser). Cambia solo posto, stato (n/c → c), giorno e ultima lettura
 * della pedana (giorno in ora di Roma): i cartoni e il lotto non cambiano mai. Una pedana mista con merce bloccata si
 * rifiuta (placeBlocked). Una pedana «da cercare» letta e messa al posto è ritrovata: il segno
 * si toglie (collaudo P7, difetto 1; prova in tests/pallets-issues.test.ts, «rimedio da cercare»). Ritorna il testo dello storico o un errore (stringa con `!`).
 */
export function applyPlace(state: State, action: PlaceAction, now: string): { detail: string; read?: PalletRead } | { error: string } {
  if (typeof action.code !== 'string' || !PALLET_CODE.test(action.code)) return { error: PEDANE.errCode };
  const l = typeof action.l === 'string' ? placeCode(action.l) : undefined;
  if (!l) return { error: PEDANE.errCode };
  const pallet = state.pallets?.find(p => p.c === action.code);
  if (!pallet) return { error: PEDANE.errPallet };
  // A1, secondo giro: «È qui: rimettila in cella» per una pedana segnata partita (x) o «da confermare» (k con q).
  const back = pallet.s === 'x' || (pallet.s === 'k' && pallet.q !== undefined);
  if (pallet.s !== 'n' && pallet.s !== 'c' && !back) return { error: CELLA.cannotPlace(action.code) };
  const blocked = placeBlocked(state, pallet);
  if (blocked) return { error: blocked };
  let read: PalletRead | undefined;
  if (action.read !== undefined) {
    const r = normalizeRead(action.read);
    if (typeof r === 'string') return { error: PEDANE.errRead };
    read = r;
  }
  const from = pallet.l;
  const was = { s: pallet.s, o: pallet.o, e: pallet.e, q: pallet.q, why: pallet.why, eu: pallet.eu };
  pallet.l = l; pallet.s = 'c'; pallet.d = todayRome(now);
  if (pallet.why === SEARCH_WHY) delete pallet.why;
  const notes: string[] = [];
  if (back) {
    delete pallet.o; delete pallet.e; delete pallet.eu; delete pallet.q; delete pallet.why; delete pallet.ok;
    // Sesto giro 89f (rilievo A1 del reparto): registro dei ritorni, «Non parte più» la tiene fra le candidate (W-1, W-5, W-6).
    const n = was.s === 'x' ? was.e : was.q;
    if (was.o) markBack(state, pallet.c, was.o, [...(n !== undefined ? [n] : []), ...(was.eu ?? [])], pallet.d, was.s === 'x' && was.why === PAPER_GONE);
    // Correzione 89e (prova A1-10): «È qui» = il magazziniere ha la pedana davanti: la carta delle uscite di prima può togliere solo da lei.
    notes.push(PEDANE.backHere(pallet.c), ...palletRecovered(state, pallet, was, pallet.d, true));
  }
  if (read) touchRead(state, { ...read, code: pallet.c });
  return { detail: CELLA.placedDetail(pallet.c, l, from) + (notes.length ? `. ${notes.join('. ')}` : ''), ...(read ? { read } : {}) };
}

/** Riga pallet.read dello storico per la scansione che chiude un gesto (stesso formato di P1). */
export const closingReadDetail = (r: PalletRead) => readDetail(r);
