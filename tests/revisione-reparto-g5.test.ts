/**
 * Revisione del reparto del 17/12/2026, gruppo 2 del flusso (PR del listino, gruppo 5), secondo giro.
 * Difetto 3: nel file dei clienti con «Listino articolo» e «Listino generale» la colonna generale era ignorata per tutto
 * il file; con il listino articolo vuoto non valeva la regola articolo → generale (lib/order-price.ts, tsCustomerPriceList).
 * Difetti 1 e 2: a interruttore spento la scheda dell'articolo torna come su main 8e04a3f (tre prezzi modificabili) e
 * «Importa listino» non si vede (lib/catalog-legacy-prices.ts).
 * Ogni tabella elenca entrata → uscita, compresi i casi che NON devono cambiare. Solo dati inventati con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCustomerCsv } from '../lib/customer-io.ts';

const IGNORED = /Colonne ignorate perché c’è già quella principale/;

test('file dei clienti: «Listino articolo» se c’è, altrimenti «Listino generale» (riga per riga)', () => {
  // [intestazioni, celle del listino, listino letto atteso, avviso «colonne ignorate» atteso]
  const table: [string, string, string, boolean][] = [
    ['listino articolo;listino generale', ';5', '5', false], // cambia: prima ''
    ['listino articolo;listino generale', '3;5', '3', false], // invariato nel valore
    ['listino articolo;listino generale', 'Listino 4;5', '4', false], // invariato nel valore
    ['listino articolo;listino generale', ';', '', false], // invariato: nessun listino
    ['listino;listino generale', ';7', '7', false], // cambia: «listino» è la colonna principale come «listino articolo»
    ['listino generale', '5', '5', false], // invariato: solo generale
    ['listino articolo', '3', '3', false], // invariato: solo articolo
    ['listino articolo', '', '', false], // invariato
    ['listino', '6', '6', false], // invariato (colonna del modello)
  ];
  for (const [heads, cells, want, ignored] of table) {
    const file = parseCustomerCsv(`codice;ragione_sociale;${heads}\n8201;Cliente PROVA;${cells}\n`);
    assert.equal(file.rows[0].priceList, want, `${heads} = ${cells}`);
    assert.equal(IGNORED.test(file.warnings.join(' ')), ignored, `avviso per ${heads}`);
  }
});

test('file dei clienti: due righe dello stesso file, una con l’articolo e una senza (il generale vale per la riga vuota)', () => {
  const file = parseCustomerCsv('codice;ragione_sociale;listino articolo;listino generale\n8201;Uno PROVA;3;5\n8202;Due PROVA;;6\n8203;Tre PROVA;;\n');
  assert.deepEqual(file.rows.map(r => r.priceList), ['3', '6', '']);
});

test('file dei clienti: le altre colonne secondarie restano ignorate con l’avviso (non cambia)', () => {
  const file = parseCustomerCsv('codice;ragione_sociale;Comune;Località;listino articolo;listino generale\n7001;Cliente A PROVA;Città di Prova;Frazione;;5\n');
  assert.equal(file.rows[0].legalCity, 'Città di Prova');
  assert.equal(file.rows[0].priceList, '5');
  assert.match(file.warnings.join(' '), /«Località» \(c’è già «Comune»\)/);
  assert.doesNotMatch(file.warnings.join(' '), /Listino generale|listino generale/);
});

test('file dei clienti: due colonne principali del listino restano un errore (non cambia)', () => {
  assert.throws(() => parseCustomerCsv('codice;ragione_sociale;listino;listino articolo\n1;A PROVA;3;4\n'), /stessa colonna: «listino» e «listino articolo»/);
});

// ——— Difetti 1 e 2: scheda dell'articolo e «Importa listino» a interruttore spento ———
import { readFileSync } from 'node:fs';
import { applyAction, initialState, type Action, type State } from '../lib/domain.ts';
import { catalogPriceMode, legacyField, legacyLabel, legacyPriceDraft, legacyPriceInput, LEGACY_LISTS } from '../lib/catalog-legacy-prices.ts';

let seq = 0;
const act = (s: State, a: Action) => applyAction(s, a, { now: '2026-12-17T09:00:00.000Z', id: () => `g5-${++seq}`, actor: 'Ufficio PROVA' });
const turnOn = (s: State) => act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true } });

test('interruttore: spento = tre prezzi nella scheda e niente «Importa listino»; acceso = listino (tabella)', () => {
  // [interruttore, legacy atteso, «Importa listino» atteso]
  const table: [boolean, boolean, boolean][] = [[false, true, false], [true, false, true]];
  for (const [on, legacy, importList] of table) {
    const s = on ? turnOn(initialState()) : initialState();
    assert.deepEqual(catalogPriceMode(s), { legacy, importList }, `acceso=${on}`);
  }
  assert.deepEqual(catalogPriceMode({ carichi: { tsPriceEnabled: false } as unknown as State['carichi'] }), { legacy: true, importList: false });
});

test('tre prezzi di main: ordine 3, 7, 5; etichette dai nomi delle impostazioni, mai dal codice', () => {
  assert.deepEqual(LEGACY_LISTS, ['3', '7', '5']);
  assert.deepEqual(LEGACY_LISTS.map(l => legacyLabel(initialState(), l)), ['Listino 3', 'Listino 7', 'Listino 5']);
  const named = { carichi: { priceListNames: { '3': 'Bar PROVA' } } } as Pick<State, 'carichi'>;
  assert.equal(legacyLabel(named, '3'), 'Bar PROVA');
});

test('campi della scheda: entrata → uscita come parsePrice di main (vuoto = nessun prezzo, 0 è un prezzo)', () => {
  const s = initialState();
  // [testo scritto, valore salvato o errore]
  const table: [string, number | null | RegExp][] = [
    ['', null], ['  ', null], ['0', 0], ['3', 3], ['3,2', 3.2], ['3.25', 3.25], ['1,234', 1.234],
    ['999999,999', 999999.999], ['1000000', /prezzo troppo alto/], ['1,2345', /massimo 3 decimali/], ['-1', /massimo 3 decimali/], ['3,2 €', /massimo 3 decimali/],
  ];
  for (const [text, want] of table) {
    const draft = { '3': text, '7': '', '5': '' };
    if (want instanceof RegExp) { assert.throws(() => legacyPriceInput(s, draft), want, text); assert.throws(() => legacyPriceInput(s, draft), /^Error: Listino 3:/, text); continue; }
    assert.deepEqual(legacyPriceInput(s, draft), { [legacyField('3')]: want, [legacyField('7')]: null, [legacyField('5')]: null }, text);
  }
});

test('interruttore spento: Prodotti → Modifica salva i tre prezzi e la finestra li rilegge uguali (come main)', () => {
  let s = act(initialState(), { type: 'product.add', product: { code: 'G5A', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, ...legacyPriceInput(initialState(), { '3': '3', '7': '', '5': '3,2' }) } as never });
  const p = s.products[0];
  assert.deepEqual(legacyPriceDraft(p), { '3': '3', '7': '', '5': '3,2' });
  // [campi scritti nella finestra di modifica, campi riletti dopo il salvataggio]
  const table: [Record<'3' | '7' | '5', string>, Record<'3' | '7' | '5', string>][] = [
    [{ '3': '2,5', '7': '', '5': '3,3' }, { '3': '2,5', '7': '', '5': '3,3' }],
    [{ '3': '', '7': '1', '5': '' }, { '3': '', '7': '1', '5': '' }],
    [{ '3': '0', '7': '0,001', '5': '3,2' }, { '3': '0', '7': '0,001', '5': '3,2' }],
    [{ '3': '3', '7': '', '5': '3,2' }, { '3': '3', '7': '', '5': '3,2' }], // invariato
  ];
  for (const [typed, back] of table) {
    const next = act(s, { type: 'product.update', productId: p.id, product: { code: p.code, name: p.name, kind: p.kind, unit: p.unit, unitsPerBox: 1, minStock: 0, ...legacyPriceInput(s, typed) } as never });
    assert.deepEqual(legacyPriceDraft(next.products[0]), back, JSON.stringify(typed));
    assert.equal(next.products[0].priceLists, undefined);
  }
  // acceso: gli stessi campi sono rifiutati (la pagina usa «Importa listino») — non cambia
  s = turnOn(s);
  assert.throws(() => act(s, { type: 'product.update', productId: p.id, product: { code: p.code, name: p.name, kind: p.kind, unit: p.unit, unitsPerBox: 1, minStock: 0, ...legacyPriceInput(s, { '3': '9', '7': '', '5': '' }) } as never }), /ricarica la pagina/);
});

test('catalogo: la pagina legge l’interruttore per la scheda, le colonne e «Importa listino»', () => {
  const src = readFileSync(new URL('../components/catalog-panel.tsx', import.meta.url), 'utf8');
  assert.match(src, /catalogPriceMode\(state\)/);
  assert.match(src, /mode\.importList&&canEdit&&<button[\s\S]{0,200}Importa listino/);
  assert.match(src, /legacyPriceInput\(state,/);
  assert.match(src, /mode\.legacy\?/);
});
