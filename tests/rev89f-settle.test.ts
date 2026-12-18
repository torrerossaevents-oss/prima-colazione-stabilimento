/**
 * Revisione PR #89, sesto giro, correzione 4 (18/12/2026, sera): difetto ALTO N1 del reparto su 15246ce. Quando «È qui» o
 * «Scarica» di una pedana «da confermare» rifà un'uscita già partita (settleOrder), una pedana caricata DOPO quella partenza
 * entrava nella divisione e, per codice più basso, diventava partita: la tornata 01, nella rete del lotto, segnata x senza
 * passare da exitFermo. Ora la divisione delle uscite di prima non prende le pedane caricate dopo (ora del server t) né
 * quelle in FERMO per la rete di un altro ordine. Tabella: docs/revisione-89f/tabella-uscita.md (righe N1, M-w, X5).
 * Prove del reparto: tests/rev89f-settle-reparto.test.ts (N1a, N1b, N2). Proprietà a seme fisso 4242, 300 casi. Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { stornoFermo } from '../lib/pallets-move.ts';
import { checkPalletShape, type CellPallet, type PalletRead } from '../lib/pallets.ts';

const T0 = '2026-12-15T07:00:00.000Z';
const AT = (h: number, m = 0) => `2026-12-15T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
const DAY = '2026-12-15';
let seq = 0;
const act = (s: State, action: unknown, at = T0): State => applyAction(s, action as never, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const P = (n: number) => `P26121500${String(n).padStart(2, '0')}`;
type Rows = [string, number][];
type G = { s: State; L1: string; L2: string; cu: { id: string; addresses: { id: string }[] }[] };

function giornata(q1 = 300, q2 = 30): G {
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
/** Tenta l'uscita: undefined se accettata, altrimenti il messaggio; con il rifiuto lo stato non cambia. */
const prova = (g: G, o: string, q: Rows, at: string): string | undefined => {
  prepara(g, o, at);
  const before = JSON.stringify(g.s);
  try { parte(g, o, q, at); return undefined; } catch (e) { assert.equal(JSON.stringify(g.s), before, 'il rifiuto non cambia niente'); return (e as Error).message; }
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
/** o2 con l'uscita 1 «da confermare» (02 30, 03 24, 04 54 in q); la 01 di o (partita alle 8) tornata «È qui» alle 17. */
function base(carica = true) {
  const g = giornata(400, 30);
  const o = ordine(g, [[g.L1, 54]]); put(g, [k(1, [[g.L1, 54]], o.id)]); parte(g, o.id, [[g.L1, 54]], AT(8));
  const o2 = ordine(g, [[g.L1, 162]], 1, AT(9)); put(g, [k(2, [[g.L1, 30]], o2.id), k(3, [[g.L1, 24]], o2.id), k(4, [[g.L1, 54]], o2.id)]);
  parte(g, o2.id, [[g.L1, 54]], AT(10));
  assert.deepEqual([2, 3, 4].map(n => get(g, n).q), [1, 1, 1]);
  leggi(g, [P(1), 'LC01'], AT(17)); prepara(g, o2.id, AT(17, 10));
  if (carica) g.s = act(g.s, { type: 'pallet.load', o: o2.id, code: P(1) }, AT(17, 20));
  return { g, o: o.id, o2: o2.id };
}

test('W-42: «È qui» della 02 PRIMA di «Non parte più»: la 01 caricata dopo l’uscita 1 non prende il suo posto (04 sì)', () => {
  const { g, o, o2 } = base();
  leggi(g, [P(2), 'LC02'], AT(18));
  assert.equal(get(g, 1).s, 'k'); assert.equal(get(g, 4).s, 'x'); assert.equal(get(g, 4).e, 1);
  nonParte(g, o, 1);
  assert.ok(stornoFermo(g.s, get(g, 1)), 'la 01 è nella rete');
  assert.match(prova(g, o2, [[g.L1, 54]], AT(20, 30)) ?? '', /^FERMO: …?0001/);
  assert.equal(checkPalletShape(g.s), undefined);
});

test('W-43: «Scarica» della 03 dopo «Non parte più»: la 01 (rete di o) resta caricata, la divisione sceglie fra 02 e 04', () => {
  const { g, o } = base();
  nonParte(g, o, 1);
  g.s = act(g.s, { type: 'pallet.unload', code: P(3) }, AT(19, 30));
  assert.equal(get(g, 1).s, 'k');
  assert.equal(get(g, 4).s, 'x'); assert.equal(get(g, 4).e, 1);
});

test('W-44: senza la 01 tutto come prima: «È qui» della 02 → 04 partita con l’uscita 1, 03 resta caricata', () => {
  const { g } = base(false);
  leggi(g, [P(2), 'LC02'], AT(18));
  assert.equal(get(g, 4).s, 'x'); assert.equal(get(g, 4).e, 1);
  assert.equal(get(g, 3).s, 'k'); assert.equal(get(g, 3).q, undefined);
});

test('W-45: l’uscita nuova non cambia: una pedana caricata dopo le uscite di prima parte con l’uscita nuova', () => {
  const g = giornata(400, 30);
  const o2 = ordine(g, [[g.L1, 162]], 1, AT(9)); put(g, [k(2, [[g.L1, 30]], o2.id), k(3, [[g.L1, 24]], o2.id), k(4, [[g.L1, 54]], o2.id)]);
  parte(g, o2.id, [[g.L1, 54]], AT(10));
  prepara(g, o2.id, AT(11)); put(g, [c(7, [[g.L1, 54]])]);
  g.s = act(g.s, { type: 'pallet.load', o: o2.id, code: P(7) }, AT(11, 10));
  assert.equal(prova(g, o2.id, [[g.L1, 54]], AT(12)), undefined);
  // Con le 02-04 ancora «da confermare» le divisioni sono più d'una: dubbio, la 07 resta candidata (q), come prima (15246ce dà q = 1: la regola dell'ora vale solo per le uscite da rifare, non all'uscita nuova).
  assert.equal(get(g, 7).s, 'k'); assert.equal(get(g, 7).q, 1);
});

/**
 * Proprietà a seme fisso 4242, 300 casi (verità fisica scritta nel caso): la 01 è caricata per o2 dopo l'uscita 1 di o2
 * (quando è caricata), quindi non è mai partita con l'uscita 1; se «Non parte più» c'è stato, ha merce stornata.
 * P5: nessuna pedana caricata dopo l'uscita e risulta partita con e. P6: un'uscita accettata dopo NP non fa partire la 01.
 * P7: il rifiuto non cambia niente (dentro prova()). Forma sempre ok.
 */
test('W-proprietà N1: 300 casi a seme fisso 4242 su «È qui», «Scarica» e «Non parte più» con una tornata caricata', () => {
  let a = 4242 >>> 0;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const conti = { accettate: 0, rifiutate: 0, np: 0, carica: 0 };
  for (let i = 0; i < 300; i++) {
    const carica = rnd() < 0.8; if (carica) conti.carica++;
    const { g, o, o2 } = base(carica);
    const np = rnd() < 0.8; const npPrima = rnd() < 0.5;
    if (np && npPrima) { nonParte(g, o, 1, AT(18)); conti.np++; }
    for (const n of [2, 3, 4]) {
      const r = rnd(); const p = get(g, n); if (p.s !== 'k') continue;
      try {
        if (r < 0.35) leggi(g, [P(n), `LC0${n}`], AT(18, 30));
        else if (r < 0.6) g.s = act(g.s, { type: 'pallet.unload', code: P(n) }, AT(18, 30));
      } catch { /* gesto rifiutato */ }
    }
    if (np && !npPrima) { nonParte(g, o, 1, AT(19)); conti.np++; }
    const p1 = get(g, 1);
    assert.ok(!(p1.s === 'x' && p1.e === 1), `P5 caso ${i}: la 01 caricata dopo l’uscita 1 risulta partita con lei`);
    if (rnd() < 0.7) {
      const mine = g.s.pallets!.filter(p => p.s === 'k' && p.o === o2);
      const q = Math.max(1, Math.min(54, mine.reduce((t, p) => t + (p.r.find(([id]) => id === g.L1)?.[1] ?? 0), 0)));
      prepara(g, o2, AT(20));
      const why = prova(g, o2, [[g.L1, q]], AT(20, 30));
      if (why === undefined) { conti.accettate++; if (np && carica) assert.notEqual(get(g, 1).s, 'x', `P6 caso ${i}: partita la tornata stornata`); }
      else conti.rifiutate++;
    }
    assert.equal(checkPalletShape(g.s), undefined, `forma caso ${i}`);
  }
  assert.ok(conti.accettate > 20 && conti.rifiutate > 20 && conti.np > 150, JSON.stringify(conti));
});
