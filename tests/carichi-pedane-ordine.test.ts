/**
 * Configuratore delle pedane nel nuovo ordine (decisione di Teo dell'11/12/2026: «metti il configuratore di pedane quando
 * fai l'ordine. per esempio se è un misto metti quali prodotti metti o solo il codice che lo trova»). Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderPalletNeed, orderPalletsText, orderSheetCode, reservationIndex, validateState, type Action, type State } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';

let seq = 0;
const NOW = '2026-12-11T09:00:00.000Z'; // 10:00 a Roma
const act = (s: State, a: Action) => applyAction(s, a, { now: NOW, id: () => `id-${++seq}` });

/** 101 e 102: pedana 9 × 6 = 54; 205: 8 × 5 = 40; 300: in pezzi da 12 per cartone. */
function base(): State {
  let s = initialState();
  const add = (code: string, extra: Record<string, unknown> = {}) => { s = act(s, { type: 'product.add', product: { code, name: `Articolo ${code} PROVA`, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, ...extra } }); };
  add('101'); add('102'); add('205', { cartonsPerLayer: 8, layersPerPallet: 5 }); add('300', { unit: 'PZ', unitsPerBox: 12 });
  for (const [code, lot, qty] of [['101', '261201', 200], ['102', '261202', 200], ['205', '261203', 100], ['300', '261204', 1000]] as const) {
    s = act(s, { type: 'lot.receive', lot: { productId: pid(s, code), code: lot, expiry: '2027-12-01', area: 'Cella PROVA', quantity: qty } });
  }
  return s;
}
const pid = (s: State, code: string) => s.products.find(p => p.code === code)!.id;
const head = { customer: 'Market PROVA Bianchi', delivery: 'ritira' as const };
const create = (s: State, lines: [string, number][], pallets?: unknown, extra: Record<string, unknown> = {}) =>
  act(s, { type: 'order.create', order: { ...head, ...extra, lines: lines.map(([code, quantity]) => ({ productId: pid(s, code), quantity })), ...(pallets === undefined ? {} : { pallets: pallets as never }) } });
const reject = (s: State, lines: [string, number][], pallets: unknown, message: string) => {
  const before = structuredClone(s);
  assert.throws(() => create(s, lines, pallets), (e: Error) => { assert.equal(e.message, message); return true; });
  assert.deepEqual(s, before, 'rifiutato: stato invariato');
};

test('order.create con pedane scelte: una mista 101 × 18 + 102 × 18 e una intera; dettaglio e nessun movimento', () => {
  let s = base();
  s = create(s, [['101', 72], ['102', 18]], [{ items: [{ productId: pid(s, '101'), cartons: 18 }, { productId: pid(s, '102'), cartons: 18 }] }, { items: [{ code: '101', cartons: 54 }] }]);
  const o = s.orders.at(-1)!;
  assert.deepEqual(o.pallets, [{ items: [{ productId: pid(s, '101'), cartons: 18 }, { productId: pid(s, '102'), cartons: 18 }] }, { items: [{ productId: pid(s, '101'), cartons: 54 }] }]);
  assert.equal(o.createdAt, NOW, 'createdAt sempre negli ordini nuovi');
  assert.match(s.audit.at(-1)!.detail, / Pedane scelte: 2 \(1 intera \+ 1 mista da 36\)\.$/);
  assert.deepEqual(s.audit.at(-1)!.moves ?? [], [], 'nessun movimento');
  assert.equal(orderPalletsText(s, o.pallets!, true), '2 (1 intera + 1 mista da 36: 101 × 18, 102 × 18)');
  validateState(s);
});

test('order.create senza pedane: proposta automatica (nessun campo), createdAt c’è; gli ordini di prima senza createdAt restano validi', () => {
  let s = base();
  s = create(s, [['101', 10]]);
  assert.equal(Object.hasOwn(s.orders.at(-1)!, 'pallets'), false);
  assert.equal(s.orders.at(-1)!.createdAt, NOW);
  const old = structuredClone(s); delete old.orders[0].createdAt;
  validateState(old);
  // Un ordine di prima si legge e riceve le pedane come gli altri.
  const after = act(old, { type: 'order.pallets', orderId: old.orders[0].id, pallets: [{ items: [{ code: '101', cartons: 10 }] }] });
  assert.equal(after.orders[0].createdAt, undefined, 'order.pallets non inventa la data di arrivo');
});

test('messaggi esatti del server, nell’ordine delle regole (regole_dominio V2 2)', () => {
  const s = base();
  const lines: [string, number][] = [['101', 72], ['102', 30], ['205', 16]];
  reject(s, lines, 'tre', 'Pedane non valide.');
  reject(s, lines, [{ items: 'x' }], 'Pedane non valide.');
  reject(s, lines, Array.from({ length: 100 }, () => ({ items: [{ code: '101', cartons: 1 }] })), 'Al massimo 99 pedane per ordine.');
  reject(s, lines, [{ items: [{ code: '101', cartons: 1 }] }, { items: [] }, { items: [] }, { items: Array.from({ length: 31 }, () => ({ code: '101', cartons: 1 })) }], 'Pedana 4: al massimo 30 articoli.');
  reject(s, lines, [{ items: [{ code: '101', cartons: 54 }] }, { items: [{ code: '105X', cartons: 3 }] }], 'Pedana 2: articolo «105X» non trovato. Scrivi il codice esatto.');
  reject(s, [['101', 10]], [{ items: [{ code: '101', cartons: 10 }] }, { items: [{ code: '205', cartons: 3 }] }], 'Pedana 2: 205 non è in questo ordine.');
  reject(s, lines, [{ items: [{ code: '101', cartons: 54 }] }, { items: [{ code: '101', cartons: 1.5 }] }], 'Pedana 2: cartoni di 101 da 1 in su.');
  reject(s, lines, [{ items: [{ code: '101', cartons: 54 }] }, { items: [{ code: '101', cartons: 0 }] }], 'Pedana 2: cartoni di 101 da 1 in su.');
  reject(s, lines, [{ items: [{ code: '101', cartons: 54 }] }, { items: [{ code: '102', cartons: 30 }] }, { items: [] }], 'Pedana 3 è vuota: toglila o mettici dei cartoni.');
  reject(s, lines, [{ items: [{ code: '101', cartons: 54 }, { code: '205', cartons: 16 }] }], 'Base diversa: 101 ha 9 cartoni per strato, 205 ne ha 8. Mettili su pedane separate.');
  reject(s, lines, [{ items: [{ code: '205', cartons: 16 }] }, { items: [{ code: '102', cartons: 30 }] }, { items: [{ code: '101', cartons: 12 }] }, { items: [{ code: '101', cartons: 60 }] }], 'Pedana 4: 60 cartoni, il massimo è 54 (9 × 6).');
  reject(s, lines, [{ items: [{ code: '101', cartons: 54 }] }, { items: [{ code: '101', cartons: 18 }, { code: '102', cartons: 18 }] }, { items: [{ code: '205', cartons: 16 }] }], 'Mancano 12 CRT di 102: non sono su nessuna pedana.');
  reject(s, lines, [{ items: [{ code: '101', cartons: 54 }] }, { items: [{ code: '101', cartons: 18 }, { code: '102', cartons: 36 }] }, { items: [{ code: '205', cartons: 16 }] }], "Pedane: 6 CRT di 102 in più dell'ordine. Togli 6 CRT.");
});

test('capienza con strati diversi: il minimo degli strati della pedana', () => {
  let s = base();
  s = act(s, { type: 'product.update', productId: pid(s, '102'), product: { ...s.products.find(p => p.code === '102')!, layersPerPallet: 3 } });
  reject(s, [['101', 30], ['102', 10]], [{ items: [{ code: '101', cartons: 20 }, { code: '102', cartons: 10 }] }, { items: [{ code: '101', cartons: 10 }] }], 'Pedana 1: 30 cartoni, il massimo è 27 (9 × 3).');
});

test('il codice al posto di productId: «101» trovato (spazi e minuscole non contano), «105X» no; stesso articolo due volte: sommato', () => {
  let s = base();
  s = create(s, [['101', 40]], [{ items: [{ code: ' 1 01 ', cartons: 25 }, { code: '101', cartons: 15 }] }]);
  assert.deepEqual(s.orders.at(-1)!.pallets, [{ items: [{ productId: pid(s, '101'), cartons: 40 }] }]);
  const t = act(base(), { type: 'product.add', product: { code: 'AB-7', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const u = act(t, { type: 'lot.receive', lot: { productId: pid(t, 'AB-7'), code: '261205', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 10 } });
  const v = create(u, [['AB-7', 5]], [{ items: [{ code: 'ab-7', cartons: 5 }] }]);
  assert.equal(v.orders.at(-1)!.pallets![0].items[0].productId, pid(v, 'AB-7'), 'minuscole uguali alle maiuscole');
  reject(base(), [['101', 5]], [{ items: [{ code: '105X', cartons: 5 }] }], 'Pedana 1: articolo «105X» non trovato. Scrivi il codice esatto.');
});

test('il da produrre entra nelle pedane; gli sciolti in pezzi no', () => {
  let s = base();
  // 101: 200 in cella, ne chiedo 230 → 30 da produrre. 300: 130 PZ da 12 = 10 cartoni + 10 sciolti.
  s = create(s, [['101', 230], ['300', 130]], undefined, { waitAll: false });
  const o = s.orders.at(-1)!;
  assert.equal(o.toProduce?.[0].quantity, 30);
  const need = orderPalletNeed(s, o);
  assert.deepEqual([...need], [[pid(s, '101'), { code: '101', cartons: 230, loose: 0 }], [pid(s, '300'), { code: '300', cartons: 10, loose: 10 }]]);
  const full = Array.from({ length: 4 }, () => ({ items: [{ code: '101', cartons: 54 }] }));
  const t = act(s, { type: 'order.pallets', orderId: o.id, pallets: [...full, { items: [{ code: '101', cartons: 14 }, { code: '300', cartons: 10 }] }] });
  assert.match(t.audit.at(-1)!.detail, /pedane scelte a mano: 5 \(4 intere \+ 1 mista da 24: 101 × 14, 300 × 10\)\./);
});

test('order.pallets: scelte, uguali rifiutate, null torna automatico, ordine chiuso rifiutato; nessun movimento né prenotazione, foglio invariato', () => {
  let s = base();
  s = create(s, [['101', 72], ['102', 18]]);
  const o = s.orders.at(-1)!;
  const sheet = orderSheetCode(o); const reserved = [...reservationIndex(s)];
  const chosen = [{ items: [{ code: '101', cartons: 54 }] }, { items: [{ code: '101', cartons: 18 }, { code: '102', cartons: 18 }] }];
  s = act(s, { type: 'order.pallets', orderId: o.id, pallets: chosen });
  assert.equal(s.audit.at(-1)!.detail, 'Ordine Market PROVA Bianchi: pedane scelte a mano: 2 (1 intera + 1 mista da 36: 101 × 18, 102 × 18).');
  assert.equal(s.audit.at(-1)!.action, 'order.pallets');
  assert.deepEqual(s.audit.at(-1)!.moves ?? [], []);
  assert.equal(orderSheetCode(s.orders.at(-1)!), sheet, 'codice del foglio invariato');
  assert.deepEqual([...reservationIndex(s)], reserved, 'prenotazioni invariate');
  const before = structuredClone(s);
  assert.throws(() => act(s, { type: 'order.pallets', orderId: o.id, pallets: chosen }), /^DomainError: Nessuna modifica: le pedane sono uguali a quelle salvate\.$/);
  assert.deepEqual(s, before);
  s = act(s, { type: 'order.pallets', orderId: o.id, pallets: null });
  assert.equal(s.audit.at(-1)!.detail, 'Ordine Market PROVA Bianchi: pedane di nuovo in automatico.');
  assert.equal(Object.hasOwn(s.orders.at(-1)!, 'pallets'), false);
  assert.throws(() => act(s, { type: 'order.pallets', orderId: o.id, pallets: null }), /Nessuna modifica/);
  s = act(s, { type: 'order.cancel', orderId: o.id, reason: 'Prova PROVA' });
  assert.throws(() => act(s, { type: 'order.pallets', orderId: o.id, pallets: chosen }), (e: Error) => e.message === "L'ordine è chiuso: le pedane non si cambiano.");
  validateState(s);
});

test('permessi: anche il laboratorio cambia le pedane', () => {
  assert.equal(canRecord('laboratorio', 'order.pallets'), true);
  assert.equal(canRecord('amministrazione', 'order.pallets'), true);
});

test('validateState: solo la forma delle pedane (nessun massimo)', () => {
  let s = base();
  s = create(s, [['101', 10]]);
  for (const bad of ['x', [{ items: 'x' }], [{ items: [{ productId: 7, cartons: 1 }] }], [{ items: [{ productId: 'p', cartons: 0 }] }], [{}]]) {
    const t = structuredClone(s); (t.orders[0] as { pallets?: unknown }).pallets = bad;
    assert.throws(() => validateState(t), /^DomainError: Archivio non valido: pedane di un ordine\.$/, JSON.stringify(bad));
  }
  const many = structuredClone(s); many.orders[0].pallets = Array.from({ length: 120 }, () => ({ items: [{ productId: pid(s, '101'), cartons: 999 }] }));
  validateState(many);
  const when = structuredClone(s); (when.orders[0] as { createdAt?: unknown }).createdAt = 5;
  assert.throws(() => validateState(when), /Archivio non valido: data di arrivo di un ordine\./);
});
