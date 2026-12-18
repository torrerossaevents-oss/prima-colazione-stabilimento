import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createSimulation } from '../core/sim-harness.mjs';
import { loadPlantConfig, validateServiceConfig } from '../core/config.mjs';
import { RotatingLog } from '../core/log.mjs';

async function setup(t, options = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ponte-service-test-'));
  const sim = await createSimulation({ dataDir, ...options });
  sim.start();
  t.after(async () => { await sim.close(); rmSync(dataDir, { recursive: true, force: true }); });
  return { sim, dataDir, log: () => readFileSync(join(dataDir, 'log', 'ponte.log'), 'utf8'), status: () => JSON.parse(readFileSync(join(dataDir, 'stato.json'), 'utf8')) };
}

async function openRemote(sim, id, productCode = `SIM-${id}`) {
  sim.gestionale.openSession({ id, productCode, lotCode: `LOTTO-${id}`, startedAt: new Date(sim.clock.t).toISOString() });
  await sim.cycle(1, 1100); // oltre syncMs
  assert.equal(sim.service.store.openSession()?.id, id, `lavorazione ${id} seguita`);
}

async function closeWithButton(sim) {
  sim.plc.pressClose();
  await sim.cycle(1, 100);
  await sim.cycle(1, 600); // sensori liberi e stabili oltre 500 ms
}

test('protocollo di chiusura: attesa sensori liberi, transazione locale, riscontro, nuova baseline, pressione ripetuta ignorata', async t => {
  const { sim, log } = await setup(t);
  await sim.cycle();
  await openRemote(sim, 'A');
  const baseline = sim.service.store.openSession().baseline;
  sim.cartons(199);
  await sim.cycle();
  // Ultimo cartone fermo tra i sensori mentre si preme il pulsante.
  sim.plc.sequence([['10', 60], ['11', 60]]);
  sim.plc.pressClose();
  await sim.cycle(3, 400);
  assert.equal(sim.service.store.openSession().id, 'A', 'nessuna chiusura con sensori occupati');
  assert.equal(sim.plc.ack, 0, 'nessun riscontro prima del salvataggio');
  sim.plc.sequence([['01', 60], ['00', 60]]);
  await sim.cycle(1, 100);
  assert.equal(sim.service.store.openSession().id, 'A', 'sensori liberi ma non ancora stabili');
  await sim.cycle(1, 600);
  const closed = sim.service.store.session('A');
  assert.equal(closed.status, 'chiusa');
  assert.equal(closed.cartons, 200);
  assert.equal(closed.closeRequestId, `linea-simulazione-1-${baseline}`);
  assert.equal(sim.plc.ack, 1, 'riscontro della stessa richiesta scritto dopo il salvataggio');
  assert.equal(sim.gestionale.closures.length, 1);
  assert.equal(sim.gestionale.closures[0].cartons, 200);
  // Stesso valore del pulsante letto di nuovo: nessuna seconda chiusura.
  await sim.cycle(5, 600);
  assert.equal(sim.service.store.events().filter(e => e.type === 'session.close').length, 1);
  // Nuova lavorazione: parte dalla nuova baseline con parziale 0.
  await openRemote(sim, 'B');
  assert.equal(sim.service.store.openSession().baseline, baseline + 200);
  // Pressione senza lavorazione seguita: ignorata e senza riscontro.
  sim.cartons(150);
  await closeWithButton(sim);
  assert.equal(sim.service.store.session('B').cartons, 150);
  sim.plc.pressClose();
  await sim.cycle(2, 600);
  assert.equal(sim.plc.ack, 2, 'la terza pressione (senza lavorazione) non riceve riscontro');
  assert.match(log(), /senza lavorazione seguita: ignorata/);
});

test('writesEnabled false: chiusura salvata e trasmessa, nessuna scrittura Modbus', async t => {
  const { sim, log } = await setup(t, { patch: c => ({ ...c, plc: { ...c.plc, writesEnabled: false } }) });
  await sim.cycle();
  await openRemote(sim, 'A');
  sim.cartons(10);
  await closeWithButton(sim);
  assert.equal(sim.service.store.session('A').cartons, 10);
  assert.equal(sim.plc.server.requests.filter(r => r.fn === 6 || r.fn === 16).length, 0);
  assert.match(log(), /Scritture disabilitate/);
});

test('Internet assente: nessuna nuova lavorazione offline; quella identificata continua e la chiusura va in coda', async t => {
  const { sim, log, status } = await setup(t);
  await sim.cycle();
  // Il gestionale apre A mentre il ponte non lo raggiunge: il ponte non apre nulla offline.
  sim.gestionale.offline = true;
  sim.gestionale.openSession({ id: 'A', productCode: 'SIM-A', lotCode: 'L-A' });
  await sim.cycle(3, 1100);
  assert.equal(sim.service.store.openSession(), null);
  sim.cartons(5);
  await sim.cycle();
  assert.match(log(), /5 cartoni contati dal PLC senza lavorazione seguita/);
  sim.gestionale.offline = false;
  await sim.cycle(1, 1100);
  assert.equal(sim.service.store.openSession().id, 'A');
  sim.cartons(100);
  await sim.cycle();
  sim.gestionale.offline = true;
  sim.cartons(100);
  await sim.cycle(2, 1100);
  assert.equal(status().gestionale.raggiungibile, false);
  assert.equal(status().lavorazione.cartoni, 200, 'la lavorazione già identificata continua');
  await closeWithButton(sim);
  assert.equal(sim.service.store.session('A').status, 'chiusa');
  assert.equal(sim.service.store.counts()['in-coda'], 1);
  assert.equal(sim.gestionale.closures.length, 0);
  sim.gestionale.offline = false;
  sim.advance(60_000); // oltre l'attesa dei ritentativi
  await sim.cycle(1, 1100);
  assert.equal(sim.service.store.counts().confermato, 1);
  assert.equal(sim.gestionale.closures[0].cartons, 200);
  assert.match(log(), /Internet o gestionale non raggiungibile/);
  assert.match(log(), /Gestionale di nuovo raggiungibile/);
});

test('LAN/PLC non raggiungibile: nessuna stima; alla ripresa il cumulativo assoluto include i cartoni contati dal PLC', async t => {
  const { sim, log, status } = await setup(t);
  await sim.cycle();
  await openRemote(sim, 'A');
  sim.cartons(20);
  await sim.cycle();
  sim.plc.online = false;
  sim.cartons(30); // il PLC continua a contare
  await sim.cycle(2);
  assert.equal(status().plc.raggiungibile, false);
  assert.equal(status().lavorazione.cartoni, 20, 'nessuna quantità stimata durante l’interruzione');
  sim.plc.online = true;
  await sim.cycle();
  assert.equal(status().lavorazione.cartoni, 50);
  assert.match(log(), /LAN\/PLC non raggiungibile/);
  assert.match(log(), /PLC di nuovo raggiungibile/);
});

test('PLC riavviato: con ritenzione nessuna anomalia; senza ritenzione «da verificare», nessuna quantità fabbricata', async t => {
  const { sim, log } = await setup(t);
  await sim.cycle();
  await openRemote(sim, 'A');
  sim.cartons(30);
  await sim.cycle();
  sim.plc.reboot({ retentive: true });
  sim.cartons(5);
  await sim.cycle();
  assert.equal(sim.service.store.openSession().status, 'attiva');
  sim.plc.reboot({ retentive: false });
  sim.cartons(10);
  await sim.cycle(2);
  const open = sim.service.store.openSession();
  assert.equal(open.status, 'da-verificare');
  assert.deepEqual(open.anomalies, ['contatore-diminuito']);
  assert.equal(sim.service.status().lavorazione.cartoni, 35);
  // Il contatore richieste è ripartito da 0: la prima pressione dopo il riavvio vale 1.
  await closeWithButton(sim);
  const closed = sim.service.store.session('A');
  assert.equal(closed.cartons, 35);
  assert.ok(closed.anomalies.includes('contatore-diminuito'));
  assert.equal(sim.gestionale.closures[0].cartons, 35);
  assert.deepEqual(sim.gestionale.closures[0].anomalies, ['contatore-diminuito']);
  assert.equal(sim.service.counter.baseline, sim.plc.cumulative, 'nuova baseline dal valore attuale del PLC');
  assert.match(log(), /PLC riavviato senza ritenzione/);
});

test('PC riavviato: ripresa da SQLite di lavorazione, baseline e coda; nessun doppio conteggio', async t => {
  const { sim, log } = await setup(t);
  await sim.cycle();
  await openRemote(sim, 'A');
  sim.cartons(70);
  await sim.cycle();
  sim.gestionale.offline = true;
  sim.cartons(10);
  await sim.cycle();
  sim.restart();
  sim.cartons(20); // prodotti mentre il PC era spento
  await sim.cycle();
  assert.equal(sim.service.status().lavorazione.cartoni, 100);
  await closeWithButton(sim);
  sim.restart();
  assert.equal(sim.service.store.counts()['in-coda'], 1, 'evento ancora in coda dopo il riavvio');
  sim.gestionale.offline = false;
  sim.advance(60_000);
  await sim.cycle(1, 1100);
  assert.equal(sim.gestionale.closures.length, 1);
  assert.equal(sim.gestionale.closures[0].cartons, 100);
  assert.match(log(), /Ripresa dall'archivio locale/);
});

/** Ponte spento senza altro salvataggio (come un PC spento o un processo terminato). */
function stopBridge(sim) { sim.service.dispose('Simulazione: ponte spento.'); }

test('CHIUDI premuto a ponte spento con lavorazione già seguita: chiusa alla ripartenza (a)', async t => {
  const { sim, log } = await setup(t);
  await sim.cycle();
  await openRemote(sim, 'A');
  sim.cartons(40);
  await sim.cycle();
  stopBridge(sim);
  sim.cartons(5);          // ultimi cartoni passati a ponte spento
  sim.plc.pressClose();    // CHIUDI premuto a ponte spento
  sim.start();
  await sim.cycle(1, 1100);
  await sim.cycle(1, 600); // sensori liberi e stabili
  const closed = sim.service.store.session('A');
  assert.equal(closed.status, 'chiusa', 'la lavorazione seguita prima dello spegnimento viene chiusa');
  assert.equal(closed.cartons, 45);
  await sim.cycle(1, 1100);
  assert.equal(sim.gestionale.closures.length, 1);
  assert.equal(sim.gestionale.closures[0].cartons, 45);
  assert.match(log(), /trovata all'avvio/);
  assert.doesNotMatch(log(), /NON viene chiusa/);
});

test('CHIUDI premuto a ponte spento e lavorazione nuova trovata all’avvio: NON chiusa (b)', async t => {
  const { sim, log } = await setup(t);
  await sim.cycle();
  await openRemote(sim, 'A');
  sim.cartons(30);
  await closeWithButton(sim);
  await sim.cycle(1, 1100);
  assert.equal(sim.gestionale.closures.length, 1, 'A chiusa normalmente');
  stopBridge(sim);
  // A ponte spento: si avvia la lavorazione successiva nel gestionale e qualcuno preme CHIUDI.
  sim.gestionale.openSession({ id: 'N', productCode: 'SIM-014', lotCode: '261127', startedAt: new Date(sim.clock.t).toISOString() });
  sim.plc.pressClose();
  const ackBefore = sim.plc.ack;
  sim.start();
  await sim.cycle(1, 1100); // segue N e trova la richiesta in sospeso nello stesso ciclo
  await sim.cycle(3, 600);
  assert.equal(sim.service.store.openSession()?.id, 'N', 'la lavorazione nuova resta aperta e seguita');
  assert.equal(sim.service.store.session('N').status, 'attiva');
  assert.equal(sim.gestionale.closures.length, 1, 'nessuna chiusura con 0 cartoni inviata al gestionale');
  assert.equal(sim.plc.ack, ackBefore, 'nessun riscontro al PLC per la richiesta ignorata');
  assert.match(log(), /fatta mentre il ponte era spento: la lavorazione N è seguita solo da questo avvio, quindi NON viene chiusa/);
  // Una nuova pressione, con il ponte acceso, chiude N normalmente.
  sim.cartons(12);
  await closeWithButton(sim);
  assert.equal(sim.service.store.session('N').status, 'chiusa');
  assert.equal(sim.service.store.session('N').cartons, 12);
  await sim.cycle(1, 1100);
  assert.equal(sim.gestionale.closures.length, 2);
  assert.equal(sim.gestionale.closures[1].cartons, 12);
});

test('orologio del PC che torna indietro: le letture del contatore non si bloccano', async t => {
  const { sim, log } = await setup(t);
  await sim.cycle();
  await openRemote(sim, 'A');
  sim.cartons(10);
  await sim.cycle();
  const realNow = sim.service.now;
  sim.service.now = () => realNow() - 3_600_000;
  sim.cartons(5);
  await sim.cycle(3);
  assert.equal(sim.service.status().lavorazione.cartoni, 15);
  assert.equal(log().match(/Orologio del PC tornato indietro/g).length, 1, 'avviso registrato una sola volta');
});

test('un solo servizio per archivio; stato JSON scritto per la diagnosi', async t => {
  const { sim, dataDir, status } = await setup(t);
  assert.throws(() => sim.start(), /già in esecuzione/);
  await sim.cycle();
  const s = status();
  assert.equal(s.tipo, 'SIMULAZIONE');
  assert.equal(s.plc.raggiungibile, true);
  assert.ok(s.ultimoHeartbeatInviato);
  assert.ok(!JSON.stringify(s).includes('pcd_'), 'nessun token nel file di stato');
  assert.ok(readdirSync(dataDir).includes('ponte.lock'));
});

test('modalità impianto: rifiuta configurazione incompleta, mappa non confermata o token assente', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ponte-config-test-'));
  try {
    const example = fileURLToPath(new URL('../ponte.config.example.json', import.meta.url));
    const local = join(dir, 'ponte.local.json');
    copyFileSync(example, local);
    assert.throws(() => loadPlantConfig(local), /mapConfirmed/);
    const parsed = JSON.parse(readFileSync(example, 'utf8'));
    for (const path of ['line', 'server.baseUrl', 'plc.host', 'plc.unitId', 'plc.pollIntervalMs', 'plc.counter.address', 'plc.counter.wordOrder',
      'plc.counter.modulo', 'plc.counter.maxStepPerSecond', 'plc.sensors.address', 'plc.closeRequest.address', 'plc.closeAck.address', 'close.sensorsFreeStableMs']) {
      const keys = path.split('.');
      let node = parsed; for (const key of keys.slice(0, -1)) node = node[key];
      assert.equal(node[keys.at(-1)], null, `${path} deve essere null nel modello`);
    }
    assert.equal(parsed.plc.writesEnabled, false);
    const complete = { ...parsed, mapConfirmed: true, line: 'linea-1', server: { baseUrl: 'https://gestionale.example' },
      plc: { ...parsed.plc, host: '192.168.0.50', unitId: 1, pollIntervalMs: 1000,
        counter: { functionCode: 3, address: 0, wordOrder: 'BE', modulo: 2 ** 32, maxStepPerSecond: 5 },
        sensors: { functionCode: 3, address: 2 }, closeRequest: { functionCode: 3, address: 3 }, closeAck: { functionCode: 6, address: 4 } },
      close: { sensorsFreeStableMs: 2000 } };
    writeFileSync(local, JSON.stringify(complete));
    assert.throws(() => loadPlantConfig(local), /Token del dispositivo assente/);
    writeFileSync(join(dir, 'token.local.json'), JSON.stringify({ token: 'non-valido' }));
    assert.throws(() => loadPlantConfig(local), /non valido/);
    writeFileSync(join(dir, 'token.local.json'), JSON.stringify({ token: 'pcd_' + 'x'.repeat(43) }));
    assert.equal(loadPlantConfig(local).config.plc.writesEnabled, false);
    for (const bad of [{ plc: { ...complete.plc, host: '127.0.0.1' } }, { plc: { ...complete.plc, host: '8.8.8.8' } },
      { server: { baseUrl: 'http://gestionale.example' } }, { plc: { ...complete.plc, writesEnabled: 'true' } }, { mode: 'simulazione' }]) {
      writeFileSync(local, JSON.stringify({ ...complete, ...bad }));
      assert.throws(() => loadPlantConfig(local), /Configurazione incompleta/);
    }
    assert.throws(() => validateServiceConfig({ ...complete, plc: { ...complete.plc, host: '127.0.0.1' } }), /plc.host/);
    const cli = fileURLToPath(new URL('../service.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [cli, '--impianto', '--config', example], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /non parte/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('log con rotazione per dimensione: al massimo N file, ciascuno entro il limite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ponte-log-test-'));
  try {
    const log = new RotatingLog({ dir, maxBytes: 10_000, files: 5, now: () => 0 });
    for (let i = 0; i < 2000; i++) log.write('INFO', `riga ${i} ${'x'.repeat(40)}`);
    const files = readdirSync(dir).sort();
    assert.deepEqual(files, ['ponte.1.log', 'ponte.2.log', 'ponte.3.log', 'ponte.4.log', 'ponte.log']);
    for (const file of files) assert.ok(statSync(join(dir, file)).size <= 10_000);
    assert.match(readFileSync(join(dir, 'ponte.log'), 'utf8'), /riga 1999/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- G4-3: «Ultima etichetta» nel servizio (chiave printer.lastLabelStop), simulazione completa ----------------------

const PROVA_ZPL = '^XA\r\n^PW1181\r\n^FT1100,900^A0I,60,60^FH\\^CI28^FDCORNETTO PROVA^FS^CI27\r\n^SLS,5^SO2,0,0,1,0,0,0\r\n^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27\r\n^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27\r\n^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27\r\n^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27\r\n^PQ1,0,1,Y^XZ\r\n';
async function setupStop(t, { key = true, sender, extra = {} } = {}) { // key 'assente' = chiave non scritta
  const { createHash } = await import('node:crypto');
  const templatesDir = mkdtempSync(join(tmpdir(), 'ponte-modelli-pausa-'));
  writeFileSync(join(templatesDir, 'PROVA__CORNETTO.zpl'), PROVA_ZPL, 'utf8');
  t.after(() => rmSync(templatesDir, { recursive: true, force: true }));
  const sha = createHash('sha256').update(Buffer.from(PROVA_ZPL, 'utf8')).digest('hex');
  const calls = [];
  const labelSender = sender ?? (async ({ action, command, file }) => { if (action !== 'Stato') calls.push(action === 'Comando' ? `Comando ${command}` : `Invia ${file.split(/[\\/]/).pop()}`); return { ok: true, message: action === 'Stato' ? 'PRONTA' : 'INVIATA 900 byte' }; });
  const env = await setup(t, { labelSender, patch: c => ({ ...c, printer: { mode: 'automatica', templatesDir, queue: 'TERMICO PROVA', ...(key === 'assente' ? {} : { lastLabelStop: key }), ...extra } }) });
  const label = (sid, n) => ({ templateId: 'prova', status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: sha, lotText: '261214', expiryText: '14/12/2027', ident: `${n}/${sid}`, auto: true,
    job: n ? { id: `${sid}:${n}`, kind: 'avvio', at: new Date().toISOString(), notAfter: new Date(Date.now() + 600_000).toISOString(), ident: `${n}/${sid}` } : null });
  // Le ore di labelStop sono in ora del gestionale: il gestionale finto risponde con l'ora vera.
  const stop = (sid, extraStop = {}) => ({ id: `${sid}:u1`, sessionId: sid, at: new Date().toISOString(), notAfter: new Date(Date.now() + 120_000).toISOString(), cancelled: false, next: null, ...extraStop });
  const settle = async () => { const p = env.sim.service.printer; for (let i = 0; i < 400 && (p.busy || p.checking || p.queue.length); i++) { await p.idle; await new Promise(r => setTimeout(r, 5)); } };
  return { ...env, calls, label, stop, settle };
}

test('G4-3: chiave spenta = come il ponte 1.4.6: nessun comando, nessuna capability nel heartbeat, printer.halt null', async t => {
  const { sim, calls, label, stop, settle, status } = await setupStop(t, { key: 'assente' });
  await sim.cycle();
  sim.gestionale.openSession({ id: 'A', productCode: 'PROVA-A', lotCode: '261214', startedAt: new Date(sim.clock.t).toISOString(), label: label('A', 1) });
  await sim.cycle(1, 1100); await settle();
  sim.gestionale.activeSession.label = label('A', null); sim.gestionale.labelStop = stop('A');
  await sim.cycle(1, 1100); await settle();
  await sim.cycle(1, 31_000);
  const hb = sim.gestionale.heartbeats.at(-1);
  assert.equal('capabilities' in hb, false, 'nessun campo capabilities');
  assert.equal(hb.printer.halt, null);
  assert.deepEqual(calls, ['Invia A_1.zpl']);
  assert.equal(status().etichettatrice.pausaUltimaEtichetta, null);
  assert.equal(hb.bridgeVersion, (await import('../core/service.mjs')).BRIDGE_VERSION);
});

test('G4-3: chiave accesa: capability labelStop nel heartbeat; lo stop passa dalla stessa lettura; riavvio = nessun secondo ~PP (C6), ALLARME', async t => {
  const { sim, calls, label, stop, settle, status, log } = await setupStop(t);
  await sim.cycle();
  sim.gestionale.openSession({ id: 'A', productCode: 'PROVA-A', lotCode: '261214', startedAt: new Date(sim.clock.t).toISOString(), label: label('A', 1) });
  await sim.cycle(1, 1100); await settle();
  await sim.cycle(1, 31_000);
  assert.deepEqual(sim.gestionale.heartbeats.at(-1).capabilities, ['labelStop']);
  sim.cartons(10); await sim.cycle(1, 300);
  sim.gestionale.activeSession.label = label('A', null); sim.gestionale.labelStop = stop('A');
  await sim.cycle(1, 1100); await settle();
  assert.deepEqual(calls, ['Invia A_1.zpl', 'Comando Pausa']);
  assert.equal(status().etichettatrice.pausaUltimaEtichetta.state, 'in-pausa');
  await sim.cycle(1, 31_000);
  const hb = sim.gestionale.heartbeats.at(-1);
  assert.deepEqual([hb.printer.halt.stopId, hb.printer.halt.state], ['A:u1', 'in-pausa']);
  // Riavvio del PC durante la pausa: lo stop è già visto, la pausa si ricorda.
  sim.restart(); await sim.cycle(2, 1100); await settle();
  assert.deepEqual(calls, ['Invia A_1.zpl', 'Comando Pausa'], 'nessun secondo ~PP');
  assert.match(log(), /\[ALLARME\] Zebra in pausa dal \d\d\/\d\d\/\d{4} \d\d:\d\d per "Ultima etichetta": riparte al primo invio di un altro prodotto\./);
  // CHIUDI e avvio di B: etichetta di B, poi ~PS. Il conteggio di A non cambia.
  sim.plc.pressClose(); await sim.cycle(1, 100); await sim.cycle(1, 600);
  assert.equal(sim.service.store.session('A').cartons, 10);
  sim.gestionale.openSession({ id: 'B', productCode: 'PROVA-B', lotCode: '261214', startedAt: new Date(sim.clock.t).toISOString(), label: label('B', 1) });
  sim.gestionale.labelStop = stop('A', { next: { sessionId: 'B', source: 'device' } });
  await sim.cycle(1, 1100); await settle();
  assert.deepEqual(calls, ['Invia A_1.zpl', 'Comando Pausa', 'Invia B_1.zpl', 'Comando Ripresa']);
  assert.equal(sim.service.printer.status().halt.state, 'ripresa');
  await sim.cycle(1, 1100);
  assert.equal(status().etichettatrice.pausaUltimaEtichetta.state, 'ripresa', 'anche in stato.json al ciclo dopo');
});

test('G4-3: chiave non booleana = spenta con AVVISO, la stampa resta automatica; anteprima con la chiave = niente capability', async t => {
  const { sim, log } = await setupStop(t, { key: 'si' });
  await sim.cycle(1, 31_000);
  assert.match(log(), /\[AVVISO\] printer\.lastLabelStop non è true o false/);
  assert.equal(sim.service.printer.config.mode, 'automatica');
  assert.equal('capabilities' in sim.gestionale.heartbeats.at(-1), false);
  const other = await setupStop(t, { extra: { mode: 'anteprima' } });
  await other.sim.cycle(1, 31_000);
  assert.equal('capabilities' in other.sim.gestionale.heartbeats.at(-1), false);
  assert.match(other.log(), /«Ultima etichetta» accesa .*senza modalità automatica e coda configurata nessun comando parte/);
});

test('G4-3: un errore del comando di pausa non ferma il conteggio né la chiusura', async t => {
  const sender = async ({ action }) => { if (action === 'Comando') throw new Error('PowerShell PROVA non parte'); return { ok: true, message: action === 'Stato' ? 'PRONTA' : 'INVIATA 900 byte' }; };
  const { sim, label, stop, settle, log } = await setupStop(t, { sender });
  await sim.cycle();
  sim.gestionale.openSession({ id: 'A', productCode: 'PROVA-A', lotCode: '261214', startedAt: new Date(sim.clock.t).toISOString(), label: label('A', 1) });
  await sim.cycle(1, 1100); await settle();
  sim.gestionale.activeSession.label = label('A', null); sim.gestionale.labelStop = stop('A');
  sim.cartons(25);
  await sim.cycle(1, 1100); await settle();
  assert.equal(sim.service.printer.status().halt.state, 'incerta', 'errore imprevisto del comando: esito incerto');
  sim.plc.pressClose(); await sim.cycle(1, 100); await sim.cycle(1, 600);
  assert.deepEqual([sim.service.store.session('A').status, sim.service.store.session('A').cartons], ['chiusa', 25]);
  assert.doesNotMatch(log(), /Ciclo non completato/);
});

test('G4-3: createSimulation con serverUrl, fetchImpl, token e linea (catena intera di G4-4); senza opzioni come prima', async t => {
  const { FakeGestionale } = await import('../core/sim-gestionale.mjs');
  const { SIM_LINE, SIM_TOKEN } = await import('../core/sim-harness.mjs');
  const token = 'pcd_PROVA_TOKEN_DEL_DISPOSITIVO_CREATO_DALLA_PROVA';
  const server = new FakeGestionale({ token, line: 'linea-1' });
  const serverUrl = await server.listen();
  t.after(() => server.close());
  let fetched = 0;
  const fetchImpl = (url, init) => { fetched++; return fetch(url, init); };
  const { sim } = await setup(t, { serverUrl, fetchImpl, token, line: 'linea-1' });
  assert.equal(sim.gestionale, null, 'nessun gestionale finto con serverUrl');
  assert.equal(sim.config.line, 'linea-1');
  server.openSession({ id: 'S1', productCode: 'PROVA-1', lotCode: '261214', startedAt: new Date(sim.clock.t).toISOString() });
  await sim.cycle(2, 1100);
  assert.ok(fetched > 0, 'le richieste passano da fetchImpl');
  assert.equal(sim.service.store.openSession()?.id, 'S1', 'token e linea riconosciuti dal server');
  const plain = await setup(t);
  assert.ok(plain.sim.gestionale, 'senza opzioni: gestionale finto come prima');
  assert.equal(plain.sim.config.line, SIM_LINE);
  assert.equal(plain.sim.gestionale.token, SIM_TOKEN);
});
