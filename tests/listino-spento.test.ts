/**
 * Revisione del reparto del 17/12/2026 sulla PR del listino (gruppo 5 del flusso).
 * 1) Interruttore «prezzo del gestionale verso TeamSystem» (carichi.tsPriceEnabled) SPENTO = come main 8e04a3f: niente
 *    prezzi congelati negli ordini, il laboratorio riceve i tre prezzi di prima (i dati nuovi del listino rimasti dopo averlo spento no: tests/price-privacy.test.ts), articoli con i tre prezzi di prima,
 *    importazioni del listino rifiutate. ACCESO = il comportamento del listino.
 * 2) Prezzo preso dal listino predefinito (cliente senza listino) = sempre «da controllare».
 * 3) Listino non valido nel file dei clienti (0, 9, un nome sconosciuto) = avviso, il cliente resta senza listino, l'import va.
 * Solo dati inventati con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, planCustomerImport, tsPricesOn, LEGACY_PRICE_FIELDS, type Action, type Context, type State } from '../lib/domain.ts';
import { forRole, priceKeysIn } from '../lib/price-privacy.ts';

let sequence = 0;
const now = '2026-12-17T09:00:00.000Z';
/** Campo di prima del listino n (i nomi dei campi non si scrivono nelle prove: tests/listino.test.ts). */
const field = (n: string) => Object.keys(LEGACY_PRICE_FIELDS).find(k => LEGACY_PRICE_FIELDS[k as keyof typeof LEGACY_PRICE_FIELDS] === n)! as keyof typeof LEGACY_PRICE_FIELDS;
const act = (state: State, action: Action, context: Context = {}) => applyAction(state, action, { now, id: () => `id-${++sequence}`, actor: 'Ufficio PROVA', ...context });

/** Catalogo come su main: i tre prezzi di prima (Distribuzione = listino 5). Interruttore come indicato. */
function base(on: boolean): State {
  let s = initialState();
  if (on) s = act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true } });
  s = act(s, { type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, ...(on ? {} : { [field('5')]: 3.2, [field('3')]: 3 }) } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 500 } });
  if (on) s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-17', rows: [{ productId: s.products[0].id, lists: { '3': 3, '5': 3.2 }, vatRate: 10, tsUnit: 'CRT' }] });
  s = act(s, { type: 'customer.add', customer: { code: '9001', name: 'Bar Listino PROVA', ...(on ? { priceList: 3 } : {}) } });
  s = act(s, { type: 'customer.add', customer: { code: '9002', name: 'Bar Senza Listino PROVA' } });
  s = act(s, { type: 'customer.add', customer: { code: '9003', name: 'Bar Listino Uno PROVA', ...(on ? { priceList: 1 } : {}) } });
  return s;
}
const cid = (s: State, code: string) => s.customers!.find(c => c.code === code)!.id;
const order = (s: State, code: string) => act(s, { type: 'order.create', order: { customerId: cid(s, code), delivery: 'ritira', waitAll: false, lines: [{ productId: s.products[0].id, quantity: 10 }] } } as Action);

test('interruttore spento: niente prezzo congelato e nessun testo di prezzo nello storico (come main)', () => {
  const s = base(false); assert.equal(tsPricesOn(s), false);
  for (const code of ['9001', '9002', '9003']) {
    const next = order(s, code); const o = next.orders.at(-1)!;
    assert.equal(o.prices, undefined, code); assert.equal(o.priceDate, undefined, code);
    assert.doesNotMatch(next.audit.at(-1)!.detail, /Prezzo mancante|da controllare|listino predefinito/, code);
  }
});

test('interruttore spento: la scheda dell’articolo cambia i tre prezzi di prima come su main', () => {
  const s = base(false); const p = s.products[0];
  const next = act(s, { type: 'product.update', productId: p.id, product: { code: p.code, name: p.name, kind: p.kind, unit: p.unit, unitsPerBox: 1, minStock: 0, [field('3')]: 2.5, [field('7')]: null, [field('5')]: 3.3 } });
  assert.equal(next.products[0][field('3')], 2.5); assert.equal(next.products[0][field('5')], 3.3); assert.equal(next.products[0][field('7')], null);
  assert.equal(next.products[0].priceLists, undefined);
});

test('interruttore spento: importazioni e prezzi del listino rifiutati', () => {
  const s = base(false);
  assert.throws(() => act(s, { type: 'catalog.prices', updatedAt: '2026-12-17', rows: [] }), /spento/);
  assert.throws(() => act(s, { type: 'customer.prices', file: 'clienti PROVA', rows: [] }), /spento/);
});

test('interruttore spento: il laboratorio riceve la risposta com’è (come main); acceso: senza prezzi', () => {
  const body = { state: { products: [{ id: 'p', [field('5')]: 3.2 }], carichi: {} } };
  assert.deepEqual(forRole('laboratorio', body, false), body);
  assert.deepEqual(priceKeysIn(forRole('laboratorio', body, true)), []);
  assert.deepEqual(forRole('amministrazione', body, true), body);
});

test('interruttore acceso: prezzo dal predefinito sempre «da controllare»; listino proprio senza segno', () => {
  const s = base(true);
  const table: [string, { unit: number; list: number; check?: true }][] = [
    ['9001', { unit: 3, list: 3 }], // listino proprio: invariato
    ['9002', { unit: 3.2, list: 5, check: true }], // senza listino → predefinito: da controllare (difetto 2)
    ['9003', { unit: 3.2, list: 5, check: true }], // listino 1 senza prezzi → predefinito: invariato
  ];
  for (const [code, want] of table) {
    const next = order(s, code); const o = next.orders.at(-1)!;
    assert.deepEqual(o.prices, { [s.products[0].id]: { ...want, vat: 10 } }, code);
    if (want.check) assert.match(next.audit.at(-1)!.detail, /da controllare/, code); else assert.doesNotMatch(next.audit.at(-1)!.detail, /da controllare/, code);
  }
});

test('import dei clienti: listino 0, 9 o nome sconosciuto = avviso, cliente senza listino, nessun errore', () => {
  const s = base(true);
  const plan = planCustomerImport(s, [
    { row: 2, code: '9001', priceList: '' }, // vuoto: resta il 3 (invariato)
    { row: 3, code: '9002', priceList: '7' }, // valido: 7 (invariato)
    { row: 4, code: '9003', priceList: '9' },
    { row: 5, code: '9300', name: 'Nuovo PROVA', priceList: '0' },
    { row: 6, code: '9301', name: 'Altro PROVA', priceList: 'Listino Sconosciuto PROVA' },
  ]);
  assert.equal(plan.errors, 0);
  assert.equal(plan.rows[0].next!.priceList, 3); assert.equal(plan.rows[1].next!.priceList, 7);
  for (const r of plan.rows.slice(2)) {
    assert.notEqual(r.status, 'errore', String(r.row)); assert.equal(r.next!.priceList ?? null, null, String(r.row));
    assert.match(r.warnings.join(' '), /Listino «.+»: .*senza listino.*da controllare/, String(r.row));
  }
});
