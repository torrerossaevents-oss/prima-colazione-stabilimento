/**
 * «Ultima etichetta» sulla pagina Linea (G4-2) su un'anteprima LOCALE con archivio di prova VUOTO. Solo dati PROVA.
 * - Lavorazioni, stop, «Annulla» e «Fatto» sono veri: passano dalle route del gestionale (dominio vero). Per «Sì, è
 *   l'ultima» il server deve vedere il ponte nuovo: un dispositivo di prova manda a /api/devices/production heartbeat con
 *   la capability labelStop e printer.halt (al massimo uno ogni 5 s, come salva il server). Il dispositivo è revocato alla fine.
 * - La lettura dal vivo della pagina viene dal server vero (versione dell'archivio vera), con il blocco `live` scelto dal
 *   test: capability, printer.halt, ultimo invio, ora del server (shift) e ponte muto.
 * Pulsante presente/assente, conferma, S1, S2, E1 su A/avvio/B, S3 ambra e rossa, S4, Annulla con e senza comando, E2
 * (due testi), E3 (due testi) con «Fatto» dopo CHIUDI, «Ultimo stato noto», frasi del tasto PAUSE. Ogni stato a
 * 1180×820, 820×1180 e 1600×900 con la regola tipografica, pulsanti di almeno 44 px e nessuna sovrapposizione.
 * Usage: npm run dev (other terminal), then: node tests/ui/linea-ultima.mjs http://localhost:5173 [outDir]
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
const post = async action => { const { version } = await api(); const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'ultima-' + crypto.randomUUID() }) }); const text = await res.text(); assert.equal(res.status, 200, text); return JSON.parse(text); };
const iso = ms => new Date(ms).toISOString();
const hhmm = ms => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(ms));
const ddmm = ms => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(ms));
assert.equal((await api()).version, 0, 'test database must start empty');

const A = '00410', B = '00420';
await post({ type: 'product.add', product: { code: A, name: 'Crostatina PROVA A', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, piecesPerCarton: 20 } });
await post({ type: 'product.add', product: { code: B, name: 'Crostatina PROVA B', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, piecesPerCarton: 20 } });
await post({ type: 'settings.update', settings: { productionArea: 'Cella frigo' } });
await post({ type: 'labels.import', labels: [
  { id: 'prova-ultima-a', folder: 'PROVA ULTIMA', name: 'CROSTATINA A PROVA.nlbl', codes: [A], status: 'ok', zplFile: 'PROVA__ULTIMA_A.zpl', zplSha256: 'a'.repeat(64) },
  { id: 'prova-ultima-b', folder: 'PROVA ULTIMA', name: 'CROSTATINA B PROVA.nlbl', codes: [B], status: 'ok', zplFile: 'PROVA__ULTIMA_B.zpl', zplSha256: 'b'.repeat(64) },
] });
await post({ type: 'settings.update', settings: { labelPrint: 'automatica' } });
const created = await (await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'create', name: 'Ponte prova ultima etichetta' }) })).json();
assert.ok(created.token, 'dispositivo di prova creato');
// Heartbeat veri del ponte nuovo (per il controllo del server su production.labelLast): uno ogni 5 s al massimo.
let lastBeat = 0;
const beat = async halt => {
  const wait = lastBeat + 5_600 - Date.now(); if (wait > 0) await new Promise(ok => setTimeout(ok, wait));
  const res = await fetch(base + '/api/devices/production', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + created.token }, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.4.6.4', plc: { reachable: true }, queueLength: 0, session: null, capabilities: ['labelStop'], printer: { mode: 'automatica', state: 'pronta', message: null, templates: 2, lastJob: null, halt } }) });
  const text = await res.text(); assert.equal(res.status, 200, text); const body = JSON.parse(text); assert.equal(body.status?.stored, true, 'heartbeat salvato'); lastBeat = Date.now();
};
const COND = /se è gialla|se NON è gialla|solo se la spia PAUSE è gialla/;
const VIEWPORTS = [[1180, 820], [820, 1180], [1600, 900]];
const browser = await chromium.launch();
let ok = false;
try {
  const startRun = async ident => { const code = ident.endsWith('A') ? A : B; await post({ type: 'production.start', code, operator: 'Operatore PROVA', ident, counting: 'device' }); return (await api()).state.sessions.find(s => s.status === 'active'); };
  const closeRun = async (run, n) => { const res = await fetch(base + '/api/devices/production', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + created.token }, body: JSON.stringify({ eventId: `evt_ultima_${n}`, type: 'session.close', sessionId: run.id, closeRequestId: `req_ultima_${n}`, counterStart: 100, counterEnd: 110, cartons: 10, closedAt: new Date().toISOString(), anomalies: [] }) }); assert.equal(res.status, 200, await res.text()); };
  let runA = await startRun('1/A');
  assert.equal(runA.label?.auto, true, 'lavorazione di A con la stampa automatica');
  // Blocco live della pagina: ponte nuovo fresco e agganciato alla lavorazione aperta, salvo quello che il test cambia.
  const cur = { caps: ['labelStop'], version: '1.4.6.4', halt: null, job: null, stale: false, hook: runA.id };
  let shift = 0;
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true })).newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const posted = []; page.on('request', r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/workspace') posted.push(JSON.parse(r.postData() ?? '{}')); });
  await page.route('**/api/workspace/live', async r => {
    const res = await r.fetch(); const body = await res.json();
    const now = Date.now() + shift; body.serverTime = iso(now);
    body.live = { lastSeenAt: iso(now - (cur.stale ? 40_000 : 1_000)), at: iso(now - 1_000), plcReachable: true, sessionId: cur.hook, cartons: 10, queueLength: 0, bridgeVersion: cur.version, capabilities: cur.caps,
      printer: { mode: 'automatica', state: 'pronta', message: null, templates: 2, lastSentAt: null, lastJob: cur.job, ...(cur.halt === undefined ? {} : { halt: cur.halt }) }, hookedAt: iso(now - 300_000), cartonsChangedAt: iso(now - 30_000) };
    return r.fulfill({ status: res.status(), json: body });
  });
  const reload = async () => { await page.getByRole('button', { name: 'Aggiorna' }).click(); await page.waitForTimeout(400); };
  await page.goto(base + '/linea'); await page.locator('.ipad-run-head').waitFor();
  const button = page.getByRole('button', { name: 'Ultima etichetta', exact: true });
  const alertRow = page.locator('.last-label-alert');
  const alertIs = async (kind, tone, text) => { const any = page.locator(`.last-label-alert[data-kind="${kind}"].${tone}`); const row = text ? any.filter({ has: page.locator('.line-alert-text', { hasText: text }) }) : any; await row.waitFor({ timeout: 12_000 }); if (text) assert.equal((await row.locator('.line-alert-text').textContent()).trim(), text); return row; };
  const absentFor = async (loc, ms = 4_000) => { await page.waitForTimeout(ms); assert.equal(await loc.count(), 0); };

  // Tipografia (nero o bianco, peso 400), pulsanti di almeno 44 px, nessuna sovrapposizione, niente scorrimento orizzontale; una schermata per misura.
  const shots = async name => {
    for (const [width, height] of VIEWPORTS) {
      await page.setViewportSize({ width, height }); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(350);
      const report = await page.evaluate(() => {
        const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
        const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
        const scope = [...document.querySelectorAll('.line-alerts, .last-label-confirm, .last-label-btn')];
        const bad = []; const boxes = [];
        for (const root of scope) { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const t = w.currentNode; const el = t.parentElement; if (!el || !t.textContent.trim() || el.closest('svg')) continue; const st = getComputedStyle(el); if (st.display === 'none' || st.visibility === 'hidden') continue; if (st.fontWeight !== '400' || st.color !== (isDark(bgOf(el)) ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)')) bad.push(t.textContent.trim().slice(0, 30) + ' ' + st.color + ' ' + st.fontWeight); const r = document.createRange(); r.selectNodeContents(t); for (const b of r.getClientRects()) if (b.width > 1 && b.height > 1) boxes.push({ el, b, text: t.textContent.trim().slice(0, 30) }); } }
        const overlap = []; for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const a = boxes[i], c = boxes[j]; if (a.el === c.el) continue; const x = Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left), y = Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top); if (x > 2 && y > 3) overlap.push(`${a.text} / ${c.text}`); }
        const small = [...document.querySelectorAll('.line-alerts button, .last-label-confirm button, .last-label-btn')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height < 44; }).map(b => b.textContent);
        return { bad: bad.slice(0, 6), overlap: [...new Set(overlap)].slice(0, 6), small, wide: document.documentElement.scrollWidth > window.innerWidth + 1 };
      });
      assert.deepEqual(report, { bad: [], overlap: [], small: [], wide: false }, `${name} ${width}×${height}: tipografia, sovrapposizioni, 44 px, niente scorrimento orizzontale`);
      await page.screenshot({ path: `${out}/ultima-${name}-${width}x${height}.png` });
    }
    await page.setViewportSize({ width: 1180, height: 820 });
  };
  // Frasi del tasto PAUSE nella pagina: «premi PAUSE» sempre con la condizione sulla spia nella stessa frase; mai «ripartita».
  const pausePhrases = async () => {
    const text = (await page.locator('.ipad-app').innerText()).replace(/\s+/g, ' ');
    for (const s of text.split(/(?<=[.…?])\s+/)) if (/premi PAUSE/i.test(s)) assert.match(s, COND, `«premi PAUSE» con la condizione: «${s}»`);
    assert.doesNotMatch(text, /ripartit/i, 'nessun «ripartita» nella pagina');
  };

  // 1. Pulsante assente: impostazione spenta, ponte 1.4.6 senza capability, ponte muto, nessuna lettura nuova (noRead).
  await page.locator('.ipad-live.ok').waitFor({ timeout: 10_000 });
  await absentFor(button);
  log('impostazione «Ultima etichetta» spenta: nessun pulsante');
  await post({ type: 'settings.update', settings: { lastLabelButton: true } });
  assert.equal((await api()).state.settings.lastLabelButton, true, 'impostazione salvata dal server');
  await reload(); await button.waitFor({ timeout: 8_000 });
  cur.caps = ['closePending', 'sensors']; cur.version = '1.4.6'; cur.halt = undefined;
  await button.waitFor({ state: 'detached', timeout: 8_000 });
  await page.screenshot({ path: `${out}/ultima-ponte-146-1180x820.png` });
  log('ponte 1.4.6 (senza capability labelStop, senza printer.halt): nessun pulsante, nessuna scritta');
  cur.caps = ['labelStop']; cur.version = '1.4.6.4'; cur.halt = null;
  await button.waitFor({ timeout: 8_000 });
  cur.stale = true; await button.waitFor({ state: 'detached', timeout: 8_000 });
  cur.stale = false; await button.waitFor({ timeout: 8_000 });
  log('ponte muto (ultimo segnale 40 s prima): nessun pulsante; di nuovo fresco: pulsante');
  let blocked = false;
  await page.route('**/api/workspace/live', r => blocked ? r.abort('failed') : r.fallback());
  blocked = true; await page.waitForTimeout(500);
  await page.evaluate(() => { for (const v of ['hidden', 'visible']) { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); } delete document.visibilityState; });
  await button.waitFor({ state: 'detached', timeout: 2_000 });
  await page.locator('.line-silent', { hasText: 'Ponte non risponde da' }).waitFor({ timeout: 17_000 });
  assert.equal(await button.count(), 0, 'noRead: nessun pulsante');
  blocked = false; await button.waitFor({ timeout: 10_000 });
  log('ritorno sulla pagina senza letture nuove (noRead): nessun pulsante, anche con «Ponte non risponde»; con una lettura nuova torna');
  await shots('pulsante');

  // 2. Conferma; «Indietro»; poi «Sì, è l'ultima» con il server vero (heartbeat con la capability) e un doppio tocco.
  await button.click();
  const confirm = page.getByRole('dialog', { name: `Ultima etichetta di ${A}?` });
  await confirm.waitFor();
  for (const t of [`Ultima etichetta di ${A}?`, "L'etichettatrice si ferma dopo l'etichetta dell'ultimo cartone e riparte da sola quando avvii il prossimo prodotto.", "Premi quando l'ultimo cartone di questo prodotto ha già l'etichetta."]) assert.equal(await confirm.getByText(t, { exact: true }).count(), 1, `conferma: «${t}»`);
  await confirm.getByLabel('Operatore').fill('Operatore PROVA');
  await shots('conferma');
  await confirm.getByRole('button', { name: 'Indietro' }).click();
  await confirm.waitFor({ state: 'detached' }); await button.waitFor();
  await beat(null);
  await button.click(); await confirm.getByLabel('Operatore').fill('Operatore PROVA');
  const jobsBefore = (await api()).state.sessions.find(s => s.id === runA.id).label.jobs.length;
  await confirm.getByRole('button', { name: "Sì, è l'ultima" }).dblclick();
  await page.locator('.ipad-toast', { hasText: '"Ultima etichetta" richiesta' }).waitFor({ timeout: 10_000 });
  const s1 = await alertIs('S1', 'amber', 'Ultima etichetta richiesta: aspetto il PC del reparto… Non premere ancora CHIUDI.');
  await page.waitForTimeout(1_500);
  const afterA = (await api()).state.sessions.find(s => s.id === runA.id);
  const requests = posted.filter(p => p.action?.type === 'production.labelLast');
  assert.equal(afterA.label.stop?.id, `${runA.id}:u1`, 'stop registrato dal server'); assert.equal(afterA.label.stopSeq, 1, 'un solo stop');
  assert.equal(afterA.label.jobs.length, jobsBefore, 'niente in label.jobs');
  assert.ok(requests.length >= 1 && new Set(requests.map(p => p.requestId)).size === 1, `doppio tocco: stesso requestId (${requests.length} invii)`);
  assert.equal((await api()).recentAudit.filter(a => a.action === 'production.labelLast').length, 1, 'una sola riga di storico');
  assert.equal(await button.count(), 0, 'dopo lo stop il pulsante sparisce');
  assert.equal(await s1.getByRole('button', { name: "Annulla: non era l'ultima" }).count(), 1, 'S1: Annulla');
  await shots('s1');
  log(`«Sì, è l'ultima» con il server vero: stop ${afterA.label.stop.id}, niente in label.jobs, doppio tocco con lo stesso requestId (${requests.length} invii, 1 riga di storico), S1 ambra con Annulla`);
  const u1 = afterA.label.stop.id;

  // 3. S2 (in-pausa sulla lavorazione di A), E1 dal ponte (incerta) ed E1 dall'ora (S1 oltre notAfter).
  cur.halt = { stopId: u1, sessionId: runA.id, state: 'in-pausa', cause: null, at: iso(Date.now() - 5_000), pausedSince: iso(Date.now() - 5_000), message: null };
  const s2 = await alertIs('S2', 'blue', `Comando di pausa mandato alla Zebra alle ${hhmm(Date.now() - 5_000)}. La spia PAUSE della Zebra deve essere gialla. Ora puoi premere CHIUDI.`);
  assert.equal(await s2.getByRole('button', { name: "Annulla: non era l'ultima" }).count(), 1);
  // Riga dell'etichetta nella lavorazione: dopo lo stop nessun «stamparla da ZebraDesigner» (la Zebra è ferma apposta).
  const labelRow = page.locator('.ipad-main p[role="status"]', { hasText: 'Etichetta ' });
  await labelRow.first().waitFor();
  assert.doesNotMatch(await labelRow.first().innerText(), /ZebraDesigner|non inviata/, 'riga dell’etichetta dopo lo stop');
  await shots('s2');
  cur.halt = { ...cur.halt, state: 'incerta' };
  await alertIs('E1', 'red', "L'etichettatrice potrebbe non essere ferma. Guarda la spia PAUSE della Zebra: se NON è gialla premi PAUSE, se è gialla non toccarla. Fallo prima che arrivi un altro cartone.");
  await pausePhrases();
  await shots('e1-lavorazione-a');
  cur.halt = null; shift = 130_000;
  await alertIs('E1', 'red');
  shift = 0; await alertIs('S1', 'amber');
  log('S2 azzurro con «Ora puoi premere CHIUDI» e Annulla; E1 rosso su A (incerta e S1 oltre notAfter)');

  // 4. Annulla con conferma (server vero), poi i due testi dopo Annulla.
  await page.getByRole('button', { name: "Annulla: non era l'ultima" }).click();
  await page.locator('.last-label-ask').getByLabel('Operatore').fill('Operatore PROVA');
  await shots('annulla-conferma');
  await page.locator('.last-label-ask').getByRole('button', { name: 'Sì, annulla' }).click();
  await page.locator('.ipad-toast', { hasText: '"Ultima etichetta" annullata' }).waitFor({ timeout: 10_000 });
  await alertRow.waitFor({ state: 'detached', timeout: 8_000 });
  assert.ok((await api()).state.sessions.find(s => s.id === runA.id).label.stop.cancelledAt, 'stop annullato dal server');
  cur.halt = { stopId: u1, sessionId: runA.id, state: 'annullata', cause: 'ripresa-inviata', at: iso(Date.now() - 2_000), pausedSince: null, message: null };
  await alertIs('annullata', 'green', `Comando di ripresa mandato alla Zebra alle ${hhmm(Date.now() - 2_000)}: controlla che la spia PAUSE sia spenta.`);
  await pausePhrases(); await shots('annulla-con-comando');
  cur.halt = { ...cur.halt, cause: 'senza-comando' };
  await alertIs('annullata', 'amber', 'Annullato. Se hai messo tu in pausa la Zebra, guarda la spia PAUSE: se è gialla premi PAUSE, se è spenta non toccarla.');
  await pausePhrases(); await shots('annulla-senza-comando');
  log('Annulla con conferma: stop annullato dal server; testo con il comando di ripresa (verde) e senza (con la spia)');

  // 5. Secondo «Ultima etichetta» su A (il server vede «annullata» nel heartbeat), CHIUDI, S3 ambra e rossa, E1 sull'avvio.
  await button.waitFor({ timeout: 8_000 });
  await beat({ stopId: u1, sessionId: runA.id, state: 'annullata', cause: 'ripresa-inviata', at: iso(Date.now()), pausedSince: null, message: null });
  await button.click(); await confirm.getByLabel('Operatore').fill('Operatore PROVA');
  await confirm.getByRole('button', { name: "Sì, è l'ultima" }).click();
  await alertIs('S1', 'amber');
  const u2 = (await api()).state.sessions.find(s => s.id === runA.id).label.stop.id;
  assert.equal(u2, `${runA.id}:u2`, 'secondo stop sulla stessa lavorazione dopo l’annullamento confermato');
  const pausedAt = Date.now() - 3_000;
  cur.halt = { stopId: u2, sessionId: runA.id, state: 'in-pausa', cause: null, at: iso(pausedAt), pausedSince: iso(pausedAt), message: null };
  await alertIs('S2', 'blue');
  await closeRun(runA, 1); cur.hook = null; await reload(); await page.locator('.ipad-start').waitFor({ timeout: 10_000 });
  const s3Text = `Zebra in pausa da "Ultima etichetta" di ${A} del ${ddmm(pausedAt)} alle ${hhmm(pausedAt)}. Riparte da sola con l'etichetta del prossimo prodotto con la stampa automatica.`;
  const s3 = await alertIs('S3', 'amber', s3Text);
  assert.equal(await s3.getByRole('button').count(), 0, 'S3: solo da vedere, nessun pulsante');
  await shots('s3-ambra');
  shift = 26 * 3_600_000;
  await alertIs('S3', 'red', s3Text);
  await shots('s3-rossa');
  shift = 0;
  cur.halt = { ...cur.halt, state: 'incerta' };
  const e1Start = await alertIs('E1', 'red');
  assert.equal(await e1Start.getByRole('button').count(), 0, 'E1 sull’avvio: niente Annulla (A chiusa)');
  await shots('e1-avvio');
  log(`secondo stop ${u2.split(':').at(-1)} accettato; CHIUDI; S3 ambra lo stesso giorno, rossa dal giorno dopo (con data e ora); E1 sull’avvio`);

  // 6. B: E1 finché l'etichetta di B non è inviata, poi S4; E2 ed E3 (due testi) con «Fatto» dopo CHIUDI di B.
  const runB = await startRun('2/B'); cur.hook = runB.id; await reload(); await page.locator('.ipad-run-head').waitFor({ timeout: 10_000 });
  cur.halt = { ...cur.halt, state: 'non-eseguita', pausedSince: null };
  await alertIs('E1', 'red'); await shots('e1-lavorazione-b');
  cur.job = { id: `${runB.id}:1`, at: iso(Date.now() - 2_000), result: 'inviata', message: null, lotText: runB.lotCode, ident: '2/B' };
  await alertRow.waitFor({ state: 'detached', timeout: 8_000 });
  log('E1 sulla lavorazione di B finché l’etichetta di B non risulta inviata, poi niente');
  const resumedAt = Date.now() - 20_000;
  cur.halt = { ...cur.halt, state: 'ripresa', at: iso(resumedAt) };
  await alertIs('S4', 'green', `Comando di ripresa mandato alla Zebra alle ${hhmm(resumedAt)}, dopo l'etichetta di ${B}: controlla che la spia PAUSE sia spenta.`);
  await pausePhrases(); await shots('s4');
  shift = 200_000; await alertRow.waitFor({ state: 'detached', timeout: 8_000 }); shift = 0;
  log('S4 verde per 3 minuti, con il codice di B e senza «ripartita»');
  cur.halt = { ...cur.halt, state: 'ripresa-mancata', cause: 'etichetta-non-partita', at: iso(resumedAt) };
  const e2a = await alertIs('E2', 'red', `Etichettatrice ancora ferma: l'etichetta di ${B} non è partita. Stampala da ZebraDesigner, poi premi PAUSE solo se la spia PAUSE è gialla.`);
  assert.equal(await e2a.getByRole('button', { name: 'Fatto' }).count(), 1, 'E2: «Fatto»');
  await pausePhrases(); await shots('e2-etichetta-non-partita');
  cur.halt = { ...cur.halt, cause: 'ripresa-non-riuscita' };
  await alertIs('E2', 'red', `Comando di ripresa non riuscito alle ${hhmm(resumedAt)}. Guarda la spia PAUSE della Zebra: se è gialla premi PAUSE, se è spenta non toccarla.`);
  await pausePhrases(); await shots('e2-ripresa-non-riuscita');
  cur.halt = { ...cur.halt, state: 'ferma-a-mano', cause: 'senza-invio' };
  await alertIs('E3', 'amber', "Etichettatrice ferma dal cambio prodotto. Questa lavorazione non ha la stampa automatica: stampa l'etichetta da ZebraDesigner, poi premi PAUSE solo se la spia PAUSE è gialla.");
  await pausePhrases(); await shots('e3-senza-invio');
  cur.halt = { ...cur.halt, cause: 'etichetta-partita' };
  const e3text = `L'etichetta di ${B} è partita. Se hai messo tu in pausa la Zebra, guarda la spia PAUSE: se è gialla premi PAUSE, se è spenta non toccarla.`;
  await alertIs('E3', 'amber', e3text);
  await pausePhrases(); await shots('e3-etichetta-partita');
  shift = 26 * 3_600_000;
  await alertIs('E3', 'red', `${e3text} Avviso aperto dal ${ddmm(resumedAt)} alle ${hhmm(resumedAt)}.`);
  await shots('e3-rossa'); shift = 0;
  // E2 ed E3 restano dopo CHIUDI e con il ponte muto; finiscono solo con «Fatto».
  await closeRun(runB, 2); cur.hook = null; await reload(); await page.locator('.ipad-start').waitFor({ timeout: 10_000 });
  const e3 = await alertIs('E3', 'amber', e3text);
  cur.stale = true; await page.locator('.line-silent').waitFor({ timeout: 15_000 }); // schermata di avvio con E3: lettura ogni 10 s
  await alertIs('E3', 'amber', e3text); cur.stale = false;
  await shots('e3-dopo-chiudi');
  // Sull'avvio il nome viene dal riquadro (se l'avviso era già aperto su B) o si chiede prima di registrare «Fatto».
  await e3.getByRole('button', { name: 'Fatto' }).click();
  const ask = page.locator('.last-label-ask'), doneToast = page.locator('.ipad-toast', { hasText: 'Avviso dell’etichettatrice chiuso' });
  await Promise.race([ask.waitFor({ timeout: 10_000 }), doneToast.waitFor({ timeout: 10_000 })]);
  const asked = await ask.count() > 0;
  if (asked) { await ask.getByLabel('Operatore').fill('Operatore PROVA'); await ask.getByRole('button', { name: 'Fatto' }).click(); await doneToast.waitFor({ timeout: 10_000 }); }
  await alertRow.waitFor({ state: 'detached', timeout: 8_000 });
  assert.ok((await api()).state.sessions.find(s => s.id === runA.id).label.stop.doneAt, '«Fatto» registrato dal server sullo stop di A');
  log(`E2 (due testi) ed E3 (due testi, rosso dal giorno dopo) con «Fatto»; E3 resta dopo CHIUDI e con il ponte muto; «Fatto» sull’avvio (${asked ? 'nome chiesto' : 'nome già noto'}) lo toglie`);

  // 7. Dato non aggiornato: «Ultimo stato noto» con l'ultima pausa nota, ambra e rossa dal giorno dopo.
  cur.halt = { stopId: u2, sessionId: runA.id, state: 'in-pausa', cause: null, at: iso(pausedAt), pausedSince: iso(pausedAt), message: null };
  await alertIs('S3', 'amber');
  cur.stale = true;
  await alertIs('ultimo-noto', 'amber', `Ultimo stato noto: Zebra in pausa dalle ${hhmm(pausedAt)} del ${ddmm(pausedAt)}. Il PC del reparto non risponde.`);
  await shots('ultimo-noto');
  shift = 26 * 3_600_000; await alertIs('ultimo-noto', 'red'); shift = 0; cur.stale = false;
  log('ponte muto: niente S3, riga «Ultimo stato noto» ambra, rossa dal giorno dopo');
  assert.deepEqual(errors.filter(e => !/Failed to load resource|net::/.test(e)), [], 'nessun errore nella pagina');
  ok = true;
} finally {
  await browser.close();
  const revoked = await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'revoke', id: created.device.id }) });
  if (revoked.status !== 200) { ok = false; console.log('! dispositivo di prova non revocato: ' + revoked.status); }
}
console.log(ok ? 'ULTIMA ETICHETTA SUPERATA' : 'ULTIMA ETICHETTA FALLITA');
if (!ok) process.exitCode = 1;
