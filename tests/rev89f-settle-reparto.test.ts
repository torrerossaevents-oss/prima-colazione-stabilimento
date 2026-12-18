// Prove a mano del PC reparto (dati finti, nessuna rete) sulla testa 15246ce.
// Verità fisica scritta a mano in ogni caso: STORNATA = la pedana ha davvero merce tornata dal camion; PULITA = no.
// Casi N1a, N1b, N2 del ricontrollo del 18/12 sera (bozza reparto/prove-N-15246ce.mts), con gli stessi aiuti di
// tests/rev89f-uscita-reparto.test.ts. Tabella dei casi: docs/revisione-89f/tabella-uscita.md (righe N1, M-w, X5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { checkPalletShape, type CellPallet, type PalletRead } from '../lib/pallets.ts';
const T0 = '2026-12-15T07:00:00.000Z';
const AT = (h: number, m = 0) => `2026-12-15T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
const DAY = '2026-12-15';
let seq = 0;
const act = (s: State, action: unknown, at = T0): State => applyAction(s, action as never, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const P = (n: number) => `P26121500${String(n).padStart(2, '0')}`;
type Rows = [string, number][];
type G = { s: State; L1: string; L2: string; cu: { id: string; addresses: { id: string }[] }[] };
function giornata(q1 = 300, q2 = 100): G {
  seq = 0;
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
  s = act(s, { type: 'customer.add', customer: { code: 'R2', name: 'Verdi PROVA', addresses: [{ address: 'Via PROVA 2, Verona' }] } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: q1 } });
  const L1 = s.lots.at(-1)!.id;
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: q2 } });
  const L2 = s.lots.at(-1)!.id;
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 33, atpClass: 'FRC', atpExpiry: '2099-12' } });
  s = act(s, { type: 'pallet.config', on: true }); s = { ...s, palletCfg: { ...s.palletCfg!, blank: 20 }, pallets: [{ c: P(99), s: 'b', r: [] }] as CellPallet[] };
  return { s, L1, L2, cu: s.customers! as G['cu'] };
}
function ordine(g: G, lines: Rows, cust = 0, at = T0) {
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cu[cust].id, delivery: 'noi', deliveryAddressId: g.cu[cust].addresses[0].id, lines: lines.map(([lotId, quantity]) => ({ lotId, quantity })) } }, at);
  return g.s.orders.at(-1)!;
}
const prepara = (g: G, o: string, at = T0) => { if (g.s.orders.find(x => x.id === o)!.status !== 'prepared') g.s = act(g.s, { type: 'order.prepare', orderId: o }, at); };
const k = (n: number, r: Rows, o: string) => ({ c: P(n), s: 'k', r, o, d: DAY, t: T0, l: `LA${String(n).padStart(2, '0')}` }) as CellPallet;
const c = (n: number, r: Rows) => ({ c: P(n), s: 'c', r, l: `LA${String(n).padStart(2, '0')}`, d: DAY }) as CellPallet;
const put = (g: G, list: CellPallet[]) => { g.s = { ...g.s, pallets: [...g.s.pallets!, ...list] }; };
const parte = (g: G, o: string, q: Rows, at: string) => {
  prepara(g, o, at);
  g.s = act(g.s, { type: 'order.dispatch', orderId: o, documentRef: `DDT PROVA ${seq}`, quantities: q.map(([lotId, quantity]) => ({ lotId, quantity })), load: { pallets: 1, epalOut: 0, vehicleId: g.s.vehicles![0].id }, note: 'PROVA' }, at);
};
const nonParte = (g: G, o: string, n: number, at = AT(19)) => { g.s = act(g.s, { type: 'order.notLeft', orderId: o, n, mode: 'never', reason: 'Cliente chiuso PROVA' }, at); };
const get = (g: G, n: number) => g.s.pallets!.find(p => p.c === P(n))!;
function leggi(g: G, codes: string[], at: string) {
  let reads: PalletRead[] = [];
  for (const code of codes) {
    const st = nextStep(g.s, [...reads, { at, code, esito: 'ok' } as PalletRead], { now: at });
    reads = st.reads;
    if (st.action) g.s = act(g.s, st.action, at); else if (st.read) g.s = act(g.s, { type: 'pallet.read', read: st.read }, at);
  }
}
const sh = (g: G, n: number) => { const p = g.s.pallets!.find(x => x.c === P(n)) as (CellPallet & { o?: string; e?: unknown; q?: unknown }) | undefined; return p ? JSON.stringify([p.s, p.o ? p.o.slice(-2) : '', p.e ?? '', p.q ?? '', p.r.map(r => r[1]).join('+')]) : '-'; };
const tryDisp = (g: G, o: string, q: Rows, at: string) => { const before = JSON.stringify(g.s); try { parte(g, o, q, at); return 'ACCETTA'; } catch (e) { return 'rifiuta: ' + (e as Error).message.slice(0, 700) + (JSON.stringify(g.s) === before ? ' [stato identico]' : ' [STATO CAMBIATO]'); } };
// Adattata al formato delle prove del progetto (node --test): casi identici, l'esito «sbagliato» diventa un assert.
function prova(nome: string, f: () => void) { test(`reparto ${nome}`, f); }
/** o2 con l'uscita 1 «da confermare» (02, 03, 04 in q); la 01 di o tornata «È qui» e caricata per o2; NP1 di o. */
function n1Base(g: G, pronto = true) {
  const o = ordine(g, [[g.L1, 54]]); put(g, [k(1, [[g.L1, 54]], o.id)]); parte(g, o.id, [[g.L1, 54]], AT(8));
  const o2 = ordine(g, [[g.L1, 162]], 1, AT(9)); put(g, [k(2, [[g.L1, 30]], o2.id), k(3, [[g.L1, 24]], o2.id), k(4, [[g.L1, 54]], o2.id)]);
  g.s = act(g.s, { type: 'order.prepare', orderId: o2.id }, AT(9));
  g.s = act(g.s, { type: 'order.dispatch', orderId: o2.id, documentRef: 'DDT PROVA N1', quantities: [{ lotId: g.L1, quantity: 54 }], load: { pallets: 1, epalOut: 0, vehicleId: g.s.vehicles![0].id }, note: 'PROVA' }, AT(10));
  if (pronto) {
    leggi(g, [P(1), 'LC01'], AT(17)); prepara(g, o2.id, AT(17, 10));
    g.s = act(g.s, { type: 'pallet.load', o: o2.id, code: P(1) }, AT(17, 20));
  }
  return { o: o.id, o2: o2.id };
}
// N1a / N1b — GIUSTO: la 01 NON diventa x, e l'uscita 2 di o2 è RIFIUTATA con FERMO sulla 01 (stato identico).
function n1(variante: 'a' | 'b') {
  const g = giornata(400, 30);
  const { o, o2 } = n1Base(g);
  assert.equal(get(g, 2).q, 1, 'premessa: 02 «da confermare» con l’uscita 1');
  nonParte(g, o, 1);
  if (variante === 'a') leggi(g, [P(2), 'LC02'], AT(19, 30)); else g.s = act(g.s, { type: 'pallet.unload', code: P(2) }, AT(19, 30));
  const p01 = sh(g, 1);
  const disp = tryDisp(g, o2, [[g.L1, 54]], AT(20, 30));
  console.log(`\n== N1${variante}: 01 dopo ${variante === 'a' ? '«È qui» 02' : 'Scarica 02'} = ${p01} ; 04 = ${sh(g, 4)} ; uscita 2 di o2: ${disp}`);
  assert.notEqual(JSON.parse(p01)[0], 'x', 'la 01 (caricata dopo l’uscita 1) non diventa partita');
  assert.match(disp, /^rifiuta: FERMO: …?0001/);
  assert.match(disp, /\[stato identico\]$/);
  assert.equal(checkPalletShape(g.s), undefined);
}
prova('N1a', () => n1('a'));
prova('N1b', () => n1('b'));
// N2: o parte a carta con c(6, L1 54); o2 come in N1 (uscita 1 da 54, 02/03/04 in q); NP1 di o → rete con w; prepara o2;
// k(5, L1 54) di o2 caricata DOPO la partenza di o. GIUSTO: il messaggio manda all'ufficio, non a Scarica; nessuna
// uscita a carta con la 05 (o le altre) in cella.
prova('N2', () => {
  const g = giornata(400, 30);
  const o = ordine(g, [[g.L1, 54]]); put(g, [c(6, [[g.L1, 54]])]); parte(g, o.id, [[g.L1, 54]], AT(8));
  assert.equal(get(g, 6).s, 'x', 'premessa: la 06 è partita a carta');
  const { o2 } = n1Base(g, false);
  nonParte(g, o.id, 1, AT(12));
  assert.ok(g.s.palletCfg!.sv!.some(x => x.w === true), 'premessa: rete su tutte le pedane del lotto');
  prepara(g, o2, AT(12, 10));
  put(g, [{ ...k(5, [[g.L1, 54]], o2), t: AT(12, 20) }]);
  const disp = tryDisp(g, o2, [[g.L1, 54]], AT(13));
  console.log(`\n== N2: uscita 2 di o2: ${disp}`);
  assert.match(disp, /^rifiuta: FERMO/);
  assert.match(disp, /Chiama l’ufficio: deve togliere il blocco del lotto/);
  assert.doesNotMatch(disp, /Scarica/);
  assert.match(disp, /\[stato identico\]$/);
  // N2b: nessuno Scarica fa partire a carta il lotto con la rete attiva (la 05 e le altre in cella). Le 02-04, caricate alle 7
  // prima della partenza di o (8) e mai toccate dopo, sono pulite (correzione 4, X5): si scaricano prima, poi la 05.
  for (const n of [2, 3, 4, 5]) {
    try { g.s = act(g.s, { type: 'pallet.unload', code: P(n) }, AT(13, 10)); } catch { /* già non in uscita */ }
    const d = tryDisp(g, o2, [[g.L1, 54]], AT(13, 20));
    console.log(`   dopo Scarica ${n}: ${d}`);
    assert.match(d, /^rifiuta: FERMO/, `Scarica ${n}: nessuna uscita a carta`);
    assert.match(d, /\[stato identico\]$/);
  }
  assert.equal(get(g, 5).s, 'c');
});

// Correzione 5 89f (ricontrollo 4 del reparto, ricontrollo-4/mw.mts e r/tests/zz-r3.mts). Tabella: righe 28-33.
/** o parte a carta con c(6, L1 54); o2 con l'uscita 1 da 54 «da confermare» (02, 03, 04 in q, 108 cartoni); NP1 di o → w. */
function mBase(g: G) {
  const o = ordine(g, [[g.L1, 54]]); put(g, [c(6, [[g.L1, 54]])]); parte(g, o.id, [[g.L1, 54]], AT(8));
  const { o2 } = n1Base(g, false);
  nonParte(g, o.id, 1, AT(12)); prepara(g, o2, AT(12, 10));
  assert.ok(g.s.palletCfg!.sv!.some(x => x.w === true), 'premessa: rete su tutte le pedane del lotto');
  assert.deepEqual([2, 3, 4].map(n => get(g, n).q), [1, 1, 1], 'premessa: 02, 03, 04 «da confermare» con l’uscita 1');
  return { o: o.id, o2 };
}
// M1 / M1b (W-47) — GIUSTO: dei 108 cartoni sulle pedane pulite 54 sono già dell'uscita 1 «da confermare»: l'uscita 2 con
// più di 54 partirebbe con cartoni senza pedana mentre il lotto è bloccato e la rete w è attiva. Rifiutata, passo dopo l'ufficio.
for (const [nome, n] of [['M1', 108], ['M1b', 60]] as const) prova(`${nome} (W-47)`, () => {
  const g = giornata(400, 30); const { o2 } = mBase(g);
  const disp = tryDisp(g, o2, [[g.L1, n]], AT(13));
  console.log(`\n== ${nome}: uscita 2 di o2 da ${n}: ${disp}`);
  assert.match(disp, /^rifiuta: FERMO/);
  assert.match(disp, /Chiama l’ufficio: deve togliere il blocco del lotto/);
  assert.match(disp, /\[stato identico\]$/);
});
// W-48 — le pedane pulite bastano per l'uscita 1 e per la 2 (54 + 54 ≤ 108): nessun FERMO falso, l'uscita parte.
prova('W-48 uscita 2 da 54 con 108 sulle pedane e 54 «da confermare»', () => {
  const g = giornata(400, 30); const { o2 } = mBase(g);
  const disp = tryDisp(g, o2, [[g.L1, 54]], AT(13));
  assert.equal(disp, 'ACCETTA');
  assert.equal(get(g, 6).s, 'c', 'la 06 (in rete) resta in cella');
  assert.equal(checkPalletShape(g.s), undefined);
});
// W-49 — l'ufficio toglie il blocco (rete finita): l'uscita 2 da 108 parte.
prova('W-49 dopo lo sblocco del lotto l’uscita 2 da 108 parte', () => {
  const g = giornata(400, 30); const { o2 } = mBase(g);
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 0 }, AT(12, 30));
  assert.equal(tryDisp(g, o2, [[g.L1, 108]], AT(13)), 'ACCETTA');
  assert.equal(checkPalletShape(g.s), undefined);
});
/** R10b: la 01 di o tornata «È qui» alle 9 e caricata per o2 alle 9.30; l'uscita 1 di o2 (54) alle 10 va «da confermare». */
function r10bBase(g: G) {
  const o = ordine(g, [[g.L1, 54]]); put(g, [k(1, [[g.L1, 54]], o.id)]); parte(g, o.id, [[g.L1, 54]], AT(8));
  leggi(g, [P(1), 'LC01'], AT(9));
  const o2 = ordine(g, [[g.L1, 162]], 1, AT(9)); put(g, [k(2, [[g.L1, 30]], o2.id), k(3, [[g.L1, 24]], o2.id), k(4, [[g.L1, 54]], o2.id)]);
  prepara(g, o2.id, AT(9)); g.s = act(g.s, { type: 'pallet.load', o: o2.id, code: P(1) }, AT(9, 30));
  g.s = act(g.s, { type: 'order.dispatch', orderId: o2.id, documentRef: 'DDT PROVA R10', quantities: [{ lotId: g.L1, quantity: 54 }], load: { pallets: 1, epalOut: 0, vehicleId: g.s.vehicles![0].id }, note: 'PROVA' }, AT(10));
  return { o: o.id, o2: o2.id };
}
// R10b (W-50) — GIUSTO (tabella, porta «È qui / Scarica / Non parte più»): la 01 è in rete di o, resta fuori dalla divisione
// anche se ha q; parte la 04 (uguale). L'uscita dopo di o2 resta ferma sulla 01.
prova('R10b (W-50)', () => {
  const g = giornata(400, 30); const { o, o2 } = r10bBase(g);
  nonParte(g, o, 1);
  assert.ok(g.s.palletCfg!.sv!.some(x => x.c.includes(P(1))), 'premessa: la 01 è nella rete');
  leggi(g, [P(2), 'LC02'], AT(19, 30));
  console.log(`\n== R10b: 01=${sh(g, 1)} 03=${sh(g, 3)} 04=${sh(g, 4)}`);
  assert.equal(get(g, 1).s, 'k', 'la 01 in rete non parte');
  assert.equal(get(g, 4).s, 'x'); assert.equal(get(g, 4).e, 1);
  assert.equal(get(g, 1).q, undefined, 'l’uscita 1 è chiusa: il q della 01 non vale più');
  prepara(g, o2, AT(20));
  const disp = tryDisp(g, o2, [[g.L1, 54]], AT(20, 30));
  assert.match(disp, /^rifiuta: FERMO: …?0001/);
  assert.match(disp, /\[stato identico\]$/);
  assert.equal(checkPalletShape(g.s), undefined);
});
// W-51 (R4) — la 01 prende q dall'uscita 2 di o2 prima di NP; dopo NP1 di o e «È qui» della 02 la 01 (in rete) non parte.
prova('R4 (W-51)', () => {
  const g = giornata(400, 30); const { o, o2 } = n1Base(g);
  assert.equal(tryDisp(g, o2, [[g.L1, 54]], AT(18)), 'ACCETTA');
  nonParte(g, o, 1);
  leggi(g, [P(2), 'LC02'], AT(19, 30));
  console.log(`\n== R4: 01=${sh(g, 1)} 03=${sh(g, 3)} 04=${sh(g, 4)} ; ${JSON.stringify(g.s.audit.at(-1)).slice(0, 600)}`);
  assert.equal(get(g, 1).s, 'k', 'la 01 in rete non parte');
  assert.deepEqual([get(g, 3).s, get(g, 3).e, get(g, 4).s, get(g, 4).e], ['x', 1, 'x', 2]);
  assert.equal(checkPalletShape(g.s), undefined);
});
