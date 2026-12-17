/**
 * Ricorrezione del 17/12/2026 sul ramo ufficio/flusso-g2 (PR #77): «Lotto preso diverso» spariva su ogni pronto fatto dalla
 * pagina, perché la pagina manda sempre le pedane (anche quelle proposte e mai toccate) e sheetConfirmed contava
 * `p.loads?.length`. Regola (g1, difetto 3): il foglio è confermato solo con il codice del foglio o con una differenza dalle
 * righe del foglio; le pedane, proposte o scritte a mano, non decidono mai (il server non conosce la proposta: la calcola la
 * pagina con proposeLoadPallets). I numeri dei casi sono quelli della tabella della ricorrezione g2 (nel fascicolo, fuori
 * dal repository). Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { ALT_LOT_WITH_CONFIRM_TEXT, openOrderLines, orderSheetCode, palletsMismatch, sheetConfirmed, SWAP_CONFIRMED_TEXT, type Action, type LoadPallet, type Order, type State } from '../lib/domain.ts';
import { allOpenLines, buildConfirm, buildLoad, emptyDraft, fillDraft, loadedOf, palletsDraftOf, proposeLoadPallets, seedDraft, withLoad } from '../lib/load-confirm.ts';
import { act, base, check, lastOrder, lotId, newOrder, order, rejects, TODAY } from './helpers/carichi-prova.ts';

type Line = { lotId: string; quantity: number; reason?: string; note?: string; altLot?: boolean };
const P = (s: State, orderId: string, extra: Record<string, unknown>) => act(s, { type: 'order.prepare', orderId, ...extra } as Action);
const SWAP = (s: State, a: string, quantity = 5, from = '261204', to = '261206x') =>
  act(s, { type: 'order.swapLot', orderId: a, fromLotId: lotId(s, from), toLotId: lotId(s, to), quantity, reason: 'Pila davanti (prova)' } as Action);
const lines = (s: State, id: string) => order(s, id).lines.map(l => [s.lots.find(x => x.id === l.lotId)!.code, l.quantity]).sort();
/** Voce «Lotto preso diverso» nel menu «Altro» (stessa condizione di components/orders-panel.tsx:191). */
const menuSwap = (o: Order) => o.status === 'prepared' && (!sheetConfirmed(o.prepared) || Boolean(o.prepared?.lines.some(l => l.altLot)));

/** Ordine A (8101, consegniamo noi): 261204 × q1 e 261205 × q2 (articolo 00123); lotto 261206x dello stesso articolo. */
function scenario(q1 = 40, q2 = 10, spare = 20) {
  let s = base();
  const p = s.products.find(x => x.code === '00123')!.id;
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261206x', expiry: '2027-12-06', area: 'Cella PROVA', quantity: spare } });
  s = newOrder(s, '8101', q2 ? [['261204', q1], ['261205', q2]] : [['261204', q1]]); const a = lastOrder(s);
  return { s, a };
}
/** «Tutto come da foglio» come la pagina: order-prepare.tsx (buildLoad con la bozza vuota = «Come proposto») e onAll di stabilimento-app.tsx. */
function pageAll(s: State, a: string, sheet?: string, pallets?: LoadPallet[]): State {
  const o = order(s, a);
  const built = buildLoad(s, o, pallets ? { pallets: palletsDraftOf(pallets) } : {}, loadedOf({ lines: allOpenLines(o) }), TODAY);
  assert.ok(built.load, `pedane della pagina: ${built.problems.join(' ')}`);
  assert.equal(built.proposed, !pallets);
  return P(s, a, { lines: openOrderLines(o).map(l => ({ lotId: l.lotId, quantity: l.quantity - l.shipped })), ...(sheet ? { sheet } : {}), load: built.load });
}
/** Conferma dalla finestra come stabilimento-app.tsx: buildConfirm(withLoad(bozza)). */
function pageConfirm(s: State, a: string, draft = fillDraft(emptyDraft(), order(s, a))): State {
  const { built, problems } = buildConfirm(s, order(s, a), withLoad(draft), 'amministrazione', TODAY);
  assert.ok(built, `conferma della pagina: ${problems.map(p => p.text).join(' ')}`);
  assert.ok(built.action.load, 'la pagina manda sempre le pedane');
  return act(s, built.action as Action);
}
/** Pedane proposte per righe date (come fa la pagina), per le prove che chiamano order.prepare direttamente. */
const proposed = (s: State, a: string, ls: Line[]) => proposeLoadPallets(s, order(s, a), loadedOf({ lines: ls }));
const L = (s: State, code: string, quantity: number, more: Partial<Line> = {}): Line => ({ lotId: lotId(s, code), quantity, ...more });

type Case = { n: number; name: string; prep: (s: State, a: string) => State; confirmed: boolean | null; ok: boolean | RegExp; scenario?: [number, number] };
const cases: Case[] = [
  { n: 1, name: 'pagina «Tutto come da foglio», senza codice, pedane proposte', prep: (s, a) => pageAll(s, a), confirmed: false, ok: true },
  { n: 2, name: 'pagina «Ci sono differenze» senza differenze, senza codice', prep: (s, a) => pageConfirm(s, a), confirmed: false, ok: true },
  { n: 3, name: 'pagina «Tutto come da foglio» con il codice', prep: (s, a) => pageAll(s, a, orderSheetCode(order(s, a))), confirmed: true, ok: false },
  { n: 4, name: 'pagina, pedane cambiate a mano, senza codice', prep: (s, a) => pageAll(s, a, undefined, [{ k: 'strati', r: [[lotId(s, '261204'), 40]] }, { k: 'strati', r: [[lotId(s, '261205'), 10]] }]), confirmed: false, ok: true },
  { n: 5, name: 'pagina, pedane cambiate a mano, con il codice', prep: (s, a) => pageAll(s, a, orderSheetCode(order(s, a)), [{ k: 'strati', r: [[lotId(s, '261204'), 40]] }, { k: 'strati', r: [[lotId(s, '261205'), 10]] }]), confirmed: true, ok: false },
  { n: 6, name: 'API senza pedane, senza codice (come main)', prep: (s, a) => P(s, a, {}), confirmed: false, ok: true },
  { n: 7, name: 'API senza pedane, con il codice', prep: (s, a) => P(s, a, { sheet: orderSheetCode(order(s, a)) }), confirmed: true, ok: false },
  { n: 8, name: 'API con pedane, senza codice, righe uguali', prep: (s, a) => { const ls = [L(s, '261204', 40), L(s, '261205', 10)]; return P(s, a, { lines: ls, load: { pallets: proposed(s, a, ls) } }); }, confirmed: false, ok: true },
  { n: 9, name: 'ordine parziale (39 su 40) con pedane, senza codice', prep: (s, a) => { const ls = [L(s, '261204', 39, { reason: 'mancano' }), L(s, '261205', 10)]; return P(s, a, { lines: ls, load: { pallets: proposed(s, a, ls) } }); }, confirmed: true, ok: false },
  { n: 10, name: 'ordine parziale senza pedane, senza codice', prep: (s, a) => P(s, a, { lines: [L(s, '261204', 39, { reason: 'mancano' }), L(s, '261205', 10)] }), confirmed: true, ok: false },
  { n: 11, name: 'lotto diverso nella conferma, con pedane', prep: (s, a) => { const ls = [L(s, '261204', 35), L(s, '261206x', 5), L(s, '261205', 10)]; return P(s, a, { swaps: [{ fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261206x'), quantity: 5 }], load: { pallets: proposed(s, a, ls) } }); }, confirmed: true, ok: false },
  { n: 12, name: 'cartone rotto nella conferma, con pedane', prep: (s, a) => { const ls = [L(s, '261204', 39, { reason: 'altro', note: 'cartone rotto' }), L(s, '261205', 10)]; return P(s, a, { lines: ls, broken: [{ lotId: lotId(s, '261204'), quantity: 1, later: false }], load: { pallets: proposed(s, a, ls) } }); }, confirmed: true, ok: false },
  { n: 13, name: '«il cliente non vuole il resto», con pedane', prep: (s, a) => { const ls = [L(s, '261204', 30, { reason: 'cliente' }), L(s, '261205', 10)]; return P(s, a, { lines: ls, closeRest: true, load: { pallets: proposed(s, a, ls) } }); }, confirmed: true, ok: false },
  { n: 14, name: 'più pedane, pagina senza codice', scenario: [120, 10], prep: (s, a) => pageAll(s, a), confirmed: false, ok: true },
  { n: 15, name: 'più pedane, pagina con il codice', scenario: [120, 10], prep: (s, a) => pageAll(s, a, orderSheetCode(order(s, a))), confirmed: true, ok: false },
  { n: 17, name: 'pronto vecchio senza conferma, con pedane', prep: (s, a) => { const t = structuredClone(pageAll(s, a)); delete order(t, a).prepared!.confirm; return t; }, confirmed: false, ok: true },
  { n: 18, name: 'annulla pronto dopo il caso 3', prep: (s, a) => act(pageAll(s, a, orderSheetCode(order(s, a))), { type: 'order.unprepare', orderId: a, reason: 'Prova' }), confirmed: null, ok: /si registra sull’ordine pronto/ },
  { n: 19, name: 'annulla pronto dopo il caso 3, poi pagina senza codice', prep: (s, a) => pageAll(act(pageAll(s, a, orderSheetCode(order(s, a))), { type: 'order.unprepare', orderId: a, reason: 'Prova' }), a), confirmed: false, ok: true },
  { n: 20, name: '«Correggi la conferma» di un pronto della pagina senza codice', prep: (s, a) => { const t = pageAll(s, a); const seed = seedDraft(order(t, a).prepared!, t); return pageConfirm(act(t, { type: 'order.unprepare', orderId: a, reason: 'Correggi (prova)' }), a, seed); }, confirmed: false, ok: true },
  { n: 21, name: '«Correggi la conferma» di un pronto con il codice', prep: (s, a) => { const t = pageAll(s, a, orderSheetCode(order(s, a))); const seed = seedDraft(order(t, a).prepared!, t); assert.equal(seed.sheet.length, 4); return pageConfirm(act(t, { type: 'order.unprepare', orderId: a, reason: 'Correggi (prova)' }), a, seed); }, confirmed: true, ok: false },
];

// Caso 16 della tabella: dopo l'unione con g8 («ha preso un altro lotto» con il codice del foglio) il pronto non si può più fare:
// il server lo rifiuta al salvataggio (ALT_LOT_WITH_CONFIRM_TEXT), quindi non c'è un foglio confermato da giudicare.
test('caso 16: codice e riga «ha preso un altro lotto» → il pronto è rifiutato al salvataggio (regola di g8), non esiste foglio confermato', () => {
  const { s: s0, a } = scenario(40, 10);
  rejects(() => P(s0, a, { sheet: orderSheetCode(order(s0, a)), lines: [L(s0, '261204', 40, { altLot: true }), L(s0, '261205', 10)] }), ALT_LOT_WITH_CONFIRM_TEXT);
});

for (const c of cases) test(`caso ${c.n}: ${c.name} → foglio ${c.confirmed === null ? 'senza pronto' : c.confirmed ? 'confermato' : 'non confermato'}, lotto preso diverso ${c.ok === true ? 'registrato' : 'rifiutato'}`, () => {
  const { s: s0, a } = scenario(...(c.scenario ?? [40, 10]));
  const s1 = c.prep(s0, a); check(s1);
  const o = order(s1, a);
  if (c.confirmed !== null) assert.equal(sheetConfirmed(o.prepared), c.confirmed, 'sheetConfirmed');
  // Caso 22 della tabella: la voce del menu «Altro» c'è quando il cambio si può registrare.
  assert.equal(menuSwap(o), c.ok === true, 'voce «Lotto preso diverso» nel menu');
  if (c.ok === true) {
    const s2 = check(SWAP(s1, a));
    assert.equal(lines(s2, a).find(l => l[0] === '261206x')![1], 5);
    const p = order(s2, a).prepared!;
    assert.equal(sheetConfirmed(p), c.confirmed, 'il cambio non cambia lo stato della conferma');
    if (o.prepared!.loads?.length) {
      assert.equal(p.loads!.at(-1)!.auto, true, 'pedane in automatico');
      assert.equal(palletsMismatch(order(s2, a), p.n), false, 'le pedane seguono il lotto');
    }
  } else if (c.ok === false) rejects(() => SWAP(s1, a), SWAP_CONFIRMED_TEXT);
  else assert.throws(() => SWAP(s1, a), { message: c.ok });
});

test('caso 14: la proposta della pagina ha davvero più pedane', () => {
  const { s, a } = scenario(120, 10);
  const p = order(pageAll(s, a), a).prepared!;
  assert.ok(p.loads![0].pallets.length >= 3, `pedane: ${p.loads![0].pallets.length}`);
});

/** Generatore con seme fisso (mulberry32), come scheda-collaudo4.test.ts. */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
/** Merce e righe che contano per «come su main»: righe dell'ordine, righe pronte, lotti. */
const core = (s: State, a: string) => JSON.stringify({ lines: order(s, a).lines, ready: order(s, a).prepared?.lines, lots: s.lots.map(l => [l.code, l.quantity, l.blocked]) });

test('300 casi a caso (seme 20261217): le pedane non decidono la conferma; prima della conferma vera il cambio è quello di main', () => {
  const r = rng(20261217); const pick = (n: number) => Math.floor(r() * n);
  const out: string[] = []; const fails: string[] = [];
  const counts = { load: 0, hand: 0, multi: 0, ok: 0, refused: 0 };
  for (let k = 0; k < 300; k++) {
    const q1 = 5 + pick(146); const q2 = r() < 0.3 ? 0 : 1 + pick(30);
    const { s: s0, a } = scenario(q1, q2, 200);
    const coded = r() < 0.35; const reduce = r() < 0.3 ? 1 + pick(Math.min(5, q1 - 1)) : 0;
    const mode = (['none', 'proposed', 'proposed', 'hand'] as const)[pick(4)]; const old = r() < 0.08;
    const ls: Line[] = [L(s0, '261204', q1 - reduce, reduce ? { reason: 'mancano' } : {}), ...(q2 ? [L(s0, '261205', q2)] : [])];
    let pallets: LoadPallet[] | undefined;
    if (mode === 'proposed') pallets = proposed(s0, a, ls);
    if (mode === 'hand') pallets = ls.flatMap(l => { const parts: LoadPallet[] = []; let left = l.quantity; while (left > 0) { const q = Math.min(left, 1 + pick(54)); parts.push({ k: 'strati', r: [[l.lotId, q]] }); left -= q; } return parts; });
    let s1 = P(s0, a, { lines: ls, ...(coded ? { sheet: orderSheetCode(order(s0, a)) } : {}), ...(pallets ? { load: { pallets } } : {}) });
    if (old) { s1 = structuredClone(s1); delete order(s1, a).prepared!.confirm; }
    const p1 = order(s1, a).prepared!;
    if (pallets) { counts.load++; if (mode === 'hand') counts.hand++; if (pallets.length > 1) counts.multi++; }
    const confirmed = sheetConfirmed(p1);
    const want = !old && (coded || reduce > 0);
    const quantity = 1 + pick(q1 - reduce);
    let result: string; let s2: State | undefined;
    try { s2 = SWAP(s1, a, quantity); result = 'registrato'; } catch (e) { result = (e as Error).message === SWAP_CONFIRMED_TEXT ? 'rifiutato' : `errore: ${(e as Error).message}`; }
    out.push(JSON.stringify({ k, q1, q2, coded, reduce, mode, old, confirmed, result }));
    const where = `caso ${k} (${q1}+${q2}, codice ${coded}, ridotto ${reduce}, pedane ${mode}, vecchio ${old})`;
    // 1. Le pedane non decidono.
    const bare = structuredClone(p1); delete bare.loads;
    if (sheetConfirmed(bare) !== confirmed) fails.push(`${where}: le pedane cambiano la conferma`);
    if (confirmed !== want) fails.push(`${where}: confermato ${confirmed}, atteso ${want}`);
    if (!want) {
      // 2. Prima della conferma vera: registrato, e lo stesso risultato del pronto senza pedane (main).
      if (!s2) { fails.push(`${where}: cambio ${result}`); continue; }
      counts.ok++;
      const noLoads = structuredClone(s1); delete order(noLoads, a).prepared!.loads;
      if (core(SWAP(noLoads, a, quantity), a) !== core(s2, a)) fails.push(`${where}: diverso dal pronto senza pedane`);
      // 4. Le pedane seguono il lotto. 5. Il cambio non conferma.
      if (pallets && (order(s2, a).prepared!.loads!.at(-1)!.auto !== true || palletsMismatch(order(s2, a), p1.n))) fails.push(`${where}: pedane non seguono il lotto`);
      if (sheetConfirmed(order(s2, a).prepared)) fails.push(`${where}: il cambio ha confermato il foglio`);
      if (k < 10) check(s2);
    } else {
      // 3. Con la conferma vera: rifiutato, stato invariato.
      counts.refused++;
      if (result !== 'rifiutato') fails.push(`${where}: cambio ${result}`);
    }
  }
  if (process.env.STAMPA_CASI) writeFileSync(process.env.STAMPA_CASI, out.join('\n') + '\n');
  assert.deepEqual(fails.slice(0, 10), [], `${fails.length} casi sbagliati`);
  assert.ok(counts.load > 150 && counts.hand > 50 && counts.multi > 50 && counts.ok > 100 && counts.refused > 60, JSON.stringify(counts));
});
