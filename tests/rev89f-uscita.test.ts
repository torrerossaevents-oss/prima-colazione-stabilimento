/**
 * Revisione PR #89, sesto giro, correzione 3 (18/12/2026): difetto ALTO «E/F» del reparto su 24cf634. Una pedana tornata
 * dal camion («È qui») e caricata da un altro ordine PRIMA di «Non parte più» entrava nella rete del lotto (sv) da k, ma
 * l'uscita dell'altro ordine la faceva partire lo stesso: merce stornata a un altro cliente e cartoni bloccati che non
 * esistono. Ora l'uscita (order.dispatch, tutte le strade di dispatchOrder) rifiuta con FERMO se una pedana caricata
 * dell'ordine è in FERMO di rete (exitFermo in lib/pallets-load.ts), e la sua lettura nel carico dà FERMO (3 bip).
 * Tabella dei casi: docs/revisione-89f/tabella-uscita.md (W-34…W-41). Proprietà a seme fisso 8934 (300 casi). Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type State } from '../lib/domain.ts';
import { nextStep } from '../lib/pallets-read.ts';
import { guide } from '../lib/pallets-load.ts';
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
type Modo = 'intera' | 'sposta30' | 'sposta54';
/** Percorso del reparto: 01 parte con l'uscita 1 di o, torna «È qui», o2 la carica (intera o Sposta in 99), poi NP1. */
function tornataCaricata(modo: Modo, np = true) {
  const g = giornata();
  const o = ordine(g, [[g.L1, 54]]);
  put(g, [k(1, [[g.L1, 54]], o.id), c(6, [[g.L1, 24]])]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  leggi(g, [P(1), 'LC01'], AT(17));
  assert.equal(get(g, 1).s, 'c');
  const o2 = ordine(g, [[g.L1, 54]], 1, AT(17, 20));
  prepara(g, o2.id, AT(17, 20));
  if (modo === 'intera') g.s = act(g.s, { type: 'pallet.load', o: o2.id, code: P(1) }, AT(17, 30));
  else g.s = act(g.s, { type: 'pallet.load', o: o2.id, code: P(1), to: P(99), n: modo === 'sposta30' ? 30 : 54, lot: g.L1 }, AT(17, 30));
  if (np) nonParte(g, o.id, 1);
  return { g, o: o.id, o2: o2.id, k2: modo === 'intera' ? 1 : 99, n2: modo === 'sposta30' ? 30 : 54 };
}

test('W-34: la tornata caricata intera da o2 prima di «Non parte più»: l’uscita di o2 è rifiutata con FERMO', () => {
  const { g, o2 } = tornataCaricata('intera');
  assert.ok(stornoFermo(g.s, get(g, 1)), 'la 01 (k di o2) è nella rete del lotto');
  const why = prova(g, o2, [[g.L1, 54]], AT(20, 30));
  assert.match(why ?? '', /^FERMO: …?0001/);
  assert.match(why ?? '', /Merce non partita con l’uscita 1/);
  assert.match(why ?? '', /Scarica/);
  assert.equal(get(g, 1).s, 'k');
  assert.equal(g.s.lots.find(l => l.id === g.L1)!.quantity, 300);
});

// W-34c della tabella (k rimasta dello stesso ordine) non è raggiungibile: «Non parte più» chiede un ordine senza merce
// da far partire (domain.ts, order.notLeft), quindi l'ordine non ha un'altra uscita con quella pedana.

// Correzione 4 89f (FERMO falsi all'uscita, caso X5 del reparto): la 05 è caricata alle 7, prima della partenza di o (8), e
// non è toccata dopo: non può avere merce tornata da quel camion. Prima (15246ce) era FERMO e l'uscita rifiutata; ora parte.
test('W-34d: rete con w (uscita a carta): la k pulita di un altro ordine caricata PRIMA della partenza stornata non ferma', () => {
  const g = giornata();
  const o = ordine(g, [[g.L1, 54]]);
  const o2 = ordine(g, [[g.L1, 54]], 1);
  put(g, [c(1, [[g.L1, 54]]), k(5, [[g.L1, 54]], o2.id)]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  nonParte(g, o.id, 1, AT(12));
  assert.ok(g.s.palletCfg!.sv!.some(x => x.w === true), 'rete su tutte le pedane del lotto');
  assert.equal(stornoFermo(g.s, get(g, 5)), undefined);
  assert.ok(stornoFermo(g.s, get(g, 1)), 'la 01 in cella resta FERMO');
  assert.equal(prova(g, o2.id, [[g.L1, 54]], AT(13)), undefined);
  assert.equal(get(g, 5).s, 'x');
});

test('W-34e: come W-34d ma la 05 è caricata DOPO la partenza di o: FERMO, e il passo dopo è l’ufficio (non Scarica)', () => {
  const g = giornata();
  const o = ordine(g, [[g.L1, 54]]);
  const o2 = ordine(g, [[g.L1, 54]], 1);
  put(g, [c(1, [[g.L1, 54]]), { ...k(5, [[g.L1, 54]], o2.id), t: AT(9) }]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  nonParte(g, o.id, 1, AT(12));
  const why = prova(g, o2.id, [[g.L1, 54]], AT(13)) ?? '';
  assert.match(why, /^FERMO: …?0005/);
  assert.match(why, /Chiama l’ufficio: deve togliere il blocco del lotto/);
  assert.doesNotMatch(why, /Scarica/);
  // W-46: dopo Scarica la partenza «senza pedana» del lotto è rifiutata finché la rete è attiva; dopo lo sblocco parte.
  g.s = act(g.s, { type: 'pallet.unload', code: P(5) }, AT(13, 5));
  assert.match(prova(g, o2.id, [[g.L1, 54]], AT(13, 10)) ?? '', /^FERMO: lotto 261201: merce tornata con l’uscita 1, non si sa su quale pedana: niente partenza senza pedana\. Chiama l’ufficio/);
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 0 }, AT(14));
  assert.equal(prova(g, o2.id, [[g.L1, 54]], AT(14, 10)), undefined);
});

test('W-35: la 01 caricata da o2 e poi in rete, letta nel carico di o2: FERMO 3 bip, non «già caricata»', () => {
  const { g, o2 } = tornataCaricata('intera');
  const at = AT(20);
  const st = nextStep(g.s, [{ at, code: P(1), esito: 'ok' } as PalletRead], { now: at, orderId: o2 });
  assert.equal(st.card?.kind, 'fermo');
  assert.equal(st.bip, 3);
  assert.equal(st.action, undefined);
});

for (const modo of ['sposta30', 'sposta54'] as const) {
  test(`W-36 (${modo}): Sposta dalla tornata nella PEDANA NUOVA 99 di o2, poi NP1: l’uscita di o2 è rifiutata`, () => {
    const { g, o2, n2 } = tornataCaricata(modo);
    assert.equal(get(g, 99).s, 'k');
    assert.ok(stornoFermo(g.s, get(g, 99)), 'la 99 è nella rete (copyBack)');
    assert.match(prova(g, o2, [[g.L1, n2]], AT(20, 30)) ?? '', /^FERMO: …?0099/);
  });
}

test('W-37: dopo il rifiuto, Scarica della pedana in rete e l’uscita di o2 parte senza di lei', () => {
  for (const modo of ['intera', 'sposta30'] as const) {
    const { g, o2, k2 } = tornataCaricata(modo);
    assert.ok(prova(g, o2, [[g.L1, 54]], AT(20, 30)));
    g.s = act(g.s, { type: 'pallet.unload', code: P(k2) }, AT(20, 40));
    assert.notEqual(get(g, k2).s, 'k');
    assert.ok(stornoFermo(g.s, get(g, k2)), 'tornata in cella resta FERMO');
    assert.equal(prova(g, o2, [[g.L1, 24]], AT(21)), undefined, modo);
    assert.notEqual(get(g, k2).s, 'x');
    assert.equal(get(g, 1).s === 'x', false);
    assert.equal(checkPalletShape(g.s), undefined);
  }
});

test('W-38: nessun FERMO falso nuovo: uscita senza storni, k pulita dello stesso lotto (G del reparto)', () => {
  // senza nessuno storno
  const a = giornata();
  const oa = ordine(a, [[a.L1, 54]]);
  put(a, [k(5, [[a.L1, 54]], oa.id)]);
  assert.equal(prova(a, oa.id, [[a.L1, 54]], AT(9)), undefined);
  assert.equal(get(a, 5).s, 'x');
  // G: 05 di o2 caricata prima e pulita, 01 di o torna «È qui», NP1 (rete senza w)
  const g = giornata();
  const o = ordine(g, [[g.L1, 54]]);
  const o2 = ordine(g, [[g.L1, 54]], 1);
  put(g, [k(1, [[g.L1, 54]], o.id), k(5, [[g.L1, 54]], o2.id)]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  leggi(g, [P(1), 'LC01'], AT(17));
  nonParte(g, o.id, 1);
  assert.equal(stornoFermo(g.s, get(g, 5)), undefined);
  assert.equal(prova(g, o2.id, [[g.L1, 54]], AT(20, 30)), undefined);
  assert.equal(get(g, 5).s, 'x');
  assert.ok(stornoFermo(g.s, get(g, 1)), 'la tornata resta FERMO in cella');
});

test('W-39: storno risolto prima del carico (NP1 prima): il guidato non propone la 01, o2 parte con l’altra', () => {
  const g = giornata();
  const o = ordine(g, [[g.L1, 54]]);
  put(g, [k(1, [[g.L1, 54]], o.id), c(6, [[g.L1, 24]])]);
  parte(g, o.id, [[g.L1, 54]], AT(8));
  leggi(g, [P(1), 'LC01'], AT(17));
  nonParte(g, o.id, 1, AT(17, 10));
  const o2 = ordine(g, [[g.L1, 24]], 1, AT(17, 20));
  prepara(g, o2.id, AT(17, 20));
  const row = guide(g.s, o2.id, DAY).rows.find(r => r.pallet);
  assert.equal(row?.pallet, P(6));
  g.s = act(g.s, { type: 'pallet.load', o: o2.id, code: P(6) }, AT(17, 30));
  assert.equal(prova(g, o2.id, [[g.L1, 24]], AT(18)), undefined);
  assert.equal(get(g, 6).s, 'x'); assert.equal(get(g, 1).s, 'c');
  // la sheet code resta quella di sempre (nessun passo nuovo)
  assert.ok(orderSheetCode(g.s.orders.find(x => x.id === o2.id)!));
});

test('W-40: lotto sbloccato dall’ufficio dopo NP1 (rete finita): l’uscita di o2 con la 01 parte', () => {
  const { g, o2 } = tornataCaricata('intera');
  g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 0 }, AT(19, 30));
  assert.equal(stornoFermo(g.s, get(g, 1)), undefined);
  assert.equal(prova(g, o2, [[g.L1, 54]], AT(20, 30)), undefined);
  assert.equal(get(g, 1).s, 'x');
});

test('W-41: Annulla pronto e Annulla ordine di o2 con la 01 in rete: niente controllo nuovo, la 01 torna con FERMO', () => {
  const a = tornataCaricata('intera');
  a.g.s = act(a.g.s, { type: 'order.unprepare', orderId: a.o2, reason: 'Ricontato PROVA' }, AT(20));
  assert.notEqual(get(a.g, 1).s, 'k');
  assert.ok(stornoFermo(a.g.s, get(a.g, 1)));
  const b = tornataCaricata('intera');
  b.g.s = act(b.g.s, { type: 'order.unprepare', orderId: b.o2, reason: 'Ricontato PROVA' }, AT(20));
  b.g.s = act(b.g.s, { type: 'order.cancel', orderId: b.o2, reason: 'Annullato PROVA' }, AT(20, 5));
  assert.notEqual(get(b.g, 1).s, 'k');
  assert.ok(stornoFermo(b.g.s, get(b.g, 1)));
});

/** Proprietà a seme fisso 8934, 300 casi: P1 accettata ⇒ nessuna pedana partita era FERMO; P2 nessuna k in FERMO ⇒ mai
 *  rifiutata per FERMO; P3 il rifiuto non cambia lo stato (dentro prova()). */
test('W-proprietà: 300 casi a seme fisso 8934 sull’uscita dopo un ritorno', () => {
  let a = 8934 >>> 0;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const conti = { rifiutate: 0, accettate: 0, conFermo: 0 };
  for (let i = 0; i < 300; i++) {
    const g = giornata();
    const o = ordine(g, [[g.L1, 54]]);
    const o2 = ordine(g, [[g.L1, 54]], 1);
    const pulita = rnd() < 0.5;
    put(g, [k(1, [[g.L1, 54]], o.id), c(6, [[g.L1, 24]]), ...(pulita ? [k(5, [[g.L1, 30]], o2.id)] : [])]);
    parte(g, o.id, [[g.L1, 54]], AT(8));
    if (rnd() < 0.8) leggi(g, [P(1), 'LC01'], AT(17));
    const npPrima = rnd() < 0.3;
    if (npPrima) nonParte(g, o.id, 1, AT(17, 10));
    prepara(g, o2.id, AT(17, 20));
    const r = rnd();
    const mossa = r < 0.35 ? { code: P(1) } : r < 0.7 ? { code: P(1), to: P(99), n: 1 + Math.floor(rnd() * 24), lot: g.L1 } : r < 0.85 ? { code: P(6) } : undefined;
    if (mossa) { try { g.s = act(g.s, { type: 'pallet.load', o: o2.id, ...mossa }, AT(17, 30)); } catch { /* carico rifiutato */ } }
    if (!npPrima && rnd() < 0.85) nonParte(g, o.id, 1);
    if (rnd() < 0.1) g.s = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 0 }, AT(19, 30));
    const mine = g.s.pallets!.filter(p => p.s === 'k' && p.o === o2.id);
    const fermo = mine.filter(p => stornoFermo(g.s, p)).map(p => p.c);
    const tot = mine.reduce((t, p) => t + (p.r.find(([id]) => id === g.L1)?.[1] ?? 0), 0);
    const q = Math.max(1, Math.min(54, tot));
    if (fermo.length) conti.conFermo++;
    prepara(g, o2.id, AT(20));
    const why = prova(g, o2.id, [[g.L1, q]], AT(20, 30));
    if (why === undefined) {
      conti.accettate++;
      assert.equal(fermo.length, 0, `P1 caso ${i}: partita una pedana in FERMO ${fermo}`);
      for (const c0 of fermo) assert.notEqual(g.s.pallets!.find(p => p.c === c0)!.s, 'x');
    } else {
      conti.rifiutate++;
      if (!fermo.length) assert.doesNotMatch(why, /^FERMO/, `P2 caso ${i}: FERMO falso all’uscita: ${why}`);
      else assert.match(why, /^FERMO/, `caso ${i}`);
    }
    assert.equal(checkPalletShape(g.s), undefined, `forma caso ${i}`);
  }
  assert.ok(conti.conFermo > 30 && conti.accettate > 30, JSON.stringify(conti));
});
