/**
 * Riquadro «Guarda l'applicatore» della pagina Linea (G3-2) su un'anteprima LOCALE con archivio di prova VUOTO. La lettura
 * dal vivo è simulata nella pagina (ponte 1.4.6 in stampa automatica, ora del server spostabile, campi del contratto 1.2
 * scelti dal test); un dispositivo di prova abilita il ponte ed è revocato alla fine, la stampa automatica accesa per la
 * prova si rispegne. Solo dati PROVA. Due lavorazioni da fotocellule:
 * A. lotto di ieri, prima etichetta rifiutata che il ponte riprova (caso 2 con l'ora), insieme agli avvisi rossi, ambra e
 *    verde di G1-3: ordine, ruoli, pulsanti fuori dal ruolo, tipografia, nessuna sovrapposizione; sparisce a 3:00.
 * B. lotto di oggi, prima etichetta uscita dalla coda (caso 1): dati giusti su iPad orizzontale e verticale e sul PC del
 *    reparto, con le schermate; ritorno sulla pagina con le letture bloccate; caso peggiore (avvisi rossi e ambra e cambio
 *    di IDENT. rifiutato che il ponte riprova: il rimedio comincia con l'ora); invio aggiornato; sparisce alla chiusura.
 * Usage: npm run dev (other terminal), then: node tests/ui/linea-applicatore.mjs http://localhost:5173 [outDir]
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
mkdirSync(out, { recursive: true });
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
const began = Date.now();
const log = (...a) => console.log('✓', ...a);
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { const { version } = await api(); const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'applicatore-' + crypto.randomUUID() }) }); assert.equal(res.status, 200, await res.text()); };
const active = async () => (await api()).state.sessions.find(s => s.status === 'active');
const iso = ms => new Date(ms).toISOString();
const romeDay = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const hm = ms => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(ms));
const ddmm = ms => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(ms));
// Ora di un invio come sentClock (lib/label-line.ts): troncata al minuto, con la data se il giorno non è quello del server.
const sentHm = (ms, server) => romeDay(ms) === romeDay(server) ? hm(ms) : `${hm(ms)} del ${ddmm(ms)}`;
// «fino alle» come hhmm (lib/label-line.ts): arrotondata per eccesso al minuto.
const untilHm = v => hm(Math.ceil(Date.parse(v) / 60_000) * 60_000);
const lotOf = day => day.slice(2).replaceAll('-', '');
assert.equal((await api()).version, 0, 'test database must start empty');

const B = { code: '00410', name: 'Cornetto PROVA' }, A = { code: '00411', name: 'Treccia PROVA' };
for (const p of [B, A]) await post({ type: 'product.add', product: { code: p.code, name: p.name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, piecesPerCarton: 20 } });
await post({ type: 'settings.update', settings: { productionArea: 'Cella frigo' } });
await post({ type: 'labels.import', labels: [
  { id: 'prova-cornetto', folder: 'PROVA DOLCI', name: 'CORNETTO PROVA.nlbl', codes: [B.code], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: 'a'.repeat(64) },
  { id: 'prova-treccia', folder: 'PROVA DOLCI', name: 'TRECCIA PROVA.nlbl', codes: [A.code], status: 'ok', zplFile: 'PROVA__TRECCIA.zpl', zplSha256: 'b'.repeat(64) },
] });
const created = await (await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'create', name: 'Ponte prova applicatore' }) })).json();
assert.ok(created.token, 'dispositivo di prova creato');
await post({ type: 'settings.update', settings: { labelPrint: 'automatica' } });

// Lettura dal vivo simulata: ponte 1.4.6 fresco (ultimo segnale 1 s fa, orologio del PC uguale a quello del server),
// agganciato a runId da 5 minuti, numero cambiato 20 s fa, in stampa automatica. shift sposta l'ora del server; printer ed
// extra cambiano al volo; blockLive blocca le letture (rete che non risponde). reads: ora locale di ogni lettura servita.
let runId = null, shift = 0, blockLive = false, printer = {}, extra = () => ({});
const reads = [];
const liveOf = () => {
  const now = Date.now() + shift;
  return { serverTime: iso(now), live: { lastSeenAt: iso(now - 1_000), at: iso(now - 1_000), plcReachable: true, sessionId: runId, cartons: 12, queueLength: 0, bridgeVersion: '1.4.6',
    hookedAt: iso(now - 5 * 60_000), cartonsChangedAt: iso(now - 20_000),
    printer: { mode: 'automatica', state: 'pronta', message: null, templates: 2, lastSentAt: null, queueSuspect: null, lateWarning: null, lastJob: null, ...printer }, ...extra(now) } };
};
// Avvisi di G1-3 del ponte nuovo, tutti insieme: CHIUDI in attesa da 70 s (rosso), cartoni senza lavorazione da 1 minuto
// (rosso), fotocellula A coperta da 150 s (ambra), aggancio di 20 s fa (riga verde).
const alertsOf = now => ({ capabilities: ['closePending', 'sensors', 'unattributed'], hookedAt: iso(now - 20_000),
  closePending: { requestValue: 4, since: iso(now - 70_000), sessionId: runId, sensors: { a: true, b: false } },
  unattributed: { count: 3, firstAt: iso(now - 4 * 60_000), lastAt: iso(now - 60_000) },
  sensors: { a: { covered: true, since: iso(now - 150_000) }, b: { covered: false, since: iso(now - 600_000) } } });
const nextRead = async (ms = 10_000) => { const from = Date.now(); while (!reads.some(t => t > from)) { assert.ok(Date.now() - from < ms, 'lettura dal vivo attesa'); await sleep(50); } await sleep(400); };
// Rimedio: decisione di Teo del 15/12, frasi A e B approvate parola per parola (sempre il PC del reparto).
const PHRASE_A = 'Se l’etichetta non esce, stampala dal PC del reparto.';
const PHRASE_B = 'Se il lotto è di un altro giorno, lotto e scadenza devono essere quelli della lavorazione, non quelli di oggi.';
const REMEDY = PHRASE_A;
const waitRemedy = until => `Il ponte può ancora mandarla fino alle ${until}. Se dopo quell’ora l’etichetta non esce, stampala dal PC del reparto.`;

const browser = await chromium.launch();
let ok = false, page = null;
try {
  page = await (await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true })).newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/api/workspace/live', r => { if (blockLive) return r.abort('failed'); const json = liveOf(); reads.push(Date.now()); return r.fulfill({ json }); });
  const region = page.getByRole('region', { name: 'Avvisi della linea' });
  const box = page.locator('.line-alerts .line-alert.info');
  const boxTexts = () => box.locator('.line-alert-text > span').allInnerTexts();
  const row = page.locator('.ipad-run-head .ipad-alert');
  const lastSend = page.getByRole('region', { name: 'Stato del ponte' }).locator('.line-status-grid > div').filter({ has: page.locator('dt', { hasText: /^Ultimo invio alla Zebra$/ }) }).locator('dd');

  // Ordine e ruoli nella section degli avvisi: tono, ruolo dell'elemento, ruolo del testo, pulsanti e pulsanti dentro un ruolo.
  const rolesOf = () => page.evaluate(() => {
    const section = document.querySelector('section.line-alerts');
    return { section: section.getAttribute('role'), rows: [...section.children].map(a => ({ tone: [...a.classList].filter(c => c !== 'line-alert').join(' '), role: a.getAttribute('role'),
      text: a.querySelector('.line-alert-text')?.getAttribute('role') ?? null, buttons: [...a.querySelectorAll('button')].map(b => b.textContent),
      inRole: [...a.querySelectorAll('button')].filter(b => b.closest('[role=alert], [role=status]')).length })) };
  });
  const alertRow = { role: null, text: 'alert', buttons: ['Perché?', 'Ho visto'], inRole: 0 };
  const ALL_ROLES = { section: null, rows: [{ tone: 'red', ...alertRow }, { tone: 'red', ...alertRow }, { tone: 'amber', ...alertRow },
    { tone: 'info', role: 'status', text: null, buttons: [], inRole: 0 }, { tone: 'green', role: null, text: 'status', buttons: ['Perché?', 'Ho visto'], inRole: 0 }] };
  const checkRoles = async label => {
    assert.deepEqual(await rolesOf(), ALL_ROLES, `${label}: ordine rosso, rosso, ambra, riquadro, verde; ruoli sul testo; pulsanti fuori dal ruolo`);
    assert.equal(await region.count(), 1, `${label}: la section resta la regione «Avvisi della linea»`);
    assert.equal(await region.getByRole('alert').count(), 3, `${label}: role="alert" solo sul testo dei due rossi e dell’ambra`);
    assert.equal(await region.getByRole('status').count(), 2, `${label}: role="status" sul riquadro e sul testo della riga verde`);
  };
  // Dimensioni nel riquadro: titolo e rimedio grandi come il testo degli altri avvisi (mai piccoli), prodotto e dati più grandi.
  const checkSizes = async label => {
    const [title, product, facts, remedy] = await box.locator('.line-alert-text > span').evaluateAll(els => els.map(e => parseFloat(getComputedStyle(e).fontSize)));
    assert.ok(title >= 22 && product > title && facts > title && remedy === title, `${label}: dimensioni ${title}/${product}/${facts}/${remedy} px`);
    return `${title}/${product}/${facts}/${remedy} px`;
  };
  // Tipografia (nero o bianco, peso 400), pulsanti di almeno 44 px, niente scorrimento orizzontale, banner che non scorre al
  // suo interno (il riquadro si vede tutto), avvisi uno sotto l'altro, nessuna scritta sovrapposta o tagliata (come
  // overlap.mjs) e riga dell'etichetta non coperta: sotto la testa fissa con la pagina in cima, tutta visibile sotto la
  // testa scorrendo.
  const layout = async label => {
    await page.evaluate(() => scrollTo(0, 0)); await sleep(200);
    const report = await page.evaluate(() => {
      const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
      const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
      const bad = [];
      for (const root of document.querySelectorAll('.line-alerts, .ipad-run-head .ipad-alert')) { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const t = w.currentNode; const el = t.parentElement; if (!el || !t.textContent.trim() || el.closest('svg')) continue; const st = getComputedStyle(el); if (st.display === 'none' || st.visibility === 'hidden') continue; if (st.fontWeight !== '400' || st.color !== (isDark(bgOf(el)) ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)')) bad.push(t.textContent.trim().slice(0, 30) + ' ' + st.color + ' ' + st.fontWeight); } }
      const small = [...document.querySelectorAll('.line-alerts button')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height < 44; }).map(b => b.textContent);
      const alerts = document.querySelector('.line-alerts');
      const rects = [...alerts.children].map(e => e.getBoundingClientRect());
      return { bad: bad.slice(0, 6), small, wide: document.documentElement.scrollWidth > innerWidth + 1, inner: alerts.scrollHeight > alerts.clientHeight + 1, stacked: rects.every((r, i) => i === 0 || r.top >= rects[i - 1].bottom - 0.5) };
    });
    assert.deepEqual(report, { bad: [], small: [], wide: false, inner: false, stacked: true }, `${label}: tipografia, 44 px, niente scorrimento orizzontale, banner senza scorrimento interno, avvisi uno sotto l’altro`);
    assert.deepEqual(await page.evaluate(scan), [], `${label}: nessuna scritta sovrapposta o tagliata`);
    const at = () => page.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(); const head = r('.ipad-head'), line = r('.ipad-run-head .ipad-alert'), info = r('.line-alert.info'); return { head: head.bottom, rowTop: line.top, rowBottom: line.bottom, boxTop: info.top, boxBottom: info.bottom, view: innerHeight }; });
    const top = await at();
    assert.ok(top.boxTop >= 0 && top.boxBottom <= top.head + 0.5, `${label}: riquadro tutto visibile nella testa`);
    assert.ok(top.rowTop >= top.head - 0.5, `${label}: riga dell’etichetta sotto la testa (${Math.round(top.rowTop)} ≥ ${Math.round(top.head)})`);
    await page.evaluate(() => scrollBy(0, document.querySelector('.ipad-run-head .ipad-alert').getBoundingClientRect().top - document.querySelector('.ipad-head').getBoundingClientRect().bottom - 8)); await sleep(200);
    const down = await at();
    assert.ok(down.rowTop >= down.head - 0.5 && down.rowBottom <= down.view + 0.5, `${label}: scorrendo, la riga dell’etichetta si vede tutta sotto la testa`);
    await page.evaluate(() => scrollTo(0, 0)); await sleep(200);
    return `testa alta ${Math.round(top.head)} px, ${Math.round(top.view - top.head)} px liberi sotto`;
  };

  // A. Lotto di ieri (lotto di un altro giorno): nel riquadro mai ZebraDesigner né l'ufficio; il PC del reparto con l'ora
  // della riga e la frase B, con lotto e scadenza della lavorazione in grande.
  const lotA = lotOf(romeDay(Date.now() - 86_400_000));
  await post({ type: 'production.start', code: A.code, operator: 'Operatore prova', ident: '64/1', counting: 'device', lotCode: lotA });
  let run = await active(); runId = run.id;
  assert.ok(run.lotCode === lotA && run.label?.auto === true && run.label.jobs.length === 1, 'lotto di ieri, stampa automatica, un invio per il ponte');
  extra = alertsOf;
  await page.goto(base + '/linea'); await page.locator('.ipad-run-head').waitFor({ timeout: 60_000 });
  await row.filter({ hasText: 'etichetta in attesa del ponte (IDENT. 64/1).' }).waitFor({ timeout: 15_000 });
  await region.locator('.line-alert.green').waitFor();
  assert.equal(await box.count(), 0, 'etichetta in attesa del ponte (riga azzurra): nessun riquadro');
  log('lotto di ieri, etichetta in attesa del ponte: avvisi di G1-3, nessun riquadro');
  const jobA = run.label.jobs[0], waitA = untilHm(jobA.notAfter), atA = Date.now() + shift;
  printer = { lastJob: { id: jobA.id, at: iso(atA), result: 'errore', message: 'RIFIUTATA: coda occupata', lotText: run.label.lotText, ident: '64/1' } };
  await row.filter({ hasText: `etichetta non ancora partita (coda occupata): il ponte riprova da solo fino alle ${waitA}, poi stamparla da ZebraDesigner.` }).waitFor({ timeout: 10_000 });
  await box.waitFor({ timeout: 5_000 });
  const textsA = ['Prima etichetta di questa lavorazione: guarda l’applicatore.', `${A.code} · ${A.name}`, `Lotto ${run.label.lotText} · Scadenza ${run.label.expiryText} · IDENT. 64/1`,
    `${waitRemedy(waitA)} ${PHRASE_B}`];
  assert.deepEqual(await boxTexts(), textsA, 'caso 2 con il lotto di ieri: testi del riquadro');
  assert.ok(!/ZebraDesigner|ufficio/.test(await box.innerText()), 'lotto di ieri: nel riquadro mai ZebraDesigner né l’ufficio');
  assert.equal(`${run.label.lotText} ${run.label.expiryText}`, `${lotA} ${run.expiry.split('-').reverse().join('/')}`, 'lotto di ieri: lotto e scadenza in grande sono quelli della lavorazione');
  log(`caso 2 con il lotto di ieri, il ponte riprova: «${textsA[0]}», ${textsA[1]} e ${textsA[2]} in grande, «${textsA[3]}» con l’ora della riga (${waitA}), niente ZebraDesigner né ufficio nel riquadro; lotto e scadenza della lavorazione`);
  await checkRoles('lotto di ieri');
  log(`lotto di ieri: un solo rimedio, grande come il titolo e mai più piccolo (${await checkSizes('lotto di ieri')})`);
  log('ordine rosso, rosso, ambra, riquadro, verde; section senza ruolo (regione «Avvisi della linea»); role="alert" solo sul testo dei rossi e dell’ambra, role="status" sul riquadro e sul testo della riga verde; «Perché?» e «Ho visto» fuori dal ruolo; nessun pulsante nel riquadro');
  for (const [width, height] of [[820, 1180], [1600, 900], [1180, 820]]) {
    await page.setViewportSize({ width, height });
    const free = await layout(`lotto di ieri ${width}×${height}`);
    log(`lotto di ieri con gli avvisi rossi, ambra e verde, ${width}×${height}: inchiostro nero o bianco peso 400, nessuna sovrapposizione, riquadro tutto visibile, riga dell’etichetta non coperta (${free})`);
  }
  await page.screenshot({ path: `${out}/applicatore-avvisi-1180x820.png` });
  // 3 minuti sull'ora del server da T (prima lettura con l'invio rifiutato): l'ora del server salta a T + 2:50, le letture
  // non sono più continue (modo «ricarica»: il caso 2 vale ancora, l'ultimo invio è il :1). Il riquadro c'è ancora e sparisce
  // a T + 3:00, entro un giro di lettura o del battito di 5 s.
  shift = atA + 170_000 - Date.now();
  await nextRead();
  assert.equal(await box.count(), 1, 'a 2:50 dall’invio il riquadro c’è ancora');
  const cross = atA + 180_000 - shift;
  await box.waitFor({ state: 'detached', timeout: 15_000 });
  const late = Date.now() - cross;
  assert.ok(late >= -1_000 && late <= 5_500, `sparito ${late} ms dopo le 3:00 sull’ora del server`);
  assert.equal(await region.locator('.line-alert').count(), 4, 'gli avvisi di G1-3 restano');
  log(`3 minuti sull’ora del server: a 2:50 il riquadro c’è, sparisce ${(late / 1000).toFixed(1)} s dopo le 3:00; gli avvisi restano`);
  extra = () => ({}); printer = {};
  await post({ type: 'production.close', sessionId: run.id, override: 'Prova applicatore', cartons: 0 });
  runId = null; shift = 0;
  await page.getByRole('button', { name: 'Aggiorna', exact: true }).click(); await page.locator('.ipad-start').waitFor();
  // L'ora del server torna quella vera. Si aspetta una lettura con quest'ora prima di avviare B: all'apertura di RunView
  // conta anche la lettura già arrivata, e con l'ora spostata di A le letture di B non sarebbero continue (modo «ricarica»).
  await nextRead(15_000);

  // B. Lotto di oggi: prima etichetta uscita dalla coda (caso 1), stesso minuto nel riquadro, nella riga e in «Ultimo invio
  // alla Zebra».
  await post({ type: 'production.start', code: B.code, operator: 'Operatore prova', ident: '63/1', counting: 'device' });
  run = await active(); runId = run.id;
  assert.ok(run.lotCode === lotOf(romeDay(Date.now())) && run.label?.auto === true && run.label.jobs.length === 1, 'lotto di oggi, stampa automatica, un invio per il ponte');
  await page.getByRole('button', { name: 'Aggiorna', exact: true }).click(); await page.locator('.ipad-run-head h1', { hasText: B.name }).waitFor();
  await row.filter({ hasText: 'etichetta in attesa del ponte (IDENT. 63/1).' }).waitFor({ timeout: 10_000 });
  await region.waitFor({ state: 'detached', timeout: 5_000 });
  log('lotto di oggi, etichetta in attesa del ponte: nessun avviso e nessun riquadro');
  // Dal caso 2 al caso 1: il primo invio rifiutato dalla coda, poi uscito. Il riquadro resta lo stesso elemento della
  // pagina (segnato qui), senza sparire e ricomparire fra i due casi.
  const W0 = Date.now() + shift;
  printer = { lastJob: { id: run.label.jobs[0].id, at: iso(W0), result: 'errore', message: 'RIFIUTATA: coda occupata', lotText: run.label.lotText, ident: '63/1' } };
  await box.filter({ hasText: 'Prima etichetta di questa lavorazione: etichetta non ancora partita (coda occupata)' }).waitFor({ timeout: 10_000 });
  await box.evaluate(el => { el.dataset.provaG32 = 'caso2'; });
  const X = Date.now() + shift;
  printer = { lastSentAt: iso(X), lastJob: { id: run.label.jobs[0].id, at: iso(X), result: 'inviata', message: null, lotText: run.label.lotText, ident: '63/1' } };
  await box.waitFor({ timeout: 10_000 });
  const sentX = sentHm(X, Date.now() + shift), factsB = `Lotto ${run.label.lotText} · Scadenza ${run.label.expiryText} · IDENT. 63/1`;
  const textsB = [`Prima etichetta mandata alla Zebra alle ${sentX}: guarda se è uscita sull’applicatore.`, `${B.code} · ${B.name}`, factsB, REMEDY];
  await box.filter({ hasText: 'Prima etichetta mandata alla Zebra' }).waitFor({ timeout: 10_000 });
  assert.equal(await box.evaluate(el => el.dataset.provaG32 ?? null), 'caso2', 'dal caso 2 al caso 1 il riquadro resta lo stesso elemento, senza sparire');
  log('dal caso 2 (prima etichetta rifiutata dalla coda) al caso 1 (uscita): il riquadro cambia testo senza sparire e ricomparire');
  assert.deepEqual(await boxTexts(), textsB, 'caso 1: testi del riquadro');
  await row.filter({ hasText: `ultimo invio alla Zebra alle ${sentX} (IDENT. 63/1): guarda l’applicatore.` }).waitFor();
  assert.match(await lastSend.innerText(), new RegExp(`^${sentX}\\s+inviata · lotto ${run.label.lotText} · IDENT\\. 63/1$`));
  log(`caso 1: «${textsB[0]}», ${textsB[1]} e ${factsB} in grande, «${REMEDY}»; stesso minuto (${sentX}) nella riga dell’etichetta e in «Ultimo invio alla Zebra»`);
  for (const [width, height] of [[1180, 820], [820, 1180], [1600, 900]]) {
    await page.setViewportSize({ width, height }); await sleep(300);
    assert.deepEqual(await boxTexts(), textsB, `${width}×${height}: dati del riquadro`);
    assert.equal(await box.getAttribute('role'), 'status', `${width}×${height}: role="status"`);
    assert.equal(await box.locator('button, [role=button]').count(), 0, `${width}×${height}: nessun pulsante nel riquadro`);
    const sizes = await checkSizes(`${width}×${height}`);
    const free = await layout(`caso 1 ${width}×${height}`);
    await page.screenshot({ path: `${out}/applicatore-${width}x${height}.png` });
    log(`caso 1, ${width}×${height}: dati giusti, role="status", nessun pulsante, titolo/prodotto/dati/rimedio ${sizes}, inchiostro nero peso 400, nessuna sovrapposizione, riga dell’etichetta non coperta (${free}); schermata applicatore-${width}x${height}.png`);
  }

  // Ritorno sulla pagina (visibilitychange finto) con le letture bloccate: niente riquadro, anche dopo un giro del battito di
  // 5 s; con la lettura nuova torna, con gli stessi dati (vale ancora). Blocco di 6 s: le letture restano continue.
  await page.setViewportSize({ width: 1180, height: 820 }); await sleep(300);
  blockLive = true; await sleep(300);
  await page.evaluate(() => { for (const v of ['hidden', 'visible']) { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); } delete document.visibilityState; });
  await box.waitFor({ state: 'detached', timeout: 1_000 });
  await sleep(5_500);
  assert.equal(await box.count(), 0, 'ritorno con le letture bloccate: nessun riquadro dopo 5,5 s');
  assert.equal(await region.count(), 0, 'ritorno con le letture bloccate: nessuna section degli avvisi');
  blockLive = false;
  await box.waitFor({ timeout: 8_000 });
  assert.deepEqual(await boxTexts(), textsB, 'dopo la lettura nuova il riquadro torna con gli stessi dati');
  log('ritorno sulla pagina con le letture bloccate: il riquadro sparisce subito e non torna con il battito di 5 s; con la lettura nuova torna, con gli stessi dati');

  // Caso peggiore: avvisi rossi, ambra e verde e cambio di IDENT. (63/2) con l'invio nuovo rifiutato, che il ponte riprova.
  // Titolo e dati restano quelli dell'invio uscito; il rimedio comincia con l'ora della riga.
  await post({ type: 'production.ident', sessionId: run.id, ident: '63/2' });
  run = await active(); const job2 = run.label.jobs.at(-1);
  assert.equal(job2.id, `${run.id}:2`, 'cambio di IDENT.: un invio nuovo per il ponte');
  const wait2 = untilHm(job2.notAfter);
  extra = alertsOf;
  printer = { lastSentAt: iso(X), lastJob: { id: job2.id, at: iso(Date.now() + shift), result: 'errore', message: 'RIFIUTATA: coda occupata', lotText: run.label.lotText, ident: '63/2' } };
  await page.getByRole('button', { name: 'Aggiorna', exact: true }).click();
  await row.filter({ hasText: `etichetta non ancora partita (coda occupata): il ponte riprova da solo fino alle ${wait2}` }).waitFor({ timeout: 10_000 });
  const worst = [textsB[0], textsB[1], factsB, waitRemedy(wait2)];
  await box.locator('.line-alert-text > span', { hasText: `Il ponte può ancora mandarla fino alle ${wait2}.` }).waitFor({ timeout: 5_000 });
  await region.locator('.line-alert.green').waitFor();
  assert.deepEqual(await boxTexts(), worst, 'caso peggiore: testi del riquadro');
  await checkRoles('caso peggiore');
  const sizesWorst = await checkSizes('caso peggiore');
  const freeWorst = await layout('caso peggiore 1180×820');
  await page.screenshot({ path: `${out}/applicatore-peggiore-1180x820.png` });
  log(`caso peggiore, 1180×820: rosso, rosso, ambra, riquadro con «${worst[3]}» (stessa ora della riga, ${wait2}), verde; ruoli giusti, dimensioni ${sizesWorst}, nessuna sovrapposizione, banner senza scorrimento interno, riga dell’etichetta non coperta (${freeWorst})`);

  // Invio aggiornato uscito dalla coda nei 3 minuti: «Etichetta aggiornata…» con la sua ora e il suo IDENT.; il rimedio torna senza ora.
  const X2 = Date.now() + shift;
  printer = { lastSentAt: iso(X2), lastJob: { id: job2.id, at: iso(X2), result: 'inviata', message: null, lotText: run.label.lotText, ident: '63/2' } };
  extra = () => ({});
  const updated = [`Etichetta aggiornata mandata alla Zebra alle ${sentHm(X2, Date.now() + shift)}: guarda se è uscita sull’applicatore.`, textsB[1], `Lotto ${run.label.lotText} · Scadenza ${run.label.expiryText} · IDENT. 63/2`, REMEDY];
  await box.locator('.line-alert-text > span', { hasText: /^Etichetta aggiornata mandata alla Zebra/ }).waitFor({ timeout: 10_000 });
  assert.deepEqual(await boxTexts(), updated, 'invio aggiornato: testi del riquadro');
  log(`invio aggiornato uscito: «${updated[0]}», IDENT. 63/2, rimedio «${REMEDY}»`);

  // Chiusura della lavorazione: RunView si smonta e il riquadro sparisce.
  assert.equal(await box.count(), 1, 'riquadro visibile prima della chiusura');
  await post({ type: 'production.close', sessionId: run.id, override: 'Prova applicatore', cartons: 0 });
  runId = null; printer = {};
  await page.getByRole('button', { name: 'Aggiorna', exact: true }).click();
  await page.locator('.ipad-start').waitFor({ timeout: 5_000 });
  await box.waitFor({ state: 'detached', timeout: 1_000 });
  log('chiusura della lavorazione: il riquadro sparisce con la lavorazione');

  assert.deepEqual(errors.filter(e => !/Failed to load resource|net::/.test(e)), [], 'nessun errore nella pagina');
  log(`nessun errore nella pagina; durata ${Math.round((Date.now() - began) / 1000)} s`);
  ok = true;
} catch (e) {
  // Per capire un errore: schermata e testi degli avvisi e della riga dell'etichetta in quel momento.
  if (page) {
    await page.screenshot({ path: `${out}/applicatore-errore.png` }).catch(() => {});
    const seen = await page.evaluate(() => ({ alerts: document.querySelector('.line-alerts')?.innerText ?? null, row: document.querySelector('.ipad-run-head .ipad-alert')?.innerText ?? null })).catch(() => null);
    console.log('! al momento dell’errore: ' + JSON.stringify(seen));
  }
  throw e;
} finally {
  await browser.close();
  try {
    const st = (await api()).state;
    const open = st.sessions.find(s => s.status === 'active');
    if (open) await post({ type: 'production.close', sessionId: open.id, override: 'Prova applicatore', cartons: 0 });
    await post({ type: 'settings.update', settings: { labelPrint: 'spenta' } });
  } catch (e) { ok = false; console.log('! pulizia non riuscita: ' + e.message); }
  const revoked = await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'revoke', id: created.device.id }) });
  if (revoked.status !== 200) { ok = false; console.log('! dispositivo di prova non revocato: ' + revoked.status); }
}
console.log(ok ? 'APPLICATORE SUPERATO' : 'APPLICATORE FALLITO');
process.exitCode = ok ? 0 : 1;

/** Scritte visibili sovrapposte o tagliate dal loro contenitore (come tests/ui/overlap.mjs); gira nella pagina. */
function scan() {
  const root = document.querySelector('[role=dialog]') ?? document.body;
  const nodes = []; const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const t = walker.currentNode; if (!t.textContent.trim()) continue;
    const el = t.parentElement; if (!el || el.closest('.sr-only, svg, option, datalist, [aria-hidden=true], details:not([open]) > div')) continue;
    const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none') continue;
    const range = document.createRange(); range.selectNodeContents(t);
    const clips = []; for (let e = el; e && e !== document.body; e = e.parentElement) { const o = getComputedStyle(e); if (o.overflowX !== 'visible' || o.overflowY !== 'visible') clips.push(e.getBoundingClientRect()); }
    for (const raw of range.getClientRects()) { let r = { left: raw.left, right: raw.right, top: raw.top, bottom: raw.bottom }; for (const c of clips) r = { left: Math.max(r.left, c.left), right: Math.min(r.right, c.right), top: Math.max(r.top, c.top), bottom: Math.min(r.bottom, c.bottom) }; if (r.right - r.left > 1 && r.bottom - r.top > 1) nodes.push({ el, r, text: t.textContent.trim().slice(0, 32) }); }
  }
  const found = [];
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j]; if (a.el === b.el) continue;
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (x > 2 && y > 3) found.push(`sovrapposti: «${a.text}» / «${b.text}»`);
  }
  for (const { el, text } of nodes) { const r = el.getBoundingClientRect(); if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === 'hidden' && getComputedStyle(el).textOverflow !== 'ellipsis' && r.width > 0) found.push(`tagliato: «${text}»`); }
  return [...new Set(found)].slice(0, 12);
}
