/** Catalogo delle etichette preparato sul PC del reparto: solo riferimenti; modelli non componibili = bloccati. Dati PROVA. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildCatalog, scanTemplates } from '../catalogo-etichette.mjs';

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

test('catalogo: un nome di file .zpl che il gestionale rifiuta blocca solo la sua voce, non tutto il catalogo', async () => {
  const map = { prodotti: {
    C1: { nome: 'Cornetto PROVA', stato: 'ok', etichetta: 'PROVA\\CORNETTO.nlbl', zpl: 'A.zpl' },
    P9: { nome: 'Punto PROVA', stato: 'avviso', etichetta: 'PROVA\\PUNTO..nlbl', zpl: 'PUNTO..zpl' },
    Q1: { nome: 'Cappuccio PROVA', stato: 'ok', etichetta: 'PROVA^FS\\CAPP~1.nlbl', zpl: 'C.zpl' },
  } };
  const { catalog, zplStats } = buildCatalog({ dir: '.', mappa: map, elenco: { etichette: [] }, read: name => ({ ...files, 'PUNTO..zpl': Buffer.from(GOOD), 'C.zpl': Buffer.from(GOOD) })[name] });
  const bad = catalog.etichette.find(e => e.codes.includes('P9'));
  assert.equal(bad.status, 'bloccata');
  assert.equal(bad.zplFile, undefined); assert.equal(bad.zplSha256, undefined);
  assert.match(bad.warnings[0], /non accettato dal gestionale/);
  assert.equal(zplStats.rejectedNames, 1);
  const good = catalog.etichette.find(e => e.codes.includes('C1'));
  assert.equal(good.status, 'ok');
  const capp = catalog.etichette.find(e => e.codes.includes('Q1'));
  assert.deepEqual([capp.folder, capp.name, capp.status], ['PROVA-FS', 'CAPP-1.nlbl', 'ok']);
});

test('catalogo: impronte delle .nlbl in maiuscolo (Get-FileHash) scritte in minuscolo', () => {
  const upper = 'C'.repeat(64);
  const { catalog } = buildCatalog({ dir: '.', mappa, elenco: { etichette: [{ ...elenco.etichette[0], sha256: upper }] }, read: name => files[name] });
  const a = catalog.etichette.find(e => e.name === 'CORNETTO.nlbl');
  assert.equal(a.nlblSha256, upper.toLowerCase());
  assert.ok(catalog.etichette.every(e => (e.zplSha256 ?? 'a'.repeat(64)).match(/^[0-9a-f]{64}$/)));
});

test('catalogo: codici lunghi fino a 80 come nel gestionale; codice tolto = avviso e nota; nome .zpl con spazi ai lati rifiutato', () => {
  const long = 'ART-' + '9'.repeat(37);
  const map = { prodotti: {
    [long]: { stato: 'ok', etichetta: 'PROVA\\LUNGO.nlbl', zpl: 'A.zpl' },
    ['X'.repeat(81)]: { stato: 'ok', etichetta: 'PROVA\\TROPPO.nlbl', zpl: 'C.zpl' },
    S1: { stato: 'ok', etichetta: 'PROVA\\SPAZIO.nlbl', zpl: ' SPAZIO.zpl' },
  } };
  const { catalog, zplStats } = buildCatalog({ dir: '.', mappa: map, elenco: { etichette: [] }, read: () => Buffer.from(GOOD) });
  assert.deepEqual(catalog.etichette.find(e => e.name === 'LUNGO.nlbl').codes, [long]);
  const tooLong = catalog.etichette.find(e => e.name === 'TROPPO.nlbl');
  assert.deepEqual([tooLong.codes, tooLong.status], [[], 'avviso']);
  assert.ok(zplStats.notes.some(n => /Codice articolo non valido/.test(n)));
  const spaced = catalog.etichette.find(e => e.name === 'SPAZIO.nlbl');
  assert.deepEqual([spaced.status, spaced.zplFile], ['bloccata', undefined]);
});

test('catalogo: modello con impostazioni della stampante diverse (blocco 1, nastro) diventa bloccato', () => {
  const settingsA = '\uFEFF^XA~TA000^MTD^PR3,3~SD21^JUS^CI27^XZ\r\n';
  const settingsB = '\uFEFF^XA~TA000^MTT^PR6,6~SD15^JUS^CI27^XZ\r\n';
  const map = { prodotti: { A1: { stato: 'ok', etichetta: 'PROVA\\A1.nlbl', zpl: 'A1.zpl' }, A2: { stato: 'ok', etichetta: 'PROVA\\A2.nlbl', zpl: 'A2.zpl' }, B1: { stato: 'ok', etichetta: 'PROVA\\B1.nlbl', zpl: 'B1.zpl' } } };
  const read = name => Buffer.from((name === 'B1.zpl' ? settingsB : settingsA) + GOOD);
  const { catalog, zplStats } = buildCatalog({ dir: '.', mappa: map, elenco: { etichette: [] }, read });
  const by = Object.fromEntries(catalog.etichette.map(e => [e.codes[0], e]));
  assert.deepEqual([by.A1.status, by.A2.status, by.B1.status], ['ok', 'ok', 'bloccata']);
  assert.match(by.B1.warnings[0], /trasferimento termico/);
  assert.equal(zplStats.settings, '^MTD ^PR3,3 ~SD21');
});

test('catalogo: durata dall’orologio del modello (^SO2,mesi,giorni,anni), confrontata con la mappa', () => {
  const fifteen = GOOD.replace('^SO2,0,0,1,0,0,0', '^SO2,3,0,1,0,0,0');
  const map = { prodotti: { V1: { stato: 'ok', etichetta: 'PROVA\\V1.nlbl', zpl: 'V1.zpl', scadenza: { mesi: 12 } }, N1: { stato: 'ok', etichetta: 'PROVA\\N1.nlbl', zpl: 'N1.zpl', scadenza: { mesi: 12 } } } };
  const { catalog } = buildCatalog({ dir: '.', mappa: map, elenco: { etichette: [] }, read: name => Buffer.from(name === 'V1.zpl' ? fifteen : GOOD) });
  const by = Object.fromEntries(catalog.etichette.map(e => [e.codes[0], e]));
  assert.equal(by.V1.expiryMonths, 15);
  assert.ok(by.V1.warnings.some(w => /15 mesi, nella mappa 12.*si stampa la durata della scheda/.test(w)));
  assert.equal(by.N1.expiryMonths, 12);
  assert.equal(by.N1.warnings, undefined);
});

test('1.4.4: durata del modello non leggibile (^SO senza valori, con giorni, fuori da 1-60): voce bloccata, nessun mese della mappa', () => {
  const variants = { S1: GOOD.replace('^SO2,0,0,1,0,0,0', '^SO2'), S2: GOOD.replace('^SO2,0,0,1,0,0,0', '^SO2,0,10,1,0,0,0'), S3: GOOD.replace('^SO2,0,0,1,0,0,0', '^SO2,0,0,6,0,0,0'), S4: GOOD.replace('^SO2,0,0,1,0,0,0', '^SO2,,,,'), OK: GOOD };
  const map = { prodotti: Object.fromEntries(Object.keys(variants).map(k => [k, { stato: 'ok', etichetta: `PROVA\\${k}.nlbl`, zpl: `${k}.zpl`, scadenza: { mesi: 12 } }])) };
  const { catalog } = buildCatalog({ dir: '.', mappa: map, elenco: { etichette: [] }, read: name => Buffer.from(variants[name.replace('.zpl', '')]) });
  const by = Object.fromEntries(catalog.etichette.map(e => [e.codes[0], e]));
  for (const k of ['S1', 'S2', 'S3', 'S4']) {
    assert.equal(by[k].status, 'bloccata', `${k}: non «ok»`);
    assert.equal(by[k].expiryMonths, undefined, `${k}: nessun mese della mappa nel catalogo`);
    assert.match(by[k].warnings[0], /Durata del modello non leggibile \(\^SO\)/);
  }
  assert.match(by.S2.warnings[0], /10 giorni/);
  assert.deepEqual([by.OK.status, by.OK.expiryMonths], ['ok', 12]);
});

test('1.4.4: modelli NON abbinati con impostazioni diverse: contati da una funzione; un modello abbinato non conta', () => {
  const td = '﻿^XA~TA000^MTD^PR3,3~SD21^JUS^CI27^XZ\r\n';
  const tt = '﻿^XA~TA000^MTT^PR3,3~SD21^JUS^CI27^XZ\r\n';
  const texts = { 'A.zpl': td + GOOD, 'NASTRO.zpl': tt + GOOD, 'NASTRO-ABBINATO.zpl': tt + GOOD, 'B.zpl': td + GOOD };
  const read = name => Buffer.from(texts[name]);
  const r = scanTemplates({ files: Object.keys(texts), mapped: ['A.zpl', 'NASTRO-ABBINATO.zpl'], standard: '^MTD ^PR3,3 ~SD21', read });
  assert.deepEqual(r, { all: 4, okAll: 4, otherSettings: 1 });
  assert.equal(scanTemplates({ files: ['NASTRO.zpl'], mapped: [], standard: '', read }).otherSettings, 1, 'con il nastro conta anche senza modelli abbinati');
});
