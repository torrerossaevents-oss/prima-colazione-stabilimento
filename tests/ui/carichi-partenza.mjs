/**
 * Carichi 7/9 (11/12/2026), partenza dopo il documento emesso, on a LOCAL preview with an EMPTY test database. Only PROVA data.
 * - pronto senza documento: la scheda dice «Da passare a TeamSystem» e non offre la partenza; la coda della panoramica
 *   propone «Apri la scheda TeamSystem» (passo 4 di 6), mai la partenza;
 * - documento a mano dall'amministrazione (scheda › Altro), poi la partenza con un clic: documento in sola
 *   lettura, pedane ed EPAL già scritti, mezzo con ATP; ATP scaduto rifiutato dal server con i dati conservati;
 * - numero già usato da un altro cliente: rifiutato con il testo del server, il numero scritto resta;
 * - pronto cambiato dopo l'emissione: «Da rifare in TeamSystem» e finestra bloccata;
 * - lotto preso diverso sul pronto (ritiro), EPAL rese dal menu «Altro»;
 * - tipografia (nero, peso 400), campi di almeno 38 px e niente scorrimento orizzontale a 390, 820 e 1440 px;
 * - «Correggi un’uscita» su un pronto senza documento parte dalla correzione dell'ultima uscita, non dal blocco.
 * Usage: dev server on an empty test database, then: node tests/ui/carichi-partenza.mjs http://127.0.0.1:5175 [outDir]
 * outDir must be outside the repository.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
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
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'partenza-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue; // a fresh dev server can see the same request twice
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'test database must start empty');
// Lo scarico automatico al numero si pubblica spento (revisione del reparto #78, difetto 6): le prove dei punti 1-6 lo accendono,
// dopo il controllo dell'archivio vuoto (prima lo rendeva sempre falso: collaudo della pila del 17/12/2026).
assert.equal((await stateOf()).carichi?.autoUnload ?? false, false, 'scarico automatico spento di base');
await post({ type: 'carichi.update', settings: { autoUnload: true } });
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());
const todayIt = today.split('-').reverse().join('/');

// Dati PROVA: un articolo con due lotti, tre clienti (due consegniamo noi, uno ritira), due mezzi (uno con ATP scaduto).
await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const productId = s.products[0].id;
await post({ type: 'lot.receive', lot: { productId, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 200 } });
await post({ type: 'lot.receive', lot: { productId, code: '261205', expiry: '2027-12-05', area: 'Cella PROVA', quantity: 100 } });
await post({ type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }] } });
await post({ type: 'customer.add', customer: { code: '8102', name: 'Bar PROVA Rossi', delivery: 'noi', addresses: [{ address: 'Piazza di Prova 1 (prova)' }] } });
await post({ type: 'customer.add', customer: { code: '8103', name: 'Forno PROVA Verdi', delivery: 'ritira', addresses: [] } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03' } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 2', plate: 'CD456EF', slots: 6, atpClass: 'FRC', atpExpiry: '2026-11' } });
s = await stateOf();
const cust = code => s.customers.find(c => c.code === code);
const lot = code => s.lots.find(l => l.code === code).id;
const newOrder = async (code, quantity) => { const c = cust(code); await post({ type: 'order.create', order: { customerId: c.id, delivery: c.delivery, ...(c.delivery === 'ritira' ? {} : { deliveryAddressId: c.addresses[0].id }), lines: [{ lotId: lot('261204'), quantity }] } }); return (await stateOf()).orders.at(-1).id; };
const o1 = await newOrder('8101', 30); await post({ type: 'order.prepare', orderId: o1, pallets: 2 });
const o2 = await newOrder('8102', 20); await post({ type: 'order.prepare', orderId: o2 });
const o3 = await newOrder('8103', 15); await post({ type: 'order.prepare', orderId: o3 });
await post({ type: 'epal.adjust', customerId: cust('8101').id, delta: 4, kind: 'iniziale', reason: 'Foglio firmato (prova)', responsible: 'Ufficio PROVA' });

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const posts = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/workspace')) posts.push(r.postDataJSON()?.action?.type); });
const dialog = () => page.getByRole('dialog');
const card = name => page.locator('article.oc', { hasText: name }).first();
const showAll = async () => { const b = page.getByRole('button', { name: 'Mostra tutti' }); if (await b.count()) await b.click(); };
const menu = async (name, item) => { await card(name).locator('summary', { hasText: 'Altro' }).click(); await card(name).getByRole('button', { name: item, exact: true }).click(); await dialog().waitFor(); };

/** Text black on light and white on dark, weight 400; inputs at least 38 px; no horizontal scroll. */
async function typography(scope, where) {
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
  const report = await page.locator(scope).first().evaluate(root => {
    const bad = [];
    const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
    const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const seen = new Set();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement; if (!el || seen.has(el) || !walker.currentNode.textContent.trim()) continue; seen.add(el);
      const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none' || el.closest('svg') || !el.getClientRects().length) continue;
      const dark = isDark(bgOf(el)); const ok = dark ? st.color === 'rgb(255, 255, 255)' : st.color === 'rgb(0, 0, 0)';
      if (st.fontWeight !== '400' || !ok) bad.push(`${el.tagName.toLowerCase()}.${el.className} «${walker.currentNode.textContent.trim().slice(0, 30)}» ${st.color} w${st.fontWeight}`);
    }
    const low = [...root.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=file]), select')].filter(x => x.getClientRects().length && x.getBoundingClientRect().height < 37.5).map(x => `${x.name || x.type} ${x.getBoundingClientRect().height}`);
    const wide = [...root.querySelectorAll('*')].filter(x => x.getClientRects().length && !x.closest('.table-scroll') && x.getBoundingClientRect().right > window.innerWidth + 1).map(x => `${x.tagName.toLowerCase()}.${x.className}`).slice(0, 5);
    return { bad, low, wide, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.deepEqual(report.low, [], `${where}: campi alti almeno 38 px`);
  assert.deepEqual(report.wide, [], `${where}: niente esce a destra`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}

// 1. Pronto senza documento: niente partenza dalla scheda né dalla coda (percorso in 6 passi, 14/12/2026): la coda
//    propone «Apri la scheda TeamSystem», con il passo «4 di 6».
await page.goto(base + '/#orders');
await card('Market PROVA Bianchi').locator('.oc-ts .chip', { hasText: 'Da passare a TeamSystem' }).waitFor();
await card('Market PROVA Bianchi').getByText('In attesa del documento di TeamSystem').waitFor();
assert.equal(await card('Market PROVA Bianchi').getByRole('button', { name: 'Registra la partenza' }).count(), 0, 'senza documento niente pulsante');
await card('Market PROVA Bianchi').screenshot({ path: `${out}/scheda-senza-documento-1440.png` });
await page.goto(base + '/#overview');
const queueMarket = page.locator('.queue-item', { hasText: 'Market PROVA Bianchi' });
await queueMarket.getByRole('button', { name: 'Apri la scheda TeamSystem' }).waitFor();
await queueMarket.getByText('Passo 4 di 6 · TeamSystem').waitFor();
assert.equal(await queueMarket.getByRole('button', { name: /Registra (la )?partenza/ }).count(), 0, 'coda: senza documento niente partenza');
log('pronto senza documento: scheda «Da passare a TeamSystem» senza partenza; la coda propone «Apri la scheda TeamSystem»');

// 2. Documento a mano (amministrazione, scheda › Altro), poi la partenza con un clic.
await page.goto(base + '/#orders');
await menu('Market PROVA Bianchi', 'Documento emesso in TeamSystem');
await dialog().getByRole('heading', { name: 'Documento emesso in TeamSystem' }).waitFor();
assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'number', 'il cursore è sul numero');
await dialog().getByLabel('Numero', { exact: true }).fill('128');
await dialog().locator('.fix-preview', { hasText: `Sarà registrato come «DDT 128 del ${todayIt}».` }).waitFor();
await page.locator('.modal').first().screenshot({ path: `${out}/documento-a-mano-1440.png` });
posts.length = 0;
await dialog().getByRole('button', { name: 'Registra il documento' }).click(); await dialog().waitFor({ state: 'detached' });
assert.deepEqual(posts, ['ts.issue']);
await page.goto(base + '/#orders');
await card('Market PROVA Bianchi').locator('.oc-ts .chip.teal', { hasText: /DDT 128 del \d\d\/\d\d\/\d{4} emesso/ }).waitFor();
await card('Market PROVA Bianchi').screenshot({ path: `${out}/scheda-documento-emesso-1440.png` });
await card('Market PROVA Bianchi').getByRole('button', { name: 'Registra la partenza' }).click();
await dialog().getByRole('heading', { name: 'Registra la partenza – Uscita 1' }).waitFor();
await dialog().locator('.dispatch-doc .chip', { hasText: `DDT 128 del ${todayIt} · emesso in TeamSystem` }).waitFor();
assert.equal(await dialog().locator('input[name="documentRef"]').count(), 0, 'niente riferimento libero');
assert.equal(await dialog().locator('input[name="pallets"]').inputValue(), '2', 'pedane dal pronto');
assert.equal(await dialog().locator('input[name="epalOut"]').inputValue(), '2', 'EPAL = pedane');
assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'pallets', 'il cursore è sulle pedane');
await dialog().getByText('Market PROVA Bianchi ha 4 nostre EPAL: dopo questa partenza 6.').waitFor();
assert.equal(await dialog().getByText(/temperatura/i).count(), 0, 'niente temperatura');
// Giro 1 (punto 1): con «consegniamo noi» il mezzo è obbligatorio; senza mezzo la finestra non invia niente.
assert.equal(await dialog().locator('select[name="vehicleId"]').getAttribute('required'), '', 'mezzo obbligatorio');
if (await dialog().locator('select[name="vehicleId"]').inputValue() === '') {
  await dialog().getByLabel('Confermo la partenza effettiva della merce indicata.').check();
  posts.length = 0;
  await dialog().getByRole('button', { name: 'Registra la partenza' }).click();
  await page.waitForTimeout(300);
  assert.deepEqual(posts, [], 'senza mezzo niente invio');
  await dialog().getByLabel('Confermo la partenza effettiva della merce indicata.').uncheck();
}
// ATP scaduto: il server rifiuta, i dati restano.
await dialog().locator('select[name="vehicleId"]').selectOption({ label: 'Furgone PROVA 2 · CD456EF' });
await dialog().locator('.dispatch-atp.stop').waitFor();
await dialog().locator('input[name="driver"]').fill('Autista PROVA A');
await dialog().getByLabel('Confermo la partenza effettiva della merce indicata.').check();
await page.locator('.modal').first().screenshot({ path: `${out}/partenza-atp-scaduto-1440.png` });
await dialog().getByRole('button', { name: 'Registra la partenza' }).click();
await dialog().getByRole('alert').filter({ hasText: 'ATP del Furgone PROVA 2 scaduto' }).waitFor();
assert.equal(await dialog().locator('input[name="driver"]').inputValue(), 'Autista PROVA A', 'i dati scritti restano');
assert.equal((await stateOf()).orders.find(o => o.id === o1).status, 'prepared', 'niente scaricato');
await dialog().locator('select[name="vehicleId"]').selectOption({ label: 'Furgone PROVA 1 · AB123CD' });
await dialog().locator('.dispatch-atp.ok').waitFor();
await dialog().locator('input[name="time"]').fill('05:35');
// Riepilogo in una riga sopra «Registra la partenza», dal vivo; «Dal piano» dice anche le pedane contate al pronto se sono diverse.
const summary = dialog().locator('.dispatch-summary');
assert.equal(await summary.innerText(), 'Partono 30 CRT · 2 pedane · Furgone PROVA 1 · DDT 128');
await dialog().locator('input[name="pallets"]').fill('3');
assert.equal(await summary.innerText(), 'Partono 30 CRT · 3 pedane · Furgone PROVA 1 · DDT 128', 'il riepilogo segue le pedane scritte');
await dialog().locator('input[name="pallets"]').fill('2');
const fromPlan = await dialog().locator('.form-help', { hasText: 'Dal piano:' }).innerText();
if (!/^Dal piano: 2 pedane/.test(fromPlan)) assert.match(fromPlan, / · al pronto ne avete contate 2$/, 'piano diverso dal pronto: si dice accanto');
console.log('  ', fromPlan);
await typography('.modal', 'riepilogo della partenza 1440');
await page.locator('.modal').first().screenshot({ path: `${out}/partenza-pronta-1440.png` });
posts.length = 0;
await dialog().getByRole('button', { name: 'Registra la partenza' }).click(); await dialog().waitFor({ state: 'detached' });
assert.deepEqual(posts, ['order.dispatch']);
await page.getByText('Partenza registrata: DDT 128 del').first().waitFor();
s = await stateOf();
let o = s.orders.find(x => x.id === o1);
assert.equal(o.status, 'dispatched');
assert.equal(o.documents[0].reference, `DDT 128 del ${todayIt}`);
assert.deepEqual([o.documents[0].load.pallets, o.documents[0].load.epalOut, o.documents[0].load.vehicleName, o.documents[0].load.driver, o.documents[0].load.time], [2, 2, 'Furgone PROVA 1', 'Autista PROVA A', '05:35']);
assert.equal(s.epal[cust('8101').id].balance, 6);
await showAll(); // partito: fra i completati
await card('Market PROVA Bianchi').locator('.oc-load', { hasText: '2 pedane · EPAL 2 consegnate / 0 rese · Furgone PROVA 1 · Autista PROVA A' }).waitFor();
log('documento a mano dalla finestra, poi partenza: documento in sola lettura, pedane ed EPAL già scritti, ATP scaduto rifiutato con i dati conservati, un solo POST');

// 3. Numero già usato da un altro cliente: rifiutato con il testo del server, il numero resta.
await menu('Bar PROVA Rossi', 'Documento emesso in TeamSystem');
await dialog().getByLabel('Numero', { exact: true }).fill('128');
await dialog().getByRole('button', { name: 'Registra il documento' }).click();
const dupe = dialog().getByRole('alert');
await dupe.filter({ hasText: `Il DDT 128 del ${today.slice(0, 4)} è già registrato: Market PROVA Bianchi, ordine ${o1.slice(0, 8).toUpperCase()}, ${todayIt}. Controlla il numero su TeamSystem.` }).waitFor();
assert.equal(await dialog().getByLabel('Numero', { exact: true }).inputValue(), '128', 'il numero scritto resta');
await page.locator('.modal').first().screenshot({ path: `${out}/numero-doppio-1440.png` });
await dialog().getByLabel('Numero', { exact: true }).fill('129');
await dialog().getByRole('button', { name: 'Registra il documento' }).click(); await dialog().waitFor({ state: 'detached' });
await card('Bar PROVA Rossi').locator('.oc-ts .chip.teal', { hasText: /DDT 129 del \d\d\/\d\d\/\d{4} emesso/ }).waitFor();
log('numero doppio di un altro cliente rifiutato con il testo del server, numero conservato; 129 registrato');

// 4. Pronto cambiato dopo l'emissione: «Da rifare in TeamSystem», niente partenza; dalla coda si riconferma il numero.
await post({ type: 'order.unprepare', orderId: o2, reason: 'Pedana rifatta (prova)' });
await post({ type: 'order.prepare', orderId: o2, lines: [{ lotId: lot('261204'), quantity: 15, reason: 'mancano' }] });
await page.goto(base + '/#orders');
await card('Bar PROVA Rossi').locator('.oc-ts .chip.amber', { hasText: 'Da rifare in TeamSystem' }).waitFor();
assert.equal(await card('Bar PROVA Rossi').getByRole('button', { name: 'Registra la partenza' }).count(), 0);
await page.goto(base + '/#overview');
// Dal flusso D (F1: ogni pronto ha la conferma del carico; F8a: avvisi del flusso) il numero registrato con il magazzino
// non sceso è la voce rossa «Da scaricare» in cima alla coda, con il motivo, e sostituisce la voce del passo «Numero»
// (una sola voce per ordine). «Apri l’ordine» porta alla scheda: lì «Salva il numero» ricorda il DDT già registrato.
const queueRossi = page.locator('.queue-item', { hasText: 'Bar PROVA Rossi' });
const redRossi = queueRossi.filter({ hasText: 'Da scaricare: Bar PROVA Rossi · DDT 129' });
await redRossi.filter({ hasText: 'Il carico è cambiato dopo il passaggio a TeamSystem: controlla il documento in TeamSystem e registra di nuovo lo stesso numero per confermarlo.' }).waitFor();
assert.equal(await queueRossi.filter({ hasText: 'Numero del documento da salvare' }).count(), 0, 'niente doppione della voce del passo «Numero»');
assert.equal(await queueRossi.getByRole('button', { name: /Registra (la )?partenza/ }).count(), 0, 'coda: niente partenza');
await page.locator('.queue').screenshot({ path: `${out}/coda-da-scaricare-1440.png` });
await redRossi.getByRole('button', { name: 'Apri l’ordine' }).click();
await card('Bar PROVA Rossi').getByRole('button', { name: 'Salva il numero' }).click();
await dialog().getByRole('heading', { name: 'Documento emesso in TeamSystem' }).waitFor();
await dialog().getByText(`Già registrato: DDT 129 del ${todayIt}.`, { exact: false }).waitFor();
assert.equal(await dialog().getByRole('button', { name: 'Registra la partenza' }).count(), 0);
await page.locator('.modal').first().screenshot({ path: `${out}/pronto-cambiato-1440.png` });
await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'detached' });
await page.reload(); // «Apri l’ordine» lascia la ricerca sull'ordine: si riparte dalla pagina pulita
log('pronto cambiato dopo l’emissione: «Da rifare in TeamSystem», niente partenza; in coda «Da scaricare» con il motivo, «Apri l’ordine» e poi «Salva il numero» con il DDT 129 già scritto');

// 5. Lotto preso diverso sul pronto (ritiro), dal menu «Altro». Il pronto è senza codice del foglio e uguale al foglio:
// la voce c'è, come su main (revisione del reparto 17/12, difetto 3, e ricorrezione g2: tests/revisione-reparto-g2.test.ts).
await page.goto(base + '/#orders');
await menu('Forno PROVA Verdi', 'Lotto preso diverso');
await dialog().locator('select[name="toLotId"]').selectOption({ index: 0 });
await dialog().locator('input[name="quantity"]').fill('10');
await dialog().locator('textarea[name="reason"]').fill('Preso il lotto davanti (prova)');
await page.locator('.modal').first().screenshot({ path: `${out}/lotto-preso-diverso-1440.png` });
await dialog().getByRole('button', { name: 'Registra il lotto preso' }).click(); await dialog().waitFor({ state: 'detached' });
o = (await stateOf()).orders.find(x => x.id === o3);
assert.deepEqual(o.prepared.lines.map(l => [l.lotId, l.quantity]).sort(), [[lot('261204'), 5], [lot('261205'), 10]].sort());
await card('Forno PROVA Verdi').locator('.oc-log summary').click();
await card('Forno PROVA Verdi').getByText(/lotto preso: 10 CRT 00123 lotto 261205.*lotto preso diverso/).waitFor();
log('lotto preso diverso sul pronto: il pronto cambia lotto (5 + 10), registro «lotto preso diverso»');

// 6. EPAL rese dal menu «Altro» della scheda.
await showAll();
await menu('Market PROVA Bianchi', 'EPAL rese');
await dialog().getByRole('heading', { name: 'EPAL rese – Market PROVA Bianchi' }).waitFor();
await dialog().getByText('Market PROVA Bianchi: saldo 6 EPAL.').waitFor();
await dialog().locator('input[name="quantity"]').fill('3');
await page.locator('.modal').first().screenshot({ path: `${out}/epal-rese-1440.png` });
await dialog().getByRole('button', { name: 'Registra le EPAL rese' }).click(); await dialog().waitFor({ state: 'detached' });
assert.equal((await stateOf()).epal[cust('8101').id].balance, 3);
log('EPAL rese dal menu: saldo 6 → 3');

// 7. Tipografia e scorrimento a 390, 820 e 1440 px: scheda, finestra della partenza, documento a mano.
// Dal pezzo F6 il numero scarica da solo l'uscita con il carico confermato (tests/ui/scarico.mjs): per provare la finestra
// della partenza a mano (7) e la correzione di un'uscita (8) si spegne «Scarico automatico al numero» fino alla fine (si pubblica spento: prima lo si accende all'inizio).
await post({ type: 'carichi.update', settings: { autoUnload: false } });
await post({ type: 'ts.issue', entries: [{ orderIds: [o3], kind: 'DDT', number: '130', date: today }], source: 'mano' });
const sizes = { telefono: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, desktop: { width: 1440, height: 900 } };
for (const [name, viewport] of Object.entries(sizes)) {
  await page.setViewportSize(viewport);
  await page.goto(base + '/#orders');
  await card('Forno PROVA Verdi').getByRole('button', { name: 'Registra la partenza' }).waitFor();
  await typography('article.oc', `scheda dell’ordine ${name}`);
  if (name === 'telefono') await card('Forno PROVA Verdi').screenshot({ path: `${out}/scheda-ritiro-390.png` });
  await card('Forno PROVA Verdi').getByRole('button', { name: 'Registra la partenza' }).click();
  await dialog().locator('.dispatch-doc').waitFor();
  await typography('.modal', `finestra della partenza ${name}`);
  if (name === 'telefono') { await page.screenshot({ path: `${out}/partenza-390.png` }); await page.locator('.modal').first().screenshot({ path: `${out}/partenza-390-intera.png` }); }
  await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'detached' });
  // Pronto cambiato dopo il DDT 129: il numero si conferma dal pulsante principale «Salva il numero» (non più in «Altro»).
  await card('Bar PROVA Rossi').getByRole('button', { name: 'Salva il numero' }).click(); await dialog().waitFor();
  await typography('.modal', `documento a mano ${name}`);
  if (name === 'telefono') await page.screenshot({ path: `${out}/documento-a-mano-390.png` });
  await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'detached' });
}
log('tipografia (nero, peso 400), campi di almeno 38 px e niente scorrimento orizzontale a 390, 820 e 1440 px');

// 8. «Correggi un’uscita» su un pronto senza documento con un'uscita già partita: la finestra parte dalla correzione
// dell'ultima uscita (non dal blocco «Manca il documento»); «Nuova uscita» resta bloccata e la coda propone la scheda TeamSystem.
await post({ type: 'customer.add', customer: { code: '8104', name: 'Gelateria PROVA Neri', delivery: 'ritira', addresses: [] } });
s = await stateOf();
await post({ type: 'order.create', order: { customerId: cust('8104').id, delivery: 'ritira', lines: [{ lotId: lot('261205'), quantity: 20 }] } });
const o4 = (await stateOf()).orders.at(-1).id;
await post({ type: 'order.prepare', orderId: o4, lines: [{ lotId: lot('261205'), quantity: 12, reason: 'mancano' }] });
await post({ type: 'ts.issue', entries: [{ orderIds: [o4], kind: 'DDT', number: '131', date: today }], source: 'mano' });
await post({ type: 'order.dispatch', orderId: o4, quantities: [{ lotId: lot('261205'), quantity: 12 }], doc: { kind: 'DDT', number: '131', date: today }, load: { pallets: 1, epalOut: 0, epalIn: 0 } }); // ritira: nessun mezzo
await post({ type: 'order.prepare', orderId: o4 });
assert.equal((await stateOf()).orders.find(x => x.id === o4).status, 'prepared', 'residuo pronto, uscita 2 senza documento');
await page.goto(base + '/#orders');
await card('Gelateria PROVA Neri').getByText('In attesa del documento di TeamSystem').waitFor();
await card('Gelateria PROVA Neri').getByRole('button', { name: 'Correggi un’uscita' }).click();
await dialog().getByRole('heading', { name: /^Registra la partenza/ }).waitFor();
assert.equal(await dialog().locator('select[name="exit"]').inputValue(), '1', '«Correggi un’uscita» parte dalla correzione dell’uscita 1');
await dialog().getByText('Correzione: cambia solo le quantità.').waitFor();
assert.equal(await dialog().getByText('Manca il documento di TeamSystem').count(), 0, 'niente blocco sulla correzione');
assert.equal(await dialog().getByRole('button', { name: 'Registra la partenza' }).isVisible(), true, 'pulsante presente sulla correzione');
assert.ok(await dialog().locator('input[name^="qty-"]').count() > 0, 'campi delle quantità presenti');
await page.locator('.modal').first().screenshot({ path: `${out}/correggi-uscita-1440.png` });
// Scegliendo «Nuova uscita» torna il blocco: senza documento la nuova uscita non parte.
await dialog().locator('select[name="exit"]').focus(); await dialog().locator('select[name="exit"]').selectOption('nuova'); // come chi usa la tendina
await dialog().getByText('Manca il documento di TeamSystem').waitFor();
assert.equal(await dialog().getByRole('button', { name: 'Registra la partenza' }).isVisible(), false, 'nuova uscita senza documento: niente pulsante');
await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'detached' });
await page.goto(base + '/#overview');
const queueNeri = page.locator('.queue-item', { hasText: 'Gelateria PROVA Neri' });
await queueNeri.getByRole('button', { name: 'Apri la scheda TeamSystem' }).waitFor();
assert.equal(await queueNeri.getByRole('button', { name: /Registra (la )?partenza/ }).count(), 0, 'coda: senza documento niente partenza');
log('«Correggi un’uscita» senza documento: parte dalla correzione dell’ultima uscita con il pulsante; «Nuova uscita» resta bloccata e la coda propone la scheda TeamSystem');
assert.deepEqual(errors.filter(e => !/Failed to load resource|ERR_CONNECTION_RESET|ERR_TIMED_OUT|net::/.test(e)), [], 'no runtime errors');
await browser.close();
console.log('CARICHI PARTENZA SUPERATO');
