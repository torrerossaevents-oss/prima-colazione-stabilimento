/**
 * Correzioni minori dopo il «da produrre» (revisione del 07/12/2026): A56-1 (sblocco dell'articolo, decisione di Teo
 * «Sbloccalo da solo»), A56-2 e A56-3 (ordini di prima dall'archivio e «da produrre» malformato), F3 (lotti delle copie
 * del pronto), P1 (assegnazione agli ordini in attesa), UI-2 (stato in «Ordini e disponibilità»). Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, DomainError, initialState, orderLotIds, orderToProduceText, productLockReason, upgradeState, validateState, type Action, type Context, type Order, type Product, type State } from '../lib/domain.ts';
import { orderRow, partition, rehydrate } from '../lib/archive.ts';
import { orderDemand } from '../lib/order-demand.ts';
import { pickList } from '../lib/pick-list.ts';
import { parseState } from '../lib/server/workspace.ts';

const TODAY = '2026-12-07';
let seq = 0;
const act = (s: State, a: Action, extra: Partial<Context> = {}) => applyAction(s, a, { now: `${TODAY}T09:00:00.000Z`, id: () => `id-${++seq}`, legacyDispatch: true, ...extra });
/** Come il server tra un'operazione e l'altra: stato operativo dopo l'archiviazione, poi caricamento (upgradeState + validateState). */
const roundTrip = (s: State) => parseState(JSON.stringify(partition(s, TODAY).hot));
const product = (code: string) => ({ code, name: `Articolo ${code}`, kind: 'finished' as const, unit: 'CRT', unitsPerBox: 1, minStock: 0 });
const fieldsOf = (p: Product) => { const { id: _id, ...fields } = p; return fields; };
const changeUnit = (s: State, p: Product) => act(s, { type: 'product.update', productId: p.id, product: { ...fieldsOf(p), unit: 'PZ', unitsPerBox: 6 } });
const UNLOCKED_ONLY_BY_ORDER = /è da produrre nell’ordine aperto di .*finché l’ordine non è annullato; quando la merce viene prodotta restano bloccati per sempre/;
const LOCKED_FOREVER = /è già stato usato \(lotti, lavorazioni o un «da produrre»/;

test('A56-1: da produrre su un articolo senza merce: unità bloccata con l’ordine aperto, libera dopo l’annullamento, bloccata per sempre dopo un lotto', () => {
  let s = roundTrip(act(initialState(), { type: 'product.add', product: product('PROVA-31') }));
  const pid = s.products[0].id;
  s = roundTrip(act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', waitAll: true, lines: [{ productId: pid, quantity: 7 }] } }));
  assert.equal(s.products[0].inUse, undefined, 'il «da produrre» non accende inUse, nemmeno dopo il caricamento');
  assert.equal(productLockReason(s, s.products[0]), 'ordine');
  assert.throws(() => changeUnit(s, s.products[0]), UNLOCKED_ONLY_BY_ORDER);
  s = roundTrip(act(s, { type: 'order.cancel', orderId: s.orders[0].id, reason: 'Motivo PROVA' }));
  assert.equal(productLockReason(s, s.products[0]), null, 'ordine annullato: nessun blocco');
  const changed = roundTrip(changeUnit(s, s.products[0]));
  assert.deepEqual([changed.products[0].unit, changed.products[0].unitsPerBox], ['PZ', 6]);
  // Un lotto ricevuto blocca per sempre, anche quando il lotto è esaurito ed esce dallo stato operativo (archivio freddo).
  s = roundTrip(act(changed, { type: 'lot.receive', lot: { productId: pid, code: '261207', expiry: '2027-12-07', area: 'Cella PROVA', quantity: 4 } }));
  assert.equal(s.products[0].inUse, true);
  assert.throws(() => act(s, { type: 'product.update', productId: pid, product: { ...fieldsOf(s.products[0]), unit: 'CRT', unitsPerBox: 1 } }), LOCKED_FOREVER);
  s = act(s, { type: 'lot.consume', lotId: s.lots[0].id, quantity: 4, reason: 'Prova PROVA', responsible: 'Operatore PROVA' });
  const split = partition(s, TODAY);
  assert.equal(split.hot.lots.length, 0, 'il lotto esaurito va in archivio');
  s = parseState(JSON.stringify(split.hot));
  assert.equal(s.lots.length, 0);
  assert.throws(() => act(s, { type: 'product.update', productId: pid, product: { ...fieldsOf(s.products[0]), unit: 'CRT', unitsPerBox: 1 } }), LOCKED_FOREVER);
});

test('A56-1: stesso giro con ordine partito in parte e residuo annullato', () => {
  let s = act(initialState(), { type: 'product.add', product: product('PROVA-32') });
  s = act(s, { type: 'product.add', product: product('PROVA-33') });
  const [a, b] = s.products.map(p => p.id);
  s = roundTrip(act(s, { type: 'lot.receive', lot: { productId: a, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 10 } }));
  s = roundTrip(act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', waitAll: false, lines: [{ productId: a, quantity: 5 }, { productId: b, quantity: 4 }] } }));
  const id = s.orders[0].id;
  assert.equal(s.products[1].inUse, undefined);
  s = roundTrip(act(s, { type: 'order.prepare', orderId: id }));
  s = roundTrip(act(s, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 1' }));
  assert.equal(s.orders[0].status, 'partial', 'partito il disponibile, resta il da produrre');
  assert.throws(() => changeUnit(s, s.products[1]), UNLOCKED_ONLY_BY_ORDER);
  assert.throws(() => changeUnit(s, s.products[0]), LOCKED_FOREVER, 'l’articolo partito ha un lotto: bloccato per sempre');
  s = roundTrip(act(s, { type: 'order.cancel', orderId: id, reason: 'Residuo PROVA' }));
  assert.equal(s.orders[0].status, 'cancelled');
  assert.deepEqual(s.orders[0].toProduce, [{ productId: b, quantity: 4, code: 'PROVA-33', unit: 'CRT' }], 'il «da produrre» annullato resta scritto nell’ordine, con codice e unità di allora');
  s = roundTrip(changeUnit(s, s.products[1]));
  assert.equal(s.products[1].unit, 'PZ');
  s = roundTrip(act(s, { type: 'lot.receive', lot: { productId: b, code: '261207', expiry: '2027-12-07', area: 'Cella PROVA', quantity: 3 } }));
  assert.throws(() => act(s, { type: 'product.update', productId: b, product: { ...fieldsOf(s.products[1]), unit: 'CRT', unitsPerBox: 1 } }), LOCKED_FOREVER);
});

/** Ordine chiuso come partito ma con una parte «da produrre», come lo scriveva il programma di prima (f11112b). */
function legacyDispatched(): State {
  const s = initialState();
  s.products.push({ id: 'pa', code: 'PROVA-41', name: 'Articolo PROVA-41', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, inUse: true });
  s.lots.push({ id: 'la', productId: 'pa', code: '261101', expiry: '2027-11-01', area: 'Cella PROVA', quantity: 0, blocked: 0 });
  s.areas = ['Cella PROVA'];
  s.orders.push({ id: 'oa', customer: 'Bar PROVA', destination: 'Ritira', delivery: 'ritira', status: 'dispatched', lines: [{ lotId: 'la', quantity: 6, shipped: 6 }],
    documents: [{ reference: 'DDT PROVA 9', at: '2026-10-01T09:00:00.000Z', quantities: [{ lotId: 'la', quantity: 6 }] }], documentRef: 'DDT PROVA 9', closedAt: '2026-10-01T09:00:00.000Z',
    toProduce: [{ productId: 'pa', quantity: 2 }], waitAll: false });
  return s;
}

test('A56-2: un ordine di prima che torna dall’archivio freddo riceve la stessa pulizia del caricamento', () => {
  const old = legacyDispatched();
  const cold = orderRow(old.orders[0]);
  const hot = { ...old, orders: [] as Order[] };
  validateState(hot);
  const back = rehydrate(hot, [cold, { kind: 'lot' as const, payload: JSON.stringify(old.lots[0]) }]);
  assert.equal(back.orders[0].toProduce, undefined);
  assert.equal(back.orders[0].cancelNote, upgradeState(old).orders[0].cancelNote, 'stessa nota del caricamento');
  validateState(back);
  // Con il documento di una fattura arrivata dopo, l'ordine si salva (prima: «Archivio non valido»).
  const linked = act(back, { type: 'order.document', orderId: 'oa', documentRef: 'FATTURA PROVA 9' });
  assert.equal(linked.orders[0].documents.at(-1)!.reference, 'FATTURA PROVA 9');
  assert.equal(linked.lots[0].quantity, 0, 'nessuno scarico in più');
});

test('A56-3: «da produrre» malformato in un ordine partito → errore di archivio (422), non un errore del programma', () => {
  for (const bad of ['x', {}, [null], [{ productId: 'pa', quantity: '3' }], [{ quantity: 2 }]]) {
    const s = legacyDispatched(); (s.orders[0] as unknown as { toProduce: unknown }).toProduce = bad;
    assert.throws(() => parseState(JSON.stringify(s)), (e: unknown) => e instanceof DomainError && /Archivio non valido|Quantità da produrre/.test(e.message), JSON.stringify(bad));
  }
});

test('A56-3: la nota del caricamento resta entro 300 caratteri e finisce con «…» se l’elenco è lungo; idempotente', () => {
  const many = legacyDispatched();
  for (let i = 0; i < 349; i++) many.products.push({ id: `p${i}`, code: `PROVA-${1000 + i}`, name: 'Articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 });
  many.orders[0].toProduce = many.products.map(p => ({ productId: p.id, quantity: 1 }));
  const up = upgradeState(many); const note = up.orders[0].cancelNote!;
  assert.equal(note.length, 300); assert.ok(note.endsWith('…')); assert.match(note, /^Da produrre annullato al caricamento/);
  validateState(up); assert.deepEqual(upgradeState(up), up);
  const noted = legacyDispatched(); noted.orders[0].cancelNote = 'M'.repeat(300);
  const n2 = upgradeState(noted).orders[0].cancelNote!;
  assert.equal(n2.length, 300); assert.ok(n2.startsWith('M'.repeat(299))); assert.ok(n2.endsWith('…'));
  const short = upgradeState(legacyDispatched()).orders[0].cancelNote!;
  assert.equal(short, 'Da produrre annullato al caricamento (ordine chiuso dal programma di prima): PROVA-41 2 CRT', 'nota corta: intera, senza «…»');
});

test('F3: il lotto di una copia del pronto («mancavano 3») resta nello stato operativo anche se non è più nelle righe', () => {
  let s = act(initialState(), { type: 'product.add', product: product('PROVA-51') });
  s = act(s, { type: 'product.add', product: product('PROVA-52') });
  const [a, b] = s.products.map(p => p.id);
  s = act(s, { type: 'lot.receive', lot: { productId: a, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 5 } });
  s = act(s, { type: 'lot.receive', lot: { productId: b, code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 3 } });
  s = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', lines: [{ productId: a, quantity: 5 }, { productId: b, quantity: 3 }] } });
  const id = s.orders[0].id; const [la, lb] = s.lots.map(l => l.id);
  s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: la, quantity: 5 }, { lotId: lb, quantity: 0, reason: 'mancano' }] });
  s = act(s, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 1' });
  // In cella non c'erano: la rettifica porta il lotto a 0 e la riga torna «da produrre» (la riga del lotto sparisce).
  s = act(s, { type: 'lot.adjust', lotId: lb, delta: -3, reason: 'Riconteggio PROVA', responsible: 'Operatore PROVA' });
  assert.equal(s.orders[0].lines.some(l => l.lotId === lb), false);
  assert.deepEqual(orderLotIds(s.orders[0]).sort(), [la, lb].sort());
  const { hot, rows } = partition(s, TODAY);
  assert.ok(hot.lots.some(l => l.id === lb), 'il lotto della copia del pronto resta');
  assert.equal(rows.some(r => r.kind === 'lot' && r.id === lb), false);
  validateState(parseState(JSON.stringify(hot)));
});

test('P1: con merce scarsa gli ordini in attesa non prendono la stessa merce due volte; prima la data più vicina', () => {
  let s = act(initialState(), { type: 'product.add', product: product('PROVA-61') });
  s = act(s, { type: 'product.add', product: product('PROVA-62') });
  const [a, other] = s.products.map(p => p.id);
  s = act(s, { type: 'order.create', order: { customer: 'Senza data PROVA', delivery: 'ritira', waitAll: true, lines: [{ productId: a, quantity: 3 }] } });
  s = act(s, { type: 'order.create', order: { customer: 'Con data PROVA', delivery: 'ritira', date: '2026-12-09', waitAll: true, lines: [{ productId: a, quantity: 3 }] } });
  // Merce di un altro articolo: nessuna assegnazione, nessun errore.
  s = act(s, { type: 'lot.receive', lot: { productId: other, code: '261207', expiry: '2027-12-07', area: 'Cella PROVA', quantity: 9 } });
  assert.deepEqual(s.orders.map(o => o.lines.length), [0, 0]);
  s = act(s, { type: 'lot.receive', lot: { productId: a, code: '261207', expiry: '2027-12-07', area: 'Cella PROVA', quantity: 4 } });
  const [undated, dated] = s.orders;
  assert.deepEqual(dated.lines.map(l => l.quantity), [3]); assert.equal(dated.toProduce, undefined);
  assert.deepEqual(undated.lines.map(l => l.quantity), [1]); assert.deepEqual(undated.toProduce, [{ productId: a, quantity: 2 }]);
  validateState(s);
  // Due lotti, uno che scade prima della data consigliata: l'ordine con la data aspetta, quello senza data lo prende.
  let t = act(initialState(), { type: 'product.add', product: product('PROVA-63') });
  const p = t.products[0].id;
  t = act(t, { type: 'order.create', order: { customer: 'Con data PROVA', delivery: 'ritira', date: '2026-12-20', waitAll: true, lines: [{ productId: p, quantity: 2 }] } });
  t = act(t, { type: 'order.create', order: { customer: 'Senza data PROVA', delivery: 'ritira', waitAll: true, lines: [{ productId: p, quantity: 2 }] } });
  t = act(t, { type: 'lot.receive', lot: { productId: p, code: '261101', expiry: '2026-12-15', area: 'Cella PROVA', quantity: 2 } });
  assert.deepEqual(t.orders.map(o => o.lines.reduce((n, l) => n + l.quantity, 0)), [0, 2]);
  validateState(t);
});

test('UI-2: in «Ordini e disponibilità» un ordine in attesa di produzione non è «Da preparare»', () => {
  let s = act(initialState(), { type: 'product.add', product: product('PROVA-71') });
  const pid = s.products[0].id;
  s = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', waitAll: true, lines: [{ productId: pid, quantity: 4 }] } });
  const row = orderDemand(s, TODAY).find(r => r.productId === pid)!;
  assert.deepEqual(row.ordini.map(o => [o.cliente, o.stato, o.daProdurre]), [['Bar PROVA', 'In attesa di produzione', 4]]);
});

test('P1: assegnazione fissata su un caso misto (stesso risultato del codice d2c993d, valori scritti a mano)', () => {
  const s = initialState();
  for (const [id, code] of [['pa', 'PROVA-A'], ['pb', 'PROVA-B'], ['pc', 'PROVA-C']]) s.products.push({ id, code, name: `Articolo ${code}`, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, inUse: true });
  s.areas = ['Cella PROVA'];
  const lot = (id: string, productId: string, code: string, expiry: string, quantity: number, blocked = 0) => s.lots.push({ id, productId, code, expiry, area: 'Cella PROVA', quantity, blocked });
  lot('a1', 'pa', '261210', '2027-01-10', 10, 2); // bloccato in parte: lo sblocco di 1 fa partire l'assegnazione
  lot('a2', 'pa', '261105', '2026-12-05', 5); // scaduto: mai assegnato
  lot('a3', 'pa', '261131', '2026-12-31', 6); // 4 già prenotati da r1
  lot('a4', 'pa', '270301', '2027-03-01', 4);
  lot('b1', 'pb', '261212', '2026-12-12', 8); // scade prima della data consigliata di w2
  lot('b2', 'pb', '270201', '2027-02-01', 3);
  const order = (id: string, extra: Partial<Order>) => s.orders.push({ id, customer: `Cliente PROVA ${id}`, destination: 'Ritira', delivery: 'ritira', status: 'reserved', lines: [], documents: [], ...extra });
  order('r1', { lines: [{ lotId: 'a3', quantity: 4, shipped: 0 }] });
  order('w1', { waitAll: true, toProduce: [{ productId: 'pa', quantity: 6 }, { productId: 'pc', quantity: 2 }] });
  order('w2', { waitAll: false, date: '2026-12-20', toProduce: [{ productId: 'pa', quantity: 5 }, { productId: 'pb', quantity: 6 }] });
  order('w3', { waitAll: true, date: '2026-12-09', toProduce: [{ productId: 'pa', quantity: 4 }, { productId: 'pb', quantity: 4 }] });
  order('w4', { waitAll: false, lines: [{ lotId: 'b1', quantity: 1, shipped: 0 }], toProduce: [{ productId: 'pb', quantity: 5 }] });
  validateState(s);
  const out = act(s, { type: 'lot.block', lotId: 'a1', blocked: 1 });
  assert.deepEqual(out.orders.map(o => [o.id, o.lines.map(l => [l.lotId, l.quantity]), o.toProduce ?? null]), [
    ['r1', [['a3', 4]], null],
    ['w1', [['a1', 2], ['a4', 4]], [{ productId: 'pc', quantity: 2 }]],
    ['w2', [['a1', 5], ['b2', 3]], [{ productId: 'pb', quantity: 3 }]],
    ['w3', [['a3', 2], ['a1', 2], ['b1', 4]], null],
    ['w4', [['b1', 4]], [{ productId: 'pb', quantity: 2 }]],
  ]);
});

test('Ordine annullato con «da produrre»: codice e unità di allora restano, anche se l’articolo sbloccato cambia', () => {
  let s = act(initialState(), { type: 'product.add', product: product('PROVA-91') });
  const pid = s.products[0].id;
  s = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', waitAll: true, lines: [{ productId: pid, quantity: 4 }] } });
  const open = s.orders[0];
  assert.equal(orderToProduceText(s.products, open), 'PROVA-91 4 CRT');
  s = act(s, { type: 'order.cancel', orderId: open.id, reason: 'Motivo PROVA' });
  assert.deepEqual(s.orders[0].toProduce, [{ productId: pid, quantity: 4, code: 'PROVA-91', unit: 'CRT' }]);
  s = act(s, { type: 'product.update', productId: pid, product: { ...fieldsOf(s.products[0]), code: 'PROVA-92', unit: 'PZ', unitsPerBox: 6 } });
  assert.deepEqual([s.products[0].code, s.products[0].unit], ['PROVA-92', 'PZ']);
  const check = (st: State) => {
    const o = st.orders[0];
    assert.equal(orderToProduceText(st.products, o), 'PROVA-91 4 CRT');
    assert.deepEqual(pickList(st, o, TODAY).toProduce.map(x => [x.code, x.quantity, x.unit]), [['PROVA-91', 4, 'CRT']]);
  };
  check(s);
  // Caricamento del server (upgradeState + validateState) e passaggio per l'archivio freddo: i campi restano.
  const loaded = parseState(JSON.stringify(s)); check(loaded);
  assert.deepEqual(upgradeState(loaded), loaded);
  const { hot, rows } = partition(s, '2027-02-01');
  assert.equal(hot.orders.length, 0, 'ordine chiuso da oltre 30 giorni: archiviato');
  const back = rehydrate(hot, rows.filter(r => r.kind === 'order'));
  validateState(back); check(back);
  // Un ordine aperto mostra sempre il catalogo; uno annullato di prima, senza copia, pure.
  const old = structuredClone(s); delete old.orders[0].toProduce![0].code; delete old.orders[0].toProduce![0].unit;
  validateState(old);
  assert.equal(orderToProduceText(old.products, old.orders[0]), 'PROVA-92 4 PZ');
  // Campi malformati: archivio non valido.
  const bad = structuredClone(s); (bad.orders[0].toProduce![0] as unknown as { unit: unknown }).unit = 3;
  assert.throws(() => validateState(bad), /Archivio non valido: articolo «da produrre»/);
});

test('Annullamento con un codice articolo lungo (ß diventa SS): la copia nel «da produrre» non ha limite di lunghezza', () => {
  const code = 'PROVA-' + 'ß'.repeat(74);
  let s = act(initialState(), { type: 'product.add', product: product(code) });
  const stored = s.products[0].code;
  assert.ok(stored.length > 80, `codice salvato di ${stored.length} caratteri`);
  s = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', waitAll: true, lines: [{ productId: s.products[0].id, quantity: 2 }] } });
  s = act(s, { type: 'order.cancel', orderId: s.orders[0].id, reason: 'Motivo PROVA' });
  assert.equal(s.orders[0].status, 'cancelled');
  assert.deepEqual(s.orders[0].toProduce, [{ productId: s.products[0].id, quantity: 2, code: stored, unit: 'CRT' }]);
  validateState(parseState(JSON.stringify(s)));
});
