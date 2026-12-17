/**
 * Ricerca nello storico (flusso completo, F10) nel browser, SOLO su un gestionale di prova locale con l'archivio vuoto e
 * dati inventati («PROVA»). Uso: gestionale di prova acceso (strumenti/locale.sh), poi
 *   node tests/ui/ricerca.mjs http://127.0.0.1:5214 [cartella delle schermate]
 * Controlla le tre ricerche chieste da Teo: solo lotto, articolo + lotto, solo articolo con periodo e cliente. Nella riga:
 * documento con la data, mezzo, pedana (dopo fixShippedLot 261204 → 261205 × 10: P1 (30), mai 40), «da correggere in
 * TeamSystem» (caso 1b), ordine diviso con un camion (261206 → DDT 821 con M1), «parte più tardi»; giorno di produzione;
 * stampa con la pedana e senza blocchi che traboccano; una sola GET per ricerca, nessuna POST, versione invariata; a
 * 390 × 844 nessuno scorrimento orizzontale della pagina. Richiede Playwright con Chromium. Non fa parte di npm test.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-ricerca-output';
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(base)) throw new Error('Solo un gestionale di prova locale (127.0.0.1 o localhost).');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await fetch(base + '/api/workspace')).json();
let version = (await api()).version;
assert.equal(version, 0, 'serve un archivio di prova vuoto');
let seq = 0;
async function post(action) {
  action = await withSheet(base, action);
  const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { origin: new URL(base).origin, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: version, requestId: `ui-ricerca-${Date.now()}-${++seq}` }) });
  const body = await res.json(); assert.equal(res.status, 200, `${action.type}: ${body.error}`); version = body.version; return body.state;
}
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dmy = d => d.split('-').reverse().join('/');
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

// Dati PROVA: due articoli, due clienti, un solo mezzo attivo.
let s = await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
s = await post({ type: 'product.add', product: { code: '00124', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
const [p1, p2] = s.products;
s = await post({ type: 'customer.add', customer: { code: 'C0123', name: 'Market PROVA', delivery: 'noi', addresses: [{ address: 'Via PROVA 1, 37100 Verona' }], phone: '045 1234567' } });
s = await post({ type: 'customer.add', customer: { code: 'C0200', name: 'Bar PROVA', delivery: 'noi', addresses: [{ address: 'Piazza PROVA 2, Verona' }], phone: '045 7654321' } });
const [market, bar] = s.customers;
s = await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } });
const m1 = s.vehicles[0].id;
for (const [productId, code, quantity] of [[p1.id, '261204', 200], [p1.id, '261205', 100], [p2.id, '261206', 120]])
  s = await post({ type: 'lot.receive', lot: { productId, code, expiry: '2027-12-04', area: 'Cella PROVA', quantity } });
const lot = code => s.lots.find(l => l.code === code).id;
const pal = (k, ...rows) => ({ k, r: rows.map(([code, q]) => [lot(code), q]) });
/** Conferma del carico con le pedane, passaggio a TeamSystem e numero: lo scarico parte da solo (F6). */
async function confirmAndIssue(orderId, number, extra) {
  s = await post({ type: 'order.prepare', orderId, ...extra });
  s = await post({ type: 'ts.send', groups: [{ orderIds: [orderId], kind: 'DDT' }] });
  s = await post({ type: 'ts.issue', entries: [{ ref: s.orders.find(o => o.id === orderId).ts.ref, number, date: today }], source: 'mano' });
}
// A (Market): 261204 × 40 e 261206 × 20, P1 mista 40 + 14, P2 resto 6; DDT 812; poi lotto partito diverso 261204 → 261205 × 10.
s = await post({ type: 'order.create', order: { customerId: market.id, delivery: 'noi', deliveryAddressId: market.addresses[0].id, lines: [{ lotId: lot('261204'), quantity: 40 }, { lotId: lot('261206'), quantity: 20 }] } });
const a = s.orders.at(-1).id;
await confirmAndIssue(a, '812', { load: { pallets: [pal('mista', ['261204', 40], ['261206', 14]), pal('strati', ['261206', 6])], vehicleId: m1 } });
assert.equal(s.orders.find(o => o.id === a).status, 'dispatched', 'A partito al numero');
s = await post({ type: 'order.fixShippedLot', orderId: a, n: 1, fromLotId: lot('261204'), toLotId: lot('261205'), quantity: 10, reason: 'Lotto letto male sul foglio (prova)', responsible: 'Ufficio PROVA' });
// C (Bar): ordine diviso, un camion. Uscita 1 solo 261204 × 60 (261206 «Non sta sul mezzo»), DDT 820; uscita 2 261206 × 60, DDT 821.
s = await post({ type: 'order.create', order: { customerId: bar.id, delivery: 'noi', deliveryAddressId: bar.addresses[0].id, lines: [{ lotId: lot('261204'), quantity: 60 }, { lotId: lot('261206'), quantity: 60 }] } });
const c = s.orders.at(-1).id;
await confirmAndIssue(c, '820', { lines: [{ lotId: lot('261204'), quantity: 60 }, { lotId: lot('261206'), quantity: 0, reason: 'mezzo' }], load: { pallets: [pal('intera', ['261204', 54]), pal('strati', ['261204', 6])], vehicleId: m1 } });
await confirmAndIssue(c, '821', { load: { pallets: [pal('intera', ['261206', 54]), pal('strati', ['261206', 6])], vehicleId: m1 } });
assert.equal(s.orders.find(o => o.id === c).status, 'dispatched', 'C partito con due uscite');
// D (Market): 261205 × 10, DDT 822, poi «Parte più tardi» (cella, fra 2 giorni).
s = await post({ type: 'order.create', order: { customerId: market.id, delivery: 'noi', deliveryAddressId: market.addresses[0].id, lines: [{ lotId: lot('261205'), quantity: 10 }] } });
const d = s.orders.at(-1).id;
await confirmAndIssue(d, '822', { load: { pallets: [pal('strati', ['261205', 10])], vehicleId: m1 } });
const lateDay = addDays(today, 2);
s = await post({ type: 'order.notLeft', orderId: d, n: 1, mode: 'later', day: lateDay, where: 'cella', reason: 'Camion pieno (prova)' });
const seeded = version;
log(`dati PROVA inseriti (versione ${seeded})`);

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'it-IT', timezoneId: 'Europe/Rome' });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const requests = []; page.on('request', r => requests.push({ method: r.method(), url: r.url() }));
const dialog = () => page.getByRole('dialog', { name: 'Cerca il lotto' });
const lotBox = () => dialog().getByRole('textbox', { name: 'Lotto', exact: true });
const productBox = () => dialog().getByRole('combobox', { name: 'Articolo' });
/** Articolo scritto e scelto con Invio (dal 15/12/2026 il campo si scrive: components/item-combo.tsx). '' = nessun articolo. */
async function pickProduct(code) { await productBox().fill(code); if (code) await productBox().press('Enter'); else await productBox().press('Escape'); }
const result = () => dialog().locator('.recall-result');
async function search() {
  const before = requests.length;
  await dialog().getByRole('button', { name: 'Cerca' }).click();
  await result().first().waitFor();
  await page.waitForLoadState('networkidle');
  return requests.slice(before).filter(r => r.url.includes('/api/workspace/recall'));
}
const rowOf = text => result().locator('tbody tr').filter({ hasText: text });

await page.goto(base + '/#overview'); await page.getByText('Archivio connesso').first().waitFor();
// P8: un solo ingresso, il tasto fisso «Cerca il lotto» in alto a destra.
// Finestra già aperta (stessa pagina): si chiude prima, come farebbe Teo con «Indietro».
if (await page.getByRole('dialog', { name: 'Cerca il lotto' }).isVisible()) await page.keyboard.press('Escape');
await page.locator('header.topbar').getByRole('button', { name: 'Cerca il lotto' }).click();
await dialog().waitFor();
await dialog().getByText('Scrivi un lotto, scegli un articolo, oppure tutte e due.').waitFor();

// 1. Solo lotto.
await lotBox().fill('L 261204');
await dialog().getByText('Cerchi il lotto 261204 in tutti gli articoli che lo hanno.').waitFor();
let gets = await search();
assert.equal(gets.length, 1); assert.match(gets[0].url, /lot=261204$/);
await result().getByText('RICHIAMO DEL LOTTO L 261204').waitFor();
await result().getByText(/Prodotto il 04\/12\/2026 \(dal codice del lotto\)/).waitFor();
let row = rowOf(`DDT 812 del ${dmy(today)}`);
for (const t of ['Market PROVA (C0123)', 'Furgone PROVA 1 · PROVA01', 'pedana P1 (30)', 'da correggere in TeamSystem', 'lotto corretto dopo la partenza']) await row.getByText(t, { exact: false }).first().waitFor();
assert.ok(!(await row.innerText()).includes('P1 (40)'), 'mai la pedana di prima della correzione');
row = rowOf(`DDT 820 del ${dmy(today)}`);
for (const t of ['Bar PROVA (C0200)', 'pedana P1 (54), P2 (6)']) await row.getByText(t, { exact: false }).first().waitFor();
await page.screenshot({ path: `${out}/ricerca-lotto-1440.png` });
await result().locator('.recall-item').first().screenshot({ path: `${out}/ricerca-lotto-riga-1440.png` });
log('solo lotto: DDT 812 con pedana P1 (30) e «da correggere in TeamSystem», DDT 820 con P1 (54), P2 (6), prodotto il 04/12/2026');

// Stampa del richiamo: pedana e note nella riga, giorno di produzione, nessun blocco che trabocca.
await page.evaluate(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
await dialog().getByRole('button', { name: 'Stampa il richiamo' }).click();
await page.waitForFunction(() => window.__prints === 1);
const printed = await page.locator('.pick-print[data-kind=recall]').innerText();
for (const t of ['Prodotto il 04/12/2026', 'Furgone PROVA 1 · PROVA01 · P1 (30)', 'da correggere in TeamSystem']) assert.ok(printed.includes(t), `stampa: manca «${t}»`);
await page.setViewportSize({ width: 794, height: 1123 }); await page.emulateMedia({ media: 'print' });
const overflow = await page.evaluate(() => {
  const bad = [];
  document.querySelectorAll('.pick-print[data-kind=recall] .pick-page').forEach((p, i) => {
    if (p.scrollHeight > p.clientHeight + 1) bad.push(`pagina ${i + 1}`);
    p.querySelectorAll('.recall-p-row, .recall-p-intro, .recall-p-section').forEach(b => { if (b.scrollHeight > b.clientHeight + 1) bad.push(`pagina ${i + 1}: ${b.className}`); });
  });
  return bad;
});
assert.deepEqual(overflow, [], 'stampa senza blocchi che traboccano');
await page.pdf({ path: `${out}/ricerca-stampa.pdf`, preferCSSPageSize: true, printBackground: true });
await page.emulateMedia({ media: 'screen' }); await page.setViewportSize({ width: 1440, height: 900 });
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await page.locator('.pick-print[data-kind=recall]').waitFor({ state: 'detached' });
log('stampa: pedana, «da correggere in TeamSystem», giorno di produzione; nessun blocco che trabocca');

// 2. Articolo + lotto: ordine diviso, un camion.
await lotBox().fill('261206');
await pickProduct('00124');
await dialog().getByText('Cerchi il lotto 261206 dell’articolo 00124 · Treccia PROVA', { exact: false }).waitFor();
gets = await search();
assert.equal(gets.length, 1); assert.match(gets[0].url, new RegExp(`lot=261206&productId=${p2.id}$`));
row = rowOf(`DDT 821 del ${dmy(today)}`);
for (const t of ['Bar PROVA (C0200)', 'uscita 2', 'Furgone PROVA 1 · PROVA01', 'pedana P1 (54), P2 (6)']) await row.getByText(t, { exact: false }).first().waitFor();
await rowOf(`DDT 812 del ${dmy(today)}`).getByText('pedana P1 (14), P2 (6)').waitFor();
log('articolo + lotto: 261206 → DDT 821, uscita 2, Furgone PROVA 1, pedane P1 (54), P2 (6)');

// 3. Solo articolo (codice), con periodo; poi con il cliente.
await lotBox().fill('');
await pickProduct('00123');
await dialog().getByRole('group', { name: 'Periodo e cliente' }).waitFor();
assert.equal(await dialog().getByText('Richiamo vero', { exact: true }).count(), 0, 'senza lotto il «Tipo» del richiamo non serve');
await dialog().getByText('Cerchi le uscite di 00123 · Cornetto PROVA nel periodo', { exact: false }).waitFor();
gets = await search();
assert.equal(gets.length, 1); assert.match(gets[0].url, new RegExp(`productId=${p1.id}&from=\\d{4}-\\d{2}-\\d{2}&to=${today}$`));
await result().getByText('STORICO DELL’ARTICOLO 00123 · Cornetto PROVA').waitFor();
await result().getByText('Venduti 110 CRT a 2 clienti in 3 uscite', { exact: false }).waitFor();
for (const [doc, texts] of [['DDT 812', ['261204', 'pedana P1 (30)', 'da correggere in TeamSystem', 'prodotto il 04/12/2026']], ['DDT 820', ['pedana P1 (54), P2 (6)']], ['DDT 822', [`parte più tardi, il ${dmy(lateDay)}, ferma in cella`, 'pedana P1 (10)']]]) {
  const r = result().locator('tbody tr').filter({ hasText: doc });
  assert.ok(await r.count() >= 1, `manca ${doc}`);
  for (const t of texts) assert.ok((await r.allInnerTexts()).join(' ').includes(t), `${doc}: manca «${t}»`);
}
const [csv] = await Promise.all([page.waitForEvent('download'), dialog().getByRole('button', { name: 'Scarica CSV' }).click()]);
assert.match(csv.suggestedFilename(), /^prima-colazione-storico-00123-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/);
await page.screenshot({ path: `${out}/ricerca-articolo-1440.png`, fullPage: true });
log('solo articolo: storico di 00123 con pedana, «parte più tardi», «da correggere», totali e CSV');
await dialog().getByRole('textbox', { name: 'Cliente (facoltativo)' }).fill('bar');
gets = await search();
assert.match(gets[0].url, /&customer=bar$/);
assert.deepEqual([...new Set((await result().locator('table').first().locator('tbody tr').allInnerTexts()).map(t => t.split('\t')[0]))], ['Bar PROVA (C0200)']);
log('filtro del cliente: solo Bar PROVA');

// Errori: niente da cercare; periodo rovesciato.
await pickProduct('');
await dialog().getByRole('button', { name: 'Cerca' }).click();
await dialog().getByRole('alert').getByText('Scrivi il lotto oppure scegli l’articolo, per esempio 261204 o 00123.').waitFor();
log('senza lotto né articolo: messaggio che dice cosa fare');

// 390 × 844: nessuno scorrimento orizzontale della pagina, nelle tre ricerche.
await page.setViewportSize({ width: 390, height: 844 });
await pickProduct('00123');
await search();
const wide = await page.evaluate(() => document.documentElement.scrollWidth);
assert.ok(wide <= 390, `pagina larga ${wide} px a 390`);
await page.screenshot({ path: `${out}/ricerca-articolo-390.png` });
await dialog().locator('.recall-search').screenshot({ path: `${out}/ricerca-modulo-articolo-390.png` });
await lotBox().fill('261204');
await search();
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390);
await page.screenshot({ path: `${out}/ricerca-lotto-390.png` });
log('390 × 844: nessuno scorrimento orizzontale');

assert.equal(requests.filter(r => r.method === 'POST' && r.url.includes('/api/workspace')).length, 0, 'la ricerca non manda POST');
assert.equal((await api()).version, seeded, 'versione del server invariata');
assert.deepEqual(errors, [], 'errori nella console');
log('nessuna POST, versione invariata, nessun errore nella console');
await browser.close();
