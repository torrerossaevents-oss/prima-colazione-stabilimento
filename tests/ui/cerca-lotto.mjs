/**
 * Cerca il lotto con le pedane (pezzo P8, C6 e C14), nel browser, SOLO su un gestionale di prova locale e in modalità
 * prova (dati inventati, nessuna scrittura sul server). Uso: gestionale di prova acceso, poi
 *   node tests/ui/cerca-lotto.mjs http://127.0.0.1:5250 [cartella delle schermate]
 * Controlla: un solo ingresso, il tasto fisso «Cerca il lotto» in alto a destra in ogni pagina (nessuna scheda in
 * Carichi, niente in Ctrl K); con le pedane accese le pedane partite («pedana mista 2 di 3», altri lotti), quelle ancora
 * qui (posto, ultima lettura) e il caso 32 («Da controllare: pedane non lette», mai «in cella»), cronometrato dal tasto
 * all'avviso (C14, meno di 2 minuti); a pedane spente niente tasto fisso, «Richiamo di un lotto» da Carichi e nessuna
 * sezione Pedane (come f585c06, revisione #89 M8); 1280 e 390 px senza
 * scorrimento di lato; testo nero 400; a 375, 390 e 414 px la barra in alto con il tasto intero sulla prima riga, anche
 * con i cartellini. Richiede Playwright (NODE_PATH verso il Playwright globale). Non è in npm test.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-cerca-lotto-output';
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(base)) throw new Error('Solo un gestionale di prova locale (127.0.0.1 o localhost).');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const versionBefore = (await (await fetch(base + '/api/workspace')).json()).version;

const browser = await chromium.launch({ args: ['--lang=it-IT'] });
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const requests = []; page.on('request', r => requests.push({ method: r.method(), url: r.url() }));
const dialog = () => page.getByRole('dialog', { name: 'Cerca il lotto' });
const findButton = () => page.locator('header.topbar').getByRole('button', { name: 'Cerca il lotto' });

// Modalità prova: si accende da Configurazione; poi le pedane PROVA si scrivono nei dati di prova del browser.
await page.goto(base + '/#settings');
await page.getByRole('button', { name: 'Attiva la modalità prova' }).click();
await page.locator('.trial-chip').waitFor();

/** Pedane PROVA sui dati di prova: lotto A partito su una mista (2 di 3) e ancora in cella; lotto B con unione non letta. */
const lots = await page.evaluate(() => {
  const key = 'prima-colazione-prova-v1';
  const s = JSON.parse(localStorage.getItem(key));
  const shipped = new Map();
  for (const o of s.orders) for (const d of o.documents ?? []) for (const q of d.quantities ?? []) if (q.quantity > 0) { if (!shipped.has(q.lotId)) shipped.set(q.lotId, o); }
  const lotOf = id => s.lots.find(l => l.id === id);
  // Lotto A partito (con giacenza); lotto B con un altro codice, in magazzino (lo stesso codice può stare su più articoli).
  const a = [...shipped.keys()].find(id => lotOf(id) && lotOf(id).quantity > 0);
  const b = s.lots.find(l => l.quantity > 0 && l.code !== lotOf(a).code).id;
  const oa = shipped.get(a);
  const other = s.lots.find(l => l.id !== a && l.id !== b && l.code !== lotOf(a).code && l.code !== lotOf(b).code);
  const stockB = lotOf(b).quantity;
  s.palletCfg = { on: true, seq: 60, blank: 20 };
  s.pallets = [
    { c: 'P2612150031', s: 'x', r: [[other.id, 20]], o: oa.id, d: '2026-12-15' },
    { c: 'P2612150032', s: 'x', r: [[a, 24], [other.id, 10]], o: oa.id, d: '2026-12-15' },
    { c: 'P2612150033', s: 'x', r: [[other.id, 30]], o: oa.id, d: '2026-12-15' },
    { c: 'P2612150041', s: 'c', r: [[a, Math.min(20, lotOf(a).quantity)]], l: 'LA03', u: '2026-12-15T09:30:00.000Z' },
    // Lotto B: in cella sulle pedane più cartoni di quanti ne ha il magazzino (unione non letta, caso 32).
    { c: 'P2612150007', s: 'c', r: [[b, stockB + 24]], l: 'LA05', u: '2026-12-10T08:00:00.000Z' },
  ];
  localStorage.setItem(key, JSON.stringify(s));
  return { a: lotOf(a).code, b: lotOf(b).code, other: other.code };
});
await page.reload();
await page.locator('.trial-chip').waitFor();
log(`dati di prova con pedane: lotto A ${lots.a}, lotto B ${lots.b}`);

// Un solo ingresso: tasto fisso in alto a destra in ogni pagina; niente scheda in Carichi, niente in Ctrl K.
for (const view of ['overview', 'inventory', 'orders', 'loads', 'production', 'history', 'settings']) {
  await page.goto(base + '/#' + view);
  await findButton().waitFor();
  const box = await findButton().boundingBox();
  assert.ok(box.x + box.width > 1280 - 260 && box.y < 80, `${view}: il tasto sta in alto a destra (${Math.round(box.x)}, ${Math.round(box.y)})`);
}
await page.goto(base + '/#loads');
assert.equal(await page.getByRole('tab', { name: /Richiamo/ }).count(), 0, 'Carichi: nessuna scheda del richiamo');
assert.equal(await page.getByRole('button', { name: /Richiamo di un lotto/ }).count(), 0, 'nessun altro tasto del richiamo');
await page.keyboard.press('Control+k');
await page.getByRole('dialog', { name: 'Cerca o vai a' }).waitFor();
await page.keyboard.type('richiamo');
assert.equal(await page.getByRole('option', { name: /Richiamo di un lotto|Cerca il lotto/ }).count(), 0, 'Ctrl K: nessun ingresso del richiamo');
await page.keyboard.press('Escape');
log('un solo ingresso: il tasto fisso in 7 pagine; niente scheda, niente Ctrl K');

async function searchLot(code) {
  if (!(await dialog().isVisible())) { await findButton().click(); await dialog().waitFor(); }
  await dialog().getByRole('textbox', { name: 'Lotto' }).fill(code);
  await dialog().getByRole('button', { name: 'Cerca' }).click();
  const visual = dialog().locator('[data-lot-visual]').first();
  await visual.waitFor();
  return visual;
}
async function layout(label) {
  const overflow = await dialog().evaluate(el => { const b = el.querySelector('.recall-body') ?? el; return b.scrollWidth - b.clientWidth; });
  assert.ok(overflow <= 1, `${label}: scorre di lato di ${overflow} px`);
  const bad = await dialog().locator('.recall-body').evaluate(el => [...el.querySelectorAll('[data-lot-pallets] h4, [data-lot-pallets] h5, [data-lot-pallets] p, [data-lot-pallets] li')].map(n => getComputedStyle(n)).filter(st => st.color !== 'rgb(0, 0, 0)' || st.fontWeight !== '400').length);
  assert.equal(bad, 0, `${label}: testo non nero 400`);
}

for (const [width, height] of [[1280, 900], [390, 844]]) {
  await page.setViewportSize({ width, height });
  await page.goto(base + '/#orders');
  // C14: dal tasto all'avviso del caso 32, cronometrato.
  const t0 = Date.now();
  await findButton().click();
  const vb = await searchLot(lots.b);
  const check = dialog().locator('[data-check="pedane-non-lette"]').first();
  await check.waitFor();
  const ms = Date.now() - t0;
  assert.ok(ms < 120_000, `C14: ${ms} ms`);
  const text = await check.innerText();
  assert.ok(text.includes(`${lots.b}: Da controllare: pedane non lette`), `${width}: titolo del caso 32`);
  assert.ok(text.includes('…0007'), `${width}: elenco con la pedana non letta`);
  const pallets = await dialog().locator('[data-lot-pallets]', { has: page.locator('[data-check]') }).first().innerText();
  assert.ok(!/Ancora qui/.test(pallets), `${width}: mai «in cella» per il lotto B`);
  assert.ok(!/dato incerto/i.test(pallets), `${width}: niente «dato incerto»`);
  await layout(`${width} lotto B`);
  await check.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${out}/cerca-lotto-${width}-caso32.png` });
  log(`${width}: caso 32 in ${ms} ms dal tasto all'avviso`);

  const va = await searchLot(lots.a);
  const sectionA = dialog().locator('[data-lot-pallets]', { hasText: '…0032' });
  await sectionA.waitFor();
  const pa = await sectionA.innerText();
  assert.match(pa, /pedana mista 2 di 3 \(…0032\), 24 cartoni; sulla stessa pedana /, `${width}: caso 19`);
  assert.ok(pa.includes(lots.other), `${width}: l'altro lotto sulla stessa pedana`);
  assert.match(pa, /Pedana …0041, posto LA03, \d+ cartoni?, ultima lettura 15\/12 alle 10:30/, `${width}: caso 20`);
  await layout(`${width} lotto A`);
  await sectionA.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${out}/cerca-lotto-${width}-casi-19-20.png` });
  log(`${width}: casi 19 e 20 (mista 2 di 3, posto e ultima lettura)`);
  await dialog().getByRole('button', { name: 'Indietro' }).click();
}

// Telefono (collaudo P8 del 17/12/2026): a 375-414 px il tasto «Cerca il lotto» resta intero, in alto a destra, nessuno
// scorrimento di lato e nessun tasto a icona schiacciato, anche con i cartellini «Salvato alle…» e «Connessione…»
// (fuori dalla prova compaiono nel primo secondo di carico e dopo ogni salvataggio: qui si aggiungono finti).
async function topbar(label) {
  const m = await page.evaluate(() => {
    const bar = document.querySelector('header.topbar');
    const find = bar.querySelector('.find-lot');
    const f = find.getBoundingClientRect();
    const icons = [...bar.querySelectorAll('.icon-button, .topbar-search')].filter(e => getComputedStyle(e).display !== 'none').map(e => Math.round(e.getBoundingClientRect().width));
    return { over: document.documentElement.scrollWidth - innerWidth, left: f.left, right: f.right, top: f.top, clipped: find.scrollWidth - find.clientWidth, text: find.innerText.trim(), icons, menuTop: bar.querySelector('.mobile-menu').getBoundingClientRect().top, width: innerWidth };
  });
  assert.ok(m.over <= 0, `${label}: la pagina scorre di lato di ${m.over} px`);
  assert.ok(m.left >= 0 && m.right <= m.width, `${label}: tasto fuori dallo schermo (${Math.round(m.left)}-${Math.round(m.right)} su ${m.width})`);
  assert.equal(m.text, 'Cerca il lotto', `${label}: testo del tasto`);
  assert.ok(m.clipped <= 0, `${label}: testo del tasto tagliato di ${m.clipped} px`);
  assert.ok(m.icons.every(w => w >= 34), `${label}: tasti a icona schiacciati (${m.icons.join(', ')} px)`);
  assert.ok(Math.abs(m.top - m.menuTop) <= 8, `${label}: il tasto non è sulla prima riga della barra`);
}
for (const width of [375, 390, 414]) {
  await page.setViewportSize({ width, height: 812 });
  for (const view of ['overview', 'inventory', 'orders']) {
    await page.goto(base + '/#' + view);
    await page.locator('header.topbar .find-lot').waitFor();
    await topbar(`${width} ${view} in prova`);
  }
  await page.evaluate(() => {
    const right = document.querySelector('.topbar-right');
    for (const [cls, text] of [['chip amber connection-chip', 'Connessione…'], ['chip green', 'Salvato alle 11:35']]) { const s = document.createElement('span'); s.className = cls; s.textContent = text; right.prepend(s); }
  });
  await topbar(`${width} overview con «Salvato alle» e «Connessione…»`);
  if (width === 375) await page.screenshot({ path: `${out}/cerca-lotto-375-barra.png`, clip: { x: 0, y: 0, width: 375, height: 140 } });
  await page.reload();
  await page.locator('.trial-chip').waitFor();
  log(`${width}: tasto «Cerca il lotto» intero, nessuno scorrimento di lato, anche con due cartellini`);
}

// Interruttore spento: nessuna sezione Pedane, la vista resta quella di P0.
await page.setViewportSize({ width: 1280, height: 900 });
await page.evaluate(() => { const key = 'prima-colazione-prova-v1'; const s = JSON.parse(localStorage.getItem(key)); s.palletCfg = { ...s.palletCfg, on: false }; localStorage.setItem(key, JSON.stringify(s)); });
await page.reload();
await page.locator('.trial-chip').waitFor();
// Revisione #89 (M8): a spento la pagina è quella di f585c06: niente tasto fisso, il richiamo si apre da Carichi.
assert.equal(await findButton().count(), 0, 'spento: niente tasto fisso «Cerca il lotto»');
await page.goto(base + '/#loads'); await page.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor();
await page.getByRole('button', { name: 'Richiamo di un lotto' }).first().click();
const oldDialog = page.getByRole('dialog', { name: 'Richiamo di un lotto' });
await oldDialog.waitFor();
await oldDialog.getByRole('textbox', { name: 'Lotto' }).fill(lots.b);
await oldDialog.getByRole('button', { name: 'Cerca', exact: true }).click();
await oldDialog.locator('.recall-table, .recall-empty, .recall-balance-title').first().waitFor();
assert.equal(await oldDialog.locator('[data-lot-pallets], [data-lot-visual]').count(), 0, 'spento: nessuna sezione Pedane, nessun disegno');
await page.screenshot({ path: `${out}/cerca-lotto-spento.png` });
log('interruttore spento: niente tasto fisso, «Richiamo di un lotto» da Carichi, nessuna sezione Pedane');

assert.equal(requests.filter(r => r.url.includes('/api/workspace/recall')).length, 0, 'in prova nessuna richiesta al richiamo');
assert.equal((await (await fetch(base + '/api/workspace')).json()).version, versionBefore, 'archivio di prova non toccato');
assert.deepEqual(errors, [], 'errori nella pagina');
await browser.close();
log('PROVA superata');
