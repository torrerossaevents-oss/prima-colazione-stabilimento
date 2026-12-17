/**
 * Pedane P5 (15/12/2026): Sposta cartoni, «Non è così», OK, «Annulla l'ultima», scheda della pedana.
 * Criterio C8 (architetto.md v3.1): casi 1-3, 8-18, 21, 30, 33 e la parte di P5 del 34 (codice pedana in minuscolo) come prove; proprietà 3 su 300 giri a seme fisso 20261215
 * («spostare, unire, caricare non cambia mai quanti cartoni ho di un lotto»); caso 1 = 2 letture + 1 tocco.
 * Ordine delle letture unico: planMove riceve sempre (da = pedana da cui togli, verso = dove metti). Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, type State } from '../lib/domain.ts';
import type { CellPallet, PalletRead } from '../lib/pallets.ts';
import { PEDANE, parolaVietata } from '../lib/pedane-parole.ts';
import {
  applyConfirm, applyFix, applyMove, applyUndo, cassettaStep, countPlace, palletFermo, palletKindName, palletView, planMove,
  fixChoice, recountLots, SPOSTA, toConfirm, undoAction, UNDO_LIMIT_MS, type ConfirmAction, type FixAction, type MoveAction, type UndoAction,
} from '../lib/pallets-move.ts';

const NOW = '2026-12-15T09:00:00.000Z';
const A = 'P2612150003', B = 'P2612150007', C = 'P2612150011', N = 'P2612150091', N2 = 'P2612150092', K = 'P2612150040';
const L1 = 'lot-l1', L2 = 'lot-l2', L3 = 'lot-y', LB = 'lot-bloccato';

/** Cella di prova: articolo X PROVA (9 × 6 = 54), articolo Y PROVA; L1 più vecchio di L2. */
function cella(pallets: CellPallet[], blocked: string[] = []): State {
  const s = initialState();
  s.products.push(
    { id: 'px', code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
    { id: 'py', code: 'Y-PROVA', name: 'Treccia PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
  );
  const lot = (id: string, productId: string, code: string, quantity: number) => ({ id, productId, code, expiry: '2027-12-01', area: 'cella', quantity, blocked: blocked.includes(id) ? quantity : 0 });
  s.lots.push(lot(L1, 'px', '261201', 200), lot(L2, 'px', '261210', 200), lot(L3, 'py', '261205', 200), lot(LB, 'px', '261203', 200));
  s.palletCfg = { on: true, seq: 100, blank: 20 };
  s.pallets = pallets;
  return s;
}
const P = (c: string, r: [string, number][], s: CellPallet['s'] = 'c', l?: string): CellPallet => ({ c, s, r, ...(l ? { l } : {}), d: '2026-12-14' });
const blank = (c: string): CellPallet => ({ c, s: 'b', r: [] });
const get = (s: State, c: string) => s.pallets!.find(p => p.c === c)!;
const lotQty = (s: State) => s.lots.map(l => `${l.id}=${l.quantity}`).join();
/** Cartoni per lotto sulle pedane vive (proprietà 3). */
function sums(s: State) {
  const out: Record<string, number> = {};
  for (const p of s.pallets ?? []) if (p.s !== 'x' && p.s !== 'b') for (const [id, n] of p.r) out[id] = (out[id] ?? 0) + n;
  for (const k of Object.keys(out)) if (!out[k]) delete out[k];
  return out;
}
const read = (code: string, at = NOW): PalletRead => ({ at, code, esito: 'ok' });
/** Esegue l'azione proposta da planMove come farebbe il server, e controlla che i lotti non cambino. */
function doMove(s: State, step: ReturnType<typeof planMove>, at = NOW) {
  assert.ok(step.action, `nessuna azione: ${step.card.title}`);
  const a = step.action as unknown as MoveAction;
  const before = lotQty(s); const sumBefore = sums(s);
  const done = applyMove(s, { ...a, read: read(a.to, at) }, at);
  assert.ok(!('error' in done), 'error' in done ? done.error : '');
  assert.equal(lotQty(s), before, 'Lot.quantity non cambia');
  assert.deepEqual(sums(s), sumBefore, 'cartoni per lotto uguali');
  return done as { detail: string; read?: PalletRead };
}

test('caso 1 (a): B → A, Tutta = A intera 54, B chiusa «unita in A», 2 letture + 1 tocco, nessuna ristampa', () => {
  const s = cella([P(A, [[L1, 30]], 'c', 'LA03'), P(B, [[L1, 24]], 'c', 'LB01')]);
  // Letture: 1) B (da cui togli), 2) A (dove metti). planMove(da, verso).
  const step = planMove(s, B, A);
  assert.equal(step.bip, 1);
  assert.equal(step.card.title, '24');
  assert.equal(step.dopo, `${SPOSTA.toss(B)} · ${SPOSTA.write(54, A)}`);
  assert.equal(step.dopo, 'Butta il foglio di …0007 nella cassetta · Scrivi 54 su …0003');
  const done = doMove(s, step);
  assert.deepEqual(get(s, A).r, [[L1, 54]]);
  assert.equal(get(s, A).l, 'LA03');
  assert.equal(get(s, B).s, 'z'); assert.equal(get(s, B).why, A); assert.deepEqual(get(s, B).r, []);
  assert.match(done.detail, /P2612150007 chiusa: unita in P2612150003/);
  assert.equal(palletKindName(s, get(s, A)), PEDANE.whole);
  // 1 tocco: OK.
  assert.equal(get(s, A).ok, false);
  const ok = applyConfirm(s, { type: 'pallet.confirm', code: A });
  assert.ok(!('error' in ok)); assert.equal(get(s, A).ok, undefined);
  // Nessuna ristampa: lotti di A uguali a prima (solo L1), nessun campo di stampa toccato.
  assert.equal(get(s, A).f, undefined);
});

test('caso 2 (b): stesso articolo, lotti diversi = A mista con avviso giallo «più vecchio sopra»', () => {
  const s = cella([P(A, [[L1, 30]]), P(B, [[L2, 24]])]);
  const step = planMove(s, B, A);
  assert.equal(step.bip, 1);
  assert.equal(step.ask, SPOSTA.olderOnTop);
  assert.match(step.dopo, /Scrivi lotto e cartoni sulle righe di …0003/);
  const done = doMove(s, step);
  assert.deepEqual(get(s, A).r, [[L1, 30], [L2, 24]]);
  assert.equal(palletKindName(s, get(s, A)), PEDANE.mixed);
  assert.match(done.detail, /metti il più vecchio sopra/);
});

test('caso 3 (c): articoli diversi = mista, avviso giallo e «Pedane miste da sciogliere»', () => {
  const s = cella([P(A, [[L1, 30]]), P(B, [[L3, 24]])]);
  const step = planMove(s, B, A);
  assert.equal(step.bip, 1);
  assert.equal(step.ask, SPOSTA.mixedProducts);
  assert.ok(step.ask!.includes(PEDANE.mixedToSplit));
  doMove(s, step);
  assert.equal(palletView(s, A)!.warn, SPOSTA.mixedProducts);
});

test('caso 8: tutto da A verso un foglio PEDANA NUOVA = A chiusa, N nuova senza posto, un foglio bianco in meno', () => {
  const s = cella([P(A, [[L1, 54]], 'c', 'LA03'), blank(N)]);
  const step = planMove(s, A, N);
  assert.equal(step.card.title, '54');
  assert.match(step.dopo, /Butta il foglio di …0003 nella cassetta · Scrivi lotto e cartoni sulle righe di …0091 · Metti al posto …0091/);
  doMove(s, step);
  assert.equal(get(s, A).s, 'z'); assert.equal(get(s, A).why, N); assert.equal(get(s, A).l, undefined);
  assert.equal(get(s, N).s, 'n'); assert.deepEqual(get(s, N).r, [[L1, 54]]);
  assert.equal(s.palletCfg!.blank, 19);
});

test('caso 9: stessa coppia letta due volte = nessuna seconda azione', () => {
  const s = cella([P(A, [[L1, 30]]), P(B, [[L1, 24]])]);
  doMove(s, planMove(s, B, A));
  const again = planMove(s, B, A);
  assert.equal(again.action, undefined);
  assert.equal(again.bip, 1);
  assert.equal(again.card.title, SPOSTA.alreadyIn(B, A));
  assert.ok('error' in applyMove(s, { type: 'pallet.move', from: B, to: A, n: 24 }, NOW));
});

test('caso 10: Sposta con 0 cartoni = rifiuto gentile, niente cambia', () => {
  const s = cella([P(A, [[L1, 30]]), P(B, [[L1, 24]])]);
  const before = JSON.stringify(s);
  const step = planMove(s, B, A, 0);
  assert.equal(step.action, undefined); assert.equal(step.bip, 2); assert.equal(step.card.title, SPOSTA.zero);
  assert.deepEqual(applyMove(s, { type: 'pallet.move', from: B, to: A, n: 0 }, NOW), { error: SPOSTA.zero });
  assert.equal(JSON.stringify(s), before);
});

test('caso 11: DA già chiusa = «…0007 è chiusa: unita in …0003», 2 bip', () => {
  const s = cella([P(A, [[L1, 54]]), { c: B, s: 'z', r: [], why: A }, P(C, [[L1, 10]])]);
  const step = planMove(s, B, C);
  assert.equal(step.action, undefined); assert.equal(step.bip, 2);
  assert.equal(step.card.title, '…0007 è chiusa: unita in …0003');
});

test('caso 12 (f): unite senza leggere, foglio nella cassetta = «Dove sono andati…», poi Sposta con l’ora vera', () => {
  const s = cella([P(A, [[L1, 30]]), P(B, [[L1, 24]])]);
  const c = cassettaStep(s, B);
  assert.equal(c.bip, 2);
  assert.equal(c.card.title, 'Dove sono andati i 24 cartoni di …0007? Leggi la pedana');
  const vera = '2026-12-15T08:41:00.000Z';
  const step = planMove(s, B, A);
  const a = step.action as unknown as MoveAction;
  const done = applyMove(s, { ...a, read: read(A, vera) }, NOW);
  assert.ok(!('error' in done));
  assert.equal(get(s, A).u, vera);
  assert.equal((done as { read?: PalletRead }).read?.at, vera);
  assert.equal(cassettaStep(s, B).bip, 1);
});

test('caso 13 (f): due fogli su A = foglio di sopra (B) → A, come il caso 1', () => {
  const s = cella([P(A, [[L1, 30]]), P(B, [[L1, 24]])]);
  doMove(s, planMove(s, B, A));
  assert.deepEqual(get(s, A).r, [[L1, 54]]);
  assert.equal(get(s, B).s, 'z');
});

test('caso 14 (f): conta del posto, la pedana non letta è «da cercare»', () => {
  const s = cella([P(A, [[L1, 30]], 'c', 'LA03'), P(B, [[L1, 24]], 'c', 'LA03'), P(C, [[L1, 5]], 'c', 'LB01')]);
  assert.deepEqual(countPlace(s, 'LA03', [A]), [{ code: B, text: '…0007 da cercare' }]);
});

test('caso 15 (g): A segnata 54, contati 50 = A 50 e «4 cartoni senza pedana», lotto invariato', () => {
  const s = cella([P(A, [[L1, 54]])]);
  const before = lotQty(s);
  const done = applyFix(s, { type: 'pallet.fix', code: A, n: 50, read: read(A) }, NOW);
  assert.ok(!('error' in done));
  assert.deepEqual(get(s, A).r, [[L1, 50]]);
  assert.match((done as { detail: string }).detail, /261201: 4 cartoni senza pedana/);
  assert.equal(lotQty(s), before);
});

test('caso 16 (g): pedane con più cartoni del lotto = «conta da rifare», nessun blocco', () => {
  const s = cella([P(A, [[L1, 150]]), P(B, [[L1, 80]])]);
  assert.deepEqual(recountLots(s), [{ lotId: L1, extra: 30, text: '261201: conta da rifare' }]);
  doMove(s, planMove(s, B, A, 10));
  assert.deepEqual(get(s, A).r, [[L1, 160]]);
});

test('caso 17 (h): Annulla l’ultima entro 2 minuti; dopo, o se la pedana è cambiata, no', () => {
  const s = cella([P(A, [[L1, 30]]), P(B, [[L1, 24]])]);
  const prev = structuredClone(s.pallets!);
  doMove(s, planMove(s, B, A));
  const cur = structuredClone(s.pallets!.filter(p => p.c === A || p.c === B));
  const undo = undoAction(prev, cur, NOW) as unknown as UndoAction;
  const late = structuredClone(s);
  assert.deepEqual(applyUndo(late, undo, new Date(Date.parse(NOW) + UNDO_LIMIT_MS + 1000).toISOString()), { error: SPOSTA.undoLate });
  const changed = structuredClone(s);
  applyFix(changed, { type: 'pallet.fix', code: A, n: 50 }, NOW);
  assert.deepEqual(applyUndo(changed, undo, NOW), { error: SPOSTA.undoChanged });
  const ok = applyUndo(s, undo, new Date(Date.parse(NOW) + 60_000).toISOString());
  assert.ok(!('error' in ok));
  assert.deepEqual(get(s, A).r, [[L1, 30]]); assert.deepEqual(get(s, B).r, [[L1, 24]]); assert.equal(get(s, B).s, 'c');
});

test('caso 18 (h): unione da rifare dopo = Sposta al contrario verso un foglio PEDANA NUOVA (le chiuse non si riaprono)', () => {
  const s = cella([P(A, [[L1, 30]]), P(B, [[L1, 24]]), blank(N)]);
  doMove(s, planMove(s, B, A));
  const step = planMove(s, A, N, 24);
  assert.equal(step.bip, 1);
  doMove(s, step);
  assert.deepEqual(get(s, A).r, [[L1, 30]]); assert.deepEqual(get(s, N).r, [[L1, 24]]);
  assert.equal(get(s, B).s, 'z', 'B resta chiusa');
});

test('caso 21 (j): L2 bloccato su A mista = FERMO rosso 3 bip, i 24 di L2 solo su PEDANA NUOVA', () => {
  const s = cella([P(A, [[L1, 30], [L2, 24]], 'c', 'LA03'), blank(N), P(C, [[L1, 10]])], [L2]);
  const fermo = 'FERMO: togli 24 cartoni di 261210, mettili su un foglio PEDANA NUOVA al posto BLOCCATI (circa 5 minuti)';
  assert.equal(palletFermo(s, A), fermo);
  assert.equal(palletView(s, A)!.fermo, fermo);
  // Verso un'altra pedana: FERMO, niente si muove.
  const wrong = planMove(s, A, C);
  assert.equal(wrong.bip, 3); assert.equal(wrong.action, undefined); assert.equal(wrong.card.kind, 'fermo');
  assert.ok('error' in applyMove(s, { type: 'pallet.move', from: A, to: C, n: 54 }, NOW));
  assert.ok('error' in applyMove(s, { type: 'pallet.move', from: C, to: A, n: 10 }, NOW), 'niente sopra un lotto bloccato');
  // Verso PEDANA NUOVA: propone proprio i 24 di L2.
  const step = planMove(s, A, N);
  assert.equal(step.bip, 3); assert.equal(step.card.kind, 'fermo'); assert.equal(step.card.title, fermo);
  assert.deepEqual({ n: (step.action as unknown as MoveAction).n, lot: (step.action as unknown as MoveAction).lot }, { n: 24, lot: L2 });
  doMove(s, step);
  assert.deepEqual(get(s, A).r, [[L1, 30]]); assert.equal(palletFermo(s, A), undefined, 'A torna utilizzabile con L1');
  assert.deepEqual(get(s, N).r, [[L2, 24]]);
  for (const t of [fermo, SPOSTA.fermoOnto(A)]) { assert.ok(t.startsWith('FERMO')); assert.equal(parolaVietata(t), undefined); }
});

test('caso 30 (g): «Non è così» con più cartoni chiede il lotto; «Non so» = da controllare, l’OK non lo chiude', () => {
  const s = cella([P(A, [[L1, 54]])]);
  assert.deepEqual(applyFix(s, { type: 'pallet.fix', code: A, n: 60 }, NOW), { error: 'Di che lotto sono gli altri 6 cartoni?' });
  const known = structuredClone(s);
  assert.ok(!('error' in applyFix(known, { type: 'pallet.fix', code: A, n: 60, lot: L1 }, NOW)));
  assert.deepEqual(get(known, A).r, [[L1, 60]]);
  const done = applyFix(s, { type: 'pallet.fix', code: A, n: 60, unknown: true } as FixAction, NOW);
  assert.ok(!('error' in done));
  assert.deepEqual(get(s, A).r, [[L1, 54]], 'nessun lotto indovinato');
  assert.equal(get(s, A).why, '6 cartoni in più: lotto da controllare');
  assert.deepEqual(toConfirm(s).map(p => p.c), [A]);
  assert.deepEqual(applyConfirm(s, { type: 'pallet.confirm', code: A } as ConfirmAction), { error: '6 cartoni in più: lotto da controllare' });
});

test('caso 33 (a): Sposta senza Foglio di carico e iPad non a vista = 1 bip, ok:false, nel Riepilogo', () => {
  const s = cella([P(A, [[L1, 30]]), P(B, [[L1, 24]])]);
  const step = planMove(s, B, A);
  assert.equal(step.bip, 1);
  doMove(s, step);
  assert.equal(get(s, A).ok, false);
  assert.deepEqual(toConfirm(s).map(p => p.c), [A]);
});

test('ordine unico: da = pedana da cui togli, verso = dove metti; il foglio PEDANA NUOVA come «da» non fa niente', () => {
  const s = cella([P(A, [[L1, 30]]), blank(N)]);
  const step = planMove(s, N, A);
  assert.equal(step.action, undefined); assert.equal(step.bip, 2); assert.equal(step.card.title, PEDANE.firstPallet);
  assert.equal(get(s, N).s, 'b');
});

test('porte: pedane in uscita, partite, stessa pedana, codici e lotti sbagliati non cambiano niente', () => {
  const s = cella([P(A, [[L1, 30], [L2, 10]]), P(B, [[L1, 24]]), P(K, [[L1, 54]], 'k'), { c: C, s: 'x', r: [[L1, 5]] }]);
  const before = JSON.stringify(s);
  const bad: [MoveAction, string][] = [
    [{ type: 'pallet.move', from: B, to: K, n: 4 }, SPOSTA.outgoing(K)],
    [{ type: 'pallet.move', from: K, to: B, n: 4 }, SPOSTA.outgoing(K)],
    [{ type: 'pallet.move', from: C, to: B, n: 4 }, SPOSTA.gone(C)],
    [{ type: 'pallet.move', from: B, to: B, n: 4 }, SPOSTA.same],
    [{ type: 'pallet.move', from: 'L-A03', to: B, n: 4 }, PEDANE.errCode],
    [{ type: 'pallet.move', from: B, to: A, n: 25 }, SPOSTA.tooMany(24)],
    [{ type: 'pallet.move', from: A, to: B, n: 5 }, SPOSTA.whichLot],
    [{ type: 'pallet.move', from: A, to: B, n: 5, lot: L3 }, SPOSTA.whichLot],
    [{ type: 'pallet.move', from: B, to: A, n: 2.5 }, SPOSTA.zero],
    [{ type: 'pallet.move', from: B, to: A, n: '4' as unknown as number }, SPOSTA.zero],
    [{ type: 'pallet.move', from: B, to: A, n: 4, read: { at: 'ieri', code: B, esito: 'ok' } }, PEDANE.errRead],
  ];
  for (const [a, why] of bad) assert.deepEqual(applyMove(s, a, NOW), { error: why }, JSON.stringify(a));
  assert.equal(JSON.stringify(s), before);
  // Pedana mista, una parte con il lotto scelto: va.
  const step = planMove(s, A, B, 5, L2);
  assert.equal(step.bip, 1);
  doMove(s, step);
  assert.deepEqual(get(s, A).r, [[L1, 30], [L2, 5]]);
});

test('scritte di P5: nessuna parola vietata, FERMO e mai «posto» accanto a «camion»', () => {
  const all: string[] = [];
  for (const v of Object.values(SPOSTA)) {
    if (typeof v === 'string') all.push(v);
    else if (typeof v === 'function') for (const args of [[24, 'P2612150007'], ['P2612150007', 'P2612150003'], [24, '261210'], [['P2612150003']], [3]]) { try { const t = (v as (...a: unknown[]) => unknown)(...args); if (typeof t === 'string') all.push(t); } catch { /* firma diversa */ } }
    else all.push(...Object.values(v as Record<string, string>));
  }
  assert.ok(all.length > 40);
  for (const t of all) {
    assert.equal(parolaVietata(t), undefined, t);
    assert.ok(!/\bcamion\b/i.test(t) || !/\bposto\b/i.test(t), t);
  }
});

test('scheda della pedana: dati per la vista (righe, intera/resto/mista, posto, da confermare)', () => {
  const s = cella([P(A, [[L1, 30], [L2, 24]], 'c', 'LA03')]);
  s.pallets![0].ok = false;
  const v = palletView(s, A)!;
  assert.equal(v.title, 'Pedana …0003'); assert.equal(v.kind, PEDANE.mixed); assert.equal(v.total, 54); assert.equal(v.place, 'LA03');
  assert.deepEqual(v.rows.map(r => [r.lot, r.product, r.n]), [['261201', 'Cornetto PROVA', 30], ['261210', 'Cornetto PROVA', 24]]);
  assert.equal(v.toConfirm, true); assert.equal(v.layer, 9);
  assert.equal(palletView(s, 'P2612159999'), undefined);
});

// ---------- Proprietà 3: 300 giri a seme fisso ----------

function rng(seed: number) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('proprietà 3: 300 giri di spostamenti, rifiuti e annulli a caso non cambiano mai i cartoni per lotto né Lot.quantity', () => {
  const r = rng(20261215);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const lots = [L1, L2, L3, LB];
  let moves = 0, refused = 0, fermi = 0, undone = 0;
  for (let giro = 0; giro < 300; giro++) {
    const codes = Array.from({ length: 6 }, (_, k) => `P26121500${String(50 + k).padStart(2, '0')}`);
    const pallets: CellPallet[] = codes.map((c, k) => {
      if (k >= 4 && r() < 0.6) return blank(c);
      const rows: [string, number][] = [];
      for (const id of lots) if (r() < 0.4) rows.push([id, 1 + Math.floor(r() * 54)]);
      if (!rows.length) rows.push([L1, 1 + Math.floor(r() * 54)]);
      return P(c, rows, pick(['c', 'c', 'c', 'n', 'k'] as const), 'LA0' + (k % 3));
    });
    const s = cella(pallets, r() < 0.5 ? [LB] : []);
    const lotBefore = lotQty(s); const sumBefore = sums(s);
    for (let passo = 0; passo < 10; passo++) {
      const from = pick(codes), to = pick(codes);
      const lot = r() < 0.3 ? pick(lots) : undefined;
      const n = r() < 0.2 ? undefined : Math.floor(r() * 60) - 2;
      const step = planMove(s, from, to, n, lot);
      const snapshot = JSON.stringify(s);
      const prev = structuredClone(s.pallets!.filter(p => p.c === from || p.c === to));
      const dstBefore = structuredClone(s.pallets!.find(p => p.c === to));
      if (!step.action) {
        refused++;
        // Il server rifiuta quello che l'iPad rifiuta (stesse regole), e senza cambiare niente.
        if (n !== undefined && n > 0) assert.ok('error' in applyMove(s, { type: 'pallet.move', from, to, n, ...(lot ? { lot } : {}) }, NOW));
        assert.equal(JSON.stringify(s), snapshot);
        continue;
      }
      const a = step.action as unknown as MoveAction;
      if (step.bip === 3) fermi++;
      const done = applyMove(s, a, NOW);
      assert.ok(!('error' in done), `giro ${giro}: ${'error' in done ? done.error : ''}`);
      moves++;
      // Un lotto bloccato finisce solo su un foglio PEDANA NUOVA che era bianco.
      const blockedIds = s.lots.filter(l => l.blocked > 0).map(l => l.id);
      if (a.lot ? blockedIds.includes(a.lot) : prev.find(p => p.c === from)!.r.some(([id]) => blockedIds.includes(id))) assert.equal(dstBefore?.s, 'b', `giro ${giro}: lotto bloccato su pedana non bianca`);
      for (const p of s.pallets!) for (const [, k] of p.r) assert.ok(Number.isSafeInteger(k) && k > 0, `giro ${giro}: riga non valida`);
      if (r() < 0.2) {
        const cur = structuredClone(s.pallets!.filter(p => p.c === from || p.c === to));
        const u = applyUndo(s, undoAction(prev, cur, NOW) as unknown as UndoAction, NOW);
        assert.ok(!('error' in u)); undone++;
      }
      assert.deepEqual(sums(s), sumBefore, `giro ${giro} passo ${passo}: cartoni per lotto cambiati`);
      assert.equal(lotQty(s), lotBefore, `giro ${giro}: Lot.quantity cambiata`);
    }
  }
  // La prova deve davvero spostare, rifiutare, fermare e annullare (niente prova vuota).
  assert.ok(moves > 300 && refused > 300 && fermi > 5 && undone > 50, JSON.stringify({ moves, refused, fermi, undone }));
});

// Collaudo P5, giro 1 (15/12/2026): «Annulla l'ultima» con un «prima» inventato (R1, R1b), caso 34 per P5, «Non è così»
// su una pedana mista (R4).
test('Annulla l’ultima, porte (R1, R1b): un «prima» inventato, una pedana partita o una correzione non si annullano', () => {
  // R1: «prima» con 999 cartoni di L1 su una pedana che ne ha 30 = rifiuto, niente cambia.
  const s = cella([P(A, [[L1, 30]], 'c', 'LA03')]);
  const cur = structuredClone(s.pallets!);
  const before = JSON.stringify(s);
  const fake = applyUndo(s, undoAction([{ ...cur[0], r: [[L1, 999]] }], cur, NOW) as unknown as UndoAction, NOW);
  assert.deepEqual(fake, { error: SPOSTA.undoOnlyMove });
  assert.equal(JSON.stringify(s), before);
  // R1b: pedana partita (x) che tornerebbe «in cella» = rifiuto.
  const g = cella([{ c: A, s: 'x', r: [[L1, 54]], d: '2026-12-14' }]);
  const gone = JSON.stringify(g);
  assert.ok('error' in applyUndo(g, undoAction([{ ...g.pallets![0], s: 'c', l: 'LA03' }], structuredClone(g.pallets!), NOW) as unknown as UndoAction, NOW));
  assert.equal(JSON.stringify(g), gone);
  // Due pedane: cartoni inventati, lotto cambiato, pedana in uscita o partita riaperta = rifiuto.
  const t = cella([P(A, [[L1, 30]], 'c', 'LA03'), P(B, [[L1, 24]], 'c', 'LB01'), P(K, [[L1, 54]], 'k'), { c: C, s: 'x', r: [[L1, 5]] }]);
  const prev = structuredClone(t.pallets!.filter(p => p.c === A || p.c === B));
  doMove(t, planMove(t, B, A));
  const now = structuredClone(t.pallets!.filter(p => p.c === A || p.c === B));
  const snap = JSON.stringify(t);
  const variants: CellPallet[][] = [
    [{ ...prev[0], r: [[L1, 300]] }, prev[1]],
    [prev[0], { ...prev[1], r: [[L2, 24]] }],
    [prev[0], { ...prev[1], r: [[L1, 20]] }],
    [prev[0], { ...prev[1], s: 'x' }],
    [prev[0], { ...prev[1], s: 'k' }],
    [{ ...prev[0], s: 'x' }, prev[1]],
  ];
  for (const v of variants) {
    assert.ok('error' in applyUndo(t, undoAction(v, now, NOW) as unknown as UndoAction, NOW), JSON.stringify(v));
    assert.equal(JSON.stringify(t), snap);
  }
  // Il gesto vero si annulla ancora (caso 17).
  assert.ok(!('error' in applyUndo(t, undoAction(prev, now, NOW) as unknown as UndoAction, NOW)));
  assert.deepEqual(get(t, A).r, [[L1, 30]]); assert.deepEqual(get(t, B).r, [[L1, 24]]);
  // «Non è così» non si annulla con Annulla l'ultima: si corregge con un altro «Non è così» (resta nello storico).
  const f = cella([P(A, [[L1, 54]])]);
  const fPrev = structuredClone(f.pallets!);
  assert.ok(!('error' in applyFix(f, { type: 'pallet.fix', code: A, n: 50 }, NOW)));
  assert.deepEqual(applyUndo(f, undoAction(fPrev, structuredClone(f.pallets!), NOW) as unknown as UndoAction, NOW), { error: SPOSTA.undoOnlyMove });
  assert.deepEqual(get(f, A).r, [[L1, 50]]);
});

test('Annulla l’ultima, almeno 300 «prima» inventati a seme fisso: mai cartoni dal nulla, mai una partita o in uscita riaperta', () => {
  const r = rng(20261216);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  let accepted = 0, refused = 0;
  for (let giro = 0; giro < 800; giro++) {
    const s = cella([P(A, [[L1, 1 + Math.floor(r() * 54)]], 'c', 'LA03'), P(B, r() < 0.5 ? [[L1, 1 + Math.floor(r() * 30)]] : [[L1, 10], [L2, 1 + Math.floor(r() * 20)]], 'c', 'LB01'), blank(N)], r() < 0.3 ? [L2] : []);
    const from = pick([A, B]), to = pick([A, B, N]);
    const step = planMove(s, from, to, r() < 0.5 ? undefined : 1 + Math.floor(r() * 30), r() < 0.3 ? pick([L1, L2]) : undefined);
    if (!step.action) continue;
    const a = step.action as unknown as MoveAction;
    const prev = structuredClone(s.pallets!.filter(p => p.c === a.from || p.c === a.to));
    assert.ok(!('error' in applyMove(s, a, NOW)));
    const cur = structuredClone(s.pallets!.filter(p => p.c === a.from || p.c === a.to));
    const sumAfter = sums(s); const lots = lotQty(s);
    // Un «prima» cambiato a caso: cartoni, lotto, stato.
    const fake = structuredClone(prev);
    const p = pick(fake);
    const how = Math.floor(r() * 4);
    if (how === 0 && p.r.length) p.r[0] = [p.r[0][0], p.r[0][1] + 1 + Math.floor(r() * 500)];
    else if (how === 1 && p.r.length) p.r[0] = [p.r[0][0] === L1 ? L3 : L1, p.r[0][1]];
    else if (how === 2) p.s = pick(['x', 'k', 'z'] as const);
    else p.r.push([L3, 1 + Math.floor(r() * 54)]);
    const before = JSON.stringify(s);
    const u = applyUndo(s, undoAction(fake, cur, NOW) as unknown as UndoAction, NOW);
    if ('error' in u) { refused++; assert.equal(JSON.stringify(s), before, `giro ${giro}: rifiuto che cambia qualcosa`); continue; }
    accepted++;
    // Se un «prima» diverso viene accettato, non deve inventare cartoni né riaprire una pedana partita o in uscita.
    assert.deepEqual(sums(s), sumAfter, `giro ${giro}: cartoni per lotto cambiati`);
    assert.equal(lotQty(s), lots);
    for (const q of s.pallets!) assert.ok(q.s !== 'x' && q.s !== 'k', `giro ${giro}: pedana ${q.c} riaperta come ${q.s}`);
  }
  // Tutti i «prima» cambiati sono rifiutati, e i casi provati sono almeno 300 (niente prova vuota).
  assert.ok(accepted === 0 && refused >= 300, JSON.stringify({ accepted, refused }));
});

test('caso 34 per P5: la pistola scrive il codice della pedana in minuscolo o con spazi = stessa pedana; prefissi e posti no', () => {
  // La parte dei posti (L/A03, la03 → LA03) è di Metti al posto (P4, progetto-pezzi.json: casi di P4).
  const s = cella([P(A, [[L1, 30]], 'c', 'LA03'), P(B, [[L1, 24]], 'c', 'LB01')]);
  const good = planMove(s, B, A);
  for (const from of [B.toLowerCase(), ` ${B}`, `${B}\r`, `${B}\n`, 'p2612150007 ']) {
    const step = planMove(s, from, A);
    assert.equal(step.card.title, good.card.title, JSON.stringify(from));
    assert.deepEqual(step.action, good.action, JSON.stringify(from));
  }
  assert.deepEqual(planMove(s, B, A.toLowerCase()).action, good.action);
  // Mai indovinare: prefissi, codici tagliati, posti al posto della pedana = «Pedana non trovata», nessuna azione.
  for (const from of [`]C0${B}`, B.slice(0, 9), 'L/A03', 'la03', 'P261215OOO7', `${B}{GS}`]) {
    const step = planMove(s, from, A);
    assert.equal(step.action, undefined, from); assert.equal(step.bip, 2, from);
  }
  // Il server resta severo: l'iPad manda il codice già scritto bene.
  assert.deepEqual(applyMove(s, { type: 'pallet.move', from: B.toLowerCase(), to: A, n: 24 }, NOW), { error: PEDANE.errCode });
  assert.equal(cassettaStep(s, B.toLowerCase()).card.title, cassettaStep(s, B).card.title);
});

test('«Non è così» su una pedana mista (R4, casi 15 e 30): la scheda chiede il lotto giusto e ha «Non so»', () => {
  const s = cella([P(A, [[L1, 30], [L2, 24]], 'c', 'LA03')]);
  // In meno: di che lotto sono i cartoni in meno (mai «da spostare»), solo i lotti che ne hanno abbastanza, più «Non so».
  assert.deepEqual(fixChoice(s, A, 50), { ask: 'Di che lotto sono i 4 cartoni in meno?', lots: [{ id: L1, label: '261201' }, { id: L2, label: '261210' }] });
  // Zero cartoni: niente da chiedere, tutti i lotti della pedana sono «senza pedana» e la pedana è vuota.
  assert.equal(fixChoice(s, A, 0), undefined);
  const zero = structuredClone(s);
  const z = applyFix(zero, { type: 'pallet.fix', code: A, n: 0 }, NOW);
  assert.ok(!('error' in z), JSON.stringify(z));
  assert.deepEqual(get(zero, A).r, []); assert.equal(get(zero, A).s, 'z');
  assert.match((z as { detail: string }).detail, /261201: 30 cartoni senza pedana.*261210: 24 cartoni senza pedana/);
  assert.equal(lotQty(zero), lotQty(s));
  assert.deepEqual(fixChoice(s, A, 20), { ask: 'Di che lotto sono i 34 cartoni in meno?', lots: [] });
  assert.deepEqual(applyFix(structuredClone(s), { type: 'pallet.fix', code: A, n: 50 }, NOW), { error: 'Di che lotto sono i 4 cartoni in meno?' });
  // In più: di che lotto sono gli altri, più «Non so».
  assert.deepEqual(fixChoice(s, A, 60), { ask: 'Di che lotto sono gli altri 6 cartoni?', lots: [{ id: L1, label: '261201' }, { id: L2, label: '261210' }] });
  // Pedana con un solo lotto e cartoni in meno: nessuna domanda (caso 15). Uguale: niente da chiedere.
  const one = cella([P(A, [[L1, 54]])]);
  assert.equal(fixChoice(one, A, 50), undefined);
  assert.equal(fixChoice(one, A, 54), undefined);
  assert.deepEqual(fixChoice(one, A, 60), { ask: 'Di che lotto sono gli altri 6 cartoni?', lots: [{ id: L1, label: '261201' }] });
  // Con un lotto bloccato sulla pedana non si aggiungono cartoni: solo «Non so».
  const blocked = cella([P(A, [[L1, 30], [L2, 24]])], [L2]);
  assert.deepEqual(fixChoice(blocked, A, 60)!.lots, []);
  // Caso 15 sulla mista: lotto scelto = quei cartoni «senza pedana».
  const less = structuredClone(s);
  const done = applyFix(less, { type: 'pallet.fix', code: A, n: 50, lot: L2 }, NOW);
  assert.ok(!('error' in done)); assert.deepEqual(get(less, A).r, [[L1, 30], [L2, 20]]);
  assert.match((done as { detail: string }).detail, /261210: 4 cartoni senza pedana/);
  // «Non so» in meno (n=20 e n=50): righe uguali, pedana da controllare, l'OK non la chiude.
  for (const n of [20, 50]) {
    const u = structuredClone(s);
    const lots = lotQty(u);
    const d = applyFix(u, { type: 'pallet.fix', code: A, n, unknown: true }, NOW);
    assert.ok(!('error' in d), JSON.stringify(d));
    assert.deepEqual(get(u, A).r, [[L1, 30], [L2, 24]], 'nessun lotto indovinato');
    assert.equal(get(u, A).why, `${54 - n} cartoni in meno: lotto da controllare`);
    assert.equal(lotQty(u), lots);
    assert.deepEqual(applyConfirm(u, { type: 'pallet.confirm', code: A }), { error: get(u, A).why });
  }
  // «Non so» in più sulla mista (caso 30).
  const more = structuredClone(s);
  assert.ok(!('error' in applyFix(more, { type: 'pallet.fix', code: A, n: 60, unknown: true }, NOW)));
  assert.equal(get(more, A).why, '6 cartoni in più: lotto da controllare');
  for (const t of [fixChoice(s, A, 50)!.ask, fixChoice(s, A, 60)!.ask, SPOSTA.dontKnowLess(4), SPOSTA.undoOnlyMove]) assert.equal(parolaVietata(t), undefined, t);
});
