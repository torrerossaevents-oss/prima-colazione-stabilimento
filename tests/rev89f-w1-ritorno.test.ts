/**
 * Revisione PR #89, sesto giro, pezzo C (18/12/2026): rilievo A1 del reparto su 8815b9b. Una pedana tornata dal camion e
 * rimessa in cella («È qui», «Scarica», «Annulla pronto») PRIMA di «Non parte più» perdeva l'ordine e usciva dalle candidate
 * della rete del lotto: la merce stornata si caricava (1 o 2 bip) e il server accettava pallet.load. Ora il registro dei
 * ritorni (palletCfg.rb, markBack in lib/pallets-load.ts) la tiene fra le candidate: FERMO alla lettura, carico rifiutato.
 * Regola di sicurezza del 18/12: merce stornata MAI caricabile con meno di 3 bip né accettata dal server; nel dubbio FERMO.
 * Tabella dei casi: revisione-89f/architetto.md, W-1…W-25. Proprietà a seme fisso 8911 (300 casi). Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { markBack } from '../lib/pallets-load.ts';
import { checkPalletShape, type CellPallet, type PalletRead } from '../lib/pallets.ts';

const T0 = '2026-12-15T07:00:00.000Z';
const AT = (h: number, m = 0) => `2026-12-15T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
const DAY = '2026-12-15';
let seq = 0;
const act = (s: State, action: unknown, at = T0): State => applyAction(s, action as never, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true } as never);
const P = (n: number) => `P26121500${String(n).padStart(2, '0')}`;
type Rows = [string, number][];
type G = { s: State; L1: string; L2: string; cu: { id: string; addresses: { id: string }[] }[] };

function giornata(on = true, q1 = 300, q2 = 100): G {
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
  if (on) { s = act(s, { type: 'pallet.config', on: true }); s = { ...s, palletCfg: { ...s.palletCfg!, blank: 20 }, pallets: [{ c: P(99), s: 'b', r: [] }] as CellPallet[] }; }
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
/** Le tre porte del carico per una pedana: lettura da sola, lettura nel carico guidato, server. */
function porte(g: G, code: string, at = AT(20)) {
  const alone = nextStep(g.s, [{ at, code, esito: 'ok' } as PalletRead], { now: at });
  const free = new Map<string, number>();
  for (const lot of g.s.lots) { const f = lot.quantity - (lot.blocked ?? 0); if (f > 0) free.set(lot.id, f); }
  let o3;
  for (let d = 1; !o3; d *= 2) { try { o3 = ordine(g, [...free].map(([id, n]) => [id, Math.max(1, Math.floor(n / d))] as [string, number]), 1, at); } catch (e) { if (d > 512) throw e; } }
  prepara(g, o3.id, at);
  const first = nextStep(g.s, [{ at, code: orderSheetCode(g.s.orders.find(x => x.id === o3.id)!), esito: 'ok' } as PalletRead], { now: at });
  const load = nextStep(g.s, [{ at, code, esito: 'ok' } as PalletRead], { now: at, orderId: o3.id });
  let server = 'rifiuta';
  try { act(g.s, { type: 'pallet.load', o: o3.id, code }, at); server = 'ACCETTA'; } catch { /* rifiutato */ }
  // L'ordine di prova si annulla: la pedana dopo si prova con la stessa merce libera.
  g.s = act(g.s, { type: 'order.cancel', orderId: o3.id, reason: 'Prova finita PROVA' }, at);
  return { alone, load, proposta: (first.card as { code?: string } | undefined)?.code === code, server };
}
const fermoOvunque = (r: ReturnType<typeof porte>, msg: string) => {
  assert.equal(r.alone.card?.kind, 'fermo', `${msg}: lettura da sola ${JSON.stringify(r.alone.card)}`);
  assert.equal(r.load.bip, 3, `${msg}: carico ${JSON.stringify(r.load.card)}`);
  assert.equal(r.proposta, false, `${msg}: proposta dal guidato`);
  assert.equal(r.server, 'rifiuta', `${msg}: server`);
};

/** W-1: 01 [L1 54] parte da sola (uscita 1); 02 [L1 54] caricata dopo. Il camion torna: «È qui» 01, la 02 diventa x e1. */
function w1(g: G) {
  const o = ordine(g, [[g.L1, 54]]);
  put(g, [k(1, [[g.L1, 54]], o.id), c(5, [[g.L1, 54]])]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  assert.equal(get(g, 1).s, 'x');
  put(g, [k(2, [[g.L1, 54]], o.id)]);
  leggi(g, [P(1), 'LC01'], AT(18));
  return o;
}

test('W-1: «È qui» della 01 prima di «Non parte più» → 01 FERMO, non proposta, server rifiuta (8815b9b: 1 bip, accettato)', () => {
  const g = giornata(true, 162, 30);
  const o = w1(g);
  assert.equal(get(g, 1).s, 'c');
  assert.equal(get(g, 2).s, 'x', 'la 02 copre l’uscita 1');
  assert.deepEqual(g.s.palletCfg!.rb?.map(x => [x.o, x.e, x.c]), [[o.id, [1], [P(1)]]]);
  nonParte(g, o.id, 1);
  fermoOvunque(porte(g, P(1)), '01');
  assert.equal(checkPalletShape(g.s), undefined);
});

test('W-2/W-3: Sposta dalla 01 tornata alla 05 e a una PEDANA NUOVA prima dello storno → anche 05 e 99 FERMO', () => {
  const g = giornata(true, 162, 30);
  const o = w1(g);
  g.s = act(g.s, { type: 'pallet.move', from: P(1), to: P(5), n: 12, ok: true }, AT(18, 10));
  g.s = act(g.s, { type: 'pallet.move', from: P(1), to: P(99), n: 10, ok: true }, AT(18, 20));
  nonParte(g, o.id, 1);
  for (const n of [1, 5, 99]) fermoOvunque(porte(g, P(n)), String(n));
});

test('W-4: «Non è così» +12 L1 sulla 05 prima dello storno → 05 FERMO', () => {
  const g = giornata(true, 162, 30);
  const o = w1(g);
  g.s = act(g.s, { type: 'pallet.fix', code: P(5), n: 66, lot: g.L1 }, AT(18, 10));
  assert.ok(g.s.palletCfg!.rb!.some(x => x.c.includes(P(5))));
  nonParte(g, o.id, 1);
  fermoOvunque(porte(g, P(5)), '05');
});

test('W-8: k «da confermare», Annulla pronto, poi «Non parte più» → FERMO; W-10 k con eu, Scarica → registro', () => {
  const g = giornata(true, 108, 30);
  const o = ordine(g, [[g.L1, 108]]);
  put(g, [k(1, [[g.L1, 54]], o.id), k(2, [[g.L1, 54]], o.id)]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  const kq = g.s.pallets!.filter(p => p.s === 'k' && p.o === o.id);
  assert.ok(kq.length >= 1, JSON.stringify(g.s.pallets));
  const ret = kq.map(p => p.c);
  prepara(g, o.id, AT(9));
  g.s = act(g.s, { type: 'order.unprepare', orderId: o.id, reason: 'Ricontato PROVA' }, AT(18));
  g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'Resto annullato PROVA' }, AT(18, 30));
  for (const code of ret) assert.ok(g.s.palletCfg!.rb?.some(x => x.c.includes(code)) || g.s.palletCfg!.tw?.some(x => x.c.includes(code)), `${code} nel registro`);
  nonParte(g, o.id, 1);
  for (const code of g.s.pallets!.filter(p => p.s === 'c' || p.s === 'n').map(p => p.c)) fermoOvunque(porte(g, code), code);
});

test('W-9: k semplice (né q né eu) scaricata → niente registro dei ritorni (eccezione scritta)', () => {
  const g = giornata();
  const o = ordine(g, [[g.L1, 54]]);
  put(g, [k(1, [[g.L1, 54]], o.id)]);
  g.s = act(g.s, { type: 'pallet.unload', code: P(1) }, AT(9));
  assert.equal(g.s.palletCfg!.rb, undefined);
});

test('W-11: 01 tornata dall’uscita 1 con L1; «Non parte più» 2 con L1 → 01 candidata; senza L1 nelle righe e 2∉e → no', () => {
  const g = giornata(true, 108, 30);
  const o = ordine(g, [[g.L1, 108], [g.L2, 30]]);
  put(g, [k(1, [[g.L1, 54]], o.id), k(3, [[g.L2, 30]], o.id)]);
  parte(g, o.id, [[g.L1, 54], [g.L2, 30]], AT(8));
  leggi(g, [P(1), 'LC01'], AT(9)); leggi(g, [P(3), 'LC03'], AT(9, 5));
  put(g, [k(2, [[g.L1, 54]], o.id)]);
  parte(g, o.id, [[g.L1, 54]], AT(10));
  nonParte(g, o.id, 2);
  const sv = g.s.palletCfg!.sv ?? [];
  assert.ok(sv.some(x => x.e === 2 && x.c.includes(P(1))), `01 candidata ${JSON.stringify(sv)}`);
  assert.ok(!sv.some(x => x.c.includes(P(3))), '03 (solo L2, tornata dall’uscita 1) fuori dalla rete dell’uscita 2');
});

test('W-12/W-13: giornata senza storno → nessun FERMO; pedana mai partita → niente registro', () => {
  const g = giornata(true, 162, 30);
  const o = w1(g);
  assert.equal(g.s.palletCfg!.rb!.length, 1);
  const r = porte(g, P(1));
  assert.notEqual(r.alone.card?.kind, 'fermo');
  assert.notEqual(r.load.bip, 3);
  assert.equal(r.server, 'ACCETTA');
  leggi(g, [P(5), 'LB05'], AT(18, 30));
  assert.ok(!g.s.palletCfg!.rb!.some(x => x.c.includes(P(5))));
  void o;
});

test('W-15: interruttore spento → niente registro', () => {
  const g = giornata(false);
  const o = ordine(g, [[g.L1, 54]]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  assert.equal(g.s.palletCfg?.rb, undefined);
});

test('W-16/W-17/W-18: voce vecchia sfoltita; stato senza rb valido; rb rovinato rifiutato «pedane tornate»', () => {
  const g = giornata(true, 162, 30);
  w1(g);
  g.s.palletCfg!.rb!.push({ o: 'vecchio', d: '2026-12-01', e: [1], c: [P(7)] });
  markBack(g.s, P(8), 'altro', [2], DAY);
  assert.ok(!g.s.palletCfg!.rb!.some(x => x.o === 'vecchio'), 'voce di 14 giorni sfoltita');
  assert.equal(g.s.palletCfg!.rb!.length, 2);
  const s2 = structuredClone(g.s); delete s2.palletCfg!.rb;
  assert.equal(checkPalletShape(s2), undefined);
  const s3 = structuredClone(g.s); s3.palletCfg!.rb = [{ o: 'x', d: 'ieri', e: [1.5], c: [P(1)] }];
  assert.equal(checkPalletShape(s3), 'pedane tornate');
});

test('W-22: x con il lotto bloccato in parte, letta da sola → FERMO 3 bip con il motivo; il testo giallo in warn', () => {
  const g = giornata(true, 54, 30);
  const o = ordine(g, [[g.L1, 54]]);
  put(g, [k(1, [[g.L1, 54]], o.id)]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  g.s.lots.find(l => l.id === g.L1)!.blocked = 10;
  const st = nextStep(g.s, [{ at: AT(9), code: P(1), esito: 'ok' } as PalletRead], { now: AT(9) });
  assert.equal(st.card?.kind, 'fermo');
  assert.equal(st.bip, 3);
  assert.match(String((st.card as { title?: string }).title), /10 cartoni bloccati del lotto 261201/);
  assert.match(String((st.card as { warn?: string }).warn), /risulta partita/);
});

/**
 * Correzione del sesto giro (collaudo 89f, difetti alti 1 e 2; casi 96025/1, 96008/16, 96034/212, 96039/13 e 828282/201
 * del reparto): lo Sposta da una pedana tornata che era candidata solo per il registro delle scelte (tw), oppure da una
 * k semplice scaricata o annullata, non portava la destinazione nella rete. Piano B dell'architetto («k semplice»):
 * anche la k semplice di un ordine già partito si segna nel registro dei ritorni, con tutte le uscite dell'ordine; lo
 * Sposta propaga il segno anche dal registro delle scelte. Prove W-26…W-29.
 */
const tw = (g: G, o: string, e: number[], codes: string[]) => { g.s.palletCfg!.tw = [...(g.s.palletCfg!.tw ?? []), { o, d: DAY, e, c: codes }]; };

test('W-26: k semplice nel registro delle scelte, Scarica, Sposta alla 05, «Non parte più» 1 → 01 e 05 FERMO (96025/1)', () => {
  const g = giornata(true, 162, 30);
  const o = ordine(g, [[g.L1, 108]]);
  put(g, [k(2, [[g.L1, 54]], o.id), c(5, [[g.L1, 54]])]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  assert.equal(get(g, 2).s, 'x');
  put(g, [k(1, [[g.L1, 54]], o.id)]);
  tw(g, o.id, [1], [P(1), P(2)]);
  g.s = act(g.s, { type: 'pallet.unload', code: P(1) }, AT(17));
  g.s = act(g.s, { type: 'pallet.move', from: P(1), to: P(5), n: 1, ok: true }, AT(17, 30));
  g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'Resto annullato PROVA' }, AT(17, 40));
  nonParte(g, o.id, 1);
  for (const n of [1, 5]) fermoOvunque(porte(g, P(n)), String(n));
});

test('W-27: k semplice fuori da ogni registro, ordine già partito, Scarica, Sposta → 03 e 05 FERMO (piano B «k semplice»)', () => {
  const g = giornata(true, 162, 30);
  const o = ordine(g, [[g.L1, 108]]);
  put(g, [k(2, [[g.L1, 54]], o.id), c(5, [[g.L1, 54]])]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  put(g, [k(3, [[g.L1, 54]], o.id)]);
  g.s.palletCfg!.tw = [];
  g.s = act(g.s, { type: 'pallet.unload', code: P(3) }, AT(17));
  assert.deepEqual(g.s.palletCfg!.rb?.map(x => [x.o, x.e, x.c]), [[o.id, [1], [P(3)]]]);
  g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(5), n: 9, ok: true }, AT(17, 30));
  g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'Resto annullato PROVA' }, AT(17, 40));
  nonParte(g, o.id, 1);
  for (const n of [3, 5]) fermoOvunque(porte(g, P(n)), String(n));
});

test('W-28: k semplice nel registro delle scelte, Annulla pronto e ordine, Sposta di 17 alla 06, «Non parte più» 2 → 06 FERMO (828282/201)', () => {
  const g = giornata(true, 300, 30);
  const o = ordine(g, [[g.L1, 216]]);
  put(g, [k(2, [[g.L1, 54]], o.id), k(4, [[g.L1, 54]], o.id), c(6, [[g.L1, 30]])]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  parte(g, o.id, [[g.L1, 54]], AT(9));
  put(g, [k(1, [[g.L1, 54]], o.id)]);
  tw(g, o.id, [1, 2], [P(1), P(2), P(4)]);
  prepara(g, o.id, AT(10));
  g.s = act(g.s, { type: 'order.unprepare', orderId: o.id, reason: 'Ricontato PROVA' }, AT(17));
  g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'Resto annullato PROVA' }, AT(17, 10));
  assert.equal(get(g, 1).s, 'c');
  g.s = act(g.s, { type: 'pallet.move', from: P(1), to: P(6), n: 17, ok: true }, AT(17, 30));
  nonParte(g, o.id, 2);
  fermoOvunque(porte(g, P(6)), '06');
});

test('W-29: Sposta da una pedana del registro delle scelte senza storno → nessun FERMO (W-12 non cambia)', () => {
  const g = giornata(true, 162, 30);
  const o = ordine(g, [[g.L1, 108]]);
  put(g, [k(2, [[g.L1, 54]], o.id), c(5, [[g.L1, 54]])]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  put(g, [k(1, [[g.L1, 54]], o.id)]);
  tw(g, o.id, [1], [P(1), P(2)]);
  g.s = act(g.s, { type: 'pallet.unload', code: P(1) }, AT(17));
  g.s = act(g.s, { type: 'pallet.move', from: P(1), to: P(5), n: 1, ok: true }, AT(17, 30));
  g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'Resto annullato PROVA' }, AT(17, 40));
  for (const n of [1, 5]) { const r = porte(g, P(n)); assert.notEqual(r.alone.card?.kind, 'fermo', String(n)); assert.notEqual(r.load.bip, 3, String(n)); }
});

/**
 * Correzione 2 del sesto giro (ricontrollo 22718cf, «1 ALTO-dubbio, gestionale z»; seme 96004 sequenza 7 e seme 828282
 * sequenza 86): dopo un taglio il gestionale crede che sulla pedana tornata restino pochi cartoni; lo Sposta di quei pochi
 * la chiude («unita in …»), ma i cartoni veri, stornati, sono ancora lì. La pedana chiusa usciva dalla rete del lotto e
 * la sua lettura dava 2 bip. Ora la pedana chiusa del registro delle scelte (tw) o dei ritorni (rb) resta nella rete:
 * letta da sola o nel carico guidato dà FERMO con il motivo; il carico unito eredita il segno come lo Sposta. Prove
 * W-30…W-33.
 */
const fermoChiusa = (g: G, n: number, msg: string) => {
  const r = porte(g, P(n));
  fermoOvunque(r, msg);
  assert.match(String((r.alone.card as { why?: string }).why), /Merce non partita con l’uscita/, `${msg}: motivo`);
  assert.match(String((r.alone.card as { warn?: string }).warn), /chiusa: unita in/, `${msg}: «chiusa» resta scritto`);
};

test('W-30: pedana del registro delle scelte chiusa con Sposta prima dello storno → la chiusa e la destinazione FERMO (96004/7)', () => {
  const g = giornata(true, 162, 30);
  const o = ordine(g, [[g.L1, 108]]);
  put(g, [k(2, [[g.L1, 54]], o.id), c(5, [[g.L1, 54]])]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  put(g, [c(1, [[g.L1, 1]])]);
  tw(g, o.id, [1], [P(1), P(2)]);
  g.s = act(g.s, { type: 'pallet.move', from: P(1), to: P(5), n: 1, ok: true }, AT(17, 30));
  assert.equal(get(g, 1).s, 'z');
  g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'Resto annullato PROVA' }, AT(17, 40));
  nonParte(g, o.id, 1);
  fermoChiusa(g, 1, '01 chiusa');
  fermoOvunque(porte(g, P(5)), '05');
  assert.equal(checkPalletShape(g.s), undefined);
});

test('W-31: k scaricata (registro dei ritorni) chiusa con Sposta → la chiusa FERMO (828282/86)', () => {
  const g = giornata(true, 162, 30);
  const o = ordine(g, [[g.L1, 108]]);
  put(g, [k(2, [[g.L1, 54]], o.id), c(5, [[g.L1, 54]])]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  put(g, [k(3, [[g.L1, 3]], o.id)]);
  g.s.palletCfg!.tw = [];
  g.s = act(g.s, { type: 'pallet.unload', code: P(3) }, AT(17));
  g.s = act(g.s, { type: 'pallet.move', from: P(3), to: P(5), n: 3, ok: true }, AT(17, 30));
  assert.equal(get(g, 3).s, 'z');
  g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'Resto annullato PROVA' }, AT(17, 40));
  nonParte(g, o.id, 1);
  fermoChiusa(g, 3, '03 chiusa');
  fermoOvunque(porte(g, P(5)), '05');
});

test('W-32: carico guidato che unisce una pedana del registro dei ritorni in una PEDANA NUOVA → la nuova eredita il segno', () => {
  const g = giornata(true, 162, 30);
  const o = ordine(g, [[g.L1, 108]]);
  put(g, [k(2, [[g.L1, 54]], o.id)]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  put(g, [k(3, [[g.L1, 3]], o.id)]);
  g.s.palletCfg!.tw = [];
  g.s = act(g.s, { type: 'pallet.unload', code: P(3) }, AT(17));
  g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'Resto annullato PROVA' }, AT(17, 10));
  const o2 = ordine(g, [[g.L1, 3]], 1, AT(17, 20));
  prepara(g, o2.id, AT(17, 20));
  g.s = act(g.s, { type: 'pallet.load', o: o2.id, code: P(3), to: P(99), n: 3, lot: g.L1 }, AT(17, 30));
  assert.equal(get(g, 3).s, 'z');
  assert.ok(g.s.palletCfg!.rb!.some(x => x.o === o.id && x.c.includes(P(99))), JSON.stringify(g.s.palletCfg!.rb));
});

test('W-33: pedana chiusa senza storno, o fuori dai registri → resta «chiusa» con 2 bip (nessun FERMO nuovo)', () => {
  const g = giornata(true, 162, 30);
  const o = ordine(g, [[g.L1, 108]]);
  put(g, [k(2, [[g.L1, 54]], o.id), c(5, [[g.L1, 54]]), c(6, [[g.L1, 2]])]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  put(g, [c(1, [[g.L1, 1]])]);
  tw(g, o.id, [1], [P(1), P(2)]);
  g.s = act(g.s, { type: 'pallet.move', from: P(1), to: P(5), n: 1, ok: true }, AT(17, 30));
  g.s = act(g.s, { type: 'pallet.move', from: P(6), to: P(5), n: 2, ok: true }, AT(17, 35));
  const senza = nextStep(g.s, [{ at: AT(18), code: P(1), esito: 'ok' } as PalletRead], { now: AT(18) });
  assert.equal(senza.bip, 2); assert.notEqual(senza.card?.kind, 'fermo');
  g.s = act(g.s, { type: 'order.cancel', orderId: o.id, reason: 'Resto annullato PROVA' }, AT(17, 40));
  nonParte(g, o.id, 1);
  const fuori = nextStep(g.s, [{ at: AT(20), code: P(6), esito: 'ok' } as PalletRead], { now: AT(20) });
  assert.equal(fuori.bip, 2, '06 chiusa, mai stata nei registri'); assert.notEqual(fuori.card?.kind, 'fermo');
});
