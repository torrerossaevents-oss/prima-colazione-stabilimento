/** Ricerca scrivendo di articoli e lotti (richiesta di Teo del 15/12/2026): ordine dei risultati, tetto, pistola. Solo dati PROVA. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { foldSearchText, isEmptySearch, itemHitText, ITEM_SEARCH_LIMIT, searchItems, type ItemHit } from '../lib/item-search.ts';

const P = (id: string, code: string, name: string, ean?: string) => ({ id, code, name, ...(ean ? { ean } : {}) });
const products = [
  P('p1', '00123', 'Cornetto PROVA albicocca', '8001234500011'),
  P('p2', '00124', 'Treccia PROVA crema'),
  P('p3', '01230', 'Brioche PROVA vuota', '8001234500028'),
  P('p4', '00999', 'Pàn di Spagna PROVA'),
  P('p5', '00125', 'Cornetto PROVA crema'),
];
const L = (id: string, productId: string, code: string, expiry = '2027-12-04') => ({ id, productId, code, expiry });
const lots = [L('l1', 'p1', '261204'), L('l1b', 'p1', '261204'), L('l2', 'p2', '261204'), L('l3', 'p1', '261205'), L('l4', 'p3', '251130', '2026-11-30')];
const keys = (h: ItemHit[]) => h.map(x => x.kind === 'lotAll' ? `LL:${x.lotCode}` : x.kind === 'lot' ? `L:${x.lot.code}:${x.product.code}` : x.product.code);

test('maiuscole, accenti e spazi non contano', () => {
  assert.equal(foldSearchText('  Pàn  di SPAGNA '), 'pan di spagna');
  assert.deepEqual(keys(searchItems({ products, lots }, 'pan spagna').hits), ['00999']);
  assert.deepEqual(keys(searchItems({ products, lots }, 'PAN').hits), ['00999']);
});

test('più parole in qualsiasi ordine, tutte presenti', () => {
  assert.deepEqual(keys(searchItems({ products, lots }, 'crema cornetto').hits), ['00125']);
  assert.deepEqual(keys(searchItems({ products, lots }, 'cornetto').hits), ['00123', '00125']);
  assert.deepEqual(keys(searchItems({ products, lots }, 'cornetto fragola').hits), []);
});

test('codice esatto prima, poi inizio del codice, poi descrizione', () => {
  // «0123»: nessun codice esatto; 01230 inizia con 0123; 00123 lo contiene solo dentro il codice (descrizione/codice).
  assert.deepEqual(keys(searchItems({ products, lots }, '0123').hits), ['01230', '00123']);
  // «00123» esatto prima di tutto; 01230 dopo perché «00123» è dentro il suo EAN.
  assert.deepEqual(keys(searchItems({ products, lots }, '00123').hits), ['00123', '01230']);
  // «0012»: tre codici che iniziano così, in ordine di codice; 01230 in fondo (EAN).
  assert.deepEqual(keys(searchItems({ products, lots }, '0012').hits), ['00123', '00124', '00125', '01230']);
});

test('EAN esatto: un solo risultato, come una pistola', () => {
  assert.deepEqual(keys(searchItems({ products, lots }, '8001234500028').hits), ['01230']);
  assert.deepEqual(keys(searchItems({ products, lots }, ' 8001234500011 ').hits), ['00123']);
});

test('codice del lotto: anche «L 261204», un risultato per articolo, articolo e scadenza nel testo', () => {
  const r = searchItems({ products, lots }, 'L 261204');
  // In testa la voce del lotto in tutti gli articoli (revisione del reparto del 17/12, tests/item-search-correzioni.test.ts).
  assert.deepEqual(keys(r.hits), ['LL:261204', 'L:261204:00123', 'L:261204:00124']);
  assert.equal(itemHitText(r.hits[1]), 'L 261204 · 00123 · Cornetto PROVA albicocca · TMC 04/12/2027');
  assert.deepEqual(keys(searchItems({ products, lots }, '251130').hits), ['LL:251130', 'L:251130:01230']);
  // Inizio del codice del lotto: dopo i lotti esatti, prima delle descrizioni.
  assert.deepEqual(keys(searchItems({ products, lots }, '2612').hits), ['L:261204:00123', 'L:261204:00124', 'L:261205:00123']);
  // Senza lotti (campo solo articoli) nessun lotto.
  assert.deepEqual(keys(searchItems({ products }, '261204').hits), []);
});

test('campo vuoto: tutti gli articoli in ordine di codice, nessun lotto', () => {
  const r = searchItems({ products, lots }, '   ');
  assert.deepEqual(keys(r.hits), ['00123', '00124', '00125', '00999', '01230']);
  assert.equal(r.more, 0);
});

test('tetto di risultati con il numero di quelli in più; il campo vuoto li mostra tutti', () => {
  const many = Array.from({ length: 120 }, (_, i) => P('m' + i, 'M' + String(i).padStart(3, '0'), 'Biscotto PROVA ' + i));
  const r = searchItems({ products: many }, 'biscotto');
  assert.equal(r.hits.length, ITEM_SEARCH_LIMIT);
  assert.equal(r.more, 120 - ITEM_SEARCH_LIMIT);
  assert.equal(searchItems({ products: many }, '').hits.length, 120);
  assert.equal(searchItems({ products: many }, 'biscotto', { limit: 5 }).more, 115);
});

test('prova a caso con seme fisso: ogni risultato contiene la ricerca e l’ordine dei gradi non scende mai', () => {
  let seed = 20261215;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const words = ['cornetto', 'treccia', 'crème', 'PROVA', 'albicocca', 'Spagna', 'vuota', 'miele'];
  const many = Array.from({ length: 60 }, (_, i) => P('r' + i, String(Math.floor(rnd() * 3000)).padStart(5, '0'), `${words[i % 8]} ${words[(i * 3) % 8]} PROVA`, rnd() < 0.5 ? '80' + String(Math.floor(rnd() * 1e11)).padStart(11, '0') : undefined));
  const manyLots = Array.from({ length: 80 }, (_, i) => L('rl' + i, 'r' + (i % 60), '26' + String(Math.floor(rnd() * 10000)).padStart(4, '0')));
  for (let k = 0; k < 400; k++) {
    const src = many[Math.floor(rnd() * many.length)];
    const pick = rnd();
    const q = pick < 0.25 ? src.code.slice(0, 1 + Math.floor(rnd() * 5)) : pick < 0.5 ? src.name.split(' ').reverse().slice(0, 2).join(' ').toUpperCase() : pick < 0.75 ? manyLots[Math.floor(rnd() * 80)].code.slice(0, 2 + Math.floor(rnd() * 5)) : (src.ean ?? src.code);
    const r = searchItems({ products: many, lots: manyLots }, q, { limit: 1000 });
    const f = foldSearchText(q).split(' ');
    let last = -1;
    for (const h of r.hits) {
      assert.ok(h.rank >= last, `grado in discesa per «${q}»`); last = h.rank;
      const hay = foldSearchText(h.kind === 'lotAll' ? h.lotCode : h.kind === 'lot' ? h.lot.code : `${h.product.code} ${h.product.name} ${h.product.ean ?? ''}`);
      if (h.kind !== 'product') assert.ok(hay.startsWith(f.join('')), `lotto ${hay} non inizia con «${q}»`);
      else assert.ok(f.every(w => hay.includes(w)), `articolo ${h.product.code} non contiene «${q}»`);
    }
    // L'articolo da cui nasce la ricerca c'è sempre (quando la ricerca è sul suo codice, descrizione o EAN).
    if (pick < 0.5 || pick >= 0.75) assert.ok(r.hits.some(h => h.kind === 'product' && h.product.id === src.id), `manca ${src.code} per «${q}»`);
  }
});

test('punteggiatura: il testo di una voce scelta e poi accorciato trova ancora la voce («·» non conta)', () => {
  const k = [P('k1', 'K8171', 'Ciambella PROVA glassata', '8181700000025'), P('k2', 'K8172', 'Ciambella PROVA vuota')];
  // Collaudo del 15/12: scelgo K8171 e cancello 3 lettere in fondo.
  assert.deepEqual(keys(searchItems({ products: k }, 'K8171 · Ciambella PROVA glass').hits), ['K8171']);
  assert.deepEqual(keys(searchItems({ products: k }, 'ciambella, prova; glassata!').hits), ['K8171']);
  // Solo punteggiatura = campo vuoto.
  assert.equal(searchItems({ products: k }, ' · ').hits.length, 2);
});

test('codici con trattini, punti e barre: «a12» trova «A-12», anche esatto', () => {
  const k = [P('a1', 'A-12', 'Torta PROVA'), P('a2', 'A.120', 'Torta PROVA grande'), P('a3', 'B/7', 'Plumcake PROVA')];
  assert.deepEqual(keys(searchItems({ products: k }, 'a12').hits), ['A-12', 'A.120']);
  assert.equal(searchItems({ products: k }, 'a12').hits[0].rank, 0);
  assert.deepEqual(keys(searchItems({ products: k }, 'A-12').hits), ['A-12', 'A.120']);
  assert.deepEqual(keys(searchItems({ products: k }, 'b7').hits), ['B/7']);
  assert.deepEqual(keys(searchItems({ products: k }, 'b 7').hits), ['B/7']);
});

test('solo segni («%%%»): nessun articolo, non tutto l’elenco; spazi e «·» restano campo vuoto (collaudo P0 del 15/12)', () => {
  assert.deepEqual(searchItems({ products, lots }, '%%%').hits, []);
  assert.deepEqual(searchItems({ products, lots }, ' - / ').hits, []);
  assert.equal(searchItems({ products, lots }, ' · ').hits.length, products.length);
  assert.equal(searchItems({ products, lots }, '').hits.length, products.length);
});

test('campo con solo «·» = campo vuoto, come gli spazi (collaudo del 15/12/2026): tabella entrata → uscita', () => {
  // Il combo mostra la voce del campo vuoto («Tutti gli articoli») quando isEmptySearch è vero (components/item-combo.tsx).
  const table: [string, boolean][] = [
    // Cambia: prima solo «» e gli spazi erano campo vuoto.
    ['·', true], [' · ', true], ['··', true], [' ·  · ', true], ['\t·', true],
    // Non cambiano.
    ['', true], ['   ', true],
    ['K8171 · Ciambella', false], ['· K8171', false], ['crema ·', false], ['a', false], ['%%%', false], ['-', false], ['.', false],
  ];
  for (const [raw, empty] of table) assert.equal(isEmptySearch(raw), empty, JSON.stringify(raw));
  // La ricerca con solo «·» dà tutti gli articoli, come il campo vuoto (come prima).
  const k = [P('k1', 'K8171', 'Ciambella PROVA glassata'), P('k2', 'K8172', 'Ciambella PROVA vuota')];
  assert.deepEqual(keys(searchItems({ products: k }, ' · ').hits), keys(searchItems({ products: k }, '').hits));
});

test('campo con solo «·»: prova a caso con seme 20261215, 400 testi', () => {
  let t = 20261215 >>> 0;
  const r = () => { t = (t + 0x6d2b79f5) >>> 0; let x = Math.imul(t ^ (t >>> 15), 1 | t); x ^= x + Math.imul(x ^ (x >>> 7), 61 | x); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const parts = [' ', '·', '\t', 'a', 'K', '1', '-', '.', 'è', '%'];
  let empty = 0;
  for (let i = 0; i < 400; i++) {
    let raw = ''; const len = Math.floor(r() * 6);
    // Metà dei testi solo con spazi e «·», metà con tutti i pezzi.
    const pool = r() < 0.5 ? parts.slice(0, 3) : parts;
    for (let j = 0; j < len; j++) raw += pool[Math.floor(r() * pool.length)];
    const want = raw.replace(/[\s·]/g, '') === '';
    assert.equal(isEmptySearch(raw), want, JSON.stringify(raw));
    if (want) empty++;
  }
  assert.ok(empty > 100 && empty < 300, `vuoti ${empty}`);
});
