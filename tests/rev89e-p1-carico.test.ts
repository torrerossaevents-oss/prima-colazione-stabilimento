/**
 * Revisione 89e, pezzo P1 (regola del 18/12: «merce stornata mai caricabile; nel dubbio FERMO»): una pedana con cartoni
 * stornati che il gestionale conosce (sc) di un lotto ancora bloccato dà FERMO al carico, nel guidato e sul server, anche
 * se è stornata solo in parte. Il magazziniere non distingue i cartoni dello stesso lotto: il giallo «chiedi all'ufficio
 * quali separare» non basta più al carico. In cella resta il giallo (M4, non cambia).
 * Tabella dei casi: revisione-89e/architetto.md, P1 righe 1-15 (P1-15 = D1-g1…g3 in tests/rev89c-t1-chiusura.test.ts).
 * Proprietà: 300 casi, seme 8901 (generatore mulberry, come tests/rev89d-u1-proprieta.test.ts: niente librerie nuove).
 * Tutto passa da applyAction, nextStep, guide e checkLoad, come l'iPad e l'ufficio. Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type State } from '../lib/domain.ts';
import { nextStep, type Step } from '../lib/pallets-read.ts';
import { checkLoad, guide } from '../lib/pallets-load.ts';
import { palletIssues } from '../lib/pallets-issues.ts';
import { checkPalletShape, type CellPallet, type PalletRead } from '../lib/pallets.ts';
import { PEDANE } from '../lib/pedane-parole.ts';

const NOW = '2026-12-15T09:00:00.000Z';
const AFTER = '2026-12-15T10:00:00.000Z';
const DAY = '2026-12-15';
let seq = 0;
const act = (s: State, action: unknown, at = NOW): State => applyAction(s, action as never, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const P = (n: number) => `P26121500${String(n).padStart(2, '0')}`;
const SEP = '4 cartoni bloccati del lotto 261211: chiedi all’ufficio quali separare';

type G = { s: State; L: string; M: string; order: string };
type Pal = { n: number; r: [string, number][]; sc?: [string, number][]; st?: number; l?: string };

/**
 * Giornata PROVA: lotto L «261211» e lotto M «261212» dello stesso articolo (54 per pedana). Il lotto ha esattamente i
 * cartoni delle pedane in cella (più 200 di riserva). Le pedane con sc sono tornate da «Non parte più» (st). L'ufficio crea
 * l'ordine `lines`, poi blocca `blocked` cartoni di L.
 */
function giornata(pal: (L: string, M: string) => Pal[], lines: (L: string, M: string) => [string, number][], blocked: number, on = true): G {
  seq = 0;
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const px = s.products[0];
  s = act(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
  s = act(s, { type: 'lot.receive', lot: { productId: px.id, code: '261211', expiry: '2027-12-11', area: 'Cella PROVA', quantity: 1 } });
  const L = s.lots.at(-1)!.id;
  s = act(s, { type: 'lot.receive', lot: { productId: px.id, code: '261212', expiry: '2027-12-12', area: 'Cella PROVA', quantity: 1 } });
  const M = s.lots.at(-1)!.id;
  s = act(s, { type: 'pallet.config', on: true });
  const list = pal(L, M);
  const sum = new Map<string, number>([[L, 0], [M, 0]]);
  for (const p of list) for (const [id, n] of p.r) sum.set(id, sum.get(id)! + n);
  // Riserva fuori dalle pedane (altro magazzino PROVA), così l'ordine si può sempre creare.
  for (const [id, n] of sum) s = act(s, { type: 'lot.adjust', lotId: id, delta: n + 200 - 1, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' });
  const cells = list.map(p => ({ c: P(p.n), s: 'c', r: p.r, l: p.l ?? `LA${String(p.n).padStart(2, '0')}`, d: DAY }) as CellPallet);
  s = { ...s, palletCfg: { ...s.palletCfg!, blank: 20 }, pallets: [{ c: P(91), s: 'b', r: [] } as CellPallet, ...cells] };
  const c = s.customers![0] as { id: string; addresses: { id: string }[] };
  s = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: lines(L, M).map(([lotId, quantity]) => ({ lotId, quantity })) } }, AFTER);
  const order = s.orders.at(-1)!.id;
  s = act(s, { type: 'order.prepare', orderId: order }, AFTER);
  if (blocked > 0) s = act(s, { type: 'lot.block', lotId: L, blocked }, AFTER);
  // Il segno dello storno dopo il blocco (lot.block senza blocco lo toglierebbe, palletsStornoTidy).
  s = { ...s, pallets: s.pallets!.map(x => { const p = list.find(q => P(q.n) === x.c); return p?.sc ? { ...x, st: p.st ?? 1, sc: p.sc } : x; }) };
  if (!on) s = act(s, { type: 'pallet.config', on: false }, AFTER);
  assert.equal(checkPalletShape(s), undefined);
  return { s, L, M, order };
}
/** La 05 del caso 1 (seme 91026/152): 58 cartoni di 261211, 4 stornati e bloccati. */
const cinque = (L: string): Pal => ({ n: 5, r: [[L, 58]], sc: [[L, 4]] });
const read = (g: G, n: number, orderId?: string): Step => nextStep(g.s, [{ at: AFTER, code: P(n), esito: 'ok' } as PalletRead], { now: AFTER, ...(orderId ? { orderId } : {}) });
const loadAct = (g: G, n: number) => act(g.s, { type: 'pallet.load', o: g.order, code: P(n) }, AFTER);
const card = (st: Step) => JSON.stringify(st.card);

test('P1-1 guidato FERMO stornata in parte: 05 (58, 4 stornati), ordine da 66 → FERMO, 3 bip, testo «quali separare», nessuna azione', () => {
  const g = giornata(L => [cinque(L)], L => [[L, 66]], 4);
  const st = read(g, 5, g.order);
  assert.equal(st.bip, 3); assert.equal(st.card.kind, 'fermo'); assert.equal(st.action, undefined);
  assert.ok(card(st).includes(SEP), card(st));
});
test('P1-2 server: pallet.load dritto sulla 05 → rifiutato «FERMO: …», la 05 resta in cella', () => {
  const g = giornata(L => [cinque(L)], L => [[L, 66]], 4);
  assert.throws(() => loadAct(g, 5), (e: Error) => e.message.startsWith(`${PEDANE.stop}: ${SEP}`));
  assert.equal(g.s.pallets!.find(p => p.c === P(5))!.s, 'c');
});
test('P1-3 guide con la sola 05 → nessuna pedana, «Nessuna pedana giusta in cella: chiama l’ufficio»', () => {
  const g = giornata(L => [cinque(L)], L => [[L, 66]], 4);
  const gd = guide(g.s, g.order, DAY);
  assert.equal(gd.rows.find(r => r.pallet), undefined); assert.equal(gd.fermo, PEDANE.noneInCell);
});
test('P1-4 05 e 07 pulita (54) → il guidato propone la 07 (come prima)', () => {
  const g = giornata(L => [cinque(L), { n: 7, r: [[L, 54]] }], L => [[L, 66]], 4);
  assert.equal(guide(g.s, g.order, DAY).rows.find(r => r.pallet)?.pallet, P(7));
});
test('P1-5 lotto sbloccato (sc tolto) → la 05 si carica intera: Carica, 1 bip, 58', () => {
  const g = giornata(L => [cinque(L)], L => [[L, 66]], 4);
  g.s = act(g.s, { type: 'lot.block', lotId: g.L, blocked: 0 }, AFTER);
  assert.equal(g.s.pallets!.find(p => p.c === P(5))!.sc, undefined);
  const st = read(g, 5, g.order);
  assert.equal(st.bip, 1); assert.equal((st.action as { type?: string } | undefined)?.type, 'pallet.load');
  g.s = act(g.s, st.action, AFTER);
  const p = g.s.pallets!.find(x => x.c === P(5))!;
  assert.equal(p.s, 'k'); assert.deepEqual(p.r, [[g.L, 58]]);
});
test('P1-6 ordine da 56 sulla 05 → FERMO, niente PEDANA NUOVA (né scheda né server)', () => {
  const g = giornata(L => [cinque(L)], L => [[L, 56]], 4);
  const st = read(g, 5, g.order);
  assert.equal(st.bip, 3); assert.equal(st.action, undefined); assert.equal(st.ask, undefined);
  assert.ok(card(st).includes(SEP), card(st));
  assert.throws(() => act(g.s, { type: 'pallet.load', o: g.order, code: P(5), to: P(91), n: 54, lot: g.L }, AFTER), /FERMO/);
});
test('P1-7 mista: L con 2 stornati più M pulito, l’ordine vuole solo M → FERMO', () => {
  const g = giornata((L, M) => [{ n: 5, r: [[L, 20], [M, 30]], sc: [[L, 2]] }], (_L, M) => [[M, 30]], 2);
  const st = read(g, 5, g.order);
  assert.equal(st.bip, 3); assert.equal(st.action, undefined);
  assert.ok(card(st).includes('2 cartoni bloccati del lotto 261211'), card(st));
  assert.equal(checkLoad(g.s, g.order, P(5), DAY).esito, 'fermo');
  assert.throws(() => loadAct(g, 5), /FERMO/);
});
test('P1-8 pedana tutta stornata → FERMO stornoFermo, testo uguale a prima', () => {
  const g = giornata(L => [{ n: 5, r: [[L, 30]], sc: [[L, 30]], st: 2 }], L => [[L, 30]], 30);
  const v = checkLoad(g.s, g.order, P(5), DAY);
  assert.equal(v.esito, 'fermo'); assert.equal(v.why, PEDANE.stornoFermo(2));
});
test('P1-9 05 letta in cella → giallo, 2 bip (non cambia, M4 cella)', () => {
  const g = giornata(L => [cinque(L)], L => [[L, 66]], 4);
  const st = read(g, 5);
  assert.equal(st.bip, 2); assert.notEqual(st.card.kind, 'fermo');
  assert.match(st.card.warn ?? '', /^4 cartoni di questo lotto sono bloccati/);
});
test('P1-10 Pedane da sistemare con la 05 → avviso giallo (conto), mai FERMO (come D1t-22)', () => {
  const g = giornata(L => [cinque(L)], L => [[L, 66]], 4);
  const b = palletIssues(g.s, DAY).filter(i => i.code === P(5));
  assert.ok(b.some(i => i.kind === 'conto' && /4 cartoni di questo lotto sono bloccati/.test(i.text)), JSON.stringify(b));
  assert.ok(!b.some(i => i.kind === 'fermo'));
});
test('P1-11 lotto bloccato in parte (M4) senza storno, carico → giallo, 2 bip, Carica (non cambia)', () => {
  const g = giornata(L => [{ n: 5, r: [[L, 54]] }, { n: 6, r: [[L, 54]] }], L => [[L, 54]], 10);
  const st = read(g, 5, g.order);
  assert.equal(st.bip, 2); assert.equal((st.action as { type?: string } | undefined)?.type, 'pallet.load');
  assert.match(card(st), /bloccat/);
  assert.equal(checkLoad(g.s, g.order, P(5), DAY).esito, 'ok');
});
test('P1-12 lotto bloccato tutto → FERMO lotBlocked (non cambia)', () => {
  // Un lotto di un ordine già pronto non si blocca (domain.ts, «Annulla pronto»): l'ordine vuole M, stesso articolo.
  const g = giornata(L => [{ n: 5, r: [[L, 54]] }], (_L, M) => [[M, 54]], 254);
  const v = checkLoad(g.s, g.order, P(5), DAY);
  assert.equal(v.esito, 'fermo'); assert.equal(v.why, PEDANE.lotBlocked);
});
test('P1-13 pedana pulita, giornata normale → Carica, 1 bip (non cambia)', () => {
  const g = giornata(L => [{ n: 5, r: [[L, 54]] }], L => [[L, 54]], 0);
  const st = read(g, 5, g.order);
  assert.equal(st.bip, 1); assert.equal((st.action as { type?: string } | undefined)?.type, 'pallet.load');
  g.s = act(g.s, st.action, AFTER); assert.equal(g.s.pallets!.find(p => p.c === P(5))!.s, 'k');
});
test('P1-14 spento invariato: interruttore spento → checkLoad «errOff», il server rifiuta', () => {
  const g = giornata(L => [cinque(L)], L => [[L, 66]], 4, false);
  const v = checkLoad(g.s, g.order, P(5), DAY);
  assert.equal(v.esito, 'att'); assert.equal(v.why, PEDANE.errOff);
  assert.throws(() => loadAct(g, 5));
});

// ---------- Proprietà (300 casi, seme 8901) ----------
function mulberry(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
test('P1-P proprietà (300 casi, seme 8901): ogni pedana con sc>0 di un lotto bloccato → checkLoad≠ok, il server rifiuta, il guidato non la propone', () => {
  const rnd = mulberry(8901);
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  let fermo = 0;
  for (let k = 0; k < 300; k++) {
    const mixed = rnd() < 0.3;
    const nL = int(2, 72); const scL = int(1, nL); const nM = mixed ? int(1, 40) : 0;
    const clean = rnd() < 0.5 ? int(1, 72) : 0;
    const want: 'L' | 'M' = mixed && rnd() < 0.5 ? 'M' : 'L';
    const need = int(1, 120);
    const g = giornata((L, M) => [
      { n: 5, r: mixed ? [[L, nL], [M, nM]] : [[L, nL]], sc: [[L, scL]], st: int(1, 3) },
      ...(clean ? [{ n: 7, r: [[L, clean]] as [string, number][] }] : []),
    ], (L, M) => [[want === 'L' ? L : M, need]], int(scL, scL + 30));
    const why = `caso ${k}: L ${nL} sc ${scL} M ${nM} pulita ${clean} vuole ${want} ${need}`;
    const v = checkLoad(g.s, g.order, P(5), DAY);
    assert.notEqual(v.esito, 'ok', why);
    if (v.esito === 'fermo') fermo++;
    assert.throws(() => loadAct(g, 5), why);
    assert.throws(() => act(g.s, { type: 'pallet.load', o: g.order, code: P(5), to: P(91), n: 1, lot: want === 'L' ? g.L : g.M }, AFTER), why);
    const st = read(g, 5, g.order);
    assert.equal(st.action, undefined, why); assert.ok(st.bip >= 2, why);
    assert.notEqual(guide(g.s, g.order, DAY).rows.find(r => r.pallet)?.pallet, P(5), why);
  }
  assert.equal(fermo, 300);
});
