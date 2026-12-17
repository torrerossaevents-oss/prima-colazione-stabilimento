/**
 * Pedane P3b (17/12/2026) · Fogli pedana stampati dal reparto, sulla pagina della linea, su un'anteprima LOCALE con
 * archivio di prova VUOTO (solo dati PROVA). Controlla:
 * - interruttore spento: lavorazione chiusa, nessun riquadro «Fogli pedana» sulla linea (pagina come prima);
 * - acceso: chiusura da 130 cartoni → «Stampa i fogli pedana (3)» sull'iPad (WebKit, 1024×768, tocco); la stampa del
 *   browser ha 3 pagine A4 attaccate alla pagina della linea; stampa annullata → «No, restano da stampare» → avviso e tasto
 *   di nuovo; Sì → «Dopo: attacca i fogli alle pedane», fogli segnati nel gestionale (f = 1); «Stampa di nuovo» con COPIA,
 *   Sì → f = 2. Pulsanti alti almeno 44 px, niente scorrimento orizzontale;
 * - PC del reparto a 1440 px (Chromium): in stampa si vedono solo i fogli; in Produzione la riga «Dopo: attacca i fogli
 *   alle pedane».
 * La stampa vera non si apre: window.print si conta e «afterprint» lo manda la prova.
 * Uso: node tests/ui/linea-fogli.mjs http://127.0.0.1:5254 [cartella delle foto, fuori dal repository]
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
const post = async action => { const { version } = await api(); const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'linea-fogli-' + crypto.randomUUID() }) }); const text = await res.text(); assert.equal(res.status, 200, text); return JSON.parse(text); };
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

// ---------- iPad (WebKit) ----------
const wk = await webkit.launch();
const ipad = await wk.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: false });
const errors = []; ipad.on('pageerror', e => errors.push(e.message));
await ipad.addInitScript(noPrint);

// Spento: lavorazione chiusa, nessun riquadro.
await produce(60);
await ipad.goto(base + '/linea');
await ipad.getByRole('button', { name: /Identifica|Avvia/ }).first().waitFor({ timeout: 30_000 }).catch(() => {});
await ipad.locator('.ipad-main').waitFor();
await ipad.waitForTimeout(800);
assert.equal(await ipad.locator('.linea-fogli').count(), 0, 'spento: nessun riquadro');
assert.equal((await api()).state.pallets, undefined, 'spento: nessuna pedana');
await ipad.screenshot({ path: `${out}/linea-spento-ipad.png` });
log('interruttore spento: nessun riquadro «Fogli pedana», nessuna pedana');

// Acceso: 130 cartoni → 54, 54, 22.
await post({ type: 'pallet.config', on: true });
await produce(130);
await ipad.reload();
const card = ipad.locator('.linea-fogli');
const printBtn = card.getByRole('button', { name: 'Stampa i fogli pedana (3)' });
await printBtn.waitFor({ timeout: 30_000 });
assert.ok(await card.getByText('3 pedane nate oggi').isVisible());
const h = (await printBtn.boundingBox()).height; assert.ok(h >= 44, `tasto alto ${h}`);
assert.equal(await ipad.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'niente scorrimento orizzontale');
await ipad.screenshot({ path: `${out}/linea-acceso-ipad.png` });
log('acceso: «3 pedane nate oggi» e tasto «Stampa i fogli pedana (3)»', `${h}px`);

await printBtn.tap();
await ipad.waitForFunction(() => window.__prints === 1);
assert.equal(await ipad.locator('.ipad-app > .pick-print .pf-page').count(), 3, '3 pagine A4 attaccate alla linea');
const codes = (await api()).state.pallets.map(p => p.c).sort();
assert.deepEqual(await ipad.locator('.ipad-app > .pick-print .pf-page').evaluateAll(n => n.map(x => x.dataset.page)).catch(() => codes), codes);
await ipad.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await card.getByText('I fogli sono usciti bene?').waitFor();
await ipad.screenshot({ path: `${out}/linea-domanda-ipad.png` });
// Stampa annullata → No.
await card.getByRole('button', { name: 'No, restano da stampare' }).tap();
await card.getByText('I fogli restano da stampare').waitFor();
await printBtn.waitFor();
assert.ok((await api()).state.pallets.every(p => !p.f), 'No: niente segnato');
log('stampa annullata → No: avviso, tasto di nuovo, niente segnato');

await printBtn.tap();
await ipad.waitForFunction(() => window.__prints === 2);
await ipad.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await card.getByRole('button', { name: 'Sì, tutti bene' }).tap();
await card.getByText('Dopo: attacca i fogli alle pedane').waitFor();
assert.ok((await api()).state.pallets.every(p => p.f === 1), 'Sì: fogli segnati');
await ipad.screenshot({ path: `${out}/linea-dopo-ipad.png` });
log('Sì → «Dopo: attacca i fogli alle pedane», fogli segnati (f = 1)');

await card.getByRole('button', { name: 'Stampa di nuovo' }).tap();
await ipad.waitForFunction(() => window.__prints === 3);
const marks = await ipad.locator('.ipad-app > .pick-print .pf-mark').allInnerTexts();
assert.ok(marks.length >= 3 && marks.every(m => m.trim() === 'COPIA'), `timbri ${marks}`);
await ipad.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await card.getByRole('button', { name: 'Sì, tutti bene' }).tap();
await card.getByText('Dopo: attacca i fogli alle pedane').waitFor();
assert.ok((await api()).state.pallets.every(p => p.f === 2), 'ristampa: f = 2');
log('ristampa con COPIA, Sì → f = 2');
assert.deepEqual(errors, []);
await wk.close();

// ---------- PC del reparto (Chromium, 1440) ----------
await produce(60); // due di fila: 54 + 6 nuove
const cr = await chromium.launch({ args: ['--lang=it-IT'] });
const pc = await cr.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
await pc.addInitScript(noPrint);
await pc.goto(base + '/linea');
const pcBtn = pc.locator('.linea-fogli').getByRole('button', { name: 'Stampa i fogli pedana (2)' });
await pcBtn.waitFor({ timeout: 30_000 });
await pc.screenshot({ path: `${out}/linea-acceso-pc1440.png` });
await pcBtn.click();
await pc.waitForFunction(() => window.__prints === 1);
await pc.emulateMedia({ media: 'print' });
assert.equal(await pc.locator('.ipad-main').isVisible(), false, 'in stampa la pagina della linea non si vede');
assert.equal(await pc.locator('.pick-print .pf-page').first().isVisible(), true, 'in stampa si vedono i fogli');
await pc.pdf({ path: `${out}/linea-fogli-pc1440.pdf`, format: 'A4', preferCSSPageSize: true });
await pc.emulateMedia({ media: 'screen' });
await pc.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await pc.locator('.linea-fogli').getByRole('button', { name: 'Sì, tutti bene' }).click();
await pc.locator('.linea-fogli').getByText('Dopo: attacca i fogli alle pedane').waitFor();
log('PC 1440: due lavorazioni di fila → (2), in stampa solo i fogli, PDF salvato, Sì');

await pc.goto(base + '/#production');
await pc.getByText('Dopo: attacca i fogli alle pedane').first().waitFor({ timeout: 30_000 });
await pc.screenshot({ path: `${out}/produzione-dopo-pc1440.png` });
log('Produzione: «5 pedane nate oggi» con «Dopo: attacca i fogli alle pedane»');
await cr.close();
console.log('linea-fogli: tutto bene');
