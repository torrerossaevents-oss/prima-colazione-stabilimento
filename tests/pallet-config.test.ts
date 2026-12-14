/** Configuratore delle pedane (Teo, 11/12/2026): proposta, piano delle pedane scelte, uscite e gruppi. Solo dati PROVA. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderPalletNeed, type Action, type State } from '../lib/domain.ts';
import { palletPlan, palletSummaryText } from '../lib/pallet-plan.ts';
import { addItem, addPallet, newOrderNeed, palletHeadText, collectPalletErrors, configuredPlan, groupPalletPlan, itemsOfOrder, orderPalletsInfo, placeRemaining, proposeOrderPallets, remaining, shipmentPalletPlan } from '../lib/pallet-config.ts';

let seq = 0;
const NOW = '2026-12-11T09:00:00.000Z';
const act = (s: State, a: Action) => applyAction(s, a, { now: NOW, id: () => `id-${++seq}`, legacyDispatch: true });
const pid = (s: State, code: string) => s.products.find(p => p.code === code)!.id;
const lotId = (s: State, code: string) => s.lots.find(l => l.code === code)!.id;

/** 101: due lotti (261201 scade prima, 30 CRT; 261202, 200 CRT). 102: un lotto. */
function base(): State {
  let s = initialState();
  for (const code of ['101', '102']) s = act(s, { type: 'product.add', product: { code, name: `Articolo ${code} PROVA`, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, '101'), code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 200 } });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, '101'), code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 30 } });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, '102'), code: '261203', expiry: '2027-12-03', area: 'Cella PROVA', quantity: 200 } });
  return s;
}
const order = (s: State, lines: [string, number][], customer = 'Market PROVA Bianchi') => act(s, { type: 'order.create', order: { customer, delivery: 'ritira', lines: lines.map(([code, quantity]) => ({ productId: pid(s, code), quantity })) } });
const p = (s: State, ...items: [string, number][]) => ({ items: items.map(([code, cartons]) => ({ productId: pid(s, code), cartons })) });

test('la proposta è uguale a palletPlan: 150 cartoni → 2 intere + 1 da 42', () => {
  let s = base();
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, '102'), code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 100 } });
  s = order(s, [['102', 150]]);
  const o = s.orders.at(-1)!;
  const proposal = proposeOrderPallets(s, orderPalletNeed(s, o));
  assert.deepEqual(proposal, [p(s, ['102', 54]), p(s, ['102', 54]), p(s, ['102', 42])]);
  const plan = palletPlan(itemsOfOrder(s, o, 'aperte'));
  assert.equal(palletSummaryText(plan), '3 pedane: 2 intere + 1 da 42');
  assert.deepEqual(plan.pallets.map(x => x.cartons), proposal.map(x => x.items[0].cartons), 'stessa proposta di schermo e carta');
  const info = orderPalletsInfo(s, o);
  assert.equal(info.source, 'automatiche'); assert.equal(info.stale, false);
});

test('configuredPlan: i lotti FEFO riempiono le pedane scelte nell’ordine del numero, uguale a ogni chiamata', () => {
  let s = base();
  s = order(s, [['101', 72], ['102', 18]]);
  const o = s.orders.at(-1)!;
  const items = itemsOfOrder(s, o, 'aperte');
  assert.deepEqual(items[0].lots.map(l => l.lot), ['261201', '261202'], 'lotti per scadenza');
  const chosen = [p(s, ['101', 54]), p(s, ['101', 18], ['102', 18])];
  const plan = configuredPlan(s, chosen, items);
  assert.deepEqual(plan.pallets.map(x => [x.index, x.kind, x.cartons]), [[1, 'intera', 54], [2, 'mista', 36]]);
  assert.deepEqual(plan.pallets[0].rows.map(r => [r.lot, r.cartons]), [['261201', 30], ['261202', 24]], 'pedana 1: prima il lotto che scade prima');
  assert.deepEqual(plan.pallets[1].rows.map(r => [r.code, r.lot, r.cartons]), [['101', '261202', 18], ['102', '261203', 18]]);
  assert.deepEqual(plan.pallets[1].layers, [{ code: '101', cartons: 9, full: true }, { code: '101', cartons: 9, full: true }, { code: '102', cartons: 9, full: true }, { code: '102', cartons: 9, full: true }]);
  assert.equal(plan.count, 2); assert.equal(plan.full, 1); assert.equal(plan.cartons, 90); assert.deepEqual(plan.defaultRule, ['101', '102']);
  assert.deepEqual(configuredPlan(s, chosen, items), plan, 'stesso risultato a ogni chiamata');
});

test('configuredPlan: gli sciolti vanno in cima, insieme, in strati misti', () => {
  let s = base();
  s = order(s, [['101', 20], ['102', 13]]);
  const plan = configuredPlan(s, [p(s, ['101', 20], ['102', 13])], itemsOfOrder(s, s.orders.at(-1)!, 'aperte'));
  assert.deepEqual(plan.pallets[0].layers, [{ code: '101', cartons: 9, full: true }, { code: '101', cartons: 9, full: true }, { code: '102', cartons: 9, full: true }, { code: '101', cartons: 2, full: false }, { code: '102', cartons: 4, full: false }]);
  assert.equal(plan.loose, 6); assert.equal(plan.pallets[0].kind, 'mista');
  const one = configuredPlan(s, [p(s, ['101', 20]), p(s, ['102', 13])], itemsOfOrder(s, s.orders.at(-1)!, 'aperte'));
  assert.deepEqual(one.pallets.map(x => x.kind), ['strati', 'strati']);
});

test('shipmentPalletPlan: scelte, automatiche, da rifare dopo un’uscita parziale e dopo un pronto ridotto', () => {
  let s = base();
  s = order(s, [['101', 72], ['102', 18]]);
  const id = s.orders.at(-1)!.id;
  const get = () => s.orders.find(o => o.id === id)!;
  const auto = shipmentPalletPlan(s, get(), itemsOfOrder(s, get(), 'aperte'));
  assert.equal(auto.source, 'automatiche'); assert.equal(auto.stale, false);
  s = act(s, { type: 'order.pallets', orderId: id, pallets: [p(s, ['101', 54]), p(s, ['101', 18], ['102', 18])] });
  const chosen = shipmentPalletPlan(s, get(), itemsOfOrder(s, get(), 'aperte'));
  assert.equal(chosen.source, 'scelte'); assert.equal(chosen.stale, false); assert.equal(chosen.plan.pallets[1].kind, 'mista');
  // Pronto con tutto: le scelte valgono anche per l'uscita.
  const all = get().lines.map(l => ({ lotId: l.lotId, quantity: l.quantity }));
  const ready = act(s, { type: 'order.prepare', orderId: id, lines: all });
  const readyOrder = ready.orders.find(o => o.id === id)!;
  assert.equal(shipmentPalletPlan(ready, readyOrder, itemsOfOrder(ready, readyOrder, 'pronto')).source, 'scelte');
  // Pronto ridotto: 102 solo 10 su 18 → automatiche, da rifare.
  const reduced = act(s, { type: 'order.prepare', orderId: id, lines: all.map(l => l.lotId === lotId(s, '261203') ? { ...l, quantity: 10, reason: 'mancano' as const } : l) });
  const r = reduced.orders.find(o => o.id === id)!;
  const afterReduced = shipmentPalletPlan(reduced, r, itemsOfOrder(reduced, r, 'pronto'));
  assert.equal(afterReduced.source, 'automatiche'); assert.equal(afterReduced.stale, true);
  assert.equal(afterReduced.plan.cartons, 82);
  // Uscita parziale: dopo la partenza restano 8 di 102 → le scelte non valgono più per il residuo.
  const sent = act(reduced, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 1' });
  const left = sent.orders.find(o => o.id === id)!;
  assert.equal(left.status, 'partial');
  const afterPartial = shipmentPalletPlan(sent, left, itemsOfOrder(sent, left, 'aperte'));
  assert.equal(afterPartial.stale, true); assert.equal(afterPartial.plan.cartons, 8);
  assert.deepEqual(orderPalletsInfo(sent, left).stale, true, 'la scheda dell’ordine dice «Pedane da rifare»');
  assert.deepEqual(left.pallets, get().pallets, 'nessuno cancella le pedane scelte da solo');
});

test('groupPalletPlan: un ordine con pedane scelte e uno automatico dello stesso cliente, numerazione 1..N', () => {
  let s = base();
  s = order(s, [['101', 72], ['102', 18]]);
  const a = s.orders.at(-1)!.id;
  s = order(s, [['102', 60]]);
  const b = s.orders.at(-1)!.id;
  s = act(s, { type: 'order.pallets', orderId: a, pallets: [p(s, ['101', 54]), p(s, ['101', 18], ['102', 18])] });
  const orders = [a, b].map(id => s.orders.find(o => o.id === id)!);
  const { plan, stale } = groupPalletPlan(s, orders, o => itemsOfOrder(s, o, 'aperte'));
  assert.deepEqual(stale, []);
  assert.deepEqual(plan.pallets.map(x => [x.index, x.kind, x.cartons]), [[1, 'intera', 54], [2, 'mista', 36], [3, 'intera', 54], [4, 'strati', 6]]);
  assert.equal(plan.count, 4); assert.equal(plan.full, 2); assert.equal(plan.cartons, 150);
});

test('collectPalletErrors restituisce tutti gli errori con i testi del server; bozza: codice, cartoni proposti, ancora da mettere', () => {
  let s = base();
  s = order(s, [['101', 72], ['102', 30]]);
  const need = orderPalletNeed(s, s.orders.at(-1)!);
  const draft = [p(s, ['101', 60]), { items: [] }, p(s, ['102', 18])];
  assert.deepEqual(collectPalletErrors(s, need, draft).map(e => e.text), [
    'Pedana 2 è vuota: toglila o mettici dei cartoni.',
    'Pedana 1: 60 cartoni, il massimo è 54 (9 × 6).',
    'Mancano 12 CRT di 101: non sono su nessuna pedana.',
    'Mancano 12 CRT di 102: non sono su nessuna pedana.',
  ]);
  assert.deepEqual(collectPalletErrors(s, need, draft).map(e => e.pallet), [2, 1, undefined, undefined]);
  // Invio con il codice: propone i cartoni ancora da mettere, al massimo quanti ne stanno.
  const fixed = [p(s, ['101', 54])];
  const more = addItem(s, need, addPallet(fixed), 1, ' 102 ');
  assert.deepEqual(more.draft[1], p(s, ['102', 30]));
  const full = addItem(s, need, more.draft, 1, '101');
  assert.deepEqual(full.draft[1], p(s, ['102', 30], ['101', 18]), '101: 18 ancora da mettere, ci stanno 24');
  assert.equal(addItem(s, need, fixed, 0, '105X').error, 'Nessun articolo dell\'ordine con il codice «105X».');
  assert.deepEqual(remaining(need, fixed), [{ productId: pid(s, '101'), code: '101', cartons: 18 }, { productId: pid(s, '102'), code: '102', cartons: 30 }]);
  const placed = placeRemaining(s, need, fixed, pid(s, '102'));
  assert.deepEqual(placed.at(-1), p(s, ['102', 30]));
  assert.deepEqual(collectPalletErrors(s, need, full.draft), []);
});

test('nuovo ordine: bisogno dalle righe scritte uguale a quello del server (lotti FEFO e da produrre); testa della sezione', () => {
  const s = base();
  const need = newOrderNeed(s, [{ productId: pid(s, '101'), quantity: 250 }, { productId: pid(s, '102'), quantity: 18 }, { productId: '', quantity: 3 }], '2026-12-11');
  assert.deepEqual([...need].map(([, n]) => [n.code, n.cartons]), [['101', 250], ['102', 18]], '230 in cella + 20 da produrre');
  const created = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', waitAll: false, lines: [{ productId: pid(s, '101'), quantity: 250 }, { productId: pid(s, '102'), quantity: 18 }] } });
  assert.deepEqual([...orderPalletNeed(created, created.orders.at(-1)!)], [...need]);
  assert.equal(palletHeadText(s, [p(s, ['101', 54]), p(s, ['101', 54]), p(s, ['101', 18], ['102', 18])]), '3 pedane: 2 intere + 1 mista da 36');
  assert.equal(palletHeadText(s, [p(s, ['101', 20])]), '1 pedana: 1 da 20');
  assert.equal(palletHeadText(s, []), 'nessuna pedana');
});

test('scheda e uscita dicono la stessa cosa: pronto ridotto prima della partenza → «Pedane da rifare» e automatiche', () => {
  let s = base();
  s = order(s, [['101', 18], ['102', 18]]);
  const id = s.orders.at(-1)!.id;
  s = act(s, { type: 'order.pallets', orderId: id, pallets: [p(s, ['101', 18], ['102', 18])] });
  const before = s.orders.find(o => o.id === id)!;
  assert.deepEqual([orderPalletsInfo(s, before).source, orderPalletsInfo(s, before).stale], ['scelte', false]);
  const lines = before.lines.map(l => l.lotId === lotId(s, '261201') ? { lotId: l.lotId, quantity: 10, reason: 'mancano' as const } : { lotId: l.lotId, quantity: l.quantity });
  const reduced = act(s, { type: 'order.prepare', orderId: id, lines });
  const r = reduced.orders.find(o => o.id === id)!;
  assert.equal(r.status, 'prepared');
  const card = orderPalletsInfo(reduced, r);
  const exit = shipmentPalletPlan(reduced, r, itemsOfOrder(reduced, r, 'pronto'));
  assert.equal(card.stale, true, 'la scheda dice «Pedane da rifare» già prima della partenza');
  assert.equal(card.source, 'automatiche');
  assert.deepEqual([card.source, card.stale], [exit.source, exit.stale], 'scheda e uscita uguali');
  assert.equal(card.pallets.reduce((t, x) => t + x.items.reduce((u, i) => u + i.cartons, 0), 0), 28, 'la scheda mostra le pedane del pronto (10 + 18)');
  assert.deepEqual(r.pallets, before.pallets, 'nessuno cancella le pedane scelte da solo');
  // Pronto con tutto: le scelte valgono ancora, uguali nei due punti.
  const ready = act(s, { type: 'order.prepare', orderId: id, lines: before.lines.map(l => ({ lotId: l.lotId, quantity: l.quantity })) });
  const ro = ready.orders.find(o => o.id === id)!;
  assert.deepEqual([orderPalletsInfo(ready, ro).source, orderPalletsInfo(ready, ro).stale], ['scelte', false]);
  assert.equal(shipmentPalletPlan(ready, ro, itemsOfOrder(ready, ro, 'pronto')).source, 'scelte');
});

test('da produrre: le pedane scelte comprendono il da produrre; scheda e uscita uguali prima del pronto, dopo la produzione e dopo un pronto senza il da produrre', () => {
  let s = base();
  // 102: 200 in cella, ne servono 210 → 10 da produrre.
  s = act(s, { type: 'order.create', order: { customer: 'Market PROVA Bianchi', delivery: 'ritira', waitAll: true, lines: [{ productId: pid(s, '102'), quantity: 210 }] } });
  const id = s.orders.at(-1)!.id;
  const get = (st: State) => st.orders.find(o => o.id === id)!;
  assert.equal(get(s).toProduce?.[0].quantity, 10);
  const chosen = [p(s, ['102', 54]), p(s, ['102', 54]), p(s, ['102', 54]), p(s, ['102', 30]), p(s, ['102', 18])];
  s = act(s, { type: 'order.pallets', orderId: id, pallets: chosen });
  const items = itemsOfOrder(s, get(s), 'aperte');
  assert.deepEqual(items[0].lots.map(l => [l.lot, l.cartons]), [['261203', 200], ['', 10]], 'il da produrre è un lotto senza codice, in fondo');
  const card = orderPalletsInfo(s, get(s));
  const exit = shipmentPalletPlan(s, get(s), items);
  assert.deepEqual([card.source, card.stale], ['scelte', false]);
  assert.deepEqual([exit.source, exit.stale], ['scelte', false], 'l’uscita usa le pedane scelte, non le dà da rifare');
  assert.deepEqual(exit.plan.pallets[4].rows.map(r => [r.lot, r.cartons]), [['261203', 8], ['', 10]], 'l’ultima pedana: 8 dal lotto e 10 da produrre');
  const group = groupPalletPlan(s, [get(s)], o => itemsOfOrder(s, o, 'aperte'));
  assert.deepEqual(group.stale, []); assert.equal(group.plan.cartons, 210);
  // Arriva la produzione: il da produrre diventa una riga con lotto, i cartoni non cambiano → sempre scelte.
  const made = act(s, { type: 'lot.receive', lot: { productId: pid(s, '102'), code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 10 } });
  assert.equal(get(made).toProduce, undefined);
  assert.deepEqual([orderPalletsInfo(made, get(made)).source, orderPalletsInfo(made, get(made)).stale], ['scelte', false]);
  assert.equal(shipmentPalletPlan(made, get(made), itemsOfOrder(made, get(made), 'aperte')).source, 'scelte');
  // Pronto senza il da produrre (parte subito quello che c'è): automatiche e da rifare, nei due punti.
  const partial = act(s, { type: 'order.prepare', orderId: id, lines: get(s).lines.map(l => ({ lotId: l.lotId, quantity: l.quantity })), confirmPartial: true });
  const po = get(partial);
  const pcard = orderPalletsInfo(partial, po);
  const pexit = shipmentPalletPlan(partial, po, itemsOfOrder(partial, po, 'pronto'));
  assert.deepEqual([pcard.source, pcard.stale], ['automatiche', true]);
  assert.deepEqual([pexit.source, pexit.stale], ['automatiche', true]);
});

test('orderPalletsInfo e shipmentPalletPlan: stesso source e stesso stale su aperto, da produrre, pronto, pronto ridotto e parziale', () => {
  // Uscita: con il pronto i cartoni del pronto, prima del pronto e dopo un'uscita parziale quelli ancora da spedire.
  const same = (st: State, id: string, items: 'aperte' | 'pronto', expected: [string, boolean], where: string) => {
    const o = st.orders.find(x => x.id === id)!;
    const card = orderPalletsInfo(st, o);
    const exit = shipmentPalletPlan(st, o, itemsOfOrder(st, o, items));
    assert.deepEqual([card.source, card.stale], [exit.source, exit.stale], `${where}: scheda e uscita uguali`);
    assert.deepEqual([card.source, card.stale], expected, `${where}: ${expected.join(' ')}`);
  };
  for (const chosen of [true, false]) {
    const tag = chosen ? 'scelte' : 'automatiche';
    // Aperto: 101 × 72, 102 × 18.
    let s = base();
    s = order(s, [['101', 72], ['102', 18]]);
    const id = s.orders.at(-1)!.id;
    if (chosen) s = act(s, { type: 'order.pallets', orderId: id, pallets: [p(s, ['101', 54]), p(s, ['101', 18], ['102', 18])] });
    const get = (st: State) => st.orders.find(o => o.id === id)!;
    assert.equal(get(s).status, 'reserved');
    same(s, id, 'aperte', [tag, false], `aperto (${tag})`);
    // Pronto con tutto.
    const all = get(s).lines.map(l => ({ lotId: l.lotId, quantity: l.quantity }));
    const ready = act(s, { type: 'order.prepare', orderId: id, lines: all });
    assert.equal(get(ready).status, 'prepared');
    same(ready, id, 'pronto', [tag, false], `pronto (${tag})`);
    // Pronto ridotto: 102 solo 10 su 18.
    const reduced = act(s, { type: 'order.prepare', orderId: id, lines: all.map(l => l.lotId === lotId(s, '261203') ? { ...l, quantity: 10, reason: 'mancano' as const } : l) });
    assert.equal(get(reduced).status, 'prepared');
    same(reduced, id, 'pronto', ['automatiche', chosen], `pronto ridotto (${tag})`);
    // Parziale: dopo la partenza del pronto ridotto restano 8 di 102.
    const sent = act(reduced, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 1' });
    assert.equal(get(sent).status, 'partial');
    same(sent, id, 'aperte', ['automatiche', chosen], `parziale (${tag})`);

    // Con una parte da produrre: 102 × 210 con 200 in cella, aspetta tutto.
    let t = base();
    t = act(t, { type: 'order.create', order: { customer: 'Market PROVA Bianchi', delivery: 'ritira', waitAll: true, lines: [{ productId: pid(t, '102'), quantity: 210 }] } });
    const tid = t.orders.at(-1)!.id;
    assert.equal(t.orders.find(o => o.id === tid)!.toProduce?.[0].quantity, 10);
    if (chosen) t = act(t, { type: 'order.pallets', orderId: tid, pallets: [p(t, ['102', 54]), p(t, ['102', 54]), p(t, ['102', 54]), p(t, ['102', 48])] });
    same(t, tid, 'aperte', [tag, false], `da produrre (${tag})`);
  }
});

test('pronto ridotto: la finestra «Pedane» usa i cartoni del pronto come la scheda, e le pedane salvate non sono subito da rifare', () => {
  let s = base();
  s = order(s, [['101', 18], ['102', 18]]);
  const id = s.orders.at(-1)!.id;
  const get = (st: State) => st.orders.find(o => o.id === id)!;
  // Pronto ridotto: 101 solo 10 su 18 (il pronto ha 28 cartoni, le righe aperte ancora 36).
  const lines = get(s).lines.map(l => l.lotId === lotId(s, '261201') ? { lotId: l.lotId, quantity: 10, reason: 'mancano' as const } : { lotId: l.lotId, quantity: l.quantity });
  const reduced = act(s, { type: 'order.prepare', orderId: id, lines });
  assert.equal(get(reduced).status, 'prepared');
  const need = orderPalletNeed(reduced, get(reduced));
  assert.deepEqual([...need].map(([, n]) => [n.code, n.cartons]), [['101', 10], ['102', 18]], 'il bisogno è quello del pronto, non delle righe aperte');
  const card = orderPalletsInfo(reduced, get(reduced));
  assert.deepEqual(proposeOrderPallets(reduced, need), card.pallets, 'la finestra propone le stesse pedane della scheda');
  // Salvate dalla finestra: il server le accetta con la stessa regola e la scheda le usa, senza «da rifare».
  const saved = act(reduced, { type: 'order.pallets', orderId: id, pallets: proposeOrderPallets(reduced, need) });
  const after = orderPalletsInfo(saved, get(saved));
  assert.deepEqual([after.source, after.stale], ['scelte', false]);
  assert.equal(shipmentPalletPlan(saved, get(saved), itemsOfOrder(saved, get(saved), 'pronto')).source, 'scelte', 'anche l’uscita le usa');
  // Le pedane delle righe aperte (36 cartoni) su un pronto da 28 sono rifiutate.
  assert.throws(() => act(reduced, { type: 'order.pallets', orderId: id, pallets: [p(reduced, ['101', 18], ['102', 18])] }), /in più dell'ordine/);
  // Prima del pronto il bisogno resta quello delle righe aperte.
  assert.deepEqual([...orderPalletNeed(s, get(s))].map(([, n]) => n.cartons), [18, 18]);
});
