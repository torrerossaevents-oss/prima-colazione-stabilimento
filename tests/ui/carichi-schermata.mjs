/**
 * Carichi 9/9 (11/12/2026), schermata «Carichi del giorno», on a LOCAL preview with an EMPTY test database. Only PROVA data:
 * 2 vehicles and 6 customers. Menu «Carichi» and Ctrl K; Oggi/Domani; move a stop and put a customer on another vehicle,
 * «Salva il piano» = one single POST; a second page saves first → conflict notice, draft kept; print of the load (fake
 * window.print) and «Piano cambiato dopo la stampa» after a saved move; document state and the right main button;
 * no periodic request of its own (60 s with the page still); 390, 820, 1024, 1280, 1440 px without horizontal scroll;
 * buttons ≥ 44 px on touch; typography (black 400, white 400 only in the vehicle head); in trial no request to /api/ (not even
 * the 15 s re-read). Tomorrow (collaudo giro 1): 10 pallets on 8 slots, 2 outside with a red border and «Troppo pieno»;
 * a stop put on the other vehicle, the arrow on that same stop, «Salva il piano» = one POST. Heading counts the draft.
 * Usage: npm run dev (other terminal), then: node tests/ui/carichi-schermata.mjs http://127.0.0.1:5173 [outDir]
 * outDir must be outside the repository. CARICHI_ATTESA_MS changes the 60 s still-page wait (only to try the script).
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-smoke-output';
const STILL_MS = Number(process.env.CARICHI_ATTESA_MS || 60_000);
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { action = await withSheet(base, action);
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'carichi-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue;
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'test database must start empty');
const romeToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Dati PROVA: due articoli, due mezzi, sei clienti; oggi 4 consegne (3 sul Furgone 1, una da assegnare), un ritiro; uno senza giorno.
await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
await post({ type: 'product.add', product: { code: '00124', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const [p1, p2] = s.products;
await post({ type: 'lot.receive', lot: { productId: p1.id, code: '261201', expiry: '2099-12-01', area: 'Cella PROVA', quantity: 900 } });
await post({ type: 'lot.receive', lot: { productId: p2.id, code: '261202', expiry: '2099-12-02', area: 'Cella PROVA', quantity: 900 } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 2', plate: 'PROVA02', slots: 6, atpClass: 'FRC', atpExpiry: '2099-12' } });
const people = [['9101', 'Market Bianchi PROVA', 'Via PROVA 1, Verona'], ['9102', 'Bar Rossi PROVA', 'Via PROVA 2, Verona'], ['9103', 'Forno Verdi PROVA', 'Via PROVA 3, Verona'], ['9104', 'Hotel Blu PROVA', 'Via PROVA 4, Verona'], ['9105', 'Pasticceria Neri PROVA', 'Via PROVA 5, Verona'], ['9106', 'Panificio Gialli PROVA', '']];
for (const [code, name, address] of people) await post({ type: 'customer.add', customer: { code, name, delivery: address ? 'noi' : 'ritira', addresses: address ? [{ address }] : [] } });
s = await stateOf();
const c = code => s.customers.find(x => x.code === code);
const order = (code, lines, extra = {}) => post({ type: 'order.create', order: { customerId: c(code).id, delivery: c(code).delivery, ...(c(code).addresses[0] ? { deliveryAddressId: c(code).addresses[0].id } : {}), lines: lines.map(([productId, quantity]) => ({ productId, quantity })), ...extra } });
await order('9101', [[p1.id, 150]], { date: romeToday });
await order('9102', [[p2.id, 54]], { date: romeToday });
await order('9103', [[p1.id, 60], [p2.id, 30]], { date: romeToday });
await order('9104', [[p2.id, 40]], { date: romeToday });
await order('9106', [[p1.id, 20]], { date: romeToday });
await order('9105', [[p1.id, 10]]);
s = await stateOf();
const id = code => s.orders.find(o => o.customerId === c(code).id).id;
const van1 = s.vehicles[0].id; const van2 = s.vehicles[1].id;
await post({ type: 'load.plan', day: romeToday, entries: [{ orderId: id('9101'), vehicleId: van1, stop: 1 }, { orderId: id('9102'), vehicleId: van1, stop: 2 }, { orderId: id('9103'), vehicleId: van1, stop: 3 }] });
await post({ type: 'order.prepare', orderId: id('9102') });

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'it-IT' });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const posts = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/workspace')) posts.push(r.postDataJSON()?.action); });

/** Testo nero su chiaro e bianco solo nella testa del mezzo, peso 400; niente scorrimento orizzontale. */
async function typography(scope, where) {
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
  const report = await page.locator(scope).first().evaluate(root => {
    const bad = []; const whiteOut = [];
    const isDark = col => { const m = col.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
    const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const seen = new Set();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement; if (!el || seen.has(el) || !walker.currentNode.textContent.trim()) continue; seen.add(el);
      const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none' || el.closest('svg, option') || !el.getClientRects().length) continue;
      const dark = isDark(bgOf(el)); const ok = dark ? st.color === 'rgb(255, 255, 255)' : st.color === 'rgb(0, 0, 0)';
      if (st.fontWeight !== '400' || !ok) bad.push(`${el.tagName.toLowerCase()}.${el.className} «${walker.currentNode.textContent.trim().slice(0, 30)}» ${st.color} w${st.fontWeight}`);
      if (st.color === 'rgb(255, 255, 255)' && el.closest('.loads') && !el.closest('.truck-head, .button.primary, .toast, label.active')) whiteOut.push(walker.currentNode.textContent.trim().slice(0, 30));
    }
    // Le tabelle scorrono dentro il loro riquadro (.table-wrap), come nel resto del gestionale.
    const wide = [...root.querySelectorAll('*')].filter(x => x.getClientRects().length && !x.closest('.table-wrap') && x.getBoundingClientRect().right > window.innerWidth + 1).map(x => `${x.tagName.toLowerCase()}.${x.className}`).slice(0, 5);
    return { bad, whiteOut, wide, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.deepEqual(report.whiteOut, [], `${where}: bianco solo nella testa del mezzo`);
  assert.deepEqual(report.wide, [], `${where}: niente esce a destra`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}
const shot = name => page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
const goLoads = async () => { await page.goto(base + '/#loads'); await page.reload(); await page.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor(); await page.locator('.loads-truck').first().waitFor(); };
/** Stampa finta: il blocco di stampa resta montato, se ne fa il PDF A4, poi «afterprint» lo smonta. */
async function printToPdf(name, click, check) {
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await click();
  await page.waitForFunction(() => window.__printed === 1);
  await page.locator('.pick-print').waitFor({ state: 'attached' });
  if (check) await check(await page.locator('.pick-print').innerText());
  await page.setViewportSize({ width: 794, height: 1123 }); await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: `${out}/${name}.pdf`, preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' }); await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.locator('.pick-print').waitFor({ state: 'detached' });
}
const truck = name => page.locator('.loads-truck', { has: page.getByRole('heading', { name }) });

// 1. Menu: «Carichi» dopo «Calendario» (che viene dopo «Ordini»), contatore delle fermate di oggi; Ctrl K lo trova.
await page.goto(base + '/#overview');
await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' });
const names = (await page.locator('nav .nav-item').allInnerTexts()).map(t => t.replace(/\d+$/, '').trim());
assert.deepEqual(names.slice(names.indexOf('Ordini'), names.indexOf('Ordini') + 4), ['Ordini', 'Calendario', 'Carichi', 'Clienti']);
assert.equal(await page.locator('nav .nav-item', { hasText: 'Carichi' }).locator('.nav-count').innerText(), '5', '5 fermate di oggi da partire');
for (let k = 0; k < 5 && !(await page.getByRole('dialog', { name: 'Cerca o vai a' }).count()); k++) { await page.keyboard.press('Control+k'); await page.waitForTimeout(300); }
await page.keyboard.type('Carichi');
await page.getByRole('option', { name: 'Carichi' }).click();
await page.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor();
assert.equal(new URL(page.url()).hash, '#loads', 'nessun parametro nell’indirizzo');
assert.match(await page.locator('.page-heading p').innerText(), /^[A-Z][a-zì]+ \d{1,2} [a-z]+ · 1 mezzo · 5 clienti · \d+ pedane$/);
log('menu e Ctrl K: «Carichi» dopo «Calendario»; nota del giorno');

// 2. Il giorno: 5 numeri, banchina, cassone con le fermate, stato del documento, un solo pulsante principale.
const totals = await page.locator('.loads-totals').innerText();
assert.match(totals, /Mezzi\s*1\s*in uscita[\s\S]*Clienti\s*5\s*1 da assegnare[\s\S]*Pedane\s*8[\s\S]*Cartoni\s*354/);
const t1 = truck('Furgone PROVA 1');
assert.deepEqual(await t1.locator('.stop-name').allInnerTexts(), ['Market Bianchi PROVA', 'Bar Rossi PROVA', 'Forno Verdi PROVA']);
assert.deepEqual(await t1.locator('.truck-slot').evaluateAll(x => x.map(e => e.textContent)), ['3', '3', '2', '1', '1', '1', '', ''], 'dalla cabina: prima l’ultima consegna');
assert.match(await t1.locator('.truck-count').innerText(), /^6 pedane su 8$/);
const bar = t1.locator('.stop', { hasText: 'Bar Rossi PROVA' });
assert.match(await bar.innerText(), /Pronto[\s\S]*Pronto · da passare a TeamSystem/);
assert.deepEqual(await bar.locator('.button.primary').allInnerTexts(), ['Apri la scheda TeamSystem'], 'amministrazione: apre la scheda TeamSystem');
assert.deepEqual(await t1.locator('.stop', { hasText: 'Market Bianchi PROVA' }).locator('.button.primary').allInnerTexts(), ['Conferma il carico']);
assert.match(await t1.locator('.stop', { hasText: 'Market Bianchi PROVA' }).innerText(), /3 pedane[\s\S]*150 CRT · 2 intere \+ 1 da 42 · si carica per 3°/);
assert.equal(await page.locator('.stop .button.primary', { hasText: 'Registra la partenza' }).count(), 0, 'senza documento emesso niente partenza');
await page.locator('.loads-col-assegnare .stop', { hasText: 'Hotel Blu PROVA' }).waitFor();
await page.locator('.loads-col-ritira .stop', { hasText: 'Panificio Gialli PROVA' }).waitFor();
assert.match(await page.locator('.loads-extra', { hasText: 'Senza giorno (1)' }).innerText(), /Pasticceria Neri PROVA[\s\S]*Metti in questo giorno/);
// Fermata aperta: pedane grandi «2 di 3» e righe.
await t1.locator('.stop', { hasText: 'Market Bianchi PROVA' }).getByRole('button', { name: 'Dettagli' }).click();
const opened = t1.locator('.stop-open');
assert.match(await opened.innerText(), /pedana\s*1 di 3[\s\S]*pedana\s*3 di 3[\s\S]*Codice[\s\S]*00123 Cornetto vuoto PROVA[\s\S]*261201/);
await typography('.loads', 'giorno 1440');
await shot('carichi-giorno-1440');
log('giorno: numeri, cassone dalla cabina, stato del documento, pulsante principale, fermata aperta');

// 3. Oggi / Domani: il giorno resta scelto cambiando vista.
await page.getByRole('button', { name: 'Domani' }).click();
await page.getByText(/Nessun carico per [a-zì]+ \d\d\/\d\d/).waitFor();
await page.getByRole('navigation').getByRole('button', { name: /^Ordini/ }).click();
await page.getByRole('navigation').getByRole('button', { name: /^Carichi/ }).click();
await page.getByText(/Nessun carico per [a-zì]+ \d\d\/\d\d/).waitFor();
assert.equal(new URL(page.url()).hash, '#loads');
await page.getByRole('button', { name: 'Oggi', exact: true }).click();
await t1.waitFor();
log('Oggi/Domani: il giorno resta cambiando vista, mai nell’indirizzo');

// 4. Bozza: sposta una fermata, un cliente su un altro mezzo, uno senza giorno nel giorno; una sola POST.
await page.evaluate(() => localStorage.setItem('prima-colazione-piani-stampati', '{}'));
await t1.locator('.stop', { hasText: 'Forno Verdi PROVA' }).getByRole('button', { name: 'Consegna prima' }).click();
assert.deepEqual(await t1.locator('.stop-name').allInnerTexts(), ['Market Bianchi PROVA', 'Forno Verdi PROVA', 'Bar Rossi PROVA']);
assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Consegna prima', 'il cursore resta sulla freccia');
const hotel = page.locator('.loads-col-assegnare .stop', { hasText: 'Hotel Blu PROVA' });
await hotel.locator('summary', { hasText: 'Altro' }).click();
await hotel.getByLabel('Metti su un altro mezzo').selectOption({ label: 'Furgone PROVA 2 · PROVA02' });
await truck('Furgone PROVA 2').locator('.stop', { hasText: 'Hotel Blu PROVA' }).waitFor();
await page.locator('.loads-extra', { hasText: 'Senza giorno' }).getByRole('button', { name: 'Metti in questo giorno' }).click();
await page.locator('.loads-col-assegnare .stop', { hasText: 'Pasticceria Neri PROVA' }).waitFor();
await page.locator('.loads-draftbar').getByText('Piano di carico modificato, non ancora salvato.').waitFor();
assert.match(await page.locator('.page-heading p').innerText(), /· 2 mezzi · 6 clienti · \d+ pedane · bozza non salvata$/, 'la testata conta la bozza');
await typography('.loads', 'bozza 1440');
await shot('carichi-bozza-1440');
const before = posts.length;
await page.getByRole('button', { name: 'Salva il piano' }).click();
await page.getByText('Piano di carico salvato').first().waitFor();
await page.locator('.loads-draftbar').waitFor({ state: 'detached' });
assert.deepEqual(posts.slice(before).map(a => a.type), ['load.plan'], 'una sola POST');
assert.doesNotMatch(await page.locator('.page-heading p').innerText(), /bozza/, 'salvato: la testata torna quella dell’archivio');
assert.ok(posts.at(-1).entries.every(e => !('doc' in e)), 'nessun documento nel piano');
s = await stateOf();
const planOf = code => s.orders.find(o => o.customerId === c(code).id).plan;
assert.deepEqual([planOf('9101').stop, planOf('9103').stop, planOf('9102').stop], [1, 2, 3]);
assert.equal(planOf('9104').vehicleId, van2);
assert.equal(planOf('9105').day, romeToday);
log('bozza: frecce, altro mezzo, «Metti in questo giorno», una sola POST load.plan');

// 5. Stampa del carico (PDF) e «Piano cambiato dopo la stampa» dopo uno spostamento salvato.
await page.locator('.loads-print summary').click();
const printMenu = page.locator('.loads-print > div');
await printMenu.getByRole('button', { name: /^Elenco per/ }).waitFor();
const menu = await printMenu.innerText();
assert.match(menu, /Schede di carico e Fogli del camion · \d+ fogli[\s\S]*Cartelli delle pedane · \d+ fogli A4[\s\S]*Riepilogo per la bolla · 6 clienti[\s\S]*Elenco per l’amministrazione · 1 foglio/);
// Il menu non è tagliato dal riquadro: l'ultima voce è proprio quella sotto il dito.
assert.ok(await printMenu.getByRole('button', { name: /^Elenco per/ }).evaluate(b => { b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), 'menu di stampa intero');
await shot('carichi-menu-stampa-1440');
await printToPdf('stampa-schede-di-carico', () => printMenu.getByRole('button', { name: /^Schede di carico/ }).click());
await page.locator('.loads-print summary').click();
await printToPdf('stampa-cartelli', () => printMenu.getByRole('button', { name: /^Cartelli delle pedane/ }).click());
// Menu «Altro» dell'ultima fermata del mezzo: intero, non tagliato dal mezzo.
const lastStop = t1.locator('.stop').last();
await lastStop.locator('summary', { hasText: 'Altro' }).click();
assert.ok(await lastStop.getByLabel('Metti su un altro mezzo').evaluate(b => { b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), 'menu Altro intero');
await shot('carichi-menu-altro-1440');
await lastStop.locator('summary', { hasText: 'Altro' }).click();
assert.equal(await page.locator('.loads-checks', { hasText: 'Piano cambiato dopo la stampa' }).count(), 0);
await t1.locator('.stop', { hasText: 'Bar Rossi PROVA' }).getByRole('button', { name: 'Consegna prima' }).click();
await page.getByRole('button', { name: 'Salva il piano' }).click();
await page.locator('.loads-draftbar').waitFor({ state: 'detached' });
await page.locator('.loads-checks').getByText('Piano cambiato dopo la stampa: ristampa il foglio del Furgone PROVA 1.').waitFor();
log('stampa del carico con i fogli contati; «Piano cambiato dopo la stampa» dopo uno spostamento salvato');

// 6. Conflitto: una seconda pagina salva prima; la bozza resta e compare l'avviso. Ricontrollo del giro 4: sul Furgone 1 ci
// sono Market 1, Bar 2, Forno 3; l'altra postazione mette il Bar sul Furgone 2 (il Forno scivola alla 2), io parto dal piano
// vecchio e sposto Forno «prima» e Market «dopo». La barra elenca solo il Bar; «Salva il piano» manda solo Forno e Market.
assert.deepEqual(await t1.locator('.stop-name').allInnerTexts(), ['Market Bianchi PROVA', 'Bar Rossi PROVA', 'Forno Verdi PROVA']);
await t1.locator('.stop', { hasText: 'Forno Verdi PROVA' }).getByRole('button', { name: 'Consegna prima' }).click();
await t1.locator('.stop', { hasText: 'Market Bianchi PROVA' }).getByRole('button', { name: 'Consegna dopo' }).click();
assert.deepEqual(await t1.locator('.stop-name').allInnerTexts(), ['Forno Verdi PROVA', 'Market Bianchi PROVA', 'Bar Rossi PROVA']);
const other = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'it-IT' });
await other.goto(base + '/#loads');
await other.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor();
const otherVan = other.locator('.loads-truck', { has: other.getByRole('heading', { name: 'Furgone PROVA 1' }) });
const otherBar = otherVan.locator('.stop', { hasText: 'Bar Rossi PROVA' });
await otherBar.locator('summary', { hasText: 'Altro' }).click();
await otherBar.getByLabel('Metti su un altro mezzo').selectOption({ label: 'Furgone PROVA 2 · PROVA02' });
await other.getByRole('button', { name: 'Salva il piano' }).click();
await other.locator('.loads-draftbar').waitFor({ state: 'detached' });
await other.close();
await page.getByRole('button', { name: 'Aggiorna dati' }).click().catch(() => page.evaluate(() => window.dispatchEvent(new Event('online'))));
await page.locator('.loads-conflict').getByText('Un’altra postazione ha cambiato il piano. Le tue modifiche restano qui; «Salva il piano» salva solo i clienti che hai spostato tu.').waitFor({ timeout: 20_000 });
// Giro 4 (punto 9): la barra dice chi ha cambiato l'altra postazione, da dove a dove.
const changed = await page.locator('.loads-conflict-list li').allInnerTexts();
assert.equal(changed.length, 1, 'solo il cliente spostato dall’altra postazione, non il Forno scivolato: ' + changed.join(' | '));
assert.equal(changed[0], 'Bar Rossi PROVA: Furgone PROVA 1 · fermata 2 → Furgone PROVA 2 · fermata 2');
assert.equal(await page.locator('.loads-draftbar').getByText('Piano di carico modificato, non ancora salvato.').count(), 1, 'la bozza resta');
await typography('.loads', 'conflitto 1440');
await shot('carichi-conflitto-1440');
const beforeConflictSave = posts.length;
await page.getByRole('button', { name: 'Salva il piano' }).click();
await page.locator('.loads-draftbar').waitFor({ state: 'detached' });
const conflictPosts = posts.slice(beforeConflictSave);
assert.deepEqual(conflictPosts.map(a => a.type), ['load.plan'], 'una sola POST');
assert.deepEqual(conflictPosts[0].entries.map(e => [e.orderId, e.vehicleId, e.stop]).sort(), [[id('9101'), van1, 2], [id('9103'), van1, 1]].sort(), 'solo Forno e Market, il Bar no');
s = await stateOf();
assert.deepEqual([planOf('9103').stop, planOf('9101').stop], [1, 2], 'Furgone 1: Forno, poi Market');
assert.deepEqual([planOf('9102').vehicleId, planOf('9102').stop], [van2, 2], 'il Bar resta sul Furgone 2, dove l’ha messo l’altra postazione');
assert.deepEqual(await t1.locator('.stop-name').allInnerTexts(), ['Forno Verdi PROVA', 'Market Bianchi PROVA']);
log('conflitto: avviso con il solo cliente spostato dall’altra postazione; «Salva il piano» salva solo i miei, il suo spostamento resta');

// 6b. «Ricarica il piano» lascia la bozza e riprende il piano dell'archivio.
await t1.locator('.stop', { hasText: 'Market Bianchi PROVA' }).getByRole('button', { name: 'Consegna prima' }).click();
await post({ type: 'load.plan', day: romeToday, entries: [{ orderId: id('9104'), vehicleId: van2, stop: 3 }] });
await page.getByRole('button', { name: 'Aggiorna dati' }).click().catch(() => page.evaluate(() => window.dispatchEvent(new Event('online'))));
await page.locator('.loads-conflict').waitFor({ timeout: 20_000 });
await page.getByRole('button', { name: 'Ricarica il piano' }).click();
await page.locator('.loads-draftbar').waitFor({ state: 'detached' });
assert.deepEqual(await t1.locator('.stop-name').allInnerTexts(), ['Forno Verdi PROVA', 'Market Bianchi PROVA']);
log('conflitto: «Ricarica il piano» lascia la bozza e mostra il piano dell’archivio');

// 6c. Giro 6: tutte e due le postazioni fanno lo stesso cambio (Market prima del Forno). La barra elenca il solo Market, con
// «l’avevi spostato anche tu»; «Salva il piano» non manda niente e lo dice, invece di chiudere la bozza in silenzio.
await t1.locator('.stop', { hasText: 'Market Bianchi PROVA' }).getByRole('button', { name: 'Consegna prima' }).click();
await post({ type: 'load.plan', day: romeToday, entries: [{ orderId: id('9101'), vehicleId: van1, stop: 1 }, { orderId: id('9103'), vehicleId: van1, stop: 2 }] });
await page.getByRole('button', { name: 'Aggiorna dati' }).click().catch(() => page.evaluate(() => window.dispatchEvent(new Event('online'))));
await page.locator('.loads-conflict').waitFor({ timeout: 20_000 });
assert.deepEqual(await page.locator('.loads-conflict-list li').allInnerTexts(), ['Market Bianchi PROVA: Furgone PROVA 1 · fermata 2 → Furgone PROVA 1 · fermata 1 (l’avevi spostato anche tu: resta così)'], 'solo il Market, non il Forno scivolato');
const beforeNothing = posts.length;
await page.getByRole('button', { name: 'Salva il piano' }).click();
await page.locator('.loads-draftbar').waitFor({ state: 'detached' });
await page.locator('.toast', { hasText: 'Niente da salvare: le tue modifiche coincidono con il piano di adesso.' }).waitFor();
assert.equal(posts.length, beforeNothing, 'nessuna POST');
await shot('carichi-niente-da-salvare-1440');
assert.deepEqual(await t1.locator('.stop-name').allInnerTexts(), ['Market Bianchi PROVA', 'Forno Verdi PROVA']);
log('conflitto con lo stesso cambio: barra con il solo Market, «Niente da salvare» e nessuna POST');

// 6d. Giro 7: io porto il Forno in testa, l'altra postazione lo mette su «da assegnare». Non resta niente di mio, ma il piano di
// adesso non tiene il Forno dove l'avevo messo io: l'avviso lo dice, niente «coincidono». Poi il Forno torna al suo posto.
await t1.locator('.stop', { hasText: 'Forno Verdi PROVA' }).getByRole('button', { name: 'Consegna prima' }).click();
await post({ type: 'load.plan', day: romeToday, entries: [{ orderId: id('9103') }] });
await page.getByRole('button', { name: 'Aggiorna dati' }).click().catch(() => page.evaluate(() => window.dispatchEvent(new Event('online'))));
await page.locator('.loads-conflict').waitFor({ timeout: 20_000 });
const beforeChanged = posts.length;
await page.getByRole('button', { name: 'Salva il piano' }).click();
await page.locator('.loads-draftbar').waitFor({ state: 'detached' });
await page.locator('.toast', { hasText: 'Niente da salvare: i clienti che avevi spostato li ha già cambiati l’altra postazione.' }).waitFor();
assert.equal(posts.length, beforeChanged, 'nessuna POST');
assert.equal(await page.locator('.toast', { hasText: 'coincidono' }).count(), 0);
await shot('carichi-niente-da-salvare-cambiati-1440');
await post({ type: 'load.plan', day: romeToday, entries: [{ orderId: id('9103'), vehicleId: van1, stop: 2 }] });
await page.getByRole('button', { name: 'Aggiorna dati' }).click().catch(() => page.evaluate(() => window.dispatchEvent(new Event('online'))));
await t1.locator('.stop-name', { hasText: 'Forno Verdi PROVA' }).waitFor({ timeout: 20_000 });
assert.deepEqual(await t1.locator('.stop-name').allInnerTexts(), ['Market Bianchi PROVA', 'Forno Verdi PROVA']);
log('conflitto con il mio cliente cambiato dall’altra: «Niente da salvare: … li ha già cambiati l’altra postazione.», nessuna POST');

// 6e. Giro 8 (caso C1): sul Furgone 1 Market, Bar, Forno, Hotel. Io porto il Bar giù (Market, Forno, Bar, Hotel) e poi il
// Market sul Furgone 2: il Bar torna al numero 2, ma dopo il Forno. L'altra postazione manda l'Hotel sul Furgone 2. Dopo
// «Salva il piano» il Furgone 1 è Forno 1, Bar 2 (prima si salvava Bar 1, Forno 2 e il mio scambio si perdeva in silenzio).
s = await stateOf();
const keep6e = ['9101', '9102', '9103', '9104'].map(code => ({ orderId: id(code), ...(planOf(code)?.vehicleId ? { vehicleId: planOf(code).vehicleId } : {}), ...(planOf(code)?.stop ? { stop: planOf(code).stop } : {}) }));
await post({ type: 'load.plan', day: romeToday, entries: ['9101', '9102', '9103', '9104'].map((code, i) => ({ orderId: id(code), vehicleId: van1, stop: i + 1 })) });
await page.getByRole('button', { name: 'Aggiorna dati' }).click().catch(() => page.evaluate(() => window.dispatchEvent(new Event('online'))));
await t1.locator('.stop-name', { hasText: 'Hotel Blu PROVA' }).waitFor({ timeout: 20_000 });
assert.deepEqual(await t1.locator('.stop-name').allInnerTexts(), ['Market Bianchi PROVA', 'Bar Rossi PROVA', 'Forno Verdi PROVA', 'Hotel Blu PROVA']);
await t1.locator('.stop', { hasText: 'Bar Rossi PROVA' }).getByRole('button', { name: 'Consegna dopo' }).click();
const market6e = t1.locator('.stop', { hasText: 'Market Bianchi PROVA' });
await market6e.locator('summary', { hasText: 'Altro' }).click();
await market6e.getByLabel('Metti su un altro mezzo').selectOption({ label: 'Furgone PROVA 2 · PROVA02' });
assert.deepEqual(await t1.locator('.stop-name').allInnerTexts(), ['Forno Verdi PROVA', 'Bar Rossi PROVA', 'Hotel Blu PROVA']);
await post({ type: 'load.plan', day: romeToday, entries: [{ orderId: id('9104'), vehicleId: van2, stop: 1 }] });
await page.getByRole('button', { name: 'Aggiorna dati' }).click().catch(() => page.evaluate(() => window.dispatchEvent(new Event('online'))));
await page.locator('.loads-conflict').waitFor({ timeout: 20_000 });
assert.deepEqual(await page.locator('.loads-conflict-list li').allInnerTexts(), ['Hotel Blu PROVA: Furgone PROVA 1 · fermata 4 → Furgone PROVA 2 · fermata 1'], 'la barra elenca il solo Hotel');
await shot('carichi-c1-conflitto-1440');
const beforeC1 = posts.length;
await page.getByRole('button', { name: 'Salva il piano' }).click();
await page.locator('.loads-draftbar').waitFor({ state: 'detached' });
assert.deepEqual(posts.slice(beforeC1).map(a => a.type), ['load.plan'], 'una sola POST');
s = await stateOf();
assert.deepEqual([planOf('9103').vehicleId, planOf('9103').stop, planOf('9102').vehicleId, planOf('9102').stop], [van1, 1, van1, 2], 'Furgone 1: Forno 1, Bar 2');
assert.equal(planOf('9101').vehicleId, van2, 'il Market sul Furgone 2, come l’avevo messo io');
assert.equal(planOf('9104').vehicleId, van2, 'l’Hotel sul Furgone 2, come l’ha messo l’altra');
assert.deepEqual(await t1.locator('.stop-name').allInnerTexts(), ['Forno Verdi PROVA', 'Bar Rossi PROVA']);
await shot('carichi-c1-dopo-salva-1440');
// Il piano torna com'era prima del passo 6e, per i passi che seguono.
await post({ type: 'load.plan', day: romeToday, entries: keep6e });
await page.getByRole('button', { name: 'Aggiorna dati' }).click().catch(() => page.evaluate(() => window.dispatchEvent(new Event('online'))));
await t1.locator('.stop-name', { hasText: 'Market Bianchi PROVA' }).waitFor({ timeout: 20_000 });
log('conflitto C1: Bar giù e Market sul Furgone 2, l’altra porta l’Hotel sul Furgone 2 -> Furgone 1 «Forno 1, Bar 2», una sola POST');

// 7. Documento emesso: «Registra la partenza» solo allora; il laboratorio non vede «Passa a TeamSystem» (lo dice la prova di lib).
s = await stateOf();
await post({ type: 'ts.send', groups: [{ orderIds: [id('9102')], kind: 'DDT' }] });
await page.reload(); await page.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor();
assert.match(await truck('Furgone PROVA 2').locator('.stop', { hasText: 'Bar Rossi PROVA' }).innerText(), /In TeamSystem/);
s = await stateOf();
await post({ type: 'ts.issue', entries: [{ ref: s.orders.find(o => o.id === id('9102')).ts.ref, number: '128', date: romeToday }], source: 'mano' });
await page.reload(); await page.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor();
const emitted = truck('Furgone PROVA 2').locator('.stop', { hasText: 'Bar Rossi PROVA' });
assert.match(await emitted.innerText(), /Documento emesso · DDT 128/);
assert.deepEqual(await emitted.locator('.button.primary').allInnerTexts(), ['Registra la partenza']);
await emitted.getByRole('button', { name: 'Registra la partenza' }).click();
await page.getByRole('dialog').waitFor();
await page.getByRole('dialog').getByRole('button', { name: 'Indietro' }).click();
log('stato del documento: in TeamSystem, emesso; «Registra la partenza» solo con il documento emesso');

// 8. Scheda EPAL e «Cerca il lotto»: le colonne °C e NON CONFORME non ci sono senza dati.
await page.getByRole('tab', { name: 'EPAL dei clienti' }).click();
await page.getByRole('heading', { name: 'EPAL dei clienti' }).waitFor();
s = await stateOf();
// Giro 2, punto 8: «consegniamo noi» parte solo con il carico (mezzo del piano), anche dall'API.
await post({ type: 'order.dispatch', orderId: id('9102'), load: { pallets: 1, epalOut: 0, vehicleId: planOf('9102')?.vehicleId ?? van1 } });
// P8: il richiamo non è più una scheda di Carichi: si apre dal tasto fisso «Cerca il lotto» in alto a destra.
await page.locator('header.topbar').getByRole('button', { name: 'Cerca il lotto' }).click();
await page.getByRole('textbox', { name: 'Lotto', exact: true }).fill('261202');
await page.getByRole('button', { name: 'Cerca', exact: true }).click();
await page.locator('.recall-table', { hasText: 'Bar Rossi PROVA' }).waitFor();
await printToPdf('stampa-richiamo', () => page.getByRole('button', { name: 'Stampa il richiamo' }).click(), text => { assert.match(text, /Bar Rossi PROVA \(9102\)/); assert.ok(!text.includes('°C'), 'carta: niente colonna °C senza temperature'); });
assert.equal(await page.locator('.recall-table th', { hasText: '°C' }).count(), 0, 'nessuna colonna °C senza temperature');
await typography('.recall-modal', 'richiamo 1440');
await shot('carichi-richiamo-1440');
await page.getByRole('dialog', { name: 'Cerca il lotto' }).getByRole('button', { name: 'Indietro' }).click();
await page.getByRole('tab', { name: 'Carichi del giorno' }).click();
log('schede EPAL e richiamo; colonne vuote del richiamo nascoste');

// 9. Nessun aggiornamento periodico nuovo: pagina ferma, solo la rilettura di sempre.
await page.waitForTimeout(1_000);
const still = []; const onStill = r => still.push(`${r.method()} ${new URL(r.url()).pathname}`);
page.on('request', onStill); await page.waitForTimeout(STILL_MS); page.off('request', onStill);
assert.ok([...new Set(still)].every(k => k === 'GET /api/workspace'), `solo la rilettura di sempre: ${[...new Set(still)].join(', ')}`);
assert.ok(still.length <= Math.ceil(STILL_MS / 15_000) + 1, `rilettura ogni 15 s, non di più: ${still.length}`);
log(`pagina ferma ${STILL_MS / 1000} s: ${still.length} riletture GET /api/workspace (quelle di sempre)`);

// 9b. Collaudo giro 1, domani: 10 pedane sul Furgone PROVA 1 da 8 posti → 2 fuori con il bordo rosso e «Troppo pieno»;
// poi una fermata messa sull'altro mezzo, la freccia sulla stessa fermata e «Salva il piano» (una sola POST).
const tomorrow = new Date(Date.parse(romeToday + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10);
await order('9101', [[p2.id, 486]], { date: tomorrow });
await order('9102', [[p1.id, 10]], { date: tomorrow });
await order('9103', [[p1.id, 10]], { date: tomorrow });
s = await stateOf();
const ofDay = code => s.orders.filter(o => o.customerId === c(code).id && o.date === tomorrow)[0].id;
await post({ type: 'load.plan', day: tomorrow, entries: [{ orderId: ofDay('9101'), vehicleId: van1, stop: 1 }, { orderId: ofDay('9102'), vehicleId: van1, stop: 2 }, { orderId: ofDay('9103'), vehicleId: van2, stop: 1 }] });
await goLoads();
await page.getByRole('button', { name: 'Domani' }).click();
const full = truck('Furgone PROVA 1');
await full.locator('.truck-over').waitFor();
assert.equal(await full.locator('.truck-over .truck-slot.over').count(), 2, '10 pedane su 8 posti: 2 fuori');
assert.equal(await full.locator('.truck-slot.over').first().evaluate(e => getComputedStyle(e).borderTopColor), 'rgb(214, 59, 59)', 'bordo rosso');
assert.match(await full.locator('.truck-count').innerText(), /^10 pedane su 8 · 2 pedane non entrano: fermata 1$/);
assert.match(await full.locator('.stop', { hasText: 'Market Bianchi PROVA' }).innerText(), /Troppo pieno: 2 pedane fuori/);
await shot('carichi-troppo-pieno-1440');
const moving = full.locator('.stop', { hasText: 'Bar Rossi PROVA' });
await moving.locator('summary', { hasText: 'Altro' }).click();
await moving.getByLabel('Metti su un altro mezzo').selectOption({ label: 'Furgone PROVA 2 · PROVA02' });
const van2Bar = truck('Furgone PROVA 2').locator('.stop', { hasText: 'Bar Rossi PROVA' });
await van2Bar.waitFor();
await van2Bar.getByRole('button', { name: 'Consegna prima' }).click();
assert.deepEqual(await truck('Furgone PROVA 2').locator('.stop-name').allInnerTexts(), ['Bar Rossi PROVA', 'Forno Verdi PROVA']);
const before2 = posts.length;
await page.getByRole('button', { name: 'Salva il piano' }).click();
await page.locator('.loads-draftbar').waitFor({ state: 'detached' });
assert.deepEqual(posts.slice(before2).map(a => a.type), ['load.plan'], 'una sola POST');
s = await stateOf();
const planOn = code => s.orders.find(o => o.id === ofDay(code)).plan;
assert.deepEqual([planOn('9102').vehicleId, planOn('9102').stop, planOn('9103').vehicleId, planOn('9103').stop], [van2, 1, van2, 2]);
assert.equal(planOn('9101').vehicleId, van1);
await page.getByRole('button', { name: 'Oggi', exact: true }).click();
log('domani: 10 pedane su 8 posti (2 fuori, bordo rosso, «Troppo pieno»); fermata su un altro mezzo, freccia sulla stessa, una sola POST');

// 10. Larghezze: niente scorrimento orizzontale; al tocco pulsanti ≥ 44 px.
for (const [width, height] of [[390, 844], [820, 1180], [1024, 900], [1280, 900], [1440, 900]]) {
  await page.setViewportSize({ width, height });
  await goLoads();
  await truck('Furgone PROVA 1').locator('.stop').first().getByRole('button', { name: 'Dettagli' }).click();
  await typography('body', `carichi ${width}`);
  if (width === 390 || width === 820) await shot(`carichi-giorno-${width}`);
}
// Giro 4: anche a 390 px con il tocco (telefono), compresi «Stampa il carico», «Oggi», «Domani» e «Dettagli» (main .button.small).
for (const [width, height] of [[820, 1180], [390, 844]]) {
  const touch = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, locale: 'it-IT' });
  const tp = await touch.newPage();
  await tp.goto(base + '/#loads'); await tp.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor();
  const sel = width < 700 ? '.loads button, .loads summary, .loads select, main .button.small' : '.loads button, .loads summary, .loads select';
  const small = await tp.locator(sel).evaluateAll(els => els.filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 43.5).map(e => `${e.tagName} ${e.className} «${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 25)}» ${Math.round(e.getBoundingClientRect().height)}`));
  assert.deepEqual(small, [], `al tocco almeno 44 px a ${width}`);
  await touch.close();
}
log('390, 820, 1024, 1280, 1440 px: niente scorrimento orizzontale; al tocco ≥ 44 px');

// 11. Modalità prova: Carichi senza nessuna richiesta /api/ propria.
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(base + '/#loads');
await page.getByRole('button', { name: 'Modalità prova' }).click(); await page.getByText('Prova della linea').waitFor();
await page.waitForTimeout(500);
const trialRequests = []; const onTrial = r => { if (r.url().includes('/api/')) trialRequests.push(`${r.method()} ${new URL(r.url()).pathname}`); };
page.on('request', onTrial);
await page.getByRole('navigation').getByRole('button', { name: /^Carichi/ }).click();
await page.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor();
const trialVan = page.locator('.loads-truck').first();
const firstDown = trialVan.getByRole('button', { name: 'Consegna dopo' }).first();
if (await firstDown.isEnabled()) { await firstDown.click(); await page.getByRole('button', { name: 'Salva il piano' }).click(); await page.getByText('solo in prova, nulla salvato').first().waitFor(); }
await typography('.loads', 'carichi in prova');
await shot('carichi-prova-1440');
// Collaudo giro 1: in prova la rilettura dei 15 s è sospesa (nessuna chiamata al server).
await page.waitForTimeout(16_000);
page.off('request', onTrial);
assert.deepEqual(trialRequests, [], `in prova nessuna richiesta al server: ${trialRequests.join(', ')}`);
log('modalità prova: nessuna richiesta al server in 16 s, nemmeno la rilettura');

assert.deepEqual(errors.filter(e => !/Failed to load resource/.test(e)), [], 'nessun errore nella console');
await browser.close();
log('carichi-schermata: tutto verde');
