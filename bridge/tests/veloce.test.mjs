/**
 * Ponte veloce (decisioni di Teo del 17/12/2026): heartbeat al cambio del parziale con la distanza minima del
 * gestionale, ritentativo subito dopo un heartbeat non riuscito, rete fuori dal ciclo del PLC.
 * Orologio virtuale e gestionale finto (core/sim-harness.mjs); nessun dato reale.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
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

async function setup(t, { heartbeatGate = 'nuovo', patch = c => c, cumulative } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ponte-veloce-test-'));
  const ref = {};
  const rec = recordingFetch(ref);
  const sim = await createSimulation({ dataDir, heartbeatGate, patch, fetchImpl: rec.fetchImpl, cumulative });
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

test('heartbeat al cambio: un cartone arriva al gestionale entro la distanza minima (1 s dichiarato + 100 ms), non al heartbeat periodico', async t => {
  const { sim, rec } = await setup(t);
  await followed(sim);
  assert.equal(sim.service.heartbeatFloorMs, 1100, 'distanza minima dichiarata dal gestionale (heartbeatGapMs.changed) più 100 ms');
  const cartonAt = sim.clock.t;
  sim.cartons(1);
  let sentAt = null;
  for (let i = 0; i < 8 && sentAt === null; i++) {
    await sim.cycle(1, 250);
    sentAt = rec.heartbeats().find(h => h.at > cartonAt && h.cartons === 1)?.at ?? null;
  }
  assert.ok(sentAt !== null, 'heartbeat con il cartone inviato');
  assert.ok(sentAt - cartonAt <= 1100 + 250, `heartbeat dopo ${sentAt - cartonAt} ms (distanza minima + un ciclo)`);
  assert.equal(sim.gestionale.heartbeats.at(-1).session.cartons, 1, 'salvato dal gestionale');
});

test('distanza minima rispettata con molti cartoni: mai due heartbeat a meno di 1,1 s (1 s dichiarato + 100 ms), tutti salvati', async t => {
  const { sim, rec } = await setup(t);
  await followed(sim);
  const from = rec.heartbeats().length;
  const start = sim.clock.t;
  for (let i = 0; i < 40; i++) { sim.cartons(1); await sim.cycle(1, 250); } // ogni cartone simulato fa passare anche il suo tempo
  await sim.cycle(6, 250);
  const elapsed = sim.clock.t - start;
  const sent = rec.heartbeats().slice(from);
  assert.ok(sent.length >= 9 && sent.length <= elapsed / 1000 + 1, `${sent.length} heartbeat in ${elapsed} ms`);
  for (const gap of gaps(sent)) assert.ok(gap >= 1100 && gap <= 1100 + 500, `heartbeat a ${gap} ms dal precedente`);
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
    assert.ok(retryGap >= 1100 && retryGap <= 1250, `${failure}: ritentativo dopo ${retryGap} ms (heartbeatMs è 30000)`);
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
  assert.ok(sent[1].at - sent[0].at >= 1100 && sent[1].at - sent[0].at <= 1250);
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

test('esito della lettura arrivato durante una lettura del LOGO!: applicato dopo il contatore; i cartoni passati durante l’attesa vanno alla lavorazione nuova, come nel ponte 1.4.6', async t => {
  const { sim, rec } = await setup(t);
  await sim.cycle();
  rec.control.hangGet = true;
  sim.advance(1100);
  await sim.service.cycle(); // lettura del gestionale avviata e sospesa
  sim.gestionale.openSession({ id: 'B', productCode: 'SIM-B', lotCode: 'LOTTO-B', startedAt: new Date(sim.clock.t).toISOString() });
  sim.cartons(7); // passati mentre il ponte aspetta la risposta che porta B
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
  // A1 (revisione del PC del reparto): baseline della partenza della lettura, come la 1.4.6 che aspettava la lettura nel ciclo.
  assert.equal(service.status().lavorazione.cartoni, 7, 'i 7 cartoni passati durante l’attesa sono di B');
  sim.cartons(3);
  await sim.cycle();
  assert.equal(service.status().lavorazione.cartoni, 10);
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
    assert.ok(retryGap >= 1100 && retryGap <= 1250, `${failure}: ritentativo dopo ${retryGap} ms (heartbeatMs è 5000)`);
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

// --- Revisione del PC del reparto sulla 1.4.9 ------------------------------------------------------------------------------
// A1: con la lettura del gestionale lenta, la lavorazione nuova parte dal contatore di quando la lettura è partita (come la
// 1.4.6, che la aspettava nel ciclo), salvo una lavorazione già seguita alla partenza, una chiusura o richiesta CHIUDI, o un
// contatore azzerato, diminuito, sospeso o con una lettura scartata nel frattempo: allora dal contatore attuale, come prima.
// Gestionale senza stateKey (heartbeatGate null): la lavorazione attiva si legge ogni syncMs (1 s), così è facile avviarla.

const SLOW = { heartbeatGate: null, patch: c => ({ ...c, server: { ...c.server, timeoutMs: 60_000 } }) };
const openB = sim => sim.gestionale.openSession({ id: 'B', productCode: 'SIM-B', lotCode: 'LOTTO-B', startedAt: new Date(sim.clock.t).toISOString() });

/** Avvia una lettura del gestionale sospesa (B aperta sul gestionale); restituisce il cumulativo del PLC a quel punto. */
async function startHeldRead(sim, rec) {
  rec.control.hangGet = true;
  openB(sim);
  const cumulative = sim.plc.cumulative;
  sim.advance(1100);
  await sim.service.cycle();
  assert.ok(sim.service.inFlight.sync, 'lettura del gestionale in corso');
  return cumulative;
}
/** Cartoni durante l'attesa: uno alla volta, con un ciclo del ponte dopo ciascuno (circa 250 ms per cartone). */
async function cartonsWhileWaiting(sim, n) { for (let i = 0; i < n; i++) { sim.cartons(1); sim.advance(10); await sim.service.cycle(); } }
async function releaseRead(sim, rec) { rec.release(); await sim.service.settle(); }
/** Cambia il cumulativo del PLC simulato senza toccare il contatore CHIUDI (azzeramento o salto visti dal ponte). */
function setCumulative(sim, value) { sim.plc.cumulative = value; sim.plc.hold('00', 10); }

test('A1, prova del reparto: lettura che porta la lavorazione nuova ritardata di 6 s, 27 cartoni nel frattempo: nessuno perso', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3);
  const atStart = await startHeldRead(sim, rec);
  const waitFrom = sim.clock.t;
  await cartonsWhileWaiting(sim, 27);
  assert.ok(sim.clock.t - waitFrom >= 6000, `attesa di ${sim.clock.t - waitFrom} ms`);
  assert.equal(sim.plc.cumulative - atStart, 27);
  await releaseRead(sim, rec);
  const session = sim.service.store.openSession();
  assert.equal(session?.id, 'B');
  assert.equal(session.baseline, atStart, 'baseline della partenza della lettura');
  assert.equal(sim.service.status().lavorazione.cartoni, 27, 'nessun cartone perso');
  assert.deepEqual(session.anomalies, []);
  const log = ponteLog(sim);
  assert.doesNotMatch(log, /salto-eccessivo/, 'nessuna anomalia finta del controllo del salto');
  assert.match(log, /27 cartoni contati dal PLC mentre il ponte aspettava la risposta del gestionale: attribuiti alla lavorazione B/);
  // Il conteggio continua normalmente e la chiusura porta tutti i cartoni.
  sim.cartons(3);
  await sim.cycle(2);
  assert.equal(sim.service.status().lavorazione.cartoni, 30);
  sim.plc.pressClose();
  await sim.cycle(6);
  assert.equal(sim.service.store.session('B').status, 'chiusa');
  assert.equal(sim.gestionale.closures.at(-1)?.cartons, 30);
  assert.doesNotMatch(ponteLog(sim), /salto-eccessivo/);
});

test('A1: lavorazione già seguita alla partenza della lettura (A finita, B nuova): B parte dal contatore attuale, i cartoni restano di A', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle();
  sim.gestionale.openSession({ id: 'A', productCode: 'SIM-A', lotCode: 'LOTTO-A', startedAt: new Date(sim.clock.t).toISOString() });
  await sim.cycle(1, 1100);
  assert.equal(sim.service.store.openSession()?.id, 'A');
  rec.control.hangGet = true;
  sim.advance(1100);
  await sim.service.cycle();
  assert.ok(sim.service.inFlight.sync);
  sim.gestionale.activeSession = null; // A finita sul gestionale, B avviata: la lettura sospesa porta B
  openB(sim);
  await cartonsWhileWaiting(sim, 5);
  assert.equal(sim.service.status().lavorazione.cartoni, 5, '5 cartoni contati per A');
  await releaseRead(sim, rec);
  assert.equal(sim.service.store.session('A').status, 'non-seguita');
  assert.equal(sim.service.store.openSession()?.id, 'B');
  assert.equal(sim.service.status().lavorazione.cartoni, 0, 'i cartoni di A non sono contati due volte');
});

// R3 (come il ponte 1.4.6, che aspettava la lettura nel ciclo): CHIUDI premuto durante una lettura partita senza lavorazione
// seguita si valuta quando la lettura è finita, quindi sulla lavorazione nuova portata dalla risposta.
const HELD = /letta mentre il ponte aspetta la risposta del gestionale, senza lavorazione seguita/;
const IGNORED = /senza lavorazione seguita: ignorata/;

test('R3: CHIUDI premuto durante l’attesa senza lavorazione seguita: si valuta dopo la risposta, B chiusa con i cartoni dell’attesa (come la 1.4.6)', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3);
  const atStart = await startHeldRead(sim, rec);
  await cartonsWhileWaiting(sim, 4);
  sim.plc.pressClose();
  await cartonsWhileWaiting(sim, 3);
  assert.doesNotMatch(ponteLog(sim), IGNORED, 'la pressione non è ignorata durante l’attesa');
  assert.match(ponteLog(sim), HELD);
  assert.equal(sim.service.pendingClose, null, 'nessuna richiesta gestita durante l’attesa');
  await releaseRead(sim, rec);
  const session = sim.service.store.session('B');
  assert.equal(session?.baseline, atStart, 'baseline della partenza della lettura');
  await sim.cycle(6);
  assert.equal(sim.service.store.session('B').status, 'chiusa', 'B chiusa dalla pressione dell’attesa');
  assert.equal(sim.gestionale.closures.length, 1);
  assert.equal(sim.gestionale.closures[0].cartons, 7, 'con i 7 cartoni dell’attesa');
  const log = ponteLog(sim);
  assert.doesNotMatch(log, IGNORED);
  assert.doesNotMatch(log, /baseline dal contatore attuale/);
});

test('R3, caso rimasto: CHIUDI letto nel ciclo stesso in cui parte la lettura: valutato subito e ignorato, B parte dal contatore attuale', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3);
  sim.plc.pressClose(); // letto nel ciclo che fa partire la lettura sospesa
  await startHeldRead(sim, rec);
  assert.match(ponteLog(sim), IGNORED, 'ignorata subito, prima della risposta');
  assert.doesNotMatch(ponteLog(sim), HELD);
  await cartonsWhileWaiting(sim, 4);
  await releaseRead(sim, rec);
  assert.equal(sim.service.store.openSession()?.id, 'B');
  assert.equal(sim.service.status().lavorazione.cartoni, 0);
  assert.match(ponteLog(sim), /Lavorazione B: baseline dal contatore attuale \(richiesta CHIUDI durante l’attesa\)/);
  await sim.cycle(6);
  assert.equal(sim.gestionale.closures.length, 0, 'B non chiusa');
});

test('R3: due pressioni durante l’attesa: una sola chiusura di B, con i cartoni dell’attesa', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3);
  await startHeldRead(sim, rec);
  await cartonsWhileWaiting(sim, 2);
  sim.plc.pressClose();
  await cartonsWhileWaiting(sim, 3);
  sim.plc.pressClose();
  await cartonsWhileWaiting(sim, 1);
  assert.doesNotMatch(ponteLog(sim), IGNORED);
  await releaseRead(sim, rec);
  await sim.cycle(6);
  assert.equal(sim.service.store.session('B').status, 'chiusa');
  assert.equal(sim.gestionale.closures.length, 1, 'una sola chiusura');
  assert.equal(sim.gestionale.closures[0].cartons, 6);
  assert.equal(sim.plc.ack, 2, 'riscontro dell’ultima richiesta');
  // Le due pressioni sono gestite: nessun'altra chiusura dopo, anche con una lavorazione nuova.
  sim.gestionale.openSession({ id: 'C', productCode: 'SIM-C', lotCode: 'LOTTO-C', startedAt: new Date(sim.clock.t).toISOString() });
  await sim.cycle(8);
  assert.equal(sim.service.store.openSession()?.id, 'C');
  assert.equal(sim.gestionale.closures.length, 1);
  assert.doesNotMatch(ponteLog(sim), IGNORED);
});

test('R3: lettura non riuscita durante l’attesa: la pressione si valuta dopo e viene ignorata come prima', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3);
  await startHeldRead(sim, rec);
  await cartonsWhileWaiting(sim, 2);
  sim.plc.pressClose();
  await cartonsWhileWaiting(sim, 2);
  assert.doesNotMatch(ponteLog(sim), IGNORED, 'non ancora valutata');
  sim.gestionale.offline = true; // la risposta non arriva: connessione chiusa
  await releaseRead(sim, rec);
  assert.equal(sim.service.inFlight.sync, null, 'lettura finita');
  await sim.service.cycle();
  assert.match(ponteLog(sim), IGNORED, 'valutata al ciclo dopo la lettura non riuscita');
  assert.equal(sim.service.closeRef.value, 1);
  // Il gestionale torna: B si segue dal contatore attuale, la pressione non la chiude.
  sim.gestionale.offline = false;
  await sim.cycle(8);
  assert.equal(sim.service.store.openSession()?.id, 'B');
  assert.equal(sim.gestionale.closures.length, 0);
});

test('R3: lettura senza lavorazione attiva o di un’altra linea: la pressione si valuta dopo la risposta e viene ignorata', async t => {
  for (const kind of ['nessuna', 'altra-linea']) {
    const { sim, rec } = await setup(t, SLOW);
    await sim.cycle(3);
    await startHeldRead(sim, rec);
    if (kind === 'nessuna') sim.gestionale.activeSession = null; else sim.gestionale.line = 'linea-di-prova-diversa';
    await cartonsWhileWaiting(sim, 2);
    sim.plc.pressClose();
    await cartonsWhileWaiting(sim, 2);
    assert.doesNotMatch(ponteLog(sim), IGNORED, `${kind}: non ancora valutata`);
    rec.release();
    await sim.service.inFlight.sync;
    await sim.service.cycle();
    assert.match(ponteLog(sim), IGNORED, `${kind}: valutata dopo la risposta`);
    assert.equal(sim.service.store.openSession(), null, `${kind}: nessuna lavorazione seguita`);
    assert.equal(sim.plc.ack, 0, `${kind}: nessun riscontro al PLC`);
    if (kind === 'altra-linea') assert.match(ponteLog(sim), /associa il token alla linea linea-di-prova-diversa/);
  }
});

test('R3: LOGO! che non risponde quando arriva la risposta: la pressione dell’attesa chiude B quando il LOGO! torna', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3);
  await startHeldRead(sim, rec);
  await cartonsWhileWaiting(sim, 5);
  sim.plc.pressClose();
  await cartonsWhileWaiting(sim, 2);
  sim.plc.online = false;
  sim.advance(250);
  await sim.service.cycle();
  await releaseRead(sim, rec);
  assert.equal(sim.service.store.openSession()?.id, 'B', 'B seguita con la baseline della partenza');
  sim.plc.online = true;
  await sim.cycle(8);
  assert.equal(sim.service.store.session('B').status, 'chiusa');
  assert.equal(sim.gestionale.closures.at(-1)?.cartons, 7);
  assert.doesNotMatch(ponteLog(sim), IGNORED);
});

// Risposta con B che non si può ancora seguire («attendo prima di seguirla»): LOGO! giù quando arriva la risposta e baseline
// della partenza non utilizzabile. La pressione dell'attesa aspetta anche la lettura seguente, come nella 1.4.6 (che nel ciclo
// col LOGO! di nuovo raggiungibile seguiva B prima di guardare CHIUDI): B parte dal contatore attuale e viene chiusa.
for (const kind of ['LOGO! giù alla partenza', 'salto scartato durante l’attesa']) {
  test(`R3: risposta con B che aspetta una lettura PLC valida (${kind}): la pressione dell’attesa chiude B quando il LOGO! torna`, async t => {
    const { sim, rec } = await setup(t, SLOW);
    await sim.cycle(3);
    if (kind === 'LOGO! giù alla partenza') {
      sim.plc.online = false;
      await startHeldRead(sim, rec);
      sim.plc.online = true;
      await cartonsWhileWaiting(sim, 2);
    } else {
      await startHeldRead(sim, rec);
      await cartonsWhileWaiting(sim, 2);
      setCumulative(sim, sim.plc.cumulative + 10_000);
      sim.advance(250);
      await sim.service.cycle();
      assert.match(ponteLog(sim), /Lettura del contatore scartata \(salto-eccessivo\)/);
    }
    sim.plc.pressClose();
    await cartonsWhileWaiting(sim, 2);
    assert.match(ponteLog(sim), HELD);
    sim.plc.online = false;
    sim.advance(250);
    await sim.service.cycle();
    await releaseRead(sim, rec);
    assert.match(ponteLog(sim), /Lavorazione B attiva sul gestionale, ma manca una lettura PLC valida: attendo prima di seguirla/);
    assert.equal(sim.service.store.openSession(), null, 'B non ancora seguita');
    sim.plc.online = true;
    await sim.cycle(8);
    const log = ponteLog(sim);
    assert.doesNotMatch(log, IGNORED, 'la pressione non è consumata prima di seguire B');
    assert.equal(sim.service.store.session('B')?.status, 'chiusa', 'B chiusa dalla pressione dell’attesa');
    assert.equal(sim.gestionale.closures.length, 1);
    assert.equal(sim.gestionale.closures[0].cartons, 0, 'B parte dal contatore attuale, come nella 1.4.6');
    assert.equal(sim.plc.ack, 1, 'riscontro al PLC scritto');
  });
}

// Avvio con il LOGO! giù e B già attiva: anche qui la prima risposta dice «attendo prima di seguirla». Come la 1.4.6 (stesso
// scenario sul ponte 1.4.6: stesse righe e stesso esito), B si segue prima del primo controllo del pulsante: una pressione
// trovata all'avvio non chiude B, seguita solo da questo avvio.
for (const when of ['a ponte spento', 'col LOGO! non raggiungibile']) {
  test(`R3 all’avvio: LOGO! giù e B attiva, CHIUDI premuto ${when}: B seguita prima del controllo, trovata all’avvio, B non chiusa`, async t => {
    const { sim } = await setup(t);
    await sim.cycle(3); // riferimento CHIUDI salvato
    sim.service.dispose('Simulazione: ponte fermo.');
    sim.plc.online = false;
    openB(sim);
    if (when === 'a ponte spento') sim.plc.pressClose();
    sim.start();
    await sim.cycle(1);
    if (when !== 'a ponte spento') sim.plc.pressClose();
    await sim.cycle(1);
    assert.match(ponteLog(sim), /Lavorazione B attiva sul gestionale, ma manca una lettura PLC valida: attendo prima di seguirla/);
    sim.plc.online = true;
    await sim.cycle(8);
    const log = ponteLog(sim);
    const followedAt = log.search(/Lavorazione B seguita/);
    const foundAt = log.search(/Richiesta di chiusura n\. 1 trovata all'avvio/);
    assert.ok(followedAt >= 0 && foundAt > followedAt, 'B seguita prima del primo controllo del pulsante, come nella 1.4.6');
    assert.match(log, /la lavorazione B è seguita solo da questo avvio, quindi NON viene chiusa/);
    assert.doesNotMatch(log, IGNORED);
    assert.equal(sim.service.store.session('B')?.status, 'attiva');
    assert.equal(sim.gestionale.closures.length, 0);
    assert.equal(sim.plc.ack, 0);
  });
}

test('R3: LOGO! giù per tutta la prima lettura, poi CHIUDI premuto durante una seconda lettura: richiesta normale, B chiusa', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3); // riferimento CHIUDI salvato
  sim.service.dispose('Simulazione: ponte fermo.');
  sim.plc.online = false;
  sim.start();
  await sim.cycle(1, 1100); // prima lettura del gestionale finita senza nessuna lettura del LOGO!
  assert.equal(sim.service.firstSyncDone, true);
  assert.equal(sim.service.closeChecked, false, 'pulsante mai guardato in questo avvio');
  rec.control.hangGet = true;
  openB(sim);
  sim.advance(1100);
  await sim.service.cycle();
  assert.ok(sim.service.inFlight.sync, 'seconda lettura in corso');
  sim.plc.online = true;
  await cyclesNoWait(sim, 2);
  sim.plc.pressClose(); // a ponte acceso
  await cyclesNoWait(sim, 2);
  await releaseRead(sim, rec);
  await sim.cycle(6);
  assert.doesNotMatch(ponteLog(sim), /trovata all'avvio/);
  assert.equal(sim.service.store.session('B')?.status, 'chiusa', 'B chiusa');
});

test('R3: arresto durante l’attesa con CHIUDI premuto: la pressione resta per il riavvio e chiude B, già seguita prima dello spegnimento', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3);
  await startHeldRead(sim, rec);
  await cartonsWhileWaiting(sim, 4);
  sim.plc.pressClose();
  await cartonsWhileWaiting(sim, 2);
  const service = sim.service;
  const run = service.run();
  let runDone = false;
  run.then(() => { runDone = true; });
  const stopped = service.stop(run);
  for (let i = 0; i < 2000 && !runDone; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(runDone, true, 'ciclo finito, arresto in attesa della lettura');
  rec.release(); // la risposta con B arriva durante l'arresto: B seguita nell'archivio
  await stopped;
  assert.equal(service.store, null, 'archivio chiuso');
  const before = readFileSync(join(sim.service.dataDir, 'log', 'ponte.log'), 'utf8');
  assert.doesNotMatch(before, IGNORED, 'la pressione non è stata consumata');
  sim.start();
  await sim.cycle(8);
  const log = ponteLog(sim);
  assert.match(log, /Richiesta di chiusura n\. 1 trovata all'avvio/);
  assert.equal(sim.service.store.session('B').status, 'chiusa', 'B, seguita prima dello spegnimento, chiusa');
  assert.equal(sim.gestionale.closures.at(-1)?.cartons, 6, 'con i cartoni dell’attesa');
});

test('A1: contatore azzerato durante l’attesa (CHIUDI invariato): B parte dal contatore attuale, nessun parziale inventato', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3);
  await startHeldRead(sim, rec);
  await cartonsWhileWaiting(sim, 4);
  setCumulative(sim, 100);
  await cartonsWhileWaiting(sim, 3);
  await releaseRead(sim, rec);
  const session = sim.service.store.openSession();
  assert.equal(session?.id, 'B');
  assert.equal(session.baseline, 103);
  assert.equal(sim.service.status().lavorazione.cartoni, 0);
  assert.match(ponteLog(sim), /Lavorazione B: baseline dal contatore attuale \(contatore azzerato/);
});

test('A1: salto scartato durante l’attesa: B parte dal contatore attuale', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3);
  await startHeldRead(sim, rec);
  await cartonsWhileWaiting(sim, 3);
  const before = sim.plc.cumulative;
  setCumulative(sim, before + 10_000);
  sim.advance(250);
  await sim.service.cycle();
  assert.match(ponteLog(sim), /Lettura del contatore scartata \(salto-eccessivo\)/);
  await releaseRead(sim, rec);
  const session = sim.service.store.openSession();
  assert.equal(session?.id, 'B');
  assert.equal(session.baseline, before, 'baseline dall’ultimo valore valido, non dalla partenza della lettura');
  assert.equal(sim.service.status().lavorazione.cartoni, 0);
});

test('A1: contatore sospeso alla partenza della lettura (lettura del PLC scartata in quel ciclo): B parte dal contatore attuale', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle();
  sim.gestionale.openSession({ id: 'A', productCode: 'SIM-A', lotCode: 'LOTTO-A', startedAt: new Date(sim.clock.t).toISOString() });
  await sim.cycle(1, 1100);
  const high = sim.plc.cumulative;
  setCumulative(sim, high - 10); // diminuito: A «da verificare», conteggio sospeso
  await sim.cycle();
  assert.equal(sim.service.store.session('A').status, 'da-verificare');
  sim.gestionale.activeSession = null;
  await sim.cycle(1, 1100); // A non più attiva: non seguita, il contatore resta sospeso fino alla lettura seguente
  assert.equal(sim.service.store.openSession(), null);
  assert.equal(sim.service.counter.suspended, true);
  // Nel ciclo che avvia la lettura sospesa il dato del PLC viene scartato: il contatore è ancora sospeso.
  const service = sim.service;
  const read = service.plc.read.bind(service.plc);
  service.plc.read = async () => { service.plc.read = read; throw Object.assign(new Error('Letture discordanti (prova).'), { code: 'PLC_DATA' }); };
  await startHeldRead(sim, rec);
  assert.equal(service.counter.suspended, true);
  // Alla prima lettura buona il cumulativo è già tornato sopra il valore di prima della diminuzione: solo lo stato sospeso
  // dice che quel valore non è un riferimento valido.
  sim.cartons(15);
  assert.ok(sim.plc.cumulative > high);
  await cyclesNoWait(sim, 3);
  await releaseRead(sim, rec);
  assert.equal(service.store.openSession()?.id, 'B');
  assert.equal(service.store.openSession().baseline, sim.plc.cumulative);
  assert.equal(service.status().lavorazione.cartoni, 0);
});

test('A1: superamento del limite del contatore (modulo) durante l’attesa: è un passo normale, i 27 cartoni sono di B come nella 1.4.6', async t => {
  const { sim, rec } = await setup(t, { ...SLOW, cumulative: 2 ** 32 - 10 });
  await sim.cycle(3);
  const atStart = await startHeldRead(sim, rec);
  assert.equal(atStart, 2 ** 32 - 10);
  await cartonsWhileWaiting(sim, 27);
  assert.equal(sim.plc.cumulative, 17, 'il contatore ha superato il limite durante l’attesa');
  assert.match(ponteLog(sim), /Superamento del limite del contatore|non attribuiti/);
  await releaseRead(sim, rec);
  const session = sim.service.store.openSession();
  assert.equal(session?.id, 'B');
  assert.equal(session.baseline, atStart, 'baseline della partenza della lettura, anche se più alta dell’ultimo valore');
  assert.equal(sim.service.status().lavorazione.cartoni, 27);
  assert.deepEqual(session.anomalies, []);
  assert.doesNotMatch(ponteLog(sim), /baseline dal contatore attuale|salto-eccessivo|contatore-diminuito/);
  // Il conteggio continua e la chiusura porta tutti i cartoni.
  sim.cartons(3);
  await sim.cycle(2);
  sim.plc.pressClose();
  await sim.cycle(6);
  assert.equal(sim.service.store.session('B').status, 'chiusa');
  assert.equal(sim.gestionale.closures.at(-1)?.cartons, 30);
});

test('A1: LOGO! che non risponde proprio nel ciclo in cui arriva la risposta: B seguita con la baseline della partenza, i cartoni dell’attesa contano', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3);
  const atStart = await startHeldRead(sim, rec);
  await cartonsWhileWaiting(sim, 27);
  sim.plc.online = false;
  sim.advance(250);
  await sim.service.cycle();
  assert.equal(sim.service.conditions.plc, false, 'lettura del LOGO! non riuscita in questo ciclo');
  await releaseRead(sim, rec);
  assert.equal(sim.service.store.openSession()?.id, 'B', 'seguita subito, senza aspettare il LOGO!');
  assert.doesNotMatch(ponteLog(sim), /manca una lettura PLC valida/);
  sim.plc.online = true;
  await sim.cycle(8);
  const session = sim.service.store.openSession();
  assert.equal(session?.id, 'B');
  assert.equal(session.baseline, atStart);
  assert.equal(sim.service.status().lavorazione.cartoni, 27);
  assert.deepEqual(session.anomalies, []);
});

test('A1: LOGO! che non risponde quando arriva la risposta e contatore azzerato al ritorno: B «da verificare», nessun cartone inventato', async t => {
  const { sim, rec } = await setup(t, SLOW);
  await sim.cycle(3);
  await startHeldRead(sim, rec);
  await cartonsWhileWaiting(sim, 5);
  sim.plc.online = false;
  sim.advance(250);
  await sim.service.cycle();
  await releaseRead(sim, rec);
  assert.equal(sim.service.store.openSession()?.id, 'B');
  setCumulative(sim, 3); // il LOGO! torna azzerato
  sim.plc.online = true;
  await sim.cycle(4);
  assert.equal(sim.service.store.session('B').status, 'da-verificare');
  assert.equal(sim.service.status().lavorazione.cartoni, 5, 'conteggio sospeso all’ultimo valore valido');
});

// Distanza minima (b): una risposta riuscita senza heartbeatGapMs la riporta a «non dichiarata» (6000 ms).
test('heartbeatGapMs torna non dichiarato se una risposta riuscita non lo porta più (heartbeat e lettura)', async t => {
  const { sim, rec } = await setup(t);
  await followed(sim);
  assert.equal(sim.service.heartbeatFloorMs, 1100);
  sim.gestionale.heartbeatGate = 'vecchio'; // il gestionale smette di dichiararlo
  // Solo heartbeat (letture sospese, nessuna risposta): la risposta al heartbeat senza heartbeatGapMs lo riporta a null.
  rec.control.hangGet = true;
  const from = rec.heartbeats().length;
  sim.cartons(1);
  for (let i = 0; i < 8; i++) { sim.advance(250); await sim.service.cycle(); await sim.service.inFlight.heartbeat; }
  assert.ok(rec.heartbeats().length > from, 'heartbeat inviato');
  assert.equal(sim.service.heartbeatGapMs, null);
  assert.equal(sim.service.heartbeatFloorMs, 6000);
  rec.release();
  await sim.service.settle();
  // Solo una lettura (nessun heartbeat): anche la sua risposta senza heartbeatGapMs lo riporta a null.
  sim.service.heartbeatGapMs = 1000;
  const hb = rec.heartbeats().length;
  const gets = rec.gets().length;
  await sim.cycle(1, 1100);
  assert.equal(rec.heartbeats().length, hb, 'nessun heartbeat in questo ciclo');
  assert.equal(rec.gets().length, gets + 1, 'una lettura');
  assert.equal(sim.service.heartbeatGapMs, null);
});

// A3: durante l'arresto una lettura ancora in corso non fa partire una stampa nuova.
const ZPL = '^XA\r\n^FT1023,180^A0I,48,48^FH\\^CI28^FD28/11/2027^FS^CI27\r\n^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27\r\n^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27\r\n^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27\r\n^PQ1,0,1,Y^XZ\r\n';
test('A3: lettura con un invio di etichetta che arriva durante l’arresto: nessuna stampa nuova', async t => {
  const templatesDir = mkdtempSync(join(tmpdir(), 'ponte-veloce-modelli-'));
  writeFileSync(join(templatesDir, 'PROVA__ARRESTO.zpl'), ZPL, 'utf8');
  t.after(() => rmSync(templatesDir, { recursive: true, force: true }));
  const calls = [];
  const labelSender = async ({ action }) => { calls.push(action); return { ok: true, message: action === 'Stato' ? 'PRONTA' : 'INVIATA' }; };
  const dataDir = mkdtempSync(join(tmpdir(), 'ponte-veloce-test-'));
  const ref = {};
  const rec = recordingFetch(ref);
  const sim = await createSimulation({ dataDir, labelSender, fetchImpl: rec.fetchImpl,
    patch: c => ({ ...c, server: { ...c.server, timeoutMs: 60_000 }, printer: { mode: 'automatica', templatesDir, queue: 'TERMICO PROVA' } }) });
  ref.sim = sim;
  sim.start();
  t.after(async () => { rec.release(); await sim.close(); rmSync(dataDir, { recursive: true, force: true }); });
  await sim.cycle(2);
  const job = { id: 'B:1', kind: 'avvio', at: new Date().toISOString(), notAfter: new Date(Date.now() + 600_000).toISOString(), ident: '63/1' };
  sim.gestionale.openSession({ id: 'B', productCode: 'SIM-B', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(),
    label: { templateId: 'prova', status: 'ok', zplFile: 'PROVA__ARRESTO.zpl', zplSha256: createHash('sha256').update(ZPL, 'utf8').digest('hex'),
      lotText: '261128', expiryText: '28/11/2027', ident: '63/1', auto: true, job } });
  rec.control.hangGet = true;
  sim.advance(1100);
  await sim.service.cycle();
  assert.ok(sim.service.inFlight.sync, 'lettura con l’invio di etichetta in corso');
  const service = sim.service;
  const run = service.run();
  let runDone = false;
  run.then(() => { runDone = true; });
  const stopped = service.stop(run);
  // La risposta arriva dopo la fine del ciclo, mentre l'arresto aspetta la rete (attesa dell'evento, non di un tempo fisso).
  for (let i = 0; i < 2000 && !runDone; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(runDone, true, 'ciclo finito, arresto in attesa della rete');
  assert.ok(service.inFlight.sync, 'lettura ancora in corso');
  rec.release();
  await stopped;
  await new Promise(r => setTimeout(r, 50));
  assert.equal(service.store, null, 'archivio chiuso');
  assert.deepEqual(calls.filter(a => a === 'Invia'), [], 'nessun invio alla stampante durante l’arresto');
});

test('A1 all’avvio: CHIUDI premuto a ponte spento e prima lettura lenta: Y non chiusa e i cartoni dell’attesa sono di Y', async t => {
  const { sim, rec } = await setup(t, { patch: c => ({ ...c, server: { ...c.server, timeoutMs: 60_000 } }) });
  await sim.cycle(3);
  await restartWithHeldGet(sim, rec, { pressWhileOff: true });
  await cyclesNoWait(sim, 1);
  await cartonsWhileWaiting(sim, 6);
  await releaseRead(sim, rec);
  await sim.cycle(6, 250);
  assert.match(ponteLog(sim), /la lavorazione Y è seguita solo da questo avvio, quindi NON viene chiusa/);
  assert.equal(sim.service.store.openSession()?.id, 'Y');
  assert.equal(sim.service.status().lavorazione.cartoni, 6);
});

test('A1 all’avvio: CHIUDI premuto a ponte acceso durante la prima lettura lenta: Y chiusa con i cartoni dell’attesa', async t => {
  const { sim, rec } = await setup(t, { patch: c => ({ ...c, server: { ...c.server, timeoutMs: 60_000 } }) });
  await sim.cycle(3);
  await restartWithHeldGet(sim, rec);
  await cyclesNoWait(sim, 1);
  await cartonsWhileWaiting(sim, 6);
  sim.plc.pressClose();
  await cyclesNoWait(sim, 2);
  await releaseRead(sim, rec);
  await sim.cycle(6, 250);
  assert.equal(sim.service.store.session('Y')?.status, 'chiusa');
  assert.equal(sim.gestionale.closures.at(-1)?.cartons, 6);
});
