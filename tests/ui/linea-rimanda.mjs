/**
 * G3-3 «Rimanda etichetta» sulla pagina Linea, su un'anteprima LOCALE con archivio di prova VUOTO. La lettura dal vivo è
 * simulata nella pagina (ponte 1.4.6 in stampa automatica, ultimo invio scelto dal test); un dispositivo di prova abilita
 * il ponte ed è revocato alla fine; stampa automatica e pulsante accesi per la prova si rispengono. Solo dati PROVA.
 * Interruttore spento: niente pulsante. Acceso: niente pulsante mentre l'invio aspetta il ponte o il ponte riprova; dopo
 * «inviata» il pulsante, la conferma con i dati della lavorazione, l'invio nuovo nel gestionale e la riga «rimandata, in
 * attesa del ponte»; con l'esito incerto la conferma chiede prima l'applicatore; interruttore spento da un'altra postazione:
 * il server rifiuta e il pulsante sparisce. Tipografia, pulsante di almeno 44 px, schermate a 1180×820 e 820×1180.
 * Usage: npm run dev (other terminal), then: node tests/ui/linea-rimanda.mjs http://localhost:5173 [outDir]
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
mkdirSync(out, { recursive: true });
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
const log = (...a) => console.log('✓', ...a);
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { const { version } = await api(); const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'rimanda-' + crypto.randomUUID() }) }); assert.equal(res.status, 200, await res.text()); };
const active = async () => (await api()).state.sessions.find(s => s.status === 'active');
const iso = ms => new Date(ms).toISOString();
assert.equal((await api()).version, 0, 'test database must start empty');

const P = { code: '00420', name: 'Cornetto PROVA' };
await post({ type: 'product.add', product: { code: P.code, name: P.name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, piecesPerCarton: 20 } });
await post({ type: 'settings.update', settings: { productionArea: 'Cella frigo' } });
await post({ type: 'labels.import', labels: [{ id: 'prova-cornetto', folder: 'PROVA DOLCI', name: 'CORNETTO PROVA.nlbl', codes: [P.code], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: 'a'.repeat(64) }] });
const created = await (await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'create', name: 'Ponte prova rimanda' }) })).json();
assert.ok(created.token, 'dispositivo di prova creato');
await post({ type: 'settings.update', settings: { labelPrint: 'automatica' } });

// Lettura dal vivo simulata: ponte 1.4.6 fresco, agganciato a runId, in stampa automatica; printer cambia al volo.
let runId = null, printer = {};
const reads = [];
const liveOf = () => {
  const now = Date.now();
  return { serverTime: iso(now), live: { lastSeenAt: iso(now - 1_000), at: iso(now - 1_000), plcReachable: true, sessionId: runId, cartons: 12, queueLength: 0, bridgeVersion: '1.4.6',
    hookedAt: iso(now - 5 * 60_000), cartonsChangedAt: iso(now - 20_000),
    printer: { mode: 'automatica', state: 'pronta', message: null, templates: 1, lastSentAt: null, queueSuspect: null, lateWarning: null, lastJob: null, ...printer } } };
};
const nextRead = async (ms = 12_000) => { const from = Date.now(); while (!reads.some(t => t > from)) { assert.ok(Date.now() - from < ms, 'lettura dal vivo attesa'); await sleep(50); } await sleep(400); };

const browser = await chromium.launch();
let ok = false, page = null;
try {
  page = await (await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true })).newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/409|422|Conflict|Unprocessable/.test(m.text())) errors.push(m.text()); });
  await page.route('**/api/workspace/live', r => { const json = liveOf(); reads.push(Date.now()); return r.fulfill({ json }); });
  const row = page.locator('.ipad-run-head .ipad-alert');
  const button = page.getByRole('button', { name: 'Rimanda etichetta', exact: true });
  let dialogs = [], answer = true;
  page.on('dialog', d => { dialogs.push(d.message()); void (answer ? d.accept() : d.dismiss()); });

  await post({ type: 'production.start', code: P.code, operator: 'Operatore prova', ident: '79/1', counting: 'device' });
  let run = await active(); runId = run.id;
  const job1 = run.label.jobs[0];
  assert.ok(run.label.auto && job1, 'stampa automatica, un invio per il ponte');
  await page.goto(base + '/linea'); await page.locator('.ipad-run-head').waitFor({ timeout: 60_000 });

  // 1. Interruttore spento (predefinito): anche con l'etichetta uscita, niente pulsante.
  printer = { lastJob: { id: job1.id, at: iso(Date.now()), result: 'inviata', message: null, lotText: run.label.lotText, ident: '79/1' } };
  await nextRead(); await row.filter({ hasText: 'guarda l’applicatore' }).first().waitFor({ timeout: 10_000 }).catch(() => {});
  assert.equal(await button.count(), 0, 'interruttore spento: niente pulsante');
  log('interruttore spento in Configurazione: nessun pulsante «Rimanda etichetta», anche con l’etichetta uscita');

  // 2. Acceso, invio ancora in attesa del ponte e poi riprovato dal ponte: niente pulsante.
  await post({ type: 'settings.update', settings: { labelResend: true } });
  printer = {};
  await page.getByRole('button', { name: 'Aggiorna', exact: true }).click();
  await row.filter({ hasText: 'etichetta in attesa del ponte (IDENT. 79/1).' }).waitFor({ timeout: 15_000 });
  assert.equal(await button.count(), 0, 'invio in attesa del ponte: niente pulsante');
  printer = { lastJob: { id: job1.id, at: iso(Date.now()), result: 'errore', message: 'RIFIUTATA: coda occupata', lotText: run.label.lotText, ident: '79/1' } };
  await row.filter({ hasText: 'il ponte riprova da solo' }).waitFor({ timeout: 15_000 });
  assert.equal(await button.count(), 0, 'il ponte riprova: niente pulsante');
  log('acceso: niente pulsante mentre l’invio aspetta il ponte o il ponte lo riprova');

  // 3. Etichetta uscita: il pulsante; conferma con i dati della lavorazione; invio nuovo; riga «rimandata».
  printer = { lastJob: { id: job1.id, at: iso(Date.now()), result: 'inviata', message: null, lotText: run.label.lotText, ident: '79/1' } };
  await button.waitFor({ timeout: 15_000 });
  const size = await button.boundingBox();
  assert.ok(size.height >= 44, `pulsante alto almeno 44 px (${size.height})`);
  const ink = await button.evaluate(b => { const st = getComputedStyle(b); return { weight: st.fontWeight }; });
  assert.equal(ink.weight, '400', 'pulsante con peso 400');
  await page.screenshot({ path: `${out}/rimanda-pulsante-1180x820.png` });
  await page.setViewportSize({ width: 820, height: 1180 }); await sleep(300);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'verticale: niente scorrimento orizzontale');
  await button.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/rimanda-pulsante-820x1180.png` });
  await page.setViewportSize({ width: 1180, height: 820 }); await sleep(300);
  dialogs = []; answer = false;
  await button.click(); await sleep(500);
  const expected = `Rimandare l’etichetta di ${P.code} · Lotto ${run.label.lotText} · Scadenza ${run.label.expiryText} · IDENT. 79/1?\n\nPrima guarda l’applicatore.`;
  assert.deepEqual(dialogs, [expected], 'conferma con i dati della lavorazione');
  assert.equal((await active()).label.jobs.length, 1, 'conferma annullata: nessun invio nuovo');
  answer = true; dialogs = [];
  await button.click();
  await page.locator('.ipad-toast', { hasText: 'Etichetta rimandata al ponte' }).waitFor({ timeout: 10_000 });
  run = await active();
  const job2 = run.label.jobs.at(-1);
  assert.ok(run.label.jobs.length === 2 && job2.kind === 'rimanda' && job2.id !== job1.id && job2.ident === '79/1', 'invio nuovo «rimanda» nel gestionale');
  const data = await api(); const audit = [...(data.recentAudit ?? []), ...(data.state.audit ?? [])].filter(x => x.action === 'production.labelResend').at(-1);
  assert.ok(audit, 'riga di storico di «Rimanda etichetta»');
  assert.equal(audit.detail, `Etichetta rimandata al ponte: ${P.code} · lotto ${run.label.lotText} · scadenza ${run.label.expiryText} · IDENT. 79/1.`, 'riga di storico');
  await row.filter({ hasText: 'etichetta rimandata, in attesa del ponte (IDENT. 79/1).' }).waitFor({ timeout: 15_000 });
  assert.equal(await button.count(), 0, 'dopo l’invio: niente pulsante finché il ponte non risponde');
  log(`etichetta uscita: pulsante (${Math.round(size.height)} px, peso 400), conferma «${expected.replace('\n\n', ' ')}», annullata senza invio; confermata: invio «rimanda» nuovo, storico, riga «rimandata, in attesa del ponte», pulsante nascosto`);

  // 4. Esito incerto dell'invio rimandato: la conferma chiede prima l'applicatore.
  printer = { lastJob: { id: job2.id, at: iso(Date.now()), result: 'incerta', message: 'ESITO INCERTO: risposta non riconosciuta', lotText: run.label.lotText, ident: '79/1' } };
  await button.waitFor({ timeout: 15_000 });
  dialogs = []; answer = false; await button.click(); await sleep(500);
  assert.match(dialogs[0] ?? '', /\n\nL’ultima ha un esito incerto e potrebbe essere già uscita: prima guarda l’applicatore\.$/, 'esito incerto: conferma più forte');
  log('esito incerto: la conferma dice che l’ultima potrebbe essere già uscita e di guardare prima l’applicatore');

  // 5. Interruttore spento da un'altra postazione mentre il pulsante è ancora sulla pagina: la pagina ha la versione di
  // prima, il server rifiuta (conflitto di versione) e la pagina prende lo stato nuovo, senza il pulsante. Il rifiuto con
  // la casella spenta e la versione giusta è nelle prove del dominio (tests/label-resend.test.ts).
  await post({ type: 'settings.update', settings: { labelResend: false } });
  answer = true; dialogs = [];
  await button.click();
  await page.locator('.ipad-alert[role=alert]').first().waitFor({ timeout: 10_000 });
  const refused = await page.locator('.ipad-alert[role=alert]').first().innerText();
  await button.waitFor({ state: 'detached', timeout: 10_000 });
  assert.equal((await active()).label.jobs.length, 2, 'rifiutato: nessun invio nuovo');
  log(`interruttore spento da un’altra postazione: il server rifiuta («${refused.trim()}»), nessun invio nuovo, il pulsante sparisce`);
  assert.deepEqual(errors, [], 'nessun errore nella pagina');
  ok = true;
} catch (e) {
  if (page) {
    await page.screenshot({ path: `${out}/rimanda-errore.png` }).catch(() => {});
    console.log('! al momento dell’errore: ' + JSON.stringify(await page.evaluate(() => document.querySelector('.ipad-run-head')?.innerText ?? null).catch(() => null)));
  }
  throw e;
} finally {
  await browser.close();
  try {
    const st = (await api()).state;
    const open = st.sessions.find(s => s.status === 'active');
    if (open) await post({ type: 'production.close', sessionId: open.id, override: 'Prova rimanda', cartons: 0 });
    await post({ type: 'settings.update', settings: { labelPrint: 'spenta', labelResend: false } });
  } catch (e) { ok = false; console.log('! pulizia non riuscita: ' + e.message); }
  const revoked = await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'revoke', id: created.device.id }) });
  if (revoked.status !== 200) { ok = false; console.log('! dispositivo di prova non revocato: ' + revoked.status); }
}
console.log(ok ? 'RIMANDA SUPERATO' : 'RIMANDA FALLITO');
process.exitCode = ok ? 0 : 1;
