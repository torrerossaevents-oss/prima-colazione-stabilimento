/** Catalogo delle etichette preparato sul PC del reparto: solo riferimenti; modelli non componibili = bloccati. Dati PROVA. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildCatalog } from '../catalogo-etichette.mjs';

const GOOD = '^XA^MMT^PW1181^LL945^LS0^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^SLS,5^SO2,0,0,1,0,0,0^FT1023,111^A0I,48,48^FD260414^FS^FT1180,54^A0I,48,48^FDIDENT.^FS^FT1056,54^A0I,48,48^FD63/1^FS^PQ1,0,1,Y^XZ';
const BAD = GOOD.replace('^FD260414^FS', '^FDABC^FS');
const files = { 'A.zpl': Buffer.from(GOOD), 'B.zpl': Buffer.from(BAD) };
const mappa = { prodotti: {
  C1: { nome: 'Cornetto PROVA', stato: 'ok', etichetta: 'PROVA CORNETTI\\CORNETTO.nlbl', zpl: 'A.zpl', scadenza: { mesi: 12 } },
  C2: { nome: 'Cornetto bis PROVA', stato: 'avviso', nota: 'peso da controllare', etichetta: 'PROVA CORNETTI\\CORNETTO.nlbl', zpl: 'A.zpl' },
  D1: { nome: 'Difettoso PROVA', stato: 'ok', etichetta: 'PROVA\\DIFETTO.nlbl', zpl: 'B.zpl' },
  M1: { nome: 'Mancante PROVA', stato: 'manca' },
} };
const elenco = { etichette: [{ file: 'PROVA CORNETTI\\CORNETTO.nlbl', zpl: 'A.zpl', sha256: 'c'.repeat(64), in100X80: true }] };

test('catalogo: un modello per file con tutti i suoi articoli, stato peggiore, impronte; difettoso = bloccato; mancante', () => {
  const { catalog, zplStats } = buildCatalog({ dir: '.', mappa, elenco, read: name => files[name] });
  const byName = Object.fromEntries(catalog.etichette.map(e => [e.name, e]));
  const a = byName['CORNETTO.nlbl'];
  assert.deepEqual([a.folder, a.codes, a.status, a.zplFile, a.zplSha256, a.nlblSha256, a.expiryMonths], ['PROVA CORNETTI', ['C1', 'C2'], 'avviso', 'A.zpl', createHash('sha256').update(files['A.zpl']).digest('hex'), 'c'.repeat(64), 12]);
  assert.ok(a.warnings.some(w => w.includes('peso da controllare')));
  assert.equal(byName['DIFETTO.nlbl'].status, 'bloccata');
  assert.match(byName['DIFETTO.nlbl'].warnings[0], /Non componibile/);
  assert.equal(byName['Nessuna etichetta'].status, 'manca');
  assert.deepEqual(byName['Nessuna etichetta'].codes, ['M1']);
  assert.equal(zplStats.ok, 1); assert.equal(zplStats.problems.length, 1);
  assert.ok(!JSON.stringify(catalog).includes('^XA'), 'nessun testo ZPL nel catalogo');
  assert.ok(catalog.etichette.every(e => /^[A-Za-z0-9_-]{1,40}$/.test(e.id)));
});

test('catalogo: un modello usato da più di 20 articoli diventa più voci, senza perdere codici', () => {
  const many = { prodotti: Object.fromEntries(Array.from({ length: 45 }, (_, i) => [`P${i}`, { nome: `Prova ${i}`, stato: 'ok', etichetta: 'PROVA\\COMUNE.nlbl', zpl: 'A.zpl' }])) };
  const { catalog } = buildCatalog({ dir: '.', mappa: many, elenco: { etichette: [] }, read: name => files[name] });
  assert.equal(catalog.etichette.length, 3);
  assert.deepEqual(catalog.etichette.map(e => e.codes.length), [20, 20, 5]);
  assert.equal(new Set(catalog.etichette.flatMap(e => e.codes)).size, 45);
  assert.equal(new Set(catalog.etichette.map(e => e.id)).size, 3);
});
