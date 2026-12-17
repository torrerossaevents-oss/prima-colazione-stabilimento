/**
 * P10b (17/12/2026) · camion con le pedane lette e «Stampa per il reparto», su un'anteprima LOCALE con archivio di prova
 * VUOTO. Solo dati PROVA. Criterio C13: un carico di 2 ordini sul «Furgone PROVA 1» (8 posti, 2 affiancate).
 * - Archivio: ripristino di uno stato costruito con le regole vere (tests/helpers/carichi-prova.ts): Bianchi fermata 1
 *   (108 cartoni, 2 pedane), Rossi fermata 2 (54 cartoni, 1 pedana); interruttore acceso, 3 pedane PROVA in cella.
 * - Cella sull'iPad (WebKit 810×1080) con la pistola finta: Foglio di carico Rossi, pedana …0003 → «Porta …0003 al
 *   camion: n. 1 · fila 1, destra»; Foglio di carico Bianchi, …0001 → «n. 2 · fila 1, sinistra», poi riletta DOPPIA →
 *   una sola azione; …0002 letta TAGLIATA → 2 bip, niente entra; poi buona → «n. 3 · fila 2, destra».
 * - Carichi sul PC (Chromium 1280): nei numeri del camion le ultime 4 cifre (n. 1 = 0003, n. 2 = 0001, n. 3 = 0002),
 *   «…0001 letta» per chi legge lo schermo; tasto «Stampa per il reparto» con accanto «Dopo: Porta i fogli in reparto».
 * - Stampa: Fogli di carico in ordine di carico (Rossi, poi Bianchi), poi il Foglio del camion con gli stessi numeri e
 *   le stesse 4 cifre dello schermo; il Code128 di ogni Foglio di carico letto in stampa; PDF A4 salvato.
 * - Fermate scambiate dopo il carico: nessuna pedana letta sul disegno e avviso «Piano cambiato dopo il carico».
 * Uso: node tests/ui/stampa-reparto.mjs http://127.0.0.1:5252 [cartella delle foto, fuori dal repository]
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { orderSheetCode } from '../../lib/domain.ts';
import { act, base as baseState, customer, lastOrder, lotId, newOrder, vehicleId } from '../helpers/carichi-prova.ts';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const require = createRequire(import.meta.url);
const pw = require('playwright');
const log = (...a) => console.log('✓', ...a);
const VIETATE = /(?<![\p{L}\p{N}])(unisci|dividi|accorpa|trasferisci|prelievo|picking|unità|strati|prendi|STOP|FERMA|dato incerto|foglio del mezzo|foglio di preparazione)(?![\p{L}\p{N}])/iu;
const api = async () => (await (await fetch(base + '/api/workspace')).json());
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const yymmdd = today.slice(2).replaceAll('-', '');
const P = k => `P${yymmdd}000${k}`;

// 1. Archivio di prova: stato costruito con le regole vere, poi interruttore acceso e 3 pedane in cella.
let bianchi, rossi;
{
  let s = baseState();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 108]], { date: today }); bianchi = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 54]], { date: today }); rossi = lastOrder(s);
  s = act(s, { type: 'load.plan', day: today, entries: [{ orderId: bianchi, vehicleId: van, stop: 1 }, { orderId: rossi, vehicleId: van, stop: 2 }] });
  assert.ok(customer(s, '8101'));
  s.palletCfg = { on: true, seq: 3, blank: 0 };
  s.pallets = [
    { c: P(1), s: 'c', r: [[lotId(s, '261204'), 54]], l: 'LA01', d: today },
    { c: P(2), s: 'c', r: [[lotId(s, '261204'), 54]], l: 'LA02', d: today },
    { c: P(3), s: 'c', r: [[lotId(s, '261207'), 54]], l: 'LA03', d: today },
  ];
  const backup = await (await fetch(base + '/api/workspace/backup')).json();
  const ws = backup.data.workspace ?? (backup.data.workspace = { version: 1, payload: '', updated_at: new Date().toISOString(), last_request_id: null });
  ws.version = Math.max(1, ws.version);
  ws.payload = JSON.stringify(s);
  backup.digest = createHash('sha256').update(JSON.stringify(backup.data)).digest('hex');
  const res = await fetch(base + '/api/workspace/backup', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(backup) });
  assert.equal(res.status, 200, await res.text());
  log(`archivio di prova: 2 ordini sul Furgone PROVA 1 (giorno ${today}), interruttore acceso, 3 pedane PROVA in cella`);
}
const state = async () => (await api()).state;
const sheetOf = async id => orderSheetCode((await state()).orders.find(o => o.id === id));

// 2. Cella sull'iPad (WebKit) con la pistola finta.
const { apri, chiudi } = await import('file:///C:/Users/Utente/Squadra/strumenti/magazzino/ipad.mjs');
const { leggi } = await import('file:///C:/Users/Utente/Squadra/strumenti/magazzino/pistola-finta.mjs');
const ipad = await apri('ipad-verticale', { motore: 'webkit' });
assert.equal(ipad.motore, 'webkit');
const cella = ipad.page;
const errors = []; cella.on('pageerror', e => errors.push('cella: ' + e.message));
const loads = [];
cella.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/api/workspace')) { const a = JSON.parse(req.postData()).action; if (a.type === 'pallet.load') loads.push(a); } });
await cella.goto(base + '/#cella');
await cella.getByRole('button', { name: 'Tocca per iniziare' }).waitFor({ timeout: 90_000 });
await cella.getByRole('button', { name: 'Tocca per iniziare' }).tap();
await cella.waitForTimeout(600);
const input = cella.getByLabel('Tocca qui per leggere');
const bips = () => cella.evaluate(() => window.__cella?.bips ?? []);
const dopo = () => cella.getByTestId('cella-dopo').innerText();
const idle = () => cella.getByTestId('cella-coda').filter({ hasText: 'Tutto mandato' }).waitFor({ timeout: 20_000 });
async function scan(code, errore) { await input.focus(); await leggi(cella, code, errore ? { errore } : {}); await cella.waitForTimeout(400); }

await scan(await sheetOf(rossi));
assert.match(await dopo(), /…0003/, 'la Cella manda alla pedana di Rossi');
await scan(P(3));
await idle();
assert.equal((await bips()).at(-1), 1);
assert.match(await dopo(), /Porta …0003 al camion: n\. 1 · fila 1, destra/);
await cella.screenshot({ path: `${out}/cella-porta-al-camion-n1.png` });
log('Cella: Rossi …0003 → «Porta …0003 al camion: n. 1 · fila 1, destra»');

await scan(await sheetOf(bianchi));
const before = loads.length;
await scan(P(1));
await idle();
assert.match(await dopo(), /Porta …0001 al camion: n\. 2 · fila 1, sinistra/);
// La pistola rilegge la stessa pedana (lettura doppia): nessuna seconda azione (G14), la Cella manda alla prossima.
await scan(P(1), 'doppia');
await idle();
assert.equal(loads.length - before, 1, 'lettura doppia: una sola azione di carico');
// Il gesto riaperto dalla rilettura si chiude rileggendo il Foglio di carico: la Cella torna alla prossima pedana.
await scan(await sheetOf(bianchi));
assert.match(await dopo(), /…0002/);
log('…0001 → «n. 2 · fila 1, sinistra»; riletta doppia: un solo Carica; riletto il Foglio di carico, la Cella manda a …0002');

await scan(P(2), 'tagliata');
assert.equal((await bips()).at(-1), 2, 'tagliata: 2 bip');
await idle();
assert.equal((await state()).pallets.find(p => p.c === P(2)).s, 'c', 'tagliata: niente entra');
await scan(P(2));
await idle();
assert.match(await dopo(), /Porta …0002 al camion: n\. 3 · fila 2, destra/);
assert.match(await dopo(), /Ordine completo/);
await cella.screenshot({ path: `${out}/cella-porta-al-camion-n3.png` });
log('pistola finta, lettura tagliata di …0002: 2 bip, niente entra; poi buona: «n. 3 · fila 2, destra»');
{
  const s = await state();
  assert.deepEqual(s.pallets.filter(p => p.s === 'k').map(p => [p.c, p.o]).sort(), [[P(1), bianchi], [P(2), bianchi], [P(3), rossi]].sort());
}
await chiudi(ipad);

// 3. Carichi sul PC dell'ufficio (Chromium 1280): pedane lette nei numeri del camion e tasto per il reparto.
const browser = await pw.chromium.launch({ args: ['--lang=it-IT'] });
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 900 } });
page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(base + '/#loads'); await page.reload();
await page.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor();
const truck = page.locator('.loads-truck', { has: page.getByRole('heading', { name: 'Furgone PROVA 1' }) });
await truck.waitFor();
const screen = await truck.locator('.truck-slots .truck-slot').evaluateAll(x => x.map(e => [Number(e.dataset.n), e.textContent, e.dataset.read ?? '']));
assert.deepEqual(screen.slice(0, 3), [[1, '0003', '0003'], [2, '0001', '0001'], [3, '0002', '0002']], JSON.stringify(screen));
assert.deepEqual(screen.slice(3).map(x => x[2]), ['', '', '', '', ''], 'nessuna altra pedana letta');
const aria = await truck.locator('.truck-slots').getAttribute('aria-label');
assert.match(aria, /camion n\. 2: fermata 1, Market PROVA Bianchi · …0001 letta/);
assert.match(aria, /camion n\. 1: fermata 2, Bar PROVA Rossi · …0003 letta/);
assert.doesNotMatch(aria, /posto/);
assert.match(await truck.locator('.truck-count').innerText(), /destra e sinistra guardando dalle porte/);
const button = truck.getByRole('button', { name: 'Stampa per il reparto' });
assert.equal(await button.count(), 1, 'un solo tasto per il camion');
assert.equal(await truck.locator('.truck-reparto').innerText().then(t => t.includes('Dopo: Porta i fogli in reparto')), true);
assert.equal(VIETATE.test(await truck.innerText()), false, 'nessuna parola vietata');
await truck.screenshot({ path: `${out}/carichi-camion-pedane-lette.png` });
log('Carichi: n. 1 = 0003, n. 2 = 0001, n. 3 = 0002; «…0001 letta»; tasto «Stampa per il reparto» con «Dopo:»');

for (const [w, h] of [[390, 844], [810, 1080]]) {
  await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(200);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(wide <= 0, `${w} px: scorrimento orizzontale di ${wide} px`);
  await truck.screenshot({ path: `${out}/carichi-camion-${w}.png` });
}
await page.setViewportSize({ width: 1280, height: 900 });
log('390 e 810 px senza scorrimento orizzontale');

// 4. Stampa per il reparto: Fogli di carico in ordine di carico, poi il Foglio del camion.
await page.evaluate(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
await button.click();
await page.waitForFunction(() => window.__prints === 1);
const print = page.locator('.pick-print[data-kind="carichi-reparto"]');
await print.waitFor({ state: 'attached' });
const order = await print.locator('.cell-page, .pick-page:not(.cell-page):not(.vsheet-page), .vsheet-page').evaluateAll(x => x.map(p => (p.classList.contains('vsheet-page') ? 'camion' : p.classList.contains('cell-page') ? 'cella' : 'ufficio') + ':' + (p.innerText.match(/Market PROVA Bianchi|Bar PROVA Rossi|FURGONE PROVA 1/i)?.[0] ?? '?')));
const firstBianchi = order.findIndex(x => /Bianchi/.test(x)); const lastRossi = order.findLastIndex(x => /Rossi/.test(x)); const firstTruck = order.findIndex(x => x.startsWith('camion'));
assert.ok(order.length >= 5 && lastRossi < firstBianchi && firstTruck > order.findLastIndex(x => /Bianchi/.test(x)), order.join(' | '));
assert.equal(order.filter(x => x.startsWith('cella')).length, 2, 'un Foglio di carico (COPIA CELLA) per ordine: ' + order.join(' | '));
const sheet = await print.locator('.vsheet-slot').evaluateAll(x => x.map(e => [Number(e.dataset.n), e.dataset.read ?? '']));
assert.deepEqual(sheet.slice(0, 3), [[1, '0003'], [2, '0001'], [3, '0002']], 'Foglio del camion: stesse 4 cifre dello schermo');
const printText = await print.innerText();
assert.ok(printText.includes('FOGLIO DEL CAMION · PIANO'));
// Parole vietate: si controllano nel Foglio del camion; il Foglio di carico è pick-sheet.tsx così com'è (non di P10b) e la
// sua parola fuori vocabolario si scrive nel resoconto.
const truckText = await print.locator('.vsheet-page').evaluateAll(x => x.map(p => p.innerText).join('\n'));
assert.equal(VIETATE.test(truckText), false, 'nessuna parola vietata nel Foglio del camion');
const pickWord = printText.match(VIETATE)?.[0];
if (pickWord) console.log(`! nel Foglio di carico (pick-sheet.tsx, non di P10b) c'è la parola «${pickWord}»`);
log('stampa per il reparto: ' + order.join(' → '));

await page.setViewportSize({ width: 794, height: 1123 }); await page.emulateMedia({ media: 'print' });
// Collaudo P10b, difetto 3: ogni Foglio di carico della stampa ha il codice del foglio in Code128 (pick-sheet di P6), letto
// davvero dall'immagine della pagina in stampa con leggi-codice (strumenti della squadra, fuori dal repository).
{
  const { leggiImmagine } = await import('file:///C:/Users/Utente/Squadra/strumenti/magazzino/leggi-codice.mjs');
  const pages = print.locator('.cell-page'); const read = [];
  for (let i = 0; i < await pages.count(); i++) read.push(...(await leggiImmagine(await pages.nth(i).screenshot())).filter(c => /128/.test(c.formato)).map(c => c.testo));
  const want = [await sheetOf(rossi), await sheetOf(bianchi)];
  for (const code of want) assert.ok(read.includes(code), `Code128 del Foglio di carico ${code} letto in stampa (letti: ${read.join(', ') || 'nessuno'})`);
  log(`Code128 dei Fogli di carico letti in stampa: ${want.join(', ')}`);
}
await page.pdf({ path: `${out}/stampa-per-il-reparto.pdf`, preferCSSPageSize: true, printBackground: false });
await page.emulateMedia({ media: 'screen' });
log('PDF A4 «Stampa per il reparto» salvato');

// 5. Collaudo P10b, difetto 1: le fermate si scambiano DOPO il carico. Niente pedane lette su numeri che non sono i loro
// (prima: …0003 al n. 4 mentre è al n. 1) e avviso rosso in Carichi con le pedane già sul camion.
{
  const w = await api();
  const van = w.state.vehicles.find(v => v.name === 'Furgone PROVA 1').id;
  const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action: { type: 'load.plan', day: today, entries: [{ orderId: bianchi, vehicleId: van, stop: 2 }, { orderId: rossi, vehicleId: van, stop: 1 }] }, expectedVersion: w.version, requestId: crypto.randomUUID() }) });
  assert.equal(res.status, 200, await res.text());
  await page.reload(); await page.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor(); await truck.waitFor();
  const warn = truck.getByTestId('camion-piano-cambiato');
  await warn.waitFor();
  assert.match(await warn.innerText(), /^Piano cambiato dopo il carico: …0003, …0001, …0002 sono già sul camion e i numeri non sono più sicuri\. Controlla il camion con il magazziniere\.$/);
  const after = await truck.locator('.truck-slots .truck-slot').evaluateAll(x => x.map(e => e.dataset.read ?? ''));
  assert.deepEqual([...new Set(after)], [''], 'nessuna pedana letta disegnata dopo il cambio: ' + JSON.stringify(after));
  assert.equal(VIETATE.test(await truck.innerText()), false, 'nessuna parola vietata');
  await truck.screenshot({ path: `${out}/carichi-piano-cambiato.png` });
  log('fermate scambiate dopo il carico: nessun numero sbagliato, avviso «Piano cambiato dopo il carico: … Controlla il camion con il magazziniere.»');
}

assert.deepEqual(errors, [], errors.join('\n'));
await browser.close();
log('fine: nessun errore nella pagina');
