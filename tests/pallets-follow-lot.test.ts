/**
 * Flusso completo, pezzo F4b (progetto v4, R1 della v3 + A1 della v4): le pedane seguono il lotto.
 * - order.fixShippedLot: se l'uscita ha le pedane confermate, nello stesso salvataggio nasce la versione v+1: quella scritta
 *   (`load`, somme = quantità dell'uscita dopo la correzione) oppure, se manca, la proposta automatica di swapInPallets
 *   (`auto: true`, «pedane proposte in automatico: controlla sul foglio»). Con il documento di TeamSystem: voce
 *   «Lotto partito diverso…» (caso 1b); senza documento nessuna voce (caso 1c).
 * - order.swapLot: con il carico confermato si rifiuta («Correggi la conferma», caso 6); su un pronto vecchio come prima
 *   (caso 5), con le pedane la versione automatica, con il numero di TeamSystem la voce (caso 5c).
 * - Correzione della partenza (stesso documento) su un'uscita con pedane: nessun blocco, palletsMismatch = true (caso 9).
 * - Le versioni nate dalle correzioni del lotto non contano per il limite della v21 delle correzioni a mano.
 * - Porta: lot.scrap sul lotto di un pronto confermato lascia righe e pedane invariate.
 * - Prova a caso, seme fisso 20261215: swapInPallets (600 casi) e fixShippedLot nel dominio (300 casi).
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { autoPalletMulti, LOADS_TOO_MANY_TEXT, orderSheetCode, palletsMismatch, SWAP_CONFIRMED_TEXT, type Action, type LoadConfirm, type LoadPallet, type State } from '../lib/domain.ts';
import { palletSums, swapInPallets } from '../lib/pallet-swap.ts';
import { archiveNeeds } from '../lib/archive.ts';
import { act, base, check, dispatch, lastOrder, lotId, newOrder, NOW, order, prepare, rejects, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const M1 = 'Furgone PROVA 1';
const P = (s: State, orderId: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.prepare', orderId, ...extra } as Action);
const FIX = (s: State, orderId: string, load: Record<string, unknown>, reason = 'Pedane ricontate (prova)', n?: number) =>
  act(s, { type: 'order.palletsFix', orderId, ...(n !== undefined ? { n } : {}), load, reason } as Action);
const SHIPFIX = (s: State, orderId: string, from: string, to: string, quantity: number, extra: Record<string, unknown> = {}) =>
  act(s, { type: 'order.fixShippedLot', orderId, n: 1, fromLotId: lotId(s, from), toLotId: lotId(s, to), quantity, reason: 'Lotto letto male sul foglio (prova)', responsible: 'Ufficio PROVA', ...extra } as Action);
const SWAP = (s: State, orderId: string, from: string, to: string, quantity: number) =>
  act(s, { type: 'order.swapLot', orderId, fromLotId: lotId(s, from), toLotId: lotId(s, to), quantity, reason: 'Pila davanti (prova)' });
/** Pedana da [codice lotto, cartoni]. */
const pal = (s: State, k: LoadPallet['k'], ...rows: [string, number][]): LoadPallet => ({ k, r: rows.map(([code, q]) => [lotId(s, code), q]) });
/** Pedane in codici lotto, per confronti leggibili. */
const codes = (s: State, pallets: LoadPallet[]) => pallets.map(p => [p.k, ...p.r.map(([id, q]) => `${s.lots.find(l => l.id === id)!.code}×${q}`)]);
const exitOf = (s: State, a: string) => order(s, a).documents.find(d => d.n === 1)!;
const loadsOf = (s: State, a: string): LoadConfirm[] => exitOf(s, a).prepared!.loads!;

/** Ordine A di Market PROVA Bianchi: 00123 L261204 × 60, 00124 L261206 × 10; P1 intera 54, P2 mista 6 + 10. */
const palletsA = (s: State) => [pal(s, 'intera', ['261204', 54]), pal(s, 'mista', ['261204', 6], ['261206', 10])];
/** Prova sulla carta della v3: 261204 × 40, 261206 × 20; P1 mista 40 + 14, P2 resto 261206 × 6. */
const palletsB = (s: State) => [pal(s, 'mista', ['261204', 40], ['261206', 14]), pal(s, 'strati', ['261206', 6])];

/** Uscita 1 partita con il DDT 812, pedane confermate al pronto. */
function departed(lines: [string, number][], pallets: (s: State) => LoadPallet[]): { s: State; a: string } {
  let s = base();
  s = newOrder(s, '8101', lines); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: pallets(s), vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]); s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '812', date: TODAY }], source: 'mano' });
  s = act(s, { type: 'order.dispatch', orderId: a, load: { pallets: pallets(s).length, epalOut: 2, vehicleId: vehicleId(s, M1) } } as Action);
  return { s, a };
}

test('swapInPallets: dall’ultima pedana all’indietro, il lotto nuovo nella stessa pedana e al posto del vecchio', () => {
  const s = base();
  // Prova sulla carta della v3: P1 = 261204 × 30 + 261205 × 10 + 261206 × 14, P2 invariata. Somme 30, 10, 20.
  const out = swapInPallets(palletsB(s), lotId(s, '261204'), lotId(s, '261205'), 10);
  assert.deepEqual(codes(s, out), [['mista', '261204×30', '261205×10', '261206×14'], ['strati', '261206×6']]);
  assert.deepEqual([...palletSums(out)].map(([id, q]) => [s.lots.find(l => l.id === id)!.code, q]), [['261204', 30], ['261205', 10], ['261206', 20]]);
  // A: 261204 sta su due pedane; si parte dall'ultima (6), poi la prima (4).
  const outA = swapInPallets(palletsA(s), lotId(s, '261204'), lotId(s, '261205'), 10);
  assert.deepEqual(codes(s, outA), [['intera', '261204×50', '261205×4'], ['mista', '261205×6', '261206×10']]);
  // Il lotto nuovo già sulla pedana: si somma alla sua riga.
  const both = [pal(s, 'mista', ['261204', 5], ['261205', 3])];
  assert.deepEqual(codes(s, swapInPallets(both, lotId(s, '261204'), lotId(s, '261205'), 5)), [['mista', '261205×8']]);
  // Le pedane di partenza non cambiano (funzione pura).
  assert.deepEqual(codes(s, palletsA(s)), [['intera', '261204×54'], ['mista', '261204×6', '261206×10']]);
});

test('caso 1: fixShippedLot senza load = versione automatica, auto:true, motivo della correzione, somme dell’uscita', () => {
  const made = departed([['261204', 40], ['261206', 20]], palletsB); const { a } = made; let { s } = made;
  const v1 = structuredClone(loadsOf(s, a)[0]);
  s = SHIPFIX(s, a, '261204', '261205', 10);
  const loads = loadsOf(s, a);
  assert.deepEqual(loads[0], v1, 'v1 invariata');
  assert.equal(loads.length, 2);
  const v2 = loads[1];
  assert.equal(v2.v, 2); assert.equal(v2.auto, true); assert.equal(v2.reason, 'Lotto letto male sul foglio (prova)'); assert.equal(v2.at, NOW);
  assert.deepEqual(codes(s, v2.pallets), [['mista', '261204×30', '261205×10', '261206×14'], ['strati', '261206×6']]);
  assert.equal(v2.vehicleId, vehicleId(s, M1), 'mezzo della versione prima');
  assert.equal(exitOf(s, a).prepared!.pallets, 2, 'stesso numero di pedane');
  assert.equal(palletsMismatch(order(s, a), 1), false);
  assert.equal(autoPalletMulti(order(s, a), 1), false, 'il lotto vecchio stava su una pedana sola');
  const detail = s.audit.at(-1)!.detail;
  assert.match(detail, /Pedane v2 \(2\): P1 mista 00123 lotto 261204 × 30, 00123 lotto 261205 × 10, 00124 lotto 261206 × 14; P2 resto 00124 lotto 261206 × 6\./);
  assert.match(detail, /Pedane proposte in automatico: controlla sul foglio\./);
  check(s);
});

test('caso 1 su più pedane: autoPalletMulti = true (la ricerca scrive «pedana proposta in automatico»)', () => {
  const made = departed([['261204', 60], ['261206', 10]], palletsA); const { a } = made; let { s } = made;
  s = SHIPFIX(s, a, '261204', '261205', 10);
  assert.deepEqual(codes(s, loadsOf(s, a)[1].pallets), [['intera', '261204×50', '261205×4'], ['mista', '261205×6', '261206×10']]);
  assert.equal(autoPalletMulti(order(s, a), 1), true);
  assert.equal(palletsMismatch(order(s, a), 1), false);
  // Una correzione a mano dopo: non è più automatica.
  s = FIX(s, a, { pallets: [pal(s, 'intera', ['261204', 50], ['261205', 4]), pal(s, 'mista', ['261205', 6], ['261206', 10])] }, 'Foglio controllato (prova)', 1);
  assert.equal(autoPalletMulti(order(s, a), 1), false);
  check(s);
});

test('caso 1b: con il documento di TeamSystem la voce «Lotto partito diverso…» con il testo esatto', () => {
  const made = departed([['261204', 40], ['261206', 20]], palletsB); const { a } = made; let { s } = made;
  s = SHIPFIX(s, a, '261204', '261205', 10);
  const fix = (s.tsFixes ?? []).filter(f => f.kind === 'partito-diverso');
  assert.equal(fix.length, 1);
  assert.equal(fix[0].text, 'Lotto partito diverso nell’uscita 1 (DDT 812 del 11/12): 261204 → 261205 × 10. Correggi il documento in TeamSystem.');
  assert.equal(fix[0].orderId, a); assert.equal(fix[0].customer, 'Market PROVA Bianchi');
  check(s);
});

test('caso 1c: uscita senza documento di TeamSystem (ordine di prima) = nessuna voce; senza pedane nessuna versione (caso 4)', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54]]); const a = lastOrder(s);
  s = prepare(s, a); s = dispatch(s, a, { documentRef: 'Bolla a mano PROVA 7' });
  assert.equal(exitOf(s, a).doc?.number, undefined);
  s = SHIPFIX(s, a, '261204', '261205', 4);
  assert.equal((s.tsFixes ?? []).length, 0, 'nessuna voce');
  assert.equal(exitOf(s, a).prepared!.loads, undefined, 'caso 4: nessuna versione');
  assert.deepEqual(exitOf(s, a).quantities.map(q => [s.lots.find(l => l.id === q.lotId)!.code, q.quantity]), [['261204', 50], ['261205', 4]]);
  assert.doesNotMatch(s.audit.at(-1)!.detail, /Pedane/);
  // Con load su un'uscita senza pedane: rifiuto chiaro, niente perso in silenzio.
  rejects(() => SHIPFIX(s, a, '261204', '261205', 1, { load: { pallets: [pal(s, 'intera', ['261204', 49], ['261205', 5])] } }), 'L’uscita 1 non ha pedane confermate: correggi il lotto senza le pedane.');
  check(s);
});

test('caso 2: fixShippedLot con load giusto = la versione scritta, non automatica', () => {
  const made = departed([['261204', 60], ['261206', 10]], palletsA); const { a } = made; let { s } = made;
  const written = [pal(s, 'intera', ['261204', 54]), pal(s, 'mista', ['261205', 10], ['261206', 10])];
  // Somme dopo la correzione: 261204 50, 261205 10, 261206 10. Scritte: 261204 54 → non tornano.
  rejects(() => SHIPFIX(s, a, '261204', '261205', 10, { load: { pallets: written } }), 'Le pedane non tornano con i lotti partiti: 261204 54 invece di 50.');
  const good = [pal(s, 'intera', ['261204', 50], ['261205', 4]), pal(s, 'mista', ['261205', 6], ['261206', 10])];
  s = SHIPFIX(s, a, '261204', '261205', 10, { load: { pallets: good } });
  const v2 = loadsOf(s, a)[1];
  assert.equal(v2.auto, undefined); assert.deepEqual(v2.pallets, good); assert.equal(v2.reason, 'Lotto letto male sul foglio (prova)');
  assert.doesNotMatch(s.audit.at(-1)!.detail, /in automatico/);
  assert.equal(autoPalletMulti(order(s, a), 1), false);
  check(s);
});

test('caso 3: load con 261205 = 9 rifiutato, stato invariato', () => {
  const { s, a } = departed([['261204', 40], ['261206', 20]], palletsB);
  const bad = [pal(s, 'mista', ['261204', 30], ['261205', 9], ['261206', 14]), pal(s, 'strati', ['261206', 6])];
  rejects(() => SHIPFIX(s, a, '261204', '261205', 10, { load: { pallets: bad } }), 'Le pedane non tornano con i lotti partiti: 261205 9 invece di 10.');
  assert.equal(loadsOf(s, a).length, 1);
});

test('caso 5: swapLot su un pronto vecchio, senza conferma = come prima; con le pedane la versione automatica', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 60], ['261206', 10]]); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  // Pronto «vecchio» (registrato prima della conferma del carico): senza confirm.
  s = structuredClone(s); delete order(s, a).prepared!.confirm;
  s = SWAP(s, a, '261204', '261205', 10);
  const p = order(s, a).prepared!;
  assert.deepEqual(p.lines.map(l => [s.lots.find(x => x.id === l.lotId)!.code, l.quantity]), [['261204', 50], ['261206', 10], ['261205', 10]]);
  assert.equal(p.loads!.length, 2);
  assert.equal(p.loads![1].auto, true); assert.equal(p.loads![1].reason, 'Pila davanti (prova)');
  assert.deepEqual(codes(s, p.loads![1].pallets), [['intera', '261204×50', '261205×4'], ['mista', '261205×6', '261206×10']]);
  assert.equal(palletsMismatch(order(s, a), 1), false);
  assert.match(s.audit.at(-1)!.detail, /Pedane proposte in automatico: controlla sul foglio\./);
  assert.equal((s.tsFixes ?? []).length, 0, 'senza numero di TeamSystem nessuna voce');
  check(s);
});

test('caso 5c: swapLot su un pronto vecchio con il numero di TeamSystem = salvato + voce partito-diverso', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a); s = send(s, [a]); s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '128', date: TODAY }], source: 'mano' });
  s = structuredClone(s); delete order(s, a).prepared!.confirm;
  s = SWAP(s, a, '261204', '261205', 5);
  assert.match(s.audit.at(-1)!.detail, / Il documento in TeamSystem va corretto: avvisa l’amministrazione\.$/);
  const fix = (s.tsFixes ?? []).filter(f => f.kind === 'partito-diverso');
  assert.equal(fix.length, 1);
  assert.equal(fix[0].text, 'Lotto partito diverso nell’uscita 1 (DDT 128 del 11/12): 261204 → 261205 × 5. Correggi il documento in TeamSystem.');
  check(s);
});

test('caso 6: swapLot con il carico confermato = rifiutato «Correggi la conferma», stato invariato', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 60], ['261206', 10]]); const a = lastOrder(s);
  // Ricorrezione g2 del 17/12 (tests/revisione-reparto-g2.test.ts, caso 8): le pedane da sole non confermano il foglio; la
  // conferma è il codice del foglio (o una differenza dalle righe del foglio).
  const free = P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  const moved = SWAP(free, a, '261204', '261205', 10);
  assert.equal(order(moved, a).prepared!.loads!.at(-1)!.auto, true, 'con le pedane senza codice il cambio passa e le pedane seguono il lotto');
  s = P(s, a, { sheet: orderSheetCode(order(s, a)), load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  assert.ok(order(s, a).prepared!.confirm);
  rejects(() => SWAP(s, a, '261204', '261205', 10), SWAP_CONFIRMED_TEXT);
  assert.equal(SWAP_CONFIRMED_TEXT, 'Il carico è già confermato: per cambiare un lotto annulla il pronto e rifai la conferma (Correggi la conferma).');
  // Revisione del reparto 17/12 (difetto 3, prova in revisione-reparto-g1.test.ts): il pronto semplice senza codice del foglio e
  // uguale al foglio si corregge ancora con «Lotto preso diverso»; con il codice del foglio è una conferma e si rifiuta.
  let t = base(); t = newOrder(t, '8101', [['261204', 20]]); const b = lastOrder(t); t = prepare(t, b);
  assert.doesNotThrow(() => SWAP(t, b, '261204', '261205', 5));
  let u = base(); u = newOrder(u, '8101', [['261204', 20]]); const c = lastOrder(u); u = P(u, c, { sheet: orderSheetCode(order(u, c)) });
  rejects(() => SWAP(u, c, '261204', '261205', 5), SWAP_CONFIRMED_TEXT);
});

test('caso 9: correzione della partenza (+5 di 261204) su un’uscita con pedane = salvata, pedane da aggiornare', () => {
  // A chiede 261204 × 65 e 261206 × 10; le pedane sono di 60 + 10 e partono 60 + 10, poi la correzione dell'uscita +5.
  let s = base();
  s = newOrder(s, '8101', [['261204', 65], ['261206', 10]]); const a = lastOrder(s);
  const lines = [{ lotId: lotId(s, '261204'), quantity: 60, reason: 'mancano' }, { lotId: lotId(s, '261206'), quantity: 10 }];
  s = P(s, a, { lines, load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]); s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '812', date: TODAY }], source: 'mano' });
  s = act(s, { type: 'order.dispatch', orderId: a, load: { pallets: 2, epalOut: 2, vehicleId: vehicleId(s, M1) } } as Action);
  assert.equal(palletsMismatch(order(s, a), 1), false);
  s = prepare(s, a); s = dispatch(s, a, { correctionOf: 1 });
  assert.equal(order(s, a).documents.length, 2, 'correzione salvata, nessun blocco');
  assert.equal(palletsMismatch(order(s, a), 1), true, 'pedane da ricontrollare');
  // Le pedane si aggiornano con palletsFix (somme di tutti i documenti dell'uscita): poi tornano.
  s = FIX(s, a, { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'mista', ['261204', 11], ['261206', 10])] }, 'Cinque in più (prova)', 1);
  assert.equal(palletsMismatch(order(s, a), 1), false);
  assert.equal(palletsMismatch(order(s, a), 7), false, 'uscita che non c’è');
  check(s);
});

test('palletsMismatch prima della partenza: pronto in corso confrontato con le righe pronte', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 60], ['261206', 10]]); const a = lastOrder(s);
  assert.equal(palletsMismatch(order(s, a), 1), false, 'senza pronto');
  s = P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  assert.equal(palletsMismatch(order(s, a), 1), false);
  const t = structuredClone(s); order(t, a).prepared!.lines[0].quantity -= 1;
  assert.equal(palletsMismatch(order(t, a), 1), true);
});

test('limite della v21: le versioni nate dalle correzioni del lotto non contano', () => {
  const made = departed([['261204', 60], ['261206', 10]], palletsA); const { a } = made; let { s } = made;
  s = SHIPFIX(s, a, '261204', '261205', 2); s = SHIPFIX(s, a, '261204', '261205', 2);
  assert.deepEqual(loadsOf(s, a).map(l => l.v), [1, 2, 3]);
  const now = () => loadsOf(s, a).at(-1)!.pallets;
  for (let v = 4; v <= 22; v++) s = FIX(s, a, { pallets: now() }, `Correzione ${v} (prova)`, 1);
  assert.deepEqual(loadsOf(s, a).map(l => l.v), [1, 19, 20, 21, 22]);
  rejects(() => FIX(s, a, { pallets: now() }, 'Una di troppo (prova)', 1), LOADS_TOO_MANY_TEXT);
  check(s);
});

test('porta: lot.scrap sul lotto di un pronto confermato lascia righe e pedane invariate', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 60], ['261206', 10]]); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  const before = structuredClone(order(s, a).prepared!); const lines = structuredClone(order(s, a).lines);
  // 261204: 200 in cella, 60 nel pronto. Scartarne 150 (libera 140) si rifiuta o non tocca il pronto.
  let after: State | undefined;
  try { after = act(s, { type: 'lot.scrap', lotId: lotId(s, '261204'), quantity: 150, fromBlocked: false, reason: 'Prova (prova)', responsible: 'Ufficio PROVA' }); } catch { after = undefined; }
  if (after) { assert.deepEqual(order(after, a).prepared, before); assert.deepEqual(order(after, a).lines, lines); }
  const ok = act(s, { type: 'lot.scrap', lotId: lotId(s, '261204'), quantity: 140, fromBlocked: false, reason: 'Prova (prova)', responsible: 'Ufficio PROVA' });
  assert.deepEqual(order(ok, a).prepared, before); assert.deepEqual(order(ok, a).lines, lines);
  check(ok);
});

test('validateState: auto ammesso solo come true', () => {
  const made = departed([['261204', 60], ['261206', 10]], palletsA); const { a } = made; let { s } = made;
  s = SHIPFIX(s, a, '261204', '261205', 2);
  check(s);
  const t = structuredClone(s); (order(t, a).documents[0].prepared!.loads![1] as { auto: unknown }).auto = 'si';
  assert.throws(() => check(t), /Archivio non valido/);
});

test('archivio: fixShippedLot con le pedane riporta anche i lotti scritti sulle pedane', () => {
  const s0 = base();
  const needs = archiveNeeds({ type: 'order.fixShippedLot', orderId: 'ordine-archiviato', n: 1, fromLotId: lotId(s0, '261204'), toLotId: lotId(s0, '261205'), quantity: 1, reason: 'r', responsible: 'r', load: { pallets: [{ k: 'mista', r: [['lotto-archiviato', 5]] }] } } as Action, s0);
  assert.deepEqual(needs.order, ['ordine-archiviato']);
  assert.deepEqual(needs.lot, ['lotto-archiviato']);
});

// ---------------------------------------------------------------------------------------------------------------------
// Prova a caso, seme fisso 20261215.
// ---------------------------------------------------------------------------------------------------------------------
function rng(seed: number) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('prova a caso, seme 20261215: swapInPallets su 600 composizioni (somme, pedane, tipi, nessuna riga a 0)', () => {
  const r = rng(20261215); const int = (n: number) => Math.floor(r() * n);
  const ids = ['L1', 'L2', 'L3', 'L4', 'L5'];
  for (let i = 0; i < 600; i++) {
    const count = 1 + int(6);
    const pallets: LoadPallet[] = Array.from({ length: count }, () => ({ k: (['intera', 'strati', 'mista'] as const)[int(3)], r: [] }));
    for (const id of ids) if (r() < 0.6) { let left = 1 + int(120); while (left > 0) { const take = 1 + int(left); const p = pallets[int(count)]; const row = p.r.find(x => x[0] === id); if (row) row[1] += take; else p.r.push([id, take]); left -= take; } }
    const full = pallets.filter(p => p.r.length); if (!full.length) continue;
    const before = palletSums(full); const present = [...before.keys()];
    const from = present[int(present.length)]; const to = ids.filter(x => x !== from)[int(ids.length - 1)];
    const q = 1 + int(before.get(from)!);
    const copy = structuredClone(full);
    const out = swapInPallets(full, from, to, q);
    assert.deepEqual(full, copy, `caso ${i}: ingresso invariato`);
    assert.equal(out.length, full.length, `caso ${i}: stesso numero di pedane`);
    assert.deepEqual(out.map(p => p.k), full.map(p => p.k), `caso ${i}: stessi tipi`);
    const after = palletSums(out);
    for (const id of new Set([...before.keys(), ...after.keys(), to])) {
      const want = (before.get(id) ?? 0) + (id === to ? q : 0) - (id === from ? q : 0);
      assert.equal(after.get(id) ?? 0, want, `caso ${i}: somma di ${id}`);
    }
    for (const p of out) { assert.ok(p.r.length > 0); for (const [, n] of p.r) assert.ok(n > 0, `caso ${i}: riga a 0`); assert.equal(new Set(p.r.map(x => x[0])).size, p.r.length, `caso ${i}: lotto ripetuto`); }
    // Ogni pedana cambia solo per i due lotti; il totale di cartoni per pedana resta uguale.
    out.forEach((p, k) => assert.equal(p.r.reduce((t, x) => t + x[1], 0), full[k].r.reduce((t, x) => t + x[1], 0), `caso ${i}: cartoni della pedana ${k + 1}`));
  }
});

test('prova a caso, seme 20261215: 300 uscite con pedane e fixShippedLot (con o senza load, giusto o sbagliato)', () => {
  const r = rng(20261215 + 1); const int = (n: number) => Math.floor(r() * n);
  let start = base();
  for (const [code, lot] of [['00124', '261208'], ['00210', '261209']] as const) start = act(start, { type: 'lot.receive', lot: { productId: start.products.find(p => p.code === code)!.id, code: lot, expiry: '2027-12-08', area: 'Cella PROVA', quantity: 500 } });
  const twin: Record<string, string> = { 261204: '261205', 261205: '261204', 261206: '261208', 261208: '261206', 261207: '261209', 261209: '261207' };
  let accepted = 0; let refused = 0; let autos = 0;
  for (let i = 0; i < 300; i++) {
    const pick = ['261204', '261206', '261207'].filter(() => r() < 0.6); if (!pick.length) pick.push('261204');
    const lines = pick.map(c => [c, 1 + int(80)] as [string, number]);
    let s = newOrder(start, '8101', lines); const a = lastOrder(s);
    const count = 1 + int(4); const pallets: LoadPallet[] = Array.from({ length: count }, () => ({ k: (['intera', 'strati', 'mista'] as const)[int(3)], r: [] }));
    for (const [c, q] of lines) { let left = q; while (left > 0) { const take = 1 + int(left); const p = pallets[int(count)]; const row = p.r.find(x => x[0] === lotId(s, c)); if (row) row[1] += take; else p.r.push([lotId(s, c), take]); left -= take; } }
    const load = pallets.filter(p => p.r.length);
    s = P(s, a, { load: { pallets: load, vehicleId: vehicleId(s, M1) } });
    s = send(s, [a]); s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: String(900 + i), date: TODAY }], source: 'mano' });
    s = act(s, { type: 'order.dispatch', orderId: a, load: { pallets: load.length, epalOut: 0, vehicleId: vehicleId(s, M1) } } as Action);
    // Catena di 1-3 correzioni del lotto.
    const steps = 1 + int(3);
    for (let k = 0; k < steps; k++) {
      const exit = exitOf(s, a); const shipped = exit.quantities;
      const row = shipped[int(shipped.length)]; const from = s.lots.find(l => l.id === row.lotId)!.code; const to = twin[from];
      const q = 1 + int(row.quantity);
      const last = exit.prepared!.loads!.at(-1)!;
      const want = new Map(shipped.map(x => [x.lotId, x.quantity])); want.set(row.lotId, row.quantity - q); want.set(lotId(s, to), (want.get(lotId(s, to)) ?? 0) + q);
      for (const [id, n] of want) if (!n) want.delete(id);
      // Modo: 0 automatico, 1 load giusto (la proposta), 2 load sbagliato di un cartone.
      const mode = int(3);
      let written: LoadPallet[] | undefined;
      if (mode > 0) { written = swapInPallets(last.pallets, row.lotId, lotId(s, to), q); if (mode === 2) { const p = written[int(written.length)]; p.r[0][1] += 1; } }
      const fixesBefore = (s.tsFixes ?? []).length; const v1 = structuredClone(exit.prepared!.loads![0]);
      let after: State | undefined; let error: unknown;
      try { after = SHIPFIX(s, a, from, to, q, written ? { load: { pallets: written } } : {}); } catch (e) { error = e; }
      if (mode === 2) {
        assert.ok(error, `caso ${i}.${k}: somme sbagliate ma salvato`);
        assert.match((error as Error).message, /^Le pedane non tornano con i lotti partiti: /);
        refused++; break;
      }
      assert.ok(after, `caso ${i}.${k}: rifiutato (${(error as Error)?.message})`);
      s = after!; accepted++; if (mode === 0) autos++;
      const loads = loadsOf(s, a); const top = loads.at(-1)!;
      assert.equal(top.v, last.v + 1); assert.deepEqual(loads[0], v1, `caso ${i}.${k}: v1 invariata`);
      assert.equal(top.auto, mode === 0 ? true : undefined);
      assert.equal(top.pallets.length, last.pallets.length, `caso ${i}.${k}: stesso numero di pedane`);
      assert.equal(palletsMismatch(order(s, a), 1), false, `caso ${i}.${k}: le pedane tornano con l’uscita`);
      assert.deepEqual(new Map([...palletSums(top.pallets)].sort()), new Map([...want].sort()));
      assert.equal((s.tsFixes ?? []).length, fixesBefore + 1, `caso ${i}.${k}: una voce per TeamSystem`);
      assert.equal(s.tsFixes!.at(-1)!.text, `Lotto partito diverso nell’uscita 1 (DDT ${900 + i} del 11/12): ${from} → ${to} × ${q}. Correggi il documento in TeamSystem.`);
    }
    check(s);
  }
  assert.ok(accepted > 200 && refused > 50 && autos > 100, `accettati ${accepted}, rifiutati ${refused}, automatici ${autos}`);
});
