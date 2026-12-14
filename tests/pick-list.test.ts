/**
 * Foglio di preparazione (M1, solo lettura): righe aperte dell'ordine in ordine codice → scadenza, «SCADE PRIMA»,
 * lotto scaduto (da non preparare, fuori dai totali), titolo dell'etichetta anche dopo uno spostamento, nota del lotto
 * più vecchio, lotti più vecchi per l'ufficio con le quantità, pagine, data consigliata, e cosa entra in una riga
 * (`pickRowLayout`, `fitText`, misure vere dei caratteri). Dati inventati.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type Context, type LabelTemplate, type Lot, type Order, type Product, type State } from '../lib/domain.ts';
import { printNameClass, bigWidthMm, cellCartonsText, cellDateText, cellDeliveryText, cellPages, cellRowLayout, cellShowArea, cellTotalText, fitPt, fitText, looseText, olderPages, olderRowMm, pickBatch, pickCartonsText, pickDateText, pickDelivery, pickList, pickPages, pickRowLayout, pickTotalsText, PICK_COL, PICK_EXPIRED_OFFICE, PICK_OLDER_PAGE_MM, PICK_OTHER_TITLES_SHORT, PICK_ROW_CONTENT_MM, PICK_ROWS_LAST_PAGE, PICK_ROWS_PER_PAGE, type OlderLot, type PickRow } from '../lib/pick-list.ts';

const TODAY = '2026-12-02';
let seq = 0;
const ctx = (now = TODAY + 'T07:00:00.000Z', extra: Context = {}): Context => ({ now, id: () => 'id-' + String(++seq).padStart(4, '0'), ...extra });
const act = (s: State, a: Action, c = ctx()) => applyAction(s, a, { ...c, legacyDispatch: true });
const product = (id: string, code: string, name: string, unit = 'CRT', unitsPerBox = 1): Product => ({ id, code, name, kind: 'finished', unit, unitsPerBox, minStock: 0 });
const lot = (id: string, productId: string, code: string, expiry: string, quantity: number, area = 'Cella PROVA', blocked = 0): Lot => ({ id, productId, code, expiry, area, quantity, blocked });
const order = (id: string, lines: [string, number, number?][], status: Order['status'] = 'reserved'): Order => ({ id, customer: 'Cliente PROVA', destination: 'Via Prova 1', date: TODAY, status, lines: lines.map(([lotId, quantity, shipped]) => ({ lotId, quantity, shipped: shipped ?? 0 })), documents: [] });
const label = (id: string, codes: string[], title?: string, extra: Partial<LabelTemplate> = {}): LabelTemplate => ({ id, folder: 'PROVA', name: id, codes, status: 'manca', ...(title ? { title } : {}), ...extra });

function base(): State {
  const s = initialState();
  s.products = [product('pA', 'A10', 'Cornetto PROVA gestionale'), product('pB', 'B20', 'Treccia PROVA gestionale'), product('pC', 'C30', 'Biscotti PROVA', 'PZ', 12)];
  s.lots = [
    lot('a1', 'pA', '261120', '2027-11-20', 40, 'Cella 2 PROVA'),
    lot('a2', 'pA', '261101', '2027-11-01', 30, 'Cella 2 PROVA'),
    lot('a0', 'pA', '261015', '2027-10-15', 20, 'Cella 2 PROVA'), // più vecchio, tutto prenotato da un altro ordine
    lot('b1', 'pB', '261110', '2027-11-10', 25, 'Cella 1 PROVA'),
    lot('b0', 'pB', '251001', '2026-10-01', 5, 'Cella 1 PROVA'),     // più vecchio, scaduto
    lot('b9', 'pB', '261001', '2027-10-01', 8, 'Cella 1 PROVA', 8), // più vecchio, bloccato
    lot('c1', 'pC', 'C-PROVA', '', 100, 'Cella 1 PROVA'),
  ];
  s.labels = [label('lab-A', ['A10'], 'CORNETTO GRANDE PROVA'), label('lab-B', ['B20'])];
  s.orders = [order('ord-main-0001', [['a1', 10], ['a2', 30], ['b1', 20, 5], ['c1', 30]]), order('ord-other-002', [['a0', 20]])];
  return s;
}

test('foglio: solo righe aperte, ordine codice → scadenza (area su ogni riga), totali', () => {
  const s = base();
  const list = pickList(s, s.orders[0], TODAY);
  assert.deepEqual(list.rows.map(r => [r.code, r.lot, r.area]), [['A10', '261101', 'Cella 2 PROVA'], ['A10', '261120', 'Cella 2 PROVA'], ['B20', '261110', 'Cella 1 PROVA'], ['C30', 'C-PROVA', 'Cella 1 PROVA']]);
  assert.equal(list.rows.find(r => r.lot === '261110')!.quantity, 15, 'residuo dopo una partenza parziale');
  const done = { ...s.orders[0], lines: s.orders[0].lines.map(l => l.lotId === 'c1' ? { ...l, shipped: 30 } : l) };
  assert.equal(pickList(s, done, TODAY).rows.some(r => r.lot === 'C-PROVA'), false, 'riga già partita: fuori dal foglio');
  assert.equal(list.totalRows, 4);
  assert.equal(list.totalCartons, 15 + 2 + 30 + 10);
  assert.deepEqual(list.loose, [{ unit: 'PZ', quantity: 6 }]);
  assert.equal(pickTotalsText(list), '4 righe · 57 cartoni + 6 PZ sciolti', 'senza lotti scaduti niente «da preparare»');
});

test('foglio: scadenza in ordine crescente per articolo e «SCADE PRIMA» sulla prima riga di ogni articolo', () => {
  const s = base();
  const rows = pickList(s, s.orders[0], TODAY).rows;
  const a = rows.filter(r => r.code === 'A10');
  assert.deepEqual(a.map(r => r.expiry), ['01/11/2027', '20/11/2027']);
  assert.deepEqual(a.map(r => r.firstOfArticle), [true, false]);
  assert.deepEqual(rows.filter(r => r.firstOfArticle).map(r => r.code), ['A10', 'B20'], 'mai «SCADE PRIMA» su «senza scadenza»');
  assert.equal(rows.find(r => r.code === 'C30')!.expiry, '', 'lotto senza scadenza');
  // Stesso articolo in due aree: per scadenza, non per area; «SCADE PRIMA» sulla prima riga.
  s.lots.push(lot('a3', 'pA', '261020', '2027-10-20', 9, 'Cella 9 PROVA'));
  s.orders[0].lines.push({ lotId: 'a3', quantity: 2, shipped: 0 });
  const two = pickList(s, s.orders[0], TODAY).rows.filter(r => r.code === 'A10');
  assert.deepEqual(two.map(r => [r.lot, r.area, r.firstOfArticle]), [['261020', 'Cella 9 PROVA', true], ['261101', 'Cella 2 PROVA', false], ['261120', 'Cella 2 PROVA', false]]);
});

test('foglio: unità diversa da CRT con cartoni e pezzi sciolti', () => {
  const s = base();
  const c = pickList(s, s.orders[0], TODAY).rows.find(r => r.code === 'C30')!;
  assert.deepEqual([c.quantity, c.unit, c.cartons, c.loose], [30, 'PZ', 2, 6]);
});

test('foglio: senza lavorazioni il titolo viene dal catalogo; lotto senza modello o modello senza titolo', () => {
  const s = base();
  const rows = pickList(s, s.orders[0], TODAY).rows;
  assert.equal(rows.find(r => r.lot === '261101')!.title, 'CORNETTO GRANDE PROVA', 'dal catalogo');
  assert.equal(rows.find(r => r.code === 'B20')!.title, undefined, 'modello senza titolo');
  assert.equal(rows.find(r => r.code === 'C30')!.title, undefined, 'nessun modello per l’articolo');
  assert.equal(rows.find(r => r.code === 'C30')!.name, 'Biscotti PROVA');
});

/** Articolo con due modelli nel catalogo; la lavorazione usa il SECONDO. Poi parte del lotto va in un'altra area. */
function produced(expiryMonths?: number) {
  let s = act(initialState(), { type: 'product.add', product: { code: 'F40', name: 'Fagottino PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'settings.update', settings: { productionArea: 'Cella 1 PROVA' } });
  s = act(s, { type: 'labels.import', labels: [
    { id: 'f40-a', folder: 'PROVA', name: 'Fagottino A', title: 'FAGOTTINO PRIMO MODELLO PROVA', codes: ['F40'], status: 'manca' },
    { id: 'f40-b', folder: 'PROVA', name: 'Fagottino B', title: 'FAGOTTINO DELLA LAVORAZIONE PROVA', codes: ['F40'], status: 'manca', ...(expiryMonths ? { expiryMonths } : {}) },
  ] });
  s = act(s, { type: 'production.start', ident: 'P1', code: 'F40', operator: 'Operatore PROVA', labelId: 'f40-b' });
  const run = s.sessions[0].id;
  s = act(s, { type: 'production.count', sessionId: run, cartons: 50 });
  s = act(s, { type: 'production.close', sessionId: run }, ctx(TODAY + 'T09:00:00.000Z'));
  return s;
}

test('foglio: titolo dalla lavorazione del lotto anche dopo lot.transfer (nuovo id del lotto)', () => {
  let s = produced();
  const loaded = s.lots[0];
  s = act(s, { type: 'lot.transfer', lotId: loaded.id, quantity: 20, area: 'Cella 2 PROVA' });
  const moved = s.lots.find(l => l.area === 'Cella 2 PROVA')!;
  assert.notEqual(moved.id, loaded.id, 'lo spostamento crea un lotto nuovo');
  s = act(s, { type: 'order.create', order: { customer: 'Cliente PROVA', delivery: 'noi', destination: 'Via Prova 1', date: TODAY, lines: [{ lotId: moved.id, quantity: 10 }] } });
  const row = pickList(s, s.orders[0], TODAY).rows[0];
  assert.equal(row.title, 'FAGOTTINO DELLA LAVORAZIONE PROVA', 'non il primo modello del catalogo');
  assert.equal(row.otherTitles, undefined);
  // Una seconda lavorazione dello stesso lotto con l'altro modello: «etichette diverse».
  s = act(s, { type: 'production.start', ident: 'P2', code: 'F40', operator: 'Operatore PROVA', labelId: 'f40-a' }, ctx(TODAY + 'T10:00:00.000Z'));
  const second = s.sessions.at(-1)!.id;
  s = act(s, { type: 'production.count', sessionId: second, cartons: 5 }, ctx(TODAY + 'T10:10:00.000Z'));
  s = act(s, { type: 'production.close', sessionId: second }, ctx(TODAY + 'T10:20:00.000Z'));
  const again = pickList(s, s.orders[0], TODAY).rows[0];
  assert.equal(again.title, 'FAGOTTINO PRIMO MODELLO PROVA', 'la lavorazione più recente');
  assert.deepEqual(again.otherTitles, ['FAGOTTINO DELLA LAVORAZIONE PROVA']);
});

test('foglio: lotto assegnato e poi scaduto: riga «LOTTO SCADUTO», mai «SCADE PRIMA»', () => {
  // Ordine del 25/11 senza data (con una data consigliata il 05/12 il lotto del 03/12 non si proporrebbe); FEFO assegna il lotto che scade il 03/12; il foglio si stampa il 05/12.
  let s = act(initialState(), { type: 'product.add', product: { code: 'H60', name: 'Ciambella PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, ctx('2026-11-25T08:00:00.000Z'));
  const p = s.products[0].id;
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261203', expiry: '2026-12-03', area: 'Cella PROVA', quantity: 10 } }, ctx('2026-11-25T08:01:00.000Z'));
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '270101', expiry: '2027-01-01', area: 'Cella PROVA', quantity: 10 } }, ctx('2026-11-25T08:02:00.000Z'));
  s = act(s, { type: 'order.create', order: { customer: 'Cliente PROVA', delivery: 'noi', destination: 'Via Prova 1', lines: [{ productId: p, quantity: 15 }] } }, ctx('2026-11-25T08:03:00.000Z'));
  const before = pickList(s, s.orders[0], '2026-11-25').rows;
  assert.deepEqual(before.map(r => [r.lot, r.expired, r.firstOfArticle]), [['261203', false, true], ['270101', false, false]]);
  const after = pickList(s, s.orders[0], '2026-12-05').rows;
  assert.deepEqual(after.map(r => [r.lot, r.expired, r.firstOfArticle]), [['261203', true, false], ['270101', false, true]]);
  // Totali solo delle righe da preparare: il lotto scaduto (10) è a parte.
  const beforeList = pickList(s, s.orders[0], '2026-11-25');
  assert.equal(pickTotalsText(beforeList), '2 righe · 15 cartoni');
  const list = pickList(s, s.orders[0], '2026-12-05');
  assert.deepEqual([list.totalRows, list.totalCartons, list.expiredRows, list.expired], [1, 5, 1, [{ unit: 'CRT', quantity: 10 }]]);
  assert.equal(pickCartonsText(list), '5 cartoni', '«Cartoni contati» del controllo finale');
  assert.equal(pickTotalsText(list), '1 riga da preparare · 5 cartoni (+ 10 CRT di lotti scaduti: non preparare)');
});

test('foglio: senza lavorazioni e con più titoli nel catalogo, «titolo non certo»', () => {
  const s = base();
  s.labels!.push(label('lab-A2', ['A10'], 'CORNETTO PICCOLO PROVA'));
  const row = pickList(s, s.orders[0], TODAY).rows.find(r => r.code === 'A10')!;
  assert.equal(row.title, undefined);
  assert.deepEqual(row.uncertainTitles, ['CORNETTO GRANDE PROVA', 'CORNETTO PICCOLO PROVA']);
});

test('foglio: T01 e T1 restano due articoli diversi; sciolti per unità', () => {
  const s = initialState();
  s.products = [product('p1', 'T01', 'Primo PROVA', 'PZ', 10), product('p2', 'T1', 'Secondo PROVA', 'KG', 4)];
  s.lots = [lot('x1', 'p1', 'L1', '2027-01-01', 50), lot('x2', 'p2', 'L2', '2026-12-31', 50), lot('x3', 'p1', 'L3', '2027-02-01', 50)];
  s.orders = [order('o-1', [['x1', 16], ['x2', 9], ['x3', 3]])];
  const list = pickList(s, s.orders[0], TODAY);
  assert.deepEqual(list.rows.map(r => r.code), ['T01', 'T01', 'T1'], 'le righe dello stesso articolo stanno insieme');
  assert.deepEqual(list.rows.map(r => r.firstOfArticle), [true, false, true]);
  assert.deepEqual(list.loose, [{ unit: 'KG', quantity: 1 }, { unit: 'PZ', quantity: 9 }]);
  assert.equal(looseText(list.loose), '1 KG + 9 PZ');
});

/** Un lotto vecchio O (20) e uno nuovo N (30) dello stesso articolo; l'ordine principale prende N. */
function twoLots() {
  let s = act(initialState(), { type: 'product.add', product: { code: 'G50', name: 'Girella PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const p = s.products[0].id;
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261210', expiry: '2027-01-10', area: 'Cella PROVA', quantity: 20 } });
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261220', expiry: '2027-12-20', area: 'Cella PROVA', quantity: 30 } });
  return { s, p, old: s.lots[0], fresh: s.lots[1] };
}
const orderOn = (s: State, lotId: string, quantity: number, customer = 'Cliente PROVA') => act(s, { type: 'order.create', order: { customer, delivery: 'noi', destination: 'Via Prova 1', date: TODAY, lines: [{ lotId, quantity }] } });

test('nota del lotto più vecchio: solo se è prenotato da un altro ordine e non ha merce libera', () => {
  const { s: s0, old, fresh } = twoLots();
  const noteOf = (s: State) => pickList(s, s.orders.find(o => o.customer === 'Principale PROVA')!, TODAY).rows[0].olderNote;
  // Tutto il lotto vecchio prenotato dall'altro ordine: nota.
  let s = orderOn(s0, old.id, 20, 'Altro PROVA'); s = orderOn(s, fresh.id, 5, 'Principale PROVA');
  const other = s.orders[0].id.slice(0, 8).toUpperCase();
  assert.equal(noteOf(s), `lotto più vecchio già prenotato (ordine ${other})`);
  // (a) Il lotto vecchio scade: niente nota.
  assert.equal(pickList(s, s.orders[1], '2027-01-11').rows[0].olderNote, undefined, 'scaduto');
  // (b) Prenotato in parte, il resto bloccato: nessuna merce libera → nota.
  s = orderOn(s0, old.id, 10, 'Altro PROVA'); s = orderOn(s, fresh.id, 5, 'Principale PROVA');
  assert.equal(noteOf(s), undefined, 'prenotato in parte: 10 liberi');
  const fully = act(s, { type: 'lot.block', lotId: old.id, blocked: 10 });
  assert.match(noteOf(fully)!, /lotto più vecchio già prenotato/, 'il resto bloccato: niente di libero');
  // (c) Bloccato solo in parte: 5 liberi → niente nota.
  const partly = act(s, { type: 'lot.block', lotId: old.id, blocked: 5 });
  assert.equal(noteOf(partly), undefined, 'bloccato in parte: 5 liberi');
});

test('copia dell’ufficio: lotto più vecchio liberato dopo l’ordine (create → create → cancel), con le quantità', () => {
  const { s: s0, old, fresh } = twoLots();
  let s = orderOn(s0, old.id, 20, 'Altro PROVA'); s = orderOn(s, fresh.id, 5, 'Principale PROVA');
  const main = () => s.orders.find(o => o.customer === 'Principale PROVA')!;
  const other = s.orders[0].id.slice(0, 8).toUpperCase();
  assert.deepEqual(pickList(s, main(), TODAY).olderUnassigned.map(o => o.reason), [`20 prenotati dall'ordine ${other}`]);
  s = act(s, { type: 'order.cancel', orderId: s.orders[0].id });
  const list = pickList(s, main(), TODAY);
  assert.deepEqual(list.olderUnassigned.map(o => [o.lot, o.reason]), [['261210', '20 liberi: arrivati o liberati dopo l’ordine']]);
  assert.equal(list.rows[0].olderNote, undefined, 'con merce libera niente nota sulla riga');
  // Prenotato in parte e bloccato in parte: tutte le quantità, prima i liberi.
  s = orderOn(s, old.id, 6, 'Terzo PROVA'); s = act(s, { type: 'lot.block', lotId: old.id, blocked: 4 });
  const third = s.orders.at(-1)!.id.slice(0, 8).toUpperCase();
  assert.deepEqual(pickList(s, main(), TODAY).olderUnassigned.map(o => o.reason), [`10 liberi: arrivati o liberati dopo l’ordine; 6 prenotati dall'ordine ${third}; 4 bloccati`]);
});

test('copia dell’ufficio: righe già partite fuori dal confronto (partenza parziale del lotto più vecchio, poi un’entrata)', () => {
  const { s: s0, p, old, fresh } = twoLots();
  let s = act(s0, { type: 'order.create', order: { customer: 'Principale PROVA', delivery: 'noi', destination: 'Via Prova 1', date: TODAY, lines: [{ lotId: old.id, quantity: 20 }, { lotId: fresh.id, quantity: 10 }] } });
  const id = s.orders[0].id;
  s = act(s, { type: 'order.prepare', orderId: id });
  s = act(s, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 1', quantities: [{ lotId: old.id, quantity: 20 }], note: 'resto domani (prova)' });
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261210', expiry: '2027-01-10', area: 'Cella PROVA', quantity: 7 } });
  const list = pickList(s, s.orders[0], TODAY);
  assert.deepEqual(list.rows.map(r => r.lot), ['261220'], 'sul foglio solo la riga aperta');
  assert.deepEqual(list.olderUnassigned.map(o => [o.lot, o.reason]), [['261210', '7 liberi: arrivati o liberati dopo l’ordine']]);
});

test('copia dell’ufficio: scaduti e bloccati con le quantità', () => {
  const s = base();
  s.lots.push(lot('a5', 'pA', '261105', '2027-11-05', 3, 'Cella 2 PROVA'));
  const older = pickList(s, s.orders[0], TODAY).olderUnassigned;
  assert.deepEqual(older.map(o => [o.code, o.lot, o.reason]), [
    ['A10', '261015', '20 prenotati dall\'ordine ORD-OTHE'],
    ['A10', '261105', '3 liberi: arrivati o liberati dopo l’ordine'],
    ['B20', '251001', '5 scaduti'],
    ['B20', '261001', '8 bloccati'],
  ]);
});

test('pagine: al massimo N righe, l’ultima con il controllo finale ha meno righe, almeno una', () => {
  assert.deepEqual(pickPages(1), [[0]]);
  assert.deepEqual(pickPages(PICK_ROWS_LAST_PAGE).map(p => p.length), [PICK_ROWS_LAST_PAGE]);
  for (let count = 1; count <= 60; count++) {
    const pages = pickPages(count);
    assert.deepEqual(pages.flat(), Array.from({ length: count }, (_, i) => i), 'ogni riga una volta, in ordine');
    assert.ok(pages.slice(0, -1).every(p => p.length <= PICK_ROWS_PER_PAGE && p.length > 0));
    const last = pages.at(-1)!;
    assert.ok(last.length >= 1 && last.length <= PICK_ROWS_LAST_PAGE, `ultima pagina con ${count} righe`);
  }
});

test('allegato dell’ufficio diviso per altezza', () => {
  const short: OlderLot = { productId: 'p', code: 'A1', name: 'n', lot: '261001', expiry: '01/10/2027', area: 'Cella', quantity: 1, unit: 'CRT', reason: '1 bloccati' };
  const tall: OlderLot = { ...short, reason: 'x'.repeat(200) };
  assert.ok(olderRowMm(tall) > olderRowMm(short));
  const pages = olderPages([...Array(30)].map(() => short).concat([...Array(5)].map(() => tall)));
  assert.equal(pages.flat().length, 35);
  assert.ok(pages.every(p => p.reduce((t, l) => t + olderRowMm(l), 0) <= PICK_OLDER_PAGE_MM));
});

// Larghezze vere (mm) a 22 pt, misurate: Edge sul PC reparto (revisione del 02/12/2026) e Chromium con Liberation Sans
// (stesse misure di Arial) e DejaVu Sans (più largo). La stima deve restare sempre sopra.
const MEASURED: [string, string, number][] = [
  ['Edge PC reparto', '245/MARME', 43.1],
  ['Liberation Sans', '245/MARME', 44.0], ['Liberation Sans', '985/MWHN', 40.1], ['Liberation Sans', 'ABCD1234', 38.8], ['Liberation Sans', 'C-PROVA', 34.8],
  ['Liberation Sans', 'T04/PAXY', 35.7], ['Liberation Sans', '260918', 25.9], ['Liberation Sans', '120 CRT', 30.9], ['Liberation Sans', 'WWWWWW', 43.9],
  ['DejaVu Sans', '245/MARME', 46.4], ['DejaVu Sans', '985/MWHN', 43.4], ['DejaVu Sans', 'ABCD1234', 41.6], ['DejaVu Sans', 'C-PROVA', 34.4],
  ['DejaVu Sans', 'T04/PAXY', 36.8], ['DejaVu Sans', '260918', 29.6], ['DejaVu Sans', '120 CRT', 32.3], ['DejaVu Sans', 'WWWWWW', 46.0],
  ['DejaVu Sans', 'MMMM/WW', 44.7], ['DejaVu Sans', '0000000', 34.6], ['DejaVu Sans', 'T11/PROVA-LUNGO', 73.6],
];

test('riga grande: la stima della larghezza non è mai sotto la misura vera', () => {
  for (const [font, text, mm] of MEASURED) assert.ok(bigWidthMm(text, 22) >= mm, `${font} «${text}»: stima ${bigWidthMm(text, 22).toFixed(1)} mm < ${mm} mm`);
  // Con il carattere scelto da fitText il testo misurato sta nella colonna (misura vera riportata al carattere scelto).
  for (const [font, text, mm] of MEASURED) {
    const fit = fitText(text, PICK_COL.code);
    if (fit.fits) assert.ok(mm / 22 * fit.pt <= PICK_COL.code, `${font} «${text}» a ${fit.pt} pt esce dalla colonna`);
  }
});

test('carattere della riga grande: mai a capo, mai sotto 14 pt; «…» solo quando non entra nemmeno a 14 pt', () => {
  assert.equal(fitPt('T01', 42), 30);
  assert.ok(fitPt('T04/PAX', 42) >= 20 && fitPt('T04/PAX', 42) < 30);
  assert.ok(fitPt('245/MARME', 42) < 22, 'nella revisione a 22 pt usciva dalla colonna');
  assert.equal(fitText('UN-LOTTO-MOLTO-LUNGO-PROVA', 42).fits, false);
  assert.equal(fitPt('UN-LOTTO-MOLTO-LUNGO-PROVA', 42), 14, 'mai sotto il minimo');
  assert.equal(fitText('T04/PAXY', 42).fits, true);
});

const row = (over: Partial<PickRow> = {}): PickRow => ({ lotId: 'l', productId: 'p', code: 'T01', name: 'Cornetto PROVA', lot: '261120', expiry: '20/11/2027', expired: false, firstOfArticle: true, area: 'Cella 1 PROVA', quantity: 6, unit: 'CRT', cartons: 6, loose: 0, title: 'CORNETTO PROVA', ...over });

test('riga del foglio: titolo quando c’è spazio, mai oltre l’altezza', () => {
  const l = pickRowLayout(row(), false);
  assert.deepEqual(l.notes, []);
  assert.ok(l.titleLines >= 1, 'riga semplice: il titolo c’è');
  assert.ok(l.showInfo);
  for (const office of [false, true]) for (const expired of [false, true]) for (const code of ['T01', 'T11/PROVA-LUNGO', 'CODICE-PROVA-MOLTO-LUNGO']) for (const lot of ['261120', 'LOTTO-PROVA-123']) {
    const r = row({ expired, code, lot, olderNote: 'lotto più vecchio già prenotato (ordine 6A120379)', otherTitles: ['PRIMO TITOLO PROVA', 'SECONDO TITOLO PROVA'] });
    assert.ok(pickRowLayout(r, office).usedMm <= PICK_ROW_CONTENT_MM, `${code} ${lot} scaduto=${expired} ufficio=${office}`);
  }
});

test('riga del foglio: testo intero quando c’è «…», tenuto per ultimo', () => {
  const r = row({ code: 'T11/PROVA-LUNGO', lot: 'LOTTO-PROVA-123', olderNote: 'lotto più vecchio già prenotato (ordine 6A120379)', otherTitles: ['PRIMO TITOLO PROVA', 'SECONDO TITOLO PROVA'] });
  const l = pickRowLayout(r, false);
  assert.deepEqual([l.code.fits, l.lot.fits], [false, false]);
  assert.ok(l.notes.includes('intero: T11/PROVA-LUNGO · LOTTO-PROVA-123'), 'il testo intero resta');
  assert.ok(!l.notes.some(x => x.startsWith('lotto più vecchio')), 'la nota del lotto più vecchio si toglie prima');
  assert.equal(l.titleLines, 0, 'il titolo si toglie per primo');
  assert.equal(pickRowLayout(row(), false).notes.some(x => x.startsWith('intero')), false, 'niente testo intero se entra');
});

test('riga del foglio: «etichette diverse» resta (anche accorciata) e il titolo si toglie prima', () => {
  const l = pickRowLayout(row({ otherTitles: ['PRIMO TITOLO DELL’ETICHETTA PROVA MOLTO LUNGO', 'SECONDO TITOLO DELL’ETICHETTA PROVA MOLTO LUNGO'] }), false);
  assert.ok(l.notes.some(x => x === PICK_OTHER_TITLES_SHORT || x.startsWith('etichette diverse: ')), 'mai tolta quando è l’unica nota');
  assert.ok(l.usedMm <= PICK_ROW_CONTENT_MM);
  const short = pickRowLayout(row({ otherTitles: ['A PROVA', 'B PROVA'] }), false);
  assert.ok(short.notes.includes('etichette diverse: A PROVA / B PROVA'));
});

test('riga del foglio: lotto scaduto con l’avviso, codice al massimo 24 pt, nota dell’ufficio solo nella sua copia', () => {
  const r = row({ expired: true, code: 'T11/PROVA-LUNGO', lot: 'LOTTO-PROVA-123' });
  const cella = pickRowLayout(r, false); const office = pickRowLayout(r, true);
  assert.ok(cella.code.pt <= 24 && cella.lot.pt <= 24 && cella.amount.pt <= 24);
  assert.ok(!cella.notes.includes(PICK_EXPIRED_OFFICE) && office.notes.includes(PICK_EXPIRED_OFFICE));
  assert.ok(cella.notes.includes('intero: T11/PROVA-LUNGO · LOTTO-PROVA-123') && office.notes.includes('intero: T11/PROVA-LUNGO · LOTTO-PROVA-123'));
  assert.ok(cella.showInfo, 'nella copia della cella c’è posto per l’area');
  assert.equal(office.showInfo, false, 'nella copia dell’ufficio l’area si toglie prima del testo intero');
  const shortCode = pickRowLayout(row({ expired: true, code: 'S1' }), true);
  assert.ok(shortCode.showInfo && shortCode.notes.includes(PICK_EXPIRED_OFFICE), 'codice corto: area e nota dell’ufficio');
});

/** Ordine senza data (decisione di Teo: la data diventa facoltativa, «Data consigliata»). */
const undated = (o: Order): Order => { const copy: Partial<Order> = { ...o }; delete copy.date; return copy as Order; };

test('data dell’ordine (aiuto della PR 51): «Data consigliata gg/mm/aaaa» oppure «Senza data»', () => {
  const s = base();
  assert.equal(pickDateText(s.orders[0]), 'Data consigliata 02/12/2026');
  const none = undated(s.orders[0]);
  assert.equal(pickDateText(none), 'Senza data');
  assert.equal(pickList(s, none, TODAY).rows.length, 4, 'il foglio funziona anche senza data');
});

test('consegna o ritiro in grande: modo e indirizzo, destinazione per gli ordini di prima', () => {
  const s = base();
  assert.deepEqual(pickDelivery({ ...s.orders[0], delivery: 'noi', deliveryAddress: 'Via Consegna 5 (prova)' }), { mode: 'CONSEGNIAMO NOI', address: 'Via Consegna 5 (prova)' });
  assert.deepEqual(pickDelivery({ ...s.orders[0], delivery: 'ritira', destination: 'Ritira il cliente (a suo carico)' }), { mode: 'RITIRA IL CLIENTE', address: '' });
  assert.deepEqual(pickDelivery(s.orders[0]), { mode: '', address: 'Via Prova 1' }, 'ordine di prima: la destinazione scritta allora');
  // Ordine nuovo creato con applyAction.
  let t = act(initialState(), { type: 'product.add', product: { code: 'Z1', name: 'Prova', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  t = act(t, { type: 'lot.receive', lot: { productId: t.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 5 } });
  t = act(t, { type: 'order.create', order: { customer: 'Cliente PROVA', delivery: 'ritira', lines: [{ productId: t.products[0].id, quantity: 2 }] } });
  assert.deepEqual(pickDelivery(t.orders[0]), { mode: 'RITIRA IL CLIENTE', address: '' });
  assert.equal(pickDateText(t.orders[0]), 'Senza data');
});

test('«Stampa fogli di oggi, domani e senza data»: da preparare fino a domani o senza data', () => {
  const s = base();
  const at = (id: string, date: string | undefined, status: Order['status'] = 'reserved') => { const o = { ...order(id, [['a1', 1]], status), customer: 'Cliente ' + id }; return date ? { ...o, date } : undated(o); };
  const orders = [at('late', '2026-11-30'), at('today', TODAY), at('tomorrow', '2026-12-03'), at('later', '2026-12-04'), at('nodate', undefined), at('ready', TODAY, 'prepared'), at('ready-nodate', undefined, 'prepared')];
  assert.deepEqual(pickBatch(orders, '2026-12-03').map(o => o.id), ['late', 'today', 'tomorrow', 'nodate'], 'prima con la data (dalla più vicina), poi senza data');
});

// COPIA CELLA da confermare a penna (flusso di Teo del 14/12/2026): righe da 16 mm, 13 per pagina, l'ultima con
// pedane e firma (8 righe con due righe di pedane). Prova completa in tests/pick-rows.test.ts.
test('copia della cella: pagine da 13 righe, l’ultima con il fondo delle pedane e della firma', () => {
  assert.deepEqual([1, 14, 16, 30].map(n => cellPages(n).map(p => p.length)), [[1], [13, 1], [13, 3], [13, 13, 4]]);
});

test('copia della cella: cartoni e sciolti, aree, data, consegna, totale', () => {
  const s = base();
  const list = pickList(s, s.orders[0], TODAY);
  const pz = list.rows.find(r => r.unit === 'PZ')!;
  assert.equal(cellCartonsText(pz), '2 + 6 PZ', '30 PZ con 12 per cartone');
  assert.equal(cellCartonsText({ ...pz, quantity: 6, cartons: 0, loose: 6 }), '6 PZ');
  assert.equal(cellCartonsText(list.rows[0]), '30', 'CRT: solo il numero');
  assert.equal(cellShowArea(list), true, 'righe in Cella 1 e Cella 2: l’area si scrive');
  assert.equal(cellShowArea({ ...list, rows: list.rows.filter(r => r.area === 'Cella 2 PROVA') }), false);
  assert.equal(cellDateText(s.orders[0]), 'Data consigliata 02/12');
  assert.equal(cellDateText(undated(s.orders[0])), 'Senza data');
  const long = 'Via dell’Esempio 10, presso il magazzino del cliente, piano terra, scala B (prova)';
  assert.equal(cellDeliveryText({ ...s.orders[0], delivery: 'noi', deliveryAddress: long }), `CONSEGNIAMO NOI – ${long}`);
  assert.equal(cellDeliveryText({ ...s.orders[0], delivery: 'ritira' }), 'RITIRA IL CLIENTE');
  assert.equal(cellDeliveryText(s.orders[0]), 'Via Prova 1', 'ordine di prima: la destinazione');
  assert.equal(cellTotalText(list), 'Totale: 57 cartoni + 6 PZ sciolti');
});

test('copia della cella: lotto scaduto fuori dal totale; testo intero sotto quando c’è «…»', () => {
  let s = act(initialState(), { type: 'product.add', product: { code: 'H60', name: 'Ciambella PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, ctx('2026-11-25T08:00:00.000Z'));
  const p = s.products[0].id;
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261203', expiry: '2026-12-03', area: 'Cella PROVA', quantity: 10 } }, ctx('2026-11-25T08:01:00.000Z'));
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '270101', expiry: '2027-01-01', area: 'Cella PROVA', quantity: 10 } }, ctx('2026-11-25T08:02:00.000Z'));
  s = act(s, { type: 'order.create', order: { customer: 'Cliente PROVA', delivery: 'ritira', lines: [{ productId: p, quantity: 15 }] } }, ctx('2026-11-25T08:03:00.000Z'));
  const list = pickList(s, s.orders[0], '2026-12-05');
  assert.equal(cellTotalText(list), 'Totale: 5 cartoni (lotti scaduti, da non preparare: 10 CRT)');
  const r = list.rows[1];
  assert.equal(cellRowLayout(r).codeSub, 'Ciambella PROVA', 'codice che entra: sotto il nome (o il titolo)');
  const wide = cellRowLayout({ ...r, code: 'CODICE-PROVA-MOLTO-LUNGO-X', lot: 'LOTTO-PROVA-MOLTO-LUNGO' });
  assert.deepEqual([wide.code.fits, wide.codeSub, wide.lot.fits, wide.lotSub], [false, 'CODICE-PROVA-MOLTO-LUNGO-X', false, 'LOTTO-PROVA-MOLTO-LUNGO']);
  assert.equal(cellRowLayout(r).lotSub, 'scade 01/01/2027', 'lotto che entra: sotto la scadenza (copia da confermare, 14/12/2026)');
});

test('giro 1, punto 13: nome del cliente lungo (oltre 28 caratteri) su due righe e più piccolo, mai tagliato', () => {
  assert.equal(printNameClass('Market PROVA Bianchi'), '');
  assert.equal(printNameClass('X'.repeat(28)), '');
  assert.equal(printNameClass('Supermercato PROVA Bianchi & Figli s.r.l.'), ' long');
});
