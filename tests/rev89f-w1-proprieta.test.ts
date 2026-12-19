/**
 * Revisione PR #89, sesto giro, pezzo C (18/12/2026), proprietà a seme fisso 8911 (300 casi). Regola di sicurezza del
 * 18/12: «merce stornata MAI caricabile con meno di 3 bip né accettata dal server; nel dubbio FERMO».
 * Giornata inventata come lo script del reparto (revisione-89f/reparto/zz-pc-fisico.mts, verità fisica tenuta a parte):
 * un ordine con 3-8 pedane, 1-3 uscite, 0-3 pedane in cella di nessun ordine. Prima di «Non parte più» dell'uscita E le
 * pedane davvero tornate rientrano in cella in tutti i modi della tabella delle porte (architetto 89f): «È qui» (x o k con
 * q), «Scarica», «Annulla pronto» (con «Annulla ordine»), nessuna lettura (20%); con probabilità 0,3 uno Sposta di parte
 * dei cartoni da una tornata a un'altra pedana del lotto in cella, oppure un «Non è così» in più con il suo lotto.
 * Dopo lo storno, per ogni pedana in cella che contiene merce stornata (tornate e destinazioni): nextStep da sola dà
 * FERMO, nextStep nel carico guidato 3 bip, il guidato non la propone come prima, il server rifiuta pallet.load.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { checkPalletShape, type CellPallet, type PalletRead } from '../lib/pallets.ts';

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
let seq = 0;
const act = (s: State, a: unknown, at: string): State => applyAction(s, a as never, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const P = (n: number) => `P2612170${String(n).padStart(3, '0')}`;
const DAY = '2026-12-17', T0 = `${DAY}T07:00:00.000Z`;
const SIZES = [54, 54, 63, 72, 30, 24, 48];
const CASI = Number(process.env.W1_CASI ?? 300);
function read(s: State, codes: string[], at: string): State {
  let reads: PalletRead[] = [];
  for (const code of codes) { const st = nextStep(s, [...reads, { at, code, esito: 'ok' } as PalletRead], { now: at }); reads = st.reads; if (st.action) s = act(s, st.action, at); else if (st.read) s = act(s, { type: 'pallet.read', read: st.read }, at); }
  return s;
}
type Ped = { c: string; who: 'mia' | 'altra'; r: [string, number][]; t: number };

function giro(k: number) {
  const rnd = rng(8911 * 1013 + k); const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  seq = 0;
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, T0);
  for (const [code, name] of [['R1', 'Rossi PROVA'], ['R2', 'Verdi PROVA']]) s = act(s, { type: 'customer.add', customer: { code, name, addresses: [{ address: 'Via PROVA 1, Verona' }] } }, T0);
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 33, atpClass: 'FRC', atpExpiry: '2099-12' } }, T0);
  const n1 = int(3, 8), m = int(0, 3), J = int(1, 3);
  const rows = (): [string, number][] => rnd() < 0.15 ? [['L1', SIZES[int(0, 6)]], ['L2', SIZES[int(0, 6)]]] : [[rnd() < 0.7 ? 'L1' : 'L2', SIZES[int(0, 6)]]];
  const peds: Ped[] = []; let i = 100;
  for (let j = 0; j < n1; j++) peds.push({ c: P(i++), who: 'mia', r: rows(), t: rnd() < 0.2 ? 0 : int(1, J) });
  for (let j = 0; j < m; j++) peds.push({ c: P(i++), who: 'altra', r: rows(), t: 0 });
  const ids: Record<string, string> = {};
  for (const [name, code] of [['L1', '261211'], ['L2', '261212']]) {
    const q = peds.reduce((t, p) => t + p.r.filter(([x]) => x === name).reduce((a, [, v]) => a + v, 0), 0);
    if (!q) continue;
    s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code, expiry: '2027-12-01', area: 'Cella PROVA', quantity: q } }, T0);
    ids[name] = s.lots.at(-1)!.id;
  }
  for (const p of peds) p.r = p.r.map(([x, v]) => [ids[x], v]);
  const cu = s.customers! as { id: string; addresses: { id: string }[] }[];
  const sumOf = (list: Ped[]) => { const g = new Map<string, number>(); for (const p of list) for (const [id, v] of p.r) g.set(id, (g.get(id) ?? 0) + v); return g; };
  const mine = peds.filter(p => p.who === 'mia');
  if (!mine.some(p => p.t > 0)) return;
  s = act(s, { type: 'order.create', order: { customerId: cu[0].id, delivery: 'noi', deliveryAddressId: cu[0].addresses[0].id, lines: [...sumOf(rnd() < 0.5 ? mine : mine.filter(p => p.t > 0))].map(([lotId, quantity]) => ({ lotId, quantity })) } }, T0);
  const o1 = s.orders.at(-1)!;
  s = act(s, { type: 'order.prepare', orderId: o1.id }, T0);
  s = act(s, { type: 'pallet.config', on: true }, T0);
  s = { ...s, palletCfg: { ...s.palletCfg!, blank: 20 }, pallets: [...peds.map((p, j) => ({ c: p.c, s: p.who === 'altra' ? 'c' : 'k', ...(p.who === 'mia' ? { o: o1.id } : {}), r: p.r.map(([a, b]) => [a, b] as [string, number]), d: DAY, t: T0, l: `LA${100 + j}` })), { c: P(199), s: 'b', r: [] }] as CellPallet[] };
  const exitOf = new Map<string, number>(); const docs: number[] = []; let h = 8;
  for (let j = 1; j <= J; j++) {
    const go = mine.filter(p => p.t === j); if (!go.length) continue;
    const e = docs.length + 1; docs.push(j);
    const at = `${DAY}T${String(h++).padStart(2, '0')}:00:00.000Z`;
    for (const p of go) exitOf.set(p.c, e);
    if (s.orders.find(x => x.id === o1.id)!.status !== 'prepared') s = act(s, { type: 'order.prepare', orderId: o1.id }, at);
    s = act(s, { type: 'order.dispatch', orderId: o1.id, documentRef: `DDT PROVA ${k}-${e}`, quantities: [...sumOf(go)].map(([lotId, quantity]) => ({ lotId, quantity })), load: { pallets: 1, epalOut: 0, vehicleId: s.vehicles![0].id }, note: 'PROVA' }, at);
  }
  if (!docs.length) return;
  const E = int(1, docs.length);
  const back = mine.filter(p => exitOf.get(p.c) === E);
  const dirty = new Set(back.map(p => p.c));
  const at = `${DAY}T18:00:00.000Z`;
  const modes: string[] = [];
  // Annulla pronto (poi Annulla ordine) con probabilità 0,2 se l'ordine si può ripreparare; se no le porte una per una.
  if (rnd() < 0.2) {
    try { s = act(s, { type: 'order.prepare', orderId: o1.id }, at); s = act(s, { type: 'order.unprepare', orderId: o1.id, reason: 'Ricontato PROVA' }, at); modes.push('annulla'); } catch { /* ordine chiuso */ }
  }
  for (const p of back) {
    const now = s.pallets!.find(x => x.c === p.c)!;
    const r = rnd();
    if (r < 0.2) { modes.push('nessuna'); continue; }
    if (now.s === 'k' && now.q === undefined && r < 0.6) { s = act(s, { type: 'pallet.unload', code: p.c }, at); modes.push('scarica'); continue; }
    if (now.s === 'x' || (now.s === 'k' && now.q !== undefined)) { s = read(s, [p.c, `LC${p.c.slice(-3)}`], at); modes.push('è qui'); continue; }
    if (now.s === 'k') { s = act(s, { type: 'pallet.unload', code: p.c }, at); modes.push('scarica'); }
  }
  // Sposta o «Non è così» dalle tornate (il magazziniere non distingue i cartoni dello stesso lotto).
  if (rnd() < 0.3) {
    const src = back.map(p => s.pallets!.find(x => x.c === p.c)!).find(p => (p.s === 'c' || p.s === 'n') && p.r.some(([, v]) => v > 1));
    if (src) {
      const [lot, v] = src.r.find(([, x]) => x > 1)!;
      const fix = rnd() < 0.4;
      const dst = fix ? undefined : rnd() < 0.3 ? s.pallets!.find(x => x.s === 'b') : s.pallets!.find(x => x.c !== src.c && (x.s === 'c' || x.s === 'n') && x.r.length === 1 && x.r[0][0] === lot);
      const n = int(1, v - 1);
      if (dst) { try { s = act(s, { type: 'pallet.move', from: src.c, to: dst.c, n, lot, ok: true }, at); dirty.add(dst.c); modes.push('sposta'); } catch { /* rifiutato */ } }
      else {
        const other = s.pallets!.find(x => x.c !== src.c && (x.s === 'c' || x.s === 'n') && x.r.length === 1 && x.r[0][0] === lot);
        if (other) { try { s = act(s, { type: 'pallet.fix', code: other.c, n: other.r[0][1] + n, lot }, at); dirty.add(other.c); modes.push('non è così'); } catch { /* rifiutato */ } }
      }
    }
  }
  if (!['dispatched', 'cancelled'].includes(s.orders.find(x => x.id === o1.id)!.status)) {
    try { s = act(s, { type: 'order.cancel', orderId: o1.id, reason: 'Resto annullato PROVA' }, at); } catch { /* già chiuso */ }
  }
  try { s = act(s, { type: 'order.notLeft', orderId: o1.id, n: E, mode: 'never', reason: 'Cliente chiuso PROVA' }, `${DAY}T19:00:00.000Z`); } catch { return; }
  assert.equal(checkPalletShape(s), undefined);
  // Le tornate non lette arrivano ora e si leggono (come lo script del reparto).
  for (const p of back) { const now = s.pallets!.find(x => x.c === p.c)!; if (now.s === 'x' || now.s === 'k') s = read(s, [p.c, `LD${p.c.slice(-3)}`], `${DAY}T19:30:00.000Z`); }
  const bad: string[] = [];
  const at2 = `${DAY}T20:00:00.000Z`;
  const need = new Map<string, number>();
  for (const lot of s.lots) { const f = lot.quantity - (lot.blocked ?? 0); if (f > 0) need.set(lot.id, f); }
  let o3;
  for (let d = 1; !o3 && d <= 1024; d *= 2) { try { s = act(s, { type: 'order.create', order: { customerId: cu[1].id, delivery: 'noi', deliveryAddressId: cu[1].addresses[0].id, lines: [...need].map(([lotId, q]) => ({ lotId, quantity: Math.max(1, Math.floor(q / d)) })) } }, at2); o3 = s.orders.at(-1)!; } catch { /* meno */ } }
  const first = o3 ? nextStep(s, [{ at: at2, code: orderSheetCode(o3), esito: 'ok' } as PalletRead], { now: at2 }) : undefined;
  for (const code of dirty) {
    const p = s.pallets!.find(x => x.c === code)!;
    if (!(p.s === 'c' || p.s === 'n') || !p.r.some(([, v]) => v > 0)) continue;
    const alone = nextStep(s, [{ at: at2, code, esito: 'ok' } as PalletRead], { now: at2 });
    if (alone.card?.kind !== 'fermo') bad.push(`${code.slice(-3)} da sola ${alone.card?.kind} ${alone.bip}`);
    if (!o3) continue;
    if ((first?.card as { code?: string } | undefined)?.code === code) bad.push(`${code.slice(-3)} proposta dal guidato`);
    const st = nextStep(s, [{ at: at2, code, esito: 'ok' } as PalletRead], { now: at2, orderId: o3.id });
    if (st.bip !== 3) bad.push(`${code.slice(-3)} carico ${st.bip} bip`);
    try { act(s, { type: 'pallet.load', o: o3.id, code }, at2); bad.push(`${code.slice(-3)} server ACCETTA`); } catch { /* rifiutato: giusto */ }
  }
  return { bad, modes, E };
}

test(`W-proprietà: pedane tornate in cella in ogni modo prima di «Non parte più» → FERMO ovunque e server rifiuta (${CASI} casi, seme 8911)`, () => {
  const bad: string[] = []; let fatti = 0; const modi = new Map<string, number>();
  for (let k = 0; k < CASI; k++) {
    const r = giro(k);
    if (!r) continue;
    fatti++;
    for (const m of r.modes) modi.set(m, (modi.get(m) ?? 0) + 1);
    if (r.bad.length) bad.push(`caso ${k} (E=${r.E}, ${r.modes.join('+')}): ${r.bad.join('; ')}`);
  }
  if (process.env.W1_TRACE === '1') console.log(`W-proprietà: ${fatti} giornate, modi ${JSON.stringify([...modi])}`);
  assert.ok(fatti >= CASI * 0.6, `giornate fatte ${fatti}`);
  for (const m of ['è qui', 'scarica', 'annulla', 'nessuna', 'sposta', 'non è così']) assert.ok((modi.get(m) ?? 0) > 0, `modo ${m} mai provato`);
  assert.deepEqual(bad.slice(0, 10), []);
});
