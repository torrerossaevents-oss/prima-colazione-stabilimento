/**
 * Revisione PR #89, chiusura del ricontrollo dati 89c (verificatore, seme 60601 sequenza 257 di oracolo-seq): una pedana
 * partita «per codice» fra uscite partite insieme (eu) letta in cella («È qui») e sostituita da una pedana uguale ancora
 * in uscita. La sostituta prende il posto della pedana tornata anche nell'incertezza: eredita le uscite insieme (eu).
 * Senza, «Non parte più» trattava la sostituta come sicura: FERMO a caso e pedana in cella segnata partita.
 * Tutto passa da applyAction e nextStep, come l'iPad e l'ufficio. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { guide } from '../lib/pallets-load.ts';
import { palletIssues } from '../lib/pallets-issues.ts';
import { checkPalletShape, type CellPallet, type PalletRead } from '../lib/pallets.ts';

const NOW = '2026-12-15T09:00:00.000Z';
const LATER = '2026-12-15T09:30:00.000Z';
const AFTER = '2026-12-15T10:00:00.000Z';
const DAY = '2026-12-15';
let seq = 0;
const act = (s: State, action: unknown, at = NOW): State => applyAction(s, action as never, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const P = (n: number) => `P26121500${String(n).padStart(2, '0')}`;
type G = { s: State; L1: string; L2: string; cliente: string; addr: string };

function giornata(on = true): G {
  seq = 0;
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const px = s.products[0];
  s = act(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
  s = act(s, { type: 'lot.receive', lot: { productId: px.id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 300 } });
  const L1 = s.lots.at(-1)!.id;
  s = act(s, { type: 'lot.receive', lot: { productId: px.id, code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 100 } });
  const L2 = s.lots.at(-1)!.id;
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } });
  if (on) { s = act(s, { type: 'pallet.config', on: true }); s = { ...s, palletCfg: { ...s.palletCfg!, blank: 20 }, pallets: [{ c: P(91), s: 'b', r: [] }] as CellPallet[] }; }
  const c = s.customers![0] as { id: string; addresses: { id: string }[] };
  return { s, L1, L2, cliente: c.id, addr: c.addresses[0].id };
}
/** Ordine pronto con le pedane date già caricate (k) e le altre in cella. lines = [[lotto, quantità]]. */
function ordine(g: G, lines: [string, number][], k: [number, [string, number][]][], cella: [number, [string, number][], string][] = []) {
  // Il lotto ha esattamente i cartoni delle pedane: il conto del lotto parte giusto.
  const sum = new Map<string, number>();
  for (const [, r] of [...k, ...cella.map(([n, r]) => [n, r] as [number, [string, number][]])]) for (const [id, n] of r) sum.set(id, (sum.get(id) ?? 0) + n);
  for (const [id, n] of sum) { const q = g.s.lots.find(l => l.id === id)!.quantity; if (q !== n) g.s = act(g.s, { type: 'lot.adjust', lotId: id, delta: n - q, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' }); }
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: lines.map(([lotId, quantity]) => ({ lotId, quantity })) } });
  const o = g.s.orders.at(-1)!;
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id });
  const ks = k.map(([n, r], i) => ({ c: P(n), s: 'k', r, o: o.id, d: DAY, t: NOW, l: `LA${String(i + 1).padStart(2, '0')}` }) as CellPallet);
  const cs = cella.map(([n, r, l]) => ({ c: P(n), s: 'c', r, l, d: DAY }) as CellPallet);
  g.s = { ...g.s, pallets: [...g.s.pallets!, ...ks, ...cs] };
  return o;
}
const dispatch = (g: G, orderId: string, q: [string, number][], at = LATER) => {
  g.s = act(g.s, { type: 'order.dispatch', orderId, documentRef: `DDT PROVA ${seq}`, quantities: q.map(([lotId, quantity]) => ({ lotId, quantity })), load: { pallets: 1, epalOut: 0, vehicleId: g.s.vehicles![0].id }, note: 'PROVA' }, at);
};
const get = (s: State, n: number) => s.pallets!.find(p => p.c === P(n))!;
function cella(g: G, codes: string[], at = AFTER, orderId?: string) {
  let reads: PalletRead[] = []; let order = orderId; const steps = [];
  for (const code of codes) {
    const st = nextStep(g.s, [...reads, { at, code, esito: 'ok' } as PalletRead], { now: at, ...(order ? { orderId: order } : {}) });
    reads = st.reads; order = st.order ?? order; steps.push(st);
    if (st.action) g.s = act(g.s, st.action, at); else if (st.read) g.s = act(g.s, { type: 'pallet.read', read: st.read }, at);
  }
  return steps;
}
const issues = (g: G) => palletIssues(g.s, DAY);
const recount = (g: G) => issues(g).filter(i => /riconta|senza pedana|in più/i.test(i.text));
const shape = (g: G) => assert.equal(checkPalletShape(g.s), undefined);


const notLeft = (g: G, orderId: string, n: number) => { g.s = act(g.s, { type: 'order.notLeft', orderId, n, mode: 'never', reason: 'Cliente chiuso PROVA' }, AFTER); };
const again = (g: G, orderId: string) => { g.s = act(g.s, { type: 'order.prepare', orderId }, AFTER); };
const L = (g: G, n: number) => [[g.L1, n]] as [string, number][];
const exitsOf = (g: G) => Object.fromEntries((g.s.pallets ?? []).filter(p => p.c !== P(91)).map(p => [p.c.slice(-2), `${p.s}${p.e ?? ''}${p.q !== undefined ? `q${p.q}` : ''}`]));
const openOf = (g: G) => (g.s.palletCfg!.open ?? []).map(x => `${x.e}:${x.r.map(([, n]) => n).join('+')}`).sort();
const audit = (g: G) => g.s.audit.map(a => a.detail).join('\n');

// ---------- A1, uscite in più volte ----------
/** Riga 30: 0003 54, 0004 30, 0005 24; uscita 1 da 54. */
const cancel = (g: G, orderId: string) => { g.s = act(g.s, { type: 'order.cancel', orderId, reason: 'PROVA' }, AFTER); };

/**
 * 0003 54, 0004 30, 0005 24, 0006 30 (0004 e 0006 uguali). Uscita 1 = 54, uscita 2 = 54: per codice 0003 → e1, 0004 + 0005 → e2
 * («partite insieme»). Davvero: uscita 1 = 0005 + 0006, uscita 2 = 0003, 0004 è rimasta in baia.
 */
function casoSostituta() {
  const g = giornata(); const o = ordine(g, L(g, 138), [[3, L(g, 54)], [4, L(g, 30)], [5, L(g, 24)], [6, L(g, 30)]]);
  dispatch(g, o.id, L(g, 54)); again(g, o.id); dispatch(g, o.id, L(g, 54), AFTER);
  assert.deepEqual(exitsOf(g), { '03': 'x1', '04': 'x2', '05': 'x2', '06': 'k' });
  // Il magazziniere trova 0004 in baia e la legge in cella: «È qui». 0006 (uguale) prende il suo posto nell'uscita 2.
  cella(g, [P(4), 'LB04']);
  return { g, o };
}
test('A1-3b-7: la pedana uguale che sostituisce una pedana tornata in cella eredita le uscite insieme (eu)', () => {
  const { g } = casoSostituta();
  assert.deepEqual(exitsOf(g), { '03': 'x1', '04': 'c', '05': 'x2', '06': 'x2' });
  assert.deepEqual(get(g.s, 6).eu, [1, 2]); assert.equal(get(g.s, 4).eu, undefined); shape(g);
});
test('A1-3b-8: poi «Non parte più» dell’uscita 1 → nessun FERMO a caso, nessuna pedana in cella segnata partita: 0003, 0005, 0006 da confermare (q2, st 1)', () => {
  const { g, o } = casoSostituta();
  cancel(g, o.id); notLeft(g, o.id, 1);
  assert.deepEqual(exitsOf(g), { '03': 'kq2', '04': 'c', '05': 'kq2', '06': 'kq2' }); assert.deepEqual(openOf(g), ['2:54']);
  for (const n of [3, 5, 6]) assert.equal(get(g.s, n).st, 1, `P${n}`);
  assert.equal(get(g.s, 4).st, undefined);
  // Revisione 89d, gruppo u1: 0004 era fra le pedane «da confermare» dell'uscita 1 (registro delle scelte): il gestionale non
  // sa con certezza dove sia la merce tornata, quindi FERMO anche su 0004 finché l'ufficio non sblocca (prima: 1 bip).
  assert.equal(nextStep(g.s, [{ at: AFTER, code: P(4), esito: 'ok' } as PalletRead], { now: AFTER }).bip, 3); shape(g);
});
test('A1-3b-9: poi 0005 letta in cella → FERMO, 0003 partita con l’uscita 2, 0006 «non partita · Scarica» con st (FERMO); la carta non prende i cartoni stornati', () => {
  const { g, o } = casoSostituta();
  cancel(g, o.id); notLeft(g, o.id, 1);
  cella(g, [P(5), 'LB05']);
  assert.deepEqual(exitsOf(g), { '03': 'x2', '04': 'c', '05': 'c', '06': 'k' }); assert.equal(g.s.palletCfg!.open, undefined);
  assert.equal(get(g.s, 6).st, 1); assert.match(audit(g), /…0006 caricata ma non partita/);
  const bip = (n: number) => nextStep(g.s, [{ at: AFTER, code: P(n), esito: 'ok' } as PalletRead], { now: AFTER }).bip;
  // Revisione 89d, gruppo u1: 0004 è candidata della rete del lotto (registro delle scelte): FERMO (prima: 1 bip).
  assert.equal(bip(5), 3); assert.equal(bip(6), 3); assert.equal(bip(4), 3);
  // Come A1-3b-3: «Scarica» la rimette in cella, sempre con il segno.
  g.s = act(g.s, { type: 'pallet.unload', code: P(6) }, AFTER);
  assert.equal(get(g.s, 6).s, 'c'); assert.equal(bip(6), 3);
  // Ordine nuovo a carta da 30 con 54 bloccati: la carta non prende 0006 (stornata). Revisione 89d, gruppo u1: nemmeno 0004,
  // candidata della rete del lotto (prima la prendeva): i 30 restano senza pedana («riconta» in Pedane da sistemare).
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: 30 }] } }, AFTER);
  const o2 = g.s.orders.at(-1)!; again(g, o2.id); dispatch(g, o2.id, L(g, 30), AFTER);
  assert.equal(get(g.s, 4).s, 'c'); assert.equal(get(g.s, 6).s, 'c'); assert.equal(get(g.s, 5).s, 'c'); shape(g);
});

// ---------- Guidato con sole pedane stornate in parte (chiusura 89c; rilievo 3 del ricontrollo dati, seme 424243 sequenza 111) ----------
// Cambiate (non tolte) nel quinto giro, pezzo P1 (regola del 18/12: merce stornata mai caricabile, il magazziniere non
// distingue i cartoni dello stesso lotto): una pedana stornata anche solo in parte con il lotto ancora bloccato non si
// propone più. Senza pedane pulite il guidato dice «chiama l'ufficio». Prove nuove: tests/rev89e-p1-carico.test.ts.
/** 0060: 30 cartoni, 17 stornati (13 buoni); 0061: 40 cartoni, 16 stornati (24 buoni). Lotto bloccato 33 = gli stornati. */
function stornateInParte(need: number) {
  const g = giornata();
  const o = ordine(g, L(g, need), [], [[60, L(g, 30), 'LA60'], [61, L(g, 40), 'LA61']]);
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 33 }, AFTER);
  g.s = { ...g.s, pallets: g.s.pallets!.map(p => p.c === P(60) ? { ...p, st: 1, sc: L(g, 17) } : p.c === P(61) ? { ...p, st: 1, sc: L(g, 16) } : p) };
  shape(g);
  return guide(g.s, o.id, DAY);
}
for (const [id, need] of [['D1-g1', 17], ['D1-g2', 30], ['D1-g3', 10]] as const) {
  test(`${id}: nessuna pedana pulita, servono ${need} → il guidato non propone 0060 né 0061 (stornate in parte), «chiama l’ufficio» (regola del 18/12)`, () => {
    const gd = stornateInParte(need);
    assert.equal(gd.rows.find(r => r.pallet), undefined);
    assert.equal(gd.fermo, 'Nessuna pedana giusta in cella: chiama l’ufficio');
  });
}

// ---------- Pedana uguale rimasta «caricata» dopo una scelta per codice (correzione 2 della chiusura 89c) ----------
/**
 * Seme 70017 sequenza 4 di oracolo-seq (e 70003/121, 70019/63, 70020/124, 70025/261, 70030/216, 70034/201), in piccolo:
 * 0003 54 e 0004 54 (uguali), 0007 30, 0008 24. Uscita 1 = 54: dubbio (0003, 0004 o 0007 + 0008), tutte q1. Uscita 2 = 30:
 * una pedana da 54 con l'uscita 1, 0007 con la 2. Per codice parte 0003 e 0004 resta «caricata», ma è la stessa cosa.
 * Davvero: con l'uscita 1 è partita 0004; 0003 è rimasta in baia ed è partita con l'uscita 3.
 */
function casoGemella() {
  const g = giornata(); const o = ordine(g, L(g, 138), [[3, L(g, 54)], [4, L(g, 54)], [7, L(g, 30)], [8, L(g, 24)]]);
  dispatch(g, o.id, L(g, 54));
  assert.deepEqual(exitsOf(g), { '03': 'kq1', '04': 'kq1', '07': 'kq1', '08': 'kq1' });
  again(g, o.id); dispatch(g, o.id, L(g, 30), AFTER);
  again(g, o.id); dispatch(g, o.id, L(g, 54), AFTER);
  return { g, o };
}
test('A1-3b-10: la pedana uguale rimasta «caricata» che parte con un’altra uscita → le due uscite sono incerte (eu) su tutte e due', () => {
  const { g } = casoGemella();
  assert.deepEqual(exitsOf(g), { '03': 'x1', '04': 'x3', '07': 'x2', '08': 'k' });
  assert.deepEqual(get(g.s, 3).eu, [1, 3]); assert.deepEqual(get(g.s, 4).eu, [1, 3]);
  assert.equal(get(g.s, 7).eu, undefined); assert.equal(get(g.s, 8).eu, undefined); shape(g);
});
test('A1-3b-11: poi «Non parte più» dell’uscita 3 → nessun FERMO a caso, nessuna pedana in cella segnata partita: 0003 e 0004 da confermare (q1, st 3)', () => {
  // Le tre uscite coprono tutto l'ordine: è già chiuso, «Non parte più» si dà subito (0008 resta caricata).
  const { g, o } = casoGemella();
  notLeft(g, o.id, 3);
  assert.deepEqual(exitsOf(g), { '03': 'kq1', '04': 'kq1', '07': 'x2', '08': 'kq1' }); assert.deepEqual(openOf(g), ['1:54']);
  for (const n of [3, 4]) assert.equal(get(g.s, n).st, 3, `P${n}`);
  const bip = (n: number) => nextStep(g.s, [{ at: AFTER, code: P(n), esito: 'ok' } as PalletRead], { now: AFTER }).bip;
  // Correzione u1 del collaudo 89d (difetto 4): 0008 è «da confermare» e il lotto ha merce bloccata. Se il magazziniere
  // la legge in cella è qui, non sul camion, e può avere la merce tornata: FERMO già alla prima lettura (prima 2 bip,
  // FERMO solo dopo il posto, come in A1-3b-12). Resta «da confermare» finché non si legge il posto (DECIDE TEO invariato).
  assert.equal(bip(8), 3); assert.equal(get(g.s, 8).s, 'k'); shape(g);
});
test('A1-3b-12: poi 0003 letta in cella → FERMO su 0003, 0004 partita con l’uscita 1; 0008 «Scarica»; la carta prende 0008 (buona), non 0003 (stornata)', () => {
  const { g, o } = casoGemella();
  notLeft(g, o.id, 3);
  cella(g, [P(3), 'LB03']);
  assert.deepEqual(exitsOf(g), { '03': 'c', '04': 'x1', '07': 'x2', '08': 'k' }); assert.equal(g.s.palletCfg!.open, undefined);
  assert.equal(get(g.s, 3).st, 3); assert.equal(get(g.s, 4).st, undefined); assert.equal(get(g.s, 8).st, undefined);
  // 0008 «caricata ma non partita»: si toglie con «Scarica» e torna in cella buona.
  g.s = act(g.s, { type: 'pallet.unload', code: P(8) }, AFTER); assert.equal(get(g.s, 8).s, 'c');
  const bip = (n: number) => nextStep(g.s, [{ at: AFTER, code: P(n), esito: 'ok' } as PalletRead], { now: AFTER }).bip;
  // Revisione 89d, gruppo u1: 0008 era fra le pedane «da confermare» dell'uscita 3 (registro delle scelte): la merce tornata
  // può essere su 0008, quindi FERMO e la carta non la prende finché l'ufficio non sblocca (prima: 1 bip e carta da 0008).
  assert.equal(bip(3), 3); assert.equal(bip(8), 3);
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: [{ lotId: g.L1, quantity: 20 }] } }, AFTER);
  const o2 = g.s.orders.at(-1)!; again(g, o2.id); dispatch(g, o2.id, L(g, 20), AFTER);
  assert.deepEqual(get(g.s, 3).r, L(g, 54)); assert.deepEqual(get(g.s, 8).r, L(g, 24)); shape(g);
  // Con lo sblocco la rete sparisce e 0008 torna buona (P4).
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 0 }, AFTER);
  assert.notEqual(bip(8), 3);
});
test('A1-3b-13: la pedana uguale rimasta «caricata» che torna in cella con «Annulla pronto» non porta più il segno (eu)', () => {
  const g = giornata(); const o = ordine(g, L(g, 138), [[3, L(g, 54)], [4, L(g, 54)], [7, L(g, 30)], [8, L(g, 24)]]);
  dispatch(g, o.id, L(g, 54)); again(g, o.id); dispatch(g, o.id, L(g, 30), AFTER);
  assert.deepEqual(get(g.s, 4).eu, [1]);
  again(g, o.id); g.s = act(g.s, { type: 'order.unprepare', orderId: o.id, reason: 'PROVA' }, AFTER);
  assert.equal(get(g.s, 4).s, 'c'); assert.equal(get(g.s, 4).eu, undefined); shape(g);
});
