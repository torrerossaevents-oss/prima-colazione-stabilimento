/**
 * Pedane P3 (15/12/2026): Fogli pedana da stampare in ufficio, blocchetto PEDANA NUOVA da 20, cartelli
 * (architetto.md v3.1, «Stampa in ufficio (P3)», «Il percorso» passo 2). Prove: tests/pallets-sheets.test.ts.
 *
 * Regole:
 * - entra in coda una pedana viva (senza posto, in cella, in uscita) mai stampata, oppure già stampata ma con un lotto
 *   cambiato o diventata mista: si ristampa con AGGIORNATO. Per i soli cartoni nessuna ristampa (casi 1 e 6: si scrive il
 *   numero a mano sul foglio). La ristampa a mano di un foglio uguale porta COPIA;
 * - una pedana nata da un foglio PEDANA NUOVA (stampato bianco) non entra mai in coda: lotti e cartoni si scrivono a mano
 *   sulle sue righe (casi 4, 6, 8);
 * - i lotti del foglio stampato si ricordano in `fl` (chiave corta, facoltativa, solo di questo file): un'impronta di 7
 *   caratteri al massimo (FNV-1a dei lotti in ordine, base 36), non gli id dei lotti, per il peso (C7); '' = foglio bianco.
 *   L'impronta è quella della carta presa alla stampa (printedKeys) e arriva con il «Sì» in `keys`: se la pedana cambia
 *   fra la stampa e il «Sì», torna in coda AGGIORNATO (collaudo P3, difetto 1; prove «corsa» in tests/pallets-sheets.test.ts);
 * - blocchetto: `pallet.blank` riserva 20 codici nuovi in stato b (PEDANA NUOVA bianca); a 5 rimasti (o meno) in Magazzino
 *   compare «Stampa il blocchetto» (caso 27). I rimasti sono le pedane in stato b: palletCfg.blank si tiene uguale;
 * - nessuna azione di questo file cambia Lot.quantity né il posto o le righe di una pedana.
 */
import { todayRome, type State } from './domain.ts';
import { PALLET_CODE, type CellPallet } from './pallets.ts';
import { FOGLI, PEDANE } from './pedane-parole.ts';

export type Queue = { codes: string[]; blankLeft: number };
/** Pedana con l'impronta dei lotti del foglio stampato l'ultima volta (`fl`; '' = foglio PEDANA NUOVA bianco). */
export type SheetPallet = CellPallet & { fl?: string };
export type SheetMark = '' | 'COPIA' | 'AGGIORNATO';

/** Fogli in un blocchetto PEDANA NUOVA (Teo, fascicolo r.32: «Sì, 20 alla volta»). */
export const BLANK_BLOCK = 20;
/** A tanti fogli bianchi rimasti (o meno) compare «Stampa il blocchetto». */
export const BLANK_WARN = 5;
/** Fogli al massimo in una conferma di stampa. */
export const PRINTED_MAX = 200;

const LIVE: ReadonlySet<CellPallet['s']> = new Set(['n', 'c', 'k']);

/** Lotti con cartoni sulla pedana, senza doppioni, in ordine. */
export function lotsOf(p: CellPallet): string[] {
  return [...new Set(p.r.filter(([, n]) => n > 0).map(([lotId]) => lotId))].sort();
}
/** Impronta dei lotti della pedana (FNV-1a a 32 bit, base 36): stessi lotti = stessa impronta, i cartoni non contano. */
export function lotKey(p: CellPallet): string {
  let h = 0x811c9dc5;
  for (const ch of lotsOf(p).join('|')) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
const printed = (p: CellPallet) => typeof p.f === 'number' && p.f > 0;

/** Foglio PEDANA NUOVA già stampato bianco: le righe si scrivono a mano, nessuna ristampa automatica. */
export const fromBlank = (p: SheetPallet) => p.fl === '';

/** Lotto cambiato o pedana diventata mista rispetto al foglio stampato. */
export function lotsChanged(p: SheetPallet): boolean {
  if (!printed(p) || typeof p.fl !== 'string' || fromBlank(p)) return false;
  return p.fl !== lotKey(p);
}

/** Il foglio di questa pedana è da stampare (prima volta) o da ristampare AGGIORNATO. */
export function needsSheet(p: SheetPallet): boolean {
  if (!LIVE.has(p.s) || fromBlank(p) || !lotsOf(p).length) return false;
  return !printed(p) || lotsChanged(p);
}

/** Timbro del foglio se si stampa adesso: niente alla prima stampa, AGGIORNATO se i lotti sono cambiati, se no COPIA. */
export function sheetMark(p: SheetPallet): SheetMark {
  if (!printed(p)) return '';
  return lotsChanged(p) ? 'AGGIORNATO' : 'COPIA';
}

/** Coda dei Fogli pedana da stampare (in ordine di codice) e fogli PEDANA NUOVA bianchi rimasti. */
export function sheetQueue(state: State): Queue {
  const pallets = (state.pallets ?? []) as SheetPallet[];
  return {
    codes: pallets.filter(needsSheet).map(p => p.c).sort(),
    blankLeft: pallets.filter(p => p.s === 'b').length,
  };
}

/** Fogli PEDANA NUOVA riservati ma non ancora stampati (stampa interrotta o appena riservati). */
export function blanksToPrint(state: State): string[] {
  return (state.pallets ?? []).filter(p => p.s === 'b' && !printed(p)).map(p => p.c).sort();
}

/** «Stampa il blocchetto» in Magazzino: interruttore acceso e 5 fogli bianchi rimasti o meno (caso 27). */
export function blankWarning(state: State): boolean {
  return state.palletCfg?.on === true && sheetQueue(state).blankLeft <= BLANK_WARN;
}

export type SheetRow = { lotId: string; lot: string; product: string; productCode: string; cartons: number; expiry: string; produced: string };
export type SheetData = {
  code: string;
  kind: 'pallet' | 'blank';
  mark: SheetMark;
  rows: SheetRow[];
  total: number;
  /** Più lotti o più articoli. */
  mixed: boolean;
  place?: string;
};

/** «261215» → «15/12/2026»; un lotto che non è una data resta vuoto. */
export function lotDay(lotCode: string): string {
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec(String(lotCode ?? '').trim());
  if (!m) return '';
  const [, yy, mm, dd] = m;
  const date = new Date(Date.UTC(2000 + Number(yy), Number(mm) - 1, Number(dd)));
  if (date.getUTCMonth() !== Number(mm) - 1 || date.getUTCDate() !== Number(dd)) return '';
  return `${dd}/${mm}/20${yy}`;
}
/** «2027-12-15» → «15/12/2027». */
export function dayIt(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Dati di un foglio (pedana o PEDANA NUOVA) per la stampa. Undefined se il codice non c'è. */
export function sheetData(state: State, code: string): SheetData | undefined {
  const p = (state.pallets ?? []).find(x => x.c === code) as SheetPallet | undefined;
  if (!p) return;
  if (p.s === 'b') return { code: p.c, kind: 'blank', mark: printed(p) ? 'COPIA' : '', rows: [], total: 0, mixed: false };
  const rows: SheetRow[] = [];
  for (const [lotId, cartons] of p.r) {
    if (!(cartons > 0)) continue;
    const lot = state.lots.find(l => l.id === lotId);
    const product = lot ? state.products.find(x => x.id === lot.productId) : undefined;
    rows.push({ lotId, lot: lot?.code ?? lotId, product: product?.name ?? '', productCode: product?.code ?? '', cartons, expiry: dayIt(lot?.expiry ?? ''), produced: lotDay(lot?.code ?? '') });
  }
  const lots = new Set(rows.map(r => r.lotId));
  const products = new Set(rows.map(r => r.productCode));
  return { code: p.c, kind: 'pallet', mark: sheetMark(p), rows, total: rows.reduce((s, r) => s + r.cartons, 0), mixed: lots.size > 1 || products.size > 1, ...(p.l ? { place: p.l } : {}) };
}

/** Trova una pedana dal codice intero o dalle ultime 4 cifre (la più recente). Solo pedane vive o bianche. */
export function findForReprint(state: State, typed: string): string | undefined {
  const t = String(typed ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  if (!t) return;
  const alive = (state.pallets ?? []).filter(p => p.s !== 'x' && p.s !== 'z');
  if (PALLET_CODE.test(t)) return alive.find(p => p.c === t)?.c;
  if (!/^\d{4}$/.test(t)) return;
  return alive.filter(p => p.c.endsWith(t)).map(p => p.c).sort().pop();
}

/**
 * Codice nuovo: P + aammgg del giorno + 4 cifre dal contatore palletCfg.seq (che non torna mai indietro), saltando i
 * codici ancora presenti. Stessa regola di newPalletCode in lib/pallets-birth.ts (P2): all'unione ne resta una sola.
 */
export function nextPalletCode(state: State, today: string): string {
  const cfg = state.palletCfg!;
  const day = today.slice(2).replace(/-/g, '');
  const used = new Set((state.pallets ?? []).map(p => p.c));
  for (let tries = 0; tries < 10_000; tries++) {
    cfg.seq += 1;
    const code = `P${day}${String(cfg.seq % 10_000).padStart(4, '0')}`;
    if (!used.has(code)) return code;
  }
  throw new Error(FOGLI.errCodesOver);
}

/**
 * Impronta della carta che esce adesso, codice per codice: '' per il foglio PEDANA NUOVA bianco, se no lotKey (gli stessi
 * lotti che sheetData mette sul foglio). La Magazzino la prende quando manda in stampa e la manda con il «Sì»: se la
 * pedana cambia fra la stampa e il «Sì», la coda confronta la carta vera (collaudo P3, difetto 1).
 */
export function printedKeys(state: State, codes: readonly string[]): string[] {
  return codes.map(c => {
    const p = (state.pallets ?? []).find(x => x.c === c);
    return !p || p.s === 'b' ? '' : lotKey(p);
  });
}

export type PrintedAction = { type: 'pallet.printed'; codes: string[]; keys: string[] };
export type BlankAction = { type: 'pallet.blank' };
type Done = { detail: string } | { error: string };

/** Impronta valida: '' (foglio bianco) o lotKey, cioè base 36 di un numero a 32 bit (7 caratteri al massimo). */
const KEY = /^[0-9a-z]{0,7}$/;

/**
 * «I fogli sono usciti bene?» → Sì: si segna la stampa (contatore, ora, lotti del foglio). Non cambia righe né posto.
 * `keys[i]` è l'impronta della carta di `codes[i]` presa alla stampa (printedKeys): si salva quella, non i lotti del
 * momento del «Sì». Una pedana ancora in stato b prende sempre '' (foglio bianco). Codice ripetuto: vale il primo.
 */
export function applyPrinted(state: State, action: PrintedAction, now: string): Done {
  const { codes: list, keys } = action as { codes?: unknown; keys?: unknown };
  if (!Array.isArray(list) || !list.length || list.length > PRINTED_MAX || list.some(c => typeof c !== 'string' || !PALLET_CODE.test(c))) return { error: FOGLI.errPrinted };
  if (!Array.isArray(keys) || keys.length !== list.length || keys.some(k => typeof k !== 'string' || !KEY.test(k))) return { error: FOGLI.errPrinted };
  const paper = new Map<string, string>();
  (list as string[]).forEach((c, i) => { if (!paper.has(c)) paper.set(c, keys[i] as string); });
  const codes = [...paper.keys()];
  const pallets = codes.map(c => (state.pallets ?? []).find(p => p.c === c) as SheetPallet | undefined);
  if (pallets.some(p => !p)) return { error: PEDANE.errPallet };
  for (const p of pallets as SheetPallet[]) {
    p.f = (p.f ?? 0) + 1;
    p.fs = now;
    p.fl = p.s === 'b' ? '' : paper.get(p.c)!;
  }
  return { detail: FOGLI.printedDetail(codes) };
}

/** Blocchetto PEDANA NUOVA: riserva 20 codici nuovi in stato b. Solo amministrazione (permessi). */
export function applyBlank(state: State, now: string): { detail: string; codes: string[] } {
  const today = todayRome(now);
  state.pallets ??= [];
  const codes: string[] = [];
  for (let i = 0; i < BLANK_BLOCK; i++) {
    const c = nextPalletCode(state, today);
    state.pallets.push({ c, s: 'b', r: [], d: today });
    codes.push(c);
  }
  state.palletCfg!.blank = state.pallets.filter(p => p.s === 'b').length;
  return { detail: FOGLI.blankDetail(codes.length, codes[0], codes[codes.length - 1]), codes };
}

/** Posti scritti a mano per i cartelli («LA01 LA02, la03» → LA01, LA02, LA03), senza doppioni, nell'ordine scritto. */
export function placesFromText(text: string): { places: string[]; bad: string[] } {
  const places: string[] = []; const bad: string[] = [];
  for (const raw of String(text ?? '').split(/[\s,;]+/)) {
    if (!raw) continue;
    const c = raw.replace(/[-/]/g, '').toUpperCase();
    if (/^L[A-Z]{1,2}\d{1,3}$/.test(c)) { if (!places.includes(c)) places.push(c); }
    else bad.push(raw.slice(0, 20));
  }
  return { places, bad };
}
