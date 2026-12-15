/**
 * Prezzi a video (PR H, pezzo G3; criteri: importi solo all'amministrazione, caso 37), su un'anteprima LOCALE con
 * l'archivio di prova VUOTO. Solo dati PROVA.
 * 1. Amministrazione, 1440: la scheda dell'ordine dice «Importo indicativo 38,17 € senza Z03 (prezzo mancante)» con la
 *    scritta fissa «prezzo di listino del gestionale, sconti del cliente esclusi (li applica TeamSystem)»; in «Manca
 *    qualcosa» c'è «Manca il prezzo di Z03 … (prezzo mancante, non blocca)»; l'ordine del cliente scritto a mano non ha
 *    importo e ha l'avviso «non è in anagrafica»; l'ordine senza prezzo si segna pronto lo stesso.
 * 2. Conferma del carico (amministrazione): «Importo indicativo di questa uscita»; con «Ci sono differenze» e meno
 *    cartoni l'importo scende. Testo nero peso 400, niente scorrimento orizzontale.
 * 3. Laboratorio, simulato come nelle altre prove (risposta del server con role 'laboratorio'): (a) con i prezzi ancora
 *    nella risposta, (b) con la risposta senza prezzi come la manda il server (stripPrices). In tutti e due: niente
 *    importi, nessun «€» nella pagina Ordini e nella conferma, nessun «prezzo mancante».
 * 4. Gli stessi controlli a 390×844 (amministrazione e laboratorio), pulsanti della conferma di almeno 44 px.
 * Uso: gestionale di prova acceso con l'archivio vuoto (strumenti/locale.sh riparti), poi:
 *   node tests/ui/prezzi.mjs http://127.0.0.1:5222 [cartella foto]
 * La cartella delle foto deve stare fuori dal repository.
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { stripPrices } from '../../lib/price-privacy.ts';
import { orderSheetCode } from '../../lib/domain.ts';
const { chromium } = createRequire(import.meta.url)('playwright');

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const romeToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => {
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'prezzi-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue; // un server appena acceso può vedere due volte la stessa richiesta
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');

// Dati PROVA: X01 a 3,217 € e Y02 a 1,5 € sul listino 5 (il predefinito); Z03 senza prezzo.
for (const [code, name] of [['X01', 'Cornetto PROVA'], ['Y02', 'Treccia PROVA'], ['Z03', 'Girella PROVA']])
  await post({ type: 'product.add', product: { code, name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const pid = code => s.products.find(p => p.code === code).id;
await post({ type: 'catalog.prices', updatedAt: romeToday, rows: [{ productId: pid('X01'), lists: { '5': 3.217 }, vatRate: 10, tsUnit: 'CRT' }, { productId: pid('Y02'), lists: { '5': 1.5 }, vatRate: 10, tsUnit: 'CRT' }] });
for (const [code, lot] of [['X01', '261201'], ['Y02', '261202'], ['Z03', '261203']])
  await post({ type: 'lot.receive', lot: { productId: pid(code), code: lot, expiry: '2027-12-01', area: 'Cella PROVA', quantity: 50 } });
await post({ type: 'customer.add', customer: { code: '9501', name: 'Bar Prezzi PROVA', delivery: 'ritira', priceList: 5 } });
s = await stateOf();
await post({ type: 'order.create', order: { customerId: s.customers[0].id, delivery: 'ritira', lines: [{ productId: pid('X01'), quantity: 10 }, { productId: pid('Y02'), quantity: 4 }, { productId: pid('Z03'), quantity: 2 }] } });
await post({ type: 'order.create', order: { customer: 'Cliente a mano PROVA', delivery: 'ritira', lines: [{ productId: pid('X01'), quantity: 3 }] } });
s = await stateOf();
const [A, B] = s.orders.map(o => o.id);
assert.equal(Object.keys(s.orders[0].prices ?? {}).length, 2, 'A ha i prezzi congelati di X01 e Y02 (la prova parte da qui)');

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'it-IT' });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('dialog', d => d.accept());
const short = id => 'Ordine ' + id.slice(0, 8).toUpperCase();
const card = id => page.locator('article.oc', { hasText: short(id) }).first();
const dialog = () => page.getByRole('dialog').last();
const NOTE = 'prezzo di listino del gestionale, sconti del cliente esclusi (li applica TeamSystem)';

/** Testo nero su chiaro e bianco su scuro, peso 400; niente esce a destra (come tests/ui/riporti.mjs). */
async function typography(scope, where) {
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
  const report = await page.locator(scope).first().evaluate(root => {
    const bad = [];
    const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
    const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const seen = new Set();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement; if (!el || seen.has(el) || !walker.currentNode.textContent.trim()) continue; seen.add(el);
      const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none' || el.closest('svg, option, .sr-only') || !el.getClientRects().length) continue;
      const dark = isDark(bgOf(el)); const ok = dark ? st.color === 'rgb(255, 255, 255)' : st.color === 'rgb(0, 0, 0)';
      if (st.fontWeight !== '400' || !ok) bad.push(`${el.tagName.toLowerCase()}.${el.className} «${walker.currentNode.textContent.trim().slice(0, 30)}» ${st.color} w${st.fontWeight}`);
    }
    const wide = [...root.querySelectorAll('*')].filter(x => x.getClientRects().length && !x.closest('.table-scroll') && x.getBoundingClientRect().right > window.innerWidth + 1).map(x => `${x.tagName.toLowerCase()}.${x.className}`).slice(0, 5);
    return { bad, wide, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.deepEqual(report.wide, [], `${where}: niente esce a destra`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}
/** Pulsanti dentro scope: almeno 44 px di altezza (a telefono). */
async function tall(scope, where) {
  const low = await page.locator(scope).first().evaluate(root => [...root.querySelectorAll('button')].filter(x => x.getClientRects().length && x.getBoundingClientRect().height < 43.5).map(x => `«${x.textContent.trim().slice(0, 30)}» ${Math.round(x.getBoundingClientRect().height)}`));
  assert.deepEqual(low, [], `${where}: pulsanti di almeno 44 px`);
}
async function openOrders() {
  // Stesso indirizzo con «#»: goto non ricarica; reload rilegge lo stato (e la risposta simulata del laboratorio).
  await page.goto(base + '/#orders'); await page.reload(); await page.waitForLoadState('networkidle');
  await card(A).waitFor();
}
async function openConfirm() {
  // La bozza della conferma resta nel browser (collaudo A+B): ogni giro riparte dalla finestra vuota.
  await page.evaluate(() => localStorage.clear());
  await card(A).getByRole('button', { name: 'Conferma il carico' }).click();
  await dialog().getByRole('heading', { name: /^Conferma del carico – Uscita \d$/ }).waitFor();
  // Correzione giro 1: il codice del foglio serve sempre; l'ufficio lo copia dal foglio stampato.
  await dialog().locator('input[name="sheetCode"]').fill(orderSheetCode((await stateOf()).orders.find(o => o.id === A)));
}
const closeDialog = async () => { await dialog().getByRole('button', { name: 'Chiudi finestra' }).click(); await page.locator('.modal').waitFor({ state: 'detached' }); };

/** Amministrazione: importi con la scritta fissa, avviso «prezzo mancante», conferma con l'importo dell'uscita. */
async function admin(where) {
  await openOrders();
  const amount = card(A).locator('.oc-amount');
  assert.equal(await amount.innerText(), `Importo indicativo 38,17 € senza Z03 (prezzo mancante) · ${NOTE}`, `${where}: importo di A`);
  assert.equal(await card(B).locator('.oc-amount').count(), 0, `${where}: cliente scritto a mano, niente importo`);
  await card(A).locator('.oc-missing summary').click();
  await card(A).getByText('Manca il prezzo di Z03 per Bar Prezzi PROVA (prezzo mancante, non blocca)').waitFor();
  await card(B).locator('.oc-missing summary').click();
  await card(B).getByText('Manca il prezzo: Cliente a mano PROVA non è in anagrafica, l’ordine è senza listino (prezzo mancante, non blocca)').waitFor();
  await typography('main', `Ordini ${where}`);
  await card(A).screenshot({ path: `${out}/prezzi-${where}-scheda-amministrazione.png` });
  await openConfirm();
  const exit = dialog().locator('.confirm-amount');
  assert.match(await exit.innerText(), /^Importo indicativo di questa uscita: 38,17 € senza Z03 \(prezzo mancante\)\n+Prezzo di listino del gestionale, sconti del cliente esclusi \(li applica TeamSystem\)\. Non va sul foglio di carico\.$/);
  await typography('.modal', `conferma ${where}`);
  if (where === '390') await tall('.modal .prepare-choice', 'conferma 390');
  await page.locator('.modal').last().screenshot({ path: `${out}/prezzi-${where}-conferma-amministrazione.png` });
  // Con meno cartoni l'importo scende: R1 (X01) 10 → 6, motivo «mancano».
  await dialog().getByRole('button', { name: /Ci sono differenze/ }).click();
  const r1 = dialog().locator('fieldset.confirm-row', { hasText: 'X01' }).first();
  await r1.locator('input[name^="pq-"]').fill('6');
  await r1.locator('select[name^="pr-"]').selectOption('mancano');
  await dialog().locator('.confirm-amount').getByText('Importo indicativo di questa uscita: 25,30 € senza Z03 (prezzo mancante)').waitFor();
  await typography('.modal', `differenze ${where}`);
  await page.locator('.modal').last().screenshot({ path: `${out}/prezzi-${where}-differenze-amministrazione.png` });
  await closeDialog();
  log(`${where}: amministrazione vede importi con la scritta fissa e «prezzo mancante»; la conferma segue i cartoni`);
}

/** Laboratorio simulato: nessun importo, nessun «€», nessun «prezzo mancante», nella pagina e nella conferma. */
async function lab(where, strip) {
  await page.route('**/api/workspace', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch(); const body = await res.json();
    await route.fulfill({ response: res, json: { ...(strip ? stripPrices(body) : body), role: 'laboratorio' } });
  });
  try {
    await openOrders();
    const what = `${where}, laboratorio ${strip ? 'senza prezzi dal server' : 'con i prezzi nella risposta'}`;
    assert.equal(await page.locator('.oc-amount').count(), 0, `${what}: niente importi`);
    const text = await page.locator('main').innerText();
    assert.ok(!text.includes('€'), `${what}: nessun «€» nella pagina Ordini`);
    assert.ok(!/prezzo mancante|Importo/i.test(text), `${what}: niente «prezzo mancante» né importi`);
    const missing = card(A).locator('.oc-missing');
    if (await missing.count()) { await missing.locator('summary').click(); assert.ok(!/prezzo/i.test(await missing.innerText()), `${what}: nessuna mancanza di prezzo`); }
    await typography('main', what);
    await card(A).screenshot({ path: `${out}/prezzi-${where}-scheda-laboratorio${strip ? '-server' : ''}.png` });
    await openConfirm();
    assert.equal(await dialog().locator('.confirm-amount').count(), 0, `${what}: conferma senza importo`);
    assert.ok(!(await page.locator('.modal').last().innerText()).includes('€'), `${what}: nessun «€» nella conferma`);
    await dialog().getByRole('button', { name: /Ci sono differenze/ }).click();
    assert.equal(await dialog().locator('.confirm-amount').count(), 0, `${what}: differenze senza importo`);
    assert.ok(!(await page.locator('.modal').last().innerText()).includes('€'), `${what}: nessun «€» con le differenze`);
    await page.locator('.modal').last().screenshot({ path: `${out}/prezzi-${where}-conferma-laboratorio${strip ? '-server' : ''}.png` });
    await closeDialog();
    log(`${what}: niente importi, niente «€», niente «prezzo mancante»`);
  } finally { await page.unroute('**/api/workspace'); }
}

await admin('1440');
await lab('1440', false);
await lab('1440', true);
await page.setViewportSize({ width: 390, height: 844 });
await admin('390');
await lab('390', false);
await lab('390', true);

// Caso 37, non blocca: l'ordine con il prezzo mancante si segna pronto con «Tutto come da foglio».
await page.setViewportSize({ width: 1440, height: 900 });
await openOrders(); await openConfirm();
await dialog().getByRole('button', { name: /Tutto come da foglio/ }).click();
await page.locator('.modal').waitFor({ state: 'detached' });
for (let i = 0; i < 60 && (await stateOf()).orders.find(o => o.id === A).status !== 'prepared'; i++) await new Promise(r => setTimeout(r, 250));
assert.equal((await stateOf()).orders.find(o => o.id === A).status, 'prepared', 'caso 37: pronto salvato con il prezzo mancante');
log('caso 37: con il prezzo mancante l’ordine si segna pronto');

assert.deepEqual(errors, [], 'nessun errore nella console');
await browser.close();
log('prezzi: tutto bene');
