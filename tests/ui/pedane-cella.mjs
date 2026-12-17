/**
 * P4 (15/12/2026) · pagina Cella sull'iPad (#cella) con la pistola, su un'anteprima LOCALE con archivio di prova VUOTO.
 * Solo dati PROVA. Prepara l'archivio con un ripristino (interruttore acceso, 10 pedane PROVA senza posto, un foglio
 * PEDANA NUOVA) e controlla il criterio C4:
 * - WebKit 810×1080 (iPad), letture con keyboard.type con il fuoco sul campo e senza fuoco; campo con inputMode none;
 * - 10 coppie pedana → posto di fila: 10 «Metti al posto», ognuna con la lettura nello stesso salvataggio;
 * - ogni schermata con «Dopo:» e al massimo 2 tasti grandi a vista;
 * - spia sulla coda: ogni scansione produce subito un salvataggio (pallet.read anche a metà gesto);
 * - coppia letta al contrario (posto, poi pedana) → 2 bip, niente si muove (proprietà 5);
 * - rete tolta e rimessa: 4 letture arrivano in ordine con l'ora vera;
 * - senza rete 2 letture, poi la pagina si ricarica: restano nell'iPad e partono alla riapertura (collaudo P4, difetto 1);
 * - lettura doppia e tagliata della pistola finta;
 * - C15(a): nessuna parola vietata nel testo della pagina.
 * Uso: node tests/ui/pedane-cella.mjs http://127.0.0.1:5246 [cartella delle foto, fuori dal repository]
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const require = createRequire(import.meta.url);
const pw = require('playwright');
const log = (...a) => console.log('✓', ...a);
const VIETATE = /(?<![\p{L}\p{N}])(unisci|dividi|accorpa|trasferisci|prelievo|picking|unità|strati|prendi|STOP|FERMA|dato incerto|foglio del mezzo|foglio di preparazione)(?![\p{L}\p{N}])/iu;

const api = async () => (await (await fetch(base + '/api/workspace')).json());
const code = k => `P261215${String(100 + k).padStart(4, '0')}`;
const NEW = 'P2612150900';

// 1. Archivio di prova: ripristino di un backup con l'interruttore acceso e 10 pedane PROVA senza posto.
{
  const backup = await (await fetch(base + '/api/workspace/backup')).json();
  // Archivio vuoto: lo stato è quello iniziale che il server dà alla prima lettura (versione 0).
  const ws = backup.data.workspace ?? (backup.data.workspace = { version: 1, payload: '', updated_at: new Date().toISOString(), last_request_id: null });
  const state = ws.payload ? JSON.parse(ws.payload) : (await api()).state;
  ws.version = Math.max(1, ws.version);
  state.palletCfg = { on: true, seq: 0, blank: 1 };
  state.pallets = [...Array.from({ length: 10 }, (_, k) => ({ c: code(k), s: 'n', r: [['lotto-PROVA', 54]] })), { c: NEW, s: 'b', r: [] }];
  ws.payload = JSON.stringify(state);
  backup.digest = createHash('sha256').update(JSON.stringify(backup.data)).digest('hex');
  const res = await fetch(base + '/api/workspace/backup', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(backup) });
  assert.equal(res.status, 200, await res.text());
  log('archivio di prova con 10 pedane PROVA e l’interruttore acceso');
}

const browser = await pw.webkit.launch();
const context = await browser.newContext({ viewport: { width: 810, height: 1080 }, hasTouch: true, isMobile: false, deviceScaleFactor: 2 });
const page = await context.newPage();
const posts = [];
page.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/api/workspace')) posts.push({ at: Date.now(), action: JSON.parse(req.postData()).action }); });
// Collaudo di chiusura, difetto 5: all'apertura lo stato si legge una volta sola (prima: pagina + Cella, due GET di fila).
const reads = [];
page.on('request', req => { if (req.method() === 'GET' && /\/api\/workspace(\?|$)/.test(req.url())) reads.push(req.url()); });
await page.goto(base + '/#cella');
await page.getByRole('button', { name: 'Tocca per iniziare' }).waitFor({ timeout: 30_000 });
await page.waitForTimeout(1000);
assert.equal(reads.length, 1, 'una sola lettura dello stato all’apertura: ' + JSON.stringify(reads));
log('apertura: una sola lettura dello stato');
const input = page.getByLabel('Tocca qui per leggere');
assert.equal(await input.getAttribute('inputmode'), 'none', 'nessuna tastiera di sistema');
await page.getByRole('button', { name: 'Tocca per iniziare' }).tap();
await page.waitForTimeout(800);

const bips = () => page.evaluate(() => window.__cella?.bips ?? []);
const dopo = () => page.getByTestId('cella-dopo').innerText();
async function bigKeys() {
  return page.evaluate(() => [...document.querySelectorAll('button')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height >= 88; }).length);
}
async function scan(text, focus = true) {
  if (focus) { await input.focus(); await page.keyboard.type(text + '\n'); }
  else {
    // Senza fuoco vale la regola dei 50 ms fra un tasto e l'altro. Con il PC carico Playwright su WebKit lascia anche più
    // di 100 ms fra i tasti (LEGGIMI degli strumenti, «Limite onesto»): qui i tasti arrivano in fila dentro la pagina, come
    // dalla pistola vera; la soglia vera si prova con la pistola (M1).
    await page.evaluate(t => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); for (const key of [...t, 'Enter']) window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }, text);
  }
  await page.waitForTimeout(150);
}
const waitIdle = async () => { await page.getByTestId('cella-coda').filter({ hasText: 'Tutto mandato' }).waitFor({ timeout: 15_000 }); };

// 2. Coppia letta al contrario: posto prima, poi la pedana → 2 bip, niente si muove.
{
  const before = posts.length;
  await scan('LA01');
  assert.equal((await bips()).at(-1), 2);
  assert.match(await page.getByTestId('cella-titolo').innerText(), /Prima leggi la pedana/);
  await scan(code(0));
  await waitIdle();
  const sent = posts.slice(before).map(p => p.action.type);
  assert.ok(sent.every(t => t === 'pallet.read'), 'solo letture: ' + sent.join(','));
  const s = (await api()).state;
  assert.equal(s.pallets.find(p => p.c === code(0)).l, undefined, 'niente si è mosso');
  assert.match(await dopo(), /^Dopo: /);
  // Chiude il gesto aperto con OK (la pedana resta senza posto).
  await page.getByRole('button', { name: 'OK' }).tap();
  log('coppia al contrario: 2 bip, solo letture salvate, niente si muove');
}

// 3. Dieci coppie pedana → posto, una con il fuoco e una senza, con la spia sulla coda.
for (let k = 0; k < 10; k++) {
  const before = posts.length;
  await scan(code(k), k % 2 === 0);
  assert.equal(await page.getByTestId('cella-numero').innerText(), '54');
  assert.ok(await bigKeys() <= 2, 'al massimo 2 tasti grandi a vista');
  assert.match(await dopo(), /Dopo: Leggi dove metti/);
  await page.waitForTimeout(300);
  assert.ok(posts.slice(before).some(p => p.action.type === 'pallet.read' && p.action.read.code === code(k)), 'la pedana letta a metà gesto parte subito');
  if (k === 0) await page.screenshot({ path: `${out}/cella-scheda-pedana.png` });
  await scan(k % 3 === 0 ? `L/A${String(10 + k).padStart(2, '0')}` : `la${String(10 + k).padStart(2, '0')}`, k % 2 === 1);
  await waitIdle();
  const place = posts.slice(before).find(p => p.action.type === 'pallet.place');
  assert.ok(place, `Metti al posto ${k}`); assert.equal(place.action.read.code, `LA${10 + k}`, 'la scansione del posto viaggia nell’azione');
}
{
  const s = (await api()).state;
  for (let k = 0; k < 10; k++) assert.equal(s.pallets.find(p => p.c === code(k)).l, `LA${10 + k}`);
  const reads = (await (await fetch(base + '/api/workspace/history?limit=100')).json());
  log('10 coppie pedana → posto di fila, con e senza fuoco: 10 «Metti al posto»', Array.isArray(reads?.audit) ? '' : '');
  await page.screenshot({ path: `${out}/cella-dopo-10.png` });
}

// 4. Pistola finta: lettura doppia (stessa pedana due volte) e tagliata.
{
  await scan(code(1)); await scan(code(1));
  assert.match(await dopo(), /Leggi dove metti/, 'la doppia non fa una seconda azione');
  await scan(code(1).slice(0, 6));
  assert.equal((await bips()).at(-1), 2, 'tagliata: 2 bip');
  assert.match(await dopo(), /Leggi dove metti/, 'dopo la tagliata il gesto aperto resta');
  await scan('LA11');
  assert.match(await page.getByTestId('cella-titolo').innerText(), /già al posto LA11/, 'stessa coppia: nessuna seconda azione');
  log('pistola finta: doppia e tagliata');
}

// 5. Rete tolta e rimessa: 4 letture arrivano in ordine con l'ora vera.
{
  await waitIdle();
  await context.setOffline(true);
  const sent = [];
  for (const c of [code(2), 'LA50', code(3), 'LA51']) { sent.push(c); await scan(c); await page.waitForTimeout(400); }
  await page.getByTestId('cella-coda').filter({ hasText: 'Rete assente' }).waitFor({ timeout: 10_000 });
  await page.screenshot({ path: `${out}/cella-rete-assente.png` });
  const before = posts.length;
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitIdle();
  const s = (await api()).state;
  assert.equal(s.pallets.find(p => p.c === code(2)).l, 'LA50'); assert.equal(s.pallets.find(p => p.c === code(3)).l, 'LA51');
  const delivered = posts.slice(before).flatMap(p => p.action.type === 'pallet.read' ? [...(p.action.earlier ?? []), p.action.read] : p.action.read ? [p.action.read] : []);
  const last = new Map(); for (const r of delivered) last.set(r.code, r.at);
  const ats = [code(2), 'LA50', code(3), 'LA51'].map(c => last.get(c));
  assert.ok(ats.every(Boolean), 'tutte e 4 arrivate: ' + JSON.stringify(ats));
  assert.deepEqual([...ats].sort(), ats, 'in ordine, con l’ora vera della lettura');
  log('rete tolta e rimessa: 4 letture in ordine con l’ora vera');
}

// 5b. Collaudo P4, difetto 1: senza rete 2 letture (pedana e posto), poi la pagina si ricarica (Safari scarica la scheda):
// le letture restano nell'iPad e partono alla riapertura, con lo stesso requestId (niente doppioni).
{
  await waitIdle();
  await context.setOffline(true);
  await scan(code(4)); await scan('LA80');
  await page.getByTestId('cella-coda').filter({ hasText: 'Rete assente: 2' }).waitFor({ timeout: 10_000 });
  assert.match(await page.getByTestId('cella-titolo').innerText(), /al posto LA80/);
  const saved = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('pedane-cella-coda:')).length);
  assert.equal(saved, 1, 'la coda è nella memoria dell’iPad');
  let dialog = '';
  page.once('dialog', d => { dialog = d.type(); void d.accept(); });
  await context.setOffline(false);
  await page.reload();
  await page.getByRole('button', { name: 'Tocca per iniziare' }).waitFor({ timeout: 30_000 });
  await waitIdle();
  assert.equal((await api()).state.pallets.find(p => p.c === code(4)).l, 'LA80', 'la pedana è al posto letto prima della ricarica');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('pedane-cella-coda:')).length), 0, 'coda vuota: memoria pulita');
  await page.getByRole('button', { name: 'Tocca per iniziare' }).tap();
  log('ricarica senza rete: 2 letture restano nell’iPad e partono alla riapertura', dialog ? `(avviso del browser: ${dialog})` : '');
}

// 6. C15(a): nessuna parola vietata a video.
{
  const text = await page.evaluate(() => document.body.innerText);
  assert.equal(VIETATE.exec(text)?.[1], undefined);
  log('nessuna parola vietata; bip registrati', (await bips()).join(''));
}
await browser.close();
console.log('FINE pedane-cella: tutto verde');
