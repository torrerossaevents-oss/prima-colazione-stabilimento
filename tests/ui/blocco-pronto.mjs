/**
 * «Annulla pronto e blocca» (decisione di Teo del 15/12/2026), nella finestra «Blocco» di Magazzino › Per lotto. Su un
 * gestionale LOCALE con archivio di prova VUOTO, solo dati PROVA. Si prova:
 * - lotto in un ordine pronto: elenco dell'ordine e pulsante; un clic = pronto annullato (storico come «Annulla pronto») e
 *   lotto bloccato, in un evento;
 * - lotto in un ordine pronto con il documento emesso in TeamSystem: niente pulsante, il messaggio dice di correggere prima
 *   in TeamSystem; il blocco normale resta rifiutato e il lotto non cambia;
 * - lotto in nessun ordine: finestra di prima, senza elenco;
 * - collaudo 15/12: con una quantità che sta nella parte non pronta (fino a 50 qui) niente pulsante e la frase «basta
 *   Conferma e salva»; il pulsante compare scrivendo di più; dopo, il messaggio dice quali lotti ha preso l'ordine;
 * - 1440 px e 390×844: niente scorrimento orizzontale, testo del riquadro nero peso 400.
 * Uso: gestionale di prova acceso e vuoto, poi: node tests/ui/blocco-pronto.mjs http://127.0.0.1:5221 <cartella fuori dal repo>
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-blocco-pronto-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { action = await withSheet(base, action);
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'blocco-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue;
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });

// Dati PROVA. 00123: 261204 (200), 261205 (100), 261206 (50).
await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
for (const [code, expiry, quantity] of [['261204', '2027-12-04', 200], ['261205', '2027-12-05', 100], ['261206', '2027-12-06', 50]])
  await post({ type: 'lot.receive', lot: { productId: s.products[0].id, code, expiry, area: 'Cella PROVA', quantity } });
await post({ type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }] } });
await post({ type: 'customer.add', customer: { code: '8102', name: 'Bar PROVA Rossi', delivery: 'noi', addresses: [{ address: 'Piazza di Prova 1 (prova)' }] } });
s = await stateOf();
const lot = code => s.lots.find(l => l.code === code);
const newOrder = async (code, lines) => { const c = s.customers.find(x => x.code === code); await post({ type: 'order.create', order: { customerId: c.id, delivery: c.delivery, deliveryAddressId: c.addresses[0].id, lines: lines.map(([l, quantity]) => ({ lotId: lot(l).id, quantity })) } }); return (await stateOf()).orders.at(-1).id; };
const A = await newOrder('8101', [['261204', 150]]);
await post({ type: 'order.prepare', orderId: A });
const B = await newOrder('8102', [['261205', 80]]);
await post({ type: 'order.prepare', orderId: B });
await post({ type: 'ts.send', groups: [{ orderIds: [B], kind: 'DDT' }] });
await post({ type: 'ts.issue', entries: [{ ref: (await stateOf()).orders.find(o => o.id === B).ts.ref, number: '912', date: today }], source: 'mano' });
s = await stateOf();
assert.equal(s.orders.find(o => o.id === A).status, 'prepared'); assert.equal(s.orders.find(o => o.id === B).status, 'prepared', 'B pronto con il DDT emesso');

const browser = await chromium.launch({ args: ['--lang=it-IT'] });
const errors = [];
const openBlock = async (page, code) => {
  await page.goto(base + '/#inventory'); await page.reload(); await page.waitForLoadState('networkidle');
  await page.getByRole('tab', { name: /^Giacenze e lotti/ }).click();
  await page.getByRole('button', { name: 'Per lotto', exact: true }).click();
  const row = page.locator('tr', { hasText: `lotto ${code}` }).first();
  await row.getByRole('button', { name: 'Blocco', exact: true }).click();
  const dialog = page.locator('form').filter({ has: page.locator('input[name="blocked"]') });
  await dialog.waitFor();
  return dialog;
};
const noScroll = async (page, what) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), `${what}: niente scorrimento orizzontale`);

for (const [width, height] of [[390, 844], [1440, 900]]) {
  const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width, height } });
  page.on('pageerror', e => errors.push(e.message)); // 422 = il blocco normale rifiutato apposta (caso 4).
  page.on('console', m => { if (m.type() === 'error' && !/409|Conflict|422/.test(m.text())) errors.push(m.text()); });
  // Documento emesso: niente pulsante, messaggio di TeamSystem.
  let d = await openBlock(page, '261205');
  const stopBox = d.locator('.block-ready');
  await assert.doesNotReject(stopBox.waitFor());
  const stopText = await stopBox.innerText();
  assert.match(stopText, /Questo lotto è in un ordine già pronto: Bar PROVA Rossi \(80 CRT\)\./);
  assert.match(stopText, /ha già il DDT 912 del \d\d\/\d\d\/\d{4} emesso in TeamSystem: da qui non si tocca\. Correggi prima in TeamSystem/);
  assert.equal(await d.getByRole('button', { name: 'Annulla pronto e blocca' }).count(), 0, 'niente pulsante');
  const style = await stopBox.locator('p').first().evaluate(e => { const c = getComputedStyle(e); return [c.color, c.fontWeight]; });
  assert.deepEqual(style, ['rgb(0, 0, 0)', '400']);
  await noScroll(page, `${width} documento emesso`);
  await page.screenshot({ path: `${out}/blocco-emesso-${width}.png`, fullPage: false });
  log(`${width}: documento emesso = niente pulsante, messaggio TeamSystem`);
  if (width === 1440) {
    await d.locator('input[name="blocked"]').fill('60');
    await d.getByRole('button', { name: 'Conferma e salva' }).click();
    await d.getByRole('alert').filter({ hasText: 'già pronto: non farlo partire' }).waitFor();
    assert.equal((await stateOf()).lots.find(l => l.code === '261205').blocked, 0, 'blocco normale rifiutato, lotto invariato');
    log('blocco normale con ordine pronto: rifiutato come prima');
  }
  // Lotto in nessun ordine: finestra di prima.
  d = await openBlock(page, '261206');
  assert.equal(await d.locator('.block-ready').count(), 0, 'niente elenco');
  log(`${width}: lotto in nessun ordine = finestra di prima`);
  // Lotto nell'ordine pronto A: elenco e pulsante.
  d = await openBlock(page, '261204');
  const box = d.locator('.block-ready');
  assert.match(await box.innerText(), /Questo lotto è in un ordine già pronto: Market PROVA Bianchi \(150 CRT\)\./);
  const button = d.getByRole('button', { name: 'Annulla pronto e blocca' });
  // Collaudo 15/12: 0 e 10 stanno nella parte non pronta (fino a 50): niente pulsante, basta «Conferma e salva».
  for (const v of ['0', '10', '50']) {
    if (v !== '0') await d.locator('input[name="blocked"]').fill(v);
    assert.equal(await button.count(), 0, `niente pulsante con ${v}`);
    assert.match(await box.innerText(), /Fino a 50 CRT bloccati la merce dell’ordine pronto non si tocca: basta «Conferma e salva»\./);
  }
  await d.locator('input[name="blocked"]').fill('100');
  assert.equal(await button.count(), 1);
  assert.match(await box.innerText(), /Gli ordini possono prendere subito altri lotti: dopo, ristampa il foglio del magazzino\./);
  const h = await button.evaluate(e => e.getBoundingClientRect().height); assert.ok(h >= 34, `pulsante alto ${h}`); // 44 px solo con il tocco (pointer: coarse in globals.css)
  await noScroll(page, `${width} ordine pronto`);
  await page.screenshot({ path: `${out}/blocco-pronto-${width}.png`, fullPage: false });
  if (width === 1440) {
    await button.click();
    await page.getByText('Pronto annullato e lotto bloccato. L’ordine ha preso subito altri lotti: Market PROVA Bianchi (lotti 261205, 261206). Ristampa il foglio del magazzino.').first().waitFor();
    s = await stateOf();
    assert.equal(s.lots.find(l => l.code === '261204').blocked, 100);
    assert.equal(s.orders.find(o => o.id === A).status, 'reserved', 'A non è più pronto');
    const ev = (await api()).recentAudit.filter(e => e.action === 'lot.block').map(e => e.detail).join('\n');
    assert.match(ev, /Ordine Market PROVA Bianchi: pronto dell’uscita 1 annullato\. Motivo: blocco del lotto 261204 \(«Annulla pronto e blocca»\)\./);
    assert.match(ev, /Lotto 261204: quantità bloccata impostata a 100\./);
    log('«Annulla pronto e blocca»: pronto annullato, lotto bloccato a 100, storico come «Annulla pronto», messaggio con i lotti presi');
  } else log(`${width}: elenco e pulsante leggibili`);
  await page.close();
}
await browser.close();
assert.deepEqual(errors, [], 'nessun errore nella pagina');
log('nessun errore nella pagina');
