/**
 * Passo 2 «da produrre» (decisioni di Teo del 02/12/2026: D1, D2 «da sola», D2b «sì», D3; E1 del 03/12/2026) e regole
 * B0–B14 della richiesta delle uscite parziali. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, checkSheetCode, initialState, orderChoicePending, preparedOffPallet, orderSheetCode, orderToProduceTotal, orderWaitsProduction, reservationIndex, reservedForLot, validateState, type Action, type Context, type Order, type State } from '../lib/domain.ts';
import { archiveNeeds, partition } from '../lib/archive.ts';
import { canRecord } from '../lib/permissions.ts';
import { pagesWithBox, pickBatch, pickList, pickPrintedCurrent, pickSheetSuperseded, toProduceSlots } from '../lib/pick-list.ts';
import { orderDemand } from '../lib/order-demand.ts';
import { sqliteDb, setEnv } from './helpers/d1.ts';

let seq = 0;
const TODAY = '2026-12-05';
const at = (time = '09:00') => `${TODAY}T${time}:00.000Z`;
const act = (s: State, a: Action, extra: Partial<Context> = {}) => applyAction(s, a, { now: at(), id: () => `id-${++seq}`, legacyDispatch: true, ...extra });
const order = (s: State, id: string) => s.orders.find(o => o.id === id)!;
const lotByCode = (s: State, code: string) => s.lots.find(l => l.code === code)!;
const lines = (s: State, o: Order) => o.lines.map(l => [s.lots.find(x => x.id === l.lotId)!.code, l.quantity, l.shipped]);

/** Saccottino PROVA: 18 cartoni nel lotto 261125, carico della produzione attivo in «Cella PROVA». */
function base(quantity = 18): State {
  let s = act(initialState(), { type: 'product.add', product: { code: 'PROVA-13', name: 'Saccottino PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  if (quantity) s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261125', expiry: '2027-11-25', area: 'Cella PROVA', quantity } });
  return act(s, { type: 'settings.update', settings: { productionArea: 'Cella PROVA', autoLoad: true } });
}
const pid = (s: State) => s.products[0].id;
function create(s: State, customer: string, quantity: number, extra: { date?: string; waitAll?: boolean } = {}): [State, string] {
  const next = act(s, { type: 'order.create', order: { customer, delivery: 'ritira', ...(extra.date ? { date: extra.date } : {}), ...(extra.waitAll !== undefined ? { waitAll: extra.waitAll } : {}), lines: [{ productId: pid(s), quantity }] } });
  return [next, next.orders.at(-1)!.id];
}
function produce(s: State, cartons: number): State {
  s = act(s, { type: 'production.start', code: 'PROVA-13', operator: 'Operatore PROVA', ident: 'P1' });
  const id = s.sessions.find(x => x.status === 'active')!.id;
  s = act(s, { type: 'production.count', sessionId: id, cartons });
  return act(s, { type: 'production.close', sessionId: id });
}
/** Invarianti della sezione D: bloccato + prenotato ≤ presente, partito ≤ richiesto, nessun saldo negativo. */
function invariants(s: State) {
  validateState(s);
  const index = reservationIndex(s);
  for (const l of s.lots) { assert.ok(l.quantity >= 0 && l.blocked >= 0); assert.ok(l.blocked + (index.get(l.id) ?? 0) <= l.quantity, `lotto ${l.code}`); }
  for (const o of s.orders) for (const l of o.lines) assert.ok(l.shipped <= l.quantity);
}
/** Conservazione: per ogni ordine attivo, righe con lotto + «da produrre» = richiesto. */
const requested = (o: Order) => o.lines.reduce((t, l) => t + l.quantity, 0) + orderToProduceTotal(o);

test('ordine oltre il disponibile: si salva, la parte che manca è «da produrre» senza lotto e non prenotata (D1)', () => {
  let s = base();
  assert.throws(() => create(s, 'Bar PROVA Uno', 30), /Parte subito quello che c’è.*Aspetta tutto/);
  let id: string; [s, id] = create(s, 'Bar PROVA Uno', 30, { waitAll: false });
  const o = order(s, id);
  assert.deepEqual(lines(s, o), [['261125', 18, 0]]);
  assert.deepEqual(o.toProduce, [{ productId: pid(s), quantity: 12 }]);
  assert.equal(o.waitAll, false); assert.equal(o.log, undefined, 'la prenotazione iniziale non va nel registro');
  assert.equal(reservedForLot(s, lotByCode(s, '261125').id), 18, 'il da produrre non è prenotato');
  assert.match(s.audit.at(-1)!.detail, /Da produrre \(senza lotto, non prenotato\): PROVA-13 12 CRT\. Parte subito quello che c’è\./);
  // Niente disponibile: tutto da produrre, nessuna riga con lotto.
  let empty: string; [s, empty] = create(s, 'Bar PROVA Due', 5, { waitAll: true });
  assert.deepEqual(order(s, empty).lines, []); assert.equal(orderToProduceTotal(order(s, empty)), 5);
  assert.equal(orderWaitsProduction(order(s, empty)), true);
  assert.throws(() => act(s, { type: 'order.prepare', orderId: empty }), /niente da preparare/);
  // Senza parte mancante la scelta non serve e non si salva.
  [s, id] = create(base(), 'Bar PROVA Tre', 5, { waitAll: true });
  assert.equal(order(s, id).waitAll, undefined); assert.equal(order(s, id).toProduce, undefined);
  invariants(s);
});

test('chiusura della lavorazione: assegna da sola, prima la data più vicina, poi senza data per creazione (D2)', () => {
  let s = base(0);
  let undated1: string, dated2: string, dated1: string, undated2: string;
  [s, undated1] = create(s, 'Senza data PROVA 1', 10, { waitAll: false });
  [s, dated2] = create(s, 'Data 10/12 PROVA', 10, { date: '2026-12-10', waitAll: false });
  [s, dated1] = create(s, 'Data 08/12 PROVA', 10, { date: '2026-12-08', waitAll: false });
  [s, undated2] = create(s, 'Senza data PROVA 2', 10, { waitAll: false });
  s = produce(s, 25);
  assert.equal(orderToProduceTotal(order(s, dated1)), 0); assert.equal(orderToProduceTotal(order(s, dated2)), 0);
  assert.equal(orderToProduceTotal(order(s, undated1)), 5, 'dopo i datati, il primo senza data prende il resto');
  assert.equal(orderToProduceTotal(order(s, undated2)), 10);
  const closeEvent = s.audit.at(-1)!;
  assert.equal(closeEvent.action, 'production.close');
  assert.match(closeEvent.detail, /assegnati 10 CRT di PROVA-13 lotto 261205 all’ordine Data 08\/12 PROVA/);
  assert.deepEqual(order(s, dated1).log, [{ at: at(), lotId: lotByCode(s, '261205').id, delta: 10, cause: 'production.close', productId: pid(s), lotCode: '261205' }]);
  for (const o of s.orders) assert.equal(requested(o), 10);
  invariants(s);
});

test('chiusura dal ponte: stessa assegnazione nello stesso evento, il ponte non cambia', () => {
  let s = base(0); let id: string;
  [s, id] = create(s, 'Bar PROVA Ponte', 7, { waitAll: true });
  s = act(s, { type: 'production.start', code: 'PROVA-13', operator: 'Operatore PROVA', ident: 'P1', counting: 'device' }, { devicesEnabled: true });
  const sessionId = s.sessions.find(x => x.status === 'active')!.id;
  const events = s.audit.length;
  s = act(s, { type: 'production.deviceClose', sessionId, eventId: 'evt_prova_1', cartons: 20, counterStart: 100, counterEnd: 120, closedAt: at('09:30') }, { device: { id: 'ponte-prova', line: 'linea-1' } });
  assert.equal(s.audit.length, events + 1, 'un solo evento');
  assert.equal(orderToProduceTotal(order(s, id)), 0); assert.deepEqual(lines(s, order(s, id)), [['261205', 7, 0]]);
  assert.equal(order(s, id).log![0].cause, 'production.deviceClose');
  assert.match(s.audit.at(-1)!.detail, /Lavorazione chiusa dal ponte[\s\S]*assegnati 7 CRT/);
  assert.equal(orderWaitsProduction(order(s, id)), false, 'arrivato tutto: non più in attesa');
  invariants(s);
});

test('B3: lotti validi alla data più tarda fra data consigliata e oggi; mai un lotto già scaduto', () => {
  let s = base(0); let past: string, future: string;
  [s, past] = create(s, 'Residuo PROVA', 4, { date: '2026-12-01', waitAll: false });
  [s, future] = create(s, 'Futuro PROVA', 4, { date: '2027-06-01', waitAll: false });
  // Scaduto ieri: a nessuno. Scade prima del 01/06/2027: solo all'ordine con la data passata.
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s), code: '251204', expiry: '2026-12-04', area: 'Cella PROVA', quantity: 10 } });
  assert.equal(orderToProduceTotal(order(s, past)), 4); assert.equal(orderToProduceTotal(order(s, future)), 4);
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s), code: '261231', expiry: '2027-01-31', area: 'Cella PROVA', quantity: 10 } });
  assert.deepEqual(lines(s, order(s, past)), [['261231', 4, 0]]); assert.equal(orderToProduceTotal(order(s, future)), 4);
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s), code: '261205', expiry: '2027-12-05', area: 'Cella PROVA', quantity: 10 } });
  assert.deepEqual(lines(s, order(s, future)), [['261205', 4, 0]]);
  invariants(s);
});

test('rilascio (D2b): dalla data più lontana, senza data per ultimi; il blocco torna «da produrre»', () => {
  let s = base(30); let undated: string, near: string, far: string;
  [s, undated] = create(s, 'Senza data PROVA', 10);
  [s, near] = create(s, 'Vicino PROVA', 10, { date: '2026-12-08' });
  [s, far] = create(s, 'Lontano PROVA', 10, { date: '2026-12-20' });
  const lotId = lotByCode(s, '261125').id;
  s = act(s, { type: 'lot.block', lotId, blocked: 15 });
  assert.equal(orderToProduceTotal(order(s, far)), 10, 'prima il più lontano');
  assert.equal(orderToProduceTotal(order(s, near)), 5);
  assert.equal(orderToProduceTotal(order(s, undated)), 0, 'senza data per ultimo');
  assert.deepEqual(order(s, far).lines, [], 'riga a zero tolta'); assert.deepEqual(order(s, far).log!.map(e => [e.delta, e.cause]), [[-10, 'lot.block']]);
  assert.match(s.audit.at(-1)!.detail, /tornati «da produrre» 10 CRT di PROVA-13 lotto 261125 nell’ordine Lontano PROVA/);
  // Sblocco: la merce torna agli ordini in attesa, prima la data più vicina.
  s = act(s, { type: 'lot.block', lotId, blocked: 10 });
  assert.equal(orderToProduceTotal(order(s, near)), 0); assert.equal(orderToProduceTotal(order(s, far)), 10);
  for (const o of s.orders) assert.equal(requested(o), 10);
  invariants(s);
});

test('scarto, consumo, spostamento e correzione della produzione rilasciano; mai da un ordine pronto (B5)', () => {
  let s = base(20); let id: string, other: string;
  [s, id] = create(s, 'Bar PROVA Uno', 10);
  [s, other] = create(s, 'Bar PROVA Due', 10);
  const lotId = lotByCode(s, '261125').id;
  const scrap = act(s, { type: 'lot.scrap', lotId, quantity: 3, fromBlocked: false, reason: 'Cartoni rotti PROVA', responsible: 'Resp PROVA' });
  assert.equal(orderToProduceTotal(order(scrap, other)), 3); assert.equal(scrap.lots[0].quantity, 17);
  const consume = act(s, { type: 'lot.consume', lotId, quantity: 2, reason: 'Assaggi PROVA', responsible: 'Resp PROVA' });
  assert.equal(orderToProduceTotal(order(consume, other)), 2);
  // Pronto: il rilascio non lo tocca mai; se non basta togliere dagli altri, l'operazione è rifiutata.
  const ready = act(s, { type: 'order.prepare', orderId: id });
  const partial = act(ready, { type: 'lot.scrap', lotId, quantity: 4, fromBlocked: false, reason: 'Cartoni rotti PROVA', responsible: 'Resp PROVA' });
  assert.equal(orderToProduceTotal(order(partial, other)), 4); assert.equal(orderToProduceTotal(order(partial, id)), 0);
  assert.throws(() => act(ready, { type: 'lot.scrap', lotId, quantity: 11, fromBlocked: false, reason: 'x', responsible: 'y' }),
    /Il lotto 261125 è prenotato dall’ordine Bar PROVA Uno, che è pronto: registra prima la partenza oppure «Annulla pronto»\./);
  assert.throws(() => act(ready, { type: 'lot.transfer', lotId, quantity: 11, area: 'Cella PROVA 2' }), /che è pronto/);
  // Correzione giro 1 (osservatore T2): bloccare un lotto non conforme dentro un ordine pronto non deve suggerire
  // di farlo partire. Il messaggio dice di non caricarlo e porta ad «Annulla pronto».
  assert.throws(() => act(ready, { type: 'lot.block', lotId, blocked: 20 }),
    (e: Error) => /Il lotto 261125 è nell’ordine Bar PROVA Uno, già pronto: non farlo partire\. Apri l’ordine, «Annulla pronto», poi blocca il lotto\./.test(e.message) && !/registra prima la partenza/.test(e.message));
  invariants(partial); invariants(scrap); invariants(consume);
});

test('annullo: libera e riassegna; il da produrre dell’ordine annullato si toglie (B6)', () => {
  let s = base(10); let first: string, waiting: string;
  [s, first] = create(s, 'Primo PROVA', 10);
  [s, waiting] = create(s, 'In attesa PROVA', 6, { waitAll: false });
  assert.equal(orderToProduceTotal(order(s, waiting)), 6);
  s = act(s, { type: 'order.cancel', orderId: first, reason: 'Il cliente non lo vuole più' });
  assert.deepEqual(lines(s, order(s, waiting)), [['261125', 6, 0]]); assert.equal(order(s, waiting).log![0].cause, 'order.cancel');
  s = act(s, { type: 'order.cancel', orderId: waiting });
  const [again, more] = create(s, 'Altro PROVA', 15, { waitAll: false });
  assert.equal(orderToProduceTotal(order(again, more)), 5);
  const after = produce(again, 20);
  assert.equal(order(after, waiting).status, 'cancelled'); assert.equal(order(after, waiting).lines[0].quantity, 6, 'un ordine annullato non riceve merce');
  assert.equal(orderToProduceTotal(order(after, more)), 0);
  assert.match(s.audit.at(-1)!.detail, /ordine annullato/);
  invariants(after);
});

test('scenario di Teo (B14): 18 disponibili e 12 da produrre, lavorazione 261205 = 50 il 05/12, uscita 2 = 12', () => {
  let s = base(18); let id: string;
  [s, id] = create(s, 'Bar PROVA Uno', 30, { waitAll: false });
  // B8: «Tutto come da foglio» con da produrre, nessun motivo; B1/B2: partenza parziale con il motivo automatico.
  s = act(s, { type: 'order.prepare', orderId: id });
  s = act(s, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 1' });
  let o = order(s, id);
  assert.equal(o.status, 'partial', 'non chiuso: resta da produrre'); assert.equal(o.closedAt, undefined);
  assert.equal(o.documents[0].note, 'resto da produrre: PROVA-13 12'); assert.equal(o.documents[0].autoNote, true);
  assert.equal(orderWaitsProduction(o), true, 'niente da preparare: in attesa di produzione');
  assert.deepEqual(pickBatch(s.orders, '2026-12-06'), [], 'niente foglio da stampare');
  s = produce(s, 50);
  o = order(s, id);
  assert.deepEqual(lines(s, o), [['261125', 18, 18], ['261205', 12, 0]]); assert.equal(orderToProduceTotal(o), 0);
  s = act(s, { type: 'order.prepare', orderId: id });
  s = act(s, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 2' });
  o = order(s, id);
  assert.equal(o.status, 'dispatched'); assert.equal(o.documents.at(-1)!.n, 2);
  assert.equal(lotByCode(s, '261205').quantity, 38);
  invariants(s);
});

test('variante 1: lavorazione chiusa mentre l’ordine è pronto → non assegnata; dopo la partenza il residuo la prende (B4)', () => {
  let s = base(18); let id: string;
  [s, id] = create(s, 'Bar PROVA Uno', 30, { waitAll: false });
  s = act(s, { type: 'order.prepare', orderId: id });
  s = produce(s, 50);
  assert.equal(orderToProduceTotal(order(s, id)), 12, 'mai sugli ordini pronti'); assert.equal(order(s, id).log, undefined);
  s = act(s, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 1' });
  const o = order(s, id);
  assert.equal(orderToProduceTotal(o), 0); assert.deepEqual(o.log!.map(e => [e.delta, e.cause]), [[12, 'order.dispatch']]);
  assert.match(s.audit.at(-1)!.detail, /assegnati 12 CRT di PROVA-13 lotto 261205/);
  invariants(s);
});

test('variante 2: blocco con l’ordine pronto rifiutato; dopo «Annulla pronto» passa e torna da produrre', () => {
  let s = base(18); let id: string;
  [s, id] = create(s, 'Bar PROVA Uno', 30, { waitAll: false });
  s = act(s, { type: 'order.prepare', orderId: id });
  const lotId = lotByCode(s, '261125').id;
  assert.throws(() => act(s, { type: 'lot.block', lotId, blocked: 5 }), /Il lotto 261125 è nell’ordine Bar PROVA Uno, già pronto: non farlo partire\. Apri l’ordine, «Annulla pronto»/);
  s = act(s, { type: 'order.unprepare', orderId: id, reason: 'Merce da controllare PROVA' });
  s = act(s, { type: 'lot.block', lotId, blocked: 5 });
  assert.equal(orderToProduceTotal(order(s, id)), 17); assert.deepEqual(lines(s, order(s, id)), [['261125', 13, 0]]);
  invariants(s);
});

test('variante 3, codice del foglio (B7): arrivo dopo la stampa, rilascio dopo la stampa, codice inesistente', () => {
  let s = base(18); let id: string;
  [s, id] = create(s, 'Bar PROVA Uno', 30, { waitAll: false });
  const printed = orderSheetCode(order(s, id));
  assert.match(printed, /^[2-9A-HJ-NP-Z]{4}$/);
  assert.deepEqual(checkSheetCode(order(s, id), printed.toLowerCase()), { status: 'current' });
  // Arrivano 5 dopo la stampa: il codice cambia, il foglio stampato aveva solo 261125 × 18.
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s), code: '261205', expiry: '2027-12-05', area: 'Cella PROVA', quantity: 5 } }, { now: at('10:00') });
  const o = order(s, id); assert.notEqual(orderSheetCode(o), printed);
  const check = checkSheetCode(o, printed);
  assert.equal(check.status, 'after');
  if (check.status === 'after') {
    assert.deepEqual(check.sheet, [{ lotId: lotByCode(s, '261125').id, quantity: 18 }]);
    assert.deepEqual(check.after, [{ at: at('10:00'), lotId: lotByCode(s, '261205').id, quantity: 5 }]);
  }
  // Pronto con le quantità del foglio: quello arrivato dopo resta fuori con il motivo 'dopo', mai «da togliere dalla pedana».
  const ready = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotByCode(s, '261125').id, quantity: 18 }, { lotId: lotByCode(s, '261205').id, quantity: 0, reason: 'dopo' }] });
  assert.equal(order(ready, id).prepared!.lines[1].reason, 'dopo');
  const out = act(ready, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 1' });
  assert.match(out.orders.find(x => x.id === id)!.documents[0].note!, /arrivata dopo la stampa: parte la prossima volta \(5\); resto da produrre: PROVA-13 7/);
  // Stampa, poi un rilascio: solo «ristampa».
  const printed2 = orderSheetCode(order(s, id));
  const released = act(s, { type: 'lot.adjust', lotId: lotByCode(s, '261205').id, delta: -2, reason: 'Trovati meno PROVA', responsible: 'Resp PROVA' }, { now: at('11:00') });
  assert.deepEqual(checkSheetCode(order(released, id), printed2), { status: 'reprint' });
  assert.deepEqual(checkSheetCode(order(s, id), 'ZZZZ'), { status: 'reprint' });
  // Promemoria di stampa: «già stampato» solo con lo stesso codice; altrimenti «Foglio superato: ristampa».
  const reminder = { at: at('09:30'), n: 1, docs: 0, code: printed };
  assert.equal(pickPrintedCurrent(reminder, order(s, id)), false); assert.equal(pickSheetSuperseded(reminder, order(s, id)), true);
  assert.equal(pickPrintedCurrent({ ...reminder, code: orderSheetCode(order(s, id)) }, order(s, id)), true);
  invariants(out); invariants(released);
});

test('E1: «Aspetta tutto» in attesa di produzione; il pronto parziale chiede conferma e passa a «Parte subito»', () => {
  let s = base(18); let id: string;
  [s, id] = create(s, 'Bar PROVA Uno', 30, { waitAll: true });
  assert.equal(orderWaitsProduction(order(s, id)), true); assert.deepEqual(pickBatch(s.orders, '2026-12-06'), []);
  assert.throws(() => act(s, { type: 'order.prepare', orderId: id }), /Il cliente aveva chiesto tutto insieme: parte lo stesso\?/);
  const ok = act(s, { type: 'order.prepare', orderId: id, confirmPartial: true });
  assert.equal(order(ok, id).waitAll, false); assert.match(ok.audit.at(-1)!.detail, /confermato che parte lo stesso/);
  // Dalla scheda, solo amministrazione e nello storico.
  assert.equal(canRecord('laboratorio', 'order.waitAll'), false); assert.equal(canRecord('amministrazione', 'order.waitAll'), true);
  const changed = act(s, { type: 'order.waitAll', orderId: id, waitAll: false });
  assert.equal(order(changed, id).waitAll, false); assert.match(changed.audit.at(-1)!.detail, /parte subito quello che c’è/);
  assert.equal(pickBatch(changed.orders, '2026-12-06').length, 1, 'con «Parte subito» il foglio va in stampa');
  assert.throws(() => act(changed, { type: 'order.waitAll', orderId: id, waitAll: false }), /già/);
  const [plain, full] = create(base(), 'Bar PROVA Due', 5);
  assert.throws(() => act(plain, { type: 'order.waitAll', orderId: full, waitAll: true }), /Non c’è una parte da produrre/);
  // Arriva tutto: l'ordine «Aspetta tutto» esce dall'attesa.
  const all = produce(s, 12);
  assert.equal(orderWaitsProduction(order(all, id)), false); assert.equal(pickBatch(all.orders, '2026-12-06').length, 1);
});

test('foglio: riquadro «DA PRODURRE», «PARTE SOLO QUESTO» solo con «Parte subito», pagine con il riquadro intero', () => {
  let s = base(18); let soon: string, wait: string;
  [s, soon] = create(s, 'Subito PROVA', 20, { waitAll: false });
  [s, wait] = create(s, 'Aspetta PROVA', 5, { waitAll: true });
  const a = pickList(s, order(s, soon), TODAY);
  assert.deepEqual(a.toProduce, [{ code: 'PROVA-13', name: 'Saccottino PROVA', quantity: 2, unit: 'CRT' }]);
  assert.equal(a.partOnly, true); assert.equal(a.sheetCode, orderSheetCode(order(s, soon)));
  assert.equal(pickList(s, order(s, wait), TODAY).partOnly, false);
  assert.deepEqual(pagesWithBox(1, 1, 4, 2), [[0, 1]]);
  assert.deepEqual(pagesWithBox(2, 1, 4, 2), [[0, 1], [2]], 'ultima pagina piena: il riquadro va sulla sua');
  assert.deepEqual(pagesWithBox(13, 2, 14, 14), [[...Array(13).keys()], [13, 14]], 'mai diviso fra due pagine');
  assert.deepEqual(pagesWithBox(3, 2, 4, 2), [[0, 1], [2], [3, 4]]);
  assert.equal(toProduceSlots(0, 47), 0); assert.equal(toProduceSlots(1, 14.5), 2); assert.equal(toProduceSlots(2, 47), 1); assert.equal(toProduceSlots(30, 47, 2), 2);
});

test('riquadro «Ordini e disponibilità»: colonna «Da produrre» con cliente e uscita (B12)', () => {
  let s = base(18); let id: string;
  [s, id] = create(s, 'Bar PROVA Uno', 30, { waitAll: false });
  s = act(s, { type: 'order.prepare', orderId: id });
  s = act(s, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 1' });
  const row = orderDemand(s, TODAY)[0];
  assert.equal(row.daProdurre, 12); assert.equal(row.totale, 0);
  assert.deepEqual(row.ordini.map(o => [o.cliente, o.uscita, o.residuo, o.daProdurre]), [['Bar PROVA Uno', 2, 0, 12]]);
});

test('trovati meno dopo la partenza (B13) e conservazione delle quantità in una sequenza mista', () => {
  let s = base(40); const ids: string[] = []; let id: string;
  for (const [name, q, date] of [['A PROVA', 15, '2026-12-07'], ['B PROVA', 20, undefined], ['C PROVA', 10, '2026-12-09']] as const) { [s, id] = create(s, name, q, { date, waitAll: false }); ids.push(id); }
  const lotId = lotByCode(s, '261125').id;
  const steps: Action[] = [
    { type: 'lot.block', lotId, blocked: 8 },
    { type: 'lot.scrap', lotId, quantity: 3, fromBlocked: true, reason: 'Rotti PROVA', responsible: 'Resp' },
    { type: 'lot.block', lotId, blocked: 0 },
    { type: 'lot.adjust', lotId, delta: -6, reason: 'Trovati meno PROVA', responsible: 'Resp' },
    { type: 'lot.transfer', lotId, quantity: 10, area: 'Cella PROVA 2' },
    { type: 'lot.receive', lot: { productId: pid(s), code: '261130', expiry: '2027-11-30', area: 'Cella PROVA', quantity: 9 } },
  ];
  for (const step of steps) { s = act(s, step); invariants(s); assert.deepEqual(ids.map(x => requested(order(s, x))), [15, 20, 10]); }
  const free = s.lots.reduce((t, l) => t + l.quantity - l.blocked, 0) - [...reservationIndex(s).values()].reduce((t, q) => t + q, 0);
  assert.ok(free === 0 || ids.every(x => orderToProduceTotal(order(s, x)) === 0), 'merce libera e ordini in attesa non convivono');
});

test('assegnazione anche dopo inventario, rettifica in più, correzione in più e «Annulla pronto» (B4)', () => {
  // Inventario da Excel.
  let s = base(0); let id: string;
  [s, id] = create(s, 'Inventario PROVA', 6, { waitAll: false });
  s = act(s, { type: 'inventory.import', file: 'inventario-prova.xlsx', responsible: 'Resp PROVA', counted: true, rows: [{ row: 2, code: 'PROVA-13', lot: '261201', expiry: '2027-12-01', quantity: 10, area: 'Cella PROVA' }] });
  assert.equal(orderToProduceTotal(order(s, id)), 0); assert.equal(order(s, id).log![0].cause, 'inventory.import');
  // Rettifica in più.
  [s, id] = create(s, 'Rettifica PROVA', 6, { waitAll: false });
  assert.equal(orderToProduceTotal(order(s, id)), 2);
  s = act(s, { type: 'lot.adjust', lotId: lotByCode(s, '261201').id, delta: 2, reason: 'Trovati in più PROVA', responsible: 'Resp PROVA' });
  assert.equal(orderToProduceTotal(order(s, id)), 0); assert.equal(order(s, id).log!.at(-1)!.cause, 'lot.adjust');
  // Correzione della produzione in più (fotocellula che ha contato meno del vero).
  let p = base(0); let wait: string;
  p = produce(p, 5);
  [p, wait] = create(p, 'Correzione PROVA', 8, { waitAll: false });
  assert.equal(orderToProduceTotal(order(p, wait)), 3);
  p = act(p, { type: 'production.adjust', sessionId: p.sessions[0].id, delta: 3, reason: 'Tre cartoni non letti PROVA', responsible: 'Ufficio PROVA' });
  assert.equal(orderToProduceTotal(order(p, wait)), 0); assert.equal(order(p, wait).log![0].cause, 'production.adjust');
  // «Annulla pronto»: l'ordine torna in attesa e prende subito la merce libera arrivata mentre era pronto.
  let r = base(18); let ready: string;
  [r, ready] = create(r, 'Pronto PROVA', 30, { waitAll: false });
  r = act(r, { type: 'order.prepare', orderId: ready });
  r = act(r, { type: 'lot.receive', lot: { productId: pid(r), code: '261205', expiry: '2027-12-05', area: 'Cella PROVA', quantity: 12 } });
  assert.equal(orderToProduceTotal(order(r, ready)), 12, 'pronto: non riceve');
  r = act(r, { type: 'order.unprepare', orderId: ready, reason: 'Arrivata la merce PROVA' });
  assert.equal(orderToProduceTotal(order(r, ready)), 0); assert.equal(order(r, ready).log![0].cause, 'order.unprepare');
  invariants(s); invariants(p); invariants(r);
});

test('I1: assegnazione e rilascio non muovono merce; solo l’operazione di magazzino ha i suoi movimenti', () => {
  let s = base(10); let first: string, waiting: string;
  [s, first] = create(s, 'Primo PROVA', 10);
  [s, waiting] = create(s, 'Secondo PROVA', 4, { waitAll: false });
  const cancel = act(s, { type: 'order.cancel', orderId: first });
  assert.equal(orderToProduceTotal(order(cancel, waiting)), 0, 'assegnato'); assert.equal(cancel.audit.at(-1)!.moves, undefined, 'annullamento + assegnazione: nessun movimento');
  const block = act(s, { type: 'lot.block', lotId: lotByCode(s, '261125').id, blocked: 3 });
  assert.equal(orderToProduceTotal(order(block, first)), 3, 'rilasciato'); assert.equal(block.audit.at(-1)!.moves, undefined, 'blocco + rilascio: nessun movimento');
  const receive = act(s, { type: 'lot.receive', lot: { productId: pid(s), code: '261205', expiry: '2027-12-05', area: 'Cella PROVA', quantity: 5 } });
  assert.deepEqual(receive.audit.at(-1)!.moves, [{ lotId: lotByCode(receive, '261205').id, delta: 5, kind: 'receive' }], 'solo il carico');
  assert.equal(lotByCode(receive, '261125').quantity, 10, 'la giacenza fisica cambia solo con i movimenti');
  // B7: le righe «Arrivata dopo la stampa» non vanno in «da togliere dalla pedana».
  assert.deepEqual(preparedOffPallet({ lines: [{ lotId: 'x', quantity: 0, open: 5, reason: 'dopo' }] }), []);
});

test('stati vecchi, archivio e backup: i campi nuovi sono facoltativi e si conservano', async () => {
  // Ordine di prima, senza i campi nuovi: valido; campi sbagliati rifiutati.
  const [s, id] = create(base(18), 'Bar PROVA Uno', 30, { waitAll: false });
  const old = structuredClone(s); const o = order(old, id); delete o.toProduce; delete o.waitAll; validateState(old);
  assert.throws(() => validateState({ ...s, orders: s.orders.map(x => ({ ...x, toProduce: [{ productId: 'nessuno', quantity: 1 }] })) }), /da produrre/);
  assert.throws(() => validateState({ ...s, orders: s.orders.map(x => ({ ...x, waitAll: 'sì' as unknown as boolean })) }), /aspetta tutto/);
  assert.throws(() => validateState({ ...s, orders: s.orders.map(x => ({ ...x, status: 'dispatched' as const })) }), /chiuso con una parte da produrre/);
  // Gli ordini aperti con «da produrre» restano nello stato caldo; order.waitAll riporta l'ordine archiviato.
  assert.equal(partition(s, '2027-06-01').hot.orders.length, 1);
  assert.deepEqual(archiveNeeds({ type: 'order.waitAll', orderId: 'archiviato', waitAll: true }, s).order, ['archiviato']);
  // Backup: esportato e ripristinato uguale.
  const { commit, readWorkspace } = await import('../lib/server/workspace.ts');
  const { exportBackup, restoreBackup } = await import('../lib/server/backup.ts');
  const source = await sqliteDb(); const target = await sqliteDb();
  try {
    setEnv(source.db); let version = 0;
    const run = async (action: Action) => { const r = await commit(source.db, { action, expectedVersion: version, requestId: `dp-${version}`, actor: 'admin-prova' }); assert.ok(r.ok, r.ok ? '' : r.error); version = r.version; };
    await run({ type: 'product.add', product: { code: 'PROVA-13', name: 'Saccottino PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    let { state } = await readWorkspace(source.db);
    await run({ type: 'lot.receive', lot: { productId: state.products[0].id, code: '261125', expiry: '2099-11-25', area: 'Cella PROVA', quantity: 18 } });
    await run({ type: 'order.create', order: { customer: 'Bar PROVA Uno', delivery: 'ritira', waitAll: true, lines: [{ productId: state.products[0].id, quantity: 30 }] } });
    await run({ type: 'lot.block', lotId: (await readWorkspace(source.db)).state.lots[0].id, blocked: 3 });
    ({ state } = await readWorkspace(source.db));
    const before = state.orders[0];
    assert.equal(orderToProduceTotal(before), 15); assert.equal(before.log!.length, 1);
    const backup = await exportBackup(source.db);
    setEnv(target.db);
    await restoreBackup(target.db, JSON.parse(JSON.stringify(backup)));
    const restored = (await readWorkspace(target.db)).state.orders[0];
    assert.deepEqual([restored.toProduce, restored.waitAll, restored.log], [before.toProduce, before.waitAll, before.log]);
  } finally { source.close(); target.close(); }
});

test('rilascio su un ordine senza la scelta E1: «scelta del cliente da fare», niente «PARTE SOLO QUESTO», il pronto chiede conferma', () => {
  // Ordine pieno alla creazione (nessuna scelta), poi un blocco gli toglie 4 cartoni.
  let s = base(18); let id: string;
  [s, id] = create(s, 'Pieno PROVA', 10);
  assert.equal(order(s, id).waitAll, undefined); assert.equal(orderChoicePending(order(s, id)), false);
  s = act(s, { type: 'lot.block', lotId: lotByCode(s, '261125').id, blocked: 12 });
  const o = order(s, id);
  assert.equal(orderToProduceTotal(o), 4); assert.equal(o.waitAll, undefined); assert.equal(orderChoicePending(o), true);
  assert.equal(o.log!.at(-1)!.choicePending, true);
  assert.match(s.audit.at(-1)!.detail, /tornati «da produrre» 4 CRT di PROVA-13 lotto 261125 nell’ordine Pieno PROVA \(scelta del cliente da fare\)/);
  assert.equal(orderWaitsProduction(o), false, 'in coda e in stampa come «Parte subito»');
  assert.equal(pickBatch(s.orders, '2026-12-06').length, 1);
  assert.equal(pickList(s, o, TODAY).partOnly, false, 'niente «PARTE SOLO QUESTO» finché il cliente non sceglie');
  assert.throws(() => act(s, { type: 'order.prepare', orderId: id }), /non ha ancora scelto/);
  const ready = act(s, { type: 'order.prepare', orderId: id, confirmPartial: true });
  assert.equal(order(ready, id).waitAll, false); assert.equal(orderChoicePending(order(ready, id)), false);
  // Oppure la scelta dalla scheda (amministrazione).
  const waits = act(s, { type: 'order.waitAll', orderId: id, waitAll: true });
  assert.equal(orderWaitsProduction(order(waits, id)), true);
  const now = act(s, { type: 'order.waitAll', orderId: id, waitAll: false });
  assert.equal(pickList(now, order(now, id), TODAY).partOnly, true);
  invariants(ready);
});

test('spostamento: la prenotazione va con la merce, nessun altro ordine la prende (revisione del 06/12/2026)', () => {
  let s = base(20); let a: string, b: string, waiting: string;
  [s, a] = create(s, 'Ordine A PROVA', 8, { date: '2026-12-08' });
  [s, b] = create(s, 'Ordine B PROVA', 6, { date: '2026-12-20' });
  [s, waiting] = create(s, 'In attesa PROVA', 7, { waitAll: false });
  assert.equal(orderToProduceTotal(order(s, waiting)), 1, 'tutto il lotto è prenotato');
  const source = lotByCode(s, '261125').id;
  // Spostare 4 cartoni prenotati: la prenotazione dell'ordine con la data più lontana (B) va con la merce.
  const moved = act(s, { type: 'lot.transfer', lotId: source, quantity: 4, area: 'Cella PROVA 2' });
  const target = moved.lots.find(l => l.code === '261125' && l.area === 'Cella PROVA 2')!.id;
  const linesOf = (id: string) => order(moved, id).lines.map(l => [moved.lots.find(x => x.id === l.lotId)!.area, l.quantity]);
  assert.deepEqual(linesOf(a), [['Cella PROVA', 8]]);
  assert.deepEqual(linesOf(b), [['Cella PROVA', 2], ['Cella PROVA 2', 4]]);
  assert.deepEqual(order(moved, b).log!.map(e => [e.lotId, e.delta, e.cause]), [[source, -4, 'lot.transfer'], [target, 4, 'lot.transfer']]);
  assert.equal(orderToProduceTotal(order(moved, b)), 0, 'nessun rilascio');
  assert.equal(orderToProduceTotal(order(moved, waiting)), 1, 'nessuna riassegnazione ad altri ordini');
  assert.deepEqual(linesOf(waiting), [['Cella PROVA', 6]]);
  assert.match(moved.audit.at(-1)!.detail, /prenotazione spostata con la merce: 4 CRT di PROVA-13 lotto 261125 dell’ordine Ordine B PROVA da Cella PROVA a Cella PROVA 2/);
  assert.deepEqual(moved.audit.at(-1)!.moves!.map(m => m.delta), [-4, 4]);
  // Ordini pronti: la loro prenotazione non si sposta; se servirebbe, rifiuto.
  const ready = act(act(s, { type: 'order.prepare', orderId: a }), { type: 'order.prepare', orderId: b });
  assert.throws(() => act(ready, { type: 'lot.transfer', lotId: source, quantity: 20, area: 'Cella PROVA 2' }), /che è pronto/);
  const fromOpen = act(ready, { type: 'lot.transfer', lotId: source, quantity: 4, area: 'Cella PROVA 2' });
  assert.equal(order(fromOpen, a).lines[0].quantity, 8); assert.equal(order(fromOpen, waiting).lines.length, 2, 'solo l’ordine non pronto');
  invariants(moved); invariants(fromOpen);
});

test('scarto e consumo: nello stesso evento l’ordine riprende da un altro lotto libero (+delta con la causa dell’operazione)', () => {
  for (const kind of ['lot.scrap', 'lot.consume'] as const) {
    let s = base(10); let id: string;
    [s, id] = create(s, 'Ordine PROVA', 10);
    s = act(s, { type: 'lot.receive', lot: { productId: pid(s), code: '261130', expiry: '2027-11-30', area: 'Cella PROVA', quantity: 5 } });
    const x = lotByCode(s, '261125').id; const y = lotByCode(s, '261130').id;
    const action: Action = kind === 'lot.scrap'
      ? { type: 'lot.scrap', lotId: x, quantity: 3, fromBlocked: false, reason: 'Rotti PROVA', responsible: 'Resp' }
      : { type: 'lot.consume', lotId: x, quantity: 3, reason: 'Assaggi PROVA', responsible: 'Resp' };
    const next = act(s, action);
    const o = order(next, id);
    assert.deepEqual(o.lines.map(l => [l.lotId, l.quantity]), [[x, 7], [y, 3]], kind);
    assert.equal(orderToProduceTotal(o), 0);
    assert.deepEqual(o.log!.map(e => [e.lotId, e.delta, e.cause]), [[x, -3, kind], [y, 3, kind]]);
    assert.match(next.audit.at(-1)!.detail, /tornati «da produrre» 3 CRT[\s\S]*assegnati 3 CRT di PROVA-13 lotto 261130/);
    assert.equal(next.audit.length, s.audit.length + 1, 'un solo evento');
    // Ordine senza la scelta E1 riassegnato del tutto nello stesso evento: nessuna «scelta da fare».
    assert.equal(o.waitAll, undefined); assert.doesNotMatch(next.audit.at(-1)!.detail, /scelta del cliente da fare/);
    assert.equal(o.log![0].choicePending, undefined);
    invariants(next);
  }
});

test('registro: articolo e lotto restano leggibili anche quando il lotto vuoto va in archivio', () => {
  let s = base(5); let id: string;
  [s, id] = create(s, 'Archivio PROVA', 5);
  s = act(s, { type: 'lot.adjust', lotId: lotByCode(s, '261125').id, delta: -5, reason: 'Trovati zero PROVA', responsible: 'Resp' });
  const o = order(s, id); assert.deepEqual(o.lines, []);
  const hot = partition(s, '2026-12-05').hot;
  assert.equal(hot.lots.length, 0, 'lotto vuoto e non più in righe: va in archivio');
  assert.deepEqual([o.log![0].productId, o.log![0].lotCode, o.log![0].delta], [pid(s), '261125', -5]);
  validateState(hot);
});
