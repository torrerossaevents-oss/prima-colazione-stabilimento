/**
 * Etichettatrice nel ponte (decisioni di Teo del 28/11/2026): una stampa per invio, mai dopo la scadenza,
 * mai con un modello diverso dal catalogo, mai il blocco con ^JUS; il conteggio non si ferma mai per la stampa.
 * Simulazione completa (PLC e gestionale finti), invio alla stampante finto. Modello PROVA inventato.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSimulation } from '../core/sim-harness.mjs';
import { validatePrinter } from '../core/config.mjs';

const TEMPLATE = '\uFEFF\x10CT~~CD,~CC^~CT~\r\n^XA~TA000~JSN^MTD^PR3,3~SD21^JUS^CI27^XZ\r\n^XA\r\n^MMT\r\n^PW1181\r\n^LL945\r\n^LS0\r\n^FT1100,900^A0I,60,60^FH\\^CI28^FDCORNETTO PROVA^FS^CI27\r\n^SLS,5^SO2,0,0,1,0,0,0\r\n^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27\r\n^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27\r\n^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27\r\n^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27\r\n^PQ1,0,1,Y^XZ\r\n';
const SHA = createHash('sha256').update(Buffer.from(TEMPLATE, 'utf8')).digest('hex');

async function setup(t, { mode = 'automatica', sender } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ponte-stampa-test-'));
  const templatesDir = mkdtempSync(join(tmpdir(), 'ponte-modelli-'));
  writeFileSync(join(templatesDir, 'PROVA__CORNETTO.zpl'), TEMPLATE, 'utf8');
  const sent = [];
  const labelSender = sender ?? (async ({ action, file, queue }) => { if (action === 'Invia') sent.push({ queue, zpl: readFileSync(file, 'utf8') }); return { ok: true, message: action === 'Stato' ? 'PRONTA' : 'INVIATA' }; });
  const sim = await createSimulation({ dataDir, labelSender, patch: c => ({ ...c, printer: { mode, templatesDir, queue: 'TERMICO PROVA' } }) });
  sim.start();
  t.after(async () => { await sim.close(); rmSync(dataDir, { recursive: true, force: true }); rmSync(templatesDir, { recursive: true, force: true }); });
  return { sim, sent, dataDir, log: () => readFileSync(join(dataDir, 'log', 'ponte.log'), 'utf8') };
}
const label = (sim, job, extra = {}) => ({ templateId: 'prova', status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: SHA, lotText: '261128', expiryText: '28/11/2027', ident: job?.ident ?? '63/1', auto: true, job, ...extra });
// Le scadenze sono in ora del gestionale: il gestionale finto risponde con l'ora vera (serverTime), non con l'orologio simulato.
const job = (sim, n, ident = '63/1', ttl = 600_000) => ({ id: `S1:${n}`, kind: n === 1 ? 'avvio' : 'ident', at: new Date().toISOString(), notAfter: new Date(Date.now() + ttl).toISOString(), ident });
const settle = () => new Promise(r => setTimeout(r, 30));

test('configurazione: senza blocco printer la stampa è spenta; modalità e coda controllate', () => {
  assert.deepEqual(validatePrinter(undefined), { mode: 'spenta' });
  assert.throws(() => validatePrinter({ mode: 'accesa' }), /printer\.mode/);
  assert.throws(() => validatePrinter({ mode: 'automatica', templatesDir: 'C:\\x' }), /printer\.queue/);
  assert.throws(() => validatePrinter({ mode: 'automatica', templatesDir: 'C:\\x', queue: 'X";calc' }), /printer\.queue/);
  assert.equal(validatePrinter({ mode: 'anteprima', templatesDir: 'C:\\x' }).mode, 'anteprima');
});

test('automatica: una stampa per invio, solo il blocco dell’etichetta, anche dopo un riavvio; nuovo IDENT. = nuova stampa', async t => {
  const { sim, sent } = await setup(t);
  await sim.cycle();
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].queue, 'TERMICO PROVA');
  assert.ok(sent[0].zpl.startsWith('^XA') && !/\^JU|~SD|\^MTD|\^FC|\^SO/.test(sent[0].zpl), 'mai il blocco delle impostazioni, niente orologio');
  assert.ok(sent[0].zpl.includes('^FD261128^FS') && sent[0].zpl.includes('^FD28/11/2027^FS') && sent[0].zpl.includes('^FD63/1^FS'));
  await sim.cycle(3, 1100); await settle();
  assert.equal(sent.length, 1, 'stesso invio letto di nuovo: nessuna seconda stampa');
  sim.restart(); await sim.cycle(2, 1100); await settle();
  assert.equal(sent.length, 1, 'dopo il riavvio del ponte: nessuna ristampa');
  sim.gestionale.activeSession.label = label(sim, job(sim, 2, '72'));
  await sim.cycle(1, 1100); await settle();
  assert.equal(sent.length, 2); assert.ok(sent[1].zpl.includes('^FD72^FS'), 'IDENT. aggiornato');
  await sim.cycle(1, 31_000); // il prossimo heartbeat porta l'esito
  const hb = sim.gestionale.heartbeats.at(-1);
  assert.equal(hb.printer.mode, 'automatica'); assert.equal(hb.printer.lastJob.result, 'inviata'); assert.equal(hb.printer.lastJob.ident, '72');
});

test('invio scaduto o modello cambiato: niente stampa, allarme nel log', async t => {
  const { sim, sent, log } = await setup(t);
  await sim.cycle();
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1, '63/1', -1000)) });
  await sim.cycle(1, 1100); await settle();
  assert.equal(sent.length, 0); assert.match(log(), /richiesta scaduta/);
  sim.gestionale.activeSession.label = label(sim, job(sim, 2), { zplSha256: 'f'.repeat(64) });
  await sim.cycle(1, 1100); await settle();
  assert.equal(sent.length, 0); assert.match(log(), /diverso da quello del catalogo/);
  assert.equal(sim.gestionale.heartbeats.length > 0, true);
});

test('stampante bloccata: il conteggio e la chiusura vanno avanti lo stesso', async t => {
  const calls = [];
  const { sim, log } = await setup(t, { sender: a => { calls.push(a.action); return new Promise(() => {}); } }); // non risponde mai
  await sim.cycle();
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100);
  assert.equal(sim.service.store.openSession()?.id, 'S1');
  sim.cartons(25);
  await sim.cycle(2, 300);
  sim.plc.pressClose(); await sim.cycle(1, 100); await sim.cycle(1, 600);
  assert.equal(sim.service.store.session('S1').status, 'chiusa');
  assert.equal(sim.service.store.session('S1').cartons, 25);
  assert.doesNotMatch(log(), /Ciclo non completato/);
  assert.ok(calls.includes('Invia') || calls.includes('Stato'), 'la stampante è stata davvero chiamata (e non risponde)');
});

test('anteprima: etichetta composta su file, nessun invio', async t => {
  const calls = [];
  const { sim, dataDir } = await setup(t, { mode: 'anteprima', sender: async a => { calls.push(a.action); return { ok: true, message: 'PRONTA' }; } });
  await sim.cycle();
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  assert.ok(!calls.includes('Invia'));
  const dir = join(dataDir, 'etichette');
  assert.ok(existsSync(dir) && readdirSync(dir).length === 1);
  assert.ok(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8').includes('^FD261128^FS'));
  await sim.cycle(1, 31_000);
  assert.equal(sim.gestionale.heartbeats.at(-1).printer.lastJob.result, 'anteprima');
});

test('orologio del PC sbagliato: conta l’ora del gestionale; errore prima dell’invio: si riprova', async t => {
  const { sim, sent, log } = await setup(t);
  await sim.cycle();
  const tdir = join(sim.config.printer.templatesDir);
  const file = join(tdir, 'PROVA__CORNETTO.zpl');
  const original = readFileSync(file, 'utf8');
  writeFileSync(file, original.replace('CORNETTO PROVA', 'CORNETTO MODIFICATO'), 'utf8'); // modello cambiato: impronta diversa
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  assert.equal(sent.length, 0); assert.match(log(), /diverso da quello del catalogo/);
  writeFileSync(file, original, 'utf8'); // rimesso a posto: il prossimo giro stampa
  await sim.cycle(1, 1100); await settle();
  assert.equal(sent.length, 1, 'un errore prima dell’invio si riprova finché vale l’invio');
  assert.equal((log().match(/diverso da quello del catalogo/g) ?? []).length, 1, 'allarme scritto una volta sola');
});

test('blocco printer non valido: il ponte parte lo stesso con la stampa spenta', () => {
  assert.throws(() => validatePrinter({ mode: 'automatica', templatesDir: 'C:\\x', queue: '-Azione' }), /printer\.queue/);
  assert.equal(validatePrinter({ mode: 'anteprima', templatesDir: 'C:\\x', queue: null }).mode, 'anteprima', 'queue null del modello 24ce');
});

test('servizio con blocco printer sbagliato: parte, conta, e scrive l’allarme', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ponte-stampa-errata-'));
  const sim = await createSimulation({ dataDir, patch: c => ({ ...c, printer: { mode: 'automatica' } }) });
  sim.start();
  t.after(async () => { await sim.close(); rmSync(dataDir, { recursive: true, force: true }); });
  assert.equal(sim.service.printer.config.mode, 'spenta');
  await sim.cycle(); sim.cartons(3); await sim.cycle();
  assert.match(readFileSync(join(dataDir, 'log', 'ponte.log'), 'utf8'), /Blocco printer di ponte\.local\.json non valido/);
});
