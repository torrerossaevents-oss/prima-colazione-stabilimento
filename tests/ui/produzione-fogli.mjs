/**
 * Pedane P3b (17/12/2026) · Fogli pedana stampati da chi segue la produzione, nella pagina «Produzione» del gestionale
 * (PC del reparto), su un'anteprima LOCALE con archivio di prova VUOTO (solo dati PROVA). Teo, 17/12: sull'iPad della
 * Linea niente pulsanti in più. Controlla:
 * - interruttore spento: lavorazione chiusa, Produzione senza riquadro «pedane nate» e senza tasto;
 * - acceso: chiusura da 130 cartoni → in Produzione (Chromium, 1440 × 900) «3 pedane nate oggi» e «Stampa i fogli pedana
 *   (3)»; la stampa del browser ha 3 pagine A4 e in stampa si vedono solo i fogli (PDF salvato); stampa annullata → «No,
 *   restano da stampare» → avviso e tasto di nuovo, niente segnato; Sì → «Dopo: attacca i fogli alle pedane», fogli segnati
 *   (f = 1); «Stampa di nuovo» con COPIA, Sì → f = 2; due lavorazioni di fila → (2);
 * - con fogli ancora da stampare, la pagina della Linea (/linea, iPad WebKit 1024 × 768 e PC 1440) non ha nessun testo
 *   «fogli pedana» e nessun tasto di stampa: è quella di ufficio/ritocchi;
 * - Produzione anche a 810 × 1080 (WebKit): tasto alto almeno 44 px, niente scorrimento orizzontale.
 * La stampa vera non si apre: window.print si conta e «afterprint» lo manda la prova.
 * Uso: node tests/ui/produzione-fogli.mjs http://127.0.0.1:5264 [cartella delle foto, fuori dal repository]
 */
import { createRequire } from 'node:module';
const { chromium, webkit } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { const { version } = await api(); const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'produzione-fogli-' + crypto.randomUUID() }) }); const text = await res.text(); assert.equal(res.status, 200, text); return JSON.parse(text); };
assert.equal((await api()).version, 0, 'archivio di prova vuoto');

await post({ type: 'product.add', product: { code: '00420', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, cartonsPerLayer: 9, layersPerPallet: 6 } });
const productId = (await api()).state.products[0].id;
await post({ type: 'lot.receive', lot: { productId, code: 'LOT-PROVA', expiry: '2027-12-31', area: 'Cella frigo', quantity: 1 } });
await post({ type: 'settings.update', settings: { productionArea: 'Cella frigo' } });
async function produce(cartons) {
  await post({ type: 'production.start', code: '00420', operator: 'Operatore PROVA', ident: 'I1' });
  const id = (await api()).state.sessions.find(s => s.status === 'active').id;
  await post({ type: 'production.count', sessionId: id, cartons });
  await post({ type: 'production.close', sessionId: id });
}
const noPrint = () => { window.print = () => { window.__prints = (window.__prints || 0) + 1; }; };

const noFogli = async (page, label) => {
  const text = await page.locator('body').innerText();
  assert.doesNotMatch(text, /fogli pedana/i, `${label}: nessun testo «fogli pedana»`);
  assert.equal(await page.locator('.pick-print').count(), 0, `${label}: nessuna stampa attaccata`);
};
const openLinea = async page => {
  await page.goto(base + '/linea');
  await page.locator('.ipad-main').waitFor({ timeout: 60_000 });
  await page.getByRole('button', { name: /Identifica|Avvia|Scegli/ }).first().waitFor({ timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(800);
};
const openProduzione = async page => {
  await page.goto(base + '/#production');
  await page.getByRole('heading', { name: 'Postazione, linea 1' }).waitFor({ timeout: 60_000 });
};

// ---------- PC del reparto (Chromium, 1440) ----------
const cr = await chromium.launch({ args: ['--lang=it-IT'] });
const pc = await cr.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const errors = []; pc.on('pageerror', e => errors.push(e.message));
await pc.addInitScript(noPrint);

// Spento: lavorazione chiusa, Produzione senza riquadro e senza tasto.
await produce(60);
await openProduzione(pc);
await pc.waitForTimeout(800);
assert.equal(await pc.locator('.pedane-nate').count(), 0, 'spento: nessun riquadro in Produzione');
assert.equal(await pc.getByRole('button', { name: /Stampa i fogli pedana/ }).count(), 0, 'spento: nessun tasto');
assert.equal((await api()).state.pallets, undefined, 'spento: nessuna pedana');
await pc.screenshot({ path: `${out}/produzione-spento-pc1440.png` });
log('interruttore spento: Produzione senza riquadro, nessuna pedana');

// Acceso: 130 cartoni → 54, 54, 22.
await post({ type: 'pallet.config', on: true });
await produce(130);
await openProduzione(pc);
const card = pc.locator('.pedane-nate');
const printBtn = card.getByRole('button', { name: 'Stampa i fogli pedana (3)' });
await printBtn.waitFor({ timeout: 30_000 });
assert.ok(await card.getByText('3 pedane nate oggi').isVisible());
assert.equal(await pc.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'niente scorrimento orizzontale');
await pc.screenshot({ path: `${out}/produzione-acceso-pc1440.png` });
log('acceso: «3 pedane nate oggi» e tasto «Stampa i fogli pedana (3)» in Produzione');

// La pagina della Linea, con fogli da stampare, resta senza niente dei fogli.
const lineaPc = await cr.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } }); lineaPc.on('pageerror', e => errors.push(e.message));
await openLinea(lineaPc);
await noFogli(lineaPc, 'Linea PC 1440');
await lineaPc.screenshot({ path: `${out}/linea-pc1440.png` });
await lineaPc.close();
log('Linea a 1440 con fogli da stampare: nessun testo «fogli pedana»');

await printBtn.click();
await pc.waitForFunction(() => window.__prints === 1);
assert.equal(await pc.locator('.app-shell > .pick-print .pf-page').count(), 3, '3 pagine A4');
const codes = (await api()).state.pallets.map(p => p.c).sort();
assert.deepEqual((await pc.locator('.app-shell > .pick-print .pf-page').evaluateAll(n => n.map(x => x.dataset.page))).sort(), codes);
await pc.emulateMedia({ media: 'print' });
assert.equal(await pc.locator('.pedane-nate').isVisible(), false, 'in stampa la pagina non si vede');
assert.equal(await pc.locator('.pick-print .pf-page').first().isVisible(), true, 'in stampa si vedono i fogli');
await pc.pdf({ path: `${out}/produzione-fogli-pc1440.pdf`, format: 'A4', preferCSSPageSize: true });
await pc.emulateMedia({ media: 'screen' });
await pc.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await card.getByText('I fogli sono usciti bene?').waitFor();
await pc.screenshot({ path: `${out}/produzione-domanda-pc1440.png` });
log('stampa: 3 fogli A4, in stampa solo i fogli, PDF salvato, poi la domanda');

// Stampa annullata → No.
await card.getByRole('button', { name: 'No, restano da stampare' }).click();
await card.getByText('I fogli restano da stampare').waitFor();
await printBtn.waitFor();
assert.ok((await api()).state.pallets.every(p => !p.f), 'No: niente segnato');
log('stampa annullata → No: avviso, tasto di nuovo, niente segnato');

await printBtn.click();
await pc.waitForFunction(() => window.__prints === 2);
await pc.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await card.getByRole('button', { name: 'Sì, tutti bene' }).click();
await card.getByText('Dopo: attacca i fogli alle pedane').waitFor();
await card.getByRole('button', { name: 'Stampa di nuovo' }).waitFor();
assert.ok((await api()).state.pallets.every(p => p.f === 1), 'Sì: fogli segnati');
await pc.screenshot({ path: `${out}/produzione-dopo-pc1440.png` });
log('Sì → «Dopo: attacca i fogli alle pedane», fogli segnati (f = 1)');

await card.getByRole('button', { name: 'Stampa di nuovo' }).click();
await pc.waitForFunction(() => window.__prints === 3);
const marks = await pc.locator('.app-shell > .pick-print .pf-mark').allInnerTexts();
assert.ok(marks.length >= 3 && marks.every(m => m.trim() === 'COPIA'), `timbri ${marks}`);
await pc.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await card.getByRole('button', { name: 'Sì, tutti bene' }).click();
await card.getByText('Dopo: attacca i fogli alle pedane').waitFor();
assert.ok((await api()).state.pallets.every(p => p.f === 2), 'ristampa: f = 2');
log('ristampa con COPIA, Sì → f = 2');

// Due lavorazioni di fila senza stampare: il tasto le conta tutte (54 + 6 → 2).
await produce(60);
await openProduzione(pc);
await card.getByRole('button', { name: 'Stampa i fogli pedana (2)' }).waitFor({ timeout: 30_000 });
assert.ok(await card.getByText('5 pedane nate oggi').isVisible());
log('una lavorazione in più: «5 pedane nate oggi», tasto (2)');
assert.deepEqual(errors, []);
await cr.close();

// ---------- iPad (WebKit): la Linea senza fogli, Produzione a 810 ----------
const wk = await webkit.launch();
const ipad = await wk.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: false });
const wkErrors = []; ipad.on('pageerror', e => wkErrors.push(e.message));
await ipad.addInitScript(noPrint);
await openLinea(ipad);
await noFogli(ipad, 'Linea iPad');
await ipad.screenshot({ path: `${out}/linea-ipad.png` });
log('Linea sull\'iPad (WebKit 1024 × 768) con 2 fogli da stampare: nessun testo «fogli pedana»');
await ipad.setViewportSize({ width: 810, height: 1080 });
await openProduzione(ipad);
const tab = ipad.locator('.pedane-nate').getByRole('button', { name: 'Stampa i fogli pedana (2)' });
await tab.waitFor({ timeout: 30_000 });
const h = (await tab.boundingBox()).height; assert.ok(h >= 44, `tasto alto ${h}`);
assert.equal(await ipad.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'niente scorrimento orizzontale a 810');
await ipad.screenshot({ path: `${out}/produzione-ipad810.png` });
log('Produzione a 810 × 1080 (WebKit): tasto', `${h}px`, 'niente scorrimento orizzontale');
assert.deepEqual(wkErrors, []);
await wk.close();
console.log('produzione-fogli: tutto bene');
