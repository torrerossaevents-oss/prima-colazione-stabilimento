/**
 * Carichi 10 (11/12/2026), calendario degli ordini, on a LOCAL preview with an EMPTY test database. Only PROVA data.
 * Decisione di Teo: «creami un bel calendario dove si possono vedere gli ordini per quando sono e quando consegneremo».
 * «Calendario» in the menu (after «Ordini») and in Ctrl K; month, week, list; day panel; «Sposta consegna» with the holiday
 * warning and one single POST; no periodic request of its own (60 s with the page still: only the page's existing re-read);
 * in trial no request of the calendar (no POST; only the page's existing 15 s re-read); no horizontal scroll at 390, 820, 1024, 1440; typography (black 400).
 * Usage: npm run dev (other terminal), then: node tests/ui/carichi-calendario.mjs http://localhost:5173 [outDir]
 * outDir must be outside the repository. CALENDARIO_ATTESA_MS changes the 60 s still-page wait (only to try the script).
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { partiConDocumento } from './partenza-prova.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
const STILL_MS = Number(process.env.CALENDARIO_ATTESA_MS || 60_000);
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => {
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'calendario-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue; // a fresh dev server can see the same request twice
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'test database must start empty');

// Giorni nel fuso di Roma, come il gestionale.
const romeToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (day, k) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + k)).toISOString().slice(0, 10); };
const FIXED = { '01-01': 'Capodanno', '01-06': 'Epifania', '04-25': 'Festa della Liberazione', '05-01': 'Festa del Lavoro', '06-02': 'Festa della Repubblica', '08-15': 'Ferragosto', '11-01': 'Ognissanti', '12-08': 'Immacolata', '12-25': 'Natale', '12-26': 'Santo Stefano' };
let holiday = addDays(romeToday, 2); while (!FIXED[holiday.slice(5)]) holiday = addDays(holiday, 1);

// Dati PROVA: due articoli, due mezzi (14 posti), un cliente GDO, ordini di oggi, domani, dopodomani, senza data e uno partito.
await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
await post({ type: 'product.add', product: { code: '00124', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const [p1, p2] = s.products;
await post({ type: 'lot.receive', lot: { productId: p1.id, code: '261201', expiry: '2099-12-01', area: 'Cella PROVA', quantity: 600 } });
await post({ type: 'lot.receive', lot: { productId: p2.id, code: '261202', expiry: '2099-12-02', area: 'Cella PROVA', quantity: 600 } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 2', plate: 'PROVA02', slots: 6, atpClass: 'FRC', atpExpiry: '2099-12' } });
await post({ type: 'customer.add', customer: { code: '9101', name: 'Market Bianchi PROVA', delivery: 'noi', addresses: [{ address: 'Via PROVA 1, Verona' }], gdo: true } });
s = await stateOf();
const market = s.customers[0];
const order = (o, lines) => post({ type: 'order.create', order: { ...o, lines: lines.map(([productId, quantity]) => ({ productId, quantity })) } });
await order({ customerId: market.id, delivery: 'noi', deliveryAddressId: market.addresses[0].id, date: addDays(romeToday, 1) }, [[p1.id, 150]]);
await order({ customer: 'Bar Rossi PROVA', delivery: 'ritira', date: romeToday }, [[p2.id, 54]]);
await order({ customer: 'Forno Verdi PROVA', delivery: 'noi', deliveryAddress: 'Via PROVA 3, Verona', date: addDays(romeToday, 2) }, [[p1.id, 60], [p2.id, 30]]);
await order({ customer: 'Pasticceria Neri PROVA', delivery: 'ritira' }, [[p1.id, 20]]);
await order({ customer: 'Hotel Blu PROVA', delivery: 'noi', deliveryAddress: 'Via PROVA 5, Verona', date: romeToday }, [[p2.id, 40]]);
s = await stateOf();
const gone = s.orders.at(-1).id;
await post({ type: 'order.prepare', orderId: gone });
await partiConDocumento({ post, state: stateOf, orderId: gone, number: '901', date: romeToday, vehicleId: s.vehicles[0].id });
await post({ type: 'order.prepare', orderId: s.orders[1].id });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'it-IT' });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const posts = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/workspace')) posts.push(r.postDataJSON()?.action?.type); });

/** Text black on light and white on dark, weight 400; no horizontal scroll. */
async function typography(scope, where) {
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
  const report = await page.locator(scope).first().evaluate(root => {
    const bad = [];
    const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
    const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const seen = new Set();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement; if (!el || seen.has(el) || !walker.currentNode.textContent.trim()) continue; seen.add(el);
      const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none' || el.closest('svg, option') || !el.getClientRects().length) continue;
      const dark = isDark(bgOf(el)); const ok = dark ? st.color === 'rgb(255, 255, 255)' : st.color === 'rgb(0, 0, 0)';
      if (st.fontWeight !== '400' || !ok) bad.push(`${el.tagName.toLowerCase()}.${el.className} «${walker.currentNode.textContent.trim().slice(0, 30)}» ${st.color} w${st.fontWeight}`);
    }
    const wide = [...root.querySelectorAll('*')].filter(x => x.getClientRects().length && x.getBoundingClientRect().right > window.innerWidth + 1).map(x => `${x.tagName.toLowerCase()}.${x.className}`).slice(0, 5);
    return { bad, wide, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.deepEqual(report.wide, [], `${where}: niente esce a destra`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}
const shot = name => page.screenshot({ path: `${out}/${name}.png`, fullPage: true });

// 1. Menu: «Calendario» subito dopo «Ordini», nel gruppo del lavoro; Ctrl K lo trova.
await page.goto(base + '/#overview');
await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' });
const items = await page.locator('nav .nav-item').allInnerTexts();
const names = items.map(t => t.replace(/\d+$/, '').trim());
assert.equal(names[names.indexOf('Ordini') + 1], 'Calendario', 'Calendario dopo Ordini');
await page.getByText('Archivio connesso').first().waitFor();
for (let k = 0; k < 5 && !(await page.getByRole('dialog', { name: 'Cerca o vai a' }).count()); k++) { await page.keyboard.press('Control+k'); await page.waitForTimeout(300); }
await page.getByRole('dialog', { name: 'Cerca o vai a' }).waitFor();
await page.keyboard.type('Calendario');
await page.getByRole('option', { name: 'Calendario' }).click();
await page.getByRole('heading', { level: 1, name: 'Calendario' }).waitFor();
assert.equal(new URL(page.url()).hash, '#calendar');
log('menu e Ctrl K: «Calendario» dopo «Ordini»');

// 2. Mese: nota, legenda, cella di oggi con le parole degli stati e i totali; giorni fuori mese e feste.
const note = await page.locator('.page-heading p').innerText();
assert.match(note, /^[A-Z][a-z]+ \d{4} · \d+ consegn[ae] · 1 senza data$/, note);
await page.getByLabel('Legenda degli stati').waitFor();
const todayCell = page.locator('.cal-cell button[aria-current="date"]');
const todayAria = await todayCell.getAttribute('aria-label');
assert.match(todayAria, /: 2 consegne, \d+ arrivati, 94 cartoni, 2 pedane/, todayAria);
assert.match(await todayCell.innerText(), /2\s*consegne[\s\S]*94 CRT · 2 pedane[\s\S]*Bar Rossi PROVA[\s\S]*Hotel Blu PROVA/);
// Calendario visivo (15/12/2026): barra a segmenti per stato in ordine di urgenza, numero grande, clienti con l'icona dello stato,
// legenda con colore e icona, righe del mese tutte alte uguali, oggi evidente, fine settimana e giorni passati su fondo diverso.
assert.deepEqual(await todayCell.locator('.cal-sbar > span').evaluateAll(els => els.map(e => e.className)), ['s-pronto', 's-partito']);
assert.equal(await todayCell.locator('.cal-count-n').innerText(), '2');
assert.deepEqual(await todayCell.locator('.cal-name').evaluateAll(els => els.map(e => [e.className, e.textContent, Boolean(e.querySelector('svg'))])), [['cal-name s-pronto', 'Bar Rossi PROVA', true], ['cal-name s-partito', 'Hotel Blu PROVA', true]]);
assert.equal(await page.locator('.cal-legend li').count(), 7);
assert.equal(await page.locator('.cal-legend li svg').count(), 7, 'ogni stato ha anche la sua icona');
// Collaudo del 15/12: righe alte quanto il contenuto (almeno 112 px), settimane passate e vuote basse (64 px), oggi nello schermo a 1440×900.
const rowHeights = await page.locator('.cal-week-row:not(.past-empty)').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().height)));
assert.ok(Math.min(...rowHeights) >= 112, `righe del mese almeno 112 px: ${rowHeights}`);
const pastEmpty = await page.locator('.cal-week-row.past-empty').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().height)));
assert.ok(pastEmpty.every(h => h <= 66), `settimane passate e vuote basse: ${pastEmpty}`);
await page.evaluate(() => window.scrollTo(0, 0));
const todayBox = await todayCell.boundingBox();
assert.ok(todayBox.y + 60 < 900, `a 1440×900 la casella di oggi si vede senza scorrere: y=${todayBox.y}`);
assert.equal(await page.locator('.cal-cell.is-today .cal-today-tag').innerText(), 'Oggi');
assert.equal(await todayCell.locator('.cal-slots, .cal-line').count(), 0, 'posti e arrivati nel pannello del giorno, non nella casella');
// La barra è lunga quanto il carico: consegne del giorno / giorno più pieno fra quelli visibili.
const loads = await page.locator('.cal-cell button[data-day]').evaluateAll(els => els.filter(e => e.querySelector('.cal-track')).map(e => [Number(e.querySelector('.cal-count-n').textContent), e.querySelector('.cal-sbar').getBoundingClientRect().width / e.querySelector('.cal-track').getBoundingClientRect().width]));
const maxCount = Math.max(...loads.map(([c]) => c));
assert.ok(loads.length > 1 && loads.every(([c, r]) => Math.abs(r - Math.max(0.08, c / maxCount)) < 0.03), `barra proporzionale al carico: ${JSON.stringify(loads)}`);
const cellWidths = await page.locator('.cal-cell').evaluateAll(els => [...new Set(els.map(e => Math.round(e.getBoundingClientRect().width)))]);
assert.ok(Math.max(...cellWidths) - Math.min(...cellWidths) <= 1, `celle larghe uguali: ${cellWidths}`);
assert.equal(await page.locator('.cal-cell.is-today').count(), 1, 'un solo oggi');
assert.equal(await page.locator('.cal-cell.weekend').count(), (await page.locator('.cal-week-row').count()) * 2, 'sabato e domenica segnati');
const past = await page.locator('.cal-cell.past').count(); const pastExpected = await page.locator('.cal-cell button[data-day]').evaluateAll((els, t) => els.filter(e => e.dataset.day < t).length, romeToday);
assert.equal(past, pastExpected, 'giorni passati attenuati');
const todayNum = await page.locator('.cal-day-num.today').evaluate(e => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color]);
assert.deepEqual(todayNum, ['rgb(0, 128, 111)', 'rgb(255, 255, 255)'], 'oggi: numero su cerchio pieno');
// Senza data: sotto la barra dei filtri, chiuso di serie (collaudo del 15/12).
assert.doesNotMatch(await page.locator('.cal-undated').innerText(), /Pasticceria Neri PROVA/);
assert.ok(await page.locator('.cal-toolbar ~ .cal-undated').count(), 'Senza data sotto la barra dei filtri');
await page.locator('.cal-undated-head').click();
assert.match(await page.locator('.cal-undated').innerText(), /Senza data \(1\)[\s\S]*Pasticceria Neri PROVA/);
await page.locator('.cal-undated-head').click();
await page.locator('.cal-foot').getByText('Arrivati: contati dagli ordini fatti dal giorno della pubblicazione.').waitFor();
await typography('.cal', 'mese 1440');
await shot('calendario-mese-1440');
log('vista mese: barra degli stati, numero grande, clienti per urgenza, righe alte quanto il contenuto e oggi nello schermo, barra lunga quanto il carico, oggi, fine settimana e passati, senza data');

// Tastiera: frecce fra i giorni, Invio apre il pannello del giorno.
await todayCell.focus();
await page.keyboard.press('ArrowRight');
if (await page.locator(`.cal-cell button[data-day="${addDays(romeToday, 1)}"]`).count()) {
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-day')), addDays(romeToday, 1), 'freccia a destra: domani');
  await page.keyboard.press('Enter');
  await page.locator('.cal-daypanel').waitFor();
  assert.match(await page.locator('.cal-daypanel').innerText(), /Consegne \(1\)[\s\S]*Market Bianchi PROVA[\s\S]*150 CRT · 3 pedane/);
  await page.locator('.cal-daypanel').getByRole('button', { name: 'Chiudi il giorno' }).click();
  log('tastiera: frecce fra i giorni, Invio apre il giorno');
}

// 3. Pannello del giorno di oggi: consegne e arrivati, «Apri l'ordine» e «Sposta consegna».
await todayCell.click();
const panel = page.locator('.cal-daypanel');
await panel.waitFor();
assert.match(await panel.innerText(), /Consegne \(2\)[\s\S]*Bar Rossi PROVA[\s\S]*Pronto[\s\S]*Hotel Blu PROVA[\s\S]*Partito[\s\S]*Arrivati \(5\)/);
const panelBox = await panel.boundingBox(); const mainBox = await page.locator('.cal-main').boundingBox();
assert.ok(panelBox.x > mainBox.x + mainBox.width - 1 && Math.round(panelBox.width) === 380, 'da 1100 px il pannello sta a destra, largo 380 px');
await typography('.cal', 'pannello del giorno 1440');
await shot('calendario-giorno-1440');
log('pannello del giorno: consegne e arrivati');

// 4. Settimana ed elenco.
await page.locator('.cal-modes label', { hasText: 'Settimana' }).click();
await page.locator('.cal-week').waitFor();
assert.match(await page.locator('.cal-week').innerText(), /Bar Rossi PROVA[\s\S]*Pronto[\s\S]*54 CRT · 1 pedana/);
await typography('.cal', 'settimana 1440');
await shot('calendario-settimana-1440');
await page.locator('.cal-modes label', { hasText: 'Elenco' }).click();
await page.locator('.cal-list').waitFor();
const listHead = await page.locator('.cal-list-head h3').first().innerText();
assert.match(listHead, /^[A-Z][a-zì]+ \d{1,2} [a-z]+ · \d+ consegn[ae] · \d+ CRT · \d+ pedan[ae]$/, listHead);
await typography('.cal', 'elenco 1440');
await shot('calendario-elenco-1440');
log('viste settimana ed elenco');

// 5. Filtri: cliente, ritiro, stato, solo GDO.
await page.locator('.cal-delivery label', { hasText: 'Ritiro' }).click();
assert.equal(await page.locator('.cal-list .cal-row').filter({ hasText: 'Market Bianchi PROVA' }).count(), 0);
await page.locator('.cal-delivery label', { hasText: 'Tutti' }).click();
await page.locator('.cal-gdo input').check();
assert.deepEqual([...new Set(await page.locator('.cal-list .cal-row-name').allInnerTexts())], ['Market Bianchi PROVA']);
await page.locator('.cal-gdo input').uncheck();
await page.getByLabel('Filtra per cliente').fill('verdi');
assert.deepEqual([...new Set(await page.locator('.cal-list .cal-row-name').allInnerTexts())], ['Forno Verdi PROVA']);
await page.getByLabel('Filtra per cliente').fill('');
log('filtri: ritiro, GDO, cliente');

// 6. «Sposta consegna» a un giorno di festa: avviso dal vivo, una sola POST, messaggio dopo il salvataggio.
await page.locator('.cal-modes label', { hasText: 'Mese' }).click();
await page.locator('.cal-cell button[aria-current="date"]').click();
await page.getByRole('button', { name: 'Chiudi il giorno' }).click();
await page.locator(`.cal-cell button[data-day="${addDays(romeToday, 1)}"]`).click();
await page.locator('.cal-daypanel .cal-row', { hasText: 'Market Bianchi PROVA' }).getByRole('button', { name: 'Sposta consegna' }).click();
const dialog = page.getByRole('dialog', { name: /Sposta consegna – Market Bianchi PROVA/ });
await dialog.waitFor();
assert.match(await dialog.innerText(), /Adesso: [a-zì]+ \d\d\/\d\d\/\d{4}/);
await dialog.getByLabel('Nuovo giorno').fill(addDays(romeToday, -1));
await dialog.getByText('Non puoi spostare una consegna nel passato.').waitFor();
assert.equal(await dialog.getByRole('button', { name: 'Sposta la consegna' }).isDisabled(), true, 'nel passato il pulsante è spento');
await dialog.getByLabel('Nuovo giorno').fill(holiday);
const holidayName = FIXED[holiday.slice(5)];
await dialog.locator('.cal-warnings').getByText(new RegExp(`\\d\\d/\\d\\d è ${holidayName}\\.`)).waitFor();
await dialog.getByLabel('Motivo (facoltativo)').fill('Prova del calendario');
await typography('.cal-modal', 'finestra Sposta consegna');
await shot('calendario-sposta-1440');
const before = posts.length;
await dialog.getByRole('button', { name: 'Sposta la consegna' }).click();
await page.getByText(/Consegna spostata a [a-zì]+ \d\d\/\d\d\/\d{4}\./).first().waitFor();
await dialog.waitFor({ state: 'detached' });
assert.deepEqual(posts.slice(before), ['order.reschedule'], 'una sola POST');
s = await stateOf();
const moved = s.orders.find(o => o.customerId === market.id);
assert.equal(moved.date, holiday);
const data = await api(); const entry = [...(data.recentAudit ?? []), ...(data.state.audit ?? [])].find(x => x.action === 'order.reschedule');
assert.match(entry?.detail ?? '', /consegna spostata da .* Motivo: Prova del calendario\./);
log(`«Sposta consegna» al ${holiday} (${holidayName}): avviso, una sola POST, storico`);

// 7. Nessun aggiornamento periodico nuovo: pagina ferma, solo la rilettura che la pagina fa già (GET /api/workspace).
await page.goto(base + '/#calendar');
await page.getByRole('heading', { level: 1, name: 'Calendario' }).waitFor();
await page.waitForTimeout(1_000);
const still = [];
const onStill = r => still.push(`${r.method()} ${new URL(r.url()).pathname}`);
page.on('request', onStill);
await page.waitForTimeout(STILL_MS);
page.off('request', onStill);
const kinds = [...new Set(still)];
assert.ok(kinds.every(k => k === 'GET /api/workspace'), `solo la rilettura di sempre: ${kinds.join(', ')}`);
assert.ok(still.length <= Math.ceil(STILL_MS / 15_000) + 1, `rilettura ogni 15 s, non di più: ${still.length}`);
log(`pagina ferma ${STILL_MS / 1000} s: ${still.length} riletture GET /api/workspace (quelle di sempre), nessuna richiesta nuova`);

// 8. Larghezze: niente scorrimento orizzontale; sul telefono parte l'elenco.
for (const [width, height] of [[390, 844], [820, 1180], [1024, 900], [1440, 900]]) {
  await page.setViewportSize({ width, height });
  await page.goto(base + '/#overview'); await page.goto(base + '/#calendar');
  await page.reload();
  await page.getByRole('heading', { level: 1, name: 'Calendario' }).waitFor();
  if (width < 640) assert.equal(await page.locator('.cal-list').count(), 1, 'sotto 640 px parte l’elenco');
  if (width < 640) {
    const small = await page.locator('.cal-nav button').evaluateAll(els => els.map(e => e.getBoundingClientRect()).filter(r => r.height < 44 || r.width < 44).length);
    assert.equal(small, 0, 'sul telefono i pulsanti del calendario sono almeno 44 px');
  }
  await typography('body', `calendario ${width}`);
  if (width === 390) await shot('calendario-elenco-390');
  for (const mode of ['Mese', 'Settimana']) {
    await page.locator('.cal-modes label', { hasText: mode }).click();
    await typography('body', `calendario ${mode} ${width}`);
    if (width === 390) await shot(`calendario-${mode.toLowerCase()}-390`);
    if (width === 390 && mode === 'Mese') assert.ok(await page.locator('.cal-cell button[aria-current="date"] .cal-sbar').isVisible(), 'sul telefono il mese mostra la barra degli stati');
  }
  if (width === 390) {
    await page.locator('.cal-modes label', { hasText: 'Elenco' }).click();
    await page.locator('.cal-list .cal-row').first().getByRole('button', { name: 'Sposta consegna' }).click();
    await page.getByRole('dialog').waitFor();
    await typography('body', 'finestra 390');
    await shot('calendario-sposta-390');
    await page.getByRole('dialog').getByRole('button', { name: 'Indietro' }).click();
  }
}
log('390, 820, 1024, 1440 px: niente scorrimento orizzontale, tipografia nera 400');

// 9. Modalità prova: calendario e «Metti in un giorno» senza nessuna richiesta /api/.
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(base + '/#calendar');
await page.getByRole('button', { name: 'Modalità prova' }).click(); await page.getByText('Prova della linea').waitFor();
await page.waitForTimeout(500);
const trialRequests = []; const onTrial = r => { if (r.url().includes('/api/')) trialRequests.push(`${r.method()} ${new URL(r.url()).pathname}`); };
page.on('request', onTrial);
await page.getByRole('navigation').getByRole('button', { name: 'Calendario' }).click();
await page.getByRole('heading', { level: 1, name: 'Calendario' }).waitFor();
await page.locator('.cal-modes label', { hasText: 'Mese' }).click();
await page.getByRole('button', { name: 'Mese successivo' }).click(); await page.getByRole('button', { name: 'Oggi', exact: true }).click();
if (await page.locator('.cal-undated-head[aria-expanded="false"]').count()) await page.locator('.cal-undated-head').click();
const undatedRow = page.locator('.cal-undated .cal-row').first();
await undatedRow.getByRole('button', { name: 'Metti in un giorno' }).click();
const trialDialog = page.getByRole('dialog', { name: /Sposta consegna/ });
await trialDialog.getByLabel('Nuovo giorno').fill(addDays(romeToday, 3));
await trialDialog.getByRole('button', { name: 'Sposta la consegna' }).click();
await page.getByText('solo in prova, nulla salvato').first().waitFor();
await typography('.cal', 'calendario in prova');
await shot('calendario-prova-1440');
await page.waitForTimeout(16_000);
page.off('request', onTrial);
// Il calendario non chiama mai il server; resta solo la rilettura di sempre dell'archivio vero ogni 15 s (stabilimento-app,
// già prima del calendario): nessuna scrittura, nessun indirizzo nuovo.
assert.ok(trialRequests.every(r => r === 'GET /api/workspace') && trialRequests.length <= 3, `in prova nessuna richiesta del calendario: ${trialRequests.join(', ')}`);
await page.getByRole('button', { name: 'Esci dalla prova' }).first().click(); await page.getByText('Archivio connesso').first().waitFor();
log(`modalità prova: «Metti in un giorno» solo nel browser, nessuna POST; richieste: ${trialRequests.length} riletture di sempre`);

await browser.close();
assert.deepEqual(errors, [], 'nessun errore nella pagina');
console.log('CALENDARIO SUPERATO');
