/**
 * Flusso completo, pezzo F8c (progetto v3/v4, R5, caso 20): nella pagina Magazzino › Giacenze e lotti › Per prodotto,
 * sotto l'articolo, la riga «in cella, già venduta, parte il gg/mm – cliente, documento» delle uscite con «Parte più
 * tardi» in cella. Su un gestionale LOCALE con archivio di prova VUOTO, solo dati PROVA. Si prova:
 * - DDT 812 (consegniamo noi, due articoli) e fattura accompagnatoria 45 (ritira): una riga per lotto sotto il suo articolo;
 * - i presenti dell'articolo restano quelli già scaricati (la riga dice «fuori dai presenti»);
 * - «Parte più tardi» sul camion: nessuna riga;
 * - dopo «Non parte più» la riga di quel documento sparisce, le altre restano;
 * - 1440 px e 390×844: niente scorrimento orizzontale della pagina, riga leggibile per intero, testo nero peso 400.
 * Uso: gestionale di prova acceso e vuoto, poi: node tests/ui/giacenze.mjs http://127.0.0.1:5211 <cartella fuori dal repo>
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-giacenze-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { action = await withSheet(base, action);
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'giacenze-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue;
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');

const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const plus = days => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const dm = day => day.split('-').reverse().join('/').slice(0, 5);
const dmy = day => day.split('-').reverse().join('/');

// Dati PROVA. 00123: 261204 (200), 261205 (100). 00124: 261206 (100). Un mezzo.
for (const [code, name] of [['00123', 'Cornetto vuoto PROVA'], ['00124', 'Cornetto albicocca PROVA']]) await post({ type: 'product.add', product: { code, name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const pid = code => s.products.find(p => p.code === code).id;
for (const [p, code, expiry, quantity] of [['00123', '261204', '2027-12-04', 200], ['00123', '261205', '2027-12-05', 100], ['00124', '261206', '2027-12-06', 100]])
  await post({ type: 'lot.receive', lot: { productId: pid(p), code, expiry, area: 'Cella PROVA', quantity } });
await post({ type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }] } });
await post({ type: 'customer.add', customer: { code: '8103', name: 'Forno PROVA Verdi', delivery: 'ritira', addresses: [] } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03' } });
s = await stateOf();
const lot = code => s.lots.find(l => l.code === code).id;
const M1 = s.vehicles[0].id;
const newOrder = async (code, lines) => { const c = s.customers.find(x => x.code === code); await post({ type: 'order.create', order: { customerId: c.id, delivery: c.delivery, ...(c.addresses.length ? { deliveryAddressId: c.addresses[0].id } : {}), lines: lines.map(([l, quantity]) => ({ lotId: lot(l), quantity })) } }); return (await stateOf()).orders.at(-1).id; };
/** Pronto con le pedane, passato a TeamSystem, numero: la merce si scarica al numero (F6). */
const departed = async (id, kind, number, rows, noi) => {
  await post({ type: 'order.prepare', orderId: id, load: { pallets: [{ k: 'mista', r: rows.map(([l, q]) => [lot(l), q]) }], ...(noi ? { vehicleId: M1 } : {}), epalOut: 1 } });
  await post({ type: 'ts.send', groups: [{ orderIds: [id], kind }] });
  const o = (await stateOf()).orders.find(x => x.id === id);
  await post({ type: 'ts.issue', entries: [{ ref: o.ts.ref, number, date: today }], source: 'mano' });
  assert.equal((await stateOf()).orders.find(x => x.id === id).status, 'dispatched', `ordine ${number} partito al numero`);
};
const A = await newOrder('8101', [['261204', 54], ['261206', 10]]);
await departed(A, 'DDT', '812', [['261204', 54], ['261206', 10]], true);
const B = await newOrder('8103', [['261205', 30]]);
await departed(B, 'FA', '45', [['261205', 30]], false);
const C = await newOrder('8101', [['261206', 5]]);
await departed(C, 'DDT', '814', [['261206', 5]], true);
const later = (orderId, day, where) => post({ type: 'order.notLeft', orderId, n: 1, mode: 'later', day, where, reason: 'Ritiro rimandato (prova)' });
await later(A, plus(5), 'cella');
await later(B, plus(3), 'cella');
await later(C, plus(2), 'camion');

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/409|Conflict/.test(m.text())) errors.push(m.text()); });
const openStock = async () => {
  // Stessa pagina con solo l'ancora: goto non ricarica, quindi si ricarica a mano (stato nuovo dal server).
  await page.goto(base + '/#inventory'); await page.reload(); await page.waitForLoadState('networkidle');
  await page.getByRole('tab', { name: /^Giacenze e lotti/ }).click();
  await page.getByRole('button', { name: 'Per prodotto', exact: true }).click();
  await page.locator('table.stock-table').waitFor();
};
const productRow = code => page.locator('tr.stock-row', { hasText: code + ' · ' });
const lateLines = () => page.locator('tr.stock-late li');
/** Testo nero 400, riga dentro lo schermo, nessuno scorrimento orizzontale della pagina. */
async function look(where) {
  const report = await page.evaluate(() => {
    const bad = []; const wide = [];
    for (const li of document.querySelectorAll('tr.stock-late li')) {
      for (const el of li.querySelectorAll('span:not(.sr-only)')) { const st = getComputedStyle(el); if (st.fontWeight !== '400' || st.color !== 'rgb(0, 0, 0)') bad.push(`«${el.textContent.slice(0, 30)}» ${st.color} w${st.fontWeight}`); }
      const wrap = li.closest('.table-wrap').getBoundingClientRect(); const r = li.getBoundingClientRect();
      // Riga leggibile per intero senza scorrere la tabella di lato: dentro la finestra e dentro il riquadro della tabella.
      if (r.right > Math.min(window.innerWidth, wrap.right) + 1 || r.left < Math.max(0, wrap.left) - 1) wide.push(`${Math.round(r.left)}–${Math.round(r.right)} su ${window.innerWidth}`);
    }
    return { bad, wide, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  assert.deepEqual(report.bad, [], `${where}: testo nero peso 400`);
  assert.deepEqual(report.wide, [], `${where}: riga leggibile senza scorrere di lato`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale della pagina`);
}

// 1. 1440 px: righe sotto l'articolo giusto, presenti invariati, niente riga per il camion.
await openStock();
const rowsText = async () => (await lateLines().allTextContents()).map(t => t.replace(/\s+/g, ' ').trim());
const want = [
  `in cella, già venduta, parte il ${dm(plus(3))} – Forno PROVA Verdi, fattura accompagnatoria 45 del ${dmy(today)}: 30 CRT del lotto 261205, fuori dai presenti.`,
  `in cella, già venduta, parte il ${dm(plus(5))} – Market PROVA Bianchi, DDT 812 del ${dmy(today)}: 54 CRT del lotto 261204, fuori dai presenti.`,
  `in cella, già venduta, parte il ${dm(plus(5))} – Market PROVA Bianchi, DDT 812 del ${dmy(today)}: 10 CRT del lotto 261206, fuori dai presenti.`,
];
assert.deepEqual(await rowsText(), want);
// Ogni riga sta subito sotto il suo articolo.
const under = async code => (await productRow(code).locator('xpath=following-sibling::tr[1]').innerText()).replace(/\s+/g, ' ');
assert.match(await under('00123'), /Forno PROVA Verdi.*lotto 261205.*Market PROVA Bianchi.*lotto 261204/);
assert.match(await under('00124'), /DDT 812 .*lotto 261206/);
assert.doesNotMatch(await page.locator('table.stock-table').innerText(), /DDT 814/, 'sul camion: nessuna riga');
assert.equal((await productRow('00123').locator('td[data-label="Presenti"]').innerText()).trim(), '216 CRT', 'presenti = già scaricati (300 − 54 − 30)');
assert.equal((await productRow('00124').locator('td[data-label="Presenti"]').innerText()).trim(), '85 CRT');
await look('1440');
await page.locator('.panel', { has: page.locator('table.stock-table') }).screenshot({ path: `${out}/giacenze-1440.png` });
log('1440: tre righe «in cella, già venduta» sotto il loro articolo, presenti invariati, niente riga per il camion');

// 2. 390×844.
await page.setViewportSize({ width: 390, height: 844 });
await openStock();
assert.deepEqual(await rowsText(), want);
await look('390');
await page.locator('.panel', { has: page.locator('table.stock-table') }).screenshot({ path: `${out}/giacenze-390.png` });
log('390×844: righe leggibili per intero, niente scorrimento orizzontale, testo nero peso 400');

// 3. «Non parte più» sulla fattura 45: la sua riga sparisce, quelle del DDT 812 restano.
await post({ type: 'order.notLeft', orderId: B, n: 1, mode: 'never', reason: 'Il cliente non ritira più (prova)' });
await openStock();
assert.deepEqual(await rowsText(), want.slice(1));
assert.equal((await productRow('00123').locator('td[data-label="Presenti"]').innerText()).trim(), '246 CRT', 'lo storno torna nel lotto (bloccato)');
await page.locator('.panel', { has: page.locator('table.stock-table') }).screenshot({ path: `${out}/giacenze-non-parte-piu-390.png` });
log('«Non parte più»: la riga della fattura 45 sparisce, le altre restano');

assert.deepEqual(errors, [], 'nessun errore nella pagina');
await browser.close();
console.log('TUTTO VERDE');
