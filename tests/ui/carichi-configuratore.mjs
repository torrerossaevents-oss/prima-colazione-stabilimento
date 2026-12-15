/**
 * Carichi 3b (11/12/2026), configuratore delle pedane, on a LOCAL preview with an EMPTY test database. Only PROVA data.
 * New order with 2 articles: automatic proposal at once; «Aggiungi pedana mista», code + Enter, cartons: live error and
 * the save button off; fix; one single POST. Order card «Pedane: … · scelte a mano»; «Pedane» from the card and «Rifai la
 * proposta»; «Pedane da rifare» right after a reduced «pronto» (before the dispatch) and after it. Typography (black 400) and no horizontal scroll at 390, 820, 1440.
 * Usage: npm run dev (other terminal), then: node tests/ui/carichi-configuratore.mjs http://localhost:5173 [outDir]
 * outDir must be outside the repository.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { partiConDocumento } from './partenza-prova.mjs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { action = await withSheet(base, action);
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'configuratore-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue; // a fresh dev server can see the same request twice
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'test database must start empty');

// Dati PROVA: due articoli con giacenza (base 9 × 6) e un cliente che ritira.
await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
await post({ type: 'product.add', product: { code: '00124', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const [p1, p2] = s.products;
await post({ type: 'lot.receive', lot: { productId: p1.id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 200 } });
await post({ type: 'lot.receive', lot: { productId: p2.id, code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 200 } });
await post({ type: 'customer.add', customer: { code: '9101', name: 'Market Bianchi PROVA', delivery: 'ritira' } });

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const posts = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/workspace')) posts.push(r.postDataJSON()?.action?.type); });

/** Text black on light and white on dark, weight 400; inputs at least 38 px; no horizontal scroll. */
async function typography(scope, where) {
  // La finestra entra da destra (200 ms): si misura a movimento finito.
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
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
    const wide = [...root.querySelectorAll('*')].filter(x => x.getClientRects().length && !x.closest('.table-scroll') && x.getBoundingClientRect().right > window.innerWidth + 1).map(x => `${x.tagName.toLowerCase()}.${x.className}`).slice(0, 5);
    return { bad, low, wide, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.deepEqual(report.low, [], `${where}: campi alti almeno 38 px`);
  assert.deepEqual(report.wide, [], `${where}: niente esce a destra`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}

async function openOrder(rows = [[p1.id, 60], [p2.id, 30]]) {
  await page.goto(base + '/#overview');
  await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
  const combo = page.getByRole('combobox', { name: 'Cliente' });
  await combo.fill('9101'); await page.getByRole('option', { name: /Market Bianchi PROVA/ }).click();
  await page.locator('.order-customer .segmented label', { hasText: 'Ritira il cliente' }).click();
  for (let i = 0; i < rows.length; i++) {
    if (i) await page.getByRole('button', { name: 'Aggiungi riga' }).click();
    await page.locator('.order-row select').nth(i).selectOption(rows[i][0]);
    await page.locator('.order-row input[type=number]').nth(i).fill(String(rows[i][1]));
  }
}
const section = () => page.locator('.modal .pal-section');
const save = () => page.getByRole('button', { name: 'Conferma e prenota' });

// 1. Nuovo ordine con 2 articoli: la proposta automatica si vede subito.
await openOrder();
await section().locator('.pal-summary', { hasText: '2 pedane: 1 intera + 1 mista da 36' }).waitFor();
assert.equal(await section().locator('.pal-card').count(), 2);
assert.equal(await section().locator('.pal-card legend').nth(1).textContent(), 'Pedana 2 · mista · 36 CRT');
assert.match(await section().locator('svg[role=img]').nth(1).getAttribute('aria-label'), /^Pedana 2 di 2 · mista · 36 CRT: 3 strati 00124 \+ 3 sciolti 00124 \+ 6 sciolti 00123$/);
assert.equal(await section().getByRole('radio', { name: 'Automatiche' }).isChecked(), true);
await section().scrollIntoViewIfNeeded();
await page.locator('.modal').first().screenshot({ path: `${out}/nuovo-ordine-proposta-1440.png` });
log('nuovo ordine: proposta automatica subito, «2 pedane: 1 intera + 1 mista da 36», disegno di lato con aria-label');

// 2. «Aggiungi pedana mista», codice + Invio, cartoni: errore dal vivo e salvataggio spento; correzione; un solo POST.
await section().getByRole('button', { name: 'Aggiungi pedana mista' }).click();
assert.equal(await section().getByRole('radio', { name: 'Scelte a mano' }).isChecked(), true, 'toccare una pedana passa a «Scelte a mano»');
await section().locator('[role=alert]', { hasText: 'Pedana 3 è vuota: toglila o mettici dei cartoni.' }).waitFor();
assert.equal(await section().locator('[role=alert]').count(), 1, 'role=alert una volta sola');
const add3 = section().locator('.pal-card').nth(2).getByLabel('Scrivi il codice o il nome');
await add3.fill('105X'); await add3.press('Enter');
await section().getByText('Nessun articolo dell\'ordine con il codice «105X».').waitFor();
await add3.fill('00124'); await add3.press('Enter');
await section().getByLabel('Cartoni di 00124 sulla pedana 3').fill('12');
await section().locator('[role=alert]', { hasText: "Pedane: 12 CRT di 00124 in più dell'ordine. Togli 12 CRT." }).waitFor();
await page.locator('.pal-block', { hasText: "Sistema le pedane: Pedane: 12 CRT di 00124 in più dell'ordine. Togli 12 CRT." }).waitFor();
assert.equal(await save().isDisabled(), true, 'salvataggio spento con le pedane da sistemare');
await page.locator('.modal').first().screenshot({ path: `${out}/nuovo-ordine-errore-1440.png` });
await section().getByLabel('Cartoni di 00124 sulla pedana 2').fill('18');
await section().locator('[role=alert]').waitFor({ state: 'detached' });
await section().locator('.pal-summary', { hasText: '3 pedane: 1 intera + 1 mista da 24 + 1 da 12' }).waitFor();
assert.equal(await save().isDisabled(), false);
await page.locator('.modal').first().screenshot({ path: `${out}/nuovo-ordine-scelte-1440.png` });
posts.length = 0;
await save().click();
await page.getByRole('combobox', { name: 'Cliente' }).waitFor({ state: 'detached' });
assert.deepEqual(posts, ['order.create'], 'un solo salvataggio');
s = await stateOf();
let order = s.orders.at(-1);
assert.deepEqual(order.pallets, [{ items: [{ productId: p1.id, cartons: 54 }] }, { items: [{ productId: p2.id, cartons: 18 }, { productId: p1.id, cartons: 6 }] }, { items: [{ productId: p2.id, cartons: 12 }] }]);
assert.ok(order.createdAt, 'createdAt salvato');
log('pedana mista con il codice e Invio; errore dal vivo «12 CRT in più», salvataggio spento; corretto; un solo POST order.create');

// 3. La scheda dell'ordine dice «Pedane: … · scelte a mano»; «Pedane» e «Rifai la proposta».
await page.goto(base + '/#orders');
const card = page.locator('article.oc', { hasText: 'Market Bianchi PROVA' }).first();
await card.locator('.oc-pallets', { hasText: 'Pedane: 3 (1 intera + 1 mista da 24 + 1 da 12) · scelte a mano' }).waitFor();
await card.screenshot({ path: `${out}/scheda-ordine-scelte-1440.png` });
await card.getByRole('button', { name: 'Pedane' }).click();
const dialog = page.getByRole('dialog', { name: 'Pedane – Market Bianchi PROVA' });
await dialog.waitFor();
assert.equal(await dialog.getByRole('button', { name: 'Salva le pedane' }).isDisabled(), true, 'niente da salvare finché non cambia');
await dialog.screenshot({ path: `${out}/finestra-pedane-1440.png` });
page.once('dialog', d => { assert.equal(d.message(), 'Rifare la proposta? Le pedane scelte a mano si perdono.'); void d.accept(); });
await dialog.getByRole('button', { name: 'Rifai la proposta' }).click();
await dialog.locator('.pal-summary', { hasText: '2 pedane: 1 intera + 1 mista da 36' }).waitFor();
posts.length = 0;
await dialog.getByRole('button', { name: 'Salva le pedane' }).click();
await dialog.waitFor({ state: 'detached' });
assert.deepEqual(posts, ['order.pallets']);
s = await stateOf(); order = s.orders.at(-1);
assert.equal(order.pallets, undefined, 'di nuovo automatiche');
await card.locator('.oc-pallets', { hasText: 'Pedane: 2 (1 intera + 1 mista da 36) · proposta automatica' }).waitFor();
// Esc chiude senza salvare.
await card.getByRole('button', { name: 'Pedane' }).click(); await dialog.waitFor();
await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
log('scheda: «Pedane: … · scelte a mano»; finestra «Pedane – cliente», «Rifai la proposta» con conferma, un solo POST order.pallets; Esc chiude');

// 4. Pedane scelte e poi pronto ridotto: «Pedane da rifare».
await post({ type: 'order.pallets', orderId: order.id, pallets: [{ items: [{ productId: p1.id, cartons: 54 }] }, { items: [{ productId: p1.id, cartons: 6 }, { productId: p2.id, cartons: 30 }] }] });
s = await stateOf(); order = s.orders.at(-1);
await page.goto(base + '/#orders');
await page.locator('article.oc', { hasText: 'Market Bianchi PROVA' }).first().locator('.oc-pallets', { hasText: '· scelte a mano' }).waitFor();
assert.equal(await page.locator('article.oc', { hasText: 'Market Bianchi PROVA' }).first().locator('.chip', { hasText: 'Pedane da rifare' }).count(), 0, 'pedane scelte e valide: niente chip');
await post({ type: 'order.prepare', orderId: order.id, lines: order.lines.map(l => ({ lotId: l.lotId, quantity: l.lotId === order.lines[1].lotId ? 20 : l.quantity, ...(l.lotId === order.lines[1].lotId ? { reason: 'mancano' } : {}) })) });
// Subito dopo il pronto ridotto, PRIMA della partenza: la scheda dice già «Pedane da rifare» e mostra le automatiche del pronto (60 + 20).
await page.goto(base + '/#orders');
const readyCard = page.locator('article.oc', { hasText: 'Market Bianchi PROVA' }).first();
await readyCard.locator('.chip', { hasText: 'Pedane da rifare' }).waitFor();
await readyCard.locator('.oc-pallets', { hasText: 'Pedane: 2 (1 intera + 1 mista da 26) · proposta automatica' }).waitFor();
await readyCard.screenshot({ path: `${out}/scheda-ordine-pronto-ridotto-1440.png` });
await readyCard.getByRole('button', { name: 'Pedane' }).click();
const readyDialog = page.getByRole('dialog', { name: 'Pedane – Market Bianchi PROVA' });
await readyDialog.locator('.notice.amber', { hasText: 'Le pedane scelte a mano non valgono più' }).waitFor();
await page.keyboard.press('Escape'); await readyDialog.waitFor({ state: 'detached' });
s = await stateOf();
assert.equal(s.orders.at(-1).status, 'prepared', 'ancora pronto: la partenza non è ancora registrata');
assert.equal(s.orders.at(-1).pallets.length, 2, 'nessuno cancella le pedane scelte da solo');
log('pronto ridotto, prima della partenza: la scheda dice «Pedane da rifare» con le automatiche del pronto; la finestra «Pedane» lo avvisa; l’ordine è ancora pronto e le pedane scelte restano salvate');
await partiConDocumento({ post, state: stateOf, orderId: order.id, number: '901', date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) }); // ritira: nessun mezzo
await page.goto(base + '/#orders');
await page.locator('article.oc', { hasText: 'Market Bianchi PROVA' }).first().locator('.chip', { hasText: 'Pedane da rifare' }).waitFor();
await page.locator('article.oc', { hasText: 'Market Bianchi PROVA' }).first().screenshot({ path: `${out}/scheda-ordine-da-rifare-1440.png` });
log('uscita parziale dopo un pronto ridotto: la scheda dice «Pedane da rifare» e i calcoli tornano automatici');

// 5. Tipografia e scorrimento a 390, 820 e 1440 px, nel nuovo ordine (scelte a mano) e nella finestra.
const sizes = { telefono: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, desktop: { width: 1440, height: 900 } };
for (const [name, viewport] of Object.entries(sizes)) {
  await page.setViewportSize(viewport);
  await openOrder();
  await section().getByRole('button', { name: 'Aggiungi pedana mista' }).click();
  await typography('.modal', `nuovo ordine ${name}`);
  if (name === 'telefono') { await section().scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/nuovo-ordine-pedane-390.png` }); await page.locator('.modal').first().screenshot({ path: `${out}/nuovo-ordine-pedane-390-intera.png` }); }
  await page.keyboard.press('Escape');
  await page.goto(base + '/#orders');
  await page.locator('article.oc', { hasText: 'Market Bianchi PROVA' }).first().getByRole('button', { name: 'Pedane' }).click();
  await typography('.pal-modal', `finestra pedane ${name}`);
  if (name === 'telefono') await page.screenshot({ path: `${out}/finestra-pedane-390.png` });
  await page.keyboard.press('Escape');
  await page.goto(base + '/#orders'); await typography('article.oc', `scheda dell’ordine ${name}`);
  const searchHeight = await page.getByLabel('Cerca ordine').evaluate(x => x.getBoundingClientRect().height);
  assert.ok(searchHeight >= 37.5, `ricerca degli ordini ${name}: campo alto almeno 38 px (ora ${searchHeight})`);
}
log('tipografia (nero o bianco, peso 400), campi di almeno 38 px (anche la ricerca degli ordini) e niente scorrimento orizzontale a 390, 820 e 1440 px');
assert.deepEqual(errors.filter(e => !/Failed to load resource|ERR_CONNECTION_RESET|ERR_TIMED_OUT|net::/.test(e)), [], 'no runtime errors');
await browser.close();
console.log('CARICHI CONFIGURATORE SUPERATO');
