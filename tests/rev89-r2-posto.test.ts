/**
 * Revisione del reparto alla #89, gruppo r2 (17/12/2026): «Metti al posto» con merce bloccata (righe 15 e 16, sull'iPad
 * e sul server), giorno della pedana in ora di Roma, stato vecchio controllato con la lettura leggera (righe 12-14).
 * Lotti bloccati per intero (blocked = quantity): valgono prima e dopo il gruppo r1. Solo dati PROVA.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Lot, type State } from '../lib/domain.ts';
import type { CellPallet, PalletAction, PalletRead } from '../lib/pallets.ts';
import { applyPlace, placeBlocked } from '../lib/pallets-places.ts';
import { CODA, freshLive, nextStep, STALE_MS } from '../lib/pallets-read.ts';
import { PEDANE } from '../lib/pedane-parole.ts';

const NOW = '2026-12-17T09:00:00.000Z';
const MIX = 'P2612170001', WHOLE = 'P2612170002', FREE = 'P2612170003';
let n = 0;
const ctx = () => ({ now: NOW, id: () => `id-${++n}`, actor: 'lab-prova' });
function demo(blocked = 54): State {
  const on = applyAction(initialState(), { type: 'pallet.config', on: true }, { ...ctx(), actor: 'admin-prova' });
  const prod = 'prod-prova';
  const products = [{ id: prod, code: 'PROVA01', name: 'Cornetto PROVA', kind: 'finished', unit: 'pz', unitsPerBox: 50, minStock: 0 }] as State['products'];
  const lots = [
    { id: 'lot-B', code: 'PROVA-BLOC', productId: prod, expiry: '2027-06-30', area: 'Cella', quantity: 54, blocked },
    { id: 'lot-O', code: 'PROVA-OK', productId: prod, expiry: '2027-06-30', area: 'Cella', quantity: 54, blocked: 0 },
  ] as unknown as Lot[];
  const pallets: CellPallet[] = [
    { c: MIX, s: 'n', r: [['lot-B', 20], ['lot-O', 30]] },
    { c: WHOLE, s: 'n', r: [['lot-B', 34]] },
    { c: FREE, s: 'c', r: [['lot-O', 24]], l: 'LA01' },
  ];
  return { ...on, products, lots, pallets };
}
const r = (code: string, k = 0): PalletRead => ({ at: new Date(Date.parse(NOW) + k * 1000).toISOString(), code, esito: 'ok' });
function run(state: State, codes: string[]) {
  let gesture: PalletRead[] = []; const out = [];
  for (const [k, code] of codes.entries()) { const step = nextStep(state, [...gesture, r(code, k)], { now: NOW }); gesture = step.reads; out.push(step); }
  return out;
}
const place = (code: string, l = 'LA05') => ({ type: 'pallet.place', code, l }) as unknown as PalletAction;

test('riga 15 (iPad): pedana mista con un lotto bloccato per intero, poi il posto = FERMO, nessuna azione', () => {
  const s = demo();
  const [alone, atPlace] = run(s, [MIX, 'LA05']);
  assert.equal(alone.bip, 3, 'già la pedana letta da sola è FERMO');
  assert.equal(atPlace.bip, 3); assert.equal(atPlace.card.kind, 'fermo'); assert.equal(atPlace.action, undefined);
  assert.equal(atPlace.card.title, placeBlocked(s, s.pallets!.find(p => p.c === MIX)!));
  assert.equal(atPlace.read?.esito, 'fermo', 'la lettura del posto resta nello storico come FERMO');
  assert.deepEqual(atPlace.reads.map(x => x.code), [MIX], 'il gesto resta aperto per il foglio PEDANA NUOVA');
});

test('riga 15 (server): applyPlace rifiuta la pedana mista con un lotto bloccato; la pedana non cambia', () => {
  const s = demo();
  assert.throws(() => applyAction({ ...s, orders: [] }, place(MIX), ctx()), /bloccat/i);
  const copy = structuredClone(s);
  const out = applyPlace(copy, { type: 'pallet.place', code: MIX, l: 'LA05' }, NOW);
  assert.ok('error' in out);
  assert.deepEqual(copy.pallets!.find(p => p.c === MIX), s.pallets!.find(p => p.c === MIX));
});

test('riga 16: pedana TUTTA bloccata al posto (cartello BLOCCATI senza codice) = permesso, sull’iPad e sul server', () => {
  const s = demo();
  const [alone, atPlace] = run(s, [WHOLE, 'LA99']);
  assert.equal(alone.card.title, PEDANE.blockedWhole);
  assert.equal(atPlace.action?.type, 'pallet.place');
  const after = applyAction({ ...s, orders: [] }, place(WHOLE, 'LA99'), ctx());
  assert.equal(after.pallets!.find(p => p.c === WHOLE)!.l, 'LA99');
  assert.equal(placeBlocked(s, s.pallets!.find(p => p.c === WHOLE)!), undefined);
});

test('porta: senza merce bloccata «Metti al posto» resta com’era (pedana libera e mista sbloccata)', () => {
  const s = demo(0);
  for (const code of [MIX, FREE]) {
    const [, atPlace] = run(s, [code, 'LA07']);
    assert.equal(atPlace.action?.type, 'pallet.place', code);
    assert.doesNotThrow(() => applyAction({ ...s, orders: [] }, place(code, 'LA07'), ctx()));
  }
});

test('giorno della pedana messa al posto: ora di Roma (alle 00:30 di Roma è già il giorno dopo)', () => {
  const s = demo(0);
  const out = applyPlace(s, { type: 'pallet.place', code: FREE, l: 'LA02' }, '2026-12-17T23:30:00.000Z');
  assert.ok(!('error' in out));
  assert.equal(s.pallets!.find(p => p.c === FREE)!.d, '2026-12-18');
});

// ---------- Righe 12-14: stato vecchio ----------

test('riga 12: stato di 46 s, versione cambiata (lotto bloccato dopo l’apertura): stato riletto, la pedana dà FERMO', async () => {
  const old = demo(0); const fresh = demo();
  const calls: string[] = [];
  const t0 = 1_000_000;
  const out = await freshLive({ state: old, version: 7, at: t0 }, t0 + 46_000,
    async () => { calls.push('leggera'); return 8; },
    async () => { calls.push('intera'); return { state: fresh, version: 8 }; });
  assert.deepEqual(calls, ['leggera', 'intera']);
  assert.equal(out.live.version, 8); assert.equal(out.live.at, t0 + 46_000); assert.equal(out.oldS, undefined);
  assert.equal(nextStep(out.live.state, [r(MIX)], { now: NOW }).bip, 3);
  assert.equal(nextStep(old, [r(MIX)], { now: NOW }).bip, 1, 'con lo stato vecchio sarebbe stata una scheda verde');
});

test('riga 12: versione uguale = nessuna lettura intera, lo stato vale di nuovo per 45 s', async () => {
  const s = demo(0); const t0 = 1_000_000; let full = 0;
  const out = await freshLive({ state: s, version: 7, at: t0 }, t0 + STALE_MS + 1, async () => 7, async () => { full++; return undefined; });
  assert.equal(full, 0); assert.equal(out.live.state, s); assert.equal(out.live.at, t0 + STALE_MS + 1);
});

test('riga 13: stato di 10 s = nessuna lettura in più', async () => {
  const s = demo(0); let calls = 0;
  const out = await freshLive({ state: s, version: 7, at: 0 }, 10_000, async () => { calls++; return 9; }, async () => { calls++; return undefined; });
  assert.equal(calls, 0); assert.equal(out.live.version, 7); assert.equal(out.oldS, undefined);
});

test('riga 14: la lettura leggera non risponde in 2 s: scheda con lo stato che c’è e avviso «Dati di 50 s fa»', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const s = demo(0);
    const p = freshLive({ state: s, version: 7, at: 0 }, 50_000, () => new Promise(() => undefined), async () => undefined);
    mock.timers.tick(2_000);
    const out = await p;
    assert.equal(out.live.state, s); assert.equal(out.oldS, 50);
    assert.equal(CODA.oldData(out.oldS!), 'Dati di 50 s fa');
  } finally { mock.timers.reset(); }
});

test('riga 14: lettura leggera in errore o lettura intera fallita = stesso avviso, mai un errore', async () => {
  const s = demo(0);
  const a = await freshLive({ state: s, version: 7, at: 0 }, 60_000, async () => { throw new Error('rete'); }, async () => undefined);
  assert.equal(a.oldS, 60);
  const b = await freshLive({ state: s, version: 7, at: 0 }, 60_000, async () => 8, async () => { throw new Error('rete'); });
  assert.equal(b.oldS, 60); assert.equal(b.live.version, 7);
});
