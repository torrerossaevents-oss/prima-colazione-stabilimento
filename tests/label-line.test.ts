/**
 * Righe dell'etichetta sulla pagina Linea (lib/label-line.ts) e avviso «forse stampata in ritardo» nel heartbeat.
 * Regola fissa: mentre il ponte può ancora stampare lo stesso invio (riprova, o ponte muto prima di notAfter)
 * nessuna riga dice di stamparla subito da ZebraDesigner. Parole vere (G3-1): un invio non è mai verde, dice l'ora
 * dell'invio sull'ora del server e manda a guardare l'applicatore. Solo dati PROVA inventati, con ore fisse: nessuna prova
 * dipende dalla data di oggi.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { activeSession, applyAction, initialState, labelJobDue, type Action, type LabelTemplate, type State } from '../lib/domain.ts';
import { BRIDGE_NOT_PRINTED_TEXT, BRIDGE_UNCERTAIN_TEXT, CLOCK_CAPABILITY, LAST_SEND_BOX, LATE_WARNING_TEXT, QUEUE_SILENT_TEXT, QUEUE_SUSPECT_TEXT, SWITCHED_OFF_TEXT, bridgeText, bridgeTimeToServer, hhmm, labelProgress, labelRetrying, confirmNow, lastJobView, lateWarningText, sentClock, sessionLabelLine, switchOnWarning, type LabelLine } from '../lib/label-line.ts';
import type { Live, LivePrinter } from '../lib/live.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';

let seq = 0;
const NOW = '2026-11-28T08:00:00.000Z';
/** NOW nell'ora di Roma: l'ora che il riquadro «Ultimo invio alla Zebra» mostra per gli esiti di printer() (at: NOW). */
const AT_NOW = '09:00';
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
  assert.deepEqual(lastJobView(printer({}, refused).lastJob!, due, BEFORE, AUTO), { text: 'non ancora partita, il ponte riprova', tone: 'warn', time: AT_NOW });
  // Dopo notAfter o con un invio vecchio: non partirà più, rosso e «non partita, non stampata» (stampa spenta e lavorazione
  // chiusa, con gli stati veri, nel test seguente).
  for (const [job, d, at] of [[refused, due, AFTER], [{ ...refused, id: run.id + ':0' }, due, BEFORE]] as const) {
    assert.equal(labelRetrying(printer({}, job).lastJob, d, at, AUTO), false);
    assert.deepEqual(lastJobView(printer({}, job).lastJob!, d, at, AUTO), { text: 'non partita, non stampata', tone: 'bad', time: AT_NOW });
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
  assert.deepEqual(lastJobView(p.lastJob!, pageDue(off), BEFORE, AUTO), { text: 'non partita, non stampata', tone: 'bad', time: AT_NOW });
  // Invio non chiuso (rifiutata, ponte in automatica, prima di notAfter): ambra, aspettare e non riaccendere prima dell'ora.
  assert.deepEqual(sessionLabelLine(offRun, off, p, BEFORE, true), { text: `${SWITCHED_OFF_TEXT} Prima aspettare 2 minuti dallo spegnimento e guardare «Ultimo invio alla Zebra»: il ponte può avere già in invio questa etichetta. Non riaccendere la stampa automatica prima delle ${hhmm(due.notAfter)} con questa lavorazione aperta: il ponte la stamperebbe anche lui.`, tone: 'amber' });
  // Riaccesa prima della scadenza: lo stesso invio (nessuno nuovo) torna aperto e il ponte lo riprova.
  const on = act(off, { type: 'settings.update', settings: { labelPrint: 'automatica' } }); const onRun = activeSession(on)!;
  assert.equal(onRun.label!.jobs.length, 1, 'un solo invio');
  assert.equal(pageDue(on)?.id, due.id);
  assert.deepEqual(lastJobView(p.lastJob!, pageDue(on), BEFORE, AUTO), { text: 'non ancora partita, il ponte riprova', tone: 'warn', time: AT_NOW });
  const onLine = sessionLabelLine(onRun, on, p, BEFORE, true)!;
  assert.equal(onLine.tone, 'amber'); assert.match(onLine.text, /il ponte riprova da solo fino alle \d{2}:\d{2}/);
  // Lavorazione chiusa con la stampa accesa: nessun invio aperto.
  const closed = act(s, { type: 'production.close', sessionId: run.id, override: 'Prova etichette', cartons: 0 });
  assert.equal(activeSession(closed), undefined); assert.equal(pageDue(closed), null);
  assert.deepEqual(lastJobView(p.lastJob!, pageDue(closed), BEFORE, AUTO), { text: 'non partita, non stampata', tone: 'bad', time: AT_NOW });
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
    [{ id: due.id, result: 'inviata' }, {}, 'info'],               // G3-1: azzurra, mai verde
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
    assert.deepEqual(lastJobView(p.lastJob!, due, BEFORE, AUTO), { text: 'non ancora partita, il ponte riprova', tone: 'warn', time: AT_NOW });
    // Con un'etichetta del ponte forse ferma in coda: stessa riga con la causa e la frase della coda; «Toglierla (Annulla)»
    // vale solo per «RIFIUTATA:» (coda occupata).
    const qLine = labelProgress(run.label!, run, s, printer({ queueSuspect: { at: NOW } }, { id: due.id, result: 'errore', message }), BEFORE, true);
    assert.deepEqual(qLine, { text: `${line.text} ${QUEUE_SUSPECT_TEXT}`, tone: 'amber', waitUntil: due.notAfter });
    assert.ok(!qLine.text.includes('Toglierla (Annulla)'), qLine.text);
  }
  // Ponte in anteprima (o spento) sul PC: compone solo il file, non stampa mai. Mai «il ponte riprova», né nella riga né nel riquadro.
  for (const mode of ['anteprima', 'spenta'] as const) {
    const p = printer({ mode }, { id: due.id, result: 'errore', message: ENOENT });
    const line = labelProgress(run.label!, run, s, p, BEFORE, true);
    assert.deepEqual(line, { text: `stampa del ponte ${mode === 'anteprima' ? 'in anteprima' : 'spenta'} sul PC: stampare da ZebraDesigner (IDENT. 63/1).`, tone: 'amber' });
    assert.equal(labelRetrying(p.lastJob, due, BEFORE, mode), false);
    assert.deepEqual(lastJobView(p.lastJob!, due, BEFORE, mode), { text: 'non partita, non stampata', tone: 'bad', time: AT_NOW });
    assert.doesNotMatch(labelProgress(run.label!, run, s, p, BEFORE, true, true).text, /riprova|parte da sola/);
  }
  // Catalogo reimportato con un'altra impronta del modello: l'invio non è più aperto (labelJobDue null), riga rossa subito.
  const re = act(s, { type: 'labels.import', labels: [{ ...catalog[0], zplSha256: 'c'.repeat(64) }] }); const reRun = activeSession(re)!;
  const reDue = labelJobDue(re, reRun.label); assert.equal(reDue, null); assert.equal(pageDue(re), null);
  const reP = printer({}, { id: due.id, result: 'errore', message: 'il modello sul PC è diverso da quello del catalogo: rifare il catalogo' });
  assert.deepEqual(labelProgress(reRun.label!, reRun, re, reP, BEFORE, true), { text: 'etichetta NON stampata (il modello sul PC è diverso da quello del catalogo: rifare il catalogo): stampare da ZebraDesigner.', tone: 'bad' });
  assert.deepEqual(lastJobView(reP.lastJob!, reDue, BEFORE, AUTO), { text: 'non partita, non stampata', tone: 'bad', time: AT_NOW });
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
  assert.deepEqual(lastJobView(p.lastJob!, due, BEFORE, AUTO), { text: 'non partita, non stampata', tone: 'bad', time: AT_NOW });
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
  // Poi il ponte la manda (G3-1): azzurra, mai verde, con l'ora dell'invio, l'IDENT. e «guarda l’applicatore».
  assert.deepEqual(line(printer({}, { id: due.id, result: 'inviata' })), { text: 'ultimo invio alla Zebra alle 09:00 (IDENT. 63/1): guarda l’applicatore. Stampa automatica spenta in Configurazione: le prossime si stampano da ZebraDesigner.', tone: 'info' });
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
  // 'inviata' resta azzurra anche dopo notAfter: mai verde (G3-1).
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
  // Tolta dalla coda dopo l'invio (G3-1): «non partita», si guarda l'applicatore; il rimedio resta ZebraDesigner.
  assert.deepEqual(labelProgress(run.label!, run, s, printer({}, { id: due.id, result: 'errore', message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s: tolta dalla coda, NON stampata' }), AFTER, true), { text: 'etichetta non partita: guarda l’applicatore; se manca, stampala da ZebraDesigner (IDENT. 63/1).', tone: 'bad' });
});

test('ponte muto con l’ultima modalità anteprima, prima di notAfter: non stamparla a mano prima dell’ora (L4, F2 aperta)', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const WAIT = `ponte non risponde (ultima modalità: anteprima): non stamparla a mano prima delle ${hhmm(due.notAfter)}. Dopo quell’ora, stamparla da ZebraDesigner (IDENT. 63/1).`;
  for (const job of [null, { id: due.id, result: 'errore', message: ENOENT }]) {
    const l = labelProgress(run.label!, run, s, printer({ mode: 'anteprima' }, job), BEFORE, true, true);
    assert.deepEqual(l, { text: WAIT, tone: 'amber', waitUntil: due.notAfter }, JSON.stringify(job));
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
  assert.doesNotMatch(muted.text, /Ultimo invio alla Zebra|Ultima etichetta/);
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

// G3-1: parole vere sull'etichetta. Messaggi PROVA nello stile del ponte 1.4.6.
const TOLTA = 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s: tolta dalla coda, NON stampata';
const BLOCCATA = 'ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata';
const TOLTA_LINE = 'etichetta non partita: guarda l’applicatore; se manca, stampala da ZebraDesigner (IDENT. 63/1).';
/** Ogni esito dell'ultimo invio che il ponte può dare, più nessun esito. */
const outcomes = (id: string): (Partial<NonNullable<LivePrinter['lastJob']>> | null)[] => [
  { id, result: 'inviata' }, { id, result: 'anteprima' }, { id, result: 'scaduta', message: 'Invio scaduto prima di partire: non stampato.' },
  { id, result: 'errore', message: 'RIFIUTATA: coda occupata' }, { id, result: 'errore', message: TOLTA }, { id, result: 'errore', message: 'NON RIPROVA: ' + ENOENT },
  { id, result: 'incerta', message: 'ESITO INCERTO: risposta non riconosciuta' }, { id, result: 'errore', message: BLOCCATA }, null,
];
const shift = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();

test('G3-1: nessun esito è verde e nessun testo usa le parole vecchie, con la stampa automatica accesa o spenta', () => {
  const LINE_TONES: string[] = ['info', 'amber', 'bad'];
  for (const print of [true, false]) {
    const s = running(print); const run = activeSession(s)!; const id = run.label!.jobs.at(-1)!.id;
    const due = labelJobDue(s, run.label);
    for (const job of outcomes(id)) for (const queue of [false, true]) for (const silent of [false, true]) for (const at of [BEFORE, AFTER]) {
      const p = printer({ queueSuspect: queue ? { at: NOW } : null }, job);
      const where = JSON.stringify({ print, job, queue, silent, at });
      for (const line of [labelProgress(run.label!, run, s, p, at, true, silent), sessionLabelLine(run, s, p, at, true, silent)!]) {
        assert.ok(LINE_TONES.includes(line.tone), where);
        assert.doesNotMatch(line.text, /Pronta/, where);
        if (job?.result === 'inviata') {
          assert.equal(line.tone, queue ? 'amber' : 'info', where);
          assert.ok(line.text.startsWith('ultimo invio alla Zebra alle 09:00 (IDENT. 63/1): guarda l’applicatore.'), where);
        }
      }
      if (!job) continue;
      const view = lastJobView(p.lastJob!, due, at, AUTO);
      assert.ok(['', 'warn', 'bad'].includes(view.tone), where);
      assert.doesNotMatch(view.text + bridgeText(p.lastJob!.message), /Pronta/, where);
      if (job.result === 'inviata') assert.deepEqual(view, { text: 'inviata', tone: '', time: AT_NOW });
    }
  }
  // Frasi fisse e frasi del ponte come le mostra la pagina.
  for (const text of [LAST_SEND_BOX, SWITCHED_OFF_TEXT, QUEUE_SUSPECT_TEXT, QUEUE_SILENT_TEXT, LATE_WARNING_TEXT, lateWarningText({ at: NOW })!, bridgeText(BRIDGE_UNCERTAIN_TEXT), bridgeText(BRIDGE_NOT_PRINTED_TEXT)]) {
    assert.doesNotMatch(text, /Pronta/, text);
  }
});

test('G3-1: «tolta dalla coda» dopo l’invio dice «non partita: guarda l’applicatore», nella riga e nel riquadro', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const tolta = printer({}, { id: due.id, result: 'errore', message: TOLTA });
  for (const at of [BEFORE, AFTER]) for (const silent of [false, true]) {
    assert.deepEqual(labelProgress(run.label!, run, s, tolta, at, true, silent), { text: TOLTA_LINE, tone: 'bad' }, `${at} ${silent}`);
    assert.deepEqual(sessionLabelLine(run, s, tolta, at, true, silent), { text: TOLTA_LINE, tone: 'bad' }, `${at} ${silent}`);
  }
  assert.deepEqual(labelProgress(run.label!, run, s, printer({ queueSuspect: { at: NOW } }, { id: due.id, result: 'errore', message: TOLTA }), BEFORE, true), { text: `${TOLTA_LINE} ${QUEUE_SUSPECT_TEXT}`, tone: 'bad' });
  // Riquadro «Ultimo invio alla Zebra»: anche dopo la chiusura (nessun invio aperto), perché descrive l'ultimo invio.
  for (const d of [due, null]) assert.deepEqual(lastJobView(tolta.lastJob!, d, BEFORE, AUTO), { text: 'non partita: guarda l’applicatore', tone: 'bad', time: AT_NOW });
  for (const text of [TOLTA_LINE, lastJobView(tolta.lastJob!, due, BEFORE, AUTO).text, bridgeText(TOLTA)]) assert.doesNotMatch(text, /NON stampata/, text);
  // Solo un «errore» con «tolta dalla coda»: «CODA BLOCCATA» senza rimozione resta com'era, un esito incerto resta incerto.
  const blocked = printer({}, { id: due.id, result: 'errore', message: BLOCCATA });
  assert.deepEqual(labelProgress(run.label!, run, s, blocked, AFTER, true), { text: 'etichetta NON stampata: stampare da ZebraDesigner.', tone: 'bad' });
  assert.deepEqual(lastJobView(blocked.lastJob!, due, AFTER, AUTO), { text: 'non inviata', tone: 'bad', time: AT_NOW });
  const uncertain = printer({}, { id: due.id, result: 'incerta', message: 'ESITO INCERTO: tolta dalla coda senza conferma' });
  assert.deepEqual(labelProgress(run.label!, run, s, uncertain, AFTER, true), { text: 'esito incerto: guardare se l’etichetta è uscita prima di ristamparla da ZebraDesigner.', tone: 'amber' });
  assert.deepEqual(lastJobView(uncertain.lastJob!, due, AFTER, AUTO), { text: 'esito incerto, guardare l’applicatore', tone: 'warn', time: AT_NOW });
  // Con l'avviso «forse stampata in ritardo» più nuovo resta la riga dell'avviso (prova sopra).
  assert.match(labelProgress(run.label!, run, s, printer({ lateWarning: { at: AFTER } }, { id: due.id, result: 'errore', message: TOLTA }), AFTER, true).text, /^forse stampata in ritardo/);
});

test('G3-1: le due frasi del ponte 1.4.6 sono ancora quelle del ponte e prendono il nome nuovo del riquadro', () => {
  const source = readFileSync(new URL('../bridge/core/printer.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes(`'${BRIDGE_UNCERTAIN_TEXT}'`), 'la frase dell’esito incerto è cambiata nel ponte');
  assert.ok(source.includes(`'${BRIDGE_NOT_PRINTED_TEXT}'`), 'la frase dell’etichetta non stampata è cambiata nel ponte');
  assert.equal(source.split('(vedi «Ultima etichetta»)').length - 1, 2, 'solo queste due frasi del ponte nominano il riquadro');
  assert.equal(LAST_SEND_BOX, 'Ultimo invio alla Zebra');
  assert.equal(bridgeText(BRIDGE_UNCERTAIN_TEXT), 'L’ultima etichetta ha un esito incerto (vedi «Ultimo invio alla Zebra»): guardare l’applicatore prima di ristamparla. Si riprova con la prossima.');
  assert.equal(bridgeText(BRIDGE_NOT_PRINTED_TEXT), 'L’ultima etichetta non è partita (vedi «Ultimo invio alla Zebra»): controllare la Zebra e la coda di Windows. Si riprova con la prossima.');
  assert.equal(bridgeText(TOLTA), 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s: tolta dalla coda: non partita, guarda l’applicatore');
  // «L’ultima etichetta» resta com'è; gli altri messaggi non cambiano.
  for (const m of [BRIDGE_UNCERTAIN_TEXT, BRIDGE_NOT_PRINTED_TEXT]) assert.ok(bridgeText(m).startsWith('L’ultima etichetta '), m);
  for (const m of ['RIFIUTATA: coda occupata', ENOENT, BLOCCATA, 'ESITO INCERTO: risposta non riconosciuta', 'L’ultima etichetta PROVA è uscita.']) assert.equal(bridgeText(m), m);
  for (const empty of [null, undefined, '']) assert.equal(bridgeText(empty), '', String(empty));
});

test('G3-1: ora di un invio, sull’ora di Roma troncata al minuto, con la data se è di un altro giorno', () => {
  const SERVER_DAY = '2026-12-11T08:00:00.000Z';
  assert.equal(sentClock('2026-12-11T06:26:39.000Z', SERVER_DAY), '07:26');
  assert.equal(sentClock('2026-12-10T06:26:39.000Z', SERVER_DAY), '07:26 del 10/12');
  // Troncata, mai arrotondata: hhmm() arrotonda per eccesso e resta per le scadenze.
  assert.equal(sentClock('2026-12-11T06:26:59.999Z', SERVER_DAY), '07:26');
  assert.equal(hhmm('2026-12-11T06:26:59.999Z'), '07:27');
  // Nelle frasi: «alle 07:26», «alle 07:26 del 10/12», mai «alle alle».
  for (const [at, want] of [['2026-12-11T06:26:39.000Z', 'alle 07:26'], ['2026-12-10T06:26:39.000Z', 'alle 07:26 del 10/12']] as const) {
    assert.doesNotMatch(sentClock(at, SERVER_DAY), /alle/);
    const phrase = `alle ${sentClock(at, SERVER_DAY)}`;
    assert.equal(phrase, want); assert.doesNotMatch(phrase, /alle alle/);
  }
  // Mezzanotte a Roma: l'invio delle 23:59 letto alle 00:00 del giorno dopo porta la data.
  const midnight = `fino alle ${sentClock('2026-12-10T22:59:30.000Z', '2026-12-10T23:00:30.000Z')}`;
  assert.equal(midnight, 'fino alle 23:59 del 10/12'); assert.doesNotMatch(midnight, /fino il/);
  assert.equal(sentClock('2026-12-10T22:59:30.000Z', '2026-12-10T22:59:50.000Z'), '23:59');
  // Senza ora del server valida: sempre la data. Ora dell'invio non valida: vuota.
  for (const server of [null, undefined, '', 'non è un’ora']) assert.equal(sentClock('2026-12-11T06:26:39.000Z', server), '07:26 del 11/12', String(server));
  for (const bad of [null, undefined, '', 'non è un’ora']) assert.equal(sentClock(bad, SERVER_DAY), '', String(bad));
  // La riga di un invio uscito alle 23:59, letta dopo mezzanotte: con la data.
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const late = printer({}, { id: due.id, result: 'inviata', at: '2026-11-28T22:59:30.000Z' });
  assert.deepEqual(labelProgress(run.label!, run, s, late, '2026-11-28T23:00:30.000Z', true), { text: 'ultimo invio alla Zebra alle 23:59 del 28/11 (IDENT. 63/1): guarda l’applicatore.', tone: 'info' });
});

test('G3-1: ore del ponte 1.4.6 portate sull’ora del server; con la capability dell’orologio com’è, clockSkewMs non sposta niente', () => {
  const SEEN = '2026-12-11T06:30:00.000Z';   // ora del server dell'arrivo del heartbeat (lastSeenAt)
  const SERVER = '2026-12-11T06:30:05.000Z'; // ora del server della lettura (serverTime)
  const SENT = '2026-12-11T06:26:39.000Z';   // invio, sull'ora del server
  // Heartbeat partito quando il PC segnava SEEN + pcAheadMs (tempo di rete trascurato).
  const live = (pcAheadMs: number, extra: Partial<Live> = {}): Live => ({ lastSeenAt: SEEN, at: shift(SEEN, pcAheadMs), plcReachable: true, sessionId: null, cartons: null, ...extra });
  // Ponte 1.4.6 (nessuna capability): PC avanti o indietro di 2 minuti, invio e heartbeat sullo stesso orologio.
  for (const pc of [120_000, -120_000]) {
    assert.equal(bridgeTimeToServer(shift(SENT, pc), live(pc), SERVER), SENT, `PC ${pc > 0 ? 'avanti' : 'indietro'} di 2 minuti`);
    assert.equal(sentClock(bridgeTimeToServer(shift(SENT, pc), live(pc), SERVER), SERVER), '07:26');
  }
  for (const clockSkewMs of [120_000, -120_000]) {
    // Ponte nuovo (capability dell'orologio): ore già del server, com'è; clockSkewMs (solo diagnostica) non sposta niente.
    assert.equal(bridgeTimeToServer(SENT, live(-2_000, { capabilities: [CLOCK_CAPABILITY], clockSkewMs }), SERVER), SENT, `clockSkewMs ${clockSkewMs}`);
    assert.equal(bridgeTimeToServer(SENT, live(clockSkewMs, { capabilities: ['sensors', CLOCK_CAPABILITY], clockSkewMs }), SERVER), SENT);
    // clockSkewMs senza la capability: ignorato, vale lo scarto dello stesso heartbeat.
    for (const capabilities of [undefined, null, [], ['sensors']]) {
      assert.equal(bridgeTimeToServer(shift(SENT, 120_000), live(120_000, { clockSkewMs, capabilities }), SERVER), SENT, JSON.stringify({ clockSkewMs, capabilities }));
    }
  }
  // Senza l'ora del heartbeat (o senza dato dal vivo): l'ora com'è.
  for (const l of [live(0, { at: null }), live(0, { at: 'non è un’ora' }), { lastSeenAt: SEEN }, null, undefined]) assert.equal(bridgeTimeToServer(SENT, l, SERVER), SENT, JSON.stringify(l));
  // Mai oltre l'ora del server della lettura; senza serverTime valido nessun limite.
  const ahead = shift(SERVER, 60_000);
  assert.equal(bridgeTimeToServer(ahead, null, SERVER), SERVER);
  assert.equal(bridgeTimeToServer(ahead, live(-2_000, { capabilities: [CLOCK_CAPABILITY] }), SERVER), SERVER);
  assert.equal(bridgeTimeToServer(shift(ahead, 120_000), live(120_000), SERVER), SERVER);
  for (const server of [null, undefined, 'non è un’ora']) assert.equal(bridgeTimeToServer(ahead, null, server), ahead, String(server));
  // Ora non valida: null («ora non nota»).
  for (const bad of [null, undefined, '', 'non è un’ora']) assert.equal(bridgeTimeToServer(bad, live(120_000), SERVER), null, String(bad));
});

test('G3-1: il nome della capability dell’orologio è fra quelle del contratto (BRIDGE_CAPABILITIES)', () => {
  // Letto come testo: nessuna prova importa lib/server/devices.ts da sola.
  const source = readFileSync(new URL('../lib/server/devices.ts', import.meta.url), 'utf8');
  const list = source.match(/export const BRIDGE_CAPABILITIES = \[([^\]]*)\]/)?.[1] ?? '';
  const names = list.split(',').map(x => x.trim().replace(/^'|'$/g, ''));
  assert.ok(names.length > 1, 'BRIDGE_CAPABILITIES non trovato in lib/server/devices.ts');
  assert.ok(names.includes(CLOCK_CAPABILITY), list);
});

test('G3-1: ora del riquadro «Ultimo invio alla Zebra» con e senza il dato dal vivo', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  // Ponte 1.4.6 con il PC avanti di 2 minuti: l'invio delle 06:26:39 (ora del server) è scritto 06:28:39.
  const SERVER = '2026-12-11T06:30:05.000Z';
  const pcAhead: Live = { lastSeenAt: '2026-12-11T06:30:00.000Z', at: '2026-12-11T06:32:00.000Z', plcReachable: true, sessionId: run.id, cartons: 0 };
  const job = (at: string | null) => printer({}, { id: due.id, result: 'inviata', at }).lastJob!;
  assert.deepEqual(lastJobView(job('2026-12-11T06:28:39.000Z'), due, SERVER, AUTO, pcAhead), { text: 'inviata', tone: '', time: '07:26' });
  assert.deepEqual(lastJobView(job('2026-12-11T06:28:39.000Z'), due, SERVER, AUTO), { text: 'inviata', tone: '', time: '07:28' }, 'senza dato dal vivo: l’ora del ponte');
  const fresh: Live = { ...pcAhead, capabilities: [CLOCK_CAPABILITY], clockSkewMs: 120_000 };
  assert.equal(lastJobView(job('2026-12-11T06:28:39.000Z'), due, SERVER, AUTO, fresh).time, '07:28', 'ponte nuovo: già ora del server');
  assert.equal(lastJobView(job('2026-12-10T06:28:39.000Z'), due, SERVER, AUTO, pcAhead).time, '07:26 del 10/12');
  for (const at of [null, 'non è un’ora']) assert.equal(lastJobView(job(at), due, SERVER, AUTO, pcAhead).time, '', String(at));
});

test('G3-1: con il lotto di un altro giorno (scritto a mano o continuato) le parole sono quelle del lotto di oggi', () => {
  // Il rimedio («se manca, stampala da ZebraDesigner») resta quello di sempre: quale vale con il lotto di un altro giorno lo decide Teo.
  const start = (kind: 'typed' | 'continue', print = true) => {
    let s = act(initialState(), { type: 'product.add', product: { code: 'C1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    s = act(s, { type: 'labels.import', labels: catalog });
    s = act(s, { type: 'settings.update', settings: { labelPrint: 'automatica' } });
    if (kind === 'continue') {
      s = act(s, { type: 'production.start', code: 'C1', operator: 'Operatore prova', ident: '62/1', counting: 'device' }, '2026-11-27T08:00:00.000Z');
      s = act(s, { type: 'production.close', sessionId: activeSession(s)!.id, override: 'Prova', cartons: 5 }, '2026-11-27T09:00:00.000Z');
    }
    s = act(s, { type: 'production.start', code: 'C1', operator: 'Operatore prova', ident: '63/1', counting: 'device', ...(kind === 'typed' ? { lotCode: '261127' } : { continueLot: true }) });
    if (!print) s = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
    return s;
  };
  for (const kind of ['typed', 'continue'] as const) {
    const s = start(kind); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
    assert.equal(run.lotCode, '261127', kind); assert.equal(run.label!.auto, true, kind);
    // Gli esiti del ponte portano il lotto del lavoro (lotText), come dal ponte vero: anche il riquadro vede un lotto di un altro giorno.
    const lotText = run.label!.lotText;
    assert.equal(lotText, '261127', kind);
    const tolta = printer({}, { id: due.id, result: 'errore', message: TOLTA, lotText });
    for (const at of [BEFORE, AFTER]) for (const silent of [false, true]) {
      assert.deepEqual(labelProgress(run.label!, run, s, tolta, at, true, silent), { text: TOLTA_LINE, tone: 'bad' }, `${kind} ${at} ${silent}`);
      assert.deepEqual(sessionLabelLine(run, s, tolta, at, true, silent), { text: TOLTA_LINE, tone: 'bad' }, `${kind} ${at} ${silent}`);
    }
    assert.deepEqual(lastJobView(tolta.lastJob!, due, BEFORE, AUTO), { text: 'non partita: guarda l’applicatore', tone: 'bad', time: AT_NOW }, kind);
    const sent = printer({}, { id: due.id, result: 'inviata', lotText });
    assert.deepEqual(labelProgress(run.label!, run, s, sent, BEFORE, true), { text: 'ultimo invio alla Zebra alle 09:00 (IDENT. 63/1): guarda l’applicatore.', tone: 'info' }, kind);
    assert.deepEqual(lastJobView(sent.lastJob!, due, BEFORE, AUTO), { text: 'inviata', tone: '', time: AT_NOW }, kind);
    // Invio uscito, poi stampa automatica spenta in Configurazione: la stessa frase del lotto di oggi.
    const off = start(kind, false); const offRun = activeSession(off)!; const offJob = offRun.label!.jobs.at(-1)!;
    assert.deepEqual(labelProgress(offRun.label!, offRun, off, printer({}, { id: offJob.id, result: 'inviata', lotText }), BEFORE, true), { text: 'ultimo invio alla Zebra alle 09:00 (IDENT. 63/1): guarda l’applicatore. Stampa automatica spenta in Configurazione: le prossime si stampano da ZebraDesigner.', tone: 'info' }, kind);
  }
});

test('G3-1: riga di un invio uscito, a stampa accesa e spenta, con l’ora sull’ora del server', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } }); const offRun = activeSession(off)!;
  // Ponte 1.4.6 con il PC indietro di 2 minuti: l'invio delle 08:01:00 (ora del server) è scritto 07:59:00.
  const pcBehind: Live = { lastSeenAt: '2026-11-28T08:01:50.000Z', at: '2026-11-28T07:59:50.000Z', plcReachable: true, sessionId: run.id, cartons: 0 };
  const sent = (at: string | null) => printer({}, { id: due.id, result: 'inviata', at });
  const ON = 'ultimo invio alla Zebra alle 09:01 (IDENT. 63/1): guarda l’applicatore.';
  const OFF_TAIL = ' Stampa automatica spenta in Configurazione: le prossime si stampano da ZebraDesigner.';
  assert.deepEqual(labelProgress(run.label!, run, s, sent('2026-11-28T07:59:00.000Z'), BEFORE, true, false, pcBehind), { text: ON, tone: 'info' });
  assert.deepEqual(sessionLabelLine(run, s, sent('2026-11-28T07:59:00.000Z'), BEFORE, true, false, pcBehind), { text: ON, tone: 'info' });
  assert.deepEqual(labelProgress(offRun.label!, offRun, off, sent('2026-11-28T07:59:00.000Z'), BEFORE, true, false, pcBehind), { text: ON + OFF_TAIL, tone: 'info' });
  assert.deepEqual(sessionLabelLine(offRun, off, sent('2026-11-28T07:59:00.000Z'), BEFORE, true, false, pcBehind), { text: ON + OFF_TAIL, tone: 'info' });
  // Senza dato dal vivo: l'ora del ponte com'è.
  assert.equal(labelProgress(run.label!, run, s, sent('2026-11-28T07:59:00.000Z'), BEFORE, true).text, 'ultimo invio alla Zebra alle 08:59 (IDENT. 63/1): guarda l’applicatore.');
  // Ponte nuovo (capability dell'orologio): l'ora è già del server, clockSkewMs non la sposta.
  const fresh: Live = { ...pcBehind, at: '2026-11-28T08:01:48.000Z', capabilities: [CLOCK_CAPABILITY], clockSkewMs: -120_000 };
  assert.equal(labelProgress(run.label!, run, s, sent('2026-11-28T08:01:00.000Z'), BEFORE, true, false, fresh).text, ON);
  // Ora dell'invio non nota: senza «alle».
  for (const at of [null, 'non è un’ora']) {
    assert.deepEqual(labelProgress(run.label!, run, s, sent(at), BEFORE, true, false, pcBehind), { text: 'ultimo invio alla Zebra (IDENT. 63/1): guarda l’applicatore.', tone: 'info' }, String(at));
    assert.deepEqual(labelProgress(offRun.label!, offRun, off, sent(at), BEFORE, true, false, pcBehind), { text: 'ultimo invio alla Zebra (IDENT. 63/1): guarda l’applicatore.' + OFF_TAIL, tone: 'info' }, String(at));
  }
});

test('G3-2: waitUntil (l’ora notAfter dell’invio attuale) solo nelle righe che aspettano il ponte; testi e toni come prima', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const until = hhmm(due.notAfter);
  const line = (extra: Partial<LivePrinter>, job: Partial<NonNullable<LivePrinter['lastJob']>> | null, at = BEFORE, silent = false) => labelProgress(run.label!, run, s, printer(extra, job), at, true, silent);
  const refused = { id: due.id, result: 'errore', message: 'RIFIUTATA: coda occupata' };
  const missing = { id: due.id, result: 'errore', message: ENOENT };
  const Q = { queueSuspect: { at: NOW } };
  const RETRY = (cause: string) => `etichetta non ancora partita (${cause}): il ponte riprova da solo fino alle ${until}, poi stamparla da ZebraDesigner.`;
  const SILENT = `ponte non risponde: se torna entro le ${until} l’etichetta parte da sola, quindi non stamparla a mano prima. Dopo quell’ora, stamparla da ZebraDesigner (IDENT. 63/1).`;
  const OTHER_MODE = (mode: string) => `ponte non risponde (ultima modalità: ${mode}): non stamparla a mano prima delle ${until}. Dopo quell’ora, stamparla da ZebraDesigner (IDENT. 63/1).`;
  const QUEUE_REFUSED = `etichetta non ancora partita: un’etichetta del ponte è ferma nella coda di Windows. Toglierla (Annulla) e accendere la Zebra solo quando nella coda non resta nessun lavoro del ponte, neanche «Eliminazione in corso»: il ponte riprova da solo fino alle ${until}. Non stamparla da ZebraDesigner prima di quell’ora, a meno che non si spenga la stampa automatica in Configurazione: dopo lo spegnimento aspettare 2 minuti e non riaccenderla prima delle ${until}.`;
  // Le righe che dicono di aspettare il ponte: «il ponte riprova» (tutte e due le varianti, anche con withQueue),
  // waitSilent e waitOther. Testo e tono di oggi, più waitUntil = notAfter (la stessa ora scritta nella riga).
  const waiting: Array<[string, LabelLine, string]> = [
    ['il ponte riprova', line({}, refused), RETRY('coda occupata')],
    ['il ponte riprova, con l’etichetta ferma nella coda (withQueue)', line(Q, missing), `${RETRY(ENOENT)} ${QUEUE_SUSPECT_TEXT}`],
    ['il ponte riprova, RIFIUTATA con l’etichetta ferma nella coda', line(Q, refused), QUEUE_REFUSED],
    ['waitSilent, invio rifiutato', line({}, refused, BEFORE, true), SILENT],
    ['waitSilent, nessun esito', line({}, null, BEFORE, true), SILENT],
    ['waitSilent, con l’etichetta ferma nella coda', line(Q, null, BEFORE, true), `${SILENT} ${QUEUE_SILENT_TEXT}`],
    ['waitOther, invio rifiutato', line({ mode: 'anteprima' }, missing, BEFORE, true), OTHER_MODE('anteprima')],
    ['waitOther, nessun esito', line({ mode: 'spenta' }, null, BEFORE, true), OTHER_MODE('spenta')],
  ];
  for (const [name, l, text] of waiting) {
    assert.deepEqual(l, { text, tone: 'amber', waitUntil: due.notAfter }, name);
    assert.ok(l.text.includes(hhmm(l.waitUntil!)), name);
  }
  // Tutte le altre righe senza waitUntil, compresa «etichetta in attesa del ponte»: ponte vivo, l'invio parte in pochi secondi.
  const plain: Array<[string, LabelLine, LabelLine['tone']]> = [
    ['in attesa del ponte', line({}, null), 'info'],
    ['in attesa del ponte, con l’etichetta ferma nella coda', line(Q, null), 'amber'],
    ['inviata', line({}, { id: due.id, result: 'inviata' }), 'info'],
    ['anteprima', line({}, { id: due.id, result: 'anteprima' }), 'amber'],
    ['rifiutata dopo notAfter', line({}, refused, AFTER), 'bad'],
    ['ponte che non risponde dopo notAfter', line({}, null, AFTER, true), 'amber'],
    ['invio scaduto senza conferma', line({}, null, AFTER), 'amber'],
    ['tolta dalla coda', line({}, { id: due.id, result: 'errore', message: TOLTA }), 'bad'],
    ['esito incerto', line({}, { id: due.id, result: 'incerta', message: 'ESITO INCERTO: risposta non riconosciuta' }), 'amber'],
    ['stampa del ponte in anteprima', line({ mode: 'anteprima' }, refused), 'amber'],
  ];
  for (const [name, l, tone] of plain) { assert.equal(l.tone, tone, name); assert.ok(!('waitUntil' in l), name); }
  assert.deepEqual(plain[0][1], { text: 'etichetta in attesa del ponte (IDENT. 63/1).', tone: 'info' });
  assert.deepEqual(plain[1][1], { text: `etichetta in attesa del ponte (IDENT. 63/1). ${QUEUE_SUSPECT_TEXT}`, tone: 'amber' });
  // Stampa spenta in Configurazione con l'invio ancora aperto («aspettare 2 minuti dallo spegnimento») e le righe di
  // sessionLabelLine prima del ponte (modello bloccato, file diverso, stampa automatica spenta per la lavorazione).
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } }); const offRun = activeSession(off)!;
  const offLine = sessionLabelLine(offRun, off, printer({}, refused), BEFORE, true)!;
  assert.equal(offLine.tone, 'amber'); assert.ok(!('waitUntil' in offLine), offLine.text);
  for (const label of [{ ...run.label!, status: 'bloccata' as const }, { ...run.label!, fileMismatch: true as const }, { ...run.label!, auto: false }]) {
    const l = sessionLabelLine({ ...run, label }, s, printer(Q, refused), BEFORE, true, true)!;
    assert.ok(!('waitUntil' in l), l.text);
  }
});
