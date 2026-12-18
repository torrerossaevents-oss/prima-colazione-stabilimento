/**
 * Avvisi della pagina Linea (G1-3, lib/line-alerts.ts) e promemoria dopo una chiusura a mano (G6-3): ogni avviso nei
 * casi in cui compare e in quelli in cui no, con un orologio finto (l'ora del server è un numero passato dal test).
 * Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALERT_LIMITS, MANUAL_CLOSE_TEXT, alertStatus, lastCloseDetails, lineAlerts, manualCloseOf, sensorCells, serverNowAfterAbsence, serverNowOf, type AlertInput } from '../lib/line-alerts.ts';
import { bridgeStatus, HOOK_WAIT_TEXT, liveMessage, liveView, type Live } from '../lib/live.ts';

const T = (rome: string) => Date.parse(`2026-12-05T${rome}+01:00`); // ora di Roma del 05/12 (inverno: UTC+1)
const iso = (ms: number) => new Date(ms).toISOString();
const ALL = ['closePending', 'sensors', 'unattributed', 'total', 'anom', 'lastClose', 'clockSkew', 'bridgeStartedAt'];
const session = { id: 'sess-prova', startedAt: iso(T('09:30:00')) };
/** Dato dal vivo fresco (ultimo segnale 2 s prima di `now`), come lo dà il server dopo G1-2; l'ultimo cartone 1 minuto prima. */
const liveAt = (now: number, over: Partial<Live> = {}): Live => ({ lastSeenAt: iso(now - 2_000), at: iso(now - 2_000), plcReachable: true, sessionId: session.id, cartons: 120, queueLength: 0, bridgeVersion: '1.4.6', printer: null, hookedAt: iso(T('09:30:10')), cartonsChangedAt: iso(now - 60_000), ...over });
const run = (now: number, over: Partial<Live> = {}, input: Partial<AlertInput> = {}) => lineAlerts({ live: liveAt(now, over), serverNow: now, session, devicesEnabled: true, ...input });
const kinds = (v: ReturnType<typeof lineAlerts>) => v.alerts.map(a => `${a.kind}:${a.tone}`);

test('soglie in un solo punto: 30 s, 2 min, 10 min, 60 s, attesa della rilettura al massimo 10 s', () => {
  assert.deepEqual({ ...ALERT_LIMITS }, { hookRedMs: 30_000, hookOkMs: 120_000, stalledMs: 600_000, closeRedMs: 60_000, sensorMs: 120_000, unattributedRedMs: 600_000, unattributedMax: 1_000, rereadMaxMs: 10_000 });
});

test('riga di stato: con il ponte 1.4.6 aggancio e numero fermo, mai «non attivi» per tutti', () => {
  const now = T('09:40:00');
  const old = run(now);
  assert.deepEqual(old.armed, ['hook', 'stalled']);
  assert.equal(old.status, 'Avvisi accesi: aggancio e numero fermo. Gli altri avvisi arrivano con il ponte nuovo.');
  assert.equal(run(now, { capabilities: ALL }).status, 'Avvisi accesi: aggancio, numero fermo, CHIUDI in attesa, cartoni senza lavorazione e fotocellula coperta.');
  assert.equal(run(now, { capabilities: ['sensors'] }).status, 'Avvisi accesi: aggancio, numero fermo e fotocellula coperta. Gli altri avvisi arrivano con il ponte nuovo.');
  assert.doesNotMatch(alertStatus(['hook']), /non attiv/);
  // Senza dati dal ponte la riga c'è lo stesso: gli avvisi sono accesi, compaiono quando il ponte risponde.
  assert.equal(lineAlerts({ live: null, serverNow: now, session, devicesEnabled: true }).status, old.status);
});

test('modalità prova e dispositivi spenti: niente avvisi e niente riga di stato', () => {
  const now = T('10:30:00');
  for (const input of [{ trial: true }, { devicesEnabled: false }]) {
    const v = run(now, { sessionId: null, capabilities: ALL, closePending: { requestValue: 3, since: iso(now - 90_000), sessionId: session.id, sensors: { a: true, b: false } } }, input);
    assert.deepEqual([v.alerts, v.armed, v.status, v.fastPoll], [[], [], '', false]);
  }
});

test('ponte muto o dato vecchio: nessun avviso nuovo (resta «Ponte non risponde»)', () => {
  const now = T('10:30:00');
  const stale = { lastSeenAt: iso(now - 31_000), sessionId: null, capabilities: ALL, closePending: { requestValue: 3, since: iso(now - 90_000), sessionId: session.id, sensors: null }, unattributed: { count: 5, firstAt: iso(now - 60_000), lastAt: iso(now - 40_000) } };
  assert.deepEqual(run(now, stale).alerts, []);
  assert.deepEqual(lineAlerts({ live: null, serverNow: now, session, devicesEnabled: true }).alerts, []);
  assert.deepEqual(lineAlerts({ live: liveAt(now, { sessionId: null }), serverNow: null, session, devicesEnabled: true }).alerts, []);
  // A 30 s esatti il dato è ancora buono (come bridgeStatus).
  assert.deepEqual(kinds(run(now, { lastSeenAt: iso(now - 30_000), sessionId: null })), ['hook:red']);
});

test('(A) aggancio: stessa frase della riga del conteggio, ambra, rosso dopo 30 s, poi riga verde per 2 minuti', () => {
  const start = T('09:30:00');
  const fresh = { sessionId: null, hookedAt: null, cartonsChangedAt: iso(T('08:00:00')) }; // ponte libero dalla chiusura di prima
  const waiting = run(start + 10_000, fresh);
  assert.deepEqual(kinds(waiting), ['hook:amber']);
  assert.equal(waiting.alerts[0].text, HOOK_WAIT_TEXT);
  assert.equal(liveMessage({ state: 'waiting', cartons: null, ageS: 2, plcReachable: true }), HOOK_WAIT_TEXT, 'la stessa frase di oggi');
  assert.deepEqual(kinds(run(start + 29_999, fresh)), ['hook:amber']);
  const red = run(start + 30_000, fresh);
  assert.deepEqual(kinds(red), ['hook:red']);
  assert.notEqual(red.alerts[0].seenKey, waiting.alerts[0].seenKey, 'diventare rosso riapre l’avviso');
  assert.equal(red.alerts[0].whyKey, waiting.alerts[0].whyKey, 'stessa attesa: «Perché?» resta aperto da ambra a rosso');
  // Agganciato a un'altra lavorazione: non è agganciato a questa.
  assert.deepEqual(kinds(run(start + 40_000, { ...fresh, sessionId: 'sess-altra' })), ['hook:red']);
  // Il ponte conta in un'altra lavorazione (per esempio la sua lettura non riesce e tiene quella di prima): il numero di
  // quella sale e il server sposta cartonsChangedAt, ma l'attesa conta dall'avvio. Rosso 30 s dopo l'avvio.
  const elsewhere = (now: number) => ({ sessionId: 'sess-altra', hookedAt: iso(start - 600_000), cartonsChangedAt: iso(now - 4_000) });
  assert.deepEqual(kinds(run(start + 29_999, elsewhere(start + 29_999))), ['hook:amber']);
  assert.deepEqual(kinds(run(start + 30_000, elsewhere(start + 30_000))), ['hook:red']);
  assert.deepEqual(kinds(run(start + 600_000, elsewhere(start + 600_000))), ['hook:red'], 'resta rosso anche con il numero dell’altra che sale');
  // Riga verde per 2 minuti dall'aggancio (ora del server del primo heartbeat salvato con questa lavorazione).
  const hookedAt = start + 12_000;
  const ok = run(hookedAt + 60_000, { hookedAt: iso(hookedAt), cartonsChangedAt: iso(hookedAt) });
  assert.deepEqual(kinds(ok), ['hook:green']);
  assert.equal(ok.alerts[0].text, 'Ponte agganciato: i cartoni vengono contati.');
  assert.notEqual(ok.alerts[0].whyKey, waiting.alerts[0].whyKey, 'la riga verde è un altro episodio: «Perché?» parte chiuso');
  assert.deepEqual(kinds(run(hookedAt + 60_000, { hookedAt: iso(hookedAt), cartonsChangedAt: iso(hookedAt), plcReachable: false })), [], 'LOGO! non raggiungibile: niente riga verde');
  const rehook = start + 900_000;
  assert.notEqual(run(rehook + 1_000, { hookedAt: iso(rehook), cartonsChangedAt: iso(rehook) }).alerts[0].seenKey, ok.alerts[0].seenKey, 'un aggancio nuovo riapre la riga verde');
  assert.deepEqual(kinds(run(hookedAt + 120_000, { hookedAt: iso(hookedAt), cartonsChangedAt: iso(hookedAt) })), []);
  assert.deepEqual(kinds(run(hookedAt + 60_000, { hookedAt: undefined, cartonsChangedAt: undefined })), [], 'aggancio non noto: niente riga verde');
  // Il ponte lascia la lavorazione dopo averla seguita (chiusura dal pulsante non ancora registrata): il server sposta
  // cartonsChangedAt all'ora del cambio, l'avviso riparte ambra e non è subito rosso.
  const lost = T('11:00:00');
  const left = { sessionId: null, hookedAt: null, cartonsChangedAt: iso(lost) };
  const leftAmber = run(lost + 3_000, left);
  assert.deepEqual(kinds(leftAmber), ['hook:amber']);
  assert.deepEqual(kinds(run(lost + 30_000, left)), ['hook:red']);
  // Un'altra attesa nella stessa lavorazione è un avviso nuovo: «Ho visto» dell'attesa all'avvio non vale più.
  assert.notEqual(leftAmber.alerts[0].seenKey, waiting.alerts[0].seenKey);
  assert.notEqual(leftAmber.alerts[0].whyKey, waiting.alerts[0].whyKey);
  assert.equal(run(start + 20_000, fresh).alerts[0].seenKey, waiting.alerts[0].seenKey, 'stessa attesa, stesso colore: stessa chiave');
  // Mentre la pagina rilegge le lavorazioni dopo un cambio del ponte, l'avviso aspetta: niente lampo dopo una chiusura
  // dal pulsante. La riga verde invece resta.
  assert.deepEqual(kinds(run(lost + 3_000, left, { rereading: true })), []);
  assert.deepEqual(kinds(run(start + 40_000, { ...fresh, sessionId: 'sess-altra' }, { rereading: true })), []);
  assert.deepEqual(kinds(run(hookedAt + 60_000, { hookedAt: iso(hookedAt), cartonsChangedAt: iso(hookedAt) }, { rereading: true })), ['hook:green']);
  // Un cambio più vecchio dell'avvio (la chiusura di prima) non conta: si aspetta dall'avvio.
  assert.deepEqual(kinds(run(start + 31_000, { sessionId: null, hookedAt: null, cartonsChangedAt: iso(T('08:00:00')) })), ['hook:red']);
  // Nessuna lavorazione da fotocellule aperta: nessun avviso d'aggancio.
  assert.deepEqual(kinds(run(lost, { sessionId: null }, { session: null })), []);
});

test('numero fermo (N2): 10 minuti dal più tardi fra aggancio e ultimo cambio, anche se il numero non è mai cambiato; con un cartone sparisce', () => {
  const hooked = T('09:30:10');
  const never = { hookedAt: iso(hooked), cartonsChangedAt: iso(hooked) }; // agganciato alle 09:30:10, numero mai cambiato
  assert.deepEqual(kinds(run(hooked + 599_999, never)), []);
  const stalled = run(hooked + 600_000, never);
  assert.deepEqual(kinds(stalled), ['stalled:amber']);
  assert.equal(stalled.alerts[0].text, 'Il numero non sale da 10 min. Se la linea gira, o hai premuto CHIUDI e non si chiude, guarda le fotocellule.');
  assert.equal(stalled.alerts[0].why, 'Il numero dei cartoni è fermo. In una pausa è normale. Se la linea gira, i cartoni non vengono contati: di solito è una fotocellula coperta o spostata. Dopo il CHIUDI la lavorazione si chiude solo quando le due fotocellule sono libere.');
  assert.equal(stalled.fastPoll, true);
  const later = run(hooked + 750_000, never);
  assert.match(later.alerts[0].text, /da 12 min/);
  assert.equal(later.alerts[0].seenKey, stalled.alerts[0].seenKey, 'i minuti che passano non riaprono «Ho visto»');
  assert.equal(later.alerts[0].whyKey, stalled.alerts[0].whyKey, 'né chiudono «Perché?»');
  // Un cartone in più: il server sposta cartonsChangedAt, l'avviso sparisce; se si ferma di nuovo è un avviso nuovo.
  const carton = hooked + 760_000;
  assert.deepEqual(kinds(run(hooked + 765_000, { cartons: 121, cartonsChangedAt: iso(carton) })), []);
  const again = run(carton + 600_000, { cartons: 121, cartonsChangedAt: iso(carton) });
  assert.deepEqual(kinds(again), ['stalled:amber']);
  assert.notEqual(again.alerts[0].seenKey, stalled.alerts[0].seenKey);
  // Conta dal più tardi dei due (regola del contratto). Il server di oggi non dà mai hookedAt più tardi di cartonsChangedAt,
  // perché i due ripartono insieme quando cambia la lavorazione: la prova tiene comunque la regola.
  assert.deepEqual(kinds(run(T('10:05:00'), { hookedAt: iso(T('09:58:00')), cartonsChangedAt: iso(T('09:40:00')) })), []);
  assert.deepEqual(kinds(run(T('10:08:00'), { hookedAt: iso(T('09:58:00')), cartonsChangedAt: iso(T('09:40:00')) })), ['stalled:amber']);
  // Senza i due campi (server di prima): non si sa, nessun avviso.
  assert.deepEqual(kinds(run(T('11:00:00'), { hookedAt: undefined, cartonsChangedAt: undefined })), []);
  // LOGO! non raggiungibile o ponte non agganciato: niente numero fermo.
  assert.deepEqual(kinds(run(hooked + 900_000, { ...never, plcReachable: false })), []);
  assert.deepEqual(kinds(run(hooked + 900_000, { ...never, lastSeenAt: iso(hooked + 860_000) })), [], 'dato vecchio');
});

test('numero fermo con il ponte 1.4.6 dopo un CHIUDI che non si chiude: una frase sola per tutti i casi, anche con closePending senza capability', () => {
  // Il ponte 1.4.6 non dichiara capabilities: CHIUDI in attesa resta spento anche se il campo arriva, e il numero fermo è
  // l'unico avviso (il 05/12 è durato 61 minuti). La frase vale a linea che gira e a linea ferma dopo il CHIUDI.
  const hooked = T('09:30:10');
  const v = run(hooked + 600_000, { hookedAt: iso(hooked), cartonsChangedAt: iso(hooked), closePending: { requestValue: 7, since: iso(hooked + 300_000), sessionId: session.id, sensors: { a: true, b: false } } });
  assert.deepEqual(kinds(v), ['stalled:amber']);
  assert.match(v.alerts[0].text, /^Il numero non sale da 10 min\. /);
  assert.match(v.alerts[0].text, /hai premuto CHIUDI e non si chiude/);
  assert.match(v.alerts[0].why, /In una pausa è normale\./);
  assert.match(v.alerts[0].why, /Dopo il CHIUDI la lavorazione si chiude solo quando le due fotocellule sono libere\./);
});

test('stima del 05/12: con l’ultimo cartone contato fra le 09:55 e le 10:05, N2 compare fra le 10:05 e le 10:15, prima del CHIUDI delle 10:19', () => {
  for (const last of ['09:55:00', '09:58:30', '10:05:00']) {
    const changed = T(last);
    const live = { hookedAt: iso(T('09:30:10')), cartonsChangedAt: iso(changed) };
    let first: number | null = null;
    for (let now = changed; now <= T('10:19:00') && first === null; now += 5_000) if (run(now, live).alerts.some(a => a.kind === 'stalled')) first = now;
    assert.ok(first !== null && first >= T('10:05:00') && first <= T('10:15:00') && first < T('10:19:00'), `ultimo cartone alle ${last}: prima comparsa ${first && iso(first)}`);
  }
});

test('(B) CHIUDI in attesa: spento senza capability; ambra subito, rosso dopo 60 s; testo per un’altra lavorazione; nasconde N2', () => {
  const since = T('10:19:00');
  const pending = { requestValue: 7, since: iso(since), sessionId: session.id, sensors: { a: true, b: false } };
  assert.deepEqual(kinds(run(since + 90_000, { closePending: pending })), [], 'capability assente: avviso spento');
  const amber = run(since + 10_000, { capabilities: ['closePending'], closePending: pending });
  assert.deepEqual(kinds(amber), ['closePending:amber']);
  assert.equal(amber.alerts[0].text, 'CHIUDI premuto alle 10:19, la lavorazione non si è ancora chiusa. Guarda la fotocellula A: deve essere libera.');
  const redClose = run(since + 60_000, { capabilities: ['closePending'], closePending: pending });
  assert.deepEqual(kinds(redClose), ['closePending:red']);
  assert.equal(redClose.alerts[0].whyKey, amber.alerts[0].whyKey, 'stesso CHIUDI: «Perché?» resta aperto da ambra a rosso');
  const other = run(since + 10_000, { capabilities: ['closePending'], closePending: { ...pending, sessionId: 'sess-prima', sensors: null } });
  assert.equal(other.alerts[0].text, 'CHIUDI premuto alle 10:19 per un’altra lavorazione, non per quella aperta qui. Guarda le fotocellule: devono essere libere.');
  // Qui nessuna lavorazione da fotocellule aperta (nessuna, o una manuale): né «un’altra» né «quella aperta qui».
  for (const sessionId of [session.id, null]) assert.equal(run(since + 10_000, { capabilities: ['closePending'], closePending: { ...pending, sessionId } }, { session: null }).alerts[0].text, 'CHIUDI premuto alle 10:19, ma qui non c’è una lavorazione aperta con le fotocellule.');
  assert.equal(run(since + 10_000, { capabilities: ['closePending'], closePending: { ...pending, sessionId: null, sensors: { a: true, b: true } } }).alerts[0].text, 'CHIUDI premuto alle 10:19, la lavorazione non si è ancora chiusa. Guarda le fotocellule A e B: devono essere libere.');
  // closePending: null = nessun CHIUDI in attesa.
  assert.deepEqual(kinds(run(since + 10_000, { capabilities: ['closePending'], closePending: null })), []);
  // LOGO! non raggiungibile: niente.
  assert.deepEqual(kinds(run(since + 90_000, { capabilities: ['closePending'], closePending: pending, plcReachable: false })), []);
  // Nasconde il numero fermo (un solo avviso per causa).
  assert.deepEqual(kinds(run(since + 90_000, { capabilities: ['closePending'], closePending: pending, cartonsChangedAt: iso(T('09:50:00')) })), ['closePending:red']);
  // Il «primo CHIUDI» resta lo stesso valore: «Ho visto» vale finché non diventa rosso o arriva un altro CHIUDI.
  const k1 = run(since + 10_000, { capabilities: ['closePending'], closePending: pending }).alerts[0].seenKey;
  assert.equal(run(since + 20_000, { capabilities: ['closePending'], closePending: pending }).alerts[0].seenKey, k1);
});

test('(C) cartoni senza lavorazione: rosso solo se l’ultimo ha meno di 10 minuti, poi ambra «da correggere»; il giorno dopo non compare', () => {
  const loose = { count: 32, firstAt: iso(T('11:23:00')), lastAt: iso(T('11:40:00')) };
  assert.deepEqual(kinds(run(T('11:45:00'), { unattributed: loose })), [], 'capability assente');
  const red = run(T('11:45:00'), { sessionId: null, capabilities: ['unattributed'], unattributed: loose }, { session: null });
  assert.deepEqual(kinds(red), ['unattributed:red']);
  assert.equal(red.alerts[0].text, '32 cartoni passati senza lavorazione dalle 11:23: non sono contati in nessuna lavorazione. Avvisa l’amministrazione.');
  assert.equal(red.fastPoll, true, 'a riposo si legge ogni 3 s mentre c’è un avviso');
  const amber = run(T('11:50:00'), { sessionId: null, capabilities: ['unattributed'], unattributed: loose }, { session: null });
  assert.deepEqual(kinds(amber), ['unattributed:amber']);
  assert.equal(amber.alerts[0].text, '32 cartoni passati senza lavorazione dalle 11:23: da correggere. Avvisa l’amministrazione.');
  assert.equal(amber.alerts[0].seenKey, red.alerts[0].seenKey, 'stesso valore: «Ho visto» resta');
  assert.equal(amber.fastPoll, false, 'l’ambra «da correggere» cambia solo con un cartone nuovo: lettura ogni 10 s');
  const more = run(T('11:51:00'), { sessionId: null, capabilities: ['unattributed'], unattributed: { ...loose, count: 33, lastAt: iso(T('11:51:00')) } }, { session: null });
  assert.deepEqual(kinds(more), ['unattributed:red']);
  assert.notEqual(more.alerts[0].seenKey, red.alerts[0].seenKey, 'un cartone in più riapre l’avviso');
  assert.equal(more.alerts[0].whyKey, amber.alerts[0].whyKey, 'ma non chiude «Perché?»: stesso episodio, da ambra a rosso');
  const from21 = (count: number, at: string) => run(T(at), { sessionId: null, capabilities: ['unattributed'], unattributed: { ...loose, count, lastAt: iso(T(at)) } }, { session: null }).alerts[0].whyKey;
  assert.equal(from21(21, '11:41:00'), from21(23, '11:42:00'), 'da 21 a 23 cartoni: stesso episodio');
  assert.deepEqual(kinds(run(Date.parse('2026-12-06T07:00:00+01:00'), { sessionId: null, capabilities: ['unattributed'], unattributed: loose }, { session: null })), [], 'il giorno dopo non compare');
  assert.match(run(T('11:45:00'), { capabilities: ['unattributed'], unattributed: { ...loose, count: 1 } }).alerts[0].text, /^1 cartone passato senza lavorazione/);
  assert.equal(run(T('11:45:00'), { capabilities: ['unattributed'], unattributed: { ...loose, count: 1001 } }).alerts[0].text, 'Cartoni passati senza lavorazione dalle 11:23 (numero da verificare): non sono contati in nessuna lavorazione. Avvisa l’amministrazione.');
  for (const count of [0, null]) assert.deepEqual(kinds(run(T('11:45:00'), { capabilities: ['unattributed'], unattributed: { ...loose, count } })), []);
  // Numero senza nessuna ora valida (il contratto ammette null): resta visibile, ambra, in qualsiasi giorno.
  for (const now of [T('23:59:00'), Date.parse('2026-12-12T07:00:00+01:00')]) {
    const noTime = run(now, { sessionId: null, capabilities: ['unattributed'], unattributed: { count: 5, firstAt: null, lastAt: null } }, { session: null });
    assert.deepEqual(kinds(noTime), ['unattributed:amber']);
    assert.equal(noTime.alerts[0].text, '5 cartoni passati senza lavorazione: da correggere. Avvisa l’amministrazione.');
  }
  // Anche con il LOGO! non raggiungibile resta (è un numero già contato dal ponte).
  assert.deepEqual(kinds(run(T('11:45:00'), { sessionId: null, plcReachable: false, capabilities: ['unattributed'], unattributed: loose }, { session: null })), ['unattributed:red']);
});

test('fotocellula coperta: solo ambra, dopo 2 minuti, solo con una lavorazione agganciata; nasconde N2', () => {
  const since = T('10:00:00');
  const sensors = { a: { covered: true, since: iso(since) }, b: { covered: false, since: iso(T('09:59:00')) } };
  assert.deepEqual(kinds(run(since + 200_000, { sensors })), [], 'capability assente');
  assert.deepEqual(kinds(run(since + 119_000, { capabilities: ['sensors'], sensors })), []);
  const covered = run(since + 120_000, { capabilities: ['sensors'], sensors });
  assert.deepEqual(kinds(covered), ['sensor:amber']);
  assert.equal(covered.alerts[0].text, 'Fotocellula A coperta da 2 min: guarda se c’è un cartone fermo davanti.');
  const both = run(since + 300_000, { capabilities: ['sensors'], sensors: { ...sensors, b: { covered: true, since: iso(since + 60_000) } } });
  assert.equal(both.alerts[0].text, 'Fotocellule A e B coperte da 5 min: guarda se c’è un cartone fermo davanti.');
  assert.deepEqual(kinds(run(since + 300_000, { capabilities: ['sensors'], sensors, sessionId: null }, { session: null })), [], 'senza lavorazione agganciata');
  assert.deepEqual(kinds(run(since + 300_000, { capabilities: ['sensors'], sensors, plcReachable: false })), [], 'LOGO! non raggiungibile');
  // Nasconde il numero fermo.
  assert.deepEqual(kinds(run(since + 900_000, { capabilities: ['sensors'], sensors, cartonsChangedAt: iso(T('09:45:00')) })), ['sensor:amber']);
});

test('ordine: rosso, poi ambra, poi verde; nessuna frase «ferma la linea» e nessuna richiesta di scrivere o misurare', () => {
  const now = T('11:45:00');
  const v = run(now, { sessionId: null, capabilities: ALL, unattributed: { count: 4, firstAt: iso(T('11:00:00')), lastAt: iso(T('11:10:00')) }, closePending: { requestValue: 2, since: iso(now - 70_000), sessionId: 'sess-prima', sensors: { a: false, b: true } } }, { session: { id: session.id, startedAt: iso(now - 5_000) } });
  assert.deepEqual(kinds(v), ['closePending:red', 'hook:amber', 'unattributed:amber']);
  const texts: string[] = [];
  for (const over of [{}, { sessionId: null }, { cartonsChangedAt: iso(T('09:00:00')) }]) for (const a of run(now, { ...over, capabilities: ALL }).alerts) texts.push(a.text, a.why);
  for (const a of v.alerts) texts.push(a.text, a.why);
  for (const a of run(now, { sessionId: 'sess-chiusa' }, { session: null, manualClose: { sessionId: 'sess-chiusa' } }).alerts) texts.push(a.text, a.why);
  assert.equal(texts.includes(MANUAL_CLOSE_TEXT), true);
  for (const t of texts) { assert.doesNotMatch(t, /ferma(re)? la linea|suon|scriv|misur/i, t); }
});

test('ore di un altro giorno: con la data («alle 18:20 del 04/12»), anche dal venerdì al lunedì; oggi solo l’ora', () => {
  const now = T('10:30:00'); // 05/12, ora di Roma
  const yesterday = Date.parse('2026-12-04T18:20:00+01:00');
  const pending = { requestValue: 7, since: iso(yesterday), sessionId: session.id, sensors: { a: true, b: false } };
  const close = run(now, { capabilities: ['closePending'], closePending: pending });
  assert.deepEqual(kinds(close), ['closePending:red']);
  assert.equal(close.alerts[0].text, 'CHIUDI premuto alle 18:20 del 04/12, la lavorazione non si è ancora chiusa. Guarda la fotocellula A: deve essere libera.');
  // Venerdì 11/12 alle 18:20, lunedì 14/12 alle 06:30.
  const friday = Date.parse('2026-12-11T18:20:00+01:00'), monday = Date.parse('2026-12-14T06:30:00+01:00');
  assert.equal(run(monday, { capabilities: ['closePending'], closePending: { ...pending, since: iso(friday) } }, { session: null }).alerts[0].text, 'CHIUDI premuto alle 18:20 del 11/12, ma qui non c’è una lavorazione aperta con le fotocellule.');
  // Il giorno è quello di Roma: le 23:30 UTC del 04/12 sono le 00:30 del 05/12, oggi.
  assert.match(run(now, { capabilities: ['closePending'], closePending: { ...pending, since: '2026-12-04T23:30:00.000Z' } }).alerts[0].text, /^CHIUDI premuto alle 00:30, /);
  // Cartoni senza lavorazione a cavallo della mezzanotte: il primo ieri, l'ultimo oggi.
  const loose = { count: 2, firstAt: iso(Date.parse('2026-12-04T23:50:00+01:00')), lastAt: iso(T('00:05:00')) };
  const night = run(T('00:10:00'), { sessionId: null, capabilities: ['unattributed'], unattributed: loose }, { session: null });
  assert.equal(night.alerts[0].text, '2 cartoni passati senza lavorazione dalle 23:50 del 04/12: non sono contati in nessuna lavorazione. Avvisa l’amministrazione.');
  // Riquadro «Fotocellule»: B libera da ieri sera, A coperta da stamattina.
  const sensors = { a: { covered: true, since: iso(T('07:59:00')) }, b: { covered: false, since: iso(Date.parse('2026-12-04T18:05:00+01:00')) } };
  assert.deepEqual(sensorCells(liveAt(now, { sensors, capabilities: ['sensors'] }), now), [
    { name: 'Fotocellula A', state: 'coperta', since: '07:59' }, { name: 'Fotocellula B', state: 'libera', since: '18:05 del 04/12' }]);
});

test('riquadro «Fotocellule» e scheda «Ultima chiusura»: solo con la capability', () => {
  const now = T('10:10:00');
  const sensors = { a: { covered: true, since: iso(T('10:09:00')) }, b: { covered: false, since: null } };
  assert.equal(sensorCells(liveAt(now, { sensors }), now), null);
  assert.deepEqual(sensorCells(liveAt(now, { sensors, capabilities: ['sensors'] }), now), [
    { name: 'Fotocellula A', state: 'coperta', since: '10:09' }, { name: 'Fotocellula B', state: 'libera', since: null }]);
  assert.equal(sensorCells(liveAt(now, { sensors, capabilities: ['sensors'], plcReachable: false }), now), null);
  assert.equal(sensorCells(liveAt(now, { sensors, capabilities: ['sensors'], lastSeenAt: iso(now - 40_000) }), now), null);
  const lastClose = { sessionId: 'sess-chiusa', anomDelta: 2, waitedMs: 7_400 };
  assert.equal(lastCloseDetails(liveAt(now, { lastClose }), 'sess-chiusa'), null);
  assert.equal(lastCloseDetails(liveAt(now, { lastClose, capabilities: ['lastClose', 'anom'] }), 'sess-chiusa'), 'Passaggi non contati durante la lavorazione (ANOM sul display del LOGO!): +2 · attesa del CHIUDI: 7 s.');
  assert.equal(lastCloseDetails(liveAt(now, { lastClose: { ...lastClose, anomDelta: null, waitedMs: 420_000 }, capabilities: ['lastClose'] }), 'sess-chiusa'), 'Attesa del CHIUDI: 7 min.');
  assert.equal(lastCloseDetails(liveAt(now, { lastClose, capabilities: ['lastClose'] }), 'sess-altra'), null, 'solo con lo stesso sessionId');
});

test('orologio del ponte spostato indietro: le ore del ponte nuovo sono già in ora del server, clockSkewMs e `at` non cambiano niente', () => {
  // Il PC del reparto è un'ora indietro. Il ponte nuovo manda le ore già corrette sul serverTime (contratto 1.2,
  // «Orologio») e clockSkewMs = −1 h solo per la diagnosi: avvisi, colori, testi e riquadro uguali a quelli senza scarto.
  // Anche `at`, l'ora del ponte 1.4.6 (del suo orologio), è spostata: non si usa mai per un'età.
  const since = T('10:19:00');
  const fields = { closePending: { requestValue: 7, since: iso(since), sessionId: session.id, sensors: { a: true, b: false } },
    sensors: { a: { covered: true, since: iso(since) }, b: { covered: false, since: iso(T('10:18:00')) } },
    unattributed: { count: 4, firstAt: iso(T('10:10:00')), lastAt: iso(T('10:15:00')) } };
  const caps = ['closePending', 'sensors', 'unattributed'];
  for (const skew of [-3_600_000, -40_000, 40_000]) {
    for (const now of [since + 59_000, since + 60_000, since + 120_000, T('10:26:00')]) {
      const plain = run(now, { ...fields, capabilities: caps });
      const skewed = run(now, { ...fields, capabilities: [...caps, 'clockSkew'], clockSkewMs: skew, at: iso(now - 2_000 + skew) });
      assert.deepEqual(skewed.alerts, plain.alerts, `scarto ${skew} ms alle ${iso(now)}`);
    }
    assert.deepEqual(sensorCells(liveAt(since + 60_000, { ...fields, capabilities: [...caps, 'clockSkew'], clockSkewMs: skew, at: iso(since + 58_000 + skew) }), since + 60_000), sensorCells(liveAt(since + 60_000, { ...fields, capabilities: caps }), since + 60_000));
  }
  // Con lo scarto di −1 h: ambra a 59 s, rosso a 60 s, come senza scarto; nessun avviso spostato di un'ora.
  assert.deepEqual(kinds(run(since + 59_000, { ...fields, capabilities: [...caps, 'clockSkew'], clockSkewMs: -3_600_000, at: iso(since + 57_000 - 3_600_000) })), ['unattributed:red', 'closePending:amber']);
  const red = run(since + 60_000, { ...fields, capabilities: [...caps, 'clockSkew'], clockSkewMs: -3_600_000, at: iso(since + 58_000 - 3_600_000) });
  assert.deepEqual(kinds(red), ['closePending:red', 'unattributed:red']);
  assert.equal(red.alerts[0].text, 'CHIUDI premuto alle 10:19, la lavorazione non si è ancora chiusa. Guarda la fotocellula A: deve essere libera.');
  // Ponte 1.4.6 con l'orologio un'ora indietro (`at` −1 h): aggancio, riga verde e numero fermo come senza scarto.
  for (const [now, over] of [[T('09:30:20'), { sessionId: null, hookedAt: null, cartonsChangedAt: iso(T('08:00:00')) }], [T('09:31:00'), {}], [T('09:41:00'), { hookedAt: iso(T('09:30:10')), cartonsChangedAt: iso(T('09:30:10')) }]] as const) {
    assert.deepEqual(run(now, { ...over, at: iso(now - 2_000 - 3_600_000) }).alerts, run(now, over).alerts, `ponte 1.4.6 alle ${iso(now)}`);
  }
});

test('orologio della pagina spostato di +1 h o −1 h fra due letture: stessi avvisi, stessi colori, nessun «Ponte non risponde» finto', t => {
  // Il tempo passato dall'ultima lettura si misura con l'orologio che non torna indietro della pagina (performance.now(),
  // qui `mono`), mai come differenza di Date.now(): qui Date.now() della pagina salta di un'ora fra le due letture.
  // Lavorazione avviata alle 09:30 e ponte non ancora agganciato: ambra, rosso dopo 30 s. Dopo la seconda lettura la
  // pagina non legge più: «Ponte non risponde» compare solo quando l'ultimo segnale ha davvero più di 30 s.
  const start = T('09:30:00');
  const notHooked = { sessionId: null, hookedAt: null, cartonsChangedAt: iso(T('08:00:00')) };
  const page = (jump: number) => {
    let wall = Date.parse('2026-12-05T08:30:10.000Z');
    const clock = t.mock.method(Date, 'now', () => wall);
    try {
      const steps: string[] = [];
      let mark: { at: number; mono: number } | null = null;
      let read = { serverTime: '', receivedAt: 0 }, live: Live | null = null;
      const show = (monoNow: number) => {
        const serverNow = serverNowOf(read, mark, null, monoNow);
        const serverTime = serverNow === null ? null : iso(serverNow);
        const k = kinds(lineAlerts({ live, serverNow, session, devicesEnabled: true }));
        steps.push(`${k.join(',') || '-'}|${bridgeStatus(live, serverTime, session.id).silent ? 'non risponde' : 'risponde'}|${liveView(live, serverTime, session.id).state}`);
      };
      const arrive = (server: number, mono: number) => {
        read = { serverTime: iso(server), receivedAt: Date.now() }; live = liveAt(server, notHooked);
        show(mono); // nel giro in cui arriva, la lettura è appena arrivata
        mark = { at: read.receivedAt, mono };
      };
      arrive(start + 10_000, 1_000);
      show(2_000);
      wall += 3_000 + jump; // l'orologio della pagina salta
      arrive(start + 13_000, 4_000);
      for (const mono of [9_000, 24_000, 30_000, 36_000]) show(mono);
      return steps;
    } finally { clock.mock.restore(); }
  };
  const expected = ['hook:amber|risponde|waiting', 'hook:amber|risponde|waiting', 'hook:amber|risponde|waiting', 'hook:amber|risponde|waiting',
    'hook:red|risponde|waiting', 'hook:red|risponde|waiting', '-|non risponde|stale'];
  assert.deepEqual(page(0), expected);
  assert.deepEqual(page(3_600_000), expected, 'orologio della pagina +1 h');
  assert.deepEqual(page(-3_600_000), expected, 'orologio della pagina −1 h');
  // Il tempo passato non è mai negativo: un giro registrato prima della lettura non toglie niente.
  assert.equal(serverNowOf({ serverTime: iso(start), receivedAt: 5 }, { at: 5, mono: 9_000 }, null, 8_000), start);
  assert.equal(serverNowOf({ serverTime: 'non valida', receivedAt: 5 }, null, null, 8_000), null);
  assert.equal(serverNowOf({ serverTime: iso(start), receivedAt: null }, null, null, 8_000), null);
});

test('ripiego dopo il ritorno senza letture nuove: l’ultima lettura invecchia del tempo più lungo fra monotono e orologio della pagina', () => {
  const server = Date.parse('2026-12-14T10:00:00.000Z'), read = { serverTime: '2026-12-14T10:00:00.000Z', receivedAt: 1_000_000 };
  // Standby di 10 minuti: performance.now() fermo (solo 12 s monotoni), l'orologio della pagina 612 s dopo la lettura.
  assert.equal(serverNowAfterAbsence(read, { at: 1_000_000, mono: 50_000 }, 62_000, 1_612_000), server + 612_000);
  // Senza standby vale il monotono quando l'orologio della pagina è indietro.
  assert.equal(serverNowAfterAbsence(read, { at: 1_000_000, mono: 50_000 }, 65_000, 990_000), server + 15_000);
  // Mai meno della lettura; nessuna lettura o ora non valida: null.
  assert.equal(serverNowAfterAbsence(read, null, 0, 0), server);
  assert.equal(serverNowAfterAbsence({ serverTime: 'non valida', receivedAt: 5 }, null, 0, 10), null);
  assert.equal(serverNowAfterAbsence({ serverTime: read.serverTime, receivedAt: null }, null, 0, 10), null);
  // Con il dato invecchiato il ponte risulta «non risponde» dopo lo standby.
  assert.equal(bridgeStatus({ lastSeenAt: '2026-12-14T09:59:59.000Z', at: null, plcReachable: true, sessionId: null, cartons: null, queueLength: 0 } as unknown as Live, new Date(server + 612_000).toISOString()).silent, true);
});

test('ritorno sulla pagina (standby dell’iPad): l’ultima lettura non vale più finché non ne arriva una nuova, come all’apertura', () => {
  // Mentre l'iPad dorme performance.now() può non andare avanti: al ritorno la pagina non sa quanto tempo è passato.
  const now = T('10:00:00');
  const read = { serverTime: iso(now), receivedAt: 1_000_000 };
  const mark = { at: read.receivedAt, mono: 500 };
  const live = liveAt(now, { hookedAt: iso(now - 11 * 60_000), cartonsChangedAt: iso(now - 11 * 60_000) });
  assert.equal(serverNowOf(read, mark, null, 600), now + 100, 'prima dello standby il dato vale');
  assert.deepEqual(kinds(lineAlerts({ live, serverNow: now, session, devicesEnabled: true })), ['stalled:amber']);
  // Ritorno sulla pagina: la stessa lettura non vale più. La pagina passa il dato assente: nessun avviso calcolato sul
  // dato vecchio, conteggio «in lettura» senza numero, stato del ponte in attesa; niente «Ponte non risponde».
  assert.equal(serverNowOf(read, mark, read.receivedAt, 600), null);
  const absent = lineAlerts({ live: null, serverNow: null, session, devicesEnabled: true });
  assert.deepEqual(absent.alerts, []);
  assert.equal(absent.status, 'Avvisi accesi: aggancio e numero fermo. Gli altri avvisi arrivano con il ponte nuovo.', 'la riga di stato resta');
  assert.deepEqual(liveView(null, null, session.id), { state: 'loading', cartons: null, ageS: null, plcReachable: false });
  assert.equal(bridgeStatus(null, null, session.id).silent, false);
  // Una lettura nuova: tutto come prima.
  const read2 = { serverTime: iso(now + 4_000), receivedAt: 1_000_900 };
  assert.equal(serverNowOf(read2, mark, read.receivedAt, 600), now + 4_000);
  assert.deepEqual(kinds(lineAlerts({ live: liveAt(now + 4_000, { hookedAt: iso(now - 11 * 60_000), cartonsChangedAt: iso(now - 11 * 60_000) }), serverNow: now + 4_000, session, devicesEnabled: true })), ['stalled:amber']);
});

test('(G6-3) promemoria dopo una chiusura a mano: ambra finché il segnale fresco indica la lavorazione chiusa; mai dopo una chiusura del ponte', () => {
  const now = T('11:00:00');
  const closedHere = { id: 'sess-a-mano', status: 'closed', closedBy: 'manual-override' };
  const closedByBridge = { id: 'sess-dal-ponte', status: 'closed', closedBy: 'device' };
  const sessions = [closedHere, closedByBridge, { id: 'sess-manuale', status: 'closed', closedBy: 'manual' }, { id: 'sess-aperta', status: 'active' }];
  const following = (id: string, over: Partial<Live> = {}) => liveAt(now, { sessionId: id, hookedAt: iso(now - 600_000), cartonsChangedAt: iso(now - 20_000), ...over });
  const remind = (live: Live) => lineAlerts({ live, serverNow: now, session: null, devicesEnabled: true, manualClose: manualCloseOf(sessions, live, false) });
  const v = remind(following(closedHere.id));
  assert.deepEqual(kinds(v), ['manualClose:amber']);
  assert.equal(v.alerts[0].text, 'La lavorazione appena chiusa a mano è ancora seguita dal ponte. Aspetta qualche secondo prima di avviare la prossima.');
  assert.equal(v.alerts[0].text, MANUAL_CLOSE_TEXT);
  assert.equal(v.status, 'Avvisi accesi: aggancio e numero fermo. Gli altri avvisi arrivano con il ponte nuovo.', 'la riga di stato non cambia');
  assert.deepEqual(v.armed, ['hook', 'stalled']);
  assert.equal(v.fastPoll, true, 'lettura ogni 3 s: sparisce appena il ponte lascia la lavorazione');
  assert.equal(remind(following(closedHere.id, { cartons: 3 })).alerts[0].seenKey, v.alerts[0].seenKey);
  // Chiusura del ponte (closedBy 'device'): niente ambra, anche con un segnale di 5 s fa che indica ancora quella lavorazione.
  assert.equal(manualCloseOf(sessions, following(closedByBridge.id, { lastSeenAt: iso(now - 5_000) }), false), null);
  assert.deepEqual(kinds(remind(following(closedByBridge.id, { lastSeenAt: iso(now - 5_000) }))), []);
  // Lavorazione manuale chiusa, lavorazione ancora aperta, lavorazione sconosciuta: niente.
  for (const id of ['sess-manuale', 'sess-aperta', 'sess-sconosciuta']) assert.deepEqual(kinds(remind(following(id))), [], id);
  // Il ponte lascia la lavorazione chiusa (o ne segue un'altra): sparisce.
  assert.deepEqual(kinds(remind(following(closedHere.id, { sessionId: null }))), []);
  // Segnale non fresco (oltre 30 s): nessun avviso, resta «Ponte non risponde».
  assert.deepEqual(kinds(remind(following(closedHere.id, { lastSeenAt: iso(now - 31_000) }))), []);
  // Una lavorazione aperta qui (anche manuale): niente promemoria.
  assert.equal(manualCloseOf(sessions, following(closedHere.id), true), null);
  assert.deepEqual(kinds(lineAlerts({ live: following(closedHere.id), serverNow: now, session, devicesEnabled: true, manualClose: { sessionId: closedHere.id } })).filter(k => k.startsWith('manualClose')), []);
  // Dispositivi spenti: niente.
  assert.deepEqual(lineAlerts({ live: following(closedHere.id), serverNow: now, session: null, devicesEnabled: false, manualClose: { sessionId: closedHere.id } }).alerts, []);
});

test('A1 (17/12) con gli avvisi veri: agganciato sempre 1 s (Teo 18/12, era 2 s), con la riga verde, con «numero fermo» e dopo ore ferme; ponte fermo 3 s, mai 10', async () => {
  const { linePollMs, LIVE_STALE_MS } = await import('../lib/live.ts');
  const start = Date.parse(session.startedAt);
  const hookedAt = start + 10_000;
  // La pagina passa lo stesso dato dal vivo ai due calcoli (components/line-app.tsx, wantPollMs).
  const pace = (now: number, over: Partial<Live> = {}) => {
    const live = liveAt(now, { hookedAt: iso(hookedAt), cartonsChangedAt: iso(hookedAt), ...over });
    const v = lineAlerts({ live, serverNow: now, session, devicesEnabled: true });
    return { kinds: kinds(v), ms: linePollMs({ run: session, alertsFast: v.fastPoll, serverNow: now, live }) };
  };
  assert.deepEqual(pace(hookedAt + 30_000), { kinds: ['hook:green'], ms: 1_000 }, 'appena agganciato, riga verde: 1 s');
  assert.deepEqual(pace(hookedAt + 6 * 60_000), { kinds: [], ms: 1_000 }, 'fermo da 6 minuti: 1 s');
  assert.deepEqual(pace(hookedAt + 11 * 60_000), { kinds: ['stalled:amber'], ms: 1_000 }, 'numero fermo da 11 minuti: 1 s');
  assert.deepEqual(pace(hookedAt + 31 * 60_000), { kinds: ['stalled:amber'], ms: 1_000 }, 'numero fermo da 31 minuti: resta 1 s finché c’è l’avviso');
  assert.deepEqual(pace(hookedAt + 31 * 60_000, { plcReachable: false }), { kinds: [], ms: 1_000 }, 'LOGO! non raggiungibile, fermo da 31 minuti: 1 s');
  assert.deepEqual(pace(hookedAt + 4 * 3_600_000), { kinds: ['stalled:amber'], ms: 1_000 }, 'fermo da 4 ore: ritmo pieno');
  // Il primo cartone dopo 4 ore: «numero fermo» sparisce alla lettura che lo porta, il ritmo resta 1 s.
  assert.deepEqual(pace(hookedAt + 4 * 3_600_000 + 2_000, { cartons: 121, cartonsChangedAt: iso(hookedAt + 4 * 3_600_000 + 1_000) }), { kinds: [], ms: 1_000 }, 'primo cartone dopo 4 ore: nessun avviso, 1 s');
  assert.deepEqual(pace(hookedAt + 11 * 60_000, { plcReachable: false }), { kinds: [], ms: 1_000 }, 'LOGO! non raggiungibile, fermo da 11 minuti: 1 s');
  // Ponte fermo sulla stessa lavorazione (ultimo segnale oltre 30 s): nessun avviso, non agganciato, 3 s anche dopo ore.
  const stale = (now: number) => ({ lastSeenAt: iso(now - LIVE_STALE_MS - 1_000) });
  assert.deepEqual(pace(hookedAt + 2 * 60_000, stale(hookedAt + 2 * 60_000)), { kinds: [], ms: 3_000 });
  assert.deepEqual(pace(hookedAt + 6 * 60_000, stale(hookedAt + 6 * 60_000)), { kinds: [], ms: 3_000 });
  assert.deepEqual(pace(hookedAt + 4 * 3_600_000, stale(hookedAt + 4 * 3_600_000)), { kinds: [], ms: 3_000 });
  // Ponte su un'altra lavorazione da 6 minuti, senza cambi: 10 s solo se nessun avviso è acceso (qui l'aggancio è rosso: 3 s).
  assert.equal(pace(hookedAt + 6 * 60_000, { sessionId: 'altra' }).ms, 3_000);
});
