/**
 * Pedane, correzione 2 (17/12/2026): difetti 3, 4, 8, 9, 10, 11, 12, 13 del collaudo d'insieme
 * (pedane-camion/costruzione/insieme/finale). Articolo da 12 pezzi per cartone (Lot.quantity e righe d'ordine in pezzi,
 * pedane in cartoni), cliente Rossi PROVA. Più una prova a caso a seme fisso (300 giornate) per la partenza a carta:
 * mai Lot.quantity cambiato dalle pedane, mai cartoni negativi, i cartoni in cella del lotto mai sopra quelli rimasti.
 * Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type State } from '../lib/domain.ts';
import type { CellPallet, PalletRead } from '../lib/pallets.ts';
import { CARICO, checkLoad, guide, orderText, palletsDispatched, PAPER_GONE, prefillDraft, stillToLoad } from '../lib/pallets-load.ts';
import { palletIssues } from '../lib/pallets-issues.ts';
import { liveModel } from '../lib/pallets-live.ts';
import { lotPallets, recallPalletData } from '../lib/lot-timeline.ts';
import { PEDANE } from '../lib/pedane-parole.ts';
import { undoAction } from '../lib/pallets-move.ts';
import { BIRTH_OFF, birthBlocked } from '../lib/pallets-birth.ts';

const NOW = '2026-12-15T09:00:00.000Z';
const TODAY = '2026-12-15';
const UUID = '7128f5f0-1111-4222-8333-944445555666';
const L1 = 'lot-l1', L2 = 'lot-l2', LB = 'lot-bl';
const P1 = 'P2612150001', P2 = 'P2612150002', P3 = 'P2612150003', P4 = 'P2612150004', PM = 'P2612150009';

/** Articolo X da 12 pezzi per cartone; ordine di 54 cartoni = 648 pezzi del lotto L1. */
function cella(opts: { pieces?: number; extra?: CellPallet[]; blocked?: string[] } = {}): State {
  const s = initialState();
  s.products.push({ id: 'px', code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'PZ', unitsPerBox: 12, minStock: 0 });
  const bl = opts.blocked ?? [LB];
  const lot = (id: string, code: string, cartons: number) => ({ id, productId: 'px', code, expiry: '2027-12-01', area: 'cella', quantity: cartons * 12, blocked: bl.includes(id) ? cartons * 12 : 0 });
  s.lots.push(lot(L1, '261201', 78), lot(L2, '261210', 54), lot(LB, '261203', 10));
  s.customers = [{ id: 'c-rossi', code: '9101', name: 'Rossi PROVA', active: true, addresses: [] } as never];
  s.orders.push({ id: UUID, customer: 'Rossi PROVA', customerId: 'c-rossi', destination: 'Via Prova 1', status: 'reserved', customerRef: { number: '4521' },
    lines: [{ lotId: L1, quantity: opts.pieces ?? 648, shipped: 0 }], documents: [] } as never);
  s.palletCfg = { on: true, seq: 100, blank: 20 };
  s.pallets = [
    { c: P1, s: 'c', r: [[L1, 54]], l: 'LA03', d: '2026-12-14' },
    { c: P2, s: 'c', r: [[L1, 24]], l: 'LB01', d: '2026-12-14' },
    { c: P3, s: 'c', r: [[L2, 54]], l: 'LA05', d: '2026-12-14' },
    ...(opts.extra ?? []),
  ];
  return s;
}
const get = (s: State, c: string) => s.pallets!.find(p => p.c === c)!;
const act = (s: State, a: unknown) => applyAction(s, a as Action, { now: NOW } as never);

test('difetto 8: 12 pezzi per cartone, l\'ordine di 648 pezzi chiede 54 cartoni, non 648', () => {
  const s = cella();
  assert.deepEqual([...stillToLoad(s, s.orders[0])], [[L1, 54]]);
  get(s, P1).s = 'k'; get(s, P1).o = UUID;
  assert.equal(stillToLoad(s, s.orders[0]).size, 0, 'dopo il carico completo non resta niente (prima restavano 594)');
  const g = guide(s, UUID, TODAY);
  assert.equal(g.done, true);
});

test('difetto 8: la conferma precompilata scrive 648 pezzi, non 54', () => {
  const s = cella(); get(s, P1).s = 'k'; get(s, P1).o = UUID;
  const { draft, prefilled } = prefillDraft({ rows: {} } as { rows: Record<string, { q: string; reason: string; note: string }> }, s, s.orders[0]);
  assert.equal(prefilled, true);
  assert.equal(draft.rows[L1].q, '648');
});

test('difetto 8: niente «cartoni senza pedana» finti quando pedane e giacenza tornano (78 cartoni = 936 pezzi)', () => {
  const s = cella();
  const conti = palletIssues(s, TODAY).filter(i => i.kind === 'conto');
  assert.deepEqual(conti.map(i => i.text), [], 'prima: «858 cartoni senza pedana» su L1 e «594» su L2');
  s.lots.find(l => l.id === L1)!.quantity -= 12 * 6;
  const more = palletIssues(s, TODAY).filter(i => i.kind === 'conto').map(i => i.text).join();
  assert.match(more, /6/, 'sei cartoni in meno in magazzino: «conta da rifare» di 6 cartoni');
});

test('difetto 8: Magazzino dal vivo conta cartoni letti su cartoni dovuti', () => {
  const s = cella(); get(s, P2).s = 'k'; get(s, P2).o = UUID;
  const m = liveModel(s, [{ at: NOW, code: P2, esito: 'ok', o: UUID }], TODAY);
  assert.deepEqual(m.ordini.map(o => [o.letti, o.dovuti]), [[24, 54]]);
});

test('difetto 8: richiamo del lotto, cartoni senza pedana in cartoni interi', () => {
  const s = cella();
  const data = recallPalletData(s, [L1])!;
  assert.equal(data.unitsPerBox, 12);
  const out = lotPallets({ ids: [L1], lot: '261201', received: [], balance: { stock: 78 * 12 } as never }, data)!;
  assert.equal(out.withoutPallet, 0);
  assert.equal(out.check, null);
});

test('difetto 10: la mista con un lotto bloccato non è mai proposta; resta FERMO con la riga senza pedana', () => {
  const s = cella({ extra: [{ c: PM, s: 'c', r: [[L1, 30], [LB, 10]], l: 'LA01', d: '2026-12-14' }] });
  s.pallets = s.pallets!.filter(p => p.c === PM);
  const g = guide(s, UUID, TODAY);
  assert.equal(g.rows.some(r => r.pallet === PM), false);
  assert.equal(g.fermo, PEDANE.noneInCell);
  assert.equal(checkLoad(s, UUID, PM, TODAY).esito, 'fermo');
});

test('difetto 13: a video cliente e numero, mai l\'identificativo interno', () => {
  const s = cella();
  assert.equal(orderText(s, UUID), 'Rossi PROVA n. 4521');
  get(s, P3).s = 'k'; get(s, P3).o = UUID;
  const other = cella(); other.orders.push({ id: 'o2', customer: 'Bianchi PROVA', destination: 'x', status: 'reserved', lines: [{ lotId: L1, quantity: 120, shipped: 0 }], documents: [] } as never);
  get(other, P1).s = 'k'; get(other, P1).o = UUID;
  const v = checkLoad(other, 'o2', P1, TODAY);
  assert.equal(v.why, CARICO.ofOrder('Rossi PROVA n. 4521'));
  assert.doesNotMatch(v.why ?? '', /7128f5f0/);
});

test('difetti 3, 9, 11: fix, confirm, undo, unload, close, cancel, revive non sono più rifiutate', () => {
  let s = cella({ extra: [{ c: P4, s: 'b', r: [] }] });
  // «Non è così» su P2: 20 cartoni invece di 24.
  s = act(s, { type: 'pallet.fix', code: P2, n: 20 });
  assert.deepEqual(get(s, P2).r, [[L1, 20]]);
  assert.equal(s.lots.find(l => l.id === L1)!.quantity, 78 * 12, 'mai Lot.quantity');
  // Sposta cartoni (da confermare), poi OK = pallet.confirm.
  const before = structuredClone([get(s, P2), get(s, P1)]);
  s = act(s, { type: 'pallet.move', from: P2, to: P1, n: 5 });
  assert.equal(get(s, P1).ok, false);
  const after = structuredClone([get(s, P2), get(s, P1)]);
  s = act(s, { type: 'pallet.confirm', code: P1 });
  assert.equal(get(s, P1).ok, undefined);
  // «Annulla l'ultima» entro 2 minuti: rifiutata perché la pedana è cambiata dopo (confirm), con il testo giusto.
  assert.throws(() => act(s, undoAction(before, after, NOW)), (e: Error) => !e.message.includes(PEDANE.errNotYet));
  // Carico tolto dal camion.
  get(s, P3).s = 'k'; get(s, P3).o = UUID;
  s = act(s, { type: 'pallet.unload', code: P3 });
  assert.equal(get(s, P3).s, 'c'); assert.equal(get(s, P3).o, undefined);
  // Chiusura con motivo e riapertura.
  assert.throws(() => act(s, { type: 'pallet.close', code: P3, why: '' }));
  s = act(s, { type: 'pallet.close', code: P3, why: 'pedana rotta, cartoni rimessi su P1' });
  assert.equal(get(s, P3).s, 'z');
  s = act(s, { type: 'pallet.revive', code: P3 });
  // Unione con la correzione 1: la chiusa riaperta torna «senza posto» (i cartoni erano passati a Pedane da sistemare).
  assert.equal(get(s, P3).s, 'n');
  // Annullare un foglio PEDANA NUOVA mai usato.
  s = act(s, { type: 'pallet.cancel', code: P4, why: 'foglio strappato' });
  assert.equal(get(s, P4).s, 'z');
  assert.throws(() => act(s, { type: 'pallet.cancel', code: P1, why: 'prova' }), /ha cartoni/);
  for (const a of s.audit) assert.doesNotMatch(a.detail, /non è ancora disponibile/);
});

test('difetto 3: a interruttore spento le azioni delle pedane restano rifiutate', () => {
  const s = cella(); s.palletCfg!.on = false;
  for (const type of ['pallet.fix', 'pallet.confirm', 'pallet.unload', 'pallet.close', 'pallet.cancel', 'pallet.revive'])
    assert.throws(() => act(s, { type, code: P1, n: 1, why: 'prova' }), (e: Error) => e.message === PEDANE.errOff);
});

test('difetti 4 e 11: carico solo a carta, la partenza toglie i cartoni dalle pedane in cella; vuote = partite', () => {
  const s = cella({ pieces: 66 * 12 });
  const n = palletsDispatched(s, UUID, TODAY, [{ lotId: L1, quantity: 66 * 12 }]);
  // 66 cartoni: prima la più vuota (P2, 24), poi P1 (54 → 12).
  assert.equal(n, 1);
  assert.equal(get(s, P2).s, 'x'); assert.equal(get(s, P2).why, PAPER_GONE); assert.equal(get(s, P2).d, TODAY);
  assert.deepEqual(get(s, P1).r, [[L1, 12]]); assert.equal(get(s, P1).s, 'c');
  assert.deepEqual(get(s, P3).r, [[L2, 54]], 'altri lotti intatti');
});

test('difetto 4: con le pedane caricate e lette non si toglie niente in più', () => {
  const s = cella();
  get(s, P1).s = 'k'; get(s, P1).o = UUID;
  palletsDispatched(s, UUID, TODAY, [{ lotId: L1, quantity: 648 }]);
  assert.equal(get(s, P1).s, 'x');
  assert.deepEqual(get(s, P2).r, [[L1, 24]]); assert.equal(get(s, P2).s, 'c');
});

/** Generatore a seme fisso (mulberry32). */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('difetto 4, prova a caso: 300 partenze miste carta/lettura, seme 20261217', () => {
  const r = rng(20261217);
  for (let i = 0; i < 300; i++) {
    const s = cella();
    const extra: CellPallet[] = [];
    for (let k = 0; k < 4; k++) extra.push({ c: `P26121510${String(i % 10)}${k}`, s: 'c', r: [[r() < 0.5 ? L1 : L2, 1 + Math.floor(r() * 54)]], l: 'LC0' + k });
    s.pallets!.push(...extra);
    const stock = new Map(s.lots.map(l => [l.id, l.quantity]));
    // Una parte caricata e letta (k), il resto solo a carta.
    for (const p of s.pallets!) if (r() < 0.3) { p.s = 'k'; p.o = UUID; }
    const sent = [L1, L2].map(lotId => ({ lotId, quantity: 12 * Math.floor(r() * 140) }));
    const sum = (lotId: string, st: CellPallet['s']) => s.pallets!.filter(p => p.s === st).reduce((t, p) => t + (p.r.find(([id]) => id === lotId)?.[1] ?? 0), 0);
    const cellBefore = new Map([L1, L2].map(id => [id, sum(id, 'c')]));
    const onTruck = new Map([L1, L2].map(id => [id, sum(id, 'k')]));
    const lotsBefore = JSON.stringify(s.lots);
    palletsDispatched(s, UUID, TODAY, sent);
    assert.equal(JSON.stringify(s.lots), lotsBefore, `caso ${i}: le pedane non cambiano Lot.quantity`);
    for (const p of s.pallets!) {
      assert.ok(p.r.every(([, n]) => n > 0 || p.s === 'b'), `caso ${i}: righe a zero o negative su ${p.c}`);
      if (p.s === 'x') assert.ok(p.d === TODAY);
      if (p.s === 'c') assert.ok(p.r.length > 0, `caso ${i}: pedana in cella vuota ${p.c}`);
    }
    // I cartoni tolti dalle pedane in cella di un lotto non superano quelli partiti meno quelli letti al carico.
    for (const q of sent) {
      const wanted = Math.max(0, q.quantity / 12 - onTruck.get(q.lotId)!);
      const taken = cellBefore.get(q.lotId)! - sum(q.lotId, 'c');
      assert.equal(taken, Math.min(wanted, cellBefore.get(q.lotId)!), `caso ${i}: lotto ${q.lotId}, partiti a carta ${wanted}, tolti ${taken}`);
      assert.ok(stock.get(q.lotId)! >= 0);
    }
  }
});

test('difetto 12: il FERMO dal vivo resta con una lettura giusta qualunque; si chiude con un Carica', () => {
  const s = cella({ extra: [{ c: PM, s: 'c', r: [[LB, 10]], l: 'LA01', d: '2026-12-14' }] });
  s.orders[0].lines.push({ lotId: LB, quantity: 120, shipped: 0 } as never);
  const fermo: PalletRead = { at: '2026-12-15T09:00:00.000Z', code: PM, esito: 'fermo', why: PEDANE.lotBlocked, o: UUID, lot: '261203' };
  const giusta: PalletRead = { at: '2026-12-15T09:01:00.000Z', code: P3, esito: 'ok', o: UUID };
  assert.equal(liveModel(s, [fermo, giusta], TODAY).fermi.length, 1, 'una lettura giusta di un\'altra pedana non chiude il FERMO');
  const carica: PalletRead = { at: '2026-12-15T09:02:00.000Z', code: P1, esito: 'ok', o: UUID };
  get(s, P1).s = 'k'; get(s, P1).o = UUID;
  assert.equal(liveModel(s, [fermo, giusta, carica], TODAY).fermi.length, 0, 'Carica per l\'ordine: FERMO chiuso');
  // Ordine partito: niente più da caricare, il FERMO esce da «in corso». Ordine sconosciuto: resta.
  const t = cella(); t.orders[0].status = 'dispatched';
  assert.equal(liveModel(t, [fermo], TODAY).fermi.length, 0);
  assert.equal(liveModel(t, [{ ...fermo, o: 'nessuno' }], TODAY).fermi.length, 1);
});

test('difetti 1 e 16: accese senza area di carico = avviso nello storico e in Configurazione; con l\'area niente avviso', () => {
  let s = initialState();
  s = act(s, { type: 'pallet.config', on: true });
  assert.equal(birthBlocked(s), BIRTH_OFF);
  assert.ok(s.audit.at(-1)!.detail.includes(BIRTH_OFF));
  s = act(s, { type: 'settings.update', settings: { productionArea: 'Cella PROVA' } });
  assert.equal(birthBlocked(s), undefined);
  s = act(s, { type: 'settings.update', settings: { autoLoad: false } });
  assert.equal(birthBlocked(s), BIRTH_OFF);
  s = act(s, { type: 'pallet.config', on: false });
  assert.equal(birthBlocked(s), undefined, 'spente: nessun avviso, tutto come prima');
});
