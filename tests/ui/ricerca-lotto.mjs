/**
 * Cerca il lotto, vista a colpo d'occhio (pedane P0, C6), nel browser, SOLO su un gestionale di prova locale con
 * l'archivio vuoto e dati inventati («PROVA»). Uso: gestionale di prova acceso, poi
 *   node tests/ui/ricerca-lotto.mjs http://127.0.0.1:5241 [cartella delle schermate]
 * Dati: lotto 261204 del Cornetto PROVA, 540 cartoni, 4 clienti in 3 giorni (DDT con il camion), uno scarto.
 * Controlla: tasto fisso «Cerca il lotto» (P8; prima Ctrl K › «Richiamo di un lotto») › cerca › la vista dice dove è andato il lotto (parti che sommano
 * l'entrato), i 3 giorni di partenza e i 4 clienti con DDT e camion; a 390 px una colonna senza scorrimento di lato;
 * testo nero 400; nessuna POST dalla ricerca e versione invariata. Schermate a 1280 × 900 e 390 × 844.
 * Richiede Playwright con Chromium (NODE_PATH verso il Playwright globale). Non fa parte di npm test.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { partiConDocumento } from './partenza-prova.mjs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-ricerca-lotto-output';
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(base)) throw new Error('Solo un gestionale di prova locale (127.0.0.1 o localhost).');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await fetch(base + '/api/workspace')).json();
let version = (await api()).version;
assert.equal(version, 0, 'serve un archivio di prova vuoto');
let seq = 0;
async function post(action) {
  action = await withSheet(base, action);
  const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { origin: new URL(base).origin, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: version, requestId: `ui-ricerca-lotto-${Date.now()}-${++seq}` }) });
  const body = await res.json(); assert.equal(res.status, 200, body.error); version = body.version; return body.state;
}

const romeDay = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const today = romeDay(new Date());
const daysAgo = n => romeDay(new Date(Date.now() - n * 86_400_000));
const it = day => day.split('-').reverse().join('/');

let s = await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
const [p] = s.products;
for (const [code, name] of [['C01', 'Market PROVA'], ['C02', 'Bar PROVA'], ['C03', 'Hotel PROVA'], ['C04', 'Forno PROVA']]) {
  s = await post({ type: 'customer.add', customer: { code, name, addresses: [{ address: `Via ${name} 1, 37100 Verona` }] } });
}
s = await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } });
s = await post({ type: 'lot.receive', lot: { productId: p.id, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 540 } });
const [lot] = s.lots;
const [market, bar, hotel, forno] = s.customers;
// Tre giorni di partenze: Market 108 e Bar 54 (2 giorni fa), Hotel 72 (ieri), Forno 54 e Market 54 (oggi).
const plan = [[market, 108, '901', daysAgo(2)], [bar, 54, '902', daysAgo(2)], [hotel, 72, '903', daysAgo(1)], [forno, 54, '904', today], [market, 54, '905', today]];
for (const [c, q, number, date] of plan) {
  s = await post({ type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: [{ lotId: lot.id, quantity: q }] } });
  const id = s.orders.at(-1).id;
  s = await post({ type: 'order.prepare', orderId: id });
  await partiConDocumento({ post, state: async () => (await api()).state, orderId: id, number, date, vehicleId: s.vehicles[0].id });
  s = (await api()).state;
}
s = await post({ type: 'lot.scrap', lotId: lot.id, quantity: 6, fromBlocked: false, reason: 'Cartoni rotti PROVA', responsible: 'Responsabile PROVA' });
// Lotto con un codice senza data e mai partito (collaudo P0 del 15/12): il «Quando» non resta vuoto.
s = await post({ type: 'lot.receive', lot: { productId: p.id, code: 'ABC-PROVA', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 40 } });
const seeded = version;
log(`dati PROVA inseriti (versione ${seeded})`);

const browser = await chromium.launch({ args: ['--lang=it-IT'] });
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const requests = []; page.on('request', r => requests.push({ method: r.method(), url: r.url() }));
const dialog = () => page.getByRole('dialog', { name: 'Cerca il lotto' });

async function searchLot(code = '261204') {
  await page.goto(base + '/#overview'); await page.getByText('Archivio connesso').first().waitFor();
  // P8: un solo ingresso, il tasto fisso «Cerca il lotto» in alto a destra.
  // Finestra già aperta (stessa pagina): si chiude prima, come farebbe Teo con «Indietro».
  if (await page.getByRole('dialog', { name: 'Cerca il lotto' }).isVisible()) await page.keyboard.press('Escape');
  await page.locator('header.topbar').getByRole('button', { name: 'Cerca il lotto' }).click();
  await dialog().waitFor();
  await dialog().getByRole('textbox', { name: 'Lotto' }).fill(code);
  await dialog().getByRole('button', { name: 'Cerca' }).click();
  const visual = dialog().locator('[data-lot-visual]');
  await visual.waitFor();
  return visual;
}

async function check(label) {
  const before = requests.length;
  const visual = await searchLot();
  // Conto disegnato: le parti dicono partiti, in magazzino, scartati e sommano l'entrato.
  const bar = await visual.getByRole('img').getAttribute('aria-label');
  assert.equal(bar, 'Entrati 540 CRT: partiti 342, in magazzino 192, scartati 6', label);
  const legend = await visual.locator('.lrv-legend').innerText();
  for (const t of ['partiti 342 CRT', 'in magazzino 192 CRT', 'scartati 6 CRT']) assert.ok(legend.includes(t), `${label}: legenda senza «${t}»`);
  assert.ok((await visual.locator('.lrv-head').innerText()).includes('4 clienti · partito in 3 giorni'), `${label}: 4 clienti in 3 giorni`);
  // Quando: il giorno del lotto (dal codice) e i 3 giorni di partenza, in ordine.
  const days = await visual.locator('.lrv-day time').allInnerTexts();
  // Il giorno dal codice dice anche quanto: «Prodotto · 540 cartoni».
  assert.ok((await visual.locator('.lrv-day').first().innerText()).includes('Prodotto · 540 cartoni'), `${label}: quanto prodotto`);
  assert.deepEqual(days, ['04/12/2026', it(daysAgo(2)), it(daysAgo(1)), it(today)].filter((d, i, a) => a.indexOf(d) === i), `${label}: giorni`);
  // A chi e quanto: 4 clienti, il più grande in alto, con DDT e camion.
  const who = await visual.locator('.lrv-cust-top').allInnerTexts();
  assert.equal(who.length, 4, `${label}: clienti`);
  assert.match(who[0], /Market PROVA \(C01\)\s+162 cartoni/, label);
  const market = await visual.locator('.lrv-cust').first().innerText();
  assert.ok(market.includes('camion Furgone PROVA 1 · PROVA01'), `${label}: camion`);
  assert.match(market, /901/, `${label}: DDT`);
  // Regola tipografica: testo nero 400 dentro la vista.
  const bad = await visual.evaluate(el => [...el.querySelectorAll('h4, p, span, small, time, li')].filter(n => n.textContent.trim() && n.closest('.lrv') === el).map(n => getComputedStyle(n)).filter(st => st.color !== 'rgb(0, 0, 0)' || st.fontWeight !== '400').length);
  assert.equal(bad, 0, `${label}: testo non nero 400`);
  // Niente scorrimento di lato dentro la finestra del richiamo.
  const overflow = await dialog().evaluate(el => { const b = el.querySelector('.recall-body') ?? el; return b.scrollWidth - b.clientWidth; });
  assert.ok(overflow <= 1, `${label}: scorre di lato di ${overflow} px`);
  await visual.scrollIntoViewIfNeeded();
  await visual.screenshot({ path: `${out}/ricerca-lotto-${label}-vista.png` });
  await page.screenshot({ path: `${out}/ricerca-lotto-${label}.png` });
  const posts = requests.slice(before).filter(r => r.method !== 'GET' && r.url.includes('/api/'));
  assert.deepEqual(posts, [], `${label}: la ricerca non scrive`);
  log(`${label}: conto, 3 giorni, 4 clienti, DDT e camion; schermate salvate`);
}

await check('1280');
await page.setViewportSize({ width: 390, height: 844 });
await check('390');
// A 390 px una colonna: «A chi e quanto» sta sotto «Quando».
const cols = await page.locator('[data-lot-visual] .lrv-col').evaluateAll(els => els.map(e => e.getBoundingClientRect().top));
assert.ok(cols[1] > cols[0], 'a 390 px le due parti stanno una sotto l’altra');
log('390: una colonna');
await page.setViewportSize({ width: 1280, height: 900 });
const odd = await searchLot('ABC-PROVA');
assert.ok((await odd.locator('.lrv-col').first().innerText()).includes('Giorno di produzione non noto · nessuna partenza'), 'lotto senza data: riga «non noto»');
await odd.screenshot({ path: `${out}/ricerca-lotto-senza-data-vista.png` });
log('lotto senza data nel codice: «Giorno di produzione non noto · nessuna partenza»');

assert.equal((await api()).version, seeded, 'la ricerca non cambia la versione');
assert.deepEqual(errors, [], 'errori nella pagina');
await browser.close();
log('PROVA superata');
