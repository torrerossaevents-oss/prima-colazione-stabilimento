/** Strumento che cambia solo il blocco printer di ponte.local.json. Dati PROVA, file temporanei. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlantConfig, readJsonFile, readTextFile } from '../core/config.mjs';
import { normalizeDir, setPrinterBlock } from '../imposta-etichettatrice.mjs';

function plantDir() {
  const dir = mkdtempSync(join(tmpdir(), 'ponte-imposta-test-'));
  const parsed = JSON.parse(readFileSync(fileURLToPath(new URL('../ponte.config.example.json', import.meta.url)), 'utf8'));
  const complete = { ...parsed, mapConfirmed: true, line: 'linea-1', server: { baseUrl: 'https://gestionale.example' },
    plc: { ...parsed.plc, host: '192.168.0.50', unitId: 1, pollIntervalMs: 1000,
      counter: { functionCode: 3, address: 0, wordOrder: 'BE', modulo: 2 ** 32, maxStepPerSecond: 5 },
      sensors: { functionCode: 3, address: 2 }, closeRequest: { functionCode: 3, address: 3 }, closeAck: { functionCode: 6, address: 4 } },
    close: { sensorsFreeStableMs: 2000 } };
  writeFileSync(join(dir, 'token.local.json'), JSON.stringify({ token: 'pcd_' + 'x'.repeat(43) }));
  return { dir, complete };
}

test('ponte.local.json salvato con il BOM (Blocco note, PowerShell 5.1): il ponte lo legge lo stesso', t => {
  const { dir, complete } = plantDir(); t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'ponte.local.json'), '\uFEFF' + JSON.stringify(complete), 'utf8');
  assert.equal(loadPlantConfig(join(dir, 'ponte.local.json')).config.line, 'linea-1');
});

test('imposta-etichettatrice: cambia solo il blocco printer, copia prima, controlla, scrive senza BOM', t => {
  const { dir, complete } = plantDir(); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'ponte.local.json');
  writeFileSync(file, '\uFEFF' + JSON.stringify(complete, null, 2), 'utf8');
  const models = join(dir, 'ZPL PROVA'); mkdirSync(models);
  const { block } = setPrinterBlock(file, { modo: 'anteprima', cartella: models + '/', coda: 'TERMICO PROVA' }, new Date(2026, 10, 28, 9, 30, 0));
  assert.deepEqual([block.mode, block.templatesDir, block.queue], ['anteprima', models.replace(/\\/g, '/'), 'TERMICO PROVA']); // barre dritte anche su Windows
  const raw = readFileSync(file, 'utf8');
  assert.ok(!raw.startsWith('\uFEFF'), 'scritto senza BOM');
  const after = JSON.parse(raw);
  const { printer, ...rest } = after; const { printer: _p, ...restBefore } = complete;
  assert.deepEqual(rest, restBefore, 'il resto del file non cambia');
  assert.ok(readdirSync(dir).includes('ponte.prima-20261128-093000.local.json'), 'copia del file di prima');
  assert.ok(!readdirSync(dir).includes('ponte.verifica.local.json'));
  assert.equal(loadPlantConfig(file).config.printer.mode, 'anteprima');
  const before = readFileSync(file, 'utf8');
  setPrinterBlock(file, { modo: 'spenta' }, new Date(2026, 10, 28, 9, 30, 0));
  assert.ok(readdirSync(dir).includes('ponte.prima-20261128-093000-2.local.json'), 'stesso secondo: la prima copia non si sovrascrive');
  assert.equal(loadPlantConfig(file).config.printer.mode, 'spenta');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).printer.templatesDir, models.replace(/\\/g, '/'), 'spenta conserva cartella e coda');
  assert.ok(before.length > 0);
});

test('imposta-etichettatrice: un valore non valido non tocca il file', t => {
  const { dir, complete } = plantDir(); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'ponte.local.json');
  writeFileSync(file, JSON.stringify(complete), 'utf8');
  const before = readFileSync(file, 'utf8');
  assert.throws(() => setPrinterBlock(file, { modo: 'automatica', cartella: 'C:/x', coda: 'TERMICO PROVA' }), /non esiste su questo PC/);
  assert.throws(() => setPrinterBlock(file, { modo: 'automatica', cartella: dir, coda: '-Azione' }), /printer\.queue/);
  assert.throws(() => setPrinterBlock(file, { modo: 'automatica', cartella: dir, coda: 'TERMICO "PROVA"' }), /virgolette/);
  assert.throws(() => setPrinterBlock(file, { modo: 'automatica', cartella: dir, coda: '-Azione' }), error => !/non parte/.test(error.message));
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.deepEqual(readdirSync(dir).sort(), ['ponte.local.json', 'token.local.json']);
});

test('imposta-etichettatrice: cartella con barre dritte e senza barra finale; virgolette rifiutate', () => {
  assert.equal(normalizeDir('C:\\Users\\PROVA\\ZPL\\'), 'C:/Users/PROVA/ZPL');
  assert.equal(normalizeDir(' C:/Users/PROVA/ZPL/ '), 'C:/Users/PROVA/ZPL');
  assert.throws(() => normalizeDir('"C:/Users/PROVA"'), /virgolette/);
});

test('ponte.local.json salvato in UTF-16 da PowerShell 5.1 (Out-File, «>»): il ponte e lo strumento lo leggono', t => {
  const { dir, complete } = plantDir(); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'ponte.local.json');
  writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(complete), 'utf16le')]));
  assert.equal(loadPlantConfig(file).config.line, 'linea-1');
  const be = Buffer.from(JSON.stringify(complete), 'utf16le'); be.swap16();
  writeFileSync(file, Buffer.concat([Buffer.from([0xfe, 0xff]), be]));
  assert.equal(loadPlantConfig(file).config.line, 'linea-1');
  setPrinterBlock(file, { modo: 'spenta' }, new Date(2026, 10, 29, 8, 0, 0));
  assert.equal(readFileSync(file)[0], '{'.charCodeAt(0), 'riscritto in UTF-8 senza BOM');
  assert.equal(loadPlantConfig(file).config.printer.mode, 'spenta');
});

test('1.4.4: file UTF-16 BE con un byte dispari in fondo e file vuoto: letti o rifiutati con un messaggio chiaro', t => {
  const { dir, complete } = plantDir(); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'ponte.local.json');
  const be = Buffer.from(JSON.stringify(complete), 'utf16le'); be.swap16();
  writeFileSync(file, Buffer.concat([Buffer.from([0xfe, 0xff]), be, Buffer.from([0x00])])); // troncato: un byte in più
  assert.equal(JSON.parse(readTextFile(file)).line, 'linea-1');
  assert.equal(loadPlantConfig(file).config.line, 'linea-1');
  writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(complete), 'utf16le'), Buffer.from([0x00])]));
  assert.equal(readJsonFile(file).line, 'linea-1');
  writeFileSync(file, '');
  assert.throws(() => readJsonFile(file), /File JSON non leggibile: .*ponte\.local\.json \(salvarlo in UTF-8 con Blocco note\)/);
  assert.throws(() => setPrinterBlock(file, { modo: 'spenta' }), /salvarlo in UTF-8 con Blocco note/);
  assert.throws(() => readJsonFile(join(dir, 'manca.json')), /File non trovato/);
});

test('1.4.5: IMPOSTA-ETICHETTATRICE.cmd con il modo vuoto (Invio, spazi, virgolette) non cambia niente; .cmd e .ps1 in ASCII con CRLF', () => {
  const bridgeDir = fileURLToPath(new URL('..', import.meta.url));
  const cmd = readFileSync(join(bridgeDir, 'IMPOSTA-ETICHETTATRICE.cmd'));
  const lines = cmd.toString('ascii').split('\r\n');
  const at = lines.indexOf(':modo_fatto');
  assert.ok(at > 0, 'etichetta :modo_fatto');
  assert.equal(lines[at + 2], 'if not defined modo (', 'subito dopo :modo_fatto (e il suo commento) il controllo del modo vuoto');
  assert.match(lines[at + 3], /^ {2}echo NON MODIFICATO: /);
  assert.equal(lines[at + 4], '  goto :end');
  // Soli spazi: prima di togliere gli spazi, il modo vuoto dopo le virgolette salta con goto (riga a sé).
  const spaces = lines.indexOf('set "modo=%modo: =%"');
  assert.ok(spaces > 0 && spaces < at && lines[spaces - 1] === 'if not defined modo goto :modo_fatto');
  const files = [...readdirSync(bridgeDir).filter(f => /\.(cmd|ps1)$/i.test(f)).map(f => join(bridgeDir, f)), join(bridgeDir, 'tests', 'stampa-raw-coda.tests.ps1')];
  assert.ok(files.length >= 15);
  for (const f of files) {
    const raw = readFileSync(f);
    assert.ok(raw.every(b => b < 128), `${f}: solo ASCII`);
    assert.equal(raw.toString('ascii').split('\n').length - 1, raw.toString('ascii').split('\r\n').length - 1, `${f}: solo CRLF`);
  }
});

test('1.4.6: IMPOSTA-ETICHETTATRICE.cmd con un modo scritto male non cambia niente e non chiede cartella e coda', () => {
  const bridgeDir = fileURLToPath(new URL('..', import.meta.url));
  const lines = readFileSync(join(bridgeDir, 'IMPOSTA-ETICHETTATRICE.cmd')).toString('ascii').split('\r\n');
  const ask = lines.indexOf('set /p "cartella=Cartella dei modelli .zpl (Invio = quella di prima): "');
  const check = lines.indexOf('if not "%modo%"=="anteprima" if not "%modo%"=="automatica" (');
  assert.ok(ask > 0 && check > 0 && check < ask, 'controllo del modo prima della domanda sulla cartella');
  assert.equal(lines[check - 2], 'if /I "%modo%"=="anteprima" set "modo=anteprima"');
  assert.equal(lines[check - 1], 'if /I "%modo%"=="automatica" set "modo=automatica"');
  assert.equal(lines[check + 1], '  echo NON MODIFICATO: modo non valido: indicare spenta, anteprima oppure automatica.');
  assert.equal(lines[check + 2], '  goto :end');
  assert.equal(lines[check + 3], ')');
  assert.doesNotMatch(lines[check + 1].slice(2), /[()]/, 'niente parentesi nell’echo dentro il blocco');
  // Dopo la spenta (che va a :end) e prima del controllo: nessuna domanda.
  const spenta = lines.indexOf('if /I "%modo%"=="spenta" (');
  assert.ok(spenta > 0 && spenta < check);
  assert.ok(!lines.slice(spenta, check).some(l => l.startsWith('set /p')));
  // Coda di soli spazi = Invio (dal ponte 1.4.5), ancora com'era.
  assert.ok(lines.includes('if "%coda: =%"=="" set "coda="'));
});

test('G4-3: imposta-etichettatrice conserva la chiave printer.lastLabelStop (anche con la stampa spenta e riaccesa)', t => {
  const { dir, complete } = plantDir(); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'ponte.local.json');
  const models = join(dir, 'ZPL PROVA'); mkdirSync(models);
  writeFileSync(file, JSON.stringify({ ...complete, printer: { mode: 'anteprima', templatesDir: models, queue: 'TERMICO PROVA', lastLabelStop: true } }), 'utf8');
  let n = 0; const stamp = () => new Date(2026, 11, 14, 9, 0, n++);
  for (const modo of ['automatica', 'spenta', 'anteprima', 'automatica']) {
    const { block } = setPrinterBlock(file, { modo }, stamp());
    assert.equal(block.lastLabelStop, true, `modo ${modo}`);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).printer.lastLabelStop, true);
  }
  assert.equal(loadPlantConfig(file).config.printer.lastLabelStop, true);
  // Senza la chiave nel file lo strumento non la aggiunge; un valore sbagliato resta com'è e il ponte lo legge come spenta.
  writeFileSync(file, JSON.stringify({ ...complete, printer: { mode: 'anteprima', templatesDir: models, queue: 'TERMICO PROVA' } }), 'utf8');
  setPrinterBlock(file, { modo: 'automatica' }, stamp());
  assert.equal('lastLabelStop' in JSON.parse(readFileSync(file, 'utf8')).printer, false);
  assert.equal(loadPlantConfig(file).config.printer.lastLabelStop, false);
  writeFileSync(file, JSON.stringify({ ...complete, printer: { mode: 'anteprima', templatesDir: models, queue: 'TERMICO PROVA', lastLabelStop: 'si' } }), 'utf8');
  setPrinterBlock(file, { modo: 'automatica' }, stamp());
  const p = loadPlantConfig(file).config.printer;
  assert.deepEqual([p.mode, p.lastLabelStop, JSON.parse(readFileSync(file, 'utf8')).printer.lastLabelStop], ['automatica', false, 'si']);
  assert.match(p.warning, /lastLabelStop/);
});
