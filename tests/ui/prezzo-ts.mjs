/**
 * Prezzo atteso nella scheda TeamSystem e interruttore «Prezzo a TeamSystem» (PR H, pezzo G4, 14/12/2026), su
 * un'anteprima LOCALE con l'archivio di prova VUOTO. Solo dati PROVA.
 * 1. Configurazione › Carichi: «Prezzo a TeamSystem» c'è, spento, con «Solo dopo la prova in TeamSystem».
 * 2. Amministrazione: A e B, stesso cliente, fanno una bozza sola con due righe; nella colonna Prezzo il prezzo atteso
 *    («3,20 €» per il lotto di A; «40 CRT a 3,20 € + 50 CRT a 3,40 €» per quello di B, che ha un riporto), senza «Copia»;
 *    la nota interna del riporto c'è; nessun «Copia» porta un prezzo o un riporto. C, cliente sul listino 1 (senza prezzi):
 *    sotto «3,00 €» l'etichetta gialla «da controllare: il listino del cliente non ha prezzi, è quello predefinito»
 *    (collaudo H, 14/12).
 * 3. Laboratorio: qui non si prova a video (dalla pagina Ordini non apre la finestra TeamSystem e il server gli toglie i
 *    prezzi): la cella senza prezzi «da TeamSystem» è in tests/ts-price.test.ts, il filtro in tests/price-privacy.test.ts.
 * 4. A 1440 e a 390×844: testo nero peso 400, niente scorrimento orizzontale fuori dalla tabella.
 * 6. A 1440 le righe stanno nella finestra: «Copia la riga» si vede senza scorrimento orizzontale (rifiniture del 15/12).
 * 5. Sconti di listino (rifiniture del 15/12), solo nella pagina: C con «10 + 5 %» mostra «3,00 €, sconti di listino 10 + 5 %»
 *    e «10 + 5 %» sta intero su una riga (la cella si fa dalle parti di rowPriceParts, non divide più il testo su « + »).
 * Uso: gestionale di prova acceso (strumenti/locale.sh), poi: node tests/ui/prezzo-ts.mjs http://127.0.0.1:5207 [cartella foto]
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
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'prezzo-ts-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue; // un server appena acceso può vedere due volte la stessa richiesta
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');

// Dati PROVA: X a 3,20 € sul listino 2; A di X 100 (60 in cella, 40 messi da parte); poi X a 3,40 €; B di X 50 + il riporto.
await post({ type: 'product.add', product: { code: 'PROVA-X', name: 'Cornetto albicocca PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const [px] = s.products;
// «Prezzo a TeamSystem» (carichi.tsPriceEnabled) è spento di base (= main): con l'interruttore spento il server rifiuta i
// prezzi del listino (422 «Listino di TeamSystem spento»), quindi per i dati di prova si accende qui; il punto 1 lo
// spegne per guardarlo spento in Configurazione e lo riaccende (collaudo della pila del 17/12/2026).
assert.equal((await stateOf()).carichi?.tsPriceEnabled ?? false, false, '«Prezzo a TeamSystem» spento di base');
await post({ type: 'carichi.update', settings: { carryEnabled: true, tsPriceEnabled: true } });
await post({ type: 'catalog.prices', updatedAt: romeToday, rows: [{ productId: px.id, lists: { '2': 3.2, '5': 3 }, tsUnit: 'CRT' }] });
await post({ type: 'lot.receive', lot: { productId: px.id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 60 } });
await post({ type: 'customer.add', customer: { code: '9301', name: 'Bar Rossi PROVA', delivery: 'ritira', priceList: 2, legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM' } });
s = await stateOf();
const customer = s.customers[0];
await post({ type: 'order.create', order: { customerId: customer.id, delivery: 'ritira', lines: [{ productId: px.id, quantity: 100 }], carryRest: true } });
s = await stateOf();
const A = s.orders.at(-1);
await post({ type: 'order.prepare', orderId: A.id });
await post({ type: 'catalog.prices', updatedAt: romeToday, rows: [{ productId: px.id, lists: { '2': 3.4, '5': 3 }, tsUnit: 'CRT' }] });
await post({ type: 'lot.receive', lot: { productId: px.id, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 90 } });
s = await stateOf();
await post({ type: 'order.create', order: { customerId: customer.id, delivery: 'ritira', lines: [{ productId: px.id, quantity: 50 }], waitAll: true, carry: { take: s.carryovers.map(c => c.id), keep: [], cancel: [] } } });
s = await stateOf();
const B = s.orders.at(-1);
assert.equal(B.carried?.[0]?.quantity, 40, 'B ha preso il riporto');
await post({ type: 'order.prepare', orderId: B.id });
// C: cliente sul listino 1, che non ha prezzi: l'ordine prende il predefinito (5, 3,00 €) «da controllare».
await post({ type: 'lot.receive', lot: { productId: px.id, code: '261211', expiry: '2027-12-11', area: 'Cella PROVA', quantity: 10 } });
await post({ type: 'customer.add', customer: { code: '9302', name: 'Bar Verdi PROVA', delivery: 'ritira', priceList: 1, legalAddress: 'Via Legale 4 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM' } });
s = await stateOf();
await post({ type: 'order.create', order: { customerId: s.customers.find(c => c.code === '9302').id, delivery: 'ritira', lines: [{ productId: px.id, quantity: 10 }], waitAll: false } });
s = await stateOf();
const C = s.orders.at(-1);
assert.equal(C.prices?.[px.id]?.check, true, 'C: listino del cliente da controllare');
await post({ type: 'order.prepare', orderId: C.id });

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'it-IT' });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('dialog', d => d.accept());

/** Testo nero su chiaro e bianco su scuro, peso 400; niente esce a destra (come tests/ui/riporti.mjs). */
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
/** 6. Ogni tabella delle righe sta nella sua finestra: niente scorrimento orizzontale, «Copia la riga» tutto visibile. */
async function rowsFit(where) {
  const extra = await tsDialog().locator('table.ts-rows').evaluateAll(ts => ts.map(t => { const sc = t.closest('.table-scroll'); const b = t.querySelector('td.ts-col-copia button').getBoundingClientRect(); return { over: sc.scrollWidth - sc.clientWidth, cut: Math.max(0, Math.round(b.right - sc.getBoundingClientRect().right)) }; }));
  assert.ok(extra.length > 0 && extra.every(x => x.over <= 1 && x.cut === 0), `${where}: «Copia la riga» dentro la finestra, senza scorrimento ${JSON.stringify(extra)}`);
}
/**
 * 5. C con gli sconti di listino 10 + 5 % (cambiati solo nella risposta del server alla pagina, nessuna scrittura): la cella
 * dice «3,00 €, sconti di listino 10 + 5 %» col suo segno, e «10 + 5 %» sta intero su una riga sola.
 */
async function discountedCell(where) {
  await page.route('**/api/workspace', async r => {
    if (r.request().method() !== 'GET') return r.continue();
    const res = await r.fetch(); const json = await res.json();
    const o = json.state.orders.find(x => x.id === C.id); if (o?.prices?.[px.id]) o.prices[px.id].discounts = [10, 5];
    return r.fulfill({ response: res, json });
  });
  await openTs();
  const draft = tsDialog().locator('article.ts-draft').filter({ hasText: 'Bar Verdi PROVA' });
  const cell = draft.locator('table.ts-rows tbody td.ts-col-prezzo');
  await cell.scrollIntoViewIfNeeded();
  assert.deepEqual(await texts(cell), ['3,00 €, sconti di listino 10 + 5 % da controllare: il listino del cliente non ha prezzi, è quello predefinito'], `${where}: prezzo con gli sconti`);
  const sconti = cell.locator('.ts-price-sconti');
  assert.equal(await sconti.innerText(), '10 + 5 %', `${where}: gli sconti in un pezzo solo`);
  assert.equal(await sconti.evaluate(e => e.getClientRects().length), 1, `${where}: «10 + 5 %» non va a capo`);
  assert.equal(await cell.locator('.ts-price-part').count(), 1, `${where}: una parte sola, niente «+ 5 %» staccato`);
  await draft.locator('[data-sezione="righe"]').screenshot({ path: `${out}/g4-${where}-scheda-prezzo-sconti.png` });
  await typography('.ts-modal', `finestra TeamSystem ${where} con gli sconti`);
  if (where === '1440') await rowsFit('1440 con gli sconti');
  await page.unroute('**/api/workspace');
}
const draftOf = () => tsDialog().locator('article.ts-draft').filter({ hasText: 'Bar Rossi PROVA' });
async function openTs() {
  await page.goto(base + '/#orders'); await page.reload(); await page.waitForLoadState('networkidle'); await page.getByRole('heading', { name: 'Ordini', level: 1 }).waitFor();
  await page.locator('.toolbar').getByRole('button', { name: 'TeamSystem' }).click();
  await tsDialog().waitFor();
}

// ---------- 1. Interruttore spento in Configurazione (spento qui per guardarlo, poi riacceso per il punto 2).
await post({ type: 'carichi.update', settings: { tsPriceEnabled: false } });
await page.goto(base + '/#settings');
const sw = page.getByRole('switch', { name: 'Prezzo a TeamSystem' });
await sw.waitFor();
assert.equal(await sw.isChecked(), false, '«Prezzo a TeamSystem» spento di base');
const help = await page.locator('#carichi-tsprice-help').innerText();
assert.match(help, /^Solo dopo la prova in TeamSystem/, help);
await sw.scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/g4-1440-configurazione.png`, fullPage: false });
log('Configurazione: «Prezzo a TeamSystem» spento, «Solo dopo la prova in TeamSystem»');

await post({ type: 'carichi.update', settings: { tsPriceEnabled: true } });
assert.equal((await stateOf()).carichi?.tsPriceEnabled, true, '«Prezzo a TeamSystem» riacceso per il punto 2');

// ---------- 2. Amministrazione: prezzo atteso nelle righe, nota interna, niente prezzo nei «Copia».
await openTs();
const cellOf = draft => draft.locator('table.ts-rows tbody td.ts-col-prezzo');
/** Testo della cella su una riga sola (a schermo ogni prezzo sta su una sua riga). */
const texts = async loc => (await loc.allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
const dB = draftOf();
await dB.waitFor();
assert.equal(await tsDialog().locator('article.ts-draft').filter({ hasText: 'Bar Rossi PROVA' }).count(), 1, 'A e B nella stessa bozza');
assert.match(await dB.locator('.ts-draft-sub').innerText(), new RegExp(`${A.id.slice(0, 8).toUpperCase()}.*${B.id.slice(0, 8).toUpperCase()}|${B.id.slice(0, 8).toUpperCase()}.*${A.id.slice(0, 8).toUpperCase()}`));
assert.deepEqual(await texts(cellOf(dB)), ['3,20 €', '40 CRT a 3,20 € + 50 CRT a 3,40 €'], 'prezzo atteso: lotto di A, lotto di B con il riporto');
assert.equal(await cellOf(dB).getByRole('button').count(), 0, 'il prezzo non ha «Copia»');
assert.equal(await cellOf(dB).locator('.ts-price-check').count(), 0, 'prezzi freschi: nessun segno');
const dC = tsDialog().locator('article.ts-draft').filter({ hasText: 'Bar Verdi PROVA' });
assert.deepEqual(await texts(cellOf(dC)), ['3,00 € da controllare: il listino del cliente non ha prezzi, è quello predefinito'], 'C: prezzo del predefinito con il segno');
assert.equal(await cellOf(dC).locator('.ts-price-check').innerText(), 'da controllare: il listino del cliente non ha prezzi, è quello predefinito');
await dC.locator('[data-sezione="righe"]').screenshot({ path: `${out}/g4-1440-scheda-prezzo-da-controllare.png` });
assert.match(await dB.locator('.ts-rows-help').innerText(), /Prezzo: Quello scritto è il listino del gestionale, sconti del cliente esclusi; controlla che TeamSystem proponga lo stesso\./);
const note = await dB.locator('.ts-carry').innerText();
assert.ok(note.includes(`Riporto dall’ordine del ${ddmm}: PROVA-X 40 CRT, prezzo di origine 3,20 €; verifica lo sconto del cliente in TeamSystem.`), note);
assert.equal(await dB.locator('.ts-carry li').count(), 1, 'una nota sola: solo il riporto di B');
for (const d of [dB, dC]) {
  const copies = d.getByRole('button', { name: /^Copia/ }); const n = await copies.count();
  assert.ok(n > 5, 'ci sono i «Copia»');
  for (let i = 0; i < n; i++) {
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await copies.nth(i).click();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    assert.doesNotMatch(text, /riport|Rif\. ns|€|3,00|3,20|3,40|verifica lo sconto|da controllare/i, `«Copia» n. ${i + 1}: niente prezzo e niente riporto`);
  }
}
await dB.locator('[data-sezione="righe"]').screenshot({ path: `${out}/g4-1440-scheda-prezzo.png` });
await dB.locator('.ts-carry').screenshot({ path: `${out}/g4-1440-nota-interna.png` });
await typography('.ts-modal', 'finestra TeamSystem 1440');
await rowsFit('1440');
log('amministrazione: una bozza per A e B, «3,20 €» e «40 CRT a 3,20 € + 50 CRT a 3,40 €» senza «Copia», nota interna, nessun «Copia» con prezzo o riporto; C sul listino 1: «3,00 €» con «da controllare»');
await discountedCell('1440');
log('1440: «3,00 €, sconti di listino 10 + 5 %», «10 + 5 %» intero su una riga; «Copia la riga» dentro la finestra');

// ---------- 4. Telefono.
await page.setViewportSize({ width: 390, height: 844 });
await openTs();
await cellOf(draftOf()).nth(1).scrollIntoViewIfNeeded();
assert.deepEqual(await texts(cellOf(draftOf()).nth(1)), ['40 CRT a 3,20 € + 50 CRT a 3,40 €']);
await draftOf().locator('[data-sezione="righe"]').screenshot({ path: `${out}/g4-390-scheda-prezzo.png` });
const cC = tsDialog().locator('article.ts-draft').filter({ hasText: 'Bar Verdi PROVA' }).locator('table.ts-rows tbody td.ts-col-prezzo');
await cC.scrollIntoViewIfNeeded();
await tsDialog().locator('article.ts-draft').filter({ hasText: 'Bar Verdi PROVA' }).locator('[data-sezione="righe"]').screenshot({ path: `${out}/g4-390-scheda-prezzo-da-controllare.png` });
await typography('.ts-modal', 'finestra TeamSystem 390');
log('390×844: prezzo leggibile, testo nero 400, niente scorrimento orizzontale');
await discountedCell('390');
log('390×844: «10 + 5 %» intero su una riga');
await page.setViewportSize({ width: 1440, height: 900 });

assert.deepEqual(errors, [], 'nessun errore nella console');
await browser.close();
log('prezzo-ts: tutto a posto');
