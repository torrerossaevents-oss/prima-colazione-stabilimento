/**
 * Righe dell'etichetta sulla pagina Linea (lib/label-line.ts) e avviso «forse stampata in ritardo» nel heartbeat.
 * Regola fissa: mentre il ponte può ancora stampare lo stesso invio (riprova, o ponte muto prima di notAfter)
 * nessuna riga dice di stamparla subito da ZebraDesigner. Solo dati PROVA inventati.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSession, applyAction, initialState, labelJobDue, type Action, type LabelTemplate, type State } from '../lib/domain.ts';
import { LATE_WARNING_TEXT, QUEUE_SILENT_TEXT, QUEUE_SUSPECT_TEXT, labelProgress, labelRetrying, lastJobView, sessionLabelLine } from '../lib/label-line.ts';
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

test('il ponte riprova solo per l’invio aperto e prima di notAfter: riga e «Ultima etichetta» d’accordo', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const refused = { id: due.id, result: 'errore', message: 'RIFIUTATA: coda occupata' };
  const line = labelProgress(run.label!, run, s, printer({}, refused), BEFORE, true);
  assert.equal(line.tone, 'amber');
  assert.match(line.text, /non ancora partita \(coda occupata\): il ponte riprova da solo fino alle \d{2}:\d{2}, poi stamparla/);
  assert.deepEqual(lastJobView(printer({}, refused).lastJob!, due, BEFORE), { text: 'non ancora partita, il ponte riprova', tone: 'warn' });
  // Dopo notAfter, con un invio vecchio o con la stampa spenta: non partirà più, rosso e «non partita, non stampata».
  for (const [job, d, at] of [[refused, due, AFTER], [{ ...refused, id: run.id + ':0' }, due, BEFORE], [refused, null, BEFORE]] as const) {
    assert.equal(labelRetrying(printer({}, job).lastJob, d, at), false);
    assert.deepEqual(lastJobView(printer({}, job).lastJob!, d, at), { text: 'non partita, non stampata', tone: 'bad' });
  }
  assert.match(labelProgress(run.label!, run, s, printer({}, refused), AFTER, true).text, /^etichetta NON stampata: stampare da ZebraDesigner\.$/);
  // Senza ora del server si resta prudenti: il ponte può ancora stampare.
  assert.equal(labelRetrying(printer({}, refused).lastJob, due, null), true);
});

test('etichetta ferma nella coda mentre il ponte riprova: toglierla, accendere la Zebra, niente stampa a mano prima dell’ora', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const p = printer({ queueSuspect: { at: NOW } }, { id: due.id, result: 'errore', message: 'RIFIUTATA: coda occupata' });
  const line = labelProgress(run.label!, run, s, p, BEFORE, true);
  assert.equal(line.tone, 'amber');
  assert.match(line.text, /^etichetta non ancora partita: un’etichetta del ponte è ferma nella coda di Windows\. Toglierla \(Annulla\), poi accendere la Zebra: il ponte riprova da solo fino alle \d{2}:\d{2}\. Non stamparla da ZebraDesigner prima di quell’ora, a meno che non si spenga la stampa automatica in Configurazione\.$/);
  assert.ok(!line.text.includes('poi stamparla da ZebraDesigner') && !line.text.includes('e stampare da ZebraDesigner') && !line.text.includes(QUEUE_SUSPECT_TEXT));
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

test('etichetta forse ferma nella coda: la frase compare una volta in ogni riga, e il blu o il verde diventano ambra', () => {
  const q = { queueSuspect: { at: NOW } };
  // Stampa spenta in Configurazione (azzurro senza avviso).
  const off = running(false); const offRun = activeSession(off)!;
  assert.equal(labelProgress(offRun.label!, offRun, off, printer(), BEFORE, true).tone, 'info');
  const offLine = labelProgress(offRun.label!, offRun, off, printer(q), BEFORE, true);
  assert.equal(offLine.tone, 'amber'); assert.equal(offLine.text.split(QUEUE_SUSPECT_TEXT).length, 2);
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const cases: [Partial<NonNullable<LivePrinter['lastJob']>> | null, Partial<LivePrinter>, string][] = [
    [null, {}, 'info'],                                            // in attesa del ponte
    [{ id: due.id, result: 'inviata' }, {}, 'ok'],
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

test('errore prima della creazione del lavoro (cartella non pronta, modello diverso): il ponte riprova, niente stampa a mano prima dell’ora', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  for (const message of ['ENOENT: cartella dei modelli non pronta', 'il modello sul PC è diverso da quello del catalogo: rifare il catalogo']) {
    const p = printer({}, { id: due.id, result: 'errore', message });
    const line = labelProgress(run.label!, run, s, p, BEFORE, true);
    assert.equal(line.tone, 'amber');
    assert.match(line.text, /il ponte riprova da solo fino alle/);
    assert.ok(!PRINT_NOW.test(line.text.replace(/, poi stamparla da ZebraDesigner\.$/, '')), line.text);
    assert.deepEqual(lastJobView(p.lastJob!, due, BEFORE), { text: 'non ancora partita, il ponte riprova', tone: 'warn' });
  }
  // Esiti dopo l'invio: non si riprovano.
  for (const message of ['ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda … tolta dalla coda, NON stampata', 'ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata']) {
    assert.equal(labelRetrying({ id: due.id, at: NOW, result: 'errore', message, lotText: null, ident: '63/1' }, due, BEFORE), false, message);
  }
});

test('avviso «forse stampata in ritardo»: la riga non dice di stamparla, dice di guardare l’applicatore', () => {
  const s = running(); const run = activeSession(s)!; const due = labelJobDue(s, run.label)!;
  const p = printer({ lateWarning: { at: NOW } }, { id: due.id, result: 'errore', message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda … tolta dalla coda, NON stampata' });
  const line = labelProgress(run.label!, run, s, p, AFTER, true);
  assert.equal(line.tone, 'amber');
  assert.match(line.text, /forse stampata in ritardo: guardare l’etichetta sull’applicatore/);
  assert.doesNotMatch(line.text, /NON stampata/);
});
