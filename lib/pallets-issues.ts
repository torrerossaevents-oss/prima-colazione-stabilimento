/**
 * Pedane P7 (15/12/2026; architetto.md v3.1, «Il percorso», riga «sempre»): Pedane da sistemare, Pedane miste da sciogliere
 * e riepilogo di fine turno. Solo lettura: palletIssues non cambia lo stato e non blocca mai niente (nessun avviso ferma
 * un'azione esistente). Prove: tests/pallets-issues.test.ts (casi, tabella entrata → uscita, 300 giri a seme fisso 20261215).
 *
 * Priorità (in quest'ordine): lotto bloccato, mista da sciogliere, gesto da confermare, conto che non torna, da cercare
 * (compresi i «Non la trovo»), senza foglio, blocchetto PEDANA NUOVA quasi finito, errore dell'interruttore.
 * Ogni avviso ha il rimedio proposto («Dopo:»): fatto il rimedio, l'avviso sparisce da solo (nessun tasto «ignora»).
 * Le miste (articoli diversi sulla stessa pedana, Teo r.32) stanno in un elenco a parte con l'avviso giallo.
 *
 * Scritte: stesse regole di pedane-parole.ts (nessuna parola vietata, «posto» solo per i cartelli L), controllate da
 * tests/pallets-issues.test.ts con parolaVietata. Da spostare in pedane-parole.ts quando si uniscono i pezzi (come P5).
 */
import type { State } from './domain.ts';
import type { CellPallet } from './pallets.ts';
import { PEDANE, FOGLI, shortCode } from './pedane-parole.ts';
import { SPOSTA, blockedCartons, blockedRows, lotBlock, lotLabel, stornoFermo, stornoWarn, toConfirm } from './pallets-move.ts';
import { openByLot, SEARCH_WHY } from './pallets-load.ts';
import { BLANK_WARN, sheetQueue } from './pallets-sheets.ts';
import { bornOn } from './pallets-birth.ts';
import { lotUnitsToCartons } from './pallets-units.ts';

export type IssueKind = 'fermo' | 'mista' | 'conferma' | 'conto' | 'cercare' | 'foglio' | 'blocchetto' | 'errore';
/** Contratto di P1 ({ code, kind, text, remedy }); `kind` è uno di IssueKind. */
export type Issue = { code: string; kind: string; text: string; remedy?: string };

/** Ordine di priorità (il primo è il più urgente). */
export const ISSUE_ORDER: readonly IssueKind[] = ['fermo', 'mista', 'conferma', 'conto', 'cercare', 'foglio', 'blocchetto', 'errore'];

const cartoni = (n: number) => `${n} ${n === 1 ? 'cartone' : 'cartoni'}`;

export const SISTEMA = {
  title: PEDANE.toFix,
  mixedTitle: PEDANE.mixedToSplit,
  none: 'Nessuna pedana da sistemare.',
  noneMixed: 'Nessuna pedana mista da sciogliere.',
  /** Correzione 1, D1: l'ufficio chiude una pedana da cercare con un motivo (pallet.close; caso 14). */
  closeWhy: 'Motivo della chiusura',
  closeButton: 'Chiudi la pedana',
  closeSaved: (code: string) => `${shortCode(code)} chiusa`,
  ok: 'Conferma',
  okSaved: (code: string) => `${shortCode(code)} confermata`,
  mixedWarn: 'Pedane con articoli diversi: in cella si sciolgono appena c’è tempo. Il carico va avanti lo stesso.',
  remedy: PEDANE.next,
  kind: { fermo: PEDANE.lotBlocked, mista: 'Mista', conferma: 'Da confermare', conto: 'Conto che non torna', cercare: 'Da cercare', foglio: 'Senza foglio', blocchetto: PEDANE.newPallet, errore: 'Errore delle pedane' } as Record<IssueKind, string>,
  where: (code: string, place?: string) => place ? `${shortCode(code)} al posto ${place}` : `${shortCode(code)} senza posto`,
  blockedText: (where: string, lot: string, n: number) => `${where}: ${PEDANE.lotBlocked} ${lot}, ${cartoni(n)}`,
  /** `who` = il cliente dell'ordine, oppure «l’ordine» e il numero corto (prime 8 lettere maiuscole) se l'ordine non c'è. */
  blockedOut: (code: string, who: string, lot: string) => `${shortCode(code)} in uscita per ${who}: ${PEDANE.lotBlocked} ${lot}`,
  orderShort: (id: string) => `l’ordine ${id.slice(0, 8).toUpperCase()}`,
  blockedAlone: `Portala al posto ${PEDANE.blocked}: resta in elenco finché il lotto è bloccato`,
  blockedOutRemedy: `In ufficio, sull’ordine: ${PEDANE.unprepareBlock}`,
  mixedText: (where: string, rows: string) => `${where}: ${rows}`,
  mixedRemedy: `In cella: leggi la pedana, poi un ${PEDANE.newPalletSheet}, e sposta i cartoni di un articolo`,
  confirmText: (code: string) => `${shortCode(code)}: ${SPOSTA.toConfirm}`,
  confirmRemedy: `In cella: leggi la pedana e tocca ${PEDANE.ok}`,
  countPallet: (code: string, why: string) => `${shortCode(code)}: ${why}`,
  countPalletRemedy: `In cella: conta i cartoni, leggi la pedana, tocca «${PEDANE.notSo}» e scegli il lotto`,
  noPalletRemedy: `Cerca i cartoni in cella: leggi la pedana dove sono e tocca «${PEDANE.notSo}»`,
  recountText: (lot: string, extra: number) => `${SPOSTA.recount(lot)}: ${cartoni(extra)} in più sulle pedane`,
  recountRemedy: `Conta le pedane di questo lotto in cella e correggi con «${PEDANE.notSo}»`,
  searchText: (code: string, place?: string) => place ? `${shortCode(code)} ${SEARCH_WHY} (era al posto ${place})` : `${shortCode(code)} ${SEARCH_WHY}`,
  searchRemedy: 'Quando la trovi in cella: leggila, poi leggi il posto',
  noSheet: (code: string) => `${shortCode(code)}: ${PEDANE.palletSheet} non stampato da ieri`,
  noSheetRemedy: `In Magazzino: ${PEDANE.palletSheets} da stampare, poi ${PEDANE.printAll}`,
  blankRemedy: PEDANE.printBlock,
  errRemedy: 'Avvisa chi segue il gestionale: il resto funziona come prima',
  // Riepilogo di fine turno (a video e in stampa)
  summary: 'Riepilogo di fine turno',
  printSummary: 'Stampa il riepilogo',
  summaryDay: (day: string) => `Giorno ${day.split('-').reverse().join('/')}`,
  summaryRows: {
    born: 'Pedane nate oggi',
    inCell: 'In cella',
    noPlace: 'Senza posto',
    outgoing: 'In uscita',
    gone: 'Partite oggi',
    toFix: PEDANE.toFix,
    mixed: PEDANE.mixedToSplit,
    blank: 'Fogli PEDANA NUOVA rimasti',
  },
  summaryOpen: 'Ancora da sistemare a fine turno',
  summaryAllOk: 'Tutto a posto: niente da sistemare.',
} as const;

const live = (p: CellPallet) => p.s === 'n' || p.s === 'c' || p.s === 'k';
const inCell = (p: CellPallet) => p.s === 'n' || p.s === 'c';
const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : 0);
const sum = (rows: [string, number][]) => rows.reduce((s, [, n]) => s + num(n), 0);

/** Articoli diversi sulla stessa pedana (lotti diversi dello stesso articolo: solo l'avviso giallo in cella, non qui). */
export function isMixedProducts(state: State, p: Pick<CellPallet, 'r'>): boolean {
  const products = new Set<string>();
  for (const [id, n] of p.r) if (num(n) > 0) products.add(state.lots.find(l => l.id === id)?.productId ?? `?${id}`);
  return products.size > 1;
}

/** Una pedana di soli lotti bloccati: i cartoni sono già separati, resta da portarla al posto BLOCCATI (il cartello non ha codice). */
const onlyBlocked = (p: CellPallet, blockedN: number) => blockedN === sum(p.r.filter(([, n]) => num(n) > 0));

/** Per chi è la pedana in uscita, con parole dell'ufficio (collaudo P7, difetto 3): il cliente, mai l'identificativo interno. */
function outFor(state: State, orderId: string | undefined): string {
  const customer = orderId ? state.orders?.find(o => o.id === orderId)?.customer?.trim() : undefined;
  return customer ? customer.slice(0, 80) : SISTEMA.orderShort(orderId ?? '?');
}

function fermoIssues(state: State, pallets: CellPallet[], out: Issue[]) {
  for (const p of pallets) {
    if (!live(p)) continue;
    // D1 (secondo giro): pedana tornata da «Non parte più» con il lotto ancora bloccato: FERMO rosso su questa pedana.
    const storno = stornoFermo(state, p);
    if (storno) { out.push({ code: p.c, kind: 'fermo', text: `${shortCode(p.c)}: ${storno}`, remedy: SISTEMA.blockedAlone }); continue; }
    const rows = blockedRows(state, p);
    if (!rows.length) continue;
    const n = sum(rows);
    const lot = lotLabel(state, rows[0][0]);
    if (p.s === 'k') { out.push({ code: p.c, kind: 'fermo', text: SISTEMA.blockedOut(p.c, outFor(state, p.o), lot), remedy: SISTEMA.blockedOutRemedy }); continue; }
    out.push({ code: p.c, kind: 'fermo', text: SISTEMA.blockedText(SISTEMA.where(p.c, p.l), lot, n), remedy: onlyBlocked(p, n) ? SISTEMA.blockedAlone : SPOSTA.fermo(rows[0][1], lot) });
  }
}

/** Revisione PR #89 (M4): lotto bloccato in parte, una riga per lotto con pedane vive (i cartoni li separa l'ufficio). */
function partBlockedIssues(state: State, pallets: CellPallet[], out: Issue[]) {
  const seen = new Set<string>();
  for (const p of pallets) {
    if (!live(p)) continue;
    for (const [id, n] of p.r) {
      if (num(n) <= 0 || seen.has(id) || lotBlock(state, id) !== 'parziale') continue;
      seen.add(id);
      out.push({ code: p.c, kind: 'conto', text: PEDANE.partBlockedLot(blockedCartons(state, id), lotLabel(state, id)), remedy: 'In ufficio: separa i cartoni bloccati, poi in cella spostali su un foglio PEDANA NUOVA al posto BLOCCATI' });
    }
  }
}

/**
 * D1 (revisione 89c, collaudo difetto 3): pedana con dentro solo una parte di cartoni stornati (regola delle miste di M4).
 * Stesso avviso giallo della cella e del carico (stornoWarn), una riga per pedana. Prova: tests/rev89c-t1-casi.test.ts D1t-22.
 */
function stornoPartIssues(state: State, pallets: CellPallet[], out: Issue[]) {
  for (const p of pallets) {
    if (!live(p)) continue;
    const warn = stornoWarn(state, p);
    if (warn) out.push({ code: p.c, kind: 'conto', text: `${SISTEMA.where(p.c, p.l)}: ${warn}`, remedy: 'In ufficio: separa i cartoni bloccati, poi in cella spostali su un foglio PEDANA NUOVA al posto BLOCCATI' });
  }
}

function mixedIssues(state: State, pallets: CellPallet[], out: Issue[]) {
  for (const p of pallets) {
    if (!inCell(p) || !isMixedProducts(state, p)) continue;
    const rows = p.r.filter(([, n]) => num(n) > 0).map(([id, n]) => `${lotLabel(state, id)} ${cartoni(n)}`).join(', ');
    out.push({ code: p.c, kind: 'mista', text: SISTEMA.mixedText(SISTEMA.where(p.c, p.l), rows), remedy: SISTEMA.mixedRemedy });
  }
}

function confirmIssues(state: State, out: Issue[]) {
  for (const p of toConfirm(state)) {
    if (!live(p)) continue;
    if (p.why && p.why !== SEARCH_WHY) out.push({ code: p.c, kind: 'conto', text: SISTEMA.countPallet(p.c, p.why), remedy: SISTEMA.countPalletRemedy });
    else out.push({ code: p.c, kind: 'conferma', text: SISTEMA.confirmText(p.c), remedy: SISTEMA.confirmRemedy });
  }
}

/**
 * Conti per lotto: cartoni sulle pedane vive contro la giacenza del lotto, solo per i lotti che hanno avuto una pedana.
 * Una riga per lotto (stesso articolo e stesso codice, anche se la giacenza è divisa su più ubicazioni) e sempre in cartoni:
 * la giacenza in confezioni si divide per le unità per cartone (orderCartons). Correzione 1, D13: prima lo stesso lotto
 * usciva due volte con due numeri diversi (prova in tests/pallets-casi.test.ts).
 */
function countIssues(state: State, pallets: CellPallet[], out: Issue[]) {
  const sums = new Map<string, number>();
  for (const p of pallets) {
    if (p.s === 'b') continue;
    for (const [id, n] of p.r) sums.set(id, (sums.get(id) ?? 0) + (live(p) ? num(n) : 0));
  }
  // A1, secondo giro: i cartoni partiti dalle pedane «da confermare» sono ancora sulle pedane ma non più nel lotto.
  for (const [id, n] of openByLot(state)) if (sums.has(id)) sums.set(id, sums.get(id)! - n);
  const byLot = new Map<string, { code: string; onPallets: number; stock: number }>();
  for (const [id, n] of sums) {
    const lot = state.lots.find(l => l.id === id);
    // Lotto a zero: lo dice goneLotIssues (M3), una volta sola.
    if (!lot || !Number.isFinite(lot.quantity) || lot.quantity <= 0) continue;
    const key = `${lot.productId}|${lot.code}`;
    const row = byLot.get(key) ?? { code: lot.code, onPallets: 0, stock: 0 };
    row.onPallets += n;
    byLot.set(key, row);
  }
  // Il codice del lotto è il giorno (aammgg): due articoli dello stesso giorno hanno lo stesso codice, e allora si dice l'articolo.
  const codes = new Map<string, number>();
  for (const row of byLot.values()) codes.set(row.code, (codes.get(row.code) ?? 0) + 1);
  for (const [key, row] of byLot) {
    if ((codes.get(row.code) ?? 0) > 1) { const name = state.products.find(x => x.id === key.split('|')[0])?.name; if (name) row.code = `${row.code} ${name}`; }
    const [pid, code] = [key.slice(0, key.indexOf('|')), key.slice(key.indexOf('|') + 1)];
    for (const lot of state.lots) if (lot.productId === pid && lot.code === code && Number.isFinite(lot.quantity)) row.stock += lotUnitsToCartons(state, lot.id, lot.quantity, 'down');
    if (row.stock > row.onPallets) out.push({ code: row.code, kind: 'conto', text: SPOSTA.noPallet(row.code, row.stock - row.onPallets), remedy: SISTEMA.noPalletRemedy });
    else if (row.onPallets > row.stock) out.push({ code: row.code, kind: 'conto', text: SISTEMA.recountText(row.code, row.onPallets - row.stock), remedy: SISTEMA.recountRemedy });
  }
}

/**
 * Revisione PR #89 (A1): una pedana ancora in uscita caricata prima di un'uscita del suo ordine non è partita con quella
 * uscita (uscita parziale). Caricata = `t` (ora del server del gesto) o, per le pedane di prima, il giorno `d`.
 */
function notLeftIssues(state: State, pallets: CellPallet[], out: Issue[]) {
  for (const p of pallets) {
    if (p.s !== 'k' || !p.o || p.q !== undefined) continue;
    const order = state.orders?.find(o => o.id === p.o);
    // Senza t (pedane caricate prima dell'aggiornamento) vale l'inizio del giorno: un'uscita dello stesso giorno conta
    // (sonda S16 del collaudo r1, tests/rev89-r1-storno.test.ts).
    const loadedAt = p.t ?? (p.d ? `${p.d}T00:00:00.000Z` : undefined);
    if (!order || !loadedAt) continue;
    const doc = (order.documents ?? []).find(d => typeof d.at === 'string' && d.at > loadedAt && !d.notLeft);
    if (!doc) continue;
    out.push({ code: p.c, kind: 'conto', text: PEDANE.notLeftWith(p.c, doc.n !== undefined ? `l’uscita ${doc.n}` : 'l’uscita'), remedy: PEDANE.notLeftRemedy });
  }
}

/**
 * A1, secondo giro: un'uscita con più combinazioni possibili di pedane. Una riga per uscita: «54 cartoni del lotto 261201
 * partiti con l'uscita 1 da …0003, …0004, …0005: quali sono partite?». Prove: tests/rev89b-s1-casi.test.ts (A1-6).
 */
function candidateIssues(state: State, pallets: CellPallet[], out: Issue[]) {
  for (const x of state.palletCfg?.open ?? []) {
    const cand = pallets.filter(p => p.s === 'k' && p.o === x.o && p.q === x.e).sort((a, b) => a.c.localeCompare(b.c));
    if (!cand.length) continue;
    const n = x.r.reduce((t, [, k]) => t + num(k), 0);
    out.push({ code: cand[0].c, kind: 'conto', text: PEDANE.whichGone(n, x.r.map(([id]) => lotLabel(state, id)).join(', '), x.e, cand.map(p => shortCode(p.c)).join(', ')), remedy: PEDANE.whichGoneRemedy });
  }
}

/** Revisione PR #89 (M3): pedana viva con un lotto che non c'è più o è a zero (trasferito, scartato, rettificato a 0). */
function goneLotIssues(state: State, pallets: CellPallet[], out: Issue[]) {
  for (const p of pallets) {
    if (!live(p)) continue;
    for (const [id, n] of p.r) {
      if (num(n) <= 0) continue;
      const lot = state.lots.find(l => l.id === id);
      if (lot && num(lot.quantity) > 0) continue;
      out.push({ code: p.c, kind: 'conto', text: `${shortCode(p.c)}: ${PEDANE.lotGone(lot?.code ?? id.slice(0, 8))}`, remedy: PEDANE.lotGoneRemedy });
    }
  }
}

/** Giorno di nascita dal codice (P + aammgg + 4 cifre): prima di oggi = da ieri o prima. */
function bornBefore(p: CellPallet, today: string): boolean {
  const day = /^P\d{10}$/.test(p.c) ? `20${p.c.slice(1, 3)}-${p.c.slice(3, 5)}-${p.c.slice(5, 7)}` : p.d;
  return !!day && day < today;
}

/**
 * Pedane da sistemare e Pedane miste da sciogliere, in ordine di priorità (ISSUE_ORDER). Interruttore spento: nessun
 * avviso. Non cambia lo stato e non lancia errori: dati strani danno al massimo un avviso in meno.
 */
export function palletIssues(state: State, today: string): Issue[] {
  if (state.palletCfg?.on !== true) return [];
  try {
    const pallets = (state.pallets ?? []).filter(p => p && typeof p.c === 'string' && Array.isArray(p.r));
    const out: Issue[] = [];
    fermoIssues(state, pallets, out);
    mixedIssues(state, pallets, out);
    partBlockedIssues(state, pallets, out);
    stornoPartIssues(state, pallets, out);
    confirmIssues(state, out);
    countIssues(state, pallets, out);
    notLeftIssues(state, pallets, out);
    candidateIssues(state, pallets, out);
    goneLotIssues(state, pallets, out);
    for (const p of pallets) if (inCell(p) && p.why === SEARCH_WHY) out.push({ code: p.c, kind: 'cercare', text: SISTEMA.searchText(p.c, p.l), remedy: SISTEMA.searchRemedy });
    const queue = new Set(sheetQueue(state).codes);
    for (const p of pallets) if (queue.has(p.c) && live(p) && bornBefore(p, today)) out.push({ code: p.c, kind: 'foglio', text: SISTEMA.noSheet(p.c), remedy: SISTEMA.noSheetRemedy });
    const left = pallets.filter(p => p.s === 'b').length;
    if (left <= BLANK_WARN) out.push({ code: PEDANE.newPallet, kind: 'blocchetto', text: FOGLI.blankWarn(left), remedy: SISTEMA.blankRemedy });
    if (state.palletCfg.err) out.push({ code: '', kind: 'errore', text: String(state.palletCfg.err).slice(0, 200), remedy: SISTEMA.errRemedy });
    // sort è stabile: a pari tipo resta l'ordine delle pedane.
    return out.sort((a, b) => ISSUE_ORDER.indexOf(a.kind as IssueKind) - ISSUE_ORDER.indexOf(b.kind as IssueKind));
  } catch {
    return [];
  }
}

/** I due elenchi della pagina: Pedane da sistemare (tutto tranne le miste) e Pedane miste da sciogliere. */
export function splitIssues(issues: Issue[]): { toFix: Issue[]; mixed: Issue[] } {
  return { toFix: issues.filter(i => i.kind !== 'mista'), mixed: issues.filter(i => i.kind === 'mista') };
}

export type ShiftSummary = { day: string; rows: [string, number][]; open: Issue[] };

/** Riepilogo di fine turno: numeri del giorno e avvisi ancora aperti (gli stessi di palletIssues, nello stesso ordine). */
export function shiftSummary(state: State, today: string): ShiftSummary {
  const pallets = state.pallets ?? [];
  const by = (s: CellPallet['s']) => pallets.filter(p => p.s === s).length;
  const open = palletIssues(state, today);
  const { toFix, mixed } = splitIssues(open);
  const R = SISTEMA.summaryRows;
  return {
    day: today,
    rows: [
      [R.born, bornOn(state, today)], [R.inCell, by('c')], [R.noPlace, by('n')], [R.outgoing, by('k')],
      [R.gone, pallets.filter(p => p.s === 'x' && p.d === today).length], [R.toFix, toFix.length], [R.mixed, mixed.length], [R.blank, by('b')],
    ],
    open,
  };
}
