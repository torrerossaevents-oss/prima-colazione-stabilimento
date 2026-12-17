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
import { buildConfirm, buildLoad, emptyDraft, fillDraft, loadedOf, palletsBoxDraftOf, palletsDraftOf, proposeLoadPallets, seedDraft } from '../lib/load-confirm.ts';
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

/* ----- Campo «Cartoni» di «Pedane diverse dal foglio» (ricontrollo di chiusura, caso 5, 17/12/2026) -----
 * Il campo è in cartoni, come il foglio della pedana; il salvataggio torna ai pezzi come la proposta (l'ultimo cartone
 * incompleto del lotto porta solo i pezzi rimasti). Con 1 pezzo per cartone nulla cambia. */
const drafted = (s: State) => palletsBoxDraftOf(s, proposeLoadPallets(s, order(s), loaded(s)));

test('648 PZ da 12: «Pedane diverse» scrive 54 cartoni e salva 648 PZ', () => {
  const s = base([648]);
  const d = drafted(s);
  assert.deepEqual(d, [{ k: 'intera', r: [{ lotId: L1, q: '54' }] }]);
  const res = buildLoad(s, order(s), { vehicleId: 'v1', pallets: d }, loaded(s), TODAY);
  assert.deepEqual(res.problems, []);
  assert.deepEqual(res.warnings, []);
  assert.deepEqual(res.load!.pallets, [{ k: 'intera', r: [[L1, 648]] }]);
  assert.deepEqual(res.sums.map(x => [x.code, x.got, x.want, x.per]), [['261210', 54, 54, 12]]);
});

test('caso 5: l\'ufficio scrive i 54 cartoni del foglio, nessun «5 cartoni» né «54 invece di 648»', () => {
  const s = base([648]);
  const res = buildLoad(s, order(s), { vehicleId: 'v1', pallets: [{ k: 'intera', r: [{ lotId: L1, q: '54' }] }] }, loaded(s), TODAY);
  assert.deepEqual(res.problems, []);
  assert.deepEqual(res.warnings, []);
  assert.deepEqual(res.load!.pallets, [{ k: 'intera', r: [[L1, 648]] }]);
});

test('650 PZ = 55 cartoni: 54 + 1, l\'ultimo cartone con 2 PZ, come la proposta', () => {
  const s = base([650]);
  const d = drafted(s);
  assert.deepEqual(d, [{ k: 'intera', r: [{ lotId: L1, q: '54' }] }, { k: 'strati', r: [{ lotId: L1, q: '1' }] }]);
  const res = buildLoad(s, order(s), { vehicleId: 'v1', pallets: d }, loaded(s), TODAY);
  assert.deepEqual(res.problems, []);
  assert.deepEqual(res.load!.pallets, proposeLoadPallets(s, order(s), loaded(s)));
});

test('cartoni sbagliati: la frase dice i cartoni, non i pezzi', () => {
  const s = base([648]);
  const res = buildLoad(s, order(s), { vehicleId: 'v1', pallets: [{ k: 'intera', r: [{ lotId: L1, q: '53' }] }] }, loaded(s), TODAY);
  assert.deepEqual(res.problems, ['Le pedane non tornano con il carico confermato: 261210 53 invece di 54 cartoni.']);
  assert.equal(res.load, undefined);
});

test('«Correggi la conferma» con un articolo in confezioni: la bozza riparte in cartoni', () => {
  const s = base([650]);
  const { built } = buildConfirm(s, order(s), { ...fillDraft(emptyDraft(), order(s)), load: { vehicleId: 'v1' } }, 'amministrazione', TODAY);
  const after = applyAction(s, built!.action as Action, { now: NOW } as never);
  const seed = seedDraft(order(after).prepared!, after);
  assert.deepEqual(seed.load!.pallets, [{ k: 'intera', r: [{ lotId: L1, q: '54' }] }, { k: 'strati', r: [{ lotId: L1, q: '1' }] }]);
});

test('articolo in cartoni (1 per cartone): bozza e salvataggio identici a prima', () => {
  const s = base([60], 1);
  const prop = proposeLoadPallets(s, order(s), loaded(s));
  assert.deepEqual(palletsBoxDraftOf(s, prop), palletsDraftOf(prop));
  const res = buildLoad(s, order(s), { vehicleId: 'v1', pallets: [{ k: 'strati', r: [{ lotId: L1, q: '59' }] }] }, loaded(s), TODAY);
  assert.deepEqual(res.problems, ['Le pedane non tornano con il carico confermato: 261210 59 invece di 60.']);
  assert.deepEqual(res.sums.map(x => [x.got, x.want, x.per]), [[59, 60, undefined]]);
});

test('prova a caso, seme 20261217, 300 casi: campo in cartoni, salvataggio in pezzi', () => {
  let seed = 20261217;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 300; i++) {
    const upb = [1, 6, 12, 24][Math.floor(rnd() * 4)];
    const s = base([1 + Math.floor(rnd() * 150 * upb), rnd() < 0.4 ? 1 + Math.floor(rnd() * 60 * upb) : 0], upb, 400 * upb);
    const prop = proposeLoadPallets(s, order(s), loaded(s));
    const d = palletsBoxDraftOf(s, prop);
    if (upb === 1) assert.deepEqual(d, palletsDraftOf(prop), `caso ${i}: con 1 per cartone la bozza è quella di prima`);
    // Il foglio come proposto, scritto in cartoni: si salva uguale alla proposta.
    const same = buildLoad(s, order(s), { vehicleId: 'v1', pallets: d }, loaded(s), TODAY);
    assert.deepEqual(same.problems, [], `caso ${i}`);
    assert.deepEqual(same.load!.pallets, prop, `caso ${i}: salvato = proposta`);
    // Cartoni riscritti a caso (spostati fra pedane, uno in più o in meno): si salva solo se i cartoni per lotto tornano,
    // e allora i pezzi per lotto sono quelli delle righe e ogni riga ha almeno un pezzo.
    const moved = d.map(p => ({ k: p.k, r: p.r.map(x => ({ ...x, q: String(Math.max(1, Number(x.q) + Math.floor(rnd() * 3) - 1)) })) }));
    const boxes = new Map<string, number>(); for (const p of moved) for (const x of p.r) boxes.set(x.lotId, (boxes.get(x.lotId) ?? 0) + Number(x.q));
    const fits = [...loaded(s)].every(([id, q]) => boxes.get(id) === Math.ceil(q / upb));
    const res = buildLoad(s, order(s), { vehicleId: 'v1', pallets: moved }, loaded(s), TODAY);
    assert.equal(res.problems.length === 0, fits, `caso ${i}: ${res.problems.join(' ')}`);
    if (fits) {
      const got = new Map<string, number>(); for (const p of res.load!.pallets) for (const [id, q] of p.r) { assert.ok(q >= 1, `caso ${i}: riga vuota`); got.set(id, (got.get(id) ?? 0) + q); }
      assert.deepEqual(got, loaded(s), `caso ${i}: pezzi per lotto`);
      const after = applyAction(s, buildConfirm(s, order(s), { ...fillDraft(emptyDraft(), order(s)), load: { vehicleId: 'v1', pallets: moved } }, 'amministrazione', TODAY).built!.action as Action, { now: NOW } as never);
      assert.deepEqual(seedDraft(order(after).prepared!, after).load!.pallets, moved, `caso ${i}: «Correggi» riparte dai cartoni scritti`);
    }
  }
});

test('cartoni sbagliati su una pedana intera: l\'avviso conta i cartoni scritti (53), non 5', () => {
  const s = base([648]);
  const res = buildLoad(s, order(s), { vehicleId: 'v1', pallets: [{ k: 'intera', r: [{ lotId: L1, q: '53' }] }] }, loaded(s), TODAY);
  assert.deepEqual(res.warnings, ['P1 intera con 53 cartoni, la pedana di X-PROVA è di 54.']);
});
