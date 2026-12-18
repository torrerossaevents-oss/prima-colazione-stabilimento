// Prove a mano del PC reparto (dati finti, nessuna rete) sulla testa 24cf634.
// Verità fisica scritta a mano in ogni caso: STORNATA = la pedana ha davvero merce tornata dal camion; PULITA = no.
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
// Adattata al formato delle prove del progetto (node --test): casi identici, l'esito «sbagliato» diventa un assert.
function prova(nome: string, f: () => void) { test(`reparto ${nome}`, f); }
// F: il carico GUIDATO di o2 propone/accetta la 01 tornata («È qui») prima del Non parte più
prova('F', () => {
  const g = giornata(300, 30);
  const o = ordine(g, [[g.L1, 54]]);
  put(g, [k(1, [[g.L1, 54]], o.id), c(6, [[g.L1, 24]])]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  leggi(g, [P(1), 'LC01'], AT(17));
  const o2 = ordine(g, [[g.L1, 54]], 1, AT(17, 20));
  prepara(g, o2.id, AT(17, 20));
  const at = AT(17, 25);
  const first = nextStep(g.s, [{ at, code: orderSheetCode(g.s.orders.find(x => x.id === o2.id)!), esito: 'ok' } as PalletRead], { now: at });
  const ld = nextStep(g.s, [{ at, code: P(1), esito: 'ok' } as PalletRead], { now: at, orderId: o2.id });
  console.log(`\n== F: primo passo o2 propone=${(first.card as { code?: string } | undefined)?.code?.slice(-2)} ; 01 nel carico o2: ${ld.card?.kind}/${ld.bip}`);
  let srv = 'ACCETTA';
  try { g.s = act(g.s, { type: 'pallet.load', o: o2.id, code: P(1) }, AT(17, 30)); } catch (e) { srv = 'rifiuta ' + (e as Error).message.slice(0, 60); }
  console.log(`   server pallet.load 01 intera per o2: ${srv}`);
  nonParte(g, o.id, 1);
  console.log(`   forma: ${checkPalletShape(g.s) ?? 'ok'}  01: ${JSON.stringify([get(g, 1).s, get(g, 1).o === o2.id ? 'o2' : get(g, 1).o])}  L1 q=${g.s.lots.find(l => l.id === g.L1)!.quantity} bloccati=${g.s.lots.find(l => l.id === g.L1)!.blocked}`);
  const a2 = AT(20);
  const inLoad = nextStep(g.s, [{ at: a2, code: P(1), esito: 'ok' } as PalletRead], { now: a2, orderId: o2.id });
  console.log(`   01 nel carico o2 dopo NP: ${inLoad.card?.kind}/${inLoad.bip}`);
  let disp = 'ACCETTA';
  try { parte(g, o2.id, [[g.L1, 54]], AT(20, 30)); } catch (e) { disp = 'rifiuta: ' + (e as Error).message.slice(0, 90); }
  console.log(`   uscita o2: ${disp}  01 dopo: ${JSON.stringify([get(g, 1).s, get(g, 1).e])}  forma: ${checkPalletShape(g.s) ?? 'ok'}`);
  assert.notEqual(disp, 'ACCETTA', 'GIUSTO = uscita di o2 rifiutata (o 01 mai caricata)');
});
// G: k pulita 05 di o2 caricata PRIMA, poi È qui 01 + NP1: l'uscita di o2 con la 05 deve restare possibile
prova('G', () => {
  const g = giornata(300, 30);
  const o = ordine(g, [[g.L1, 54]]);
  const o2 = ordine(g, [[g.L1, 54]], 1);
  put(g, [k(1, [[g.L1, 54]], o.id), k(5, [[g.L1, 54]], o2.id)]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  leggi(g, [P(1), 'LC01'], AT(17));
  nonParte(g, o.id, 1);
  let disp = 'ACCETTA';
  try { parte(g, o2.id, [[g.L1, 54]], AT(20, 30)); } catch (e) { disp = 'rifiuta: ' + (e as Error).message.slice(0, 90); }
  console.log(`\n== G: uscita o2 con 05 pulita: ${disp}  forma: ${checkPalletShape(g.s) ?? 'ok'}`);
  assert.equal(disp, 'ACCETTA', 'la merce pulita di o2 parte');
});
