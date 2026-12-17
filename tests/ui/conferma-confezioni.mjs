/**
 * Conferma del carico con un articolo in confezioni (ricontrollo di chiusura, caso 5, 17/12/2026), su un gestionale LOCALE
 * con archivio di prova VUOTO. Solo dati PROVA. Il campo «Cartoni» di «Pedane diverse dal foglio» è in cartoni come il
 * foglio della pedana, con i pezzi per cartone scritti accanto; il salvataggio torna ai pezzi come la proposta.
 * - 650 PZ da 12: proposta «54 cartoni (648 PZ)» + «1 cartone (2 PZ)»; il campo dice 54 e 1; salvato 648 + 2 PZ;
 * - un cartone in meno: frase in cartoni e pulsante spento, avviso «intera con 53 cartoni»;
 * - articolo in CRT: campo «Cartoni» e numeri come prima;
 * - testo nero peso 400, niente scorrimento orizzontale, a 1440 px e a 390×844 (pulsanti di almeno 44 px).
 * Uso: gestionale di prova acceso e vuoto, poi: node tests/ui/conferma-confezioni.mjs http://127.0.0.1:5261 <cartella fuori dal repo>
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { orderSheetCode } from '../../lib/domain.ts';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-confezioni-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => {
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'confezioni-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue;
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');

// Dati PROVA. 00125 in confezioni (PZ, 12 per cartone): 261210 (2000 PZ). 00123 in cartoni: 261204 (200 CRT).
await post({ type: 'product.add', product: { code: '00125', name: 'Cornetto confezione PROVA', kind: 'finished', unit: 'PZ', unitsPerBox: 12, minStock: 0 } });
await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const pid = code => s.products.find(p => p.code === code).id;
await post({ type: 'lot.receive', lot: { productId: pid('00125'), code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 2000 } });
await post({ type: 'lot.receive', lot: { productId: pid('00123'), code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 200 } });
await post({ type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }] } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03' } });
s = await stateOf();
const lot = code => s.lots.find(l => l.code === code).id;
const newOrder = async lines => { const c = s.customers[0]; await post({ type: 'order.create', order: { customerId: c.id, delivery: c.delivery, deliveryAddressId: c.addresses[0].id, lines: lines.map(([l, quantity]) => ({ lotId: lot(l), quantity })) } }); return (await stateOf()).orders.at(-1).id; };
const P = await newOrder([['261210', 650]]);
const C = await newOrder([['261204', 30]]);

const browser = await chromium.launch({ args: ['--lang=it-IT'] });
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/409|Conflict/.test(m.text())) errors.push(m.text()); });
const posts = []; const sent = []; page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/workspace')) { posts.push(r.postDataJSON()?.action?.type); sent.push(r.postDataJSON()?.action); } });
const dialog = () => page.getByRole('dialog').last();
const short = id => 'Ordine ' + id.slice(0, 8).toUpperCase();
const card = id => page.locator('article.oc', { hasText: short(id) }).first();
const order = async id => (await stateOf()).orders.find(o => o.id === id);
const openConfirm = async id => {
  await page.goto(base + '/#orders'); await page.waitForLoadState('networkidle');
  const all = page.getByRole('button', { name: 'Mostra tutti' }); if (await all.count()) await all.click();
  await card(id).getByRole('button', { name: 'Conferma il carico' }).click();
  await dialog().getByRole('heading', { name: /^Conferma del carico – Uscita \d$/ }).waitFor();
  await dialog().locator('input[name="sheetCode"]').fill(orderSheetCode(await order(id)));
};

/** Testo nero su chiaro e bianco su scuro, peso 400; niente esce a destra; con minTouch i pulsanti sono alti almeno 44 px. */
async function look(where, minTouch = false) {
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
  const report = await page.locator('.modal').last().evaluate((root, minTouch) => {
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
    const small = minTouch ? [...root.querySelectorAll('button, .segmented label, input:not([type=checkbox]):not([type=radio]), select')].filter(x => x.getClientRects().length && x.getBoundingClientRect().height < 43.5).map(x => `${x.tagName.toLowerCase()} «${(x.textContent || x.name || x.ariaLabel || '').trim().slice(0, 25)}» ${Math.round(x.getBoundingClientRect().height)}`) : [];
    const wide = [...root.querySelectorAll('*')].filter(x => x.getClientRects().length && x.getBoundingClientRect().right > window.innerWidth + 1).map(x => `${x.tagName.toLowerCase()}.${x.className}`).slice(0, 5);
    return { bad, small, wide, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 || root.scrollWidth > root.clientWidth + 1 };
  }, minTouch);
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.deepEqual(report.small, [], `${where}: pulsanti e campi di almeno 44 px`);
  assert.deepEqual(report.wide, [], `${where}: niente esce a destra`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}

const vehicle1 = s.vehicles.find(v => v.name === 'Furgone PROVA 1').id;
const load = () => dialog().locator('section.lcp-confirm');
const pallet = i => load().locator('fieldset.lcp-pallet').nth(i);

// 1. 650 PZ da 12 per cartone: la proposta e il campo in cartoni.
await openConfirm(P);
await load().getByRole('heading', { name: 'Pedane e mezzo' }).waitFor();
assert.deepEqual(await load().locator('.lcp-list li').allInnerTexts(), ['P1\nintera · 00125 lotto 261210 × 54 cartoni (648 PZ)', 'P2\nresto · 00125 lotto 261210 × 1 cartone (2 PZ)']);
await load().getByRole('button', { name: 'Pedane diverse dal foglio' }).click();
assert.equal(await pallet(0).getByLabel('Cartoni da 12 PZ').inputValue(), '54', 'P1: 54 cartoni, non 648 pezzi');
assert.equal(await pallet(1).getByLabel('Cartoni da 12 PZ').inputValue(), '1', 'P2: 1 cartone');
await load().getByText('00125 lotto 261210: 55 su 55 cartoni (650 PZ)', { exact: true }).waitFor();
assert.equal(await load().locator('.notice.amber').count(), 0, 'nessun avviso');
await look('confezioni 1440');
await page.locator('.modal').last().screenshot({ path: `${out}/confezioni-campo-1440.png`, fullPage: true });
log('650 PZ da 12: proposta «54 cartoni (648 PZ)» + «1 cartone (2 PZ)», campo «Cartoni da 12 PZ» con 54 e 1, somme 55 su 55 cartoni');

// 2. Un cartone in meno su P1: frase in cartoni, pulsante spento, avviso con i cartoni scritti.
await pallet(0).getByLabel('Cartoni da 12 PZ').fill('53');
await load().getByText('Le pedane non tornano con il carico confermato: 261210 54 invece di 55 cartoni.', { exact: true }).waitFor();
await load().getByText('00125 lotto 261210: 54 su 55 cartoni (650 PZ), mancano 1', { exact: true }).waitFor();
await load().getByText('P1 intera con 53 cartoni, la pedana di 00125 è di 54.', { exact: true }).waitFor();
assert.equal(await dialog().getByRole('button', { name: /Tutto come da foglio/ }).isDisabled(), true, 'somme sbagliate: pulsante spento');
await page.locator('.modal').last().screenshot({ path: `${out}/confezioni-sbagliate-1440.png`, fullPage: true });
log('53 cartoni: «261210 54 invece di 55 cartoni.», pulsante spento, «P1 intera con 53 cartoni»');

// 3. Come sul foglio (54): si salva 648 + 2 PZ, come la proposta.
await pallet(0).getByLabel('Cartoni da 12 PZ').fill('54');
await page.setViewportSize({ width: 390, height: 844 });
await look('confezioni 390', true);
await page.locator('.modal').last().screenshot({ path: `${out}/confezioni-campo-390.png`, fullPage: true });
await page.setViewportSize({ width: 1440, height: 900 });
posts.length = 0;
await dialog().getByRole('button', { name: /Tutto come da foglio/ }).click(); await page.locator('.modal').waitFor({ state: 'detached' });
assert.deepEqual(posts, ['order.prepare']);
assert.deepEqual(sent.at(-1).load, { pallets: [{ k: 'intera', r: [[lot('261210'), 648]] }, { k: 'strati', r: [[lot('261210'), 2]] }], vehicleId: vehicle1, epalOut: 2 });
assert.deepEqual((await order(P)).prepared.loads[0].pallets, [{ k: 'intera', r: [[lot('261210'), 648]] }, { k: 'strati', r: [[lot('261210'), 2]] }]);
log('scritti 54 + 1 cartoni: salvati 648 + 2 PZ, EPAL 2, un salvataggio');

// 4. Articolo in cartoni: campo «Cartoni» e numeri come prima.
await openConfirm(C);
assert.deepEqual(await load().locator('.lcp-list li').allInnerTexts(), ['P1\nresto · 00123 lotto 261204 × 30']);
await load().getByRole('button', { name: 'Pedane diverse dal foglio' }).click();
assert.equal(await pallet(0).getByLabel('Cartoni', { exact: true }).inputValue(), '30');
await pallet(0).getByLabel('Cartoni', { exact: true }).fill('29');
await load().getByText('Le pedane non tornano con il carico confermato: 261204 29 invece di 30.', { exact: true }).waitFor();
await load().getByText('00123 lotto 261204: 29 su 30 CRT, mancano 1', { exact: true }).waitFor();
await pallet(0).getByLabel('Cartoni', { exact: true }).fill('30');
posts.length = 0;
await dialog().getByRole('button', { name: /Tutto come da foglio/ }).click(); await page.locator('.modal').waitFor({ state: 'detached' });
assert.deepEqual(sent.at(-1).load.pallets, [{ k: 'strati', r: [[lot('261204'), 30]] }]);
log('articolo in CRT: campo «Cartoni», frasi e salvataggio come prima');

assert.deepEqual(errors, [], 'nessun errore nella pagina');
await browser.close();
console.log('CONFERMA IN CONFEZIONI: TUTTO VERDE');
