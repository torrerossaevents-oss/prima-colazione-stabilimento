/**
 * Flusso completo, pezzo F8a (14/12/2026): avvisi del flusso e fascia rossa, su un gestionale LOCALE con archivio di
 * prova VUOTO. Solo dati PROVA. Si prova a 1440 px e a 390×844:
 * - «Da scaricare» (numero registrato, magazzino non sceso): rosso in cima a «Da fare adesso», nella fascia in cima a
 *   ogni pagina e nel titolo della scheda del browser «(!) Da scaricare»;
 * - «Da chiarire»: ambra all'inizio, dopo 16 minuti (orologio del browser spostato avanti) rosso, nella fascia e nel
 *   titolo «(!) Da chiarire · Da scaricare»;
 * - caso 9: correzione della partenza (+5) su un'uscita con pedane = ambra «Pedane dell’uscita 1 da aggiornare», con un
 *   clic apre «Correggi le pedane» sull'uscita 1;
 * - «Parte più tardi»: ambra «Catena del freddo»;
 * - ogni avviso della fascia porta con un clic all'ordine; il laboratorio vede la stessa fascia;
 * - scheda dell'ordine: passo «Carico confermato» e «Partito» fermo;
 * - fascia: testo bianco peso 400 sul rosso, niente scorrimento orizzontale, pulsanti di almeno 44 px a 390 px.
 * Uso: gestionale di prova acceso e vuoto, poi: node tests/ui/fascia.mjs http://127.0.0.1:5212 <cartella fuori dal repo>
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-fascia-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { action = await withSheet(base, action);
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'fascia-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue;
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const plusDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// Dati PROVA: due articoli, tre lotti, tre clienti, un furgone.
for (const [code, name] of [['00123', 'Cornetto vuoto PROVA'], ['00124', 'Cornetto albicocca PROVA']]) await post({ type: 'product.add', product: { code, name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const pid = code => s.products.find(p => p.code === code).id;
for (const [p, code, expiry, quantity] of [['00123', '261204', '2027-12-04', 300], ['00123', '261205', '2027-12-05', 100], ['00124', '261206', '2027-12-06', 100]])
  await post({ type: 'lot.receive', lot: { productId: pid(p), code, expiry, area: 'Cella PROVA', quantity } });
await post({ type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }] } });
await post({ type: 'customer.add', customer: { code: '8102', name: 'Bar PROVA Rossi', delivery: 'noi', addresses: [{ address: 'Piazza di Prova 1 (prova)' }] } });
await post({ type: 'customer.add', customer: { code: '8103', name: 'Forno PROVA Verdi', delivery: 'ritira', addresses: [] } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03' } });
await post({ type: 'carichi.update', settings: { autoUnload: true } }); // scarico al numero acceso: si pubblica spento (revisione #78, difetto 6)
s = await stateOf();
const lot = code => s.lots.find(l => l.code === code).id;
const M1 = s.vehicles[0].id;
const newOrder = async (code, lines) => { const c = s.customers.find(x => x.code === code); await post({ type: 'order.create', order: { customerId: c.id, delivery: c.delivery, ...(c.delivery === 'ritira' ? {} : { deliveryAddressId: c.addresses[0].id }), lines: lines.map(([l, quantity]) => ({ lotId: lot(l), quantity })) } }); return (await stateOf()).orders.at(-1).id; };
const toTs = async (id, number, kind = 'DDT') => {
  await post({ type: 'ts.send', groups: [{ orderIds: [id], kind }] });
  const o = (await stateOf()).orders.find(x => x.id === id);
  await post({ type: 'ts.issue', entries: [{ ref: o.ts.ref, number, date: today }], source: 'mano' });
};
const order = async id => (await stateOf()).orders.find(o => o.id === id);

// C, caso 9: 65 + 10 chiesti, pronti 60 + 10 con le pedane, DDT 812 = scarico automatico; poi la correzione +5.
const C = await newOrder('8101', [['261204', 65], ['261206', 10]]);
await post({ type: 'order.prepare', orderId: C, lines: [{ lotId: lot('261204'), quantity: 60, reason: 'mancano' }, { lotId: lot('261206'), quantity: 10 }], load: { pallets: [{ k: 'intera', r: [[lot('261204'), 54]] }, { k: 'mista', r: [[lot('261204'), 6], [lot('261206'), 10]] }], vehicleId: M1 } });
await toTs(C, '812');
assert.equal((await order(C)).status, 'partial', 'scarico automatico dell’uscita 1');
await post({ type: 'order.prepare', orderId: C });
await post({ type: 'order.dispatch', orderId: C, correctionOf: 1 });
// D: ritira, fattura 45 scaricata al numero, poi «Parte più tardi» in cella fra due giorni.
const D = await newOrder('8103', [['261205', 20]]);
await post({ type: 'order.prepare', orderId: D });
await toTs(D, '45', 'FA');
await post({ type: 'order.notLeft', orderId: D, n: 1, mode: 'later', day: plusDays(today, 2), where: 'cella', reason: 'Cliente non passato (prova)' });
// A: confermato con le pedane, poi il furgone si disattiva: DDT 813 registrato, magazzino non sceso.
const A = await newOrder('8101', [['261204', 54], ['261206', 10]]);
await post({ type: 'order.prepare', orderId: A, load: { pallets: [{ k: 'intera', r: [[lot('261204'), 54]] }, { k: 'strati', r: [[lot('261206'), 10]] }], vehicleId: M1, epalOut: 2 } });
await post({ type: 'vehicle.active', vehicleId: M1, active: false });
await toTs(A, '813');
assert.equal((await order(A)).status, 'prepared', 'A: numero registrato, scarico fermo');
// B: «Da chiarire» adesso (ora del server).
const B = await newOrder('8102', [['261204', 20]]);
await post({ type: 'order.unclear', orderId: B, note: 'Lotto illeggibile sul foglio (prova)', row: 1 });
const short = id => id.slice(0, 8).toUpperCase();

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const ctx = await browser.newContext({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/409|Conflict/.test(m.text())) errors.push(m.text()); });
await page.clock.install({ time: Date.now() });
const band = () => page.locator('.flow-band');
const queue = () => page.locator('ul.queue');
const titleOf = () => page.title();

/** Fascia: testo bianco peso 400 sul rosso, niente esce a destra, con minTouch pulsanti alti almeno 44 px. */
async function lookBand(p, where, minTouch = false) {
  const r = await p.locator('.flow-band').evaluate((root, minTouch) => {
    const bad = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement; if (!el || !walker.currentNode.textContent.trim() || !el.getClientRects().length) continue;
      const st = getComputedStyle(el);
      if (st.color !== 'rgb(255, 255, 255)' || st.fontWeight !== '400') bad.push(`«${walker.currentNode.textContent.trim().slice(0, 30)}» ${st.color} w${st.fontWeight}`);
    }
    const small = minTouch ? [...root.querySelectorAll('button, .flow-band-go')].filter(x => x.getBoundingClientRect().height < 43.5).map(x => `«${x.textContent.trim().slice(0, 25)}» ${Math.round(x.getBoundingClientRect().height)}`) : [];
    const wide = [...root.querySelectorAll('*')].filter(x => x.getClientRects().length && x.getBoundingClientRect().right > window.innerWidth + 1).map(x => x.className).slice(0, 5);
    return { bad, small, wide, bg: getComputedStyle(root).backgroundColor, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  }, minTouch);
  assert.deepEqual(r.bad, [], `${where}: testo bianco peso 400`);
  assert.deepEqual(r.small, [], `${where}: pulsanti di almeno 44 px`);
  assert.deepEqual(r.wide, [], `${where}: niente esce a destra`);
  assert.equal(r.overflow, false, `${where}: niente scorrimento orizzontale`);
  assert.equal(r.bg, 'rgb(168, 32, 26)', `${where}: fascia rossa`);
}

// 1. Panoramica: rosso «Da scaricare» in cima, ambra per «Da chiarire», pedane e catena del freddo.
await page.goto(base + '/#overview'); await page.waitForLoadState('networkidle');
await queue().waitFor();
const firstItem = queue().locator('li').first();
assert.match(await firstItem.innerText(), /Da scaricare: Market PROVA Bianchi/);
assert.match(await firstItem.innerText(), /DDT 813 del .* registrato, il magazzino non è sceso\. Il mezzo Furgone PROVA 1 è disattivato: registra la partenza con un altro mezzo\./);
assert.equal(await firstItem.getAttribute('class'), 'queue-item stop');
await queue().getByText(/^Da chiarire da \d+ min: Bar PROVA Rossi$/).waitFor();
assert.equal(await queue().locator('li', { hasText: 'Da chiarire' }).getAttribute('class'), 'queue-item warn');
await queue().getByText('Pedane dell’uscita 1 da aggiornare: Market PROVA Bianchi').waitFor();
await queue().getByText(/^Catena del freddo: Forno PROVA Verdi, parte il \d\d\/\d\d$/).waitFor();
assert.equal(await queue().locator('li', { hasText: 'Bar PROVA Rossi' }).count(), 1, 'Bar: una sola voce (niente «Da preparare» doppio)');
assert.equal(await band().locator('li').count(), 1);
await band().getByText('Da scaricare: Market PROVA Bianchi').waitFor();
assert.match(await titleOf(), /^\(!\) Da scaricare – /);
await lookBand(page, 'fascia 1440');
await page.screenshot({ path: `${out}/1-panoramica-1440.png` });
log('panoramica: «Da scaricare» rosso in cima e nella fascia, titolo «(!) Da scaricare»; ambra: da chiarire, pedane, catena del freddo');

// 2. Dopo 16 minuti «Da chiarire» diventa rosso: fascia con due voci e titolo con tutte e due le parole.
await page.clock.fastForward('16:30');
await band().getByText(/^Da chiarire da 1[67] min: Bar PROVA Rossi$/).waitFor();
assert.equal(await band().locator('li').count(), 2);
assert.equal(await queue().locator('li', { hasText: 'Da chiarire' }).getAttribute('class'), 'queue-item stop');
assert.match(await titleOf(), /^\(!\) Da chiarire · Da scaricare – /);
await page.screenshot({ path: `${out}/2-fascia-16-minuti-1440.png` });
log('16 minuti: «Da chiarire» rosso nella fascia e in «Da fare adesso»; titolo «(!) Da chiarire · Da scaricare»');

// 3. La fascia c'è su ogni pagina (menu laterale, senza ricaricare).
for (const name of ['Magazzino', 'Produzione', 'Ordini', 'Calendario', 'Carichi', 'Clienti', 'Storico attività']) {
  const nav = page.locator('nav[aria-label="Navigazione principale"]').getByRole('button', { name, exact: false }).first();
  await nav.click(); await band().getByText('Da scaricare: Market PROVA Bianchi').waitFor();
  assert.equal(await band().locator('li').count(), 2, `fascia su ${name}`);
}
log('fascia su Magazzino, Produzione, Ordini, Calendario, Carichi, Clienti e Storico');

// 4. Un clic sulla fascia porta all'ordine.
await page.locator('nav[aria-label="Navigazione principale"]').getByRole('button', { name: 'Magazzino' }).first().click();
await band().locator('li', { hasText: 'Bar PROVA Rossi' }).getByRole('button').click();
await page.waitForURL(/#orders$/);
const cardB = page.locator('article.oc', { hasText: 'Ordine ' + short(B) });
await cardB.waitFor();
assert.equal(await page.locator('article.oc').count(), 1, 'solo l’ordine dell’avviso');
await band().locator('li', { hasText: 'Market PROVA Bianchi' }).getByRole('button').click();
const cardA = page.locator('article.oc', { hasText: 'Ordine ' + short(A) });
await cardA.waitFor();
// Scheda dell'ordine: «Carico confermato» fatto, «Partito» fermo.
const stepState = async (card, name) => card.locator('.oc-flow-steps li', { hasText: name }).getAttribute('class');
assert.equal(await stepState(cardA, 'Carico confermato'), 'done');
assert.equal(await stepState(cardA, 'Partito'), 'stopped');
await page.screenshot({ path: `${out}/3-ordine-dalla-fascia-1440.png` });
log('un clic sulla fascia apre l’ordine; la scheda ha «Carico confermato» e «Partito» fermo');

// 5. Caso 9: «Aggiorna le pedane» apre «Correggi le pedane» sull'uscita 1.
await page.locator('a.brand').click(); await queue().waitFor();
const pedane = queue().locator('li', { hasText: 'Pedane dell’uscita 1 da aggiornare' });
await pedane.getByRole('button', { name: 'Aggiorna le pedane' }).click();
const dialog = page.getByRole('dialog').last();
await dialog.getByRole('heading', { name: 'Correggi le pedane' }).waitFor();
await dialog.getByText(/Market PROVA Bianchi · uscita 1 · DDT 812/).waitFor();
assert.equal(await dialog.locator('input[name="exit"]').inputValue(), '1');
await dialog.getByText('Le pedane salvate non tornano con i lotti partiti: riscrivile come sul foglio.').waitFor();
await page.screenshot({ path: `${out}/4-aggiorna-pedane-1440.png` });
await dialog.getByRole('button', { name: 'Chiudi finestra' }).click();
log('caso 9: l’avviso ambra apre «Correggi le pedane» sull’uscita 1');

// 6. Telefono 390×844: fascia leggibile, niente scorrimento orizzontale, pulsanti da 44 px.
const phone = await browser.newContext({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const mobile = await phone.newPage();
await mobile.clock.install({ time: Date.now() + 17 * 60_000 });
await mobile.goto(base + '/#overview'); await mobile.waitForLoadState('networkidle');
await mobile.locator('.flow-band li').nth(1).waitFor();
await lookBand(mobile, 'fascia 390', true);
await mobile.screenshot({ path: `${out}/5-fascia-390.png` });
await mobile.locator('.flow-band li', { hasText: 'Market PROVA Bianchi' }).getByRole('button').click();
await mobile.locator('article.oc', { hasText: 'Ordine ' + short(A) }).waitFor();
assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'telefono: niente scorrimento orizzontale sulla scheda');
await mobile.screenshot({ path: `${out}/6-ordine-390.png` });
await phone.close();
log('390×844: fascia bianca su rosso, peso 400, pulsanti da 44 px, un clic all’ordine, niente scorrimento orizzontale');

// 7. Laboratorio: la stessa fascia (ruolo letto dal server simulato); «Aggiorna le pedane» diventa «Apri l’ordine».
await page.route('**/api/workspace', async route => {
  if (route.request().method() !== 'GET') return route.continue();
  const res = await route.fetch(); const body = await res.json();
  await route.fulfill({ response: res, json: { ...body, role: 'laboratorio' } });
});
await page.reload(); await page.waitForLoadState('networkidle');
await band().getByText('Da scaricare: Market PROVA Bianchi').waitFor();
assert.equal(await band().locator('li').count(), 2, 'laboratorio: stessa fascia');
assert.equal(await queue().locator('li', { hasText: 'Pedane dell’uscita 1 da aggiornare' }).getByRole('button', { name: 'Apri l’ordine' }).count(), 1);
await band().locator('li', { hasText: 'Bar PROVA Rossi' }).getByRole('button').click();
await page.locator('article.oc', { hasText: 'Ordine ' + short(B) }).waitFor();
await page.unroute('**/api/workspace');
log('laboratorio: stessa fascia, un clic all’ordine; pedane: «Apri l’ordine»');

// 8. Il furgone torna attivo e A parte a mano: «Da scaricare» sparisce, il titolo torna «(!) Da chiarire».
await post({ type: 'vehicle.active', vehicleId: M1, active: true });
await post({ type: 'order.dispatch', orderId: A, load: { pallets: 2, epalOut: 2, vehicleId: M1 } });
await page.reload(); await page.waitForLoadState('networkidle');
await band().getByText(/Da chiarire da \d+ min: Bar PROVA Rossi/).waitFor();
assert.equal(await band().locator('li').count(), 1);
assert.match(await titleOf(), /^\(!\) Da chiarire – /);
await post({ type: 'order.prepare', orderId: B });
await page.reload(); await page.waitForLoadState('networkidle');
await page.locator('a.brand').click(); await queue().waitFor();
assert.equal(await band().count(), 0, 'nessun rosso: niente fascia');
assert.doesNotMatch(await titleOf(), /\(!\)/);
log('partenza a mano e conferma del carico: la fascia e il «(!)» del titolo spariscono');

assert.deepEqual(errors, [], 'nessun errore nella console');
await browser.close();
log('fatto, foto in', out);
