/**
 * Flusso completo, pezzo F1 (progetto v4 + correzioni v4.1): conferma del carico in un solo salvataggio.
 * Lotto diverso (swaps) con gli ordini che perdono merce (swapLosers, accept), cartoni in più (extra, «cliente d'accordo»),
 * «il cliente non vuole il resto» (closeRest), cartone rotto (broken, con «da decidere» del laboratorio, caso 23b),
 * codice del foglio (confirm, proposed), «da chiarire» (order.unclear) e scarto del cartone rotto (lot.scrap con brokenOf).
 * Casi numerati come in architetto-v3/v4: 17, 18, 18b, 21, 22, 23b. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSheetCode, DomainError, orderSheetCode, orderToProduceTotal, swapLosers, type Action, type Order, type State } from '../lib/domain.ts';
import { act, base, check, customer, dispatch, lastOrder, lotId, newOrder, NOW, order, prepare, rejects, send } from './helpers/carichi-prova.ts';

const lot = (s: State, code: string) => s.lots.find(l => l.code === code)!;
const P = (s: State, orderId: string, extra: Record<string, unknown> = {}, now = NOW) => act(s, { type: 'order.prepare', orderId, ...extra } as Action, now);
const lines = (s: State, o: Order) => o.lines.map(l => [s.lots.find(x => x.id === l.lotId)!.code, l.quantity]);
const ready = (s: State, o: Order) => o.prepared!.lines.map(l => [s.lots.find(x => x.id === l.lotId)!.code, l.quantity, l.open]);
const scrap = (s: State, code: string, quantity: number, brokenOf?: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  act(s, { type: 'lot.scrap', lotId: lotId(s, code), quantity, fromBlocked: false, reason: 'Cartone rotto (prova)', responsible: 'Ufficio PROVA', ...(brokenOf ? { brokenOf } : {}), ...extra } as Action);
/** Ordini diversi da `skip`, senza registro e senza id: per dire «nessun altro ordine è cambiato». */
const others = (s: State, skip: string) => s.orders.filter(o => o.id !== skip).map(o => ({ id: o.id, status: o.status, lines: o.lines, toProduce: o.toProduce, prepared: o.prepared }));

/**
 * Prova sulla carta della v2 (architetto-v2): articolo 00210. L101 = 261207 (100, 60 bloccati: liberi 40), L102 = 261208 (20),
 * L103 = 261209 (30). A (Market) R1 L101 × 40, R2 L102 × 20; B (Bar) L103 × 20, non pronto.
 */
function carta(): { s: State; a: string; b: string } {
  let s = base(); const x = s.products.find(p => p.code === '00210')!.id;
  s = act(s, { type: 'lot.block', lotId: lotId(s, '261207'), blocked: 60 });
  s = act(s, { type: 'lot.receive', lot: { productId: x, code: '261208', expiry: '2027-12-08', area: 'Cella PROVA', quantity: 20 } });
  s = act(s, { type: 'lot.receive', lot: { productId: x, code: '261209', expiry: '2027-12-09', area: 'Cella PROVA', quantity: 30 } });
  s = newOrder(s, '8101', [['261207', 40], ['261208', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261209', 20]]); const b = lastOrder(s);
  return { s, a, b };
}
const swapL102 = (s: State) => [{ fromLotId: lotId(s, '261208'), toLotId: lotId(s, '261209'), quantity: 20, reason: 'Pila davanti (prova)' }];

test('C1, prova sulla carta: L102 → L103 × 20, B perde 10 e riprende 10 da L102 nello stesso salvataggio', () => {
  const { s: s0, a, b } = carta();
  const sheetB = orderSheetCode(order(s0, b));
  assert.deepEqual(swapLosers(s0, a, swapL102(s0)), [{ orderId: b, customer: 'Bar PROVA Rossi', quantity: 10, ready: false }]);
  const lotsBefore = structuredClone(s0.lots);
  const s = P(s0, a, { swaps: swapL102(s0), accept: [b], sheet: orderSheetCode(order(s0, a)) });
  const A = order(s, a); const B = order(s, b);
  assert.equal(A.status, 'prepared');
  assert.deepEqual(lines(s, A), [['261207', 40], ['261209', 20]]);
  assert.deepEqual(ready(s, A), [['261207', 40, 40], ['261209', 20, 20]]);
  assert.deepEqual(A.prepared!.proposed, [{ lotId: lotId(s, '261207'), quantity: 40 }, { lotId: lotId(s, '261208'), quantity: 20 }], 'resta il proposto');
  assert.equal(A.prepared!.confirm!.sheet, orderSheetCode(order(s0, a)));
  assert.equal(A.prepared!.confirm!.at, NOW);
  assert.deepEqual(lines(s, B).sort(), [['261208', 10], ['261209', 10]], 'B resta completo con L102');
  assert.equal(orderToProduceTotal(B), 0);
  assert.deepEqual(s.lots, lotsBefore, 'giacenza fisica invariata');
  assert.equal(s.audit.at(-1)!.moves, undefined);
  assert.equal(checkSheetCode(B, sheetB).status, 'reprint', 'il foglio di B risulta superato');
  const detail = s.audit.at(-1)!.detail;
  assert.match(detail, /Conferma del carico/);
  assert.match(detail, /lotto diverso: 00210 lotto 261209 × 20 al posto del lotto 261208/);
  assert.match(detail, /Proposto sul foglio: 00210 lotto 261207 × 40, 00210 lotto 261208 × 20\./);
  assert.match(detail, /tornati «da produrre» 10 CRT di 00210 lotto 261209 nell’ordine Bar PROVA Rossi/);
  assert.match(detail, /assegnati 10 CRT di 00210 lotto 261208 all’ordine Bar PROVA Rossi/);
  check(s);
});

test('perdenti senza accept: rifiuto con l’elenco dei clienti, codice «losers», stato invariato', () => {
  const { s, a, b } = carta();
  rejects(() => P(s, a, { swaps: swapL102(s) }), 'Questa conferma toglie merce ad altri ordini: Bar PROVA Rossi (10 CRT). Per salvare conferma che quella merce passa a questo ordine.', 'losers');
  rejects(() => P(s, a, { swaps: swapL102(s), accept: ['altro-ordine'] }), /Bar PROVA Rossi \(10 CRT\)/, 'losers');
  assert.equal(order(s, a).status, 'reserved'); assert.equal(order(s, b).status, 'reserved');
});

test('perdente PRONTO: solo con accept; torna prenotato con il motivo, poi perde la merce', () => {
  const { s: s0, a, b } = carta();
  let s = prepare(s0, b);
  assert.deepEqual(swapLosers(s, a, swapL102(s)), [{ orderId: b, customer: 'Bar PROVA Rossi', quantity: 10, ready: true }]);
  rejects(() => P(s, a, { swaps: swapL102(s) }), 'Questa conferma toglie merce ad altri ordini: Bar PROVA Rossi (10 CRT, già pronto: il pronto si annulla). Per salvare conferma che quella merce passa a questo ordine.', 'losers');
  s = P(s, a, { swaps: swapL102(s), accept: [b] });
  const B = order(s, b);
  assert.equal(B.status, 'reserved'); assert.equal(B.prepared, undefined);
  assert.deepEqual(lines(s, B).sort(), [['261208', 10], ['261209', 10]]);
  assert.match(s.audit.at(-1)!.detail, /Ordine Bar PROVA Rossi: pronto dell’uscita 1 annullato\. Motivo: merce presa dall’ordine Market PROVA Bianchi al carico\./);
  check(s);
});

test('lotto diverso non valido: altro articolo, scaduto, reso, uguale, fuori dall’ordine, oltre il residuo, senza giacenza', () => {
  const c = carta(); const a = c.a; let s = c.s;
  const x = s.products.find(p => p.code === '00210')!.id;
  const sw = (from: string, to: string, quantity = 5) => P(s, a, { swaps: [{ fromLotId: lotId(s, from), toLotId: lotId(s, to), quantity }] });
  rejects(() => sw('261208', '261204'), 'Il lotto 261204 è di un altro articolo: il lotto preso deve essere dello stesso articolo.');
  rejects(() => sw('261208', '261208'), 'Scegli un lotto diverso da quello scritto.');
  rejects(() => sw('261209', '261208'), 'Il lotto 261209 non è nelle righe di questo ordine.');
  rejects(() => sw('261208', '261209', 21), 'Nell’ordine ci sono solo 20 CRT del lotto 261208.');
  s = act(s, { type: 'lot.receive', lot: { productId: x, code: '251101', expiry: '2026-12-01', area: 'Cella PROVA', quantity: 30 } });
  rejects(() => sw('261208', '251101'), 'Il lotto 251101 è scaduto: non può partire.');
  s = act(s, { type: 'lot.receive', lot: { productId: x, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 3 } });
  rejects(() => sw('261208', '261210'), 'Nel gestionale il lotto 261210 ha solo 3 CRT non bloccati: controlla il lotto preso.');
  rejects(() => P(s, a, { swaps: [{ fromLotId: lotId(s, '261208'), toLotId: lotId(s, '261210'), quantity: 0 }] }), /^Quantità del lotto diverso/);
});

test('caso 18: lotto di una lavorazione attiva senza giacenza sufficiente → «lot-in-production» con la frase esatta', () => {
  let s = base(); const p = s.products.find(x => x.code === '00123')!.id;
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = act(s, { type: 'production.start', ident: 'P1', code: '00123', operator: 'Operatore PROVA', lotCode: '261211', expiry: '2027-12-11' });
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261211', expiry: '2027-12-11', area: 'Cella PROVA', quantity: 5 } });
  const sw = (quantity: number) => P(s, a, { swaps: [{ fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261211'), quantity }] });
  rejects(() => sw(10), 'Il lotto 261211 è ancora in produzione: si carica solo merce di lavorazioni chiuse. Chiudi la lavorazione, falli partire dopo oppure segna da chiarire.', 'lot-in-production');
  const ok = sw(5);
  assert.deepEqual(ready(ok, order(ok, a)), [['261204', 15, 15], ['261211', 5, 5]], 'con giacenza sufficiente si carica');
  // 18b: «Falli partire dopo» = riga ridotta con «Mancano in cella», salvabile.
  const later = P(s, a, { lines: [{ lotId: lotId(s, '261204'), quantity: 10, reason: 'mancano' }] });
  assert.deepEqual(ready(later, order(later, a)), [['261204', 10, 20]]);
  assert.equal(order(later, a).prepared!.lines[0].reason, 'mancano');
  check(later);
});

test('cartoni in più: solo con «cliente d’accordo» e da giacenza libera; la riga cresce e resta nel registro', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261205', 100]]);
  const extra = (lot: string, quantity: number, more: Record<string, unknown> = { agreed: true }) => P(s, a, { extra: [{ lotId: lotId(s, lot), quantity, ...more }] });
  rejects(() => extra('261204', 2, {}), '00123 lotto 261204: i cartoni in più si salvano solo con «cliente d’accordo».');
  // Caso 17: il lotto è tutto di altri ordini.
  rejects(() => extra('261205', 2), 'Sono cartoni di altri ordini: toglili dal camion oppure segna da chiarire.', 'extra-not-free');
  rejects(() => extra('261206', 2), '00124 lotto 261206: l’articolo non è in questo ordine.');
  const logBefore = order(s, a).log?.length ?? 0;
  s = extra('261204', 2, { agreed: true, note: 'Il cliente li prende (prova)' });
  const A = order(s, a);
  assert.deepEqual(lines(s, A), [['261204', 56]]);
  assert.deepEqual(ready(s, A), [['261204', 56, 56]]);
  assert.equal((A.log?.length ?? 0) - logBefore, 1); assert.equal(A.log!.at(-1)!.delta, 2);
  assert.match(s.audit.at(-1)!.detail, /cartoni in più con il cliente d’accordo: 00123 lotto 261204 × 2 \(Il cliente li prende \(prova\)\)/);
  check(s);
});

test('«Il cliente non vuole il resto»: righe ridotte al pronto, da produrre tolto, merce liberata agli ordini in attesa', () => {
  let s = base(); const p = s.products.find(x => x.code === '00123')!.id;
  s = act(s, { type: 'order.create', order: { customerId: customer(s, '8101').id, delivery: 'noi', deliveryAddressId: customer(s, '8101').addresses[0].id, waitAll: false, lines: [{ productId: p, quantity: 320 }] } });
  const a = lastOrder(s);
  assert.equal(orderToProduceTotal(order(s, a)), 20);
  s = act(s, { type: 'order.create', order: { customerId: customer(s, '8103').id, delivery: 'ritira', waitAll: false, lines: [{ productId: p, quantity: 30 }] } });
  const w = lastOrder(s); assert.equal(orderToProduceTotal(order(s, w)), 30, 'W aspetta');
  s = P(s, a, { lines: [{ lotId: lotId(s, '261204'), quantity: 200 }, { lotId: lotId(s, '261205'), quantity: 70, reason: 'cliente' }], closeRest: true });
  const A = order(s, a);
  assert.deepEqual(lines(s, A), [['261204', 200], ['261205', 70]]);
  assert.deepEqual(ready(s, A), [['261204', 200, 200], ['261205', 70, 70]]);
  assert.equal(A.toProduce, undefined, 'niente più da produrre');
  assert.match(s.audit.at(-1)!.detail, /residuo chiuso: il cliente non vuole il resto/);
  assert.deepEqual(lines(s, order(s, w)), [['261205', 30]], 'la merce liberata va all’ordine in attesa');
  s = send(s, [a]);
  check(s);
});

test('codice del foglio: conferma con il codice; «after» con righe arrivate dopo; «reprint» rifiutato', () => {
  let s = base(); const p = s.products.find(x => x.code === '00124')!.id;
  s = act(s, { type: 'order.create', order: { customerId: customer(s, '8101').id, delivery: 'noi', deliveryAddressId: customer(s, '8101').addresses[0].id, waitAll: false, lines: [{ productId: p, quantity: 110 }] } });
  const a = lastOrder(s); const printed = orderSheetCode(order(s, a));
  const plain = P(s, a, { sheet: printed.toLowerCase() });
  assert.deepEqual(plain.orders.find(o => o.id === a)!.prepared!.confirm, { at: NOW, sheet: printed });
  assert.equal(plain.orders.find(o => o.id === a)!.prepared!.proposed, undefined, 'senza cambi il proposto non si salva');
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261212', expiry: '2027-12-12', area: 'Cella PROVA', quantity: 10 } });
  assert.equal(checkSheetCode(order(s, a), printed).status, 'after');
  const after = P(s, a, { sheet: printed });
  assert.deepEqual(after.orders.find(o => o.id === a)!.prepared!.confirm, { at: NOW, sheet: printed, after: true });
  let r = newOrder(base(), '8101', [['261204', 50]]); const ra = lastOrder(r); const old = orderSheetCode(order(r, ra));
  r = act(r, { type: 'lot.scrap', lotId: lotId(r, '261204'), quantity: 160, fromBlocked: false, reason: 'Prova', responsible: 'Ufficio PROVA' });
  rejects(() => P(r, ra, { sheet: old }), 'Il foglio è vecchio: l’ordine è cambiato dopo la stampa. Ristampa il foglio e fallo ricontrollare.', 'reprint');
  const simple = P(r, ra);
  assert.deepEqual(simple.orders.find(o => o.id === ra)!.prepared!.confirm, { at: NOW }, 'anche «Tutto come da foglio» è una conferma');
});

test('order.unclear: solo su ordini prenotati o parziali; il pronto la toglie; ts.send e ts.issue la rifiutano', () => {
  let s = newOrder(base(), '8101', [['261204', 40], ['261205', 10]]); const a = lastOrder(s);
  rejects(() => act(s, { type: 'order.unclear', orderId: a, note: '' } as Action), /^Nota/);
  rejects(() => act(s, { type: 'order.unclear', orderId: a, note: 'Lotto illeggibile (prova)', row: 0 } as Action), 'Riga del foglio non valida.');
  s = act(s, { type: 'order.unclear', orderId: a, note: 'Lotto illeggibile (prova)', row: 2 } as Action);
  assert.deepEqual(order(s, a).unclear, { at: NOW, note: 'Lotto illeggibile (prova)', row: 2 });
  assert.equal(s.audit.at(-1)!.detail, 'Ordine Market PROVA Bianchi: da chiarire, riga R2: Lotto illeggibile (prova). Il documento non si prepara finché non si conferma il carico. Giacenza fisica invariata.');
  check(s);
  const p = P(s, a);
  assert.equal(order(p, a).unclear, undefined, 'la conferma la toglie');
  rejects(() => act(p, { type: 'order.unclear', orderId: a, note: 'Prova' } as Action), 'Da chiarire si segna su un ordine non ancora pronto: annulla prima il pronto.');
  // Un ordine pronto con «da chiarire» (stato costruito a mano): niente passaggio né numero.
  const odd = structuredClone(p); order(odd, a).unclear = { at: NOW, note: 'Prova' };
  rejects(() => send(odd, [a]), 'L’ordine di Market PROVA Bianchi è da chiarire: conferma prima il carico.');
  const sent = send(p, [a]); const odd2 = structuredClone(sent); order(odd2, a).unclear = { at: NOW, note: 'Prova' };
  rejects(() => act(odd2, { type: 'ts.issue', entries: [{ ref: order(odd2, a).ts!.ref, number: '812', date: '2026-12-11' }], source: 'mano' }), 'L’ordine di Market PROVA Bianchi è da chiarire: conferma prima il carico.');
});

/** Lotto 261204 (200): A (Market) 40, B (Bar) 160 → libero 0. */
function rotto() { let s = base(); s = newOrder(s, '8101', [['261204', 40]]); const a = lastOrder(s); s = newOrder(s, '8102', [['261204', 160]]); return { s, a, b: lastOrder(s) }; }
const reduced = (s: State) => [{ lotId: lotId(s, '261204'), quantity: 39, reason: 'altro', note: 'cartone rotto' }];

test('caso 21: cartone rotto, «lo vuole dopo» = Sì → riga −1, A da produrre +1, scarto su merce libera, B invariato', () => {
  const { s: s0, a } = rotto();
  let s = P(s0, a, { lines: reduced(s0), broken: [{ lotId: lotId(s0, '261204'), quantity: 1, later: true }] });
  const A = order(s, a);
  assert.deepEqual(lines(s, A), [['261204', 39]]);
  assert.deepEqual(ready(s, A), [['261204', 39, 39]]);
  assert.equal(orderToProduceTotal(A), 1);
  assert.deepEqual(A.prepared!.broken, [{ lotId: lotId(s, '261204'), quantity: 1, later: true, scrapped: false }]);
  assert.match(s.audit.at(-1)!.detail, /cartone rotto: 00123 lotto 261204 × 1, il cliente lo vuole dopo\. Scarto da registrare\./);
  assert.deepEqual(others(s, a), others(s0, a), 'B invariato dopo la conferma');
  const before = others(s, a);
  s = scrap(s, '261204', 1, { orderId: a, n: 1 });
  assert.equal(lot(s, '261204').quantity, 199);
  assert.deepEqual(order(s, a).prepared!.broken, [{ lotId: lotId(s, '261204'), quantity: 1, later: true, scrapped: true }]);
  assert.deepEqual(others(s, a), before, 'B invariato dopo lo scarto');
  assert.match(s.audit.at(-1)!.detail, /Cartone rotto dell’ordine Market PROVA Bianchi, uscita 1\./);
  check(s);
  s = send(s, [a]);
  s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '812', date: '2026-12-11' }], source: 'mano' });
  s = dispatch(s, a);
  assert.equal(order(s, a).status, 'partial', 'il cartone parte con un’uscita dopo');
  assert.deepEqual(order(s, a).documents.at(-1)!.prepared!.broken![0].scrapped, true);
  check(s);
});

test('caso 22: cartone rotto, No → resto chiuso, scarto; nessun altro ordine cambia; A parte completo', () => {
  const { s: s0, a } = rotto();
  let s = P(s0, a, { lines: reduced(s0), broken: [{ lotId: lotId(s0, '261204'), quantity: 1, later: false }] });
  assert.equal(order(s, a).toProduce, undefined);
  assert.match(s.audit.at(-1)!.detail, /cartone rotto: 00123 lotto 261204 × 1, il cliente non lo vuole\. Scarto da registrare\./);
  const before = others(s, a);
  s = scrap(s, '261204', 1, { orderId: a, n: 1 });
  assert.deepEqual(others(s, a), before);
  s = send(s, [a]);
  s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '812', date: '2026-12-11' }], source: 'mano' });
  s = dispatch(s, a);
  assert.equal(order(s, a).status, 'dispatched');
  check(s);
});

test('cartone rotto: il cartone liberato non va agli ordini in attesa (chiusura del resto nello stesso salvataggio)', () => {
  let s = base(); const p = s.products.find(x => x.code === '00123')!.id;
  s = newOrder(s, '8101', [['261204', 40], ['261205', 5]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261204', 160], ['261205', 95]]);
  s = act(s, { type: 'order.create', order: { customerId: customer(s, '8103').id, delivery: 'ritira', waitAll: false, lines: [{ productId: p, quantity: 3 }] } });
  const w = lastOrder(s); assert.equal(orderToProduceTotal(order(s, w)), 3);
  s = P(s, a, { lines: [{ lotId: lotId(s, '261204'), quantity: 39, reason: 'altro', note: 'cartone rotto' }, { lotId: lotId(s, '261205'), quantity: 0, reason: 'cliente' }], broken: [{ lotId: lotId(s, '261204'), quantity: 1, later: false }], closeRest: true });
  assert.deepEqual(lines(s, order(s, w)), [['261205', 3]], 'W prende dai 5 liberati di 261205, non il cartone rotto');
  s = scrap(s, '261204', 1, { orderId: a, n: 1 });
  check(s);
});

test('cartone rotto: regole della richiesta', () => {
  const { s, a } = rotto(); const L = lotId(s, '261204');
  rejects(() => P(s, a, { broken: [{ lotId: L, quantity: 1, later: true }] }), '00123 lotto 261204: il cartone rotto si segna sulla riga ridotta con «Altro».');
  rejects(() => P(s, a, { lines: [{ lotId: L, quantity: 39, reason: 'mancano' }], broken: [{ lotId: L, quantity: 1, later: true }] }), '00123 lotto 261204: il cartone rotto si segna sulla riga ridotta con «Altro».');
  rejects(() => P(s, a, { lines: reduced(s), broken: [{ lotId: L, quantity: 2, later: true }] }), '00123 lotto 261204: i cartoni rotti superano quelli che mancano (1).');
  rejects(() => P(s, a, { lines: reduced(s), broken: [{ lotId: L, quantity: 1 }] }), '00123 lotto 261204: cartone rotto, scegli se il cliente lo vuole dopo.');
  rejects(() => P(s, a, { lines: reduced(s), broken: [{ lotId: L, quantity: 1, later: true }], closeRest: true }), '«Il cliente non vuole il resto» e «lo vuole dopo» insieme: scegli una sola strada.');
});

test('cartoni in più con una parte da produrre dello stesso articolo: il da produrre si riduce', () => {
  let s = base(); const p = s.products.find(x => x.code === '00124')!.id;
  // Data consigliata 10/12/2027: il lotto 261206 (scade il 06/12/2027) resta libero e non va da solo all'ordine.
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261212', expiry: '2028-12-12', area: 'Cella PROVA', quantity: 100 } });
  s = act(s, { type: 'order.create', order: { customerId: customer(s, '8101').id, delivery: 'noi', deliveryAddressId: customer(s, '8101').addresses[0].id, waitAll: false, date: '2027-12-10', lines: [{ productId: p, quantity: 106 }] } });
  const a = lastOrder(s); assert.equal(orderToProduceTotal(order(s, a)), 6);
  s = P(s, a, { extra: [{ lotId: lotId(s, '261206'), quantity: 2, agreed: true }], confirmPartial: true });
  assert.deepEqual(lines(s, order(s, a)), [['261212', 100], ['261206', 2]]);
  assert.equal(orderToProduceTotal(order(s, a)), 4, 'il cliente non li riceve due volte');
  check(s);
});

test('«lo vuole dopo» = parte subito quello che c’è; «Annulla pronto» aspetta lo scarto del cartone rotto (collaudo F1)', () => {
  const { s: s0, a } = rotto();
  const s = P(s0, a, { lines: reduced(s0), broken: [{ lotId: lotId(s0, '261204'), quantity: 1, later: true }] });
  assert.equal(order(s, a).waitAll, false);
  rejects(() => act(s, { type: 'order.unprepare', orderId: a, reason: 'Prova' }), 'Nel pronto c’è un cartone rotto con lo scarto da registrare (00123 lotto 261204 × 1): registra prima lo scarto, poi annulla il pronto.');
  const u = act(scrap(s, '261204', 1, { orderId: a, n: 1 }), { type: 'order.unprepare', orderId: a, reason: 'Prova' });
  // Revisione 17/12 (difetto 2): lo storico dice che il cartone rotto già scartato non torna nell'ordine.
  assert.match(u.audit.at(-1)!.detail, /Conferma del carico annullata\. Il cartone rotto del lotto 261204 \(1\) è già scartato: non torna nell’ordine e nella nuova conferma non va segnato di nuovo\. La merce della pedana torna/);
  check(u);
});

test('caso 23b: «da decidere» (laboratorio) non chiude la riga né fa lo scarto; l’amministrazione risponde Sì con lo scarto', () => {
  const { s: s0, a } = rotto(); const L = lotId(s0, '261204');
  const s = P(s0, a, { lines: reduced(s0), broken: [{ lotId: L, quantity: 1, decide: true }] });
  const A = order(s, a);
  assert.deepEqual(lines(s, A), [['261204', 40]], 'riga non chiusa');
  assert.deepEqual(ready(s, A), [['261204', 39, 40]]);
  assert.deepEqual(A.prepared!.broken, [{ lotId: L, quantity: 1, decide: true, scrapped: false }]);
  assert.equal(lot(s, '261204').quantity, 200, 'nessuno scarto');
  assert.match(s.audit.at(-1)!.detail, /cartone rotto: 00123 lotto 261204 × 1, da decidere: scarto da registrare dall’amministrazione\./);
  rejects(() => scrap(s, '261204', 1, { orderId: a, n: 1 }), 'Cartone rotto da decidere: indica se il cliente lo vuole dopo.');
  const before = others(s, a);
  const yes = scrap(s, '261204', 1, { orderId: a, n: 1, later: true });
  assert.deepEqual(lines(yes, order(yes, a)), [['261204', 39]]);
  assert.deepEqual(ready(yes, order(yes, a)), [['261204', 39, 39]]);
  assert.equal(orderToProduceTotal(order(yes, a)), 1);
  assert.deepEqual(order(yes, a).prepared!.broken, [{ lotId: L, quantity: 1, later: true, scrapped: true }]);
  assert.equal(lot(yes, '261204').quantity, 199);
  assert.deepEqual(others(yes, a), before, 'nessun altro ordine cambia');
  check(yes);
  // La partenza aspetta la risposta (collaudo F1, difetto 2); con il No A parte completo.
  let d = send(s, [a]);
  d = act(d, { type: 'ts.issue', entries: [{ ref: order(d, a).ts!.ref, number: '812', date: '2026-12-11' }], source: 'mano' });
  rejects(() => dispatch(d, a), 'Cartone rotto da decidere (00123 lotto 261204 × 1): prima l’amministrazione risponde se il cliente lo vuole dopo e registra lo scarto, poi si registra la partenza.');
  const no = dispatch(scrap(d, '261204', 1, { orderId: a, n: 1, later: false }), a);
  assert.equal(order(no, a).status, 'dispatched');
  assert.deepEqual(order(no, a).documents.at(-1)!.prepared!.broken, [{ lotId: L, quantity: 1, later: false, scrapped: true }]);
  check(no);
});

test('lot.scrap con brokenOf: voce che non c’è, quantità diversa, dalla merce bloccata, già registrata', () => {
  const { s: s0, a } = rotto(); const L = lotId(s0, '261204');
  const s = P(s0, a, { lines: reduced(s0), broken: [{ lotId: L, quantity: 1, later: false }] });
  rejects(() => scrap(s, '261204', 1, { orderId: a, n: 2 }), 'Nessun cartone rotto da registrare per questo lotto nell’uscita 2 dell’ordine.');
  rejects(() => scrap(s, '261205', 1, { orderId: a, n: 1 }), 'Nessun cartone rotto da registrare per questo lotto nell’uscita 1 dell’ordine.');
  rejects(() => scrap(s, '261204', 2, { orderId: a, n: 1 }), 'Lo scarto del cartone rotto è di 1 CRT.');
  rejects(() => scrap(s, '261204', 1, { orderId: a, n: 1 }, { fromBlocked: true }), 'Lo scarto del cartone rotto prende solo merce libera, non bloccata.');
  const done = scrap(s, '261204', 1, { orderId: a, n: 1 });
  rejects(() => scrap(done, '261204', 1, { orderId: a, n: 1 }), 'Nessun cartone rotto da registrare per questo lotto nell’uscita 1 dell’ordine.');
});

test('«Correggi la conferma»: annulla pronto e nuova conferma con cartoni in più; il proposto vecchio resta nello storico', () => {
  const { s: s0, a, b } = carta();
  let s = P(s0, a, { swaps: swapL102(s0), accept: [b] });
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Correggi la conferma (prova)' });
  assert.match(s.audit.at(-1)!.detail, /Conferma del carico annullata\./);
  s = act(s, { type: 'lot.block', lotId: lotId(s, '261207'), blocked: 50 });
  s = P(s, a, { extra: [{ lotId: lotId(s, '261207'), quantity: 2, agreed: true }] });
  // Revisione 17/12 (difetto 2): «Annulla pronto» riprende il lotto del foglio (261208) dalla merce libera: 10 su 20, gli altri
  // 10 erano già andati ad altri e tornano «da produrre», poi l'assegnazione li copre con il 261209 lasciato libero.
  assert.deepEqual(ready(s, order(s, a)), [['261207', 42, 42], ['261208', 10, 10], ['261209', 10, 10]]);
  assert.ok(s.audit.some(e => e.action === 'order.prepare' && /Proposto sul foglio: 00210 lotto 261207 × 40, 00210 lotto 261208 × 20\./.test(e.detail)), 'il proposto vecchio resta nello storico');
  check(s);
});

/**
 * Prova a caso con seme fisso (regola 6 del costruttore): 400 conferme su mondi piccoli generati a caso.
 * Proprietà: (1) con perdenti e senza accept completo → rifiuto «losers», sempre; (2) salvato → nessun movimento,
 * stato valido, e ogni altro ordine perde esattamente la quantità annunciata da swapLosers (registro dell'evento);
 * (3) gli ordini pronti che perdono tornano prenotati; (4) dopo cartone rotto + scarto con brokenOf nessun altro ordine cambia.
 */
test('prova a caso (seme fisso, 400 casi): perdenti annunciati = perdenti veri; cartone rotto senza effetti su altri', () => {
  let seed = 20261214;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  let saved = 0, refused = 0, brokenRuns = 0;
  for (let k = 0; k < 400; k++) {
    let s = base(); const p = s.products.find(x => x.code === '00123')!.id;
    for (const [i, q] of [int(1, 40), int(1, 40), int(1, 40)].entries())
      s = act(s, { type: 'lot.receive', lot: { productId: p, code: `26122${i}`, expiry: `2027-12-2${i}`, area: 'Cella PROVA', quantity: q } });
    s = act(s, { type: 'lot.scrap', lotId: lotId(s, '261204'), quantity: 200, fromBlocked: false, reason: 'Prova', responsible: 'Ufficio PROVA' });
    s = act(s, { type: 'lot.scrap', lotId: lotId(s, '261205'), quantity: 100, fromBlocked: false, reason: 'Prova', responsible: 'Ufficio PROVA' });
    const codes = ['8101', '8102', '8103'];
    for (let n = 0; n < int(2, 4); n++) {
      const c = customer(s, codes[n % 3]);
      s = act(s, { type: 'order.create', order: { customerId: c.id, delivery: c.delivery ?? 'noi', ...(c.delivery === 'ritira' ? {} : { deliveryAddressId: c.addresses[0].id }), waitAll: false, ...(rnd() < 0.5 ? { date: `2026-12-${int(12, 28)}` } : {}), lines: [{ productId: p, quantity: int(1, 40) }] } });
    }
    const target = s.orders.find(o => o.lines.length > 0);
    if (!target) continue;
    for (const o of s.orders) if (o !== target && o.lines.length && rnd() < 0.3) s = prepare(s, o.id);
    const a = target.id; const A = order(s, a);
    const lots = s.lots.filter(l => l.productId === p && l.quantity > 0);
    const swaps: { fromLotId: string; toLotId: string; quantity: number }[] = [];
    for (const line of A.lines) if (rnd() < 0.6) {
      const to = lots[int(0, lots.length - 1)];
      if (to.id !== line.lotId) swaps.push({ fromLotId: line.lotId, toLotId: to.id, quantity: int(1, line.quantity) });
    }
    if (!swaps.length) continue;
    const losers = swapLosers(s, a, swaps);
    const at = new Date(Date.parse(NOW) + k * 1000).toISOString();
    const attempt = (accept: string[]) => act(s, { type: 'order.prepare', orderId: a, swaps, accept } as Action, at);
    let next: State;
    try { next = attempt(losers.map(l => l.orderId)); }
    catch (e) {
      assert.ok(e instanceof DomainError, String(e));
      assert.notEqual(e.code, 'losers', `caso ${k}: rifiuto «losers» con tutti i perdenti accettati`);
      continue;
    }
    saved++;
    if (losers.length) {
      refused++;
      assert.throws(() => attempt([]), (e: DomainError) => e.code === 'losers', `caso ${k}: senza accept serve il rifiuto «losers»`);
      if (losers.length > 1) assert.throws(() => attempt([losers[0].orderId]), (e: DomainError) => e.code === 'losers', `caso ${k}: accept incompleto`);
    } else assert.doesNotThrow(() => attempt([]), `caso ${k}: senza perdenti accept non serve`);
    assert.equal(next.audit.at(-1)!.moves, undefined, `caso ${k}: nessun movimento`);
    assert.deepEqual(next.lots, s.lots, `caso ${k}: giacenze invariate`);
    for (const o of next.orders) {
      if (o.id === a) continue;
      const lost = (o.log ?? []).filter(e => e.at === at && e.delta < 0).reduce((t, e) => t - e.delta, 0);
      const said = losers.find(l => l.orderId === o.id);
      assert.equal(lost, said?.quantity ?? 0, `caso ${k}: perdita di ${o.customer}`);
      if (said?.ready) assert.notEqual(o.status, 'prepared', `caso ${k}: perdente pronto rimesso prenotato`);
    }
    // Cartone rotto sulla conferma di un altro ordine (se c'è una riga di almeno 2 cartoni non pronto).
    const c = next.orders.find(o => o.status === 'reserved' && o.lines.some(l => l.quantity - l.shipped >= 2));
    if (!c) continue;
    const row = c.lines.find(l => l.quantity - l.shipped >= 2)!;
    const open = c.lines.filter(l => l.quantity > l.shipped);
    const later = rnd() < 0.5;
    let r = act(next, { type: 'order.prepare', orderId: c.id, lines: open.map(l => l === row ? { lotId: l.lotId, quantity: l.quantity - l.shipped - 1, reason: 'altro', note: 'cartone rotto' } : { lotId: l.lotId, quantity: l.quantity - l.shipped }), broken: [{ lotId: row.lotId, quantity: 1, later }], confirmPartial: true } as Action, at);
    const before = others(r, c.id);
    assert.deepEqual(before, others(next, c.id), `caso ${k}: la conferma con il cartone rotto non tocca altri ordini`);
    r = act(r, { type: 'lot.scrap', lotId: row.lotId, quantity: 1, fromBlocked: false, reason: 'Cartone rotto (prova)', responsible: 'Ufficio PROVA', brokenOf: { orderId: c.id, n: order(r, c.id).prepared!.n } } as Action, at);
    assert.deepEqual(others(r, c.id), before, `caso ${k}: lo scarto con brokenOf non tocca altri ordini`);
    brokenRuns++;
  }
  assert.ok(saved >= 100, `salvati ${saved}`); assert.ok(refused >= 30, `rifiutati ${refused}`); assert.ok(brokenRuns >= 50, `cartoni rotti ${brokenRuns}`);
});

