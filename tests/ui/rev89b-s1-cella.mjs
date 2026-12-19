/**
 * Revisione PR #89, secondo giro, gruppo s1 · caso A1 6 → 7 sull'iPad finto (WebKit, il motore di Safari, 810×1080 e
 * 1080×810, tocco). Ordine da 108 su tre pedane caricate (54, 30, 24), uscita da 54: nessuna parte a caso, tutte «da
 * confermare». In cella si legge la 0003 (scheda gialla «Da confermare», 2 bip) e poi il posto LA07: la 0003 torna in
 * cella, la 0004 e la 0005 risultano partite con l'uscita 1, l'avviso «quali sono partite?» sparisce.
 * Il server è finto: ogni POST passa da applyAction (le regole vere). Solo dati PROVA, stato solo in memoria.
 * Uso: node tests/ui/rev89b-s1-cella.mjs http://127.0.0.1:5261 [cartella delle foto, fuori dal repository]
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { applyAction, initialState } from '../../lib/domain.ts';
import { palletIssues } from '../../lib/pallets-issues.ts';

const require = createRequire(import.meta.url);
const { webkit } = require('playwright');
const base = process.argv[2] || 'http://127.0.0.1:5261';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
if (/:5173$/.test(base)) throw new Error('Mai la porta 5173.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);

let k = 0;
const run = (s, a) => applyAction(s, a, { now: new Date().toISOString(), id: () => `prova-${++k}`, actor: 'Magazzino PROVA', legacyDispatch: true });
let s = initialState();
s = run(s, { type: 'pallet.config', on: true });
s = run(s, { type: 'product.add', product: { code: 'S1-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
s = run(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
s = run(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 108 } });
s = run(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } });
const L1 = s.lots[0].id; const c = s.customers[0];
s = run(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, lines: [{ lotId: L1, quantity: 108 }] } });
const o = s.orders.at(-1); s = run(s, { type: 'order.prepare', orderId: o.id });
const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const P = n => `P261215000${n}`;
s = { ...s, pallets: [[3, 54], [4, 30], [5, 24]].map(([n, q], i) => ({ c: P(n), s: 'k', r: [[L1, q]], o: o.id, d: day, t: new Date().toISOString(), l: `LA0${i + 1}` })) };
s = run(s, { type: 'order.dispatch', orderId: o.id, documentRef: 'DDT PROVA 1', quantities: [{ lotId: L1, quantity: 54 }], load: { pallets: 1, epalOut: 0, vehicleId: s.vehicles[0].id }, note: 'PROVA' });
for (const n of [3, 4, 5]) assert.equal(s.pallets.find(p => p.c === P(n)).q, 1, `prima: ${P(n)} da confermare`);
assert.ok(palletIssues(s, day).some(i => /quali sono partite/.test(i.text)), 'prima: avviso «quali sono partite?»');
const start = s;

const browser = await webkit.launch();
for (const [w, h] of [[810, 1080], [1080, 810]]) {
  const srv = { state: start, version: 1, posts: [] };
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, deviceScaleFactor: 1, locale: 'it-IT', timezoneId: 'Europe/Rome' });
  await ctx.route(/\/api\/workspace\/live/, r => r.fulfill({ json: { serverTime: new Date().toISOString(), live: null, version: srv.version } }));
  await ctx.route(/\/api\/workspace(\?.*)?$/, r => {
    const q = r.request();
    if (q.method() === 'GET') return r.fulfill({ json: { state: srv.state, version: srv.version } });
    const body = JSON.parse(q.postData()); srv.posts.push(body.action.type);
    try { srv.state = run(srv.state, body.action); srv.version++; return r.fulfill({ json: { state: srv.state, version: srv.version } }); }
    catch (e) { return r.fulfill({ status: 400, json: { error: e.message } }); }
  });
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(base + '/cella');
  const go = page.getByRole('button', { name: 'Tocca per iniziare' });
  await go.waitFor({ timeout: 90_000 });
  await go.tap();
  // La pistola scrive come una tastiera: tasti e Invio.
  const scan = async t => { await page.evaluate(t => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); for (const key of [...t, 'Enter']) window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }, t); };
  await scan(P(3));
  await page.getByText('Da confermare: è partita con l’uscita 1?').first().waitFor({ timeout: 10_000 });
  await page.screenshot({ path: `${out}/s1-${w}x${h}-1-letta-0003.png` });
  log(`${w}×${h}: 0003 letta, scheda gialla «Da confermare»`);
  await scan('LA07');
  const placed = Date.now();
  while (srv.state.pallets.find(p => p.c === P(3)).s !== 'c' && Date.now() - placed < 15_000) await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/s1-${w}x${h}-2-posto-LA07.png` });
  const got = n => srv.state.pallets.find(p => p.c === P(n));
  assert.equal(got(3).s, 'c'); assert.equal(got(3).l, 'LA07'); assert.equal(got(3).q, undefined);
  for (const n of [4, 5]) { assert.equal(got(n).s, 'x', `${P(n)} partita`); assert.equal(got(n).e, 1); }
  assert.equal(srv.state.palletCfg.open, undefined);
  assert.ok(!palletIssues(srv.state, day).some(i => /quali sono partite/.test(i.text)), 'avviso sparito');
  assert.ok(srv.posts.includes('pallet.place'), `azioni mandate: ${srv.posts.join(',')}`);
  log(`${w}×${h}: posto LA07 → 0003 in cella, 0004 e 0005 partite con l'uscita 1, avviso sparito`);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(sw <= 0, `scorrimento orizzontale ${sw}px`);
  assert.deepEqual(errs, [], 'errori nella console');
  log(`${w}×${h}: niente scorrimento orizzontale, console pulita`);
  await ctx.close();
}
await browser.close();
log('Caso A1 6 → 7 sull’iPad finto: tutto come atteso.');
