/**
 * Stampe del carico (carichi 6/9) nel browser, SOLO su un gestionale di prova locale con l'archivio vuoto e dati
 * inventati («PROVA»). Uso: npm run dev (altro terminale), poi
 *   node tests/ui/carichi-stampe.mjs http://127.0.0.1:5173 [cartella delle uscite, fuori dal repository]
 * Controlla: Ordini › «Stampa il carico di oggi» con window.print finta; foglio del mezzo e schede in ordine di carico;
 * in stampa (A4 794 × 1123 px) ogni .pick-page sta nella sua altezza con almeno 3 mm liberi in fondo; niente testo sotto
 * 14 pt (12 pt solo «Stampato il»), #000 peso 400 (bianco solo nelle fasce nere); caselle di almeno 10 mm; colonne
 * entro 190 mm; nessun «°C» tranne «−18 °C»; nessuna POST e versione invariata; PDF con printBackground false; promemoria
 * per ogni ordine: dopo un'assegnazione nuova la scheda dell'ordine dice «Foglio superato: ristampa».
 * Richiede Playwright con Chromium. Non fa parte di npm test.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-stampe-output';
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(base)) throw new Error('Solo un gestionale di prova locale (127.0.0.1 o localhost).');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await fetch(base + '/api/workspace')).json();
let version = (await api()).version;
assert.equal(version, 0, 'serve un archivio di prova vuoto');
let seq = 0;
async function post(action) {
  const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { origin: new URL(base).origin, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: version, requestId: `ui-stampe-${Date.now()}-${++seq}` }) });
  const body = await res.json(); assert.equal(res.status, 200, body.error); version = body.version; return body.state;
}
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Dati PROVA: 9 articoli (pedana di base 9 × 6), 3 clienti con la consegna e uno che ritira, un mezzo, un lotto bloccato.
let s;
for (const [code, name] of [['00123', 'Cornetto vuoto PROVA'], ['00124', 'Cornetto albicocca PROVA'], ['00210', 'Plumcake PROVA'], ...Array.from({ length: 6 }, (_, i) => [`T0${i + 1}`, `Treccia PROVA ${i + 1}`])])
  s = await post({ type: 'product.add', product: { code, name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
const prod = code => s.products.find(p => p.code === code);
const lots = [['00123', '261204', '2027-12-04', 100], ['00123', '261205', '2027-12-05', 120], ['00124', '261206', '2027-12-06', 100], ['00210', '261207', '2027-12-07', 10], ['00123', '261101', '2027-11-01', 20]];
for (let i = 1; i <= 6; i++) for (const d of ['01', '02']) lots.push([`T0${i}`, `2611${d}`, `2027-11-${d}`, 30]);
for (const [code, lot, expiry, quantity] of lots) s = await post({ type: 'lot.receive', lot: { productId: prod(code).id, code: lot, expiry, area: 'Cella PROVA', quantity } });
const lotOf = (code, lot) => s.lots.find(l => l.code === lot && l.productId === prod(code).id).id;
s = await post({ type: 'lot.block', lotId: lotOf('00123', '261101'), blocked: 20 });
s = await post({ type: 'customer.add', customer: { code: 'C0123', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9, 37100 Verona (prova)' }], minResidualPercent: 70 } });
s = await post({ type: 'customer.add', customer: { code: 'C0200', name: 'Bar PROVA Rossi', delivery: 'noi', addresses: [{ address: 'Piazza di Prova 1 (prova)' }] } });
s = await post({ type: 'customer.add', customer: { code: 'C0300', name: 'Super PROVA GDO con un nome molto lungo', delivery: 'noi', addresses: [{ address: 'Viale Grande 1 (prova)' }], gdo: true } });
s = await post({ type: 'customer.add', customer: { code: 'C0400', name: 'Forno PROVA Verdi', delivery: 'ritira', addresses: [] } });
const cust = code => s.customers.find(c => c.code === code);
s = await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03' } });
const van = s.vehicles[0].id;
const order = async (code, lines, extra = {}) => {
  const c = cust(code);
  s = await post({ type: 'order.create', order: { customerId: c.id, delivery: c.delivery, ...(c.delivery === 'noi' ? { deliveryAddressId: c.addresses[0].id } : {}), date: today, lines, ...extra } });
  return s.orders.at(-1).id;
};
// Market: 150 cartoni 9 × 6 = 2 intere + 1 da 42. Bar: pedana mista scelta nel configuratore, poi pronto ed emesso.
const market = await order('C0123', [{ lotId: lotOf('00123', '261204'), quantity: 100 }, { lotId: lotOf('00123', '261205'), quantity: 50 }]);
const bar = await order('C0200', [{ lotId: lotOf('00123', '261205'), quantity: 10 }, { lotId: lotOf('00124', '261206'), quantity: 20 }], { pallets: [{ items: [{ code: '00123', cartons: 10 }, { code: '00124', cartons: 20 }] }] });
// GDO: 12 righe (6 articoli × 2 lotti) più una riga con il da produrre, con il rif. ordine del cliente: più pagine.
const gdoLines = []; for (let i = 1; i <= 6; i++) for (const d of ['01', '02']) gdoLines.push({ lotId: lotOf(`T0${i}`, `2611${d}`), quantity: 30 });
const gdo = await order('C0300', [...gdoLines, { productId: prod('00210').id, quantity: 30 }], { waitAll: false, customerRef: { number: '4500012345' } });
const forno = await order('C0400', [{ lotId: lotOf('00124', '261206'), quantity: 54 }]);
s = await post({ type: 'load.plan', day: today, entries: [{ orderId: market, vehicleId: van, stop: 1 }, { orderId: bar, vehicleId: van, stop: 2 }, { orderId: gdo, vehicleId: van, stop: 3 }] });
s = await post({ type: 'order.prepare', orderId: bar });
s = await post({ type: 'ts.send', groups: [{ orderIds: [bar], kind: 'DDT' }] });
s = await post({ type: 'ts.issue', entries: [{ ref: s.orders.find(o => o.id === bar).ts.ref, number: '128', date: today }], source: 'mano' });
const seeded = version;
log(`dati PROVA inseriti (versione ${seeded}, giorno ${today})`);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const requests = []; page.on('request', r => requests.push({ method: r.method(), url: r.url() }));
await page.goto(base + '/#orders'); await page.getByText('Archivio connesso').first().waitFor();
const button = page.getByRole('button', { name: 'Stampa il carico di oggi' });
await button.waitFor();
await page.screenshot({ path: `${out}/ordini-1440.png` });
await page.setViewportSize({ width: 390, height: 844 });
await button.scrollIntoViewIfNeeded();
const touch = await button.boundingBox();
await page.screenshot({ path: `${out}/ordini-390.png` });
await page.setViewportSize({ width: 1440, height: 900 });
log(`pulsante «Stampa il carico di oggi» in Ordini (alto ${Math.round(touch.height)} px a 390 px)`);

// Stampa finta.
await page.evaluate(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
const before = requests.length;
await button.click();
const block = page.locator('.pick-print[data-kind=carichi-carico]');
await block.waitFor({ state: 'attached' });
await page.waitForFunction(() => window.__prints === 1);
assert.ok(await page.evaluate(() => document.body.classList.contains('printing-pick')));
const text = await block.innerText();
for (const c of ['FURGONE PROVA 1 · AB123CD', 'ATP FRC · SCADE 03/2027', 'PIANO ', 'CASSONE: CABINA → PORTE', 'ORDINE DI CARICO', 'PRIMA DI CARICARE', 'Cassone pulito, senza odori', 'PEDANA DA RICONTARE OGGI', 'ALLA PARTENZA',
  'SCHEDA DI CARICO', 'CARICO 1 DI 3', 'CARICO 3 DI 3', 'SURGELATO · CONSERVARE A −18 °C', 'TOTALE 150 CARTONI · 3 PEDANE: 2 INTERE + 1 DA 42', 'DDT 128 DEL', 'EMESSO IN TEAMSYSTEM',
  'DA EMETTERE IN TEAMSYSTEM: LA MERCE NON PARTE SENZA', 'NON CARICARE', 'LOTTO 261101 · BLOCCATO', 'TMC minimo per questo cliente: dopo il', 'Vs. ordine 4500012345', 'SEGUE · ORDINE',
  'DA PRODURRE', 'RITIRA IL CLIENTE', 'SE DIVERSO, SCRIVI', 'PREPARATO DA', 'CONTROLLATO DA (2ª PERSONA)', 'Stampato il']) assert.ok(text.includes(c), `manca «${c}»`);
assert.equal(text.replace(/−18 °C/g, '').match(/°C/g), null, 'nessuna temperatura da scrivere sulla carta');
assert.ok(!/temperatura|Temp\./i.test(text));
// Ordine di stampa: foglio del mezzo, schede in ordine di carico (prima l'ultima consegna), poi il ritiro.
const sections = await page.$$eval('.pick-print .pick-page', ps => ps.map(p => p.getAttribute('aria-label')));
const firsts = sections.filter(l => /pagina 1 di/.test(l)).map(l => l.replace(/, pagina.*/, ''));
assert.deepEqual(firsts, ['Foglio del mezzo FURGONE PROVA 1 · AB123CD', 'Scheda di carico Super PROVA GDO con un nome molto lungo', 'Scheda di carico Bar PROVA Rossi', 'Scheda di carico Market PROVA Bianchi', 'Scheda di carico Forno PROVA Verdi']);
log(`stampa: ${sections.length} pagine A4 · ${firsts.join(' → ')}`);

// Misure in stampa, A4 verticale.
await page.setViewportSize({ width: 794, height: 1123 }); await page.emulateMedia({ media: 'print' });
const problems = await page.evaluate(() => {
  const MM = 96 / 25.4; const bad = [];
  const pages = [...document.querySelectorAll('.pick-print .pick-page')];
  pages.forEach((p, i) => {
    const pr = p.getBoundingClientRect(); const name = `${p.getAttribute('aria-label')} (${i + 1})`;
    if (p.scrollHeight > p.clientHeight + 1) bad.push(`${name}: ${p.scrollHeight} > ${p.clientHeight}`);
    const bottom = Math.max(...[...p.children].map(c => c.getBoundingClientRect().bottom));
    if (pr.bottom - bottom < 3 * MM - 0.5) bad.push(`${name}: in fondo solo ${((pr.bottom - bottom) / MM).toFixed(1)} mm liberi`);
    if (Math.abs(pr.width - 190 * MM) > 1 || Math.abs(pr.height - 277 * MM) > 1) bad.push(`${name}: pagina ${(pr.width / MM).toFixed(1)} × ${(pr.height / MM).toFixed(1)} mm`);
    p.querySelectorAll('.load-head, .load-row, .load-order, .load-final, .load-panel, .load-nc, .load-table-head, .vsheet-head, .vsheet-cassone, .vsheet-row, .vsheet-recount').forEach(b => {
      if (b.scrollHeight > b.clientHeight + 1) bad.push(`${name}: ${b.className} trabocca in altezza (${b.scrollHeight} > ${b.clientHeight})`);
    });
    p.querySelectorAll('.load-big, .placard-number, .load-th').forEach(b => { if (b.scrollWidth > b.clientWidth + 1) bad.push(`${name}: «${b.textContent}» esce dalla colonna`); });
    p.querySelectorAll('.load-row, .load-table-head').forEach(r => { const rr = r.getBoundingClientRect(); if (rr.right - pr.left > 190 * MM + 1) bad.push(`${name}: riga larga ${((rr.right - pr.left) / MM).toFixed(1)} mm`); });
    p.querySelectorAll('.load-box').forEach(b => { const r = b.getBoundingClientRect(); if (r.width < 10 * MM - 0.5 || r.height < 10 * MM - 0.5) bad.push(`${name}: casella ${(r.width / MM).toFixed(1)} × ${(r.height / MM).toFixed(1)} mm`); });
  });
  // Testo: niente sotto 14 pt (12 pt solo «Stampato il»), nero 400; bianco solo nelle fasce nere.
  const walker = document.createTreeWalker(document.querySelector('.pick-print'), NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement; if (!n.textContent.trim() || seen.has(el) || el.closest('svg')) continue; seen.add(el);
    const st = getComputedStyle(el); const pt = parseFloat(st.fontSize) * 0.75;
    const stampLine = Boolean(el.closest('.load-stamp')) && /Stampato il/.test(el.closest('.load-stamp').textContent);
    if (pt < (stampLine ? 12 : 14) - 0.01) bad.push(`testo a ${pt} pt: «${n.textContent.trim().slice(0, 40)}»`);
    const white = Boolean(el.closest('.rev'));
    if (st.color !== (white ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)') || st.fontWeight !== '400') bad.push(`colore o peso: «${n.textContent.trim().slice(0, 40)}» ${st.color} ${st.fontWeight}`);
  }
  // Colonne della scheda: 187 mm.
  const cols = getComputedStyle(document.querySelector('.load-row')).gridTemplateColumns.split(' ').reduce((t, v) => t + parseFloat(v), 0) / MM;
  if (cols > 190) bad.push(`colonne ${cols.toFixed(1)} mm`);
  return { bad, cols: cols.toFixed(1) };
});
assert.deepEqual(problems.bad, [], 'misure della stampa');
log(`misure in stampa: pagine nella loro altezza con 3 mm liberi, niente sotto 14 pt, caselle ≥ 10 mm, colonne ${problems.cols} mm`);
const shots = page.locator('.pick-print .pick-page');
for (let i = 0; i < await shots.count(); i++) await shots.nth(i).screenshot({ path: `${out}/carico-pagina-${i + 1}.png` });
await page.pdf({ path: `${out}/carico-senza-sfondo.pdf`, preferCSSPageSize: true, printBackground: false });
await page.emulateMedia({ media: 'screen' }); await page.setViewportSize({ width: 1440, height: 900 });
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await block.waitFor({ state: 'detached' });
assert.ok(!(await page.evaluate(() => document.body.classList.contains('printing-pick'))));
assert.equal(requests.slice(before).filter(r => r.method === 'POST').length, 0, 'la stampa non manda POST');
assert.equal((await api()).version, seeded, 'versione del server invariata');
log('PDF in bianco e nero salvato; nessuna POST; blocco di stampa tolto dopo la stampa');

// Promemoria: ogni ordine stampato ha il foglio «mandato in stampa»; un piano per il mezzo.
const plans = await page.evaluate(() => JSON.parse(localStorage.getItem('prima-colazione-piani-stampati') || '{}'));
assert.deepEqual(Object.keys(plans), [`${today}|${van}`]);
const printed = await page.evaluate(() => JSON.parse(localStorage.getItem('prima-colazione-fogli-stampati') || '{}'));
for (const id of [market, bar, gdo, forno]) assert.ok(printed[id], `promemoria dell'ordine ${id.slice(0, 8)}`);
// Assegnazione nuova: arriva il Plumcake che mancava → il foglio del GDO è superato.
s = await post({ type: 'lot.receive', lot: { productId: prod('00210').id, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 40 } });
await page.reload(); await page.getByText('Archivio connesso').first().waitFor();
const card = page.locator('article.oc').filter({ hasText: 'Super PROVA GDO' }).first();
await card.getByText('Foglio superato: ristampa').waitFor();
await card.screenshot({ path: `${out}/foglio-superato-1440.png` });
assert.equal(await page.locator('article.oc').filter({ hasText: 'Market PROVA Bianchi' }).first().getByText('Foglio superato').count(), 0);
log('promemoria per ogni ordine e per il piano; dopo l’assegnazione nuova «Foglio superato: ristampa»');

// Pagina ferma 60 secondi: nessuna richiesta nuova oltre la rilettura che c'è già.
const STILL_MS = Number(process.env.STAMPE_ATTESA_MS || 60_000);
const quiet = requests.length; await page.waitForTimeout(STILL_MS);
const still = requests.slice(quiet).map(r => `${r.method} ${new URL(r.url).pathname}`);
assert.ok(still.every(k => k === 'GET /api/workspace'), `solo la rilettura di sempre: ${[...new Set(still)].join(', ')}`);
assert.ok(still.length <= Math.ceil(STILL_MS / 15_000) + 1, `rilettura ogni 15 s, non di più: ${still.length}`);
log(`pagina ferma ${STILL_MS / 1000} s: ${still.length} riletture GET /api/workspace, nessuna richiesta nuova`);
assert.deepEqual(errors, []);
await browser.close();
log('fatto');
