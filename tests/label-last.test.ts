/**
 * «Ultima etichetta» (G4-2, Teo 10/12 e 14/12/2026; contratto in docs/CONTRATTO-PONTE-SERVER.md, «G4: labelStop e
 * printer.halt»): azioni production.labelLast / labelLastCancel / labelLastDone, lineLabelStop, labelStopOpen, labelJobDue
 * fermo dopo lo stop e permessi. Il gestionale manda solo la richiesta: mai un invio in label.jobs. Solo dati PROVA, ore fisse.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSession, applyAction, BRIDGE_LABEL_STOP_MAX_AGE_MS, initialState, labelJobDue, labelStopOpen, labelStopSession, LABEL_STOP_TTL_MS, LABEL_STOP_WINDOW_MS, lineLabelStop, type Action, type BridgeLabelContext, type Context, type LabelHalt, type LabelTemplate, type State } from '../lib/domain.ts';
import { canRecord, LAB_ACTIONS } from '../lib/permissions.ts';
import { LAST_LABEL_STOP_LINE, LAST_LABEL_STOP_NO_MANUAL, labelProgress } from '../lib/label-line.ts';
import type { LivePrinter } from '../lib/live.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';

let seq = 0;
const T0 = Date.parse('2026-12-14T08:00:00.000Z');
/** Ora fissa: T0 + secondi. */
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const act = (s: State, a: Action, now: string, extra: Context = {}) => applyAction(s, a, { now, id: () => 'id-' + (++seq), devicesEnabled: true, ...extra });
const catalog: LabelTemplate[] = [
  { id: 'prova-a', folder: 'PROVA', name: 'PROVA A.nlbl', codes: ['PROVA-A'], status: 'ok', zplFile: 'PROVA__A.zpl', zplSha256: 'a'.repeat(64) },
  { id: 'prova-b', folder: 'PROVA', name: 'PROVA B.nlbl', codes: ['PROVA-B'], status: 'ok', zplFile: 'PROVA__B.zpl', zplSha256: 'b'.repeat(64) },
  { id: 'prova-c', folder: 'PROVA', name: 'PROVA C.nlbl', codes: ['PROVA-C'], status: 'ok', zplFile: 'PROVA__C.zpl', zplSha256: 'c'.repeat(64) },
];
const product = (code: string): Action => ({ type: 'product.add', product: { code, name: 'Articolo ' + code, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
/** Ponte nuovo: capability labelStop e ultimo segnale `ageS` secondi prima di `now`. */
const bridge = (now: string, ageS = 10, halt: LabelHalt | null = null, capabilities: string[] | null = ['closePending', 'labelStop']): BridgeLabelContext => ({ lastSeenAt: new Date(Date.parse(now) - ageS * 1000).toISOString(), capabilities, halt });
const halt = (stopId: string, state: LabelHalt['state'], extra: Partial<LabelHalt> = {}): LabelHalt => ({ stopId, sessionId: stopId.split(':')[0], state, cause: null, at: null, pausedSince: null, message: null, ...extra });
/** Prodotti PROVA-A e PROVA-B con etichetta stampabile, stampa automatica e pulsante accesi; PROVA-A avviata da contapezzi a T0. */
function running(options: { button?: boolean; print?: boolean } = {}) {
  let s = act(initialState(), product('PROVA-A'), at(-60));
  s = act(s, product('PROVA-B'), at(-59));
  s = act(s, product('PROVA-C'), at(-58));
  s = act(s, { type: 'labels.import', labels: catalog }, at(-57));
  s = act(s, { type: 'settings.update', settings: { labelPrint: options.print === false ? 'spenta' : 'automatica', lastLabelButton: options.button !== false } }, at(-56));
  s = act(s, { type: 'production.start', code: 'PROVA-A', operator: 'Operatore PROVA', ident: '1/A', counting: 'device' }, at(0));
  return s;
}
const last = (s: State, sessionId: string, now: string, extra: Context = {}) => act(s, { type: 'production.labelLast', sessionId, operator: 'Operatore PROVA' }, now, { bridge: bridge(now), ...extra });
const cancel = (s: State, sessionId: string, now: string) => act(s, { type: 'production.labelLastCancel', sessionId, operator: 'Operatore PROVA' }, now);
const done = (s: State, sessionId: string, stopId: string, now: string) => act(s, { type: 'production.labelLastDone', sessionId, stopId, operator: 'Operatore PROVA' }, now);
const close = (s: State, sessionId: string, now: string) => act(s, { type: 'production.close', sessionId, override: 'Chiusura PROVA a mano', cartons: 0 }, now);
const start = (s: State, code: string, now: string, counting: 'device' | 'manual' = 'device') => act(s, { type: 'production.start', code, operator: 'Operatore PROVA', ident: '2/B', counting }, now);
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string; message: string }).code ?? (e as Error).message; } return 'accettata'; };

test('production.labelLast: lo stop è scritto nella lavorazione, mai in label.jobs, e labelJobDue resta null', () => {
  const s = running(); const a = activeSession(s)!; const jobsBefore = structuredClone(a.label!.jobs); const seqBefore = a.label!.jobSeq;
  assert.ok(labelJobDue(s, a.label), 'prima dello stop l’invio di avvio è aperto');
  const after = last(s, a.id, at(30)); const run = activeSession(after)!;
  assert.deepEqual(run.label!.stop, { id: `${a.id}:u1`, at: at(30), notAfter: new Date(T0 + 30_000 + LABEL_STOP_TTL_MS).toISOString(), operator: 'Operatore PROVA' });
  assert.equal(LABEL_STOP_TTL_MS, 120_000, 'notAfter = at + 2 minuti');
  assert.equal(run.label!.stopSeq, 1);
  assert.deepEqual(run.label!.jobs, jobsBefore, 'nessun invio nuovo: il ponte 1.4.6 stamperebbe ogni id nuovo');
  assert.equal(run.label!.jobSeq, seqBefore, 'contatore degli invii invariato');
  assert.equal(labelJobDue(after, run.label), null, 'nessun invio vecchio di A dopo lo stop');
  const audit = after.audit.at(-1)!;
  assert.equal(audit.action, 'production.labelLast');
  assert.equal(audit.detail, `"Ultima etichetta" richiesta per PROVA-A · lotto ${a.lotCode} da Operatore PROVA: il ponte mette in pausa l'etichettatrice dopo l'etichetta in corso.`);
  assert.equal(run.cartons, a.cartons, 'il conteggio non cambia'); assert.equal(run.status, 'active', '«Ultima etichetta» non chiude la lavorazione');
});

test('production.labelLast: rifiuti con un motivo chiaro, nell’ordine della specifica', () => {
  const s = running(); const a = activeSession(s)!;
  assert.equal(code(() => last(s, 'nessuna', at(30))), 'Lavorazione non trovata.');
  // Lavorazione chiusa.
  const closed = close(s, a.id, at(20));
  assert.match(String(code(() => last(closed, a.id, at(30)))), /chiusa/);
  // Lavorazione manuale.
  const manual = start(close(s, a.id, at(20)), 'PROVA-B', at(25), 'manual');
  assert.match(String(code(() => last(manual, activeSession(manual)!.id, at(30)))), /contapezzi/);
  // Senza stampa automatica: spenta in Configurazione, oppure lavorazione avviata senza (label.auto falso).
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } }, at(20));
  assert.match(String(code(() => last(off, a.id, at(30)))), /stampa automatica/);
  const noAuto = running({ print: false });
  assert.equal(activeSession(noAuto)!.label!.auto, false);
  assert.match(String(code(() => last(act(noAuto, { type: 'settings.update', settings: { labelPrint: 'automatica' } }, at(20)), activeSession(noAuto)!.id, at(30)))), /stampa automatica/);
  // Impostazione spenta.
  const noButton = running({ button: false });
  assert.match(String(code(() => last(noButton, activeSession(noButton)!.id, at(30)))), /spento in Configurazione/);
  // Ponte senza la capability, senza riga, con un segnale vecchio o con un'ora illeggibile.
  assert.equal(code(() => act(s, { type: 'production.labelLast', sessionId: a.id, operator: 'Operatore PROVA' }, at(30))), 'label-stop-unavailable', 'nessuna riga del ponte');
  assert.equal(code(() => last(s, a.id, at(30), { bridge: bridge(at(30), 10, null, ['closePending', 'sensors']) })), 'label-stop-unavailable', 'ponte 1.4.6 o chiave spenta: niente capability');
  assert.equal(code(() => last(s, a.id, at(30), { bridge: bridge(at(30), 10, null, null) })), 'label-stop-unavailable');
  assert.equal(code(() => last(s, a.id, at(30), { bridge: { lastSeenAt: null, capabilities: ['labelStop'], halt: null } })), 'label-stop-unavailable');
  assert.equal(code(() => last(s, a.id, at(30), { bridge: { lastSeenAt: 'ieri', capabilities: ['labelStop'], halt: null } })), 'label-stop-unavailable');
  // Operatore obbligatorio.
  assert.match(String(code(() => act(s, { type: 'production.labelLast', sessionId: a.id, operator: '  ' }, at(30), { bridge: bridge(at(30)) }))), /Operatore/);
  // Stop già presente: il secondo tocco dice «già richiesta».
  const once = last(s, a.id, at(30));
  assert.equal(code(() => last(once, a.id, at(40))), '"Ultima etichetta" già richiesta per questa lavorazione.');
});

test('età del heartbeat (ora del server): 31 s e 45 s accettati, 75 s al limite, 76 s rifiutato, nel futuro rifiutato', () => {
  const s = running(); const a = activeSession(s)!; const now = at(200);
  assert.equal(BRIDGE_LABEL_STOP_MAX_AGE_MS, 75_000);
  for (const age of [0, 31, 45, 75]) assert.equal(code(() => last(s, a.id, now, { bridge: bridge(now, age) })), 'accettata', `${age} s`);
  assert.equal(code(() => last(s, a.id, now, { bridge: bridge(now, 76) })), 'label-stop-unavailable', '76 s');
  assert.equal(code(() => last(s, a.id, now, { bridge: bridge(now, -1) })), 'label-stop-unavailable', 'ultimo segnale dopo l’ora del commit');
});

test('production.ident dopo lo stop: salva l’IDENT. senza invio; Annulla con il cambio prepara l’etichetta nuova', () => {
  const base = running(); const s = last(base, activeSession(base)!.id, at(30)); const a = activeSession(s)!; const jobs = a.label!.jobs.length;
  const changed = act(s, { type: 'production.ident', sessionId: a.id, ident: '1/B' }, at(40)); const run = activeSession(changed)!;
  assert.equal(run.ident, '1/B'); assert.equal(run.label!.ident, '1/B');
  assert.equal(run.label!.jobs.length, jobs, 'nessun invio dopo «Ultima etichetta»');
  assert.equal(labelJobDue(changed, run.label), null);
  assert.match(changed.audit.at(-1)!.detail, /IDENT\. cambiato dopo «Ultima etichetta»: nessuna etichetta inviata\./);
  assert.doesNotMatch(changed.audit.at(-1)!.detail, /ZebraDesigner/, 'nessuna istruzione di stampa: la Zebra è in pausa per lo stop');
  // Annulla: un solo invio nuovo, kind 'ident', con il nuovo IDENT., subito dovuto per il ponte.
  const undone = cancel(changed, a.id, at(50)); const back = activeSession(undone)!;
  assert.equal(back.label!.stop!.cancelledAt, at(50)); assert.equal(back.label!.stop!.cancelledBy, 'Operatore PROVA');
  assert.equal(back.label!.jobs.length, jobs + 1);
  const job = back.label!.jobs.at(-1)!;
  assert.equal(job.kind, 'ident'); assert.equal(job.ident, '1/B'); assert.equal(job.at, at(50));
  assert.deepEqual(labelJobDue(undone, back.label), job, 'dopo Annulla l’invio parte con il flusso normale');
  assert.match(undone.audit.at(-1)!.detail, /^Annullata «Ultima etichetta»: etichetta con il nuovo IDENT\. preparata/);
  assert.equal(back.label!.stopSeq, 1, 'il contatore degli stop resta suo');
});

test('riga dell’etichetta nella lavorazione dopo lo stop: niente «stamparla da ZebraDesigner»; con Annulla torna quella di sempre', () => {
  const base = running(); const a = activeSession(base)!; const job = a.label!.jobs.at(-1)!;
  const printer = (lastJob: Partial<NonNullable<LivePrinter['lastJob']>> | null): LivePrinter => ({ mode: 'automatica', state: 'pronta', message: null, templates: 3, lastSentAt: null, queueSuspect: null, lastJob: lastJob ? { id: null, at: at(5), result: null, message: null, lotText: null, ident: '1/A', ...lastJob } : null });
  const line = (s: State, p: LivePrinter) => { const run = activeSession(s)!; return labelProgress(run.label!, run, s, p, at(60), true); };
  const stopped = last(base, a.id, at(30));
  // Etichetta di avvio non ancora uscita quando arriva lo stop: nessuna istruzione di stampa a mano.
  assert.deepEqual(line(stopped, printer(null)), { text: `${LAST_LABEL_STOP_LINE} (IDENT. 1/A).`, tone: 'info' });
  // Esiti negativi o incerti dell'ultimo invio: si vedono (colore di sempre), ma senza «stampala da ZebraDesigner»: con la
  // Zebra in pausa l'etichetta stampata a mano uscirebbe sul primo cartone del prodotto dopo.
  const noManual = { text: `${LAST_LABEL_STOP_LINE} (IDENT. 1/A). ${LAST_LABEL_STOP_NO_MANUAL}` };
  assert.deepEqual(line(stopped, printer({ id: job.id, result: 'errore', message: 'NON RIPROVA: modello mancante' })), { ...noManual, tone: 'bad' });
  assert.deepEqual(line(stopped, printer({ id: job.id, result: 'incerta' })), { ...noManual, tone: 'amber' });
  // Senza lo stop la stessa riga dice di stampare a mano, come sempre.
  assert.match(line(base, printer({ id: job.id, result: 'incerta' })).text, /ZebraDesigner/);
  // Etichetta di avvio già inviata: resta la riga dell'invio, che non chiede di stampare.
  const sent = line(stopped, printer({ id: job.id, result: 'inviata' }));
  assert.equal(sent.tone, 'info'); assert.doesNotMatch(sent.text, /ZebraDesigner/);
  // IDENT. cambiato dopo lo stop: nessun invio e nessuna istruzione di stampa.
  const changed = act(stopped, { type: 'production.ident', sessionId: a.id, ident: '1/B' }, at(40));
  assert.deepEqual(line(changed, printer({ id: job.id, result: 'inviata' })), { text: `${LAST_LABEL_STOP_LINE} (IDENT. 1/B).`, tone: 'info' });
  // Stop annullato senza cambio di IDENT.: torna la riga di sempre (l’invio di avvio è di nuovo dovuto).
  const undone = cancel(stopped, a.id, at(50));
  assert.doesNotMatch(line(undone, printer(null)).text, /Ultima etichetta/);
  assert.equal(line(undone, printer(null)).text, `etichetta in attesa del ponte (IDENT. 1/A).`);
});

test('Annulla con l’IDENT. cambiato e poi rimesso (A → B → A): l’invio parte lo stesso, niente stampa a mano', () => {
  const base = running(); const a = activeSession(base)!; const jobs = a.label!.jobs.length;
  let s = last(base, a.id, at(30));
  s = act(s, { type: 'production.ident', sessionId: a.id, ident: '1/B' }, at(40));
  s = act(s, { type: 'production.ident', sessionId: a.id, ident: '1/A' }, at(45));
  assert.equal(activeSession(s)!.label!.jobs.length, jobs, 'nessun invio durante lo stop');
  const undone = cancel(s, a.id, at(50)); const back = activeSession(undone)!;
  assert.equal(back.label!.jobs.length, jobs + 1, 'l’invio di prima vale meno dell’ultimo cambio di IDENT.');
  const job = back.label!.jobs.at(-1)!;
  assert.equal(job.kind, 'ident'); assert.equal(job.ident, '1/A'); assert.equal(job.at, at(50));
  assert.deepEqual(labelJobDue(undone, back.label), job, 'labelJobDue torna a dare un invio');
  assert.match(undone.audit.at(-1)!.detail, /^Annullata «Ultima etichetta»: etichetta con il nuovo IDENT\. preparata/);
});

test('Annulla senza cambio di IDENT.: nessun invio; poi un nuovo stop nella stessa lavorazione sostituisce quello annullato', () => {
  const base = running(); const a = activeSession(base)!;
  const s = cancel(last(base, a.id, at(30)), a.id, at(40)); const run = activeSession(s)!;
  assert.equal(run.label!.jobs.length, a.label!.jobs.length, 'nessun invio: l’etichetta di A sui cartoni di A è giusta');
  assert.equal(s.audit.at(-1)!.detail, `Annullata «Ultima etichetta» (PROVA-A · lotto ${a.lotCode}, da Operatore PROVA).`);
  assert.equal(code(() => cancel(s, a.id, at(45))), 'Nessuna «Ultima etichetta» da annullare in questa lavorazione.');
  assert.ok(labelJobDue(s, run.label), 'stop annullato: l’invio di avvio torna dovuto (il ponte lo ha già nei fatti)');
  // Annulla confermato dal ponte (annullata): si può chiedere di nuovo, con un id nuovo.
  const again = last(s, a.id, at(60), { bridge: bridge(at(60), 5, halt(`${a.id}:u1`, 'annullata', { cause: 'senza-comando' })) });
  assert.deepEqual(activeSession(again)!.label!.stop, { id: `${a.id}:u2`, at: at(60), notAfter: new Date(T0 + 60_000 + LABEL_STOP_TTL_MS).toISOString(), operator: 'Operatore PROVA' });
  // Annulla solo con la lavorazione attiva.
  assert.match(String(code(() => cancel(close(last(base, a.id, at(30)), a.id, at(35)), a.id, at(40)))), /chiusa/);
});

test('«Fatto» (labelLastDone): segna doneAt anche con la lavorazione chiusa, non crea invii, una volta sola', () => {
  const base = running(); const a = activeSession(base)!;
  const s = close(last(base, a.id, at(30)), a.id, at(60)); const stopId = `${a.id}:u1`;
  const jobs = structuredClone(s.sessions[0].label!.jobs);
  const after = done(s, a.id, stopId, at(90)); const row = after.sessions.find(x => x.id === a.id)!;
  assert.equal(row.label!.stop!.doneAt, at(90)); assert.equal(row.label!.stop!.doneBy, 'Operatore PROVA');
  assert.deepEqual(row.label!.jobs, jobs, 'nessun invio');
  assert.equal(after.audit.at(-1)!.detail, `«Fatto» su «Ultima etichetta» di PROVA-A · lotto ${a.lotCode} da Operatore PROVA: avviso tolto dalla Linea.`);
  assert.match(String(code(() => done(after, a.id, stopId, at(95)))), /già registrato/);
  assert.match(String(code(() => done(s, a.id, `${a.id}:u9`, at(95)))), /non trovata/);
  assert.match(String(code(() => done(s, 'nessuna', stopId, at(95)))), /Lavorazione non trovata/);
});

test('lineLabelStop: dopo CHIUDI e con B attiva resta lo stop di A; annullato con cancelled: true; next manuale o da contapezzi', () => {
  const base = running(); const a = activeSession(base)!;
  assert.equal(lineLabelStop(base, 'linea-1', at(10)), null, 'nessuno stop');
  const s = last(base, a.id, at(30));
  const expected = { id: `${a.id}:u1`, sessionId: a.id, at: at(30), notAfter: new Date(T0 + 30_000 + LABEL_STOP_TTL_MS).toISOString(), cancelled: false, next: null };
  assert.deepEqual(lineLabelStop(s, 'linea-1', at(40)), expected);
  assert.equal(lineLabelStop(s, 'linea-2', at(40)), null, 'altra linea');
  const closed = close(s, a.id, at(60));
  assert.deepEqual(lineLabelStop(closed, undefined, at(70)), expected, 'dopo CHIUDI, con activeSession null');
  const withB = start(closed, 'PROVA-B', at(80)); const b = activeSession(withB)!;
  assert.deepEqual(lineLabelStop(withB, 'linea-1', at(90)), { ...expected, next: { sessionId: b.id, source: 'device' } }, 'con B già attiva: lo stop di A, non null');
  const manualB = start(closed, 'PROVA-B', at(80), 'manual');
  assert.deepEqual(lineLabelStop(manualB, 'linea-1', at(90))!.next, { sessionId: activeSession(manualB)!.id, source: 'manual' });
  // Con più lavorazioni dopo: la prima avviata dopo quella dello stop.
  const thenC = start(close(withB, b.id, at(100)), 'PROVA-C', at(110));
  assert.equal(lineLabelStop(thenC, 'linea-1', at(120))!.next!.sessionId, b.id);
  // Annullato: restituito con cancelled: true se è l'ultimo.
  assert.deepEqual(lineLabelStop(cancel(s, a.id, at(40)), 'linea-1', at(50)), { ...expected, cancelled: true });
  // Finestra di 7 giorni.
  const edge = new Date(T0 + 30_000 + LABEL_STOP_WINDOW_MS).toISOString();
  assert.deepEqual(lineLabelStop(closed, 'linea-1', edge), expected, 'esattamente 7 giorni: conta ancora');
  assert.equal(lineLabelStop(closed, 'linea-1', new Date(Date.parse(edge) + 1).toISOString()), null, 'oltre 7 giorni: null');
  assert.equal(labelStopSession(closed, `${a.id}:u1`)!.session.id, a.id);
  assert.equal(labelStopSession(closed, 'nessuno'), null);
});

test('lineLabelStop: l’ultimo stop della linea per ora, anche se la sua lavorazione è chiusa e un’altra ha uno stop più vecchio', () => {
  const base = running(); const a = activeSession(base)!;
  const s1 = close(last(base, a.id, at(30)), a.id, at(60));
  const s2 = start(s1, 'PROVA-B', at(80)); const b = activeSession(s2)!;
  const s3 = last(s2, b.id, at(100), { bridge: bridge(at(100), 5, halt(`${a.id}:u1`, 'ripresa')) });
  assert.equal(lineLabelStop(s3, 'linea-1', at(110))!.id, `${b.id}:u1`);
  assert.equal(lineLabelStop(close(s3, b.id, at(120)), 'linea-1', at(130))!.sessionId, b.id);
});

test('labelStopOpen: chiuso solo con lo stato finale del ponte, oppure E2/E3 con «Fatto»', () => {
  const stop = { id: 'run-1:u1' }; const doneStop = { id: 'run-1:u1', doneAt: at(10) };
  assert.equal(labelStopOpen(stop, null), true); assert.equal(labelStopOpen(stop, undefined), true);
  assert.equal(labelStopOpen(stop, halt('run-0:u1', 'ripresa')), true, 'il heartbeat parla di un altro stop');
  for (const state of ['ripresa', 'annullata', 'superata'] as const) assert.equal(labelStopOpen(stop, halt('run-1:u1', state)), false, state);
  for (const state of ['in-corso', 'in-pausa', 'incerta', 'non-eseguita', null] as const) { assert.equal(labelStopOpen(stop, halt('run-1:u1', state)), true, String(state)); assert.equal(labelStopOpen(doneStop, halt('run-1:u1', state)), true, `${state} con Fatto`); }
  for (const state of ['ripresa-mancata', 'ferma-a-mano'] as const) { assert.equal(labelStopOpen(stop, halt('run-1:u1', state)), true, state); assert.equal(labelStopOpen(doneStop, halt('run-1:u1', state)), false, `${state} con Fatto`); }
});

test('stop di prima sulla linea ancora aperto: il secondo «Ultima etichetta» è rifiutato finché non è chiuso', () => {
  const base = running(); const a = activeSession(base)!; const stopA = `${a.id}:u1`;
  const s = start(close(last(base, a.id, at(30)), a.id, at(60)), 'PROVA-B', at(80)); const b = activeSession(s)!;
  const onB = (h: LabelHalt | null, now = at(100)) => code(() => last(s, b.id, now, { bridge: bridge(now, 5, h) }));
  assert.equal(onB(null), 'label-stop-open', 'nessuna risposta del ponte sullo stop di A');
  for (const state of ['in-corso', 'in-pausa', 'incerta', 'non-eseguita', 'ripresa-mancata', 'ferma-a-mano'] as const) assert.equal(onB(halt(stopA, state)), 'label-stop-open', state);
  assert.throws(() => last(s, b.id, at(100)), (e: Error & { code?: string }) => e.message === "C'è ancora un fermo dell'etichettatrice da chiudere." && e.code === 'label-stop-open');
  for (const state of ['ripresa', 'superata', 'annullata'] as const) assert.equal(onB(halt(stopA, state)), 'accettata', state);
  // E3 ignorato: nessuno tocca «Fatto», CHIUDI di B, «Avvia» di C: rifiutato su C finché non si tocca «Fatto».
  const onC = start(close(s, b.id, at(110)), 'PROVA-C', at(120)); const c = activeSession(onC)!;
  const e3 = halt(stopA, 'ferma-a-mano', { cause: 'senza-invio' });
  assert.equal(code(() => last(onC, c.id, at(130), { bridge: bridge(at(130), 5, e3) })), 'label-stop-open');
  const fatto = done(onC, a.id, stopA, at(140));
  assert.equal(code(() => last(fatto, c.id, at(150), { bridge: bridge(at(150), 5, e3) })), 'accettata');
  // Oltre i 7 giorni lo stop vecchio non conta più.
  const later = new Date(T0 + 30_000 + LABEL_STOP_WINDOW_MS + 1000).toISOString();
  assert.equal(code(() => last(onC, c.id, later, { bridge: bridge(later, 5, null) })), 'accettata');
});

test('N3: stop annullato con Annulla finito in «ripresa-mancata» senza «Fatto»: secondo stop rifiutato; con «Fatto» accettato', () => {
  const base = running(); const a = activeSession(base)!; const stopA = `${a.id}:u1`;
  const s = cancel(last(base, a.id, at(30)), a.id, at(40));
  const e2 = halt(stopA, 'ripresa-mancata', { cause: 'ripresa-non-riuscita', at: at(45) });
  assert.equal(code(() => last(s, a.id, at(60), { bridge: bridge(at(60), 5, e2) })), 'label-stop-open', 'l’E2 aperto non sparisce con un secondo stop');
  assert.equal(code(() => last(s, a.id, at(60), { bridge: bridge(at(60), 5, null) })), 'label-stop-open', 'annullato ma il ponte non lo ha ancora confermato');
  const fatto = done(s, a.id, stopA, at(70));
  assert.equal(code(() => last(fatto, a.id, at(80), { bridge: bridge(at(80), 5, e2) })), 'accettata');
});

test('stato salvato: label.stop con id, at e notAfter stringhe', () => {
  const base = running(); const s = last(base, activeSession(base)!.id, at(30));
  const broken = structuredClone(s); (broken.sessions[0].label!.stop as unknown as Record<string, unknown>).notAfter = 5;
  assert.throws(() => act(broken, product('PROVA-D'), at(40)), /«Ultima etichetta» di una lavorazione non valida/);
  const nulled = structuredClone(s); (nulled.sessions[0].label as unknown as Record<string, unknown>).stop = null;
  assert.throws(() => act(nulled, product('PROVA-D'), at(40)), /non valida/);
});

test('settings.update: lastLabelButton solo booleano; true salvato, false tolto; scritto nello storico', () => {
  const s = running();
  assert.equal(s.settings!.lastLabelButton, true);
  assert.match(s.audit.find(x => x.action === 'settings.update')!.detail, /pulsante «Ultima etichetta» sulla Linea acceso\./);
  const off = act(s, { type: 'settings.update', settings: { lastLabelButton: false } }, at(10));
  assert.equal('lastLabelButton' in off.settings!, false); assert.match(off.audit.at(-1)!.detail, /pulsante «Ultima etichetta» sulla Linea spento\./);
  for (const bad of ['sì', 1, null]) assert.throws(() => act(s, { type: 'settings.update', settings: { lastLabelButton: bad as unknown as boolean } }, at(10)), /Pulsante «Ultima etichetta»: valore non valido/);
  assert.equal(act(s, { type: 'settings.update', settings: { autoLoad: true } }, at(10)).settings!.lastLabelButton, true, 'una chiave assente lascia il valore');
});

test('permessi: «Fatto» anche al laboratorio; «Ultima etichetta» e Annulla solo amministrazione (provvisorio); mai il dispositivo', () => {
  assert.equal(canRecord('laboratorio', 'production.labelLastDone'), true);
  assert.equal(canRecord('laboratorio', 'production.labelLast'), false);
  assert.equal(canRecord('laboratorio', 'production.labelLastCancel'), false);
  assert.ok(LAB_ACTIONS.has('production.start'), 'stesso profilo di chi avvia una lavorazione');
  for (const type of ['production.labelLast', 'production.labelLastCancel', 'production.labelLastDone']) assert.equal(canRecord('amministrazione', type), true);
  const s = running(); const a = activeSession(s)!;
  assert.match(String(code(() => last(s, a.id, at(30), { device: { id: 'dev-prova', line: 'linea-1' } }))), /dispositivo può registrare soltanto la chiusura/);
});

test('route POST /api/workspace: la riga del ponte arriva al dominio; stesso requestId = una sola richiesta', async () => {
  type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
  type Body = { state: State; version: number; duplicate?: boolean; error?: string; code?: string };
  const t = await sqliteDb(); setEnv(t.db);
  const origin = 'https://stabilimento.example';
  const owner = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  let version = 0;
  const post = async (action: Action, requestId = 'req-' + crypto.randomUUID()) => { const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify({ action, expectedVersion: version, requestId }) })); const body = await res.json() as Body; if (res.status === 200) version = body.version; return { status: res.status, body }; };
  try {
    for (const a of [product('PROVA-A'), { type: 'labels.import', labels: catalog } as Action, { type: 'settings.update', settings: { labelPrint: 'automatica', lastLabelButton: true } } as Action]) assert.equal((await post(a)).status, 200);
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: owner, body: '{"op":"create","name":"PC PROVA"}' }))).json() as { token: string };
    const heartbeat = (extra: Record<string, unknown>) => production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' }, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.4.6', plc: { reachable: true }, queueLength: 0, session: null, ...extra }) }));
    const started = await post({ type: 'production.start', code: 'PROVA-A', operator: 'Operatore PROVA', ident: '1/A', counting: 'device' });
    const sessionId = started.body.state.sessions[0].id;
    const action: Action = { type: 'production.labelLast', sessionId, operator: 'Operatore PROVA' };
    // Nessun heartbeat ancora: rifiutata.
    let r = await post(action); assert.equal(r.status, 409); assert.equal(r.body.code, 'label-stop-unavailable');
    // Ponte 1.4.6 (nessuna capability): rifiutata.
    assert.equal((await heartbeat({})).status, 200);
    r = await post(action); assert.equal(r.status, 409); assert.equal(r.body.code, 'label-stop-unavailable');
    // Ponte nuovo, ma segnale di 76 s fa (ora del server): rifiutata; 45 s: accettata.
    await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind('2000-01-01T00:00:00.000Z').run();
    assert.equal((await heartbeat({ capabilities: ['labelStop'], printer: { mode: 'automatica', state: 'pronta', halt: null } })).status, 200);
    await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind(new Date(Date.now() - 76_000).toISOString()).run();
    r = await post(action); assert.equal(r.status, 409); assert.equal(r.body.code, 'label-stop-unavailable', '76 s');
    await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind(new Date(Date.now() - 45_000).toISOString()).run();
    // Doppio tocco: la stessa richiesta (stesso requestId) mandata due volte, anche con la risposta persa: una sola richiesta.
    const stopped = await post(action, 'req-ultima-prova'); assert.equal(stopped.status, 200, stopped.body.error);
    const again = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify({ action, expectedVersion: version - 1, requestId: 'req-ultima-prova' }) }));
    const againBody = await again.json() as Body;
    assert.equal(again.status, 200); assert.equal(againBody.duplicate, true);
    const run = againBody.state.sessions.find(s => s.id === sessionId)!;
    assert.equal(run.label!.stop!.id, `${sessionId}:u1`); assert.equal(run.label!.stopSeq, 1);
    assert.equal(run.label!.jobs.length, 1, 'solo l’invio di avvio');
    assert.equal(Number((await t.raw("SELECT count(*) AS n FROM workspace_audit WHERE action = 'production.labelLast'"))[0].n), 1, 'una sola riga di storico');
    // Un secondo tocco con un id nuovo: «già richiesta».
    r = await post(action); assert.equal(r.status, 422); assert.equal(r.body.error, '"Ultima etichetta" già richiesta per questa lavorazione.');
    // La GET del ponte porta lo stop in cima, fuori da activeSession, e l'invio di A non è più dovuto.
    const get = await (await production.GET(new Request(origin + '/api/devices/production', { headers: { authorization: 'Bearer ' + created.token } }))).json() as Record<string, unknown>;
    assert.equal(Object.keys(get)[0], 'labelStop');
    assert.deepEqual(get.labelStop, { id: `${sessionId}:u1`, sessionId, at: run.label!.stop!.at, notAfter: run.label!.stop!.notAfter, cancelled: false, next: null });
    assert.equal(((get.activeSession as { label: { job: unknown } }).label).job, null);
  } finally { await t.close(); }
});
