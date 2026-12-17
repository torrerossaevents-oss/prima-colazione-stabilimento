/**
 * P10a (15/12/2026) · camion disegnato e Foglio del camion, su un'anteprima LOCALE con archivio di prova VUOTO. Solo dati
 * PROVA. Due mezzi: «Furgone PROVA» (8 posti, 2 affiancate, 10 pedane: 2 non entrano) e «Camion PROVA 33» (33 posti,
 * 3 affiancate, sponda idraulica, 20 fermate). Controlla: in Carichi ogni posto ha il numero sul camion (1 = cabina),
 * «N pedane non entrano: fermata …», SPONDA IDRAULICA; a 390, 810 e 1280 px niente scorrimento orizzontale; nella stampa
 * «Foglio del camion» gli stessi numeri e le stesse fermate dello schermo; PDF A4 del foglio con 2 e con 3 affiancate;
 * finestra del mezzo con «Pedane affiancate» e «Sponda idraulica».
 * Uso: node tests/ui/camion.mjs http://127.0.0.1:5173 [cartella delle foto, fuori dal repository]
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { action = await withSheet(base, action);
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'camion-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue;
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');
// Revisione #89 (M8): numeri sul camion, sponda e Foglio del camion solo a pedane accese (spento = f585c06).
await post({ type: 'pallet.config', on: true });
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Dati PROVA: un articolo da 54 cartoni a pedana (9 × 6), 2 mezzi, 22 clienti.
await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf(); const p1 = s.products[0];
await post({ type: 'lot.receive', lot: { productId: p1.id, code: '261201', expiry: '2099-12-01', area: 'Cella PROVA', quantity: 5000 } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } });
await post({ type: 'vehicle.add', vehicle: { name: 'Camion PROVA 33', plate: 'PROVA33', slots: 33, atpClass: 'FRC', atpExpiry: '2099-12', across: 3, lift: true } });
for (let i = 1; i <= 22; i++) await post({ type: 'customer.add', customer: { code: String(9200 + i), name: `Cliente PROVA ${i}`, delivery: 'noi', addresses: [{ address: `Via PROVA ${i}, Verona` }] } });
s = await stateOf();
const cust = i => s.customers.find(x => x.code === String(9200 + i));
const order = (i, cartons) => post({ type: 'order.create', order: { customerId: cust(i).id, delivery: 'noi', deliveryAddressId: cust(i).addresses[0].id, date: today, lines: [{ productId: p1.id, quantity: cartons }] } });
// Furgone: fermata 1 = 6 pedane, fermata 2 = 4 pedane (10 su 8: 2 non entrano, della fermata 1).
await order(1, 324); await order(2, 216);
// Camion 33: 20 fermate da 1 o 2 pedane (30 pedane su 33 posti).
for (let i = 3; i <= 22; i++) await order(i, (i % 2 ? 108 : 54));
s = await stateOf();
const ids = i => s.orders.filter(o => o.customerId === cust(i).id).map(o => o.id);
const [van, truck33] = s.vehicles.map(v => v.id);
assert.equal(s.vehicles[1].across, 3); assert.equal(s.vehicles[1].lift, true);
const entries = [{ orderId: ids(1)[0], vehicleId: van, stop: 1 }, { orderId: ids(2)[0], vehicleId: van, stop: 2 }];
for (let i = 3; i <= 22; i++) entries.push({ orderId: ids(i)[0], vehicleId: truck33, stop: i - 2 });
await post({ type: 'load.plan', day: today, entries });
log(`dati PROVA inseriti (giorno ${today})`);

const browser = await chromium.launch({ args: ['--lang=it-IT'] });
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const goLoads = async () => { await page.goto(base + '/#loads'); await page.reload(); await page.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor(); await page.locator('.loads-truck').first().waitFor(); };
const truck = name => page.locator('.loads-truck', { has: page.getByRole('heading', { name }) });
await goLoads();

// Schermo: numeri sul camion e fermate.
const screenOf = name => truck(name).locator('.truck-slots .truck-slot').evaluateAll(x => x.map(e => [Number(e.dataset.n), e.textContent]));
const vanScreen = await screenOf('Furgone PROVA');
assert.deepEqual(vanScreen.map(x => x[0]), [1, 2, 3, 4, 5, 6, 7, 8], 'numeri sul camion dalla cabina');
assert.deepEqual(vanScreen.map(x => x[1]), ['2', '2', '2', '2', '1', '1', '1', '1'], 'prima l’ultima consegna, verso la cabina');
assert.match(await truck('Furgone PROVA').locator('.truck-count').innerText(), /2 pedane non entrano: fermata 1$/);
const bigScreen = await screenOf('Camion PROVA 33');
assert.equal(bigScreen.length, 33); assert.equal(bigScreen.filter(x => x[1]).length, 30);
assert.equal(await truck('Camion PROVA 33').locator('.truck-slots').evaluate(e => getComputedStyle(e).gridTemplateRows.split(' ').length), 3, '3 pedane affiancate');
assert.ok((await truck('Camion PROVA 33').locator('.truck-title').innerText()).includes('SPONDA IDRAULICA'));
const aria = await truck('Furgone PROVA').locator('.truck-slots').getAttribute('aria-label');
assert.match(aria, /camion n\. 1: fermata 2, Cliente PROVA 2/); assert.doesNotMatch(aria, /posto/);
const corner = await truck('Furgone PROVA').locator('.truck-slot').first().evaluate(e => getComputedStyle(e, '::before').content);
assert.equal(corner, '"1"', 'numero sul camion scritto nel posto');
const cornerPx = await truck('Furgone PROVA').locator('.truck-slot').first().evaluate(e => parseFloat(getComputedStyle(e, '::before').fontSize));
assert.ok(cornerPx >= 11, `numero sul camion leggibile: ${cornerPx} px`);
log('Carichi: numeri sul camion 1-8 e 1-33, «2 pedane non entrano: fermata 1», 3 affiancate, SPONDA IDRAULICA');

for (const [w, h] of [[390, 844], [810, 1080], [1280, 900]]) {
  await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(200);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(wide <= 0, `${w} px: scorrimento orizzontale di ${wide} px`);
  const fit = await truck('Camion PROVA 33').locator('.truck-slots').evaluate(e => { const r = e.getBoundingClientRect(); const p = e.closest('.loads-truck').getBoundingClientRect(); return r.right <= p.right + 1 && r.left >= p.left - 1; });
  assert.ok(fit, `${w} px: il cassone da 33 esce dal riquadro`);
  await truck('Camion PROVA 33').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${out}/camion-${w}.png` });
  await truck('Furgone PROVA').locator('.truck-head').screenshot({ path: `${out}/furgone-testa-${w}.png` });
  await truck('Camion PROVA 33').locator('.truck-head').screenshot({ path: `${out}/camion33-testa-${w}.png` });
}
await page.setViewportSize({ width: 1280, height: 900 });
log('390, 810 e 1280 px senza scorrimento orizzontale; cassone da 33 dentro il riquadro');

// Stampa: «Foglio del camion», stessi numeri dello schermo.
await page.evaluate(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
await page.locator('.loads-print summary').click();
const item = page.getByRole('button', { name: /^Schede di carico e Fogli del camion · / });
await item.waitFor(); await item.click();
await page.waitForFunction(() => window.__prints === 1);
const pages = page.locator('.pick-print .vsheet-page');
const labels = await pages.evaluateAll(x => x.map(p => p.getAttribute('aria-label')));
assert.ok(labels.some(l => l.startsWith('Foglio del camion FURGONE PROVA')) && labels.some(l => l.startsWith('Foglio del camion CAMION PROVA 33')), labels.join(' | '));
const printText = await page.locator('.pick-print').innerText();
assert.ok(printText.includes('FOGLIO DEL CAMION · PIANO'));
assert.ok(!/foglio del mezzo/i.test(printText), 'nome vecchio sparito');
assert.ok(printText.includes('CASSONE: CABINA → PORTE · 2 PEDANE NON ENTRANO: FERMATA 1'));
assert.ok(printText.includes('CASSONE: CABINA → PORTE · 3 PEDANE AFFIANCATE · SPONDA IDRAULICA'));
assert.ok(/CLIENTE PROVA 2 · 4 PEDANE · FERMATA 2 · CAMION N\. 1-4/.test(printText));
const sheetOf = title => page.locator('.pick-print .vsheet-page', { hasText: title }).first().locator('.vsheet-slot').evaluateAll(x => x.map(e => [Number(e.dataset.n), e.textContent]));
assert.deepEqual(await sheetOf('FURGONE PROVA · PROVA01'), vanScreen, 'Furgone: stampa = schermo');
assert.deepEqual(await sheetOf('CAMION PROVA 33 · PROVA33'), bigScreen, 'Camion 33: stampa = schermo');
log('stampa: «Foglio del camion», stessi numeri e fermate dello schermo per tutti e due i mezzi');

// A4: il cassone sta nel suo riquadro, poi i PDF (2 e 3 affiancate).
await page.setViewportSize({ width: 794, height: 1123 }); await page.emulateMedia({ media: 'print' });
const over = await page.evaluate(() => [...document.querySelectorAll('.vsheet-cassone, .vsheet-head, .vsheet-row')].filter(b => b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1).map(b => b.className + ': ' + b.textContent.slice(0, 60)));
assert.deepEqual(over, [], 'nessun riquadro del foglio trabocca');
for (const [title, file] of [['FURGONE PROVA · PROVA01', 'foglio-camion-2-affiancate.png'], ['CAMION PROVA 33 · PROVA33', 'foglio-camion-3-affiancate.png']]) await page.locator('.pick-print .vsheet-page', { hasText: title }).first().screenshot({ path: `${out}/${file}` });
await page.pdf({ path: `${out}/foglio-del-camion.pdf`, preferCSSPageSize: true, printBackground: false });
await page.emulateMedia({ media: 'screen' }); await page.setViewportSize({ width: 1280, height: 900 });
log('PDF A4 «Foglio del camion» con 2 e 3 affiancate salvato; nessun riquadro trabocca');

// Finestra del mezzo: i due campi nuovi, letti dal mezzo salvato.
await page.evaluate(() => { document.body.classList.remove('printing-pick'); });
await page.goto(base + '/#settings'); await page.reload();
const edit = page.getByRole('button', { name: 'Modifica Camion PROVA 33' });
await edit.waitFor(); await edit.click();
const dialog = page.getByRole('dialog');
await dialog.waitFor();
assert.equal(await dialog.getByLabel('Pedane affiancate').inputValue(), '3');
assert.equal(await dialog.getByLabel('Sponda idraulica').inputValue(), 'si');
await dialog.screenshot({ path: `${out}/mezzo-finestra.png` });
log('finestra del mezzo: Pedane affiancate 3, Sponda idraulica Sì');

assert.deepEqual(errors, [], errors.join('\n'));
await browser.close();
log('fine: nessun errore nella pagina');
