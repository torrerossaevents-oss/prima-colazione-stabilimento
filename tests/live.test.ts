/**
 * Conteggio dal vivo: /api/workspace/live espone solo l'ultimo heartbeat del ponte (campi limitati),
 * leggibile anche dal laboratorio; lib/live.ts decide cosa mostrare all'operatore.
 * Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Action, State } from '../lib/domain.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';
import { bridgeStatus, freshLoadInFlight, fullReloadAt, liveChangeMark, liveMessage, linePollMs, liveView, startBridgeWarning, startWarningReady, versionReloadDue, LINE_ATTACH_POLL_MS, LINE_ATTACH_WINDOW_MS, LINE_FULL_RELOAD_MS, LINE_COUNT_POLL_MS, LINE_IDLE_POLL_MS, LINE_LIVE_POLL_MS, LINE_QUIET_MS, LINE_RELOAD_GAP_MS, LIVE_POLL_MS, LIVE_STALE_MS, START_SILENT_TEXT, START_WARNING_GRACE_MS } from '../lib/live.ts';
import { LINE_POLL_TABLE } from './helpers/linea-poll-casi.ts';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
const origin = 'http://127.0.0.1';
const admin = { 'oai-authenticated-user-id': 'admin-prova', 'content-type': 'application/json' };
const lab = { 'oai-authenticated-user-id': 'lab-prova' };

test('/api/workspace/live: ultimo heartbeat, laboratorio ammesso, nessun identificativo del dispositivo', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  Object.assign((globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!, { ADMIN_EMAILS: 'admin-prova', LAB_EMAILS: 'lab-prova' });
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  const live = await loadRoute<Route>('app/api/workspace/live/route.ts');
  let version = 0;
  const post = async (action: Action) => { const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: { ...admin, origin }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) })); const body = await res.json() as { state: State; version: number; error?: string }; assert.equal(res.status, 200, body.error); version = body.version; return body.state; };
  const read = async (headers: Record<string, string>) => { const res = await live.GET(new Request(origin + '/api/workspace/live', { headers })); return { status: res.status, body: await res.json() as { live: null | Record<string, unknown>; serverTime: string } }; };
  try {
    assert.equal((await read({})).status, 401, 'login required');
    assert.deepEqual((await read(lab)).body.live, null, 'no device yet');
    await post({ type: 'product.add', product: { code: 'P1', name: 'Articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...admin, origin }, body: '{"op":"create","name":"PC prova"}' }))).json() as { token: string; device: { id: string; name: string } };
    const state = await post({ type: 'production.start', ident: 'P1', code: 'P1', operator: 'Operatore prova', lotCode: '261101', expiry: '2099-12-31', counting: 'device' });
    const sessionId = state.sessions[0].id;
    const beat = await production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' }, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.0.0', queueLength: 3, plc: { reachable: true, lastReadAt: new Date().toISOString() }, session: { id: sessionId, cartons: 17 } }) }));
    assert.equal(beat.status, 200);
    const { status, body } = await read(lab);
    assert.equal(status, 200, 'laboratorio can read the live count');
    assert.equal(body.live?.sessionId, sessionId); assert.equal(body.live?.cartons, 17); assert.equal(body.live?.plcReachable, true);
    assert.equal(body.live?.queueLength, 3, 'eventi in coda del ponte esposti per la pagina Linea');
    const text = JSON.stringify(body);
    assert.ok(!text.includes(created.device.id) && !text.includes('PC prova') && !text.includes('pcd_'), 'no device id, name or token');
    assert.equal(liveView(body.live as never, body.serverTime, sessionId).state, 'live');
    const after = await read(admin);
    assert.equal(after.body.live?.cartons, 17);
    // A revoked device is no longer shown.
    await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...admin, origin }, body: JSON.stringify({ op: 'revoke', id: created.device.id }) }));
    assert.equal((await read(lab)).body.live, null);
  } finally { await t.close(); }
});

test('liveView: agganciato, in attesa, fermo, nessun dato', () => {
  const now = '2026-11-20T10:00:30.000Z';
  const fresh = { lastSeenAt: '2026-11-20T10:00:24.000Z', at: null, plcReachable: true, sessionId: 'S1', cartons: 21 };
  assert.deepEqual(liveView(fresh, now, 'S1'), { state: 'live', cartons: 21, ageS: 6, plcReachable: true });
  assert.equal(liveView(fresh, now, 'S2').state, 'waiting', 'another run: not hooked, no number');
  assert.equal(liveView(fresh, now, 'S2').cartons, null);
  assert.match(liveMessage(liveView(fresh, now, 'S2')), /non avviare la linea/);
  const old = { ...fresh, lastSeenAt: new Date(Date.parse(now) - LIVE_STALE_MS - 1000).toISOString() };
  assert.equal(liveView(old, now, 'S1').state, 'stale'); assert.match(liveMessage(liveView(old, now, 'S1')), /non si aggiorna/);
  assert.equal(liveView(null, now, 'S1').state, 'unknown');
  assert.equal(liveView(null, null, 'S1').state, 'loading');
  assert.match(liveMessage(liveView({ ...fresh, plcReachable: false }, now, 'S1')), /LOGO! non raggiungibile/);
});

test('bridgeStatus (pagina Linea): agganciato, LOGO!, ultimo segnale, coda, «Ponte non risponde» oltre 30 s', () => {
  assert.equal(LIVE_STALE_MS, 30_000);
  const now = '2026-11-27T10:00:30.000Z';
  const fresh = { lastSeenAt: '2026-11-27T10:00:26.000Z', at: null, plcReachable: false, sessionId: 'S1', cartons: 5, queueLength: 2 };
  assert.deepEqual(bridgeStatus(fresh, now, 'S1'), { known: true, silent: false, ageS: 4, lastSeenAt: fresh.lastSeenAt, hooked: true, plcReachable: false, queueLength: 2 });
  assert.equal(bridgeStatus(fresh, now, 'S2').hooked, false, 'il ponte segue un’altra lavorazione: non agganciato');
  assert.equal(bridgeStatus(fresh, now, null).hooked, null, 'nessuna lavorazione da fotocellule aperta');
  assert.equal(bridgeStatus({ ...fresh, queueLength: undefined }, now, 'S1').queueLength, null, 'heartbeat vecchio senza coda');
  const at29 = { ...fresh, lastSeenAt: '2026-11-27T10:00:01.000Z' };
  assert.equal(bridgeStatus(at29, now, 'S1').silent, false, '29 s: ancora vivo');
  const at31 = { ...fresh, lastSeenAt: '2026-11-27T09:59:59.000Z' };
  const silent = bridgeStatus(at31, now, 'S1');
  assert.equal(silent.silent, true); assert.equal(silent.ageS, 31); assert.equal(silent.hooked, false, 'ponte muto: non agganciato');
  assert.equal(silent.plcReachable, null, 'ponte muto: stato del LOGO! non noto');
  assert.deepEqual(bridgeStatus(null, now, 'S1'), { known: false, silent: true, ageS: null, lastSeenAt: null, hooked: false, plcReachable: null, queueLength: null }, 'nessun segnale mai ricevuto');
  assert.equal(bridgeStatus(null, null, 'S1').silent, false, 'prima lettura in corso: nessun allarme');
});

test('avvio da fotocellule con il ponte che non risponde: avviso (non blocca), stesso limite di 30 s', () => {
  const server = '2026-11-30T10:00:00.000Z';
  const t = Date.parse(server);
  const ago = (s: number) => new Date(t - s * 1000).toISOString();
  // Ultimo segnale più vecchio di 30 s: avviso.
  assert.equal(startBridgeWarning({ lastSeenAt: ago(31), serverTime: server, receivedAt: t, now: t }), START_SILENT_TEXT);
  assert.equal(startBridgeWarning({ lastSeenAt: ago(600), serverTime: server, now: t }), START_SILENT_TEXT);
  // Più nuovo (anche esattamente 30 s): nessun avviso.
  assert.equal(startBridgeWarning({ lastSeenAt: ago(5), serverTime: server, receivedAt: t, now: t }), '');
  assert.equal(startBridgeWarning({ lastSeenAt: ago(LIVE_STALE_MS / 1000), serverTime: server, receivedAt: t, now: t }), '');
  // Nessun segnale, o nessuna lettura dal server: avviso.
  assert.equal(startBridgeWarning({ lastSeenAt: null, serverTime: server, now: t }), START_SILENT_TEXT);
  assert.equal(startBridgeWarning({ lastSeenAt: undefined, serverTime: server, now: t }), START_SILENT_TEXT);
  assert.equal(startBridgeWarning({ lastSeenAt: ago(5), serverTime: null, now: t }), START_SILENT_TEXT);
  assert.equal(startBridgeWarning({ lastSeenAt: 'non è un’ora', serverTime: server, now: t }), START_SILENT_TEXT);
  // La pagina non legge più: conta anche il tempo passato dall'ultima lettura riuscita.
  assert.equal(startBridgeWarning({ lastSeenAt: ago(5), serverTime: server, receivedAt: t, now: t + 25_000 }), '');
  assert.equal(startBridgeWarning({ lastSeenAt: ago(5), serverTime: server, receivedAt: t, now: t + 26_000 }), START_SILENT_TEXT);
  // Modalità prova: mai (non si legge il server).
  for (const lastSeenAt of [null, ago(600), ago(5)]) assert.equal(startBridgeWarning({ lastSeenAt, serverTime: null, now: t, trial: true }), '');
  // Il tempo dall'ultima lettura non va mai sotto zero (orologio della pagina tornato indietro).
  assert.equal(startBridgeWarning({ lastSeenAt: ago(31), serverTime: server, receivedAt: t, now: t - 60_000 }), START_SILENT_TEXT);
  // Orologio della pagina diverso da quello del server: conta solo la differenza tra le ore della pagina.
  assert.equal(startBridgeWarning({ lastSeenAt: ago(5), serverTime: server, receivedAt: t + 3_600_000, now: t + 3_600_000 }), '');
  assert.equal(startBridgeWarning({ lastSeenAt: ago(31), serverTime: server, receivedAt: t - 3_600_000, now: t - 3_600_000 }), START_SILENT_TEXT);
  // Testo per l'operatore.
  assert.equal(START_SILENT_TEXT, 'Il ponte non risponde: i cartoni non verranno contati finché non compare «Ponte agganciato». Avvia la linea solo dopo.');
});

test('finestra di avvio: niente lampo dell’avviso prima di una lettura fresca, al più 10 s dall’apertura', () => {
  const t = Date.parse('2026-11-30T10:00:00.000Z');
  // Nessuna lettura dall'apertura: niente avviso fino a START_WARNING_GRACE_MS.
  assert.equal(startWarningReady({ openedAt: t, receivedAt: null, now: t }), false);
  assert.equal(startWarningReady({ openedAt: t, receivedAt: null, now: t + START_WARNING_GRACE_MS - 1 }), false);
  assert.equal(startWarningReady({ openedAt: t, receivedAt: null, now: t + START_WARNING_GRACE_MS }), true);
  assert.equal(startWarningReady({ openedAt: t, receivedAt: null, now: t + 10_000 }), true, 'al più 10 s dall’apertura');
  // Lettura vecchia (di prima dell'apertura, oltre un giro di lettura): come nessuna lettura.
  assert.equal(startWarningReady({ openedAt: t, receivedAt: t - LIVE_POLL_MS - 1, now: t + 1_000 }), false);
  // Lettura dopo l'apertura, o al più un giro prima: si decide subito.
  assert.equal(startWarningReady({ openedAt: t, receivedAt: t - LIVE_POLL_MS, now: t }), true);
  assert.equal(startWarningReady({ openedAt: t, receivedAt: t + 500, now: t + 500 }), true);
  // Fuori dalla finestra di avvio nessun filtro.
  assert.equal(startWarningReady({ openedAt: null, receivedAt: null, now: t }), true);
  assert.ok(START_WARNING_GRACE_MS > 8_000, 'oltre il timeout di una lettura');
  assert.ok(START_WARNING_GRACE_MS <= 10_000, 'l’avviso arriva al più 10 s dopo l’apertura');
});

// G2-2: ritmo di lettura della pagina Linea (linePollMs), solo ore del server.
test('linePollMs: 1 s fino all’aggancio (al massimo 60 s), 3 s con una lavorazione (1 s con il ponte agganciato), 10 s dopo 5 minuti fermi solo con un dato fresco del ponte non agganciato, o a riposo', () => {
  assert.deepEqual([LINE_ATTACH_POLL_MS, LINE_ATTACH_WINDOW_MS, LINE_QUIET_MS, LINE_FULL_RELOAD_MS, LINE_RELOAD_GAP_MS, LINE_LIVE_POLL_MS, LINE_COUNT_POLL_MS, LINE_IDLE_POLL_MS, LIVE_POLL_MS, LIVE_STALE_MS], [1_000, 60_000, 300_000, 120_000, 15_000, 3_000, 1_000, 10_000, 6_000, 30_000]);
  const start = Date.parse('2026-12-12T08:00:00.000Z');
  const run = { id: 'S1', startedAt: new Date(start).toISOString() };
  const at = (ms: number) => new Date(start + ms).toISOString();
  const poll = (serverNow: number | null, live: { sessionId: string | null; cartonsChangedAt?: string | null; lastSeenAt?: string | null } | null, alertsFast = false, seenChangeAt: number | null = null) => linePollMs({ run, alertsFast, serverNow, live, seenChangeAt });
  const other = { sessionId: null, cartonsChangedAt: at(-3_600_000) };
  // 1. Nessuna lavorazione da fotocellule (regola di G1-3).
  assert.equal(linePollMs({ run: null, alertsFast: false, serverNow: start, live: null }), 10_000);
  assert.equal(linePollMs({ run: null, alertsFast: true, serverNow: start, live: null }), 3_000, 'a riposo 3 s solo con un avviso acceso');
  // Ritorno sulla pagina senza lettura nuova, prima di «Il ponte non risponde»: al massimo 3 s, anche a riposo e dopo 5
  // minuti fermi. Durante il ritorno la pagina passa live: null (il dato vecchio non vale) e l'ora del server stimata
  // (serverNowOf, può essere null): nei primi 60 s di una lavorazione conta come non agganciata, quindi 1 s.
  assert.equal(linePollMs({ run: null, alertsFast: false, serverNow: null, live: null, returning: true }), 3_000, 'ritorno a riposo: 3 s');
  assert.equal(linePollMs({ run: null, alertsFast: false, serverNow: start, live: null, returning: true }), 3_000, 'ritorno a riposo con l’ora del server: 3 s');
  assert.equal(linePollMs({ run, alertsFast: false, serverNow: start + 600_000, live: null, seenChangeAt: start, returning: true }), 3_000, 'ritorno dopo 5 minuti fermi: 3 s');
  assert.equal(linePollMs({ run, alertsFast: false, serverNow: null, live: null, returning: true }), 3_000, 'ritorno senza ora del server: 3 s');
  assert.equal(linePollMs({ run, alertsFast: false, serverNow: start + 10_000, live: null, returning: true }), 1_000, 'ritorno nei primi 60 s della lavorazione: 1 s');
  // Con «Il ponte non risponde» (noRead) la pagina non passa più returning: torna la regola, 10 s a riposo.
  assert.equal(linePollMs({ run: null, alertsFast: false, serverNow: start, live: null, returning: false }), 10_000, 'avviso acceso a riposo: 10 s');
  assert.equal(linePollMs({ run, alertsFast: false, serverNow: start + 600_000, live: null, seenChangeAt: start, returning: false }), 3_000, 'senza dato del ponte nessun rallentamento per quiete (17/12)');
  // 2. Avviata, non agganciata: 1 s per i primi 60 s (anche con l'avviso d'aggancio acceso).
  assert.equal(poll(start + 10_000, other), 1_000);
  assert.equal(poll(start + 59_000, other), 1_000);
  assert.equal(poll(start + 59_000, other, true), 1_000);
  assert.equal(poll(start + 59_000, null), 1_000, 'nessun dato del ponte: non agganciata');
  assert.equal(poll(start + 60_000, other), 3_000, 'avviata da 60 s: 3 s');
  // Agganciata dopo 5 s: 1 s (A1, 17/12; non agganciata 3 s).
  assert.equal(poll(start + 5_000, { sessionId: 'S1', cartonsChangedAt: at(4_000) }), 1_000);
  // Senza ora del server (nessuna lettura /live riuscita): niente regole 2 e 4.
  assert.equal(poll(null, other), 3_000);
  assert.equal(poll(null, { sessionId: 'S1', cartonsChangedAt: at(0) }), 1_000);
  // 3. Ponte agganciato a questa lavorazione: sempre 1 s, per quanto tempo il numero sia fermo (A1, Teo 17/12: «anche se
  //    sta aperta la lavorazione ma sono ore che non passa niente, il conteggio deve avviarsi subito senza blocchi»).
  const hooked = (changed: number) => ({ sessionId: 'S1', cartonsChangedAt: at(changed) });
  assert.equal(poll(start + 6 * 60_000, hooked(0)), 1_000, 'agganciato, 6 minuti senza cambi: 1 s');
  assert.equal(poll(start + 31 * 60_000, hooked(0)), 1_000, 'agganciato, 31 minuti senza cambi: 1 s');
  assert.equal(poll(start + 4 * 3_600_000, hooked(0)), 1_000, 'agganciato, 4 ore senza cambi: ritmo pieno');
  assert.equal(poll(start + 4 * 3_600_000, hooked(0), true), 1_000, 'agganciato, 4 ore senza cambi con «numero fermo»: ritmo pieno');
  assert.equal(poll(start + 24 * 3_600_000, hooked(-60_000)), 1_000, 'agganciato da un giorno, mai un cambio: ritmo pieno');
  assert.equal(poll(start + 4 * 3_600_000, hooked(4 * 3_600_000 - 1_000)), 1_000, 'il primo cartone dopo 4 ore: 1 s come sempre');
  // 5. Ponte noto su nessuna o su un'altra lavorazione: 10 s dopo 5 minuti senza cambi. Senza dato del ponte (prima lettura
  //    fallita, ritorno sulla pagina) nessun rallentamento: 3 s (verifica del percorso di A1, 17/12).
  assert.equal(poll(start + LINE_QUIET_MS - 1, other), 3_000, 'non agganciato: 3 s fino a 5 minuti');
  assert.equal(poll(start + LINE_QUIET_MS, other), 10_000, 'non agganciato (ponte su nessuna lavorazione): 10 s dopo 5 minuti');
  assert.equal(poll(start + LINE_QUIET_MS, { sessionId: 'S9', cartonsChangedAt: at(0) }), 10_000, 'ponte su un’altra lavorazione: 5 minuti');
  assert.equal(poll(start + LINE_QUIET_MS, null), 3_000, 'nessun dato del ponte: nessun rallentamento');
  assert.equal(poll(start + 4 * 3_600_000, null), 3_000, 'nessun dato del ponte dopo 4 ore: 3 s');
  assert.equal(linePollMs({ run, alertsFast: false, serverNow: null, live: null, seenChangeAt: start, returning: false }), 3_000, 'ritorno sulla pagina con le letture fallite (noRead: la pagina passa senza ora e senza dato): 3 s');
  // Letture della pagina che falliscono: resta l'ultimo dato e l'ora del server avanza. Ultimo dato con il ponte su nessuna
  // lavorazione, poi vecchio: 3 s, non 10 (revisione del 17/12).
  assert.equal(poll(start + 12 * 60_000, { sessionId: null, cartonsChangedAt: at(-3_600_000), lastSeenAt: at(10 * 60_000 - 1_000) }), 3_000, 'dato vecchio con il ponte su nessuna lavorazione: 3 s');
  assert.equal(poll(start + 12 * 60_000, { sessionId: 'S9', cartonsChangedAt: at(0), lastSeenAt: at(12 * 60_000 - 40_000) }), 3_000, 'dato vecchio con il ponte su un’altra lavorazione: 3 s');
  assert.equal(poll(start + 12 * 60_000, { sessionId: 'S9', cartonsChangedAt: at(0), lastSeenAt: at(12 * 60_000 - 2_000) }), 10_000, 'dato fresco con il ponte su un’altra lavorazione: 10 s');
  assert.equal(poll(start + LINE_QUIET_MS, { sessionId: 'S9', cartonsChangedAt: at(LINE_QUIET_MS - 1) }), 3_000, 'conta dall’ultimo cambio');
  assert.equal(linePollMs({ run, alertsFast: false, serverNow: start + 4 * 3_600_000, live: null, returning: true }), 3_000, 'ritorno sulla pagina dopo 4 ore: al massimo 3 s');
  assert.equal(linePollMs({ run, alertsFast: false, serverNow: start + 4 * 3_600_000, live: hooked(0), returning: true }), 1_000, 'ritorno, agganciato da 4 ore: 1 s');
  // 4. Con un avviso acceso 3 s, anche dopo 5 minuti fermi; 1 s con il ponte agganciato (riga verde dell'aggancio,
  //    «numero fermo»: A1, 17/12).
  assert.equal(poll(start + 3_600_000, hooked(0), true), 1_000, 'agganciato con un avviso: 1 s');
  assert.equal(poll(start + 3_600_000, other, true), 3_000, 'non agganciato con un avviso: 3 s');
  // Agganciato (1 s) solo con l'ultimo segnale fresco (come «Ponte non risponde», oltre LIVE_STALE_MS). Un ponte fermo che
  // indicava questa lavorazione, o letture della pagina che falliscono, danno 3 s e mai 10 s, per quanto tempo il numero
  // sia fermo: al ritorno del segnale il primo cartone si vede entro 3 s (verifica del percorso di A1, 17/12).
  const frozen = (now: number, changed: number) => ({ sessionId: 'S1', cartonsChangedAt: at(changed), lastSeenAt: new Date(now - LIVE_STALE_MS - 1).toISOString() });
  const fresh = (now: number, changed: number) => ({ sessionId: 'S1', cartonsChangedAt: at(changed), lastSeenAt: new Date(now - LIVE_STALE_MS).toISOString() });
  assert.equal(poll(start + 120_000, fresh(start + 120_000, 0)), 1_000, 'segnale di 30 s fa: ancora agganciato');
  assert.equal(poll(start + 120_000, frozen(start + 120_000, 0)), 3_000, 'segnale di oltre 30 s fa: non agganciato');
  assert.equal(poll(start + LINE_QUIET_MS, frozen(start + LINE_QUIET_MS, 0)), 3_000, 'ponte fermo sulla stessa lavorazione: 3 s anche dopo 5 minuti');
  assert.equal(poll(start + 4 * 3_600_000, frozen(start + 4 * 3_600_000, 0)), 3_000, 'ponte fermo sulla stessa lavorazione da 4 ore: 3 s, mai 10');
  assert.equal(poll(start + LINE_QUIET_MS, fresh(start + LINE_QUIET_MS, 0)), 1_000);
  assert.equal(poll(start + 4 * 3_600_000, fresh(start + 4 * 3_600_000, 0)), 1_000, 'segnale fresco dopo 4 ore fermi: 1 s');
  assert.equal(poll(start + 120_000, frozen(start + 120_000, 0), true), 3_000, 'ponte fermo con un avviso: 3 s');
  assert.equal(poll(null, frozen(start, 0)), 1_000, 'senza ora del server non si giudica l’età: agganciato');
  assert.equal(poll(start + 120_000, { sessionId: 'S1', cartonsChangedAt: at(0), lastSeenAt: 'non è un’ora' }), 3_000, 'ora del segnale non valida: come «Ponte non risponde», non agganciato');
  assert.equal(poll(start + 120_000, { sessionId: 'S1', cartonsChangedAt: at(0), lastSeenAt: null }), 3_000, 'ora del segnale assente nel dato: non agganciato');
  assert.equal(poll(null, { sessionId: 'S1', cartonsChangedAt: at(0), lastSeenAt: 'non è un’ora' }), 1_000, 'senza ora del server l’età non si giudica');
  // Orologio della pagina spostato di ±1 ora: stessi risultati (conta solo l'ora del server).
  const realNow = Date.now;
  try {
    for (const shift of [3_600_000, -3_600_000]) {
      Date.now = () => realNow() + shift;
      assert.deepEqual([poll(start + 10_000, other), poll(start + 60_000, other), poll(start + LINE_QUIET_MS, other), poll(start + 4 * 3_600_000, hooked(0)), poll(null, other)], [1_000, 3_000, 10_000, 1_000, 3_000]);
    }
  } finally { Date.now = realNow; }
  // Ore non valide: come assenti.
  assert.equal(poll(start + LINE_QUIET_MS, { sessionId: 'S9', cartonsChangedAt: 'non è un’ora' }), 10_000, 'senza cambio valido conta l’avvio');
  assert.equal(poll(start + LINE_QUIET_MS - 1, { sessionId: 'S9', cartonsChangedAt: 'non è un’ora' }), 3_000);
  assert.equal(poll(start + 4 * 3_600_000, { sessionId: 'S1', cartonsChangedAt: 'non è un’ora' }), 1_000, 'agganciato: l’ora del cambio non conta');
  assert.equal(linePollMs({ run: { id: 'S1', startedAt: 'non è un’ora' }, alertsFast: false, serverNow: start, live: other }), 3_000);
});

test('linePollMs, tabella dei casi (Teo 18/12: «aggiornare ogni secondo»): 1 s solo con il ponte agganciato e il segnale fresco, il resto come prima', () => {
  assert.ok(LINE_POLL_TABLE.length >= 12);
  for (const row of LINE_POLL_TABLE) {
    assert.equal(linePollMs(row.input), row.dopo, row.caso);
    // Solo i casi agganciati con il segnale fresco cambiano rispetto a prima (2 s → 1 s).
    if (row.prima !== row.dopo) assert.deepEqual([row.prima, row.dopo], [2_000, 1_000], row.caso);
  }
  assert.equal(LINE_POLL_TABLE.filter(r => r.prima !== r.dopo).length, 5, 'cinque casi agganciati, gli altri uguali');
});

test('linePollMs senza cartonsChangedAt: ripiego con la coppia lavorazione/cartoni vista dalla pagina, stessi risultati', () => {
  const start = Date.parse('2026-12-12T08:00:00.000Z');
  const run = { id: 'S1', startedAt: new Date(start).toISOString() };
  const iso = (ms: number) => new Date(start + ms).toISOString();
  type Beat = { sessionId: string | null; cartons: number | null; lastSeenAt: string; plcReachable: boolean; printer?: unknown };
  let mark: ReturnType<typeof liveChangeMark> = null;
  const read = (ms: number, beat: Beat) => { mark = liveChangeMark(mark, beat, iso(ms)); return linePollMs({ run, alertsFast: false, serverNow: start + ms, live: { sessionId: beat.sessionId }, seenChangeAt: mark?.at ?? null }); };
  // Il ripiego serve solo senza aggancio (con il ponte agganciato sempre 1 s, A1): ponte su un'altra lavorazione, S9.
  const beat = (ms: number, cartons: number, extra: Partial<Beat> = {}): Beat => ({ sessionId: 'S9', cartons, lastSeenAt: iso(ms - 1_000), plcReachable: true, ...extra });
  assert.equal(read(65_000, beat(65_000, 0)), 3_000, 'non agganciata, dopo i primi 60 s');
  assert.equal(mark!.at, start + 65_000, 'prima lettura: il cambio è adesso');
  assert.equal(read(120_000, beat(120_000, 40)), 3_000);
  // Cambi solo dell'ultimo segnale, del LOGO! o della stampante: non contano.
  assert.equal(read(200_000, beat(200_000, 40, { plcReachable: false })), 3_000);
  assert.equal(read(300_000, beat(300_000, 40, { printer: { state: 'errore' } })), 3_000);
  assert.equal(mark!.at, start + 120_000, 'ultimo cambio: il cartone di 120 s');
  assert.equal(read(120_000 + LINE_QUIET_MS - 1, beat(120_000 + LINE_QUIET_MS - 1, 40)), 3_000);
  assert.equal(read(120_000 + LINE_QUIET_MS, beat(120_000 + LINE_QUIET_MS, 40)), 10_000, '5 minuti senza cambi, non agganciata: 10 s');
  assert.equal(read(500_000, beat(500_000, 41)), 3_000, 'un cartone in più: di nuovo 3 s');
  assert.equal(read(500_000 + LINE_QUIET_MS - 1_000, beat(500_000 + LINE_QUIET_MS - 1_000, 41, { sessionId: 'S2' })), 3_000, 'un’altra lavorazione seguita: cambio');
  assert.equal(mark!.at, start + 500_000 + LINE_QUIET_MS - 1_000);
  // Agganciata a questa lavorazione: 1 s anche ferma da ore, con o senza cartonsChangedAt.
  assert.equal(read(4 * 3_600_000, beat(4 * 3_600_000, 41, { sessionId: 'S1' })), 1_000, 'agganciata dopo 4 ore: 1 s');
  assert.equal(read(8 * 3_600_000, beat(8 * 3_600_000, 41, { sessionId: 'S1' })), 1_000, 'agganciata, ferma da 4 ore: 1 s');
  // Stessi risultati con cartonsChangedAt dal server.
  assert.equal(linePollMs({ run, alertsFast: false, serverNow: start + 120_000 + LINE_QUIET_MS, live: { sessionId: 'S9', cartonsChangedAt: iso(120_000) } }), 10_000);
  assert.equal(linePollMs({ run, alertsFast: false, serverNow: start + 120_000 + 4 * 3_600_000, live: { sessionId: 'S1', cartonsChangedAt: iso(120_000) } }), 1_000, 'agganciato, 4 ore senza cambi: 1 s');
  // Senza ora del server la marca non cambia.
  assert.equal(liveChangeMark(mark, beat(0, 99), null), mark);
  assert.equal(liveChangeMark(mark, beat(0, 99), 'non è un’ora'), mark);
});

test('freshLoadInFlight e fullReloadAt: una lettura completa ferma a metà non ferma le altre (G2-2)', () => {
  // D2 e D5: conta solo una lettura completa in volo da meno di 15 s; una più vecchia è ferma.
  assert.equal(freshLoadInFlight([], 1_000), false, 'nessuna in volo');
  assert.equal(freshLoadInFlight([400], 15_399), true, 'in volo da meno di 15 s');
  assert.equal(freshLoadInFlight([400], 15_400), false, 'in volo da 15 s: ferma, non conta');
  assert.equal(freshLoadInFlight([400, 30_000], 31_000), true, 'una ferma e una partita da 1 s: conta quella nuova');
  assert.equal(freshLoadInFlight(new Map([[3, 400], [7, 2_000]]).values(), 60_000), false, 'solo letture ferme (dai valori di una Map, come la pagina)');
  // D3: 2 minuti dopo l'ultima riuscita o, se è più tardi, dopo l'ultimo scatto del timer.
  assert.equal(fullReloadAt(1_000, null), 1_000 + LINE_FULL_RELOAD_MS, '2 minuti dopo l’ultima lettura riuscita');
  assert.equal(fullReloadAt(1_000, 121_000), 241_000, 'scattato e la lettura è rimasta ferma: di nuovo 2 minuti dopo lo scatto');
  assert.equal(fullReloadAt(121_500, 121_000), 241_500, 'riuscita dopo lo scatto: 2 minuti dalla riuscita');
});

test('versionReloadDue: ricarica quando cambia la versione, mai due insieme, mai durante un invio', () => {
  const base = { liveVersion: 121 as unknown, sentAt: 1_000 as number | null, pageVersion: 120 as number | null, appliedAt: 500 as number | null, loadStartedAt: 400 as number | null, loading: false, lastReloadAt: null as number | null, busy: false, rereading: false, now: 1_100 };
  const due = (patch: Partial<typeof base> = {}) => versionReloadDue({ ...base, ...patch });
  assert.equal(due({ liveVersion: 120 }), 'no', 'versione uguale');
  assert.equal(due(), 'now', 'versione diversa, in su');
  assert.equal(due({ liveVersion: 17, pageVersion: 42 }), 'now', 'in giù dopo un ripristino del backup (!==, mai >)');
  for (const liveVersion of [null, undefined, '121', 1.5, NaN]) assert.equal(due({ liveVersion }), 'no', `versione non numerica: ${String(liveVersion)}`);
  assert.equal(due({ pageVersion: null }), 'no', 'nessuno stato');
  assert.equal(due({ sentAt: null }), 'no');
  assert.equal(due({ appliedAt: 1_200 }), 'no', 'lettura partita prima dell’ultimo apply(): ignorata');
  assert.equal(due({ appliedAt: 1_000 }), 'no', 'partita nello stesso istante: ignorata');
  assert.equal(due({ loadStartedAt: 1_050, loading: true }), 'no', 'una lettura completa partita dopo la copre');
  assert.equal(due({ loadStartedAt: 1_050 }), 'no', 'anche se è fallita: si riparte dalla lettura /live dopo, niente giro stretto');
  assert.equal(due({ loading: true }), 'wait', 'una lettura completa partita prima è in volo: mai due insieme');
  assert.equal(due({ loading: true, rereading: true }), 'wait');
  assert.equal(due({ loading: true, loadStartedAt: null }), 'wait', 'senza l’ora di partenza: si aspetta');
  // Una lettura completa in volo da 15 s o più è ferma (corpo fermo a metà): non si aspetta più.
  assert.equal(due({ loading: true, loadStartedAt: 400, now: 15_399 }), 'wait', 'in volo da meno di 15 s: si aspetta');
  assert.equal(due({ loading: true, loadStartedAt: 400, now: 15_400 }), 'now', 'in volo da 15 s: ferma, non si aspetta più');
  assert.equal(due({ loading: true, loadStartedAt: 400, now: 15_400, busy: true }), 'send', 'ferma, con un invio in corso: rimandata');
  assert.equal(due({ loading: true, loadStartedAt: 400, now: 15_400, lastReloadAt: 10_000 }), 9_600, 'ferma, con una ricarica 5,4 s prima: aspetta i 15 s da quella');
  // Durante un invio: rimandata, poi sì.
  assert.equal(due({ busy: true }), 'send');
  assert.equal(due({ busy: false }), 'now');
  // Due cambi in 15 s: una ricarica subito e una finale.
  assert.equal(due({ lastReloadAt: null }), 'now', 'la prima subito');
  assert.equal(due({ sentAt: 4_900, appliedAt: 2_300, loadStartedAt: 2_000, lastReloadAt: 2_000, now: 5_000 }), 12_000, 'la seconda aspetta i 15 s');
  assert.equal(due({ sentAt: 16_900, appliedAt: 2_300, loadStartedAt: 2_000, lastReloadAt: 2_000, now: 17_000 }), 'now', 'finale dopo 15 s');
  assert.equal(due({ sentAt: 16_900, appliedAt: 2_300, loadStartedAt: 2_000, lastReloadAt: 2_000, now: 17_000, liveVersion: 120 }), 'no', 'già ricaricata da un’altra lettura: niente');
  // Mentre l'avviso d'aggancio aspetta (D4, regola 5): subito, anche entro 15 s dalla precedente o già in attesa.
  assert.equal(due({ sentAt: 4_900, appliedAt: 2_300, loadStartedAt: 2_000, lastReloadAt: 2_000, now: 5_000, rereading: true }), 'now');
  const waiting = { sentAt: 4_900, appliedAt: 2_300, loadStartedAt: 2_000, lastReloadAt: 2_000, now: 8_000 };
  assert.equal(due(waiting), 9_000, 'già in attesa per i 15 s');
  assert.equal(due({ ...waiting, rereading: true }), 'now', 'rereading diventa vero: subito');
  // rereading durante un invio: rimandata, poi sì.
  assert.equal(due({ ...waiting, rereading: true, busy: true }), 'send');
  assert.equal(due({ ...waiting, rereading: true, busy: false }), 'now');
});
