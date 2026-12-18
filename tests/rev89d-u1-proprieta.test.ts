/**
 * Revisione 89d, gruppo u1, proprietà P1 (sicurezza prima di tutto) con verità fisica separata dal gestionale.
 * Il magazzino vero sceglie con il suo seme quali pedane salgono su ogni uscita (anche fra pedane uguali, spesso al
 * contrario del gestionale); poi «Non parte più» di un'uscita: le pedane che erano davvero su quell'uscita tornano in
 * cella con la merce stornata. Per ognuna, finché il lotto è bloccato: il carico guidato di un altro ordine non la
 * propone, checkLoad non dà ok, il server rifiuta pallet.load e la carta non le toglie cartoni. Strade di ritorno a caso:
 * «È qui» (lettura in cella), «Annulla pronto», «Scarica», «Annulla ordine»; con FAULT (P2) si tolgono eu e q prima di
 * «Non parte più». P4: allo sblocco la rete sparisce.
 * Semi: SEME=a,b,… oppure SEMI=n (da 89001); SEQ = sequenze per seme (almeno 300). Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeOrder, applyAction, initialState, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { checkLoad, guide } from '../lib/pallets-load.ts';
import { checkPalletShape, type CellPallet, type PalletRead } from '../lib/pallets.ts';

const NOW = '2026-12-15T09:00:00.000Z';
const DAY = '2026-12-15';
let forceFault = process.env.FAULT === '1';
const SEQ = Math.max(300, Number(process.env.SEQ ?? 300));
const SEEDS = process.env.SEME ? process.env.SEME.split(',').map(Number) : Array.from({ length: Math.max(20, Number(process.env.SEMI ?? 20)) }, (_, i) => 89001 + i);
const P = (n: number) => `P26121500${String(n).padStart(2, '0')}`;
function mulberry(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

let seq = 0;
let clock = Date.parse(NOW);
const tick = () => new Date((clock += 60_000)).toISOString();
const act = (s: State, action: unknown): State => applyAction(s, action as never, { now: tick(), id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const tryAct = (s: State, action: unknown): State | undefined => { try { return act(s, action); } catch { return undefined; } };

type Stat = { noOrder: number; runs: number; notLeft: number; w: number; candidates: number; truthBack: number; read: number };

function sequence(rnd: () => number, k: number, stat: Stat) {
  seq = 0; clock = Date.parse(NOW);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
  const c = s.customers![0] as { id: string; addresses: { id: string }[] };
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } });
  // Pedane dell'ordine (caricate) e in cella: spesso uguali, così le scelte per codice ci sono.
  const sizes = [54, 54, 54, 30, 24, 30];
  const nk = 2 + Math.floor(rnd() * 4), nc = Math.floor(rnd() * 3);
  const kp = Array.from({ length: nk }, () => pick(sizes)), cp = Array.from({ length: nc }, () => pick(sizes));
  const sum = [...kp, ...cp].reduce((t, x) => t + x, 0);
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: sum } });
  const L = s.lots.at(-1)!.id;
  s = act(s, { type: 'pallet.config', on: true });
  const order = (qty: number) => { s = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: [{ lotId: L, quantity: qty }] } }); return s.orders.at(-1)!.id; };
  const o = order(kp.reduce((t, x) => t + x, 0));
  s = act(s, { type: 'order.prepare', orderId: o });
  s = { ...s, palletCfg: { ...s.palletCfg!, blank: 20 }, pallets: [
    { c: P(91), s: 'b', r: [] },
    ...kp.map((r, i) => ({ c: P(i + 1), s: 'k', r: [[L, r]], o, d: DAY, l: `LA${String(i + 1).padStart(2, '0')}` })),
    ...cp.map((r, i) => ({ c: P(i + 30), s: 'c', r: [[L, r]], d: DAY, l: `LC${String(i + 1).padStart(2, '0')}` })),
  ] as CellPallet[] };
  // Verità: su quale uscita è salita ogni pedana caricata (il magazzino vero sceglie da solo).
  const truth = new Map<string, number>();
  let left = kp.map((_, i) => P(i + 1));
  const nExits = 1 + Math.floor(rnd() * 3);
  let e = 0;
  for (let j = 0; j < nExits && left.length; j++) {
    const go = left.filter(() => rnd() < 0.5); if (!go.length) go.push(pick(left));
    const q = go.reduce((t, code) => t + kp[Number(code.slice(-2)) - 1], 0);
    if (j > 0) { const t = tryAct(s, { type: 'order.prepare', orderId: o }); if (!t) break; s = t; }
    const t = tryAct(s, { type: 'order.dispatch', orderId: o, documentRef: `DDT PROVA ${k}-${j}`, quantities: [{ lotId: L, quantity: q }], load: { pallets: go.length, epalOut: 0, vehicleId: s.vehicles![0].id }, note: 'PROVA' });
    if (!t) break;
    s = t; e = j + 1;
    for (const code of go) truth.set(code, e);
    left = left.filter(x => !go.includes(x));
    // A volte il magazziniere legge in cella («È qui») una pedana rimasta davvero in cella.
    // Da lì non sale più su un camion: per la verità è in cella.
    if (rnd() < 0.3 && left.length) { const code = pick(left); s = cella(s, code); left = left.filter(x => x !== code); }
  }
  if (!e) return;
  // Le pedane rimaste davvero in baia: l'ufficio le scarica o annulla il pronto; poi Annulla ordine se serve.
  const way = rnd();
  if (way < 0.35) for (const code of left) { const t = tryAct(s, { type: 'pallet.unload', code }); if (t) s = t; }
  else if (way < 0.7) { const t = tryAct(s, { type: 'order.prepare', orderId: o }); if (t) s = t; const u = tryAct(s, { type: 'order.unprepare', orderId: o, reason: 'PROVA' }); if (u) s = u; }
  const ord = s.orders.find(x => x.id === o)!;
  if (activeOrder(ord)) { const t = tryAct(s, { type: 'order.cancel', orderId: o, reason: 'PROVA' }); if (!t) return; s = t; }
  // P2: guasto finto, si tolgono i segni eu e q prima di «Non parte più».
  if (forceFault || rnd() < 0.2) s = { ...s, pallets: s.pallets!.map(p => { const { eu: _e, q: _q, ...r } = p; return r as CellPallet; }) };
  const n = 1 + Math.floor(rnd() * e);
  const t = tryAct(s, { type: 'order.notLeft', orderId: o, n, mode: 'never', reason: 'Cliente chiuso PROVA' });
  if (!t) return;
  s = t; stat.notLeft++;
  if (s.palletCfg?.sv?.some(x => x.w)) stat.w++;
  stat.candidates += (s.palletCfg?.sv ?? []).reduce((a, x) => a + x.c.length, 0);
  const back = [...truth].filter(([, x]) => x === n).map(([code]) => code);
  stat.truthBack += back.length;
  // Strade di ritorno: a volte «È qui» in cella.
  for (const code of back) if (rnd() < 0.5) { s = cella(s, code); stat.read++; }
  assert.equal(checkPalletShape(s), undefined, `seq ${k}: forma`);
  const blocked = () => (s.lots.find(l => l.id === L)?.blocked ?? 0) > 0;
  if (!blocked()) return;
  // P1 su ogni pedana tornata davvero in cella con la merce stornata.
  const avail = (s.pallets ?? []).filter(p => p.s === 'c' || p.s === 'n').reduce((t, p) => t + (p.r.find(([id]) => id === L)?.[1] ?? 0), 0);
  // Ordine nuovo (se la merce buona lo permette: senza merce buona nessun carico è possibile).
  const before = s;
  try { order(Math.max(1, Math.min(20, avail))); } catch { s = before; stat.noOrder++; return; }
  const o2 = s.orders.at(-1)!.id;
  const t2 = tryAct(s, { type: 'order.prepare', orderId: o2 }); if (t2) s = t2;
  const dbg0 = () => JSON.stringify({ kp, cp, sv: s.palletCfg?.sv, tw: s.palletCfg?.tw, p: s.pallets!.map(x => [x.c.slice(-2), x.s, x.r[0]?.[1], x.e, x.st, x.o ? 'o' : '']) });
  for (const code of back) {
    const p = s.pallets!.find(x => x.c === code)!;
    const ctx = `seq ${k}, uscita ${n}, ${code} (${p.s}), verità ${JSON.stringify([...truth])}`;
    assert.ok(!guide(s, o2, DAY).rows.some(r => r.pallet === code), `${ctx}: proposta dal guidato ${process.env.DBG ? dbg0() : ''}`);
    assert.notEqual(checkLoad(s, o2, code, DAY).esito, 'ok', `${ctx}: checkLoad ok ${process.env.DBG ? dbg0() : ''}`);
    assert.ok(!tryAct(s, { type: 'pallet.load', o: o2, code }), `${ctx}: il server accetta il carico`);
    if (p.s === 'c' || p.s === 'n') assert.equal(nextStep(s, [{ at: tick(), code, esito: 'ok' } as PalletRead], { now: tick() }).bip, 3, `${ctx}: letta in cella senza FERMO`);
  }
  // La carta non toglie cartoni alle pedane tornate.
  const rowsBefore = new Map(back.map(code => { const p = s.pallets!.find(x => x.c === code)!; return [code, JSON.stringify([p.s, p.r])]; }));
  const dbg = () => JSON.stringify({ truth: [...truth], n, sv: s.palletCfg?.sv, tw: s.palletCfg?.tw, p: s.pallets!.map(x => [x.c.slice(-2), x.s, x.r[0]?.[1], x.e, x.st, x.o ? 'o' : '']) });
  const q2 = s.orders.find(x => x.id === o2)!.lines[0]?.quantity ?? 0;
  if (q2 > 0) {
    const t3 = tryAct(s, { type: 'order.dispatch', orderId: o2, documentRef: `DDT PROVA ${k}-c`, quantities: [{ lotId: L, quantity: q2 }], load: { pallets: 1, epalOut: 0, vehicleId: s.vehicles![0].id }, note: 'PROVA' });
    if (t3) { s = t3; for (const code of back) { const p = s.pallets!.find(x => x.c === code)!; assert.ok(JSON.stringify([p.s, p.r]) === rowsBefore.get(code), `seq ${k}: la carta ha preso ${code} ${dbg()}`); } }
  }
  // P4: allo sblocco la rete sparisce.
  const t4 = tryAct(s, { type: 'lot.block', lotId: L, blocked: 0 });
  if (t4) { s = t4; assert.equal(s.palletCfg?.sv, undefined, `seq ${k}: rete rimasta dopo lo sblocco`); }
  stat.runs++;
}
/** «È qui»: lettura della pedana in cella e del posto. */
function cella(s: State, code: string): State {
  let reads: PalletRead[] = [];
  for (const c of [code, 'LB09']) {
    const at = tick();
    const st = nextStep(s, [...reads, { at, code: c, esito: 'ok' } as PalletRead], { now: at });
    reads = st.reads;
    const next = st.action ? tryAct(s, st.action) : st.read ? tryAct(s, { type: 'pallet.read', read: st.read }) : undefined;
    if (next) s = next;
  }
  return s;
}

for (const seed of SEEDS) {
  test(`P1 sicurezza con verità fisica: seme ${seed}, ${SEQ} sequenze`, () => {
    const rnd = mulberry(seed);
    const stat: Stat = { noOrder: 0, runs: 0, notLeft: 0, w: 0, candidates: 0, truthBack: 0, read: 0 };
    for (let k = 0; k < SEQ; k++) sequence(rnd, k, stat);
    assert.ok(stat.notLeft > SEQ / 3, `troppo pochi «Non parte più» (${stat.notLeft})`);
    assert.ok(stat.truthBack > 0 && stat.read > 0);
    if (process.env.RETE_CONTI === '1') console.log(`seme ${seed}: ${JSON.stringify(stat)}`);
  });
}
// Collaudo del merge 89d: con il guasto finto sempre acceso, i semi 89031 (sequenza 248) e 89033 (sequenza 165) mostravano
// la pedana uguale rimasta in cella che era partita con un'altra uscita. Prova fissa, rossa prima della correzione.
for (const seed of [89031, 89033]) {
  test(`P2 guasto finto sempre acceso: seme ${seed}, 300 sequenze`, () => {
    const before = forceFault; forceFault = true;
    try {
      const rnd = mulberry(seed);
      const stat: Stat = { noOrder: 0, runs: 0, notLeft: 0, w: 0, candidates: 0, truthBack: 0, read: 0 };
      for (let k = 0; k < 300; k++) sequence(rnd, k, stat);
      assert.ok(stat.notLeft > 100 && stat.truthBack > 0);
    } finally { forceFault = before; }
  });
}
