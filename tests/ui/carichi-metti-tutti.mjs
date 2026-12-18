/**
 * Correzione giro 1 (osservatore, «un solo camion»): con un solo mezzo attivo e l'ATP valido la colonna «Da assegnare»
 * dei Carichi offre «Metti tutti sul <mezzo>»; un clic mette tutti i clienti da assegnare in bozza su quel mezzo e
 * «Salva il piano» fa una sola POST load.plan. Il mezzo proposto è quello di vehicleProposal (decisione 1 del capo-squadra,
 * tests/pallets-confirm.test.ts). Con due mezzi attivi il pulsante non c'è (tests/ui/carichi-schermata.mjs non lo vede).
 * Poi la domanda della partenza parziale è nella pagina, non più una finestra del browser (correzione giro 1): un ordine
 * «aspetta tutto» con una parte da produrre, «Conferma il carico» con il codice del foglio → «Il cliente aveva chiesto tutto
 * insieme: parte lo stesso?»; «No, torna alla conferma» non salva, «Sì, parte lo stesso» salva il pronto.
 * Solo dati PROVA, archivio di prova VUOTO (locale.sh riparti).
 * Uso: node tests/ui/carichi-metti-tutti.mjs http://127.0.0.1:5221 [outDir] (outDir fuori dal repository).
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { orderSheetCode } from '../../lib/domain.ts';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => {
  const { version } = await api();
  const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'metti-tutti-' + crypto.randomUUID() }) });
  assert.equal(res.status, 200, await res.text());
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'serve l’archivio di prova vuoto');
const romeToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Dati PROVA: un articolo, un solo mezzo con l'ATP valido, tre clienti «consegniamo noi» con l'ordine di oggi, nessuno nel piano.
await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
await post({ type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2099-12-01', area: 'Cella PROVA', quantity: 300 } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } });
for (const [code, name, address] of [['9201', 'Bar Uno PROVA', 'Via PROVA 1, Verona'], ['9202', 'Bar Due PROVA', 'Via PROVA 2, Verona'], ['9203', 'Bar Tre PROVA', 'Via PROVA 3, Verona']]) {
  await post({ type: 'customer.add', customer: { code, name, delivery: 'noi', addresses: [{ address }] } });
}
s = await stateOf();
for (const cu of s.customers) {
  await post({ type: 'order.create', order: { customerId: cu.id, delivery: 'noi', deliveryAddressId: cu.addresses[0].id, date: romeToday, lines: [{ productId: s.products[0].id, quantity: 10 }] } });
}
await post({ type: 'customer.add', customer: { code: '9204', name: 'Forno Quattro PROVA', delivery: 'ritira', addresses: [] } });
s = await stateOf();
const ritira = s.customers.find(x => x.code === '9204');
// 300 in cella, 30 prenotati: 400 = 270 subito e 130 da produrre; il cliente vuole tutto insieme.
await post({ type: 'order.create', order: { customerId: ritira.id, delivery: 'ritira', date: romeToday, waitAll: true, lines: [{ productId: s.products[0].id, quantity: 400 }] } });
s = await stateOf();
const noi = s.orders.filter(o => o.delivery === 'noi');
assert.equal(noi.length, 3);
assert.ok(noi.every(o => !o.plan?.vehicleId), 'all’inizio nessuno è su un mezzo');

const browser = await chromium.launch({ args: ['--lang=it-IT'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'it-IT' });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const posts = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/workspace')) posts.push(r.postDataJSON()?.action); });
try {
  await page.goto(base + '/#loads');
  await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' });
  await page.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor();
  const all = page.getByRole('button', { name: 'Metti tutti sul Furgone PROVA 1' });
  await all.waitFor();
  await page.screenshot({ path: `${out}/metti-tutti-prima.png` });
  await all.click();
  await page.locator('.loads-draftbar').getByText('Piano di carico modificato, non ancora salvato.').waitFor();
  assert.equal(await all.count(), 0, 'nessuno resta da assegnare: il pulsante sparisce');
  const before = posts.length;
  await page.getByRole('button', { name: 'Salva il piano' }).click();
  await page.getByText('Piano di carico salvato').first().waitFor();
  assert.deepEqual(posts.slice(before).map(a => a.type), ['load.plan'], 'una sola POST');
  s = await stateOf();
  const planned = s.orders.filter(o => o.delivery === 'noi');
  assert.deepEqual(planned.map(o => o.plan?.vehicleId), planned.map(() => s.vehicles[0].id), 'tutti sul Furgone PROVA 1');
  assert.deepEqual(planned.map(o => o.plan?.stop).sort(), [1, 2, 3], 'fermate 1, 2 e 3');
  await page.screenshot({ path: `${out}/metti-tutti-dopo.png` });
  log('un solo mezzo con ATP valido: «Metti tutti sul Furgone PROVA 1» mette i 3 clienti in bozza, «Salva il piano» = una POST');

  // Domanda nella pagina: ordine «aspetta tutto» che parte a metà.
  await page.getByRole('navigation').getByRole('button', { name: 'Ordini' }).click();
  const card = page.locator('article.oc').filter({ hasText: 'Forno Quattro PROVA' });
  await card.getByRole('button', { name: 'Conferma il carico' }).click();
  const prep = page.getByRole('dialog').last();
  const big = s.orders.find(o => o.customerId === ritira.id);
  await prep.locator('input[name="sheetCode"]').fill(orderSheetCode(big));
  await prep.getByRole('button', { name: /Tutto come da foglio/ }).click();
  const ask = page.getByRole('alertdialog');
  await ask.getByText('Il cliente aveva chiesto tutto insieme: parte lo stesso?').waitFor();
  await ask.screenshot({ path: `${out}/domanda-nella-pagina.png` });
  const n = posts.length;
  await ask.getByRole('button', { name: 'No, torna alla conferma' }).click();
  await ask.waitFor({ state: 'detached' });
  assert.equal(posts.length, n, '«No»: nessun salvataggio');
  await prep.getByRole('button', { name: /Tutto come da foglio/ }).click();
  await ask.getByRole('button', { name: 'Sì, parte lo stesso' }).click();
  await ask.waitFor({ state: 'detached' });
  for (let i = 0; i < 30 && (await stateOf()).orders.find(o => o.id === big.id).status !== 'prepared'; i++) await page.waitForTimeout(500);
  assert.equal((await stateOf()).orders.find(o => o.id === big.id).status, 'prepared', '«Sì»: pronto salvato');
  log('domanda nella pagina: «No, torna alla conferma» non salva, «Sì, parte lo stesso» salva il pronto');
  assert.deepEqual(errors, [], 'nessun errore in console');
  console.log('METTI TUTTI SUPERATO');
} catch (e) {
  await page.screenshot({ path: `${out}/metti-tutti-errore.png` }).catch(() => {});
  throw e;
} finally {
  await browser.close();
}
