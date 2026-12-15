/**
 * Carichi 3/9 (11/12/2026) on a LOCAL preview with an EMPTY test database: article with pallet 8 × 5, customer with
 * phone and GDO, new order with the customer's order reference (OdA) and «Copia le righe dell'ultimo ordine».
 * Typography check (black or white, weight 400) and field heights at 390, 820 and 1440 px. Only PROVA data.
 * Usage: npm run dev (other terminal), then: node tests/ui/carichi-anagrafiche.mjs http://localhost:5173 [outDir]
 * outDir must be outside the repository.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => {
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'anagrafiche-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue; // a fresh dev server can see the same request twice
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'test database must start empty');

// Dati PROVA: due articoli con giacenza, un cliente che ritira, un suo ordine di prima con due righe.
await post({ type: 'product.add', product: { code: 'PROVA-P1', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
await post({ type: 'product.add', product: { code: 'PROVA-P2', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const [p1, p2] = s.products;
await post({ type: 'lot.receive', lot: { productId: p1.id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 200 } });
await post({ type: 'lot.receive', lot: { productId: p2.id, code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 200 } });
await post({ type: 'customer.add', customer: { code: '9101', name: 'Market Bianchi PROVA', delivery: 'ritira' } });
s = await stateOf();
const customer = s.customers[0];
await post({ type: 'order.create', order: { customerId: customer.id, delivery: 'ritira', date: '2026-12-12', lines: [{ productId: p1.id, quantity: 54 }, { productId: p2.id, quantity: 12 }] } });

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

/** Text black on light and white on dark, weight 400; inputs and selects at least 38 px (44 with touch). */
async function typography(scope, where) {
  const report = await page.locator(scope).first().evaluate(root => {
    const bad = [];
    const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
    const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const seen = new Set();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement; if (!el || seen.has(el) || !walker.currentNode.textContent.trim()) continue; seen.add(el);
      const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none' || el.closest('svg') || !el.getClientRects().length) continue;
      const dark = isDark(bgOf(el)); const ok = dark ? st.color === 'rgb(255, 255, 255)' : st.color === 'rgb(0, 0, 0)';
      if (st.fontWeight !== '400' || !ok) bad.push(`${el.tagName.toLowerCase()}.${el.className} «${walker.currentNode.textContent.trim().slice(0, 30)}» ${st.color} w${st.fontWeight}`);
    }
    const low = [...root.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=file]), select')].filter(x => x.getClientRects().length && x.getBoundingClientRect().height < 37.5).map(x => `${x.name || x.type} ${x.getBoundingClientRect().height}`);
    const placeholders = [...root.querySelectorAll('input[placeholder]')].filter(x => x.getClientRects().length && getComputedStyle(x, '::placeholder').color !== 'rgb(0, 0, 0)').map(x => x.placeholder);
    return { bad, low, placeholders, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.deepEqual(report.low, [], `${where}: campi alti almeno 38 px`);
  assert.deepEqual(report.placeholders, [], `${where}: segnaposto neri`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}

// 1. Articolo: pedana 8 × 5, anche dopo l'entrata (articolo usato).
async function openProduct() {
  await page.goto(base + '/#inventory');
  await page.getByRole('tab', { name: /^Prodotti/ }).first().click();
  await page.getByRole('button', { name: 'Modifica prodotto PROVA-P1' }).click();
  await page.getByRole('heading', { name: 'Modifica prodotto' }).waitFor();
}
await openProduct();
const perLayer = page.getByLabel('Cartoni per strato'), layers = page.getByLabel('Strati per pedana');
assert.equal(await perLayer.getAttribute('placeholder'), '9');
await page.getByText('1 pedana = 9 × 6 = 54 cartoni (regola di base: da verificare in cella).').waitFor();
await perLayer.fill('8'); await layers.fill('5');
await page.getByText('1 pedana = 8 × 5 = 40 cartoni.').waitFor();
await page.getByText('Puoi aggiornare descrizione, categoria, scorta minima e pedana.').waitFor();
await page.locator('.catalog-modal').screenshot({ path: `${out}/articolo-pedana-1440.png` });
await page.getByRole('button', { name: 'Salva modifiche' }).click();
await page.getByRole('heading', { name: 'Modifica prodotto' }).waitFor({ state: 'detached' });
s = await stateOf();
assert.deepEqual([s.products[0].cartonsPerLayer, s.products[0].layersPerPallet], [8, 5]);
await page.getByRole('button', { name: 'Scheda PROVA-P1', exact: true }).click();
await page.getByText('8 × 5 = 40 cartoni').waitFor();
await page.keyboard.press('Escape');
log('articolo usato: pedana 8 × 5 salvata, scheda «Pedana: 8 × 5 = 40 cartoni»');

// 2. Cliente: telefono, GDO, vita residua, orario; chip GDO nell'elenco.
async function openCustomer() {
  await page.goto(base + '/#customers');
  await page.getByRole('button', { name: 'Modifica il cliente 9101' }).click();
  await page.getByRole('heading', { name: 'Modifica cliente' }).waitFor();
}
await openCustomer();
await page.getByRole('heading', { name: 'Contatti per il richiamo' }).waitFor();
await page.getByLabel('Telefono').fill('+39 000 0000101');
await page.getByLabel('Cliente della grande distribuzione (GDO)').check();
await page.getByLabel('Vita residua minima alla consegna (%)').fill('70');
await page.getByLabel('Orario di consegna').fill('06:00-08:00');
await page.locator('.customer-modal').screenshot({ path: `${out}/cliente-gdo-1440.png` });
await page.getByRole('button', { name: 'Salva modifiche' }).click();
await page.getByRole('heading', { name: 'Modifica cliente' }).waitFor({ state: 'detached' });
s = await stateOf();
assert.deepEqual([s.customers[0].phone, s.customers[0].gdo, s.customers[0].minResidualPercent, s.customers[0].deliveryWindow], ['+39 000 0000101', true, 70, '06:00-08:00']);
await page.locator('.customer-gdo', { hasText: 'GDO' }).waitFor();
// Solo il telefono cambia: si salva, il resto resta.
await openCustomer();
await page.getByLabel('Telefono').fill('+39 000 0000102');
await page.getByRole('button', { name: 'Salva modifiche' }).click();
await page.getByRole('heading', { name: 'Modifica cliente' }).waitFor({ state: 'detached' });
s = await stateOf();
assert.deepEqual([s.customers[0].phone, s.customers[0].gdo, s.customers[0].minResidualPercent], ['+39 000 0000102', true, 70]);
log('cliente: telefono, GDO, vita residua 70 % e orario salvati; modifica del solo telefono salvata; chip GDO');

// 3. Nuovo ordine: OdA e «Copia le righe dell'ultimo ordine».
async function openOrder() {
  await page.goto(base + '/#overview');
  await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
  const combo = page.getByRole('combobox', { name: 'Cliente' });
  await combo.fill('9101'); await page.getByRole('option', { name: /Market Bianchi PROVA/ }).click();
  await page.locator('.order-customer .segmented label', { hasText: 'Ritira il cliente' }).click();
}
await openOrder();
await page.getByLabel('Rif. ordine del cliente (facoltativo)').fill('4500012345');
await page.getByLabel('Data dell’ordine del cliente').fill('2026-12-05');
const copy = page.getByRole('button', { name: 'Copia le righe dell’ultimo ordine (12/12, 2 righe)' });
await copy.click();
const selects = page.locator('.order-row select');
assert.equal(await selects.count(), 2);
assert.deepEqual([await selects.nth(0).inputValue(), await selects.nth(1).inputValue()], [p1.id, p2.id]);
assert.deepEqual([await page.locator('.order-row input[type=number]').nth(0).inputValue(), await page.locator('.order-row input[type=number]').nth(1).inputValue()], ['54', '12']);
await page.locator('.modal').first().screenshot({ path: `${out}/nuovo-ordine-oda-1440.png` });
// Righe già scritte: si chiede prima di sostituirle (qui si rifiuta, le righe restano).
await page.locator('.order-row input[type=number]').nth(0).fill('7');
page.once('dialog', d => { assert.equal(d.message(), 'Sostituire le righe scritte con quelle dell’ultimo ordine?'); void d.dismiss(); });
await copy.click();
assert.equal(await page.locator('.order-row input[type=number]').nth(0).inputValue(), '7');
await page.getByRole('button', { name: 'Conferma e prenota' }).click();
await page.getByRole('combobox', { name: 'Cliente' }).waitFor({ state: 'detached' });
s = await stateOf();
const created = s.orders.at(-1);
assert.deepEqual(created.customerRef, { number: '4500012345', date: '2026-12-05' });
assert.equal(created.lines.reduce((t, l) => t + l.quantity, 0), 19);
log('nuovo ordine: rif. ordine del cliente 4500012345 del 05/12/2026 salvato; righe copiate dall’ultimo ordine (con conferma se già scritte)');

// 4. Tipografia e campi a 390, 820 e 1440 px nelle tre finestre; schermate a 390×844.
const sizes = { telefono: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, desktop: { width: 1440, height: 900 } };
for (const [name, viewport] of Object.entries(sizes)) {
  await page.setViewportSize(viewport);
  await openProduct(); await typography('.catalog-modal', `articolo ${name}`);
  if (name === 'telefono') { await page.getByLabel('Cartoni per strato').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/articolo-pedana-390.png` }); }
  await page.keyboard.press('Escape');
  await openCustomer(); await typography('.customer-modal', `cliente ${name}`);
  if (name === 'telefono') { await page.getByRole('heading', { name: 'Contatti per il richiamo' }).scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/cliente-gdo-390.png` }); }
  await page.keyboard.press('Escape');
  await page.goto(base + '/#customers'); await typography('.customers-panel', `elenco clienti ${name}`);
  await openOrder(); await typography('.modal', `nuovo ordine ${name}`);
  if (name === 'telefono') { await page.getByLabel('Rif. ordine del cliente (facoltativo)').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/nuovo-ordine-oda-390.png` }); }
  await page.keyboard.press('Escape');
}
log('tipografia (nero o bianco, peso 400), campi di almeno 38 px e niente scorrimento orizzontale a 390, 820 e 1440 px');
assert.deepEqual(errors.filter(e => !/Failed to load resource|ERR_CONNECTION_RESET|ERR_TIMED_OUT|net::/.test(e)), [], 'no runtime errors');
await browser.close();
console.log('CARICHI ANAGRAFICHE SUPERATO');
