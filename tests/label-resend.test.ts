/**
 * G3-3 «Rimanda etichetta» (Teo, 11/12/2026: sì, anche per i ragazzi in linea; si pubblica spento). Solo dominio e permessi:
 * un invio nuovo con id nuovo, notAfter da adesso e i dati fissati nella lavorazione; rifiutato con l'interruttore spento,
 * senza stampa automatica, a lavorazione chiusa e con un invio diverso da quello visto dalla pagina (doppio tocco).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSession, applyAction, initialState, labelJobDue, LABEL_JOB_TTL_MS, type Action, type LabelTemplate, type State } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import { resendConfirmText, resendOffer, resentJob } from '../lib/label-resend.ts';
import { labelProgress } from '../lib/label-line.ts';
import type { LivePrinter } from '../lib/live.ts';

let seq = 0;
const NOW = '2026-11-28T08:00:00.000Z';
const LATER = '2026-11-28T08:04:00.000Z';
const act = (s: State, a: Action, now = NOW) => applyAction(s, a, { now, id: () => 'id-' + (++seq), devicesEnabled: true });
const catalog: LabelTemplate[] = [{ id: 'prova-cornetto', folder: 'PROVA CORNETTI', name: 'CORNETTO PROVA.nlbl', codes: ['C1'], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: 'a'.repeat(64), nlblSha256: 'b'.repeat(64) }];
function running({ resend = true, counting = 'device' as 'device' | 'manual' } = {}) {
  let s = act(initialState(), { type: 'product.add', product: { code: 'C1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'labels.import', labels: catalog });
  s = act(s, { type: 'settings.update', settings: { labelPrint: 'automatica', ...(resend ? { labelResend: true } : {}) } });
  s = act(s, { type: 'production.start', code: 'C1', operator: 'Operatore prova', ident: '63/1', counting });
  return s;
}
const lastId = (s: State) => activeSession(s)!.label!.jobs.at(-1)?.id ?? null;
const resend = (s: State, now = LATER, last: string | null = lastId(s)) => act(s, { type: 'production.labelResend', sessionId: activeSession(s)!.id, lastJobId: last }, now);
const lastDetail = (s: State) => s.audit.at(-1)!.detail;

test('interruttore spento per impostazione predefinita: il server rifiuta «Rimanda etichetta»', () => {
  const s = running({ resend: false });
  assert.equal(s.settings?.labelResend, undefined);
  assert.throws(() => resend(s), /«Rimanda etichetta» è spento in Configurazione/);
});

test('rimanda: invio nuovo con id nuovo, notAfter da adesso, stessi lotto e IDENT.; il ponte riceve quello nuovo', () => {
  const s = running(); const run = activeSession(s)!; const first = labelJobDue(s, run.label)!;
  const r = resend(s); const rr = activeSession(r)!; const job = rr.label!.jobs.at(-1)!;
  assert.equal(rr.label!.jobs.length, 2);
  assert.equal(job.kind, 'rimanda');
  assert.notEqual(job.id, first.id);
  assert.equal(job.at, LATER);
  assert.equal(Date.parse(job.notAfter), Date.parse(LATER) + LABEL_JOB_TTL_MS);
  assert.equal(job.ident, '63/1');
  assert.deepEqual(labelJobDue(r, rr.label), job, 'l’ultimo invio dovuto è quello rimandato');
  assert.equal(rr.label!.lotText, run.label!.lotText); assert.equal(rr.label!.expiryText, run.label!.expiryText);
  assert.equal(lastDetail(r), `Etichetta rimandata al ponte: C1 · lotto ${run.label!.lotText} · scadenza ${run.label!.expiryText} · IDENT. 63/1.`);
  // Conteggio, lotto e magazzino invariati: rimandare non è un movimento.
  assert.equal(rr.lotCode, run.lotCode); assert.deepEqual(r.lots, s.lots);
  assert.equal(r.audit.at(-1)!.moves, undefined);
});

test('doppio tocco o due postazioni: si rimanda solo l’ultimo invio visto dalla pagina', () => {
  const s = running(); const seen = lastId(s);
  const once = resend(s, LATER, seen);
  assert.throws(() => resend(once, LATER, seen), /già stata rimandata/);
  assert.throws(() => resend(s, LATER, null), /già stata rimandata/, 'la pagina non aveva visto nessun invio');
  // Dopo un cambio di IDENT. si rimanda l'invio nuovo, con l'IDENT. nuovo.
  const changed = act(s, { type: 'production.ident', sessionId: activeSession(s)!.id, ident: '64/1' }, '2026-11-28T08:02:00.000Z');
  assert.throws(() => resend(changed, LATER, seen), /già stata rimandata/);
  const r = resend(changed); assert.equal(activeSession(r)!.label!.jobs.at(-1)!.ident, '64/1');
});

test('senza stampa automatica o a lavorazione chiusa: rifiutato, con il rimedio del PC del reparto', () => {
  const s = running();
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
  assert.throws(() => resend(off), /^DomainError: Stampa automatica spenta o modello non più stampabile nel catalogo: stampala dal PC del reparto\.$/);
  const manual = running({ counting: 'manual' });
  assert.throws(() => resend(manual), /^DomainError: Questa lavorazione non ha la stampa automatica dell’etichetta: stampala dal PC del reparto\.$/);
  // IDENT. cambiato a stampa spenta (nessun invio nuovo), poi stampa riaccesa: l'ultimo invio non è più quello dovuto. La
  // pagina non mostra il pulsante e il server rifiuta anche una chiamata diretta (revisione della #79).
  const changedOff = act(off, { type: 'production.ident', sessionId: activeSession(s)!.id, ident: '64/1' }, '2026-11-28T08:02:00.000Z');
  const backOn = act(changedOff, { type: 'settings.update', settings: { labelPrint: 'automatica' } });
  assert.equal(labelJobDue(backOn, activeSession(backOn)!.label), null);
  assert.throws(() => resend(backOn), /^DomainError: L’etichetta attuale non è stata inviata al ponte: stampala dal PC del reparto\.$/);
  const run = activeSession(s)!;
  const closed = act(s, { type: 'production.close', sessionId: run.id, override: 'Prova etichette', cartons: 0 });
  assert.throws(() => act(closed, { type: 'production.labelResend', sessionId: run.id, lastJobId: run.label!.jobs.at(-1)!.id }, LATER), /lavorazione è chiusa/);
  assert.throws(() => act(s, { type: 'production.labelResend', sessionId: 'nessuna', lastJobId: null }, LATER), /Lavorazione non trovata/);
});

test('interruttore in Configurazione: storico uguale a prima finché resta spento, valori non validi rifiutati', () => {
  const s = running({ resend: false });
  const same = act(s, { type: 'settings.update', settings: { autoLoad: true } });
  assert.doesNotMatch(lastDetail(same), /Rimanda/, 'pulsante spento e non cambiato: riga di prima');
  const offAgain = act(s, { type: 'settings.update', settings: { labelResend: false } });
  assert.doesNotMatch(lastDetail(offAgain), /Rimanda/);
  const on = act(s, { type: 'settings.update', settings: { labelResend: true } });
  assert.equal(on.settings?.labelResend, true);
  assert.match(lastDetail(on), / Pulsante «Rimanda etichetta» sulla Linea acceso\.$/);
  const off = act(on, { type: 'settings.update', settings: { labelResend: false } });
  assert.equal(off.settings?.labelResend, undefined);
  assert.match(lastDetail(off), / Pulsante «Rimanda etichetta» sulla Linea spento\.$/);
  for (const bad of ['sì', 1, null]) assert.throws(() => act(s, { type: 'settings.update', settings: { labelResend: bad as unknown as boolean } }), /Rimanda etichetta.*valore non valido/);
});

test('permessi: il laboratorio può rimandare (Teo: anche i ragazzi in linea), non cambiare l’interruttore', () => {
  assert.equal(canRecord('laboratorio', 'production.labelResend'), true);
  assert.equal(canRecord('amministrazione', 'production.labelResend'), true);
  assert.equal(canRecord('laboratorio', 'settings.update'), false);
});

const printer = (extra: Partial<LivePrinter> = {}, job: Partial<NonNullable<LivePrinter['lastJob']>> | null = null): LivePrinter => ({ mode: 'automatica', state: 'pronta', message: null, templates: 3, lastSentAt: null, queueSuspect: null, lastJob: job ? { id: null, at: NOW, result: null, message: null, lotText: null, ident: '63/1', ...job } : null, ...extra });
const BEFORE = '2026-11-28T08:02:00.000Z'; // l'invio dell'avvio vale fino alle 08:10
const AFTER = '2026-11-28T08:11:00.000Z';

test('pulsante sulla Linea: mai mentre l’ultimo invio aspetta il ponte o il ponte lo riprova; sì dopo un esito o a invio scaduto', () => {
  const s = running(); const run = activeSession(s)!; const id = labelJobDue(s, run.label)!.id;
  const offer = (p: LivePrinter | null, at = BEFORE, silent = false) => resendOffer(s, run, p, at, silent);
  assert.equal(offer(printer()), null, 'invio in attesa del ponte');
  // Scaduto ma senza un esito del ponte per quell'invio: il ponte 1.4.6 può essere nel mezzo dell'invio (ricontrolla la
  // scadenza solo prima di partire): niente pulsante finché non registra «scaduta» o un altro esito (revisione della #79).
  assert.equal(offer(printer(), AFTER), null, 'invio scaduto senza esito');
  assert.equal(offer(printer({}, { id: 'invio-vecchio', result: 'inviata' }), AFTER), null, 'scaduto, l’ultimo esito è di un invio vecchio');
  assert.equal(offer(printer({}, { id, result: 'errore', message: 'RIFIUTATA: coda occupata' })), null, 'il ponte riprova da solo');
  assert.equal(offer(printer({}, { id, result: 'errore', message: 'RIFIUTATA: coda occupata' }), AFTER), null, 'rifiutata e scaduta: può essere in partenza');
  assert.deepEqual(offer(printer({}, { id, result: 'scaduta', message: 'Invio arrivato troppo tardi: non stampato (stampare da ZebraDesigner se serve).' }), AFTER), { lastJobId: id, uncertain: false }, 'scaduta, registrata dal ponte');
  assert.deepEqual(offer(printer({}, { id, result: 'errore', message: 'NON RAGGIUNGIBILE: tolta dalla coda, NON stampata' })), { lastJobId: id, uncertain: true }, 'tolta dalla coda: la Zebra può averla già ricevuta');
  // Ogni errore dopo l'invio (coda bloccata, non raggiungibile) chiede la conferma più forte (revisione della #79).
  assert.deepEqual(offer(printer({}, { id, result: 'errore', message: 'ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata' })), { lastJobId: id, uncertain: true }, 'coda bloccata');
  assert.deepEqual(offer(printer({}, { id, result: 'errore', message: 'NON RAGGIUNGIBILE: la Zebra non risponde' })), { lastJobId: id, uncertain: true }, 'non raggiungibile dopo l’invio');
  assert.deepEqual(offer(printer({}, { id, result: 'inviata' })), { lastJobId: id, uncertain: false }, 'uscita dalla coda');
  assert.deepEqual(offer(printer({}, { id, result: 'errore', message: 'NON RIPROVA: modello diverso' })), { lastJobId: id, uncertain: false });
  assert.deepEqual(offer(printer({}, { id, result: 'incerta', message: 'ESITO INCERTO: risposta non riconosciuta' })), { lastJobId: id, uncertain: true }, 'incerta: conferma più forte');
  assert.deepEqual(offer(printer({ lateWarning: { at: BEFORE } }, { id, result: 'errore', message: 'NON RAGGIUNGIBILE' })), { lastJobId: id, uncertain: true }, 'forse stampata in ritardo');
  // Ponte che non risponde, non in automatica, coda sospetta, senza dato: niente pulsante.
  assert.equal(offer(printer({}, { id, result: 'inviata' }), BEFORE, true), null, 'ponte muto');
  assert.equal(offer(printer({ mode: 'anteprima' }, { id, result: 'inviata' })), null, 'ponte in anteprima');
  assert.equal(offer(printer({ queueSuspect: { at: BEFORE } }, { id, result: 'inviata' })), null, 'etichetta del ponte ferma nella coda');
  assert.equal(offer(null), null); assert.equal(resendOffer(s, run, printer({}, { id, result: 'inviata' }), null, false), null, 'senza ora del server');
});

test('pulsante sulla Linea: spento in Configurazione, lavorazione a mano o chiusa, stampa spenta: niente pulsante', () => {
  const sent = (st: State) => { const r = activeSession(st)!; return printer({}, { id: r.label!.jobs.at(-1)!.id, result: 'inviata' }); };
  const off = running({ resend: false }); assert.equal(resendOffer(off, activeSession(off)!, sent(off), BEFORE, false), null);
  const manual = running({ counting: 'manual' }); assert.equal(resendOffer(manual, activeSession(manual)!, printer(), BEFORE, false), null);
  const s = running(); const run = activeSession(s)!;
  const printOff = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
  assert.equal(resendOffer(printOff, activeSession(printOff)!, sent(s), BEFORE, false), null);
  const closed = act(s, { type: 'production.close', sessionId: run.id, override: 'Prova etichette', cartons: 0 });
  assert.equal(resendOffer(closed, closed.sessions.find(x => x.id === run.id)!, sent(s), BEFORE, false), null);
});

test('dopo «Rimanda»: la riga dice «rimandata, in attesa del ponte» e il pulsante sparisce finché il ponte non risponde', () => {
  const s = running(); const id = lastId(s);
  const r = resend(s, BEFORE); const rr = activeSession(r)!;
  assert.deepEqual(labelProgress(rr.label!, rr, r, printer({}, { id, result: 'inviata' }), BEFORE, true), { text: 'etichetta rimandata, in attesa del ponte (IDENT. 63/1).', tone: 'info' });
  assert.equal(resendOffer(r, rr, printer({}, { id, result: 'inviata' }), BEFORE, false), null, 'l’invio nuovo aspetta il ponte');
  const newId = lastId(r)!;
  assert.deepEqual(resendOffer(r, rr, printer({}, { id: newId, result: 'inviata' }), BEFORE, false), { lastJobId: newId, uncertain: false });
  // Conferma: i dati fissati nella lavorazione, e con l'esito incerto prima l'applicatore.
  const run = activeSession(s)!;
  assert.equal(resendConfirmText(run, { lastJobId: id!, uncertain: false }), `Rimandare l’etichetta di C1 · Lotto ${run.label!.lotText} · Scadenza ${run.label!.expiryText} · IDENT. 63/1?\n\nPrima guarda l’applicatore.\n\nUsa un solo rimedio: o premi «Sì, rimanda» o la stampi a mano dal PC del reparto, non tutti e due.`);
  assert.match(resendConfirmText(run, { lastJobId: id!, uncertain: true }), /\n\nL’ultima ha un esito incerto e potrebbe essere già uscita: prima guarda l’applicatore\.\n\nUsa un solo rimedio: o premi «Sì, rimanda» o la stampi a mano dal PC del reparto, non tutti e due\.$/);
  // Il riquadro «Guarda l'applicatore» riconosce l'invio rimandato (titolo «mandata di nuovo», non «aggiornata»).
  assert.equal(resentJob(rr, newId), true); assert.equal(resentJob(rr, id!), false);
});
