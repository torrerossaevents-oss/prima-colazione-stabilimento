/** Pedane di un cliente (D1 e D2, Teo 10/12/2026): gli esempi fissi del progetto dei carichi. Solo dati inventati. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cartonsOf, palletInput, palletPlan, palletRule, palletSummaryText, type PalletItem } from '../lib/pallet-plan.ts';

const base = palletRule({});
const small = palletRule({ cartonsPerLayer: 8, layersPerPallet: 5 });
const item = (code: string, cartons: number | number[], rule = base): PalletItem => ({
  productId: 'p-' + code, code, rule,
  lots: (Array.isArray(cartons) ? cartons : [cartons]).map((c, i) => ({ lotId: `${code}-l${i + 1}`, lot: `26120${i + 1}`, expiry: `2027-12-0${i + 1}`, cartons: c })),
});

test('regola di base 9 × 6 = 54 e regola dell’articolo', () => {
  assert.deepEqual(base, { perLayer: 9, layers: 6, perPallet: 54, isDefault: true });
  assert.deepEqual(small, { perLayer: 8, layers: 5, perPallet: 40, isDefault: false });
  assert.equal(palletRule({ cartonsPerLayer: 10 }).isDefault, true, 'manca uno dei due: regola da verificare');
  assert.equal(palletRule({ cartonsPerLayer: null, layersPerPallet: 4 }).perLayer, 9);
});

test('150 cartoni → 2 intere + 1 da 42 (4 strati + 6 sciolti)', () => {
  const plan = palletPlan([item('00123', 150)]);
  assert.equal(plan.count, 3); assert.equal(plan.full, 2); assert.equal(plan.cartons, 150); assert.equal(plan.loose, 6);
  assert.deepEqual(plan.pallets.map(p => [p.index, p.kind, p.cartons]), [[1, 'intera', 54], [2, 'intera', 54], [3, 'strati', 42]]);
  const last = plan.pallets[2];
  assert.deepEqual(last.layers.map(l => [l.cartons, l.full]), [[9, true], [9, true], [9, true], [9, true], [6, false]], 'strati pieni sotto, sciolti in cima');
  assert.equal(palletSummaryText(plan), '3 pedane: 2 intere + 1 da 42');
  assert.deepEqual(plan.defaultRule, ['00123']);
});

test('54 → 1 intera; 53 → 1 da 53 (5 strati + 8); 0 → nessuna', () => {
  const one = palletPlan([item('00123', 54)]);
  assert.deepEqual([one.count, one.full], [1, 1]); assert.equal(palletSummaryText(one), '1 pedana: 1 intera');
  const almost = palletPlan([item('00123', 53)]);
  assert.deepEqual([almost.count, almost.full, almost.pallets[0].kind], [1, 0, 'strati']);
  assert.deepEqual([almost.pallets[0].layers.filter(l => l.full).length, almost.loose], [5, 8]);
  assert.equal(palletSummaryText(almost), '1 pedana: 53 cartoni · 5 strati + 8 sciolti');
  assert.equal(palletSummaryText(palletPlan([item('00123', 42)])), '1 pedana: 42 cartoni · 4 strati + 6 sciolti');
  const none = palletPlan([item('00123', 0)]);
  assert.deepEqual([none.count, none.pallets, none.defaultRule], [0, [], []]); assert.equal(palletSummaryText(none), 'nessuna pedana');
});

test('A 60 + B 30 (9 × 6) → 1 intera + 1 mista da 36', () => {
  const plan = palletPlan([item('B', 30), item('A', 60)]);
  assert.equal(palletSummaryText(plan), '2 pedane: 1 intera + 1 mista da 36');
  const mixed = plan.pallets[1];
  assert.equal(mixed.kind, 'mista');
  assert.deepEqual(mixed.layers.map(l => `${l.code}:${l.cartons}${l.full ? '' : ' sciolti'}`), ['B:9', 'B:9', 'B:9', 'B:3 sciolti', 'A:6 sciolti'], 'strati pieni sotto, uno strato di sciolti per articolo in cima');
  assert.equal(plan.pallets[0].rows[0].code, 'A', 'la pedana intera è di A');
});

test('A (9 × 6) + C (8 × 5): basi diverse, resti su pedane separate', () => {
  const plan = palletPlan([item('A', 60), item('C', 50, small)]);
  assert.deepEqual(plan.pallets.map(p => [p.kind, p.cartons, p.rows[0].code]), [['intera', 54, 'A'], ['intera', 40, 'C'], ['strati', 10, 'C'], ['strati', 6, 'A']]);
  assert.equal(palletSummaryText(plan), '4 pedane: 2 intere + 1 da 10 + 1 da 6');
  assert.deepEqual(plan.defaultRule, ['A']);
});

test('resti che non stanno sotto il minimo degli strati: pedana nuova', () => {
  // 5 + 4 strati occupati con 6 strati per pedana: non stanno insieme.
  const plan = palletPlan([item('A', 45), item('B', 36)]);
  assert.deepEqual(plan.pallets.map(p => [p.kind, p.cartons]), [['strati', 45], ['strati', 36]]);
  // Con un articolo da 3 strati il minimo scende a 3: A (2 strati) + B (1 strato) ci stanno, un terzo no.
  const low = palletRule({ cartonsPerLayer: 9, layersPerPallet: 3 });
  const tight = palletPlan([item('A', 18, low), item('B', 9), item('C', 9)]);
  assert.deepEqual(tight.pallets.map(p => p.rows.map(r => r.code).join('+')), ['A+B', 'C']);
});

test('lotti nell’ordine dato (FEFO) e piano identico a ogni chiamata', () => {
  const items = [item('00123', [30, 50, 70])];
  const plan = palletPlan(items);
  assert.deepEqual(plan.pallets[0].rows.map(r => [r.lot, r.cartons]), [['261201', 30], ['261202', 24]]);
  assert.deepEqual(plan.pallets[1].rows.map(r => [r.lot, r.cartons]), [['261202', 26], ['261203', 28]]);
  assert.deepEqual(plan.pallets[2].rows.map(r => [r.lot, r.cartons]), [['261203', 42]]);
  assert.deepEqual(palletPlan(items), plan, 'stesso risultato a ogni chiamata');
  assert.equal(items[0].lots[0].cartons, 30, 'gli articoli passati non cambiano');
});

test('stesso articolo in più voci (A 30 + A 30): si somma prima di calcolare → 1 intera + 1 da 6', () => {
  const first = item('A', 30); const second = { ...item('A', 30), lots: [{ lotId: 'A-l2', lot: '261202', expiry: '2027-12-02', cartons: 30 }] };
  const plan = palletPlan([first, second]);
  assert.equal(palletSummaryText(plan), '2 pedane: 1 intera + 1 da 6');
  assert.deepEqual(plan.pallets.map(p => [p.kind, p.cartons]), [['intera', 54], ['strati', 6]]);
  assert.deepEqual(plan.pallets[0].rows.map(r => [r.lot, r.cartons]), [['261201', 30], ['261202', 24]], 'lotti nell’ordine delle voci');
  assert.deepEqual(plan.pallets[1].rows.map(r => [r.lot, r.cartons]), [['261202', 6]]);
  assert.deepEqual(plan.defaultRule, ['A'], 'un articolo, una volta sola');
  assert.equal(first.lots[0].cartons, 30, 'le voci passate non cambiano');
  // Stesso lotto in due voci: una riga sola per lotto e pedana.
  const same = palletPlan([item('A', 30), item('A', 30)]);
  assert.deepEqual(same.pallets.map(p => p.rows.map(r => [r.lotId, r.cartons])), [[['A-l1', 54]], [['A-l1', 6]]]);
  // Due articoli diversi con lo stesso codice restano separati: conta il productId (3 strati + 3 sciolti ciascuno, 4 + 4 > 6).
  assert.equal(palletSummaryText(palletPlan([item('A', 30), { ...item('A', 30), productId: 'p-altro' }])), '2 pedane: 1 da 30 + 1 da 30');
});

test('unità diverse da CRT: cartoni pieni e sciolti', () => {
  assert.deepEqual(cartonsOf({ unit: 'CRT', unitsPerBox: 1 }, 54), { cartons: 54, loose: 0 });
  assert.deepEqual(cartonsOf({ unit: 'pezzi', unitsPerBox: 12 }, 100), { cartons: 8, loose: 4 });
  assert.deepEqual(cartonsOf({ unit: 'pezzi', unitsPerBox: 1 }, 7), { cartons: 7, loose: 0 });
});

test('scheda articolo: la pedana si manda solo per i prodotti finiti, per gli altri tipi vuota (revisore anagrafiche, 11/12/2026)', () => {
  assert.deepEqual(palletInput('finished', '8', '5'), { cartonsPerLayer: 8, layersPerPallet: 5 });
  assert.deepEqual(palletInput('finished', ' ', ''), { cartonsPerLayer: null, layersPerPallet: null }, 'vuoto = regola di base');
  assert.deepEqual(palletInput('raw', '8', '5'), { cartonsPerLayer: null, layersPerPallet: null }, 'materia prima: i valori scritti prima non si mandano');
  assert.deepEqual(palletInput('packaging', '8', '5'), { cartonsPerLayer: null, layersPerPallet: null });
});
