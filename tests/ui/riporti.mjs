/**
 * Riporto al prossimo ordine, le pagine (PR F, pezzo F16; criterio 7 del giudice degli ordini parziali), su un'anteprima
 * LOCALE con l'archivio di prova VUOTO. Solo dati PROVA.
 * 1. Interruttore spento: nessun elenco, nessuna scelta nuova nel nuovo ordine, interruttore «Riporti» spento in Configurazione.
 * 2. Acceso: nuovo ordine con «Parte subito e riporta il resto» (A: 60 in cella, 40 messi da parte); elenco «Riporti in
 *    attesa» con cliente, articolo, quantità, ordine di origine, giorni d'attesa; scheda di A con «messi da parte».
 * 3. Nuovo ordine B dello stesso cliente: riquadro «Già aggiunti dall'ordine … del gg/mm», il riporto entra da solo;
 *    «Togli e annulla» senza motivo si ferma; scheda di B con «riportati dall'ordine».
 * 4. Scheda TeamSystem di B: la nota interna «Riporto dall'ordine …» c'è, ma nessun «Copia» la contiene.
 * 5. «Annulla» con motivo dall'elenco: il riporto sparisce e resta nello storico.
 * 6. Laboratorio: niente elenco e niente righe dei riporti nelle schede.
 * 7. A 1440 e a 390×844: testo nero peso 400, pulsanti e scelte dei riporti di almeno 44 px, niente scorrimento orizzontale;
 *    a 390 l'errore della finestra (motivo di soli spazi) torna in vista dopo «Conferma e prenota» (collaudo F16).
 * Uso: gestionale di prova acceso (strumenti/locale.sh), poi: node tests/ui/riporti.mjs http://127.0.0.1:5208 [cartella foto]
 * La cartella delle foto deve stare fuori dal repository.
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const romeToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const ddmm = romeToday.split('-').slice(1).reverse().join('/');
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { action = await withSheet(base, action);
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'riporti-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue; // un server appena acceso può vedere due volte la stessa richiesta
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');

// Dati PROVA: due articoli (X con 60 in cella, Y con 50), un cliente che ritira, prezzi sul listino 2.
await post({ type: 'product.add', product: { code: 'PROVA-X', name: 'Cornetto albicocca PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
await post({ type: 'product.add', product: { code: 'PROVA-Y', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const [px, py] = s.products;
await post({ type: 'catalog.prices', updatedAt: romeToday, rows: [{ productId: px.id, lists: { '2': 3.2 }, tsUnit: 'CRT' }, { productId: py.id, lists: { '2': 2.5 }, tsUnit: 'CRT' }] });
await post({ type: 'lot.receive', lot: { productId: px.id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 60 } });
await post({ type: 'lot.receive', lot: { productId: py.id, code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 50 } });
await post({ type: 'customer.add', customer: { code: '9301', name: 'Bar Rossi PROVA', delivery: 'ritira', priceList: 2 } });
s = await stateOf();
const customer = s.customers[0];

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'it-IT' });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('dialog', d => d.accept());

/** Testo nero su chiaro e bianco su scuro, peso 400; niente esce a destra (come tests/ui/scheda-teamsystem.mjs). */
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
/** Pulsanti e scelte dentro scope: almeno 44 px di altezza; campi di testo almeno 38 px. */
async function tall(scope, where) {
  // Campi di testo come nel resto del gestionale: almeno 38 px (44 al tocco, regola di globals.css).
  const low = await page.locator(scope).first().evaluate(root => [...root.querySelectorAll('button, summary, .segmented label, input:not([type=radio]):not([type=checkbox])')].filter(x => x.getClientRects().length && x.getBoundingClientRect().height < (x.tagName === 'INPUT' ? 37.5 : 43.5)).map(x => `${x.tagName.toLowerCase()} «${x.textContent.trim().slice(0, 25)}» ${x.getBoundingClientRect().height}`));
  assert.deepEqual(low, [], `${where}: pulsanti di almeno 44 px`);
}
const nav = name => page.getByRole('navigation').getByRole('button', { name }).click();
const panel = () => page.locator('details.carry-panel');
const orderDialog = () => page.locator('.modal').filter({ hasText: 'Conferma e prenota' });
async function pickCustomer() {
  const dlg = orderDialog();
  await dlg.getByRole('combobox', { name: 'Cliente' }).fill('9301');
  await page.getByRole('option', { name: /Bar Rossi PROVA/ }).first().click();
  await dlg.locator('.order-customer .segmented label', { hasText: 'Ritira il cliente' }).click();
}
/** Aspetta che lo stato del server soddisfi la condizione (al massimo 15 s). */
async function until(check, what) {
  for (let i = 0; i < 60; i++) { if (check(await stateOf())) return; await new Promise(r => setTimeout(r, 250)); }
  await page.screenshot({ path: `${out}/riporti-errore.png` });
  throw new Error('Non è successo: ' + what);
}

// ---------- 1. Interruttore spento: niente di nuovo.
await page.goto(base); await page.waitForLoadState('networkidle');
await nav('Ordini');
await page.getByRole('heading', { name: 'Ordini', level: 1 }).waitFor();
assert.equal(await panel().count(), 0, 'spento: nessun elenco dei riporti');
await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
await pickCustomer();
await orderDialog().locator('.order-row select').first().selectOption(px.id);
await orderDialog().locator('.order-row input[type=number]').first().fill('100');
await orderDialog().getByText('Una parte è da produrre').waitFor();
assert.equal(await orderDialog().getByText('Parte subito e riporta il resto').count(), 0, 'spento: niente «riporta il resto»');
assert.equal(await orderDialog().locator('.carry-box').count(), 0, 'spento: nessun riquadro dei riporti');
await orderDialog().getByRole('button', { name: 'Indietro' }).click();
await page.goto(base + '/#settings');
const sw = page.getByRole('switch', { name: 'Riporti al prossimo ordine' });
await sw.waitFor();
assert.equal(await sw.isChecked(), false, 'interruttore «Riporti» spento di base');
log('interruttore spento: nessun elenco, nessuna scelta nuova, «Riporti» spento');

// ---------- 2. Acceso (dalla Configurazione): ordine A con «Parte subito e riporta il resto».
await sw.check();
await page.getByRole('button', { name: /Salva le impostazioni/ }).click();
await until(st => st.carichi?.carryEnabled === true, 'interruttore acceso');
await nav('Ordini');
assert.equal(await panel().count(), 1, 'acceso: elenco visibile anche vuoto');
assert.match(await panel().locator('summary').innerText(), /Riporti in attesa\s*0/);
await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
await pickCustomer();
await orderDialog().locator('.order-row select').first().selectOption(px.id);
await orderDialog().locator('.order-row input[type=number]').first().fill('100');
await orderDialog().getByText('Parte subito e riporta il resto').click();
await page.screenshot({ path: `${out}/riporti-1440-nuovo-ordine-A.png`, fullPage: false });
await orderDialog().getByRole('button', { name: 'Conferma e prenota' }).click();
await until(st => (st.carryovers ?? []).length === 1, 'ordine A con il riporto');
s = await stateOf();
const A = s.orders.find(o => o.customerId === customer.id);
assert.equal(A.lines.reduce((t, l) => t + l.quantity, 0), 60, 'A: 60 in cella');
assert.equal(A.toProduce, undefined, 'A: niente da produrre');
assert.equal(s.carryovers[0].quantity, 40, 'deposito: 40');
assert.equal(s.carryovers[0].price?.unit, 3.2, 'deposito: prezzo di origine');
await orderDialog().waitFor({ state: 'detached' });
await panel().locator('summary').click();
const row = panel().locator('.carry-row').first();
const rowText = await row.innerText();
for (const part of ['9301 · Bar Rossi PROVA', 'PROVA-X · Cornetto albicocca PROVA', '40 CRT', `Dall’ordine del ${ddmm}`, 'in attesa da oggi']) assert.ok(rowText.includes(part), `elenco: «${part}» in «${rowText}»`);
assert.equal(await row.getByRole('button', { name: 'Annulla' }).count(), 1, 'elenco: «Annulla»');
assert.match(await panel().locator('summary').innerText(), /Riporti in attesa\s*1\s*il più vecchio aspetta da oggi/);
const cardA = page.locator('article.oc').filter({ hasText: 'Messi da parte per il prossimo ordine' });
assert.equal(await cardA.count(), 1, 'scheda di A: «messi da parte»');
await typography('main', 'Ordini 1440');
await tall('details.carry-panel', 'elenco 1440');
await page.screenshot({ path: `${out}/riporti-1440-elenco.png`, fullPage: true });
log('A: 60 in cella, 40 messi da parte; elenco con cliente, articolo, quantità, origine e giorni');

// ---------- 3. Ordine B: il riporto entra da solo; «Togli e annulla» vuole il motivo.
await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
await pickCustomer();
const box = orderDialog().locator('.carry-box');
await box.waitFor();
assert.ok((await box.innerText()).includes(`Già aggiunti dall’ordine del ${ddmm}`), 'riquadro: «Già aggiunti dall’ordine … del gg/mm»');
assert.equal(await box.getByRole('radio', { name: 'Aggiungi' }).isChecked(), true, 'di base si aggiunge');
await orderDialog().locator('.order-row select').first().selectOption(py.id);
await orderDialog().locator('.order-row input[type=number]').first().fill('5');
await box.getByText('Togli e annulla').click();
await orderDialog().getByRole('button', { name: 'Conferma e prenota' }).click();
assert.equal((await stateOf()).carryovers.length, 1, 'senza motivo non si salva');
await tall('.carry-box', 'riquadro 1440');
await box.getByText('Aggiungi', { exact: true }).click();
assert.ok((await box.innerText()).includes('Nell’ordine 40 CRT di PROVA-X: 0 in cella, 40 da produrre'), 'riquadro: conto in cella e da produrre');
await orderDialog().getByText('Parte subito quello che c’è').click();
await typography('.modal', 'nuovo ordine 1440');
await page.screenshot({ path: `${out}/riporti-1440-nuovo-ordine-B.png`, fullPage: false });
await orderDialog().getByRole('button', { name: 'Conferma e prenota' }).click();
await until(st => !(st.carryovers ?? []).length, 'riporto uscito dal deposito');
s = await stateOf();
const B = s.orders.find(o => o.customerId === customer.id && o.id !== A.id);
assert.equal(B.carried?.length, 1, 'B: una voce di riporto');
assert.equal(B.carried[0].quantity, 40);
const cardB = page.locator('article.oc').filter({ hasText: 'riportati dall’ordine' });
await cardB.waitFor();
assert.ok((await cardB.innerText()).includes(`Di cui 40 CRT di PROVA-X riportati dall’ordine del ${ddmm}`), 'scheda di B: origine');
log('B: riquadro, riporto entrato da solo, motivo obbligatorio per «Togli e annulla»');

// ---------- 4. Scheda TeamSystem di B: nota interna fuori da ogni «Copia».
await post({ type: 'lot.receive', lot: { productId: px.id, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 40 } });
await post({ type: 'order.prepare', orderId: B.id });
await page.reload(); await page.waitForLoadState('networkidle');
await page.locator('.toolbar').getByRole('button', { name: 'TeamSystem' }).click();
const tsDialog = page.getByRole('dialog', { name: 'TeamSystem' });
const draft = tsDialog.locator('article.ts-draft').filter({ hasText: 'Bar Rossi PROVA' });
await draft.waitFor();
const note = draft.locator('.ts-carry');
assert.equal(await note.count(), 1, 'scheda TeamSystem: nota interna');
const noteText = await note.innerText();
assert.ok(noteText.includes(`Riporto dall’ordine del ${ddmm}: PROVA-X 40 CRT, prezzo di origine 3,20 €`), `nota: ${noteText}`);
assert.ok(noteText.includes('Solo per te, non va nel documento'), 'nota: solo interna');
await note.scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/riporti-1440-teamsystem.png`, fullPage: false });
const copies = draft.getByRole('button', { name: /^Copia/ });
const nCopies = await copies.count();
assert.ok(nCopies > 5, 'ci sono i «Copia»');
for (let i = 0; i < nCopies; i++) {
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await copies.nth(i).click();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  assert.doesNotMatch(text, /riport|Rif\. ns/i, `«Copia» n. ${i + 1}: niente riporto`);
}
log(`scheda TeamSystem: nota interna presente, nessuno dei ${nCopies} «Copia» la contiene`);
await tsDialog.getByRole('button', { name: /Chiudi/ }).first().click();

// ---------- 5. «Annulla» con motivo dall'elenco (un secondo riporto, fatto dall'API).
await post({ type: 'order.create', order: { customerId: customer.id, delivery: 'ritira', lines: [{ productId: py.id, quantity: 50 }], carryRest: true } });
await page.reload(); await page.waitForLoadState('networkidle');
assert.equal((await stateOf()).carryovers.length, 1, 'un riporto da annullare');
await panel().locator('summary').click();
await panel().locator('.carry-row').first().getByRole('button', { name: 'Annulla' }).click();
assert.equal(await panel().getByRole('button', { name: 'Annulla il riporto' }).isDisabled(), true, 'senza motivo il pulsante è spento');
await panel().getByLabel('Perché annulli il riporto?').fill('Il cliente non lo vuole più PROVA');
await tall('details.carry-panel', 'annulla 1440');
await panel().getByRole('button', { name: 'Annulla il riporto' }).click();
await until(st => !(st.carryovers ?? []).length, 'riporto uscito dal deposito');
const hist = await (await fetch(base + '/api/workspace/history?q=' + encodeURIComponent('Riporto annullato'))).json();
assert.ok(hist.items.some(e => e.action === 'carryover.cancel' && e.detail.includes('Motivo: Il cliente non lo vuole più PROVA')), 'storico: annullamento con motivo');
log('«Annulla» con motivo: riporto tolto, nello storico');

// ---------- 6. Laboratorio: niente elenco, niente righe dei riporti.
await post({ type: 'lot.receive', lot: { productId: py.id, code: '261211', expiry: '2027-12-11', area: 'Cella PROVA', quantity: 10 } });
await post({ type: 'order.create', order: { customerId: customer.id, delivery: 'ritira', lines: [{ productId: py.id, quantity: 15 }], carryRest: true } });
await page.route('**/api/workspace', async route => {
  if (route.request().method() !== 'GET') return route.continue();
  const res = await route.fetch(); const body = await res.json();
  await route.fulfill({ response: res, json: { ...body, role: 'laboratorio' } });
});
await page.reload(); await page.waitForLoadState('networkidle');
await nav('Ordini');
await page.locator('article.oc').first().waitFor();
assert.equal(await panel().count(), 0, 'laboratorio: nessun elenco');
assert.equal(await page.locator('.oc-carry').count(), 0, 'laboratorio: niente righe dei riporti');
await page.unroute('**/api/workspace');
log('laboratorio: niente elenco e niente righe dei riporti');

// ---------- 7. 390×844: elenco e riquadro.
await page.setViewportSize({ width: 390, height: 844 });
await page.reload(); await page.waitForLoadState('networkidle');
await page.goto(base + '/#orders');
await panel().locator('summary').click();
await panel().locator('.carry-row').first().waitFor();
await typography('main', 'Ordini 390');
await tall('details.carry-panel', 'elenco 390');
await page.screenshot({ path: `${out}/riporti-390-elenco.png`, fullPage: true });
await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
await pickCustomer();
await orderDialog().locator('.carry-box').waitFor();
await orderDialog().locator('.carry-box').scrollIntoViewIfNeeded();
await typography('.modal', 'nuovo ordine 390');
await tall('.carry-box', 'riquadro 390');
await page.screenshot({ path: `${out}/riporti-390-nuovo-ordine.png`, fullPage: false });
log('390×844: elenco e riquadro senza scorrimento, pulsanti di almeno 44 px');
// Collaudo F16: a telefono l'errore della finestra sta in cima; dopo «Conferma e prenota» (in fondo) deve tornare in vista.
await orderDialog().locator('.order-row select').first().selectOption(py.id);
await orderDialog().locator('.order-row input[type=number]').first().fill('5');
await orderDialog().locator('.carry-box').getByText('Togli e annulla').click();
await orderDialog().getByLabel('Perché lo togli?').first().fill('   ');
{ const wait = orderDialog().getByText(/^Aspetta tutto \(/).first(); if (await wait.count()) await wait.click(); }
const scroller = orderDialog().locator('form > .panel-body');
const waitingBefore = ((await stateOf()).carryovers ?? []).length;
for (const round of [1, 2]) {
  await scroller.evaluate(x => { x.scrollTop = x.scrollHeight; });
  await orderDialog().getByRole('button', { name: 'Conferma e prenota' }).click();
  const alert = orderDialog().locator('.alert-error');
  await alert.waitFor({ timeout: 8000 }).catch(async e => { await page.screenshot({ path: `${out}/riporti-390-errore-mancante.png` }); throw e; });
  await page.waitForFunction(() => { const a = document.querySelector('.modal .alert-error')?.getBoundingClientRect(); const b = document.querySelector('.modal form > .panel-body')?.getBoundingClientRect(); return a && b && a.top >= b.top - 1 && a.bottom <= b.bottom + 1; }, undefined, { timeout: 5000 }).catch(() => undefined);
  const [a, v] = [await alert.boundingBox(), await scroller.boundingBox()];
  assert.ok(a && v && a.y >= v.y - 1 && a.y + a.height <= v.y + v.height + 1, `390: errore della finestra in vista dopo «Conferma» (tocco ${round}): ${JSON.stringify(a)} in ${JSON.stringify(v)}`);
  assert.match(await alert.innerText(), /Scrivi perché togli il riporto/);
}
assert.equal(((await stateOf()).carryovers ?? []).length, waitingBefore, '390: con il motivo di soli spazi non si salva');
await page.screenshot({ path: `${out}/riporti-390-errore-in-vista.png`, fullPage: false });
log('390×844: errore «Scrivi perché togli il riporto» in vista dopo «Conferma e prenota», anche al secondo tocco');

assert.deepEqual(errors, [], 'nessun errore nella console');
await browser.close();
log('riporti: tutto bene');
