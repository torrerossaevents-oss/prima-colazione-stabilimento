/** Uscite parziali (metodo approvato da Teo il 02/12/2026): pronto con le quantità, partenza dal pronto, annulla pronto. Solo dati PROVA. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, nextShipmentNumber, orderShipments, orderToProduceTotal, preparedMissing, preparedOffPallet, reservedForLot, validateState, type Action, type Order, type State } from '../lib/domain.ts';
import { orderRow, archiveNeeds, partition } from '../lib/archive.ts';
import { asksCustomer, cellResidualText, pickBatch, pickList, pickPrintedCurrent, pickResidualText, pickRowLayout } from '../lib/pick-list.ts';
import { buildTrialState } from '../lib/trial.ts';
import { canRecord } from '../lib/permissions.ts';

let sequence = 0;
const now = '2026-12-03T09:00:00.000Z';
const today = '2026-12-03';
const act = (state: State, action: Action, at = now) => applyAction(state, action, { now: at, id: () => `id-${++sequence}`, legacyDispatch: true });

/** L'esempio di Teo: Bar PROVA Uno ritira; Cornetto 40, Treccia 20, Saccottino 30, tutto disponibile. */
function fixture(treccia = 20) {
  let s = initialState();
  for (const [code, name] of [['PROVA-11', 'Cornetto PROVA'], ['PROVA-12', 'Treccia PROVA'], ['PROVA-13', 'Saccottino PROVA']] as const)
    s = act(s, { type: 'product.add', product: { code, name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const [p11, p12, p13] = s.products;
  s = act(s, { type: 'lot.receive', lot: { productId: p11.id, code: '261120', expiry: '2027-11-20', area: 'Cella PROVA', quantity: 100 } });
  s = act(s, { type: 'lot.receive', lot: { productId: p12.id, code: '261121', expiry: '2027-11-21', area: 'Cella PROVA', quantity: treccia } });
  s = act(s, { type: 'lot.receive', lot: { productId: p13.id, code: '261125', expiry: '2027-11-25', area: 'Cella PROVA', quantity: 30 } });
  const [l11, l12, l13] = s.lots;
  s = act(s, { type: 'order.create', order: { customer: 'Bar PROVA Uno', delivery: 'ritira', lines: [{ lotId: l11.id, quantity: 40 }, { lotId: l12.id, quantity: 20 }, { lotId: l13.id, quantity: 30 }] } });
  return { s, id: s.orders[0].id, l11: l11.id, l12: l12.id, l13: l13.id };
}
const order = (s: State, id: string) => s.orders.find(o => o.id === id)!;
const shipped = (o: Order) => o.lines.reduce((t, l) => t + l.shipped, 0);
const open = (o: Order) => o.lines.reduce((t, l) => t + l.quantity - l.shipped, 0);
const stock = (s: State, lotId: string) => s.lots.find(l => l.id === lotId)!.quantity;

test('esempio di Teo: uscita 1 con 18 Saccottino per il cliente, uscita 2 con il residuo', () => {
  const f = fixture(); let s = f.s;
  // a. Pronto uscita 1: 40/20/18, Saccottino «il cliente ne vuole meno adesso».
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l12, quantity: 20 }, { lotId: f.l13, quantity: 18, reason: 'cliente' }] });
  let o = order(s, f.id);
  assert.equal(o.status, 'prepared');
  assert.equal(o.prepared!.n, 1);
  assert.deepEqual(o.prepared!.lines.map(l => [l.quantity, l.open]), [[40, 40], [20, 20], [18, 30]]);
  assert.deepEqual(preparedOffPallet(o.prepared!), [{ lotId: f.l13, quantity: 12 }]);
  assert.deepEqual(preparedMissing(o.prepared!), []);
  assert.deepEqual(s.audit.at(-1)!.moves ?? [], [], 'il pronto non muove merce');
  assert.equal(reservedForLot(s, f.l13), 30, 'prenotazioni invariate');
  assert.match(s.audit.at(-1)!.detail, /pronto per l’uscita 1, 78 su 90\. PROVA-13 lotto 261125: 18 su 30, il cliente ne vuole meno adesso\./);
  // b. Partenza senza quantità: scarica il pronto, motivo scritto dal server.
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  o = order(s, f.id);
  assert.equal(o.status, 'partial');
  assert.deepEqual([stock(s, f.l11), stock(s, f.l12), stock(s, f.l13)], [60, 0, 12]);
  assert.equal(o.prepared, undefined);
  assert.equal(o.documents[0].n, 1);
  assert.equal(o.documents[0].prepared!.n, 1);
  assert.match(o.documents[0].note!, /PROVA-13 lotto 261125: il cliente ne vuole meno adesso \(12\)/);
  assert.deepEqual([shipped(o), open(o)], [78, 12]);
  // c. Il residuo non parte senza pronto.
  assert.throws(() => act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 15' }), /Prepara/);
  // d. Uscita 2 con i 12 rimasti.
  assert.equal(nextShipmentNumber(o), 2);
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l13, quantity: 12 }] });
  assert.equal(order(s, f.id).prepared!.n, 2);
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 15' });
  o = order(s, f.id);
  assert.equal(o.status, 'dispatched');
  assert.deepEqual(o.documents.map(d => d.n), [1, 2]);
  assert.deepEqual(orderShipments(o).map(x => [x.n, x.reference, x.correction]), [[1, 'FT PROVA 12', false], [2, 'FT PROVA 15', false]]);
  // I1: la somma dei movimenti è la giacenza.
  for (const lot of s.lots) assert.equal(s.audit.flatMap(a => a.moves ?? []).filter(m => m.lotId === lot.id).reduce((t, m) => t + m.delta, 0), lot.quantity);
  validateState(s);
});

test('motivi per riga: «mancano» e «cliente» nello stesso pronto, e la nota sul foglio dell’uscita 2', () => {
  const f = fixture(); let s = f.s;
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l12, quantity: 17, reason: 'mancano' }, { lotId: f.l13, quantity: 18, reason: 'cliente' }] });
  const p = order(s, f.id).prepared!;
  assert.deepEqual(preparedMissing(p), [{ lotId: f.l12, quantity: 3 }]);
  assert.deepEqual(preparedOffPallet(p), [{ lotId: f.l13, quantity: 12 }]);
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  const list = pickList(s, order(s, f.id), today);
  assert.equal(list.exit.n, 2);
  assert.deepEqual(list.exit.previous.map(x => [x.n, x.reference]), [[1, 'FT PROVA 12']]);
  const treccia = list.rows.find(r => r.lotId === f.l12)!; const saccottino = list.rows.find(r => r.lotId === f.l13)!;
  assert.match(treccia.missingNote!, /ALL’USCITA 1 MANCAVANO 3/);
  assert.equal(saccottino.missingNote, undefined, 'con gli altri motivi nessuna nota');
  for (const office of [false, true]) assert.ok(pickRowLayout(treccia, office).notes.some(t => t.startsWith('ALL’USCITA 1 MANCAVANO 3')), 'la nota entra nella riga stampata');
  assert.match(pickResidualText(list), /^RESIDUO – già partiti 75 CRT: uscita 1 del \d\d\/\d\d \(FT PROVA 12\)$/);
  assert.match(cellResidualText(list), /^RESIDUO – già partiti 75 CRT \(uscita 1 del \d\d\/\d\d\)$/, 'copia della cella: riga corta, senza documento');
  // Con «il cliente ne vuole meno» il residuo non va nella stampa di oggi e domani: prima si sente il cliente.
  assert.deepEqual(pickBatch([order(s, f.id)], '2099-12-31'), []);
});

test('uscita 1 del foglio uguale a oggi: nessuna uscita precedente, nessuna nota', () => {
  const f = fixture(); const list = pickList(f.s, order(f.s, f.id), today);
  assert.equal(list.exit.n, 1); assert.deepEqual(list.exit.previous, []); assert.ok(list.rows.every(r => !r.missingNote));
  assert.equal(pickResidualText(list), ''); assert.equal(cellResidualText(list), '');
});

test('pronto: motivo obbligatorio sulle righe ridotte, anche a 0; «Altro» vuole il testo', () => {
  const f = fixture();
  assert.throws(() => act(f.s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l12, quantity: 0 }, { lotId: f.l13, quantity: 30 }] }), /PROVA-12 lotto 261121: scegli il motivo/);
  assert.throws(() => act(f.s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l12, quantity: 20 }, { lotId: f.l13, quantity: 10, reason: 'altro' }] }), /con «Altro» scrivi il motivo/);
  const ok = act(f.s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l12, quantity: 0, reason: 'mezzo' }, { lotId: f.l13, quantity: 10, reason: 'altro', note: 'pedana rotta (prova)' }] });
  assert.equal(order(ok, f.id).prepared!.lines[2].note, 'pedana rotta (prova)');
});

test('pronto: almeno una riga, tutte le righe aperte, quantità e lotti validi', () => {
  const f = fixture();
  const all = (q11: number, q12: number, q13: number) => [{ lotId: f.l11, quantity: q11, reason: 'cliente' as const }, { lotId: f.l12, quantity: q12, reason: 'cliente' as const }, { lotId: f.l13, quantity: q13, reason: 'cliente' as const }];
  assert.throws(() => act(f.s, { type: 'order.prepare', orderId: f.id, lines: all(0, 0, 0) }), /almeno una riga/);
  assert.throws(() => act(f.s, { type: 'order.prepare', orderId: f.id, lines: all(40, 20, 30).slice(0, 2) }), /L’ordine è cambiato/);
  assert.throws(() => act(f.s, { type: 'order.prepare', orderId: f.id, lines: all(41, 20, 30) }), /supera il residuo/);
  assert.throws(() => act(f.s, { type: 'order.prepare', orderId: f.id, lines: [...all(40, 20, 30), { lotId: f.l11, quantity: 1 }] }), /duplicati/);
  const other = act(f.s, { type: 'lot.receive', lot: { productId: f.s.products[0].id, code: '261199', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 5 } });
  assert.throws(() => act(other, { type: 'order.prepare', orderId: f.id, lines: [...all(40, 20, 29).slice(0, 2), { lotId: other.lots.at(-1)!.id, quantity: 1 }] }), /non appartiene all’ordine/);
  // Lotto scaduto: non si prepara.
  assert.throws(() => applyAction(f.s, { type: 'order.prepare', orderId: f.id }, { now: '2027-11-22T09:00:00.000Z' }), /scaduto/);
  // Senza righe: tutto, con il pronto salvato.
  const full = act(f.s, { type: 'order.prepare', orderId: f.id });
  assert.deepEqual(order(full, f.id).prepared!.lines.map(l => l.quantity), [40, 20, 30]);
  assert.throws(() => act(full, { type: 'order.prepare', orderId: f.id }), /È già pronto/);
});

test('partenza dal pronto: mai oltre, mai un lotto fuori dal pronto, meno solo con il motivo', () => {
  const f = fixture();
  const s = act(f.s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l12, quantity: 0, reason: 'mezzo' }, { lotId: f.l13, quantity: 18, reason: 'cliente' }] });
  assert.throws(() => act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 1', quantities: [{ lotId: f.l11, quantity: 41 }] }), /supera il pronto|supera il residuo/);
  assert.throws(() => act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 1', quantities: [{ lotId: f.l13, quantity: 19 }] }), /supera il pronto/);
  assert.throws(() => act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 1', quantities: [{ lotId: f.l12, quantity: 1 }] }), /non è nel pronto/);
  assert.throws(() => act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 1', quantities: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l13, quantity: 10 }] }), /motivo/);
  const less = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 1', quantities: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l13, quantity: 10 }], note: 'cartoni rotti (prova)' });
  assert.equal(order(less, f.id).documents[0].note, 'cartoni rotti (prova)');
  const same = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 1' });
  assert.match(order(same, f.id).documents[0].note!, /PROVA-12 lotto 261121: non sta sul mezzo \(20\); PROVA-13 lotto 261125: il cliente ne vuole meno adesso \(12\)/);
});

test('ordine pronto di prima, senza il pronto salvato: parte tutto il residuo, come prima', () => {
  const f = fixture(); const s = structuredClone(f.s); const o = order(s, f.id); o.status = 'prepared';
  validateState(s);
  const next = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'DDT PROVA 1' });
  assert.equal(order(next, f.id).status, 'dispatched'); assert.equal(order(next, f.id).documents[0].n, 1);
});

test('correzione: stesso riferimento = stessa uscita, la partenza vera dopo è l’uscita 2', () => {
  const f = fixture(); let s = f.s;
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 37, reason: 'mancano' }, { lotId: f.l12, quantity: 20 }, { lotId: f.l13, quantity: 30 }] });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  // Ne erano partiti 40, registrati 37: correzione dello stesso giorno.
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 3 }] });
  assert.equal(order(s, f.id).prepared!.n, 2, 'nel pronto il numero è provvisorio');
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  const o = order(s, f.id);
  assert.deepEqual(o.documents.map(d => [d.reference, d.n, d.prepared?.n]), [['FT PROVA 12', 1, 1], ['FT PROVA 12', 1, 1]]);
  assert.match(s.audit.at(-1)!.detail, /correzione dell’uscita 1/);
  assert.equal(o.status, 'dispatched');
  assert.equal(nextShipmentNumber(o), 2);
});

test('correzione con altre righe aperte: motivo «correzione», niente da togliere dalla pedana', () => {
  const f = fixture(); let s = f.s;
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 37, reason: 'mancano' }, { lotId: f.l12, quantity: 20 }, { lotId: f.l13, quantity: 18, reason: 'cliente' }] });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 3 }, { lotId: f.l13, quantity: 0, reason: 'correzione' }] });
  assert.deepEqual(preparedOffPallet(order(s, f.id).prepared!), []);
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  assert.equal(order(s, f.id).documents.at(-1)!.n, 1);
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l13, quantity: 12 }] });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 20' });
  assert.deepEqual(order(s, f.id).documents.map(d => d.n), [1, 1, 2]);
});

test('correzione: i motivi «cliente» e «mancano» dell’uscita restano per il residuo', () => {
  const f = fixture(); let s = f.s;
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l12, quantity: 17, reason: 'mancano' }, { lotId: f.l13, quantity: 18, reason: 'cliente' }] });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  assert.ok(asksCustomer(order(s, f.id)));
  // Correzione dello stesso giorno: era partita anche 1 Treccia in più (ne mancano ancora 2); sul Saccottino nessuna pedana.
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l12, quantity: 1, reason: 'mancano' }, { lotId: f.l13, quantity: 0, reason: 'correzione' }] });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  const o = order(s, f.id);
  assert.deepEqual(o.documents.map(d => d.n), [1, 1]);
  assert.equal(asksCustomer(o), true, '«senti il cliente» resta dopo la correzione');
  assert.deepEqual(pickBatch([o], '2099-12-31'), [], 'il residuo non va nella stampa di oggi e domani');
  const list = pickList(s, o, today);
  assert.equal(list.exit.n, 2);
  assert.match(list.rows.find(r => r.lotId === f.l12)!.missingNote!, /^ALL’USCITA 1 MANCAVANO 2:/);
  assert.equal(list.rows.find(r => r.lotId === f.l13)!.missingNote, undefined);
  // Correzione che riporta solo la riga «correzione»: il motivo vero dell'uscita resta.
  const g = fixture(); let t = g.s;
  t = act(t, { type: 'order.prepare', orderId: g.id, lines: [{ lotId: g.l11, quantity: 37, reason: 'mancano' }, { lotId: g.l12, quantity: 17, reason: 'mancano' }, { lotId: g.l13, quantity: 18, reason: 'cliente' }] });
  t = act(t, { type: 'order.dispatch', orderId: g.id, documentRef: 'FT PROVA 12' });
  t = act(t, { type: 'order.prepare', orderId: g.id, lines: [{ lotId: g.l11, quantity: 3 }, { lotId: g.l12, quantity: 0, reason: 'correzione' }, { lotId: g.l13, quantity: 0, reason: 'correzione' }] });
  t = act(t, { type: 'order.dispatch', orderId: g.id, documentRef: 'FT PROVA 12' });
  assert.equal(asksCustomer(order(t, g.id)), true);
  const rows = pickList(t, order(t, g.id), today).rows;
  assert.match(rows.find(r => r.lotId === g.l12)!.missingNote!, /^ALL’USCITA 1 MANCAVANO 3:/);
  assert.equal(rows.find(r => r.lotId === g.l11), undefined, 'Cornetto tutto partito');
});

test('nota della partenza: quella scritta dall’ufficio resta, quella del server è segnata', () => {
  const f = fixture(); let s = f.s;
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l12, quantity: 20 }, { lotId: f.l13, quantity: 18, reason: 'cliente' }] });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  let doc = order(s, f.id).documents.at(-1)!;
  assert.equal(doc.autoNote, true); assert.match(doc.note!, /il cliente ne vuole meno adesso \(12\)/);
  assert.equal(orderShipments(order(s, f.id))[0].autoNote, true);
  s = act(s, { type: 'order.prepare', orderId: f.id });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 15', quantities: [{ lotId: f.l13, quantity: 9 }], note: 'Furgone pieno (prova)' });
  doc = order(s, f.id).documents.at(-1)!;
  assert.equal(doc.autoNote, undefined); assert.equal(doc.note, 'Furgone pieno (prova)');
  const bad = structuredClone(s); (order(bad, f.id).documents[0] as { autoNote?: unknown }).autoNote = 'sì';
  assert.throws(() => validateState(bad), /nota della partenza/);
});

test('promemoria di stampa: stessa uscita e stesse partenze; una correzione lo rende superato', () => {
  const f = fixture(); let s = f.s;
  assert.ok(pickPrintedCurrent({ at: now, n: 1 }, order(s, f.id)), 'promemoria di prima (solo ora → uscita 1)');
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 37, reason: 'mancano' }, { lotId: f.l12, quantity: 20 }, { lotId: f.l13, quantity: 30 }] });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  assert.equal(pickPrintedCurrent({ at: now, n: 1, docs: 0 }, order(s, f.id)), false, 'dopo la partenza il foglio dell’uscita 1 è superato');
  const printed = { at: now, n: 2, docs: 1 };
  assert.ok(pickPrintedCurrent(printed, order(s, f.id)));
  assert.ok(pickPrintedCurrent({ at: now, n: 2 }, order(s, f.id)), 'senza docs: n − 1 partenze');
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 1, reason: 'mancano' }] });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  assert.equal(nextShipmentNumber(order(s, f.id)), 2);
  assert.equal(pickPrintedCurrent(printed, order(s, f.id)), false, 'correzione dopo la stampa: ristampa');
  assert.equal(pickPrintedCurrent(undefined, order(s, f.id)), false);
});

test('annulla pronto: da prenotato e da parziale, motivo obbligatorio, nessun movimento', () => {
  const f = fixture(); let s = f.s;
  assert.throws(() => act(s, { type: 'order.unprepare', orderId: f.id, reason: 'prova' }), /non è pronto/);
  s = act(s, { type: 'order.prepare', orderId: f.id });
  assert.throws(() => act(s, { type: 'order.unprepare', orderId: f.id, reason: '' }), /Motivo/);
  s = act(s, { type: 'order.unprepare', orderId: f.id, reason: 'pedana sbagliata (prova)' });
  assert.equal(order(s, f.id).status, 'reserved'); assert.equal(order(s, f.id).prepared, undefined); assert.deepEqual(s.audit.at(-1)!.moves ?? [], []);
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l12, quantity: 20 }, { lotId: f.l13, quantity: 18, reason: 'cliente' }] });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  s = act(s, { type: 'order.prepare', orderId: f.id });
  s = act(s, { type: 'order.unprepare', orderId: f.id, reason: 'il cliente non viene oggi (prova)' });
  assert.equal(order(s, f.id).status, 'partial');
  assert.match(s.audit.at(-1)!.detail, /pronto dell’uscita 2 annullato/);
  assert.ok(canRecord('laboratorio', 'order.unprepare'));
  const archived = structuredClone(s); archived.orders = [];
  assert.deepEqual(archiveNeeds({ type: 'order.unprepare', orderId: f.id, reason: 'x' }, archived).order, [f.id]);
});

test('annulla su un ordine pronto: libera anche il pronto, i partiti restano', () => {
  const f = fixture(); let s = f.s;
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l12, quantity: 20 }, { lotId: f.l13, quantity: 18, reason: 'cliente' }] });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  s = act(s, { type: 'order.prepare', orderId: f.id });
  s = act(s, { type: 'order.cancel', orderId: f.id, reason: 'Il cliente non lo vuole più' });
  const o = order(s, f.id);
  assert.equal(o.status, 'cancelled'); assert.equal(o.prepared, undefined); assert.equal(o.cancelNote, 'Il cliente non lo vuole più');
  assert.equal(reservedForLot(s, f.l13), 0); assert.equal(shipped(o), 78);
  assert.match(s.audit.at(-1)!.detail, /pedana pronta \(uscita 2\)/);
  // Senza motivo il server accetta (pagine di prima).
  const plain = act(f.s, { type: 'order.cancel', orderId: f.id });
  assert.equal(order(plain, f.id).cancelNote, undefined);
});

test('trovati meno (B13): la rettifica sotto il residuo prenotato passa e i mancanti tornano «da produrre»', () => {
  const f = fixture(); let s = f.s;
  s = act(s, { type: 'order.prepare', orderId: f.id, lines: [{ lotId: f.l11, quantity: 40 }, { lotId: f.l12, quantity: 17, reason: 'mancano' }, { lotId: f.l13, quantity: 30 }] });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  assert.equal(stock(s, f.l12), 3); assert.equal(reservedForLot(s, f.l12), 3);
  s = act(s, { type: 'lot.adjust', lotId: f.l12, delta: -3, reason: 'non trovati (prova)', responsible: 'Prova' });
  assert.equal(stock(s, f.l12), 0); assert.equal(reservedForLot(s, f.l12), 0);
  const o = order(s, f.id); assert.equal(o.status, 'partial'); assert.equal(orderToProduceTotal(o), 3);
  assert.deepEqual(o.log!.map(e => [e.lotId, e.delta, e.cause]), [[f.l12, -3, 'lot.adjust']]);
  assert.match(s.audit.at(-1)!.detail, /tornati «da produrre» 3/);
  // Con un lotto più grande la stessa rettifica passa già oggi.
  const big = fixture(30); let b = big.s;
  b = act(b, { type: 'order.prepare', orderId: big.id, lines: [{ lotId: big.l11, quantity: 40 }, { lotId: big.l12, quantity: 17, reason: 'mancano' }, { lotId: big.l13, quantity: 30 }] });
  b = act(b, { type: 'order.dispatch', orderId: big.id, documentRef: 'FT PROVA 12' });
  b = act(b, { type: 'lot.adjust', lotId: big.l12, delta: -3, reason: 'non trovati (prova)', responsible: 'Prova' });
  assert.equal(stock(b, big.l12), 10);
});

test('archivio: il pronto non va mai in archivio (ordini aperti), la ricerca trova i documenti', () => {
  const f = fixture(); let s = act(f.s, { type: 'order.prepare', orderId: f.id });
  // Un ordine pronto resta nello stato caldo anche mesi dopo: è aperto.
  const later = partition(s, '2027-06-01');
  assert.equal(later.hot.orders.find(o => o.id === f.id)?.status, 'prepared'); assert.equal(later.rows.length, 0);
  assert.ok(later.hot.orders.find(o => o.id === f.id)?.prepared, 'il pronto resta con l’ordine');
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'FT PROVA 12' });
  assert.match(orderRow(order(s, f.id)).search, /ft prova 12/);
});

test('validateState: pronto solo con «pronto» e con tutte le righe aperte', () => {
  const f = fixture(); const s = act(f.s, { type: 'order.prepare', orderId: f.id });
  const wrongStatus = structuredClone(s); order(wrongStatus, f.id).status = 'reserved';
  assert.throws(() => validateState(wrongStatus), /pronto di un ordine/);
  const missing = structuredClone(s); order(missing, f.id).prepared!.lines.pop();
  assert.throws(() => validateState(missing), /pronto di un ordine/);
  const foreign = structuredClone(s); order(foreign, f.id).prepared!.lines[0].lotId = 'altro-lotto';
  assert.throws(() => validateState(foreign), /pronto di un ordine/);
  const over = structuredClone(s); order(over, f.id).prepared!.lines[0].quantity = 41;
  assert.throws(() => validateState(over), /pronto di un ordine/);
  const noReason = structuredClone(s); order(noReason, f.id).prepared!.lines[0].quantity = 39;
  assert.throws(() => validateState(noReason), /pronto di un ordine/);
});

test('stato di prima: ordini pronti e parziali senza i campi nuovi, documenti senza numero', () => {
  const f = fixture(); let s = act(f.s, { type: 'order.prepare', orderId: f.id });
  s = act(s, { type: 'order.dispatch', orderId: f.id, documentRef: 'DDT PROVA 1', quantities: [{ lotId: f.l11, quantity: 40 }], note: 'mezzo pieno (prova)' });
  s = act(s, { type: 'order.prepare', orderId: f.id });
  const old = structuredClone(s); const o = order(old, f.id);
  delete o.prepared; for (const d of o.documents) { delete d.n; delete d.prepared; }
  o.documents.push({ reference: 'FT PROVA 99', at: now, quantities: [] });
  validateState(old);
  assert.deepEqual(orderShipments(o).map(x => x.n), [1]);
  assert.equal(nextShipmentNumber(o), 2);
  validateState(buildTrialState(new Date(now)));
});
