/**
 * Ponte veloce (decisioni di Teo del 17/12/2026): heartbeat al cambio del parziale con la distanza minima del
 * gestionale, ritentativo subito dopo un heartbeat non riuscito, rete fuori dal ciclo del PLC.
 * Orologio virtuale e gestionale finto (core/sim-harness.mjs); nessun dato reale.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSimulation } from '../core/sim-harness.mjs';

/** fetch registrato: ogni richiesta con l'istante virtuale; la lettura (GET) si può tenere sospesa. */
function recordingFetch(ref) {
  const calls = [];
  const control = { hangGet: false, failNextHeartbeat: 0, getInFlight: 0, maxGetInFlight: 0, releases: [], aborted: 0 };
  const fetchImpl = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    const entry = { method: init.method, type: body?.type ?? null, at: ref.sim.clock.t, cartons: body?.session?.cartons ?? null };
    calls.push(entry);
    if (init.method === 'GET') {
      control.getInFlight++;
      control.maxGetInFlight = Math.max(control.maxGetInFlight, control.getInFlight);
      try {
        // Gestionale lento: nessuna risposta. Come fetch, la richiesta sospesa si interrompe se il suo segnale viene annullato.
        if (control.hangGet) {
          await new Promise((resolve, reject) => {
            control.releases.push(resolve);
            const signal = init.signal;
            const abort = () => { control.aborted++; reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })); };
            if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
          });
        }
        return await globalThis.fetch(url, init);
      } finally { control.getInFlight--; }
    }
    if (entry.type === 'heartbeat' && control.failNextHeartbeat > 0) {
      control.failNextHeartbeat--;
      entry.failed = true;
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    }
    return globalThis.fetch(url, init);
  };
  const release = () => { control.hangGet = false; for (const resolve of control.releases.splice(0)) resolve(); };
  return { calls, control, fetchImpl, release, heartbeats: () => calls.filter(c => c.type === 'heartbeat'), gets: () => calls.filter(c => c.method === 'GET') };
}

async function setup(t, { heartbeatGate = 'nuovo', patch = c => c } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ponte-veloce-test-'));
  const ref = {};
  const rec = recordingFetch(ref);
  const sim = await createSimulation({ dataDir, heartbeatGate, patch, fetchImpl: rec.fetchImpl });
  ref.sim = sim;
  sim.start();
  t.after(async () => { rec.release(); await sim.close(); rmSync(dataDir, { recursive: true, force: true }); });
  return { sim, rec };
}

async function openRemote(sim, id) {
  sim.gestionale.openSession({ id, productCode: `SIM-${id}`, lotCode: `LOTTO-${id}`, startedAt: new Date(sim.clock.t).toISOString() });
  await sim.cycle(1, 1100); // oltre syncMs
  assert.equal(sim.service.store.openSession()?.id, id, `lavorazione ${id} seguita`);
}

/** Avvio, lavorazione A seguita e heartbeat al passo con lo stato (nessun cambio in sospeso). */
async function followed(sim) {
  await sim.cycle();
  await openRemote(sim, 'A');
  await sim.cycle(8, 1000);
}

const gaps = list => list.slice(1).map((h, i) => h.at - list[i].at);

test('heartbeat al cambio: un cartone arriva al gestionale entro la distanza minima (1 s dichiarato), non al heartbeat periodico', async t => {
  const { sim, rec } = await setup(t);
  await followed(sim);
  assert.equal(sim.service.heartbeatFloorMs, 1000, 'distanza minima dichiarata dal gestionale (heartbeatGapMs.changed)');
  const cartonAt = sim.clock.t;
  sim.cartons(1);
  let sentAt = null;
  for (let i = 0; i < 8 && sentAt === null; i++) {
    await sim.cycle(1, 250);
    sentAt = rec.heartbeats().find(h => h.at > cartonAt && h.cartons === 1)?.at ?? null;
  }
  assert.ok(sentAt !== null, 'heartbeat con il cartone inviato');
  assert.ok(sentAt - cartonAt <= 1000 + 250, `heartbeat dopo ${sentAt - cartonAt} ms (distanza minima + un ciclo)`);
  assert.equal(sim.gestionale.heartbeats.at(-1).session.cartons, 1, 'salvato dal gestionale');
});

test('distanza minima rispettata con molti cartoni: mai due heartbeat a meno di 1 s, tutti salvati', async t => {
  const { sim, rec } = await setup(t);
  await followed(sim);
  const from = rec.heartbeats().length;
  const start = sim.clock.t;
  for (let i = 0; i < 40; i++) { sim.cartons(1); await sim.cycle(1, 250); } // ogni cartone simulato fa passare anche il suo tempo
  await sim.cycle(6, 250);
  const elapsed = sim.clock.t - start;
  const sent = rec.heartbeats().slice(from);
  assert.ok(sent.length >= 9 && sent.length <= elapsed / 1000 + 1, `${sent.length} heartbeat in ${elapsed} ms`);
  for (const gap of gaps(sent)) assert.ok(gap >= 1000 && gap <= 1000 + 500, `heartbeat a ${gap} ms dal precedente`);
  assert.equal(sim.gestionale.heartbeats.at(-1).session.cartons, 40, 'l’ultimo parziale arriva al gestionale');
  assert.equal(sim.gestionale.heartbeats.length, rec.heartbeats().length, 'nessun heartbeat rifiutato come troppo vicino');
});

test('stato invariato: heartbeat solo ogni heartbeatMs', async t => {
  const { sim, rec } = await setup(t, { patch: c => ({ ...c, intervals: { ...c.intervals, heartbeatMs: 5000 } }) });
  await followed(sim);
  const from = rec.heartbeats().length;
  await sim.cycle(20, 1000);
  const sent = rec.heartbeats().slice(from);
  assert.ok(sent.length >= 3 && sent.length <= 5, `${sent.length} heartbeat in 20 s`);
  for (const gap of gaps(sent)) assert.ok(gap >= 5000 && gap <= 6000, `periodo ${gap} ms`);
  assert.ok(sent.every(h => h.cartons === 0));
});

test('heartbeat non riuscito (rete o HTTP 500): ritentato al primo ciclo dopo la distanza minima, non dopo heartbeatMs', async t => {
  const { sim, rec } = await setup(t);
  await followed(sim);
  for (const failure of ['rete', 'error500']) {
    if (failure === 'rete') rec.control.failNextHeartbeat = 1; else sim.gestionale.heartbeatFaults.push('error500');
    const from = rec.heartbeats().length;
    const stored = sim.gestionale.heartbeats.length;
    sim.cartons(1);
    await sim.cycle(8, 250);
    const sent = rec.heartbeats().slice(from);
    assert.ok(sent.length >= 2, `${failure}: ritentato`);
    const retryGap = sent[1].at - sent[0].at;
    assert.ok(retryGap >= 1000 && retryGap <= 1250, `${failure}: ritentativo dopo ${retryGap} ms (heartbeatMs è 30000)`);
    assert.equal(sim.gestionale.heartbeats.length, stored + 1, `${failure}: un solo heartbeat salvato`);
    assert.equal(sim.gestionale.heartbeats.at(-1).session.cartons, sim.service.status().lavorazione.cartoni);
  }
});

test('stored:false con un cambio: non consegnato, ritentato dopo la distanza minima; senza cambio resta il periodo', async t => {
  const { sim, rec } = await setup(t);
  await followed(sim);
  sim.gestionale.heartbeatFaults.push('not-stored');
  let from = rec.heartbeats().length;
  sim.cartons(3);
  await sim.cycle(8, 250);
  let sent = rec.heartbeats().slice(from);
  assert.equal(sent.length, 2, 'il cambio non salvato viene rinviato una volta');
  assert.ok(sent[1].at - sent[0].at >= 1000 && sent[1].at - sent[0].at <= 1250);
  assert.equal(sim.gestionale.heartbeats.at(-1).session.cartons, 3);
  // Stato invariato e risposta «non salvato»: il gestionale ha già lo stesso stato, nessun ritentativo anticipato.
  sim.gestionale.heartbeatFaults.push('not-stored');
  from = rec.heartbeats().length;
  await sim.cycle(40, 1000);
  sent = rec.heartbeats().slice(from);
  assert.equal(sent.length, 1, 'solo il heartbeat periodico (heartbeatMs 30000)');
});

test('gestionale prima di A2 (nessun heartbeatGapMs, uno salvato ogni 5 s): distanza minima 6000 ms, nessun heartbeat perso', async t => {
  const { sim, rec } = await setup(t, { heartbeatGate: 'vecchio' });
  await followed(sim);
  assert.equal(sim.service.heartbeatFloorMs, 6000);
  const from = rec.heartbeats().length;
  for (let i = 0; i < 80; i++) { if (i % 2 === 0) sim.cartons(1); await sim.cycle(1, 250); }
  await sim.cycle(30, 250);
  const sent = rec.heartbeats().slice(from);
  assert.ok(sent.length >= 4, `${sent.length} heartbeat in 27 s`);
  for (const gap of gaps(sent)) assert.ok(gap >= 6000, `heartbeat a ${gap} ms dal precedente`);
  assert.equal(sim.gestionale.heartbeats.length, rec.heartbeats().length, 'ogni heartbeat salvato dal gestionale vecchio');
  assert.equal(sim.gestionale.heartbeats.at(-1).session.cartons, 40);
});

test('gestionale lento (lettura sospesa 10 s): letture del LOGO! e CHIUDI non aspettano; una sola lettura in corso', async t => {
  const { sim, rec } = await setup(t, { patch: c => ({ ...c, server: { ...c.server, timeoutMs: 60_000 } }) });
  await followed(sim);
  sim.cartons(10);
  await sim.cycle();
  rec.control.hangGet = true;
  const getsBefore = rec.gets().length;
  let reads = 0;
  const cycle = async (n, step) => {
    for (let i = 0; i < n; i++) {
      sim.advance(step);
      await sim.service.cycle(); // senza aspettare la rete
      if (sim.service.lastReadAt === sim.clock.t) reads++;
    }
  };
  await cycle(8, 250);
  sim.cartons(5);
  await cycle(4, 250);
  sim.plc.pressClose();
  await cycle(28, 250); // 40 cicli = 10 s con la lettura del gestionale sospesa
  assert.equal(reads, 40, 'una lettura del LOGO! a ogni ciclo');
  assert.equal(rec.gets().length - getsBefore, 1, 'una sola lettura del gestionale avviata (single-flight)');
  assert.equal(rec.control.maxGetInFlight, 1);
  const closed = sim.service.store.session('A');
  assert.equal(closed.status, 'chiusa', 'CHIUDI gestito durante la lettura sospesa');
  assert.equal(closed.cartons, 15);
  assert.equal(sim.plc.ack, 1, 'riscontro al PLC scritto');
  await sim.service.inFlight.flush;
  await sim.service.cycle();
  await sim.service.inFlight.flush;
  assert.equal(sim.gestionale.closures.length, 1, 'chiusura inviata mentre la lettura resta sospesa');
  assert.equal(sim.gestionale.closures[0].cartons, 15);
  // La lettura arriva: l'esito si applica (nessuna lavorazione attiva) e la successiva riparte normalmente.
  rec.release();
  await sim.service.settle();
  assert.equal(sim.service.status().gestionale.lavorazioneAttiva, null);
  await sim.cycle(1, 1100);
  assert.equal(rec.gets().length - getsBefore, 2);
  assert.equal(rec.control.maxGetInFlight, 1);
});

test('single-flight: con la lettura sospesa per molti syncMs non parte una seconda lettura; arresto pulito con la lettura in corso', async t => {
  const { sim, rec } = await setup(t, { patch: c => ({ ...c, server: { ...c.server, timeoutMs: 1000 } }) });
  await followed(sim);
  rec.control.hangGet = true;
  const getsBefore = rec.gets().length;
  for (let i = 0; i < 20; i++) { sim.advance(1100); await sim.service.cycle(); }
  assert.equal(rec.gets().length - getsBefore, 1);
  assert.equal(rec.control.maxGetInFlight, 1);
  // Arresto con la lettura ancora sospesa (fetch che non risponde): stop() non resta appeso, l'archivio si chiude.
  const service = sim.service;
  const run = service.run();
  const started = Date.now();
  await service.stop(run);
  assert.ok(Date.now() - started < 5000, 'arresto entro il timeout delle richieste');
  assert.equal(service.store, null, 'archivio chiuso');
  rec.release(); // la risposta tardiva viene ignorata
  await new Promise(resolve => setTimeout(resolve, 50));
});

test('esito della lettura arrivato durante una lettura del LOGO!: applicato dopo il contatore, i cartoni di quella lettura non vanno alla lavorazione nuova', async t => {
  const { sim, rec } = await setup(t);
  await sim.cycle();
  rec.control.hangGet = true;
  sim.advance(1100);
  await sim.service.cycle(); // lettura del gestionale avviata e sospesa
  sim.gestionale.openSession({ id: 'B', productCode: 'SIM-B', lotCode: 'LOTTO-B', startedAt: new Date(sim.clock.t).toISOString() });
  sim.cartons(7); // passati prima che il ponte segua B
  const service = sim.service;
  const read = service.plc.read.bind(service.plc);
  service.plc.read = async () => {
    const reading = await read();
    rec.release();                 // la risposta arriva mentre il ciclo aspetta il LOGO!
    await service.inFlight.sync;
    assert.ok(service.syncResult, 'esito tenuto da parte durante la lettura del PLC');
    return reading;
  };
  sim.advance(250);
  await service.cycle();
  service.plc.read = read;
  assert.equal(service.syncResult, null);
  assert.equal(service.store.openSession()?.id, 'B', 'B seguita nello stesso ciclo');
  assert.equal(service.status().lavorazione.cartoni, 0, 'i 7 cartoni letti prima di seguire B non sono attribuiti');
  sim.cartons(3);
  await sim.cycle();
  assert.equal(service.status().lavorazione.cartoni, 3);
});

test('heartbeat periodico non riuscito con lo stato invariato: ritentato dopo la distanza minima, non dopo heartbeatMs', async t => {
  const { sim, rec } = await setup(t, { patch: c => ({ ...c, intervals: { ...c.intervals, heartbeatMs: 5000 } }) });
  await followed(sim);
  for (const failure of ['rete', 'error500']) {
    // Nessun cartone: l'unico motivo per rinviare prima di heartbeatMs è il ritentativo.
    if (failure === 'rete') rec.control.failNextHeartbeat = 1; else sim.gestionale.heartbeatFaults.push('error500');
    const from = rec.heartbeats().length;
    const stored = sim.gestionale.heartbeats.length;
    for (let i = 0; i < 40 && rec.heartbeats().length - from < 2; i++) await sim.cycle(1, 250);
    const sent = rec.heartbeats().slice(from);
    assert.ok(sent.length >= 2, `${failure}: periodico e ritentativo`);
    assert.ok(sent.every(h => h.cartons === 0), `${failure}: stato invariato`);
    const retryGap = sent[1].at - sent[0].at;
    assert.ok(retryGap >= 1000 && retryGap <= 1250, `${failure}: ritentativo dopo ${retryGap} ms (heartbeatMs è 5000)`);
    assert.equal(sim.gestionale.heartbeats.length, stored + 1, `${failure}: il ritentativo è salvato`);
  }
});

test('chiusura del servizio con una lettura sospesa: la richiesta viene interrotta subito e il suo esito ignorato', async t => {
  const { sim, rec } = await setup(t, { patch: c => ({ ...c, server: { ...c.server, timeoutMs: 60_000 } }) });
  await followed(sim);
  rec.control.hangGet = true;
  sim.advance(1100);
  await sim.service.cycle();
  const service = sim.service;
  const pending = service.inFlight.sync;
  assert.ok(pending, 'lettura in corso');
  const logFile = join(service.dataDir, 'log', 'ponte.log');
  const started = Date.now();
  service.dispose('Servizio chiuso (prova).');
  assert.equal(rec.control.aborted, 1, 'richiesta interrotta dalla chiusura (timeoutMs è 60 s)');
  await pending;
  assert.ok(Date.now() - started < 2000, 'la lettura sospesa finisce subito');
  const after = readFileSync(logFile, 'utf8').split('Servizio chiuso (prova).')[1];
  assert.equal(after.trim(), '', 'nessuna riga dopo la chiusura');
  assert.equal(service.inFlight.sync, null);
});

/** Ponte fermo con una lavorazione Y avviata nel gestionale; si riavvia con la prima lettura del gestionale sospesa. */
async function restartWithHeldGet(sim, rec, { pressWhileOff = false } = {}) {
  sim.service.dispose('Simulazione: ponte fermo.');
  sim.gestionale.openSession({ id: 'Y', productCode: 'SIM-Y', lotCode: 'LOTTO-Y', startedAt: new Date(sim.clock.t).toISOString() });
  if (pressWhileOff) sim.plc.pressClose();
  rec.control.hangGet = true;
  sim.start();
}
const cyclesNoWait = async (sim, n, step = 250) => { for (let i = 0; i < n; i++) { sim.advance(step); await sim.service.cycle(); } };
const ponteLog = sim => readFileSync(join(sim.service.dataDir, 'log', 'ponte.log'), 'utf8');

test('CHIUDI premuto a ponte acceso mentre la prima lettura del gestionale è sospesa: richiesta normale, Y chiusa', async t => {
  const { sim, rec } = await setup(t, { patch: c => ({ ...c, server: { ...c.server, timeoutMs: 60_000 } }) });
  await sim.cycle(3); // riferimento del contatore CHIUDI salvato
  assert.ok(sim.service.closeRef, 'riferimento CHIUDI presente');
  await restartWithHeldGet(sim, rec);
  await cyclesNoWait(sim, 4);
  sim.plc.pressClose();
  await cyclesNoWait(sim, 2);
  rec.release();
  await sim.service.settle();
  await sim.cycle(6, 250);
  assert.equal(sim.service.store.session('Y')?.status, 'chiusa', 'Y chiusa');
  assert.equal(sim.gestionale.closures.length, 1, 'una chiusura arrivata al gestionale');
  assert.doesNotMatch(ponteLog(sim), /trovata all'avvio/);
});

test('archivio nuovo (nessun riferimento CHIUDI): una pressione durante la prima lettura sospesa non si perde', async t => {
  const { sim, rec } = await setup(t, { patch: c => ({ ...c, server: { ...c.server, timeoutMs: 60_000 } }) });
  assert.equal(sim.service.closeRef ?? null, null, 'nessun riferimento CHIUDI');
  sim.gestionale.openSession({ id: 'Y', productCode: 'SIM-Y', lotCode: 'LOTTO-Y', startedAt: new Date(sim.clock.t).toISOString() });
  rec.control.hangGet = true;
  await cyclesNoWait(sim, 4);
  sim.plc.pressClose();
  await cyclesNoWait(sim, 2);
  rec.release();
  await sim.service.settle();
  await sim.cycle(6, 250);
  assert.equal(sim.service.store.session('Y')?.status, 'chiusa', 'Y chiusa: la pressione non è diventata il riferimento');
  assert.equal(sim.gestionale.closures.length, 1);
  assert.match(ponteLog(sim), /Richiesta di chiusura n\. 1 ricevuta/);
});

test('CHIUDI premuto a ponte spento, prima lettura del gestionale sospesa: trovata all’avvio, Y nuova di questo avvio non chiusa', async t => {
  const { sim, rec } = await setup(t, { patch: c => ({ ...c, server: { ...c.server, timeoutMs: 60_000 } }) });
  await sim.cycle(3);
  await restartWithHeldGet(sim, rec, { pressWhileOff: true });
  await cyclesNoWait(sim, 4);
  rec.release();
  await sim.service.settle();
  await sim.cycle(6, 250);
  const log = ponteLog(sim);
  assert.match(log, /Richiesta di chiusura n\. 1 trovata all'avvio/);
  assert.match(log, /la lavorazione Y è seguita solo da questo avvio, quindi NON viene chiusa/);
  assert.equal(sim.service.store.openSession()?.id, 'Y', 'Y resta aperta e seguita');
  assert.equal(sim.gestionale.closures.length, 0);
});
