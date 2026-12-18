/**
 * Importazione del listino di TeamSystem (PR G, pezzo G2, 14/12/2026): anteprima, «Conferma», seconda conferma,
 * unità di misura, listino e sconti dei clienti. Solo file inventati con «PROVA» (tests/fixtures/*PROVA*), con la forma
 * delle griglie «PER GESTIONALE»: articoli con «Prezzo vendita(1)»…«(8)», clienti .gam a tabulazioni in ISO-8859.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyAction, initialState, planCustomerImport, productPriceLists, sameUnit, validateState, PRICE_TO_FIX_MAX, type Action, type Context, type State } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import {
  customerPricesAction, diffCustomerLists, diffPriceList, guessMapping, mappingForSettings, missingFields, parsePrice,
  priceAction, priceFreshness, readTable, tableFromRows, unitPairText, type ImportTable,
} from '../lib/listino-import.ts';
import { parseCustomerRows } from '../lib/customer-io.ts';

let sequence = 0;
const now = '2026-12-14T09:00:00.000Z';
const act = (state: State, action: Action, context: Context = {}) => applyAction(state, action, { now, id: () => `id-${++sequence}`, actor: 'Ufficio PROVA', ...context });
/** Listino acceso: le prove di questo file sono del listino; spento = main (tests/listino-spento.test.ts). */
const on = (s: State) => act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true } });
const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);
const fileOf = (name: string) => new File([readFileSync(fixture(name))], name);

/** Catalogo PROVA: A001-A008 con i prezzi di partenza, A003 a kg, A006 a pezzi. */
function catalog(): State {
  let s = on(initialState());
  const add = (code: string, name: string, unit: string, unitsPerBox = 1, kind: 'finished' | 'raw' = 'finished') => { s = act(s, { type: 'product.add', product: { code, name, kind, unit, unitsPerBox, minStock: 0 } }); };
  add('A001', 'Cornetto vuoto PROVA', 'CRT'); add('A002', 'Treccia PROVA', 'CRT'); add('A003', 'Farina PROVA 25 kg', 'KG', 25, 'raw');
  add('A004', 'Ciambella PROVA', 'CRT'); add('A005', 'Brioche PROVA', 'CRT'); add('A006', 'Bomba crema PROVA', 'PZ', 10);
  add('A007', 'Plumcake PROVA', 'CRT'); add('A008', 'Saccottino PROVA', 'CRT');
  const id = (code: string) => s.products.find(p => p.code === code)!.id;
  s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-01', rows: [
    { productId: id('A001'), lists: { '3': 3, '5': 3.2 }, tsUnit: 'cr' },
    { productId: id('A002'), lists: { '5': 2.1 }, vatRate: 10, tsUnit: 'crt' },
    { productId: id('A003'), lists: { '5': 1 }, tsUnit: 'kg' },
    { productId: id('A004'), lists: { '5': 5 }, tsUnit: 'cr' },
    { productId: id('A007'), lists: { '3': 9, '5': 10 }, tsUnit: 'cr' },
  ] });
  for (const [code, name, priceList] of [['9001', 'Bar Listino PROVA', 3], ['9002', 'Bar Senza Listino PROVA'], ['9003', 'Bar Listino Uno PROVA', 1], ['9004', 'Bar Diversi PROVA'], ['9005', 'Caffè Niente PROVA'], ['9006', 'Bar Famiglia PROVA']] as const)
    s = act(s, { type: 'customer.add', customer: { code, name, ...(priceList ? { priceList } : {}) } });
  return act(s, { type: 'carichi.update', settings: { priceListNames: { '5': 'Distribuzione PROVA' } } });
}
const statusOf = (rows: { code: string; status: string }[], code: string) => rows.filter(r => r.code === code).map(r => r.status).join(',');

test('il file inventato con la forma di TeamSystem: colonne riconosciute, prezzi IVA compresa esclusi', async () => {
  for (const name of ['listino-PROVA.csv', 'listino-PROVA.xlsx']) {
    const table = await readTable(fileOf(name), 'articoli');
    const mapping = guessMapping('articoli', table.headers);
    assert.deepEqual(missingFields('articoli', mapping), [], name);
    for (let n = 1; n <= 8; n++) assert.equal(table.headers[mapping[`list${n}`]!], `Prezzo vendita(${n})`, `${name}: listino ${n}`);
    assert.equal(table.headers[mapping.vat!], 'Aliquota IVA');
    assert.equal(table.headers[mapping.unit!], 'UM');
    assert.equal(table.headers[mapping.unitsPerBox!], 'Pezzi per confezione');
    assert.equal(table.rows.length, 14);
  }
  // La mappatura ricordata nelle impostazioni vince sui nomi conosciuti; l'altra metà (clienti) resta.
  const headers = ['Cod', 'Prezzo speciale', 'UM', 'Prezzo vendita(5)'];
  const saved = mappingForSettings('articoli', headers, { code: 0, unit: 2, list5: 1 }, { cCode: 'Codice' });
  assert.deepEqual(saved, { cCode: 'Codice', aCode: 'Cod', aUnit: 'UM', aList5: 'Prezzo speciale' });
  assert.equal(guessMapping('articoli', headers, saved).list5, 1);
  assert.equal(guessMapping('articoli', headers).list5, 3);
  // Le chiavi ricordate rispettano il formato delle impostazioni (lettere e cifre).
  const state = act(catalog(), { type: 'carichi.update', settings: { priceImportMap: saved } });
  assert.deepEqual(state.carichi?.priceImportMap, saved);
});

test('anteprima degli articoli: nuovi, cambiati, uguali, da sistemare, da controllare, spariti (criterio 4, caso 32)', async () => {
  const state = catalog();
  const table = await readTable(fileOf('listino-PROVA.csv'), 'articoli');
  const plan = diffPriceList(state, table, guessMapping('articoli', table.headers));
  assert.equal(statusOf(plan.rows, 'A001'), 'cambiato');
  assert.equal(statusOf(plan.rows, 'A002'), 'uguale');
  assert.equal(statusOf(plan.rows, 'A003'), 'da-sistemare');
  assert.match(plan.rows.find(r => r.code === 'A003')!.problems[0], /Unità di misura diversa: pz nel file, kg nel gestionale/);
  assert.equal(statusOf(plan.rows, 'B103'), 'da-sistemare,da-sistemare');
  assert.equal(statusOf(plan.rows, 'B102'), 'da-sistemare');
  assert.equal(statusOf(plan.rows, 'B104'), 'da-sistemare');
  assert.deepEqual(plan.counts, { nuovi: 3, cambiati: 5, uguali: 1, daSistemare: 5, daControllare: 2, spariti: 1 });
  assert.deepEqual(plan.spariti.map(p => p.code), ['A004']);
  // Diverso da TeamSystem: la descrizione si mostra e basta.
  assert.match(plan.rows.find(r => r.code === 'A001')!.differs.join(), /Cornetto vuoto PROVA 50 pz/);
  // Da controllare: +30% e un prezzo tolto (A007), 4 decimali arrotondati (A008).
  assert.match(plan.rows.find(r => r.code === 'A007')!.checks.join(' '), /varia più del 20%/);
  assert.match(plan.rows.find(r => r.code === 'A007')!.checks.join(' '), /Listino 3: nel file è vuoto/);
  assert.match(plan.rows.find(r => r.code === 'A008')!.checks.join(' '), /arrotondato a 1,235/);
  // Nuovi: a cartoni si può creare, a kg senza pezzi per cartone no.
  assert.ok(plan.rows.find(r => r.code === 'B100')!.create);
  assert.match(plan.rows.find(r => r.code === 'B101')!.createProblem!, /pezzi per cartone/);
  // Seconda conferma: 5 cambiati su 6 e prezzi che variano più del 20%.
  assert.equal(plan.second.needed, true);
  assert.equal(plan.second.removed, 1);
});

test('caso 33: l’anteprima non salva niente; «Conferma» manda una sola azione che il server accetta tutta', async () => {
  const state = catalog();
  const before = JSON.stringify(state);
  const table = await readTable(fileOf('listino-PROVA.xlsx'), 'articoli');
  const plan = diffPriceList(state, table, guessMapping('articoli', table.headers));
  assert.equal(JSON.stringify(state), before, 'l’anteprima non cambia lo stato');
  const action = priceAction(plan, new Set(['B100']), '2026-12-14')!;
  assert.equal(action.rows.length, 6);
  assert.deepEqual(action.create?.map(p => p.code), ['B100']);
  assert.ok(!action.rows.some(r => r.productId === state.products.find(p => p.code === 'A003')!.id), 'caso 32: la riga con UM diversa non parte');
  const after = act(state, action);
  const p = (code: string) => after.products.find(x => x.code === code)!;
  assert.deepEqual(productPriceLists(p('A001')), { '3': 3, '5': 3.4 });
  // Cella vuota = null: il prezzo del listino 3 di A007 sparisce; colonne non scelte restano.
  assert.deepEqual(productPriceLists(p('A007')), { '5': 13 });
  assert.deepEqual(productPriceLists(p('A008')), { '5': 1.235 });
  assert.deepEqual(productPriceLists(p('A003')), { '5': 1 }, 'A003 invariato');
  assert.deepEqual(productPriceLists(p('A004')), { '5': 5 }, 'sparito dal file: invariato');
  assert.equal(p('A002').pricesAt, '2026-12-14', 'anche le righe uguali sono «aggiornate al»');
  assert.equal(p('A004').pricesAt, '2026-12-01');
  assert.deepEqual(productPriceLists(p('B100')), { '5': 4.5, '6': 4.2 });
  assert.equal(p('B100').unit, 'CRT');
  assert.equal(after.priceListUpdatedAt, '2026-12-14');
  assert.doesNotThrow(() => validateState(after));
  // Segno «prezzo non aggiornato» e listino vecchio dopo 30 giorni.
  assert.deepEqual(priceFreshness(after, p('A004'), '2026-12-14'), { at: '2026-12-01', days: 13, stale: true, old: false });
  assert.equal(priceFreshness(after, p('A001'), '2027-01-20').old, true);
  // Storico senza importi.
  assert.doesNotMatch(after.audit.at(-1)!.detail, /€|\d+,\d/);
  // Senza spunta l'articolo nuovo non si crea.
  assert.equal(priceAction(plan, new Set(), '2026-12-14')!.create, undefined);
});

test('correzioni v4.1 punto 7: le righe da sistemare restano nel catalogo dopo «Conferma», fino alla prossima importazione', async () => {
  const state = catalog();
  const table = await readTable(fileOf('listino-PROVA.csv'), 'articoli');
  const plan = diffPriceList(state, table, guessMapping('articoli', table.headers));
  const action = priceAction(plan, new Set(), '2026-12-14')!;
  // Da sistemare: A003 (pz contro kg), B102 senza unità, B103 due volte, B104 prezzo «tre euro».
  assert.deepEqual(action.toFix!.map(r => r.code), ['A003', 'B102', 'B103', 'B103', 'B104']);
  const after = act(state, action);
  assert.equal(after.priceListToFix?.at, '2026-12-14');
  const a003 = after.priceListToFix!.rows.find(r => r.code === 'A003')!;
  assert.equal(a003.row, 4); assert.equal(a003.name, 'Farina PROVA 25 kg');
  assert.match(a003.text, /Unità di misura diversa: pz nel file, kg nel gestionale/);
  assert.doesNotThrow(() => validateState(after));
  assert.deepEqual(JSON.parse(JSON.stringify(after.priceListToFix)), after.priceListToFix, 'si salva e si rilegge uguale');
  // Spiegazione per coppia di unità, prima della conferma (in «Da sapere»).
  assert.ok(plan.warnings.includes(unitPairText('pz', 'kg', 1)), plan.warnings.join(' | '));
  // La prossima importazione senza problemi svuota l'elenco; una con problemi lo sostituisce.
  const clean = tableFromRows([['Codice articolo', 'UM', 'Prezzo vendita(5)'], ['A001', 'CR', '3,5']], 'PROVA.csv', 'articoli');
  const next = act(after, priceAction(diffPriceList(after, clean, guessMapping('articoli', clean.headers)), new Set(), '2026-12-14')!);
  assert.equal(next.priceListToFix, undefined);
  const other = tableFromRows([['Codice articolo', 'UM', 'Prezzo vendita(5)'], ['A001', 'CR', '3,5'], ['A006', 'cn', '1']], 'PROVA.csv', 'articoli');
  const third = act(after, priceAction(diffPriceList(after, other, guessMapping('articoli', other.headers)), new Set(), '2026-12-14')!);
  assert.deepEqual(third.priceListToFix?.rows.map(r => r.code), ['A006']);
});

test('elenco «da sistemare»: forma e limiti controllati dal server e nel ripristino', () => {
  const state = catalog(); const id = state.products[0].id;
  const send = (toFix: unknown) => act(state, { type: 'catalog.prices', updatedAt: '2026-12-14', rows: [{ productId: id, lists: { '5': 3 }, tsUnit: 'cr' }], toFix } as Action);
  for (const bad of [[{ row: 0, code: 'X', text: 'perché' }], [{ row: 1, code: 'X', text: '' }], [{ row: 1, code: 'X'.repeat(81), text: 'perché' }], [{ row: 1, code: 'X', text: 'x'.repeat(401) }], 'testo', Array.from({ length: PRICE_TO_FIX_MAX + 1 }, (_, i) => ({ row: i + 1, code: 'X', text: 'perché' }))])
    assert.throws(() => send(bad), /da sistemare/);
  assert.equal(send([]).priceListToFix, undefined);
  const broken = structuredClone(send([{ row: 2, code: '', text: 'Manca il codice dell’articolo.' }]));
  assert.doesNotThrow(() => validateState(broken), 'una riga senza codice si salva (il motivo lo dice)');
  (broken.priceListToFix as { rows: unknown[] }).rows.push({ row: 'due', code: 'X', text: 'perché' });
  assert.throws(() => validateState(broken), /da sistemare/);
});

test('UM vere di TeamSystem (scheda delle 13:30): «nr» vale pezzi; cn e CA non si indovinano e vengono spiegate', () => {
  assert.equal(sameUnit('nr', 'PZ'), true); assert.equal(sameUnit('NR', 'pz'), true); assert.equal(sameUnit('nr.', 'PZ'), true);
  assert.equal(sameUnit('nr', 'CRT'), false); assert.equal(sameUnit('nr', 'KG'), false);
  for (const unit of ['cn', 'CA', 'po', 'hg']) for (const ours of ['CRT', 'PZ', 'KG']) assert.equal(sameUnit(unit, ours), false, `${unit} contro ${ours}`);
  let s = on(initialState());
  for (const [code, unit] of [['PZ1', 'PZ'], ['P01', 'CRT'], ['P02', 'CRT']] as const) s = act(s, { type: 'product.add', product: { code, name: `Articolo ${code} PROVA`, kind: 'finished', unit, unitsPerBox: unit === 'CRT' ? 1 : 10, minStock: 0 } });
  const table = tableFromRows([['Codice articolo', 'UM', 'Prezzo vendita(5)'], ['PZ1', 'nr', '1'], ['P01', 'CA', '2'], ['P02', 'cn', '3']], 'PROVA.csv', 'articoli');
  const plan = diffPriceList(s, table, guessMapping('articoli', table.headers));
  assert.deepEqual(plan.rows.map(r => r.status), ['cambiato', 'da-sistemare', 'da-sistemare']);
  assert.ok(plan.warnings.includes(unitPairText('CA', 'CRT', 1)) && plan.warnings.includes(unitPairText('cn', 'CRT', 1)), plan.warnings.join(' | '));
  const after = act(s, priceAction(plan, new Set(), '2026-12-14')!);
  assert.deepEqual(productPriceLists(after.products[0]), { '5': 1 }); assert.equal(after.products[0].tsUnit, 'nr');
  assert.deepEqual(after.priceListToFix?.rows.map(r => r.code), ['P01', 'P02']);
});

test('seconda conferma: sotto le soglie non serve, sopra sì (30% delle righe, prezzo oltre il 20%)', () => {
  let state = catalog();
  const id = (code: string) => state.products.find(p => p.code === code)!.id;
  state = act(state, { type: 'catalog.prices', updatedAt: '2026-12-02', rows: ['A001', 'A004', 'A005', 'A006', 'A007', 'A008'].map(code => ({ productId: id(code), lists: { '5': 10 }, tsUnit: code === 'A006' ? 'pz' : 'cr' })) });
  const table = (rows: [string, string][]): ImportTable => tableFromRows([['Codice articolo', 'UM', 'Prezzo vendita(5)'], ...rows.map(([code, price]) => [code, code === 'A006' ? 'PZ' : 'CR', price])], 'PROVA.csv', 'articoli');
  const plan = (rows: [string, string][]) => diffPriceList(state, table(rows), { code: 0, unit: 1, list5: 2 });
  // 1 cambiato su 6 (17%), +10%: niente seconda conferma.
  assert.equal(plan([['A001', '11'], ['A004', '10'], ['A005', '10'], ['A006', '10'], ['A007', '10'], ['A008', '10']]).second.needed, false);
  // Esattamente +20%: ancora no; +20,1%: sì.
  assert.equal(plan([['A001', '12'], ['A004', '10'], ['A005', '10'], ['A006', '10'], ['A007', '10'], ['A008', '10']]).second.needed, false);
  assert.equal(plan([['A001', '12,01'], ['A004', '10'], ['A005', '10'], ['A006', '10'], ['A007', '10'], ['A008', '10']]).second.bigPrices, 1);
  // 2 cambiati su 6 (33%), piccoli: sì, per le righe.
  const many = plan([['A001', '10,5'], ['A004', '10,5'], ['A005', '10'], ['A006', '10'], ['A007', '10'], ['A008', '10']]);
  assert.equal(many.second.needed, true); assert.match(many.second.reasons[0], /2 articoli su 6/);
});

test('listino dei clienti dal .gam: listino articolo (nome → numero), generale, 1 e 9 da controllare, sconti solo da mostrare', async () => {
  let state = catalog();
  const table = await readTable(fileOf('clienti-PROVA.gam'), 'clienti');
  assert.ok(table.rows.some(r => r.cells.includes('Caffè Niente PROVA')), 'ISO-8859 letto con gli accenti');
  assert.deepEqual(table.warnings, [], 'per il .gam nessun avviso sulla codifica');
  const mapping = guessMapping('clienti', table.headers);
  assert.equal(table.headers[mapping.listArticolo!], 'Listino articolo');
  assert.equal(table.headers[mapping.listGenerale!], 'Listino generale');
  assert.equal(table.headers[mapping.sconto1!], '% sconto 1');
  const before = JSON.stringify(state);
  const plan = diffCustomerLists(state, table, mapping);
  assert.equal(JSON.stringify(state), before);
  const row = (code: string) => plan.rows.find(r => r.code === code)!;
  assert.equal(row('9001').priceList, 5); assert.deepEqual(row('9001').discounts, [35]); assert.equal(row('9001').status, 'cambiato');
  assert.equal(row('9002').priceList, 1); assert.match(row('9002').checks.join(), /non ha prezzi/);
  assert.equal(row('9003').priceList, undefined); assert.match(row('9003').checks.join(' '), /listino 9 non esiste/); assert.match(row('9003').checks.join(' '), /Sconto «302,00» non valido/);
  assert.equal(row('9003').status, 'uguale');
  assert.equal(row('9004').mismatch, true); assert.equal(row('9004').priceList, 5);
  assert.equal(row('9005').status, 'uguale');
  assert.match(row('9006').checks.join(), /Famiglia ignota PROVA/);
  assert.equal(row('7777').status, 'non-in-anagrafica');
  assert.deepEqual(plan.unknownNames, [{ name: 'Famiglia ignota PROVA', customers: 1 }]);
  assert.deepEqual(plan.counts, { cambiati: 3, uguali: 3, nonInAnagrafica: 1, daSistemare: 0, daControllare: 4, diversi: 1 });
  const action = customerPricesAction(plan, 'clienti-PROVA.gam')!;
  state = act(state, action);
  const c = (code: string) => state.customers!.find(x => x.code === code)!;
  assert.equal(c('9001').priceList, 5); assert.deepEqual(c('9001').discounts, [35]);
  assert.equal(c('9002').priceList, 1);
  assert.equal(c('9003').priceList, 1, 'listino 9: resta quello salvato');
  assert.deepEqual(c('9004').discounts, [10, 5]);
  assert.doesNotMatch(state.audit.at(-1)!.detail, /35|%/, 'storico senza sconti');
  assert.doesNotThrow(() => validateState(state));
  // Di nuovo lo stesso file: niente da cambiare.
  assert.equal(customerPricesAction(diffCustomerLists(state, table, mapping), 'clienti-PROVA.gam'), null);
});

test('sconti del cliente: la scheda e l’import dell’anagrafica non li cancellano; customer.prices è dell’amministrazione', () => {
  let state = catalog();
  const id = state.customers!.find(c => c.code === '9001')!.id;
  state = act(state, { type: 'customer.prices', file: 'PROVA.gam', rows: [{ customerId: id, discounts: [35, 10] }] });
  state = act(state, { type: 'customer.update', customerId: id, customer: { code: '9001', name: 'Bar Listino PROVA nuovo nome' } });
  assert.deepEqual(state.customers!.find(c => c.id === id)!.discounts, [35, 10]);
  const plan = planCustomerImport(state, [{ row: 2, code: '9001', name: 'Bar Listino PROVA altro' }]);
  assert.equal(plan.rows[0].status, 'aggiornato');
  state = act(state, { type: 'customer.import', file: 'PROVA.csv', rows: [{ row: 2, code: '9001', name: 'Bar Listino PROVA altro' }] });
  assert.deepEqual(state.customers!.find(c => c.id === id)!.discounts, [35, 10]);
  assert.throws(() => act(state, { type: 'customer.prices', file: 'PROVA.gam', rows: [{ customerId: id, discounts: [302] }] }), /Sconti del cliente/);
  assert.throws(() => act(state, { type: 'customer.prices', file: 'PROVA.gam', rows: [{ customerId: id, name: 'X' } as never] }), /solo listino e sconti/);
  assert.equal(canRecord('laboratorio', 'customer.prices'), false);
  assert.equal(canRecord('laboratorio', 'catalog.prices'), false);
  state = act(state, { type: 'customer.prices', file: 'PROVA.gam', rows: [{ customerId: id, discounts: null, priceList: null }] });
  assert.equal(state.customers!.find(c => c.id === id)!.discounts, undefined);
  assert.equal(state.customers!.find(c => c.id === id)!.priceList, undefined);
});

test('modello dei clienti: colonna «listino» con numero o nome dei listini delle impostazioni', () => {
  const file = parseCustomerRows([['codice', 'ragione_sociale', 'listino'], ['9001', 'Bar PROVA', '5'], ['9002', 'Bar due PROVA', 'Distribuzione PROVA'], ['9003', 'Bar tre PROVA', 'Listino 7'], ['9004', 'Bar quattro PROVA', '']], { names: { '5': 'Distribuzione PROVA' } });
  assert.deepEqual(file.rows.map(r => r.priceList), ['5', '5', '7', '']);
  const unknown = parseCustomerRows([['codice', 'ragione_sociale', 'listino'], ['9001', 'Bar PROVA', 'Famiglia PROVA']]);
  assert.equal(unknown.rows[0].priceList, 'Famiglia PROVA', 'nome sconosciuto: resta il testo e il controllo lo segnala');
  // Revisione del reparto del 17/12/2026 (difetto 3): avviso, non errore; il cliente resta senza listino.
  const plan = planCustomerImport(catalog(), unknown.rows);
  assert.equal(plan.errors, 0); assert.match(plan.rows[0].warnings.join(), /Listino «Famiglia PROVA»/);
});

test('prezzi letti dal file: virgola, punto, euro, vuoto, ambiguo', () => {
  assert.deepEqual(parsePrice('3,20'), { value: 3.2 });
  assert.deepEqual(parsePrice('€ 1.234,5'), { value: 1234.5 });
  assert.deepEqual(parsePrice(''), { value: null });
  assert.deepEqual(parsePrice(3.2000000000000002), { value: 3.2 });
  assert.equal(parsePrice('1.234').error !== undefined, true);
  assert.equal(parsePrice('-1').error !== undefined, true);
  assert.deepEqual(parsePrice('2,00049'), { value: 2, rounded: 2.00049 });
});

/** Generatore con seme fisso (mulberry32): le stesse 300 prove a ogni giro. */
function random(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('prova a caso, seme 20261214, 300 casi: l’anteprima non cambia niente e il server accetta tutto quello che manda', () => {
  const rnd = random(20261214);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
  const units = ['CR', 'crt', 'CT', 'pz', 'PZ', 'kg', 'lt', 'l', 'cn', ''];
  let sent = 0;
  for (let k = 0; k < 300; k++) {
    let state = on(initialState());
    const count = 1 + Math.floor(rnd() * 6);
    for (let i = 0; i < count; i++) {
      const unit = pick(['CRT', 'PZ', 'KG']);
      state = act(state, { type: 'product.add', product: { code: `P${i}`, name: `Articolo ${i} PROVA`, kind: 'finished', unit, unitsPerBox: unit === 'CRT' ? 1 : 10, minStock: 0 } });
    }
    const seedRows = state.products.filter(() => rnd() < 0.6).map(p => ({ productId: p.id, lists: { [pick(['3', '5', '7'])]: Math.round(rnd() * 2000) / 100 }, tsUnit: p.unit === 'CRT' ? pick(['cr', 'ct', 'crt']) : p.unit.toLowerCase() }));
    if (seedRows.length) state = act(state, { type: 'catalog.prices', updatedAt: '2026-12-01', rows: seedRows });
    const header = ['Codice articolo', 'UM', 'Prezzo vendita(3)', 'Prezzo vendita(5)', 'Prezzo vendita(7)', 'Aliquota IVA'];
    const lines: unknown[][] = [header];
    const fileCount = Math.floor(rnd() * 8) + 1;
    // Codici quasi sempre diversi (a volte un doppione o una cella vuota), unità quasi sempre compatibili, pochi prezzi sbagliati.
    const codes = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'N0', 'N1'].sort(() => rnd() - 0.5);
    const same: Record<string, string[]> = { CRT: ['CR', 'crt', 'CT'], PZ: ['pz', 'PZ'], KG: ['kg', 'KG'] };
    for (let i = 0; i < fileCount; i++) {
      const code = rnd() < 0.05 ? '' : rnd() < 0.05 ? codes[0] : codes[i % codes.length];
      const product = state.products.find(p => p.code === code);
      const unit = rnd() < 0.8 ? pick(product ? same[product.unit] : ['CR', 'CT']) : pick(units);
      const price = () => rnd() < 0.04 ? 'x' : pick(['', String(Math.round(rnd() * 2000) / 100).replace('.', ','), Math.round(rnd() * 2000) / 100, '1,2345', '0']);
      lines.push([code, unit, price(), price(), price(), pick(['10', '4', '', '22%', 'esente'])]);
    }
    const table = tableFromRows(lines, 'PROVA.csv', 'articoli');
    const mapping = guessMapping('articoli', table.headers);
    const before = JSON.stringify(state);
    const plan = diffPriceList(state, table, mapping);
    assert.equal(JSON.stringify(state), before, `caso ${k}: l'anteprima non cambia lo stato`);
    const c = plan.counts;
    assert.equal(c.nuovi + c.cambiati + c.uguali + c.daSistemare, table.rows.length, `caso ${k}: ogni riga ha uno stato`);
    const action = priceAction(plan, new Set(plan.rows.filter(r => r.create).map(r => r.code)), '2026-12-14');
    if (!action) continue;
    sent++;
    let after: State;
    try { after = act(state, action); } catch (e) { assert.fail(`caso ${k}: il server rifiuta quello che l'anteprima manda: ${(e as Error).message}`); }
    for (const r of plan.rows) {
      const product = after.products.find(p => p.code === r.code);
      const old = state.products.find(p => p.code === r.code);
      if (r.status === 'da-sistemare' && old) assert.deepEqual(productPriceLists(product!), productPriceLists(old), `caso ${k}: ${r.code} da sistemare non cambia`);
      if (r.status === 'cambiato' || r.status === 'uguale') {
        const lists = productPriceLists(product!);
        for (const key of ['3', '5', '7'] as const) assert.equal(lists[key] ?? null, r.prices[key] ?? null, `caso ${k}: ${r.code} listino ${key} come nel file`);
      }
    }
    assert.doesNotThrow(() => validateState(after));
  }
  // La prova vale solo se la maggior parte dei casi arriva davvero al server.
  assert.ok(sent >= 200, `solo ${sent} casi su 300 hanno mandato un'azione`);
});
