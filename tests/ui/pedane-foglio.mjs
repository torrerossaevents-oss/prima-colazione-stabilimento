/**
 * Pedane P3 (15/12/2026) · Fogli pedana in ufficio, su un'anteprima LOCALE, in modalità prova (stato nel browser, solo
 * dati PROVA). Controlla (criterio C5): coda «Fogli pedana da stampare (N)» con AGGIORNATO solo per la mista; «Stampa
 * tutti» → ogni A4 ha due metà A5 uguali (stesse immagini), il Code128 stampato si decodifica nel codice della pedana,
 * PDF A4 con una pagina per pedana; «I fogli sono usciti bene?» → Sì → coda vuota e «Dopo: Porta i fogli in reparto»;
 * ristampa con COPIA; blocchetto PEDANA NUOVA da 20 con l'avviso a 5; cartello d'ingresso con le 5 righe v3.1 e senza
 * parole vietate; cartelli dei posti; interruttore spento = niente. A 390 px niente scorrimento orizzontale.
 * Uso: node tests/ui/pedane-foglio.mjs http://127.0.0.1:5248 [cartella delle foto, fuori dal repository]
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import zxing from '@zxing/library'; // modulo CommonJS: con Node 22 si importa intero
const { BarcodeFormat, BinaryBitmap, Code128Reader, DecodeHintType, HybridBinarizer, RGBLuminanceSource } = zxing;
import { FOGLI, parolaVietata } from '../../lib/pedane-parole.ts';
import { lotKey } from '../../lib/pallets-sheets.ts';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const KEY = 'prima-colazione-prova-v1';

async function decodePng(png) {
  const { data, info } = await sharp(png).flatten({ background: '#ffffff' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const lum = new Uint8ClampedArray(info.width * info.height);
  for (let i = 0; i < lum.length; i++) lum[i] = data[i * info.channels];
  const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, info.width, info.height)));
  return new Code128Reader().decode(bitmap, new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]]])).getText();
}
async function samePixels(a, b) {
  const [x, y] = await Promise.all([a, b].map(p => sharp(p).greyscale().raw().toBuffer({ resolveWithObject: true })));
  // Le due metà possono partire con 1-2 px di differenza (138,5 mm non è un numero intero di px): si prova lo spostamento
  // verticale migliore fra -3 e +3 px e si confronta la parte comune.
  if (x.info.width !== y.info.width || Math.abs(x.info.height - y.info.height) > 3) return false;
  const w = x.info.width, h = Math.min(x.info.height, y.info.height) - 6;
  let best = 1;
  for (let dy = -3; dy <= 3; dy++) {
    let diff = 0;
    for (let r = 3; r < h; r++) for (let c = 0; c < w; c++) if (Math.abs(x.data[r * w + c] - y.data[(r + dy) * w + c]) > 40) diff++;
    best = Math.min(best, diff / ((h - 3) * w));
  }
  if (best >= 0.002) console.log('differenza', best);
  return best < 0.002;
}

const browser = await chromium.launch({ args: ['--lang=it-IT'] });
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
// La stampa del browser non si apre: si conta e si lascia la pagina di stampa nel DOM finché la prova non dice «afterprint».
await page.addInitScript(() => { window.print = () => { window.__prints = (window.__prints || 0) + 1; }; });

// Modalità prova, poi pedane PROVA scritte nello stato del browser (le pedane nascono con P2: qui si preparano a mano).
await page.goto(base + '/#settings');
await page.getByRole('button', { name: 'Attiva la modalità prova' }).click();
await page.waitForFunction(k => !!localStorage.getItem(k), KEY);
const st = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
const lots = st.lots.filter(l => l.quantity > 0 && !l.blocked);
const L1 = lots[0], L2 = lots.find(l => l.id !== L1.id);
assert.ok(L1 && L2, 'servono due lotti di prova');
const A = 'P2612150001', B = 'P2612150002', C = 'P2612150003', D = 'P2612150004', E = 'P2612150005';
const C0 = { c: C, s: 'c', r: [[L1.id, 30], [L2.id, 24]], f: 1, l: 'LA03' };
C0.fl = lotKey({ c: C, s: 'c', r: [[L1.id, 30]] });
st.palletCfg = { on: true, seq: 5, blank: 1 };
st.pallets = [
  { c: A, s: 'n', r: [[L1.id, 54]] },                                   // nuova: in coda
  { c: B, s: 'c', r: [[L1.id, 34]], f: 1, fl: lotKey({ c: B, s: 'c', r: [[L1.id, 54]] }), l: 'LA01' }, // solo cartoni: no
  C0,                                                                    // diventata mista: AGGIORNATO
  { c: D, s: 'b', r: [], f: 1, fl: '' },                                // foglio bianco rimasto
  { c: E, s: 'k', r: [[L2.id, 20]], f: 1, fl: '' },                     // nata da PEDANA NUOVA: scritta a mano
];
await page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [KEY, st]);
await page.goto(base + '/#inventory'); await page.reload();
// Correzione 1, D12: in Magazzino le pedane stanno in una riga chiusa; «Apri pedane» mostra elenchi e coda.
await page.locator('details.pedane-dettagli').waitFor(); await page.locator('details.pedane-dettagli').evaluate(d => { d.open = true; });
const coda = page.locator('section.pedane-coda');
await coda.getByRole('heading', { name: 'Fogli pedana da stampare (2)' }).waitFor();
assert.deepEqual(await coda.locator('tbody tr').evaluateAll(rows => rows.map(r => r.getAttribute('data-code'))), [A, C]);
assert.equal(await coda.locator(`tr[data-code="${C}"]`).getByText('AGGIORNATO').count(), 1);
assert.equal(await coda.locator(`tr[data-code="${A}"]`).getByText('AGGIORNATO').count(), 0);
await coda.getByText('Resta 1 foglio PEDANA NUOVA: stampa il blocchetto.').waitFor();
await page.screenshot({ path: `${out}/p3-coda-1280.png`, fullPage: false });
log('coda: 2 fogli (nuova e mista AGGIORNATO), solo cartoni e PEDANA NUOVA scritta a mano fuori; avviso a 1 foglio');

// Stampa tutti: due pagine, due metà uguali, codice decodificato, PDF A4.
await coda.getByRole('button', { name: 'Stampa tutti' }).click();
const print = page.locator('.pedane-print');
await print.locator('.pf-page').first().waitFor({ state: 'attached' });
assert.deepEqual(await print.locator('.pf-page').evaluateAll(ps => ps.map(p => p.getAttribute('data-page'))), [A, C]);
for (const code of [A, C]) {
  const halves = print.locator(`.pf-page[data-page="${code}"] .pf-half`);
  assert.equal(await halves.count(), 2);
  const [h1, h2] = await halves.evaluateAll(hs => hs.map(h => h.innerHTML));
  assert.equal(h1, h2, `${code}: due metà uguali (testo)`);
}
assert.equal(await print.locator(`.pf-page[data-page="${C}"] .pf-mark`).allTextContents().then(t => t.join('|')), 'AGGIORNATO|AGGIORNATO');
assert.equal(await print.locator(`.pf-page[data-page="${A}"] .pf-mark`).count(), 0);
await page.emulateMedia({ media: 'print' });
await page.evaluate(() => document.body.classList.add('printing-pick'));
for (const code of [A, C]) {
  const halves = print.locator(`.pf-page[data-page="${code}"] .pf-half`);
  const shots = [await halves.nth(0).screenshot(), await halves.nth(1).screenshot()];
  writeFileSync(`${out}/p3-foglio-${code}.png`, shots[0]);
  assert.ok(await samePixels(shots[0], shots[1]), `${code}: due metà uguali (immagine)`);
  const bars = await print.locator(`.pf-page[data-page="${code}"] .pf-half`).first().locator('.pf-bars').screenshot();
  assert.equal(await decodePng(bars), code, `${code}: il codice stampato si legge`);
}
const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
writeFileSync(`${out}/p3-fogli.pdf`, pdf);
const pagesInPdf = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
assert.equal(pagesInPdf, 2, 'PDF: una pagina A4 per pedana');
await page.emulateMedia({ media: 'screen' });
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
assert.equal(await page.evaluate(() => window.__prints), 1);
log('Stampa tutti: 2 A4, due metà uguali (testo e immagine), Code128 letto da zxing, PDF di 2 pagine');

// I fogli sono usciti bene? → Sì.
await coda.getByText('I fogli sono usciti bene?').waitFor();
await coda.getByRole('button', { name: 'Sì, tutti bene' }).click();
await coda.getByRole('heading', { name: 'Fogli pedana da stampare (0)' }).waitFor();
await coda.getByText('Dopo: Porta i fogli in reparto').waitFor();
let now = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
assert.equal(now.pallets.find(p => p.c === A).f, 1);
assert.equal(now.pallets.find(p => p.c === C).fl, lotKey(now.pallets.find(p => p.c === C)));
log('Sì: coda vuota, «Dopo: Porta i fogli in reparto», fogli segnati');

// Ristampa a mano con le ultime 4 cifre: COPIA.
await coda.getByLabel('Stampa di nuovo un foglio').fill('0001');
await coda.getByRole('button', { name: 'Stampa', exact: true }).click();
await print.locator(`.pf-page[data-page="${A}"]`).waitFor({ state: 'attached' });
assert.equal(await print.locator('.pf-mark').allTextContents().then(t => t.join('|')), 'COPIA|COPIA');
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await coda.getByRole('button', { name: 'Sì, tutti bene' }).click();
await coda.getByText('Dopo: Porta i fogli in reparto').waitFor();
await coda.getByLabel('Stampa di nuovo un foglio').fill('9999');
await coda.getByRole('button', { name: 'Stampa', exact: true }).click();
await coda.getByText(FOGLI.reprintNone).waitFor();
log('ristampa: COPIA su tutte e due le metà; codice che non c’è segnalato');

// Blocchetto PEDANA NUOVA da 20.
await coda.getByRole('button', { name: 'Stampa il blocchetto' }).click();
await print.locator('.pf-page').nth(19).waitFor({ state: 'attached' });
assert.equal(await print.locator('.pf-page').count(), 20);
assert.equal(await print.locator('.pf-blank-title').count(), 40);
const firstBlank = await print.locator('.pf-page').first().getAttribute('data-page');
await page.emulateMedia({ media: 'print' }); await page.evaluate(() => document.body.classList.add('printing-pick'));
assert.equal(await decodePng(await print.locator('.pf-page').first().locator('.pf-bars').first().screenshot()), firstBlank);
writeFileSync(`${out}/p3-pedana-nuova.png`, await print.locator('.pf-page').first().locator('.pf-half').first().screenshot());
await page.emulateMedia({ media: 'screen' });
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await coda.getByRole('button', { name: 'Sì, tutti bene' }).click();
await coda.getByText('Fogli PEDANA NUOVA rimasti in reparto: 21').waitFor();
assert.equal(await coda.getByRole('button', { name: 'Stampa il blocchetto' }).count(), 0, 'sopra 5: niente avviso');
now = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
assert.equal(now.pallets.filter(p => p.s === 'b').length, 21);
assert.ok(now.pallets.filter(p => p.s === 'b').every(p => p.f === 1 && p.fl === ''));
log('blocchetto: 20 fogli PEDANA NUOVA numerati, codice letto, avviso sparito a 21 rimasti');

// Cartello d'ingresso: le 5 righe v3.1, senza parole vietate.
await coda.getByRole('button', { name: 'Cartello d’ingresso' }).click();
await print.locator('.pf-entry').first().waitFor({ state: 'attached' });
const lines = await print.locator('.pf-entry').first().locator('li').allTextContents();
assert.deepEqual(lines, [...FOGLI.entrySign]);
const signText = await print.textContent();
assert.equal(parolaVietata(signText), undefined, 'cartello senza parole vietate');
await page.emulateMedia({ media: 'print' }); await page.evaluate(() => document.body.classList.add('printing-pick'));
writeFileSync(`${out}/p3-cartello-ingresso.png`, await print.locator('.pf-half').first().screenshot());
await page.emulateMedia({ media: 'screen' });
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
log('cartello d’ingresso: 5 righe uguali al testo v3.1, nessuna parola vietata');

// Cartelli dei posti.
await coda.getByLabel('Posti dei cartelli').fill('LA01 la02 XX9');
await coda.getByRole('button', { name: 'Cartelli dei posti' }).click();
await coda.getByText('Non sono posti: XX9').waitFor();
await coda.getByLabel('Posti dei cartelli').fill('LA01 l-a02');
await coda.getByRole('button', { name: 'Cartelli dei posti' }).click();
await print.locator('.pf-page[data-page="LA02"]').waitFor({ state: 'attached' });
await page.emulateMedia({ media: 'print' }); await page.evaluate(() => document.body.classList.add('printing-pick'));
assert.equal(await decodePng(await print.locator('.pf-page[data-page="LA02"] .pf-bars').first().screenshot()), 'LA02');
await page.emulateMedia({ media: 'screen' });
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
log('cartelli dei posti: LA01, LA02 (codice letto), «XX9» segnalato');

// A 390 px niente scorrimento orizzontale.
await page.setViewportSize({ width: 390, height: 844 });
await coda.scrollIntoViewIfNeeded();
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'niente scorrimento a 390 px');
await coda.screenshot({ path: `${out}/p3-coda-390.png` });
log('390 px: niente scorrimento orizzontale');

// Interruttore spento: niente riquadro.
now = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
now.palletCfg.on = false;
await page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [KEY, now]);
await page.reload(); await page.locator('.inventory-tabs').first().waitFor();
assert.equal(await page.locator('section.pedane-coda').count(), 0);
log('interruttore spento: Magazzino come oggi');

assert.deepEqual(errors, [], 'nessun errore nella pagina');
await browser.close();
console.log('pedane-foglio: tutto verde');
