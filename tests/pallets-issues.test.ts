/**
 * Pedane P7 (15/12/2026): Pedane da sistemare, Pedane miste da sciogliere, riepilogo di fine turno.
 * Criterio (progetto-pezzi.json, P7): ogni avviso compare nel caso giusto e sparisce dopo il rimedio; miste in elenco
 * separato; riepilogo di fine turno; mai un blocco. Tabella entrata → uscita, rimedi fatti con le regole vere del server
 * (applyMove, applyConfirm, applyFix, applyLoad, applyPlace, applyPrinted, applyBlank) e 300 giri a seme fisso 20261215.
 * Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, type State } from '../lib/domain.ts';
import type { CellPallet } from '../lib/pallets.ts';
import { parolaVietata } from '../lib/pedane-parole.ts';
import { ISSUE_ORDER, SISTEMA, palletIssues, shiftSummary, splitIssues, type Issue, type IssueKind } from '../lib/pallets-issues.ts';
import { applyConfirm, applyFix, applyMove, type ConfirmAction, type FixAction, type MoveAction } from '../lib/pallets-move.ts';
import { applyPlace, type PlaceAction } from '../lib/pallets-places.ts';
import { applyBlank, applyPrinted, printedKeys, type PrintedAction } from '../lib/pallets-sheets.ts';
import { SEARCH_WHY } from '../lib/pallets-load.ts';
import { seeded } from './fixtures/pallets-demo.ts';

const TODAY = '2026-12-15';
const NOW = '2026-12-15T09:00:00.000Z';
// Pedane nate ieri (foglio già stampato) e fogli bianchi del blocchetto.
const A = 'P2612140003', B = 'P2612140007', C = 'P2612140011', N = 'P2612140091';
const L1 = 'lot-l1', L2 = 'lot-l2', LY = 'lot-y', LB = 'lot-bloccato';

/** Cella di prova: L1 e L2 di X PROVA, LY di Y PROVA, LB di X PROVA (bloccato se richiesto). Blocchetto pieno. */
function cella(pallets: CellPallet[], opts: { blocked?: string[]; qty?: Record<string, number>; blanks?: number } = {}): State {
  const s = initialState();
  s.products.push(
    { id: 'px', code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
    { id: 'py', code: 'Y-PROVA', name: 'Treccia PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
  );
  const lot = (id: string, productId: string, code: string) => ({ id, productId, code, expiry: '2027-12-01', area: 'cella', quantity: 0, blocked: 0 });
  s.lots.push(lot(L1, 'px', '261201'), lot(L2, 'px', '261210'), lot(LY, 'py', '261205'), lot(LB, 'px', '261203'));
  const blanks = Array.from({ length: opts.blanks ?? 20 }, (_, k) => ({ c: `P26121409${String(k).padStart(2, '0')}`, s: 'b' as const, r: [] as [string, number][], f: 1 }));
  s.palletCfg = { on: true, seq: 100, blank: blanks.length };
  s.pallets = [...pallets, ...blanks];
  // Giacenza = cartoni sulle pedane vive (i conti tornano), salvo opts.qty.
  for (const l of s.lots) {
    l.quantity = opts.qty?.[l.id] ?? pallets.filter(p => p.s === 'c' || p.s === 'n' || p.s === 'k').reduce((t, p) => t + p.r.filter(([id]) => id === l.id).reduce((u, [, n]) => u + n, 0), 0);
    if (opts.blocked?.includes(l.id)) l.blocked = l.quantity || 1;
  }
  return s;
}
const P = (c: string, r: [string, number][], s: CellPallet['s'] = 'c', l?: string, extra: Partial<CellPallet> = {}): CellPallet => ({ c, s, r, ...(l ? { l } : {}), d: '2026-12-14', f: 1, ...extra });
const kinds = (s: State) => palletIssues(s, TODAY).map(i => i.kind);
const of = (s: State, kind: IssueKind) => palletIssues(s, TODAY).filter(i => i.kind === kind);
const ok = <T,>(r: T | { error: string }): T => { assert.ok(!(r && typeof r === 'object' && 'error' in r), JSON.stringify(r)); return r as T; };

// ---------- Interruttore ----------

test('interruttore spento: nessun avviso, anche con pedane strane (caso 28)', () => {
  const s = cella([P(A, [[L1, 30], [LY, 24]]), P(B, [[LB, 10]])], { blocked: [LB] });
  s.palletCfg!.on = false;
  assert.deepEqual(palletIssues(s, TODAY), []);
  assert.deepEqual(palletIssues(initialState(), TODAY), []);
});

// ---------- Tabella entrata → uscita ----------

type Row = { name: string; state: () => State; kinds: IssueKind[]; text?: RegExp; remedy?: RegExp };
const TABLE: Row[] = [
  { name: 'cella in ordine: nessun avviso', state: () => cella([P(A, [[L1, 54]], 'c', 'LA03')]), kinds: [] },
  { name: 'caso 21: mista con lotto bloccato → FERMO con il rimedio della cella', state: () => cella([P(A, [[L1, 30], [LB, 24]], 'c', 'LA03')], { blocked: [LB] }), kinds: ['fermo'], text: /…0003 al posto LA03: Lotto bloccato 261203, 24 cartoni/, remedy: /^FERMO: togli 24 cartoni di 261203, mettili su un foglio PEDANA NUOVA al posto BLOCCATI/ },
  { name: 'pedana di solo lotto bloccato: portala al posto BLOCCATI', state: () => cella([P(B, [[LB, 24]], 'n')], { blocked: [LB] }), kinds: ['fermo'], text: /…0007 senza posto/, remedy: /BLOCCATI: resta in elenco/ },
  { name: 'caso 23: in uscita con lotto bloccato → Annulla pronto e blocca', state: () => cella([P(A, [[LB, 54]], 'k', undefined, { o: 'ordine-prova-1' })], { blocked: [LB] }), kinds: ['fermo'], remedy: /Annulla pronto e blocca/ },
  { name: 'caso 23: in uscita, ordine trovato → il nome del cliente', state: () => { const s = cella([P(A, [[LB, 54]], 'k', undefined, { o: 'prova-c2-0b6e-4c55' })], { blocked: [LB] }); s.orders.push({ id: 'prova-c2-0b6e-4c55', customer: 'Pasticceria Sole PROVA', destination: 'Via PROVA 1', status: 'prepared', lines: [], documents: [] } as unknown as State['orders'][number]); return s; }, kinds: ['fermo'], text: /^…0003 in uscita per Pasticceria Sole PROVA: Lotto bloccato 261203$/ },
  { name: 'caso 23: in uscita, ordine non trovato → numero corto dell’ordine, mai l’identificativo lungo', state: () => cella([P(A, [[LB, 54]], 'k', undefined, { o: 'prova-c2-0b6e-4c55' })], { blocked: [LB] }), kinds: ['fermo'], text: /^…0003 in uscita per l’ordine PROVA-C2: Lotto bloccato 261203$/ },
  { name: 'caso 2: stessi articoli, lotti diversi → nessun avviso qui (giallo solo in cella)', state: () => cella([P(A, [[L1, 30], [L2, 24]], 'c', 'LA03')]), kinds: [] },
  { name: 'caso 3: articoli diversi → Pedane miste da sciogliere', state: () => cella([P(A, [[L1, 30], [LY, 24]], 'c', 'LA03')]), kinds: ['mista'], text: /…0003 al posto LA03: 261201 30 cartoni, 261205 24 cartoni/, remedy: /leggi la pedana, poi un foglio PEDANA NUOVA/ },
  { name: 'mista in uscita: non è da sciogliere (va al cliente)', state: () => cella([P(A, [[L1, 30], [LY, 24]], 'k', undefined, { o: 'o1' })]), kinds: [] },
  { name: 'caso 33: Sposta senza OK → da confermare', state: () => cella([P(A, [[L1, 54]], 'c', 'LA03', { ok: false })]), kinds: ['conferma'], remedy: /tocca OK/ },
  { name: 'caso 30: «Non so» → conto che non torna sulla pedana', state: () => cella([P(A, [[L1, 54]], 'c', 'LA03', { ok: false, why: '4 cartoni in più: lotto da controllare' })]), kinds: ['conto'], text: /4 cartoni in più: lotto da controllare/ },
  { name: 'caso 15: lotto con più giacenza delle pedane → cartoni senza pedana', state: () => cella([P(A, [[L1, 50]], 'c', 'LA03')], { qty: { [L1]: 54 } }), kinds: ['conto'], text: /^261201: 4 cartoni senza pedana$/ },
  { name: 'caso 16: pedane con più cartoni del lotto → conta da rifare, nessun blocco', state: () => cella([P(A, [[L1, 54]], 'c', 'LA03'), P(B, [[L1, 10]], 'c', 'LA04')], { qty: { [L1]: 54 } }), kinds: ['conto'], text: /261201: conta da rifare: 10 cartoni in più/ },
  { name: 'caso 14 e G10: «Non la trovo» → da cercare', state: () => cella([P(B, [[L1, 54]], 'c', 'LA07', { why: SEARCH_WHY })]), kinds: ['cercare'], text: /…0007 da cercare \(era al posto LA07\)/ },
  { name: 'foglio non stampato da ieri → senza foglio', state: () => cella([{ c: A, s: 'n', r: [[L1, 54]], src: 'sessione-prova', d: '2026-12-14' }]), kinds: ['foglio'], remedy: /Fogli pedana da stampare, poi Stampa tutti/ },
  { name: 'nata oggi, foglio non ancora stampato: è solo in coda, non un problema', state: () => cella([{ c: 'P2612150001', s: 'n', r: [[L1, 54]], src: 'sessione-prova', d: TODAY }]), kinds: [] },
  { name: 'caso 27: restano 5 fogli PEDANA NUOVA → Stampa il blocchetto', state: () => cella([], { blanks: 5 }), kinds: ['blocchetto'], text: /Restano 5 fogli PEDANA NUOVA/, remedy: /^Stampa il blocchetto$/ },
  { name: 'caso 27: 6 fogli rimasti → ancora niente', state: () => cella([], { blanks: 6 }), kinds: [] },
  { name: 'blocchetto finito', state: () => cella([], { blanks: 0 }), kinds: ['blocchetto'], text: /finiti/ },
  { name: 'errore dell\'interruttore (palletCfg.err)', state: () => { const s = cella([]); s.palletCfg!.err = 'Pedane non nate: lavorazione PROVA'; return s; }, kinds: ['errore'], text: /lavorazione PROVA/ },
  { name: 'partite e chiuse non danno avvisi', state: () => cella([P(A, [[L1, 54]], 'x'), P(B, [], 'z', undefined, { why: A })], { qty: { [L1]: 0 } }), kinds: [] },
];

for (const row of TABLE) test(`tabella: ${row.name}`, () => {
  const s = row.state();
  const before = JSON.stringify(s);
  const list = palletIssues(s, TODAY);
  assert.deepEqual(list.map(i => i.kind), row.kinds);
  if (row.text) assert.match(list[0].text, row.text);
  if (row.remedy) assert.match(list[0].remedy ?? '', row.remedy);
  assert.equal(JSON.stringify(s), before, 'palletIssues non cambia lo stato');
});

test('priorità: bloccati, miste, da confermare, conti, da cercare, senza foglio, blocchetto, errore', () => {
  const s = cella([
    { c: C, s: 'n', r: [[L2, 20]], src: 'sessione-prova', d: '2026-12-14' },
    P(B, [[L1, 54]], 'c', 'LA07', { why: SEARCH_WHY }),
    P('P2612140021', [[L1, 54]], 'c', 'LA08', { ok: false }),
    P(A, [[L1, 30], [LY, 24]], 'c', 'LA03'),
    P('P2612140031', [[L1, 10], [LB, 5]], 'c', 'LA05'),
  ], { blocked: [LB], qty: { [L1]: 200 }, blanks: 3 });
  s.palletCfg!.err = 'errore di prova';
  assert.deepEqual(kinds(s), ['fermo', 'mista', 'conferma', 'conto', 'cercare', 'foglio', 'blocchetto', 'errore']);
  const { toFix, mixed } = splitIssues(palletIssues(s, TODAY));
  assert.deepEqual(mixed.map(i => i.code), [A], 'miste in elenco separato');
  assert.ok(!toFix.some(i => i.kind === 'mista'));
});

// ---------- Il rimedio fa sparire l'avviso (con le regole vere del server) ----------

test('rimedio caso 21: sposta il lotto bloccato su PEDANA NUOVA → la mista torna pulita', () => {
  const s = cella([P(A, [[L1, 30], [LB, 24]], 'c', 'LA03')], { blocked: [LB] });
  const n = s.pallets!.find(p => p.s === 'b')!.c;
  ok(applyMove(s, { type: 'pallet.move', from: A, to: n, n: 24, lot: LB, ok: true } as MoveAction, NOW));
  const list = of(s, 'fermo');
  assert.deepEqual(list.map(i => i.code), [n], 'resta solo la nuova pedana di soli bloccati');
  assert.match(list[0].remedy!, /BLOCCATI/);
  s.lots.find(l => l.id === LB)!.blocked = 0;
  assert.deepEqual(of(s, 'fermo'), [], 'lotto sbloccato: niente più FERMO');
});

test('rimedio caso 3: sciolta la mista in cella → sparisce dalle miste', () => {
  const s = cella([P(A, [[L1, 30], [LY, 24]], 'c', 'LA03')]);
  assert.equal(splitIssues(palletIssues(s, TODAY)).mixed.length, 1);
  const n = s.pallets!.find(p => p.s === 'b')!.c;
  ok(applyMove(s, { type: 'pallet.move', from: A, to: n, n: 24, lot: LY, ok: true } as MoveAction, NOW));
  assert.equal(splitIssues(palletIssues(s, TODAY)).mixed.length, 0);
});

test('rimedio caso 33: OK in cella → non più da confermare', () => {
  const s = cella([P(A, [[L1, 54]], 'c', 'LA03', { ok: false })]);
  assert.deepEqual(kinds(s), ['conferma']);
  ok(applyConfirm(s, { type: 'pallet.confirm', code: A } as ConfirmAction));
  assert.deepEqual(kinds(s), []);
});

test('rimedio caso 15: i 4 cartoni ritrovati con «Non è così» → il conto torna', () => {
  const s = cella([P(A, [[L1, 50]], 'c', 'LA03')], { qty: { [L1]: 54 } });
  assert.deepEqual(kinds(s), ['conto']);
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 54, lot: L1 } as FixAction, NOW));
  assert.deepEqual(kinds(s), []);
});

test('caso 15 al contrario: «Non è così» in meno fa nascere l\'avviso «senza pedana»', () => {
  const s = cella([P(A, [[L1, 54]], 'c', 'LA03')]);
  assert.deepEqual(kinds(s), []);
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 50 } as FixAction, NOW));
  assert.deepEqual(palletIssues(s, TODAY).map(i => i.text), ['261201: 4 cartoni senza pedana']);
});

test('caso 30: «Non so» → resta in Pedane da sistemare come conto che non torna', () => {
  const s = cella([P(A, [[L1, 50]], 'c', 'LA03')], { qty: { [L1]: 54 } });
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 54, unknown: true } as FixAction, NOW));
  assert.deepEqual(palletIssues(s, TODAY).map(i => `${i.kind}:${i.code}`), [`conto:${A}`, 'conto:261201']);
  assert.match(of(s, 'conto')[0].remedy!, /scegli il lotto/);
});

// Caso 30, rimedio (collaudo P7, difetto 2): dopo «Non so» la cella riconta la pedana e tocca «Non è così». Con il lotto
// scelto i cartoni tornano sul lotto; con lo stesso numero scritto il conto era giusto. In tutti e due i casi applyFix toglie
// il segno «Non so» (ok:false e why) e l'avviso sparisce. Un nuovo «Non so» lo rimette.
test('rimedio caso 30: dopo «Non so», «Non è così» con il lotto → sparisce', () => {
  const s = cella([P(A, [[L1, 50]], 'c', 'LA03')], { qty: { [L1]: 54 } });
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 54, unknown: true } as FixAction, NOW));
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 54, lot: L1 } as FixAction, NOW));
  assert.deepEqual(kinds(s), []);
  const p = s.pallets!.find(x => x.c === A)!;
  assert.equal(p.why, undefined); assert.equal(p.ok, undefined);
  assert.deepEqual(p.r, [[L1, 54]]);
});

test('rimedio caso 30: dopo «Non so», ricontata con il numero già scritto → sparisce (resta il conto del lotto)', () => {
  const s = cella([P(A, [[L1, 50]], 'c', 'LA03')], { qty: { [L1]: 54 } });
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 54, unknown: true } as FixAction, NOW));
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 50 } as FixAction, NOW));
  assert.deepEqual(palletIssues(s, TODAY).map(i => `${i.kind}:${i.code}`), ['conto:261201']);
  assert.deepEqual(s.pallets!.find(x => x.c === A)!.r, [[L1, 50]]);
});

test('rimedio caso 30: dopo «Non so», ricontata con meno cartoni → toglie dal lotto e sparisce il segno', () => {
  const s = cella([P(A, [[L1, 50]], 'c', 'LA03')]);
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 54, unknown: true } as FixAction, NOW));
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 48 } as FixAction, NOW));
  assert.deepEqual(palletIssues(s, TODAY).map(i => i.text), ['261201: 2 cartoni senza pedana']);
});

// «Non so» con cartoni in meno su una mista (collaudo P5, segno «N cartoni in meno: lotto da controllare»): anche questo
// segno si toglie ricontando con il conto certo (lib/pallets-move.ts, applyFix, DONT_KNOW_LESS_TAIL).
test('rimedio «Non so» in meno sulla mista: «Non è così» con il lotto → il segno sparisce, i cartoni vanno «senza pedana»', () => {
  const s = cella([P(A, [[L1, 30], [L2, 24]], 'c', 'LA03')]);
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 50, unknown: true } as FixAction, NOW));
  const p = () => s.pallets!.find(x => x.c === A)!;
  assert.equal(p().why, '4 cartoni in meno: lotto da controllare');
  assert.deepEqual(p().r, [[L1, 30], [L2, 24]], 'con «Non so» nessun lotto indovinato');
  assert.ok(palletIssues(s, TODAY).some(i => i.code === A), 'la pedana è in Pedane da sistemare');
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 50, lot: L2 } as FixAction, NOW));
  assert.equal(p().why, undefined); assert.equal(p().ok, undefined);
  assert.deepEqual(p().r, [[L1, 30], [L2, 20]]);
  assert.ok(!palletIssues(s, TODAY).some(i => i.code === A), 'la pedana non è più da sistemare');
  assert.ok(palletIssues(s, TODAY).some(i => /4 cartoni senza pedana/.test(i.text)), 'i 4 cartoni tolti sono «senza pedana»');
});

test('rimedio «Non so» in meno sulla mista: ricontata con il numero già scritto → il segno sparisce, righe uguali', () => {
  const s = cella([P(A, [[L1, 30], [L2, 24]], 'c', 'LA03')]);
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 50, unknown: true } as FixAction, NOW));
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 54 } as FixAction, NOW));
  const p = s.pallets!.find(x => x.c === A)!;
  assert.equal(p.why, undefined); assert.equal(p.ok, undefined);
  assert.deepEqual(p.r, [[L1, 30], [L2, 24]]);
  assert.deepEqual(kinds(s), []);
  // Un nuovo «Non so» lo rimette; un altro «Non so» con lo stesso numero non cambia niente.
  ok(applyFix(s, { type: 'pallet.fix', code: A, n: 51, unknown: true } as FixAction, NOW));
  assert.equal(s.pallets!.find(x => x.c === A)!.why, '3 cartoni in meno: lotto da controllare');
});

// Collaudo P7, difetto 1: Metti al posto (applyPlace) toglie il segno «da cercare», come dice il «Dopo:»
// («leggila, poi leggi il posto»); così la pedana torna anche nelle proposte di carico (pallets-load.ts, proposta).
test('rimedio da cercare: ritrovata e messa al posto → sparisce', () => {
  const s = cella([P(B, [[L1, 54]], 'c', 'LA07', { why: SEARCH_WHY })]);
  assert.deepEqual(kinds(s), ['cercare']);
  ok(applyPlace(s, { type: 'pallet.place', code: B, l: 'LA09' } as PlaceAction, NOW));
  assert.deepEqual(kinds(s), []);
  assert.equal(s.pallets!.find(x => x.c === B)!.why, undefined);
});

test('da cercare: Metti al posto non tocca il segno «Non so» né il «da confermare»', () => {
  const s = cella([P(A, [[L1, 54]], 'c', 'LA03', { ok: false, why: '4 cartoni in più: lotto da controllare' }), P(B, [[L1, 10]], 'c', 'LA04', { ok: false })], { qty: { [L1]: 64 } });
  ok(applyPlace(s, { type: 'pallet.place', code: A, l: 'LA09' } as PlaceAction, NOW));
  ok(applyPlace(s, { type: 'pallet.place', code: B, l: 'LA10' } as PlaceAction, NOW));
  assert.deepEqual(kinds(s), ['conferma', 'conto']);
});

test('rimedio senza foglio: Stampa tutti + «I fogli sono usciti bene?» Sì → sparisce', () => {
  const s = cella([{ c: A, s: 'n', r: [[L1, 54]], src: 'sessione-prova', d: '2026-12-14' }]);
  assert.deepEqual(kinds(s), ['foglio']);
  ok(applyPrinted(s, { type: 'pallet.printed', codes: [A], keys: printedKeys(s, [A]) } as PrintedAction, NOW)); // il «Sì» porta l'impronta della carta (collaudo P3)
  assert.deepEqual(kinds(s), []);
});

test('rimedio blocchetto: Stampa il blocchetto → sparisce', () => {
  const s = cella([], { blanks: 5 });
  assert.deepEqual(kinds(s), ['blocchetto']);
  applyBlank(s, NOW);
  assert.deepEqual(kinds(s), []);
});

// ---------- Riepilogo di fine turno ----------

test('riepilogo di fine turno: numeri del giorno e avvisi ancora aperti', () => {
  const s = cella([
    { c: 'P2612150001', s: 'c', r: [[L1, 54]], src: 'sessione-prova', l: 'LA01', d: TODAY, f: 1 },
    P(A, [[L1, 30], [LY, 24]], 'c', 'LA03'),
    P(B, [[L2, 54]], 'x', undefined, { d: TODAY }),
    P(C, [[L2, 20]], 'k', undefined, { o: 'o1' }),
  ], { qty: { [L2]: 20 } });
  const sum = shiftSummary(s, TODAY);
  const get = (label: string) => sum.rows.find(([l]) => l === label)?.[1];
  const R = SISTEMA.summaryRows;
  assert.equal(get(R.born), 1);
  assert.equal(get(R.inCell), 2);
  assert.equal(get(R.outgoing), 1);
  assert.equal(get(R.gone), 1);
  assert.equal(get(R.mixed), 1);
  assert.equal(get(R.toFix), 0);
  assert.equal(get(R.blank), 20);
  assert.deepEqual(sum.open.map(i => i.kind), ['mista']);
});

// ---------- Scritte ----------

test('scritte: nessuna parola vietata, «posto» mai accanto a «camion» (C15a)', () => {
  const texts: string[] = [];
  const walk = (v: unknown) => { if (typeof v === 'string') texts.push(v); else if (typeof v === 'function') { try { const r = (v as (...a: unknown[]) => unknown)('P2612150031', 'LA03', 4); if (typeof r === 'string') texts.push(r); } catch { /* firma diversa */ } } else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(SISTEMA);
  for (const row of TABLE) for (const i of palletIssues(row.state(), TODAY)) texts.push(i.text, i.remedy ?? '');
  assert.ok(texts.length > 40);
  for (const t of texts) { assert.equal(parolaVietata(t), undefined, t); if (/camion/i.test(t)) assert.ok(!/\bposto\b/i.test(t), t); }
});

// ---------- Proprietà: 300 giri a seme fisso ----------

test('proprietà (300 giri, seme 20261215): mai un errore, stato intatto, ordine di priorità, miste solo con articoli diversi', () => {
  const rnd = seeded(20261215);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const lots = [L1, L2, LY, LB, 'lot-sconosciuto'];
  const statuses: CellPallet['s'][] = ['n', 'c', 'c', 'c', 'k', 'x', 'z', 'b'];
  for (let k = 0; k < 300; k++) {
    const pallets: CellPallet[] = [];
    const count = Math.floor(rnd() * 12);
    for (let j = 0; j < count; j++) {
      const s = pick(statuses);
      const rows: [string, number][] = s === 'b' ? [] : Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => [pick(lots), Math.floor(rnd() * 60)] as [string, number]);
      const day = rnd() < 0.5 ? '14' : '15';
      pallets.push({ c: `P2612${day}${String(j).padStart(4, '0')}`, s, r: rows, ...(rnd() < 0.6 ? { l: `LA${String(j).padStart(2, '0')}` } : {}), ...(rnd() < 0.15 ? { ok: false as const } : {}), ...(rnd() < 0.1 ? { why: pick([SEARCH_WHY, '3 cartoni in più: lotto da controllare']) } : {}), ...(rnd() < 0.7 ? { f: 1 } : {}), ...(s === 'k' ? { o: 'o-prova' } : {}), d: `2026-12-${day}` });
    }
    const st = cella([], { blocked: rnd() < 0.4 ? [LB] : [], blanks: Math.floor(rnd() * 8) });
    st.pallets = [...pallets, ...st.pallets!];
    for (const l of st.lots) l.quantity = Math.floor(rnd() * 150);
    if (rnd() < 0.1) st.palletCfg!.err = 'errore PROVA';
    const before = JSON.stringify(st);
    let list: Issue[] = [];
    assert.doesNotThrow(() => { list = palletIssues(st, TODAY); }, `giro ${k}`);
    assert.equal(JSON.stringify(st), before, `giro ${k}: stato intatto`);
    const ranks = list.map(i => ISSUE_ORDER.indexOf(i.kind as IssueKind));
    assert.ok(ranks.every(r => r >= 0), `giro ${k}: tipo noto`);
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), `giro ${k}: ordine di priorità`);
    for (const i of list) { assert.ok(i.text && i.remedy, `giro ${k}: testo e rimedio`); assert.equal(parolaVietata(i.text + ' ' + i.remedy), undefined); }
    // Miste: esattamente le pedane in cella (n, c) con più di un articolo vivo.
    const product = (id: string) => st.lots.find(l => l.id === id)?.productId ?? `?${id}`;
    const expectMixed = pallets.filter(p => (p.s === 'c' || p.s === 'n') && new Set(p.r.filter(([, n]) => n > 0).map(([id]) => product(id))).size > 1).map(p => p.c);
    assert.deepEqual(list.filter(i => i.kind === 'mista').map(i => i.code), expectMixed, `giro ${k}: miste`);
    // Ogni avviso di pedana parla di una pedana viva (mai partite, chiuse, bianche).
    for (const i of list) if (/^P\d{10}$/.test(i.code)) assert.ok(['n', 'c', 'k'].includes(pallets.find(p => p.c === i.code)!.s), `giro ${k}: ${i.code}`);
    // Interruttore spento: niente.
    st.palletCfg!.on = false;
    assert.deepEqual(palletIssues(st, TODAY), []);
  }
});
