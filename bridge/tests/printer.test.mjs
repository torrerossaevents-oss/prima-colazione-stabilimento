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
  sim.start(); current = sim;
  t.after(async () => { await sim.close(); rmSync(dataDir, { recursive: true, force: true }); rmSync(templatesDir, { recursive: true, force: true }); });
  return { sim, sent, dataDir, log: () => readFileSync(join(dataDir, 'log', 'ponte.log'), 'utf8') };
}
const label = (sim, job, extra = {}) => ({ templateId: 'prova', status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: SHA, lotText: '261128', expiryText: '28/11/2027', ident: job?.ident ?? '63/1', auto: true, job, ...extra });
// Le scadenze sono in ora del gestionale: il gestionale finto risponde con l'ora vera (serverTime), non con l'orologio simulato.
const job = (sim, n, ident = '63/1', ttl = 600_000) => ({ id: `S1:${n}`, kind: n === 1 ? 'avvio' : 'ident', at: new Date().toISOString(), notAfter: new Date(Date.now() + ttl).toISOString(), ident });
// Attende che l'etichettatrice abbia finito (coda e controllo di stato), invece di un tempo fisso: su Windows sotto carico
// 30 ms non bastavano (verifica del PC reparto, 28/11/2026).
let current = null;
const settle = async () => {
  const p = current?.service?.printer;
  for (let i = 0; i < 400 && p && (p.busy || p.checking || p.queue.length); i++) { await p.idle; await new Promise(r => setTimeout(r, 5)); }
  await new Promise(r => setTimeout(r, 5));
};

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

test('Zebra spenta: Windows dice «pronta» ma l’etichetta resta in coda; stato da verificare, poi non raggiungibile, poi pronta', async t => {
  let leaves = false; const calls = [];
  const sender = async ({ action, waitMs, timeoutMs }) => {
    calls.push({ action, waitMs, timeoutMs });
    if (action === 'Stato') return { ok: true, message: 'PRONTA' };
    return leaves ? { ok: true, message: 'INVIATA 900 byte, uscita dalla coda' } : { ok: false, message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata.' };
  };
  const { sim, log } = await setup(t, { sender });
  await sim.cycle(1, 1100); await settle();
  assert.equal(sim.service.printer.status().state, 'da-verificare', 'coda libera ma nessuna etichetta ancora uscita: non «pronta»');
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  const invia = calls.find(c => c.action === 'Invia');
  assert.equal(invia.waitMs, 15_000); assert.ok(invia.timeoutMs >= invia.waitMs + 5_000, 'il processo non viene chiuso durante l’attesa della coda');
  let st = sim.service.printer.status();
  assert.deepEqual([st.state, st.lastJob.result], ['non-raggiungibile', 'errore']);
  assert.match(log(), /NON stampata/);
  await sim.cycle(3, 1100); await settle();
  assert.equal(calls.filter(c => c.action === 'Invia').length, 1, 'esito incerto dopo l’invio: non si ritenta da solo');
  await sim.cycle(1, 61_000); await settle();
  assert.equal(sim.service.printer.status().state, 'non-raggiungibile', 'Windows «pronta» non cancella l’etichetta rimasta in coda');
  leaves = true;
  sim.gestionale.activeSession.label = label(sim, job(sim, 2, '72'));
  await sim.cycle(1, 1100); await settle();
  st = sim.service.printer.status();
  assert.deepEqual([st.state, st.lastJob.result], ['pronta', 'inviata']);
});

test('nessuna risposta da PowerShell durante l’attesa della coda: non raggiungibile, non ritentata, tempo massimo largo', async t => {
  const calls = [];
  const sender = async ({ action, timeoutMs }) => { calls.push({ action, timeoutMs }); return action === 'Stato' ? { ok: true, message: 'PRONTA' } : { ok: false, message: 'Nessuna risposta entro 50 s.' }; };
  const { sim } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(2, 1100); await settle();
  const invia = calls.filter(c => c.action === 'Invia');
  assert.equal(invia.length, 1);
  assert.ok(invia[0].timeoutMs >= 20_000 + 15_000 + 15_000, 'avvio di PowerShell, invio e attesa della coda prima di chiudere il processo');
  assert.equal(sim.service.printer.status().state, 'non-raggiungibile');
});

test('invii superati mentre uno è in corso: si stampa solo l’ultimo (niente etichetta con l’IDENT. vecchio)', async t => {
  let release; const sentIds = [];
  const sender = async ({ action, file }) => {
    if (action === 'Stato') return { ok: true, message: 'PRONTA' };
    sentIds.push(readFileSync(file, 'utf8').match(/\^FD(\d+\/\d|\d+)\^FS\^CI27\r?\n\^PQ/)?.[1] ?? file);
    if (sentIds.length === 1) await new Promise(r => { release = r; });
    return { ok: true, message: 'INVIATA, uscita dalla coda' };
  };
  const { sim, log } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await new Promise(r => setTimeout(r, 50));
  sim.gestionale.activeSession.label = label(sim, job(sim, 2, '72'));
  await sim.cycle(1, 1100);
  sim.gestionale.activeSession.label = label(sim, job(sim, 3, '73'));
  await sim.cycle(1, 1100);
  release(); await settle();
  assert.deepEqual(sentIds, ['63/1', '73'], 'l’invio 2, superato dal 3, non parte');
  assert.match(log(), /S1:2 non stampata: superata/);
});

test('ponte chiuso durante l’invio: alla ripartenza l’etichetta vale non stampata e lo stato non torna «pronta»', async t => {
  const sender = async ({ action }) => action === 'Stato' ? { ok: true, message: 'PRONTA' } : { ok: true, message: 'INVIATA, uscita dalla coda' };
  const { sim, log } = await setup(t, { sender });
  await sim.cycle(1, 1100); await settle();
  sim.service.store.setState('labelSendState', 'ok');
  sim.service.store.setState('labelInFlight', { id: 'S1:4', lotText: '261128', ident: '63/1' });
  sim.restart(); await sim.cycle(1, 1100); await settle();
  const st = sim.service.printer.status();
  assert.deepEqual([st.lastJob.id, st.lastJob.result], ['S1:4', 'incerta']);
  assert.notEqual(st.state, 'pronta');
  assert.match(log(), /invio interrotto/);
});

test('invio rifiutato dopo l’avvio (coda occupata): lo stato non torna verde con la coda di nuovo libera', async t => {
  const sender = async ({ action }) => action === 'Stato' ? { ok: true, message: 'PRONTA' } : { ok: false, message: 'ERRORE: Nella coda ci sono 1 lavori in attesa: etichetta non inviata, per non stamparla in ritardo.' };
  const { sim } = await setup(t, { sender });
  sim.service.store.setState('labelSendState', 'ok');
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  await sim.cycle(1, 61_000); await settle();
  const st = sim.service.printer.status();
  assert.deepEqual([st.state, st.lastJob.result], ['errore', 'incerta'], 'un ERRORE generico dopo la creazione del lavoro è un esito incerto');
});

test('rimozione non confermata: avviso fisso «etichetta ferma nella coda» finché la coda non è senza lavori del ponte', async t => {
  let stato = 'NON PRONTA: stato Normal, lavori in coda 1, lavori del ponte 1';
  const sender = async ({ action }) => action === 'Stato' ? { ok: true, message: stato } : { ok: false, message: 'ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata (stato Deleting): controllare la coda TERMICO PROVA e toglierla prima di accendere la Zebra.' };
  const { sim } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.equal(st.state, 'non-raggiungibile'); assert.match(st.message, /ferma nella coda di Windows: toglierla prima di accendere la Zebra/);
  await sim.cycle(1, 61_000); await settle();
  assert.match(sim.service.printer.status().message, /ferma nella coda/, 'resta con «lavori in coda 1»');
  sim.restart(); await sim.cycle(1, 1100); await settle();
  assert.match(sim.service.printer.status().message, /ferma nella coda/, 'resta anche dopo un riavvio del ponte');
  stato = 'NON PRONTA: stato Normal, lavori in coda 1, lavori del ponte 0';
  await sim.cycle(1, 61_000); await settle();
  st = sim.service.printer.status();
  assert.doesNotMatch(st.message ?? '', /ferma nella coda/, 'coda senza lavori del ponte: l’avviso si toglie');
});

test('arresto del ponte durante un invio: aspetta che l’invio finisca invece di chiudere PowerShell', async t => {
  let release; let killed = false;
  const sender = async ({ action, onChild }) => {
    if (action === 'Stato') return { ok: true, message: 'PRONTA' };
    onChild?.({ kill: () => { killed = true; }, once: () => {} });
    await new Promise(r => { release = r; });
    return { ok: true, message: 'INVIATA, uscita dalla coda' };
  };
  const { sim } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await new Promise(r => setTimeout(r, 50));
  const printer = sim.service.printer;
  let drained = false;
  const d = printer.drain(5_000).then(() => { drained = true; });
  await new Promise(r => setTimeout(r, 50));
  assert.equal(drained, false, 'aspetta l’invio in corso');
  release(); await d;
  assert.equal(killed, false, 'nessun processo chiuso a forza');
  assert.equal(printer.status().lastJob.result, 'inviata');
  assert.equal(sim.service.store.getState('labelInFlight'), null);
});

test('rifiutata prima di creare il lavoro (coda occupata): si riprova, una sola stampa', async t => {
  let n = 0; const sent = [];
  const sender = async ({ action }) => {
    if (action === 'Stato') return { ok: true, message: 'PRONTA' };
    n++;
    if (n === 1) return { ok: false, message: 'RIFIUTATA: Nella coda ci sono 1 lavori in attesa: etichetta non inviata, per non stamparla in ritardo.' };
    sent.push(n); return { ok: true, message: 'INVIATA 900 byte, uscita dalla coda in 1 s (stati: Printing)' };
  };
  const { sim, log } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  assert.equal(sim.service.printer.status().lastJob.result, 'errore');
  await sim.cycle(1, 11_000); await settle();
  await sim.cycle(2, 11_000); await settle();
  assert.deepEqual(sent, [2], 'riprovata una volta e stampata una sola volta');
  assert.equal(sim.service.printer.status().lastJob.result, 'inviata');
  assert.equal((log().match(/S1:1 NON stampata/g) ?? []).length, 1, 'un solo allarme');
});

test('rifiutata e poi non stampata dopo l’invio: due allarmi, l’ultimo dice che non si riprova', async t => {
  let n = 0;
  const sender = async ({ action }) => {
    if (action === 'Stato') return { ok: true, message: 'PRONTA' };
    n++;
    return n === 1 ? { ok: false, message: 'RIFIUTATA: Stampante non pronta (stato Paused): etichetta non inviata.' } : { ok: false, message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata (stati: Spooling).' };
  };
  const { sim, log } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  await sim.cycle(2, 11_000); await settle();
  const alarms = log().split('\n').filter(l => /S1:1 NON stampata/.test(l));
  assert.equal(alarms.length, 2);
  assert.match(alarms[0], /Si riprova/); assert.doesNotMatch(alarms[1], /Si riprova/);
  assert.equal(n, 2, 'dopo l’invio non si riprova');
});

test('1.4.3: avviso fisso anche in anteprima, tolto solo da una lettura senza lavori del ponte', async t => {
  let stato = 'NON PRONTA: stato Normal, lavori in coda 1, lavori del ponte 1'; const calls = [];
  const sender = async ({ action }) => { calls.push(action); return action === 'Stato' ? { ok: true, message: stato } : { ok: true, message: 'INVIATA' }; };
  const { sim } = await setup(t, { sender, mode: 'anteprima' });
  sim.service.store.setState('labelQueueSuspect', { id: 'S1:1', at: new Date().toISOString() });
  sim.restart(); await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.equal(st.state, 'non-raggiungibile'); assert.ok(st.queueSuspect, 'avviso anche in anteprima');
  assert.ok(calls.includes('Stato'), 'in anteprima con l’avviso si legge la coda');
  stato = 'NON PRONTA: stato Normal, lavori in coda 1, lavori del ponte 0';
  await sim.cycle(1, 61_000); await settle();
  st = sim.service.printer.status();
  assert.deepEqual([st.state, st.queueSuspect], ['pronta', null]);
  assert.ok(!calls.includes('Invia'), 'in anteprima nessun invio');
});

test('1.4.3: controllo di stato anche con il gestionale giù, mai durante un invio; etichetta sparita senza conferma = avviso «in ritardo»', async t => {
  let release; let during = 0; let busyNow = false;
  const sender = async ({ action }) => {
    if (action === 'Stato') { if (busyNow) during++; return { ok: true, message: 'NON PRONTA: ESITO INCERTO: 1 etichette del ponte sparite dalla coda senza conferma della rimozione: forse stampate in ritardo, controllare l\'etichetta sull\'applicatore; lavori del ponte 0' }; }
    busyNow = true; await new Promise(r => { release = r; }); busyNow = false;
    return { ok: true, message: 'INVIATA 900 byte, uscita dalla coda in 1 s (stati: Printing)' };
  };
  const { sim, log } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await new Promise(r => setTimeout(r, 30));
  await sim.cycle(1, 61_000); await new Promise(r => setTimeout(r, 30));
  assert.equal(during, 0, 'nessun controllo di stato mentre l’invio aspetta la coda');
  release(); await settle();
  assert.equal(sim.service.printer.status().lastJob.result, 'inviata');
  // Gestionale giù: il controllo di stato gira lo stesso.
  sim.gestionale.offline = true;
  await sim.cycle(1, 61_000); await settle();
  const st = sim.service.printer.status();
  assert.equal(st.state, 'errore'); assert.match(st.message, /forse stampata in ritardo/);
  assert.match(log(), /forse stampata in ritardo/);
  // L'avviso serve a guardare l'applicatore: dopo 30 minuti non resta più.
  sim.clock.t += 31 * 60_000;
  assert.doesNotMatch(sim.service.printer.status().message ?? '', /forse stampata in ritardo/);
});

test('1.4.3: risposta non riconosciuta o esito incerto dopo l’invio = «incerta», con avviso fisso per la risposta strana', async t => {
  let n = 0;
  const sender = async ({ action }) => { if (action === 'Stato') return { ok: true, message: 'PRONTA' }; n++; return n === 1 ? { ok: true, message: 'qualcosa di strano' } : { ok: false, message: 'ERRORE: ESITO INCERTO: etichetta uscita dalla coda dopo stati di errore (stati: Error | Printing): controllare se e\' stampata prima di ristamparla.' }; };
  const { sim, log } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.deepEqual([st.lastJob.result, Boolean(st.queueSuspect)], ['incerta', true]);
  sim.gestionale.activeSession.label = label(sim, job(sim, 2, '72'));
  await sim.cycle(1, 1100); await settle();
  st = sim.service.printer.status();
  assert.equal(st.lastJob.result, 'incerta');
  assert.match(log(), /esito incerto/);
  assert.equal(n, 2, 'nessun nuovo tentativo dopo un esito incerto');
});
