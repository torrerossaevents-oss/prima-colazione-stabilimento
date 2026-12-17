/**
 * Listino nel gestionale (PR G, pezzo G1, 14/12/2026): 8 listini numerati sull'articolo, listino sul cliente, prezzo
 * congelato nell'ordine, cambio a mano con motivo, importazione con controllo dell'unità di misura.
 * Solo dati inventati con «PROVA»: nessun nome di cliente vero, nessun file esportato da TeamSystem.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import {
  applyAction, initialState, validateState, planCustomerImport, customerPriceList, productPriceLists, priceListName,
  DEFAULT_PRICE_LIST, LEGACY_PRICE_FIELDS, type Action, type Context, type Product, type State,
} from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import { linePrices, orderAmount, tsCustomerPriceList } from '../lib/order-price.ts';
import { prezzoDubbio } from '../lib/teamsystem-export.ts';

let sequence = 0;
const now = '2026-12-14T09:00:00.000Z';
const act = (state: State, action: Action, context: Context = {}) => applyAction(state, action, { now, id: () => `id-${++sequence}`, actor: 'Ufficio PROVA', ...context });
/** Listino acceso: le prove di questo file sono del listino; spento = main (tests/listino-spento.test.ts). */
const on = (s: State) => act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true } });
const OLD_PAGE = /ricarica la pagina \(F5\)/;

function base(): State {
  // Listino acceso (revisione del reparto del 17/12/2026): spento vale main, provato in tests/listino-spento.test.ts.
  let s = act(initialState(), { type: 'carichi.update', settings: { tsPriceEnabled: true } });
  s = act(s, { type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'product.add', product: { code: 'Y02', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'product.add', product: { code: 'Z03', name: 'Farina PROVA', kind: 'raw', unit: 'KG', unitsPerBox: 25, minStock: 0 } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 500 } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[1].id, code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 500 } });
  s = act(s, { type: 'customer.add', customer: { code: '9001', name: 'Bar Listino PROVA', priceList: 3 } });
  s = act(s, { type: 'customer.add', customer: { code: '9002', name: 'Bar Senza Listino PROVA' } });
  s = act(s, { type: 'customer.add', customer: { code: '9003', name: 'Bar Listino Uno PROVA', priceList: 1 } });
  return s;
}
const pid = (s: State, code: string) => s.products.find(p => p.code === code)!.id;
const cid = (s: State, code: string) => s.customers!.find(c => c.code === code)!.id;
/** Listini PROVA: X01 3,20 (L5) e 3,00 (L3); Y02 solo L5 2,10; Z03 senza prezzi. */
function priced(updatedAt = '2026-12-14'): State {
  const s = base();
  return act(s, { type: 'catalog.prices', updatedAt, rows: [
    { productId: pid(s, 'X01'), lists: { '3': 3, '5': 3.2 }, vatRate: 10, tsUnit: 'CR' },
    { productId: pid(s, 'Y02'), lists: { '5': 2.1 }, vatRate: 10, tsUnit: 'crt' },
  ] });
}
/** «Prezzo a TeamSystem» acceso: l'avviso «prezzo mancante» vale solo così (revisione del reparto 17/12/2026). */
const acceso = (s: State) => act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true } });
const order = (s: State, customerId: string | undefined, quantities: [string, number][], extra: Record<string, unknown> = {}) => act(s, { type: 'order.create', order: {
  ...(customerId ? { customerId } : { customer: 'Cliente a mano PROVA' }), delivery: 'ritira', waitAll: false,
  lines: quantities.map(([code, quantity]) => ({ productId: pid(s, code), quantity })), ...extra } } as Action);
/** Nessun importo nei testi dello storico: niente «€», niente numeri con la virgola dei decimali. */
const noAmounts = (text: string) => { assert.doesNotMatch(text, /€/); assert.doesNotMatch(text, /\d+,\d{1,3}\b/); assert.doesNotMatch(text, /\b3\.2\b|\b2\.1\b/); };

test('i tre prezzi di prima si leggono come listini 3, 5 e 7 e i nomi non stanno nel codice', () => {
  assert.deepEqual(Object.values(LEGACY_PRICE_FIELDS).sort(), ['3', '5', '7']);
  const legacy = Object.fromEntries(Object.entries(LEGACY_PRICE_FIELDS).map(([field, list]) => [field, Number(list) / 10]));
  const product = { id: 'p', code: 'OLD', name: 'Vecchio PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, ...legacy } as Product;
  assert.deepEqual(productPriceLists(product), { '3': 0.3, '5': 0.5, '7': 0.7 });
  // Con i listini nuovi già scritti, vincono quelli.
  assert.deepEqual(productPriceLists({ ...product, priceLists: { '3': 9 } }), { '3': 9, '5': 0.5, '7': 0.7 });
  const s = base(); s.products[0] = { ...s.products[0], ...legacy } as Product; s.carichi = { priceListNames: { '5': 'Nome PROVA' } };
  assert.doesNotThrow(() => validateState(s));
  assert.equal(priceListName(s, 5), 'Nome PROVA'); assert.equal(priceListName(s, 2), 'Listino 2');
  assert.equal(DEFAULT_PRICE_LIST, 5);
});

/**
 * Correzioni v4.1, punto 2: nessun nome di azienda cliente nel repository. La prova non scrive i nomi: confronta
 * l'impronta SHA-256 di ogni parola (e di ogni coppia di parole vicine, per i nomi scritti con il punto in mezzo) dei file di testo.
 * Unica eccezione, contata: le due chiavi di prima dei dati già salvati (LEGACY_PRICE_FIELDS e il tipo Product in
 * lib/domain.ts), che servono a leggere archivi e backup di prima; si tolgono solo dopo una migrazione dei dati.
 */
test('nessun nome di cliente nei file del repository, salvo le due chiavi di prima dei dati salvati', () => {
  const NAMES = new Set(['4ef3ef1b9faa094c81825660de8537027f5bb9afeac39d0e513b3229914dc49e', 'dfe9ec98e726325bc1f9965cd262c5f792ac6971b16d6404f4cc5254682d1574']);
  const hash = (w: string) => createHash('sha256').update(w).digest('hex');
  const TEXT = new Set(['.ts', '.tsx', '.mjs', '.js', '.json', '.md', '.txt', '.css', '.csv', '.gam', '.sql', '.toml', '.yml', '.yaml', '.html']);
  const SKIP = new Set(['node_modules', '.git', '.wrangler', '.sites-runtime', 'dist', '.next', 'downloads']);
  const files: string[] = [];
  const walk = (dir: string) => { for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name) && !e.name.startsWith('foglio-stampa-output')) walk(join(dir, e.name)); }
    else if (TEXT.has(extname(e.name).toLowerCase())) files.push(join(dir, e.name)); } };
  walk('.');
  const found: string[] = []; const legacy: string[] = [];
  for (const file of files) readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    const words = (line.match(/[A-Z]?[a-z0-9]+|[A-Z]+(?![a-z])/g) ?? []).map(w => w.toLowerCase());
    if (!words.some((w, k) => NAMES.has(hash(w)) || (k > 0 && NAMES.has(hash(words[k - 1] + w))))) return;
    const where = `${file.replaceAll('\\', '/')}:${i + 1}`;
    if (where.startsWith('lib/domain.ts:') && /LEGACY_PRICE_FIELDS:|^ priceGel/.test(line)) legacy.push(where); else found.push(where);
  });
  assert.ok(files.length > 100, 'la prova legge davvero i file del repository');
  assert.deepEqual(found, [], 'nomi di clienti fuori dalle chiavi di prima');
  assert.equal(legacy.length, 2, 'le chiavi di prima stanno solo nel tipo Product e in LEGACY_PRICE_FIELDS');
});

test('una pagina vecchia che manda i prezzi di prima riceve «ricarica (F5)» e lo stato non cambia', () => {
  const s = base(); const before = structuredClone(s);
  for (const [field] of Object.entries(LEGACY_PRICE_FIELDS)) {
    const product = { code: 'N01', name: 'Nuovo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, [field]: null };
    assert.throws(() => act(s, { type: 'product.add', product } as Action), OLD_PAGE);
    assert.throws(() => act(s, { type: 'product.update', productId: s.products[0].id, product: { ...s.products[0], [field]: 1.5 } } as Action), OLD_PAGE);
    assert.throws(() => act(s, { type: 'product.import', mode: 'update', products: [product] } as Action), OLD_PAGE);
  }
  assert.deepEqual(s, before);
});

test('i prezzi del catalogo cambiano solo importando: la scheda dell’articolo non li cambia', () => {
  const s = priced(); const x = s.products.find(p => p.code === 'X01')!;
  assert.throws(() => act(s, { type: 'product.update', productId: x.id, product: { ...x, priceLists: { ...x.priceLists, '5': 9 } } }), /solo importando il listino/);
  assert.throws(() => act(s, { type: 'product.update', productId: x.id, product: { ...x, vatRate: 4 } }), /solo importando il listino/);
  assert.throws(() => act(s, { type: 'product.add', product: { code: 'N01', name: 'Nuovo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, priceLists: { '5': 1 } } }), /solo importando il listino/);
  // La scheda che rimanda i prezzi salvati (uguali) o non li manda affatto li lascia come sono.
  const renamed = act(s, { type: 'product.update', productId: x.id, product: { ...x, name: 'Cornetto PROVA nuovo' } });
  assert.deepEqual(renamed.products[0].priceLists, { '3': 3, '5': 3.2 });
  const { priceLists: _p, vatRate: _v, tsUnit: _t, pricesAt: _a, ...bare } = x;
  const kept = act(s, { type: 'product.update', productId: x.id, product: { ...bare, name: 'Altro nome PROVA' } });
  assert.deepEqual([kept.products[0].priceLists, kept.products[0].vatRate, kept.products[0].tsUnit, kept.products[0].pricesAt], [{ '3': 3, '5': 3.2 }, 10, 'cr', '2026-12-14']);
});

test('il modello Excel (product.import) può portare i listini 1-8: cella vuota = prezzo tolto, colonna assente = invariato', () => {
  const s = priced(); const x = s.products.find(p => p.code === 'X01')!;
  const { id: _id, ...input } = x;
  const next = act(s, { type: 'product.import', mode: 'update', products: [{ ...input, priceLists: { '3': null, '8': 1.25 } }] }, { now: '2026-12-16T09:00:00.000Z' });
  const after = next.products.find(p => p.code === 'X01')!;
  assert.deepEqual(after.priceLists, { '5': 3.2, '8': 1.25 }); assert.equal(after.pricesAt, '2026-12-16');
  assert.throws(() => act(s, { type: 'product.import', mode: 'update', products: [{ ...input, priceLists: { '9': 1 } as never }] }), /Listino 9|da 1 a 8/);
  assert.throws(() => act(s, { type: 'product.import', mode: 'update', products: [{ ...input, priceLists: { '3': 1.2345 } }] }), /Listino 3.*3 decimali/);
});

test('catalog.prices: listini, IVA, unità di TeamSystem e «aggiornato al» per articolo; nome, codice e pezzi per cartone restano', () => {
  const s = priced();
  const x = s.products.find(p => p.code === 'X01')!; const y = s.products.find(p => p.code === 'Y02')!;
  assert.deepEqual([x.priceLists, x.vatRate, x.tsUnit, x.pricesAt, x.name, x.code, x.unitsPerBox], [{ '3': 3, '5': 3.2 }, 10, 'cr', '2026-12-14', 'Cornetto PROVA', 'X01', 1]);
  assert.deepEqual(y.priceLists, { '5': 2.1 });
  assert.equal(s.priceListUpdatedAt, '2026-12-14');
  assert.equal(s.products.find(p => p.code === 'Z03')!.priceLists, undefined);
  const detail = s.audit.at(-1)!.detail; assert.match(detail, /Listino aggiornato al 14\/12\/2026: 2 articoli/); noAmounts(detail);
  // Righe con nome, codice o pezzi per cartone: rifiutate (il listino non tocca le etichette).
  for (const extra of [{ name: 'Altro' }, { code: 'ALTRO' }, { unitsPerBox: 6 }])
    assert.throws(() => act(s, { type: 'catalog.prices', updatedAt: '2026-12-14', rows: [{ productId: x.id, lists: { '5': 1 }, tsUnit: 'CR', ...extra } as never] }), /non cambia nome, codice/);
  assert.throws(() => act(s, { type: 'catalog.prices', updatedAt: '2026-12-15', rows: [{ productId: x.id, lists: { '5': 1 }, tsUnit: 'CR' }] }), /dopo oggi/);
  assert.throws(() => act(s, { type: 'catalog.prices', updatedAt: '2026-12-14', rows: [] }), /Nessun prezzo/);
  assert.throws(() => act(s, { type: 'catalog.prices', updatedAt: '2026-12-14', rows: [{ productId: x.id, lists: { '5': 1 }, tsUnit: 'CR' }, { productId: x.id, lists: { '5': 2 }, tsUnit: 'CR' }] }), /due volte/);
  assert.throws(() => act(s, { type: 'catalog.prices', updatedAt: '2026-12-14', rows: [{ productId: x.id, lists: { '5': 1 } } as never] }), /unità di misura di TeamSystem/);
});

test('caso 32 lato server: una riga con unità di misura diversa blocca tutto, nessun prezzo cambia', () => {
  const s = priced(); const before = structuredClone(s);
  const z = s.products.find(p => p.code === 'Z03')!; const x = s.products.find(p => p.code === 'X01')!;
  // KG nel gestionale, «pz» in TeamSystem: un prezzo al pezzo non è un prezzo al chilo.
  assert.throws(() => act(s, { type: 'catalog.prices', updatedAt: '2026-12-14', rows: [{ productId: x.id, lists: { '5': 3.3 }, tsUnit: 'CR' }, { productId: z.id, lists: { '5': 0.9 }, tsUnit: 'pz' }] }), /Z03.*unità di misura diversa/);
  // Unità già ricordata (CR) e file con un'altra (kg): bloccata anche se il gestionale dice CRT.
  assert.throws(() => act(s, { type: 'catalog.prices', updatedAt: '2026-12-14', rows: [{ productId: x.id, lists: { '5': 3.3 }, tsUnit: 'kg' }] }), /unità di misura diversa/);
  assert.deepEqual(s, before);
  // Scritte diverse della stessa unità sono uguali: «KG»/«kg», «CR»/«CRT», «l»/«lt», «pz»/«PZ».
  const ok = act(s, { type: 'catalog.prices', updatedAt: '2026-12-14', rows: [{ productId: z.id, lists: { '5': 0.9 }, tsUnit: ' Kg ' }] });
  assert.equal(ok.products.find(p => p.code === 'Z03')!.tsUnit, 'kg');
});

test('catalog.prices crea gli articoli nuovi solo se mandati in «create»; tocca i listini e toglie i campi di prima', () => {
  const s = base(); const legacy = Object.fromEntries(Object.entries(LEGACY_PRICE_FIELDS).map(([field, list]) => [field, Number(list)]));
  Object.assign(s.products[0], legacy);
  const next = act(s, { type: 'catalog.prices', updatedAt: '2026-12-13', rows: [{ productId: s.products[0].id, lists: { '5': 4.5, '6': null }, tsUnit: 'CRT' }],
    create: [{ code: 'NEW1', name: 'Nuovo PROVA', kind: 'finished', unit: 'pz', unitsPerBox: 12, minStock: 0, priceLists: { '5': 0.75 }, vatRate: 10, tsUnit: 'PZ' }] });
  const x = next.products[0];
  assert.deepEqual(x.priceLists, { '3': 3, '5': 4.5, '7': 7 });
  for (const field of Object.keys(LEGACY_PRICE_FIELDS)) assert.equal((x as Record<string, unknown>)[field], undefined);
  const created = next.products.find(p => p.code === 'NEW1')!;
  assert.deepEqual([created.priceLists, created.vatRate, created.tsUnit, created.pricesAt], [{ '5': 0.75 }, 10, 'pz', '2026-12-13']);
  assert.match(next.audit.at(-1)!.detail, /1 articolo nuovo/);
  assert.throws(() => act(s, { type: 'catalog.prices', updatedAt: '2026-12-13', rows: [], create: [{ code: 'X01', name: 'Doppio PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, tsUnit: 'CRT' }] }), /esiste già/);
  validateState(next);
});

test('il laboratorio non cambia prezzi né listini (permessi del server)', () => {
  for (const type of ['catalog.prices', 'order.price']) assert.equal(canRecord('laboratorio', type), false, type);
  for (const type of ['catalog.prices', 'order.price']) assert.equal(canRecord('amministrazione', type), true, type);
});

test('listino del cliente: si salva, si toglie, una pagina vecchia senza il campo non lo cancella', () => {
  const s = base(); const c = s.customers!.find(x => x.code === '9001')!;
  assert.equal(c.priceList, 3);
  const { id: _id, active: _a, ...input } = c;
  const old = act(s, { type: 'customer.update', customerId: c.id, customer: { ...input, priceList: undefined, note: 'Nota PROVA' } });
  assert.equal(old.customers!.find(x => x.id === c.id)!.priceList, 3);
  const moved = act(s, { type: 'customer.update', customerId: c.id, customer: { ...input, priceList: 6 } });
  assert.equal(moved.customers!.find(x => x.id === c.id)!.priceList, 6); assert.match(moved.audit.at(-1)!.detail, /Listino/);
  const cleared = act(s, { type: 'customer.update', customerId: c.id, customer: { ...input, priceList: null } });
  assert.equal(cleared.customers!.find(x => x.id === c.id)!.priceList, undefined);
  for (const bad of [0, 9, 2.5, '3'])
    assert.throws(() => act(s, { type: 'customer.add', customer: { code: '9100', name: 'Errato PROVA', priceList: bad as never } }), /Listino: un numero da 1 a 8/);
});

test('import dei clienti: colonna Listino 1-8, cella vuota tiene il salvato, altro valore è un avviso e il cliente resta senza listino', () => {
  const s = base();
  const plan = planCustomerImport(s, [
    { row: 2, code: '9001', priceList: '' },
    { row: 3, code: '9002', priceList: '7' },
    { row: 4, code: '9200', name: 'Nuovo PROVA', priceList: '9' },
  ]);
  assert.equal(plan.rows[0].status, 'invariato'); assert.equal(plan.rows[0].next!.priceList, 3);
  assert.equal(plan.rows[1].status, 'aggiornato'); assert.equal(plan.rows[1].next!.priceList, 7); assert.deepEqual(plan.rows[1].changes, ['Listino']);
  // Revisione del reparto del 17/12/2026 (difetto 3): non blocca l'import, avviso e cliente senza listino.
  assert.equal(plan.rows[2].status, 'nuovo'); assert.equal(plan.rows[2].next!.priceList ?? null, null); assert.match(plan.rows[2].warnings.join(' '), /Listino «9»/);
});

test('ordine: il prezzo si congela dal listino del cliente, una volta per articolo; data più recente sull’ordine, quella più vecchia sulla riga (listDate)', () => {
  // «Prezzo mancante» nello storico solo con «Prezzo a TeamSystem» acceso (tests/prezzo-mancante-interruttore.test.ts).
  const s = acceso(priced()); const next = order(s, cid(s, '9001'), [['X01', 10], ['Y02', 5]]);
  const o = next.orders.at(-1)!;
  // Cliente sul listino 3: X01 ha il prezzo; Y02 non ce l'ha → «prezzo mancante» (non blocca).
  assert.deepEqual(o.prices, { [pid(s, 'X01')]: { unit: 3, list: 3, vat: 10 } });
  assert.equal(o.priceDate, '2026-12-14');
  const detail = next.audit.at(-1)!.detail; assert.match(detail, /Prezzo mancante.*Y02/); noAmounts(detail);
});

test('cliente senza listino → listino predefinito (5, o quello delle impostazioni); listino 1 senza prezzi → predefinito «da controllare»', () => {
  const s = priced();
  const none = order(s, cid(s, '9002'), [['X01', 10], ['Y02', 5]]).orders.at(-1)!;
  // Revisione del reparto del 17/12/2026 (difetto 2): ogni prezzo dal predefinito è «da controllare», anche senza listino.
  assert.deepEqual(none.prices, { [pid(s, 'X01')]: { unit: 3.2, list: 5, vat: 10, check: true }, [pid(s, 'Y02')]: { unit: 2.1, list: 5, vat: 10, check: true } });
  const one = order(s, cid(s, '9003'), [['X01', 10]]).orders.at(-1)!;
  assert.deepEqual(one.prices, { [pid(s, 'X01')]: { unit: 3.2, list: 5, vat: 10, check: true } });
  assert.deepEqual(customerPriceList(s, s.customers!.find(c => c.code === '9003')), { list: 5, check: true });
  const set = act(s, { type: 'carichi.update', settings: { defaultPriceList: 3 } });
  const three = order(set, cid(set, '9002'), [['X01', 10]]).orders.at(-1)!;
  assert.deepEqual(three.prices, { [pid(s, 'X01')]: { unit: 3, list: 3, vat: 10, check: true } });
});

test('caso 37: cliente scritto a mano o articolo senza prezzo → ordine salvato con l’avviso «prezzo mancante»', () => {
  const s = acceso(priced()); const next = order(s, undefined, [['X01', 10]]);
  const o = next.orders.at(-1)!;
  assert.equal(o.prices, undefined); assert.equal(o.priceDate, undefined);
  assert.match(next.audit.at(-1)!.detail, /Prezzo mancante: cliente non in anagrafica/);
  const raw = order(s, cid(s, '9002'), [['X01', 1]]);
  const s2 = act(raw, { type: 'lot.receive', lot: { productId: pid(s, 'Z03'), code: 'F1', expiry: '2027-01-01', area: 'Cella PROVA', quantity: 10 } });
  const z = order(s2, cid(s2, '9002'), [['Z03', 2]]);
  assert.equal(z.orders.at(-1)!.prices, undefined); assert.match(z.audit.at(-1)!.detail, /Prezzo mancante.*Z03/);
  // Catalogo senza nessun prezzo (listino mai importato): niente avviso, che sarebbe su ogni ordine.
  const empty = acceso(base()); const plain = order(empty, cid(empty, '9002'), [['X01', 1]]);
  assert.equal(plain.orders.at(-1)!.prices, undefined); assert.doesNotMatch(plain.audit.at(-1)!.detail, /Prezzo mancante/);
  assert.doesNotMatch(order(empty, undefined, [['X01', 1]]).audit.at(-1)!.detail, /Prezzo mancante/);
});

test('caso 31 (criterio 1 del giudice): dopo una nuova importazione l’ordine tiene prezzo, listino e data; i nuovi ordini prendono il nuovo', () => {
  let s = priced(); s = order(s, cid(s, '9002'), [['X01', 100]]); const a = s.orders.at(-1)!;
  s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-20', rows: [{ productId: pid(s, 'X01'), lists: { '5': 3.4 }, tsUnit: 'CR' }] }, { now: '2026-12-20T09:00:00.000Z' });
  const same = s.orders.find(o => o.id === a.id)!;
  assert.deepEqual([same.prices![pid(s, 'X01')], same.priceDate], [{ unit: 3.2, list: 5, vat: 10, check: true }, '2026-12-14']);
  s = order(s, cid(s, '9002'), [['X01', 50]]);
  assert.deepEqual([s.orders.at(-1)!.prices![pid(s, 'X01')], s.orders.at(-1)!.priceDate], [{ unit: 3.4, list: 5, vat: 10, check: true }, '2026-12-20']);
  // Correzione giro 1 (simulazione lunga, riga 29): la data dell'ordine è la più recente; Y02, rimasto al 14/12, porta la
  // sua data sulla riga, così solo la sua riga diventa «da controllare» dopo 30 giorni.
  s = order(s, cid(s, '9002'), [['X01', 1], ['Y02', 1]]);
  const mixed = s.orders.at(-1)!;
  assert.deepEqual([mixed.priceDate, mixed.prices![pid(s, 'X01')].listDate, mixed.prices![pid(s, 'Y02')].listDate], ['2026-12-20', undefined, '2026-12-14']);
  const dubbio = (productCode: string, day: string, keepCheck = false) => { const { check, ...price } = mixed.prices![pid(s, productCode)]; return prezzoDubbio({ price: keepCheck ? { ...price, check } : price, listDate: price.listDate ?? mixed.priceDate }, day); };
  // 9002 è senza listino: ogni suo prezzo è «da controllare» (flusso-g5, revisione del reparto 17/12) e la cella lo dice per primo;
  // tolto quel segno, resta la regola della data per riga (unione 17/12).
  assert.deepEqual([dubbio('X01', '2027-01-15', true), dubbio('Y02', '2027-01-15', true)], ['listino-cliente', 'listino-cliente']);
  assert.deepEqual([dubbio('X01', '2027-01-15'), dubbio('Y02', '2027-01-15')], [undefined, 'vecchio'], '15/01/2027: solo la riga del 14/12 è vecchia');
});

test('il listino del cliente cambiato non tocca gli ordini aperti', () => {
  let s = priced(); s = order(s, cid(s, '9001'), [['X01', 10]]); const before = structuredClone(s.orders);
  const c = s.customers!.find(x => x.code === '9001')!; const { id: _i, active: _a, ...input } = c;
  s = act(s, { type: 'customer.update', customerId: c.id, customer: { ...input, priceList: 5 } });
  assert.deepEqual(s.orders, before);
});

test('order.price: solo con motivo, scrive chi e quando, rifiutato se l’ordine è già passato a TeamSystem (caso 34)', () => {
  let s = priced(); s = order(s, cid(s, '9002'), [['X01', 10], ['Y02', 5]]); const o = s.orders.at(-1)!;
  assert.throws(() => act(s, { type: 'order.price', orderId: o.id, productId: pid(s, 'X01'), unit: 2.9, reason: ' ' }), /Motivo/);
  assert.throws(() => act(s, { type: 'order.price', orderId: o.id, productId: pid(s, 'Z03'), unit: 2.9, reason: 'Accordo PROVA' }), /non è nell’ordine/);
  assert.throws(() => act(s, { type: 'order.price', orderId: o.id, productId: pid(s, 'X01'), unit: 3.2, reason: 'Accordo PROVA' }), /Nessuna modifica/);
  const next = act(s, { type: 'order.price', orderId: o.id, productId: pid(s, 'X01'), unit: 2.9, reason: 'Accordo PROVA' }, { now: '2026-12-14T10:00:00.000Z' });
  assert.deepEqual(next.orders.at(-1)!.prices![pid(s, 'X01')], { unit: 2.9, list: 5, vat: 10, source: 'manuale', by: 'Ufficio PROVA', at: '2026-12-14T10:00:00.000Z', reason: 'Accordo PROVA' });
  assert.deepEqual(next.orders.at(-1)!.prices![pid(s, 'Y02')], o.prices![pid(s, 'Y02')]);
  const detail = next.audit.at(-1)!.detail; assert.match(detail, /X01/); noAmounts(detail);
  const sent = structuredClone(s); sent.orders.at(-1)!.ts = { n: 1, ref: 'R1', kind: 'DDT', sentAt: now };
  assert.throws(() => act(sent, { type: 'order.price', orderId: o.id, productId: pid(s, 'X01'), unit: 2.9, reason: 'Accordo PROVA' }), /Già passato a TeamSystem: cambia il prezzo lì/);
  const cancelled = act(s, { type: 'order.cancel', orderId: o.id, reason: 'Annullato PROVA' });
  assert.throws(() => act(cancelled, { type: 'order.price', orderId: o.id, productId: pid(s, 'X01'), unit: 2.9, reason: 'Accordo PROVA' }), /chiuso/);
});

test('linePrices e orderAmount: righe per lotto e da produrre, ciascuna con il prezzo del suo articolo', () => {
  let s = priced();
  s = order(s, cid(s, '9002'), [['X01', 520], ['Y02', 3]]); const o = s.orders.at(-1)!;
  const rows = linePrices(o, s);
  assert.deepEqual(rows.map(r => [r.lotId === null ? 'da produrre' : 'lotto', r.quantity, r.price?.unit ?? null]), [['lotto', 500, 3.2], ['lotto', 3, 2.1], ['da produrre', 20, 3.2]]);
  // 520 × 3,20 + 3 × 2,10 = 1.670,30
  assert.deepEqual(orderAmount(o, s), { amount: 1670.3, missing: [] });
  const manual = order(s, undefined, [['Y02', 2]]).orders.at(-1)!;
  assert.deepEqual(orderAmount(manual, s), { amount: 0, missing: [pid(s, 'Y02')] });
  // Sconti di listino a cascata: 10 × 3,20 × 0,9 × 0,95 = 27,36
  const discounted = { ...o, lines: [{ lotId: o.lines[0].lotId, quantity: 10, shipped: 0 }], toProduce: undefined, prices: { [pid(s, 'X01')]: { unit: 3.2, discounts: [10, 5] } } };
  assert.equal(orderAmount(discounted, s).amount, 27.36);
  // Il lotto non più nello stato: si passa la funzione che lo trova (per esempio dall'archivio).
  assert.equal(linePrices(o, lotId => (lotId === o.lines[0].lotId ? pid(s, 'X01') : undefined))[1].price, null);
});

test('tsCustomerPriceList: «Listino articolo» se c’è, poi «Listino generale», poi il predefinito; listini vuoti o 9 da controllare', () => {
  const names = { '5': 'Nome Cinque PROVA', '6': 'Nome Sei PROVA' };
  const withPrices = new Set([3, 4, 5, 6, 7]);
  const r = (articolo: string, generale: string) => tsCustomerPriceList({ articolo, generale }, { names, defaultList: 5, listsWithPrices: withPrices });
  assert.deepEqual(r('nome sei prova', '1'), { list: 6, from: 'articolo', check: false });
  assert.deepEqual(r('', '3'), { list: 3, from: 'generale', check: false });
  assert.deepEqual(r('', ''), { list: 5, from: 'predefinito', check: false });
  assert.equal(r('', '1').list, 5); assert.equal(r('', '1').check, true); assert.match(r('', '1').note!, /listino 1 non ha prezzi/);
  assert.equal(r('', '9').list, 5); assert.equal(r('', '9').check, true);
  assert.equal(r('Nome sconosciuto PROVA', '').check, true);
  assert.deepEqual(r('Listino 7', ''), { list: 7, from: 'articolo', check: false });
});

test('impostazioni: prezzo verso TeamSystem spento di base; nomi dei listini e predefinito nei dati', () => {
  // Di base spento (stato nuovo); base() lo accende per le prove del listino.
  assert.equal(initialState().carichi?.tsPriceEnabled, undefined);
  const s = act(base(), { type: 'carichi.update', settings: { tsPriceEnabled: false } }); assert.equal(s.carichi?.tsPriceEnabled, undefined);
  let next = act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true } }); assert.equal(next.carichi!.tsPriceEnabled, true);
  next = act(next, { type: 'carichi.update', settings: { tsPriceEnabled: false } }); assert.equal(next.carichi?.tsPriceEnabled, undefined);
  next = act(s, { type: 'carichi.update', settings: { priceListNames: { '5': ' Nome PROVA ', '3': '' }, defaultPriceList: 6 } });
  assert.deepEqual(next.carichi!.priceListNames, { '5': 'Nome PROVA' }); assert.equal(next.carichi!.defaultPriceList, 6);
  assert.throws(() => act(s, { type: 'carichi.update', settings: { defaultPriceList: 9 } }), /da 1 a 8/);
  assert.throws(() => act(s, { type: 'carichi.update', settings: { priceListNames: { '9': 'X' } as never } }), /da 1 a 8/);
  next = act(s, { type: 'carichi.update', settings: { priceImportMap: { code: 'Codice', list5: 'Prezzo netto L5' } } });
  assert.deepEqual(next.carichi!.priceImportMap, { code: 'Codice', list5: 'Prezzo netto L5' });
  validateState(next);
});

test('validateState: stati e archivi senza i campi nuovi si caricano; forme sbagliate no', () => {
  const s = base(); assert.doesNotThrow(() => validateState(s));
  const p = priced(); const ok = order(p, cid(p, '9002'), [['X01', 1]]); assert.doesNotThrow(() => validateState(ok));
  const bad = (change: (x: State) => void) => { const x = structuredClone(ok); change(x); return () => validateState(x); };
  assert.throws(bad(x => { x.products[0].priceLists = { '5': -1 }; }), /Listino 5/);
  assert.throws(bad(x => { (x.products[0].priceLists as Record<string, number>)['0'] = 1; }), /listin/i);
  assert.throws(bad(x => { (x.customers![0] as { priceList: number }).priceList = 12; }), /Listino/);
  assert.throws(bad(x => { const o = x.orders.at(-1)!; o.prices![Object.keys(o.prices!)[0]].unit = Number.NaN; }), /prezzo/i);
  assert.throws(bad(x => { x.orders.at(-1)!.priceDate = '14/12'; }), /prezz|data/i);
  assert.throws(bad(x => { x.priceListUpdatedAt = 'ieri'; }), /listino/i);
});

test('criterio R1: 320 ordini da 15 righe con prezzo, 350 articoli × 8 listini e 300 clienti stanno sotto 1,8 MB', t => {
  const s = bigState(320, 15);
  const bytes = new TextEncoder().encode(JSON.stringify({ ...s, audit: [] })).byteLength;
  assert.ok(bytes < 1_800_000, `stato: ${bytes} byte`); t.diagnostic(`stato: ${bytes} byte`);
  assert.equal(s.orders.length, 320); assert.ok(s.orders.every(o => Object.keys(o.prices ?? {}).length === 15));
});

test('criterio 5 del giudice: 350 articoli × 8 listini + 300 clienti + 200 righe con prezzo aggiungono al massimo 150 KB', t => {
  const s = bigState(14, 15); // 14 × 15 = 210 righe con prezzo
  const withPrices = new TextEncoder().encode(JSON.stringify({ ...s, audit: [] })).byteLength;
  const stripped = structuredClone(s);
  for (const p of stripped.products) { delete p.priceLists; delete p.vatRate; delete p.tsUnit; delete p.pricesAt; }
  for (const c of stripped.customers!) delete c.priceList;
  for (const o of stripped.orders) { delete o.prices; delete o.priceDate; }
  delete stripped.priceListUpdatedAt;
  const without = new TextEncoder().encode(JSON.stringify({ ...stripped, audit: [] })).byteLength;
  assert.ok(withPrices - without <= 150_000, `in più: ${withPrices - without} byte`); t.diagnostic(`in più: ${withPrices - without} byte`);
});

/** Stato grande costruito con le azioni vere: 350 articoli con 8 listini, 300 clienti, ordini da `lines` righe. */
function bigState(orders: number, lines: number): State {
  let s = on(initialState());
  const products = Array.from({ length: 350 }, (_, i) => ({ code: `PRV${String(i).padStart(5, '0')}`, name: `Articolo PROVA ${i} 12 x 50 g`, kind: 'finished' as const, unit: 'CRT', unitsPerBox: 1, minStock: 10, category: 'Prova' }));
  s = act(s, { type: 'product.import', mode: 'skip', products });
  s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-14', rows: s.products.map((p, i) => ({ productId: p.id, tsUnit: 'CR', vatRate: 10, lists: Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map(n => [String(n), Math.round((1 + i / 7 + n / 3) * 1000) / 1000])) })) });
  const customers = Array.from({ length: 300 }, (_, i) => ({ row: i + 2, code: String(10000 + i), name: `Cliente PROVA ${i} S.r.l.`, vatNumber: '', legalAddress: `Via di Prova ${i}`, legalCap: '00100', legalCity: 'Roma', legalProvince: 'RM', addresses: `Via Consegna PROVA ${i}`, priceList: String((i % 8) + 1) }));
  s = act(s, { type: 'customer.import', file: 'clienti-PROVA.csv', rows: customers });
  // Lotti: uno per articolo, abbastanza per tutti gli ordini.
  for (let i = 0; i < 350; i++) s.lots.push({ id: `lot-${i}`, productId: s.products[i].id, code: '261214', expiry: '2027-12-14', area: 'Cella PROVA', quantity: 100_000, blocked: 0 });
  s.areas = ['Cella PROVA'];
  // Ogni ordine nasce dall'azione vera su uno stato ridotto ai suoi articoli, lotti e cliente (più veloce); i lotti
  // bastano per tutti gli ordini, quindi l'ordine è lo stesso che nascerebbe nello stato completo.
  const made = [];
  for (let n = 0; n < orders; n++) {
    const products = s.products.slice((n * lines) % 335, (n * lines) % 335 + lines); const ids = new Set(products.map(p => p.id));
    const small = { ...s, products, lots: s.lots.filter(l => ids.has(l.productId)), customers: [s.customers![n % 300]], orders: [], audit: [] };
    made.push(act(small, { type: 'order.create', order: { customerId: s.customers![n % 300].id, delivery: 'ritira', lines: products.map((p, k) => ({ productId: p.id, quantity: 10 + k })) } }).orders[0]);
  }
  s = { ...s, orders: made };
  validateState(s);
  return s;
}

/** Generatore con seme fisso (mulberry32): stessi casi a ogni giro. */
function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('prova a caso (seme 20261214, 300 casi): il prezzo dell’ordine non cambia mai da solo e vale il listino del giorno', () => {
  const random = rng(20261214); const pick = <T,>(xs: T[]) => xs[Math.floor(random() * xs.length)];
  const lists = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;
  for (let run = 0; run < 300; run++) {
    let s = base(); const expected = new Map<string, Record<string, number>>();
    for (let step = 0; step < 8; step++) {
      const kind = random();
      if (kind < 0.35) {
        const p = pick(s.products.filter(x => x.code !== 'Z03'));
        const change = Object.fromEntries(lists.filter(() => random() < 0.3).map(n => [n, random() < 0.2 ? null : Math.round(random() * 9999) / 1000]));
        if (!Object.keys(change).length) continue;
        s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-14', rows: [{ productId: p.id, lists: change, tsUnit: 'CRT' }] });
      } else if (kind < 0.7) {
        const customer = pick([...s.customers!, undefined]); const codes = ['X01', 'Y02'].filter(() => random() < 0.7); if (!codes.length) continue;
        const want = customer ? customerPriceList(s, customer) : null;
        s = order(s, customer?.id, codes.map(c => [c, 1 + Math.floor(random() * 600)] as [string, number]));
        const o = s.orders.at(-1)!; const model: Record<string, number> = {};
        if (want) for (const c of codes) { const v = productPriceLists(s.products.find(p => p.code === c)!)[String(want.list) as '5']; if (v != null) model[pid(s, c)] = v; }
        assert.deepEqual(Object.fromEntries(Object.entries(o.prices ?? {}).map(([k, v]) => [k, v.unit])), model, `giro ${run}, passo ${step}`);
        expected.set(o.id, model);
      } else if (kind < 0.85 && expected.size) {
        const [orderId, model] = pick([...expected]); const productId = Object.keys(model)[0]; if (!productId) continue;
        const unit = Math.round(random() * 9999) / 1000; if (unit === model[productId]) continue;
        s = act(s, { type: 'order.price', orderId, productId, unit, reason: 'Accordo PROVA' }); model[productId] = unit;
      } else {
        const c = pick(s.customers!); const { id: _i, active: _a, ...input } = c;
        const next = pick([1, 2, 3, 4, 5, 6, 7, 8, null]); if ((next ?? undefined) === c.priceList) continue;
        s = act(s, { type: 'customer.update', customerId: c.id, customer: { ...input, priceList: next } });
      }
      for (const [orderId, model] of expected) {
        const o = s.orders.find(x => x.id === orderId)!;
        assert.deepEqual(Object.fromEntries(Object.entries(o.prices ?? {}).map(([k, v]) => [k, v.unit])), model, `giro ${run}, passo ${step}: prezzo cambiato da solo`);
        const total = linePrices(o, s).reduce((sum, r) => sum + (r.price ? Math.round(r.price.unit * 1000) * r.quantity : 0), 0);
        assert.equal(orderAmount(o, s).amount, Math.round(total / 10) / 100);
      }
      for (const entry of s.audit) assert.doesNotMatch(entry.detail, /€/);
      validateState(s);
    }
  }
});
