/**
 * Richiamo di un lotto (carichi 5/9) nel browser, SOLO su un gestionale di prova locale con l'archivio vuoto e dati
 * inventati («PROVA»). Uso: npm run dev (altro terminale), poi
 *   node tests/ui/carichi-richiamo.mjs http://127.0.0.1:5173 [cartella delle schermate]
 * Controlla: tasto fisso «Cerca il lotto» (P8; prima Ctrl K › «Richiamo di un lotto») › cerca › risultati › stampa finta (window.print sostituita), nessuna
 * POST e versione invariata; dalla ricerca alla stampa meno di 5 secondi; pagine della stampa nella loro altezza;
 * simulazione con ora di inizio e fine; in prova nessuna richiesta a /api/workspace/recall. Schermate a 1440 × 900 e
 * 390 × 844 e PDF delle stampe (con e senza grafica di sfondo). Richiede Playwright con Chromium. Non fa parte di npm test.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { partiConDocumento } from './partenza-prova.mjs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-richiamo-output';
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(base)) throw new Error('Solo un gestionale di prova locale (127.0.0.1 o localhost).');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await fetch(base + '/api/workspace')).json();
let version = (await api()).version;
assert.equal(version, 0, 'serve un archivio di prova vuoto');
let seq = 0;
async function post(action) {
  action = await withSheet(base, action);
  const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { origin: new URL(base).origin, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: version, requestId: `ui-richiamo-${Date.now()}-${++seq}` }) });
  const body = await res.json(); assert.equal(res.status, 200, body.error); version = body.version; return body.state;
}

// Dati PROVA: due articoli con lo stesso lotto 261204, un cliente con telefono, una partenza, un ordine aperto, uno scarto.
let s = await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
s = await post({ type: 'product.add', product: { code: '00124', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
const [p1, p2] = s.products;
s = await post({ type: 'customer.add', customer: { code: 'C0123', name: 'Market PROVA', addresses: [{ address: 'Via PROVA 1, 37100 Verona' }], phone: '045 1234567', email: 'ordini@prova.example' } });
s = await post({ type: 'customer.add', customer: { code: 'C0200', name: 'Bar PROVA', addresses: [{ address: 'Piazza PROVA 2, Verona' }] } });
const [market, bar] = s.customers;
s = await post({ type: 'lot.receive', lot: { productId: p1.id, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 540 } });
s = await post({ type: 'lot.receive', lot: { productId: p2.id, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 60 } });
const [l1, l2] = s.lots;
s = await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } });
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
for (const [c, q, number] of [[market, 300, '128'], [bar, 100, '129']]) {
  s = await post({ type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: [{ lotId: l1.id, quantity: q }, ...(c === market ? [{ lotId: l2.id, quantity: 20 }] : [])] } });
  const id = s.orders.at(-1).id;
  s = await post({ type: 'order.prepare', orderId: id });
  // Giro 2, punto 8: parte con il documento emesso in TeamSystem e con il mezzo.
  await partiConDocumento({ post, state: async () => (await api()).state, orderId: id, number, date: today, vehicleId: s.vehicles[0].id });
  s = (await api()).state;
}
s = await post({ type: 'order.create', order: { customerId: market.id, delivery: 'noi', deliveryAddressId: market.addresses[0].id, lines: [{ lotId: l1.id, quantity: 30 }] } });
s = await post({ type: 'lot.scrap', lotId: l1.id, quantity: 12, fromBlocked: false, reason: 'Cartoni rotti PROVA', responsible: 'Responsabile PROVA' });
const seeded = version;
log(`dati PROVA inseriti (versione ${seeded})`);

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const requests = []; page.on('request', r => requests.push({ method: r.method(), url: r.url() }));
const dialog = () => page.getByRole('dialog', { name: 'Cerca il lotto' });
async function openRecall() {
  // P8: un solo ingresso, il tasto fisso «Cerca il lotto» in alto a destra.
  // Finestra già aperta (stessa pagina): si chiude prima, come farebbe Teo con «Indietro».
  if (await page.getByRole('dialog', { name: 'Cerca il lotto' }).isVisible()) await page.keyboard.press('Escape');
  await page.locator('header.topbar').getByRole('button', { name: 'Cerca il lotto' }).click();
  await dialog().waitFor();
}
/** Misura le pagine della stampa: ognuna nella sua altezza, nessun blocco che trabocca. */
async function measurePrint(label) {
  const problems = await page.evaluate(() => {
    const bad = [];
    document.querySelectorAll('.pick-print[data-kind=recall] .pick-page').forEach((p, i) => {
      if (p.scrollHeight > p.clientHeight + 1) bad.push(`pagina ${i + 1}: ${p.scrollHeight} > ${p.clientHeight}`);
      p.querySelectorAll('.recall-p-row, .recall-p-intro, .recall-p-section').forEach(b => { if (b.scrollHeight > b.clientHeight + 1) bad.push(`pagina ${i + 1}: ${b.className} ${b.scrollHeight} > ${b.clientHeight}`); });
      const style = getComputedStyle(p.querySelector('.recall-p-h1'));
      if (style.color !== 'rgb(0, 0, 0)' || style.fontWeight !== '400') bad.push('titolo non nero 400');
    });
    return bad;
  });
  assert.deepEqual(problems, [], label);
}
async function printAndCheck(name, checks) {
  await page.evaluate(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
  const t0 = Date.now();
  await dialog().getByRole('button', { name: 'Stampa il richiamo' }).click();
  await page.locator('.pick-print[data-kind=recall]').waitFor({ state: 'attached' });
  await page.waitForFunction(() => window.__prints === 1);
  const ms = Date.now() - t0;
  assert.ok(await page.evaluate(() => document.body.classList.contains('printing-pick')));
  const text = await page.locator('.pick-print[data-kind=recall]').innerText();
  for (const c of checks) assert.ok(text.includes(c), `${name}: manca «${c}»`);
  await page.setViewportSize({ width: 794, height: 1123 }); await page.emulateMedia({ media: 'print' });
  await measurePrint(name);
  // page.pdf() lancia da solo beforeprint/afterprint: dopo il PDF il blocco di stampa si smonta.
  await page.pdf({ path: `${out}/${name}.pdf`, preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' }); await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.locator('.pick-print[data-kind=recall]').waitFor({ state: 'detached' });
  assert.ok(!(await page.evaluate(() => document.body.classList.contains('printing-pick'))));
  // Seconda stampa, come da una stampante che non stampa gli sfondi: la fascia nera deve restare leggibile.
  await dialog().getByRole('button', { name: 'Stampa il richiamo' }).click();
  await page.waitForFunction(() => window.__prints === 2);
  await page.setViewportSize({ width: 794, height: 1123 }); await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: `${out}/${name}-senza-sfondo.pdf`, preferCSSPageSize: true, printBackground: false });
  await page.emulateMedia({ media: 'screen' }); await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.locator('.pick-print[data-kind=recall]').waitFor({ state: 'detached' });
  return { ms, text };
}

await page.goto(base + '/#overview'); await page.getByText('Archivio connesso').first().waitFor();
const before = requests.length;
await openRecall();
const t0 = Date.now();
await dialog().getByRole('textbox', { name: 'Lotto', exact: true }).fill('L 261204');
await dialog().getByRole('button', { name: 'Cerca' }).click();
await dialog().getByText('RICHIAMO DEL LOTTO L 261204').waitFor();
const found = Date.now() - t0;
for (const text of ['Market PROVA (C0123)', '045 1234567', 'DDT 128 del', 'Bar PROVA (C0200)', '00124 · Treccia PROVA', 'Il conto torna.', 'comprende gli ordini archiviati: SÌ', 'Non è ancora indicato da quando tutte le uscite']) await dialog().locator('.recall-result').getByText(text).first().waitFor();
log(`ricerca 261204 con «L» davanti: 2 articoli, clienti con telefono, conto che torna (${found} ms)`);
await dialog().getByRole('textbox', { name: /Giacenza contata in cella/ }).first().fill('120');
await dialog().getByText('Nel gestionale: 128 CRT. Differenza −8 CRT: da verificare.').waitFor();
await page.screenshot({ path: `${out}/richiamo-1440.png` });
await dialog().locator('.recall-item').first().screenshot({ path: `${out}/richiamo-1440-articolo.png` });
const real = await printAndCheck('richiamo-stampa', ['RICHIAMO DEL LOTTO L 261204', '00123 · Cornetto PROVA · TMC 04/12/2027', 'CHI L’HA RICEVUTO', 'Market PROVA (C0123)', '045 1234567', 'CONTO DEL LOTTO', 'il conto torna', 'Giacenza contata in cella 120 CRT · differenza −8 CRT', 'ANCORA IN MAGAZZINO', 'ORDINI APERTI CHE LO PRENOTANO', 'LAVORAZIONI', 'ALTRI MOVIMENTI', 'Cartoni rotti PROVA', 'Verificato da', 'pag. 1 di']);
const total = Date.now() - t0;
assert.ok(!real.text.includes('SIMULAZIONE'));
assert.ok(total < 5000 || real.ms < 5000, `dalla ricerca alla stampa: ${total} ms`);
log(`stampa del richiamo vero: dalla ricerca alla stampa ${found + real.ms} ms (pulsante → stampa ${real.ms} ms)`);
const recallGets = requests.slice(before).filter(r => r.url.includes('/api/workspace/recall'));
assert.equal(recallGets.length, 1); assert.equal(recallGets[0].method, 'GET');
assert.equal(requests.slice(before).filter(r => r.method === 'POST').length, 0, 'il richiamo non manda POST');
assert.equal((await api()).version, seeded, 'versione del server invariata');
log('una sola GET al richiamo, nessuna POST, versione invariata');

// Simulazione: ora di inizio e di fine sulla stampa; CSV.
await dialog().getByText('Simulazione', { exact: true }).click();
await dialog().getByText(/Simulazione iniziata alle \d{2}:\d{2}/).waitFor();
const [csv] = await Promise.all([page.waitForEvent('download'), dialog().getByRole('button', { name: 'Scarica CSV' }).click()]);
assert.match(csv.suggestedFilename(), /^prima-colazione-richiamo-SIMULAZIONE-261204-\d{4}-\d{2}-\d{2}\.csv$/);
{
  const text = readFileSync(await csv.path(), 'utf8');
  assert.match(text.split('\r\n')[0], /^\uFEFF?"SIMULAZIONE – NON È UN RICHIAMO · inizio \d{2}:\d{2} · fine \d{2}:\d{2}"$/);
}
const sim = await printAndCheck('richiamo-simulazione', ['SIMULAZIONE – NON È UN RICHIAMO · inizio']);
assert.match(sim.text, /inizio \d{2}:\d{2} · fine \d{2}:\d{2}/);
log('simulazione stampata con inizio e fine; CSV scaricato con «SIMULAZIONE» nel nome e in testa');
await page.keyboard.press('Escape');
await dialog().waitFor({ state: 'detached' });
log('Esc chiude la finestra');

// Telefono 390 × 844.
await page.setViewportSize({ width: 390, height: 844 });
await openRecall();
await dialog().getByRole('textbox', { name: 'Lotto', exact: true }).fill('261204');
await dialog().getByRole('combobox', { name: 'Articolo' }).fill(p1.code); // campo che si scrive (15/12/2026)
await dialog().getByRole('combobox', { name: 'Articolo' }).press('Enter');
await dialog().getByRole('button', { name: 'Cerca' }).click();
await dialog().getByText('RICHIAMO DEL LOTTO L 261204').waitFor();
await page.screenshot({ path: `${out}/richiamo-390.png` });
await dialog().locator('.recall-balance').evaluate(el => el.scrollIntoView({ block: 'start' }));
await page.screenshot({ path: `${out}/richiamo-390-conto.png` });
const overflow = await page.evaluate(() => document.querySelector('.recall-modal').scrollWidth - document.querySelector('.recall-modal').clientWidth);
assert.ok(overflow <= 1, `la finestra scorre di lato di ${overflow} px`);
await dialog().getByRole('button', { name: 'Indietro' }).click();
await dialog().waitFor({ state: 'detached' });
await page.setViewportSize({ width: 1440, height: 900 });
log('telefono: risultato leggibile senza scorrimento laterale; «Indietro» chiude');

// Modalità prova: nessuna richiesta al server per il richiamo.
await page.keyboard.press('Control+k');
await page.getByRole('option', { name: /Attiva la modalità prova/ }).click();
await page.locator('.trial-banner').waitFor();
const trialLot = await page.evaluate(() => {
  const st = JSON.parse(localStorage.getItem('prima-colazione-prova-v1'));
  const shipped = new Set(st.orders.flatMap(o => o.documents.flatMap(d => d.quantities.map(q => q.lotId))));
  return st.lots.find(l => shipped.has(l.id)).code;
});
const trialStart = requests.length;
await openRecall();
await dialog().getByText('In prova l’archivio non si legge: solo i dati di questo browser.').first().waitFor();
await dialog().getByRole('textbox', { name: 'Lotto', exact: true }).fill(trialLot);
await dialog().getByRole('button', { name: 'Cerca' }).click();
await dialog().getByText(`RICHIAMO DEL LOTTO L ${trialLot}`).waitFor();
await dialog().getByText('comprende gli ordini archiviati: NO').waitFor();
await page.screenshot({ path: `${out}/richiamo-prova-1440.png` });
await printAndCheck('richiamo-prova', ['MODALITÀ PROVA – NON È UN DOCUMENTO VERO', 'comprende gli ordini archiviati: NO']);
assert.equal(requests.slice(trialStart).filter(r => r.url.includes('/api/workspace/recall')).length, 0, 'in prova nessuna richiesta al richiamo');
assert.equal(requests.slice(trialStart).filter(r => r.method === 'POST').length, 0);
await page.keyboard.press('Escape');
await page.keyboard.press('Control+k');
await page.getByRole('option', { name: /Esci dalla modalità prova/ }).click();
log(`prova: lotto ${trialLot} calcolato nel browser, nessuna richiesta al server, stampa con «MODALITÀ PROVA»`);

assert.deepEqual(errors.filter(e => !/favicon/.test(e)), [], 'errori nella pagina');
await browser.close();
log('fine: nessun errore nella pagina');
