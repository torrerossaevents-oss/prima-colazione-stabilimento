/**
 * Avvisi della pagina Linea (G1-3) e promemoria dopo una chiusura a mano (G6-3) su un'anteprima LOCALE con archivio di prova VUOTO. La lettura dal vivo è simulata
 * nella pagina (ora del server e campi del contratto 1.2 scelti dal test); un dispositivo di prova abilita il ponte ed è
 * revocato alla fine. In orizzontale (iPad e PC del reparto) e in verticale. Solo dati PROVA.
 * Usage: npm run dev (other terminal), then: node tests/ui/linea-avvisi.mjs http://localhost:5173 [outDir] [lampi]
 * Con «lampi» fa solo le sequenze dei lampi dell'avviso d'aggancio (in fondo), per confrontare con una versione precedente.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
mkdirSync(out, { recursive: true });
const onlyFlashes = process.argv[4] === 'lampi';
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
  // blockLive: letture dal vivo bloccate (rete che non risponde): nessuna lettura servita. liveGate: letture trattenute
  // (non perse) finché il gate non si apre; poi ricevono il dato di quel momento.
  let blockLive = false; let liveGate = null; const liveTries = [];
  const readAt = async (pred, ms) => { const end = Date.now() + ms; for (;;) { const r = reads.find(pred); if (r) return r.at; assert.ok(Date.now() < end, 'lettura dal vivo attesa'); await new Promise(ok => setTimeout(ok, 50)); } };
  const liveOf = () => { const now = Date.now() + shift; return { serverTime: iso(now), live: { lastSeenAt: iso(now - 1_000), at: iso(now - 1_000), plcReachable: true, sessionId: run.id, cartons: 12, queueLength: 0, bridgeVersion: '1.4.6', printer: null, hookedAt: iso(now - 5 * 60_000), cartonsChangedAt: iso(now - 30_000), ...shape(now) } }; };
  // clock: orologio finto di Playwright nella pagina (Date.now() si può spostare, performance.now() no). block: letture
  // dal vivo bloccate solo per questa pagina.
  // nullLive: il ponte non ha mai mandato niente (live: null nella risposta), solo per questa pagina.
  const open = async (viewport, ready = '.ipad-run-head', clock = false, nullLive = false) => {
    const page = await (await browser.newContext({ viewport, hasTouch: true })).newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    let blocked = false;
    await page.route('**/api/workspace/live', async r => { liveTries.push(Date.now()); if (liveGate) await liveGate; if (blockLive || blocked) return r.abort('failed'); if (nullLive) return r.fulfill({ json: { serverTime: iso(Date.now() + shift), live: null } }); const json = liveOf(); reads.push({ at: Date.now(), sessionId: json.live.sessionId }); return r.fulfill({ json }); });
    if (clock) await page.clock.install();
    await page.goto(base + '/linea'); await page.locator(ready).waitFor();
    return { page, errors, block: v => { blocked = v; } };
  };
  const { page, errors } = await open({ width: 1180, height: 820 });
  const banner = page.getByRole('region', { name: 'Avvisi della linea' });
  const alert = tone => banner.locator(`.line-alert.${tone}`);
  const status = page.locator('.line-alert-status');
  const HOOK = 'Ponte non ancora agganciato a questa lavorazione: non avviare la linea.';
  const GREEN = 'Ponte agganciato: i cartoni vengono contati.';

  if (!onlyFlashes) { // tutto il percorso; con «lampi» solo le sequenze in fondo
  // Ponte 1.4.6 agganciato da poco con il numero che sale: nessun avviso, la riga di stato dice cosa è acceso.
  await status.filter({ hasText: STATUS_146 }).waitFor();
  assert.equal(await banner.count(), 0, 'nessun avviso con tutto a posto');
  log('ponte 1.4.6 a posto: nessun avviso, riga «' + STATUS_146 + '»');

  // (A) Non agganciato: il ponte lascia la lavorazione aperta qui senza chiuderla. La pagina rilegge le lavorazioni subito
  // e 4 s dopo e fino ad allora l'avviso aspetta; poi ambra con la frase di oggi, rosso dopo 30 s dall'avvio.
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
  const greenRow = alert('green').filter({ hasText: GREEN });
  await greenRow.waitFor({ timeout: 8_000 });
  await alert('red').waitFor({ state: 'detached' });
  // Il ponte lascia di nuovo la lavorazione entro 4 s dall'aggancio (lettura ogni secondo con il ponte agganciato, A1 e Teo 18/12): l'attesa riparte, niente lampo.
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
  // Tetto dell'attesa (N1): dopo che il ponte lascia la lavorazione, la rilettura delle lavorazioni (GET /api/workspace)
  // non risponde mai. L'avviso d'aggancio non aspetta oltre ALERT_LIMITS.rereadMaxMs (10 s): compare entro 10 s più
  // una lettura, e non prima della rilettura dei 4 s.
  const held = []; let holding = true;
  const workspaceGet = u => u.pathname === '/api/workspace';
  const hold = r => { if (holding && r.request().method() === 'GET') { held.push(r); return; } return r.continue(); };
  await page.route(workspaceGet, hold);
  await watchHook();
  const capFrom = Date.now();
  shape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(capFrom) });
  const capNull = await readAt(r => r.at >= capFrom && r.sessionId === null, 8_000);
  await page.locator('.line-alert').filter({ hasText: HOOK }).waitFor({ timeout: Math.max(1_000, capNull + 13_000 - Date.now()) });
  const capMs = await page.evaluate(() => window.__hookAt) - capNull;
  assert.ok(held.length >= 2, `le riletture delle lavorazioni sono rimaste senza risposta (${held.length})`);
  assert.ok(capMs >= 3_500 && capMs <= 13_000, `tetto dell’attesa: avviso d’aggancio dopo ${capMs} ms (atteso entro 10 s più una lettura)`);
  holding = false; await page.unroute(workspaceGet, hold);
  for (const r of held) await r.continue().catch(() => { /* richiesta già chiusa dalla pagina */ });
  log(`la rilettura delle lavorazioni non risponde mai: l’avviso d’aggancio compare dopo ${(capMs / 1000).toFixed(1)} s (tetto 10 s)`);
  shape = now => ({ hookedAt: iso(now - 125_000), cartonsChangedAt: iso(now - 30_000) });
  await banner.waitFor({ state: 'detached', timeout: 8_000 });

  // Numero fermo (N2): 11 minuti dal più tardi fra aggancio e ultimo cambio.
  const changed = Date.now() - 11 * 60_000;
  shape = () => ({ hookedAt: iso(changed - 30 * 60_000), cartonsChangedAt: iso(changed) });
  const STALLED = /Il numero non sale da 1[12] min\. Se la linea gira, o hai premuto CHIUDI e non si chiude, guarda le fotocellule\./;
  const stalled = alert('amber').filter({ hasText: STALLED });
  await stalled.waitFor({ timeout: 8_000 });
  await stalled.getByRole('button', { name: 'Perché?' }).click();
  await stalled.locator('.line-alert-why').filter({ hasText: 'In una pausa è normale.' }).filter({ hasText: 'Dopo il CHIUDI la lavorazione si chiude solo quando le due fotocellule sono libere.' }).waitFor();
  await page.screenshot({ path: `${out}/avvisi-numero-fermo-ipad.png` });
  const whole = el => el.scrollWidth <= el.clientWidth + 1;
  assert.equal(await stalled.locator('.line-alert-text').evaluate(whole), true, '1180 px: frase del numero fermo per intero');
  const tall = (await stalled.boundingBox()).height;
  await stalled.getByRole('button', { name: 'Ho visto' }).click();
  const seen = banner.locator('.line-alert.amber.seen');
  await seen.waitFor();
  const small = (await seen.boundingBox()).height;
  assert.ok(small < tall && small <= 60, `«Ho visto»: una riga (${small} px, prima ${tall} px)`);
  assert.equal(await seen.locator('.line-alert-text').isVisible(), true, '«Ho visto» non nasconde l’avviso');
  // Frase nuova a 1180, 820 e 390 px: per intero nell'avviso; quanto se ne legge nella riga ridotta di «Ho visto», che sta
  // su una riga e finisce con i puntini.
  const shortText = p => p.locator('.line-alert.seen .line-alert-text').evaluate(el => {
    const t = el.firstChild, st = getComputedStyle(el), right = el.getBoundingClientRect().right;
    if (el.scrollWidth <= el.clientWidth + 1) return t.textContent;
    const probe = Object.assign(document.createElement('span'), { textContent: '…' });
    Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'nowrap', fontFamily: st.fontFamily, fontSize: st.fontSize, fontWeight: st.fontWeight, letterSpacing: st.letterSpacing });
    document.body.append(probe); const dots = probe.getBoundingClientRect().width; probe.remove();
    const r = document.createRange(); let n = 0;
    for (let i = 0; i < t.length; i++) { r.setStart(t, i); r.setEnd(t, i + 1); if (r.getBoundingClientRect().right <= right - dots + 0.5) n = i + 1; else break; }
    return t.textContent.slice(0, n).trimEnd() + '…';
  });
  const shortRows = { 1180: await shortText(page) };
  for (const [w, viewport] of [[820, { width: 820, height: 1180 }], [390, { width: 390, height: 844 }]]) {
    const o = await open(viewport);
    const a = o.page.locator('.line-alert.amber').filter({ hasText: STALLED });
    await a.waitFor({ timeout: 8_000 });
    assert.equal(await a.locator('.line-alert-text').evaluate(whole), true, `${w} px: frase del numero fermo per intero`);
    await o.page.screenshot({ path: `${out}/avvisi-numero-fermo-${w}.png` });
    await a.getByRole('button', { name: 'Ho visto' }).click();
    await o.page.locator('.line-alert.amber.seen').waitFor();
    shortRows[w] = await shortText(o.page);
    await o.page.screenshot({ path: `${out}/avvisi-numero-fermo-ho-visto-${w}.png` });
    await o.page.close();
  }
  log(`frase del numero fermo per intero a 1180, 820 e 390 px; riga ridotta di «Ho visto»: ${Object.entries(shortRows).map(([w, t]) => `${w} px «${t}»`).join(', ')}`);
  shift = 60_000; await page.waitForTimeout(4_000);
  assert.equal(await seen.count(), 1, 'i minuti che passano non riaprono l’avviso');
  // Il numero sale e si ferma di nuovo: valore nuovo, l'avviso si riapre.
  shift = 0; const again = Date.now() - 10.5 * 60_000; shape = () => ({ hookedAt: iso(changed - 30 * 60_000), cartonsChangedAt: iso(again) });
  await banner.locator('.line-alert.amber:not(.seen)').filter({ hasText: 'Il numero non sale da 10 min.' }).waitFor({ timeout: 8_000 });
  await banner.getByRole('button', { name: 'Ho visto' }).click();
  await banner.getByRole('button', { name: 'Apri' }).click();
  await banner.locator('.line-alert.amber:not(.seen)').waitFor();
  log('numero fermo: ambra, «Perché?», «Ho visto» lo riduce a una riga, un valore nuovo lo riapre');
  // Ritorno sulla pagina (standby dell'iPad, 2.6), con un visibilitychange finto e le letture dal vivo bloccate: l'ultima
  // lettura non vale più finché non ne arriva una nuova, come all'apertura. Nessun avviso calcolato sul dato vecchio,
  // nessun numero vecchio mostrato come attuale, nessun «Ponte non risponde» finto; con una lettura nuova tutto torna,
  // con «Perché?» ancora aperto (stesso episodio).
  const countN = page.locator('.ipad-count-n'), liveRow = page.locator('.ipad-live');
  await countN.filter({ hasText: /^12$/ }).waitFor();
  await banner.getByRole('button', { name: 'Perché?' }).click();
  await banner.locator('.line-alert-why').filter({ hasText: 'In una pausa è normale.' }).waitFor();
  blockLive = true; await page.waitForTimeout(500);
  const backAt = Date.now();
  await page.evaluate(() => {
    for (const v of ['hidden', 'visible']) { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }
    delete document.visibilityState;
  });
  await banner.waitFor({ state: 'detached', timeout: 1_000 });
  assert.equal(await countN.textContent(), '—', 'ritorno sulla pagina: nessun numero vecchio come attuale');
  assert.equal(await liveRow.textContent(), 'Lettura del conteggio dal vivo…');
  assert.equal(await page.locator('.line-silent').count(), 0, 'ritorno sulla pagina: nessun «Ponte non risponde» finto');
  const panelNow = await page.getByRole('region', { name: 'Stato del ponte' }).locator('.line-status-grid > div', { hasText: 'Ponte agganciato' }).locator('dd').textContent();
  await status.filter({ hasText: STATUS_146 }).waitFor({ timeout: 1_000 });
  await page.screenshot({ path: `${out}/avvisi-ritorno-sulla-pagina.png` });
  await page.waitForTimeout(6_500);
  assert.equal(await banner.count(), 0, 'letture ancora bloccate: nessun avviso');
  assert.equal(await countN.textContent(), '—', 'letture ancora bloccate: nessun numero');
  // Ripiego come prima della G1-3 (e come la schermata di avvio): senza una lettura nuova entro 10-15 s dal ritorno
  // compare «Ponte non risponde da N s», il conteggio dice che non si aggiorna, gli avvisi restano spenti.
  await page.locator('.line-silent', { hasText: 'Ponte non risponde da' }).waitFor({ timeout: 12_000 });
  const silentAt = Date.now() - backAt;
  assert.ok(silentAt >= 9_000 && silentAt <= 16_500, `ritorno senza letture: «Ponte non risponde» fra 10 e 15 s (${silentAt} ms)`);
  await liveRow.filter({ hasText: 'Il ponte non si aggiorna da' }).waitFor({ timeout: 1_000 });
  assert.equal(await banner.count(), 0, 'ritorno senza letture: gli avvisi restano spenti');
  const silentText = (await page.locator('.line-silent').textContent()).replace(/\s+/g, ' ').slice(0, 40);
  blockLive = false;
  await page.locator('.line-silent').waitFor({ state: 'detached', timeout: 8_000 });
  await banner.locator('.line-alert.amber').filter({ hasText: 'Il numero non sale da 10 min.' }).waitFor({ timeout: 8_000 });
  await countN.filter({ hasText: /^12$/ }).waitFor({ timeout: 1_000 });
  assert.equal(await banner.locator('.line-alert-why').filter({ hasText: 'In una pausa è normale.' }).isVisible(), true, 'dopo il ritorno sulla pagina «Perché?» resta aperto');
  log(`ritorno sulla pagina con le letture bloccate: nessun avviso, conteggio «—» con «Lettura del conteggio dal vivo…», riquadro del ponte «${panelNow}», riga di stato uguale; senza lettura nuova «${silentText}…» dopo ${(silentAt / 1000).toFixed(1)} s, come prima della G1-3; con una lettura nuova sparisce e tornano avviso e numero, «Perché?» ancora aperto`);
  // Orologio della pagina (punto 2, prova facoltativa con page.clock di Playwright: l'orologio del PC non si tocca).
  // Pagina nuova; letture dal vivo bloccate solo lì; Date.now() della pagina salta di +1 h e poi di −1 h, performance.now()
  // no. Stesso avviso con gli stessi minuti, conteggio aggiornato da pochi secondi, nessun «Ponte non risponde» finto.
  // Con l'orologio indietro il dato invecchia lo stesso: «Ponte non risponde» compare circa 30 s dopo l'ultima lettura.
  const clocked = await open({ width: 1180, height: 820 }, '.ipad-run-head', true);
  const cp = clocked.page;
  const minutesShown = async () => Number((await cp.locator('.line-alert.amber').filter({ hasText: /^Il numero non sale da/ }).locator('.line-alert-text').textContent()).match(/da (\d+) min/)[1]);
  await cp.locator('.line-alert.amber').filter({ hasText: /^Il numero non sale da 1[01] min\./ }).waitFor({ timeout: 8_000 });
  const fresh = async label => {
    const ageS = Number((await cp.locator('.ipad-live').textContent()).match(/aggiornato (\d+) s fa/)?.[1]);
    assert.ok(ageS >= 0 && ageS < 20, `${label}: conteggio aggiornato da pochi secondi (${ageS} s)`);
    assert.equal(await cp.locator('.line-silent').count(), 0, `${label}: nessun «Ponte non risponde» finto`);
    const m = await minutesShown(); assert.ok(m >= 10 && m <= 11, `${label}: stesso avviso, ${m} min`);
    return `${m} min, conteggio di ${ageS} s fa`;
  };
  clocked.block(true);
  const blockedFrom = Date.now();
  const seenClock = [];
  for (const [jump, label] of [[3_600_000, '+1 h'], [-3_600_000, '−1 h']]) {
    await cp.clock.setSystemTime(Date.now() + jump);
    await cp.waitForTimeout(6_000);
    seenClock.push(`${label}: ${await fresh(`orologio della pagina ${label}`)}`);
  }
  await cp.locator('.line-silent').waitFor({ timeout: Math.max(1_000, blockedFrom + 40_000 - Date.now()) });
  const silentAfter = Date.now() - blockedFrom;
  assert.ok(silentAfter >= 25_000, `«Ponte non risponde» solo dopo 30 s senza letture (${silentAfter} ms dal blocco)`);
  clocked.block(false);
  await cp.locator('.line-silent').waitFor({ state: 'detached', timeout: 8_000 });
  assert.deepEqual(clocked.errors.filter(e => !/Failed to load resource|net::/.test(e)), [], 'orologio della pagina: nessun errore');
  await cp.close();
  log(`orologio della pagina spostato con le letture bloccate: ${seenClock.join('; ')}; con l’orologio indietro «Ponte non risponde» dopo ${(silentAfter / 1000).toFixed(0)} s senza letture`);
  // Ponte mai visto (live: null), lavorazione aperta, ritorno sulla pagina senza letture (nota della #67): dopo i 10 s il
  // conteggio resta «Nessun dato dal ponte…», mai «non si aggiorna da ? s».
  const never = await open({ width: 1180, height: 820 }, '.ipad-run-head', false, true), np = never.page;
  const neverRow = np.locator('.ipad-live');
  await neverRow.filter({ hasText: 'Nessun dato dal ponte' }).waitFor({ timeout: 10_000 });
  never.block(true); await np.waitForTimeout(500);
  await np.evaluate(() => {
    for (const v of ['hidden', 'visible']) { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }
    delete document.visibilityState;
  });
  const neverSeen = new Set();
  for (let i = 0; i < 16; i++) { neverSeen.add((await neverRow.textContent()).replace(/\s+/g, ' ')); await np.waitForTimeout(1_000); }
  assert.ok([...neverSeen].every(t => !t.includes('?') && !t.includes('non si aggiorna')), `ponte mai visto: mai «non si aggiorna da ? s» (${[...neverSeen].join(' | ')})`);
  assert.ok((await neverRow.textContent()).includes('Nessun dato dal ponte'), 'ponte mai visto, ritorno senza letture: resta «Nessun dato dal ponte…»');
  await np.screenshot({ path: `${out}/avvisi-ponte-mai-visto-ritorno.png` });
  assert.deepEqual(never.errors.filter(e => !/Failed to load resource|net::/.test(e)), [], 'ponte mai visto: nessun errore');
  await np.close();
  log(`ponte mai visto, lavorazione aperta, ritorno senza letture: riga del conteggio ${[...neverSeen].map(t => `«${t.slice(0, 40)}»`).join(', ')}`);
  // «Ho visto» e ponte muto: con il dato vecchio la pagina non sa quali avvisi ci sono e non toglie niente; con il dato di
  // nuovo fresco e la stessa fermata l'avviso resta ridotto. Con un dato fresco senza l'avviso (LOGO! non raggiungibile per
  // un momento) la chiave si toglie: quando la fermata torna, l'avviso si riapre.
  const stallShape = shape;
  await banner.locator('.line-alert.amber:not(.seen)').filter({ hasText: /^Il numero non sale da/ }).getByRole('button', { name: 'Ho visto' }).click();
  await banner.locator('.line-alert.amber.seen').waitFor();
  shape = now => ({ ...stallShape(now), lastSeenAt: iso(now - 40_000) });
  await page.locator('.line-silent', { hasText: 'Ponte non risponde da' }).waitFor({ timeout: 8_000 });
  assert.equal(await banner.count(), 0, 'ponte muto: nessun avviso');
  shape = stallShape;
  await page.locator('.line-silent').waitFor({ state: 'detached', timeout: 8_000 });
  await banner.locator('.line-alert.amber.seen').filter({ hasText: /^Il numero non sale da/ }).waitFor({ timeout: 8_000 });
  assert.equal(await banner.locator('.line-alert:not(.seen)').count(), 0, 'dopo il ponte muto «Ho visto» resta');
  shape = now => ({ ...stallShape(now), plcReachable: false });
  await banner.waitFor({ state: 'detached', timeout: 8_000 });
  shape = stallShape;
  const back = banner.locator('.line-alert.amber:not(.seen)').filter({ hasText: /^Il numero non sale da/ });
  await back.waitFor({ timeout: 8_000 });
  // «Perché?» aperto: con il ponte muto resta; dopo «LOGO! non raggiungibile» per un momento si chiude, come «Ho visto».
  await back.getByRole('button', { name: 'Perché?' }).click();
  await back.locator('.line-alert-why').waitFor();
  shape = now => ({ ...stallShape(now), lastSeenAt: iso(now - 40_000) });
  await page.locator('.line-silent', { hasText: 'Ponte non risponde da' }).waitFor({ timeout: 8_000 });
  shape = stallShape;
  await back.locator('.line-alert-why').waitFor({ timeout: 8_000 });
  shape = now => ({ ...stallShape(now), plcReachable: false });
  await banner.waitFor({ state: 'detached', timeout: 8_000 });
  shape = stallShape;
  await back.waitFor({ timeout: 8_000 });
  assert.equal(await banner.locator('.line-alert-why').count(), 0, 'dopo «LOGO! non raggiungibile» per un momento «Perché?» riparte chiuso');
  log('«Ho visto» e «Perché?» restano dopo il ponte muto (con il dato vecchio non si toglie niente); dopo «LOGO! non raggiungibile» per un momento il numero fermo si riapre, con «Perché?» chiuso');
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
  // Ritorno sulla pagina senza letture nuove (revisione del 14/12): con «Ponte non risponde» del ripiego le fotocellule
  // dell'ultima lettura non si mostrano come attuali; tornano con la lettura nuova.
  blockLive = true; await page.waitForTimeout(500);
  await page.evaluate(() => {
    for (const v of ['hidden', 'visible']) { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }
    delete document.visibilityState;
  });
  await page.locator('.line-silent', { hasText: 'Ponte non risponde da' }).waitFor({ timeout: 17_000 });
  assert.equal(await panel.locator('.line-status-grid > div', { hasText: 'Fotocellula' }).count(), 0, 'ritorno senza letture: nessuna fotocellula vecchia accanto a «Ponte non risponde»');
  blockLive = false;
  await page.locator('.line-silent').waitFor({ state: 'detached', timeout: 8_000 });
  await panel.locator('.line-status-grid > div', { hasText: 'Fotocellula A' }).getByText('Coperta').waitFor({ timeout: 8_000 });
  await alert('red').filter({ hasText: 'CHIUDI premuto alle' }).waitFor({ timeout: 8_000 });
  log('ritorno senza letture con le fotocellule: con «Ponte non risponde» nessuna fotocellula vecchia; tornano con la lettura nuova');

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
  // C3, movimento della pagina: con il promemoria acceso, dopo «Cerca», distanza fra il fondo della testa fissa e il
  // titolo «2 Avvio della produzione»; poi il promemoria sparisce (il ponte lascia la lavorazione) e si misura di quanti
  // px si sposta «Avvia produzione». A 1180×820, 820×1180 e 390×844, su pagine nuove (solo «Cerca»), con l'ancoraggio
  // dello scorrimento di Chromium e senza (overflow-anchor: none). Il titolo non finisce sotto la testa.
  const c3 = [];
  for (const [size, viewport] of [['1180×820', { width: 1180, height: 820 }], ['820×1180', { width: 820, height: 1180 }], ['390×844', { width: 390, height: 844 }]]) {
    for (const anchor of [true, false]) {
      const { page: p } = await open(viewport, '.ipad-start');
      if (!anchor) await p.addStyleTag({ content: '* { overflow-anchor: none !important; }' });
      await p.locator('.line-alert.amber').filter({ hasText: MANUAL }).waitFor({ timeout: 15_000 });
      await p.getByLabel('Oppure scrivi il codice o l’EAN').fill(code);
      await p.getByRole('button', { name: 'Cerca' }).click();
      c3.push({ size, anchor, p });
    }
  }
  const settled = async p => { await p.waitForTimeout(400); let last = NaN; for (let i = 0; i < 40; i++) { const y = await p.evaluate(() => scrollY); if (y === last) return; last = y; await p.waitForTimeout(150); } };
  const measure = p => p.evaluate(() => {
    const head = document.querySelector('.ipad-head').getBoundingClientRect();
    const title = [...document.querySelectorAll('h1.ipad-step')].find(h => h.textContent.includes('Avvio della produzione')).getBoundingClientRect();
    const go = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Avvia produzione').getBoundingClientRect();
    return { gap: Math.round(title.top - head.bottom), head: Math.round(head.height), go: Math.round(go.top), goBottom: Math.round(go.bottom), view: innerHeight, y: Math.round(scrollY) };
  });
  for (const m of c3) { await settled(m.p); m.before = await measure(m.p); }
  assert.deepEqual(c3.filter(m => m.before.gap < 0).map(m => m.size), [], 'dopo «Cerca» il titolo «2 Avvio della produzione» non finisce sotto la testa fissa');
  shape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(Date.now()) });
  await reminder.waitFor({ state: 'detached', timeout: 8_000 });
  for (const m of c3) { await m.p.locator('.line-alert').filter({ hasText: MANUAL }).waitFor({ state: 'detached', timeout: 15_000 }); await m.p.waitForTimeout(300); m.after = await measure(m.p); }
  for (const size of ['1180×820', '820×1180', '390×844']) {
    const a = c3.find(m => m.size === size && m.anchor), n = c3.find(m => m.size === size && !m.anchor);
    log(`C3 ${size}: titolo «2 Avvio della produzione» ${a.before.gap} px sotto la testa fissa (testa ${a.before.head} px con il promemoria, ${a.after.head} px senza); quando il promemoria sparisce «Avvia produzione» si sposta di ${a.after.go - a.before.go} px (${n.after.go - n.before.go} px senza ancoraggio dello scorrimento); prima ${a.before.go}–${a.before.goBottom} px su ${a.before.view}`);
  }
  for (const m of c3) await m.p.close();
  log('chiusura a mano: promemoria ambra, «Avvia» resta attivo, riga di stato uguale; sparisce quando il ponte lascia la lavorazione');
  // Ritorno sulla pagina sulla schermata di avvio, con l'articolo scelto. Fino alla lettura nuova l'avviso «Il ponte non
  // risponde» resta com'era al ritorno, al massimo 10 s (la pagina controlla ogni 5 s: fra 10 e 15 s). Un osservatore,
  // acceso prima del ritorno finto, registra ogni volta che l'avviso compare o sparisce (ms dal ritorno).
  const SILENT = 'Il ponte non risponde: i cartoni non verranno contati';
  const silentStart = page.getByRole('alert').filter({ hasText: SILENT });
  const comeBack = () => page.evaluate(text => {
    const on = () => [...document.querySelectorAll('[role=alert]')].some(e => e.textContent.includes(text));
    const t0 = performance.now(), seen = [{ t: 0, on: on() }]; window.__silentSeen = seen;
    window.__silentObs?.disconnect();
    window.__silentObs = new MutationObserver(() => { const v = on(); if (v !== seen[seen.length - 1].on) seen.push({ t: Math.round(performance.now() - t0), on: v }); });
    window.__silentObs.observe(document.body, { childList: true, subtree: true, characterData: true });
    for (const v of ['hidden', 'visible']) { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }
    delete document.visibilityState;
    return seen[0].on;
  }, SILENT);
  const silentSeen = () => page.evaluate(() => window.__silentSeen);
  const fmt = seen => seen.map(e => `${e.on ? 'acceso' : 'spento'} a ${e.t} ms`).join(', ');
  // 1) Ponte fresco, letture bloccate: niente lampo; senza lettura nuova compare fra 10 e 15 s. Un altro ritorno senza una
  // lettura nuova non fa ripartire l'attesa; con la lettura nuova sparisce.
  assert.equal(await silentStart.count(), 0, 'ponte fresco: nessun avviso all’avvio');
  blockLive = true; await page.waitForTimeout(500);
  const triedFrom = Date.now();
  assert.equal(await comeBack(), false);
  await silentStart.waitFor({ timeout: 20_000 });
  const silentOnAt = Date.now();
  const phase1 = await silentSeen();
  // Durante l'assenza, a riposo, nei 10 s prima di «Il ponte non risponde» i tentativi falliti si ripetono ogni 3 s, non
  // ogni 10 (richiesta del 14/12); i 3 s contano dalla fine del tentativo prima.
  const gapsOf = list => list.slice(1).map((t, i) => t - list[i]);
  const tries = liveTries.filter(t => t >= triedFrom && t < triedFrom + 10_000), gaps = gapsOf(tries);
  assert.ok(tries.length >= 3 && gaps.every(g => g <= 4_500), `ritorno a riposo con le letture che falliscono: un tentativo ogni 3 s (${gaps.join(', ')} ms)`);
  // Con l'avviso acceso si torna a 10 s (revisione del PC reparto del 14/12): l'ultimo tentativo prima dell'avviso, al più
  // uno già in attesa a 3 s, poi uno ogni 10 s.
  await page.waitForTimeout(21_000);
  const triesOn = [...liveTries.filter(t => t < silentOnAt).slice(-1), ...liveTries.filter(t => t >= silentOnAt)], gapsOn = gapsOf(triesOn);
  assert.ok(gapsOn.length >= 2 && gapsOn[0] <= 10_500 && gapsOn.slice(1).every(g => g >= 9_000), `con «Il ponte non risponde» acceso di nuovo un tentativo ogni 10 s (${triesOn.map(t => t - silentOnAt).join(', ')} ms dall’avviso)`);
  assert.ok(phase1[1]?.on && phase1[1].t >= 9_000 && phase1[1].t <= 16_000 && phase1.length === 2, `ritorno con il ponte fresco: nessun lampo, compare fra 10 e 15 s senza lettura (${fmt(phase1)})`);
  await page.screenshot({ path: `${out}/avvisi-avvio-ritorno-senza-letture.png` });
  assert.equal(await comeBack(), true);
  await page.waitForTimeout(3_000);
  const again1 = await silentSeen();
  assert.deepEqual(again1, [{ t: 0, on: true }], `un altro ritorno senza lettura nuova non fa ripartire l’attesa (${fmt(again1)})`);
  blockLive = false;
  await silentStart.waitFor({ state: 'detached', timeout: 15_000 });
  // Con la lettura nuova il ritorno è finito: di nuovo una lettura ogni 10 s a riposo.
  const readAgainAt = Date.now();
  await page.waitForTimeout(21_000);
  const triesAfter = liveTries.filter(t => t >= readAgainAt - 500), gapsAfter = gapsOf(triesAfter);
  assert.ok(triesAfter.length >= 2 && gapsAfter.every(g => g >= 9_000), `dopo la lettura nuova una lettura ogni 10 s (${gapsAfter.join(', ')} ms)`);
  log(`schermata di avvio, ritorno con il ponte fresco e le letture bloccate: nessun lampo; tentativi ogni ${gaps.map(g => (g / 1000).toFixed(1)).join('/')} s; senza lettura nuova l’avviso compare dopo ${(phase1[1].t / 1000).toFixed(1)} s, poi un tentativo ogni ${(gapsOn.at(-1) / 1000).toFixed(1)} s; un altro ritorno non lo spegne; sparisce con la lettura nuova, poi una lettura ogni ${gapsAfter.map(g => (g / 1000).toFixed(1)).join('/')} s`);
  // 2) La lettura nuova chiude l'attesa: ponte muto nella lettura subito dopo il ritorno (letture trattenute durante il
  // ritorno finto, poi servite con il ponte muto): l'avviso compare entro 3 s, non dopo 10.
  const freshShape = shape;
  let openGate; liveGate = new Promise(ok => { openGate = ok; });
  await page.waitForTimeout(500);
  shape = now => ({ ...freshShape(now), lastSeenAt: iso(now - 40_000) });
  assert.equal(await comeBack(), false);
  liveGate = null; openGate();
  await silentStart.waitFor({ timeout: 8_000 });
  const phase2 = await silentSeen();
  assert.ok(phase2[1]?.on && phase2[1].t <= 3_000, `la lettura nuova con il ponte muto chiude l’attesa (${fmt(phase2)})`);
  log(`schermata di avvio, ritorno e lettura nuova con il ponte muto: l’avviso compare dopo ${(phase2[1].t / 1000).toFixed(1)} s, senza aspettare 10 s`);
  // 3) Ponte muto con l'avviso acceso, letture bloccate: al ritorno l'avviso resta acceso, senza spegnersi nemmeno per un
  // attimo, anche dopo 10 s e con la lettura nuova (ancora muto); con il ponte di nuovo fresco sparisce.
  await silentStart.waitFor({ timeout: 1_000 });
  blockLive = true; await page.waitForTimeout(500);
  assert.equal(await comeBack(), true);
  await page.waitForTimeout(12_000);
  blockLive = false;
  const unblocked = Date.now();
  await readAt(r => r.at > unblocked, 15_000); await page.waitForTimeout(500);
  const phase3 = await silentSeen();
  assert.deepEqual(phase3, [{ t: 0, on: true }], `ritorno con il ponte muto: l’avviso resta acceso, senza spegnersi (${fmt(phase3)})`);
  shape = freshShape;
  await silentStart.waitFor({ state: 'detached', timeout: 15_000 });
  await page.evaluate(() => window.__silentObs?.disconnect());
  log('schermata di avvio, ritorno con il ponte muto: l’avviso resta acceso per 12 s senza letture e con la lettura nuova, senza spegnersi; sparisce con il ponte di nuovo fresco');
  // 4) Pagina nascosta davvero per più di 30 s (coperta del tutto da un'altra finestra o browser ridotto a icona sul PC
  // del reparto), con il ponte fresco: mentre è nascosta il dato non invecchia, quindi l'avviso non compare, né nella
  // pagina nascosta né al ritorno, prima o dopo la lettura nuova.
  blockLive = true; await page.waitForTimeout(500);
  await page.evaluate(text => {
    const on = () => [...document.querySelectorAll('[role=alert]')].some(e => e.textContent.includes(text));
    const t0 = performance.now(), seen = [{ t: 0, on: on() }]; window.__silentSeen = seen;
    window.__silentObs = new MutationObserver(() => { const v = on(); if (v !== seen[seen.length - 1].on) seen.push({ t: Math.round(performance.now() - t0), on: v }); });
    window.__silentObs.observe(document.body, { childList: true, subtree: true, characterData: true });
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange'));
  }, SILENT);
  await page.waitForTimeout(36_000);
  blockLive = false;
  const visibleAgain = Date.now();
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.visibilityState; });
  await readAt(r => r.at > visibleAgain, 15_000); await page.waitForTimeout(1_000);
  const phase4 = await silentSeen();
  await page.evaluate(() => window.__silentObs?.disconnect());
  assert.deepEqual(phase4, [{ t: 0, on: false }], `pagina nascosta per 36 s con il ponte fresco: l’avviso non compare, né mentre è nascosta né al ritorno (${fmt(phase4)})`);
  log('schermata di avvio, pagina nascosta per 36 s con il ponte fresco: l’avviso non compare, né mentre è nascosta né al ritorno');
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
  } // fine del percorso completo

  // Lampi dell'avviso d'aggancio durante le chiusure dal pulsante (N1). Lettura finta del ponte (shape) e session.close
  // vero, una lavorazione nuova per ogni sequenza. Un osservatore su .ipad-head conta ogni comparsa della frase dell'avviso
  // d'aggancio dentro .line-alerts (la riga del conteggio ha la stessa frase ed è fuori dalla testa). Si conta dalla riga
  // verde (a, b, c) o dalla prima lettura dopo il ricaricamento (d) fino a 12 s dopo la schermata di avvio. I tempi
  // vengono dalle letture della pagina (reads). Le quattro sequenze girano tutte; il controllo è alla fine.
  //   a) più di 5 s dopo la riga verde il ponte lascia la lavorazione; session.close 1,5 s dopo la lettura che lo vede;
  //   b) più di 5 s dopo la riga verde session.close; il ponte lascia la lavorazione 1,5 s dopo;
  //   c) entro 1 s dalla riga verde il ponte lascia la lavorazione; session.close 1,5 s dopo la lettura che lo vede;
  //   d) come c, subito dopo un ricaricamento della pagina con la lavorazione agganciata.
  let closes = 0;
  const closeByDevice = async id => {
    closes++;
    const res = await fetch(base + '/api/devices/production', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + created.token }, body: JSON.stringify({ eventId: `evt_lampi_${closes}`, type: 'session.close', sessionId: id, closeRequestId: `req_lampi_${closes}`, counterStart: 1_000 + 10 * closes, counterEnd: 1_001 + 10 * closes, cartons: 1, closedAt: new Date().toISOString(), anomalies: [] }) });
    assert.equal(res.status, 200, await res.text());
  };
  const watchFlashes = () => page.evaluate(text => {
    const head = document.querySelector('.ipad-head');
    const shown = () => [...head.querySelectorAll('.line-alerts .line-alert')].some(e => e.textContent.includes(text));
    window.__flashObs?.disconnect();
    window.__flashes = []; let was = shown();
    window.__flashObs = new MutationObserver(() => { const now = shown(); if (now && !was) window.__flashes.push(Date.now()); was = now; });
    window.__flashObs.observe(head, { childList: true, subtree: true, characterData: true });
  }, HOOK);
  const waitUntil = at => page.waitForTimeout(Math.max(0, at - Date.now()));
  const hookedRow = alert('green').filter({ hasText: GREEN });
  const flashes = {};
  for (const seq of ['a', 'b', 'c', 'd']) {
    shape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(Date.now() - 60_000) });
    const active = (await api()).state.sessions.find(s => s.status === 'active');
    if (active) await closeByDevice(active.id);
    await post({ type: 'production.start', code, operator: 'Operatore prova', ident: `8/${seq}`, counting: 'device' });
    const id = (await api()).state.sessions.find(s => s.status === 'active').id;
    const hookedAt = Date.now();
    shape = () => ({ sessionId: id, cartons: 1, hookedAt: iso(hookedAt), cartonsChangedAt: iso(hookedAt) });
    await page.getByRole('button', { name: 'Aggiorna' }).click();
    await page.locator('.ipad-run-head').filter({ hasText: `8/${seq}` }).waitFor({ timeout: 8_000 });
    if (seq === 'd') { await hookedRow.waitFor({ timeout: 8_000 }); await page.reload(); await page.locator('.ipad-head').waitFor(); await watchFlashes(); }
    await hookedRow.waitFor({ timeout: 8_000 });
    if (seq !== 'd') await watchFlashes();
    const green = Date.now();
    if (seq === 'b') {
      await waitUntil(green + 5_500); await closeByDevice(id);
      await page.waitForTimeout(1_500);
      const left = Date.now(); shape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(left) });
    } else {
      if (seq === 'a') await waitUntil(green + 5_500);
      const left = Date.now(); shape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(left) });
      const nullAt = await readAt(r => r.at >= left && r.sessionId === null, 8_000);
      await waitUntil(nullAt + 1_500); await closeByDevice(id);
    }
    await page.locator('.ipad-start').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(12_000);
    flashes[seq] = await page.evaluate(() => window.__flashes.length);
    log(`lampi, sequenza ${seq}: ${flashes[seq]} comparse dell’avviso d’aggancio fino a 12 s dopo la schermata di avvio`);
  }
  assert.deepEqual(flashes, { a: 0, b: 0, c: 0, d: 0 }, 'nessun lampo dell’avviso d’aggancio durante le chiusure dal pulsante');
  assert.deepEqual(errors.filter(e => !/Failed to load resource|net::/.test(e)), [], 'nessun errore nella pagina');
  // G2-2, avviso d'aggancio con il segnale di versione acceso (D3, D4). Pagina nuova; /live dal server vero
  // (route.fetch), con version e appVersion veri: la prova cambia solo serverTime e live (vshape, vshift). Prima di ogni
  // caso «Aggiorna» e una lettura /live con la versione, così D3 è acceso e la lettura dei 2 minuti non cade nella prova.
  // Le GET /api/workspace si contano senza /live e /receipt. Tetto dell'attesa: ALERT_LIMITS.rereadMaxMs, 10 s.
  if (!onlyFlashes) {
    const REREAD_MAX = 10_000;
    const vp = await (await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true })).newPage();
    const vErrors = []; vp.on('pageerror', e => vErrors.push(e.message)); vp.on('console', m => { if (m.type() === 'error') vErrors.push(m.text()); });
    const idle = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(Date.now() - 3_600_000) });
    let vshape = idle; let vshift = 0; const vreads = [];
    await vp.route('**/api/workspace/live', async r => {
      const res = await r.fetch(); const body = await res.json();
      const now = Date.now() + vshift;
      body.serverTime = iso(now);
      body.live = { lastSeenAt: iso(now - 1_000), at: iso(now - 1_000), plcReachable: true, sessionId: null, cartons: 0, queueLength: 0, bridgeVersion: '1.4.6', printer: null, hookedAt: null, cartonsChangedAt: null, ...vshape(now) };
      vreads.push({ at: Date.now(), version: body.version, sessionId: body.live.sessionId });
      return r.fulfill({ status: res.status(), json: body });
    });
    const wsGet = u => u.pathname === '/api/workspace';
    const vgets = []; vp.on('request', r => { if (r.method() === 'GET' && wsGet(new URL(r.url()))) vgets.push(Date.now()); });
    const vReadAt = async (pred, ms) => { const end = Date.now() + ms; for (;;) { const x = vreads.find(pred); if (x) return x.at; assert.ok(Date.now() < end, 'lettura dal vivo attesa'); await vp.waitForTimeout(50); } };
    const vfresh = async () => {
      await Promise.all([vp.waitForResponse(r => r.request().method() === 'GET' && wsGet(new URL(r.url()))), vp.getByRole('button', { name: 'Aggiorna' }).click()]);
      const t = Date.now(); await vReadAt(x => x.at > t && Number.isInteger(x.version), 12_000);
    };
    const vbanner = vp.getByRole('region', { name: 'Avvisi della linea' });
    const vhook = tone => vbanner.locator(`.line-alert.${tone}`).filter({ hasText: HOOK });
    const vgreen = vbanner.locator('.line-alert.green').filter({ hasText: GREEN });
    // Prima comparsa dell'avviso d'aggancio nel banner (anche un lampo); la riga del conteggio (.ipad-live) resta fuori.
    const vwatch = () => vp.evaluate(text => {
      const shown = () => [...document.querySelectorAll('.line-alert')].some(e => e.textContent.includes(text));
      window.__vObs?.disconnect(); window.__vHook = shown() ? Date.now() : null;
      window.__vObs = new MutationObserver(() => { if (window.__vHook === null && shown()) window.__vHook = Date.now(); });
      window.__vObs.observe(document.body, { childList: true, subtree: true, characterData: true });
    }, HOOK);
    const vHookAt = () => vp.evaluate(() => window.__vHook);
    const startRun = async ident => { await post({ type: 'production.start', code, operator: 'Operatore prova', ident, counting: 'device' }); return (await api()).state.sessions.find(s => s.status === 'active'); };
    const closeByHand = r => post({ type: 'production.close', sessionId: r.id, override: 'Prova G2-2', cartons: 0 });
    // Il ponte aggancia r e lo segue da più del tetto, poi «Aggiorna» e una lettura con la versione.
    const hookFor = async r => {
      const at = Date.now(); vshape = () => ({ sessionId: r.id, cartons: 1, hookedAt: iso(at), cartonsChangedAt: iso(at) });
      await vgreen.waitFor({ timeout: 8_000 });
      await vp.waitForTimeout(REREAD_MAX + 1_000);
      await vfresh();
    };

    // (a) Il ponte aggancia A con D3 già acceso; A chiusa a mano e B avviata dall'API, il ponte resta su A: l'avviso
    //     d'aggancio compare ambra appena la pagina ha B (entro 20 s dall'avvio) e diventa rosso a 30 s.
    const runA = await startRun('9/a');
    await vp.goto(base + '/linea'); await vp.locator('.ipad-run-head').filter({ hasText: '9/a' }).waitFor();
    await vfresh();
    await hookFor(runA);
    await closeByHand(runA); const runB = await startRun('9/b'); const startedB = Date.now();
    await vp.locator('.ipad-run-head').filter({ hasText: '9/b' }).waitFor({ timeout: 20_000 });
    const hasB = Date.now();
    await vhook('amber').waitFor({ timeout: 1_500 });
    const amberB = Date.now();
    assert.ok(amberB - startedB <= 20_000, `(a) avviso d’aggancio ${amberB - startedB} ms dopo l’avvio di B (al massimo 20 s)`);
    vshift = 31_000;
    await vhook('red').waitFor({ timeout: 5_000 });
    vshift = 0;
    log(`G2-2 (a): con il ponte rimasto sulla lavorazione chiusa a mano, avviso d’aggancio ambra ${((amberB - hasB) / 1000).toFixed(1)} s dopo che la pagina ha la nuova (${((amberB - startedB) / 1000).toFixed(1)} s dall’avvio), rosso a 30 s`);
    await closeByHand(runB); vshape = idle;

    // (b) Chiusura dal pulsante come il ponte 1.4.6 (segnale senza lavorazione, session.close entro 1 s): nei 15 s dopo
    //     esattamente una GET /api/workspace e mai l'avviso d'aggancio.
    const runC = await startRun('9/c');
    await vfresh(); await vp.locator('.ipad-run-head').filter({ hasText: '9/c' }).waitFor({ timeout: 5_000 });
    await hookFor(runC);
    await vwatch();
    const leftC = Date.now(); vshape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(leftC) });
    await vp.waitForTimeout(500);
    await closeByDevice(runC.id);
    await vp.locator('.ipad-start').waitFor({ timeout: REREAD_MAX + 5_000 });
    await vp.waitForTimeout(Math.max(0, leftC + REREAD_MAX + 5_000 - Date.now()));
    const getsC = vgets.filter(g => g >= leftC && g <= leftC + REREAD_MAX + 5_000);
    assert.equal(getsC.length, 1, `(b) chiusura dal pulsante: GET /api/workspace nei ${(REREAD_MAX + 5_000) / 1000} s dopo (${getsC.length})`);
    assert.equal(await vHookAt(), null, '(b) nessun lampo dell’avviso d’aggancio');
    log(`G2-2 (b): chiusura dal pulsante: 1 lettura completa (${((getsC[0] - leftC) / 1000).toFixed(1)} s dopo il segnale senza lavorazione), nessun avviso d’aggancio in ${(REREAD_MAX + 5_000) / 1000} s`);

    // (c) Il ponte lascia A senza chiuderla: la versione non cambia, nessuna GET dal cambio fino a 1 s dopo il tetto;
    //     l'avviso d'aggancio non c'è 1 s prima del tetto e c'è al più tardi 1 s dopo. Il cambio si conta dalla prima
    //     /live senza lavorazione servita alla pagina.
    const runD = await startRun('9/d');
    await vfresh(); await vp.locator('.ipad-run-head').filter({ hasText: '9/d' }).waitFor({ timeout: 5_000 });
    await hookFor(runD);
    await vwatch();
    const leftD = Date.now(); vshape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(leftD) });
    const nullD = await vReadAt(x => x.at >= leftD && x.sessionId === null, 8_000);
    await vp.waitForTimeout(Math.max(0, nullD + REREAD_MAX - 1_000 - Date.now()));
    assert.equal(await vHookAt(), null, '(c) nessun avviso d’aggancio 1 s prima del tetto');
    await vhook('amber').waitFor({ timeout: Math.max(100, nullD + REREAD_MAX + 1_000 - Date.now()) });
    const hookD = await vHookAt();
    await vp.waitForTimeout(Math.max(0, nullD + REREAD_MAX + 1_000 - Date.now()));
    const getsD = vgets.filter(g => g >= leftD && g <= nullD + REREAD_MAX + 1_000);
    assert.equal(getsD.length, 0, `(c) versione invariata: nessuna GET /api/workspace dal cambio a 1 s dopo il tetto (${getsD.length})`);
    assert.ok(hookD >= nullD + REREAD_MAX - 1_000 && hookD <= nullD + REREAD_MAX + 1_000, `(c) avviso d’aggancio a ${hookD - nullD} ms dal cambio (tetto ${REREAD_MAX} ms)`);
    log(`G2-2 (c): il ponte lascia la lavorazione senza chiuderla: nessuna lettura completa, avviso d’aggancio ambra ${((hookD - nullD) / 1000).toFixed(1)} s dopo il cambio (tetto 10 s)`);

    // (c-bis) Come (c), ma un salvataggio da fuori subito dopo il cambio fa partire la ricarica (D2), che resta senza
    //     risposta: il tetto vale lo stesso. La GET deve partire dopo il cambio e prima del tetto.
    await hookFor(runD);
    const vheld = []; let vholding = false;
    const vhold = r => { if (vholding && r.request().method() === 'GET') { vheld.push({ r, at: Date.now() }); return; } return r.continue(); };
    await vp.route(wsGet, vhold);
    await vwatch();
    vholding = true;
    const leftE = Date.now(); vshape = () => ({ sessionId: null, hookedAt: null, cartonsChangedAt: iso(leftE) });
    await post({ type: 'product.add', product: { code: '00391', name: 'Articolo c-bis PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    const nullE = await vReadAt(x => x.at >= leftE && x.sessionId === null, 8_000);
    await vhook('amber').waitFor({ timeout: Math.max(100, nullE + REREAD_MAX + 1_000 - Date.now()) });
    const hookE = await vHookAt();
    vholding = false;
    assert.ok(vheld.length >= 1 && vheld[0].at >= nullE && vheld[0].at < nullE + REREAD_MAX, `(c-bis) ricarica (D2) partita dopo il cambio e prima del tetto (${vheld.length ? vheld[0].at - nullE : '—'} ms)`);
    assert.ok(hookE <= nullE + REREAD_MAX + 1_000, `(c-bis) con la ricarica in volo, avviso d’aggancio a ${hookE - nullE} ms dal cambio (tetto ${REREAD_MAX} ms)`);
    log(`G2-2 (c-bis): ricarica partita ${((vheld[0].at - nullE) / 1000).toFixed(1)} s dopo il cambio e mai finita: avviso d’aggancio ambra ${((hookE - nullE) / 1000).toFixed(1)} s dopo il cambio (tetto 10 s)`);
    for (const h of vheld) await h.r.abort().catch(() => {});
    await vp.unroute(wsGet, vhold);
    await closeByHand(runD); vshape = idle;
    await vp.getByRole('button', { name: 'Aggiorna' }).click(); await vp.locator('.ipad-start').waitFor({ timeout: 10_000 });
    assert.deepEqual(vErrors.filter(e => !/Failed to load resource|net::/.test(e)), [], 'G2-2: nessun errore nella pagina');
  }
  ok = true;
} finally {
  await browser.close();
  const revoked = await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'revoke', id: created.device.id }) });
  if (revoked.status !== 200) { ok = false; console.log('! dispositivo di prova non revocato: ' + revoked.status); }
}
console.log(ok ? 'AVVISI LINEA SUPERATI' : 'AVVISI LINEA FALLITI');
