/**
 * Correzione finale 89d (avversario finale, difetti 1 e 2): stessi aiuti di rev89d-u1-casi.test.ts.
 * U26: «Non è così» in più con un lotto della rete → la pedana entra nella rete (FERMO).
 * U27: pedana caricata per l'ordine ma non scelta per l'uscita, poi «Scarica» o «Annulla pronto» → candidata.
 *
 * Revisione 89d, gruppo u1 (ALTO del reparto, 19/12/2026): rete di sicurezza del lotto (palletCfg.sv) e registro delle
 * scelte (palletCfg.tw). Quando il gestionale non sa su quale pedana fisica sta la merce tornata con «Non parte più», tutte
 * le pedane che potrebbero contenerla danno FERMO finché l'ufficio non sblocca il lotto. Una riga della tabella dei casi
 * (U1…U16) = una prova. Tutto passa da applyAction e nextStep, come l'iPad e l'ufficio. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { checkLoad, guide } from '../lib/pallets-load.ts';
import { planMove } from '../lib/pallets-move.ts';
import { checkPalletShape, type CellPallet, type PalletRead } from '../lib/pallets.ts';

const NOW = '2026-12-15T09:00:00.000Z';
const LATER = '2026-12-15T09:30:00.000Z';
const AFTER = '2026-12-15T10:00:00.000Z';
const DAY = '2026-12-15';
let seq = 0;
const act = (s: State, action: unknown, at = NOW): State => applyAction(s, action as never, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const P = (n: number) => `P26121500${String(n).padStart(2, '0')}`;
type G = { s: State; L1: string; cliente: string; addr: string };

function giornata(on = true): G {
  seq = 0;
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const px = s.products[0];
  s = act(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
  s = act(s, { type: 'lot.receive', lot: { productId: px.id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 300 } });
  const L1 = s.lots.at(-1)!.id;
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } });
  if (on) { s = act(s, { type: 'pallet.config', on: true }); s = { ...s, palletCfg: { ...s.palletCfg!, blank: 20 }, pallets: [{ c: P(91), s: 'b', r: [] }] as CellPallet[] }; }
  const c = s.customers![0] as { id: string; addresses: { id: string }[] };
  return { s, L1, cliente: c.id, addr: c.addresses[0].id };
}
/** Ordine pronto con le pedane date già caricate (k) e le altre in cella; il lotto ha esattamente i cartoni delle pedane. */
function ordine(g: G, qty: number, k: [number, number][], cella: [number, number, string][] = []) {
  const sum = [...k, ...cella].reduce((t, x) => t + x[1], 0);
  const q = g.s.lots.find(l => l.id === g.L1)!.quantity;
  if (q !== sum) g.s = act(g.s, { type: 'lot.adjust', lotId: g.L1, delta: sum - q, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' });
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: qty }] } });
  const o = g.s.orders.at(-1)!;
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id });
  const ks = k.map(([n, r], i) => ({ c: P(n), s: 'k', r: [[g.L1, r]], o: o.id, d: DAY, t: NOW, l: `LA${String(i + 1).padStart(2, '0')}` }) as CellPallet);
  const cs = cella.map(([n, r, l]) => ({ c: P(n), s: 'c', r: [[g.L1, r]], l, d: DAY }) as CellPallet);
  g.s = { ...g.s, pallets: [...g.s.pallets!, ...ks, ...cs] };
  return o;
}
const dispatch = (g: G, orderId: string, n: number, at = LATER) => {
  g.s = act(g.s, { type: 'order.dispatch', orderId, documentRef: `DDT PROVA ${seq}`, quantities: [{ lotId: g.L1, quantity: n }], load: { pallets: 1, epalOut: 0, vehicleId: g.s.vehicles![0].id }, note: 'PROVA' }, at);
};
const again = (g: G, orderId: string) => { g.s = act(g.s, { type: 'order.prepare', orderId }, AFTER); };
const cancel = (g: G, orderId: string) => { g.s = act(g.s, { type: 'order.cancel', orderId, reason: 'PROVA' }, AFTER); };
const notLeft = (g: G, orderId: string, n: number) => { g.s = act(g.s, { type: 'order.notLeft', orderId, n, mode: 'never', reason: 'Cliente chiuso PROVA' }, AFTER); };
const get = (s: State, n: number) => s.pallets!.find(p => p.c === P(n))!;
function cella(g: G, codes: string[], at = AFTER) {
  let reads: PalletRead[] = [];
  for (const code of codes) {
    const st = nextStep(g.s, [...reads, { at, code, esito: 'ok' } as PalletRead], { now: at });
    reads = st.reads;
    if (st.action) g.s = act(g.s, st.action, at); else if (st.read) g.s = act(g.s, { type: 'pallet.read', read: st.read }, at);
  }
}
const bip = (g: G, n: number) => nextStep(g.s, [{ at: AFTER, code: P(n), esito: 'ok' } as PalletRead], { now: AFTER }).bip;
const shape = (g: G) => assert.equal(checkPalletShape(g.s), undefined);
const exitsOf = (g: G) => Object.fromEntries((g.s.pallets ?? []).filter(p => p.c !== P(91)).map(p => [p.c.slice(-2), `${p.s}${p.e ?? ''}${p.q !== undefined ? `q${p.q}` : ''}`]));
const svCodes = (g: G) => (g.s.palletCfg!.sv ?? []).flatMap(x => x.c).map(c => c.slice(-2)).sort();
/** Un altro ordine del lotto, pronto: il guidato, checkLoad e il carico del server sulla pedana n. */
function otherOrder(g: G, qty = 20) {
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: qty }] } }, AFTER);
  const o2 = g.s.orders.at(-1)!; again(g, o2.id);
  return o2.id;
}
/** P1 su una pedana: FERMO 3 bip in cella, mai proposta, checkLoad fermo, il server rifiuta il carico. */
function safe(g: G, n: number, o2: string) {
  assert.equal(bip(g, n), 3, `P${n} letta in cella`);
  assert.ok(!guide(g.s, o2, DAY).rows.some(r => r.pallet === P(n)), `P${n} proposta`);
  const v = checkLoad(g.s, o2, P(n), DAY);
  assert.notEqual(v.esito, 'ok', `P${n} checkLoad`);
  assert.throws(() => act(g.s, { type: 'pallet.load', o: o2, code: P(n) }, AFTER), Error, `P${n} carico del server`);
}


/** Esempio del reparto (U1) con in più la pedana E (P05, 54 del lotto) in cella, che non è candidata. */
function casoU26() {
  const g = giornata(); const o = ordine(g, 108, [[1, 54], [2, 54], [3, 30], [4, 24]], [[5, 54, 'LA05']]);
  dispatch(g, o.id, 54); again(g, o.id); dispatch(g, o.id, 54, AFTER);
  cella(g, [P(3), 'LB03', P(4), 'LB04']);
  if (get(g.s, 4).s === 'k') g.s = act(g.s, { type: 'pallet.unload', code: P(4) }, AFTER);
  notLeft(g, o.id, 2);
  assert.ok(!svCodes(g).includes('05'));
  return { g, o };
}
// Avversario finale 89d, difetto 1 («Attacco 2b»): la merce di A finisce su E; «Non è così» su E da 54 a 108.
test('U26: «Non è così» in più su una pedana non candidata con un lotto della rete → E entra nella rete: FERMO, mai proposta, il server la rifiuta', () => {
  const { g } = casoU26();
  assert.equal(bip(g, 5), 1);
  g.s = act(g.s, { type: 'pallet.fix', code: P(5), n: 108, lot: g.L1 }, AFTER);
  assert.ok(svCodes(g).includes('05'), JSON.stringify(g.s.palletCfg!.sv));
  assert.match(g.s.audit.at(-1)!.detail ?? '', /BLOCCATI/);
  safe(g, 5, otherOrder(g, 108)); shape(g);
});
// «Attacco 1»: foglio nuovo senza posto (n) con il «Non è così» dei cartoni del lotto.
test('U26b: foglio nuovo senza posto con «Non è così» dei cartoni del lotto della rete → FERMO', () => {
  const { g } = casoU26();
  g.s = { ...g.s, pallets: [...g.s.pallets!, { c: P(6), s: 'n', r: [[g.L1, 1]], d: DAY } as CellPallet] };
  g.s = act(g.s, { type: 'pallet.fix', code: P(6), n: 55, lot: g.L1 }, AFTER);
  assert.ok(svCodes(g).includes('06'));
  assert.equal(bip(g, 6), 3); shape(g);
});
test('U26c: «Non è così» in meno, o con un lotto senza rete → niente rete in più (=)', () => {
  const { g } = casoU26();
  g.s = act(g.s, { type: 'pallet.fix', code: P(5), n: 50 }, AFTER);
  assert.ok(!svCodes(g).includes('05'));
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 0 }, AFTER);
  g.s = act(g.s, { type: 'pallet.fix', code: P(5), n: 60, lot: g.L1 }, AFTER);
  assert.equal(g.s.palletCfg!.sv, undefined);
  assert.equal(bip(g, 5), 1); shape(g);
});

/**
 * Avversario finale 89d, difetto 2 (oracolo del collaudo, seme 50021 sequenza 104 e seme 50018 sequenza 271): P01 54,
 * P02 54, P03 24, P05 30 caricate; uscita 1 da 132 → una sola divisione esatta (01, 02, 03), 05 resta caricata. Davvero
 * sono partite 01, 02 tagliata e 05 (taglio non registrato). 05 torna in cella con «Scarica» o «Annulla pronto».
 */
function casoU27(scarica: boolean) {
  const g = giornata(); const o = ordine(g, 162, [[1, 54], [2, 54], [3, 24], [5, 30]]);
  dispatch(g, o.id, 132);
  assert.deepEqual(exitsOf(g), { '01': 'x1', '02': 'x1', '03': 'x1', '05': 'k' });
  if (scarica) g.s = act(g.s, { type: 'pallet.unload', code: P(5) }, AFTER);
  else { again(g, o.id); g.s = act(g.s, { type: 'order.unprepare', orderId: o.id, reason: 'PROVA' }, AFTER); }
  assert.equal(get(g.s, 5).s, 'c');
  cancel(g, o.id);
  notLeft(g, o.id, 1);
  return { g, o };
}
for (const scarica of [true, false]) {
  test(`U27${scarica ? '' : 'b'}: pedana caricata ma non scelta per l’uscita, poi ${scarica ? '«Scarica»' : '«Annulla pronto»'} e «Non parte più» → candidata: FERMO`, () => {
    const { g } = casoU27(scarica);
    for (const c of ['01', '02', '03', '05']) assert.ok(svCodes(g).includes(c), `${c} in ${JSON.stringify(svCodes(g))}`);
    safe(g, 5, otherOrder(g)); shape(g);
  });
}
test('U27c: uscita che prende tutte le pedane caricate → nessun registro in più, nessuna rete (=)', () => {
  const g = giornata(); const o = ordine(g, 162, [[1, 54], [2, 54], [3, 24], [5, 30]]);
  dispatch(g, o.id, 162);
  assert.equal(g.s.palletCfg!.tw, undefined);
  notLeft(g, o.id, 1);
  assert.equal(g.s.palletCfg!.sv, undefined); shape(g);
});

// Avversario finale 89d, difetto 3 (oracolo del collaudo, seme 50026 sequenza 68): uscita certa di una pedana sola (P05 54),
// «Non parte più» (st, nessuna rete), Sposta di 5 cartoni da P05 su P07, poi l'ufficio abbassa il blocco da 54 a 35.
// P07 ha 5 cartoni stornati di cui il gestionale sa (sc): non è mai 1 bip senza avviso. È la regola delle miste (M4,
// DECIDE TEO già scritto): 2 bip e «N cartoni bloccati: chiedi all'ufficio quali separare», mai prima delle pulite.
test('U28: Sposta da pedana stornata e blocco abbassato → la pedana mista con cartoni stornati dà sempre l’avviso (mai 1 bip muto)', () => {
  const g = giornata(); const o = ordine(g, 54, [[5, 54]], [[6, 54, 'LA06'], [7, 54, 'LA07']]);
  dispatch(g, o.id, 54);
  notLeft(g, o.id, 1);
  assert.equal(g.s.palletCfg!.sv, undefined);
  g.s = act(g.s, { type: 'pallet.move', from: P(5), to: P(7), n: 5, lot: g.L1 }, AFTER);
  for (const b of [54, 35, 5, 1]) {
    g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: b }, AFTER);
    const st = nextStep(g.s, [{ at: AFTER, code: P(7), esito: 'ok' } as PalletRead], { now: AFTER });
    assert.ok(st.bip >= 2, `blocco ${b}: P07 ${st.bip} bip`);
    assert.match(JSON.stringify(st.card ?? {}), /bloccat/i, `blocco ${b}: P07 senza avviso`);
    const o2 = otherOrder(g, 10);
    const row = guide(g.s, o2, DAY).rows.find(r => r.pallet);
    assert.equal(row?.pallet, P(6), `blocco ${b}: il guidato propone prima la pulita`);
    // Con l'ordine aperto la lettura di P07 non è mai 1 bip: dal quinto giro (P1, regola del 18/12) è FERMO, 3 bip
    // (tests/rev89e-p1-carico.test.ts, P1-1); prima era l'avviso giallo con 2 bip.
    assert.ok(nextStep(g.s, [{ at: AFTER, code: P(7), esito: 'ok' } as PalletRead], { now: AFTER, orderId: o2 }).bip >= 2, `blocco ${b}: P07 nel carico`);
  }
  shape(g);
});
