/**
 * G3-3 «Rimanda etichetta» sulla pagina Linea, su un'anteprima LOCALE con archivio di prova VUOTO. La lettura dal vivo è
 * simulata nella pagina (ponte 1.4.6 in stampa automatica, ultimo invio scelto dal test); un dispositivo di prova abilita
 * il ponte ed è revocato alla fine; stampa automatica e pulsante accesi per la prova si rispengono. Solo dati PROVA.
 * Interruttore spento: niente pulsante. Acceso: niente pulsante mentre l'invio aspetta il ponte, il ponte lo riprova o è
 * scaduto senza esito del ponte; con «scaduta» registrata dal ponte il pulsante. Dopo «inviata» il pulsante, la conferma
 * nella pagina (non il dialogo del browser) con i dati della lavorazione, che si chiude da sola se cambia l'esito; l'invio
 * nuovo nel gestionale e la riga «rimandata, in attesa del ponte»; con l'esito incerto la conferma dice che l'ultima
 * potrebbe essere già uscita; interruttore spento da un'altra postazione con la conferma aperta: la pagina ha la versione di
 * prima, il server rifiuta (conflitto di versione) e il pulsante sparisce. Configurazione: la casella non si usa con
 * modifiche non salvate, che restano. Testo #000 peso 400, pulsanti di almeno 44 px, schermate a 1180×820 e 820×1180.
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
let runId = null, printer = {}, shiftMs = 0;
const reads = [];
const liveOf = () => {
  const now = Date.now() + shiftMs;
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
  // Nessun dialogo del browser sulla Linea: la conferma è nella pagina.
  const dialogs = [];
  const dismissAll = d => { dialogs.push(d.message()); void d.dismiss(); };
  page.on('dialog', dismissAll);
  const ask = page.getByRole('group', { name: 'Rimanda etichetta' });
  const yes = ask.getByRole('button', { name: 'Sì, rimanda', exact: true });
  const ink = loc => loc.evaluate(el => { const st = getComputedStyle(el); return { color: st.color, weight: st.fontWeight }; });

  await post({ type: 'production.start', code: P.code, operator: 'Operatore prova', ident: '79/1', counting: 'device' });
  let run = await active(); runId = run.id;
  const job1 = run.label.jobs[0];
  assert.ok(run.label.auto && job1, 'stampa automatica, un invio per il ponte');
  await page.goto(base + '/linea'); await page.locator('.ipad-run-head').waitFor({ timeout: 60_000 });

  // 1. Interruttore spento (predefinito): anche con l'etichetta uscita, niente pulsante.
  printer = { lastJob: { id: job1.id, at: iso(Date.now()), result: 'inviata', message: null, lotText: run.label.lotText, ident: '79/1' } };
  await nextRead(); await row.filter({ hasText: 'guarda l’applicatore' }).first().waitFor({ timeout: 10_000 });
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

  // 3. Etichetta uscita: il pulsante; conferma nella pagina con i dati della lavorazione; invio nuovo; riga «rimandata».
  printer = { lastJob: { id: job1.id, at: iso(Date.now()), result: 'inviata', message: null, lotText: run.label.lotText, ident: '79/1' } };
  await button.waitFor({ timeout: 15_000 });
  const size = await button.boundingBox();
  assert.ok(size.height >= 44, `pulsante alto almeno 44 px (${size.height})`);
  assert.deepEqual(await ink(button), { color: 'rgb(0, 0, 0)', weight: '400' }, 'pulsante: testo #000, peso 400');
  await page.screenshot({ path: `${out}/rimanda-pulsante-1180x820.png` });
  await page.setViewportSize({ width: 820, height: 1180 }); await sleep(300);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'verticale: niente scorrimento orizzontale');
  await button.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/rimanda-pulsante-820x1180.png` });
  await page.setViewportSize({ width: 1180, height: 820 }); await sleep(300);
  await button.click(); await ask.waitFor({ timeout: 5_000 });
  const expected = [`Rimandare l’etichetta di ${P.code} · Lotto ${run.label.lotText} · Scadenza ${run.label.expiryText} · IDENT. 79/1?`, 'Prima guarda l’applicatore.', 'Usa un solo rimedio: o premi «Sì, rimanda» o la stampi a mano dal PC del reparto, non tutti e due.'];
  assert.deepEqual(await ask.locator('p').allInnerTexts(), expected, 'conferma con i dati della lavorazione');
  assert.equal(await button.count(), 0, 'con la conferma aperta il pulsante non si ripete');
  for (const b of [yes, ask.getByRole('button', { name: 'Annulla', exact: true })]) { const box = await b.boundingBox(); assert.ok(box.height >= 44, `pulsante della conferma alto almeno 44 px (${box.height})`); }
  for (const t of await ask.locator('p').all()) assert.deepEqual(await ink(t), { color: 'rgb(0, 0, 0)', weight: '400' }, 'conferma: testo #000, peso 400');
  await ask.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/rimanda-conferma-1180x820.png` });
  // La pagina continua a leggere con la conferma aperta (nessun dialogo che la blocca).
  await nextRead();
  await ask.getByRole('button', { name: 'Annulla', exact: true }).click(); await ask.waitFor({ state: 'detached', timeout: 5_000 });
  assert.equal((await active()).label.jobs.length, 1, 'conferma annullata: nessun invio nuovo');
  // Conferma aperta e il ponte cambia esito (rifiutata, il ponte riprova): la conferma si chiude da sola.
  await button.click(); await ask.waitFor({ timeout: 5_000 });
  assert.equal(await ask.getByRole('button', { name: 'Annulla', exact: true }).evaluate(b => b === document.activeElement), true, 'conferma aperta: il fuoco va su «Annulla»');
  const sentJob = printer.lastJob;
  printer = { lastJob: { id: job1.id, at: iso(Date.now()), result: 'errore', message: 'RIFIUTATA: coda occupata', lotText: run.label.lotText, ident: '79/1' } };
  await ask.waitFor({ state: 'detached', timeout: 15_000 });
  assert.equal(await button.count(), 0, 'il ponte riprova: niente pulsante né conferma');
  assert.equal(await page.locator('p[role=status]', { hasText: 'Conferma chiusa: guarda di nuovo la riga dell’etichetta prima di rimandarla.' }).count(), 1, 'riga che dice perché la conferma è sparita');
  // Torna ESATTAMENTE lo stesso esito di prima (stesso oggetto, stessa ora): la conferma non si riapre da sola.
  printer = { lastJob: sentJob };
  await button.waitFor({ timeout: 15_000 });
  await nextRead();
  assert.equal(await ask.count(), 0, 'tornato lo stesso «inviata»: solo il pulsante, la conferma non si riapre da sola');
  await button.click(); await ask.waitFor({ timeout: 5_000 });
  await yes.click();
  await page.locator('.ipad-toast', { hasText: 'Etichetta rimandata al ponte' }).waitFor({ timeout: 10_000 });
  run = await active();
  const job2 = run.label.jobs.at(-1);
  assert.ok(run.label.jobs.length === 2 && job2.kind === 'rimanda' && job2.id !== job1.id && job2.ident === '79/1', 'invio nuovo «rimanda» nel gestionale');
  const data = await api(); const audit = [...(data.recentAudit ?? []), ...(data.state.audit ?? [])].filter(x => x.action === 'production.labelResend').at(-1);
  assert.ok(audit, 'riga di storico di «Rimanda etichetta»');
  assert.equal(audit.detail, `Etichetta rimandata al ponte: ${P.code} · lotto ${run.label.lotText} · scadenza ${run.label.expiryText} · IDENT. 79/1.`, 'riga di storico');
  await row.filter({ hasText: 'etichetta rimandata, in attesa del ponte (IDENT. 79/1).' }).waitFor({ timeout: 15_000 });
  assert.equal(await button.count() + await ask.count(), 0, 'dopo l’invio: niente pulsante finché il ponte non risponde');
  log(`etichetta uscita: pulsante (${Math.round(size.height)} px, #000, peso 400), conferma nella pagina «${expected.join(' ')}», letture avanti con la conferma aperta, annullata senza invio; chiusa da sola quando il ponte riprova; confermata: invio «rimanda» nuovo, storico, riga «rimandata, in attesa del ponte», pulsante nascosto`);

  // 3b. Invio rimandato scaduto senza esito del ponte: niente pulsante; con «scaduta» registrata dal ponte, il pulsante.
  // (Scadenza simulata spostando l'ora del server della lettura dal vivo oltre notAfter.)
  printer = { lastJob: { id: job1.id, at: iso(Date.now()), result: 'inviata', message: null, lotText: run.label.lotText, ident: '79/1' } };
  shiftMs = Date.parse(job2.notAfter) - Date.now() + 60_000;
  await nextRead(); await nextRead();
  assert.equal(await button.count(), 0, 'scaduto senza esito del ponte per quell’invio: niente pulsante');
  printer = { lastJob: { id: job2.id, at: iso(Date.now() + shiftMs), result: 'scaduta', message: 'Invio arrivato troppo tardi: non stampato (stampare da ZebraDesigner se serve).', lotText: run.label.lotText, ident: '79/1' } };
  await button.waitFor({ timeout: 15_000 });
  shiftMs = 0;
  printer = {};
  await button.waitFor({ state: 'detached', timeout: 15_000 });
  log('invio rimandato scaduto: niente pulsante finché il ponte non registra «scaduta», poi il pulsante');

  // 4. Esito incerto dell'invio rimandato: la conferma chiede prima l'applicatore.
  printer = { lastJob: { id: job2.id, at: iso(Date.now()), result: 'incerta', message: 'ESITO INCERTO: risposta non riconosciuta', lotText: run.label.lotText, ident: '79/1' } };
  await button.waitFor({ timeout: 15_000 });
  await button.click(); await ask.waitFor({ timeout: 5_000 });
  assert.equal((await ask.locator('p').allInnerTexts())[1], 'L’ultima ha un esito incerto e potrebbe essere già uscita: prima guarda l’applicatore.', 'esito incerto: conferma più forte');
  log('esito incerto: la conferma dice che l’ultima potrebbe essere già uscita e di guardare prima l’applicatore');

  // 5. Interruttore spento da un'altra postazione mentre la conferma è aperta: la pagina ha ancora la versione di prima e
  // il server rifiuta per conflitto di versione («Un altro dispositivo…»); la pagina prende lo stato nuovo e il pulsante
  // sparisce. Il rifiuto «è spento in Configurazione» con la versione giusta è nelle prove del dominio (tests/label-resend.test.ts).
  await post({ type: 'settings.update', settings: { labelResend: false } });
  await yes.click();
  await page.locator('.ipad-alert[role=alert]').first().waitFor({ timeout: 10_000 });
  const refused = await page.locator('.ipad-alert[role=alert]').first().innerText();
  await button.waitFor({ state: 'detached', timeout: 10_000 }); await ask.waitFor({ state: 'detached', timeout: 10_000 });
  assert.equal((await active()).label.jobs.length, 2, 'rifiutato: nessun invio nuovo');
  log(`interruttore spento da un’altra postazione con la conferma aperta: conflitto di versione («${refused.trim()}»), nessun invio nuovo, pulsante e conferma spariscono`);

  // 6. Configurazione (amministrazione): con modifiche non salvate la casella non si usa e le modifiche restano.
  await page.goto(base + '/');
  const box = page.locator('label.check-label', { hasText: 'Pulsante «Rimanda etichetta» sulla Linea' });
  // Il clic prima che la pagina sia pronta può andare perso: si ripete finché la sezione non compare.
  for (let i = 0; i < 20 && !(await box.count()); i++) { await page.getByRole('button', { name: /^Configurazione/ }).first().click().catch(() => {}); await sleep(750); }
  await box.waitFor({ timeout: 15_000 });
  const producer = page.getByRole('textbox', { name: 'Produttore e indirizzo in etichetta' });
  await producer.fill('PROVA produttore non salvato');
  await box.filter({ hasText: 'prima salva le modifiche qui sotto.' }).waitFor({ timeout: 5_000 });
  assert.equal(await box.locator('input').isDisabled(), true, 'modifiche non salvate: casella non usabile');
  assert.equal(await producer.inputValue(), 'PROVA produttore non salvato', 'le modifiche restano');
  await producer.fill('');
  await box.filter({ hasNotText: 'prima salva' }).waitFor({ timeout: 5_000 });
  assert.equal(await box.locator('input').isDisabled(), false, 'senza modifiche: casella usabile');
  // Accensione e spegnimento dall'interfaccia: conferma del browser con il testo atteso, salvataggio sul server.
  const onDialog = [];
  const accept = d => { onDialog.push(d.message()); void d.accept(); };
  page.off('dialog', dismissAll); page.on('dialog', accept);
  await box.locator('input').click();
  await page.waitForFunction(async b => (await (await fetch(b + '/api/workspace')).json()).state.settings?.labelResend === true, base, { timeout: 10_000 });
  await box.locator('input:checked').waitFor({ timeout: 10_000 });
  assert.match(onDialog[0] ?? '', /^Accendere il pulsante «Rimanda etichetta» sulla Linea\?\n\nSolo dopo la prova con Teo a linea ferma\..*mai mentre lo aspetta, lo riprova o lo sta mandando\.$/s, 'conferma di accensione');
  await box.locator('input').click();
  await page.waitForFunction(async b => (await (await fetch(b + '/api/workspace')).json()).state.settings?.labelResend === undefined, base, { timeout: 10_000 });
  assert.equal(onDialog.length, 1, 'lo spegnimento non chiede conferma');
  await box.locator('input:not(:checked)').waitFor({ timeout: 10_000 });
  page.off('dialog', accept); page.on('dialog', dismissAll);
  log('Configurazione: con modifiche non salvate la casella «Rimanda etichetta» non si usa e dice di salvare prima; le modifiche restano. Senza modifiche: accesa dall’interfaccia con la conferma, salvata sul server, spenta');
  assert.deepEqual(dialogs, [], 'nessun dialogo del browser');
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
