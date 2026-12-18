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
import { LATE_MESSAGE, QUEUE_SUSPECT, powershellArgs } from '../core/printer.mjs';

const TEMPLATE = '\uFEFF\x10CT~~CD,~CC^~CT~\r\n^XA~TA000~JSN^MTD^PR3,3~SD21^JUS^CI27^XZ\r\n^XA\r\n^MMT\r\n^PW1181\r\n^LL945\r\n^LS0\r\n^FT1100,900^A0I,60,60^FH\\^CI28^FDCORNETTO PROVA^FS^CI27\r\n^SLS,5^SO2,0,0,1,0,0,0\r\n^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27\r\n^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27\r\n^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27\r\n^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27\r\n^PQ1,0,1,Y^XZ\r\n';
const SHA = createHash('sha256').update(Buffer.from(TEMPLATE, 'utf8')).digest('hex');
// Testi veri delle risposte di stampa-raw.ps1 (dal ponte 1.4.5): il formato si legge dalla riga dello script che contiene
// `marker`, i valori vanno al posto di {0}, {1}…; un throw arriva al ponte con «ERRORE: » davanti (catch dello script).
// Dal ponte 1.4.6 le righe con Join-Causa (stampa-raw-coda.ps1): il formato prende la coda ({0}) e l'ultimo valore è la causa,
// messa in fondo tra parentesi e accorciata perché tutto resti entro 200 caratteri (stessa regola di Join-Causa).
const PS1 = readFileSync(new URL('../stampa-raw.ps1', import.meta.url), 'utf8');
const PS1_CODA = readFileSync(new URL('../stampa-raw-coda.ps1', import.meta.url), 'utf8');
function joinCausa(text, cause, max = 200) {
  const room = max - text.length - 3;
  if (room < 1) return text.length > max ? text.slice(0, max) : text;
  return `${text} (${String(cause).slice(0, room)})`;
}
function psReply(marker, ...values) {
  const line = PS1.split(/\r?\n/).find(l => l.includes(marker));
  assert.ok(line, `riga di stampa-raw.ps1 con ${marker}`);
  const [, kind, join, format] = /(throw|Write-Output) \((Join-Causa \()?"([^"]*)" -f/.exec(line);
  const text = (kind === 'throw' ? 'ERRORE: ' : '') + format.replace(/\{(\d)\}/g, (_, i) => values[Number(i)]);
  return join ? joinCausa(text, values.at(-1)) : text;
}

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
  // Il primo invio resta in corso finché la prova non lo libera; la prova aspetta che sia davvero partito (nessun tempo fisso).
  let release; let started; const firstStarted = new Promise(r => { started = r; }); const sentIds = [];
  const sender = async ({ action, file }) => {
    if (action === 'Stato') return { ok: true, message: 'PRONTA' };
    sentIds.push(readFileSync(file, 'utf8').match(/\^FD(\d+\/\d|\d+)\^FS\^CI27\r?\n\^PQ/)?.[1] ?? file);
    if (sentIds.length === 1) await new Promise(r => { release = r; started(); });
    return { ok: true, message: 'INVIATA, uscita dalla coda' };
  };
  const { sim, log } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100);
  await Promise.race([firstStarted, new Promise((_, no) => setTimeout(() => no(new Error('il primo invio non è partito')), 10_000).unref())]);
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

test('errore generico dopo la creazione del lavoro: lo stato non torna verde con la coda di nuovo libera', async t => {
  // Strada vera di stampa-raw.ps1: un'eccezione imprevista dopo la creazione del lavoro, senza annullamento tentato (per
  // esempio durante l'attesa della coda), esce dall'ultima riga del catch come «ERRORE: » più la causa, senza ESITO INCERTO
  // né NON RAGGIUNGIBILE. Un invio non completo invece passa da Join-Causa con ESITO INCERTO (prove più sotto).
  assert.match(PS1, /\r?\n  Write-Output \("ERRORE: " \+ \$messaggio\)\r?\n  exit 1\r?\n\}/);
  assert.doesNotMatch(PS1, /throw \("Inviati \{0\} byte su \{1\}\."/, 'controllo morto tolto: Send lancia da sé con meno byte');
  const reply = 'ERRORE: Impossibile eseguire il cmdlet durante l\'attesa della coda.';
  const sender = async ({ action }) => action === 'Stato' ? { ok: true, message: 'PRONTA' } : { ok: false, message: reply };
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
  // Testo vero di stampa-raw.ps1 (dal ponte 1.4.5), con uno stato di Windows con la virgola.
  const reply = psReply("'non-confermata'", 'Deleting, Printing', 'TERMICO PROVA');
  const sender = async ({ action }) => action === 'Stato' ? { ok: true, message: stato } : { ok: false, message: reply };
  const { sim } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.equal(st.state, 'non-raggiungibile'); assert.match(st.message, /ferma nella coda di Windows: toglierla e non accendere la Zebra finché c’è un lavoro del ponte, anche «Eliminazione in corso»/);
  assert.match(st.lastJob.message, /Eliminazione in corso/, '«Ultima etichetta» tiene anche «Eliminazione in corso» (entro 200 caratteri)');
  assert.equal(st.lastJob.result, 'errore', 'NON RAGGIUNGIBILE: non stampata');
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
  // Dal ponte 1.4.4 l'avviso è un campo a parte (lateWarning) e, finché vale, state 'errore' e message lo dicono anche loro.
  assert.ok(st.lateWarning?.at, 'avviso «in ritardo» a parte');
  assert.match(st.message ?? '', /forse stampata in ritardo/, 'il riquadro «Etichettatrice» non dice «Pronta» né «non stampata» mentre vale l’avviso');
  assert.match(log(), /forse stampata in ritardo/);
  // L'avviso serve a guardare l'applicatore: dopo 30 minuti non resta più.
  sim.clock.t += 31 * 60_000;
  assert.equal(sim.service.printer.status().lateWarning, null);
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

test('1.4.4: in anteprima il controllo di stato è in sola lettura (-SoloLettura); in automatica no, e «tolte dalla coda N» scrive un ALLARME', async t => {
  assert.ok(powershellArgs({ action: 'Stato', queue: 'TERMICO PROVA', readOnly: true }).includes('-SoloLettura'));
  assert.ok(!powershellArgs({ action: 'Stato', queue: 'TERMICO PROVA', readOnly: false }).includes('-SoloLettura'));
  assert.ok(!powershellArgs({ action: 'Invia', queue: 'TERMICO PROVA', file: 'x.zpl', readOnly: true }).includes('-SoloLettura'), 'mai con Invia');
  const calls = [];
  const sender = async ({ action, readOnly }) => { calls.push({ action, readOnly }); return { ok: true, message: 'NON PRONTA: stato Normal, lavori in coda 1, lavori del ponte 1' }; };
  const { sim } = await setup(t, { sender, mode: 'anteprima' });
  sim.service.store.setState('labelQueueSuspect', { id: 'S1:1', at: new Date().toISOString() });
  sim.restart(); await sim.cycle(1, 1100); await settle();
  assert.deepEqual(calls.filter(c => c.action === 'Stato').map(c => c.readOnly), [true], 'anteprima: solo lettura, nessun lavoro tolto');
  assert.ok(sim.service.printer.status().queueSuspect, 'l’avviso resta finché il lavoro non si toglie a mano');

  const calls2 = [];
  const sender2 = async ({ action, readOnly }) => { calls2.push({ action, readOnly }); return { ok: true, message: 'NON PRONTA: tolte dalla coda 2 etichette del ponte rimaste da un invio interrotto, non stampate; lavori del ponte 0' }; };
  const auto = await setup(t, { sender: sender2 });
  await auto.sim.cycle(1, 1100); await settle();
  assert.deepEqual(calls2.filter(c => c.action === 'Stato').map(c => c.readOnly), [false]);
  assert.match(auto.log(), /ALLARME.*tolte dalla coda di Windows 2 etichette del ponte/);
  assert.equal(auto.sim.service.printer.status().state, 'non-raggiungibile');
});

test('1.4.4: invio e controllo di stato non si incrociano: l’invio aspetta lo Stato lento e lo Stato vecchio non cambia l’esito', async t => {
  let releaseStato; const order = [];
  const sender = async ({ action }) => {
    order.push(action);
    if (action === 'Stato' && order.length === 1) { await new Promise(r => { releaseStato = r; }); return { ok: true, message: 'NON PRONTA: stato Normal, lavori in coda 1, lavori del ponte 1' }; }
    if (action === 'Stato') return { ok: true, message: 'PRONTA' };
    return { ok: true, message: 'INVIATA 900 byte, uscita dalla coda in 1 s (stati: Printing)' };
  };
  const { sim } = await setup(t, { sender });
  await sim.cycle(1, 1100); // tick(): parte lo Stato, che resta in attesa
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(order, ['Stato'], 'nessun invio mentre lo Stato è in corso');
  releaseStato(); await new Promise(r => setTimeout(r, 30)); await settle();
  assert.deepEqual(order, ['Stato', 'Invia'], 'l’invio parte alla fine dello Stato, una volta');
  const st = sim.service.printer.status();
  assert.deepEqual([st.state, st.lastJob.result, st.queueSuspect], ['pronta', 'inviata', null], 'lo Stato vecchio non lascia «lavori del ponte 1» dopo un invio riuscito');
  assert.equal(sim.service.store.getState('labelSendState'), 'ok');
});

test('1.4.4: esito incerto, poi coda pronta: «Etichettatrice» e «Ultima etichetta» dicono tutte e due «incerta»', async t => {
  let n = 0;
  const sender = async ({ action }) => {
    if (action === 'Stato') return { ok: true, message: 'PRONTA' };
    n++;
    if (n === 1) return { ok: false, message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata (stati: Spooling).' };
    if (n === 2) throw new Error('processo non partito');
    return { ok: false, message: 'ERRORE: ESITO INCERTO: rimozione non riuscita ma l\'etichetta non e\' piu\' in coda: forse stampata in ritardo (stati: Spooling). Controllare prima di ristamparla.' };
  };
  const { sim, log } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.deepEqual([st.state, st.lastJob.result, st.queueSuspect], ['non-raggiungibile', 'errore', null], 'tolta e confermata: nessun avviso fisso');
  // Secondo invio: eccezione dopo l'avvio con l'esito precedente «non-raggiungibile».
  sim.gestionale.activeSession.label = label(sim, job(sim, 2, '72'));
  await sim.cycle(1, 1100); await settle();
  st = sim.service.printer.status();
  assert.equal(st.lastJob.result, 'incerta');
  assert.ok(st.queueSuspect, 'errore dopo l’avvio: avviso fisso finché la coda non è senza lavori del ponte');
  await sim.cycle(1, 61_000); await settle();
  st = sim.service.printer.status();
  assert.equal(st.queueSuspect, null, 'coda pronta: avviso tolto');
  assert.match(st.message, /applicatore/); assert.doesNotMatch(st.message, /non è stata stampata/);
  // Terzo invio: «forse stampata in ritardo» dall'invio stesso = anche l'avviso a parte.
  sim.gestionale.activeSession.label = label(sim, job(sim, 3, '73'));
  await sim.cycle(1, 1100); await settle();
  st = sim.service.printer.status();
  assert.ok(st.lateWarning?.at, 'avviso «in ritardo» anche da Invia');
  assert.match(log(), new RegExp(LATE_MESSAGE.slice(0, 40)));
});

test('1.4.4: avviso «in ritardo» a parte: finché vale state e message lo dicono, e dopo 30 minuti si azzera anche nello stato salvato (nuovo ALLARME al caso dopo)', async t => {
  let stato = 'PRONTA';
  const sender = async ({ action }) => action === 'Stato' ? { ok: true, message: stato } : { ok: false, message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata (stati: Spooling).' };
  const { sim, log } = await setup(t, { sender });
  sim.service.store.setState('labelLateWarning', { at: new Date(sim.clock.t).toISOString() });
  sim.restart();
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.equal(st.state, 'errore', 'mentre vale l’avviso «in ritardo» il riquadro lo mostra; l’ultimo invio si vede in «Ultima etichetta»');
  assert.equal(st.lastJob.result, 'errore');
  assert.ok(st.lateWarning?.at, 'e l’avviso salvato si vede a parte');
  const lateAlarms = () => log().split('\n').filter(l => l.includes('ALLARME') && l.includes(LATE_MESSAGE)).length;
  stato = 'NON PRONTA: ESITO INCERTO: 1 etichette del ponte sparite dalla coda senza conferma della rimozione: forse stampate in ritardo, controllare l\'etichetta sull\'applicatore; lavori del ponte 0';
  sim.clock.t += 31 * 60_000;
  await sim.cycle(1, 1100); await settle();
  assert.equal(lateAlarms(), 1, 'avviso scaduto e azzerato: il caso nuovo scrive l’ALLARME');
  sim.clock.t += 31 * 60_000;
  await sim.cycle(1, 1100); await settle();
  assert.equal(lateAlarms(), 2, 'un secondo caso dopo 31 minuti: secondo ALLARME');
  sim.clock.t += 31 * 60_000;
  stato = 'PRONTA';
  await sim.cycle(1, 1100); await settle();
  assert.equal(sim.service.store.getState('labelLateWarning'), null, 'azzerato anche nello stato salvato');
  assert.equal(sim.service.status().etichettatrice.etichettaForseInRitardo, null);
});

test('1.4.4: stato.json dice la lavorazione attiva sul gestionale anche con il LOGO! giù (per PROVA-ETICHETTA)', async t => {
  const { sim } = await setup(t, { mode: 'anteprima' });
  await sim.cycle(1, 1100);
  assert.equal(sim.service.status().gestionale.lavorazioneAttiva, null, 'nessuna lavorazione attiva');
  sim.service.plc.read = async () => { throw new Error('LOGO! non raggiungibile (prova)'); };
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 11_000); await settle();
  const st = sim.service.status();
  assert.equal(st.lavorazione, null, 'il ponte non la segue senza LOGO!');
  assert.deepEqual(st.gestionale.lavorazioneAttiva, { id: 'S1' });
  assert.equal(st.plc.raggiungibile, false);
});

// --- Ponte 1.4.5 ---------------------------------------------------------------------------------------------------

const STATO_SPARITA = 'NON PRONTA: ESITO INCERTO: 1 etichette del ponte sparite dalla coda senza conferma della rimozione: forse stampate in ritardo, guardare l\'applicatore; lavori del ponte 0';

test('1.4.5: risposte di stampa-raw.ps1 entro 200 caratteri: «Eliminazione in corso» e «Zebra spenta» non si tagliano', () => {
  // Valori più lunghi possibili: stato accorciato a 22 caratteri, errore di Windows a 40 (per esempio il 995, in inglese).
  assert.match(PS1, /\$ultimoStato\.Substring\(0, 22\)/); assert.match(PS1, /\$erroreChiusura\.Substring\(0, 40\)/);
  const e995 = 'EndDocPrinter: The I/O operation has been aborted because of either a thread exit or an application request.'.slice(0, 40);
  for (const queue of ['TERMICO DIRETTO', 'C'.repeat(64)]) {
    const nonConfermata = psReply("'non-confermata'", 'Deleting, Printing, Err'.slice(0, 22), queue);
    assert.ok(nonConfermata.slice(0, 200).includes("anche 'Eliminazione in corso'"), `non confermata, coda di ${queue.length} caratteri`);
    assert.match(nonConfermata, /NON RAGGIUNGIBILE/); assert.match(nonConfermata, QUEUE_SUSPECT); assert.doesNotMatch(nonConfermata, /tolta dalla coda, NON stampata/);
    const chiusura = psReply('chiusura del lavoro non riuscita', e995, queue);
    assert.ok(chiusura.slice(0, 200).includes("Zebra spenta finche' c'e' un lavoro del ponte"), `chiusura, coda di ${queue.length} caratteri`);
    assert.match(chiusura, /ESITO INCERTO/); assert.match(chiusura, QUEUE_SUSPECT);
  }
  assert.ok(psReply("'non-confermata'", 'x'.repeat(22), 'TERMICO DIRETTO').length <= 200);
  assert.ok(psReply('chiusura del lavoro non riuscita', e995, 'TERMICO DIRETTO').length <= 200);
});

test('1.4.5: chiusura del lavoro non riuscita (errore 995): «incerta», avviso fisso, «Zebra spenta» nel messaggio, nessun nuovo invio', async t => {
  const reply = psReply('chiusura del lavoro non riuscita', 'EndDocPrinter: The I/O operation has bee', 'TERMICO PROVA');
  let n = 0;
  const { sim } = await setup(t, { sender: async ({ action }) => { if (action === 'Stato') return { ok: true, message: 'PRONTA' }; n++; return { ok: false, message: reply }; } });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  const st = sim.service.printer.status();
  assert.equal(st.lastJob.result, 'incerta'); assert.ok(st.queueSuspect);
  assert.match(st.lastJob.message, /Zebra spenta/);
  await sim.cycle(2, 11_000); await settle();
  assert.equal(n, 1, 'esito incerto: nessun nuovo tentativo');
});

test('1.4.5: invio riuscito, poi Stato «ESITO INCERTO … lavori del ponte 0»: per 30 minuti «errore» con l’avviso «in ritardo», poi «pronta»', async t => {
  let stato = 'PRONTA';
  const sender = async ({ action }) => action === 'Stato' ? { ok: true, message: stato } : { ok: true, message: 'INVIATA 900 byte, uscita dalla coda in 1 s (stati: Printing)' };
  const { sim } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.deepEqual([st.state, st.lastJob.result], ['pronta', 'inviata']);
  stato = STATO_SPARITA;
  await sim.cycle(1, 61_000); await settle();
  stato = 'PRONTA';
  await sim.cycle(1, 61_000); await settle();
  st = sim.service.printer.status();
  assert.deepEqual([st.state, st.message], ['errore', LATE_MESSAGE], 'state e message lo dicono mentre vale l’avviso');
  assert.ok(st.lateWarning?.at);
  assert.equal(st.lastJob.result, 'inviata', 'nessuna etichetta ferma segnata: l’ultimo invio resta «inviata»');
  sim.clock.t += 31 * 60_000;
  st = sim.service.printer.status();
  assert.deepEqual([st.state, st.lateWarning], ['pronta', null]);
});

test('1.4.5: rimozione non confermata, poi Stato «ESITO INCERTO … lavori del ponte 0»: «Ultima etichetta» incerta, mai «non stampata»', async t => {
  let stato = 'NON PRONTA: stato Normal, lavori in coda 1, lavori del ponte 1';
  const reply = psReply("'non-confermata'", 'Deleting', 'TERMICO PROVA');
  const sender = async ({ action }) => action === 'Stato' ? { ok: true, message: stato } : { ok: false, message: reply };
  const { sim, log } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.deepEqual([st.lastJob.result, Boolean(st.queueSuspect)], ['errore', true]);
  stato = STATO_SPARITA;
  await sim.cycle(1, 61_000); await settle();
  st = sim.service.printer.status();
  assert.equal(st.lastJob.result, 'incerta', 'sparita senza conferma: forse stampata');
  assert.match(st.lastJob.message, /applicatore/);
  // Dal ponte 1.4.6 il passaggio a «incerta» è scritto nel log, con l'id e l'IDENT.
  assert.match(log(), /ALLARME.*Etichetta S1:1 \(IDENT\. 63\/1\): sparita dalla coda senza rimozione confermata/);
  assert.equal(st.queueSuspect, null); assert.ok(st.lateWarning?.at);
  assert.equal(sim.service.store.getState('labelLastJob').result, 'incerta', 'anche nello stato salvato');
  stato = 'PRONTA';
  await sim.cycle(1, 61_000); await settle();
  sim.clock.t += 31 * 60_000;
  await sim.cycle(1, 61_000); await settle();
  st = sim.service.printer.status();
  assert.equal(st.lateWarning, null);
  assert.equal(st.state, 'errore'); assert.match(st.message, /applicatore/); assert.doesNotMatch(st.message, /non è stata stampata/);
  assert.equal(st.lastJob.result, 'incerta');
});

test('1.4.5: Stato «ESITO INCERTO» senza invii del ponte: nessuna «Ultima etichetta» inventata, dopo 30 minuti «da verificare»', async t => {
  let stato = STATO_SPARITA;
  const { sim } = await setup(t, { sender: async ({ action }) => action === 'Stato' ? { ok: true, message: stato } : { ok: true, message: 'INVIATA' } });
  await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.equal(st.lastJob, null); assert.ok(st.lateWarning?.at);
  stato = 'PRONTA';
  sim.clock.t += 31 * 60_000;
  await sim.cycle(1, 61_000); await settle();
  st = sim.service.printer.status();
  assert.deepEqual([st.state, st.lateWarning, st.lastJob], ['da-verificare', null, null]);
});

test('1.4.5: invio interrotto, poi «tolte dalla coda», poi PRONTA: resta «incerta» (guardare l’applicatore), mai «non stampata»', async t => {
  let stato = 'NON PRONTA: tolte dalla coda 1 etichette del ponte rimaste da un invio interrotto, non stampate; lavori del ponte 0';
  const { sim, log } = await setup(t, { sender: async ({ action }) => action === 'Stato' ? { ok: true, message: stato } : { ok: true, message: 'INVIATA' } });
  await sim.cycle(1, 1100); await settle();
  sim.service.store.setState('labelInFlight', { id: 'S1:4', lotText: '261128', ident: 'PROVA1' });
  sim.restart(); await sim.cycle(1, 61_000); await settle();
  let st = sim.service.printer.status();
  assert.deepEqual([st.lastJob.result, st.queueSuspect, st.state], ['incerta', null, 'non-raggiungibile'], 'tolte dalla coda: avviso fisso tolto, riquadro rosso');
  assert.match(log(), /ALLARME.*tolte dalla coda di Windows 1 etichette/);
  stato = 'PRONTA';
  await sim.cycle(1, 61_000); await settle();
  st = sim.service.printer.status();
  assert.equal(st.state, 'errore'); assert.match(st.message, /esito incerto.*applicatore/); assert.doesNotMatch(st.message, /non è stata stampata/);
  assert.equal(st.lastJob.result, 'incerta');
});

test('1.4.5: Invia «uscita-tardi» (forse stampata in ritardo), poi PRONTA dopo 61 s: avviso fisso tolto, «in ritardo» per 30 minuti, poi «incerta»', async t => {
  const reply = psReply("'uscita-tardi'", 'Spooling');
  let n = 0;
  const { sim } = await setup(t, { sender: async ({ action }) => { if (action === 'Stato') return { ok: true, message: 'PRONTA' }; n++; return { ok: false, message: reply }; } });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.equal(st.lastJob.result, 'incerta'); assert.ok(st.queueSuspect); assert.ok(sim.service.printer.lateWarning?.at);
  await sim.cycle(1, 61_000); await settle();
  st = sim.service.printer.status();
  assert.equal(st.queueSuspect, null, 'coda pronta: avviso fisso tolto');
  assert.deepEqual([st.state, st.message], ['errore', LATE_MESSAGE]);
  sim.clock.t += 31 * 60_000;
  st = sim.service.printer.status();
  assert.equal(st.lateWarning, null); assert.equal(st.state, 'errore'); assert.match(st.message, /applicatore/);
  assert.equal(n, 1, 'mai un secondo invio');
});

test('1.4.5: Invia ESITO INCERTO (stati di errore), poi PRONTA dopo 61 s: «incerta» nei due riquadri, nessun avviso «in ritardo»', async t => {
  const reply = psReply('etichetta uscita dalla coda dopo stati di errore', 'Error, Printing | Printing');
  let n = 0;
  const { sim } = await setup(t, { sender: async ({ action }) => { if (action === 'Stato') return { ok: true, message: 'PRONTA' }; n++; return { ok: false, message: reply }; } });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.deepEqual([st.lastJob.result, Boolean(st.queueSuspect)], ['incerta', true]);
  await sim.cycle(1, 61_000); await settle();
  st = sim.service.printer.status();
  assert.deepEqual([st.queueSuspect, st.lateWarning, st.state, st.lastJob.result], [null, null, 'errore', 'incerta']);
  assert.match(st.message, /applicatore/); assert.doesNotMatch(st.message, /non è stata stampata/);
  assert.equal(n, 1);
});

test('1.4.5: scrittura non riuscita dopo la creazione del lavoro (catch di stampa-raw.ps1, testo vero): «incerta» e avviso fisso nei tre casi', async t => {
  // Eccezione di Send come la passa PowerShell 5.1 in italiano (MethodInvocationException; letta sul PC il 29/11/2026: uguale):
  // dal ponte 1.4.6 il catch di stampa-raw.ps1 tiene solo l'eccezione interna, su una riga sola (Get-CausaEccezione, con
  // ConvertTo-RigaUnica, provate in stampa-raw-coda.tests.ps1).
  const send = 'Inviati 512 byte su 900: lavoro annullato.';
  const replies = [
    psReply("$esitoCoda -eq 'sparito'", 'TERMICO PROVA', send),
    psReply('if (-not $annullato) { Write-Output', 'TERMICO PROVA', `AbortPrinter: Accesso negato.; ${send}`),
    psReply('lavoro annullato ma ancora in coda o coda non leggibile', 'TERMICO PROVA', send),
  ];
  for (const r of replies) assert.match(r, /^ERRORE: ESITO INCERTO: /);
  let stato = 'NON PRONTA: stato Normal, lavori in coda 1, lavori del ponte 1'; let sends = 0;
  const sender = async ({ action }) => { if (action === 'Stato') return { ok: true, message: stato }; sends++; return { ok: false, message: replies[sends - 1] }; };
  const { sim } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  for (let n = 1; n <= 3; n++) {
    if (n > 1) sim.gestionale.activeSession.label = label(sim, job(sim, n, `7${n}`));
    await sim.cycle(1, 1100); await settle();
    const st = sim.service.printer.status();
    assert.deepEqual([st.lastJob.id, st.lastJob.result, Boolean(st.queueSuspect), st.state], [`S1:${n}`, 'incerta', true, 'non-raggiungibile'], `caso ${n}`);
    // Entro i 200 caratteri resta l'indicazione per il tecnico; la causa, in fondo, nei casi 2 e 3 può essere accorciata.
    assert.match(st.lastJob.message, n === 1 ? /guardare se e' uscita/ : /Zebra spenta finche' c'e' un lavoro del ponte/);
  }
  await sim.cycle(1, 61_000); await settle();
  assert.ok(sim.service.printer.status().queueSuspect, 'resta con un lavoro del ponte in coda');
  stato = 'NON PRONTA: stato Normal, lavori in coda 1, lavori del ponte 0';
  await sim.cycle(1, 61_000); await settle();
  const st = sim.service.printer.status();
  assert.equal(st.queueSuspect, null, 'coda senza lavori del ponte: avviso tolto');
  assert.equal(st.lastJob.result, 'incerta');
  assert.equal(sends, 3, 'un invio per id, nessun nuovo tentativo');
});

test('1.4.5: con il token di un’altra linea stato.json non ha la lavorazione attiva «letta» (PROVA-ETICHETTA non parte)', async t => {
  const { sim } = await setup(t, { mode: 'anteprima' });
  await sim.cycle(1, 1100);
  assert.equal(sim.service.status().gestionale.lavorazioneAttiva, null, 'letta: nessuna lavorazione attiva');
  sim.gestionale.line = 'linea-PROVA-altra';
  await sim.cycle(1, 11_000);
  assert.ok(!('lavorazioneAttiva' in sim.service.status().gestionale), 'altra linea: la lettura non vale');
});

// --- Ponte 1.4.6 ---------------------------------------------------------------------------------------------------

test('1.4.6: catch di stampa-raw.ps1: causa dall’eccezione interna su una riga sola; risposte entro 200 caratteri anche con la coda di 64', () => {
  // Il catch usa Get-CausaEccezione, che passa da ConvertTo-RigaUnica (rosso se una delle due cambia strada).
  assert.match(PS1, /\} catch \{[\s\S]{0,400}\$messaggio = Get-CausaEccezione \$_\.Exception/);
  assert.match(PS1_CODA, /function Get-CausaEccezione\(\$Eccezione\) \{[\s\S]{0,300}return ConvertTo-RigaUnica/);
  assert.match(PS1_CODA, /function Join-Causa\(\[string\]\$Testo, \[string\]\$Causa, \[int\]\$Massimo = 200\)/);
  const send = 'Inviati 512 byte su 900: lavoro annullato.';
  const cases = queue => [
    psReply("$esitoCoda -eq 'sparito'", queue, send),
    psReply('if (-not $annullato) { Write-Output', queue, `AbortPrinter: Accesso negato.; ${send}`),
    psReply('lavoro annullato ma ancora in coda o coda non leggibile', queue, send),
  ];
  const [a, b, c] = cases('TERMICO DIRETTO');
  assert.deepEqual([a.length, b.length, c.length], [197, 200, 200]);
  assert.ok(a.includes('Inviati 512 byte'), 'causa intera nel caso 1');
  assert.ok(b.indexOf('AbortPrinter') < b.indexOf('Inviati'), 'AbortPrinter prima della causa');
  for (const r of cases('C'.repeat(64))) {
    assert.ok(r.length <= 200);
    assert.ok(r.startsWith('ERRORE: ESITO INCERTO: '));
  }
  for (const r of cases('C'.repeat(64)).slice(1)) {
    assert.ok(r.slice(0, 200).includes('CODA BLOCCATA') && r.slice(0, 200).includes("Zebra spenta finche'"), r);
    assert.match(r, QUEUE_SUSPECT);
  }
  // Etichetta non tolta: «Eliminazione in corso» e «Zebra spenta» prima del nome della coda, anche con 64 caratteri.
  const nonTolta = psReply("'non-tolta'", 'C'.repeat(64));
  // Il ponte tiene i primi 200 caratteri: lì ci sono CODA BLOCCATA, «Zebra spenta» e «Eliminazione in corso».
  const head = nonTolta.slice(0, 200);
  assert.ok(head.includes('CODA BLOCCATA') && head.includes("Zebra spenta finche'") && head.includes("anche 'Eliminazione in corso'"), head);
  assert.ok(psReply("'non-tolta'", 'TERMICO DIRETTO').length <= 200);
  assert.ok(nonTolta.indexOf('Eliminazione in corso') < nonTolta.indexOf('C'.repeat(64)));
});

test('1.4.6: un invio riuscito non toglie l’avviso «in ritardo» (resta i suoi 30 minuti); il riquadro torna «pronta» come nella 1.4.5', async t => {
  let stato = 'NON PRONTA: stato Normal, lavori in coda 1, lavori del ponte 1';
  const replies = [psReply("'non-confermata'", 'Deleting', 'TERMICO PROVA'), 'RIFIUTATA: Nella coda ci sono 1 lavori in attesa: etichetta non inviata, per non stamparla in ritardo.'];
  let sends = 0;
  const sender = async ({ action }) => {
    if (action === 'Stato') return { ok: true, message: stato };
    sends++;
    const r = replies[sends - 1];
    return r ? { ok: false, message: r } : { ok: true, message: 'INVIATA 900 byte, uscita dalla coda in 1 s (stati: Printing)' };
  };
  const { sim } = await setup(t, { sender });
  // A: rimozione non confermata (etichetta ferma).
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  // B: IDENT. nuovo, rifiutato (coda occupata).
  sim.gestionale.activeSession.label = label(sim, job(sim, 2, '72'));
  await sim.cycle(1, 1100); await settle();
  assert.equal(sim.service.printer.status().lastJob.result, 'errore');
  // Controllo di stato: A sparita senza conferma (forse stampata in ritardo).
  stato = STATO_SPARITA;
  await sim.cycle(1, 61_000); await settle();
  let st = sim.service.printer.status();
  assert.ok(st.lateWarning?.at);
  // B riprovata e inviata.
  stato = 'PRONTA';
  await sim.cycle(1, 11_000); await settle();
  st = sim.service.printer.status();
  assert.equal(st.lastJob.id, 'S1:2'); assert.equal(st.lastJob.result, 'inviata');
  assert.ok(st.lateWarning?.at, 'l’avviso «in ritardo» resta dopo l’invio riuscito');
  assert.deepEqual([st.state, st.message], ['pronta', null], 'il riquadro «Etichettatrice» come nella 1.4.5');
  assert.ok(sim.service.status().etichettatrice.etichettaForseInRitardo?.at, 'anche in stato.json');
  sim.clock.t += 31 * 60_000;
  st = sim.service.printer.status();
  assert.equal(st.lateWarning, null, 'dopo 31 minuti si azzera');
  assert.equal(st.state, 'pronta');
});

test('1.4.6: un invio che scade dopo un errore prima dell’invio tiene la causa (modello diverso); senza errore prima il messaggio di oggi', async t => {
  const { sim, sent } = await setup(t);
  await sim.cycle();
  const file = join(sim.config.printer.templatesDir, 'PROVA__CORNETTO.zpl');
  writeFileSync(file, readFileSync(file, 'utf8').replace('CORNETTO PROVA', 'CORNETTO MODIFICATO'), 'utf8');
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1, '63/1', 400)) });
  await sim.cycle(1, 1100); await settle();
  let st = sim.service.printer.status();
  assert.equal(st.lastJob.result, 'errore'); assert.match(st.lastJob.message, /diverso da quello del catalogo/);
  await new Promise(r => setTimeout(r, 500)); // l'ora del gestionale passa notAfter
  await sim.cycle(1, 1100); await settle();
  st = sim.service.printer.status();
  assert.equal(st.lastJob.result, 'scaduta');
  assert.match(st.lastJob.message, /^Invio arrivato troppo tardi: non stampato \(stampare da ZebraDesigner se serve\)\. Ultimo errore: il modello sul PC è diverso da quello del catalogo/);
  assert.ok(st.lastJob.message.length <= 200);
  assert.equal(sent.length, 0, 'nessun invio');
  // Un altro invio già scaduto all'arrivo, senza errori prima: il messaggio di oggi.
  sim.gestionale.activeSession.label = label(sim, job(sim, 2, '72', -1000));
  await sim.cycle(1, 1100); await settle();
  st = sim.service.printer.status();
  assert.deepEqual([st.lastJob.id, st.lastJob.result, st.lastJob.message], ['S1:2', 'scaduta', 'Invio arrivato troppo tardi: non stampato (stampare da ZebraDesigner se serve).']);
});

// --- Ponte veloce (C1, decisione di Teo del 17/12/2026): tempi dell'etichettatrice e tentativi ---------------------------
// Dal ponte 1.4.9 (A2 del 17/12/2026) un errore certo prima dell'invio si riprova finché vale l'invio, come nella 1.4.6, e fra
// un tentativo e il successivo gira sempre un controllo di stato.

const RIFIUTATA_CODA = 'RIFIUTATA: Nella coda ci sono 1 lavori in attesa: etichetta non inviata, per non stamparla in ritardo.';

test('A2: lavoro fermo nella coda di Windows: un controllo di stato prima di ogni nuovo tentativo, l’etichetta parte quando la coda si libera', async t => {
  const order = [];
  let stati = 0; let stuck = true;
  const sender = async ({ action }) => {
    order.push(action);
    if (action === 'Stato') {
      // Il controllo di stato toglie i lavori del ponte rimasti; qui la coda si libera al quinto controllo.
      stati++; if (stati >= 5) stuck = false;
      return { ok: true, message: stuck ? 'NON PRONTA: stato Normal, lavori in coda 1, lavori del ponte 1' : 'PRONTA' };
    }
    return stuck ? { ok: false, message: RIFIUTATA_CODA } : { ok: true, message: 'INVIATA 900 byte, uscita dalla coda in 1 s (stati: Printing)' };
  };
  const { sim, log } = await setup(t, { sender });
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  const from = sim.clock.t;
  await sim.cycle(1, 1100); await settle();
  assert.equal(order.filter(a => a === 'Invia').length, 1);
  for (let i = 0; i < 8 && sim.service.printer.status().lastJob?.result !== 'inviata'; i++) { await sim.cycle(1, 11_000); await settle(); }
  const st = sim.service.printer.status();
  assert.deepEqual([st.lastJob.id, st.lastJob.result], ['S1:1', 'inviata'], 'partita appena la coda si è liberata');
  const invii = order.filter(a => a === 'Invia').length;
  assert.ok(invii > 3, `nessun limite di 3 tentativi (${invii} invii)`);
  // Fra due invii c'è sempre almeno un controllo di stato.
  const pairs = order.join(',').split('Invia').slice(1, -1);
  assert.equal(pairs.length, invii - 1);
  for (const between of pairs) assert.match(between, /Stato/, `controllo di stato fra due tentativi: ${order.join(',')}`);
  assert.ok(sim.clock.t - from < 60_000, 'tutto prima del controllo di stato periodico (statusEveryMs 60 s)');
  assert.ok(sim.service.printer.done.has('S1:1'));
  assert.equal(sim.service.store.getState('labelJobAttempts') ?? null, null, 'nessun conteggio dei tentativi salvato');
  const alarms = log().split('\n').filter(l => /ALLARME.*S1:1 NON stampata/.test(l));
  assert.equal(alarms.length, 1, 'un solo allarme per i rifiuti che si riprovano');
  assert.match(alarms[0], /Si riprova alla prossima lettura finché vale l’invio\. Il conteggio continua/);
  assert.doesNotMatch(log(), /NON RIPROVA|tentativi/);
});

test('A2: Zebra non pronta per 60 s all’avvio: si riprova a ogni lettura e l’etichetta parte appena è pronta', async t => {
  let readyAt = Infinity; let clock = null;
  const invii = [];
  const sender = async ({ action }) => {
    if (action === 'Stato') return { ok: true, message: clock.t >= readyAt ? 'PRONTA' : 'NON PRONTA: stato Offline, lavori in coda 0, lavori del ponte 0' };
    invii.push(clock.t);
    return clock.t >= readyAt ? { ok: true, message: 'INVIATA 900 byte, uscita dalla coda in 1 s (stati: Printing)' } : { ok: false, message: 'RIFIUTATA: Stampante non pronta (stato Offline): etichetta non inviata.' };
  };
  const { sim } = await setup(t, { sender });
  clock = sim.clock; readyAt = sim.clock.t + 60_000;
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  for (let i = 0; i < 120 && sim.service.printer.status().lastJob?.result !== 'inviata'; i++) { await sim.cycle(1, 1000); await settle(); }
  const st = sim.service.printer.status();
  assert.deepEqual([st.lastJob.id, st.lastJob.result], ['S1:1', 'inviata']);
  const before = invii.filter(at => at < readyAt);
  assert.ok(before.length > 3, `tentativi a Zebra non pronta: ${before.length}`);
  const after = invii.filter(at => at >= readyAt);
  assert.equal(after.length, 1, 'il primo tentativo con la Zebra pronta riesce');
  assert.ok(after[0] - readyAt <= 10_000 + 1000, `partita ${after[0] - readyAt} ms dopo, entro la lettura seguente (syncMs)`);
});

test('errore prima dell’invio nel ponte (modello diverso): si riprova finché vale l’invio; con il modello rimesso a posto parte', async t => {
  const { sim, sent } = await setup(t);
  await sim.cycle();
  const file = join(sim.config.printer.templatesDir, 'PROVA__CORNETTO.zpl');
  const original = readFileSync(file, 'utf8');
  writeFileSync(file, original.replace('CORNETTO PROVA', 'CORNETTO MODIFICATO'), 'utf8');
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  await sim.cycle(1, 1100); await settle();
  for (let i = 0; i < 4; i++) { await sim.cycle(1, 11_000); await settle(); }
  assert.equal(sim.service.printer.status().lastJob.result, 'errore');
  assert.match(sim.service.printer.status().lastJob.message, /^il modello sul PC è diverso da quello del catalogo/);
  assert.equal(sim.service.printer.done.has('S1:1'), false, 'dopo cinque tentativi si riprova ancora');
  writeFileSync(file, original, 'utf8');
  await sim.cycle(1, 11_000); await settle();
  assert.equal(sent.length, 1, 'modello rimesso a posto: l’etichetta parte');
  assert.equal(sim.service.printer.status().lastJob.result, 'inviata');
});

test('C1: esito incerto o non raggiungibile dopo l’invio: un solo invio, mai ritentato', async t => {
  const replies = [
    { ok: false, message: 'ERRORE: ESITO INCERTO: lettura della coda non riuscita durante l’attesa' },
    { ok: false, message: 'Nessuna risposta entro 60 s.' },
    { ok: true, message: 'risposta strana' },
    { ok: false, message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata (stati: Spooling).' },
  ];
  for (const reply of replies) {
    let invii = 0;
    const sender = async ({ action }) => { if (action === 'Stato') return { ok: true, message: 'PRONTA' }; invii++; return reply; };
    const { sim } = await setup(t, { sender });
    sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
    await sim.cycle(1, 1100); await settle();
    for (let i = 0; i < 4; i++) { await sim.cycle(1, 11_000); await settle(); }
    assert.equal(invii, 1, `un solo invio: ${reply.message}`);
    assert.ok(sim.service.printer.done.has('S1:1'));
  }
});

test('C1: un invio offerto dall’esito della lettura parte prima del controllo di stato dello stesso ciclo', async t => {
  const order = [];
  const sender = async ({ action }) => { order.push(action); return { ok: true, message: action === 'Stato' ? 'PRONTA' : 'INVIATA 900 byte, uscita dalla coda in 1 s (stati: Printing)' }; };
  const { sim } = await setup(t, { sender });
  await sim.cycle(1, 1100); await settle();
  assert.deepEqual(order, ['Stato']);
  sim.gestionale.openSession({ id: 'S1', productCode: 'C1', lotCode: '261128', startedAt: new Date(sim.clock.t).toISOString(), label: label(sim, job(sim, 1)) });
  // Controllo di stato di nuovo dovuto (statusEveryMs) e, nello stesso ciclo, l'esito di una lettura arrivato durante la
  // lettura del LOGO! (tenuto da parte e applicato nel ciclo, come in veloce.test.mjs).
  sim.advance(61_000);
  const service = sim.service;
  const read = service.plc.read.bind(service.plc);
  service.plc.read = async () => {
    const result = await service.transmitter.getActiveSession();
    service.syncResult = { result, key: service.stateKey };
    return read();
  };
  await service.cycle();
  service.plc.read = read;
  await service.settle(); await settle();
  assert.deepEqual(order, ['Stato', 'Invia'], 'l’invio non aspetta un controllo di stato avviato nello stesso ciclo');
  assert.equal(service.printer.status().lastJob.result, 'inviata');
});

// La condizione «invio in coda» di #maybeCheck è una difesa: tick() fa partire l'invio (busy) prima di arrivarci, quindi da
// tick() non è raggiungibile da sola. Questo test controlla il comportamento visibile: prima l'invio, poi il controllo di stato.
test('C1: tick() fa partire l’invio rimasto in coda prima di qualsiasi controllo di stato; a coda vuota il controllo riparte', async () => {
  const { LabelPrinter } = await import('../core/printer.mjs');
  const dataDir = mkdtempSync(join(tmpdir(), 'ponte-stampa-test-'));
  const templatesDir = mkdtempSync(join(tmpdir(), 'ponte-modelli-'));
  try {
    writeFileSync(join(templatesDir, 'PROVA__CORNETTO.zpl'), TEMPLATE, 'utf8');
    const state = new Map();
    const store = { getState: k => state.get(k), setState: (k, v) => state.set(k, v) };
    const order = [];
    const sender = async ({ action }) => { order.push(action); return { ok: true, message: action === 'Stato' ? 'PRONTA' : 'INVIATA 900 byte' }; };
    const p = new LabelPrinter({ config: { mode: 'automatica', templatesDir, queue: 'TERMICO PROVA', statusEveryMs: 60_000, queueWaitMs: 15_000 }, dataDir, store, log: () => {}, sender });
    const j = job(null, 1);
    p.queue.push({ job: j, label: label(null, j), productCode: 'C1' }); // invio in coda non ancora partito
    p.tick();
    for (let i = 0; i < 100 && (p.busy || p.checking || p.queue.length); i++) { await p.idle; await new Promise(r => setTimeout(r, 5)); }
    assert.deepEqual(order, ['Invia'], 'prima l’invio, nessun controllo di stato con l’invio in coda');
    p.tick();
    for (let i = 0; i < 100 && (p.busy || p.checking); i++) await new Promise(r => setTimeout(r, 5));
    assert.deepEqual(order, ['Invia', 'Stato'], 'coda vuota: il controllo di stato riparte');
  } finally { rmSync(dataDir, { recursive: true, force: true }); rmSync(templatesDir, { recursive: true, force: true }); }
});

// L'esito di una lettura può arrivare (offer) prima di qualsiasi tick() del ciclo: il controllo prima del nuovo tentativo
// deve partire lo stesso, dall'invio.
test('A2: errore prima dell’invio e nuova offerta senza tick(): prima il controllo di stato, poi il nuovo tentativo', async () => {
  const { LabelPrinter } = await import('../core/printer.mjs');
  const dataDir = mkdtempSync(join(tmpdir(), 'ponte-stampa-test-'));
  const templatesDir = mkdtempSync(join(tmpdir(), 'ponte-modelli-'));
  try {
    writeFileSync(join(templatesDir, 'PROVA__CORNETTO.zpl'), TEMPLATE, 'utf8');
    const state = new Map();
    const store = { getState: k => state.get(k), setState: (k, v) => state.set(k, v) };
    const order = [];
    const sender = async ({ action }) => {
      order.push(action);
      if (action === 'Stato') return { ok: true, message: 'PRONTA' };
      return order.filter(a => a === 'Invia').length === 1 ? { ok: false, message: RIFIUTATA_CODA } : { ok: true, message: 'INVIATA 900 byte' };
    };
    const p = new LabelPrinter({ config: { mode: 'automatica', templatesDir, queue: 'TERMICO PROVA', statusEveryMs: 60_000, queueWaitMs: 15_000 }, dataDir, store, log: () => {}, sender });
    const j = job(null, 1);
    const session = { id: 'S1', productCode: 'C1', label: label(null, j) };
    const idle = async () => { for (let i = 0; i < 400 && (p.busy || p.checking || p.queue.length); i++) { await p.idle; await new Promise(r => setTimeout(r, 5)); } };
    p.offer(session, new Date().toISOString()); await idle();
    assert.deepEqual(order, ['Invia']);
    p.offer(session, new Date().toISOString()); await idle();
    assert.deepEqual(order, ['Invia', 'Stato', 'Invia'], 'il controllo di stato gira prima del nuovo tentativo');
    assert.equal(p.status().lastJob.result, 'inviata');
  } finally { rmSync(dataDir, { recursive: true, force: true }); rmSync(templatesDir, { recursive: true, force: true }); }
});

// A2: dopo un rifiuto prima dell'invio il controllo di stato parte già al tick() seguente del ciclo, anche senza una nuova
// lettura del gestionale e con statusEveryMs non ancora passato: così lo stato non resta «RIFIUTATA» fino all'offerta dopo,
// e il tentativo seguente non aspetta anche il tempo di un PowerShell Stato.
test('A2: rifiuto prima dell’invio, poi un solo tick() senza lettura: il controllo di stato è già partito', async () => {
  const { LabelPrinter } = await import('../core/printer.mjs');
  const dataDir = mkdtempSync(join(tmpdir(), 'ponte-stampa-test-'));
  const templatesDir = mkdtempSync(join(tmpdir(), 'ponte-modelli-'));
  try {
    writeFileSync(join(templatesDir, 'PROVA__CORNETTO.zpl'), TEMPLATE, 'utf8');
    const state = new Map();
    const store = { getState: k => state.get(k), setState: (k, v) => state.set(k, v) };
    const order = [];
    const sender = async ({ action }) => { order.push(action); return action === 'Stato' ? { ok: true, message: 'PRONTA' } : { ok: false, message: RIFIUTATA_CODA }; };
    const p = new LabelPrinter({ config: { mode: 'automatica', templatesDir, queue: 'TERMICO PROVA', statusEveryMs: 60_000, queueWaitMs: 15_000 }, dataDir, store, log: () => {}, sender });
    const idle = async () => { for (let i = 0; i < 400 && (p.busy || p.checking || p.queue.length); i++) { await p.idle; await new Promise(r => setTimeout(r, 5)); } };
    p.tick(); await idle(); // primo controllo di stato: il prossimo normale solo fra 60 s
    assert.deepEqual(order, ['Stato']);
    const j = job(null, 1);
    p.offer({ id: 'S1', productCode: 'C1', label: label(null, j) }, new Date().toISOString()); await idle();
    assert.deepEqual(order, ['Stato', 'Invia']);
    assert.equal(p.checkBeforeRetry, true);
    p.tick(); await idle();
    assert.deepEqual(order, ['Stato', 'Invia', 'Stato'], 'controllo di stato subito dopo il rifiuto, senza aspettare statusEveryMs né una nuova lettura');
    assert.equal(p.checkBeforeRetry, false);
  } finally { rmSync(dataDir, { recursive: true, force: true }); rmSync(templatesDir, { recursive: true, force: true }); }
});
