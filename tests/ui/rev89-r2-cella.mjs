/**
 * Revisione del reparto alla #89, gruppo r2 (17/12/2026) · pagina /cella sull'iPad (WebKit 1024×768 con tocco).
 * Il server vero dà solo la pagina; le risposte di /api/workspace sono finte (page.route), con uno stato PROVA fatto con le
 * regole vere (applyAction). L'orologio della pagina è finto (page.clock) per i 45 s e i 60 s senza aspettarli.
 * - riga 1-3: 409 page-outdated = un solo POST, «Pagina non aggiornata: ricarica» in grande, niente tolto; dopo la
 *   ricarica (versione nuova) la coda riparte e si svuota;
 * - riga 10: /cella chiusa con letture in attesa e riaperta subito: non dice «Tutto mandato»; dopo 60 s la coda orfana
 *   si prende e si manda;
 * - riga 12: lotto bloccato dopo l'apertura e pausa di 50 s: lettura leggera, stato riletto, la pedana mista dà FERMO.
 * Uso: node --experimental-strip-types tests/ui/rev89-r2-cella.mjs http://127.0.0.1:5262 [cartella delle foto]
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { applyAction, initialState } from '../../lib/domain.ts';

const base = process.argv[2] || 'http://127.0.0.1:5262';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
if (/:5173$/.test(base)) throw new Error('Mai la porta 5173.');
mkdirSync(out, { recursive: true });
const require = createRequire(import.meta.url);
const pw = require('playwright');
const log = (...a) => console.log('✓', ...a);

// Stato PROVA: interruttore acceso, un lotto da bloccare dopo e una pedana mista (lotto da bloccare + lotto buono).
let s = initialState(); let k = 0;
const run = a => { s = applyAction(s, a, { now: new Date().toISOString(), id: () => `prova-${++k}`, actor: 'admin-prova' }); };
run({ type: 'pallet.config', on: true });
run({ type: 'product.add', product: { code: 'R2-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
run({ type: 'lot.receive', lot: { productId: s.products[0].id, code: '261217', expiry: '2027-12-17', area: 'Cella PROVA', quantity: 54 } });
run({ type: 'lot.receive', lot: { productId: s.products[0].id, code: '261216', expiry: '2027-12-16', area: 'Cella PROVA', quantity: 54 } });
const [L1, L2] = s.lots.map(l => l.id);
const MIX = 'P2612170001', ONE = 'P2612170002';
s = { ...s, pallets: [{ c: MIX, s: 'n', r: [[L1, 20], [L2, 30]] }, { c: ONE, s: 'n', r: [[L2, 24]] }] };
const free = structuredClone(s);
let blocked = s; run({ type: 'lot.block', lotId: L1, blocked: 54 }); blocked = s;

/** Server finto: versione, stato, risposta ai POST (ok, outdated, rete), conteggio delle richieste. */
const srv = { version: 5, state: free, mode: 'ok', posts: [], lives: 0, gets: 0 };
async function fake(context) {
  await context.route(/\/api\/workspace\/live/, route => { srv.lives++; return route.fulfill({ json: { serverTime: new Date().toISOString(), live: null, version: srv.version } }); });
  await context.route(/\/api\/workspace(\?.*)?$/, route => {
    const req = route.request();
    if (req.method() === 'GET') { srv.gets++; return route.fulfill({ json: { state: srv.state, version: srv.version } }); }
    const body = JSON.parse(req.postData());
    srv.posts.push({ at: Date.now(), type: body.action.type, id: body.requestId, codes: body.action.type === 'pallet.read' ? [...(body.action.earlier ?? []), body.action.read].map(r => r.code) : [body.action.read?.code ?? body.action.code] });
    if (srv.mode === 'outdated') return route.fulfill({ status: 409, json: { error: 'Pagina vecchia', code: 'page-outdated', appVersion: 'nuova' } });
    if (srv.mode === 'rete') return route.abort('internetdisconnected');
    srv.version++;
    return route.fulfill({ json: { state: srv.state, version: srv.version } });
  });
}

const browser = await pw.webkit.launch();
const newContext = async () => { const c = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, deviceScaleFactor: 2 }); await fake(c); return c; };
async function open(page) {
  await page.goto(base + '/cella');
  await page.getByRole('button', { name: 'Tocca per iniziare' }).waitFor({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Tocca per iniziare' }).tap();
}
async function scan(page, text) {
  await page.evaluate(t => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); for (const key of [...t, 'Enter']) window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }, text);
  await page.waitForTimeout(200);
}
const coda = page => page.getByTestId('cella-coda').innerText();

try {
  // Righe 1-3: pagina vecchia.
  {
    const context = await newContext(); const page = await context.newPage();
    await open(page);
    srv.mode = 'outdated'; const before = srv.posts.length;
    await scan(page, ONE);
    await page.getByTestId('cella-ferma').waitFor({ timeout: 5_000 });
    await page.waitForTimeout(3_000);
    assert.equal(srv.posts.length - before, 1, 'un solo POST in 3 s');
    assert.equal(await page.getByTestId('cella-ferma-testo').innerText(), 'Pagina non aggiornata: ricarica');
    assert.equal(await coda(page), 'Da mandare: 1', 'niente tolto');
    assert.equal(await page.getByTestId('cella-ferma-non-salvate').innerText(), 'L’ultima lettura non è ancora salvata', 'sotto l’avviso si sa che la scheda verde non è salvata');
    await page.screenshot({ path: `${out}/r2-pagina-vecchia.png` });
    assert.ok(await page.getByRole('button', { name: 'Ricarica' }).isVisible() && (await page.getByRole('button', { name: 'Ricarica' }).boundingBox()).y < 768, 'il tasto Ricarica si vede senza scorrere');
    log('409 page-outdated: un POST solo, scritta grande, la lettura resta in coda');
    srv.mode = 'ok';
    // Ogni scritta della coda, dalla prima: con la coda salvata la pagina non deve mai dire «Tutto mandato» prima di averla
    // caricata (correzione r2: prima lo diceva per un attimo e la prova a volte finiva troppo presto).
    await page.addInitScript(() => {
      const seen = (window.__coda = []);
      new MutationObserver(() => { const t = document.querySelector('[data-testid="cella-coda"]')?.textContent?.trim(); if (t && seen.at(-1) !== t) seen.push(t); }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.getByRole('button', { name: 'Ricarica' }).tap();
    await page.getByRole('button', { name: 'Tocca per iniziare' }).waitFor({ timeout: 60_000 });
    await page.getByTestId('cella-coda').filter({ hasText: 'Tutto mandato' }).waitFor({ timeout: 10_000 });
    const texts = await page.evaluate(() => window.__coda);
    assert.equal(texts[0], 'Da mandare: 1', `prima scritta dopo la ricarica: ${texts.join(' → ')}`);
    const sent = srv.posts.slice(before);
    assert.equal(sent.length, 2); assert.equal(sent[0].id, sent[1].id, 'stesso requestId dopo la ricarica');
    log('dopo la ricarica la coda riparte e si svuota, stesso requestId');
    await context.close();
  }

  // Riga 10: /cella chiusa con letture in attesa e riaperta subito.
  {
    const context = await newContext();
    const page = await context.newPage();
    await page.clock.install();
    await open(page);
    srv.mode = 'rete';
    await scan(page, ONE); await scan(page, MIX);
    await page.waitForTimeout(500);
    assert.match(await coda(page), /2 da mandare/);
    await page.close();
    srv.mode = 'ok'; const before = srv.posts.length;
    const again = await context.newPage();
    await again.clock.install();
    await open(again);
    await again.waitForTimeout(500);
    assert.equal(await coda(again), 'Da mandare: 2', 'la coda della scheda chiusa si conta: niente «Tutto mandato»');
    assert.equal(srv.posts.length, before, 'non ancora presa: la scheda poteva essere aperta');
    await again.clock.fastForward(81_000);
    await again.getByTestId('cella-coda').filter({ hasText: 'Tutto mandato' }).waitFor({ timeout: 10_000 });
    assert.deepEqual(srv.posts.slice(before).flatMap(p => p.codes), [ONE, MIX]);
    log('/cella riaperta entro 60 s: conta le 2 letture della scheda chiusa, poi le prende e le manda una volta');
    await context.close();
  }

  // Riga 12: lotto bloccato dopo l'apertura, pausa di 50 s.
  {
    srv.state = free;
    const context = await newContext(); const page = await context.newPage();
    await page.clock.install();
    await open(page);
    const lives = srv.lives;
    await scan(page, ONE);
    await page.getByTestId('cella-numero').waitFor();
    assert.equal(srv.lives, lives, 'stato fresco: nessuna lettura in più');
    await page.getByRole('button', { name: 'OK' }).tap();
    srv.state = blocked; srv.version += 10;
    await page.clock.fastForward(50_000);
    await scan(page, MIX);
    await page.getByTestId('cella-fermo').waitFor({ timeout: 5_000 });
    assert.equal(srv.lives, lives + 1, 'una lettura leggera');
    await page.screenshot({ path: `${out}/r2-bloccato-dopo.png` });
    log('lotto bloccato dopo l’apertura, 50 s dopo: lettura leggera, stato riletto, FERMO');
    await context.close();
  }
} finally { await browser.close(); }
console.log('rev89-r2-cella: tutto verde');
