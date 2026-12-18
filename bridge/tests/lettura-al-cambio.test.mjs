/**
 * Lettura al cambio (C2, decisione di Teo del 17/12/2026): con la stateKey della risposta al heartbeat il ponte rilegge la
 * lavorazione attiva solo quando l'archivio del gestionale cambia, e comunque almeno ogni 60 s; senza stateKey (gestionale
 * prima di A3), con stateKey null o dopo una lettura non riuscita rilegge ogni syncMs come prima.
 * Orologio virtuale e gestionale finto (core/sim-harness.mjs); nessun dato reale.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSimulation } from '../core/sim-harness.mjs';

const SYNC_MS = 10_000;
const HEARTBEAT_MS = 2_000;

/** fetch con guasti a comando: letture (GET) con HTTP 500, heartbeat con rete assente. */
function faultyFetch() {
  const control = { failGets: false, failHeartbeats: false, holdGets: false, held: [] };
  const fetchImpl = async (url, init) => {
    if (init.method === 'GET' && control.failGets) return new Response(JSON.stringify({ error: 'internal' }), { status: 500 });
    if (init.method === 'GET' && control.holdGets) {
      // Il gestionale legge subito l'archivio, la risposta arriva dopo: un cambio può cadere in mezzo.
      const response = await globalThis.fetch(url, init);
      const text = await response.text();
      await new Promise(resolve => control.held.push(resolve));
      return new Response(text, { status: response.status, headers: { 'content-type': 'application/json' } });
    }
    if (control.failHeartbeats && init.body && JSON.parse(init.body).type === 'heartbeat') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    return globalThis.fetch(url, init);
  };
  return { control, fetchImpl };
}

async function setup(t, { heartbeatGate = 'nuovo', syncMs = SYNC_MS, heartbeatMs = HEARTBEAT_MS } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ponte-lettura-cambio-test-'));
  const faults = faultyFetch();
  const sim = await createSimulation({ dataDir, heartbeatGate, fetchImpl: faults.fetchImpl,
    patch: c => ({ ...c, intervals: { ...c.intervals, syncMs, heartbeatMs } }) });
  sim.start();
  t.after(async () => { await sim.close(); rmSync(dataDir, { recursive: true, force: true }); });
  return { sim, control: faults.control, gets: () => sim.gestionale.gets };
}

/** Cicli da stepMs per durationMs virtuali. */
const run = (sim, durationMs, stepMs = 250) => sim.cycle(Math.round(durationMs / stepMs), stepMs);
const gaps = list => list.slice(1).map((at, i) => at - list[i]);

test('stateKey stabile: nessuna lettura tranne quella dei 60 s; all’avvio una lettura subito', async t => {
  const { sim, gets } = await setup(t);
  await sim.cycle();
  assert.equal(gets().length, 1, 'lettura subito all’avvio');
  await run(sim, 5_000);
  assert.ok(typeof sim.service.stateKey === 'string', 'stateKey ricevuta con il heartbeat');
  // All'avvio la prima lettura parte prima della prima stateKey: una seconda la allinea, poi niente.
  assert.equal(gets().length, 2, 'una lettura per allinearsi alla prima stateKey');
  const last = gets().at(-1);
  await run(sim, 140_000, 500);
  const later = gets().filter(at => at > last);
  assert.equal(later.length, 2, `solo le letture dei 60 s in 140 s (${later.map(at => at - last).join(', ')})`);
  for (const gap of gaps([last, ...later])) assert.ok(gap >= 60_000 && gap <= 60_500, `lettura dopo ${gap} ms`);
});

test('lavorazione nuova sul gestionale: vista dopo il heartbeat successivo, non dopo syncMs; un altro salvataggio = una lettura', async t => {
  const { sim, gets } = await setup(t);
  await run(sim, 6_000);
  const before = gets().length;
  const openedAt = sim.clock.t;
  sim.gestionale.openSession({ id: 'NUOVA', productCode: 'SIM-NUOVA', lotCode: 'LOTTO-NUOVA', startedAt: new Date(openedAt).toISOString() });
  let seenAt = null;
  for (let i = 0; i < 40 && seenAt === null; i++) {
    await sim.cycle(1, 250);
    if (sim.service.store.openSession()?.id === 'NUOVA') seenAt = sim.clock.t;
  }
  assert.ok(seenAt !== null, 'lavorazione seguita');
  assert.ok(seenAt - openedAt <= HEARTBEAT_MS + 500, `seguita dopo ${seenAt - openedAt} ms (heartbeatMs ${HEARTBEAT_MS} + due cicli), non dopo syncMs ${SYNC_MS}`);
  assert.equal(gets().length, before + 1, 'una sola lettura');
  // Un salvataggio che non riguarda il ponte (un ordine): una lettura, la lavorazione resta seguita.
  await run(sim, 5_000);
  const quiet = gets().length;
  sim.gestionale.touchState();
  await run(sim, 3_000);
  assert.equal(gets().length, quiet + 1, 'una lettura al cambio della stateKey');
  assert.equal(sim.service.store.openSession()?.id, 'NUOVA');
});

test('cambio arrivato durante una lettura: subito una seconda lettura, la lavorazione nuova è seguita', async t => {
  const { sim, control, gets } = await setup(t);
  await run(sim, 6_000);
  // Cicli senza aspettare la lettura trattenuta; heartbeat e coda sì.
  const cycles = async n => { for (let i = 0; i < n; i++) { sim.advance(250); await sim.service.cycle(); await sim.service.inFlight.heartbeat; await sim.service.inFlight.flush; } };
  control.holdGets = true;
  sim.gestionale.touchState();
  for (let i = 0; i < 20 && control.held.length === 0; i++) await cycles(1);
  assert.equal(control.held.length, 1, 'lettura partita e trattenuta');
  const before = gets().length;
  sim.gestionale.openSession({ id: 'NUOVA', productCode: 'SIM-NUOVA', lotCode: 'LOTTO-NUOVA', startedAt: new Date(sim.clock.t).toISOString() });
  await cycles(12); // almeno un heartbeat con la stateKey nuova
  assert.equal(sim.service.stateKey, `s${sim.gestionale.stateSeq}`, 'stateKey nuova arrivata durante la lettura');
  control.holdGets = false;
  for (const resolve of control.held.splice(0)) resolve();
  await sim.service.settle();
  assert.equal(sim.service.store.openSession(), null, 'la lettura trattenuta ha visto l’archivio di prima');
  await run(sim, 500);
  assert.equal(gets().length, before + 1, 'seconda lettura subito, non dopo 60 s');
  assert.equal(sim.service.store.openSession()?.id, 'NUOVA');
});

test('gestionale prima di A3 (nessuna stateKey): lettura ogni syncMs come prima', async t => {
  for (const heartbeatGate of [null, 'vecchio']) {
    const { sim, gets } = await setup(t, { heartbeatGate });
    await run(sim, 61_000);
    assert.equal(sim.service.stateKey, null);
    assert.equal(gets().length, 7, `gate ${heartbeatGate}: letture a 0, 10, … 60 s`);
    for (const gap of gaps(gets())) assert.ok(gap >= SYNC_MS && gap <= SYNC_MS + 250, `gate ${heartbeatGate}: lettura dopo ${gap} ms`);
    await sim.close();
  }
});

test('stateKey null (archivio non leggibile): lettura ogni syncMs; una stateKey poi null torna a syncMs', async t => {
  const { sim, gets } = await setup(t);
  sim.gestionale.stateKeyUnreadable = true;
  await run(sim, 61_000);
  assert.equal(sim.service.stateKey, null);
  assert.equal(gets().length, 7, 'letture a 0, 10, … 60 s');
  for (const gap of gaps(gets())) assert.ok(gap >= SYNC_MS && gap <= SYNC_MS + 250, `lettura dopo ${gap} ms`);
  // stateKey leggibile: le letture si fermano.
  sim.gestionale.stateKeyUnreadable = false;
  await run(sim, 15_000);
  const settled = gets().length;
  await run(sim, 40_000);
  assert.equal(gets().length, settled, 'nessuna lettura con la stateKey stabile');
  // Di nuovo null: entro un heartbeat le letture riprendono ogni syncMs.
  sim.gestionale.stateKeyUnreadable = true;
  const from = sim.clock.t;
  await run(sim, 30_000);
  const after = gets().filter(at => at > from);
  assert.ok(after.length >= 2, `letture riprese ogni syncMs (${after.length})`);
  for (const gap of gaps(after)) assert.ok(gap >= SYNC_MS && gap <= SYNC_MS + 250, `lettura dopo ${gap} ms`);
});

test('lettura non riuscita: ritentata dopo syncMs, non a ogni ciclo, anche con la stateKey cambiata', async t => {
  const { sim, control, gets } = await setup(t);
  await run(sim, 6_000);
  const before = gets().length;
  control.failGets = true;
  sim.gestionale.touchState();
  await run(sim, 3_000);
  // Il fetch con guasto risponde 500 senza arrivare al gestionale finto: si contano i tentativi dal servizio.
  assert.equal(gets().length, before, 'il gestionale finto non vede le letture fallite');
  assert.equal(sim.service.syncFailed, true, 'lettura non riuscita');
  const failedAt = sim.service.lastSyncAt;
  await run(sim, failedAt + SYNC_MS - 500 - sim.clock.t);
  assert.equal(sim.service.lastSyncAt, failedAt, 'nessun nuovo tentativo prima di syncMs');
  control.failGets = false;
  await run(sim, 1_000);
  assert.ok(sim.service.lastSyncAt >= failedAt + SYNC_MS && sim.service.lastSyncAt <= failedAt + SYNC_MS + 250, 'nuovo tentativo dopo syncMs');
  assert.equal(gets().length, before + 1, 'ritentata dopo syncMs e riuscita');
  assert.equal(sim.service.syncFailed, false);
  await run(sim, 30_000);
  assert.equal(gets().length, before + 1, 'poi di nuovo solo al cambio');
});

test('heartbeat non riuscito: stateKey ignota, lettura ogni syncMs finché il heartbeat non torna', async t => {
  const { sim, control, gets } = await setup(t);
  await run(sim, 6_000);
  control.failHeartbeats = true;
  await run(sim, 3_000);
  assert.equal(sim.service.stateKey, null, 'stateKey ignota dopo un heartbeat non riuscito');
  const from = sim.clock.t;
  await run(sim, 30_000);
  const during = gets().filter(at => at > from);
  assert.ok(during.length >= 2, `letture ogni syncMs (${during.length})`);
  for (const gap of gaps(during)) assert.ok(gap >= SYNC_MS && gap <= SYNC_MS + 250, `lettura dopo ${gap} ms`);
  control.failHeartbeats = false;
  await run(sim, 15_000);
  const settled = gets().length;
  await run(sim, 40_000);
  assert.equal(gets().length, settled, 'heartbeat di nuovo riusciti: solo al cambio');
});

test('heartbeat più radi di syncMs: la stateKey invecchia e si rilegge ogni syncMs, mai più tardi di prima', async t => {
  const { sim, gets } = await setup(t, { heartbeatMs: 30_000 });
  await run(sim, 6_000);
  const openedAt = sim.clock.t;
  sim.gestionale.openSession({ id: 'NUOVA', productCode: 'SIM-NUOVA', lotCode: 'LOTTO-NUOVA', startedAt: new Date(openedAt).toISOString() });
  let seenAt = null;
  for (let i = 0; i < 80 && seenAt === null; i++) {
    await sim.cycle(1, 250);
    if (sim.service.store.openSession()?.id === 'NUOVA') seenAt = sim.clock.t;
  }
  assert.ok(seenAt !== null && seenAt - openedAt <= SYNC_MS + 250, `seguita dopo ${seenAt - openedAt} ms, entro syncMs`);
  assert.ok(gets().length >= 2);
});

test('invio di etichetta non riuscito prima della stampa: si rilegge ogni syncMs finché non è fatto (nessun limite di tentativi), poi di nuovo solo al cambio', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ponte-lettura-cambio-etichetta-'));
  const templatesDir = mkdtempSync(join(tmpdir(), 'ponte-modelli-vuoti-')); // modello ancora assente: errore certo prima dell'invio
  const sends = [];
  const labelSender = async ({ action }) => { if (action === 'Invia') sends.push(action); return { ok: true, message: action === 'Stato' ? 'PRONTA' : 'INVIATA 900 byte, uscita dalla coda in 1 s' }; };
  const sim = await createSimulation({ dataDir, heartbeatGate: 'nuovo', labelSender,
    patch: c => ({ ...c, intervals: { ...c.intervals, syncMs: SYNC_MS, heartbeatMs: HEARTBEAT_MS }, printer: { mode: 'automatica', templatesDir, queue: 'TERMICO PROVA' } }) });
  sim.start();
  t.after(async () => { await sim.close(); rmSync(dataDir, { recursive: true, force: true }); rmSync(templatesDir, { recursive: true, force: true }); });
  await run(sim, 6_000);
  // Modello PROVA inventato, come in printer.test.mjs.
  const template = '^XA\r\n^MMT\r\n^PW1181\r\n^LL945\r\n^LS0\r\n^FT1100,900^A0I,60,60^FH\\^CI28^FDCORNETTO PROVA^FS^CI27\r\n^SLS,5^SO2,0,0,1,0,0,0\r\n^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27\r\n^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27\r\n^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27\r\n^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27\r\n^PQ1,0,1,Y^XZ\r\n';
  const sha = createHash('sha256').update(Buffer.from(template, 'utf8')).digest('hex');
  const job = { id: 'PROVA:1', kind: 'avvio', at: new Date().toISOString(), notAfter: new Date(Date.now() + 600_000).toISOString(), ident: '1/1' };
  sim.gestionale.openSession({ id: 'ET', productCode: 'SIM-ET', lotCode: '261113', startedAt: new Date(sim.clock.t).toISOString(),
    label: { templateId: 'prova', status: 'ok', zplFile: 'PROVA__MANCANTE.zpl', zplSha256: sha, lotText: '261113', expiryText: '13/11/2027', ident: '1/1', auto: true, job } });
  await run(sim, 3_000);
  assert.equal(sim.service.store.getState('labelJobAttempts') ?? null, null);
  assert.equal(sim.service.store.openSession()?.id, 'ET');
  const printer = sim.service.printer;
  assert.equal(printer.done.has(job.id), false, 'invio non fatto: si riprova');
  // Finché l'invio vale e non è fatto, una lettura ogni syncMs (ogni lettura riprova l'invio), anche oltre 3 tentativi.
  const from = sim.clock.t;
  await run(sim, 5 * SYNC_MS + 1_000);
  assert.equal(printer.done.has(job.id), false, 'dopo cinque letture si riprova ancora');
  const during = sim.gestionale.gets.filter(at => at > from);
  assert.equal(during.length, 5, `una lettura ogni syncMs (${during.length})`);
  const lastBefore = sim.gestionale.gets.filter(at => at <= from).at(-1); // la lettura che ha offerto il primo tentativo
  for (const gap of gaps([lastBefore, ...during])) assert.ok(gap >= SYNC_MS && gap <= SYNC_MS + 250, `lettura dopo ${gap} ms`);
  // Il modello arriva sul PC: alla lettura seguente l'etichetta parte e l'invio è fatto.
  writeFileSync(join(templatesDir, 'PROVA__MANCANTE.zpl'), template, 'utf8');
  let doneAt = null;
  for (let i = 0; i < 4 * SYNC_MS / 250 && doneAt === null; i++) {
    await sim.cycle(1, 250);
    await printer.idle;
    if (printer.done.has(job.id)) doneAt = sim.clock.t;
  }
  assert.ok(doneAt !== null, `invio fatto (${printer.status().lastJob?.message})`);
  assert.deepEqual([sends.length, printer.status().lastJob.result], [1, 'inviata']);
  // Invio fatto: la stateKey è stabile, quindi nessuna lettura per 40 s (meno dei 60 s della lettura comunque dovuta).
  const after = sim.gestionale.gets.length;
  await run(sim, 40_000);
  assert.equal(sim.gestionale.gets.length, after, 'di nuovo solo al cambio');
});
