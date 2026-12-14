/**
 * «Ultima etichetta» nel ponte di prova (G4-3, core/halt.mjs chiamato da core/printer.mjs): pausa (~PP) e ripresa (~PS)
 * della Zebra, tabella degli stati del contratto (docs/CONTRATTO-PONTE-SERVER.md, «G4: labelStop e printer.halt»).
 * LabelPrinter vero con un invio FINTO (nessuna stampante, nessun PowerShell), orologi finti, modello PROVA inventato.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { LabelPrinter, powershellArgs } from '../core/printer.mjs';
import { HALT_CAUSES, HALT_COMMANDS, HALT_STATES, RESUME_TRY_MS, commandOutcome } from '../core/halt.mjs';
import { validatePrinter } from '../core/config.mjs';

const TEMPLATE = '^XA\r\n^PW1181\r\n^LL945\r\n^FT1100,900^A0I,60,60^FH\\^CI28^FDCORNETTO PROVA^FS^CI27\r\n^SLS,5^SO2,0,0,1,0,0,0\r\n^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27\r\n^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27\r\n^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27\r\n^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27\r\n^PQ1,0,1,Y^XZ\r\n';
const SHA = createHash('sha256').update(Buffer.from(TEMPLATE, 'utf8')).digest('hex');
const PS1 = readFileSync(new URL('../stampa-raw.ps1', import.meta.url), 'latin1');
const T0 = Date.parse('2026-12-14T09:00:00.000Z');
const iso = ms => new Date(ms).toISOString();
const INVIATA = { ok: true, message: 'INVIATA 900 byte, uscita dalla coda in 1 s (stati: Printing)' };
const RIFIUTATA = { ok: false, message: 'RIFIUTATA: Stampante non pronta (stato Paused): etichetta non inviata.' };
const INCERTO = { ok: false, message: 'ERRORE: ESITO INCERTO: etichetta uscita dalla coda dopo stati di errore o letture non riuscite (stati: Error): controllare se e\' stampata prima di ristamparla.' };
const NON_RAGG = { ok: false, message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata (stati: Spooling).' };

/** Archivio di stato finto, come BridgeStore.getState/setState (copia JSON): lo stesso oggetto vale per il «riavvio». */
function memoryStore() {
  const map = new Map();
  return { map, getState: k => map.has(k) ? JSON.parse(map.get(k)) : null, setState: (k, v) => { map.set(k, JSON.stringify(v)); } };
}

/**
 * Banco di prova: printer con la chiave accesa (salvo key), invio finto che registra «Invia S:n» e «Comando Pausa/Ripresa».
 * reply(call) decide la risposta; hold(name) rende la prossima risposta di quel tipo (Invia, Comando o Stato) pendente
 * finché non si chiama release.
 */
function bench(t, { key = true, mode = 'automatica', store = memoryStore(), dir } = {}) {
  // key 'assente' = chiave non scritta nel blocco printer.
  const dataDir = dir ?? mkdtempSync(join(tmpdir(), 'ponte-pausa-test-'));
  if (!dir) {
    writeFileSync(join(dataDir, 'PROVA__CORNETTO.zpl'), TEMPLATE, 'utf8');
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  }
  const clock = { t: T0, m: 1_000 };
  const calls = []; const logs = [];
  const replies = { Invia: [], Comando: [] }; const holds = {};
  const sender = async ({ action, file, command }) => {
    if (action === 'Stato') { const held = holds.Stato; if (held) { delete holds.Stato; return held.promise; } return { ok: true, message: 'PRONTA' }; }
    const name = action === 'Invia' ? `Invia ${basename(file, '.zpl').replace('_', ':')}` : `Comando ${command}`;
    calls.push(name);
    const held = holds[action];
    if (held) { delete holds[action]; return held.promise; }
    const r = replies[action].shift();
    if (r instanceof Error) throw r;
    return r ?? INVIATA;
  };
  const make = () => new LabelPrinter({ config: { mode, templatesDir: dataDir, queue: 'TERMICO PROVA', statusEveryMs: 3_600_000, sendTimeoutMs: 5000, queueWaitMs: 15_000, ...(key === 'assente' ? {} : { lastLabelStop: key }) },
    dataDir, store, log: (level, message) => logs.push(`${level} ${message}`), now: () => clock.t, mono: () => clock.m, sender });
  const b = {
    p: make(), clock, calls, logs, store, dataDir, replies,
    restart() { b.p.stop(); b.p = make(); return b.p; },
    hold(action) { let release; const promise = new Promise(r => { release = r; }); holds[action] = { promise }; return value => release(value ?? INVIATA); },
    // Limite in tempo vero (2 s), non in giri: con la macchina carica la lettura della cartella dei modelli (controllo di stato)
    // può durare più di 200 giri e la prova finiva prima dell'invio.
    async settle() { const end = Date.now() + 2_000; while ((b.p.busy || b.p.checking || b.p.queue.length) && Date.now() < end) { await b.p.idle; await new Promise(r => setImmediate(r)); } await new Promise(r => setImmediate(r)); },
    async read(session, stop) { b.p.offer(session, iso(clock.t), stop); await b.settle(); },
    /** Attende (tempo vero, al massimo 2 s) che l'invio finto abbia ricevuto n chiamate: composizione e file sono asincroni. */
    async calledTimes(n) { for (let i = 0; i < 400 && calls.length < n; i++) await new Promise(r => setTimeout(r, 5)); assert.ok(calls.length >= n, `attese ${n} chiamate, ${calls.length}`); },
    halt: () => b.p.status().halt,
  };
  return b;
}
const label = job => ({ templateId: 'prova', status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: SHA, lotText: '261214', expiryText: '14/12/2027', ident: job?.ident ?? '1/A', auto: true, job });
const job = (sid, n, ident = `${n}/${sid}`, ttl = 600_000) => ({ id: `${sid}:${n}`, kind: n === 1 ? 'avvio' : 'ident', at: iso(T0), notAfter: iso(T0 + ttl), ident });
const session = (sid, j) => ({ id: sid, productCode: `PROVA-${sid}`, source: 'device', label: label(j) });
const stopOf = (sid, extra = {}) => ({ id: `${sid}:u1`, sessionId: sid, at: iso(T0), notAfter: iso(T0 + 120_000), cancelled: false, next: null, ...extra });
const alarms = b => b.logs.filter(l => l.startsWith('ALLARME'));

test('elenchi chiusi uguali al contratto; solo due comandi, byte costruiti da stampa-raw.ps1', () => {
  assert.deepEqual(HALT_STATES, ['in-corso', 'in-pausa', 'non-eseguita', 'incerta', 'ripresa', 'annullata', 'ripresa-mancata', 'ferma-a-mano', 'superata']);
  assert.deepEqual(HALT_CAUSES, ['etichetta-non-partita', 'ripresa-non-riuscita', 'senza-invio', 'etichetta-partita', 'ripresa-inviata', 'senza-comando']);
  assert.deepEqual(HALT_COMMANDS, { Pausa: '~PP', Ripresa: '~PS' });
  assert.equal(RESUME_TRY_MS, 60_000);
  // Il ponte passa solo il nome del comando: i byte sono nello script, e solo quei due.
  assert.ok(PS1.includes("$ByteDelComando = @{ 'Pausa' = '~PP'; 'Ripresa' = '~PS' }"));
  assert.ok(PS1.includes("[ValidateSet('Pausa', 'Ripresa')][string]$Comando"));
  assert.ok(PS1.includes("if ($File) { throw 'Con -Azione Comando non si indica -File: comando non inviato.' }"));
  assert.doesNotMatch(PS1, /\^JUS'|~JU|~SD/, 'mai il blocco delle impostazioni nello script');
  // L'azione Invia rifiuta ancora i «~» nei file (riga identica al ponte 1.4.6).
  assert.ok(PS1.includes("  if ($text.Contains('~') -or $text -match '\\^(CC|CT|CD|JU|JS|DF|XF|DG|MT|MN|PR|LT|LH)') { throw 'Comando non ammesso nel file: invio rifiutato.' }"));
  assert.deepEqual(['inviata', 'rifiutata', 'non-raggiungibile', 'incerta', 'incerta'].map(String), [INVIATA, RIFIUTATA, NON_RAGG, INCERTO, { ok: false, message: 'ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: etichetta non tolta' }].map(commandOutcome));
});

test('powershellArgs: con Comando solo Pausa o Ripresa e mai -File; un nome fuori elenco non parte', () => {
  for (const command of ['Pausa', 'Ripresa']) {
    const args = powershellArgs({ action: 'Comando', queue: 'TERMICO PROVA', file: 'C:/x/etichetta.zpl', waitMs: 15_000, command });
    const after = args.slice(args.indexOf('-Azione'));
    assert.deepEqual(after, ['-Azione', 'Comando', '-Coda', 'TERMICO PROVA', '-Comando', command, '-AttesaSecondi', '15']);
    assert.ok(!after.includes('-File'), 'mai -File con Comando');
  }
  for (const command of ['~PP', 'Stato', undefined, 'pausa ; calc']) assert.throws(() => powershellArgs({ action: 'Comando', queue: 'TERMICO PROVA', command }), /non ammesso/);
  const invia = powershellArgs({ action: 'Invia', queue: 'TERMICO PROVA', file: 'C:/x/e.zpl', waitMs: 15_000, command: 'Pausa' });
  assert.ok(!invia.includes('-Comando'), 'con Invia nessun comando');
});

test('chiave: predefinita spenta; non booleana = spenta con AVVISO, la stampa resta accesa', () => {
  const base = { mode: 'automatica', templatesDir: 'C:/x', queue: 'TERMICO PROVA' };
  assert.equal(validatePrinter(base).lastLabelStop, false);
  assert.equal(validatePrinter({ ...base, lastLabelStop: true }).lastLabelStop, true);
  for (const value of ['true', 1, 'si', null, {}]) {
    const p = validatePrinter({ ...base, lastLabelStop: value });
    assert.deepEqual([p.mode, p.lastLabelStop], ['automatica', false], String(value));
    assert.match(p.warning, /printer\.lastLabelStop non è true o false/);
  }
  assert.equal(validatePrinter({ ...base, lastLabelStop: false }).warning, undefined);
  assert.deepEqual(validatePrinter({ mode: 'spenta', lastLabelStop: 'si' }).mode, 'spenta');
});

test('chiave spenta: nessun comando, nessuna capability, halt null; con la chiave capability solo in automatica con la coda', async t => {
  for (const key of [false, 'assente']) {
    const b = bench(t, { key });
    await b.read(session('A', job('A', 1)), null);
    await b.read(session('A', null), stopOf('A'));
    await b.read(session('B', job('B', 1)), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
    assert.deepEqual(b.calls, ['Invia A:1', 'Invia B:1'], 'invii come il ponte 1.4.6, nessun comando');
    assert.equal(b.halt(), null); assert.ok('halt' in b.p.status(), 'printer.halt sempre presente');
    assert.equal(b.p.haltCapable(), false);
  }
  assert.equal(bench(t).p.haltCapable(), true);
  assert.equal(bench(t, { mode: 'anteprima' }).p.haltCapable(), false);
});

test('stop di A con A attiva: ~PP; in-corso (senza segno) poi in-pausa con pausedSince in ora del server', async t => {
  const b = bench(t);
  await b.read(session('A', job('A', 1)), null);
  b.clock.t += 5_000;
  b.p.offer(session('A', null), iso(b.clock.t + 3_000), stopOf('A')); // ora del gestionale 3 s avanti
  // Il ~PP parte subito (coda vuota): in-corso, segno messo prima dell'invio, pausedSince ancora null.
  const before = b.halt();
  assert.deepEqual([before.state, before.pausedSince, b.store.getState('labelHalt').mark, b.store.getState('labelHalt').inFlight], ['in-corso', null, true, 'Pausa']);
  await b.settle();
  const h = b.halt();
  assert.deepEqual(Object.keys(h), ['stopId', 'sessionId', 'state', 'cause', 'at', 'pausedSince', 'message']);
  assert.deepEqual([h.stopId, h.sessionId, h.state, h.cause], ['A:u1', 'A', 'in-pausa', null]);
  assert.equal(h.pausedSince, iso(b.clock.t + 3_000)); assert.equal(b.store.getState('labelHalt').mark, true);
  assert.deepEqual(b.calls, ['Invia A:1', 'Comando Pausa']);
  await b.read(session('A', null), stopOf('A'));
  assert.equal(b.calls.length, 2, 'stesso stop letto di nuovo: nessun secondo ~PP');
});

test('stop di A e B attiva nella stessa lettura: ~PP, etichetta di B, ~PS; un secondo invio di B non manda un altro ~PS', async t => {
  const b = bench(t);
  await b.read(session('A', job('A', 1)), null);
  await b.read(session('B', job('B', 1)), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  assert.deepEqual(b.calls, ['Invia A:1', 'Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
  const h = b.halt();
  assert.deepEqual([h.state, h.cause, h.pausedSince, b.store.getState('labelHalt').mark], ['ripresa', null, null, false]);
  await b.read(session('B', job('B', 2)), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  assert.deepEqual(b.calls.slice(4), ['Invia B:2'], 'segno cancellato: nessun altro ~PS');
});

test('stop visto per la prima volta dopo CHIUDI (activeSession null): ~PP subito, poi etichetta di B e ~PS', async t => {
  const b = bench(t);
  await b.read(session('A', job('A', 1)), null);
  await b.read(null, stopOf('A'));
  assert.deepEqual(b.calls, ['Invia A:1', 'Comando Pausa']);
  assert.equal(b.halt().state, 'in-pausa');
  await b.read(null, stopOf('A'));
  assert.deepEqual(b.calls, ['Invia A:1', 'Comando Pausa'], 'nessun secondo ~PP alla lettura dopo');
  await b.read(session('B', job('B', 1)), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  assert.deepEqual(b.calls, ['Invia A:1', 'Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
  assert.equal(b.halt().state, 'ripresa');
});

test('etichetta di B già «inviata» (stato del ponte costruito): superata, nessun comando; viene prima della scadenza', async t => {
  for (const expired of [false, true]) {
    const store = memoryStore();
    // Ponte appena aggiornato: l'etichetta di B nei fatti solo come ultima etichetta salvata dal ponte di prima.
    store.setState('labelLastJob', { id: 'B:1', at: iso(T0), result: 'inviata', message: null, lotText: '261214', ident: '1/B' });
    store.setState('labelJobsDone', ['B:1']);
    const b = bench(t, { store });
    await b.read(session('B', job('B', 1)), stopOf('A', expired ? { notAfter: iso(T0 - 1) } : {}));
    assert.deepEqual(b.calls, [], expired ? 'scaduto ma B già inviata' : 'non scaduto');
    assert.equal(b.halt().state, 'superata');
    assert.equal(b.store.getState('labelHalt').mark, false);
  }
});

test('stop scaduto: non-eseguita con ALLARME e nessun comando, anche con B attiva; poi B inviata = ferma-a-mano (etichetta-partita)', async t => {
  const b = bench(t);
  await b.read(session('A', null), stopOf('A', { notAfter: iso(T0 - 1_000) }));
  assert.equal(b.halt().state, 'non-eseguita'); assert.deepEqual(b.calls, []);
  assert.match(alarms(b).join('\n'), /A:u1 non eseguita: richiesta letta dopo la scadenza/);
  const c = bench(t);
  await c.read(session('B', job('B', 1)), stopOf('A', { notAfter: iso(T0 - 1_000) }));
  assert.deepEqual(c.calls, ['Invia B:1'], 'nessun comando, l’etichetta di B parte come sempre');
  assert.deepEqual([c.halt().state, c.halt().cause], ['ferma-a-mano', 'etichetta-partita']);
});

test('ricontrollo prima del ~PP: stop durante un invio = ~PP dopo l’invio; B avviata mentre il ~PP è in coda = ~PP, B, ~PS; etichetta di A in attesa scartata', async t => {
  const b = bench(t);
  const releaseA1 = b.hold('Invia');
  b.p.offer(session('A', job('A', 1)), iso(T0), null);
  await b.calledTimes(1);
  b.p.offer(session('A', job('A', 2)), iso(T0), null); // IDENT. nuovo di A, in attesa dietro l'invio lento
  b.p.offer(session('A', null), iso(T0), stopOf('A'));
  assert.deepEqual(b.p.queue.map(q => q.command ?? q.job.id), ['Pausa'], 'etichetta A:2 in attesa scartata prima del ~PP');
  b.p.offer(session('B', job('B', 1)), iso(T0), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  assert.equal(b.halt().state, 'in-corso');
  releaseA1(); await b.settle();
  assert.deepEqual(b.calls, ['Invia A:1', 'Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
  assert.equal(b.halt().state, 'ripresa');
  assert.match(b.logs.join('\n'), /Etichetta A:2 in attesa scartata/);
});

test('ricontrollo prima del ~PP: etichetta di B già uscita prima del suo turno = superata, nessun comando', async t => {
  const b = bench(t);
  const releaseA1 = b.hold('Invia');
  b.p.offer(session('A', job('A', 1)), iso(T0), null);
  await b.calledTimes(1);
  b.p.offer(session('B', job('B', 1)), iso(T0), null);   // B in coda prima di vedere lo stop
  b.p.offer(session('B', job('B', 1)), iso(T0), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  releaseA1(); await b.settle();
  assert.deepEqual(b.calls, ['Invia A:1', 'Invia B:1']);
  assert.deepEqual([b.halt().state, b.store.getState('labelHalt').mark], ['superata', false]);
});

test('esito del ~PP: NON RAGGIUNGIBILE o RIFIUTATA = non-eseguita senza segno; ESITO INCERTO = incerta con segno, poi ripresa come in-pausa', async t => {
  for (const reply of [NON_RAGG, RIFIUTATA]) {
    const b = bench(t);
    b.replies.Comando.push(reply);
    await b.read(session('A', null), stopOf('A'));
    assert.deepEqual([b.halt().state, b.halt().pausedSince, b.store.getState('labelHalt').mark], ['non-eseguita', null, false]);
    await b.read(session('B', job('B', 1)), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
    assert.deepEqual(b.calls, ['Comando Pausa', 'Invia B:1'], 'nessun ~PS senza segno');
    assert.deepEqual([b.halt().state, b.halt().cause], ['ferma-a-mano', 'etichetta-partita']);
  }
  const b = bench(t);
  b.replies.Comando.push(INCERTO);
  await b.read(session('A', null), stopOf('A'));
  assert.deepEqual([b.halt().state, b.store.getState('labelHalt').mark], ['incerta', true]);
  assert.ok(b.halt().pausedSince, 'pausedSince anche con esito incerto');
  await b.read(session('B', job('B', 1)), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  assert.deepEqual(b.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
  assert.equal(b.halt().state, 'ripresa');
});

test('ripresa: ~PS al primo «inviata» dopo dei RIFIUTATA (un solo ~PS); ~PS non riuscito = ripresa-mancata (ripresa-non-riuscita)', async t => {
  const b = bench(t);
  await b.read(session('A', null), stopOf('A'));
  b.replies.Invia.push(RIFIUTATA, RIFIUTATA);
  const next = stopOf('A', { next: { sessionId: 'B', source: 'device' } });
  for (let i = 0; i < 3; i++) { b.clock.m += 10_000; await b.read(session('B', job('B', 1)), next); if (i < 2) assert.equal(b.halt().state, 'in-pausa', 'mentre si riprova resta in pausa'); }
  assert.deepEqual(b.calls, ['Comando Pausa', 'Invia B:1', 'Invia B:1', 'Invia B:1', 'Comando Ripresa']);
  assert.equal(b.halt().state, 'ripresa');
  const c = bench(t);
  await c.read(session('A', null), stopOf('A'));
  c.replies.Comando.push(RIFIUTATA);
  await c.read(session('B', job('B', 1)), next);
  assert.deepEqual([c.halt().state, c.halt().cause, c.store.getState('labelHalt').mark], ['ripresa-mancata', 'ripresa-non-riuscita', false]);
  await c.read(session('B', job('B', 2)), next);
  assert.deepEqual(c.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa', 'Invia B:2'], 'nessun altro ~PS');
});

test('ripresa-mancata (etichetta-non-partita): esito incerto di B, oppure 60 s di tentativi (orologio mono, anche senza letture)', async t => {
  const next = stopOf('A', { next: { sessionId: 'B', source: 'device' } });
  const a = bench(t);
  await a.read(session('A', null), stopOf('A'));
  a.replies.Invia.push(INCERTO);
  await a.read(session('B', job('B', 1)), next);
  assert.deepEqual([a.halt().state, a.halt().cause], ['ripresa-mancata', 'etichetta-non-partita']);
  assert.deepEqual(a.calls, ['Comando Pausa', 'Invia B:1']);
  // 60 s di RIFIUTATA, con l'orologio del PC che torna indietro: conta l'orologio mono.
  const b = bench(t);
  await b.read(session('A', null), stopOf('A'));
  b.replies.Invia.push(...Array(8).fill(RIFIUTATA));
  for (let i = 0; i < 6; i++) { b.clock.m += 10_000; b.clock.t -= 60_000; await b.read(session('B', job('B', 1)), next); }
  assert.equal(b.halt().state, 'in-pausa', '50 s: ancora in pausa');
  b.clock.m += 10_001; await b.read(session('B', job('B', 1)), next);
  assert.deepEqual([b.halt().state, b.halt().cause], ['ripresa-mancata', 'etichetta-non-partita']);
  b.replies.Invia.length = 0;
  await b.read(session('B', job('B', 1)), next);
  assert.equal(b.calls.at(-1), 'Invia B:1', 'B riesce dopo'); assert.ok(!b.calls.includes('Comando Ripresa'), 'nessun ~PS più tardi');
  // Gestionale giù dopo il primo rifiuto: decide tick().
  const c = bench(t);
  await c.read(session('A', null), stopOf('A'));
  c.replies.Invia.push(RIFIUTATA);
  await c.read(session('B', job('B', 1)), next);
  c.clock.m += RESUME_TRY_MS - 1; c.p.tick(); await c.settle();
  assert.equal(c.halt().state, 'in-pausa');
  c.clock.m += 1; c.p.tick(); await c.settle();
  assert.equal(c.halt().state, 'ripresa-mancata');
});

test('lavorazione dopo senza invio (manuale, oppure da contapezzi senza etichetta): ferma-a-mano (senza-invio), mai ~PS più tardi', async t => {
  const a = bench(t);
  await a.read(session('A', null), stopOf('A'));
  await a.read(null, stopOf('A', { next: { sessionId: 'M', source: 'manual' } }));
  assert.deepEqual([a.halt().state, a.halt().cause, a.store.getState('labelHalt').mark], ['ferma-a-mano', 'senza-invio', false]);
  await a.read(session('C', job('C', 1)), stopOf('A', { next: { sessionId: 'M', source: 'manual' } }));
  assert.deepEqual(a.calls, ['Comando Pausa', 'Invia C:1'], 'C con la stampa automatica più tardi: nessun ~PS');
  const b = bench(t);
  await b.read(session('A', null), stopOf('A'));
  await b.read(session('B', null), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  assert.deepEqual([b.halt().state, b.halt().cause], ['ferma-a-mano', 'senza-invio']);
  // Stop non eseguito e lavorazione dopo manuale: ferma-a-mano (E3, primo testo).
  const c = bench(t);
  await c.read(null, stopOf('A', { notAfter: iso(T0 - 1), next: { sessionId: 'M', source: 'manual' } }));
  assert.deepEqual([c.halt().state, c.halt().cause], ['ferma-a-mano', 'senza-invio']);
});

test('Annulla: ~PP in coda tolto; ~PP in invio = si aspetta poi ~PS; con il segno ~PS (annullata, ripresa-inviata); non-eseguita senza comando', async t => {
  // 1. ~PP ancora in coda (dietro un invio lento).
  const a = bench(t);
  const release = a.hold('Invia');
  a.p.offer(session('A', job('A', 1)), iso(T0), null);
  await a.calledTimes(1);
  a.p.offer(session('A', null), iso(T0), stopOf('A'));
  a.p.offer(session('A', null), iso(T0), stopOf('A', { cancelled: true }));
  release(); await a.settle();
  assert.deepEqual(a.calls, ['Invia A:1']);
  assert.deepEqual([a.halt().state, a.halt().cause], ['annullata', 'senza-comando']);
  // 2. ~PP in invio: si aspetta l'esito, poi ~PS.
  const b = bench(t);
  const releasePP = b.hold('Comando');
  b.p.offer(session('A', null), iso(T0), stopOf('A'));
  await b.calledTimes(1);
  b.p.offer(session('A', null), iso(T0), stopOf('A', { cancelled: true }));
  releasePP(); await b.settle();
  assert.deepEqual(b.calls, ['Comando Pausa', 'Comando Ripresa']);
  assert.deepEqual([b.halt().state, b.halt().cause, b.halt().pausedSince], ['annullata', 'ripresa-inviata', null]);
  // 3. Con il segno, senza invio da fare: ~PS senza etichetta nuova.
  const c = bench(t);
  await c.read(session('A', null), stopOf('A'));
  await c.read(session('A', null), stopOf('A', { cancelled: true }));
  assert.deepEqual(c.calls, ['Comando Pausa', 'Comando Ripresa']);
  assert.deepEqual([c.halt().state, c.halt().cause], ['annullata', 'ripresa-inviata']);
  // 4. non-eseguita: annullata senza comando.
  const d = bench(t);
  await d.read(session('A', null), stopOf('A', { notAfter: iso(T0 - 1) }));
  await d.read(session('A', null), stopOf('A', { notAfter: iso(T0 - 1), cancelled: true }));
  assert.deepEqual(d.calls, []);
  assert.deepEqual([d.halt().state, d.halt().cause], ['annullata', 'senza-comando']);
  // ~PS di Annulla non riuscito: ripresa-mancata.
  const e = bench(t);
  await e.read(session('A', null), stopOf('A'));
  e.replies.Comando.push(NON_RAGG);
  await e.read(session('A', null), stopOf('A', { cancelled: true }));
  assert.deepEqual([e.halt().state, e.halt().cause], ['ripresa-mancata', 'ripresa-non-riuscita']);
});

test('Annulla con l’invio «ident» nella stessa lettura: prima l’etichetta col nuovo IDENT., poi ~PS; invio non riuscito = ripresa-mancata', async t => {
  const b = bench(t);
  await b.read(session('A', job('A', 1)), null);
  await b.read(session('A', null), stopOf('A'));
  await b.read(session('A', job('A', 2, '2/A')), stopOf('A', { cancelled: true }));
  assert.deepEqual(b.calls, ['Invia A:1', 'Comando Pausa', 'Invia A:2', 'Comando Ripresa']);
  assert.deepEqual([b.halt().state, b.halt().cause], ['annullata', 'ripresa-inviata']);
  const c = bench(t);
  await c.read(session('A', null), stopOf('A'));
  c.replies.Invia.push(NON_RAGG);
  await c.read(session('A', job('A', 2, '2/A')), stopOf('A', { cancelled: true }));
  assert.deepEqual(c.calls, ['Comando Pausa', 'Invia A:2']);
  assert.deepEqual([c.halt().state, c.halt().cause], ['ripresa-mancata', 'etichetta-non-partita']);
});

test('decisione 3: stop già annullato quando il ponte lo vede per la prima volta = annullata (senza-comando), nessun comando', async t => {
  const b = bench(t);
  await b.read(session('A', null), stopOf('A', { cancelled: true }));
  assert.deepEqual(b.calls, []);
  assert.deepEqual([b.halt().stopId, b.halt().state, b.halt().cause], ['A:u1', 'annullata', 'senza-comando']);
});

test('memoria: riavvio in pausa = ALLARME «Zebra in pausa dal …», nessun secondo ~PP, ripresa con B; comando interrotto = incerta', async t => {
  const b = bench(t);
  await b.read(session('A', null), stopOf('A'));
  b.restart();
  assert.equal(b.halt().state, 'in-pausa');
  assert.ok(alarms(b).some(l => /^ALLARME Zebra in pausa dal 14\/12\/2026 10:00 per "Ultima etichetta": riparte al primo invio di un altro prodotto\.$/.test(l)), alarms(b).join('\n'));
  await b.read(session('A', null), stopOf('A'));
  await b.read(session('B', job('B', 1)), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  assert.deepEqual(b.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa'], 'un solo ~PP anche dopo il riavvio');
  // ~PP interrotto dalla chiusura del ponte.
  const c = bench(t);
  c.hold('Comando');
  c.p.offer(session('A', null), iso(T0), stopOf('A'));
  await c.calledTimes(1);
  c.restart();
  assert.deepEqual([c.halt().state, c.store.getState('labelHalt').mark], ['incerta', true]);
  assert.ok(c.halt().pausedSince);
  assert.match(alarms(c).join('\n'), /comando di pausa interrotto dalla chiusura del ponte/);
  await c.read(session('A', null), stopOf('A'));
  assert.deepEqual(c.calls, ['Comando Pausa'], 'nessun secondo ~PP');
  // ~PS interrotto: ripresa-mancata (ripresa-non-riuscita), mai un secondo ~PS.
  const d = bench(t);
  await d.read(session('A', null), stopOf('A'));
  d.hold('Comando');
  d.p.offer(session('B', job('B', 1)), iso(T0), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  await d.calledTimes(3);
  d.restart();
  assert.deepEqual([d.halt().state, d.halt().cause], ['ripresa-mancata', 'ripresa-non-riuscita']);
  await d.read(session('B', job('B', 2)), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  assert.deepEqual(d.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa', 'Invia B:2']);
});

test('~PS dovuto ma perso con l’arresto (drain): rimesso in coda in testa alla prima lettura dopo il riavvio', async t => {
  const b = bench(t);
  await b.read(session('A', null), stopOf('A'));
  // Stato salvato come dopo un arresto tra l'esito di B e la partenza del ~PS.
  const h = b.store.getState('labelHalt');
  b.store.setState('labelHalt', { ...h, owed: 'Ripresa' });
  b.store.setState('labelSentSessions', ['B']);
  b.restart();
  assert.equal(b.halt().state, 'in-pausa');
  await b.read(session('B', job('B', 1)), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  assert.deepEqual(b.calls, ['Comando Pausa', 'Comando Ripresa', 'Invia B:1'], '~PS rimesso in coda prima di altro');
  assert.equal(b.halt().state, 'ripresa');
});

test('un errore della pausa non ferma l’invio dell’etichetta (e non lancia nel ciclo)', async t => {
  const b = bench(t);
  const original = b.store.setState;
  b.store.setState = (k, v) => { if (k === 'labelHalt') throw new Error('disco PROVA pieno'); return original(k, v); };
  assert.doesNotThrow(() => b.p.offer(session('B', job('B', 1)), iso(T0), stopOf('A')));
  await b.settle();
  assert.deepEqual(b.calls, ['Invia B:1']);
  assert.match(b.logs.join('\n'), /ERRORE «Ultima etichetta»: disco PROVA pieno/);
  assert.doesNotThrow(() => b.p.tick());
});

test('riavvio con il ~PP in invio e Annulla già letto: alla prima lettura ~PS e annullata (l’annullamento non si perde)', async t => {
  const b = bench(t);
  b.hold('Comando');
  b.p.offer(session('A', null), iso(T0), stopOf('A'));
  await b.calledTimes(1);
  b.p.offer(session('A', null), iso(T0), stopOf('A', { cancelled: true }));
  assert.deepEqual([b.store.getState('labelHalt').inFlight, b.store.getState('labelHalt').cancelSeen], ['Pausa', true]);
  b.restart();
  assert.deepEqual([b.halt().state, b.store.getState('labelHalt').mark], ['incerta', true]);
  b.clock.t += 10_000;
  await b.read(session('A', null), stopOf('A', { cancelled: true }));
  assert.deepEqual(b.calls, ['Comando Pausa', 'Comando Ripresa']);
  assert.deepEqual([b.halt().state, b.halt().cause], ['annullata', 'ripresa-inviata']);
});

test('Annulla con l’invio «ident» superato prima di partire: la pausa ha sempre un’uscita', async t => {
  const cancelled = stopOf('A', { cancelled: true });
  const nextB = { ...cancelled, next: { sessionId: 'B', source: 'device' } };
  // 1. A:2 in coda dietro un controllo di stato lento, poi CHIUDI di A e avvio di B: A:2 superata senza uscire dal ponte,
  //    quindi nella Zebra in pausa non c'è un'etichetta di A. Vale la regola normale: B:1, poi ~PS (ripresa), un solo ~PS.
  const b = bench(t);
  await b.read(session('A', job('A', 1)), null);
  await b.read(session('A', null), stopOf('A'));
  const releaseStato = b.hold('Stato');
  b.p.lastStatusAt = -Infinity; b.p.tick();
  assert.ok(b.p.checking);
  b.clock.t += 5_000; b.p.offer(session('A', job('A', 2, '2/A')), iso(b.clock.t), cancelled);
  assert.equal(b.store.getState('labelHalt').waitFor, 'A');
  b.clock.t += 10_000; b.p.offer(null, iso(b.clock.t), cancelled);
  b.clock.t += 10_000; b.p.offer(session('B', job('B', 1)), iso(b.clock.t), nextB);
  releaseStato({ ok: true, message: 'PRONTA' });
  await b.settle();
  assert.deepEqual(b.calls, ['Invia A:1', 'Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
  assert.deepEqual([b.halt().state, b.halt().cause, b.store.getState('labelHalt').mark], ['ripresa', null, false]);
  assert.ok(b.logs.some(l => l.startsWith('INFO') && l.includes('etichetta A:2 non mandata') && l.includes('Vale la ripresa normale')));
  for (let i = 0; i < 6; i++) { b.clock.t += 10_000; b.clock.m += 10_000; b.p.tick(); await b.read(session('B', job('B', 1)), nextB); }
  assert.deepEqual(b.calls, ['Invia A:1', 'Comando Pausa', 'Invia B:1', 'Comando Ripresa'], 'un solo ~PS');
  // 1b. Come 1, ma dopo CHIUDI nessuna lavorazione: in pausa (senza E2) finché non parte B; poi B:1 e ~PS. Con B manuale:
  //     ferma-a-mano (senza-invio), nessun ~PS.
  for (const manual of [false, true]) {
    const f = bench(t);
    await f.read(session('A', null), stopOf('A'));
    const rel = f.hold('Stato');
    f.p.lastStatusAt = -Infinity; f.p.tick();
    f.p.offer(session('A', job('A', 2, '2/A')), iso(f.clock.t), cancelled);
    f.clock.t += 10_000; f.p.offer(null, iso(f.clock.t), manual ? { ...cancelled, next: { sessionId: 'M', source: 'manual' } } : cancelled);
    rel({ ok: true, message: 'PRONTA' });
    await f.settle();
    assert.deepEqual(f.calls, ['Comando Pausa']);
    if (manual) { assert.deepEqual([f.halt().state, f.halt().cause, f.store.getState('labelHalt').mark], ['ferma-a-mano', 'senza-invio', false]); continue; }
    assert.deepEqual([f.halt().state, f.store.getState('labelHalt').mark, f.store.getState('labelHalt').waitFor], ['in-pausa', true, null]);
    for (let i = 0; i < 7; i++) { f.clock.t += 10_000; f.clock.m += 10_000; f.p.tick(); await f.read(null, cancelled); }
    assert.deepEqual([f.calls, f.halt().state], [['Comando Pausa'], 'in-pausa']);
    await f.read(session('B', job('B', 1)), nextB);
    assert.deepEqual(f.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
    assert.deepEqual([f.halt().state, f.halt().cause], ['ripresa', null]);
  }
  // 2. Stampa spenta con A ancora attiva (la GET non ha più l'invio): A:2 superata, A senza invii = ~PS senza etichetta nuova.
  const c = bench(t);
  await c.read(session('A', null), stopOf('A'));
  const release2 = c.hold('Stato');
  c.p.lastStatusAt = -Infinity; c.p.tick();
  c.p.offer(session('A', job('A', 2, '2/A')), iso(c.clock.t), cancelled);
  c.clock.t += 10_000; c.p.offer(session('A', null), iso(c.clock.t), cancelled);
  release2({ ok: true, message: 'PRONTA' });
  await c.settle();
  assert.deepEqual(c.calls, ['Comando Pausa', 'Comando Ripresa']);
  assert.deepEqual([c.halt().state, c.halt().cause], ['annullata', 'ripresa-inviata']);
  // 3. Ponte riavviato durante l'invio di A:2 (forse nella Zebra in pausa) e A già chiusa alla prima lettura: E2, nessun ~PS:
  //    un ~PS dopo B:1 potrebbe far uscire A:2 su un cartone di B.
  const d = bench(t);
  await d.read(session('A', null), stopOf('A'));
  d.hold('Invia');
  d.p.offer(session('A', job('A', 2, '2/A')), iso(d.clock.t), cancelled);
  await d.calledTimes(2);
  d.restart();
  d.clock.t += 70_000;
  await d.read(session('B', job('B', 1)), nextB);
  assert.deepEqual(d.calls, ['Comando Pausa', 'Invia A:2', 'Invia B:1']);
  assert.deepEqual([d.halt().state, d.halt().cause], ['ripresa-mancata', 'etichetta-non-partita']);
  // 4. Senza Annulla una B:1 superata da B:2 (nuovo IDENT.) non cambia niente: ~PS dopo B:2.
  const e = bench(t);
  await e.read(session('A', null), stopOf('A'));
  const release4 = e.hold('Stato');
  e.p.lastStatusAt = -Infinity; e.p.tick();
  e.p.offer(session('B', job('B', 1)), iso(e.clock.t), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  e.clock.t += 10_000; e.p.offer(session('B', job('B', 2, '2/B')), iso(e.clock.t), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  release4({ ok: true, message: 'PRONTA' });
  await e.settle();
  assert.deepEqual(e.calls, ['Comando Pausa', 'Invia B:2', 'Comando Ripresa']);
  assert.equal(e.halt().state, 'ripresa');
});

test('Annulla senza cambio di IDENT. con l’ultimo invio di A mai partito e ormai scaduto: ~PS senza etichetta nuova', async t => {
  const b = bench(t);
  b.replies.Invia.push(RIFIUTATA);
  await b.read(session('A', job('A', 1)), null);
  await b.read(session('A', null), stopOf('A', { notAfter: iso(T0 + 3_600_000) }));
  b.clock.t += 11 * 60_000;
  await b.read(session('A', job('A', 1)), stopOf('A', { notAfter: iso(T0 + 3_600_000), cancelled: true }));
  assert.deepEqual(b.calls, ['Invia A:1', 'Comando Pausa', 'Comando Ripresa']);
  assert.deepEqual([b.halt().state, b.halt().cause], ['annullata', 'ripresa-inviata']);
});

test('uno stop nuovo nello stesso stato del precedente ha la sua ora (at)', async t => {
  const b = bench(t);
  await b.read(session('A', null), stopOf('A', { cancelled: true }));
  assert.equal(b.halt().at, iso(T0));
  b.clock.t += 3_600_000;
  await b.read(session('C', null), { id: 'C:u1', sessionId: 'C', at: iso(b.clock.t), notAfter: iso(b.clock.t + 120_000), cancelled: true, next: null });
  assert.deepEqual([b.halt().stopId, b.halt().state, b.halt().at], ['C:u1', 'annullata', iso(T0 + 3_600_000)]);
});

test('errore della pausa nel ricontrollo prima del ~PP: nessun comando, l’etichetta di B parte subito, stato non appeso', async t => {
  const store = memoryStore();
  const original = store.setState; let armed = true;
  store.setState = (k, v) => { if (armed && k === 'labelHalt' && v?.inFlight === 'Pausa') { armed = false; throw new Error('disco PROVA pieno'); } return original(k, v); };
  const b = bench(t, { store });
  await b.read(session('B', job('B', 1)), stopOf('A'));
  assert.deepEqual(b.calls, ['Invia B:1'], 'nessun ~PP, e B parte nello stesso giro senza aspettare un controllo di stato');
  assert.deepEqual(b.p.queue, []);
  assert.match(b.logs.join('\n'), /ERRORE «Ultima etichetta»: disco PROVA pieno/);
  // Il ~PP non è partito (non-eseguita), poi l'etichetta di B è uscita senza pausa del ponte: ferma-a-mano, mai in-corso.
  assert.deepEqual([b.halt().state, b.halt().cause, b.store.getState('labelHalt').mark], ['ferma-a-mano', 'etichetta-partita', false]);
});

test('errore della pausa nel ricontrollo prima del ~PS: nessun ~PS, ripresa-mancata (la ripresa la fa una persona), la coda va avanti', async t => {
  const store = memoryStore();
  const original = store.setState; let armed = true;
  store.setState = (k, v) => { if (armed && k === 'labelHalt' && v?.inFlight === 'Ripresa') { armed = false; throw new Error('disco PROVA pieno'); } return original(k, v); };
  const b = bench(t, { store });
  await b.read(session('A', null), stopOf('A'));
  await b.read(session('B', job('B', 1)), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  assert.deepEqual(b.calls, ['Comando Pausa', 'Invia B:1']);
  assert.deepEqual([b.halt().state, b.halt().cause, b.store.getState('labelHalt').mark], ['ripresa-mancata', 'ripresa-non-riuscita', false]);
  await b.read(session('B', job('B', 2)), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  assert.deepEqual(b.calls, ['Comando Pausa', 'Invia B:1', 'Invia B:2'], 'la coda va avanti, mai un ~PS più tardi');
});

test('Annulla letto per la prima volta con A già chiusa: vale la regola normale di ripresa, non quella di Annulla', async t => {
  const first = stopOf('A');
  const cancelledTo = next => stopOf('A', { cancelled: true, next });
  const viaB = cancelledTo({ sessionId: 'B', source: 'device' });
  const viaM = cancelledTo({ sessionId: 'M', source: 'manual' });
  const raw = b => b.store.getState('labelHalt');
  // 1. B attiva con il suo invio: ~PS solo dopo l'etichetta di B, stato ripresa (non annullata).
  const a = bench(t);
  await a.read(session('A', null), first);
  a.clock.t += 10_000;
  await a.read(session('B', job('B', 1)), viaB);
  assert.deepEqual(a.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
  assert.deepEqual([a.halt().state, a.halt().cause, raw(a).mark, raw(a).waitFor], ['ripresa', null, false, null]);
  // 1b. Con dei RIFIUTATA di B prima: si resta in-pausa e il ~PS parte al primo «inviata».
  const a2 = bench(t);
  await a2.read(session('A', null), first);
  a2.replies.Invia.push(RIFIUTATA);
  a2.clock.m += 10_000; await a2.read(session('B', job('B', 1)), viaB);
  assert.deepEqual([a2.halt().state, a2.calls], ['in-pausa', ['Comando Pausa', 'Invia B:1']]);
  a2.clock.m += 10_000; await a2.read(session('B', job('B', 1)), viaB);
  assert.deepEqual(a2.calls, ['Comando Pausa', 'Invia B:1', 'Invia B:1', 'Comando Ripresa']);
  assert.equal(a2.halt().state, 'ripresa');
  // 1c. 60 s di RIFIUTATA: ripresa-mancata (etichetta-non-partita), mai ~PS.
  const a3 = bench(t);
  await a3.read(session('A', null), first);
  a3.replies.Invia.push(...Array(8).fill(RIFIUTATA));
  for (let i = 0; i < 7; i++) { a3.clock.m += 10_001; await a3.read(session('B', job('B', 1)), viaB); }
  assert.deepEqual([a3.halt().state, a3.halt().cause, raw(a3).mark], ['ripresa-mancata', 'etichetta-non-partita', false]);
  assert.ok(!a3.calls.includes('Comando Ripresa'));
  // 2. Lavorazione dopo manuale (activeSession null, next manual) o da contapezzi senza invio: ferma-a-mano, nessun ~PS.
  for (const [s, stop] of [[null, viaM], [session('B', null), viaB]]) {
    const m = bench(t);
    await m.read(session('A', null), first);
    m.clock.t += 10_000;
    await m.read(s, stop);
    assert.deepEqual(m.calls, ['Comando Pausa'], 'nessun ~PS');
    assert.deepEqual([m.halt().state, m.halt().cause, raw(m).mark], ['ferma-a-mano', 'senza-invio', false]);
    await m.read(session('C', job('C', 1)), stop);
    assert.deepEqual(m.calls, ['Comando Pausa', 'Invia C:1'], 'C con la stampa automatica più tardi: nessun ~PS');
  }
  // 3. Nessuna lavorazione attiva: resta in-pausa con il segno (anche oltre 60 s), poi B con invio = ripresa.
  const n = bench(t);
  await n.read(session('A', null), first);
  for (let i = 0; i < 8; i++) { n.clock.t += 10_000; n.clock.m += 10_000; n.p.tick(); await n.read(null, cancelledTo(null)); }
  assert.deepEqual(n.calls, ['Comando Pausa'], 'nessun ~PS senza la lavorazione dopo');
  assert.deepEqual([n.halt().state, raw(n).mark], ['in-pausa', true]);
  await n.read(session('B', job('B', 1)), viaB);
  assert.deepEqual(n.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
  assert.deepEqual([n.halt().state, n.halt().cause], ['ripresa', null]);
});

test('Annulla con A già chiusa anche dopo l’attesa del ~PP, dopo un riavvio, con esito incerto o con ~PS già dovuto', async t => {
  const viaB = stopOf('A', { cancelled: true, next: { sessionId: 'B', source: 'device' } });
  // ~PP in invio quando arriva la prima lettura con Annulla e B attiva: si aspetta l'esito, poi B e ~PS (ripresa).
  const a = bench(t);
  const releasePP = a.hold('Comando');
  a.p.offer(session('A', null), iso(T0), stopOf('A'));
  await a.calledTimes(1);
  a.p.offer(session('B', job('B', 1)), iso(T0), viaB);
  releasePP(); await a.settle();
  assert.deepEqual(a.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
  assert.deepEqual([a.halt().state, a.halt().cause], ['ripresa', null]);
  // Riavvio con il ~PP in invio e Annulla già letto: alla prima lettura dopo, con B attiva, regola normale.
  const r = bench(t);
  r.hold('Comando');
  r.p.offer(session('A', null), iso(T0), stopOf('A'));
  await r.calledTimes(1);
  r.p.offer(session('A', null), iso(T0), stopOf('A', { cancelled: true }));
  r.restart();
  assert.equal(r.halt().state, 'incerta');
  r.clock.t += 10_000;
  await r.read(session('B', job('B', 1)), viaB);
  assert.deepEqual(r.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
  assert.deepEqual([r.halt().state, r.halt().cause], ['ripresa', null]);
  // Riavvio e lavorazione dopo manuale: ferma-a-mano, nessun ~PS.
  const r2 = bench(t);
  r2.hold('Comando');
  r2.p.offer(session('A', null), iso(T0), stopOf('A'));
  await r2.calledTimes(1);
  r2.p.offer(session('A', null), iso(T0), stopOf('A', { cancelled: true }));
  r2.restart();
  await r2.read(null, stopOf('A', { cancelled: true, next: { sessionId: 'M', source: 'manual' } }));
  assert.deepEqual(r2.calls, ['Comando Pausa']);
  assert.deepEqual([r2.halt().state, r2.halt().cause], ['ferma-a-mano', 'senza-invio']);
  // incerta (esito incerto del ~PP) vale come in-pausa: nessun ~PS senza B, poi ~PS dopo B.
  const u = bench(t);
  u.replies.Comando.push(INCERTO);
  await u.read(session('A', null), stopOf('A'));
  await u.read(null, stopOf('A', { cancelled: true }));
  assert.deepEqual([u.calls, u.halt().state], [['Comando Pausa'], 'incerta']);
  await u.read(session('B', job('B', 1)), viaB);
  assert.deepEqual(u.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
  assert.equal(u.halt().state, 'ripresa');
  // ~PS già dovuto per B quando si legge Annulla: il ~PS è la ripresa normale (ripresa, non annullata).
  const o = bench(t);
  await o.read(session('A', null), stopOf('A'));
  const releasePS = o.hold('Comando');
  o.p.offer(session('B', job('B', 1)), iso(T0), stopOf('A', { next: { sessionId: 'B', source: 'device' } }));
  await o.calledTimes(3);
  o.p.offer(session('B', job('B', 1)), iso(T0), viaB);
  releasePS(); await o.settle();
  assert.deepEqual(o.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
  assert.deepEqual([o.halt().state, o.halt().cause], ['ripresa', null]);
  // non-eseguita: Annulla vale annullata (senza-comando), qualunque lavorazione sia attiva; nessun comando.
  for (const [s, stop] of [[session('B', job('B', 1)), viaB], [null, stopOf('A', { cancelled: true })]]) {
    const d = bench(t);
    d.replies.Comando.push(NON_RAGG);
    await d.read(session('A', null), stopOf('A'));
    assert.equal(d.halt().state, 'non-eseguita');
    await d.read(s, stop);
    assert.ok(!d.calls.includes('Comando Ripresa'));
    assert.deepEqual([d.halt().state, d.halt().cause], ['annullata', 'senza-comando']);
  }
});

test('~PS di Annulla non ancora partito e una lettura con A chiusa: non parte, vale la regola normale (anche dopo un riavvio)', async t => {
  const cancelled = stopOf('A', { cancelled: true });
  const viaB = stopOf('A', { cancelled: true, next: { sessionId: 'B', source: 'device' } });
  const viaM = stopOf('A', { cancelled: true, next: { sessionId: 'M', source: 'manual' } });
  const raw = b => b.store.getState('labelHalt');
  const dropped = b => b.logs.some(l => l.startsWith('INFO') && l.includes('comando di ripresa di Annulla non mandato'));
  /** ~PP uscito, poi Annulla letto con A attiva mentre un controllo di stato lento tiene ferma la coda: ~PS di Annulla in coda. */
  const pausedThenCancelled = async () => {
    const b = bench(t);
    await b.read(session('A', null), stopOf('A'));
    const release = b.hold('Stato');
    b.p.lastStatusAt = -Infinity; b.p.tick();
    assert.ok(b.p.checking);
    b.p.offer(session('A', null), iso(b.clock.t), cancelled);
    assert.deepEqual([raw(b).owed, raw(b).cancelResume, b.p.queue.map(q => q.command)], ['Ripresa', true, ['Ripresa']]);
    return { b, release };
  };
  // Q1. Prima che il ~PS parta, una lettura mostra A chiusa e B con B:1: il ~PS di Annulla non parte; B:1, poi ~PS (ripresa).
  {
    const { b, release } = await pausedThenCancelled();
    b.clock.t += 10_000; b.p.offer(session('B', job('B', 1)), iso(b.clock.t), viaB);
    release({ ok: true, message: 'PRONTA' });
    await b.settle(); await b.calledTimes(3); await b.settle();
    assert.deepEqual(b.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa'], 'mai ~PS prima dell’etichetta di B');
    assert.deepEqual([b.halt().state, b.halt().cause, raw(b).mark, raw(b).cancelResume, raw(b).owed], ['ripresa', null, false, false, null]);
    assert.ok(dropped(b));
    await b.read(session('B', job('B', 2, '2/B')), viaB);
    assert.deepEqual(b.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa', 'Invia B:2'], 'un solo ~PS');
  }
  // Q1 con B manuale o senza invio: ferma-a-mano (senza-invio), nessun ~PS; con nessuna lavorazione: in pausa, poi B e ~PS.
  for (const [s, stop, end] of [[null, viaM, 'ferma-a-mano'], [session('B', null), viaB, 'ferma-a-mano'], [null, cancelled, 'in-pausa']]) {
    const { b, release } = await pausedThenCancelled();
    b.clock.t += 10_000; b.p.offer(s, iso(b.clock.t), stop);
    release({ ok: true, message: 'PRONTA' });
    await b.settle();
    assert.deepEqual(b.calls, ['Comando Pausa'], 'nessun ~PS');
    assert.ok(dropped(b));
    assert.deepEqual([b.halt().state, raw(b).owed, raw(b).cancelResume], [end, null, false]);
    if (end === 'ferma-a-mano') { assert.deepEqual([b.halt().cause, raw(b).mark], ['senza-invio', false]); continue; }
    assert.equal(raw(b).mark, true);
    await b.read(session('B', job('B', 1)), viaB);
    assert.deepEqual(b.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
    assert.deepEqual([b.halt().state, b.halt().cause], ['ripresa', null]);
  }
  // Regola 6 invariata: con A ancora attiva nell'ultima lettura il ~PS di Annulla parte (annullata, ripresa-inviata).
  {
    const { b, release } = await pausedThenCancelled();
    b.clock.t += 10_000; b.p.offer(session('A', null), iso(b.clock.t), cancelled);
    release({ ok: true, message: 'PRONTA' });
    await b.settle();
    assert.deepEqual(b.calls, ['Comando Pausa', 'Comando Ripresa']);
    assert.deepEqual([b.halt().state, b.halt().cause, raw(b).mark], ['annullata', 'ripresa-inviata', false]);
    assert.ok(!dropped(b));
  }
  // Q2. ~PS di Annulla dovuto e salvato, riavvio, prima lettura con B e B:1: il ~PS non torna in testa; B:1, poi ~PS.
  {
    const { b } = await pausedThenCancelled();
    b.restart();
    assert.deepEqual([b.halt().state, raw(b).owed, raw(b).cancelResume], ['in-pausa', 'Ripresa', true]);
    b.clock.t += 10_000;
    await b.read(session('B', job('B', 1)), viaB);
    await b.calledTimes(3); await b.settle();
    assert.deepEqual(b.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
    assert.deepEqual([b.halt().state, b.halt().cause, raw(b).mark], ['ripresa', null, false]);
    assert.ok(dropped(b));
  }
  // Q2b. Come Q2, ma la prima lettura dopo il riavvio non ha lavorazioni: nessun ~PS, resta in pausa con il segno (anche dopo
  //      un secondo riavvio); poi B con il suo invio: B:1 e ~PS (ripresa).
  {
    const { b } = await pausedThenCancelled();
    b.restart();
    b.clock.t += 10_000;
    await b.read(null, cancelled);
    assert.deepEqual(b.calls, ['Comando Pausa'], 'nessun ~PS senza la lavorazione dopo');
    assert.deepEqual([b.halt().state, raw(b).mark, raw(b).owed, raw(b).cancelResume], ['in-pausa', true, null, false]);
    assert.ok(dropped(b));
    b.restart();
    b.clock.t += 10_000;
    await b.read(null, cancelled);
    assert.deepEqual([b.calls, b.halt().state], [['Comando Pausa'], 'in-pausa']);
    await b.read(session('B', job('B', 1)), viaB);
    assert.deepEqual(b.calls, ['Comando Pausa', 'Invia B:1', 'Comando Ripresa']);
    assert.deepEqual([b.halt().state, b.halt().cause], ['ripresa', null]);
  }
  // Q2 con A ancora attiva alla prima lettura dopo il riavvio: il ~PS di Annulla torna in coda e parte (annullata).
  {
    const { b } = await pausedThenCancelled();
    b.restart();
    await b.read(session('A', null), cancelled);
    assert.deepEqual(b.calls, ['Comando Pausa', 'Comando Ripresa']);
    assert.deepEqual([b.halt().state, b.halt().cause], ['annullata', 'ripresa-inviata']);
  }
});

test('etichetta di A col nuovo IDENT. (Annulla) inviata quando A è già chiusa: nessun ~PS, ripresa-mancata (ripresa-non-riuscita) con ALLARME', async t => {
  const cancelled = stopOf('A', { cancelled: true });
  const viaB = stopOf('A', { cancelled: true, next: { sessionId: 'B', source: 'device' } });
  const viaM = stopOf('A', { cancelled: true, next: { sessionId: 'M', source: 'manual' } });
  const raw = b => b.store.getState('labelHalt');
  const held = b => alarms(b).filter(l => l.includes('«Ultima etichetta»') && l.includes('nella Zebra in pausa'));
  /** ~PP uscito, Annulla con A attiva e l'invio «ident» A:2: A:2 in invio (risposta trattenuta), ~PS di Annulla atteso dopo. */
  const sendingA2 = async () => {
    const b = bench(t);
    await b.read(session('A', null), stopOf('A'));
    const release = b.hold('Invia');
    b.p.offer(session('A', job('A', 2, '2/A')), iso(b.clock.t), cancelled);
    await b.calledTimes(2);
    assert.deepEqual([raw(b).waitFor, raw(b).waitJob, raw(b).cancelResume], ['A', 'A:2', true]);
    return { b, release };
  };
  const missedNoResume = (b, calls) => {
    assert.deepEqual(b.calls, calls, 'mai ~PS con A:2 nella Zebra in pausa e A chiusa');
    assert.deepEqual([b.halt().state, b.halt().cause, raw(b).mark, raw(b).owed, raw(b).waitFor, raw(b).waitJob, raw(b).cancelResume], ['ripresa-mancata', 'ripresa-non-riuscita', false, null, null, null, false]);
    assert.equal(held(b).length, 1, 'un ALLARME nel registro');
    assert.match(b.halt().message, /nella Zebra in pausa, lavorazione già chiusa: alla ripresa esce per prima/);
  };
  // R1. Lettura con B attiva e B:1 mentre A:2 è in invio; A:2 risulta inviata: niente ~PS, B:1 parte (nella Zebra in pausa).
  {
    const { b, release } = await sendingA2();
    b.clock.t += 10_000; b.p.offer(session('B', job('B', 1)), iso(b.clock.t), viaB);
    release(INVIATA);
    await b.calledTimes(3); await b.settle();
    missedNoResume(b, ['Comando Pausa', 'Invia A:2', 'Invia B:1']);
    await b.read(session('B', job('B', 2, '2/B')), viaB);
    assert.deepEqual(b.calls, ['Comando Pausa', 'Invia A:2', 'Invia B:1', 'Invia B:2'], 'stato finale: nessun ~PS più tardi');
    assert.equal(b.halt().state, 'ripresa-mancata');
  }
  // R1b (nessuna lavorazione attiva) e R1c (B manuale): nessun ~PS, ripresa-mancata.
  for (const stop of [cancelled, viaM]) {
    const { b, release } = await sendingA2();
    b.clock.t += 10_000; b.p.offer(null, iso(b.clock.t), stop);
    release(INVIATA);
    await b.settle();
    missedNoResume(b, ['Comando Pausa', 'Invia A:2']);
    await b.read(null, stop);
    await b.read(session('B', job('B', 1)), viaB);
    assert.deepEqual([b.calls, b.halt().state], [['Comando Pausa', 'Invia A:2', 'Invia B:1'], 'ripresa-mancata']);
  }
  // R1 con B:1 poi RIFIUTATA (ripetuta) o ESITO INCERTO: stato fermo, nessun ~PS, nessun secondo ALLARME della pausa.
  for (const reply of [RIFIUTATA, INCERTO]) {
    const { b, release } = await sendingA2();
    b.replies.Invia.push(reply, reply, reply);
    b.clock.t += 10_000; b.p.offer(session('B', job('B', 1)), iso(b.clock.t), viaB);
    release(INVIATA);
    await b.calledTimes(3); await b.settle();
    b.clock.t += 70_000; b.clock.m += 70_000; b.p.tick();
    await b.read(session('B', job('B', 1)), viaB);
    await b.read(session('B', job('B', 1)), viaB);
    assert.ok(!b.calls.includes('Comando Ripresa'), 'mai ~PS');
    assert.deepEqual([b.halt().state, b.halt().cause, raw(b).mark], ['ripresa-mancata', 'ripresa-non-riuscita', false]);
    assert.equal(held(b).length, 1);
  }
  // D2. Stato salvato con il ~PS di Annulla dovuto dopo A:2 inviata (owed Ripresa con waitFor), riavvio, lettura con B: nessun
  //     ~PS, ripresa-mancata; con A ancora attiva alla prima lettura il ~PS torna in coda e parte (annullata).
  for (const [s, stop, end] of [[session('B', job('B', 1)), viaB, 'ripresa-mancata'], [null, cancelled, 'ripresa-mancata'], [session('A', null), cancelled, 'annullata']]) {
    const b = bench(t);
    await b.read(session('A', null), stopOf('A'));
    b.store.setState('labelHalt', { ...raw(b), cancelSeen: true, cancelResume: true, waitFor: 'A', waitJob: 'A:2', owed: 'Ripresa' });
    b.restart();
    b.clock.t += 10_000;
    await b.read(s, stop);
    if (s?.label?.job) { await b.calledTimes(2); await b.settle(); }
    if (end === 'annullata') {
      assert.deepEqual(b.calls, ['Comando Pausa', 'Comando Ripresa']);
      assert.deepEqual([b.halt().state, b.halt().cause, raw(b).mark], ['annullata', 'ripresa-inviata', false]);
      assert.equal(held(b).length, 0);
      continue;
    }
    missedNoResume(b, s ? ['Comando Pausa', 'Invia B:1'] : ['Comando Pausa']);
  }
  // D2 nel ricontrollo prima del ~PS: dopo il riavvio la prima lettura ha A attiva e il ~PS torna in coda, fermo dietro un
  //     controllo di stato lento; poi una lettura con B: il ~PS non parte, ripresa-mancata (con nomi lunghi come i veri id).
  {
    const b = bench(t);
    const id = 'a0b1c2d3-e4f5-4a6b-8c7d-9e0f1a2b3c4d';
    const longStop = stopOf(id, { id: 'f9e8d7c6-b5a4-4392-8170-6f5e4d3c2b1a' });
    await b.read(session(id, null), longStop);
    b.store.setState('labelHalt', { ...raw(b), cancelSeen: true, cancelResume: true, waitFor: id, waitJob: `${id}:2`, owed: 'Ripresa' });
    b.restart();
    const release = b.hold('Stato');
    b.p.lastStatusAt = -Infinity; b.p.tick();
    assert.ok(b.p.checking);
    const cancelledLong = { ...longStop, cancelled: true };
    b.p.offer(session(id, null), iso(b.clock.t), cancelledLong);
    assert.deepEqual(b.p.queue.map(q => q.command), ['Ripresa']);
    b.clock.t += 10_000; b.p.offer(session('B', job('B', 1)), iso(b.clock.t), { ...cancelledLong, next: { sessionId: 'B', source: 'device' } });
    release({ ok: true, message: 'PRONTA' });
    await b.settle(); await b.calledTimes(2); await b.settle();
    missedNoResume(b, ['Comando Pausa', 'Invia B:1']);
  }
  // R6 (regressione). A:2 in invio e una lettura con A ancora attiva: Pausa, A:2, Ripresa, annullata.
  {
    const { b, release } = await sendingA2();
    b.clock.t += 10_000; b.p.offer(session('A', job('A', 2, '2/A')), iso(b.clock.t), cancelled);
    release(INVIATA);
    await b.calledTimes(3); await b.settle();
    assert.deepEqual(b.calls, ['Comando Pausa', 'Invia A:2', 'Comando Ripresa']);
    assert.deepEqual([b.halt().state, b.halt().cause, raw(b).mark], ['annullata', 'ripresa-inviata', false]);
    assert.equal(held(b).length, 0);
  }
});
