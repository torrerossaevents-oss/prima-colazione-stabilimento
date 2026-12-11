/**
 * Avvisi della pagina Linea (G1-3) e promemoria dopo una chiusura a mano (G6-3) su un'anteprima LOCALE con archivio di prova VUOTO. La lettura dal vivo è simulata
 * nella pagina (ora del server e campi del contratto 1.2 scelti dal test); un dispositivo di prova abilita il ponte ed è
 * revocato alla fine. In orizzontale (iPad e PC del reparto) e in verticale. Solo dati PROVA.
 * Usage: npm run dev (other terminal), then: node tests/ui/linea-avvisi.mjs http://localhost:5173 [outDir]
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
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { const { version } = await api(); const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'avvisi-' + crypto.randomUUID() }) }); assert.equal(res.status, 200, await res.text()); };
const iso = ms => new Date(ms).toISOString();
const hhmm = ms => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(ms));
// Come la pagina: un'ora di un altro giorno (ora di Roma) porta la data, per esempio poco dopo la mezzanotte.
const romeDay = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const ddmm = ms => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(ms));
const when = ms => romeDay(ms) === romeDay(Date.now()) ? hhmm(ms) : `${hhmm(ms)} del ${ddmm(ms)}`;
assert.equal((await api()).version, 0, 'test database must start empty');

const code = '00310';
await post({ type: 'product.add', product: { code, name: 'Crostatina PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, piecesPerCarton: 20 } });
await post({ type: 'settings.update', settings: { productionArea: 'Cella frigo' } });
const created = await (await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'create', name: 'Ponte prova avvisi' }) })).json();
assert.ok(created.token, 'dispositivo di prova creato');
const ALL = ['closePending', 'sensors', 'unattributed', 'total', 'anom', 'lastClose', 'clockSkew', 'bridgeStartedAt'];
const STATUS_146 = 'Avvisi accesi: aggancio e numero fermo. Gli altri avvisi arrivano con il ponte nuovo.';
const MANUAL = 'La lavorazione appena chiusa a mano è ancora seguita dal ponte. Aspetta qualche secondo prima di avviare la prossima.';
const browser = await chromium.launch();
let ok = false;
try {
  await post({ type: 'production.start', code, operator: 'Operatore prova', ident: '7/1', counting: 'device' });
  const run = (await api()).state.sessions.find(s => s.status === 'active');
  // Dato dal vivo simulato. shape(now) dà i campi in più rispetto a un ponte 1.4.6 fresco e agganciato; shift sposta l'ora del server.
  // reads: ogni lettura dal vivo servita, con l'ora e il sessionId mandato.
  let shape = () => ({}); let shift = 0; const reads = [];
  const readAt = async (pred, ms) => { const end = Date.now() + ms; for (;;) { const r = reads.find(pred); if (r) return r.at; assert.ok(Date.now() < end, 'lettura dal vivo attesa'); await new Promise(ok => setTimeout(ok, 50)); } };
  const liveOf = () => { const now = Date.now() + shift; return { serverTime: iso(now), live: { lastSeenAt: iso(now - 1_000), at: iso(now - 1_000), plcReachable: true, sessionId: run.id, cartons: 12, queueLength: 0, bridgeVersion: '1.4.6', printer: null, hookedAt: iso(now - 5 * 60_000), cartonsChangedAt: iso(now - 30_000), ...shape(now) } }; };
  const open = async (viewport) => {
    const page = await (await browser.newContext({ viewport, hasTouch: true })).newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/api/workspace/live', r => { const json = liveOf(); reads.push({ at: Date.now(), sessionId: json.live.sessionId }); return r.fulfill({ json }); });
    await page.goto(base + '/linea'); await page.locator('.ipad-run-head').waitFor();
    return { page, errors };
  };
  const { page, errors } = await open({ width: 1180, height: 820 });
  const banner = page.getByRole('alert', { name: 'Avvisi della linea' });
  const alert = tone => banner.locator(`.line-alert.${tone}`);
  const status = page.locator('.line-alert-status');

  // Ponte 1.4.6 agganciato da poco con il numero che sale: nessun avviso, la riga di stato dice cosa è acceso.
  await status.filter({ hasText: STATUS_146 }).waitFor();
  assert.equal(await banner.count(), 0, 'nessun avviso con tutto a posto');
  log('ponte 1.4.6 a posto: nessun avviso, riga «' + STATUS_146 + '»');

  // (A) Non agganciato: il ponte lascia la lavorazione aperta qui senza chiuderla. La pagina rilegge le lavorazioni subito
  // e 4 s dopo e fino ad allora l'avviso aspetta; poi ambra con la frase di oggi, rosso dopo 30 s dall'avvio.
  const HOOK = 'Ponte non ancora agganciato a questa lavorazione: non avviare la linea.';
  const hookAmber = alert('amber').filter({ hasText: HOOK });
  // Prima comparsa dell'avviso d'aggancio nel banner, registrata nella pagina a ogni cambio: anche un lampo breve conta.
  // La riga del conteggio (.ipad-live) ha la stessa frase e non è un avviso: resta fuori.
  const watchHook = () => page.evaluate(text => {
    window.__hookAt = null;
    if (window.__hookObs) return;
    window.__hookObs = new MutationObserver(() => { if (window.__hookAt === null && [...document.querySelectorAll('.line-alert')].some(e => e.textContent.includes(text))) window.__hookAt = Date.now(); });
    window.__hookObs.observe(document.body, { childList: true, subtree: true, characterData: true });
  }, HOOK);
  // Il ponte lascia la lavorazione aperta qui (shape già cambiato da from): nessun avviso d'aggancio, nemmeno per un
  // attimo, finché la pagina non rilegge le lavorazioni dopo 4 s; poi ambra, entro 9 s. Torna i ms fino all'avviso.
  const heldFrom = async from => {
    const nullAt = await readAt(r => r.at >= from && r.sessionId === null, 8_000);
    await page.waitForTimeout(Math.max(0, nullAt + 2_500 - Date.now()));
    assert.equal(await page.locator('.line-alert').filter({ hasText: HOOK }).count(), 0, 'attesa della rilettura: nessun avviso d’aggancio 2,5 s dopo la lettura');
    await hookAmber.waitFor({ timeout: Math.max(1_000, nullAt + 9_000 - Date.now()) });
    const seenAt = await page.evaluate(() => window.__hookAt);
    assert.ok(seenAt !== null && seenAt - nullAt >= 3_500, `attesa della rilettura: nessun lampo prima della seconda lettura (avviso a ${seenAt === null ? '—' : seenAt - nullAt} ms)`);
    return seenAt - nullAt;
  };
  // La pagina ha già letto il ponte agganciato a questa lavorazione (riga del conteggio verde): il cambio dopo è un'uscita.
  await page.locator('.ipad-live.ok').waitFor({ timeout: 8_000 });
  await watchHook();
  const leftFrom = Date.now();
  shape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(Date.parse(run.startedAt) - 3_600_000) });
  const heldMs = await heldFrom(leftFrom);
  await hookAmber.getByRole('button', { name: 'Perché?' }).click();
  await hookAmber.locator('.line-alert-why').waitFor();
  shift = 40_000;
  const hookRed = alert('red').filter({ hasText: 'Ponte non ancora agganciato a questa lavorazione: non avviare la linea.' });
  await hookRed.waitFor({ timeout: 10_000 });
  assert.equal(await hookRed.locator('.line-alert-why').filter({ hasText: 'I cartoni si contano solo dopo l’aggancio.' }).count(), 1, 'stessa attesa: «Perché?» resta aperto da ambra a rosso');
  await hookRed.getByRole('button', { name: 'Perché?' }).click();
  await hookRed.locator('.line-alert-why').waitFor({ state: 'detached' });
  log(`aggancio: il ponte lascia la lavorazione, l’avviso aspetta la rilettura (niente a 2,5 s, ambra a ${(heldMs / 1000).toFixed(1)} s); ambra con «non avviare la linea», rosso dopo 30 s; «Perché?» resta aperto nel passaggio`);
  // Agganciato: riga verde per 2 minuti dall'aggancio.
  shift = 0; shape = now => ({ hookedAt: iso(now - 20_000), cartonsChangedAt: iso(now - 20_000) });
  const greenRow = alert('green').filter({ hasText: 'Ponte agganciato: i cartoni vengono contati.' });
  await greenRow.waitFor({ timeout: 8_000 });
  await alert('red').waitFor({ state: 'detached' });
  // Il ponte lascia di nuovo la lavorazione entro 4 s dall'aggancio (lettura ogni 3 s): l'attesa riparte, niente lampo.
  await watchHook();
  const leftAgain = Date.now();
  shape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(leftAgain) });
  const againMs = await heldFrom(leftAgain);
  log(`il ponte lascia la lavorazione pochi secondi dopo l’aggancio: l’avviso aspetta di nuovo la rilettura (ambra a ${(againMs / 1000).toFixed(1)} s)`);
  shape = now => ({ hookedAt: iso(now - 20_000), cartonsChangedAt: iso(now - 20_000) });
  await greenRow.waitFor({ timeout: 8_000 });
  shape = now => ({ hookedAt: iso(now - 125_000), cartonsChangedAt: iso(now - 30_000) });
  await banner.waitFor({ state: 'detached', timeout: 8_000 });
  log('agganciato: riga verde per 2 minuti, poi niente');

  // Numero fermo (N2): 11 minuti dal più tardi fra aggancio e ultimo cambio.
  const changed = Date.now() - 11 * 60_000;
  shape = () => ({ hookedAt: iso(changed - 30 * 60_000), cartonsChangedAt: iso(changed) });
  const stalled = alert('amber').filter({ hasText: /Il numero non sale da 1[12] min\. Se la linea gira, una fotocellula può essere coperta: guarda le fotocellule\./ });
  await stalled.waitFor({ timeout: 8_000 });
  await stalled.getByRole('button', { name: 'Perché?' }).click();
  await stalled.locator('.line-alert-why').filter({ hasText: 'In una pausa è normale.' }).waitFor();
  await page.screenshot({ path: `${out}/avvisi-numero-fermo-ipad.png` });
  const tall = (await stalled.boundingBox()).height;
  await stalled.getByRole('button', { name: 'Ho visto' }).click();
  const seen = banner.locator('.line-alert.amber.seen');
  await seen.waitFor();
  const small = (await seen.boundingBox()).height;
  assert.ok(small < tall && small <= 60, `«Ho visto»: una riga (${small} px, prima ${tall} px)`);
  assert.equal(await seen.locator('.line-alert-text').isVisible(), true, '«Ho visto» non nasconde l’avviso');
  shift = 60_000; await page.waitForTimeout(4_000);
  assert.equal(await seen.count(), 1, 'i minuti che passano non riaprono l’avviso');
  // Il numero sale e si ferma di nuovo: valore nuovo, l'avviso si riapre.
  shift = 0; const again = Date.now() - 10.5 * 60_000; shape = () => ({ hookedAt: iso(changed - 30 * 60_000), cartonsChangedAt: iso(again) });
  await banner.locator('.line-alert.amber:not(.seen)').filter({ hasText: 'Il numero non sale da 10 min.' }).waitFor({ timeout: 8_000 });
  await banner.getByRole('button', { name: 'Ho visto' }).click();
  await banner.getByRole('button', { name: 'Apri' }).click();
  await banner.locator('.line-alert.amber:not(.seen)').waitFor();
  log('numero fermo: ambra, «Perché?», «Ho visto» lo riduce a una riga, un valore nuovo lo riapre');
  // LOGO! non raggiungibile: niente numero fermo; ponte muto: nessun avviso, resta «Ponte non risponde».
  shape = () => ({ hookedAt: iso(changed - 30 * 60_000), cartonsChangedAt: iso(again), plcReachable: false });
  await banner.waitFor({ state: 'detached', timeout: 8_000 });
  shape = now => ({ lastSeenAt: iso(now - 40_000), sessionId: null, hookedAt: null, cartonsChangedAt: iso(Date.parse(run.startedAt) - 3_600_000), capabilities: ALL, unattributed: { count: 5, firstAt: iso(now - 300_000), lastAt: iso(now - 60_000) } });
  await page.locator('.line-silent', { hasText: 'Ponte non risponde da' }).waitFor({ timeout: 8_000 });
  assert.equal(await banner.count(), 0, 'ponte muto: nessun avviso nuovo');
  log('LOGO! non raggiungibile: niente numero fermo; ponte muto: nessun avviso, resta «Ponte non risponde»');

  // Campi del ponte nuovo senza capability: spenti.
  shape = now => ({ closePending: { requestValue: 3, since: iso(now - 90_000), sessionId: run.id, sensors: { a: true, b: false } }, unattributed: { count: 4, firstAt: iso(now - 300_000), lastAt: iso(now - 60_000) } });
  await page.locator('.line-silent').waitFor({ state: 'detached', timeout: 8_000 });
  await page.waitForTimeout(3_500);
  assert.equal(await banner.count(), 0, 'senza capability gli avvisi del ponte nuovo sono spenti');
  // Ponte nuovo: CHIUDI in attesa (rosso dopo 60 s, nasconde il numero fermo), cartoni senza lavorazione, fotocellule.
  const since = Date.now() - 70_000;
  shape = now => ({ capabilities: ALL, hookedAt: iso(changed - 30 * 60_000), cartonsChangedAt: iso(changed), closePending: { requestValue: 3, since: iso(since), sessionId: run.id, sensors: { a: true, b: false } },
    sensors: { a: { covered: true, since: iso(since) }, b: { covered: false, since: iso(now - 5_000) } }, total: 5414, unattributed: { count: 32, firstAt: iso(now - 20 * 60_000), lastAt: iso(now - 60_000) } });
  await alert('red').filter({ hasText: `CHIUDI premuto alle ${when(since)}, la lavorazione non si è ancora chiusa. Guarda la fotocellula A: deve essere libera.` }).waitFor({ timeout: 8_000 });
  await alert('red').filter({ has: page.locator('.line-alert-text', { hasText: /^32 cartoni passati senza lavorazione dalle \d\d:\d\d( del \d\d\/\d\d)?: non sono contati in nessuna lavorazione\. Avvisa l’amministrazione\.$/ }) }).waitFor({ timeout: 8_000 });
  assert.equal(await banner.getByText('Il numero non sale').count(), 0, 'CHIUDI in attesa e fotocellula coperta nascondono il numero fermo');
  assert.equal(await banner.locator('.line-alert').filter({ hasText: 'Fotocellula A coperta' }).count(), 0, 'fotocellula A coperta da meno di 2 minuti: ancora nessun avviso');
  await status.filter({ hasText: 'Avvisi accesi: aggancio, numero fermo, CHIUDI in attesa, cartoni senza lavorazione e fotocellula coperta.' }).waitFor();
  const panel = page.getByRole('region', { name: 'Stato del ponte' });
  await panel.locator('.line-status-grid > div', { hasText: 'Fotocellula A' }).getByText('Coperta').waitFor();
  await panel.locator('.line-status-grid > div', { hasText: 'Fotocellula B' }).getByText('Libera').waitFor();
  log('ponte nuovo: CHIUDI in attesa rosso, cartoni senza lavorazione rossi, riquadro fotocellule, riga di stato completa');

  // Tipografia (nero o bianco, peso 400), pulsanti di almeno 44 px, nessuna scritta sovrapposta: iPad, PC del reparto, verticale.
  const layout = async (p, label) => {
    await p.locator('.line-alerts').waitFor();
    const report = await p.evaluate(() => {
      const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
      const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
      const scope = [...document.querySelectorAll('.line-alerts, .line-status')];
      const bad = []; const boxes = [];
      for (const root of scope) { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const t = w.currentNode; const el = t.parentElement; if (!el || !t.textContent.trim() || el.closest('svg')) continue; const st = getComputedStyle(el); if (st.display === 'none' || st.visibility === 'hidden') continue; if (st.fontWeight !== '400' || st.color !== (isDark(bgOf(el)) ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)')) bad.push(t.textContent.trim().slice(0, 30) + ' ' + st.color); const r = document.createRange(); r.selectNodeContents(t); for (const b of r.getClientRects()) if (b.width > 1 && b.height > 1) boxes.push({ el, b, text: t.textContent.trim().slice(0, 30) }); } }
      const overlap = []; for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const a = boxes[i], c = boxes[j]; if (a.el === c.el) continue; const x = Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left), y = Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top); if (x > 2 && y > 3) overlap.push(`${a.text} / ${c.text}`); }
      const small = [...document.querySelectorAll('.line-alerts button')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height < 44; }).map(b => b.textContent);
      const wide = document.documentElement.scrollWidth > window.innerWidth + 1;
      return { bad: bad.slice(0, 6), overlap: [...new Set(overlap)].slice(0, 6), small, wide };
    });
    assert.deepEqual(report, { bad: [], overlap: [], small: [], wide: false }, `${label}: tipografia, sovrapposizioni, 44 px, niente scorrimento orizzontale`);
    await p.screenshot({ path: `${out}/avvisi-${label}.png` });
  };
  await layout(page, 'ipad-orizzontale');
  const portrait = await open({ width: 820, height: 1180 }); await layout(portrait.page, 'ipad-verticale');
  const pc = await open({ width: 1600, height: 900 }); await layout(pc.page, 'pc-reparto');
  const phone = await open({ width: 390, height: 844 }); await layout(phone.page, 'telefono');
  // Il banner resta in cima anche scorrendo la pagina.
  await portrait.page.mouse.wheel(0, 900); await portrait.page.waitForTimeout(400);
  const scrolled = await portrait.page.evaluate(() => scrollY);
  assert.ok(scrolled > 100, `la pagina è scesa più dell'altezza del banner (${scrolled} px): la prova del banner fisso vale`);
  const top = await portrait.page.locator('.line-alerts').boundingBox();
  assert.ok(top && top.y >= 0 && top.y < 140, `banner fisso in alto anche scorrendo (y=${top?.y})`);
  log('tipografia, 44 px e nessuna sovrapposizione: iPad orizzontale e verticale, PC del reparto, telefono; banner fisso scorrendo');

  // Chiusura dal pulsante: «Ultima chiusura» con ANOM e attesa del CHIUDI dello stesso sessionId; a riposo lettura ogni 3 s solo con un avviso.
  const res = await fetch(base + '/api/devices/production', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + created.token }, body: JSON.stringify({ eventId: 'evt_avvisi_1', type: 'session.close', sessionId: run.id, closeRequestId: 'req_avvisi_1', counterStart: 100, counterEnd: 112, cartons: 12, closedAt: new Date().toISOString(), anomalies: [] }) });
  assert.equal(res.status, 200, await res.text());
  // G6-3: dopo una chiusura del ponte nessun promemoria, anche con un segnale di 5 s fa che indica ancora quella lavorazione.
  shape = now => ({ lastSeenAt: iso(now - 5_000), at: iso(now - 5_000), capabilities: ALL, lastClose: { sessionId: run.id, anomDelta: 2, waitedMs: 7_400 }, unattributed: { count: 0, firstAt: null, lastAt: null } });
  await page.getByRole('button', { name: 'Aggiorna' }).click();
  await page.getByRole('region', { name: 'Ultima chiusura' }).getByText('Passaggi non contati durante la lavorazione (ANOM sul display del LOGO!): +2 · attesa del CHIUDI: 7 s.').waitFor({ timeout: 10_000 });
  await banner.waitFor({ state: 'detached' });
  await page.waitForTimeout(4_000);
  assert.equal(await page.getByText(MANUAL).count(), 0, 'chiusura del ponte: nessun promemoria');
  log('chiusura del ponte con il segnale di 5 s fa sulla lavorazione chiusa: nessun promemoria');
  shape = () => ({ sessionId: null, hookedAt: null, capabilities: ALL, lastClose: { sessionId: run.id, anomDelta: 2, waitedMs: 7_400 }, unattributed: { count: 0, firstAt: null, lastAt: null } });
  for (const p of [portrait.page, pc.page, phone.page]) await p.close();
  const count = async ms => { const from = Date.now(); await page.waitForTimeout(ms); return reads.filter(r => r.at >= from).length; };
  const idle = await count(12_000);
  assert.ok(idle <= 2, `a riposo senza avvisi: lettura ogni 10 s (${idle} letture in 12 s)`);
  shape = now => ({ sessionId: null, hookedAt: null, capabilities: ALL, unattributed: { count: 3, firstAt: iso(now - 120_000), lastAt: iso(now - 30_000) } });
  await alert('red').filter({ hasText: /^3 cartoni passati senza lavorazione/ }).waitFor({ timeout: 15_000 });
  const fast = await count(12_000);
  assert.ok(fast >= 3, `a riposo con un avviso: lettura ogni 3 s (${fast} letture in 12 s)`);
  log(`ultima chiusura con ANOM e attesa del CHIUDI; a riposo ${idle} letture in 12 s senza avvisi, ${fast} con un avviso`);

  // G6-3: lavorazione da fotocellule chiusa a mano mentre il ponte la segue ancora. Promemoria ambra sulla schermata di
  // avvio; non blocca «Avvia»; la riga di stato non cambia; sparisce quando il segnale non indica più quella lavorazione.
  await post({ type: 'production.start', code, operator: 'Operatore prova', ident: '7/2', counting: 'device' });
  const run2 = (await api()).state.sessions.find(s => s.status === 'active');
  shape = now => ({ sessionId: run2.id, cartons: 3, hookedAt: iso(now - 60_000), cartonsChangedAt: iso(now - 10_000) });
  await page.getByRole('button', { name: 'Aggiorna' }).click();
  await page.locator('.ipad-run-head').waitFor();
  await post({ type: 'production.close', sessionId: run2.id, override: 'Prova chiusura a mano', cartons: 3 });
  await page.getByRole('button', { name: 'Aggiorna' }).click();
  const reminder = alert('amber').filter({ hasText: MANUAL });
  await reminder.waitFor({ timeout: 10_000 });
  await status.filter({ hasText: STATUS_146 }).waitFor();
  await page.getByLabel('Oppure scrivi il codice o l’EAN').fill(code);
  await page.getByRole('button', { name: 'Cerca' }).click();
  await page.getByLabel('Operatore').fill('Operatore prova'); await page.getByLabel(/^IDENT\./).fill('7/3');
  assert.equal(await page.getByRole('button', { name: 'Avvia produzione' }).isEnabled(), true, 'il promemoria non blocca «Avvia»');
  assert.equal(await reminder.isVisible(), true);
  await page.screenshot({ path: `${out}/avvisi-chiusura-a-mano.png` });
  shape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(Date.now()) });
  await reminder.waitFor({ state: 'detached', timeout: 8_000 });
  log('chiusura a mano: promemoria ambra, «Avvia» resta attivo, riga di stato uguale; sparisce quando il ponte lascia la lavorazione');
  // Lavorazione avviata mentre il ponte segue ancora quella chiusa a mano: l'avviso d'aggancio arriva subito e resta.
  // A riposo, senza avvisi, la lettura dal vivo è ogni 10 s: il promemoria torna entro una lettura.
  shape = now => ({ sessionId: run2.id, cartons: 3, hookedAt: iso(now - 60_000), cartonsChangedAt: iso(now - 10_000) });
  await reminder.waitFor({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Avvia produzione' }).click();
  await page.locator('.ipad-run-head').waitFor();
  const startedAt = Date.now();
  const otherRun = page.locator('.line-alert').filter({ hasText: HOOK });
  await otherRun.waitFor({ timeout: 10_000 });
  const shownIn = Date.now() - startedAt;
  assert.ok(shownIn < 2_000, `con il ponte su un’altra lavorazione l’avviso d’aggancio arriva subito (${shownIn} ms)`);
  await page.waitForTimeout(6_000);
  assert.equal(await otherRun.count(), 1, 'con il ponte su un’altra lavorazione l’avviso d’aggancio resta');
  log(`lavorazione avviata con il ponte su un’altra lavorazione: avviso d’aggancio dopo ${(shownIn / 1000).toFixed(1)} s, ancora lì dopo 6 s`);
  // L'attesa vale solo per la lavorazione che il ponte ha lasciato. Il ponte si aggancia a quella appena avviata, la
  // chiude dal pulsante e la lascia; una lavorazione nuova aperta prima della rilettura dei 4 s ha subito l'avviso.
  const run3 = (await api()).state.sessions.find(s => s.status === 'active');
  shape = now => ({ sessionId: run3.id, cartons: 5, hookedAt: iso(now - 5_000), cartonsChangedAt: iso(now - 5_000) });
  await greenRow.waitFor({ timeout: 8_000 });
  const closed3 = await fetch(base + '/api/devices/production', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + created.token }, body: JSON.stringify({ eventId: 'evt_avvisi_3', type: 'session.close', sessionId: run3.id, closeRequestId: 'req_avvisi_3', counterStart: 200, counterEnd: 205, cartons: 5, closedAt: new Date().toISOString(), anomalies: [] }) });
  assert.equal(closed3.status, 200, await closed3.text());
  const left3 = Date.now();
  shape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(left3) });
  const null3 = await readAt(r => r.at >= left3 && r.sessionId === null, 8_000);
  // La pagina rilegge subito e vede la lavorazione chiusa: si avvia la nuova dopo, così una risposta vecchia non la copre.
  await page.locator('.ipad-run-head').waitFor({ state: 'detached', timeout: 3_000 });
  await post({ type: 'production.start', code, operator: 'Operatore prova', ident: '7/4', counting: 'device' });
  await page.getByRole('button', { name: 'Aggiorna' }).click();
  await page.locator('.ipad-run-head').filter({ hasText: '7/4' }).waitFor({ timeout: 5_000 });
  const run4In = Date.now() - null3;
  assert.ok(run4In < 3_000, `lavorazione nuova sulla pagina prima della rilettura dei 4 s (${run4In} ms): la prova vale`);
  await page.locator('.line-alert').filter({ hasText: HOOK }).waitFor({ timeout: 5_000 });
  const run4Alert = Date.now() - null3;
  assert.ok(run4Alert < 3_500, `lavorazione nuova: l’avviso d’aggancio non aspetta la rilettura della lavorazione lasciata (${run4Alert} ms)`);
  log(`il ponte chiude e lascia una lavorazione, una nuova parte subito: avviso d’aggancio dopo ${(run4Alert / 1000).toFixed(1)} s, senza attesa`);
  assert.deepEqual(errors.filter(e => !/Failed to load resource|net::/.test(e)), [], 'nessun errore nella pagina');
  ok = true;
} finally {
  await browser.close();
  const revoked = await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'revoke', id: created.device.id }) });
  if (revoked.status !== 200) { ok = false; console.log('! dispositivo di prova non revocato: ' + revoked.status); }
}
console.log(ok ? 'AVVISI LINEA SUPERATI' : 'AVVISI LINEA FALLITI');
