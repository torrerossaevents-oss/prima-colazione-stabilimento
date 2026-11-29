/**
 * Modelli ZPL delle etichette: lettura, controllo e composizione. Modello PROVA inventato con la stessa forma
 * dei file di ZebraDesigner descritti dal PC del reparto (BOM, <DLE>, blocco con ^JUS, blocco dell'etichetta).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTemplate, checkBlock, composeLabel, splitBlocks, tokenize, ZplError } from '../core/zpl.mjs';

const SETTINGS = '\x10CT~~CD,~CC^~CT~\r\n^XA~TA000~JSN^LT0^MNW^MTD^PON^PMN^LH0,0^JMA^PR3,3~SD21^JUS^LRN^CI27^PA0,1,1,0^XZ\r\n';
const LABEL = [
  '^XA', '^MMT', '^PW1181', '^LL945', '^LS0',
  '^FT1100,900^A0I,60,60^FH\\^CI28^FDCORNETTO PROVA^FS^CI27',
  '^FT1100,820^A0I,34,34^FH\\^CI28^FDConservare a -18\\C2\\B0C^FS^CI27',
  '^FT700,300^A0I,34,34^FH\\^CI28^FDPeso netto 4500 g C\\5Ee^FS^CI27',
  '^SLS,5^SO2,0,0,1,0,0,0',
  '^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27',
  '^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27',
  '^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27',
  '^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27',
  '^BY8,2,193^FT848,250^BEI,,Y,N^FH\\^FD8000000000017^FS',
  '^PQ1,0,1,Y^XZ',
].join('\r\n');
const FILE = '﻿' + SETTINGS + LABEL + '\r\n';

test('due blocchi: quello con ^JUS è riconosciuto e non entra mai nell’etichetta', () => {
  const blocks = splitBlocks(FILE);
  assert.equal(blocks.length, 2);
  const a = analyzeTemplate(FILE);
  assert.equal(a.ok, true, a.problems.join(' '));
  assert.equal(a.settingsBlocks, 1);
  assert.ok(!/\^JU|~SD|\^MTD|CT~~/.test(a.label));
  assert.deepEqual([a.lot.data, a.expiry.kind, a.ident.data, a.mm.join()], ['260414', 'orologio', '63/1', 'T']);
});

test('composizione: lotto, scadenza come testo, IDENT.; orologio della Zebra tolto; caratteri UTF-8 intatti', () => {
  const out = composeLabel(FILE, { lotText: '261128', expiryText: '28/11/2027', ident: '72' });
  assert.match(out, /\^FT1023,111\^A0I,48,48\^FH\\\^CI28\^FD261128\^FS/);
  assert.match(out, /\^FT1023,180\^A0I,48,48\^FH\\\^CI28\^FD28\/11\/2027\^FS/);
  assert.match(out, /\^FT1056,54\^A0I,48,48\^FH\\\^CI28\^FD72\^FS/);
  assert.ok(!/\^FC|\^SL|\^SO|\{d|260414|63\/1|\^JU/.test(out), 'niente orologio, niente esempi, niente ^JU');
  assert.ok(out.startsWith('^XA') && out.endsWith('^XZ'));
  assert.ok(out.includes('Conservare a -18\\C2\\B0C') && out.includes('C\\5Ee'), 'testi del modello invariati');
  assert.match(out, /\^PQ1,0,1,Y\^XZ$/, 'una sola etichetta, come oggi');
  assert.match(out, /\^MMT/, 'stessa modalità di oggi');
});

test('valori non validi: niente etichetta', () => {
  const ok = { lotText: '261128', expiryText: '28/11/2027', ident: '72' };
  for (const [k, v] of [['lotText', '26112'], ['lotText', '26112X'], ['expiryText', '2027-11-28'], ['ident', '^JUS'], ['ident', '~JR'], ['ident', 'A\\B'], ['ident', '123456789'], ['ident', ''], ['ident', 'a\nb']]) {
    assert.throws(() => composeLabel(FILE, { ...ok, [k]: v }), ZplError, `${k}=${JSON.stringify(v)}`);
  }
  assert.equal(composeLabel(FILE, { ...ok, ident: '66 PAST.' }).includes('^FD66 PAST.^FS'), true, 'valori come quelli di oggi: fino a 8 caratteri');
});

test('modelli pericolosi o strani: rifiutati', () => {
  const variant = (from, to) => FILE.replace(from, to);
  const reject = (text, why) => { const a = analyzeTemplate(text); assert.equal(a.ok, false, why); assert.throws(() => composeLabel(text, { lotText: '261128', expiryText: '28/11/2027', ident: '72' }), ZplError, why); };
  reject(variant('^PQ1,0,1,Y^XZ', '^JUS^PQ1,0,1,Y^XZ'), '^JUS nel blocco: diventa blocco di impostazioni, nessuna etichetta');
  reject(variant('^LS0', '^LS0~JR'), 'comando ~ nell’etichetta');
  reject(variant('^MMT', '^MMA'), 'modalità diversa da oggi');
  reject(variant('^LS0', '^LS0^DFR:X.ZPL^FS'), 'formato salvato nella stampante');
  reject(variant('^FD260414^FS', '^FDABC^FS'), 'nessun campo lotto');
  reject(variant('^FD63/1^FS', '^FD63/1^FS^FT900,54^A0I,48,48^FD99^FS'), 'due valori sulla riga dell’IDENT.');
  reject(variant('^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27', ''), 'nessuna scadenza');
  reject(variant('^LS0', '^LS0^XYZ'), 'comando sconosciuto');
});

test('scadenza fissa scritta nel modello: sostituita anche quella', () => {
  const fixed = FILE.replace('^SLS,5^SO2,0,0,1,0,0,0', '').replace('^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS', '^FH\\^CI28^FD26/03/27^FS');
  const out = composeLabel(fixed, { lotText: '261128', expiryText: '28/11/2027', ident: '72' });
  assert.ok(out.includes('^FD28/11/2027^FS') && !out.includes('26/03/27'));
});

test('lettura dei comandi: ^A con il font, dati di ^FD fino a ^FS', () => {
  const t = tokenize('^XA^FT1,2^A0I,48,48^FDa,b^FS^XZ');
  assert.deepEqual(t.map(x => [x.cmd, x.params]), [['XA', ''], ['FT', '1,2'], ['A', '0I,48,48'], ['FD', 'a,b'], ['FS', ''], ['XZ', '']]);
  assert.throws(() => checkBlock('^XA^FDx'), ZplError);
});

test('revisione del 28/11: comandi nascosti, quantità, orologio, indicatori e codifica rifiutati', () => {
  const ok = { lotText: '261128', expiryText: '28/11/2027', ident: '72' };
  const variant = (from, to) => FILE.replace(from, to);
  const cases = [
    ['^FDCORNETTO PROVA^FS', '^FDCORNETTO^MTD^PR14^FS', '^ nel testo di un campo'],
    ['^FDCORNETTO PROVA^FS', '^FDC~JR~PS^FS', '~ nel testo di un campo'],
    ['^FDCORNETTO PROVA^FS', '^FDx^fs^MTD^FT1,1^FDy^FS', '^fs minuscolo seguito da un comando'],
    ['^PQ1,0,1,Y', '^PQ50,0,1,Y', 'quantità 50'],
    ['^PQ1,0,1,Y', '^PQ1,0,1,Y^PQ1', 'due ^PQ'],
    ['^LS0', '^LS0^XZ^XA', '^XZ in mezzo'],
    ['^FT1023,111^A0I,48,48^FH\\', '^FT1023,111^A0I,48,48^FH/', 'indicatore di ^FH diverso'],
    ['^LS0', '^LS0^CI0,36,65', 'rimappatura con ^CI'],
    ['^LS0', '^LS0^PR14,14', 'velocità ^PR'],
    ['^FD{d/{m/{Y^FS', '^FD%d/%m/%Y^FS', 'orologio primario (data di oggi)'],
    ['^FD{d/{m/{Y^FS', '^FDScad. {d/{m/{Y^FS', 'testo accanto alla scadenza'],
    ['CORNETTO PROVA', 'CORNETTO � PROVA', 'byte non UTF-8'],
  ];
  for (const [from, to, why] of cases) assert.throws(() => composeLabel(variant(from, to), ok), ZplError, why);
  for (const ident of ['   ', ' 63', '63 ', null, 42]) assert.throws(() => composeLabel(FILE, { ...ok, ident }), ZplError, `IDENT. ${JSON.stringify(ident)}`);
});

test('caratteri UTF-8 diretti sotto ^CI28 e IDENT. nella stessa scritta: composti correttamente', () => {
  const raw = FILE.replace('Conservare a -18\\C2\\B0C', 'Conservare a -18°C · è conforme');
  const out = composeLabel(raw, { lotText: '261128', expiryText: '28/11/2027', ident: '72' });
  assert.ok(out.includes('Conservare a -18°C · è conforme'));
  const inline = FILE.replace('^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27\r\n^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27', '^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT. 63/1^FS^CI27');
  assert.ok(composeLabel(inline, { lotText: '261128', expiryText: '28/11/2027', ident: '66 PAST.' }).includes('^FDIDENT. 66 PAST.^FS'));
});

test('1.4.4: durata dall’orologio solo con quattro valori interi scritti (^SO2,mesi,giorni,anni)', () => {
  const withSo = so => analyzeTemplate(FILE.replace('^SO2,0,0,1,0,0,0', so)).clockOffset;
  assert.deepEqual(withSo('^SO2,3,0,1,0,0,0'), { months: 15, days: 0 });
  assert.deepEqual(withSo('^SO2,0,0,1'), { months: 12, days: 0 });
  assert.equal(withSo('^SO2'), null);
  assert.equal(withSo('^SO2,,,'), null, 'un valore vuoto non vale 0');
  assert.equal(withSo('^SO2,1.5,0,1'), null);
  assert.equal(withSo('^SO3,0,0,1'), null, 'solo l’orologio secondario');
});

test('^SO con ore, minuti o secondi diversi da 0: durata non leggibile (la data stampata cambierebbe)', async () => {
  const { analyzeTemplate } = await import('../core/zpl.mjs');
  const base = '^XA^MMT^PW1181^LL945^LS0^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^SLS,5^SO2,0,0,1,0,0,0^FT1023,111^A0I,48,48^FD260414^FS^FT1180,54^A0I,48,48^FDIDENT.^FS^FT1056,54^A0I,48,48^FD63/1^FS^PQ1,0,1,Y^XZ';
  assert.deepEqual(analyzeTemplate(base).clockOffset, { months: 12, days: 0 });
  assert.equal(analyzeTemplate(base.replace('^SO2,0,0,1,0,0,0', '^SO2,12,0,0,24,0,0')).clockOffset, null);
  assert.equal(analyzeTemplate(base.replace('^SO2,0,0,1,0,0,0', '^SO2,12,0,0,0,30,0')).clockOffset, null);
  assert.deepEqual(analyzeTemplate(base.replace('^SO2,0,0,1,0,0,0', '^SO2,3,0,1')).clockOffset, { months: 15, days: 0 });
});
