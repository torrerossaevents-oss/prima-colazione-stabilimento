/**
 * Avvisi della pagina Linea (G1-3, lib/line-alerts.ts): ogni avviso nei casi in cui compare e in quelli in cui no,
 * con un orologio finto (l'ora del server è un numero passato dal test). Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALERT_LIMITS, alertStatus, lastCloseDetails, lineAlerts, sensorCells, type AlertInput } from '../lib/line-alerts.ts';
import { HOOK_WAIT_TEXT, liveMessage, type Live } from '../lib/live.ts';

const T = (rome: string) => Date.parse(`2026-12-05T${rome}+01:00`); // ora di Roma del 05/12 (inverno: UTC+1)
const iso = (ms: number) => new Date(ms).toISOString();
const ALL = ['closePending', 'sensors', 'unattributed', 'total', 'anom', 'lastClose', 'clockSkew', 'bridgeStartedAt'];
const session = { id: 'sess-prova', startedAt: iso(T('09:30:00')) };
/** Dato dal vivo fresco (ultimo segnale 2 s prima di `now`), come lo dà il server dopo G1-2; l'ultimo cartone 1 minuto prima. */
const liveAt = (now: number, over: Partial<Live> = {}): Live => ({ lastSeenAt: iso(now - 2_000), at: iso(now - 2_000), plcReachable: true, sessionId: session.id, cartons: 120, queueLength: 0, bridgeVersion: '1.4.6', printer: null, hookedAt: iso(T('09:30:10')), cartonsChangedAt: iso(now - 60_000), ...over });
const run = (now: number, over: Partial<Live> = {}, input: Partial<AlertInput> = {}) => lineAlerts({ live: liveAt(now, over), serverNow: now, session, devicesEnabled: true, ...input });
const kinds = (v: ReturnType<typeof lineAlerts>) => v.alerts.map(a => `${a.kind}:${a.tone}`);

test('soglie in un solo punto: 30 s, 2 min, 10 min, 60 s', () => {
  assert.deepEqual({ ...ALERT_LIMITS }, { hookRedMs: 30_000, hookOkMs: 120_000, stalledMs: 600_000, closeRedMs: 60_000, sensorMs: 120_000, unattributedRedMs: 600_000, unattributedMax: 1_000 });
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
  // Agganciato a un'altra lavorazione: non è agganciato a questa.
  assert.deepEqual(kinds(run(start + 40_000, { ...fresh, sessionId: 'sess-altra' })), ['hook:red']);
  // Riga verde per 2 minuti dall'aggancio (ora del server del primo heartbeat salvato con questa lavorazione).
  const hookedAt = start + 12_000;
  const ok = run(hookedAt + 60_000, { hookedAt: iso(hookedAt), cartonsChangedAt: iso(hookedAt) });
  assert.deepEqual(kinds(ok), ['hook:green']);
  assert.equal(ok.alerts[0].text, 'Ponte agganciato: i cartoni vengono contati.');
  assert.deepEqual(kinds(run(hookedAt + 120_000, { hookedAt: iso(hookedAt), cartonsChangedAt: iso(hookedAt) })), []);
  assert.deepEqual(kinds(run(hookedAt + 60_000, { hookedAt: undefined, cartonsChangedAt: undefined })), [], 'aggancio non noto: niente riga verde');
  // Il ponte lascia la lavorazione dopo averla seguita (chiusura dal pulsante non ancora registrata): il server sposta
  // cartonsChangedAt all'ora del cambio, l'avviso riparte ambra e non è subito rosso.
  const lost = T('11:00:00');
  assert.deepEqual(kinds(run(lost + 3_000, { sessionId: null, hookedAt: null, cartonsChangedAt: iso(lost) })), ['hook:amber']);
  assert.deepEqual(kinds(run(lost + 30_000, { sessionId: null, hookedAt: null, cartonsChangedAt: iso(lost) })), ['hook:red']);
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
  assert.equal(stalled.alerts[0].text, 'Il numero non sale da 10 min. Se la linea gira, una fotocellula può essere coperta: guarda le fotocellule.');
  assert.equal(stalled.fastPoll, true);
  const later = run(hooked + 750_000, never);
  assert.match(later.alerts[0].text, /da 12 min/);
  assert.equal(later.alerts[0].seenKey, stalled.alerts[0].seenKey, 'i minuti che passano non riaprono «Ho visto»');
  // Un cartone in più: il server sposta cartonsChangedAt, l'avviso sparisce; se si ferma di nuovo è un avviso nuovo.
  const carton = hooked + 760_000;
  assert.deepEqual(kinds(run(hooked + 765_000, { cartons: 121, cartonsChangedAt: iso(carton) })), []);
  const again = run(carton + 600_000, { cartons: 121, cartonsChangedAt: iso(carton) });
  assert.deepEqual(kinds(again), ['stalled:amber']);
  assert.notEqual(again.alerts[0].seenKey, stalled.alerts[0].seenKey);
  // Conta dal più tardi dei due: cartonsChangedAt più vecchio dell'aggancio (ponte riagganciato alla stessa lavorazione).
  assert.deepEqual(kinds(run(T('10:05:00'), { hookedAt: iso(T('09:58:00')), cartonsChangedAt: iso(T('09:40:00')) })), []);
  assert.deepEqual(kinds(run(T('10:08:00'), { hookedAt: iso(T('09:58:00')), cartonsChangedAt: iso(T('09:40:00')) })), ['stalled:amber']);
  // Senza i due campi (server di prima): non si sa, nessun avviso.
  assert.deepEqual(kinds(run(T('11:00:00'), { hookedAt: undefined, cartonsChangedAt: undefined })), []);
  // LOGO! non raggiungibile o ponte non agganciato: niente numero fermo.
  assert.deepEqual(kinds(run(hooked + 900_000, { ...never, plcReachable: false })), []);
  assert.deepEqual(kinds(run(hooked + 900_000, { ...never, lastSeenAt: iso(hooked + 860_000) })), [], 'dato vecchio');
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
  assert.equal(amber.alerts[0].text, 'CHIUDI premuto alle 10:19, la lavorazione non si è ancora chiusa: guarda la fotocellula A: deve essere libera.');
  assert.deepEqual(kinds(run(since + 60_000, { capabilities: ['closePending'], closePending: pending })), ['closePending:red']);
  const other = run(since + 10_000, { capabilities: ['closePending'], closePending: { ...pending, sessionId: 'sess-prima', sensors: null } });
  assert.equal(other.alerts[0].text, 'CHIUDI premuto alle 10:19 per un’altra lavorazione, non per quella aperta qui: guarda le fotocellule: devono essere libere.');
  assert.match(run(since + 10_000, { capabilities: ['closePending'], closePending: pending }, { session: null }).alerts[0].text, /per un’altra lavorazione/);
  // closePending: null = nessun CHIUDI in attesa.
  assert.deepEqual(kinds(run(since + 10_000, { capabilities: ['closePending'], closePending: null })), []);
  // LOGO! non raggiungibile: niente.
  assert.deepEqual(kinds(run(since + 90_000, { capabilities: ['closePending'], closePending: pending, plcReachable: false })), []);
  // Nasconde il numero fermo (un solo avviso per causa).
  assert.deepEqual(kinds(run(since + 90_000, { capabilities: ['closePending'], closePending: pending, cartonsChangedAt: iso(T('09:50:00')) })), ['closePending:red']);
  // Ora del ponte riportata all'ora del server con lo scarto misurato (ponte 40 s avanti).
  const skewed = { capabilities: ['closePending', 'clockSkew'], clockSkewMs: 40_000, closePending: { ...pending, since: iso(since + 40_000) } };
  assert.deepEqual(kinds(run(since + 59_000, skewed)), ['closePending:amber']);
  assert.deepEqual(kinds(run(since + 60_000, skewed)), ['closePending:red']);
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
  const more = run(T('11:51:00'), { sessionId: null, capabilities: ['unattributed'], unattributed: { ...loose, count: 33, lastAt: iso(T('11:51:00')) } }, { session: null });
  assert.deepEqual(kinds(more), ['unattributed:red']);
  assert.notEqual(more.alerts[0].seenKey, red.alerts[0].seenKey, 'un cartone in più riapre l’avviso');
  assert.deepEqual(kinds(run(Date.parse('2026-12-06T07:00:00+01:00'), { sessionId: null, capabilities: ['unattributed'], unattributed: loose }, { session: null })), [], 'il giorno dopo non compare');
  assert.match(run(T('11:45:00'), { capabilities: ['unattributed'], unattributed: { ...loose, count: 1 } }).alerts[0].text, /^1 cartone passato senza lavorazione/);
  assert.equal(run(T('11:45:00'), { capabilities: ['unattributed'], unattributed: { ...loose, count: 1001 } }).alerts[0].text, 'Cartoni passati senza lavorazione dalle 11:23: numero da verificare: non sono contati in nessuna lavorazione. Avvisa l’amministrazione.');
  for (const count of [0, null]) assert.deepEqual(kinds(run(T('11:45:00'), { capabilities: ['unattributed'], unattributed: { ...loose, count } })), []);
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
  for (const t of texts) { assert.doesNotMatch(t, /ferma(re)? la linea|suon|scriv|misur/i, t); }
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
  assert.equal(lastCloseDetails(liveAt(now, { lastClose, capabilities: ['lastClose', 'anom'] }), 'sess-chiusa'), 'ANOM durante la lavorazione: +2 · attesa del CHIUDI: 7 s.');
  assert.equal(lastCloseDetails(liveAt(now, { lastClose: { ...lastClose, anomDelta: null, waitedMs: 420_000 }, capabilities: ['lastClose'] }), 'sess-chiusa'), 'attesa del CHIUDI: 7 min.');
  assert.equal(lastCloseDetails(liveAt(now, { lastClose, capabilities: ['lastClose'] }), 'sess-altra'), null, 'solo con lo stesso sessionId');
});
