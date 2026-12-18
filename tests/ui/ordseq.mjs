/**
 * File degli ordini per TeamSystem (ORDSEQ, pezzo F12 del flusso completo, 14/12/2026), su un'anteprima LOCALE con
 * l'archivio di prova VUOTO. Solo dati PROVA.
 * 1. Configurazione › Carichi: «File degli ordini per TeamSystem (ORDSEQ), in prova» c'è, spento, con «Solo dopo il Test
 *    con Teo».
 * 2. Interruttore spento: nella finestra TeamSystem nessun pulsante del file degli ordini (nessun file).
 * 3. Interruttore acceso: il pulsante c'è. Senza la conferma del carico (prima dell'unione con F1) è spento, con il motivo
 *    in «Fuori dal file degli ordini»; con la conferma scarica ORDSEQ.TXT (record di 1013 caratteri, mai «riport») e
 *    l'ordine risulta passato con il file ORDSEQ.
 * 4. A 1440 e a 390×844: testo nero peso 400, niente scorrimento orizzontale.
 * Uso: gestionale di prova acceso (strumenti/locale.sh), poi: node tests/ui/ordseq.mjs http://127.0.0.1:5204 [cartella foto]
 * La cartella delle foto deve stare fuori dal repository.
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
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
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'ordseq-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue; // un server appena acceso può vedere due volte la stessa richiesta
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');

/** Partita IVA di prova con la cifra di controllo (come trialVat di lib/trial.ts). */
const vat = body10 => body10 + ((10 - [...body10].reduce((t, c, i) => { let d = Number(c); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } return t + d; }, 0) % 10) % 10);

// Dati PROVA: un articolo in cartoni, un lotto, un cliente che ritira con partita IVA e codice uguale a TeamSystem, un ordine pronto.
await post({ type: 'product.add', product: { code: 'PROVA-X', name: 'Cornetto albicocca PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const [px] = s.products;
await post({ type: 'carichi.update', settings: { tsCustomerCode: true } });
await post({ type: 'lot.receive', lot: { productId: px.id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 60 } });
await post({ type: 'customer.add', customer: { code: '9301', name: 'Bar Rossi PROVA', delivery: 'ritira', vatNumber: vat('9000000077'), legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM' } });
s = await stateOf();
await post({ type: 'order.create', order: { customerId: s.customers[0].id, delivery: 'ritira', lines: [{ productId: px.id, quantity: 40 }], waitAll: true } });
s = await stateOf();
const A = s.orders.at(-1);
await post({ type: 'order.prepare', orderId: A.id });

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'it-IT', acceptDownloads: true });
let page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('dialog', d => d.accept());

/** Testo nero su chiaro e bianco su scuro, peso 400; niente esce a destra (come tests/ui/prezzo-ts.mjs). */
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
const tsDialog = () => page.getByRole('dialog', { name: 'TeamSystem' });
const ordseqButton = () => tsDialog().getByRole('button', { name: 'Scarica il file degli ordini (ORDSEQ)' });
async function openTs() {
  await page.goto(base + '/#orders'); await page.reload(); await page.waitForLoadState('networkidle'); await page.getByRole('heading', { name: 'Ordini', level: 1 }).waitFor();
  await page.locator('.toolbar').getByRole('button', { name: 'TeamSystem' }).click();
  await tsDialog().waitFor();
  await tsDialog().locator('article.ts-draft').first().waitFor();
}

// ---------- 1. Interruttore spento in Configurazione.
await page.goto(base + '/#settings');
const sw = page.getByRole('switch', { name: 'File degli ordini per TeamSystem (ORDSEQ), in prova' });
await sw.waitFor();
assert.equal(await sw.isChecked(), false, '«File degli ordini per TeamSystem (ORDSEQ)» spento di base');
const help = await page.locator('#carichi-ordseq-help').innerText();
assert.match(help, /^Solo dopo la prova in TeamSystem/, help);
await sw.scrollIntoViewIfNeeded();
await page.locator('.carichi-settings-switches').screenshot({ path: `${out}/f12-1440-configurazione.png` });
log('Configurazione: «File degli ordini per TeamSystem (ORDSEQ), in prova» spento, «Solo dopo la prova in TeamSystem»');

// ---------- 2. Spento: nessun pulsante, nessun file.
await openTs();
assert.equal(await ordseqButton().count(), 0, 'spento: nessun pulsante del file degli ordini');
assert.equal(await tsDialog().locator('.ts-file-ordseq').count(), 0, 'spento: nessun riquadro del file degli ordini');
log('spento: nella finestra TeamSystem nessun pulsante del file degli ordini');

// ---------- 3. Acceso.
await post({ type: 'carichi.update', settings: { ordseqEnabled: true } });
await openTs();
await ordseqButton().waitFor();
const confirmed = Boolean((await stateOf()).orders.find(o => o.id === A.id).prepared?.confirm);
const note = await tsDialog().locator('#ts-ordseq-note').innerText();
if (!confirmed) {
  assert.equal(await ordseqButton().isDisabled(), true, 'senza la conferma del carico il pulsante è spento');
  assert.match(note, /^Nessun documento scelto può andare nel file degli ordini: servono il carico confermato dal magazzino/, note);
  const fuori = tsDialog().locator('.ts-file-ordseq details').filter({ hasText: 'Fuori dal file degli ordini' });
  await fuori.locator('summary').click();
  assert.match(await fuori.innerText(), /Bar Rossi PROVA: Manca la conferma del carico/);
  log('acceso, carico non confermato: pulsante spento, motivo «Manca la conferma del carico»');
} else {
  assert.equal(note, '1 documento nel file ORDSEQ.TXT.');
  // Foto e tipografia prima del file: passato l'ordine, la scheda esce da «Da passare» e il riquadro si chiude (unione finale).
  await tsDialog().locator('.ts-file-ordseq').screenshot({ path: `${out}/f12-1440-finestra.png` });
  await typography('.ts-modal', 'finestra TeamSystem 1440');
  const [download] = await Promise.all([page.waitForEvent('download'), ordseqButton().click()]);
  assert.equal(download.suggestedFilename(), 'ORDSEQ.TXT');
  const text = readFileSync(await download.path(), 'latin1');
  const rows = text.split('\r\n'); assert.equal(rows.pop(), '');
  assert.ok(rows.length >= 2 && rows.every(r => r.length === 1013), 'record di 1013 caratteri');
  assert.doesNotMatch(text, /riport|Rif\.\s*ns/i);
  assert.equal((await stateOf()).orders.find(o => o.id === A.id).ts?.via, 'ordseq');
  log('acceso, carico confermato: ORDSEQ.TXT scaricato, record di 1013 caratteri, ordine passato con il file ORDSEQ');
  // Un secondo ordine pronto, così al telefono la finestra ha di nuovo una scheda con il pulsante.
  await post({ type: 'order.create', order: { customerId: s.customers[0].id, delivery: 'ritira', lines: [{ productId: px.id, quantity: 10 }], waitAll: true } });
  await post({ type: 'order.prepare', orderId: (await stateOf()).orders.at(-1).id });
}
if (!confirmed) {
  await tsDialog().locator('.ts-file-ordseq').screenshot({ path: `${out}/f12-1440-finestra.png` });
  await typography('.ts-modal', 'finestra TeamSystem 1440');
}

// ---------- 4. Telefono (tocco: i pulsanti diventano alti 44 px con «pointer: coarse»).
await page.close();
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'it-IT', isMobile: true, hasTouch: true });
page = await phone.newPage();
page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(base + '/#settings');
await page.getByRole('switch', { name: 'File degli ordini per TeamSystem (ORDSEQ), in prova' }).scrollIntoViewIfNeeded();
await typography('.carichi-settings', 'Configurazione 390');
{
  await openTs();
  await ordseqButton().scrollIntoViewIfNeeded();
  const box = await ordseqButton().boundingBox();
  assert.ok(box && box.height >= 44, `pulsante alto almeno 44 px a telefono (${box?.height})`);
  await tsDialog().locator('.ts-file-ordseq').screenshot({ path: `${out}/f12-390-finestra.png` });
  await typography('.ts-modal', 'finestra TeamSystem 390');
}
log('390×844 al tocco: pulsante di 44 px, testo nero 400, niente scorrimento orizzontale');

assert.deepEqual(errors, [], 'nessun errore nella console');
await browser.close();
log('ordseq: tutto a posto');
