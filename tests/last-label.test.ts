/**
 * «Ultima etichetta» sulla pagina Linea (G4-2, lib/last-label.ts): quando c'è il pulsante e quale avviso compare
 * (S1-S4, E1-E3, testo dopo Annulla, «Ultimo stato noto»), con i colori, il cambio di giorno in ora italiana, il dato
 * del ponte non aggiornato e il ripiego della cause. L'ora del server è un numero passato dal test. Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LAST_LABEL_BUTTON, LAST_LABEL_RULE_TEXT, LAST_LABEL_SHORT_MS, LAST_LABEL_TEXTS, LAST_LABEL_CONFIRM_TEXT, LAST_LABEL_YES, LAST_LABEL_BACK, LAST_LABEL_CANCEL, LAST_LABEL_DONE, lastLabelAlert, lastLabelFast, lastLabelButtonVisible, lastLabelConfirmTitle, type LastLabelInput } from '../lib/last-label.ts';
import type { LabelHalt, LabelStop, Session, State } from '../lib/domain.ts';
import type { Live } from '../lib/live.ts';

const T = (rome: string, day = '14') => Date.parse(`2026-12-${day}T${rome}+01:00`); // ora di Roma (inverno: UTC+1)
const iso = (ms: number) => new Date(ms).toISOString();
const SHA = 'a'.repeat(64);
const label = (code: string, over: Partial<NonNullable<Session['label']>> = {}): NonNullable<Session['label']> => ({ templateId: `prova-${code}`, folder: 'PROVA', name: `${code}.nlbl`, status: 'ok', zplFile: `PROVA__${code}.zpl`, zplSha256: SHA, lotText: '261214', expiryText: '14/12/2027', ident: '1/A', auto: true, jobs: [], ...over });
const session = (id: string, code: string, startedAt: number, over: Partial<Session> = {}): Session => ({ id, productId: `p-${code}`, productCode: code, productName: `Crostatina ${code}`, unitsPerBox: 1, line: 'linea-1', day: '2026-12-14', operator: 'Operatore PROVA', lotCode: '261214', expiry: '2027-12-14', status: 'active', cartons: 0, startedAt: iso(startedAt), source: 'device', stockLoaded: false, label: label(code), ...over });
const stopAt = (at: number, over: Partial<LabelStop> = {}): LabelStop => ({ id: 'sess-a:u1', at: iso(at), notAfter: iso(at + 120_000), operator: 'Operatore PROVA', ...over });
const stateOf = (sessions: Session[], settings: State['settings'] = { labelPrint: 'automatica', lastLabelButton: true }): State => ({ products: [], lots: [], orders: [], sessions, audit: [], settings,
  labels: ['PROVA-A', 'PROVA-B', 'PROVA-C'].map(code => ({ id: `prova-${code}`, folder: 'PROVA', name: `${code}.nlbl`, codes: [code], status: 'ok', zplFile: `PROVA__${code}.zpl`, zplSha256: SHA })) } as State);
const halt = (over: Partial<LabelHalt>): LabelHalt => ({ stopId: 'sess-a:u1', sessionId: 'sess-a', state: null, cause: null, at: null, pausedSince: null, message: null, ...over });
type Job = NonNullable<NonNullable<Live['printer']>['lastJob']>;
/** Dato dal vivo fresco (ultimo segnale 2 s prima di now), ponte nuovo con la capability labelStop. */
const liveAt = (now: number, h: LabelHalt | null | undefined, over: Partial<Live> = {}, lastJob: Job | null = null): Live => ({ lastSeenAt: iso(now - 2_000), at: iso(now - 2_000), plcReachable: true, sessionId: null, cartons: 0, bridgeVersion: '1.4.6.4', capabilities: ['labelStop'],
  printer: { mode: 'automatica', state: 'pronta', message: null, templates: 3, lastJob, ...(h === undefined ? {} : { halt: h }) }, ...over });
const sentJob = (sessionId: string, result = 'inviata'): Job => ({ id: `${sessionId}:1`, at: null, result, message: null, lotText: '261214', ident: '2/B' });

const STOP = T('17:00:00');
/** A con lo stop (aperta o chiusa), più eventuali lavorazioni dopo. */
const withStop = (stop: Partial<LabelStop> = {}, aOver: Partial<Session> = {}, more: Session[] = []) =>
  stateOf([session('sess-a', 'PROVA-A', T('09:00:00'), { ...aOver, label: label('PROVA-A', { stop: stopAt(STOP, stop), stopSeq: 1 }) }), ...more]);
const closedA = { status: 'closed', closedAt: iso(T('17:01:00')), closedBy: 'device' } as const;
const B = (over: Partial<Session> = {}) => session('sess-b', 'PROVA-B', T('17:02:00'), over);
const alertOf = (input: Partial<LastLabelInput> & { state: State }, now: number, h: LabelHalt | null | undefined, live: Partial<Live> = {}, job: Job | null = null) =>
  lastLabelAlert({ live: liveAt(now, h, live, job), serverNow: now, ...input });
const kindTone = (a: ReturnType<typeof lastLabelAlert>) => a ? `${a.kind}:${a.tone}` : null;

test('testi esatti del brief (parte 2) e regola come costante', () => {
  assert.equal(LAST_LABEL_BUTTON, 'Ultima etichetta');
  assert.equal(lastLabelConfirmTitle('PROVA-A'), 'Ultima etichetta di PROVA-A?');
  assert.equal(LAST_LABEL_CONFIRM_TEXT, "L'etichettatrice si ferma dopo l'etichetta dell'ultimo cartone e riparte da sola quando avvii il prossimo prodotto.");
  assert.equal(LAST_LABEL_RULE_TEXT, "Premi quando l'ultimo cartone di questo prodotto ha già l'etichetta.");
  assert.deepEqual([LAST_LABEL_BACK, LAST_LABEL_YES, LAST_LABEL_CANCEL, LAST_LABEL_DONE], ['Indietro', "Sì, è l'ultima", "Annulla: non era l'ultima", 'Fatto']);
  assert.equal(LAST_LABEL_TEXTS.S1, 'Ultima etichetta richiesta: aspetto il PC del reparto… Non premere ancora CHIUDI.');
  assert.equal(LAST_LABEL_TEXTS.S2('17:00'), 'Comando di pausa mandato alla Zebra alle 17:00. La spia PAUSE della Zebra deve essere gialla. Ora puoi premere CHIUDI.');
  assert.equal(LAST_LABEL_TEXTS.E1, "L'etichettatrice potrebbe non essere ferma. Guarda la spia PAUSE della Zebra: se NON è gialla premi PAUSE, se è gialla non toccarla. Fallo prima che arrivi un altro cartone.");
  assert.equal(LAST_LABEL_TEXTS.S3('PROVA-A', '14/12', '17:00'), 'Zebra in pausa da "Ultima etichetta" di PROVA-A del 14/12 alle 17:00. Riparte da sola con l\'etichetta del prossimo prodotto con la stampa automatica.');
  assert.equal(LAST_LABEL_TEXTS.S4('17:05', 'PROVA-B'), "Comando di ripresa mandato alla Zebra alle 17:05, dopo l'etichetta di PROVA-B: controlla che la spia PAUSE sia spenta.");
  assert.equal(LAST_LABEL_TEXTS.cancelResumed('17:05'), 'Comando di ripresa mandato alla Zebra alle 17:05: controlla che la spia PAUSE sia spenta.');
  assert.equal(LAST_LABEL_TEXTS.cancelNoCommand, 'Annullato. Se hai messo tu in pausa la Zebra, guarda la spia PAUSE: se è gialla premi PAUSE, se è spenta non toccarla.');
  assert.equal(LAST_LABEL_TEXTS.E2labelNotSent('PROVA-B'), "Etichettatrice ancora ferma: l'etichetta di PROVA-B non è partita. Stampala da ZebraDesigner, poi premi PAUSE solo se la spia PAUSE è gialla.");
  assert.equal(LAST_LABEL_TEXTS.E2resumeFailed('17:05'), 'Comando di ripresa non riuscito alle 17:05. Guarda la spia PAUSE della Zebra: se è gialla premi PAUSE, se è spenta non toccarla.');
  assert.equal(LAST_LABEL_TEXTS.E3noSend, "Etichettatrice ferma dal cambio prodotto. Questa lavorazione non ha la stampa automatica: stampa l'etichetta da ZebraDesigner, poi premi PAUSE solo se la spia PAUSE è gialla.");
  assert.equal(LAST_LABEL_TEXTS.E3labelSent('PROVA-B'), "L'etichetta di PROVA-B è partita. Se hai messo tu in pausa la Zebra, guarda la spia PAUSE: se è gialla premi PAUSE, se è spenta non toccarla.");
  assert.equal(LAST_LABEL_TEXTS.lastKnown('17:00', '14/12'), 'Ultimo stato noto: Zebra in pausa dalle 17:00 del 14/12. Il PC del reparto non risponde.');
});

test('pulsante: solo con tutte le condizioni, altrimenti non c’è', () => {
  const now = T('16:00:00');
  const a = (over: Partial<Session> = {}) => session('sess-a', 'PROVA-A', T('09:00:00'), over);
  const vis = (s: Session, st: State = stateOf([s]), live: Live | null = liveAt(now, null), extra: Partial<LastLabelInput> = {}) => lastLabelButtonVisible({ state: st, session: s, live, serverNow: now, ...extra });
  assert.equal(vis(a()), true, 'lavorazione da contapezzi, stampa automatica, impostazione accesa, capability, dato fresco');
  assert.equal(vis(a({ source: 'manual' })), false, 'lavorazione manuale');
  assert.equal(vis(a({ status: 'closed' })), false, 'lavorazione chiusa');
  assert.equal(vis(a({ label: label('PROVA-A', { auto: false }) })), false, 'senza stampa automatica nella lavorazione');
  assert.equal(vis(a({ label: undefined })), false, 'senza etichetta');
  assert.equal(vis(a(), stateOf([a()], { lastLabelButton: true })), false, 'stampa automatica spenta in Configurazione');
  assert.equal(vis(a(), stateOf([a()], { labelPrint: 'automatica' })), false, 'impostazione «Ultima etichetta» spenta');
  assert.equal(vis(a(), { ...stateOf([a()]), labels: [] }), false, 'modello non più nel catalogo: stampa non possibile adesso');
  assert.equal(vis(a(), undefined, liveAt(now, undefined, { capabilities: ['closePending', 'sensors'], bridgeVersion: '1.4.6' })), false, 'ponte 1.4.6 senza capability labelStop');
  assert.equal(vis(a(), undefined, liveAt(now, null), { noRead: true }), false, 'nessuna lettura nuova dopo il ritorno (noRead)');
  assert.equal(vis(a(), undefined, liveAt(now, null, { lastSeenAt: iso(now - 31_000) })), false, 'ponte muto da 31 s');
  assert.equal(vis(a(), undefined, null), false, 'nessun dato dal vivo');
  assert.equal(lastLabelButtonVisible({ state: stateOf([a()]), session: a(), live: liveAt(now, null), serverNow: null }), false, 'nessuna ora del server');
  // Stop già presente in questa lavorazione.
  const withOwn = (stop: Partial<LabelStop>) => a({ label: label('PROVA-A', { stop: stopAt(T('15:00:00'), stop), stopSeq: 1 }) });
  assert.equal(vis(withOwn({})), false, 'stop non annullato in questa lavorazione: «già richiesta»');
  assert.equal(vis(withOwn({ cancelledAt: iso(T('15:01:00')) })), false, 'stop annullato senza conferma del ponte: resta aperto (nota N3)');
  assert.equal(vis(withOwn({ cancelledAt: iso(T('15:01:00')) }), undefined, liveAt(now, halt({ state: 'annullata', at: iso(T('15:01:10')) }))), true, 'stop annullato e confermato dal ponte');
  // Stop aperto sulla linea, in una lavorazione di prima già chiusa.
  const old = session('sess-x', 'PROVA-C', T('08:00:00'), { status: 'closed', closedAt: iso(T('08:50:00')), label: label('PROVA-C', { stop: { ...stopAt(T('08:49:00')), id: 'sess-x:u1' }, stopSeq: 1 }) });
  const oldDone = { ...old, label: { ...old.label!, stop: { ...old.label!.stop!, doneAt: iso(T('09:10:00')), doneBy: 'Operatore PROVA' } } };
  const fermaAMano = liveAt(now, halt({ stopId: 'sess-x:u1', sessionId: 'sess-x', state: 'ferma-a-mano', cause: 'senza-invio', at: iso(T('09:00:00')) }));
  assert.equal(vis(a(), stateOf([old, a()]), fermaAMano), false, 'E3 aperto sulla linea: niente pulsante finché non si tocca «Fatto»');
  assert.equal(vis(a(), stateOf([oldDone, a()]), fermaAMano), true, 'E3 chiuso con «Fatto»');
  assert.equal(vis(a(), stateOf([old, a()]), liveAt(now, halt({ stopId: 'sess-x:u1', sessionId: 'sess-x', state: 'ripresa', at: iso(T('09:00:00')) }))), true, 'stop di prima ripreso dal ponte');
  assert.equal(vis(a(), stateOf([old, a()]), liveAt(now, null)), false, 'stop di prima mai visto dal ponte: aperto');
  assert.equal(vis(a(), stateOf([old, a()]), liveAt(T('09:00:00', '22'), null), { serverNow: T('09:00:00', '22') }), true, 'stop di prima oltre i 7 giorni: non conta');
});

test('S1 ambra fino a notAfter, poi E1 rosso; annullato senza risposta del ponte: niente', () => {
  const st = withStop();
  const s1 = alertOf({ state: st }, STOP + 30_000, null)!;
  assert.equal(kindTone(s1), 'S1:amber'); assert.equal(s1.text, LAST_LABEL_TEXTS.S1);
  assert.equal(s1.canCancel, true, 'Annulla in S1 con la lavorazione attiva'); assert.equal(s1.done, null);
  assert.equal(kindTone(alertOf({ state: st }, STOP + 119_000, undefined)), 'S1:amber', 'ponte 1.4.6 (halt assente): stesso S1');
  const e1 = alertOf({ state: st }, STOP + 120_000, null)!;
  assert.equal(kindTone(e1), 'E1:red'); assert.equal(e1.text, LAST_LABEL_TEXTS.E1); assert.equal(e1.canCancel, true);
  assert.equal(kindTone(alertOf({ state: st }, STOP + 60_000, halt({ state: 'in-corso', at: iso(STOP + 5_000) }))), 'S1:amber', 'in-corso: S1');
  assert.equal(kindTone(alertOf({ state: st }, STOP + 300_000, halt({ state: 'in-corso', at: iso(STOP + 5_000) }))), 'S1:amber', 'in-corso con il dato fresco: sempre S1');
  assert.equal(kindTone(alertOf({ state: st, noRead: true }, STOP + 300_000, halt({ state: 'in-corso', at: iso(STOP + 5_000) }))), 'E1:red', 'in-corso con il dato non aggiornato: dall’ora, E1');
  const cancelled = withStop({ cancelledAt: iso(STOP + 20_000), cancelledBy: 'Operatore PROVA' });
  assert.equal(alertOf({ state: cancelled }, STOP + 30_000, null), null, 'annullato prima della lettura del ponte');
  assert.equal(alertOf({ state: cancelled }, STOP + 300_000, null), null, 'annullato: niente E1 dopo notAfter');
  assert.equal(alertOf({ state: stateOf([]) }, STOP, null), null, 'nessuno stop');
  assert.equal(lastLabelAlert({ state: st, live: liveAt(STOP, null), serverNow: null }), null, 'nessuna ora del server: niente');
});

test('E1 dal ponte (incerta, non-eseguita) su avvio, A e B: solo E1, mai S3; su B finché l’etichetta di B non è inviata', () => {
  const incerta = halt({ state: 'incerta', at: iso(STOP + 10_000), pausedSince: iso(STOP + 10_000) });
  const onA = alertOf({ state: withStop() }, STOP + 20_000, incerta)!;
  assert.equal(kindTone(onA), 'E1:red', 'incerta sulla lavorazione di A'); assert.equal(onA.canCancel, true);
  const onStart = alertOf({ state: withStop({}, closedA) }, STOP + 20_000, incerta)!;
  assert.equal(kindTone(onStart), 'E1:red', 'incerta sulla schermata di avvio: E1, non S3 (nota N4)'); assert.equal(onStart.canCancel, false, 'A chiusa: niente Annulla');
  const nonEseguita = halt({ state: 'non-eseguita', at: iso(STOP + 130_000) });
  assert.equal(kindTone(alertOf({ state: withStop({}, closedA) }, STOP + 140_000, nonEseguita)), 'E1:red', 'non-eseguita sulla schermata di avvio');
  const withB = withStop({}, closedA, [B()]);
  assert.equal(kindTone(alertOf({ state: withB }, STOP + 140_000, nonEseguita)), 'E1:red', 'non-eseguita su B, etichetta di B non ancora inviata');
  assert.equal(kindTone(alertOf({ state: withB }, STOP + 140_000, nonEseguita, {}, sentJob('sess-b', 'rifiutata'))), 'E1:red', 'etichetta di B rifiutata: E1 resta');
  assert.equal(alertOf({ state: withB }, STOP + 140_000, nonEseguita, {}, sentJob('sess-b')), null, 'etichetta di B inviata: niente, arriva lo stato nuovo del ponte');
  assert.equal(kindTone(alertOf({ state: withB }, STOP + 140_000, null)), 'E1:red', 'scaduto senza risposta del ponte, B aperta: E1');
  assert.equal(alertOf({ state: withB }, STOP + 140_000, null, {}, sentJob('sess-b')), null, 'scaduto, etichetta di B inviata: niente');
  assert.equal(kindTone(alertOf({ state: withB, noRead: true }, STOP + 140_000, nonEseguita)), 'E1:red', 'E1 resta con il dato non aggiornato');
});

test('dall’ora, senza printer.halt per lo stop: niente E1 quando la lavorazione dopo quella dello stop è già chiusa', () => {
  const st = withStop({}, closedA, [B({ status: 'closed', closedAt: iso(T('17:30:00')) })]);
  for (const h of [null, undefined, halt({ stopId: 'sess-x:u9', sessionId: 'sess-x', state: 'ripresa', at: iso(T('16:00:00')) })])
    assert.equal(alertOf({ state: st }, T('18:00:00'), h), null, `halt ${h === undefined ? 'assente (ponte 1.4.6)' : h === null ? 'null' : 'di un altro stop'}`);
  const withC = withStop({}, closedA, [B({ status: 'closed', closedAt: iso(T('17:30:00')) }), session('sess-c', 'PROVA-C', T('17:40:00'))]);
  assert.equal(alertOf({ state: withC }, T('18:00:00'), null), null, 'su C, dopo B chiusa');
  assert.equal(kindTone(alertOf({ state: withStop({}, closedA) }, T('18:00:00'), null)), 'E1:red', 'nessuna lavorazione dopo: E1 resta');
});

test('dopo Annulla, prima della risposta del ponte: niente E1 né S2 da un printer.halt di prima', () => {
  const st = withStop({ cancelledAt: iso(STOP + 30_000), cancelledBy: 'Operatore PROVA' });
  const before = [halt({ state: 'non-eseguita', at: iso(STOP + 10_000) }), halt({ state: 'incerta', at: iso(STOP + 10_000), pausedSince: iso(STOP + 10_000) }), halt({ state: 'in-pausa', at: iso(STOP + 10_000), pausedSince: iso(STOP + 10_000) }), halt({ state: 'in-corso', at: iso(STOP + 5_000) })];
  for (const h of before) assert.equal(alertOf({ state: st }, STOP + 40_000, h), null, String(h.state));
  // Con il dato non aggiornato: niente E1 né S2, ma l'ultima pausa nota resta («Ultimo stato noto»).
  for (const h of before) assert.equal(kindTone(alertOf({ state: st, noRead: true }, STOP + 40_000, h)), h.state === 'in-pausa' ? 'ultimo-noto:amber' : null, `${h.state} con il dato non aggiornato`);
  // Senza Annulla gli stessi stati danno E1 o S2.
  assert.equal(kindTone(alertOf({ state: withStop() }, STOP + 40_000, before[0])), 'E1:red');
  assert.equal(kindTone(alertOf({ state: withStop() }, STOP + 40_000, before[2])), 'S2:blue');
});

test('Annulla letto dal ponte con A già chiusa: ripresa normale, quindi E1, S3 e S4 come senza Annulla', () => {
  const st = withStop({ cancelledAt: iso(STOP + 20_000), cancelledBy: 'Operatore PROVA' }, closedA, [B()]);
  const paused = halt({ state: 'in-pausa', at: iso(STOP + 10_000), pausedSince: iso(STOP + 10_000) });
  assert.equal(kindTone(alertOf({ state: st }, STOP + 140_000, paused)), 'S3:amber', 'in-pausa su B: S3');
  assert.equal(kindTone(alertOf({ state: st }, STOP + 140_000, halt({ state: 'incerta', at: iso(STOP + 10_000), pausedSince: iso(STOP + 10_000) }))), 'E1:red', 'incerta su B: E1');
  const resumedAt = STOP + 150_000;
  assert.equal(kindTone(alertOf({ state: st }, resumedAt + 10_000, halt({ state: 'ripresa', at: iso(resumedAt) }))), 'S4:green', 'ripresa: S4');
  assert.equal(kindTone(alertOf({ state: st, noRead: true }, STOP + 140_000, paused)), 'ultimo-noto:amber', 'dato non aggiornato: «Ultimo stato noto»');
});

test('in-pausa: S2 azzurro sulla lavorazione di A, S3 dopo CHIUDI (ambra lo stesso giorno, rosso dal giorno dopo)', () => {
  const paused = halt({ state: 'in-pausa', at: iso(STOP + 12_000), pausedSince: iso(STOP + 12_000) });
  const s2 = alertOf({ state: withStop() }, STOP + 20_000, paused)!;
  assert.equal(kindTone(s2), 'S2:blue'); assert.equal(s2.text, LAST_LABEL_TEXTS.S2('17:00')); assert.equal(s2.canCancel, true);
  const s3 = alertOf({ state: withStop({}, closedA) }, STOP + 60_000, paused)!;
  assert.equal(kindTone(s3), 'S3:amber'); assert.equal(s3.text, LAST_LABEL_TEXTS.S3('PROVA-A', '14/12', '17:00')); assert.equal(s3.canCancel, false);
  assert.equal(kindTone(alertOf({ state: withStop({}, closedA, [B()]) }, STOP + 120_000, paused)), 'S3:amber', 'S3 anche su B finché il ponte non riprende');
  const morning = alertOf({ state: withStop({}, closedA) }, T('07:00:00', '15'), paused)!;
  assert.equal(kindTone(morning), 'S3:red', 'il mattino dopo: rosso'); assert.equal(morning.text, LAST_LABEL_TEXTS.S3('PROVA-A', '14/12', '17:00'), 'con data e ora del giorno prima');
  // S3 dipende solo da printer.halt: anche senza lo stop nel gestionale o oltre i 7 giorni, e senza codice.
  assert.equal(alertOf({ state: stateOf([]) }, STOP + 60_000, paused)!.text, 'Zebra in pausa da "Ultima etichetta" del 14/12 alle 17:00. Riparte da sola con l\'etichetta del prossimo prodotto con la stampa automatica.');
  assert.equal(kindTone(alertOf({ state: withStop({}, closedA) }, T('17:00:00', '22'), paused)), 'S3:red', 'oltre i 7 giorni: lo stop non conta, S3 sì');
  // Stop annullato e ponte ancora in pausa: niente S2 («Ora puoi premere CHIUDI») né S3 finché il ponte non risponde.
  assert.equal(alertOf({ state: withStop({ cancelledAt: iso(STOP + 15_000) }) }, STOP + 20_000, paused), null);
});

test('S4 verde per 3 minuti, con il codice di B, mai «ripartita»', () => {
  const resumed = halt({ state: 'ripresa', at: iso(T('17:05:00')) });
  const st = withStop({}, closedA, [B()]);
  const s4 = alertOf({ state: st }, T('17:06:00'), resumed, {}, sentJob('sess-b'))!;
  assert.equal(kindTone(s4), 'S4:green'); assert.equal(s4.text, LAST_LABEL_TEXTS.S4('17:05', 'PROVA-B')); assert.equal(s4.canCancel, false); assert.equal(s4.done, null);
  assert.equal(alertOf({ state: st }, T('17:05:00') + LAST_LABEL_SHORT_MS - 1, resumed)!.kind, 'S4', 'codice da labelStop.next anche senza lastJob');
  assert.equal(alertOf({ state: st }, T('17:05:00') + LAST_LABEL_SHORT_MS, resumed), null, 'dopo 3 minuti: niente');
  assert.equal(alertOf({ state: st, noRead: true }, T('17:06:00'), resumed), null, 'dato non aggiornato: niente S4');
});

test('dopo Annulla: con il comando di ripresa (verde) o senza (testo prudente), per 3 minuti', () => {
  const st = withStop({ cancelledAt: iso(STOP + 30_000), cancelledBy: 'Operatore PROVA' });
  const at = STOP + 40_000;
  const resumed = alertOf({ state: st }, at + 10_000, halt({ state: 'annullata', cause: 'ripresa-inviata', at: iso(at) }))!;
  assert.equal(kindTone(resumed), 'annullata:green'); assert.equal(resumed.text, LAST_LABEL_TEXTS.cancelResumed('17:00'));
  for (const cause of ['senza-comando', null, 'altro'] as const) {
    const plain = alertOf({ state: st }, at + 10_000, halt({ state: 'annullata', cause: cause as LabelHalt['cause'], at: iso(at) }))!;
    assert.equal(plain.text, LAST_LABEL_TEXTS.cancelNoCommand, `cause ${cause}: testo senza comando`); assert.equal(plain.canCancel, false);
  }
  assert.equal(alertOf({ state: st }, at + LAST_LABEL_SHORT_MS, halt({ state: 'annullata', cause: 'ripresa-inviata', at: iso(at) })), null, 'dopo 3 minuti: niente');
});

test('E2 rosso con i due testi e «Fatto»; ripiego della cause; resta dopo CHIUDI, su B e con il dato non aggiornato', () => {
  const st = withStop({}, closedA, [B()]);
  const notSent = alertOf({ state: st }, T('17:10:00'), halt({ state: 'ripresa-mancata', cause: 'etichetta-non-partita', at: iso(T('17:04:00')) }), {}, sentJob('sess-b', 'esito-incerto'))!;
  assert.equal(kindTone(notSent), 'E2:red'); assert.equal(notSent.text, LAST_LABEL_TEXTS.E2labelNotSent('PROVA-B'));
  assert.deepEqual(notSent.done, { sessionId: 'sess-a', stopId: 'sess-a:u1' }); assert.equal(notSent.canCancel, false);
  // Con l'avviso ancora aperto parte C (dopo B): il testo resta su B, la lavorazione dopo quella dello stop.
  const withC = withStop({}, closedA, [B({ status: 'closed', closedAt: iso(T('17:20:00')) }), session('sess-c', 'PROVA-C', T('17:30:00'))]);
  const onC = alertOf({ state: withC }, T('17:35:00'), halt({ state: 'ripresa-mancata', cause: 'etichetta-non-partita', at: iso(T('17:04:00')) }), {}, sentJob('sess-c'))!;
  assert.equal(onC.text, LAST_LABEL_TEXTS.E2labelNotSent('PROVA-B'), 'E2 su C: ancora B');
  const e3OnC = alertOf({ state: withC }, T('17:35:00'), halt({ state: 'ferma-a-mano', cause: 'etichetta-partita', at: iso(T('17:04:00')) }), {}, sentJob('sess-c'))!;
  assert.equal(e3OnC.text, LAST_LABEL_TEXTS.E3labelSent('PROVA-B'), 'E3 su C: ancora B');
  // Annulla con il nuovo IDENT. non partito: l'etichetta è di A, nessuna lavorazione dopo.
  assert.equal(alertOf({ state: withStop({ cancelledAt: iso(STOP + 30_000) }) }, T('17:10:00'), halt({ state: 'ripresa-mancata', cause: 'etichetta-non-partita', at: iso(T('17:04:00')) }))!.text, LAST_LABEL_TEXTS.E2labelNotSent('PROVA-A'));
  for (const cause of ['ripresa-non-riuscita', null, 'sconosciuta'] as const) {
    const e2 = alertOf({ state: st }, T('17:10:00'), halt({ state: 'ripresa-mancata', cause: cause as LabelHalt['cause'], at: iso(T('17:04:00')) }))!;
    assert.equal(e2.text, LAST_LABEL_TEXTS.E2resumeFailed('17:04'), `cause ${cause}`); assert.equal(kindTone(e2), 'E2:red');
  }
  const e2 = halt({ state: 'ripresa-mancata', cause: 'ripresa-non-riuscita', at: iso(T('17:04:00')) });
  assert.equal(kindTone(alertOf({ state: st, noRead: true }, T('17:10:00'), e2)), 'E2:red', 'dato non aggiornato: E2 resta (nota N2)');
  assert.equal(kindTone(alertOf({ state: st }, T('17:10:00'), e2, { lastSeenAt: iso(T('17:05:00')) })), 'E2:red', 'ponte muto: E2 resta');
  assert.equal(kindTone(alertOf({ state: withStop({}, closedA, [B({ status: 'closed' }), session('sess-c', 'PROVA-C', T('09:00:00', '15'))]) }, T('10:00:00', '15'), e2)), 'E2:red', 'il giorno dopo, su C');
  assert.equal(alertOf({ state: withStop({ doneAt: iso(T('17:12:00')), doneBy: 'Operatore PROVA' }, closedA, [B()]) }, T('17:13:00'), e2), null, '«Fatto»: l’avviso sparisce');
});

test('E3 con i due testi e «Fatto»: ambra lo stesso giorno, rosso dal giorno dopo con data e ora (ora italiana)', () => {
  const st = withStop({}, closedA, [B({ source: 'manual', label: undefined })]);
  const noSend = alertOf({ state: st }, T('17:10:00'), halt({ state: 'ferma-a-mano', cause: 'senza-invio', at: iso(T('17:03:00')) }))!;
  assert.equal(kindTone(noSend), 'E3:amber'); assert.equal(noSend.text, LAST_LABEL_TEXTS.E3noSend); assert.deepEqual(noSend.done, { sessionId: 'sess-a', stopId: 'sess-a:u1' });
  const sentB = withStop({}, closedA, [B()]);
  for (const cause of ['etichetta-partita', null, 'sconosciuta'] as const) {
    const e3 = alertOf({ state: sentB }, T('17:10:00'), halt({ state: 'ferma-a-mano', cause: cause as LabelHalt['cause'], at: iso(T('17:03:00')) }), {}, sentJob('sess-b'))!;
    assert.equal(e3.text, LAST_LABEL_TEXTS.E3labelSent('PROVA-B'), `cause ${cause}: secondo testo`); assert.equal(kindTone(e3), 'E3:amber');
  }
  const next = alertOf({ state: st }, T('07:00:00', '15'), halt({ state: 'ferma-a-mano', cause: 'senza-invio', at: iso(T('17:03:00')) }))!;
  assert.equal(kindTone(next), 'E3:red'); assert.equal(next.text, LAST_LABEL_TEXTS.E3noSend + ' Avviso aperto dal 14/12 alle 17:03.');
  // Cambio di giorno in ora italiana, non UTC: 23:30 del 14/12 a Roma (22:30Z) e 00:30 del 15/12 a Roma (23:30Z, stesso giorno UTC).
  const late = halt({ state: 'ferma-a-mano', cause: 'senza-invio', at: '2026-12-14T22:30:00.000Z' });
  assert.equal(kindTone(alertOf({ state: st }, Date.parse('2026-12-14T23:30:00.000Z'), late)), 'E3:red', 'dopo la mezzanotte di Roma: rosso anche se in UTC è lo stesso giorno');
  const early = halt({ state: 'ferma-a-mano', cause: 'senza-invio', at: '2026-12-14T23:10:00.000Z' }); // 00:10 del 15/12 a Roma
  assert.equal(kindTone(alertOf({ state: st }, Date.parse('2026-12-15T09:00:00.000Z'), early)), 'E3:amber', 'stesso giorno a Roma, giorno diverso in UTC: ambra');
  assert.equal(kindTone(alertOf({ state: st, noRead: true }, T('17:10:00'), halt({ state: 'ferma-a-mano', cause: 'senza-invio', at: iso(T('17:03:00')) }))), 'E3:amber', 'dato non aggiornato: E3 resta');
  assert.equal(alertOf({ state: withStop({ doneAt: iso(T('17:20:00')) }, closedA, [B({ source: 'manual', label: undefined })]) }, T('17:21:00'), halt({ state: 'ferma-a-mano', cause: 'senza-invio', at: iso(T('17:03:00')) })), null, '«Fatto»');
});

test('superata: nessun avviso (solo storico)', () => {
  assert.equal(alertOf({ state: withStop({}, closedA, [B()]) }, T('17:05:00'), halt({ state: 'superata', at: iso(T('17:03:00')) }), {}, sentJob('sess-b')), null);
});

test('dato non aggiornato: niente S2, S3, S4; riga «Ultimo stato noto» se l’ultima pausa nota ha pausedSince, rossa dal giorno dopo', () => {
  const paused = halt({ state: 'in-pausa', at: iso(STOP + 12_000), pausedSince: iso(STOP + 12_000) });
  const known = alertOf({ state: withStop(), noRead: true }, STOP + 60_000, paused)!;
  assert.equal(kindTone(known), 'ultimo-noto:amber', 'su A: niente S2'); assert.equal(known.text, LAST_LABEL_TEXTS.lastKnown('17:00', '14/12')); assert.equal(known.canCancel, false);
  assert.equal(kindTone(alertOf({ state: withStop({}, closedA) }, STOP + 120_000, paused, { lastSeenAt: iso(STOP + 50_000) })), 'ultimo-noto:amber', 'ponte muto da 70 s: niente S3');
  assert.equal(kindTone(alertOf({ state: withStop({}, closedA), noRead: true }, T('07:00:00', '15'), paused)), 'ultimo-noto:red', 'il mattino dopo: rossa');
  assert.equal(kindTone(alertOf({ state: withStop(), noRead: true }, STOP + 60_000, null)), 'S1:amber', 'S1 resta (dal gestionale)');
  assert.equal(kindTone(alertOf({ state: withStop(), noRead: true }, STOP + 200_000, null)), 'E1:red', 'E1 dall’ora resta');
  assert.equal(alertOf({ state: withStop({}, closedA), noRead: true }, STOP + 60_000, halt({ state: 'ripresa', at: iso(STOP + 50_000) })), null, 'niente S4');
});

test('frasi del tasto PAUSE: sempre con la condizione sulla spia; S4 e testi dopo Annulla senza «ripartita»', () => {
  const COND = /se è gialla|se NON è gialla|solo se la spia PAUSE è gialla/;
  const sentences = (t: string) => t.split(/(?<=[.…?])\s+/);
  const checked = [LAST_LABEL_TEXTS.E1, LAST_LABEL_TEXTS.E2labelNotSent('PROVA-B'), LAST_LABEL_TEXTS.E2resumeFailed('17:05'), LAST_LABEL_TEXTS.E3noSend, LAST_LABEL_TEXTS.E3labelSent('PROVA-B'), LAST_LABEL_TEXTS.E3noSend + LAST_LABEL_TEXTS.since('14/12', '17:03'), LAST_LABEL_TEXTS.cancelNoCommand];
  for (const t of checked) assert.match(t, COND, `condizione sulla spia in «${t}»`);
  const all = [...checked, LAST_LABEL_TEXTS.S1, LAST_LABEL_TEXTS.S2('17:00'), LAST_LABEL_TEXTS.S3('PROVA-A', '14/12', '17:00'), LAST_LABEL_TEXTS.S4('17:05', 'PROVA-B'), LAST_LABEL_TEXTS.cancelResumed('17:05'), LAST_LABEL_TEXTS.lastKnown('17:00', '14/12'), LAST_LABEL_CONFIRM_TEXT, LAST_LABEL_RULE_TEXT];
  for (const t of all) for (const s of sentences(t)) if (/premi PAUSE/i.test(s)) assert.match(s, COND, `«premi PAUSE» con la condizione nella stessa frase: «${s}»`);
  for (const t of [LAST_LABEL_TEXTS.S4('17:05', 'PROVA-B'), LAST_LABEL_TEXTS.S4('17:05', null), LAST_LABEL_TEXTS.cancelResumed('17:05'), LAST_LABEL_TEXTS.cancelNoCommand]) assert.doesNotMatch(t, /ripartit/i, `niente «ripartita» in «${t}»`);
});

test('lettura ogni 3 s solo per gli avvisi che cambiano presto', () => {
  const kinds = ['S1', 'E1', 'S4', 'annullata', 'S2', 'S3', 'E2', 'E3', 'ultimo-noto'] as const;
  assert.deepEqual(kinds.filter(kind => lastLabelFast({ kind, tone: 'amber', text: '', canCancel: false, done: null, sessionId: null, code: null, key: '' })), ['S1', 'E1', 'S4', 'annullata']);
  assert.equal(lastLabelFast(null), false);
});
