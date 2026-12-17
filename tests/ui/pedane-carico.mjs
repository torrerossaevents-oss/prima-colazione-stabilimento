/**
 * P6 (17/12/2026) · carico guidato a video, su un'anteprima LOCALE. Solo dati PROVA (cella dei casi G, architetto.md v3.1).
 * Prepara l'archivio con un ripristino (interruttore acceso) e controlla:
 * - Foglio di carico in stampa (Chromium, A4): titolo «Foglio di carico», codice del foglio in Code128 letto dalla pagina
 *   (leggi-codice.mjs), «lotto ___ cartoni ___» per pedana, pagine e fondo dentro la loro altezza;
 * - caso 26: «Ci sono differenze» parte dai cartoni letti al carico (30, non i 54 del foglio) con l'avviso «vince la carta»;
 * - Cella su WebKit 810×1080 (iPad) con la pistola finta:
 *   G14 bis: …0031 letta doppia e poi di nuovo → «già caricata», ordine completo, nessuna scheda della pedana in cella;
 *   G10: «Non la trovo» → la pedana va «da cercare» nel gestionale e la scheda propone la successiva;
 *   FERMO (lotto bloccato) con la proposta → c'è «Non la trovo»; nessuna pedana giusta → FERMO «chiama l'ufficio».
 * Uso: node tests/ui/pedane-carico.mjs http://127.0.0.1:5249 [cartella delle foto, fuori dal repository]
 *      (variabile PISTOLA = percorso di pistola-finta.mjs e LEGGI_CODICE = percorso di leggi-codice.mjs, strumenti della squadra)
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { initialState, orderSheetCode } from '../../lib/domain.ts';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const require = createRequire(import.meta.url);
const pw = require('playwright');
const tool = (env, file) => pathToFileURL(process.env[env] || `C:/Users/Utente/Squadra/strumenti/magazzino/${file}`).href;
const { leggi } = await import(tool('PISTOLA', 'pistola-finta.mjs'));
const { leggiPagina } = await import(tool('LEGGI_CODICE', 'leggi-codice.mjs'));
const log = (...a) => console.log('✓', ...a);

const P31 = 'P2612150031', P32 = 'P2612150032', P07 = 'P2612150007', P41 = 'P2612150041', P50 = 'P2612150050';
const L1 = 'lot-l1', L2 = 'lot-l2', L3 = 'lot-l3';

/** La cella dei casi G (come tests/pallets-load.test.ts, cellaG) con …0032 L1 34 a LA04 e l'ordine 140 già in parte caricato. */
function cella() {
  const s = initialState();
  s.products.push(
    { id: 'px', code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
    { id: 'py', code: 'Y-PROVA', name: 'Treccia PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
  );
  const lot = (id, productId, code, expiry, blocked = 0) => ({ id, productId, code, expiry, area: 'cella', quantity: 500, blocked });
  s.lots.push(lot(L1, 'px', '261201', '2027-12-01'), lot(L2, 'px', '261210', '2027-12-10'), lot(L3, 'px', '261203', '2027-12-03', 500), lot('lot-y', 'py', '261205', '2027-12-05'));
  s.customers = [{ id: 'c-rossi', code: '9101', name: 'Rossi PROVA', minResidualPercent: 70, active: true, addresses: [] }];
  const order = (id, customer, lines, extra = {}) => ({ id, customer, destination: 'Via Prova', status: 'reserved', lines: lines.map(([lotId, quantity]) => ({ lotId, quantity, shipped: 0 })), documents: [], ...extra });
  s.orders.push(order('125', 'Rossi PROVA', [[L1, 54]], { customerId: 'c-rossi' }), order('130', 'Bianchi PROVA', [[L1, 54]]), order('140', 'Verdi PROVA', [[L2, 54]]));
  s.palletCfg = { on: true, seq: 100, blank: 20 };
  const P = (c, r, l) => ({ c, s: 'c', r, l, d: '2026-12-14' });
  s.pallets = [
    P(P31, [[L1, 54]], 'LA03'), P(P07, [[L1, 24]], 'LB01'), P(P32, [[L1, 34]], 'LA04'), P(P50, [[L3, 54]], 'LC02'),
    { c: P41, s: 'k', r: [[L2, 30]], o: '140', d: '2026-12-14' }, { c: 'P2612150091', s: 'b', r: [] },
  ];
  return s;
}

const api = async () => (await (await fetch(base + '/api/workspace')).json());
const pallet = async c => (await api()).state.pallets.find(p => p.c === c);
// 1. Archivio di prova: ripristino di un backup con la cella dei casi G.
const state = cella();
{
  const backup = await (await fetch(base + '/api/workspace/backup')).json();
  const ws = backup.data.workspace ?? (backup.data.workspace = { version: 1, payload: '', updated_at: new Date().toISOString(), last_request_id: null });
  ws.version = Math.max(1, ws.version); ws.payload = JSON.stringify(state);
  backup.digest = createHash('sha256').update(JSON.stringify(backup.data)).digest('hex');
  const r = await fetch(base + '/api/workspace/backup', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(backup) });
  assert.equal(r.status, 200, 'ripristino dell’archivio di prova: ' + (await r.text()).slice(0, 200));
  log('archivio di prova ripristinato (interruttore acceso, cella dei casi G)');
}
const sheet = id => orderSheetCode(state.orders.find(o => o.id === id));

const errors = [];
const watch = page => { page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); };

// 2. Ufficio (Chromium): Foglio di carico in stampa e conferma riempita dalle letture.
{
  const browser = await pw.chromium.launch({ args: ['--lang=it-IT'] });
  const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 900 } });
  watch(page);
  await page.addInitScript(() => { window.print = () => {}; });
  const card = id => page.locator('article.oc', { hasText: 'Ordine ' + id }).first();
  await page.goto(base + '/#orders'); await page.waitForLoadState('networkidle');
  const all = page.getByRole('button', { name: 'Mostra tutti' }); if (await all.count()) await all.click();
  await card('125').getByRole('button', { name: 'Foglio di preparazione' }).click();
  await page.locator('.pick-print .cell-page').first().waitFor({ state: 'attached' });
  await page.emulateMedia({ media: 'print' }); await page.setViewportSize({ width: 794, height: 1123 });
  const head = page.locator('.pick-print [data-testid="foglio-di-carico"]');
  assert.equal(await head.count(), 1, 'un solo blocco «Foglio di carico» nella COPIA CELLA');
  assert.match(await head.innerText(), /Foglio di carico/);
  const codes = await leggiPagina(page, { selettore: '.pick-print .cell-load-code' });
  assert.ok(codes.some(c => c.testo === sheet('125') || c.text === sheet('125')), `Code128 letto dalla pagina: ${JSON.stringify(codes)} (atteso ${sheet('125')})`);
  log(`Foglio di carico: titolo e Code128 «${sheet('125')}» letto dalla pagina in stampa`);
  const rows = await page.locator('.pick-print .cf-pallet .cf-pallet-rows').allInnerTexts();
  assert.ok(rows.length > 0 && rows.every(t => /^lotto _+ cartoni _+$/.test(t.trim())), `righe per pedana: ${JSON.stringify(rows)}`);
  const bad = await page.evaluate(() => [...document.querySelectorAll('.pick-print .pick-page, .pick-print .cell-foot, .pick-print .cf-pallet, .pick-print .cell-load, .pick-print .cell-row')]
    .filter(el => el.scrollHeight > el.clientHeight + 1).map(el => `${el.className}: ${el.scrollHeight} > ${el.clientHeight}`));
  assert.deepEqual(bad, [], 'tutto dentro la sua altezza');
  await page.locator('.pick-print .cell-page').first().screenshot({ path: `${out}/foglio-di-carico-PROVA.png` });
  log(`righe per pedana «lotto ___ cartoni ___» (${rows.length}), pagina e fondo dentro`);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.locator('.pick-print').waitFor({ state: 'detached' });
  await page.emulateMedia({ media: 'screen' }); await page.setViewportSize({ width: 1440, height: 900 });

  // Caso 26: ordine 140, foglio 54 cartoni L2, letti al carico 30 (…0041 in uscita).
  await card('140').getByRole('button', { name: 'Conferma il carico' }).click();
  const dialog = page.getByRole('dialog').last();
  await dialog.getByRole('heading', { name: /^Conferma del carico – Uscita \d$/ }).waitFor();
  await dialog.locator('input[name="sheetCode"]').fill(sheet('140'));
  await dialog.getByRole('button', { name: /Ci sono differenze/ }).click();
  assert.equal(await dialog.locator(`input[name="pq-${L2}"]`).inputValue(), '30', 'riga riempita con i cartoni letti al carico');
  await dialog.getByTestId('conferma-dalle-letture').waitFor();
  assert.match(await dialog.getByTestId('conferma-dalle-letture').innerText(), /vince la carta/);
  await dialog.locator(`input[name="pq-${L2}"]`).fill('54');
  assert.equal(await dialog.locator(`input[name="pq-${L2}"]`).inputValue(), '54', 'la carta vince: si cambia a mano');
  await page.screenshot({ path: `${out}/conferma-dalle-letture-PROVA.png` });
  log('caso 26: «Ci sono differenze» parte da 30 cartoni letti, con l’avviso; si cambia a mano');
  await browser.close();
}

// 3. Cella sull'iPad (WebKit 810×1080) con la pistola finta.
{
  const browser = await pw.webkit.launch();
  const ctx = await browser.newContext({ viewport: { width: 810, height: 1080 }, hasTouch: true, locale: 'it-IT', timezoneId: 'Europe/Rome' });
  const page = await ctx.newPage();
  watch(page);
  const posts = []; page.on('request', q => { if (q.method() === 'POST' && q.url().endsWith('/api/workspace')) posts.push(JSON.parse(q.postData()).action); });
  const refused = []; page.on('response', async q => { if (q.request().method() === 'POST' && q.url().endsWith('/api/workspace') && q.status() >= 400) refused.push(`${q.status()} ${(await q.text()).slice(0, 160)}`); });
  await page.goto(base + '/#cella');
  await page.getByRole('button', { name: 'Tocca per iniziare' }).tap();
  const field = page.getByLabel('Tocca qui per leggere');
  const idle = () => page.getByTestId('cella-coda').filter({ hasText: 'Tutto mandato' }).waitFor({ timeout: 15_000 });
  const scan = async (code, opts) => { await field.focus(); await leggi(page, code, opts); await page.waitForTimeout(300); await idle(); };
  const title = () => page.getByTestId('cella-titolo').innerText();
  const dopo = () => page.getByTestId('cella-dopo').innerText();
  const bips = () => page.evaluate(() => window.__cella?.bips ?? []);
  const loads = () => posts.filter(a => a.type === 'pallet.load');

  // G14 bis (difetto 3 del collaudo): Foglio 125, …0031 con lettura doppia, poi di nuovo.
  await scan(sheet('125'));
  assert.equal(await title(), 'Vai al posto LA03, pedana …0031');
  await scan(P31, { errore: 'doppia' });
  assert.equal((await pallet(P31)).s, 'k'); assert.equal((await pallet(P31)).o, '125');
  assert.equal(loads().length, 1, 'una sola azione Carica con la lettura doppia');
  assert.match(await title(), /…0031 già caricata/);
  await scan(P31);
  assert.match(await title(), /…0031 già caricata/);
  assert.equal(await page.getByTestId('cella-numero').count(), 0, 'nessuna scheda della pedana in cella');
  assert.equal(await page.getByRole('button', { name: 'Non è così' }).count(), 0);
  assert.match(await dopo(), /Ordine completo/);
  assert.doesNotMatch(await dopo(), /Leggi dove metti/);
  assert.equal(loads().length, 1, 'nessuna seconda azione');
  await page.screenshot({ path: `${out}/cella-gia-caricata-PROVA.png` });
  log('G14 bis: …0031 doppia e riletta → «già caricata», Ordine completo, un solo Carica, nessun gesto aperto');

  // G10 (difetto 2 del collaudo): Foglio 130 → …0032; «Non la trovo» → da cercare, proposta …0007.
  await scan(sheet('130'));
  assert.equal(await title(), 'Vai al posto LA04, pedana …0032');
  await page.getByRole('button', { name: 'Non la trovo' }).tap(); await page.waitForTimeout(300); await idle();
  assert.equal((await pallet(P32)).why, 'da cercare', '…0032 da cercare nel gestionale');
  assert.equal(await title(), 'Vai al posto LB01, pedana …0007');
  const missing = loads().filter(a => a.missing === true);
  assert.equal(missing.length, 1); assert.equal(missing[0].code, P32); assert.equal(missing[0].read?.why, 'Non la trovo');
  await page.screenshot({ path: `${out}/cella-non-la-trovo-PROVA.png` });
  log('G10: «Non la trovo» su …0032 → da cercare, proposta …0007, lettura nello stesso salvataggio');

  // FERMO con la proposta: c'è «Non la trovo»; senza altre pedane → FERMO «chiama l'ufficio».
  await scan(P50);
  assert.equal((await bips()).at(-1), 3);
  assert.equal(await page.getByTestId('cella-card').getAttribute('data-kind'), 'fermo');
  // Collaudo di chiusura, difetto 1: il motivo del FERMO deve leggersi (mai rosso su rosso).
  const fermoColori = await page.evaluate(() => ({ fondo: getComputedStyle(document.querySelector('[data-testid="cella-card"]')).backgroundColor, titolo: getComputedStyle(document.querySelector('[data-testid="cella-titolo"]')).color }));
  assert.equal(fermoColori.titolo, 'rgb(255, 255, 255)', 'motivo del FERMO bianco sul rosso: ' + JSON.stringify(fermoColori));
  assert.notEqual(fermoColori.titolo, fermoColori.fondo);
  await page.getByRole('button', { name: 'Non la trovo' }).tap(); await page.waitForTimeout(300); await idle();
  assert.equal((await pallet(P07)).why, 'da cercare');
  assert.match(await title(), /Nessuna pedana giusta in cella: chiama l’ufficio/);
  assert.equal((await bips()).at(-1), 3);
  assert.equal((await pallet(P50)).s, 'c', 'il lotto bloccato resta in cella');
  await page.screenshot({ path: `${out}/cella-fermo-chiama-ufficio-PROVA.png` });
  log('FERMO: «Non la trovo» anche sulla scheda rossa; nessuna pedana giusta → FERMO «chiama l’ufficio»');
  assert.deepEqual(refused, [], 'nessun salvataggio rifiutato');
  await browser.close();
}
assert.deepEqual(errors, [], 'nessun errore nella console');
log('pedane-carico: tutto verde');
