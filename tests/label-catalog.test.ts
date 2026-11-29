/**
 * Etichette Zebra, parte del gestionale (decisioni di Teo del 28/11/2026): catalogo dei modelli (solo riferimenti),
 * stampa automatica spenta di default, etichetta fissata nella lavorazione, invio a ogni cambio di IDENT.,
 * dati per il ponte nella GET e stato della stampante nel heartbeat. Solo modelli PROVA inventati.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSession, applyAction, cleanLabels, initialState, labelJobDue, labelsFor, type Action, type Context, type LabelTemplate, type State } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';

let seq = 0;
const NOW = '2026-11-28T08:00:00.000Z';
const act = (s: State, a: Action, extra: Context = {}, now = NOW) => applyAction(s, a, { now, id: () => 'id-' + (++seq), devicesEnabled: true, ...extra });
const sha = (c: string) => c.repeat(64);
const catalog: LabelTemplate[] = [
  { id: 'prova-cornetto', folder: 'PROVA CORNETTI', name: 'CORNETTO PROVA.nlbl', codes: ['c1'], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: sha('a'), nlblSha256: sha('b'), expiryMonths: 12 },
  { id: 'prova-bloccata', folder: 'PROVA', name: 'BLOCCATA PROVA.nlbl', codes: ['B1'], status: 'bloccata', warnings: ['codice di un altro prodotto'] },
];
const base = (print = false) => {
  let s = act(initialState(), { type: 'product.add', product: { code: 'C1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'product.add', product: { code: 'B1', name: 'Bloccata PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'labels.import', labels: catalog });
  if (print) s = act(s, { type: 'settings.update', settings: { labelPrint: 'automatica' } });
  return s;
};
const start = (s: State, code = 'C1', counting: 'device' | 'manual' = 'device', extra = {}) => act(s, { type: 'production.start', code, operator: 'Operatore prova', ident: '63/1', counting, ...extra });

test('catalogo: solo riferimenti validi, nessun comando ZPL, riservato all’amministrazione', () => {
  assert.equal(cleanLabels(catalog).length, 2);
  assert.throws(() => cleanLabels([{ ...catalog[0], zplFile: '../segreti.zpl' }]), /file ZPL non valido/);
  assert.throws(() => cleanLabels([{ ...catalog[0], zplFile: 'C:\\\\x.zpl' }]), /file ZPL non valido/);
  assert.throws(() => cleanLabels([{ ...catalog[0], zplSha256: 'xyz' }]), /impronta/);
  assert.throws(() => cleanLabels([{ ...catalog[0], zplFile: undefined }]), /richiede file ZPL/);
  assert.throws(() => cleanLabels([{ ...catalog[0], name: '^XA^JUS^XZ' }]), /\^, ~/);
  assert.throws(() => cleanLabels([catalog[0], catalog[0]]), /ripetuto/);
  assert.throws(() => cleanLabels(Array.from({ length: 401 }, (_, i) => ({ ...catalog[1], id: 'x' + i }))), /al massimo 400/);
  assert.equal(canRecord('laboratorio', 'labels.import'), false);
  assert.equal(labelsFor(base(), ' c1 ')[0].id, 'prova-cornetto', 'codice confrontato senza spazi e maiuscole');
});

test('stampa automatica spenta di default: etichetta fissata nella lavorazione, nessun invio', () => {
  const s = start(base());
  const label = activeSession(s)!.label!;
  assert.deepEqual([label.templateId, label.lotText, label.expiryText, label.ident, label.auto, label.jobs.length], ['prova-cornetto', '261128', '28/11/2027', '63/1', false, 0]);
  assert.equal(base().settings?.labelPrint, undefined);
});

test('stampa accesa: un invio all’avvio e uno a ogni cambio di IDENT.; mai per lavorazioni manuali o modelli bloccati', () => {
  let s = start(base(true));
  const id = activeSession(s)!.id;
  assert.deepEqual(activeSession(s)!.label!.jobs.map(j => [j.id, j.kind, j.ident]), [[`${id}:1`, 'avvio', '63/1']]);
  assert.equal(activeSession(s)!.label!.jobs[0].notAfter, '2026-11-28T08:10:00.000Z', 'non si stampa dopo 10 minuti');
  s = act(s, { type: 'production.ident', sessionId: id, ident: '72' }, {}, '2026-11-28T09:00:00.000Z');
  assert.deepEqual(activeSession(s)!.label!.jobs.map(j => [j.kind, j.ident]), [['avvio', '63/1'], ['ident', '72']]);
  assert.equal(activeSession(s)!.label!.ident, '72');
  assert.match(s.audit.at(-1)!.detail, /Etichetta aggiornata: invio preparato per il ponte/);
  assert.equal(start(base(true), 'C1', 'manual').sessions[0].label!.auto, false, 'lavorazione manuale: il ponte non la vede');
  const blocked = start(base(true), 'B1').sessions[0].label!;
  assert.deepEqual([blocked.status, blocked.auto, blocked.jobs.length], ['bloccata', false, 0]);
  // Spegnere la stampa dopo l'avvio non cambia la lavorazione in corso; vale per le successive.
  const off = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
  assert.equal(off.settings?.labelPrint, undefined);
});

test('etichetta scelta tra quelle abbinate; un modello di un altro articolo è rifiutato', () => {
  assert.equal(start(base(), 'C1', 'device', { labelId: 'prova-cornetto' }).sessions[0].label!.templateId, 'prova-cornetto');
  assert.throws(() => start(base(), 'C1', 'device', { labelId: 'prova-bloccata' }), /non abbinata/);
  assert.equal(start(act(initialState(), { type: 'product.add', product: { code: 'C1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } })).sessions[0].label, undefined, 'senza catalogo nessuna etichetta');
});

test('ponte: la GET porta l’etichetta e l’ultimo invio; il heartbeat porta lo stato della stampante; il ponte vecchio resta valido', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  const origin = 'http://127.0.0.1'; const admin = { 'oai-authenticated-user-id': 'admin-prova', 'content-type': 'application/json' };
  type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const devices = await loadRoute<Route>('app/api/devices/route.ts');
  const production = await loadRoute<Route>('app/api/devices/production/route.ts');
  const live = await loadRoute<Route>('app/api/workspace/live/route.ts');
  let version = 0;
  const post = async (action: Action) => { const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: { ...admin, origin }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'req-' + crypto.randomUUID() }) })); const body = await res.json() as { version: number; state: State; error?: string }; assert.equal(res.status, 200, body.error); version = body.version; return body.state; };
  try {
    await post({ type: 'product.add', product: { code: 'C1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    await post({ type: 'labels.import', labels: catalog });
    await post({ type: 'settings.update', settings: { labelPrint: 'automatica' } });
    const created = await (await devices.POST(new Request(origin + '/api/devices', { method: 'POST', headers: { ...admin, origin }, body: '{"op":"create","name":"PC prova"}' }))).json() as { token: string };
    const bearer = { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' };
    const state = await post({ type: 'production.start', code: 'C1', operator: 'Operatore prova', ident: '63/1', counting: 'device' });
    const read = async () => (await (await production.GET(new Request(origin + '/api/devices/production', { headers: bearer }))).json()) as { activeSession: { label?: { zplFile: string; zplSha256: string; lotText: string; expiryText: string; ident: string; auto: boolean; job: { id: string; ident: string } | null } } };
    let got = (await read()).activeSession.label!;
    assert.deepEqual([got.zplFile, got.zplSha256, got.lotText, got.expiryText, got.ident, got.auto, got.job?.id], ['PROVA__CORNETTO.zpl', sha('a'), state.sessions[0].lotCode, state.sessions[0].expiry.split('-').reverse().join('/'), '63/1', true, state.sessions[0].id + ':1']);
    await post({ type: 'production.ident', sessionId: state.sessions[0].id, ident: '72' });
    got = (await read()).activeSession.label!;
    assert.deepEqual([got.ident, got.job?.ident, got.job?.id], ['72', '72', state.sessions[0].id + ':2']);
    // Heartbeat del ponte 1.3.1 (senza stampante) e del ponte nuovo (con stampante).
    const beat = (extra: object) => production.POST(new Request(origin + '/api/devices/production', { method: 'POST', headers: bearer, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.3.1', queueLength: 0, plc: { reachable: true, lastReadAt: new Date().toISOString() }, session: null, ...extra }) }));
    assert.equal((await beat({})).status, 200);
    type LiveBody = { live: { printer: { mode: string; state: string; templates: number; lastSentAt: string | null; queueSuspect: { at: string | null } | null; lateWarning?: { at: string | null } | null; lastJob: Record<string, unknown> } | null; bridgeVersion: string } };
    let liveBody = await (await live.GET(new Request(origin + '/api/workspace/live', { headers: admin }))).json() as LiveBody;
    assert.equal(liveBody.live.printer, null, 'ponte 1.3.1: nessuno stato della stampante');
    await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind('2000-01-01T00:00:00.000Z').run(); // oltre i 5 s tra due heartbeat
    assert.equal((await beat({ bridgeVersion: '1.4.0', printer: { mode: 'anteprima', state: 'da-verificare', message: null, templates: 101, lastSentAt: NOW, queueSuspect: { at: NOW, extra: 'scartato' }, lastJob: { id: 'x:1', at: NOW, result: 'incerta', lotText: '261128', ident: '72', extra: 'scartato' }, zpl: '^XA^JUS^XZ' } })).status, 200);
    liveBody = await (await live.GET(new Request(origin + '/api/workspace/live', { headers: admin }))).json() as LiveBody;
    const printer = liveBody.live.printer!;
    assert.deepEqual([liveBody.live.bridgeVersion, printer.mode, printer.state, printer.templates, printer.lastJob.ident, printer.lastSentAt, printer.lastJob.result, printer.queueSuspect], ['1.4.0', 'anteprima', 'da-verificare', 101, '72', NOW, 'incerta', { at: NOW }]);
    assert.ok(!JSON.stringify(liveBody).includes('^XA') && !('extra' in printer.lastJob), 'solo campi in elenco');
    assert.equal(printer.lateWarning, null, 'ponte 1.4.0-1.4.3: nessun avviso «in ritardo» a parte');
    // Ponte 1.4.4: avviso «forse stampata in ritardo» in un campo a parte, solo l'ora.
    await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind('2000-01-01T00:00:00.000Z').run();
    assert.equal((await beat({ bridgeVersion: '1.4.4', printer: { mode: 'automatica', state: 'non-raggiungibile', message: 'x', templates: 101, lastSentAt: NOW, queueSuspect: null, lateWarning: { at: NOW, extra: 'scartato' }, lastJob: null } })).status, 200);
    liveBody = await (await live.GET(new Request(origin + '/api/workspace/live', { headers: admin }))).json() as LiveBody;
    assert.deepEqual([liveBody.live.printer!.state, liveBody.live.printer!.lateWarning], ['non-raggiungibile', { at: NOW }]);
    await t.db.prepare('UPDATE device_status SET last_seen_at = ?').bind('2000-01-01T00:00:00.000Z').run();
    assert.equal((await beat({ bridgeVersion: '1.4.4', printer: { mode: 'automatica', state: 'pronta', lateWarning: { at: 'non è una data' } } })).status, 200);
    liveBody = await (await live.GET(new Request(origin + '/api/workspace/live', { headers: admin }))).json() as LiveBody;
    assert.deepEqual(liveBody.live.printer!.lateWarning, { at: null }, 'ora non valida scartata');
  } finally { await t.close(); }
});

test('id degli invii mai ripetuti anche oltre i 20 conservati; spegnere la stampa ferma subito gli invii', () => {
  let s = start(base(true));
  const id = activeSession(s)!.id;
  for (let i = 1; i <= 25; i++) s = act(s, { type: 'production.ident', sessionId: id, ident: String(i) });
  const jobs = activeSession(s)!.label!.jobs;
  assert.equal(jobs.length, 20);
  assert.equal(new Set(jobs.map(j => j.id)).size, 20, 'nessun id ripetuto');
  assert.equal(jobs.at(-1)!.id, `${id}:26`);
  s = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
  const before = activeSession(s)!.label!.jobs.length;
  s = act(s, { type: 'production.ident', sessionId: id, ident: 'X' });
  assert.equal(activeSession(s)!.label!.jobs.length, before, 'stampa spenta: nessun nuovo invio');
  assert.equal(labelJobDue(s, activeSession(s)!.label), null, 'la GET non porta più invii');
});

test('lotto non AAMMGG ereditato: nessun invio; più modelli stampabili: serve la scelta; durata diversa dalla scheda: bloccata', () => {
  let s = act(base(true), { type: 'settings.update', settings: { autoLoad: false } });
  s = act(s, { type: 'production.start', code: 'C1', operator: 'O', ident: '1', counting: 'manual' }, {}, '2026-11-27T08:00:00.000Z');
  // Lavorazione vecchia con un lotto libero di prima del 27/11 (dati storici): continuarla non crea invii.
  s.sessions[0].lotCode = 'L-VECCHIO'; s = act(s, { type: 'production.count', sessionId: s.sessions[0].id, cartons: 2 }, {}, '2026-11-27T09:00:00.000Z');
  s = act(s, { type: 'production.close', sessionId: s.sessions[0].id }, {}, '2026-11-27T10:00:00.000Z');
  s = act(s, { type: 'production.start', code: 'C1', operator: 'O', ident: '2', counting: 'device', continueLot: true });
  assert.deepEqual([activeSession(s)!.lotCode, activeSession(s)!.label!.auto, activeSession(s)!.label!.jobs.length], ['L-VECCHIO', false, 0]);
  assert.match(s.audit.at(-1)!.detail, /non nel formato AAMMGG/);
  const twin = act(base(), { type: 'labels.import', labels: [...catalog, { ...catalog[0], id: 'prova-cornetto-2' }] });
  assert.throws(() => start(twin), /Più etichette nel catalogo per C1/);
  assert.equal(start(twin, 'C1', 'device', { labelId: 'prova-cornetto-2' }).sessions[0].label!.templateId, 'prova-cornetto-2');
  const months = act(base(), { type: 'labels.import', labels: [{ ...catalog[0], expiryMonths: 15 }] });
  assert.equal(months.labels![0].status, 'bloccata', 'in automatico si stamperebbe la scheda (12), non i 15 del modello');
  assert.match(months.labels![0].warnings!.join(' '), /15 mesi.*12: in automatico si stamperebbe la scheda/);
  // Nessun invio per quell'articolo, anche a stampa accesa.
  const on = act(months, { type: 'settings.update', settings: { labelPrint: 'automatica' } });
  const started = start(on);
  assert.deepEqual([activeSession(started)!.label!.auto, labelJobDue(started, activeSession(started)!.label)], [false, null]);
  // Con la scheda uguale al modello la voce resta stampabile.
  const product = on.products.find(p => p.code === 'C1')!;
  const { id: _id, ...fields } = product;
  const fixed = act(act(on, { type: 'product.update', productId: product.id, product: { ...fields, shelfLifeMonths: 15 } }), { type: 'labels.import', labels: [{ ...catalog[0], expiryMonths: 15 }] });
  assert.equal(fixed.labels![0].status, 'ok');
});

test('nomi di file ZPL pericolosi e avvisi con testo ZPL: i primi rifiutati, i secondi ammessi', () => {
  for (const bad of ['a\nb.zpl', 'LPT1.zpl', 'con.zpl', 'a\tb.zpl', 'x/y.zpl']) assert.throws(() => cleanLabels([{ ...catalog[0], zplFile: bad }]), /file ZPL non valido/, bad);
  assert.equal(cleanLabels([{ ...catalog[1], warnings: ['Non componibile: Blocco ^XA senza ^XZ.'] }]).length, 1);
  assert.throws(() => cleanLabels([{ ...catalog[0], folder: 'A^FS' }]), /\^, ~/);
});

test('IDENT. cambiato a stampa spenta: riaccendendola non riparte l’etichetta vecchia (revisione del PC reparto, 28/11/2026)', () => {
  let s = start(base(true));
  const id = activeSession(s)!.id;
  assert.equal(labelJobDue(s, activeSession(s)!.label)!.ident, '63/1');
  s = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
  s = act(s, { type: 'production.ident', sessionId: id, ident: '64/2' });
  assert.match(s.audit.at(-1)!.detail, /non inviata.*ZebraDesigner/);
  s = act(s, { type: 'settings.update', settings: { labelPrint: 'automatica' } });
  const label = activeSession(s)!.label!;
  assert.deepEqual([label.ident, label.jobs.at(-1)!.ident], ['64/2', '63/1']);
  assert.equal(labelJobDue(s, label), null, 'l’invio vecchio porta l’IDENT. vecchio: la GET non lo passa');
  // Un nuovo cambio a stampa accesa prepara di nuovo l'invio con l'IDENT. attuale.
  s = act(s, { type: 'production.ident', sessionId: id, ident: '65/3' });
  assert.equal(labelJobDue(s, activeSession(s)!.label)!.ident, '65/3');
  assert.match(s.audit.at(-1)!.detail, /invio preparato per il ponte/);
});

test('modello reso bloccato, cambiato o tolto dal catalogo dopo l’avvio: nessun invio, nemmeno ai cambi di IDENT.', () => {
  const started = start(base(true));
  assert.match(started.audit.at(-1)!.detail, /invio preparato per il ponte/);
  const id = activeSession(started)!.id;
  const variants: LabelTemplate[][] = [
    [{ ...catalog[0], status: 'bloccata' }, catalog[1]],
    [{ ...catalog[0], zplSha256: sha('c') }, catalog[1]],
    [{ ...catalog[0], zplFile: 'PROVA ALTRO.zpl' }, catalog[1]],
    [catalog[1]],
  ];
  for (const labels of variants) {
    let s = act(started, { type: 'labels.import', labels });
    assert.equal(labelJobDue(s, activeSession(s)!.label), null);
    const jobs = activeSession(s)!.label!.jobs.length;
    s = act(s, { type: 'production.ident', sessionId: id, ident: '70/1' });
    assert.equal(activeSession(s)!.label!.jobs.length, jobs, 'nessun nuovo invio');
    assert.match(s.audit.at(-1)!.detail, /non inviata/);
  }
  // Stesso modello reimportato (stesso id, file e impronta): l'invio resta valido.
  const again = act(started, { type: 'labels.import', labels: catalog });
  assert.equal(labelJobDue(again, activeSession(again)!.label)!.kind, 'avvio');
  assert.doesNotMatch(again.audit.at(-1)!.detail, /fermata/);
  // Stesso file e impronta sotto un altro id (voci «-2» di un modello diviso, rifatte con una mappa diversa): resta stampabile.
  const moved = act(started, { type: 'labels.import', labels: [{ ...catalog[0], id: 'prova-cornetto-2', codes: ['C1', 'X1'] }, catalog[1]] });
  assert.equal(labelJobDue(moved, activeSession(moved)!.label)!.kind, 'avvio');
  // Il catalogo nuovo che blocca il modello lo scrive nello storico dell'import.
  const blockedImport = act(started, { type: 'labels.import', labels: [{ ...catalog[0], status: 'bloccata' }, catalog[1]] });
  assert.match(blockedImport.audit.at(-1)!.detail, /stampa automatica fermata per C1 · lotto 261128/);
});

test('nomi dei file ZPL: «..» e nomi riservati con apici rifiutati; stessa regola nel ponte e nel catalogo del PC', async () => {
  const { ZPL_FILE_NAME, zplFileAccepted } = await import('../bridge/core/zpl.mjs');
  const { ZPL_FILE, zplFileAccepted: domainAccepted } = await import('../lib/domain.ts');
  assert.equal(ZPL_FILE_NAME.source, ZPL_FILE.source);
  assert.equal(ZPL_FILE_NAME.flags, ZPL_FILE.flags);
  for (const name of ['PROVA..zpl', 'COM¹.zpl', 'LPT².zpl', 'com³.zpl', 'NUL.zpl', 'a/b.zpl', 'a\\b.zpl', '.zpl', 'x.ZPL.txt']) {
    assert.equal(domainAccepted(name), false, name); assert.equal(zplFileAccepted(name), false, name);
    assert.throws(() => cleanLabels([{ ...catalog[0], zplFile: name }]), /file ZPL non valido/, name);
  }
  for (const name of ['PROVA CORNETTO 100X80.zpl', 'PROVA (1) è.zpl', 'COM10 PROVA.zpl', 'PROVA.Z.zpl']) { assert.equal(domainAccepted(name), true, name); assert.equal(zplFileAccepted(name), true, name); }
});

test('catalogo preparato sul PC con un nome «..» e impronte in maiuscolo: il gestionale lo importa, con quella sola voce bloccata', async () => {
  const { buildCatalog } = await import('../bridge/catalogo-etichette.mjs');
  const zpl = Buffer.from('^XA^MMT^PW1181^LL945^LS0^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^SLS,5^SO2,0,0,1,0,0,0^FT1023,111^A0I,48,48^FD260414^FS^FT1180,54^A0I,48,48^FDIDENT.^FS^FT1056,54^A0I,48,48^FD63/1^FS^PQ1,0,1,Y^XZ');
  const mappa = { prodotti: { C1: { stato: 'ok', etichetta: 'PROVA\\CORNETTO.nlbl', zpl: 'A.zpl' }, B1: { stato: 'avviso', etichetta: 'PROVA\\PUNTO..nlbl', zpl: 'PUNTO..zpl' } } };
  const upper = 'AB'.repeat(32);
  const elenco = { etichette: [{ file: 'PROVA\\CORNETTO.nlbl', zpl: 'A.zpl', sha256: upper, in100X80: true }, { file: 'PROVA\\PUNTO..nlbl', zpl: 'PUNTO..zpl', sha256: 'non-impronta', in100X80: true }] };
  const { catalog } = buildCatalog({ dir: '.', mappa, elenco, read: () => zpl });
  const s = act(base(), { type: 'labels.import', labels: catalog.etichette });
  assert.deepEqual(s.labels!.map(l => [l.codes[0], l.status]).sort(), [['B1', 'bloccata'], ['C1', 'ok']]);
  assert.equal(s.labels!.find(l => l.codes[0] === 'C1')!.nlblSha256, upper.toLowerCase(), 'impronta .nlbl in minuscolo');
  // Anche il gestionale accetta un'impronta in maiuscolo e la salva in minuscolo.
  assert.equal(cleanLabels([{ ...catalog.etichette[0] as LabelTemplate, nlblSha256: upper, zplSha256: 'A'.repeat(64) }])[0].zplSha256, 'a'.repeat(64));
  // Voci al limite: codici sbagliati, nomi con ^ e ~, impronte non valide, mesi fuori scala: il catalogo passa lo stesso.
  const { fitEntry } = await import('../bridge/catalogo-etichette.mjs');
  const odd = [fitEntry({ id: 'prova-x', folder: 'A^B', name: '  ', title: '~', codes: ['C1', 'X'.repeat(81), 'A^1', ''], status: 'ok', zplFile: 'X.zpl', zplSha256: 'zz', nlblSha256: 'C'.repeat(64), expiryMonths: 99, warnings: ['', ' ok '] })];
  const cleaned = cleanLabels(odd);
  assert.deepEqual([cleaned[0].status, cleaned[0].codes, cleaned[0].zplFile, cleaned[0].nlblSha256, cleaned[0].expiryMonths], ['bloccata', ['C1'], 'X.zpl', 'c'.repeat(64), undefined]);
});

test('modello riassegnato a un altro articolo nel catalogo nuovo: niente più invii per la lavorazione in corso (revisione PC reparto)', () => {
  const started = start(base(true));
  // Stesso file e impronta, ma ora abbinato solo a B1; C1 ha un modello diverso.
  const moved = act(started, { type: 'labels.import', labels: [{ ...catalog[0], codes: ['B1'] }, { ...catalog[0], id: 'prova-altro', zplFile: 'PROVA ALTRO.zpl', zplSha256: sha('d'), codes: ['C1'] }] });
  assert.equal(labelJobDue(moved, activeSession(moved)!.label), null);
  assert.match(moved.audit.at(-1)!.detail, /stampa automatica fermata per C1/);
});

test('IDENT. A → B → A a stampa spenta, poi riaccesa: l’invio vecchio con A non riparte', () => {
  let s = start(base(true));
  const id = activeSession(s)!.id;
  s = act(s, { type: 'settings.update', settings: { labelPrint: 'spenta' } });
  s = act(s, { type: 'production.ident', sessionId: id, ident: 'B1' }, {}, '2026-11-28T08:05:00.000Z');
  s = act(s, { type: 'production.ident', sessionId: id, ident: '63/1' }, {}, '2026-11-28T08:06:00.000Z');
  s = act(s, { type: 'settings.update', settings: { labelPrint: 'automatica' } });
  const label = activeSession(s)!.label!;
  assert.deepEqual([label.ident, label.jobs.at(-1)!.ident], ['63/1', '63/1']);
  assert.equal(labelJobDue(s, label), null, 'invio creato prima dell’ultimo cambio di IDENT.');
  s = act(s, { type: 'production.ident', sessionId: id, ident: '64/1' }, {}, '2026-11-28T08:07:00.000Z');
  assert.equal(labelJobDue(s, activeSession(s)!.label)!.ident, '64/1', 'il cambio a stampa accesa riparte');
});

test('file .nlbl caricato con impronta diversa dal catalogo: nessuna stampa automatica per quella lavorazione', () => {
  const s = start(base(true), 'C1', 'device', { labelFileSha256: 'E'.repeat(64) });
  const label = activeSession(s)!.label!;
  assert.deepEqual([label.auto, label.jobs.length, label.fileMismatch], [false, 0, true]);
  assert.equal(labelJobDue(s, label), null);
  assert.match(s.audit.at(-1)!.detail, /file caricato diverso dal catalogo/);
  // Stessa impronta del catalogo (anche in maiuscolo): stampa automatica normale.
  const same = start(base(true), 'C1', 'device', { labelFileSha256: 'B'.repeat(64) });
  assert.deepEqual([activeSession(same)!.label!.auto, activeSession(same)!.label!.fileMismatch], [true, undefined]);
  assert.throws(() => start(base(true), 'C1', 'device', { labelFileSha256: 'non-impronta' }), /Impronta del file/);
});
