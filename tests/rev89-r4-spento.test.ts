/**
 * Revisione del reparto alla #89, gruppo r4, M8 (Fatti fissi, 17/12/2026): a interruttore delle pedane spento pagine e
 * stampe uguali a f585c06. Qui le parti di calcolo: cassone a schermo (cassone), Foglio del mezzo (vehicleSheet),
 * testi del lotto bloccato in Carichi (dayLoads), testo salvato della stampa dei carichi (load.printed in domain.ts).
 * Il calcolo di f585c06 è copiato qui come oracolo; prova a caso con seme fisso 20261217 su 300 casi.
 * A video: tests/ui/rev89-r4-spento.mjs. Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cassone } from '../lib/loads-view.ts';
import { vehicleSheet, vsheetLoadText } from '../lib/load-sheet.ts';
import type { Stop, VehicleLoad } from '../lib/day-loads.ts';

/** Generatore a seme fisso (mulberry32). */
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const SEED = 20261217;

/** Cassone di f585c06 (lib/loads-view.ts), copiato lettera per lettera. */
function oldCassone(v: Pick<VehicleLoad, 'vehicle' | 'loadOrder'>) {
  const total = Math.max(0, v.vehicle.slots);
  const queue = v.loadOrder.filter(s => s.status !== 'partito').flatMap(s => Array.from({ length: s.loadPallets ?? s.counted ?? s.pallets }, () => ({ stop: s.index, customer: s.customer })));
  const slots = Array.from({ length: total }, (_, i) => ({ index: i, row: (i % 2), col: Math.floor(i / 2), ...(queue[i] ?? {}) }));
  return { slots, over: queue.slice(total), used: queue.length, total, cols: Math.ceil(total / 2) };
}
/** Posti e pedane fuori del foglio del mezzo di f585c06 (lib/load-sheet.ts). */
function oldSheetSlots(v: VehicleLoad) {
  const slots: (number | null)[] = Array.from({ length: v.vehicle.slots }, () => null); const over: number[] = [];
  let k = 0;
  for (const s of v.loadOrder) { if (s.status === 'partito') continue; for (let i = 0; i < s.loadPallets; i++) { if (k < slots.length) slots[k] = s.index; else over.push(s.index); k++; } }
  return { slots, over };
}

function randomLoad(r: () => number): VehicleLoad {
  const stops = Math.floor(r() * 6);
  const loadOrder = Array.from({ length: stops }, (_, i) => ({
    key: 'k' + i, stopKey: 'k' + i, customer: `Bar PROVA ${i + 1}`, delivery: 'noi', index: i + 1, loadIndex: stops - i, loadCount: stops,
    orderIds: ['o' + i], groups: [], pallets: Math.floor(r() * 5), cartons: 0, loadPallets: Math.floor(r() * 5),
    status: r() < 0.2 ? 'partito' : 'da preparare', warnings: [], doNotLoad: [], ts: {}, sheets: {},
  })) as unknown as Stop[];
  const vehicle = { id: 'v1', name: 'Camion PROVA', plate: 'PR000VA', slots: 1 + Math.floor(r() * 12), active: true,
    // A spento i campi nuovi del mezzo (pedane affiancate, sponda) possono esserci, salvati quando l'interruttore era acceso.
    ...(r() < 0.5 ? { across: 3 } : {}), ...(r() < 0.5 ? { lift: true } : {}) };
  return { day: '2026-12-17', vehicle, atp: 'ok', stops: loadOrder, loadOrder, slotsUsed: 0, over: false, code: 'PIANO-PROVA' } as unknown as VehicleLoad;
}

test('M8: a spento il cassone a schermo è quello di f585c06 (300 casi, seme 20261217)', () => {
  const r = rng(SEED);
  for (let i = 0; i < 300; i++) {
    const v = randomLoad(r);
    const now = cassone(v, false); const old = oldCassone(v);
    assert.deepEqual(now.slots.map(s => ({ index: s.index, row: s.row, col: s.col, stop: s.stop, customer: s.customer })),
      old.slots.map(s => ({ index: s.index, row: s.row, col: s.col, stop: (s as { stop?: number }).stop, customer: (s as { customer?: string }).customer })), `caso ${i}`);
    assert.deepEqual(now.over, old.over, `caso ${i}`);
    assert.equal(now.used, old.used); assert.equal(now.total, old.total); assert.equal(now.cols, old.cols);
  }
});

test('M8: a spento il Foglio del mezzo ha i posti di f585c06 e nessun «camion n.» (300 casi, seme 20261217)', () => {
  const r = rng(SEED + 1);
  for (let i = 0; i < 300; i++) {
    const v = randomLoad(r);
    const sheet = vehicleSheet(v, '2026-12-17', false); const old = oldSheetSlots(v);
    assert.deepEqual(sheet.slots, old.slots, `caso ${i}`);
    assert.deepEqual(sheet.over, old.over, `caso ${i}`);
    for (const row of sheet.loadOrder) {
      assert.equal(row.first, undefined); assert.doesNotMatch(vsheetLoadText(row), /CAMION N\./);
    }
  }
});

test('acceso: il Foglio del camion ha ancora i «camion n.» (come a4d0695)', () => {
  const v = randomLoad(rng(7));
  const on = { ...v, vehicle: { ...v.vehicle, slots: 10 }, loadOrder: v.loadOrder.map(s => ({ ...s, status: 'da preparare', loadPallets: 1 })) } as unknown as VehicleLoad;
  if (!on.loadOrder.length) return;
  const sheet = vehicleSheet(on, '2026-12-17');
  assert.match(vsheetLoadText(sheet.loadOrder[0]), /CAMION N\. \d/);
});

test('M8 riga 11: testo salvato della stampa dei carichi a spento uguale a f585c06, acceso come a4d0695', async () => {
  const { applyAction, initialState } = await import('../lib/domain.ts');
  const ctx = { now: '2026-12-17T09:00:00.000Z', id: (() => { let k = 0; return () => 'r4-print-' + (++k); })(), actor: 'ufficio-prova' };
  const printed = (on: boolean, plans: number) => {
    let s = initialState();
    if (on) s = applyAction(s, { type: 'pallet.config', on: true } as never, ctx);
    s = applyAction(s, { type: 'load.printed', plans: Array.from({ length: plans }, (_, i) => ({ key: 'piano-' + i, code: 'PROVA' + i })), sheets: [] } as never, ctx);
    return s.audit[s.audit.length - 1].detail;
  };
  assert.equal(printed(false, 1), 'Stampa dei carichi: 0 schede e 1 foglio del mezzo mandati in stampa.');
  assert.equal(printed(false, 2), 'Stampa dei carichi: 0 schede e 2 fogli dei mezzi mandati in stampa.');
  assert.equal(printed(true, 1), 'Stampa dei carichi: 0 schede e 1 Foglio del camion mandati in stampa.');
  assert.equal(printed(true, 2), 'Stampa dei carichi: 0 schede e 2 Fogli del camion mandati in stampa.');
});
