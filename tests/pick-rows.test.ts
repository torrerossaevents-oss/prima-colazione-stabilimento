/**
 * Foglio di carta confermato a penna (flusso di Teo del 14/12/2026, passi 3-5; pezzo F2 del flusso completo):
 * righe numerate R1, R2… nello stesso ordine della stampa (`sheetRows`), codice del foglio invariato a parità di righe,
 * pedane «intera / resto / mista» proposte in fondo alla COPIA CELLA, pagine con il fondo delle firme, nessun prezzo.
 * Prova a caso con seme fisso (400 ordini inventati). Dati inventati con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, nextShipmentNumber, orderSheetCode, type Lot, type Order, type Product, type State } from '../lib/domain.ts';
import { CELL_PALLET_LINES_MAX, CELL_ROW_MM, CELL_ROWS_MM, cellFootMm, cellPalletLines, cellPallets, cellPages, cellRowLayout, cellRowsPerPage, pickList, sheetRows, sheetRowsOf, PALLET_WORDS, type PickRow } from '../lib/pick-list.ts';
import { palletPlan } from '../lib/pallet-plan.ts';

const TODAY = '2026-12-14';
const product = (id: string, code: string, unit = 'CRT', unitsPerBox = 1): Product => ({ id, code, name: `Articolo ${code} PROVA`, kind: 'finished', unit, unitsPerBox, minStock: 0 });
const lot = (id: string, productId: string, code: string, expiry: string, quantity: number, area = 'Cella PROVA'): Lot => ({ id, productId, code, expiry, area, quantity, blocked: 0 });
const order = (id: string, lines: [string, number, number?][], extra: Partial<Order> = {}): Order => ({ id, customer: 'Cliente PROVA', destination: 'Via Prova 1', date: TODAY, status: 'reserved', lines: lines.map(([lotId, quantity, shipped]) => ({ lotId, quantity, shipped: shipped ?? 0 })), documents: [], ...extra });

function base(): State {
  const s = initialState();
  s.products = [product('pA', 'A10'), product('pB', 'B20'), product('pC', 'C30', 'PZ', 12)];
  s.lots = [
    lot('a1', 'pA', '261120', '2027-11-20', 80), lot('a2', 'pA', '261101', '2027-11-01', 80),
    lot('b1', 'pB', '261110', '2027-11-10', 40), lot('bx', 'pB', '261201', '2026-12-16', 10),
    lot('c1', 'pC', '261115', '2027-11-15', 100),
  ];
  s.orders = [order('ord-prova-0001', [['a1', 10], ['a2', 30], ['b1', 20, 5], ['c1', 30], ['bx', 4]])];
  return s;
}

test('R1, R2…: stesso ordine della stampa, anche le righe dei lotti scaduti, solo righe aperte', () => {
  const s = base();
  const rows = sheetRows(s, s.orders[0], TODAY);
  const printed = pickList(s, s.orders[0], TODAY).rows;
  assert.deepEqual(rows.map(r => r.r), ['R1', 'R2', 'R3', 'R4', 'R5']);
  assert.deepEqual(rows.map(r => r.lotId), printed.map(r => r.lotId), 'stesso ordine della stampa');
  assert.deepEqual(rows.map(r => [r.code, r.lot, r.cartons]), [['A10', '261101', 30], ['A10', '261120', 10], ['B20', '261201', 4], ['B20', '261110', 15], ['C30', '261115', 2]]);
  assert.equal(rows.find(r => r.lot === '261115')!.loose, 6, '30 PZ con 12 per cartone: 2 cartoni + 6 sciolti');
  assert.equal(rows.find(r => r.lot === '261201')!.expired, false, 'oggi non è scaduto');
  const later = sheetRows(s, s.orders[0], '2026-12-20');
  assert.deepEqual(later.map(r => r.r + r.lot), rows.map(r => r.r + r.lot), 'un lotto che scade dopo la stampa non sposta i numeri');
  assert.equal(later.find(r => r.lot === '261201')!.expired, true);
  const shipped = { ...s.orders[0], lines: s.orders[0].lines.map(l => l.lotId === 'a2' ? { ...l, shipped: 30 } : l) };
  assert.deepEqual(sheetRows(s, shipped, TODAY).map(r => r.r + ' ' + r.lot), ['R1 261120', 'R2 261201', 'R3 261110', 'R4 261115'], 'riga già partita: fuori dal foglio');
});

test('righe del foglio senza prezzi: solo i campi del carico', () => {
  const s = base();
  const rows = sheetRows(s, s.orders[0], TODAY);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['cartons', 'code', 'expired', 'expiry', 'loose', 'lot', 'lotId', 'productId', 'quantity', 'r', 'unit']);
  assert.doesNotMatch(JSON.stringify({ rows, list: pickList(s, s.orders[0], TODAY), pallets: cellPallets(s, s.orders[0], TODAY) }), /€|prezz|price/i);
});

test('uscita 2: il foglio dice l’uscita giusta e numera da R1 le righe che restano', () => {
  const s = base();
  const o = { ...order('ord-prova-0002', [['a1', 10, 10], ['b1', 20, 12]]), documents: [{ n: 1, at: TODAY + 'T09:00:00.000Z', reference: 'DDT PROVA 1', quantities: [{ lotId: 'a1', quantity: 10 }, { lotId: 'b1', quantity: 12 }] }] } as unknown as Order;
  assert.equal(nextShipmentNumber(o), 2);
  assert.equal(pickList(s, o, TODAY).exit.n, 2, '«USCITA 2» in testa');
  assert.deepEqual(sheetRows(s, o, TODAY).map(r => [r.r, r.lot, r.quantity]), [['R1', '261110', 8]]);
});

test('pedane in fondo alla COPIA CELLA: parole «intera / resto / mista», proposte e una riga vuota', () => {
  assert.deepEqual(PALLET_WORDS, { intera: 'intera', strati: 'resto', mista: 'mista' }, 'nei dati resta «strati»');
  const s = initialState();
  s.products = [product('pA', 'A10'), product('pB', 'B20')];
  s.lots = [lot('a1', 'pA', '261101', '2027-11-01', 100), lot('b1', 'pB', '261110', '2027-11-10', 100), lot('bx', 'pB', '261201', '2026-12-16', 50)];
  const o = order('ord-prova-0003', [['a1', 60], ['b1', 10], ['bx', 30]], { toProduce: [{ productId: 'pA', quantity: 54 }] });
  const today = cellPallets(s, o, TODAY);
  assert.equal(today.summary, 'Proposta: 2 pedane: 1 intera + 1 mista da 46', '60 A10 + 40 B20 (anche il lotto che scade il 16/12), senza il «da produrre»');
  // Dopo la scadenza il lotto bx non si carica: le pedane proposte non lo contano.
  const later = cellPallets(s, o, '2026-12-20');
  assert.equal(later.summary, 'Proposta: 2 pedane: 1 intera + 1 mista da 16');
  assert.deepEqual(later.lines, [{ n: 1, text: 'intera · 54 cartoni · A10' }, { n: 2, text: 'mista · 16 cartoni · A10, B20' }, { text: '' }]);
  assert.equal(later.more, 0);
  // Nessuna pedana (tutto da produrre): due righe vuote da scrivere.
  assert.deepEqual(cellPalletLines(palletPlan([])).lines, [{ text: '' }, { text: '' }]);
  // Tante pedane: 5 proposte, una vuota, le altre contate.
  const many = cellPalletLines(palletPlan([{ productId: 'pA', code: 'A10', rule: { perLayer: 9, layers: 6, perPallet: 54, isDefault: true }, lots: [{ lotId: 'a1', lot: '261101', expiry: '2027-11-01', cartons: 54 * 7 }] }]));
  assert.equal(many.lines.length, CELL_PALLET_LINES_MAX);
  assert.equal(many.more, 2);
  assert.equal(many.lines.at(-1)!.text, '');
});

test('pagine della COPIA CELLA: righe da 16 mm, il fondo con pedane e firma sta sull’ultima', () => {
  assert.equal(CELL_ROW_MM, 16);
  assert.deepEqual(cellRowsPerPage(0, 2), { perPage: 13, lastPage: 8 });
  assert.deepEqual(cellRowsPerPage(0, CELL_PALLET_LINES_MAX), { perPage: 13, lastPage: 6 });
  assert.deepEqual(cellRowsPerPage(2, 2), { perPage: 12, lastPage: 7 });
  for (const extra of [0, 1, 2]) for (let lines = 2; lines <= CELL_PALLET_LINES_MAX; lines++) {
    const { perPage, lastPage } = cellRowsPerPage(extra, lines);
    const room = CELL_ROWS_MM - extra * 7;
    assert.ok(perPage * CELL_ROW_MM <= room && lastPage * CELL_ROW_MM + cellFootMm(lines) <= room, `${extra} righe in testa, ${lines} pedane`);
  }
  assert.deepEqual([1, 8, 9, 13, 30].map(n => cellPages(n).map(p => p.length)), [[1], [8], [8, 1], [12, 1], [13, 13, 4]]);
});

test('riga della COPIA CELLA: nome intero sotto il codice su due righe, scadenza e area sotto il lotto, testo intero con «…»', () => {
  const row: PickRow = { lotId: 'a1', productId: 'pA', code: 'A10', name: 'Cornetto PROVA', lot: '261101', expiry: '01/11/2027', expired: false, firstOfArticle: true, area: 'Cella 2 PROVA', quantity: 30, unit: 'CRT', cartons: 30, loose: 0 };
  assert.deepEqual([cellRowLayout(row).codeSub, cellRowLayout(row).lotSub], ['Cornetto PROVA', 'scade 01/11/2027']);
  // Correzione giro 1 (direttore artistico): il nome resta intero sotto il codice, su due righe; l'area va sotto il lotto.
  assert.deepEqual([cellRowLayout(row, true).codeSub, cellRowLayout(row, true).lotSub, cellRowLayout(row, true).codeSubWrap, cellRowLayout(row, true).lotSubWrap], ['Cornetto PROVA', 'scade 01/11/2027 · Cella 2 PROVA', true, true]);
  assert.deepEqual([cellRowLayout(row).codeSubWrap, cellRowLayout(row).lotSubWrap], [true, false]);
  assert.equal(cellRowLayout({ ...row, expiry: '' }).lotSub, 'senza scadenza');
  const wide = cellRowLayout({ ...row, lot: 'LOTTO-PROVA-MOLTO-LUNGO' });
  assert.deepEqual([wide.lot.fits, wide.lotSub, wide.codeSub], [false, 'LOTTO-PROVA-MOLTO-LUNGO', 'scade 01/11/2027'], 'lotto lungo: intero sotto, la scadenza va sotto il codice');
  assert.equal(cellRowLayout({ ...row, lot: '261101' }).lot.fits, true, 'il lotto di 6 cifre entra nella colonna');
});

/* ----- Prova a caso con seme fisso: 400 ordini inventati ----- */
function rng(seed: number) { return () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 32; }; }
const pick = <T,>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
function shuffle<T>(r: () => number, xs: T[]): T[] { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

test('prova a caso (seme 20261214, 400 ordini): numeri R stabili, codice del foglio invariato a parità di righe', () => {
  const r = rng(20261214);
  const codes = ['A10', 'A9', 'a10', 'T01', 'T1', 'T04/PAX', 'B20', 'Z1'] as const;
  const areas = ['Cella 1 PROVA', 'Cella 2 PROVA', 'Cella 10 PROVA'] as const;
  const expiries = ['', '2026-12-01', '2027-01-10', '2027-01-10', '2027-11-20'] as const;
  for (let k = 0; k < 400; k++) {
    const s = initialState();
    s.products = codes.slice(0, 2 + Math.floor(r() * 6)).map((c, i) => product('p' + i, c, pick(r, ['CRT', 'CRT', 'PZ', 'KG']), pick(r, [1, 6, 12])));
    // Lotti con codici, scadenze e aree che si ripetono: anche pareggi esatti (stesso codice, scadenza e area).
    s.lots = Array.from({ length: 2 + Math.floor(r() * 10) }, (_, i) => lot('L' + String(i).padStart(2, '0') + '-' + Math.floor(r() * 1000), pick(r, s.products).id, pick(r, ['261101', '261102', 'LOTTO-PROVA']), pick(r, expiries), 500, pick(r, areas)));
    const lines = s.lots.filter(() => r() < 0.8).map(l => [l.id, 1 + Math.floor(r() * 60), r() < 0.2 ? Math.floor(r() * 3) : 0] as [string, number, number]);
    const o = order('ord-' + k, lines);
    const same = { ...o, lines: shuffle(r, o.lines) };
    const today = pick(r, ['2026-12-14', '2027-02-01']);
    const a = sheetRows(s, o, today); const b = sheetRows(s, same, today);
    assert.deepEqual(b, a, `caso ${k}: stesse righe in altro ordine → stessi numeri R`);
    assert.equal(orderSheetCode(same), orderSheetCode(o), `caso ${k}: codice del foglio invariato`);
    const open = o.lines.filter(l => l.quantity > l.shipped);
    assert.deepEqual(a.map(x => x.r), open.map((_, i) => 'R' + (i + 1)), `caso ${k}: R1…Rn senza buchi`);
    assert.deepEqual(a.map(x => x.lotId).sort(), open.map(l => l.lotId).sort(), `caso ${k}: una riga per lotto aperto`);
    assert.deepEqual(a, sheetRowsOf(pickList(s, o, today)), `caso ${k}: stesso ordine della stampa`);
    for (const x of a) assert.equal(x.quantity, o.lines.find(l => l.lotId === x.lotId)!.quantity - o.lines.find(l => l.lotId === x.lotId)!.shipped);
    // Una quantità diversa cambia il codice del foglio (il foglio vecchio si riconosce).
    if (open.length) {
      const changed = { ...o, lines: o.lines.map(l => l.lotId === open[0].lotId ? { ...l, quantity: l.quantity + 1 } : l) };
      assert.notEqual(orderSheetCode(changed), orderSheetCode(o), `caso ${k}: righe diverse, codice diverso`);
    }
  }
});
