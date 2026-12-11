/**
 * Righe dell'etichetta sulla pagina Linea (lib/label-line.ts) e avviso «forse stampata in ritardo» nel heartbeat.
 * Regola fissa: mentre il ponte può ancora stampare lo stesso invio (riprova, o ponte muto prima di notAfter)
 * nessuna riga dice di stamparla subito da ZebraDesigner. Solo dati PROVA inventati.
 */
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { activeSession, applyAction, initialState, labelJobDue, type Action, type LabelTemplate, type State } from '../lib/domain.ts';
import { LAST_SEND_BOX, LATE_WARNING_TEXT, NOT_LEFT_TEXT, QUEUE_SILENT_TEXT, QUEUE_SUSPECT_TEXT, SWITCHED_OFF_TEXT, bridgeText, hhmm, labelProgress, labelRetrying, confirmNow, lastJobDetail, lastJobView, lastSendText, lateWarningText, printerText, printerView, sessionLabelLine, switchOnWarning } from '../lib/label-line.ts';
import type { LivePrinter } from '../lib/live.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';

let seq = 0;
const NOW = '2026-11-28T08:00:00.000Z';
const act = (s: State, a: Action, now = NOW) => applyAction(s, a, { now, id: () => 'id-' + (++seq), devicesEnabled: true });
const catalog: LabelTemplate[] = [{ id: 'prova-cornetto', folder: 'PROVA CORNETTI', name: 'CORNETTO PROVA.nlbl', codes: ['C1'], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: 'a'.repeat(64), nlblSha256: 'b'.repeat(64) }];
function running(print = true) {
  let s = act(initialState(), { type: 'product.add', product: { code: 'C1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'labels.import', labels: catalog });
  s = act(s, { type: 'settings.update', settings: { labelPrint: 'automatica' } });
  s = act(s, { type: 'production.start', code: 'C1', operator: 'Operatore prova', ident: '63/1', counting: 'device' });
  if (!print) s = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
  return s;
}
const printer = (extra: Partial<LivePrinter> = {}, job: Partial<NonNullable<LivePrinter['lastJob']>> | null = null): LivePrinter => ({ mode: 'automatica', state: 'pronta', message: null, templates: 3, lastSentAt: null, queueSuspect: null, lastJob: job ? { id: null, at: NOW, result: null, message: null, lotText: null, ident: '63/1', ...job } : null, ...extra });
const BEFORE = '2026-11-28T08:02:00.000Z'; // l'invio vale 10 minuti
const AFTER = '2026-11-28T08:11:00.000Z';
// Un'istruzione di stampa immediata: «…: stampare da ZebraDesigner», «…. Stamparla da ZebraDesigner» o «… e stampare da ZebraDesigner».
const PRINT_NOW = /[.:]\s*stampa(re|rla) da ZebraDesigner|\be stampar(e|la) da ZebraDesigner/i;
const AUTO = 'automatica' as const;
// Messaggio vero di Node quando il file ZPL manca nella cartella dei modelli: in inglese e, con un percorso vero, oltre 120 caratteri.
const ENOENT = "ENOENT: no such file or directory, open 'C:\\modelli\\PROVA__CORNETTO.zpl'";
const ENOENT_LONG = "ENOENT: no such file or directory, open 'C:\\Users\\Reparto\\Documents\\Modelli etichette PROVA\\PROVA CORNETTI\\PROVA__CORNETTO_GRANDE.zpl'";
/** Invio aperto come lo calcola la pagina Linea (components/line-app.tsx): solo per la lavorazione attiva. */
const pageDue = (st: State) => { const cur = activeSession(st); return cur?.label ? labelJobDue(st, cur.label, cur) : null; };

test('il ponte riprova solo per l’invio aperto e prima di notAfter: riga e «Ultimo invio alla Zebra» d’accordo', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const refused = { id: due.id, result: 'errore', message: 'RIFIUTATA: coda occupata' };
  const line = labelProgress(run.label!, run, s, printer({}, refused), BEFORE, true);
  assert.equal(line.tone, 'amber');
  assert.match(line.text, /non ancora partita \(coda occupata\): il ponte riprova da solo fino alle \d{2}:\d{2}, poi stamparla/);
  assert.deepEqual(lastJobView(printer({}, refused).lastJob!, due, BEFORE, AUTO), { text: 'non ancora partita, il ponte riprova', tone: 'warn' });
  // Dopo notAfter o con un invio vecchio: non partirà più, rosso e «non partita, non stampata» (stampa spenta e lavorazione
  // chiusa, con gli stati veri, nel test seguente).
  for (const [job, d, at] of [[refused, due, AFTER], [{ ...refused, id: run.id + ':0' }, due, BEFORE]] as const) {
    assert.equal(labelRetrying(printer({}, job).lastJob, d, at, AUTO), false);
    assert.deepEqual(lastJobView(printer({}, job).lastJob!, d, at, AUTO), { text: 'non partita, non stampata', tone: 'bad' });
  }
  assert.match(labelProgress(run.label!, run, s, printer({}, refused), AFTER, true).text, /^etichetta NON stampata \(coda occupata\): stampare da ZebraDesigner\.$/);
  // Senza ora del server si resta prudenti: il ponte può ancora stampare.
  assert.equal(labelRetrying(printer({}, refused).lastJob, due, null, AUTO), true);
});

test('stampa spenta, riaccesa e lavorazione chiusa, sugli stati veri: riga e «Ultimo invio alla Zebra» d’accordo', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const p = printer({}, { id: due.id, result: 'errore', message: 'RIFIUTATA: coda occupata' });
  // Spenta in Configurazione: il ponte non riceve più l'invio.
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } }); const offRun = activeSession(off)!;
  assert.equal(pageDue(off), null);
  assert.deepEqual(lastJobView(p.lastJob!, pageDue(off), BEFORE, AUTO), { text: 'non partita, non stampata', tone: 'bad' });
  // Invio non chiuso (rifiutata, ponte in automatica, prima di notAfter): ambra, aspettare e non riaccendere prima dell'ora.
  assert.deepEqual(sessionLabelLine(offRun, off, p, BEFORE, true), { text: `${SWITCHED_OFF_TEXT} Prima aspettare 2 minuti dallo spegnimento e guardare «Ultimo invio alla Zebra»: il ponte può avere già in invio questa etichetta. Non riaccendere la stampa automatica prima delle ${hhmm(due.notAfter)} con questa lavorazione aperta: il ponte la stamperebbe anche lui.`, tone: 'amber' });
  // Riaccesa prima della scadenza: lo stesso invio (nessuno nuovo) torna aperto e il ponte lo riprova.
  const on = act(off, { type: 'settings.update', settings: { labelPrint: 'automatica' } }); const onRun = activeSession(on)!;
  assert.equal(onRun.label!.jobs.length, 1, 'un solo invio');
  assert.equal(pageDue(on)?.id, due.id);
  assert.deepEqual(lastJobView(p.lastJob!, pageDue(on), BEFORE, AUTO), { text: 'non ancora partita, il ponte riprova', tone: 'warn' });
  const onLine = sessionLabelLine(onRun, on, p, BEFORE, true)!;
  assert.equal(onLine.tone, 'amber'); assert.match(onLine.text, /il ponte riprova da solo fino alle \d{2}:\d{2}/);
  // Lavorazione chiusa con la stampa accesa: nessun invio aperto.
  const closed = act(s, { type: 'production.close', sessionId: run.id, override: 'Prova etichette', cartons: 0 });
  assert.equal(activeSession(closed), undefined); assert.equal(pageDue(closed), null);
  assert.deepEqual(lastJobView(p.lastJob!, pageDue(closed), BEFORE, AUTO), { text: 'non partita, non stampata', tone: 'bad' });
  // Poi un avvio con un file .nlbl diverso dal catalogo: niente stampa automatica, nessun invio.
  const mism = act(closed, { type: 'production.start', code: 'C1', operator: 'Operatore prova', ident: 'G1', counting: 'device', labelId: 'prova-cornetto', labelFileSha256: 'c'.repeat(64) });
  const mRun = activeSession(mism)!;
  assert.deepEqual([mRun.label!.fileMismatch, mRun.label!.auto, mRun.label!.jobs.length], [true, false, 0]);
  assert.equal(pageDue(mism), null);
  assert.deepEqual(sessionLabelLine(mRun, mism, printer({ queueSuspect: { at: NOW } }), BEFORE, true), { text: 'file caricato diverso dal catalogo: stampare da ZebraDesigner e rifare il catalogo sul PC del reparto. ' + QUEUE_SUSPECT_TEXT, tone: 'amber' });
});

test('etichetta ferma nella coda mentre il ponte riprova: toglierla, accendere la Zebra, niente stampa a mano prima dell’ora', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const p = printer({ queueSuspect: { at: NOW } }, { id: due.id, result: 'errore', message: 'RIFIUTATA: coda occupata' });
  const line = labelProgress(run.label!, run, s, p, BEFORE, true);
  assert.equal(line.tone, 'amber');
  assert.match(line.text, /^etichetta non ancora partita: un’etichetta del ponte è ferma nella coda di Windows\. Toglierla \(Annulla\) e accendere la Zebra solo quando nella coda non resta nessun lavoro del ponte, neanche «Eliminazione in corso»: il ponte riprova da solo fino alle \d{2}:\d{2}\. Non stamparla da ZebraDesigner prima di quell’ora, a meno che non si spenga la stampa automatica in Configurazione: dopo lo spegnimento aspettare 2 minuti e non riaccenderla prima delle \d{2}:\d{2}\.$/);
  assert.ok(!line.text.includes('poi stamparla da ZebraDesigner') && !line.text.includes('e stampare da ZebraDesigner') && !line.text.includes(QUEUE_SUSPECT_TEXT));
  // La frase del ponte muto: niente Zebra accesa con un lavoro del ponte ancora in coda, e nessun «stampa».
  assert.equal(QUEUE_SILENT_TEXT, 'C’è un’etichetta del ponte ferma nella coda di Windows: toglierla e accendere la Zebra solo quando nella coda non resta nessun lavoro del ponte, neanche «Eliminazione in corso».');
  assert.doesNotMatch(QUEUE_SILENT_TEXT, /stampa/);
});

test('nessuna istruzione di stampa immediata mentre il ponte può ancora stampare lo stesso invio', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  for (const queue of [false, true]) for (const silent of [false, true]) for (const job of [null, { id: due.id, result: 'errore', message: 'RIFIUTATA: stampante non pronta' }]) {
    const line = labelProgress(run.label!, run, s, printer({ queueSuspect: queue ? { at: NOW } : null }, job), BEFORE, true, silent);
    assert.doesNotMatch(line.text, PRINT_NOW, JSON.stringify({ queue, silent, job: Boolean(job), text: line.text }));
    if (silent) assert.match(line.text, /quindi non stamparla a mano prima\. Dopo quell’ora, stamparla da ZebraDesigner/);
    // Ponte muto: la frase della coda è la sua, senza «stampare».
    if (silent && queue) assert.ok(line.text.endsWith(QUEUE_SILENT_TEXT) && !line.text.includes(QUEUE_SUSPECT_TEXT));
  }
});

test('etichetta forse ferma nella coda: la frase compare una volta in ogni riga, e il blu diventa ambra', () => {
  const q = { queueSuspect: { at: NOW } };
  // Stampa spenta in Configurazione (azzurro senza avviso).
  const off = running(false); const offRun = activeSession(off)!;
  assert.equal(labelProgress(offRun.label!, offRun, off, printer(), AFTER, true).tone, 'info');
  const offLine = labelProgress(offRun.label!, offRun, off, printer(q), AFTER, true);
  assert.equal(offLine.tone, 'amber'); assert.equal(offLine.text.split(QUEUE_SUSPECT_TEXT).length, 2);
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const cases: [Partial<NonNullable<LivePrinter['lastJob']>> | null, Partial<LivePrinter>, string][] = [
    [null, {}, 'info'],                                            // in attesa del ponte
    [{ id: due.id, result: 'inviata' }, {}, 'info'],                // G3-1: un invio alla coda non è mai verde
    [{ id: due.id, result: 'anteprima' }, {}, 'amber'],
    [{ id: due.id, result: 'incerta' }, {}, 'amber'],
    [{ id: due.id, result: 'errore', message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s: tolta dalla coda, NON stampata' }, {}, 'bad'],
    [null, { mode: 'anteprima' }, 'amber'],
  ];
  for (const [job, extra, tone] of cases) {
    assert.equal(labelProgress(run.label!, run, s, printer(extra, job), BEFORE, true).tone, tone);
    const line = labelProgress(run.label!, run, s, printer({ ...extra, ...q }, job), BEFORE, true);
    assert.equal(line.tone, tone === 'bad' ? 'bad' : 'amber', line.text);
    assert.equal(line.text.split(QUEUE_SUSPECT_TEXT).length, 2, line.text);
  }
  // Ponte muto e invio scaduto: si stampa a mano, dopo aver tolto l'etichetta ferma.
  assert.ok(labelProgress(run.label!, run, s, printer(q), AFTER, true, true).text.endsWith(QUEUE_SUSPECT_TEXT));
  // Riquadro della lavorazione: modello bloccato, file diverso e stampa automatica spenta per la lavorazione.
  const blocked = { ...run, label: { ...run.label!, status: 'bloccata' as const } };
  const mismatch = { ...run, label: { ...run.label!, fileMismatch: true as const, auto: false } };
  const manual = { ...run, label: { ...run.label!, auto: false } };
  for (const session of [blocked, mismatch, manual]) {
    const line = sessionLabelLine(session, s, printer(q), BEFORE, true)!;
    assert.equal(line.tone, 'amber'); assert.equal(line.text.split(QUEUE_SUSPECT_TEXT).length, 2, line.text);
  }
  assert.equal(sessionLabelLine(manual, s, printer(), BEFORE, true)!.tone, 'info');
  assert.equal(QUEUE_SUSPECT_TEXT, 'Un’etichetta del ponte può essere ferma nella coda di Windows: toglierla e non accendere la Zebra finché c’è un lavoro del ponte, anche «Eliminazione in corso».');
});

test('heartbeat: lateWarning del ponte salvato a parte, solo l’ora; letto dalla pagina Linea', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  const origin = 'http://127.0.0.1'; const admin = { 'oai-authenticated-user-id': 'admin-prova', 'content-type': 'application/json' };
  type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  const live = await loadRoute<Route>('app/api/workspace/live/route.ts');
  try {
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...admin, origin }, body: '{"op":"create","name":"PC prova"}' }))).json() as { token: string };
    const bearer = { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' };
    const beat = async (printerBlock: object) => {
      await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind('2000-01-01T00:00:00.000Z').run(); // oltre i 5 s tra due heartbeat
      const res = await production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: bearer, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.4.4', queueLength: 0, plc: { reachable: true, lastReadAt: new Date().toISOString() }, session: null, printer: printerBlock }) }));
      assert.equal(res.status, 200);
      return ((await (await live.GET(new Request(origin + '/api/workspace/live', { headers: admin }))).json()) as { live: { printer: LivePrinter } }).live.printer;
    };
    const p = await beat({ mode: 'automatica', state: 'non-raggiungibile', message: 'NON RAGGIUNGIBILE', templates: 3, lateWarning: { at: NOW, testo: 'scartato' }, lastJob: null });
    assert.deepEqual([p.state, p.lateWarning], ['non-raggiungibile', { at: NOW }], 'stato e avviso in ritardo restano separati');
    assert.deepEqual((await beat({ mode: 'automatica', state: 'pronta', lateWarning: { at: 'non è un’ora' } })).lateWarning, { at: null });
    assert.equal((await beat({ mode: 'automatica', state: 'pronta' })).lateWarning, null, 'senza avviso: null');
    assert.equal((await beat({ mode: 'automatica', state: 'pronta', lateWarning: 'sì' })).lateWarning, null);
    assert.match(LATE_WARNING_TEXT, /forse stampata in ritardo\. Controllare l’etichetta sull’applicatore\.$/);
  } finally { await t.close(); }
});

test('errore prima della creazione del lavoro (messaggi veri del ponte 1.4.4): il ponte riprova, causa intera, niente stampa a mano prima dell’ora', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  // bridge/core/printer.mjs: file mancante (readFile), nome non valido, impronta diversa, composeLabel (ZplError).
  const messages = [ENOENT, ENOENT_LONG, 'nome del modello non valido', 'il modello sul PC è diverso da quello del catalogo: rifare il catalogo', 'Modello non utilizzabile: manca il campo del lotto.'];
  assert.ok(ENOENT_LONG.length > 120, 'il messaggio vero può superare i 120 caratteri');
  for (const message of messages) {
    const p = printer({}, { id: due.id, result: 'errore', message });
    const line = labelProgress(run.label!, run, s, p, BEFORE, true);
    assert.equal(line.tone, 'amber');
    const until = line.text.match(/fino alle (\d{2}:\d{2})/)?.[1];
    assert.equal(line.text, `etichetta non ancora partita (${message}): il ponte riprova da solo fino alle ${until}, poi stamparla da ZebraDesigner.`, `causa intera (${message.length} caratteri)`);
    assert.ok(!PRINT_NOW.test(line.text.replace(/, poi stamparla da ZebraDesigner\.$/, '')), line.text);
    assert.deepEqual(lastJobView(p.lastJob!, due, BEFORE, AUTO), { text: 'non ancora partita, il ponte riprova', tone: 'warn' });
    // Con un'etichetta del ponte forse ferma in coda: stessa riga con la causa e la frase della coda; «Toglierla (Annulla)»
    // vale solo per «RIFIUTATA:» (coda occupata).
    const qLine = labelProgress(run.label!, run, s, printer({ queueSuspect: { at: NOW } }, { id: due.id, result: 'errore', message }), BEFORE, true);
    assert.deepEqual(qLine, { text: `${line.text} ${QUEUE_SUSPECT_TEXT}`, tone: 'amber' });
    assert.ok(!qLine.text.includes('Toglierla (Annulla)'), qLine.text);
  }
  // Ponte in anteprima (o spento) sul PC: compone solo il file, non stampa mai. Mai «il ponte riprova», né nella riga né nel riquadro.
  for (const mode of ['anteprima', 'spenta'] as const) {
    const p = printer({ mode }, { id: due.id, result: 'errore', message: ENOENT });
    const line = labelProgress(run.label!, run, s, p, BEFORE, true);
    assert.deepEqual(line, { text: `stampa del ponte ${mode === 'anteprima' ? 'in anteprima' : 'spenta'} sul PC: stampare da ZebraDesigner (IDENT. 63/1).`, tone: 'amber' });
    assert.equal(labelRetrying(p.lastJob, due, BEFORE, mode), false);
    assert.deepEqual(lastJobView(p.lastJob!, due, BEFORE, mode), { text: 'non partita, non stampata', tone: 'bad' });
    assert.doesNotMatch(labelProgress(run.label!, run, s, p, BEFORE, true, true).text, /riprova|parte da sola/);
  }
  // Catalogo reimportato con un'altra impronta del modello: l'invio non è più aperto (labelJobDue null), riga rossa subito.
  const re = act(s, { type: 'labels.import', labels: [{ ...catalog[0], zplSha256: 'c'.repeat(64) }] }); const reRun = activeSession(re)!;
  const reDue = labelJobDue(re, reRun.label); assert.equal(reDue, null); assert.equal(pageDue(re), null);
  const reP = printer({}, { id: due.id, result: 'errore', message: 'il modello sul PC è diverso da quello del catalogo: rifare il catalogo' });
  assert.deepEqual(labelProgress(reRun.label!, reRun, re, reP, BEFORE, true), { text: 'etichetta NON stampata (il modello sul PC è diverso da quello del catalogo: rifare il catalogo): stampare da ZebraDesigner.', tone: 'bad' });
  assert.deepEqual(lastJobView(reP.lastJob!, reDue, BEFORE, AUTO), { text: 'non partita, non stampata', tone: 'bad' });
  // Esiti dopo l'invio: non si riprovano.
  for (const message of ['ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda … tolta dalla coda, NON stampata', 'ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata']) {
    assert.equal(labelRetrying({ id: due.id, at: NOW, result: 'errore', message, lotText: null, ident: '63/1' }, due, BEFORE, AUTO), false, message);
  }
});

test('avviso «forse stampata in ritardo»: la riga non dice di stamparla, dice di guardare l’applicatore', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const p = printer({ lateWarning: { at: NOW } }, { id: due.id, result: 'errore', message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda … tolta dalla coda, NON stampata' });
  const line = labelProgress(run.label!, run, s, p, AFTER, true);
  assert.equal(line.tone, 'amber');
  assert.equal(line.text, `forse stampata in ritardo: guardare se sull’applicatore c’è l’etichetta con IDENT. 63/1 e lotto ${run.label!.lotText}; se manca, stamparla da ZebraDesigner.`);
  assert.doesNotMatch(line.text, /NON stampata/);
});

test('«forse stampata in ritardo» solo per un invio partito e non più nuovo dell’avviso', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const LATE = `forse stampata in ritardo: guardare se sull’applicatore c’è l’etichetta con IDENT. 63/1 e lotto ${run.label!.lotText}; se manca, stamparla da ZebraDesigner.`;
  const T1 = '2026-11-28T08:01:00.000Z'; const T2 = '2026-11-28T08:03:00.000Z';
  const line = (job: Partial<NonNullable<LivePrinter['lastJob']>>, lateAt: string) => labelProgress(run.label!, run, s, printer({ lateWarning: { at: lateAt } }, { id: due.id, ...job }), AFTER, true);
  // Caso vero: rimozione non confermata (CODA BLOCCATA), poi l'avviso del controllo di stato, più nuovo.
  assert.deepEqual(line({ at: T1, result: 'errore', message: 'ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata (Deleting): toglierla da TERMICO DIRETTO' }, T2), { text: LATE, tone: 'amber' });
  // «incerta» che lo dice da sé, alla stessa ora dell'avviso.
  const same = line({ at: T1, result: 'incerta', message: 'ESITO INCERTO: sparita dalla coda senza conferma: forse stampata in ritardo' }, T1);
  assert.deepEqual(same, { text: LATE, tone: 'amber' }); assert.doesNotMatch(same.text, /NON stampata/);
  // Non partita (scaduta, errore prima dell'invio dopo notAfter) o «tolta» più nuova dell'avviso: niente «forse stampata», rosso.
  for (const job of [
    { at: T1, result: 'scaduta', message: 'Invio scaduto prima di partire: non stampato.' },
    { at: T1, result: 'errore', message: ENOENT },
    { at: T2, result: 'errore', message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s: tolta dalla coda, NON stampata' },
  ]) {
    const l = line(job, T1);
    assert.doesNotMatch(l.text, /forse stampata/, JSON.stringify(job));
    assert.equal(l.tone, 'bad', l.text);
  }
});

test('«NON RIPROVA:» (proposta F1 (NON RIPROVA, ramo claude/ponte-1-4-6-proposta-20261129)): il ponte non la riprova, riga rossa subito; senza il prefisso non cambia niente', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const cause = 'il modello sul PC è diverso da quello del catalogo: rifare il catalogo';
  const p = printer({}, { id: due.id, result: 'errore', message: 'NON RIPROVA: ' + cause });
  // Prima della scadenza dell'invio, anche con il ponte muto: il ponte l'ha segnata fatta e non la stamperà.
  for (const silent of [false, true]) {
    assert.deepEqual(labelProgress(run.label!, run, s, p, BEFORE, true, silent), { text: `etichetta NON stampata (${cause}): il ponte non la riprova. Stamparla da ZebraDesigner (IDENT. 63/1) e avvisare l’amministrazione.`, tone: 'bad' });
  }
  assert.equal(labelRetrying(p.lastJob, due, BEFORE, AUTO), false);
  assert.deepEqual(lastJobView(p.lastJob!, due, BEFORE, AUTO), { text: 'non partita, non stampata', tone: 'bad' });
  // Con un'etichetta del ponte forse ferma in coda: la frase della coda, sempre rossa.
  const q = labelProgress(run.label!, run, s, printer({ queueSuspect: { at: NOW } }, { id: due.id, result: 'errore', message: 'NON RIPROVA: ' + ENOENT }), BEFORE, true);
  assert.equal(q.tone, 'bad');
  assert.ok(q.text.startsWith(`etichetta NON stampata (${ENOENT}): il ponte non la riprova.`) && q.text.endsWith(QUEUE_SUSPECT_TEXT), q.text);
  // Solo all'inizio del messaggio: i messaggi dei ponti 1.4.4, 1.4.5 e 1.4.6 restano «il ponte riprova».
  for (const message of [cause, 'RIFIUTATA: coda occupata', 'RIFIUTATA: NON RIPROVA: testo nel mezzo']) {
    const r = printer({}, { id: due.id, result: 'errore', message });
    assert.equal(labelRetrying(r.lastJob, due, BEFORE, AUTO), true, message);
    assert.match(labelProgress(run.label!, run, s, r, BEFORE, true).text, /il ponte riprova da solo fino alle/);
  }
});

test('stampa spenta in Configurazione con un invio non chiuso: aspettare 2 minuti e non riaccendere prima dell’ora (L1, F17 aperta)', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } }); const offRun = activeSession(off)!;
  const NOT_YET = `${SWITCHED_OFF_TEXT} Prima aspettare 2 minuti dallo spegnimento e guardare «Ultimo invio alla Zebra»: il ponte può avere già in invio questa etichetta. Non riaccendere la stampa automatica prima delle ${hhmm(due.notAfter)} con questa lavorazione aperta: il ponte la stamperebbe anche lui.`;
  const line = (p: LivePrinter | null, at = BEFORE) => labelProgress(offRun.label!, offRun, off, p, at, true);
  // Invio non chiuso: RIFIUTATA, errore prima dell'invio, mai ricevuto (nessun esito, o l'esito di un invio precedente).
  for (const job of [{ id: due.id, result: 'errore', message: 'RIFIUTATA: coda occupata' }, { id: due.id, result: 'errore', message: ENOENT }, null, { id: run.id + ':0', result: 'inviata' }]) {
    assert.deepEqual(line(printer({}, job)), { text: NOT_YET, tone: 'amber' }, JSON.stringify(job));
  }
  // Poi il ponte la manda: l'ora dell'invio e «guarda l'applicatore», con l'IDENT.; mai verde (G3-1).
  assert.deepEqual(line(printer({}, { id: due.id, result: 'inviata' })), { text: 'Ultimo invio alla Zebra alle 09:00: guarda l’applicatore (IDENT. 63/1). Stampa automatica spenta in Configurazione: le prossime si stampano da ZebraDesigner.', tone: 'info' });
  // Mai «Non riaccendere» con un invio chiuso, il ponte non in automatica, dopo notAfter o con l'IDENT. cambiato.
  const today = { text: SWITCHED_OFF_TEXT, tone: 'info' };
  for (const job of [{ id: due.id, result: 'scaduta', message: 'Invio scaduto prima di partire: non stampato.' }, { id: due.id, result: 'errore', message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s: tolta dalla coda, NON stampata' }, { id: due.id, result: 'anteprima' }, { id: due.id, result: 'errore', message: 'NON RIPROVA: ' + ENOENT }]) {
    assert.deepEqual(line(printer({}, job)), today, JSON.stringify(job));
  }
  for (const mode of ['anteprima', 'spenta']) assert.deepEqual(line(printer({ mode }, { id: due.id, result: 'errore', message: ENOENT })), today, mode);
  assert.deepEqual(line(null), today, 'ponte senza stampa');
  assert.deepEqual(line(printer({}, { id: due.id, result: 'errore', message: ENOENT }), AFTER), today, 'dopo notAfter');
  // IDENT. cambiato dopo l'ultimo invio (invio vecchio, superato): la riga di oggi.
  const changed = act(off, { type: 'production.ident', sessionId: run.id, ident: '64/1' }); const chRun = activeSession(changed)!;
  assert.equal(chRun.label!.ident, '64/1');
  assert.deepEqual(labelProgress(chRun.label!, chRun, changed, printer({}, { id: due.id, result: 'errore', message: 'RIFIUTATA: coda occupata' }), BEFORE, true), today, 'IDENT. cambiato');
});

test('stampa spenta: esito dello stesso invio (L2)', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } }); const offRun = activeSession(off)!;
  const line = (extra: Partial<LivePrinter>, job: Partial<NonNullable<LivePrinter['lastJob']>>, at = BEFORE) => labelProgress(offRun.label!, offRun, off, printer(extra, job), at, true);
  const UNCERTAIN = `esito incerto: guardare se sull’applicatore c’è l’etichetta con IDENT. 63/1 e lotto ${run.label!.lotText} prima di stamparla da ZebraDesigner (stampa automatica spenta in Configurazione).`;
  // 'inviata' resta neutra (mai verde, G3-1) anche dopo notAfter.
  assert.equal(line({}, { id: due.id, result: 'inviata' }, AFTER).tone, 'info');
  const T1 = '2026-11-28T08:01:00.000Z'; const T2 = '2026-11-28T08:03:00.000Z';
  for (const at of [BEFORE, AFTER]) {
    for (const [extra, job] of [
      [{}, { id: due.id, result: 'incerta', message: 'ESITO INCERTO: risposta non riconosciuta' }],
      [{ lateWarning: { at: T2 } }, { id: due.id, at: T1, result: 'errore', message: 'ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata' }],
    ] as const) {
      const l = line(extra, job, at);
      assert.deepEqual(l, { text: UNCERTAIN, tone: 'amber' });
      assert.doesNotMatch(l.text, PRINT_NOW);
    }
  }
  // Avviso più vecchio dell'invio: la riga di oggi.
  assert.deepEqual(line({ lateWarning: { at: T1 } }, { id: due.id, at: T2, result: 'errore', message: 'ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata' }), { text: SWITCHED_OFF_TEXT, tone: 'info' });
});

test('errore prima dell’invio dopo notAfter: la causa resta nella riga rossa (L3)', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  assert.deepEqual(labelProgress(run.label!, run, s, printer({}, { id: due.id, result: 'errore', message: ENOENT }), AFTER, true), { text: `etichetta NON stampata (${ENOENT}): stampare da ZebraDesigner.`, tone: 'bad' });
  assert.deepEqual(labelProgress(run.label!, run, s, printer({}, { id: due.id, result: 'scaduta', message: 'Invio scaduto prima di partire: non stampato.' }), AFTER, true), { text: 'etichetta NON stampata: stampare da ZebraDesigner.', tone: 'bad' });
  // Tolta dalla coda (G3-1): non si dice «NON stampata» come se fosse certo.
  assert.deepEqual(labelProgress(run.label!, run, s, printer({}, { id: due.id, result: 'errore', message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s: tolta dalla coda, NON stampata' }), AFTER, true), { text: `${NOT_LEFT_TEXT} (IDENT. 63/1).`, tone: 'bad' });
});

test('ponte muto con l’ultima modalità anteprima, prima di notAfter: non stamparla a mano prima dell’ora (L4, F2 aperta)', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const WAIT = `ponte non risponde (ultima modalità: anteprima): non stamparla a mano prima delle ${hhmm(due.notAfter)}. Dopo quell’ora, stamparla da ZebraDesigner (IDENT. 63/1).`;
  for (const job of [null, { id: due.id, result: 'errore', message: ENOENT }]) {
    const l = labelProgress(run.label!, run, s, printer({ mode: 'anteprima' }, job), BEFORE, true, true);
    assert.deepEqual(l, { text: WAIT, tone: 'amber' }, JSON.stringify(job));
    assert.doesNotMatch(l.text, /riprova|parte da sola|invio scaduto/);
    const qL = labelProgress(run.label!, run, s, printer({ mode: 'anteprima', queueSuspect: { at: NOW } }, job), BEFORE, true, true);
    assert.equal(qL.text, `${WAIT} ${QUEUE_SILENT_TEXT}`);
  }
  // Dopo notAfter come prima.
  assert.deepEqual(labelProgress(run.label!, run, s, printer({ mode: 'anteprima' }), AFTER, true, true), { text: 'ponte non risponde e invio scaduto: stampare da ZebraDesigner (IDENT. 63/1).', tone: 'amber' });
  assert.deepEqual(labelProgress(run.label!, run, s, printer({ mode: 'anteprima' }, { id: due.id, result: 'errore', message: ENOENT }), AFTER, true, true), { text: 'stampa del ponte in anteprima sul PC: stampare da ZebraDesigner (IDENT. 63/1).', tone: 'amber' });
});

test('ora scritta per eccesso al minuto: «fino alle» e «non prima delle» mai prima della scadenza vera (NUOVO-LINEA-ORA)', () => {
  assert.equal(hhmm('2026-11-30T08:10:37.000Z'), '09:11');
  assert.equal(hhmm('2026-11-30T08:10:00.000Z'), '09:10');
  assert.equal(hhmm('2026-11-30T08:10:00.001Z'), '09:11');
  assert.equal(hhmm('non è un’ora'), '—');
  // Riga a stampa spenta con un invio che scade a 08:10:37Z: mai «prima delle 09:10».
  const s = running(); const run = activeSession(s)!;
  const job = { ...run.label!.jobs[0], notAfter: '2026-11-28T08:10:37.000Z' };
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } }); const offRun = activeSession(off)!;
  offRun.label!.jobs = [job];
  const l = labelProgress(offRun.label!, offRun, off, printer({}, { id: job.id, result: 'errore', message: 'RIFIUTATA: coda occupata' }), BEFORE, true);
  assert.match(l.text, /prima delle 09:11 con questa lavorazione aperta/);
  assert.doesNotMatch(l.text, /09:10/);
});

test('avviso «forse stampata in ritardo» con la sua ora e i 30 minuti (NUOVO-L6-AVVISO-VECCHIO)', () => {
  const t = lateWarningText({ at: '2026-11-30T08:01:02.000Z' })!;
  assert.ok(t.startsWith(LATE_WARNING_TEXT), t);
  assert.match(t, /avviso delle 09:01:02/);
  assert.match(t, /resta 30 minuti, anche dopo un’etichetta uscita\)$/);
  for (const at of [null, 'non è un’ora']) {
    const n = lateWarningText({ at })!;
    assert.ok(n.startsWith(LATE_WARNING_TEXT) && /30 minuti/.test(n), n);
    assert.doesNotMatch(n, /avviso delle|01:00|\d{2}:\d{2}/, n);
  }
  assert.equal(lateWarningText(null), null);
  assert.equal(lateWarningText(undefined), null);
});

test('stampa spenta e ponte muto con un invio non chiuso: guardare l’applicatore, non «Ultimo invio alla Zebra» (LINEA-L1-PONTE-MUTO)', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } }); const offRun = activeSession(off)!;
  const p = printer({}, { id: due.id, result: 'errore', message: 'RIFIUTATA: coda occupata' });
  const muted = sessionLabelLine(offRun, off, p, BEFORE, true, true)!;
  assert.equal(muted.tone, 'amber');
  assert.match(muted.text, /sull’applicatore c’è l’etichetta con IDENT\. 63\/1 e lotto/);
  assert.match(muted.text, /Non riaccendere la stampa automatica prima delle/);
  assert.doesNotMatch(muted.text, /Ultima etichetta|Ultimo invio alla Zebra/);
  assert.doesNotMatch(muted.text, PRINT_NOW);
  assert.ok(muted.text.startsWith(SWITCHED_OFF_TEXT));
  // Ponte che risponde: la riga di prima.
  assert.match(sessionLabelLine(offRun, off, p, BEFORE, true, false)!.text, /Prima aspettare 2 minuti dallo spegnimento e guardare «Ultimo invio alla Zebra»/);
});

test('stampa spenta e catalogo poi cambiato: riaccesa non ripartirebbe, niente «Non riaccendere» (LINEA-L1-CATALOGO)', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
  const re = act(off, { type: 'labels.import', labels: [{ ...catalog[0], zplSha256: 'c'.repeat(64) }] }); const reRun = activeSession(re)!;
  const p = printer({}, { id: due.id, result: 'errore', message: 'RIFIUTATA: coda occupata' });
  const l = labelProgress(reRun.label!, reRun, re, p, BEFORE, true);
  assert.deepEqual(l, { text: `${SWITCHED_OFF_TEXT} Prima aspettare 2 minuti dallo spegnimento e guardare «Ultimo invio alla Zebra»: il ponte può avere già in invio questa etichetta.`, tone: 'amber' });
  assert.doesNotMatch(l.text, /Non riaccendere/);
  // Catalogo giusto: la riga con «Non riaccendere».
  const offRun = activeSession(off)!;
  assert.match(labelProgress(offRun.label!, offRun, off, p, BEFORE, true).text, /Non riaccendere la stampa automatica prima delle/);
});

test('stampa spenta e IDENT. cambiato: l’esito del vecchio invio non conta (LINEA-L2-PROVA)', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
  const one = act(off, { type: 'production.ident', sessionId: run.id, ident: '64/1' }, '2026-11-28T08:01:00.000Z');
  const back = act(one, { type: 'production.ident', sessionId: run.id, ident: '63/1' }, '2026-11-28T08:01:30.000Z');
  for (const st of [one, back]) {
    const r = activeSession(st)!;
    assert.equal(r.label!.jobs.length, 1, 'un solo invio');
    for (const result of ['inviata', 'incerta']) {
      const job = { id: due.id, result, message: result === 'incerta' ? 'ESITO INCERTO: risposta non riconosciuta' : null };
      assert.deepEqual(labelProgress(r.label!, r, st, printer({}, job), BEFORE, true), { text: SWITCHED_OFF_TEXT, tone: 'info' }, `${r.label!.ident} ${result}`);
    }
  }
});

test('conferma dell’accensione: solo con un invio che tornerebbe valido, sull’ora data (CONF-CONFERMA-ORA)', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
  const before = Date.parse(BEFORE); const after = Date.parse(AFTER);
  assert.equal(switchOnWarning(off, before), `C’è una lavorazione aperta con un invio valido fino alle ${hhmm(due.notAfter)}: accendendo ora il ponte può stamparlo. Se l’etichetta è già stata stampata da ZebraDesigner, non accendere prima di quell’ora.`);
  assert.match(switchOnWarning(off, before), /fino alle \d{2}:\d{2}:/);
  assert.equal(switchOnWarning(off, after), '');
  assert.equal(switchOnWarning(off, Date.parse(due.notAfter)), '', 'alla scadenza esatta non vale più');
  // IDENT. cambiato a stampa spenta, modello tolto dal catalogo, lavorazione chiusa: niente avviso.
  assert.equal(switchOnWarning(act(off, { type: 'production.ident', sessionId: run.id, ident: '64/1' }), before), '');
  assert.equal(switchOnWarning(act(off, { type: 'labels.import', labels: [{ ...catalog[0], codes: ['C2'] }] }), before), '');
  assert.equal(switchOnWarning(act(off, { type: 'production.close', sessionId: run.id, override: 'Prova etichette', cartons: 0 }), before), '');
  // Lavorazione con la stampa automatica spenta per lei (file .nlbl diverso): niente avviso.
  const closed = act(s, { type: 'production.close', sessionId: run.id, override: 'Prova etichette', cartons: 0 });
  const mism = act(closed, { type: 'production.start', code: 'C1', operator: 'Operatore prova', ident: 'G1', counting: 'device', labelId: 'prova-cornetto', labelFileSha256: 'c'.repeat(64) });
  assert.equal(activeSession(mism)!.label!.auto, false);
  assert.equal(switchOnWarning(mism, before), '');
  // Ora del server se valida, altrimenti del browser (confirmNow), come la usa la conferma in Configurazione.
  assert.notEqual(switchOnWarning(off, confirmNow(BEFORE, after)), '', 'browser dopo notAfter, server prima: avviso');
  assert.equal(switchOnWarning(off, confirmNow(AFTER, before)), '', 'browser prima di notAfter, server dopo: niente avviso');
  for (const bad of [null, undefined, '', 'non è un’ora']) {
    assert.equal(confirmNow(bad, before), before, String(bad));
    assert.notEqual(switchOnWarning(off, confirmNow(bad, before)), '', `senza ora del server valida (${String(bad)}): browser`);
    assert.equal(switchOnWarning(off, confirmNow(bad, after)), '', `senza ora del server valida (${String(bad)}): browser dopo`);
  }
  assert.equal(confirmNow(BEFORE, after), before);
});

// G3-1, «parole vere» (pre-consegna G3 del PC reparto, 11/12/2026): la coda di Windows dice solo che i dati sono usciti
// dal PC. Le due frasi del ponte 1.4.6 che rimandano a «Ultima etichetta», copiate da bridge/core/printer.mjs.
const BRIDGE_146_PHRASES = [
  'L’ultima etichetta ha un esito incerto (vedi «Ultima etichetta»): guardare l’applicatore prima di ristamparla. Si riprova con la prossima.',
  'L’ultima etichetta non è stata stampata (vedi «Ultima etichetta»): controllare la Zebra e la coda di Windows. Si riprova con la prossima.',
];

test('G3-1: le due frasi del ponte 1.4.6 che citano «Ultima etichetta» compaiono con il nome nuovo del riquadro', () => {
  // Sono proprio le frasi del ponte, e il ponte non ne ha altre con «Ultima etichetta» nel messaggio di stato.
  const source = readFileSync(new URL('../bridge/core/printer.mjs', import.meta.url), 'utf8');
  for (const phrase of BRIDGE_146_PHRASES) assert.ok(source.includes(`this.message = '${phrase}'`), phrase);
  assert.equal(source.match(/this\.message = '[^']*Ultima etichetta[^']*'/g)?.length, 2, 'due frasi del ponte con «Ultima etichetta»');
  assert.deepEqual(BRIDGE_146_PHRASES.map(bridgeText), [
    'L’ultima etichetta ha un esito incerto (vedi «Ultimo invio alla Zebra»): guardare l’applicatore prima di ristamparla. Si riprova con la prossima.',
    'L’ultima etichetta non è stata stampata (vedi «Ultimo invio alla Zebra»): controllare la Zebra e la coda di Windows. Si riprova con la prossima.',
  ]);
  assert.equal(LAST_SEND_BOX, 'Ultimo invio alla Zebra');
  // Gli altri messaggi restano come li scrive il ponte.
  for (const m of ['NON RAGGIUNGIBILE: prova', 'Coda di Windows libera; la stampante si conferma con la prima etichetta.']) assert.equal(bridgeText(m), m);
});

test('G3-1: un’etichetta solo inviata alla coda non è mai verde né «Pronta»: ora dell’invio e «guarda l’applicatore»', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  // Segnale del ponte 1.4.6: stato «pronta», ultimo invio «inviata» alle 09:00 (ora italiana).
  const p = printer({ lastSentAt: NOW }, { id: due.id, result: 'inviata' });
  assert.deepEqual(labelProgress(run.label!, run, s, p, BEFORE, true), { text: 'Ultimo invio alla Zebra alle 09:00: guarda l’applicatore (IDENT. 63/1).', tone: 'info' });
  assert.deepEqual(lastJobView(p.lastJob!, due, BEFORE, AUTO), { text: 'inviata', tone: '' });
  assert.equal(lastJobDetail(p.lastJob!), null);
  // Il testo del riquadro «Etichettatrice»: con la data se l'invio è di un altro giorno, senza ora se il ponte non la manda.
  assert.equal(lastSendText(NOW, Date.parse(BEFORE)), 'Ultimo invio alla Zebra alle 09:00: guarda l’applicatore');
  assert.equal(lastSendText('2026-11-27T17:20:00.000Z', Date.parse(BEFORE)), 'Ultimo invio alla Zebra il 27/11 alle 18:20: guarda l’applicatore');
  assert.equal(lastSendText(null, Date.parse(BEFORE)), 'Ultimo invio alla Zebra: guarda l’applicatore');
  // Il giorno è quello di Roma, non quello UTC: 23:30 UTC del 10/12 è già l'11/12 a Roma; 22:59:59 UTC è ancora il 10/12.
  assert.equal(lastSendText('2026-12-10T23:30:00.000Z', Date.parse('2026-12-11T08:00:00.000Z')), 'Ultimo invio alla Zebra alle 00:30: guarda l’applicatore');
  assert.equal(lastSendText('2026-12-10T22:59:59.000Z', Date.parse('2026-12-11T08:00:00.000Z')), 'Ultimo invio alla Zebra il 10/12 alle 23:59: guarda l’applicatore');
  // Senza ora del server: l'ora dell'invio, senza data.
  assert.equal(labelProgress(run.label!, run, s, p, null, true).text, 'Ultimo invio alla Zebra alle 09:00: guarda l’applicatore (IDENT. 63/1).');
  // Mai verde e mai «Pronta» nella riga, per nessun esito, con la stampa accesa o spenta, prima e dopo la scadenza.
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } }); const offRun = activeSession(off)!;
  for (const result of ['inviata', 'anteprima', 'incerta', 'scaduta', 'errore']) for (const at of [BEFORE, AFTER]) for (const [st, r] of [[s, run], [off, offRun]] as const) {
    const l = labelProgress(r.label!, r, st, printer({ lastSentAt: NOW }, { id: due.id, result, message: result === 'errore' ? 'RIFIUTATA: coda occupata' : null }), at, true);
    assert.notEqual(l.tone, 'ok', `${result} ${at}`);
    assert.doesNotMatch(l.text, /Pronta/, l.text);
  }
});

test('G3-1: tolta o ferma nella coda (NON RAGGIUNGIBILE): «non partita: guarda l’applicatore; se manca, stampala da ZebraDesigner», mai «NON stampata» come certo', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  assert.equal(NOT_LEFT_TEXT, 'non partita: guarda l’applicatore; se manca, stampala da ZebraDesigner');
  for (const message of [
    'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata (stati: Error).',
    'ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata (Deleting): toglierla da TERMICO DIRETTO',
  ]) {
    const p = printer({}, { id: due.id, result: 'errore', message });
    for (const at of [BEFORE, AFTER]) assert.deepEqual(labelProgress(run.label!, run, s, p, at, true), { text: `${NOT_LEFT_TEXT} (IDENT. 63/1).`, tone: 'bad' }, message);
    assert.deepEqual(lastJobView(p.lastJob!, due, BEFORE, AUTO), { text: NOT_LEFT_TEXT, tone: 'bad' });
    // Il messaggio del ponte con «NON stampata» non si ripete accanto; quello della coda bloccata sì (dice da dove toglierla).
    assert.equal(lastJobDetail(p.lastJob!), /NON stampata/.test(message) ? null : message);
    // Con un'etichetta del ponte forse ferma nella coda: la frase della coda, sempre rossa, come oggi.
    const q = labelProgress(run.label!, run, s, printer({ queueSuspect: { at: NOW } }, { id: due.id, result: 'errore', message }), BEFORE, true);
    assert.equal(q.tone, 'bad');
    assert.ok(q.text.startsWith(NOT_LEFT_TEXT) && q.text.endsWith(QUEUE_SUSPECT_TEXT), q.text);
    assert.doesNotMatch(q.text, /NON stampata/);
  }
  // Gli errori prima dell'invio restano «non partita, non stampata», con il messaggio del ponte accanto.
  const refused = printer({}, { id: due.id, result: 'errore', message: 'RIFIUTATA: coda occupata' }).lastJob!;
  assert.equal(lastJobDetail(refused), 'RIFIUTATA: coda occupata');
  assert.equal(lastJobDetail({ ...refused, result: 'inviata', message: 'INVIATA' }), null);
});

test('G3-1: riquadro «Etichettatrice»: un invio non è mai verde né «Pronta»; dopo «tolta dalla coda» niente «NON stampata»', () => {
  // Ponte 1.4.6 in automatica, stato «pronta»: ora dell'ultimo invio, senza colore (ora del server per la data).
  assert.deepEqual(printerView(printer({ lastSentAt: NOW }), BEFORE), { tone: '', text: 'Ultimo invio alla Zebra alle 09:00: guarda l’applicatore' });
  assert.deepEqual(printerView(printer({ lastSentAt: '2026-11-27T17:20:00.000Z' }), BEFORE), { tone: '', text: 'Ultimo invio alla Zebra il 27/11 alle 18:20: guarda l’applicatore' });
  assert.deepEqual(printerView(printer({ lastSentAt: null }), BEFORE), { tone: '', text: 'Ultimo invio alla Zebra: guarda l’applicatore' });
  // Senza ora del server, l'ora del browser data dalla pagina.
  assert.equal(printerView(printer({ lastSentAt: NOW }), null, Date.parse('2026-11-29T08:00:00.000Z')).text, 'Ultimo invio alla Zebra il 28/11 alle 09:00: guarda l’applicatore');
  // Anteprima: niente va alla Zebra, resta «Pronta (solo anteprima, nessun invio)» (da decidere con il PC reparto).
  assert.deepEqual(printerView(printer({ mode: 'anteprima' }), BEFORE), { tone: 'ok', text: 'Pronta (solo anteprima, nessun invio)' });
  // Gli altri stati come prima.
  assert.deepEqual(printerView(printer({ mode: 'spenta', state: 'errore', message: 'x' }), BEFORE), { tone: '', text: 'Stampa spenta' });
  assert.deepEqual(printerView(printer({ state: 'da-verificare' }), BEFORE), { tone: '', text: 'Da verificare: la coda di Windows è libera, la stampante si conferma con la prima etichetta' });
  assert.deepEqual(printerView(printer({ state: 'in-verifica' }), BEFORE), { tone: '', text: 'In verifica' });
  assert.deepEqual(printerView(printer({ state: 'errore', message: null }), BEFORE), { tone: 'bad', text: 'Non risponde' });
  // In automatica, nessuno stato è verde o dice «Pronta».
  for (const state of ['pronta', 'da-verificare', 'in-verifica', 'errore', 'non-raggiungibile'] as const) {
    const v = printerView(printer({ state, message: 'NON PRONTA: stato Normal', lastSentAt: NOW }), BEFORE);
    assert.notEqual(v.tone, 'ok', state);
    assert.doesNotMatch(v.text, /Pronta/, state);
  }
  // Le due frasi del ponte 1.4.6 con il nome nuovo del riquadro.
  for (const phrase of BRIDGE_146_PHRASES) assert.deepEqual(printerView(printer({ state: 'errore', message: phrase }), BEFORE), { tone: 'bad', text: bridgeText(phrase) });
  // Subito dopo «tolta dalla coda» il ponte 1.4.6 manda lo stato «non-raggiungibile» con la sua risposta: senza «NON stampata».
  const removed = 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata (stati: Error).';
  const said = 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda (stati: Error). Vedi «Ultimo invio alla Zebra».';
  assert.equal(printerText(removed), said);
  assert.deepEqual(printerView(printer({ state: 'non-raggiungibile', message: removed }), BEFORE), { tone: 'bad', text: said });
  // La coda bloccata e gli altri messaggi restano come li scrive il ponte.
  for (const m of ['ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata (Deleting): toglierla da TERMICO DIRETTO', QUEUE_SUSPECT_TEXT, 'Cartella dei modelli non leggibile: ENOENT']) assert.equal(printerText(m), m);
});
