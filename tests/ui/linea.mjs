/**
 * App «Linea» (iPad) on a LOCAL preview with an EMPTY test database:
 * label chosen from the folders (or .nlbl file, or code) → production started with automatic lot →
 * cartons counted → close loads stock. Articles and label catalog are fictitious PROVA data.
 * Usage: npm run dev (other terminal), then: node tests/ui/linea.mjs http://localhost:5173 [outDir]
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
mkdirSync(out, { recursive: true });
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { const { version } = await api(); const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'linea-' + crypto.randomUUID() }) }); assert.equal(res.status, 200, await res.text()); };
assert.equal((await api()).version, 0, 'test database must start empty');

const browser = await chromium.launch();
// deviceScaleFactor 2: the label image has the detail of an iPad photo (barcode modules of several pixels).
const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: false, deviceScaleFactor: 2 });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

// 1-3. Teo, 28/11/2026: niente fotocamera. Articoli e catalogo delle etichette di prova (inventati), poi la scelta
//      dell'etichetta dalle cartelle, dal file .nlbl (riconosciuto dall'impronta) o con il codice.
const code = '00210';
await post({ type: 'product.add', product: { code, name: 'Plumcake PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, piecesPerCarton: 20, pieceWeightG: 50 } });
await post({ type: 'product.add', product: { code: '00211', name: 'Plumcake bis PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
await post({ type: 'product.add', product: { code: '00212', name: 'Plumcake ter PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
await post({ type: 'settings.update', settings: { productionArea: 'Cella frigo' } });
const nlbl = Buffer.from('etichetta nlbl PROVA 1');
const sha = (await import('node:crypto')).createHash('sha256').update(nlbl).digest('hex');
const catalog = [
  { id: 'prova-plumcake', folder: 'PROVA DOLCI', name: 'PLUMCAKE.nlbl', codes: [code], status: 'ok', zplFile: 'PROVA__PLUMCAKE.zpl', zplSha256: 'a'.repeat(64), nlblSha256: sha },
  { id: 'prova-plumcake-bis', folder: 'PROVA ALTRE', name: 'PLUMCAKE.nlbl', codes: ['00211'], status: 'avviso', zplFile: 'PROVA__PLUMCAKE_BIS.zpl', zplSha256: 'b'.repeat(64), nlblSha256: 'c'.repeat(64) },
  { id: 'prova-plumcake-grande', folder: 'PROVA GRANDI', name: 'PLUMCAKE GRANDE.nlbl', codes: [code], status: 'ok', zplFile: 'PROVA__PLUMCAKE_G.zpl', zplSha256: 'e'.repeat(64) },
  { id: 'prova-comune', folder: 'PROVA COMUNI', name: 'COMUNE.nlbl', codes: ['00211', '00212'], status: 'avviso', zplFile: 'PROVA__COMUNE.zpl', zplSha256: 'f'.repeat(64) },
  { id: 'prova-senza-articolo', folder: 'PROVA VECCHIE', name: 'VECCHIA.nlbl', codes: ['999'], status: 'ok', zplFile: 'PROVA__VECCHIA.zpl', zplSha256: 'd'.repeat(64) },
];
await post({ type: 'labels.import', labels: catalog });
await page.goto(base + '/linea'); await page.getByText('Etichetta del prodotto').waitFor();
assert.equal(await page.getByRole('button', { name: /Inquadra/ }).count(), 0, 'fotocamera tolta');
const folders = page.getByRole('group', { name: 'Cartelle delle etichette' });
await folders.getByRole('button', { name: 'PROVA DOLCI' }).waitFor();
assert.equal(await folders.getByRole('button', { name: 'PROVA VECCHIE' }).count(), 0, 'etichette senza articolo nel gestionale non si scelgono');
await folders.getByRole('button', { name: 'PROVA DOLCI' }).click();
await page.getByRole('group', { name: 'Etichette della cartella PROVA DOLCI' }).getByRole('button', { name: /PLUMCAKE/ }).click();
await page.getByText('Avvio della produzione').waitFor();
await page.getByText('Etichetta: PLUMCAKE.nlbl (PROVA DOLCI).').waitFor();
assert.equal(await page.getByText('Il ponte non risponde: i cartoni non verranno contati finché non compare «Ponte agganciato». Avvia la linea solo dopo.').count(), 0, 'senza ponte (dispositivi spenti): nessun avviso del ponte all’avvio');
log('etichetta scelta dalle cartelle come in ZebraDesigner: articolo ' + code + ' pronto da avviare');
// Pannelli: testo nero o bianco con peso 400 e pulsanti di almeno 44 px.
{ const bad = await page.evaluate(() => [...document.querySelectorAll('.line-folders button, .line-labels button')].flatMap(b => { const r = b.getBoundingClientRect(); const out = r.height < 44 ? [`${b.textContent} alto ${r.height}`] : []; for (const e of b.querySelectorAll('*')) { if (e.closest('svg')) continue; const s = getComputedStyle(e); if (e.childElementCount === 0 && e.textContent.trim() && (!['rgb(0, 0, 0)', 'rgb(255, 255, 255)'].includes(s.color) || s.fontWeight !== '400')) out.push(`${e.textContent} ${s.color} ${s.fontWeight}`); } return out; }));
  assert.deepEqual(bad, [], 'pannelli delle etichette: tipografia e 44 px'); }
// Etichetta usata da due articoli: si chiede per quale, non si sceglie da soli.
await page.reload(); await page.getByText('Etichetta del prodotto').waitFor();
await folders.getByRole('button', { name: 'PROVA COMUNI' }).click();
await page.getByRole('group', { name: 'Etichette della cartella PROVA COMUNI' }).getByRole('button', { name: /COMUNE/ }).click();
const which = page.getByRole('group', { name: 'Per quale articolo' });
await which.getByRole('button', { name: /00212/ }).click();
await page.locator('.ipad-found', { hasText: '00212' }).waitFor();
await page.getByText('Etichetta: COMUNE.nlbl (PROVA COMUNI).').waitFor();
log('etichetta di più articoli: si chiede per quale articolo');
// File .nlbl: riconosciuto dall'impronta; con un file risalvato e un nome doppio si sceglie la cartella.
await page.reload(); await page.getByText('Etichetta del prodotto').waitFor();
await page.locator('input[type=file]').setInputFiles({ name: 'qualunque-nome.nlbl', mimeType: 'application/octet-stream', buffer: nlbl });
await page.getByText('Etichetta: PLUMCAKE.nlbl (PROVA DOLCI).').waitFor();
await page.reload(); await page.getByText('Etichetta del prodotto').waitFor();
await page.locator('input[type=file]').setInputFiles({ name: 'PLUMCAKE.nlbl', mimeType: 'application/octet-stream', buffer: Buffer.from('risalvata') });
const twins = page.getByRole('group', { name: 'Etichette con lo stesso nome' });
await twins.getByRole('button', { name: /PROVA ALTRE/ }).waitFor();
await twins.getByRole('button', { name: /PROVA DOLCI/ }).click();
await page.getByText(/Il file caricato non è quello del catalogo/).waitFor();
await page.getByText('Etichetta: PLUMCAKE.nlbl (PROVA DOLCI).').waitFor();
// Un solo nome uguale ma impronta diversa (può essere un'altra etichetta, di un'altra cartella): niente scelta automatica.
await page.reload(); await page.getByText('Etichetta del prodotto').waitFor();
await page.locator('input[type=file]').setInputFiles({ name: 'COMUNE.nlbl', mimeType: 'application/octet-stream', buffer: Buffer.from('altra cartella') });
const single = page.getByRole('group', { name: 'Etichette con lo stesso nome' });
await single.getByText(/non corrisponde a nessuna etichetta del catalogo/).waitFor();
await single.getByRole('button', { name: /PROVA COMUNI.*articolo 00211, 00212/ }).waitFor();
assert.equal(await page.getByText('Avvio della produzione').count(), 0, 'nessun articolo scelto da solo per nome');
// Omonima di un'altra cartella abbinata a un solo articolo: anche qui niente scelta automatica, si sceglie a mano.
await page.reload(); await page.getByText('Etichetta del prodotto').waitFor();
await page.locator('input[type=file]').setInputFiles({ name: 'PLUMCAKE GRANDE.nlbl', mimeType: 'application/octet-stream', buffer: Buffer.from('altra versione') });
const lone = page.getByRole('group', { name: 'Etichette con lo stesso nome' });
await lone.getByText(/c’è solo un’etichetta con lo stesso nome/).waitFor();
assert.equal(await page.getByText('Avvio della produzione').count(), 0, 'un solo articolo: comunque non scelto da solo');
await lone.getByRole('button', { name: /PROVA GRANDI.*articolo 00210/ }).click();
await page.getByText('Avvio della produzione').waitFor();
await page.getByText(/Il file caricato non è quello del catalogo/).waitFor();
// Dalla pagina al server: l'impronta del file arriva con l'avvio e la lavorazione parte senza stampa automatica.
await page.getByLabel('Operatore').fill('Operatore prova'); await page.getByLabel(/^IDENT\./).fill('G1');
await page.getByRole('button', { name: 'Avvia produzione' }).click();
await page.locator('.ipad-run-head').waitFor();
{ const run = (await api()).state.sessions.find(x => x.status === 'active');
  assert.deepEqual([run.ident, run.label.templateId, run.label.fileMismatch, run.label.auto, run.label.jobs.length], ['G1', 'prova-plumcake-grande', true, false, 0], 'file diverso: fileMismatch dal server');
  await page.locator('.ipad-run-head .ipad-alert', { hasText: 'file caricato diverso dal catalogo: stampare da ZebraDesigner e rifare il catalogo' }).waitFor();
  await post({ type: 'production.close', sessionId: run.id }); }
log('file .nlbl riconosciuto dall’impronta; con impronta diversa niente scelta automatica per nome: scelta a mano, avvio con fileMismatch dal server');
// Solo il codice, ma due etichette stampabili per l'articolo: si sceglie, l'avvio aspetta la scelta.
await page.reload(); await page.getByText('Etichetta del prodotto').waitFor();
await page.getByPlaceholder('Es. 024 o 8000000004642').fill(code); await page.getByRole('button', { name: 'Cerca' }).click();
const pick = page.getByRole('group', { name: 'Scegli l’etichetta' });
await pick.waitFor();
await page.getByLabel(/^IDENT\./).fill('X'); await page.getByLabel('Operatore').fill('Operatore prova');
assert.equal(await page.getByRole('button', { name: 'Avvia produzione' }).isDisabled(), true, 'senza scelta dell’etichetta non si avvia');
await pick.getByRole('button', { name: /^PLUMCAKE\s*PROVA DOLCI/ }).click();
await page.getByText('Etichetta: PLUMCAKE.nlbl (PROVA DOLCI).').waitFor();
await page.getByLabel(/^IDENT\./).fill('');
log('solo il codice con due etichette stampabili: scelta obbligatoria prima di avviare');
let s = await api();

// 4. Start: lot = today AAMMGG, operator remembered.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const lot = today.slice(2).replaceAll('-', '');
await page.locator('.ipad-facts').getByText(lot).waitFor();
await page.getByLabel('Operatore').fill('Operatore prova');
assert.equal(await page.getByRole('button', { name: 'Avvia produzione' }).isDisabled(), true, 'senza IDENT. non si avvia');
await page.getByLabel(/^IDENT\./).fill('63/1');
await page.locator('.carton-label').getByText(/IDENT\. 63\/1/).waitFor();
await page.getByRole('button', { name: 'Avvia produzione' }).click();
await page.locator('.ipad-count-n').waitFor();
const first = (await api()).state.sessions.find(x => x.status === 'active');
assert.equal(first.label.templateId, 'prova-plumcake', 'nella lavorazione c’è proprio l’etichetta scelta');
await page.getByRole('button', { name: '+5' }).click(); await page.getByText('+5 cartoni').waitFor();
await page.getByRole('button', { name: '+10' }).click(); await page.locator('.ipad-count-n', { hasText: '15' }).waitFor();
// IDENT. cambiato durante la lavorazione: il conteggio continua (Teo, 28/11/2026).
await page.getByRole('button', { name: 'Cambia IDENT.' }).click();
await page.getByLabel('Nuovo IDENT.').fill('72'); await page.getByRole('button', { name: 'Salva IDENT.' }).click();
await page.locator('.ipad-facts').getByText('72').waitFor(); await page.locator('.ipad-count-n', { hasText: '15' }).waitFor();
assert.equal((await api()).state.sessions.find(x => x.status === 'active').ident, '72');
log('IDENT. 63/1 all’avvio, cambiato in 72 durante la lavorazione senza fermare il conteggio');
await page.screenshot({ path: `${out}/linea-ipad.png` });
log('produzione avviata dall’iPad, lotto ' + lot + ', 15 cartoni contati con i pulsanti grandi');

// 5. Close: the good cartons enter stock in the chosen area.
await page.getByRole('button', { name: 'Chiudi e carica in magazzino' }).click();
await page.getByLabel('Ho verificato articolo e cartoni.').check();
await page.getByRole('button', { name: 'Conferma chiusura' }).click(); await page.getByText('Lavorazione chiusa e caricata in magazzino').waitFor();
s = await api(); const run = s.state.sessions.find(x => x.id === first.id); const stock = s.state.lots.find(l => l.id === run.loadedLotId);
assert.equal(run.status, 'closed'); assert.equal(stock.code, lot); assert.equal(stock.quantity, 15); assert.equal(stock.area, 'Cella frigo');
log('chiusura dall’iPad: 15 cartoni caricati nel lotto ' + lot + ' in Cella frigo');

// Typography and touch size on the iPad screen.
const report = await page.evaluate(() => {
  const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
  const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
  const bad = []; const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) { const el = walker.currentNode.parentElement; if (!el || !walker.currentNode.textContent.trim() || el.closest('svg')) continue; const st = getComputedStyle(el); if (st.display === 'none' || st.visibility === 'hidden') continue; const dark = isDark(bgOf(el)); if (st.fontWeight !== '400' || st.color !== (dark ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)')) bad.push(walker.currentNode.textContent.trim().slice(0, 30)); }
  const small = [...document.querySelectorAll('button, input')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 44 && b.type !== 'checkbox'; }).map(b => b.getAttribute('aria-label') || b.textContent?.trim().slice(0, 20));
  return { bad: bad.slice(0, 6), small };
});
assert.deepEqual(report, { bad: [], small: [] }, 'typography and 44 px touch targets on the iPad screen');
// tesseract logs informational lines on the error console (a missing optional word list it does not need,
// «Estimating resolution as …»): not errors of the app.
assert.deepEqual(errors.filter(e => !/Failed to load resource|net::|special-words|Estimating resolution/.test(e)), [], 'no runtime errors');
log('tipografia (nero/bianco, peso 400) e pulsanti ≥ 44 px sull’iPad');
await browser.close();

// 7. PC del reparto (27/11/2026): stato del ponte sempre visibile e numeri grandi da lontano; resta usabile sull'iPad.
{
  const created = await (await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'create', name: 'PC reparto prova' }) })).json();
  assert.ok(created.token, 'dispositivo di prova creato');
  const toBridge = async body => { const r = await fetch(base + '/api/devices/production', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + created.token }, body: JSON.stringify(body) }); assert.equal(r.status, 200, await r.text()); };
  let lastBeat = 0;
  // Il server conserva al massimo un heartbeat ogni 5 s per dispositivo (il ponte vero ne manda uno ogni 6 s).
  const beat = async (session, extra = {}) => { const wait = 5_200 - (Date.now() - lastBeat); if (wait > 0) await new Promise(r => setTimeout(r, wait)); lastBeat = Date.now(); return toBridge({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.3.1', queueLength: 0, plc: { reachable: true, lastReadAt: new Date().toISOString() }, session, ...extra }); };
  const wide = await chromium.launch();
  // Wide e dispositivo di prova si chiudono e si revocano anche se una prova fallisce (lo script fallisce lo stesso).
  let outerOk = false;
  try {
    const pc = await (await wide.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
    const pcErrors = []; pc.on('pageerror', e => pcErrors.push(e.message)); pc.on('console', m => { if (m.type() === 'error') pcErrors.push(m.text()); });
    await pc.goto(base + '/linea');
    const status = pc.getByRole('region', { name: 'Stato del ponte' });
    const chip = label => status.locator('.line-status-grid > div', { hasText: label });
    await pc.locator('.line-silent', { hasText: 'Ponte non risponde: nessun segnale ricevuto' }).waitFor();
    log('nessun segnale dal ponte: scritta rossa «Ponte non risponde»');
    // Avvio con le fotocellule e il ponte che non risponde: avviso prima di avviare, non blocca.
    await pc.getByLabel('Oppure scrivi il codice o l’EAN').fill(code);
    await pc.getByRole('button', { name: 'Cerca' }).click();
    const startWarn = pc.getByRole('alert').filter({ hasText: 'Il ponte non risponde: i cartoni non verranno contati finché non compare «Ponte agganciato». Avvia la linea solo dopo.' });
    await startWarn.waitFor();
    assert.equal(await pc.getByRole('button', { name: 'Avvia produzione' }).isVisible(), true, 'l’avviso non toglie il pulsante di avvio');
    { // La pagina può ancora disporsi (anteprima dell'etichetta, stato del ponte): si rilegge fino a 5 s.
      let w = null, b = null;
      for (let i = 0; i < 25; i++) { w = await startWarn.boundingBox(); b = await pc.getByRole('button', { name: 'Avvia produzione' }).boundingBox(); if (w && b && w.y + w.height <= b.y) break; await pc.waitForTimeout(200); }
      assert.ok(w && b && w.y + w.height <= b.y, `l’avviso sta sopra «Avvia produzione» (avviso ${JSON.stringify(w)}, pulsante ${JSON.stringify(b)})`); }
    log('avvio con il ponte che non risponde: avviso sopra «Avvia produzione»');
    await beat(null);
    await pc.locator('.line-silent').waitFor({ state: 'detached', timeout: 15_000 });
    await startWarn.waitFor({ state: 'detached', timeout: 15_000 });
    log('ponte di nuovo in linea: l’avviso all’avvio sparisce');
    await chip('Ponte agganciato').getByText('Nessuna lavorazione').waitFor();
    await chip('LOGO! raggiungibile').getByText('Sì').waitFor();
    assert.match(await chip('Ultimo segnale del ponte').innerText(), /\d{2}:\d{2}:\d{2}\s+\d+ s fa/);
    await post({ type: 'labels.import', labels: [{ id: 'prova-linea', folder: 'PROVA', name: 'LINEA PROVA.nlbl', codes: [code], status: 'ok', zplFile: 'PROVA__LINEA.zpl', zplSha256: 'b'.repeat(64) }] });
    await post({ type: 'production.start', code, operator: 'Operatore prova', ident: '63/1', counting: 'device' });
    await pc.getByRole('button', { name: 'Aggiorna' }).click();
    await chip('Ponte agganciato').getByText('No').waitFor();
    await pc.getByText('Etichetta LINEA PROVA.nlbl (PROVA): stampa automatica spenta').waitFor();
    const run = (await api()).state.sessions.find(s => s.status === 'active');
    const t0 = Date.now();
    await beat({ id: run.id, cartons: 37 }, { queueLength: 2, plc: { reachable: false, lastReadAt: new Date().toISOString() } });
    await pc.locator('.ipad-count-n', { hasText: '37' }).waitFor({ timeout: 8_000 });
    log(`conteggio dal vivo sul PC del reparto aggiornato in ${((Date.now() - t0) / 1000).toFixed(1)} s (lettura ogni secondo con il ponte agganciato, 3 s prima)`);
    await chip('Ponte agganciato').getByText('Sì').waitFor();
    await chip('LOGO! raggiungibile').getByText('No').waitFor();
    await chip('Eventi in coda').getByText('2').waitFor();
    await beat({ id: run.id, cartons: 38 }, { bridgeVersion: '1.4.0', printer: { mode: 'anteprima', state: 'pronta', message: null, templates: 101, lastJob: { id: run.id + ':1', at: new Date().toISOString(), result: 'anteprima', message: null, lotText: run.lotCode, ident: '63/1' } } });
    await chip('Etichettatrice').getByText('Solo anteprima: nessun invio alla Zebra', { exact: true }).waitFor({ timeout: 9_000 });
    await chip('Ultimo invio alla Zebra').getByText(new RegExp(`anteprima, non stampata · lotto ${run.lotCode} · IDENT. 63/1`)).waitFor();
    assert.doesNotMatch(await status.innerText(), /Pronta/, 'G3-1: mai «Pronta» nello stato del ponte');
    log('etichettatrice nello stato del ponte: solo anteprima, nessun invio alla Zebra; «Ultimo invio alla Zebra» con lotto e IDENT.');
    const head = await pc.locator('.ipad-run-head').innerText();
    for (const v of [run.productCode, run.productName, run.lotCode, run.expiry.split('-').reverse().join('/')]) assert.ok(head.includes(v), `in grande: ${v}`);
    const sizes = await pc.evaluate(() => { const px = s => parseFloat(getComputedStyle(document.querySelector(s)).fontSize); return { count: px('.ipad-count-n'), name: px('.ipad-run-head h1'), lot: px('.ipad-facts dd'), chip: px('.line-status-grid dd') }; });
    assert.ok(sizes.count >= 150 && sizes.name >= 40 && sizes.lot >= 32 && sizes.chip >= 30, 'da leggere a distanza: ' + JSON.stringify(sizes));
    const ink = await pc.evaluate(() => [...document.querySelectorAll('.line-status *, .ipad-run-head *, .ipad-count *')].filter(e => e.childElementCount === 0 && e.textContent.trim() && !e.closest('svg')).map(e => { const s = getComputedStyle(e); return [e.textContent.trim().slice(0, 30), s.color, s.fontWeight]; }).filter(([, c, w]) => !['rgb(0, 0, 0)', 'rgb(255, 255, 255)'].includes(c) || w !== '400'));
    assert.deepEqual(ink, [], 'testo nero o bianco, peso 400');
    await pc.screenshot({ path: `${out}/linea-pc-reparto.png` });
    log('PC del reparto: prodotto, lotto, scadenza e cartoni in grande; agganciato sì, LOGO! no, 2 eventi in coda');
    // iPad: stessa pagina, dimensioni di prima.
    const tablet = await (await wide.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true })).newPage();
    await tablet.goto(base + '/linea'); await tablet.locator('.ipad-count-n', { hasText: '38' }).waitFor({ timeout: 8_000 });
    assert.equal(await tablet.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ipad-count-n')).fontSize)), 96, 'iPad: numero come prima');
    const smallTablet = await tablet.evaluate(() => [...document.querySelectorAll('button, input')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 44 && b.type !== 'checkbox'; }).length);
    assert.equal(smallTablet, 0, 'iPad: pulsanti di almeno 44 px');
    log('iPad: stato del ponte visibile, numeri e pulsanti come prima');
    // Se è il PC del reparto a non raggiungere più il gestionale, lo stato non resta fermo su «Sì».
    await pc.route('**/api/workspace/live', r => r.abort());
    await pc.locator('.line-silent', { hasText: 'Ponte non risponde da' }).waitFor({ timeout: 45_000 });
    await pc.unroute('**/api/workspace/live');
    await beat({ id: run.id, cartons: 37 });
    await pc.locator('.line-silent').waitFor({ state: 'detached', timeout: 15_000 });
    log('PC senza collegamento al gestionale: dopo 30 s «Ponte non risponde», poi torna normale');
    // Chiusura dal pulsante: come il ponte vero, prima il segnale di stato senza lavorazione, poi la chiusura.
    // La pagina rilegge subito e di nuovo dopo 4 s, senza aspettare il giro di 15 s.
    await beat(null);
    const t1 = Date.now();
    await new Promise(r => setTimeout(r, 1_500));
    await toBridge({ eventId: 'evt_linea_reparto_1', type: 'session.close', sessionId: run.id, closeRequestId: 'req_linea_reparto_1', counterStart: 1000, counterEnd: 1037, cartons: 37, closedAt: new Date().toISOString(), anomalies: [] });
    await pc.getByText('Etichetta del prodotto').waitFor({ timeout: 9_000 });
    log(`chiusura dal ponte vista sul PC del reparto in ${((Date.now() - t1) / 1000).toFixed(1)} s`);
    // 8. «Chiusura ricevuta» fissa: ora, cartoni, lotto, carico; resta dopo un ricaricamento, sparisce al prossimo avvio.
    const card = pc.getByRole('region', { name: 'Ultima chiusura' });
    const hhmm = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
    await card.getByText(new RegExp(`Ultima chiusura: ore \\d{2}:\\d{2} – 37 cartoni – lotto ${run.lotCode}`)).waitFor();
    await card.getByText(`Carico a magazzino fatto: 37 CRT nel lotto ${run.lotCode} in Cella frigo.`).waitFor();
    assert.equal(await pc.getByText('Chiusa dal contapezzi').count(), 0, 'nessun avviso che sparisce');
    await pc.waitForTimeout(4_500);
    await pc.reload(); await card.getByText('Carico a magazzino fatto').waitFor();
    const shown = (await card.locator('h2').innerText()).match(/ore (\d{2}:\d{2})/)[1];
    assert.ok([0, 1, 2].map(m => hhmm.format(new Date(Date.now() - m * 60_000))).includes(shown), 'ora della chiusura: ' + shown);
    await pc.screenshot({ path: `${out}/linea-ultima-chiusura.png` });
    log('ultima chiusura fissa: ore, 37 cartoni, lotto, carico fatto; resta dopo il ricaricamento');
    // Carico non eseguito: scritto in rosso (bianco su rosso pieno) con cosa fare.
    await post({ type: 'settings.update', settings: { autoLoad: false } });
    await post({ type: 'production.start', code, operator: 'Operatore prova', ident: '63/1', counting: 'device' });
    await pc.getByRole('button', { name: 'Aggiorna' }).click();
    await card.waitFor({ state: 'detached' });
    log('il riquadro sparisce quando parte la lavorazione successiva');
    const run2 = (await api()).state.sessions.find(s => s.status === 'active');
    await toBridge({ eventId: 'evt_linea_reparto_2', type: 'session.close', sessionId: run2.id, closeRequestId: 'req_linea_reparto_2', counterStart: 1037, counterEnd: 1049, cartons: 12, closedAt: new Date().toISOString(), anomalies: [] });
    await pc.getByRole('button', { name: 'Aggiorna' }).click();
    const bad = card.locator('.line-load.bad', { hasText: 'Carico a magazzino NON fatto: carico automatico disattivato.' });
    await bad.waitFor();
    await card.getByText(new RegExp(`Avvisa l’amministrazione: registrare a mano l’entrata di 12 CRT nel lotto ${run2.lotCode}, scadenza \\d{2}/\\d{2}/\\d{4}`)).waitFor();
    const badInk = await bad.evaluate(e => { const s = getComputedStyle(e); return [s.color, s.backgroundColor, s.fontWeight]; });
    assert.deepEqual(badInk, ['rgb(255, 255, 255)', 'rgb(138, 31, 18)', '400'], 'scritta bianca su rosso pieno, peso 400');
    const cardInk = await pc.evaluate(() => [...document.querySelectorAll('.line-last-close *')].filter(e => e.childElementCount === 0 && e.textContent.trim() && !e.closest('svg')).map(e => { const s = getComputedStyle(e); return [e.textContent.trim().slice(0, 30), s.color, s.fontWeight]; }).filter(([, c, w]) => !['rgb(0, 0, 0)', 'rgb(255, 255, 255)'].includes(c) || w !== '400'));
    assert.deepEqual(cardInk, [], 'riquadro: testo nero o bianco, peso 400');
    await pc.screenshot({ path: `${out}/linea-carico-non-fatto.png` });
    log('carico non eseguito: in rosso con cosa fare');
    await post({ type: 'settings.update', settings: { autoLoad: true } });
    // 9. Etichetta con il ponte collegato e la stampa automatica accesa (ricontrolli del PC reparto su dc7826b e 208d132).
    //    Avvii veri dalla pagina, controllati sul server; il segnale del ponte è simulato sulla sola pagina, per cambiarlo al volo
    //    (il heartbeat vero con lateWarning è in tests/label-line.test.ts). Prove: file .nlbl diverso (anche con l’etichetta
    //    ferma in coda), «il ponte riprova» solo per l’invio aperto, etichetta ferma in coda, stampa spenta e riaccesa,
    //    ponte muto, «forse stampata in ritardo», lavorazione chiusa. Con un errore la stampa automatica si rispegne e
    //    la lavorazione aperta si chiude comunque (finally); LINEA_ERRORE_FORZATO=1 (subito dopo l'accensione) o
    //    LINEA_ERRORE_FORZATO=avvio (con la lavorazione G2 aperta) provano questa pulizia: lo script esce con errore.
    {
      await post({ type: 'labels.import', labels: catalog });
      await post({ type: 'settings.update', settings: { labelPrint: 'automatica' } });
      let ok9 = false;
      try {
        if (process.env.LINEA_ERRORE_FORZATO === '1') throw new Error('Errore forzato subito dopo l’accensione della stampa automatica (LINEA_ERRORE_FORZATO=1).');
        const lp = await (await wide.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true })).newPage();
        const lpErrors = []; lp.on('pageerror', e => lpErrors.push(e.message)); lp.on('console', m => { if (m.type() === 'error') lpErrors.push(m.text()); });
        let sig = {};
        // pcSkewMs (G3-1): orologio del PC del ponte rispetto al server, nell'ora del heartbeat (at = lastSeenAt + pcSkewMs); senza,
        // at è null come prima e le ore del ponte restano com'è.
        const liveOf = o => { const server = Date.now() + (o.shiftMs ?? 0); const seen = server - (o.ageMs ?? 0); return { serverTime: new Date(server).toISOString(), live: { lastSeenAt: new Date(seen).toISOString(), at: o.pcSkewMs === undefined ? null : new Date(seen + o.pcSkewMs).toISOString(), plcReachable: true, sessionId: o.sessionId ?? null, cartons: 0, queueLength: 0, bridgeVersion: o.bridgeVersion ?? '1.4.4', printer: { mode: 'automatica', state: 'pronta', message: null, templates: 5, lastSentAt: null, queueSuspect: null, lateWarning: null, lastJob: null, ...o.printer } } }; };
        await lp.route('**/api/workspace/live', r => r.fulfill({ json: liveOf(sig) }));
        const fromFolder = async (folder, name) => { await lp.getByRole('group', { name: 'Cartelle delle etichette' }).getByRole('button', { name: folder }).click(); await lp.getByRole('group', { name: `Etichette della cartella ${folder}` }).getByRole('button', { name }).click(); await lp.getByText('Avvio della produzione').waitFor(); };
        const otherFile = async () => { await lp.locator('input[type=file]').setInputFiles({ name: 'PLUMCAKE GRANDE.nlbl', mimeType: 'application/octet-stream', buffer: Buffer.from('altra versione') }); await lp.getByRole('group', { name: 'Etichette con lo stesso nome' }).getByText(/c’è solo un’etichetta con lo stesso nome/).waitFor(); };
        const note = () => lp.getByText('Il file caricato non è quello del catalogo: per questa lavorazione niente stampa automatica');
        const startHere = async ident => {
          await lp.getByLabel('Operatore').fill('Operatore prova'); await lp.getByLabel(/^IDENT\./).fill(ident);
          await lp.getByRole('button', { name: 'Avvia produzione' }).click(); await lp.locator('.ipad-run-head').waitFor();
          const r = (await api()).state.sessions.find(x => x.status === 'active'); assert.equal(r.ident, ident); return r;
        };
        const closeRun = async r => { await post({ type: 'production.close', sessionId: r.id, override: 'Prova etichette', cartons: 0 }); await lp.reload(); await lp.getByText('Etichetta del prodotto').waitFor(); };
        const summary = r => [r.label.templateId, r.label.fileMismatch ?? null, r.label.auto, r.label.jobs.length];
        await lp.goto(base + '/linea'); await lp.getByText('Etichetta del prodotto').waitFor();
        // File diverso, omonima scelta dall'elenco: niente stampa automatica e nessun invio.
        await otherFile(); await lp.getByRole('group', { name: 'Etichette con lo stesso nome' }).getByRole('button', { name: /PROVA GRANDI.*articolo 00210/ }).click();
        let r = await startHere('G1');
        assert.deepEqual(summary(r), ['prova-plumcake-grande', true, false, 0], 'file diverso: stampa automatica non attiva, nessun invio');
        await lp.locator('.ipad-run-head .ipad-alert', { hasText: 'file caricato diverso dal catalogo' }).waitFor();
        // Con un'etichetta del ponte forse ferma nella coda: la stessa riga, ambra, con la frase della coda.
        sig = { printer: { queueSuspect: { at: new Date().toISOString() } } };
        await lp.locator('.ipad-run-head .ipad-alert.amber', { hasText: 'file caricato diverso dal catalogo: stampare da ZebraDesigner e rifare il catalogo sul PC del reparto. Un’etichetta del ponte può essere ferma nella coda di Windows' }).waitFor({ timeout: 8_000 });
        sig = {};
        await closeRun(r);
        // File diverso, poi la stessa etichetta presa dalla cartella o con il codice: resta senza stampa automatica.
        await otherFile(); await fromFolder('PROVA GRANDI', /PLUMCAKE GRANDE/); await note().waitFor();
        // Ponte muto (ultimo segnale di 40 s fa): l'avviso compare e l'avvio riesce lo stesso.
        sig = { ageMs: 40_000 };
        await lp.getByRole('alert').filter({ hasText: 'Il ponte non risponde: i cartoni non verranno contati finché non compare «Ponte agganciato». Avvia la linea solo dopo.' }).waitFor({ timeout: 15_000 });
        r = await startHere('G3');
        sig = {}; assert.deepEqual(summary(r), ['prova-plumcake-grande', true, false, 0], 'stessa etichetta dalla cartella');
        await closeRun(r);
        await otherFile(); await lp.getByPlaceholder('Es. 024 o 8000000004642').fill(code); await lp.getByRole('button', { name: 'Cerca' }).click();
        await lp.getByRole('group', { name: 'Scegli l’etichetta' }).getByRole('button', { name: /PLUMCAKE GRANDE/ }).click(); await note().waitFor();
        r = await startHere('G4'); assert.deepEqual(summary(r), ['prova-plumcake-grande', true, false, 0], 'stessa etichetta con il codice');
        await closeRun(r);
        // File diverso, poi un'altra etichetta: l'impronta non conta più.
        await otherFile(); await fromFolder('PROVA DOLCI', /PLUMCAKE/);
        assert.equal(await note().count(), 0, 'un’altra etichetta: nessun avviso del file');
        r = await startHere('G5'); assert.deepEqual(summary(r), ['prova-plumcake', null, true, 1], 'un’altra etichetta: stampa automatica normale');
        await closeRun(r);
        // Senza file, dalla cartella: stampa automatica e un invio per il ponte.
        await fromFolder('PROVA GRANDI', /PLUMCAKE GRANDE/);
        r = await startHere('G2'); assert.deepEqual(summary(r), ['prova-plumcake-grande', null, true, 1], 'dalla cartella: un invio');
        if (process.env.LINEA_ERRORE_FORZATO === 'avvio') throw new Error('Errore forzato con la lavorazione G2 aperta e la stampa automatica accesa (LINEA_ERRORE_FORZATO=avvio).');
        log('dalla pagina al server: file diverso → nessuna stampa automatica, anche con l’etichetta presa poi dalla cartella o con il codice; un’altra etichetta o nessun file → un invio');
        const job = r.label.jobs[0];
        const row = lp.locator('.ipad-run-head .ipad-alert');
        const lineStatus = lp.getByRole('region', { name: 'Stato del ponte' });
        const box = name => lineStatus.locator('.line-status-grid > div').filter({ has: lp.locator('dt', { hasText: new RegExp(`^${name}$`) }) });
        const refused = { id: job.id, at: new Date().toISOString(), result: 'errore', message: 'RIFIUTATA: coda occupata', lotText: r.lotCode, ident: 'G2' };
        // G3-1: il riquadro «Etichettatrice» dice l'ultimo invio alla Zebra, non le parole vecchie. Invio di 36 ore fa, prima dell'avvio
        // della lavorazione G2 (il caso della mattina): con la data e senza «guarda l’applicatore».
        sig = { sessionId: r.id, printer: { lastSentAt: new Date(Date.now() - 36 * 3_600_000).toISOString() } };
        await box('Etichettatrice').getByText(/^Ultimo invio alla Zebra alle \d{2}:\d{2} del \d{2}\/\d{2}$/).waitFor({ timeout: 8_000 });
        // Invio di adesso, dopo l'avvio: «guarda l’applicatore».
        sig = { sessionId: r.id, printer: { lastSentAt: new Date().toISOString() } };
        await box('Etichettatrice').getByText(/^Ultimo invio alla Zebra alle \d{2}:\d{2}: guarda l’applicatore$/).waitFor({ timeout: 8_000 });
        await row.filter({ hasText: 'etichetta in attesa del ponte (IDENT. G2).' }).waitFor();
        // Ponte pronto senza l'ora dell'ultimo invio.
        sig = { sessionId: r.id };
        await box('Etichettatrice').getByText('Ultimo invio alla Zebra: ora non nota', { exact: true }).waitFor({ timeout: 8_000 });
        // Ponte 1.4.6 con l'invio di questa lavorazione uscito dalla coda («pronta» e «inviata»): niente verde né parole vecchie,
        // l'ora dell'invio sull'ora del server e «guarda l’applicatore». Le ore del ponte sono tutte sull'orologio del PC, 2 minuti
        // indietro: la pagina le porta sull'ora del server con lo scarto dello stesso heartbeat (lastSeenAt − at).
        const sentAt = Date.now(); const pcSentAt = new Date(sentAt - 120_000).toISOString(); const sentHm = hhmm.format(new Date(sentAt));
        const sentRow = `: ultimo invio alla Zebra alle ${sentHm} (IDENT. G2): guarda l’applicatore.`;
        sig = { sessionId: r.id, pcSkewMs: -120_000, bridgeVersion: '1.4.6', printer: { lastSentAt: pcSentAt, lastJob: { id: job.id, at: pcSentAt, result: 'inviata', message: null, lotText: r.lotCode, ident: 'G2' } } };
        await box('Etichettatrice').getByText(`Ultimo invio alla Zebra alle ${sentHm}: guarda l’applicatore`, { exact: true }).waitFor({ timeout: 8_000 });
        await row.filter({ hasText: sentRow }).waitFor();
        assert.equal(await box('Ultimo invio alla Zebra').locator('dd').innerText(), `${sentHm} inviata · lotto ${r.lotCode} · IDENT. G2`);
        assert.equal(await row.getAttribute('class'), 'ipad-alert info', 'riga azzurra');
        for (const [what, loc] of [['riga dell’etichetta', row], ['Etichettatrice', box('Etichettatrice')], ['Ultimo invio alla Zebra', box('Ultimo invio alla Zebra')]]) {
          const [cls, bg, text] = await loc.evaluate(e => [e.className, getComputedStyle(e).backgroundColor, e.textContent]);
          assert.doesNotMatch(cls, /\bok\b/, `${what}: niente classe ok (${cls})`);
          assert.notEqual(bg, 'rgb(232, 246, 236)', `${what}: niente sfondo verde`);
          assert.doesNotMatch(text, /Pronta/, `${what}: ${text}`);
        }
        assert.doesNotMatch(await lp.locator('body').innerText(), /Pronta/, 'G3-1: «Pronta» in nessun punto della pagina');
        { const ink = await lp.evaluate(() => [...document.querySelectorAll('.line-status *, .ipad-run-head .ipad-alert *')].filter(e => e.childElementCount === 0 && e.textContent.trim() && !e.closest('svg')).map(e => { const s = getComputedStyle(e); return [e.textContent.trim().slice(0, 30), s.color, s.fontWeight]; }).filter(([, c, w]) => !['rgb(0, 0, 0)', 'rgb(255, 255, 255)'].includes(c) || w !== '400'));
          assert.deepEqual(ink, [], 'G3-1: testo nero o bianco, peso 400'); }
        // Schermate per la PR (dati PROVA): iPad orizzontale, iPad verticale, PC del reparto.
        { const size = lp.viewportSize();
          for (const [width, height] of [[1180, 820], [820, 1180], [1600, 900]]) {
            await lp.setViewportSize({ width, height }); await lp.evaluate(() => window.scrollTo(0, 0));
            await row.filter({ hasText: sentRow }).waitFor();
            await lp.screenshot({ path: `${out}/g3-1-${width}x${height}.png`, fullPage: true });
          }
          await lp.setViewportSize(size); }
        log(`G3-1: ponte 1.4.6 «pronta» e «inviata» con il PC 2 minuti indietro → «Ultimo invio alla Zebra alle ${sentHm}: guarda l’applicatore» sull’ora del server, riga azzurra, niente verde né parole vecchie`);
        // Tolta dalla coda dopo l'invio (ponte 1.4.6): «non partita: guarda l’applicatore», mai «NON stampata».
        const removed = 'ERRORE: NON RAGGIUNGIBILE: etichetta PROVA rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda, NON stampata.';
        const removedShown = 'ERRORE: NON RAGGIUNGIBILE: etichetta PROVA rimasta nella coda di Windows per 15 s (Zebra spenta o non raggiungibile): tolta dalla coda: non partita, guarda l’applicatore.';
        sig = { sessionId: r.id, printer: { state: 'non-raggiungibile', message: removed, lastJob: { id: job.id, at: new Date().toISOString(), result: 'errore', message: removed, lotText: r.lotCode, ident: 'G2' } } };
        await row.filter({ hasText: ': etichetta non partita: guarda l’applicatore; se manca, stampala da ZebraDesigner (IDENT. G2).' }).waitFor({ timeout: 8_000 });
        assert.equal(await row.getAttribute('class'), 'ipad-alert', 'riga rossa');
        await box('Etichettatrice').getByText(removedShown, { exact: true }).waitFor();
        assert.match(await box('Etichettatrice').getAttribute('class'), /bad/);
        assert.equal(await box('Ultimo invio alla Zebra').locator('dd').innerText(), `${hhmm.format(new Date(Date.parse(sig.printer.lastJob.at)))} non partita: guarda l’applicatore · lotto ${r.lotCode} · IDENT. G2 · ${removedShown}`);
        assert.match(await box('Ultimo invio alla Zebra').getAttribute('class'), /bad/);
        for (const t of [await row.innerText(), await lineStatus.innerText()]) assert.doesNotMatch(t, /NON stampata/, t);
        // Le due frasi del ponte 1.4.6 (lette da bridge/core/printer.mjs) nel riquadro «Etichettatrice», con il nome nuovo del riquadro.
        const bridgeSentences = [...readFileSync(new URL('../../bridge/core/printer.mjs', import.meta.url), 'utf8').matchAll(/'(L’ultima etichetta [^']*\(vedi «Ultima etichetta»\)[^']*)'/g)].map(m => m[1]);
        assert.equal(bridgeSentences.length, 2, 'le due frasi del ponte con «Ultima etichetta»');
        for (const sentence of bridgeSentences) {
          const uncertain = sentence.includes('esito incerto');
          const shown = sentence.replace('(vedi «Ultima etichetta»)', '(vedi «Ultimo invio alla Zebra»)').replace('non è stata stampata', 'non è partita');
          sig = { sessionId: r.id, printer: { state: uncertain ? 'errore' : 'non-raggiungibile', message: sentence, lastJob: { id: job.id, at: new Date().toISOString(), result: uncertain ? 'incerta' : 'errore', message: uncertain ? 'ESITO INCERTO: risposta non riconosciuta' : removed, lotText: r.lotCode, ident: 'G2' } } };
          await box('Etichettatrice').getByText(shown, { exact: true }).waitFor({ timeout: 8_000 });
          assert.doesNotMatch(await lineStatus.innerText(), /«Ultima etichetta»|non è stata stampata|NON stampata/);
        }
        log('«tolta dalla coda»: riga rossa «non partita: guarda l’applicatore; se manca, stampala da ZebraDesigner», mai «NON stampata»; le due frasi del ponte 1.4.6 con il nome nuovo del riquadro');
        // Rifiutata prima di partire, invio aperto e valido: il ponte riprova, anche nel riquadro «Ultimo invio alla Zebra».
        sig = { sessionId: r.id, printer: { lastJob: refused } };
        await row.filter({ hasText: /non ancora partita \(coda occupata\): il ponte riprova da solo fino alle \d{2}:\d{2}, poi stamparla/ }).waitFor({ timeout: 8_000 });
        await box('Ultimo invio alla Zebra').getByText(/non ancora partita, il ponte riprova/).waitFor();
        assert.match(await box('Ultimo invio alla Zebra').getAttribute('class'), /warn/);
        // Con un'etichetta ferma nella coda: toglierla, Zebra accesa solo con la coda senza lavori del ponte, niente stampa a mano prima dell'ora.
        sig = { sessionId: r.id, printer: { lastJob: refused, queueSuspect: { at: new Date().toISOString() } } };
        await row.filter({ hasText: 'Toglierla (Annulla) e accendere la Zebra solo quando nella coda non resta nessun lavoro del ponte, neanche «Eliminazione in corso»: il ponte riprova da solo fino alle' }).waitFor({ timeout: 8_000 });
        { const t = await row.innerText();
          assert.match(t, /Non stamparla da ZebraDesigner prima di quell’ora, a meno che non si spenga la stampa automatica in Configurazione: dopo lo spegnimento aspettare 2 minuti e non riaccenderla prima delle \d{2}:\d{2}\./);
          assert.ok(!t.includes('poi stamparla da ZebraDesigner') && !t.includes('e stampare da ZebraDesigner'), 'nessuna stampa a mano mentre il ponte riprova: ' + t); }
        // Stessa rifiutata dopo la scadenza dell'invio (ora del server): non partirà più.
        sig = { sessionId: r.id, shiftMs: Date.parse(job.notAfter) - Date.now() + 60_000, printer: { lastJob: refused } };
        await box('Ultimo invio alla Zebra').getByText(/non partita, non stampata/).waitFor({ timeout: 8_000 });
        assert.match(await box('Ultimo invio alla Zebra').getAttribute('class'), /bad/);
        await row.filter({ hasText: 'etichetta NON stampata (coda occupata): stampare da ZebraDesigner.' }).waitFor();
        log('«il ponte riprova» solo per l’invio aperto e prima della scadenza, uguale nella riga e in «Ultimo invio alla Zebra»; con l’etichetta ferma nella coda niente stampa a mano prima dell’ora');
        // Stampa spenta in Configurazione con la stessa rifiutata: non partirà più; riaccesa prima della scadenza, il ponte la riprova.
        sig = { sessionId: r.id, printer: { lastJob: refused } };
        await box('Ultimo invio alla Zebra').getByText(/non ancora partita, il ponte riprova/).waitFor({ timeout: 8_000 });
        await post({ type: 'settings.update', settings: { labelPrint: 'spenta' } });
        await lp.getByRole('button', { name: 'Aggiorna' }).click();
        await box('Ultimo invio alla Zebra').getByText(/non partita, non stampata/).waitFor({ timeout: 8_000 });
        assert.match(await box('Ultimo invio alla Zebra').getAttribute('class'), /bad/);
        await row.filter({ hasText: 'stampa automatica spenta in Configurazione: si stampa da ZebraDesigner.' }).waitFor();
        // Invio non chiuso con il ponte in automatica, prima della scadenza: ambra, aspettare 2 minuti e non riaccendere prima dell'ora.
        assert.match(await row.getAttribute('class'), /amber/);
        assert.match(await row.innerText(), /Prima aspettare 2 minuti dallo spegnimento e guardare «Ultimo invio alla Zebra»: il ponte può avere già in invio questa etichetta\. Non riaccendere la stampa automatica prima delle \d{2}:\d{2} con questa lavorazione aperta: il ponte la stamperebbe anche lui\./);
        await post({ type: 'settings.update', settings: { labelPrint: 'automatica' } });
        await lp.getByRole('button', { name: 'Aggiorna' }).click();
        await box('Ultimo invio alla Zebra').getByText(/non ancora partita, il ponte riprova/).waitFor({ timeout: 8_000 });
        await row.filter({ hasText: /il ponte riprova da solo fino alle \d{2}:\d{2}/ }).waitFor();
        log('stampa spenta in Configurazione: «non partita, non stampata» e «si stampa da ZebraDesigner»; riaccesa prima della scadenza: «il ponte riprova»');
        // Ponte muto da oltre 30 s, prima della scadenza: non stamparla a mano; l'etichetta ferma si toglie, senza «stampare».
        sig = { sessionId: r.id, ageMs: 40_000, printer: { queueSuspect: { at: new Date().toISOString() } } };
        await lp.locator('.line-silent', { hasText: 'Ponte non risponde da' }).waitFor({ timeout: 8_000 });
        await row.filter({ hasText: /ponte non risponde: se torna entro le \d{2}:\d{2} l’etichetta parte da sola, quindi non stamparla a mano prima\./ }).waitFor();
        assert.match(await row.innerText(), /C’è un’etichetta del ponte ferma nella coda di Windows: toglierla e accendere la Zebra solo quando nella coda non resta nessun lavoro del ponte, neanche «Eliminazione in corso»\.$/);
        log('ponte muto oltre 30 s: «non stamparla a mano prima», e l’etichetta ferma da togliere senza dire di stampare');
        // Etichetta forse ferma nella coda in una riga che era azzurra: ambra, con la frase della coda.
        sig = { sessionId: r.id, printer: { queueSuspect: { at: new Date().toISOString() } } };
        await row.filter({ hasText: 'etichetta in attesa del ponte (IDENT. G2). Un’etichetta del ponte può essere ferma nella coda di Windows: toglierla e non accendere la Zebra finché c’è un lavoro del ponte, anche «Eliminazione in corso».' }).waitFor({ timeout: 8_000 });
        assert.match(await row.getAttribute('class'), /amber/);
        // Etichetta uscita dalla coda senza conferma: riga ambra in più, anche con lo stato «non raggiungibile».
        sig = { sessionId: r.id, printer: { state: 'non-raggiungibile', message: 'NON RAGGIUNGIBILE: prova', lateWarning: { at: new Date().toISOString() } } };
        const late = lineStatus.locator('.ipad-alert.amber', { hasText: 'Un’etichetta del ponte è sparita dalla coda senza conferma: forse stampata in ritardo. Controllare l’etichetta sull’applicatore.' });
        await late.waitFor({ timeout: 8_000 });
        // Con l'ora dell'avviso (ora italiana, con i secondi) e i 30 minuti: dal ponte 1.4.6 l'avviso resta anche dopo un'etichetta uscita.
        assert.match(await late.innerText(), /\(avviso delle \d{2}:\d{2}:\d{2}; resta 30 minuti, anche dopo un’etichetta uscita\)/);
        await box('Etichettatrice').getByText('NON RAGGIUNGIBILE: prova').waitFor();
        { const ink = await lp.evaluate(() => [...document.querySelectorAll('.line-status *, .ipad-run-head .ipad-alert *')].filter(e => e.childElementCount === 0 && e.textContent.trim() && !e.closest('svg')).map(e => { const s = getComputedStyle(e); return [e.textContent.trim().slice(0, 30), s.color, s.fontWeight]; }).filter(([, c, w]) => !['rgb(0, 0, 0)', 'rgb(255, 255, 255)'].includes(c) || w !== '400'));
          assert.deepEqual(ink, [], 'avvisi dell’etichetta: testo nero o bianco, peso 400'); }
        await lp.evaluate(() => window.scrollTo(0, 0)); await lp.screenshot({ path: `${out}/linea-etichetta-in-ritardo.png` });
        sig = { sessionId: r.id };
        await late.waitFor({ state: 'detached', timeout: 8_000 });
        log('«forse stampata in ritardo»: riga ambra a parte, sparisce senza l’avviso');
        // Lavorazione chiusa con la stampa ancora accesa: la stessa rifiutata non ha più un invio aperto.
        await post({ type: 'production.close', sessionId: r.id, override: 'Prova etichette', cartons: 0 });
        sig = { sessionId: null, printer: { lastJob: refused } };
        await lp.getByText('Etichetta del prodotto').waitFor({ timeout: 9_000 });
        await box('Ultimo invio alla Zebra').getByText(/non partita, non stampata/).waitFor({ timeout: 8_000 });
        assert.match(await box('Ultimo invio alla Zebra').getAttribute('class'), /bad/);
        log('lavorazione chiusa con la stampa accesa: «Ultimo invio alla Zebra» non partita, non stampata, in rosso');
        // G3-1: senza lavorazione aperta il riquadro «Etichettatrice» non manda a guardare l'applicatore, nemmeno con un invio di adesso.
        sig = { sessionId: null, printer: { lastSentAt: new Date().toISOString() } };
        await box('Etichettatrice').getByText(/^Ultimo invio alla Zebra alle \d{2}:\d{2}$/).waitFor({ timeout: 15_000 });
        assert.equal(await row.count(), 0, 'nessuna riga dell’etichetta senza lavorazione aperta');
        assert.doesNotMatch(await lineStatus.innerText(), /guarda l’applicatore|Pronta/);
        log('lavorazione chiusa: «Ultimo invio alla Zebra alle hh:mm», senza «guarda l’applicatore»');
        // G3-1: con una lavorazione a mano aperta (il ponte non la aggancia e non stampa per lei) «guarda l’applicatore» segue lo
        // stesso avvio: solo per un invio fatto dopo l'avvio della lavorazione aperta.
        await post({ type: 'production.start', code, operator: 'Operatore prova', ident: 'G6', labelId: 'prova-plumcake', counting: 'manual' });
        const manual = (await api()).state.sessions.find(x => x.status === 'active');
        assert.equal(manual.source, 'manual');
        await lp.reload(); await lp.locator('.ipad-run-head').waitFor();
        const manualSent = Date.now(); assert.ok(manualSent >= Date.parse(manual.startedAt), 'invio dopo l’avvio della lavorazione a mano');
        sig = { sessionId: null, printer: { lastSentAt: new Date(manualSent).toISOString() } };
        await box('Etichettatrice').getByText(`Ultimo invio alla Zebra alle ${hhmm.format(new Date(manualSent))}: guarda l’applicatore`, { exact: true }).waitFor({ timeout: 15_000 });
        sig = { sessionId: null, printer: { lastSentAt: new Date(Date.parse(manual.startedAt) - 60_000).toISOString() } };
        await box('Etichettatrice').getByText(/^Ultimo invio alla Zebra alle \d{2}:\d{2}( del \d{2}\/\d{2})?$/).waitFor({ timeout: 15_000 });
        assert.doesNotMatch(await lineStatus.innerText(), /guarda l’applicatore/);
        await post({ type: 'production.close', sessionId: manual.id, override: 'Prova etichette', cartons: 0 });
        log('lavorazione a mano aperta: «Ultimo invio alla Zebra … : guarda l’applicatore» solo per un invio fatto dopo il suo avvio');
        assert.deepEqual(lpErrors.filter(e => !/Failed to load resource|net::/.test(e)), [], 'nessun errore nella pagina');
        ok9 = true;
      } finally {
        // Pulizia anche dopo un errore: lavorazione aperta chiusa, stampa automatica spenta e controllata sul server.
        try {
          const open = (await api()).state.sessions.find(x => x.status === 'active');
          if (open) await post({ type: 'production.close', sessionId: open.id, override: 'Prova etichette', cartons: 0 });
          await post({ type: 'settings.update', settings: { labelPrint: 'spenta' } });
          assert.equal((await api()).state.settings.labelPrint, undefined, 'stampa automatica di nuovo spenta');
        } catch (e) { if (ok9) throw e; console.error('Pulizia del blocco 9 dopo l’errore non riuscita:', e); }
      }
    }
    assert.deepEqual(pcErrors.filter(e => !/Failed to load resource|net::/.test(e)), [], 'nessun errore nella pagina');
    outerOk = true;
  } finally {
    try {
      await wide.close();
      const revoked = await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'revoke', id: created.device.id }) });
      assert.equal(revoked.status, 200, 'dispositivo di prova revocato');
    } catch (e) { if (outerOk) throw e; console.error('Pulizia dopo l’errore non riuscita:', e); }
  }
}
// 10. G2-2 (Teo: «in tempo reale è meglio», «rendi tutto il piu immediato possibile»): una lettura dal vivo alla volta,
//     ritmo della lettura, lettura completa solo quando cambia la versione dell'archivio, pagina vecchia. Pagina vera con
//     un dispositivo di prova (ponte abilitato). /live passa dal server vero (route.fetch): la prova cambia solo serverTime
//     e live, oppure ritarda, rompe o trattiene la risposta. Conta le /live in volo (request, requestfinished,
//     requestfailed) e le GET /api/workspace (senza /live e /receipt). Solo dati PROVA.
{
  const device = await (await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'create', name: 'PC reparto prova G2-2' }) })).json();
  assert.ok(device.token, 'dispositivo di prova creato');
  const g2 = await chromium.launch();
  let ok10 = false;
  try {
    const ctx10 = await g2.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
    // Corpo della /live fermo a metà, solo con window.__liveStall: la risposta vera arriva, ma la pagina riceve un corpo che
    // comincia e non finisce mai (connessione ferma a metà). window.__liveStalled: ore (performance.now()) di quelle letture;
    // window.__liveClosed: ore in cui la pagina le ha chiuse (abort del segnale della richiesta).
    // Con window.__fullStallOnce la prossima lettura completa (GET /api/workspace) riceve un corpo che non finisce mai,
    // senza passare dalla rete.
    await ctx10.addInitScript(() => {
      const real = window.fetch.bind(window);
      const endless = (head, signal) => new Response(new ReadableStream({ start(c) {
        c.enqueue(new TextEncoder().encode(head));
        signal?.addEventListener('abort', () => { window.__liveClosed.push(performance.now()); c.error(new DOMException('The operation was aborted.', 'AbortError')); });
      } }), { status: 200, headers: { 'content-type': 'application/json' } });
      window.__liveStalled = []; window.__liveClosed = [];
      window.fetch = async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
        if (window.__fullStallOnce && url.pathname === '/api/workspace' && String(init?.method || 'GET').toUpperCase() === 'GET') { window.__fullStallOnce = false; return endless('{"state":'); }
        const res = await real(input, init);
        if (!window.__liveStall || url.pathname !== '/api/workspace/live') return res;
        window.__liveStalled.push(performance.now());
        return endless('{"serverTime":', init?.signal);
      };
    });
    const pg = await ctx10.newPage();
    const pgErrors = []; pg.on('pageerror', e => pgErrors.push(e.message)); pg.on('console', m => { if (m.type() === 'error') pgErrors.push(m.text()); });
    const iso = ms => new Date(ms).toISOString();
    const sleep = ms => pg.waitForTimeout(Math.max(0, ms));
    const until = async (pred, ms, what) => { const end = Date.now() + ms; while (!pred()) { assert.ok(Date.now() < end, what); await sleep(50); } };
    // Richieste della pagina. lives: ogni /live con partenza e fine (ore di Node); gets: partenza delle GET /api/workspace.
    const lives = [], gets = []; let inFlight = 0, maxInFlight = 0;
    const isLive = r => new URL(r.url()).pathname === '/api/workspace/live';
    const isGet = r => r.method() === 'GET' && new URL(r.url()).pathname === '/api/workspace';
    pg.on('request', r => { if (isLive(r)) { inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); lives.push({ r, at: Date.now(), end: null }); } else if (isGet(r)) gets.push(Date.now()); });
    const ended = r => { if (!isLive(r)) return; const x = lives.find(l => l.r === r); if (x && x.end === null) { x.end = Date.now(); inFlight--; } };
    pg.on('requestfinished', ended); pg.on('requestfailed', ended);
    const livesIn = (from, to) => lives.filter(l => l.at >= from && l.at < to).length;
    // Gap fra la fine di una lettura e la partenza della successiva (il ritmo), per le letture partite da from.
    const gapsFrom = from => { const out = []; for (let i = 1; i < lives.length; i++) if (lives[i - 1].at >= from && lives[i - 1].end !== null) out.push(lives[i].at - lives[i - 1].end); return out; };
    // /live: mode sceglie cosa fa la prova; shape(now) dà il ponte finto (1.4.6 fresco) in ora del server now = Date.now() + shift.
    let mode = 'vero', shape = null, shift = 0, appVersion = null;
    const served = [], held = [];
    await pg.route('**/api/workspace/live', async route => {
      const m = mode;
      const entry = { at: Date.now(), mode: m };
      served.push(entry);
      if (m === 'eccezione') return route.abort('failed');
      if (m === 'html') return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Accesso</title><p>Pagina di prova</p>' });
      if (m === '500') return route.fulfill({ status: 500, json: { error: 'Errore di prova del server.' } });
      if (m === 'muto') { held.push(route); return; } // nessuna risposta: la pagina la ferma da sola dopo 8 s
      if (m === 'lento') await new Promise(ok => setTimeout(ok, 5_000));
      // Una sola nuova prova se il server di prova chiude la connessione mentre la si riusa (Node la chiude dopo 5 s ferma,
      // proprio il ritardo di «lento»): la richiesta non era arrivata al server.
      const res = await route.fetch().catch(e => { if (/socket hang up|ECONNRESET/.test(String(e?.message))) return route.fetch(); throw e; });
      const body = await res.json();
      if (shape) { const now = Date.now() + shift; body.serverTime = iso(now); body.live = { lastSeenAt: iso(now - 1_000), at: iso(now - 1_000), plcReachable: true, sessionId: null, cartons: null, queueLength: 0, bridgeVersion: '1.4.6', printer: null, hookedAt: null, cartonsChangedAt: null, ...shape(now) }; }
      if (appVersion) body.appVersion = appVersion;
      // cartons e doneAt (ora della risposta data alla pagina): servono a ricostruire i tempi attorno a un cambio dei dati.
      Object.assign(entry, { version: body.version, appVersion: body.appVersion, sessionId: body.live?.sessionId ?? null, cartons: body.live?.cartons ?? null, doneAt: Date.now() });
      return route.fulfill({ status: res.status(), json: body });
    });
    const okReadAfter = (t, pred = () => true) => served.find(s => s.at > t && Number.isInteger(s.version) && pred(s));
    // D3 acceso: «Aggiorna» (la lettura dei 2 minuti riparte da qui) e una lettura /live riuscita con la versione dopo.
    const fresh = async () => {
      await Promise.all([pg.waitForResponse(r => isGet(r.request())), pg.getByRole('button', { name: 'Aggiorna' }).click()]);
      const t = Date.now(); await until(() => okReadAfter(t), 12_000, 'lettura /live con la versione dopo «Aggiorna»');
    };
    await pg.goto(base + '/linea'); await pg.getByText('Etichetta del prodotto').waitFor();

    // 3. Un salvataggio da fuori (product.add) produce esattamente una lettura completa sulla pagina Linea (D2), e nei 25 s
    //    dopo nessun'altra: con la versione in /live il giro dei 15 s è spento (D3).
    await fresh();
    const v0 = (await api()).version; const added = Date.now();
    await post({ type: 'product.add', product: { code: '00290', name: 'Articolo G2-2 PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    await until(() => okReadAfter(added, s => s.version === v0 + 1), 12_000, '/live con la versione nuova entro una lettura (10 s a riposo)');
    await sleep(added + 25_000 - Date.now());
    const afterAdd = gets.filter(g => g > added);
    const sawNew = okReadAfter(added, s => s.version === v0 + 1).at;
    assert.equal(afterAdd.length, 1, `product.add da fuori: GET /api/workspace nei 25 s dopo (${afterAdd.length})`);
    assert.ok(afterAdd[0] >= sawNew, 'la lettura completa parte dopo la /live con la versione nuova');
    log(`salvataggio da fuori: 1 lettura completa ${((afterAdd[0] - added) / 1000).toFixed(1)} s dopo (la /live con la versione nuova a ${((sawNew - added) / 1000).toFixed(1)} s), nessun'altra in 25 s`);

    // 5. /live con un'altra versione del programma: «Pagina non aggiornata» alla prima lettura (entro 10 s a riposo).
    appVersion = 'versione-nuova-prova'; const swapped = Date.now();
    const stale = pg.getByRole('alert').filter({ hasText: 'Pagina non aggiornata: ricarica (F5).' });
    await stale.waitFor({ timeout: 11_000 });
    const firstNewApp = served.find(s => s.at >= swapped && s.appVersion === 'versione-nuova-prova');
    const shownIn = Date.now() - swapped;
    assert.ok(firstNewApp && Date.now() - firstNewApp.at < 1_500, '«Pagina non aggiornata» con la prima lettura che porta la versione nuova');
    log(`/live con un’altra versione del programma: «Pagina non aggiornata» dopo ${(shownIn / 1000).toFixed(1)} s (lettura ogni 10 s a riposo)`);
    appVersion = null; await pg.reload(); await pg.getByText('Etichetta del prodotto').waitFor();
    assert.equal(await stale.count(), 0, 'dopo il ricaricamento la pagina è aggiornata');

    // 6. e 1. Avvio dalla pagina con il ponte che non aggancia: circa una /live al secondo per 60 s dall'avvio, poi ogni 3 s.
    //    Nel mezzo /live lenta (5 s) e ritorni sulla pagina: mai due /live in volo, la catena non si ferma.
    shape = now => ({ sessionId: null, cartons: null, hookedAt: null, cartonsChangedAt: iso(now - 3_600_000) });
    await pg.getByPlaceholder('Es. 024 o 8000000004642').fill('00290'); await pg.getByRole('button', { name: 'Cerca' }).click();
    await pg.getByLabel('Operatore').fill('Operatore prova'); await pg.getByLabel(/^IDENT\./).fill('G22/1');
    await pg.getByRole('button', { name: 'Avvia produzione' }).click(); await pg.locator('.ipad-run-head').waitFor();
    const run = (await api()).state.sessions.find(s => s.status === 'active');
    assert.equal(run.source, 'device', 'lavorazione da fotocellule');
    const t0 = Date.parse(run.startedAt);
    await sleep(t0 + 11_000 - Date.now());
    const firstTen = livesIn(t0 + 1_000, t0 + 11_000);
    assert.ok(firstTen >= 8 && firstTen <= 11, `dopo l’avvio, non agganciata: circa una /live al secondo (${firstTen} in 10 s)`);
    // /live lenta: risposta dopo 5 s, ritmo di 1 s; ritorni sulla pagina ogni 2 s (dopo un ritorno il dato è assente fino
    // alla lettura nuova e la pagina legge ogni 3 s: conta solo che le letture non si sovrappongano e non si fermino).
    mode = 'lento'; const slowFrom = Date.now();
    while (Date.now() < t0 + 30_000) {
      await pg.evaluate(() => { for (const v of ['hidden', 'visible']) { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); } delete document.visibilityState; });
      await sleep(2_000);
    }
    mode = 'vero';
    const slow = served.filter(s => s.at >= slowFrom && s.mode === 'lento').length;
    assert.ok(slow >= 2, `/live lenta: la catena continua (${slow} letture lente in ${((Date.now() - slowFrom) / 1000).toFixed(0)} s)`);
    assert.equal(maxInFlight, 1, `mai due /live in volo, anche con /live lenta e i ritorni sulla pagina (al massimo ${maxInFlight})`);
    log(`/live lenta (5 s) con ritmo di 1 s e ritorni sulla pagina ogni 2 s: ${slow} letture lente, mai due in volo`);
    await sleep(t0 + 58_000 - Date.now());
    const lateWindow = livesIn(t0 + 40_000, t0 + 58_000);
    assert.ok(lateWindow >= 15 && lateWindow <= 19, `ancora non agganciata a 40–58 s: circa una /live al secondo (${lateWindow} in 18 s)`);
    await sleep(t0 + 75_000 - Date.now());
    const after60 = livesIn(t0 + 63_000, t0 + 75_000);
    assert.ok(after60 >= 3 && after60 <= 5, `dopo 60 s dall’avvio mai più una al secondo: ogni 3 s (${after60} in 12 s)`);
    log(`avvio con il ponte che non aggancia: ${firstTen} /live nei primi 10 s, ${lateWindow} fra 40 e 58 s, ${after60} fra 63 e 75 s`);
    // Agganciata: sempre ogni secondo (A1, Teo 17/12: nessun rallentamento per quiete; Teo 18/12: ogni secondo, era 2 s), con la riga verde dell'aggancio, dopo 5
    // minuti senza cambi (ora del server spostata di 6 minuti), con «numero fermo» (spostata di 31) e dopo 4 ore ferme senza
    // avvisi. Ponte muto, sulla stessa o su un'altra lavorazione: 3 s, mai 10.
    const hookedAt = Date.now();
    shape = () => ({ sessionId: run.id, cartons: 4, hookedAt: iso(hookedAt), cartonsChangedAt: iso(hookedAt) });
    await until(() => okReadAfter(hookedAt, s => s.sessionId === run.id), 5_000, 'lettura agganciata');
    const hookRead = Date.now(); await sleep(10_500);
    const hookedGaps = gapsFrom(hookRead).slice(0, 3);
    assert.ok(hookedGaps.length >= 2 && hookedGaps.every(g => g >= 700 && g <= 1_600), `agganciata: ogni secondo (${hookedGaps.join(', ')} ms)`);
    // Ferma da 5,5 minuti: resta ogni secondo.
    shift = 6 * 60_000; shape = now => ({ sessionId: run.id, cartons: 4, hookedAt: iso(now - 6 * 60_000), cartonsChangedAt: iso(now - 5.5 * 60_000) });
    const pauseFrom = Date.now();
    await until(() => okReadAfter(pauseFrom), 5_000, 'lettura ferma da 5 minuti');
    const pauseRead = Date.now(); await sleep(10_500);
    const pauseGaps = gapsFrom(pauseRead).slice(0, 3);
    assert.ok(pauseGaps.length >= 2 && pauseGaps.every(g => g >= 700 && g <= 1_600), `agganciata, ferma da 5 minuti: ancora ogni secondo (${pauseGaps.join(', ')} ms)`);
    // Ferma da 30 minuti con il LOGO! raggiungibile: «numero fermo» acceso, sempre ogni secondo.
    shift = 31 * 60_000; shape = now => ({ sessionId: run.id, cartons: 4, hookedAt: iso(now - 31 * 60_000), cartonsChangedAt: iso(now - 30.5 * 60_000) });
    const stallFrom = Date.now();
    await until(() => okReadAfter(stallFrom), 5_000, 'lettura ferma da 30 minuti');
    await pg.getByText(/Il numero non sale da \d+ min/).first().waitFor({ timeout: 5_000 });
    const stallRead = Date.now(); await sleep(8_500);
    const stalledGaps = gapsFrom(stallRead).slice(0, 3);
    assert.ok(stalledGaps.length >= 2 && stalledGaps.every(g => g >= 700 && g <= 1_600), `agganciata, «numero fermo» da 30 minuti: ogni secondo (${stalledGaps.join(', ')} ms)`);
    // Ferma da 4 ore senza avvisi (LOGO! non raggiungibile, quindi niente «numero fermo»): ancora ogni secondo.
    shift = 4 * 3_600_000 + 60_000; shape = now => ({ sessionId: run.id, cartons: 4, plcReachable: false, hookedAt: iso(now - 4 * 3_600_000), cartonsChangedAt: iso(now - 4 * 3_600_000) });
    const longFrom = Date.now();
    await until(() => okReadAfter(longFrom), 5_000, 'lettura ferma da 4 ore');
    const longRead = Date.now(); await sleep(8_500);
    const longGaps = gapsFrom(longRead).slice(0, 3);
    assert.ok(longGaps.length >= 2 && longGaps.every(g => g >= 700 && g <= 1_600), `agganciata, ferma da 4 ore senza avvisi: ogni secondo (${longGaps.join(', ')} ms)`);
    // Il primo cartone dopo 4 ore: il numero compare alla lettura dopo, come uno qualunque. Quattro misure: la prima con il
    // cambio in un momento qualsiasi (come fino al 18/12), le altre con il cambio 100, 500 e 900 ms dopo la fine di una
    // lettura, così tutto il ciclo di 1 s è coperto; prima di ognuna la lavorazione torna ferma da 4 ore con lo stesso numero.
    // Soglia: un ciclo (1 s) più risposta e disegno (600 ms). Con un ritardo il messaggio porta le /live attorno al cambio
    // (ms dal cambio: partenza→risposta data alla pagina:cartoni). LINEA_GIRI_CARTONE=N ripete le quattro misure N volte
    // (solo per indagare: di norma una).
    const trace = from => served.filter(s => s.at >= from - 1_500 && s.at <= Date.now()).map(s => `${s.at - from}${s.doneAt ? '→' + (s.doneAt - from) : ''}:${s.mode === 'vero' ? s.cartons : s.mode}`).join(' ');
    const firstIns = [], firstReads = [];
    let cartons = 4;
    const rounds = Math.max(1, Number(process.env.LINEA_GIRI_CARTONE) || 1);
    for (const phase of Array.from({ length: rounds }, (_, i) => i === 0 ? [null, 100, 500, 900] : [100, 500, 900, 300]).flat()) {
      if (phase !== null) {
        const still = cartons;
        shape = now => ({ sessionId: run.id, cartons: still, plcReachable: false, hookedAt: iso(now - 4 * 3_600_000), cartonsChangedAt: iso(now - 4 * 3_600_000) });
        const stillFrom = Date.now();
        await until(() => lives.some(l => l.at > stillFrom && l.end !== null), 3_000, 'lettura ferma da 4 ore prima del cambio');
        await sleep(lives.find(l => l.at > stillFrom && l.end !== null).end + phase - Date.now());
      }
      const next = ++cartons, changeAt = Date.now();
      shape = now => ({ sessionId: run.id, cartons: next, plcReachable: false, hookedAt: iso(now - 4 * 3_600_000), cartonsChangedAt: iso(now - 500) });
      // Si guarda la pagina a ogni fotogramma: locator.waitFor, dopo poco più di 0,25 s d'attesa, ricontrolla solo ogni
      // 0,5 s e aggiungeva fino a mezzo secondo che non era della pagina (misure del 18/12, PR #90).
      await pg.waitForFunction(n => [...document.querySelectorAll('.ipad-count-n')].some(e => e.textContent === n), String(next), { polling: 'raf', timeout: 4_000 })
        .catch(e => { throw new Error(`${e.message} /live dal cambio: ${trace(changeAt)}`); });
      const took = Date.now() - changeAt;
      const carrier = served.find(s => s.at >= changeAt - 1_500 && s.cartons === next);
      assert.ok(took <= 1_600, `primo cartone dopo 4 ore ferme${phase === null ? '' : ` (cambio ${phase} ms dopo una lettura)`}: sulla pagina in ${took} ms (al massimo una lettura da 1 s); /live dal cambio: ${trace(changeAt)}`);
      firstIns.push(took); firstReads.push(`${carrier.at - changeAt}→${carrier.doneAt - changeAt}+${took - (carrier.doneAt - changeAt)}`);
    }
    const firstIn = firstIns.join(', ');
    // Ponte muto sulla stessa lavorazione (ultimo segnale di 40 s fa: «Ponte non risponde»), fermo da 4 ore: ogni 3 s, mai
    // 10 (verifica del percorso di A1, 17/12); quando il segnale torna con un cartone in più, il numero compare entro una lettura.
    shift = 4 * 3_600_000 + 60_000; shape = now => ({ lastSeenAt: iso(now - 40_000), sessionId: run.id, cartons, hookedAt: iso(now - 4 * 3_600_000), cartonsChangedAt: iso(now - 4 * 3_600_000) });
    const muteFrom = Date.now();
    await until(() => okReadAfter(muteFrom), 5_000, 'lettura con il ponte muto');
    const muteRead = Date.now(); await sleep(10_500);
    const muteGaps = gapsFrom(muteRead).slice(0, 3);
    assert.ok(muteGaps.length >= 2 && muteGaps.every(g => g >= 2_700 && g <= 3_600), `ponte muto sulla stessa lavorazione, fermo da 4 ore: ogni 3 s (${muteGaps.join(', ')} ms)`);
    const returnFrom = Date.now();
    const backCartons = cartons + 1;
    shape = now => ({ sessionId: run.id, cartons: backCartons, hookedAt: iso(now - 4 * 3_600_000), cartonsChangedAt: iso(now - 500) });
    await pg.locator('.ipad-count-n', { hasText: new RegExp(`^${backCartons}$`) }).first().waitFor({ timeout: 5_000 });
    const returnIn = Date.now() - returnFrom;
    assert.ok(returnIn <= 3_600, `segnale di ritorno con un cartone dopo 4 ore: sulla pagina in ${returnIn} ms (al massimo una lettura da 3 s)`);
    // Ponte muto su un'altra lavorazione, fermo da 6 minuti: ogni 3 s, mai 10 (dato vecchio, revisione del 17/12).
    shift = 6 * 60_000; shape = now => ({ lastSeenAt: iso(now - 40_000), sessionId: 'altra-lavorazione', cartons: 4, hookedAt: iso(now - 6 * 60_000), cartonsChangedAt: iso(now - 5.5 * 60_000) });
    const quietFrom = Date.now();
    await until(() => okReadAfter(quietFrom), 5_000, 'lettura con il ponte muto su un’altra lavorazione');
    const quietRead = Date.now(); await sleep(10_500);
    const quietGaps = gapsFrom(quietRead).slice(0, 3);
    assert.ok(quietGaps.length >= 2 && quietGaps.every(g => g >= 2_700 && g <= 3_600), `ponte muto su un’altra lavorazione, fermo da 5 minuti: ogni 3 s (${quietGaps.join(', ')} ms)`);
    log(`ritmo: agganciata ogni secondo anche con la riga verde (${hookedGaps.join(', ')} ms), ferma da 5 minuti (${pauseGaps.join(', ')} ms), con «numero fermo» (${stalledGaps.join(', ')} ms) e ferma da 4 ore (${longGaps.join(', ')} ms); primo cartone dopo 4 ore in ${firstIn} ms (cambio in un momento qualsiasi, poi 100, 500 e 900 ms dopo una lettura; la /live che lo porta, ms dal cambio partenza→risposta+disegno: ${firstReads.join(', ')}); ponte muto sulla stessa lavorazione ogni 3 s (${muteGaps.join(', ')} ms), ritorno con un cartone in ${returnIn} ms; ponte muto su un’altra lavorazione ogni 3 s (${quietGaps.join(', ')} ms)`);

    // 2. La catena riparte dopo un'eccezione, una pagina HTML con 200, un 500 e una /live senza risposta oltre 8 s.
    shift = 0; shape = now => ({ sessionId: run.id, cartons: 5, hookedAt: iso(hookedAt), cartonsChangedAt: iso(now - 10_000) });
    const busyFrom = Date.now();
    await until(() => okReadAfter(busyFrom), 12_000, 'di nuovo agganciata');
    // Errori di fila: la catena va avanti dopo ognuno; dal secondo il riquadro degli errori con i testi di oggi (D5).
    const errorBox = text => pg.locator('.ipad-alert[role=alert]').filter({ hasText: text });
    let firstErrorWatch = '';
    for (const m of ['eccezione', 'html', '500', 'muto']) {
      const from = Date.now(); mode = m;
      await until(() => served.some(s => s.at >= from && s.mode === m), 5_000, `/live «${m}» dopo l’errore precedente: la catena va avanti`);
      if (m === 'eccezione') {
        // Al primo errore nessun riquadro (dal secondo). Con la lettura ogni secondo la seconda parte circa 1 s dopo la fine
        // della prima (fino al 18/12, con 2 s, bastava guardare 1 s dopo): si guarda la pagina per tutto il tratto fra la
        // fine del primo errore e la partenza della lettura dopo, che porta il secondo errore («html», come prima).
        const first = lives.findLast(l => l.at <= served.find(s => s.at >= from && s.mode === m).at);
        mode = 'html';
        await until(() => first.end !== null, 3_000, 'fine della /live con l’eccezione');
        let checks = 0;
        while (!lives.some(l => l.at > first.at)) {
          const seen = lives.length, boxes = await pg.locator('.ipad-alert[role=alert]').count();
          if (lives.length !== seen) break; // la lettura dopo è partita durante il controllo: quel conteggio non vale
          assert.equal(boxes, 0, 'al primo errore nessun riquadro (dal secondo)'); checks++;
          await sleep(50);
        }
        const quietMs = lives.find(l => l.at > first.at).at - first.end;
        assert.ok(checks >= 5 && quietMs >= 700, `al primo errore guardato tutto il tratto fino alla lettura dopo (${checks} controlli in ${quietMs} ms)`);
        firstErrorWatch = `${checks} controlli in ${quietMs} ms`;
      }
      if (m === 'html') await errorBox('Archivio non raggiungibile: controlla la rete dell’iPad.').waitFor({ timeout: 3_000 });
      if (m === '500') {
        await errorBox('Errore di prova del server.').waitFor({ timeout: 3_000 });
        await errorBox('Errore di prova del server.').getByRole('button', { name: 'Chiudi avviso' }).click();
        await errorBox('Errore di prova del server.').waitFor({ state: 'detached', timeout: 2_000 });
      }
    }
    mode = 'vero';
    const hung = lives.at(-1);
    await until(() => hung.end !== null, 9_500, '/live senza risposta fermata dalla pagina');
    assert.ok(hung.end - hung.at >= 7_800, `/live senza risposta fermata dopo ${hung.end - hung.at} ms (8 s)`);
    await errorBox('Nessuna risposta dal server entro 8 secondi.').waitFor({ timeout: 2_000 });
    const resumed = Date.now();
    await until(() => okReadAfter(resumed), 6_000, 'la catena riparte dopo la /live senza risposta');
    await pg.locator('.ipad-alert[role=alert]').waitFor({ state: 'detached', timeout: 3_000 });
    for (const r of held) await r.abort().catch(() => {});
    assert.equal(maxInFlight, 1, `mai due /live in volo dopo gli errori (al massimo ${maxInFlight})`);
    log(`errori di fila (eccezione, pagina HTML con 200, 500, /live senza risposta fermata dopo 8 s): la catena va avanti, mai due in volo; riquadro degli errori dal secondo (al primo nessun riquadro fino alla lettura dopo: ${firstErrorWatch}), con «Chiudi avviso», via alla prima lettura riuscita`);

    // Corpo della /live fermo a metà: anche lì la lettura si ferma dopo 8 s e la catena va avanti (con una lettura alla
    // volta un corpo che non finisce fermerebbe tutto). Il riquadro degli errori compare solo con due letture fallite di fila,
    // quindi solo se la catena è andata avanti dopo la prima; resta alla terza (la X della serie di prima, chiusa con 3
    // errori, non vale per questa) e sparisce alla prima lettura riuscita.
    await until(() => inFlight === 0, 5_000, 'nessuna /live in volo');
    await pg.evaluate(() => { window.__liveStall = true; });
    const stallBox = errorBox('Nessuna risposta dal server entro 8 secondi.');
    await stallBox.waitFor({ timeout: 30_000 });
    // Fino al 18/12 (ritmo di 2 s) si aspettavano 9 s dalla partenza della terza: con il ritmo di 1 s la quarta parte proprio
    // 9 s dopo la terza (8 s di attesa più 1 s). Ora si aspetta la chiusura della terza, mezzo secondo perché la pagina la
    // registri, e si guarda il riquadro prima che parta la quarta (1 s dopo la chiusura).
    await pg.waitForFunction(() => window.__liveClosed.length >= 3, null, { timeout: 30_000 });
    await sleep(500);
    assert.equal(await stallBox.count(), 1, 'riquadro ancora presente alla terza lettura ferma');
    const [stalls, closed] = await pg.evaluate(() => { window.__liveStall = false; return [window.__liveStalled.slice(), window.__liveClosed.slice()]; });
    const stallGaps = stalls.slice(1).map((t, i) => Math.round(t - stalls[i]));
    assert.ok(stalls.length === 3 && stallGaps.every(g => g >= 7_800), `una lettura ferma alla volta, ognuna fermata dopo 8 s (${stallGaps.join(', ')} ms fra una e l’altra)`);
    const closedAfter = closed.map((t, i) => Math.round(t - stalls[i]));
    assert.ok(closed.length === stalls.length && closedAfter.every(d => d >= 7_000 && d <= 9_000), `ogni corpo fermo chiuso dalla pagina alla scadenza, nessuna richiesta lasciata aperta (${closedAfter.join(', ')} ms)`);
    const unstuck = Date.now();
    await until(() => okReadAfter(unstuck), 12_000, 'la catena riparte dopo il corpo fermo');
    await pg.locator('.ipad-alert[role=alert]').waitFor({ state: 'detached', timeout: 3_000 });
    assert.equal(maxInFlight, 1, `mai due /live in volo con il corpo fermo (al massimo ${maxInFlight})`);
    log(`corpo della /live fermo a metà: ogni lettura fermata e chiusa dopo 8 s e la catena va avanti (${stallGaps.join(', ')} ms fra una e l’altra, chiusa dopo ${closedAfter.join(', ')} ms); riquadro «Nessuna risposta dal server entro 8 secondi.» dalla seconda, ancora alla terza, via alla prima lettura riuscita`);

    // D3: la lettura dei 2 minuti che scade durante un invio (qui «Cambia IDENT.», con il POST trattenuto) parte alla fine
    //     dell'invio: non si fa durante l'invio e non si perde, anche con una lettura completa rimasta ferma a metà in volo
    //     (partita con «Aggiorna» poco prima).
    await Promise.all([pg.waitForResponse(r => isGet(r.request())), pg.getByRole('button', { name: 'Aggiorna' }).click()]);
    const loadOkAt = Date.now(); // «Aggiorna» riuscito: i 2 minuti contano da qui
    await until(() => okReadAfter(loadOkAt), 12_000, 'lettura /live con la versione dopo «Aggiorna»');
    let releasePost = null;
    const holdPost = async route => { if (route.request().method() !== 'POST') return route.fallback(); await new Promise(ok => { releasePost = ok; }); return route.fallback(); };
    await pg.route('**/api/workspace', holdPost);
    await sleep(loadOkAt + 110_000 - Date.now());
    await pg.evaluate(() => { window.__fullStallOnce = true; });
    await pg.getByRole('button', { name: 'Aggiorna' }).click();
    await pg.waitForFunction(() => window.__fullStallOnce === false, null, { timeout: 3_000 });
    await sleep(loadOkAt + 116_500 - Date.now());
    await pg.getByRole('button', { name: 'Cambia IDENT.' }).click();
    await pg.getByLabel('Nuovo IDENT.').fill('G22/2');
    const sentIdent = Date.now(); await pg.getByRole('button', { name: 'Salva IDENT.' }).click();
    await until(() => releasePost !== null, 3_000, 'invio di «Salva IDENT.» trattenuto');
    assert.ok(Date.now() < loadOkAt + 119_500, 'invio partito prima della scadenza dei 2 minuti');
    await sleep(loadOkAt + 124_000 - Date.now());
    assert.equal(gets.filter(g => g >= sentIdent).length, 0, 'nessuna lettura completa durante l’invio, anche alla scadenza dei 2 minuti');
    // Anche la lettura rimandata resta ferma a metà (window.__fullStallOnce): quella dei 2 minuti riparte comunque 2 minuti
    // dopo lo scatto del timer (4 minuti dopo «Aggiorna»), senza altre letture complete nel frattempo.
    await pg.evaluate(() => { window.__fullStallOnce = true; });
    const released = Date.now(); releasePost();
    await pg.locator('.ipad-facts').filter({ hasText: 'G22/2' }).waitFor({ timeout: 5_000 });
    await pg.waitForFunction(() => window.__fullStallOnce === false, null, { timeout: 3_000 });
    const deferred = Date.now() - released;
    await pg.unroute('**/api/workspace', holdPost);
    await until(() => gets.some(g => g >= released), loadOkAt + 242_000 - Date.now(), 'lettura dei 2 minuti di nuovo 2 minuti dopo lo scatto, con quella rimandata ferma a metà');
    const nextFull = gets.find(g => g >= released);
    assert.ok(nextFull >= loadOkAt + 239_000, `nessuna lettura completa prima dei 4 minuti da «Aggiorna» (la prima a ${((nextFull - loadOkAt) / 1000).toFixed(1)} s)`);
    log(`2 minuti scaduti durante un invio, con una lettura completa ferma a metà in volo (POST trattenuto da ${((sentIdent - loadOkAt) / 1000).toFixed(0)} a ${((released - loadOkAt) / 1000).toFixed(0)} s): nessuna lettura completa durante l’invio, una ${(deferred / 1000).toFixed(1)} s dopo la fine; rimasta ferma anche quella, la successiva a ${((nextFull - loadOkAt) / 1000).toFixed(1)} s da «Aggiorna»`);

    // D2 con due letture complete ferme a metà in volo da più di 15 s e una appena finita (quella dei 2 minuti): un
    // salvataggio da fuori si ricarica alla prima /live con la versione nuova, senza aspettare 15 s da quella finita.
    await until(() => okReadAfter(nextFull), 5_000, '/live dopo la lettura dei 2 minuti');
    const vD = (await api()).version; const savedD = Date.now();
    await post({ type: 'product.add', product: { code: '00291', name: 'Articolo G2-2 PROVA 2', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    await until(() => okReadAfter(savedD, s => s.version === vD + 1), 6_000, '/live con la versione nuova');
    const sawD = okReadAfter(savedD, s => s.version === vD + 1).at;
    await until(() => gets.some(g => g >= sawD), 1_500, 'ricarica alla prima /live con la versione nuova, anche con letture complete ferme in volo');
    const reloadD = gets.find(g => g >= sawD);
    log(`salvataggio da fuori con letture complete ferme in volo: ricarica ${reloadD - sawD} ms dopo la /live con la versione nuova (${((reloadD - nextFull) / 1000).toFixed(1)} s dopo la lettura finita prima)`);

    // D5 con le letture ferme in volo: al primo errore di /live la lettura completa parte subito (quelle ferme non contano).
    // Poi, passati 15 s dalla ricarica qui sopra, un salvataggio da fuori durante gli errori: alla prima /live riuscita,
    // con la versione nuova (D2 e D5 insieme), una sola lettura completa, mai due.
    mode = 'eccezione'; const failFrom = Date.now();
    await until(() => served.some(s => s.at >= failFrom && s.mode === 'eccezione'), 6_000, '/live con un errore');
    const failedAt = served.find(s => s.at >= failFrom && s.mode === 'eccezione').at;
    await until(() => gets.some(g => g >= failedAt), 1_500, 'al primo errore di /live lettura completa subito, anche con letture ferme in volo');
    const onError = gets.find(g => g >= failedAt) - failedAt;
    await sleep(reloadD + 16_000 - Date.now());
    await post({ type: 'product.add', product: { code: '00292', name: 'Articolo G2-2 PROVA 3', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    const backFrom = Date.now(); mode = 'vero';
    await until(() => okReadAfter(backFrom), 6_000, 'prima /live riuscita dopo gli errori');
    const back = okReadAfter(backFrom).at;
    await sleep(back + 2_000 - Date.now());
    const burst = gets.filter(g => g >= back && g < back + 2_000);
    assert.ok(burst.length >= 1, 'alla prima /live riuscita dopo gli errori una lettura completa');
    assert.ok(burst.every((g, i) => i === 0 || g - burst[i - 1] >= 250), `alla prima /live riuscita dopo gli errori mai due letture complete insieme (${burst.map(g => g - back).join(', ')} ms)`);
    await pg.locator('.ipad-alert[role=alert]').waitFor({ state: 'detached', timeout: 3_000 });
    log(`errori di /live con letture complete ferme in volo: lettura completa ${onError} ms dopo il primo errore; alla prima /live riuscita (versione nuova) ${burst.length} lettura completa (${burst.map(g => g - back).join(', ')} ms), mai due insieme`);

    // Scheda nascosta: nessuna richiesta; al ritorno una /live subito.
    await until(() => inFlight === 0, 5_000, 'nessuna /live in volo');
    await pg.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    const hidFrom = Date.now(); await sleep(12_000);
    const hiddenReqs = livesIn(hidFrom, Date.now()) + gets.filter(g => g >= hidFrom).length;
    const shownAt = Date.now();
    await pg.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.visibilityState; });
    await until(() => livesIn(shownAt, Date.now() + 1) > 0, 1_500, '/live subito al ritorno');
    assert.equal(hiddenReqs, 0, `scheda nascosta per 12 s: nessuna richiesta (${hiddenReqs})`);
    assert.equal(maxInFlight, 1, 'mai due /live in volo');
    log('scheda nascosta per 12 s: nessuna richiesta; al ritorno una /live subito');

    await post({ type: 'production.close', sessionId: run.id, override: 'Prova G2-2', cartons: 0 });
    assert.deepEqual(pgErrors.filter(e => !/Failed to load resource|net::/.test(e)), [], 'nessun errore nella pagina');
    ok10 = true;
  } finally {
    try {
      const open = (await api()).state.sessions.find(x => x.status === 'active');
      if (open) await post({ type: 'production.close', sessionId: open.id, override: 'Prova G2-2', cartons: 0 });
      await g2.close();
      const revoked = await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'revoke', id: device.device.id }) });
      assert.equal(revoked.status, 200, 'dispositivo di prova revocato');
    } catch (e) { if (ok10) throw e; console.error('Pulizia del blocco 10 dopo l’errore non riuscita:', e); }
  }
}
console.log('APP LINEA SUPERATA');
