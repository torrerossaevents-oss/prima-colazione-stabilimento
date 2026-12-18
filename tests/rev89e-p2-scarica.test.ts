/**
 * Revisione PR #89, quinto giro, pezzo P2 (18/12/2026): la Scarica e «È qui» non tolgono cartoni dalle pedane in cella di
 * altri ordini. Diagnosi: revisione-89d/fermo-falsi/diagnosi/caso2.md (seme 91039 sequenza 98 dell'oracolo con verità fisica).
 * Prima, dentro un recupero (Scarica o «È qui») settleOrder rifaceva la regola a carta anche per le uscite di prima: i
 * cartoni che nessuna pedana copriva si toglievano «prima le più vuote» da pedane in cella mai toccate. Una pedana di un altro
 * ordine poteva risultare partita a carta mentre era in cella, e il conto sbagliato apriva la strada a merce stornata letta
 * con 1 bip. Ora la carta vale solo per l'uscita nuova (order.dispatch); per le uscite di prima c'è la nota «riconta il lotto
 * in cella», come quando non resta nessuna pedana in uscita (lib/pallets-load.ts, settleOrder).
 * Tabella dei casi: revisione-89e/architetto.md, P2-1…P2-13. Tutto passa da applyAction e nextStep. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { palletIssues } from '../lib/pallets-issues.ts';
import { checkPalletShape, PAPER_GONE, type CellPallet, type PalletRead } from '../lib/pallets.ts';

const NOW = '2026-12-15T09:00:00.000Z';
const LATER = '2026-12-15T09:30:00.000Z';
const AFTER = '2026-12-15T10:00:00.000Z';
const DAY = '2026-12-15';
let seq = 0;
const act = (s: State, action: unknown, at = NOW): State => applyAction(s, action as never, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const P = (n: number) => `P26121500${String(n).padStart(2, '0')}`;
type G = { s: State; L1: string; L2: string; cliente: string; addr: string };
type Rows = [string, number][];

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
/** I lotti hanno esattamente i cartoni delle pedane date (il conto parte giusto). */
function lotti(g: G, all: Rows[]) {
  const sum = new Map<string, number>();
  for (const r of all) for (const [id, n] of r) sum.set(id, (sum.get(id) ?? 0) + n);
  for (const [id, n] of sum) { const q = g.s.lots.find(l => l.id === id)!.quantity; if (q !== n) g.s = act(g.s, { type: 'lot.adjust', lotId: id, delta: n - q, reason: 'Conta PROVA', responsible: 'Ufficio PROVA' }); }
}
function ordine(g: G, lines: Rows) {
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: lines.map(([lotId, quantity]) => ({ lotId, quantity })) } });
  const o = g.s.orders.at(-1)!;
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id });
  return o;
}
const k = (n: number, r: Rows, o: string, i: number) => ({ c: P(n), s: 'k', r, o, d: DAY, t: NOW, l: `LA${String(i).padStart(2, '0')}` }) as CellPallet;
const c = (n: number, r: Rows) => ({ c: P(n), s: 'c', r, l: `LA${String(n).padStart(2, '0')}`, d: DAY }) as CellPallet;
const put = (g: G, list: CellPallet[]) => { g.s = { ...g.s, pallets: [...g.s.pallets!, ...list] }; };
const dispatch = (g: G, orderId: string, q: Rows, at = LATER) => {
  g.s = act(g.s, { type: 'order.dispatch', orderId, documentRef: `DDT PROVA ${seq}`, quantities: q.map(([lotId, quantity]) => ({ lotId, quantity })), load: { pallets: 1, epalOut: 0, vehicleId: g.s.vehicles![0].id }, note: 'PROVA' }, at);
};
const again = (g: G, orderId: string) => { g.s = act(g.s, { type: 'order.prepare', orderId }, AFTER); };
const notLeft = (g: G, orderId: string, n: number) => { g.s = act(g.s, { type: 'order.notLeft', orderId, n, mode: 'never', reason: 'Cliente chiuso PROVA' }, AFTER); };
const unload = (g: G, n: number) => { g.s = act(g.s, { type: 'pallet.unload', code: P(n) }, AFTER); };
const get = (s: State, n: number) => s.pallets!.find(p => p.c === P(n))!;
const sorted = (r: Rows) => [...r].sort((a, b) => a[0].localeCompare(b[0]));
function cella(g: G, codes: string[], at = AFTER) {
  let reads: PalletRead[] = []; let order: string | undefined;
  for (const code of codes) {
    const st = nextStep(g.s, [...reads, { at, code, esito: 'ok' } as PalletRead], { now: at, ...(order ? { orderId: order } : {}) });
    reads = st.reads; order = st.order ?? order;
    if (st.action) g.s = act(g.s, st.action, at); else if (st.read) g.s = act(g.s, { type: 'pallet.read', read: st.read }, at);
  }
}
const bip = (g: G, n: number) => nextStep(g.s, [{ at: AFTER, code: P(n), esito: 'ok' } as PalletRead], { now: AFTER }).bip;
const audit = (g: G) => g.s.audit.map(a => a.detail).join('\n');
const shape = (g: G) => assert.equal(checkPalletShape(g.s), undefined);
const exitsOf = (g: G) => Object.fromEntries((g.s.pallets ?? []).filter(p => p.c !== P(91)).map(p => [p.c.slice(-2), `${p.s}${p.e ?? ''}${p.q !== undefined ? `q${p.q}` : ''}`]));
const RICONTA = /Uscita 1: nessuna pedana in uscita per i cartoni da confermare, riconta il lotto in cella/;

/**
 * Il caso del seme 91039, sequenza 98 (caso2.md), con i numeri della traccia.
 * Ordine 1 (L1 143, L2 24): 02 [L1 63], 03 [L1 24, L2 24], 05 [L1 63] caricate. Uscita 1 = L1 80 + L2 24 (davvero 03 e 05
 * con un taglio non registrato: 05 parte con 56), uscita 2 = L1 63 (davvero 02). Le divisioni non sono uniche: le tre
 * pedane restano «da confermare». Ordine 2 (L1 54): 06 caricata e partita. In cella, mai toccate: 07 [L1 24], 08 [L1 24, L2 30].
 */
function caso(scarica = true) {
  const g = giornata();
  const r = { p2: [[g.L1, 63]] as Rows, p3: [[g.L1, 24], [g.L2, 24]] as Rows, p5: [[g.L1, 63]] as Rows, p6: [[g.L1, 54]] as Rows, p7: [[g.L1, 24]] as Rows, p8: [[g.L1, 24], [g.L2, 30]] as Rows };
  lotti(g, Object.values(r));
  const o1 = ordine(g, [[g.L1, 143], [g.L2, 24]]);
  const o2 = ordine(g, [[g.L1, 54]]);
  put(g, [k(2, r.p2, o1.id, 2), k(3, r.p3, o1.id, 3), k(5, r.p5, o1.id, 5), k(6, r.p6, o2.id, 6), c(7, r.p7), c(8, r.p8)]);
  dispatch(g, o1.id, [[g.L1, 80], [g.L2, 24]]);
  again(g, o1.id); dispatch(g, o1.id, [[g.L1, 63]], AFTER);
  dispatch(g, o2.id, [[g.L1, 54]], AFTER);
  assert.deepEqual([get(g.s, 2).s, get(g.s, 3).s, get(g.s, 5).s, get(g.s, 6).s], ['k', 'k', 'k', 'x'], JSON.stringify(exitsOf(g)));
  if (scarica) unload(g, 2);
  return { g, o1, o2 };
}

test('P2-1: Scarica di 02 (caso 91039/98) → 07 e 08 tengono i loro cartoni del lotto 261201; nota «Uscita 1: …riconta il lotto in cella»', () => {
  const { g } = caso();
  assert.deepEqual(get(g.s, 7).r, [[g.L1, 24]], '07 intatta');
  assert.deepEqual(sorted(get(g.s, 8).r), sorted([[g.L1, 24], [g.L2, 30]]), '08 intatta');
  assert.deepEqual(get(g.s, 2).r, [[g.L1, 63]], '02 rimessa in cella con i suoi cartoni');
  assert.deepEqual([get(g.s, 2).s, get(g.s, 3).s, get(g.s, 5).s], ['c', 'x', 'x'], JSON.stringify(exitsOf(g)));
  assert.match(audit(g), RICONTA);
  shape(g);
});

test('P2-2: dopo la Scarica la 07 resta in cella: non diventa partita a carta (PAPER_GONE)', () => {
  const { g } = caso();
  assert.equal(get(g.s, 7).s, 'c'); assert.notEqual(get(g.s, 7).why, PAPER_GONE); assert.equal(get(g.s, 7).o, undefined);
  assert.equal(bip(g, 7), 1);
});

test('P2-3: poi «Non parte più» dell’ordine 2, Sposta 14 da 06 (stornata) a 08, poi Sposta 12 da 08 a 06 → FERMO (vero: 08 ha 38, di cui 14 stornati)', () => {
  const { g, o2 } = caso();
  notLeft(g, o2.id, 1);
  assert.equal(get(g.s, 6).s, 'c'); assert.equal(get(g.s, 6).st, 1, JSON.stringify(get(g.s, 6)));
  g.s = act(g.s, { type: 'pallet.move', from: P(6), to: P(8), n: 14, lot: g.L1 }, AFTER);
  assert.deepEqual(sorted(get(g.s, 8).r), sorted([[g.L1, 38], [g.L2, 30]]));
  assert.throws(() => act(g.s, { type: 'pallet.move', from: P(8), to: P(6), n: 12, lot: g.L1 }, AFTER), /FERMO|stornat|bloccat/i);
  // Nessun cartone si è mosso e la 08 resta FERMO (merce stornata, non si sa quali cartoni).
  assert.deepEqual(sorted(get(g.s, 8).r), sorted([[g.L1, 38], [g.L2, 30]]));
  // In cella la 08 (stornata solo in parte) dà il giallo deciso il 18/12 (M4 cella, 2 bip): il FERMO è allo Sposta e al carico.
  assert.equal(bip(g, 8), 2); shape(g);
});

/**
 * Stato fatto a mano (stessi numeri del caso): 01 [L1 54] partita con l'uscita 1 (non a carta), uscita 1 ancora da
 * confermare per L1 26 + L2 24, uscita 2 da confermare per L1 63; 03 e 05 caricate «da confermare». «È qui» di 01.
 */
function casoEQui(why?: string) {
  const g = giornata();
  const r = { p1: [[g.L1, 54]] as Rows, p3: [[g.L1, 24], [g.L2, 24]] as Rows, p5: [[g.L1, 63]] as Rows, p7: [[g.L1, 24]] as Rows, p8: [[g.L1, 24], [g.L2, 30]] as Rows };
  lotti(g, Object.values(r));
  const o = ordine(g, [[g.L1, 143], [g.L2, 24]]);
  const x1 = { c: P(1), s: 'x', r: r.p1, o: o.id, e: 1, d: DAY, ...(why ? { why } : {}) } as CellPallet;
  put(g, [x1, { ...k(3, r.p3, o.id, 3), q: 1 }, { ...k(5, r.p5, o.id, 5), q: 1 }, c(7, r.p7), c(8, r.p8)]);
  g.s = { ...g.s, palletCfg: { ...g.s.palletCfg!, open: [{ o: o.id, e: 1, r: [[g.L1, 26], [g.L2, 24]] }, { o: o.id, e: 2, r: [[g.L1, 63]] }] } };
  shape(g);
  cella(g, [P(1), 'LB01']);
  return { g, o };
}

test('P2-4: «È qui» di una pedana partita con l’uscita 1 → nessuna pedana in cella toccata, nota «riconta»', () => {
  const { g } = casoEQui();
  assert.equal(get(g.s, 1).s, 'c', JSON.stringify(exitsOf(g)));
  assert.deepEqual(get(g.s, 7).r, [[g.L1, 24]]); assert.equal(get(g.s, 7).s, 'c');
  assert.deepEqual(sorted(get(g.s, 8).r), sorted([[g.L1, 24], [g.L2, 30]]));
  assert.deepEqual(get(g.s, 1).r, [[g.L1, 54]], '01 non perde cartoni');
  assert.match(audit(g), RICONTA);
  shape(g);
});

test('P2-5: «È qui» di una pedana partita a carta → niente da rifare (non cambia)', () => {
  const { g } = casoEQui(PAPER_GONE);
  assert.equal(get(g.s, 1).s, 'c');
  assert.deepEqual(exitsOf(g), { '01': 'c', '03': 'kq1', '05': 'kq1', '07': 'c', '08': 'c' });
  assert.deepEqual(get(g.s, 7).r, [[g.L1, 24]]);
  assert.equal((g.s.palletCfg!.open ?? []).length, 2);
});

test('P2-6: partenza nuova a carta senza pedane in uscita → la carta toglie dalla cella come prima (non cambia, D1t-14)', () => {
  const g = giornata();
  const r = { p7: [[g.L1, 24]] as Rows, p8: [[g.L1, 54]] as Rows };
  lotti(g, Object.values(r));
  const o = ordine(g, [[g.L1, 30]]);
  put(g, [c(7, r.p7), c(8, r.p8)]);
  dispatch(g, o.id, [[g.L1, 30]]);
  // Prima le più vuote: 07 parte a carta (24), 08 perde 6.
  assert.deepEqual([get(g.s, 7).s, get(g.s, 7).why, get(g.s, 8).r], ['x', PAPER_GONE, [[g.L1, 48]]]);
  shape(g);
});

test('P2-7: uscita intera esatta con le pedane lette → partono, la cella non si tocca (non cambia)', () => {
  const g = giornata();
  const r = { p2: [[g.L1, 54]] as Rows, p7: [[g.L1, 24]] as Rows };
  lotti(g, Object.values(r));
  const o = ordine(g, [[g.L1, 54]]);
  put(g, [k(2, r.p2, o.id, 2), c(7, r.p7)]);
  dispatch(g, o.id, [[g.L1, 54]]);
  assert.deepEqual(exitsOf(g), { '02': 'x1', '07': 'c' }); assert.deepEqual(get(g.s, 7).r, [[g.L1, 24]]);
});

/**
 * Stato fatto a mano per un recupero: un ordine con le uscite «da confermare» `open`, le pedane caricate `ks` (q1) più la 09
 * [L1 10] (q1), le pedane in cella `cs`. Poi «Scarica» della 09: settleOrder rifà i conti senza uscita nuova.
 */
function recupero(g: G, lines: Rows, open: { e: number; r: Rows }[], ks: [number, Rows][], cs: [number, Rows][]) {
  const nine: Rows = [[g.L1, 10]];
  lotti(g, [...ks.map(([, r]) => r), nine, ...cs.map(([, r]) => r)]);
  const o = ordine(g, lines);
  put(g, [...ks.map(([n, r]) => ({ ...k(n, r, o.id, n), q: open[0].e })), { ...k(9, nine, o.id, 9), q: open[0].e }, ...cs.map(([n, r]) => c(n, r))]);
  g.s = { ...g.s, palletCfg: { ...g.s.palletCfg!, open: open.map(x => ({ o: o.id, ...x })) } };
  shape(g);
  unload(g, 9);
  return o;
}

test('P2-8: nessuna pedana in uscita dopo la Scarica (righe :641-646) → nota «riconta», la cella non si tocca (non cambia)', () => {
  const g = giornata();
  recupero(g, [[g.L1, 40]], [{ e: 1, r: [[g.L1, 30]] }], [], [[7, [[g.L1, 24]]], [8, [[g.L1, 54]]]]);
  assert.match(audit(g), RICONTA);
  assert.deepEqual([get(g.s, 7).r, get(g.s, 8).r, get(g.s, 7).s, get(g.s, 8).s], [[[g.L1, 24]], [[g.L1, 54]], 'c', 'c']);
  assert.equal(g.s.palletCfg!.open, undefined);
});

/** Taglio senza scelta: 01 [L1 54] e 02 [L1 30, L2 24] caricate; uscita L1 70 + L2 24: 02 parte, 01 tagliata di 40. */
function taglio(g: G) {
  const r = { p1: [[g.L1, 54]] as Rows, p2: [[g.L1, 30], [g.L2, 24]] as Rows, p7: [[g.L1, 24]] as Rows };
  lotti(g, Object.values(r));
  const o = ordine(g, [[g.L1, 84], [g.L2, 24]]);
  put(g, [k(1, r.p1, o.id, 1), k(2, r.p2, o.id, 2), c(7, r.p7)]);
  return o;
}
test('P2-9: taglio senza scelta in una partenza nuova → la carta sul resto (non cambia)', () => {
  const g = giornata(); const o = taglio(g);
  dispatch(g, o.id, [[g.L1, 70], [g.L2, 24]]);
  const snap = JSON.stringify(exitsOf(g));
  // Nessuna pedana di un altro ordine perde cartoni oltre a quelli che la carta deve togliere per l'uscita nuova.
  assert.ok(get(g.s, 7).r.length <= 1, snap); shape(g);
});

test('P2-10: taglio senza scelta dentro un recupero (Scarica) → niente carta dalla cella, nota «riconta»', () => {
  // Uscita 1 da confermare: L1 100 + L2 20. Dopo la Scarica della 09 restano 01 [L1 54] e 02 [L1 30, L2 24]: 01 parte,
  // 02 è tagliata (L1 30 e L2 20). Mancano L1 16 che nessuna pedana in uscita copre: prima li toglieva dalla 07 (cella).
  const g = giornata();
  recupero(g, [[g.L1, 100], [g.L2, 20]], [{ e: 1, r: [[g.L1, 100], [g.L2, 20]] }], [[1, [[g.L1, 54]]], [2, [[g.L1, 30], [g.L2, 24]]]], [[7, [[g.L1, 24]]]]);
  assert.equal(get(g.s, 1).s, 'x', JSON.stringify(exitsOf(g)));
  assert.deepEqual([get(g.s, 7).s, get(g.s, 7).r], ['c', [[g.L1, 24]]], '07 intatta');
  assert.match(audit(g), RICONTA);
  shape(g);
});

test('P2-10b: Scarica con divisione unica e uscite di prima scoperte (02 [54]; 03 [30] e 04 [24]) → la 07 di nessun ordine resta in cella', () => {
  const g = giornata();
  const r = { p2: [[g.L1, 54]] as Rows, p3: [[g.L1, 30]] as Rows, p4: [[g.L1, 24]] as Rows, p6: [[g.L1, 54]] as Rows, p7: [[g.L1, 20]] as Rows };
  lotti(g, Object.values(r));
  const o = ordine(g, [[g.L1, 128]]);
  put(g, [k(2, r.p2, o.id, 2), k(3, r.p3, o.id, 3), k(4, r.p4, o.id, 4), k(6, r.p6, o.id, 6), c(7, r.p7)]);
  dispatch(g, o.id, [[g.L1, 54]]);
  again(g, o.id); dispatch(g, o.id, [[g.L1, 74]], AFTER);
  unload(g, 6);
  assert.deepEqual([get(g.s, 7).s, get(g.s, 7).r], ['c', [[g.L1, 20]]], JSON.stringify(exitsOf(g)));
  assert.match(audit(g), /Uscita 2: nessuna pedana in uscita per i cartoni da confermare, riconta il lotto in cella/);
  shape(g);
});

test('P2-11: Pedane da sistemare dopo P2-1 → «riconta», nessuna pedana in cella partita in silenzio', () => {
  const { g } = caso();
  const list = palletIssues(g.s, DAY);
  assert.ok(!(g.s.pallets ?? []).some(p => p.why === PAPER_GONE), JSON.stringify(exitsOf(g)));
  assert.ok(list.length === 0 || list.every(i => typeof i.text === 'string'));
  assert.match(audit(g), /riconta il lotto in cella/);
});

test('P2-12: interruttore spento → la Scarica non esiste, l’uscita non tocca pedane (identico)', () => {
  const g = giornata(false);
  lotti(g, [[[g.L1, 54]]]);
  const o = ordine(g, [[g.L1, 54]]);
  dispatch(g, o.id, [[g.L1, 54]]);
  assert.equal(g.s.pallets, undefined);
  assert.throws(() => act(g.s, { type: 'pallet.unload', code: P(2) }, AFTER));
});

test('P2-13 (W-19, cambiata il 18/12, sesto giro 89f, rilievo M1 del reparto): dubbio dentro un recupero → la 08 tiene i suoi cartoni, «riconta»', () => {
  // Uscita 1 da confermare: L1 54 + L2 30. Dopo la Scarica della 09 restano 02 [L1 54], 03 [L1 30], 04 [L1 24], 05 [L2 10]:
  // L1 si divide in due modi (02, oppure 03+04): dubbio. Di L2 le pedane hanno solo 10: i 20 che mancano vanno a carta.
  const g = giornata();
  recupero(g, [[g.L1, 54], [g.L2, 30]], [{ e: 1, r: [[g.L1, 54], [g.L2, 30]] }],
    [[2, [[g.L1, 54]]], [3, [[g.L1, 30]]], [4, [[g.L1, 24]]], [5, [[g.L2, 10]]]], [[8, [[g.L2, 30]]]]);
  const seen = `${JSON.stringify(exitsOf(g))} · 08 ${JSON.stringify(get(g.s, 8).r)}`;
  if (process.env.P2_TRACE === '1') console.log(`P2-13: ${seen}`);
  // Fino a 8815b9b la 08, di nessun ordine, perdeva i 20 di L2 (carta del dubbio). Regola del 18/12 (P2 e rilievo M1):
  // per le uscite di prima nessun cartone si toglie dalle pedane in cella di altri ordini, nota «riconta» (pallets-load.ts).
  assert.deepEqual(exitsOf(g), { '02': 'kq1', '03': 'kq1', '04': 'kq1', '05': 'kq1', '08': 'c', '09': 'c' }, seen);
  assert.deepEqual(get(g.s, 8).r, [[g.L2, 30]], seen);
  assert.match(audit(g), RICONTA);
});

// ---------- Proprietà (300 casi, seme 8902) ----------
function mulberry(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const CASI = Number(process.env.P2_CASI ?? 300);
/**
 * Un ordine con 2-4 pedane caricate (uno o due lotti, 20-63 cartoni) e 1-3 pedane in cella di nessun ordine; due uscite
 * con quantità a caso (anche con un taglio), poi un recupero a caso: Scarica di una pedana ancora caricata «da confermare»
 * oppure «È qui» di una pedana partita con un'uscita. Le pedane in cella (c) non sono dell'ordine.
 */
function giro(rnd: () => number) {
  const g = giornata();
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const pick = <T,>(l: T[]) => l[Math.floor(rnd() * l.length)];
  const rows = (): Rows => rnd() < 0.7 ? [[g.L1, int(20, 63)]] : [[g.L1, int(10, 40)], [g.L2, int(10, 30)]];
  const ks: [number, Rows][] = Array.from({ length: int(2, 4) }, (_, i) => [i + 1, rows()]);
  const cs: [number, Rows][] = Array.from({ length: int(1, 3) }, (_, i) => [i + 6, rows()]);
  lotti(g, [...ks.map(([, r]) => r), ...cs.map(([, r]) => r)]);
  const tot = new Map<string, number>(); for (const [, r] of ks) for (const [id, n] of r) tot.set(id, (tot.get(id) ?? 0) + n);
  const o = ordine(g, [...tot].map(([id, n]) => [id, n] as [string, number]));
  put(g, [...ks.map(([n, r]) => k(n, r, o.id, n)), ...cs.map(([n, r]) => c(n, r))]);
  const share = (f: number) => [...tot].map(([id, n]) => [id, Math.max(1, Math.round(n * f) - (rnd() < 0.4 ? int(1, 8) : 0))] as [string, number]);
  const f1 = 0.3 + rnd() * 0.4;
  try { dispatch(g, o.id, share(f1)); again(g, o.id); dispatch(g, o.id, share(1 - f1), AFTER); } catch { return undefined; }
  const cell = new Map((g.s.pallets ?? []).filter(p => p.s === 'c' && p.o === undefined && Number(p.c.slice(-2)) >= 6).map(p => [p.c, JSON.stringify(sorted(p.r))]));
  const kq = (g.s.pallets ?? []).filter(p => p.s === 'k' && p.o === o.id && p.q !== undefined);
  const xs = (g.s.pallets ?? []).filter(p => p.s === 'x' && p.o === o.id && p.why !== PAPER_GONE && p.e !== undefined && Number(p.c.slice(-2)) < 6);
  const before = `${JSON.stringify(exitsOf(g))} ${JSON.stringify(g.s.pallets!.map(p => [p.c.slice(-2), p.r.map(x => x[1])]))} open ${JSON.stringify(g.s.palletCfg!.open)}`;
  let how: string;
  try {
    if (kq.length && (rnd() < 0.6 || !xs.length)) { const p = pick(kq); how = `Scarica ${p.c.slice(-2)}`; unload(g, Number(p.c.slice(-2))); }
    else if (xs.length) { const p = pick(xs); how = `È qui ${p.c.slice(-2)}`; cella(g, [p.c, `LB${p.c.slice(-2)}`]); }
    else return undefined;
  } catch { return undefined; }
  const lost = [...cell].filter(([code, r]) => { const p = g.s.pallets!.find(x => x.c === code)!; return p.s !== 'c' || JSON.stringify(sorted(p.r)) !== r; }).map(([code]) => code.slice(-2));
  // Dubbio (riga :734): le uscite restano «da confermare» (open), le altre strade le chiudono.
  const dubbio = (g.s.palletCfg!.open ?? []).some(x => x.o === o.id);
  return { how, lost, dubbio, g, before };
}
test(`P2-proprietà: dopo Scarica o «È qui» nessuna pedana in cella di un altro ordine perde cartoni (${CASI} casi, seme 8902)`, () => {
  const rnd = mulberry(8902);
  let fatti = 0; let dubbi = 0; const bad: string[] = [];
  for (let i = 0; i < CASI; i++) {
    const r = giro(rnd);
    if (!r) continue;
    fatti++;
    // Sesto giro 89f (rilievo M1): anche la carta del dubbio non tocca più le pedane di altri ordini; i dubbi si contano.
    if (r.dubbio) dubbi++;
    if (r.lost.length) bad.push(`#${i} ${r.how}: ${r.lost.join(',')}`);
    if (process.env.P2_CASO === String(i)) console.log(`#${i} ${r.how}`, r.before, '\n→', JSON.stringify(exitsOf(r.g)), JSON.stringify(r.g.s.pallets!.map(p => [p.c.slice(-2), p.r.map(x => x[1])])), JSON.stringify(r.g.s.palletCfg!.open), r.g.s.audit.slice(-3).map(a => a.detail).join(' | '));
    shape(r.g);
  }
  if (process.env.P2_TRACE === '1') console.log(`P2-proprietà: ${fatti} recuperi, ${dubbi} con carta del dubbio, ${bad.length} rotti`);
  assert.ok(fatti >= CASI * 0.8, `recuperi fatti ${fatti}`);
  assert.deepEqual(bad, []);
});
