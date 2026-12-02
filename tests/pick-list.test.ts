/**
 * Foglio di preparazione (M1, solo lettura): righe aperte dell'ordine, ordine area → codice → scadenza,
 * «SCADE PRIMA», scadenza del cartone diversa, titolo dell'etichetta, lotti più vecchi per l'ufficio, pagine.
 * Dati inventati.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, type LabelTemplate, type Lot, type Order, type Product, type Session, type State } from '../lib/domain.ts';
import { pickList, pickPages, PICK_ROWS_LAST_PAGE, PICK_ROWS_PER_PAGE } from '../lib/pick-list.ts';

const TODAY = '2026-12-02';
const product = (id: string, code: string, name: string, unit = 'CRT', unitsPerBox = 1): Product => ({ id, code, name, kind: 'finished', unit, unitsPerBox, minStock: 0 });
const lot = (id: string, productId: string, code: string, expiry: string, quantity: number, area = 'Cella PROVA', blocked = 0): Lot => ({ id, productId, code, expiry, area, quantity, blocked });
const order = (id: string, lines: [string, number, number?][], status: Order['status'] = 'reserved'): Order => ({ id, customer: 'Cliente PROVA', destination: 'Via Prova 1', date: TODAY, status, lines: lines.map(([lotId, quantity, shipped]) => ({ lotId, quantity, shipped: shipped ?? 0 })), documents: [] });
const label = (id: string, codes: string[], title?: string): LabelTemplate => ({ id, folder: 'PROVA', name: id, codes, status: 'ok', ...(title ? { title } : {}) });
const session = (id: string, productId: string, loadedLotId: string, templateId: string, expiryText: string, startedAt = '2026-11-20T06:00:00.000Z'): Session => ({
  id, productId, productCode: 'X', productName: 'X', unitsPerBox: 1, day: startedAt.slice(0, 10), operator: 'PROVA', lotCode: 'L', expiry: '', status: 'closed', cartons: 1, startedAt, source: 'manual', stockLoaded: true, loadedLotId,
  label: { templateId, folder: 'PROVA', name: templateId, status: 'ok', lotText: 'L', expiryText, ident: 'P1', auto: false, jobs: [] },
});

function base(): State {
  const s = initialState();
  s.products = [product('pA', 'A10', 'Cornetto PROVA gestionale'), product('pB', 'B20', 'Treccia PROVA gestionale'), product('pC', 'C30', 'Biscotti PROVA', 'PZ', 12)];
  s.lots = [
    lot('a1', 'pA', '261120', '2027-11-20', 40, 'Cella 2 PROVA'),
    lot('a2', 'pA', '261101', '2027-11-01', 30, 'Cella 2 PROVA'),
    lot('a0', 'pA', '261015', '2027-10-15', 20, 'Cella 2 PROVA'), // più vecchio, prenotato da un altro ordine
    lot('b1', 'pB', '261110', '2027-11-10', 25, 'Cella 1 PROVA'),
    lot('b0', 'pB', '251001', '2026-10-01', 5, 'Cella 1 PROVA'),     // più vecchio, scaduto
    lot('b9', 'pB', '261001', '2027-10-01', 8, 'Cella 1 PROVA', 8), // più vecchio, bloccato
    lot('c1', 'pC', 'C-PROVA', '', 100, 'Cella 1 PROVA'),
  ];
  s.labels = [label('lab-A', ['A10'], 'CORNETTO GRANDE PROVA'), label('lab-B', ['B20'])];
  s.orders = [order('ord-main-0001', [['a1', 10], ['a2', 30], ['b1', 20, 5], ['c1', 30]]), order('ord-other-002', [['a0', 20]])];
  return s;
}

test('foglio: solo righe aperte, ordine area → codice → scadenza, totali', () => {
  const s = base();
  const list = pickList(s, s.orders[0], TODAY);
  assert.deepEqual(list.rows.map(r => [r.area, r.code, r.lot]), [['Cella 1 PROVA', 'B20', '261110'], ['Cella 1 PROVA', 'C30', 'C-PROVA'], ['Cella 2 PROVA', 'A10', '261101'], ['Cella 2 PROVA', 'A10', '261120']]);
  assert.equal(list.rows.find(r => r.lot === '261110')!.quantity, 15, 'residuo dopo una partenza parziale');
  const done = { ...s.orders[0], lines: s.orders[0].lines.map(l => l.lotId === 'c1' ? { ...l, shipped: 30 } : l) };
  assert.equal(pickList(s, done, TODAY).rows.some(r => r.lot === 'C-PROVA'), false, 'riga già partita: fuori dal foglio');
  assert.equal(list.totalRows, 4);
  assert.equal(list.totalCartons, 15 + 2 + 30 + 10);
  assert.equal(list.totalLoose, 6);
});

test('foglio: scadenza in ordine crescente per articolo e «SCADE PRIMA» sulla prima riga di ogni articolo', () => {
  const s = base();
  const rows = pickList(s, s.orders[0], TODAY).rows;
  const a = rows.filter(r => r.code === 'A10');
  assert.deepEqual(a.map(r => r.expiry), ['01/11/2027', '20/11/2027']);
  assert.deepEqual(a.map(r => r.firstOfArticle), [true, false]);
  assert.deepEqual(rows.filter(r => r.firstOfArticle).map(r => r.code), ['B20', 'C30', 'A10']);
  assert.equal(rows.find(r => r.code === 'C30')!.expiry, '', 'lotto senza scadenza');
});

test('foglio: unità diversa da CRT con cartoni e pezzi sciolti', () => {
  const s = base();
  const c = pickList(s, s.orders[0], TODAY).rows.find(r => r.code === 'C30')!;
  assert.deepEqual([c.quantity, c.unit, c.cartons, c.loose], [30, 'PZ', 2, 6]);
});

test('foglio: titolo dell’etichetta dalla lavorazione del lotto, poi dal catalogo; lotto senza modello', () => {
  const s = base();
  s.labels!.push(label('lab-A2', ['A10'], 'CORNETTO DELLA LAVORAZIONE PROVA'));
  s.sessions = [session('s1', 'pA', 'a1', 'lab-A2', '20/11/2027')];
  const rows = pickList(s, s.orders[0], TODAY).rows;
  assert.equal(rows.find(r => r.lot === '261120')!.title, 'CORNETTO DELLA LAVORAZIONE PROVA');
  assert.equal(rows.find(r => r.lot === '261101')!.title, 'CORNETTO GRANDE PROVA', 'dal catalogo');
  assert.equal(rows.find(r => r.code === 'B20')!.title, undefined, 'modello senza titolo');
  assert.equal(rows.find(r => r.code === 'C30')!.title, undefined, 'nessun modello per l’articolo');
  assert.equal(rows.find(r => r.code === 'C30')!.name, 'Biscotti PROVA');
});

test('foglio: scadenza sul cartone diversa da quella del lotto', () => {
  const s = base();
  s.sessions = [session('s1', 'pA', 'a1', 'lab-A', '21/11/2027'), session('s2', 'pA', 'a2', 'lab-A', '01/11/2027')];
  const rows = pickList(s, s.orders[0], TODAY).rows;
  const a1 = rows.find(r => r.lot === '261120')!;
  assert.equal(a1.expiry, '20/11/2027');
  assert.equal(a1.cartonExpiry, '21/11/2027');
  assert.equal(rows.find(r => r.lot === '261101')!.cartonExpiry, undefined, 'uguale: niente nota');
});

test('foglio: nota del lotto più vecchio prenotato da un altro ordine', () => {
  const s = base();
  const rows = pickList(s, s.orders[0], TODAY).rows;
  assert.equal(rows.find(r => r.lot === '261101')!.olderNote, 'lotto più vecchio già prenotato (ordine ORD-OTHE)');
  assert.equal(rows.find(r => r.code === 'B20')!.olderNote, undefined, 'scaduto o bloccato: niente nota');
  s.orders[1].status = 'dispatched';
  assert.equal(pickList(s, s.orders[0], TODAY).rows.find(r => r.lot === '261101')!.olderNote, undefined, 'ordine chiuso: non prenota più');
});

test('copia dell’ufficio: lotti più vecchi non assegnati, con il motivo', () => {
  const s = base();
  s.lots.push(lot('a5', 'pA', '261105', '2027-11-05', 3, 'Cella 2 PROVA')); // libero, arrivato dopo l'ordine
  const older = pickList(s, s.orders[0], TODAY).olderUnassigned;
  assert.deepEqual(older.map(o => [o.code, o.lot, o.reason]), [
    ['A10', '261015', 'prenotato dall\'ordine ORD-OTHE'],
    ['A10', '261105', 'libero: arrivato o liberato dopo l’ordine'],
    ['B20', '251001', 'scaduto'],
    ['B20', '261001', 'bloccato'],
  ]);
});

test('pagine: al massimo N righe, l’ultima con il controllo finale ha meno righe, almeno una', () => {
  assert.deepEqual(pickPages(1), [[0]]);
  assert.deepEqual(pickPages(PICK_ROWS_LAST_PAGE).map(p => p.length), [PICK_ROWS_LAST_PAGE]);
  for (let count = 1; count <= 60; count++) {
    const pages = pickPages(count);
    assert.equal(pages.flat().length, count);
    assert.deepEqual(pages.flat(), Array.from({ length: count }, (_, i) => i), 'ogni riga una volta, in ordine');
    assert.ok(pages.slice(0, -1).every(p => p.length <= PICK_ROWS_PER_PAGE && p.length > 0));
    const last = pages.at(-1)!;
    assert.ok(last.length >= 1 && last.length <= PICK_ROWS_LAST_PAGE, `ultima pagina con ${count} righe`);
  }
  assert.equal(pickPages(27).length, 8);
});
