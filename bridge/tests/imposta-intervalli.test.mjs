/** Strumento che cambia solo intervals.heartbeatMs e intervals.syncMs di ponte.local.json. Dati PROVA, file temporanei. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlantConfig } from '../core/config.mjs';
import { HEARTBEAT_FAST_MS, parseMs, run, serverHasFastHeartbeat, setIntervals } from '../imposta-intervalli.mjs';

const TOKEN = 'pcd_' + 'x'.repeat(43);
const SECRET = 'segreto-prova-' + 'y'.repeat(20);

function plant(t, { intervals, baseUrl = 'https://gestionale.example', access = false, mode = 'impianto' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ponte-intervalli-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const parsed = JSON.parse(readFileSync(fileURLToPath(new URL('../ponte.config.example.json', import.meta.url)), 'utf8'));
  const complete = { ...parsed, mode, mapConfirmed: true, line: 'linea-1', server: { ...parsed.server, baseUrl },
    plc: { ...parsed.plc, host: '192.168.0.50', unitId: 1, pollIntervalMs: 1000,
      counter: { functionCode: 3, address: 0, wordOrder: 'BE', modulo: 2 ** 32, maxStepPerSecond: 5 },
      sensors: { functionCode: 3, address: 2 }, closeRequest: { functionCode: 3, address: 3 }, closeAck: { functionCode: 6, address: 4 } },
    close: { sensorsFreeStableMs: 2000 } };
  if (intervals === null) delete complete.intervals; else if (intervals) complete.intervals = intervals;
  writeFileSync(join(dir, 'token.local.json'), JSON.stringify({ token: TOKEN, ...(access ? { accessClientId: 'id-prova.access', accessClientSecret: SECRET } : {}) }));
  const file = join(dir, 'ponte.local.json');
  writeFileSync(file, '\uFEFF' + JSON.stringify(complete, null, 2), 'utf8');
  return { dir, file, complete };
}

/** Finto gestionale: registra le richieste e risponde con il corpo indicato. */
function fakeServer(body, status = 200) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); };
  return { calls, fetchImpl };
}
const conA2 = { serverTime: '2026-12-17T08:00:00.000Z', line: 'linea-1', deviceId: 'dev-prova', heartbeatGapMs: { changed: 1000, same: 5000 }, activeSession: null };
const senzaA2 = { serverTime: '2026-12-17T08:00:00.000Z', line: 'linea-1', deviceId: 'dev-prova', activeSession: null };
const fermo = new Date(2026, 11, 17, 9, 30, 0);
const out = () => { const lines = []; return { lines, log: l => lines.push(String(l)), error: l => lines.push(String(l)) }; };

test('imposta-intervalli: cambia solo i due valori, copia prima, controlla, scrive senza BOM', t => {
  const { dir, file, complete } = plant(t, { intervals: { syncMs: 5000, heartbeatMs: 6000, retryMaxMs: 60000 } });
  const r = setIntervals(file, { heartbeatMs: 2000, syncMs: 10000 }, { serverOk: { ok: true }, stamp: fermo });
  assert.deepEqual(r.before, { syncMs: 5000, heartbeatMs: 6000 });
  assert.deepEqual(r.after, { syncMs: 10000, heartbeatMs: 2000 });
  const raw = readFileSync(file, 'utf8');
  assert.ok(!raw.startsWith('\uFEFF'), 'scritto senza BOM');
  const written = JSON.parse(raw);
  const { intervals, ...rest } = written; const { intervals: _i, ...restBefore } = complete;
  assert.deepEqual(rest, restBefore, 'il resto del file non cambia');
  assert.deepEqual(intervals, { syncMs: 10000, heartbeatMs: 2000, retryMaxMs: 60000 }, 'gli altri intervalli restano');
  assert.ok(readdirSync(dir).includes('ponte.prima-20261217-093000.local.json'), 'copia del file di prima');
  assert.ok(!readdirSync(dir).includes('ponte.verifica.local.json'));
  assert.equal(readFileSync(join(dir, 'ponte.prima-20261217-093000.local.json'), 'utf8').startsWith('\uFEFF'), true, 'la copia è il file di prima, identico');
  assert.equal(loadPlantConfig(file).config.intervals.heartbeatMs, 2000);
  // Solo uno dei due: l'altro resta; stesso secondo → seconda copia, la prima non si sovrascrive.
  setIntervals(file, { syncMs: 7000 }, { stamp: fermo });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).intervals, { syncMs: 7000, heartbeatMs: 2000, retryMaxMs: 60000 });
  assert.ok(readdirSync(dir).includes('ponte.prima-20261217-093000-2.local.json'));
});

test('imposta-intervalli: senza blocco intervals nel file lo crea con i soli valori indicati', t => {
  const { file } = plant(t, { intervals: null });
  const r = setIntervals(file, { heartbeatMs: 6000 }, { stamp: fermo });
  assert.equal(r.after.heartbeatMs, 6000);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).intervals, { heartbeatMs: 6000 });
});

test('imposta-intervalli: valori fuori dalle regole del ponte o non numerici non toccano il file', t => {
  const { dir, file } = plant(t, { intervals: { syncMs: 5000, heartbeatMs: 6000 } });
  const before = readFileSync(file);
  assert.throws(() => setIntervals(file, { syncMs: 500 }, { stamp: fermo }), /syncMs/);
  assert.throws(() => setIntervals(file, { heartbeatMs: 90000 }, { stamp: fermo }), /heartbeatMs/);
  assert.throws(() => setIntervals(file, { syncMs: 500 }, { stamp: fermo }), error => !/non parte/.test(error.message));
  assert.throws(() => setIntervals(file, {}, { stamp: fermo }), /indicare/);
  assert.throws(() => parseMs('2 000', 'heartbeatMs'), /solo un numero/);
  assert.throws(() => parseMs('-1', 'heartbeatMs'), /solo un numero/);
  assert.throws(() => parseMs('2e3', 'heartbeatMs'), /solo un numero/);
  assert.equal(parseMs(' 2000 ', 'heartbeatMs'), 2000);
  assert.deepEqual(readFileSync(file), before);
  assert.deepEqual(readdirSync(dir).sort(), ['ponte.local.json', 'token.local.json']);
});

test('imposta-intervalli: heartbeat sotto 5000 solo se il gestionale ha il salvataggio veloce (A2)', t => {
  const { dir, file } = plant(t, { intervals: { syncMs: 5000, heartbeatMs: 6000 } });
  const before = readFileSync(file);
  assert.equal(HEARTBEAT_FAST_MS, 5000);
  assert.throws(() => setIntervals(file, { heartbeatMs: 2000 }, { stamp: fermo }), /sotto 5000: il gestionale non è stato controllato/);
  assert.throws(() => setIntervals(file, { heartbeatMs: 4999 }, { serverOk: { ok: false, reason: 'prova' }, stamp: fermo }), /sotto 5000: prova/);
  assert.deepEqual(readFileSync(file), before);
  assert.deepEqual(readdirSync(dir).sort(), ['ponte.local.json', 'token.local.json']);
  // 5000 e oltre: nessun controllo del gestionale.
  assert.equal(setIntervals(file, { heartbeatMs: 5000 }, { stamp: fermo }).after.heartbeatMs, 5000);
});

test('imposta-intervalli: un file non in modalità impianto non si modifica', t => {
  const { file } = plant(t, { mode: 'simulazione' });
  const before = readFileSync(file);
  assert.throws(() => setIntervals(file, { syncMs: 7000 }, { stamp: fermo }), /modalità impianto/);
  assert.deepEqual(readFileSync(file), before);
});

test('imposta-intervalli: domanda al gestionale in sola lettura, con le credenziali del ponte', async t => {
  const { file } = plant(t, { baseUrl: 'https://gestionale.example/', access: true });
  const ok = fakeServer(conA2);
  assert.deepEqual(await serverHasFastHeartbeat(file, { fetchImpl: ok.fetchImpl }), { ok: true, reason: null });
  assert.equal(ok.calls.length, 1);
  assert.equal(ok.calls[0].url, 'https://gestionale.example/api/devices/production', 'barra finale tolta come nel ponte');
  assert.equal(ok.calls[0].init.method, 'GET');
  assert.equal(ok.calls[0].init.body, undefined);
  assert.equal(ok.calls[0].init.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(ok.calls[0].init.headers['cf-access-client-secret'], SECRET);

  const old = fakeServer(senzaA2);
  assert.match((await serverHasFastHeartbeat(file, { fetchImpl: old.fetchImpl })).reason, /non ha ancora il salvataggio veloce/);
  const slow = fakeServer({ ...conA2, heartbeatGapMs: { changed: 5000, same: 5000 } });
  assert.match((await serverHasFastHeartbeat(file, { fetchImpl: slow.fetchImpl })).reason, /solo dopo 5000 ms/);
  const denied = fakeServer({ error: 'x' }, 401);
  assert.match((await serverHasFastHeartbeat(file, { fetchImpl: denied.fetchImpl })).reason, /HTTP 401/);
  const down = await serverHasFastHeartbeat(file, { fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(down.ok, false);
  for (const r of [down, await serverHasFastHeartbeat(file, { fetchImpl: old.fetchImpl })]) {
    assert.ok(!/gestionale\.example|pcd_|segreto/.test(r.reason), 'mai indirizzo o credenziali nel motivo');
  }
});

test('imposta-intervalli (comando): mostra, scrive, rifiuta; stampa solo i due valori', async t => {
  const { dir, file } = plant(t, { intervals: { syncMs: 5000, heartbeatMs: 6000 }, access: true });
  let o = out();
  assert.equal(await run(file, [], { ...o, fetchImpl: () => assert.fail('nessuna rete solo per leggere') }), 0);
  assert.deepEqual(o.lines, ['Intervalli di adesso: heartbeatMs 6000, syncMs 5000.']);

  o = out();
  const old = fakeServer(senzaA2);
  assert.equal(await run(file, ['--heartbeat-ms', '2000'], { ...o, fetchImpl: old.fetchImpl, stamp: fermo }), 1);
  assert.match(o.lines.join('\n'), /^NON MODIFICATO: heartbeatMs 2000 è sotto 5000: il gestionale non ha ancora/);
  assert.deepEqual(readdirSync(dir).sort(), ['ponte.local.json', 'token.local.json']);

  o = out();
  const ok = fakeServer(conA2);
  assert.equal(await run(file, ['--heartbeat-ms', '2000', '--sync-ms', '10000'], { ...o, fetchImpl: ok.fetchImpl, stamp: fermo }), 0);
  assert.equal(o.lines[0], 'Prima: heartbeatMs 6000, syncMs 5000.');
  assert.equal(o.lines[1], 'Dopo (riletto dal file): heartbeatMs 2000, syncMs 10000.');
  assert.match(o.lines[2], /ponte\.prima-20261217-093000\.local\.json$/);
  assert.match(o.lines[3], /riavviare il ponte/);
  const text = o.lines.join('\n');
  assert.ok(!/gestionale\.example|192\.168|pcd_|segreto|id-prova/.test(text), 'mai indirizzi o credenziali');

  o = out();
  assert.equal(await run(file, ['--sync-ms', '10000', '--altro', '1'], { ...o, fetchImpl: ok.fetchImpl }), 1);
  assert.match(o.lines[0], /^NON MODIFICATO:/);
  o = out();
  assert.equal(await run(file, ['--sync-ms', 'dieci'], { ...o, fetchImpl: ok.fetchImpl }), 1);
  assert.match(o.lines[0], /^NON MODIFICATO: syncMs: scrivere solo un numero/);
  // Sopra 5000 non serve il gestionale.
  o = out();
  assert.equal(await run(file, ['--heartbeat-ms', '6000'], { ...o, fetchImpl: () => assert.fail('nessuna rete sopra 5000'), stamp: fermo }), 0);
});
