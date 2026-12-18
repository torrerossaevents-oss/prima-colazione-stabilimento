/**
 * Flusso completo, pezzo F10 (progetto v2/v3/v4): ricerca nello storico con pedana, camion, produzione e data del
 * documento. Richiesta di Teo (fascicolo 14/12, «Nuove richieste», punto 3): prodotto + lotto, solo lotto o solo codice,
 * e il risultato dice quando è stato prodotto, quando venduto, a chi, quanto, con quale documento, su quale camion o pedana.
 * - Pedana (R1 della v3): dall'ultima versione delle pedane dell'uscita, solo se le somme tornano; altrimenti «pedane da
 *   ricontrollare» e nessuna pedana. Dopo fixShippedLot 261204 → 261205 × 10: 261204 = P1 (30), 261205 = P1 (10).
 * - Caso 1b della v4: voce «partito-diverso» aperta → «da correggere in TeamSystem»; chiusa → la scritta sparisce.
 * - «pedana proposta in automatico» con la versione auto e il lotto vecchio su più pedane.
 * - Ordine diviso, un camion: il lotto dell'uscita 2 dà DDT 821 con M1.
 * - «Merce non partita» (F7): «parte più tardi» e «non partita» nella riga; non partita = non conta nel venduto.
 * - Giorno di produzione: lavorazioni del lotto, altrimenti il codice AAMMGG.
 * - Move.day: un documento del 31/12 registrato il 2/1 sta nel periodo che finisce il 31/12, non in quello dal 1/1.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { type Action, type LoadPallet, type State } from '../lib/domain.ts';
import { movesFromAudit, producedText, recallCsv, recallLot, recallNoContactText, receivedThirdText, type RecallMove } from '../lib/lot-recall.ts';
import { productHistory, traceCsv, traceCsvName, tracePeriodText, traceTotalsText } from '../lib/trace-search.ts';
import { act, base, check, lastOrder, lotId, newOrder, order, prepare, dispatch, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const M1 = 'Furgone PROVA 1';
const M2 = 'Furgone PROVA 2';
const P = (s: State, orderId: string, extra: Record<string, unknown> = {}, now?: string) => act(s, { type: 'order.prepare', orderId, ...extra } as Action, now);
const ISSUE = (s: State, orderId: string, number: string, date = TODAY, now?: string) =>
  act(s, { type: 'ts.issue', entries: [{ ref: order(s, orderId).ts!.ref, number, date }], source: 'mano' }, now);
const pal = (s: State, k: LoadPallet['k'], ...rows: [string, number][]): LoadPallet => ({ k, r: rows.map(([code, q]) => [lotId(s, code), q]) });
const SHIPFIX = (s: State, orderId: string, from: string, to: string, quantity: number) =>
  act(s, { type: 'order.fixShippedLot', orderId, n: 1, fromLotId: lotId(s, from), toLotId: lotId(s, to), quantity, reason: 'Lotto letto male sul foglio (prova)', responsible: 'Ufficio PROVA' } as Action);
const product = (s: State, code: string) => s.products.find(p => p.code === code)!.id;
const recall = (s: State, lot: string, code?: string) => recallLot({ state: s, lot, ...(code ? { productId: product(s, code) } : {}), moves: movesFromAudit(s.audit), archiveIncluded: false, today: TODAY });
const rowOf = (s: State, lot: string, code: string) => { const it = recall(s, lot, code).items[0]; assert.equal(it.received.length, 1, `una riga per ${lot}`); return it.received[0]; };
const history = (s: State, code: string, from = '2026-12-01', to = '2026-12-31', moves: RecallMove[] = movesFromAudit(s.audit)) =>
  productHistory({ state: s, productId: product(s, code), from, to, moves, archiveIncluded: false, today: TODAY });

/** Uscita 1 di Market PROVA Bianchi partita con il DDT 812 (scarico al numero), pedane confermate, mezzo M1. */
function departed(lines: [string, number][], pallets: (s: State) => LoadPallet[]): { s: State; a: string } {
  let s = base();
  s = newOrder(s, '8101', lines); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: pallets(s), vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]); s = ISSUE(s, a, '812');
  assert.equal(order(s, a).status, 'dispatched');
  return { s, a };
}
/** Prova sulla carta della v3: 261204 × 40, 261206 × 20; P1 mista 40 + 14, P2 resto 261206 × 6. */
const palletsB = (s: State) => [pal(s, 'mista', ['261204', 40], ['261206', 14]), pal(s, 'strati', ['261206', 6])];
/** 261204 × 60 su due pedane (P1 intera 54, P2 mista 6 + 261206 × 10). */
const palletsA = (s: State) => [pal(s, 'intera', ['261204', 54]), pal(s, 'mista', ['261204', 6], ['261206', 10])];

test('pedana e camion nella riga: P1 (40), mezzo e documento con la data; giorno di produzione dal codice del lotto', () => {
  const { s } = departed([['261204', 40], ['261206', 20]], palletsB);
  const x = rowOf(s, '261204', '00123');
  assert.equal(x.pallets, 'P1 (40)');
  assert.equal(x.vehicle, M1);
  assert.equal(x.document, 'DDT 812 del 11/12/2026');
  assert.equal(x.palletsCheck, undefined); assert.equal(x.tsFix, undefined); assert.equal(x.notLeft, undefined);
  assert.deepEqual(rowOf(s, '261206', '00124').pallets, 'P1 (14), P2 (6)');
  const it = recall(s, '261204', '00123').items[0];
  assert.deepEqual([it.produced, it.producedFromCode], [['2026-12-04'], true], 'nessuna lavorazione: il giorno scritto nel lotto');
  assert.equal(producedText(it), 'Prodotto il 04/12/2026 (dal codice del lotto)');
  // Solo lotto (tutti gli articoli con quel codice): stessa riga.
  assert.equal(recall(s, '261204').items[0].received[0].pallets, 'P1 (40)');
  // Ricerca per articolo: la stessa pedana, lo stesso mezzo, il giorno di produzione.
  const h = history(s, '00123');
  assert.equal(h.sales.length, 1);
  assert.deepEqual([h.sales[0].pallets, h.sales[0].vehicle, h.sales[0].produced, h.sales[0].document], ['P1 (40)', M1, '2026-12-04', 'DDT 812/2026 del 11/12/2026']);
  check(s);
});

test('dopo fixShippedLot 261204 → 261205 × 10 (v3): 261204 = P1 (30), mai 40; 261205 = P1 (10); caso 1b «da correggere in TeamSystem»', () => {
  const made = departed([['261204', 40], ['261206', 20]], palletsB); const { a } = made; let { s } = made;
  s = SHIPFIX(s, a, '261204', '261205', 10);
  const old = rowOf(s, '261204', '00123');
  assert.equal(old.pallets, 'P1 (30)');
  assert.equal(old.quantity, 30);
  assert.equal(old.tsFix, true, 'voce partito-diverso aperta');
  assert.equal(old.palletsAuto, undefined, 'il lotto vecchio stava su una pedana sola');
  const neu = rowOf(s, '261205', '00123');
  assert.equal(neu.pallets, 'P1 (10)');
  assert.equal(neu.corrected, true);
  assert.match(receivedThirdText(old), /da correggere in TeamSystem/);
  assert.match(recallCsv(recall(s, '261204', '00123')), /da correggere in TeamSystem · pedana P1 \(30\)/);
  // Ricerca per articolo: due righe (261204 × 30 e 261205 × 10), tutte e due con la voce aperta.
  const h = history(s, '00123');
  assert.deepEqual(h.sales.map(x => [x.lot, x.quantity, x.pallets, x.tsFix]), [['261204', 30, 'P1 (30)', true], ['261205', 10, 'P1 (10)', true]]);
  // La voce chiusa con ts.fixDone: la scritta sparisce.
  const fix = s.tsFixes!.find(f => f.kind === 'partito-diverso' && f.orderId === a)!;
  s = act(s, { type: 'ts.fixDone', fixId: fix.id, reason: 'DDT corretto in TeamSystem (prova)' });
  assert.equal(rowOf(s, '261204', '00123').tsFix, undefined);
  check(s);
});

test('caso 1c: fixShippedLot senza documento di TeamSystem: nessuna voce, nessun «da correggere»', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 40]]); const a = lastOrder(s);
  s = prepare(s, a); s = dispatch(s, a, { documentRef: 'Consegna PROVA senza numero' });
  s = SHIPFIX(s, a, '261204', '261205', 10);
  assert.equal(rowOf(s, '261204', '00123').tsFix, undefined);
  assert.equal(rowOf(s, '261204', '00123').pallets, undefined, 'ordine di prima: nessuna pedana confermata');
});

test('versione automatica con il lotto vecchio su più pedane: «pedana proposta in automatico»', () => {
  const made = departed([['261204', 60], ['261206', 10]], palletsA); const { a } = made; let { s } = made;
  s = SHIPFIX(s, a, '261204', '261205', 10);
  const neu = rowOf(s, '261205', '00123');
  assert.equal(neu.palletsAuto, true);
  assert.equal(neu.pallets, 'P1 (4), P2 (6)');
  assert.match(receivedThirdText(neu), /pedana proposta in automatico/);
  assert.equal(history(s, '00123').sales.find(x => x.lot === '261205')!.palletsAuto, true);
});

test('caso 9: correzione della partenza che non torna con le pedane = «pedane da ricontrollare», nessuna pedana', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 65], ['261206', 10]]); const a = lastOrder(s);
  const lines = [{ lotId: lotId(s, '261204'), quantity: 60, reason: 'mancano' }, { lotId: lotId(s, '261206'), quantity: 10 }];
  s = P(s, a, { lines, load: { pallets: palletsA(s), vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]); s = ISSUE(s, a, '812');
  s = prepare(s, a); s = dispatch(s, a, { correctionOf: 1 });
  const x = rowOf(s, '261204', '00123');
  assert.equal(x.palletsCheck, true);
  assert.equal(x.pallets, undefined, 'mai un lotto o una quantità che non torna');
  assert.equal(x.quantity, 65);
  assert.match(receivedThirdText(x), /pedane da ricontrollare/);
  assert.equal(history(s, '00123').sales[0].palletsCheck, true);
});

test('ordine diviso, un camion (v4): il lotto dell’uscita 2 dà DDT 821 con M1', () => {
  let s = base();
  s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, M2), active: false });
  s = newOrder(s, '8101', [['261204', 60], ['261206', 60]]); const c = lastOrder(s);
  s = P(s, c, { lines: [{ lotId: lotId(s, '261204'), quantity: 60 }, { lotId: lotId(s, '261206'), quantity: 0, reason: 'mezzo' }], load: { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261204', 6])], vehicleId: vehicleId(s, M1) } });
  s = send(s, [c]); s = ISSUE(s, c, '820');
  s = P(s, c, { load: { pallets: [pal(s, 'intera', ['261206', 54]), pal(s, 'strati', ['261206', 6])] } });
  s = send(s, [c]); s = ISSUE(s, c, '821');
  const x = rowOf(s, '261206', '00124');
  assert.deepEqual([x.document, x.vehicle, x.n, x.pallets], ['DDT 821 del 11/12/2026', M1, 2, 'P1 (54), P2 (6)']);
  const y = rowOf(s, '261204', '00123');
  assert.deepEqual([y.document, y.vehicle, y.n, y.pallets], ['DDT 820 del 11/12/2026', M1, 1, 'P1 (54), P2 (6)']);
  check(s);
});

test('«Merce non partita»: «parte più tardi» nella riga; «non partita» resta in elenco ma non conta nel venduto', () => {
  const made = departed([['261204', 54], ['261206', 10]], s => [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261206', 10])]); const { a } = made; let { s } = made;
  s = act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'later', day: '2026-12-14', where: 'cella', reason: 'Camion guasto (prova)' } as Action);
  let x = rowOf(s, '261204', '00123');
  assert.deepEqual(x.late, { day: '2026-12-14', where: 'cella' });
  assert.match(receivedThirdText(x), /parte più tardi, il 14\/12\/2026, ferma in cella/);
  assert.equal(history(s, '00123').totals.sold, 54, 'parte più tardi: la merce è venduta');
  s = act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'never', reason: 'Il cliente non la vuole più (prova)' } as Action);
  x = rowOf(s, '261204', '00123');
  assert.equal(x.notLeft, true);
  assert.match(receivedThirdText(x), /^NON PARTITA/);
  assert.doesNotMatch(receivedThirdText(x), /parte più tardi/, 'non parte più vince su più tardi');
  assert.equal(recallNoContactText(recall(s, '261204', '00123')), '', 'chi non l’ha ricevuto non va chiamato');
  const h = history(s, '00123');
  assert.equal(h.sales.length, 1, 'la riga resta');
  assert.equal(h.sales[0].notLeft, true);
  assert.deepEqual([h.totals.sold, h.totals.customers, h.byCustomer.length], [0, 0, 0], 'non conta nel venduto');
  assert.equal(recall(s, '261204', '00123').items[0].balance.diff, 0, 'il conto del lotto torna');
  check(s);
});

test('giorno di produzione: dalle lavorazioni del lotto; più giorni con «Continua il lotto»', () => {
  const s = base();
  const p = s.products.find(x => x.code === '00123')!;
  const session = (day: string) => ({ id: 'ses-' + day, day, productId: p.id, productCode: p.code, productName: p.name, lotCode: '261204', expiry: '2027-12-04', unit: 'CRT', unitsPerBox: 1, cartons: 10, operator: 'Operatore PROVA', status: 'closed' }) as unknown as State['sessions'][number];
  const withSessions: State = { ...s, sessions: [session('2026-12-05'), session('2026-12-04'), session('2026-12-04')] };
  const it = recall(withSessions, '261204', '00123').items[0];
  assert.deepEqual([it.produced, it.producedFromCode], [['2026-12-04', '2026-12-05'], false]);
  assert.equal(producedText(it), 'Prodotto il 04/12/2026 e il 05/12/2026');
  assert.equal(producedText({ produced: [], producedFromCode: false }), 'Giorno di produzione non noto');
  assert.deepEqual(recall(s, 'PROVA-X').items, []);
});

test('Move.day: documento del 31/12 registrato il 2/1 nel periodo che finisce il 31/12, non in quello dal 1/1', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 30]], {}, '2026-12-31T08:00:00.000Z'); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: [pal(s, 'strati', ['261204', 30])], vehicleId: vehicleId(s, M1) } }, '2026-12-31T09:00:00.000Z');
  s = send(s, [a], 'DDT', '2026-12-31T09:30:00.000Z');
  s = ISSUE(s, a, '900', '2026-12-31', '2027-01-02T08:00:00.000Z');
  const dec = history(s, '00123', '2026-12-01', '2026-12-31');
  assert.deepEqual(dec.sales.map(x => [x.date, x.document, x.quantity, x.pallets]), [['2026-12-31', 'DDT 900/2026 del 31/12/2026', 30, 'P1 (30)']]);
  assert.equal(history(s, '00123', '2027-01-01', '2027-01-31').sales.length, 0);
  // Entrate e resi con la data del documento: contano in quel giorno, non in quello della registrazione.
  const lot = lotId(s, '261204');
  const moves: RecallMove[] = [
    { at: '2027-01-02T08:00:00.000Z', day: '2026-12-31', action: 'lot.receive', detail: 'Entrata PROVA con documento del 31/12', lotId: lot, delta: 12, kind: 'receive' },
    { at: '2027-01-02T09:00:00.000Z', action: 'lot.receive', detail: 'Entrata PROVA senza documento', lotId: lot, delta: 5, kind: 'receive' },
  ];
  assert.deepEqual(history(s, '00123', '2026-12-01', '2026-12-31', moves).production.map(x => [x.kind, x.day, x.cartons]), [['entrata', '2026-12-31', 12]]);
  assert.deepEqual(history(s, '00123', '2027-01-01', '2027-01-31', moves).production.map(x => [x.kind, x.day, x.cartons]), [['entrata', '2027-01-02', 5]]);
  // «Altri movimenti» del richiamo portano la data del documento.
  const r = recallLot({ state: s, lot: '261204', productId: product(s, '00123'), moves, archiveIncluded: false, today: '2027-01-02' });
  assert.deepEqual(r.items[0].otherMoves.map(m => m.day), ['2026-12-31', undefined]);
  assert.match(recallCsv(r), /Entrata PROVA con documento del 31\/12 · documento del 31\/12\/2026/);
});

test('testi e CSV della ricerca per articolo: totali, periodo, una riga per vendita con pedana e note', () => {
  const made = departed([['261204', 54], ['261206', 10]], s => [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261206', 10])]); const { a } = made; let { s } = made;
  let h = history(s, '00123');
  assert.equal(tracePeriodText(h), 'Dal 01/12/2026 al 31/12/2026');
  assert.equal(traceTotalsText(h), 'Venduti 54 CRT a 1 cliente in 1 uscita · entrati 300 CRT');
  s = act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'never', reason: 'Il cliente non la vuole più (prova)' } as Action);
  h = history(s, '00123');
  assert.equal(traceTotalsText(h), 'Nessuna vendita nel periodo · entrati 300 CRT');
  const csv = traceCsv(h);
  assert.ok(csv.startsWith('\ufeff"Sezione";"Codice articolo"'));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 5, 'intestazione, una vendita, due entrate, limiti');
  for (const line of lines) assert.equal(line.split('";"').length, 17, 'stesse colonne in ogni riga');
  assert.match(lines[1], /"Vendita";"00123";"Cornetto vuoto PROVA";"11\/12\/2026";"DDT 812\/2026 del 11\/12\/2026";"Market PROVA Bianchi"/);
  assert.match(lines[1], /"04\/12\/2026";"54";"CRT";"54";"Furgone PROVA 1 · AB123CD";"pedana P1 \(54\)";"ordine [0-9A-F]{8} uscita 1 · non partita: non conta come consegnata"/);
  assert.equal(traceCsvName(h), 'prima-colazione-storico-00123-2026-12-01-2026-12-31.csv');
});
