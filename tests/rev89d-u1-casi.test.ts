/**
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

/** U1: A54 B54 C30 D24; uscite 54 + 54 da confermare; C e D lette in cella. Davvero A era sull'uscita 2. */
function casoU1(strip = false) {
  const g = giornata(); const o = ordine(g, 108, [[1, 54], [2, 54], [3, 30], [4, 24]]);
  dispatch(g, o.id, 54); again(g, o.id); dispatch(g, o.id, 54, AFTER);
  cella(g, [P(3), 'LB03', P(4), 'LB04']);
  // D resta «caricata ma non partita»: l'ufficio la scarica (torna in cella).
  if (get(g.s, 4).s === 'k') g.s = act(g.s, { type: 'pallet.unload', code: P(4) }, AFTER);
  assert.deepEqual(exitsOf(g), { '01': 'x1', '02': 'x2', '03': 'c', '04': 'c' });
  if (strip) {
    // U2: via sconosciuta: niente eu, niente registro delle scelte.
    g.s = { ...g.s, palletCfg: { ...g.s.palletCfg!, tw: undefined }, pallets: g.s.pallets!.map(p => { const { eu: _e, ...r } = p; return r as CellPallet; }) };
  }
  notLeft(g, o.id, 2);
  return { g, o };
}
test('U1: esempio del reparto → rete sul lotto con A e B; A letta in cella e rimessa al posto dà FERMO, non è proposta, il server la rifiuta', () => {
  const { g } = casoU1();
  for (const c of ['01', '02']) assert.ok(svCodes(g).includes(c), c);
  cella(g, [P(1), 'LB01']);
  assert.equal(get(g.s, 1).s, 'c');
  safe(g, 1, otherOrder(g)); shape(g);
});
test('U2: stesso stato costruito a mano (A x1, B x2, senza eu né registro) → A FERMO', () => {
  const { g } = casoU1(true);
  assert.ok(svCodes(g).includes('01'));
  cella(g, [P(1), 'LB01']);
  safe(g, 1, otherOrder(g)); shape(g);
});

/** U3: A54 B54; uscita 1 54 → A x1, B k; Annulla pronto (o Scarica), poi Annulla ordine; davvero B era sul camion; «Non parte più» uscita 1. */
function casoU3(scarica: boolean) {
  const g = giornata(); const o = ordine(g, 108, [[1, 54], [2, 54]]);
  dispatch(g, o.id, 54);
  assert.deepEqual(exitsOf(g), { '01': 'x1', '02': 'k' });
  if (scarica) g.s = act(g.s, { type: 'pallet.unload', code: P(2) }, AFTER);
  else { again(g, o.id); g.s = act(g.s, { type: 'order.unprepare', orderId: o.id, reason: 'PROVA' }, AFTER); }
  cancel(g, o.id);
  assert.equal(get(g.s, 2).s, 'c'); assert.equal(get(g.s, 2).o, undefined);
  notLeft(g, o.id, 1);
  return { g, o };
}
for (const scarica of [false, true]) {
  test(`U3${scarica ? 'b' : ''}: gemella tornata in cella con ${scarica ? '«Scarica»' : '«Annulla pronto»'} → B letta FERMO, A con «È qui» FERMO`, () => {
    const { g } = casoU3(scarica);
    for (const c of ['01', '02']) assert.ok(svCodes(g).includes(c), c);
    const o2 = otherOrder(g);
    safe(g, 2, o2);
    cella(g, [P(1), 'LB01']); assert.equal(get(g.s, 1).s, 'c');
    safe(g, 1, o2); shape(g);
  });
}
test('U4: uscita intera, tutte le pedane lette sul camion, una sola uscita → nessuna rete; FERMO solo con st (=)', () => {
  const g = giornata(); const o = ordine(g, 108, [[1, 54], [2, 54]], [[5, 30, 'LA05']]);
  dispatch(g, o.id, 108);
  notLeft(g, o.id, 1);
  assert.equal(g.s.palletCfg!.sv, undefined);
  assert.equal(bip(g, 1), 3); assert.equal(bip(g, 2), 3); assert.notEqual(bip(g, 5), 3); shape(g);
});
test('U5: interruttore spento → niente rete né registro', () => {
  const g = giornata(false);
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: 54 }] } });
  const o = g.s.orders.at(-1)!; again(g, o.id); dispatch(g, o.id, 54); notLeft(g, o.id, 1);
  assert.equal(g.s.palletCfg, undefined); assert.equal(g.s.pallets, undefined);
});
test('U6: M4, blocco d’ufficio di 30 su 162 senza storno → avviso giallo, 2 bip (=)', () => {
  const g = giornata(); ordine(g, 20, [], [[5, 54, 'LA05'], [6, 54, 'LA06'], [7, 54, 'LA07']]);
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 30 }, AFTER);
  assert.equal(bip(g, 5), 2);
});
/** U7: uscita 1 di 54 tutta a carta; in cella P54 e Q54. */
function casoU7() {
  const g = giornata(); const o = ordine(g, 54, [], [[5, 54, 'LA05'], [6, 54, 'LA06']]);
  dispatch(g, o.id, 54);
  notLeft(g, o.id, 1);
  return { g, o };
}
test('U7: uscita a carta → rete su tutto il lotto (w): P e Q danno FERMO', () => {
  const { g } = casoU7();
  assert.equal(g.s.palletCfg!.sv?.[0].w, true);
  const o2 = otherOrder(g);
  safe(g, 5, o2); safe(g, 6, o2); shape(g);
  assert.match(g.s.audit.map(a => a.detail).join('\n'), /su tutte le pedane del lotto/);
});
test('U8: uscita di 30 a carta da P54 (resta P24) → w: FERMO', () => {
  const g = giornata(); const o = ordine(g, 30, [], [[5, 54, 'LA05']]);
  dispatch(g, o.id, 30);
  assert.deepEqual(get(g.s, 5).r, [[g.L1, 24]]);
  notLeft(g, o.id, 1);
  assert.equal(g.s.palletCfg!.sv?.[0].w, true);
  assert.equal(bip(g, 5), 3); shape(g);
});
test('U9: dopo U7 l’ufficio sblocca il lotto → rete tolta, tutte 1 bip', () => {
  const { g } = casoU7();
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 0 }, AFTER);
  assert.equal(g.s.palletCfg!.sv, undefined);
  assert.equal(bip(g, 6), 1); shape(g);
});
test('U10: Sposta da una candidata o su una candidata, dall’iPad e dal server → FERMO 3 bip, niente si muove', () => {
  const { g } = casoU3(false);
  g.s = { ...g.s, pallets: [...g.s.pallets!, { c: P(9), s: 'c', r: [[g.L1, 10]], l: 'LA09', d: DAY } as CellPallet] };
  assert.equal(planMove(g.s, P(2), P(9)).bip, 3);
  assert.equal(planMove(g.s, P(9), P(2)).bip, 3);
  assert.equal(planMove(g.s, P(2), P(91)).bip, 3);
  assert.throws(() => act(g.s, { type: 'pallet.move', from: P(2), to: P(9), n: 5 }, AFTER));
  assert.throws(() => act(g.s, { type: 'pallet.move', from: P(9), to: P(2), n: 5 }, AFTER));
  assert.deepEqual(get(g.s, 2).r, [[g.L1, 54]]);
});
test('U11: un altro ordine parte a carta con il lotto → la carta non tocca le candidate', () => {
  const { g } = casoU3(false);
  g.s = { ...g.s, pallets: [...g.s.pallets!, { c: P(9), s: 'c', r: [[g.L1, 10]], l: 'LA09', d: DAY } as CellPallet] };
  g.s = act(g.s, { type: 'lot.adjust', lotId: g.L1, delta: 10, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' }, AFTER);
  const o2 = otherOrder(g, 20); dispatch(g, o2, 20, AFTER);
  assert.deepEqual(get(g.s, 2).r, [[g.L1, 54]]); assert.equal(get(g.s, 2).s, 'c');
});
test('U12: iPad rimasto indietro manda pallet.load su una candidata → il server rifiuta', () => {
  const { g } = casoU3(true);
  const o2 = otherOrder(g);
  assert.throws(() => act(g.s, { type: 'pallet.load', o: o2, code: P(2) }, AFTER));
});
test('U13: due «Non parte più» dello stesso lotto da due ordini → due voci, si chiudono con lo sblocco', () => {
  const g = giornata(); const o = ordine(g, 54, [], [[5, 54, 'LA05'], [6, 54, 'LA06'], [7, 54, 'LA07']]);
  dispatch(g, o.id, 54);
  const o2 = otherOrder(g, 54); dispatch(g, o2, 54, AFTER);
  notLeft(g, o.id, 1); notLeft(g, o2, 1);
  assert.equal(g.s.palletCfg!.sv?.length, 2); shape(g);
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 0 }, AFTER);
  assert.equal(g.s.palletCfg!.sv, undefined);
});
test('U15: tre gemelle su uscita 1, uscita 2 e una rimasta caricata → «Non parte più» uscita 1: c ⊇ [A,B,C]', () => {
  const g = giornata(); const o = ordine(g, 162, [[1, 54], [2, 54], [3, 54]]);
  dispatch(g, o.id, 54); again(g, o.id); dispatch(g, o.id, 54, AFTER);
  cancel(g, o.id); notLeft(g, o.id, 1);
  for (const c of ['01', '02', '03']) assert.ok(svCodes(g).includes(c), c);
  shape(g);
});
test('U16: giornata con scelte per codice (registro presente) e nessun «Non parte più» → nessun FERMO in più', () => {
  const g = giornata(); const o = ordine(g, 108, [[1, 54], [2, 54]]);
  dispatch(g, o.id, 54);
  assert.ok((g.s.palletCfg!.tw ?? []).length > 0);
  cancel(g, o.id);
  assert.equal(g.s.palletCfg!.sv, undefined);
  assert.notEqual(bip(g, 2), 3); shape(g);
});
test('forma: sv e tw sbagliati sono rifiutati', () => {
  const g = giornata();
  const bad = (cfg: object) => checkPalletShape({ ...g.s, palletCfg: { ...g.s.palletCfg!, ...cfg } as never });
  assert.ok(bad({ sv: [{ o: 'x', e: 1, l: 'L', n: 0, c: ['a'], d: DAY }] }));
  assert.ok(bad({ sv: [{ o: 'x', e: 1, l: 'L', n: 3, c: [], d: DAY }] }));
  assert.ok(bad({ sv: [{ o: 'x', e: 1, l: 'L', n: 3, c: ['a'], d: '15/12' }] }));
  assert.equal(bad({ sv: [{ o: 'x', e: 1, l: 'L', n: 3, c: [], w: true, d: DAY }] }), undefined);
  assert.ok(bad({ tw: [{ o: 'x', d: DAY, e: [], c: ['a'] }] }));
  assert.equal(bad({ tw: [{ o: 'x', d: DAY, e: [1], c: ['a'] }] }), undefined);
});

// Correzione u1 (collaudo 89d, difetto 1, seme 515151 sequenza 169): lo Sposta da una pedana stornata solo in parte non
// sa quali cartoni del lotto si spostano (il magazziniere non distingue i cartoni dello stesso lotto) → FERMO, niente si muove.
test('U21: Sposta di una parte del lotto da una pedana stornata in parte → FERMO 3 bip; il lotto intero si sposta con il segno', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'lot.adjust', lotId: g.L1, delta: 45 - 300, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' });
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 30 }, AFTER);
  g.s = { ...g.s, pallets: [...g.s.pallets!,
    { c: P(4), s: 'c', r: [[g.L1, 30]], l: 'LA04', d: DAY, st: 1, sc: [[g.L1, 30]] },
    { c: P(5), s: 'c', r: [[g.L1, 10]], l: 'LA05', d: DAY },
    { c: P(6), s: 'c', r: [[g.L1, 5]], l: 'LA06', d: DAY }] as CellPallet[] };
  // Da una pedana tutta stornata i cartoni spostati sono stornati per forza: si sposta, il segno li segue.
  g.s = act(g.s, { type: 'pallet.move', from: P(4), to: P(5), n: 7, lot: g.L1 }, AFTER);
  assert.deepEqual([get(g.s, 5).r, get(g.s, 5).sc], [[[g.L1, 17]], [[g.L1, 7]]]);
  assert.notEqual(bip(g, 5), 1);
  // 05 ha 7 stornati su 17 dello stesso lotto: 8 cartoni a caso non si sa quali siano.
  const st = planMove(g.s, P(5), P(6), 8, g.L1);
  assert.equal(st.bip, 3);
  assert.throws(() => act(g.s, { type: 'pallet.move', from: P(5), to: P(6), n: 8, lot: g.L1 }, AFTER));
  assert.throws(() => act(g.s, { type: 'pallet.move', from: P(5), to: P(91), n: 8, lot: g.L1 }, AFTER));
  assert.deepEqual([get(g.s, 5).r, get(g.s, 5).sc], [[[g.L1, 17]], [[g.L1, 7]]]);
  // Tutto il lotto: si sa che i 7 stornati vanno su 06.
  g.s = act(g.s, { type: 'pallet.move', from: P(5), to: P(6), n: 17, lot: g.L1 }, AFTER);
  assert.deepEqual([get(g.s, 6).r, get(g.s, 6).sc], [[[g.L1, 22]], [[g.L1, 7]]]);
  assert.notEqual(bip(g, 6), 1); shape(g);
});

// Correzione u1 (collaudo 89d, difetto 2, seme 515151 sequenza 47): taglio su una pedana mista. Il gestionale la tiene
// caricata con le righe di adesso (senza il lotto 10), ma il lotto 10 può essere partito su di lei: è candidata della rete.
test('U22: taglio su pedana mista rimasta caricata → «Non parte più»: la pedana è candidata anche del lotto che non ha più nelle righe', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'lot.receive', lot: { productId: g.s.products[0].id, code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 48 } });
  const L2 = g.s.lots.at(-1)!.id;
  g.s = act(g.s, { type: 'lot.adjust', lotId: g.L1, delta: 24 + 54 - 300, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' });
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: 24 }, { lotId: L2, quantity: 24 }] } });
  const o = g.s.orders.at(-1)!;
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id });
  g.s = { ...g.s, pallets: [...g.s.pallets!,
    { c: P(3), s: 'k', r: [[g.L1, 24], [L2, 24]], o: o.id, d: DAY, t: NOW, l: 'LA03' },
    { c: P(6), s: 'c', r: [[g.L1, 54]], l: 'LA06', d: DAY },
    { c: P(7), s: 'c', r: [[L2, 24]], l: 'LA07', d: DAY }] as CellPallet[] };
  g.s = act(g.s, { type: 'order.dispatch', orderId: o.id, documentRef: 'DDT PROVA 22', quantities: [{ lotId: g.L1, quantity: 12 }, { lotId: L2, quantity: 24 }], load: { pallets: 1, epalOut: 0, vehicleId: g.s.vehicles![0].id }, note: 'PROVA' }, LATER);
  cancel(g, o.id);
  notLeft(g, o.id, 1);
  const net = (g.s.palletCfg!.sv ?? []).find(x => x.l === L2);
  assert.ok(net, 'rete sul lotto 261202');
  assert.ok(net!.c.includes(P(3)), `03 candidata: ${JSON.stringify(net!.c)} · 03 ${JSON.stringify(get(g.s, 3))}`);
  // Si sblocca il primo lotto, il secondo resta bloccato: 03 dà ancora FERMO.
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 0 }, AFTER);
  assert.equal(bip(g, 3), 3); shape(g);
});

// Correzione u1 (collaudo 89d, difetto 4, seme 515151 sequenze 63 e 20): una pedana che risulta partita (x) o «da
// confermare» (k con q), letta in cella mentre un suo lotto ha merce bloccata, dà FERMO già alla prima lettura; il posto
// letto dopo la rimette in cella come prima (e lì il FERMO resta).
test('U23: pedana «partita» o «da confermare» con un lotto bloccato, letta in cella → FERMO 3 bip, il posto la rimette in cella', () => {
  const { g, o } = casoU1();
  assert.equal(get(g.s, 1).s, 'x');
  assert.equal(bip(g, 1), 3);
  cella(g, [P(1), 'LB01']);
  assert.equal(get(g.s, 1).s, 'c');
  assert.equal(bip(g, 1), 3);
  // «Da confermare» con il lotto bloccato: FERMO anche lei.
  g.s = { ...g.s, pallets: [...g.s.pallets!, { c: P(8), s: 'k', r: [[g.L1, 6]], o: o.id, q: 2, d: DAY, t: NOW, st: 2, sc: [[g.L1, 6]] } as CellPallet] };
  assert.equal(bip(g, 8), 3);
  // Senza merce bloccata nel lotto resta l'avviso di prima (2 bip).
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 0 }, AFTER);
  g.s = { ...g.s, pallets: g.s.pallets!.map(p => p.c === P(2) ? { ...p, s: 'x', e: 2 } as CellPallet : p) };
  assert.equal(bip(g, 2), 2);
});

// Correzione u1 (collaudo 89d, seme 41012 sequenza 112 dell'oracolo del collaudatore): dopo un taglio e «Scarica» la
// pedana del registro delle scelte resta in cella con righe che non hanno più il lotto, ma davvero è partita (e tornata)
// con lui. Tutte le pedane del registro per quell'uscita sono candidate, qualunque siano le righe di adesso.
test('U24: taglio, «Scarica» e «Non parte più» → la pedana del registro senza il lotto nelle righe è candidata e dà FERMO', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'lot.receive', lot: { productId: g.s.products[0].id, code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 84 } });
  const L2 = g.s.lots.at(-1)!.id;
  g.s = act(g.s, { type: 'lot.adjust', lotId: g.L1, delta: 123 - 300, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' });
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: 60 }, { lotId: L2, quantity: 84 }] } });
  const o = g.s.orders.at(-1)!;
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id });
  g.s = { ...g.s, pallets: [...g.s.pallets!,
    { c: P(1), s: 'k', r: [[g.L1, 30]], o: o.id, d: DAY, t: NOW, l: 'LA01' },
    { c: P(2), s: 'k', r: [[g.L1, 30], [L2, 30]], o: o.id, d: DAY, t: NOW, l: 'LA02' },
    { c: P(3), s: 'k', r: [[L2, 54]], o: o.id, d: DAY, t: NOW, l: 'LA03' },
    { c: P(4), s: 'c', r: [[g.L1, 63]], l: 'LA04', d: DAY }] as CellPallet[] };
  const out = (q: [string, number][], at: string) => { g.s = act(g.s, { type: 'order.dispatch', orderId: o.id, documentRef: `DDT PROVA ${at}`, quantities: q.map(([lotId, quantity]) => ({ lotId, quantity })), load: { pallets: 1, epalOut: 0, vehicleId: g.s.vehicles![0].id }, note: 'PROVA' }, at); };
  out([[g.L1, 30], [L2, 48]], LATER);
  again(g, o.id); out([[g.L1, 30], [L2, 30]], AFTER);
  for (const p of g.s.pallets!.filter(x => x.s === 'k' && x.o === o.id)) g.s = act(g.s, { type: 'pallet.unload', code: p.c }, AFTER);
  cancel(g, o.id);
  notLeft(g, o.id, 2);
  // Davvero 02 (L1 30 e L2 30) è partita con l'uscita 2 ed è tornata: FERMO finché i lotti sono bloccati.
  const net = (g.s.palletCfg!.sv ?? []).find(x => x.l === g.L1);
  assert.ok(net?.c.includes(P(2)), `02 candidata del lotto 261201: ${JSON.stringify(g.s.palletCfg!.sv)} · ${JSON.stringify(exitsOf(g))} ${JSON.stringify(get(g.s, 2).r)}`);
  g.s = act(g.s, { type: 'lot.block', lotId: L2, blocked: 0 }, AFTER);
  assert.equal(bip(g, 2), 3); shape(g);
});

// Correzione u1 (collaudo 89d, seme 41008 sequenza 57): il taglio senza scelta toglie i cartoni partiti da una pedana che
// resta caricata; poi «Scarica» le toglie l'ordine. Davvero era partita tutta con quell'uscita: la pedana tagliata va nel
// registro delle scelte dell'uscita, così «Non parte più» la mette fra le candidate.
test('U25: taglio senza scelta, «Scarica» e «Non parte più» → la pedana tagliata è candidata e dà FERMO', () => {
  const g = giornata(); const o = ordine(g, 114, [[1, 60], [3, 54]]);
  dispatch(g, o.id, 60);
  assert.equal(get(g.s, 1).s, 'x');
  again(g, o.id); dispatch(g, o.id, 51, AFTER);
  assert.deepEqual([get(g.s, 3).s, get(g.s, 3).r], ['k', [[g.L1, 3]]]);
  g.s = act(g.s, { type: 'pallet.unload', code: P(3) }, AFTER);
  cancel(g, o.id); notLeft(g, o.id, 2);
  assert.ok(svCodes(g).includes('03'), JSON.stringify(g.s.palletCfg!.sv));
  assert.equal(bip(g, 3), 3); shape(g);
});
