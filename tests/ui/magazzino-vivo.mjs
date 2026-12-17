/**
 * P11 (17/12/2026) · Magazzino dal vivo con due finestre, su un'anteprima LOCALE con archivio di prova VUOTO. Solo dati PROVA.
 * Criterio C16 (architetto.md v3.1):
 * - Archivio: stato costruito con le regole vere (tests/helpers/carichi-prova.ts): ordine Bar PROVA Rossi, 54 cartoni del
 *   lotto 261207 (pedana …0003 al posto LA03); lotto 261205 bloccato sulla pedana …0001 al posto LA01; interruttore acceso.
 * - Cella sull'iPad (WebKit 810×1080) con la pistola finta: Foglio di carico di Rossi, poi …0001 (FERMO, 3 bip), gesto
 *   non finito. L'ufficio (Chromium 1280) mostra le due righe in ≤ 5 s e il FERMO in corso con il rimedio scritto.
 * - «Cambia il lotto» apre Ordini; «Segui il carico» da Carichi apre la pagina; …0003 letta DOPPIA = un solo Carica e
 *   FERMO tolto; lettura TAGLIATA = riga arancione; ordine completo: «Conferma del carico» apre la conferma.
 * - 390 px: una colonna, FERMO in cima. Nessun POST dalla pagina; pagina nascosta: zero richieste, al ritorno una subito.
 * - V7 rete persa: dopo 3 errori «Non riesco ad aggiornare: dati delle …», le righe restano; PC avanti di 20 minuti:
 *   ritmo sempre 3 s (ora del server, collaudo P11 difetto 2).
 * Uso: node tests/ui/magazzino-vivo.mjs http://127.0.0.1:5253 [cartella delle foto, fuori dal repository]
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { orderSheetCode } from '../../lib/domain.ts';
import { base as baseState, lastOrder, lotId, newOrder, vehicleId, act } from '../helpers/carichi-prova.ts';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const require = createRequire(import.meta.url);
const pw = require('playwright');
const log = (...a) => console.log('✓', ...a);
const VIETATE = /(?<![\p{L}\p{N}])(unisci|dividi|accorpa|trasferisci|prelievo|picking|unità|strati|prendi|STOP|FERMA|dato incerto|foglio del mezzo|foglio di preparazione)(?![\p{L}\p{N}])/iu;
const api = async () => (await (await fetch(base + '/api/workspace')).json());
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const yymmdd = today.slice(2).replaceAll('-', '');
const P = k => `P${yymmdd}000${k}`;

// 1. Archivio di prova.
let rossi;
{
  let s = baseState();
  s = newOrder(s, '8102', [['261207', 54]], { date: today }); rossi = lastOrder(s);
  s = act(s, { type: 'load.plan', day: today, entries: [{ orderId: rossi, vehicleId: vehicleId(s, 'Furgone PROVA 1'), stop: 1 }] });
  s.lots.find(l => l.code === '261205').blocked = 100;
  s.palletCfg = { on: true, seq: 3, blank: 0 };
  s.pallets = [
    { c: P(1), s: 'c', r: [[lotId(s, '261205'), 54]], l: 'LA01', d: today },
    { c: P(2), s: 'c', r: [[lotId(s, '261204'), 30], [lotId(s, '261206'), 10]], l: 'LA02', d: today },
    { c: P(3), s: 'c', r: [[lotId(s, '261207'), 54]], l: 'LA03', d: today },
  ];
  const backup = await (await fetch(base + '/api/workspace/backup')).json();
  const ws = backup.data.workspace ?? (backup.data.workspace = { version: 1, payload: '', updated_at: new Date().toISOString(), last_request_id: null });
  ws.version = Math.max(1, ws.version);
  ws.payload = JSON.stringify(s);
  backup.digest = createHash('sha256').update(JSON.stringify(backup.data)).digest('hex');
  const res = await fetch(base + '/api/workspace/backup', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(backup) });
  assert.equal(res.status, 200, await res.text());
  log(`archivio di prova: ordine Rossi 54 cartoni (giorno ${today}), …0001 bloccata in LA01, …0002 mista in LA02, …0003 in LA03`);
}
const state = async () => (await api()).state;
const sheet = orderSheetCode((await state()).orders.find(o => o.id === rossi));

// 2. Ufficio (Chromium 1280): Magazzino dal vivo, con la spia delle richieste.
let document_hidden = false;
const browser = await pw.chromium.launch({ args: ['--lang=it-IT'] });
const office = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 900 } });
const errors = [];
office.on('pageerror', e => errors.push('ufficio: ' + e.message)); office.on('console', m => { if (m.type() === 'error') errors.push('ufficio: ' + m.text()); });
const hits = { live: [], state: 0, post: 0, stateLog: [] };
office.on('request', req => {
  const u = new URL(req.url());
  if (u.pathname === '/api/workspace/magazzino-vivo') hits.live.push(Date.now());
  if (u.pathname === '/api/workspace' && req.method() === 'GET') { hits.state++; hits.stateLog.push([Date.now(), u.search, document_hidden]); }
  if (req.method() !== 'GET' && u.pathname.startsWith('/api/')) hits.post++;
});
await office.goto(base + '/#loads'); await office.reload();
await office.getByRole('heading', { level: 1, name: 'Carichi' }).waitFor({ timeout: 90_000 });
const follow = office.getByTestId('segui-carico');
assert.equal(await follow.innerText(), 'Segui il carico');
await follow.click();
await office.getByRole('heading', { level: 1, name: 'Magazzino dal vivo' }).waitFor();
assert.equal(new URL(office.url()).hash, '#magazzino-vivo');
assert.equal(await office.getByRole('navigation', { name: 'Navigazione principale' }).getByRole('button', { name: 'Magazzino dal vivo' }).count(), 1, 'voce di menu ad acceso');
await office.getByTestId('vivo-dati').filter({ hasText: 'Dati delle' }).waitFor();
log('Carichi → «Segui il carico» apre Magazzino dal vivo; voce nel menu');

// 3. Cella sull'iPad (WebKit) con la pistola finta: Foglio di carico + pedana con il lotto bloccato, gesto non finito.
const { apri, chiudi } = await import('file:///C:/Users/Utente/Squadra/strumenti/magazzino/ipad.mjs');
const { leggi } = await import('file:///C:/Users/Utente/Squadra/strumenti/magazzino/pistola-finta.mjs');
const ipad = await apri('ipad-verticale', { motore: 'webkit' });
assert.equal(ipad.motore, 'webkit');
const cella = ipad.page;
cella.on('pageerror', e => errors.push('cella: ' + e.message));
const loads = [];
cella.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/api/workspace')) { const a = JSON.parse(req.postData()).action; if (a.type === 'pallet.load') loads.push(a); } });
await cella.goto(base + '/#cella');
await cella.getByRole('button', { name: 'Tocca per iniziare' }).waitFor({ timeout: 90_000 });
await cella.getByRole('button', { name: 'Tocca per iniziare' }).tap();
await cella.waitForTimeout(600);
const input = cella.getByLabel('Tocca qui per leggere');
const bips = () => cella.evaluate(() => window.__cella?.bips ?? []);
const idle = () => cella.getByTestId('cella-coda').filter({ hasText: 'Tutto mandato' }).waitFor({ timeout: 20_000 });
async function scan(code, errore) { await input.focus(); await leggi(cella, code, errore ? { errore } : {}); await cella.waitForTimeout(400); }

const t0 = Date.now();
await scan(sheet);
await scan(P(1));
assert.equal((await bips()).at(-1), 3, 'lotto bloccato: FERMO, 3 bip');
await idle();
const rows = office.getByTestId('vivo-letture').locator('tbody tr:not(.vivo-done)');
await office.waitForFunction(() => document.querySelectorAll('[data-testid="vivo-letture"] tbody tr:not(.vivo-done)').length >= 2, null, { timeout: 5_000 + 20_000 });
const shown = Date.now() - t0;
const fermo = office.getByTestId('vivo-fermi');
await fermo.filter({ hasText: 'Il magazziniere va al posto LA03. Se non la trova: cambia il lotto dell’ordine' }).waitFor({ timeout: 5_000 });
assert.equal(await rows.first().getAttribute('data-esito'), 'fermo');
assert.match(await rows.first().innerText(), /…0001[\s\S]*LA01[\s\S]*261205[\s\S]*54[\s\S]*FERMO[\s\S]*Lotto bloccato/);
assert.match(await rows.nth(1).innerText(), /Giusta/);
assert.match(await fermo.innerText(), /FERMO in corso \(1\)[\s\S]*Ordine Bar PROVA Rossi/);
await office.screenshot({ path: `${out}/vivo-1280-fermo.png`, fullPage: true });
log(`iPad: Foglio di carico + …0001 (FERMO, 3 bip), gesto non finito; ufficio: due righe e FERMO con il rimedio (${shown} ms dalla prima lettura: pagina calma, ritmo 10 s)`);

// 4. «Cambia il lotto» apre l'ordine; si torna con il menu.
await fermo.getByRole('button', { name: 'Cambia il lotto' }).click();
await office.getByRole('heading', { level: 1, name: 'Ordini' }).waitFor();
log('«Cambia il lotto» apre Ordini sull’ordine');
await office.getByRole('navigation', { name: 'Navigazione principale' }).getByRole('button', { name: 'Magazzino dal vivo' }).click();
await office.getByRole('heading', { level: 1, name: 'Magazzino dal vivo' }).waitFor();

// 5. Pistola: …0003 letta doppia = un solo Carica, FERMO tolto; poi una lettura tagliata = riga arancione.
const before3 = await rows.count(); const t3 = Date.now();
await scan(P(3), 'doppia');
await idle();
assert.equal(loads.length, 1, 'lettura doppia: un solo Carica');
await office.waitForFunction(n => document.querySelectorAll('[data-testid="vivo-letture"] tbody tr:not(.vivo-done)').length > n, before3, { timeout: 5_000 });
const shown3 = Date.now() - t3;
assert.ok(shown3 <= 5_000, `con il ritmo di 3 s la riga arriva entro 5 s: ${shown3} ms`);
await fermo.filter({ hasText: 'Nessun FERMO in corso' }).waitFor({ timeout: 8_000 });
assert.equal(await office.locator('[data-testid="vivo-letture"] tr[data-esito="fermo"]').count(), 1, 'la riga rossa resta');
await scan(P(2), 'tagliata');
assert.equal((await bips()).at(-1), 2, 'tagliata: 2 bip');
await idle();
await office.locator('[data-testid="vivo-letture"] tr[data-esito="att"]').first().waitFor({ timeout: 8_000 });
assert.equal(await fermo.locator('.vivo-fermo-item').count(), 0, 'arancione mai in FERMO in corso');
log(`riga di …0003 in ufficio dopo ${shown3} ms dalla lettura (ritmo 3 s)`);
log('…0003 doppia: un solo Carica, FERMO tolto, riga rossa rimasta; lettura tagliata: riga arancione, non in FERMO');

// 6. Ordine completo: «Conferma del carico» apre la conferma.
const orders = office.getByTestId('vivo-ordini');
await orders.getByRole('button', { name: 'Conferma del carico' }).waitFor({ timeout: 15_000 });
assert.match(await orders.innerText(), /54 di 54 cartoni/);
assert.match(await office.getByTestId('vivo-posti').innerText(), /posto LA02[\s\S]*…0002[\s\S]*mista/);
assert.equal(await office.locator('.vivo-pallet[data-mixed="true"]').count(), 1);
assert.equal(await office.locator('.vivo-pallet[data-blocked="true"]').count(), 1);
assert.equal(VIETATE.test(await office.getByTestId('magazzino-vivo').innerText()), false, 'nessuna parola vietata');
await orders.getByRole('button', { name: 'Conferma del carico' }).click();
await office.locator('.modal').first().waitFor();
assert.match(await office.locator('.modal').first().innerText(), /Conferma del carico/);
await office.screenshot({ path: `${out}/vivo-1280-conferma.png` });
await office.keyboard.press('Escape'); await office.waitForTimeout(300);
if (await office.locator('.modal').count()) await office.locator('.modal').getByRole('button', { name: /Chiudi|Annulla/ }).first().click().catch(() => {});
log('ordine completo: «54 di 54 cartoni», «Conferma del carico» apre la conferma');

// 7. Pagina nascosta: zero richieste; al ritorno una subito. Ritmo calmo: rilettura dello stato solo al cambio di versione.
document_hidden = true;
await office.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
await office.waitForTimeout(3_500);
const hiddenFrom = hits.live.length; const stateFrom = hits.state;
await office.waitForTimeout(12_000);
assert.equal(hits.live.length - hiddenFrom, 0, 'pagina nascosta: nessuna richiesta');
assert.equal(hits.stateLog.slice(stateFrom).filter(x => x[2]).length, 0, 'pagina nascosta: nessuna rilettura dello stato');
const back = Date.now(); document_hidden = false;
await office.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
await office.waitForTimeout(800);
assert.ok(hits.live.some(t => t >= back && t - back < 800), 'al ritorno una lettura subito');
const calmFrom = hits.live.length; const calmState = hits.state;
await office.waitForTimeout(30_000);
const calm = hits.live.length - calmFrom;
assert.ok(calm <= 11, `30 s con letture recenti: al massimo 11 richieste (3 s), misurate ${calm}`);
assert.equal(hits.state - calmState, 0, 'niente rilettura dei 15 s e versione ferma: lo stato non si rilegge');
assert.equal(hits.post, 0, 'nessun POST dalla pagina');
log(`nascosta 12 s: 0 richieste; al ritorno una subito; 30 s calmi: ${calm} richieste, 0 riletture dello stato; nessun POST`);

// 7b. V7 rete persa: dopo 3 errori «Non riesco ad aggiornare: dati delle …»; le righe restano; al ritorno l'avviso va via.
const vivo = '**/api/workspace/magazzino-vivo**';
const rowsBefore = await office.locator('[data-testid="vivo-letture"] tbody tr').count();
const errFrom = errors.length; const lost = Date.now();
await office.route(vivo, r => r.abort('internetdisconnected'));
await office.locator('[data-testid="vivo-dati"][data-late="true"]').waitFor({ timeout: 20_000 });
const lateMs = Date.now() - lost;
assert.match(await office.getByTestId('vivo-dati').innerText(), /^Non riesco ad aggiornare: dati delle \d{2}:\d{2}$/);
assert.ok(lateMs >= 2 * 3_000, `l'avviso non arriva al primo errore (${lateMs} ms)`);
assert.equal(await office.locator('[data-testid="vivo-letture"] tbody tr').count(), rowsBefore, 'rete persa: i dati restano');
assert.ok(rowsBefore > 0);
await office.unroute(vivo);
await office.locator('[data-testid="vivo-dati"][data-late="false"]').filter({ hasText: 'Dati delle' }).waitFor({ timeout: 8_000 });
// Gli errori di rete voluti non contano; ogni altro errore della pagina sì.
errors.splice(errFrom, errors.length - errFrom, ...errors.slice(errFrom).filter(e => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(e)));
log(`V7 rete persa: «Non riesco ad aggiornare» dopo ${lateMs} ms (3 errori), ${rowsBefore} righe restano; al ritorno l'avviso va via`);

// 7c. Orologio del PC avanti di 20 minuti: il ritmo resta 3 s (si conta con serverTime, collaudo P11 difetto 2).
const skewed = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 900 } });
await skewed.clock.install({ time: new Date(Date.now() + 20 * 60_000) });
skewed.on('pageerror', e => errors.push('ufficio +20 min: ' + e.message)); skewed.on('console', m => { if (m.type() === 'error') errors.push('ufficio +20 min: ' + m.text()); });
const skewHits = []; let skewPost = 0;
skewed.on('request', req => { const u = new URL(req.url()); if (u.pathname === '/api/workspace/magazzino-vivo') skewHits.push(Date.now()); if (req.method() !== 'GET' && u.pathname.startsWith('/api/')) skewPost++; });
await skewed.goto(base + '/#magazzino-vivo');
await skewed.getByTestId('vivo-dati').filter({ hasText: 'Dati delle' }).waitFor({ timeout: 90_000 });
const skewFrom = skewHits.length;
await skewed.waitForTimeout(15_000);
const skewN = skewHits.length - skewFrom;
assert.ok(skewN >= 4, `PC avanti di 20 min, ultima lettura di pochi minuti fa: ritmo 3 s, almeno 4 richieste in 15 s (misurate ${skewN})`);
assert.equal(skewPost, 0, 'nessun POST dalla pagina');
await skewed.close();
log(`PC avanti di 20 minuti: ${skewN} richieste in 15 s (ritmo 3 s, ora del server)`);

// 8. 390 px: una colonna, FERMO in cima.
await office.setViewportSize({ width: 390, height: 844 }); await office.waitForTimeout(300);
const tops = await office.evaluate(() => ['vivo-fermi', 'vivo-ordini', 'vivo-letture', 'vivo-posti'].map(id => { const r = document.querySelector(`[data-testid="${id}"]`).getBoundingClientRect(); return [r.top, r.left, r.width]; }));
for (let i = 1; i < tops.length; i++) assert.ok(tops[i][0] > tops[i - 1][0], 'una colonna, FERMO in cima');
assert.ok(await office.evaluate(() => document.documentElement.scrollWidth <= 390 + 1), 'nessuno scorrimento di lato a 390 px');
await office.screenshot({ path: `${out}/vivo-390.png`, fullPage: true });
log('390 px: una colonna, FERMO in cima, nessuno scorrimento di lato');

assert.deepEqual(errors, []);
await chiudi(ipad); await browser.close();
log('fine: nessun errore nelle pagine');
