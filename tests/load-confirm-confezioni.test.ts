/**
 * Conferma del carico con un articolo in confezioni (collaudo di chiusura, difetto 2, 17/12/2026): le righe sono in
 * pezzi, le pedane si contano in cartoni. 648 pezzi da 12 per cartone = 54 cartoni = 1 pedana intera, EPAL 1, nessun
 * avviso di posti del mezzo né di «intera con 648 cartoni». Le pedane restano scritte nell'unità delle righe (le somme
 * per lotto del dominio non cambiano). Più una prova a caso a seme fisso (300 casi): somme per lotto sempre uguali alle
 * righe, numero di pedane uguale a quello del piano in cartoni, mai una intera fuori regola nella proposta.
 * Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type State } from '../lib/domain.ts';
import { buildConfirm, buildLoad, emptyDraft, fillDraft, loadedOf, proposeLoadPallets } from '../lib/load-confirm.ts';
import { palletPlan, palletRule } from '../lib/pallet-plan.ts';

const NOW = '2026-12-15T09:00:00.000Z';
const TODAY = '2026-12-15';
const UUID = '7128f5f0-1111-4222-8333-944445555666';
const L1 = 'lot-l1', L2 = 'lot-l2';

function base(pieces: number[], upb = 12, perLot = 2000): State {
  const s = initialState();
  s.products.push({ id: 'px', code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'PZ', unitsPerBox: upb, minStock: 0 } as never);
  s.lots.push({ id: L1, productId: 'px', code: '261210', expiry: '2027-12-01', area: 'cella', quantity: perLot, blocked: 0 } as never);
  s.lots.push({ id: L2, productId: 'px', code: '261211', expiry: '2027-12-05', area: 'cella', quantity: perLot, blocked: 0 } as never);
  s.vehicles = [{ id: 'v1', name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-06', active: true }] as never;
  const lines = pieces.map((q, i) => ({ lotId: i ? L2 : L1, quantity: q, shipped: 0 })).filter(l => l.quantity > 0);
  s.orders.push({ id: UUID, customer: 'Bianchi PROVA', destination: 'Via Prova 1', status: 'reserved', delivery: 'noi', lines, documents: [] } as never);
  return s;
}
const order = (s: State) => s.orders.find(o => o.id === UUID)!;
const loaded = (s: State) => loadedOf({ lines: order(s).lines.map(l => ({ lotId: l.lotId, quantity: l.quantity - l.shipped })) });

test('648 pezzi da 12 per cartone = 1 pedana intera, EPAL 1, nessun avviso', () => {
  const s = base([648]);
  assert.deepEqual(proposeLoadPallets(s, order(s), loaded(s)), [{ k: 'intera', r: [[L1, 648]] }]);
  const res = buildLoad(s, order(s), { vehicleId: 'v1' }, loaded(s), TODAY);
  assert.equal(res.pallets.length, 1);
  assert.equal(res.epalOut, 1);
  assert.deepEqual(res.warnings, []);
  assert.deepEqual(res.problems, []);
});

test('650 pezzi = 55 cartoni: 1 intera da 54 cartoni (648 pezzi) + 1 resto con i 2 pezzi rimasti', () => {
  const s = base([650]);
  assert.deepEqual(proposeLoadPallets(s, order(s), loaded(s)), [{ k: 'intera', r: [[L1, 648]] }, { k: 'strati', r: [[L1, 2]] }]);
});

test('il dominio accetta la conferma e non scrive «intera con 648 cartoni»', () => {
  const s = base([648]);
  const { built, problems } = buildConfirm(s, order(s), { ...fillDraft(emptyDraft(), order(s)), load: { vehicleId: 'v1' } }, 'amministrazione', TODAY);
  assert.deepEqual(problems, []);
  const after = applyAction(s, built!.action as Action, { now: NOW } as never);
  const text = JSON.stringify(after);
  assert.ok(!/intera con 648/.test(text), 'nessun avviso falso nello storico');
  assert.ok(!/8 posti pedana/.test(text));
});

test('prova a caso, seme 20261217, 300 casi: somme per lotto uguali alle righe, pedane = piano in cartoni', () => {
  let seed = 20261217;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 300; i++) {
    const upb = [1, 6, 12, 24][Math.floor(rnd() * 4)];
    const pieces = [1 + Math.floor(rnd() * 200 * upb), rnd() < 0.4 ? Math.floor(rnd() * 80 * upb) : 0];
    const s = base(pieces, upb, 400 * upb);
    const pallets = proposeLoadPallets(s, order(s), loaded(s));
    const got = new Map<string, number>(); for (const p of pallets) for (const [id, q] of p.r) got.set(id, (got.get(id) ?? 0) + q);
    for (const [id, q] of loaded(s)) assert.equal(got.get(id), q, `caso ${i}: somma del lotto ${id}`);
    const rule = palletRule(s.products[0]);
    const cartons = [...loaded(s)].map(([id, q]) => ({ lotId: id, lot: id, expiry: '', cartons: Math.ceil(q / upb) }));
    assert.equal(pallets.length, palletPlan([{ productId: 'px', code: 'X-PROVA', rule, lots: cartons }]).count, `caso ${i}: numero di pedane`);
    for (const p of pallets) if (p.k === 'intera') assert.equal(p.r.reduce((t, [, q]) => t + Math.ceil(q / upb), 0), rule.perPallet, `caso ${i}: intera fuori regola`);
    const res = buildLoad(s, order(s), {}, loaded(s), TODAY);
    assert.deepEqual(res.problems, [], `caso ${i}`);
    assert.ok(!res.warnings.some(w => / intera con /.test(w)), `caso ${i}: ${res.warnings.join(' ')}`);
  }
});
