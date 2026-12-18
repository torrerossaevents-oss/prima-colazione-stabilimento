/**
 * Revisione #89, gruppo r4 (M8): con l'interruttore delle pedane SPENTO pagine e stampe sono quelle di f585c06
 * (ufficio/ritocchi). Solo su un gestionale di prova locale e in modalità prova (dati inventati nel browser, nessuna
 * scrittura sul server); orologio fermo al 17/12/2026 alle 9:00.
 * Uso: gestionale di prova acceso, poi
 *   node tests/ui/rev89-r4-spento.mjs http://127.0.0.1:5264 [http://127.0.0.1:5265]
 * Con un solo indirizzo confronta con tests/ui/rev89-r4-spento-f585c06.json (testo prodotto da f585c06 con questo
 * stesso giro, collaudo r4 del 17/12/2026). Con il secondo indirizzo (un gestionale a f585c06) confronta i due dal vivo.
 * Controlla, a 1280 × 800 e 390 × 844: testo visibile (innerText) della barra in alto e di Panoramica, Carichi,
 * Calendario, Magazzino, Produzione, Ordini e Configurazione; altezza della barra; Ctrl K e la ricerca «%%%»; tasti e schede del
 * richiamo e la sua finestra; le 4 stampe del menu «Stampa il carico» (Foglio di carico, foglio del mezzo, cartelli,
 * riepilogo). I codici casuali dei dati di prova (PROVA-xx, foglio/PIANO xxxx, la pedana da ricontare) sono tolti prima del confronto.
 * Poi alcune frasi una per una: niente tasto «Cerca il lotto» in alto, «Richiamo di un lotto» in Carichi e in Ctrl K,
 * «N di M posti», niente «camion n.» né «Stampa per il reparto», «FOGLIO DEL MEZZO» in stampa.
 * Richiede Playwright (NODE_PATH verso il Playwright globale). Non è in npm test.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [base, other] = process.argv.slice(2);
const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/;
if (!local.test(base ?? '') || (other && !local.test(other))) throw new Error('Solo gestionali di prova locali (127.0.0.1 o localhost).');
const log = (...a) => console.log('✓', ...a);
const refFile = fileURLToPath(new URL('./rev89-r4-spento-f585c06.json', import.meta.url));

/** Codici casuali dei dati di prova (cambiano a ogni giro) e orari. */
export const normalize = text => String(text)
  .replace(/\d{1,2}:\d{2}/g, 'HH:MM')
  .replace(/PROVA-[0-9A-Z]{2}/g, 'PROVA-xx')
  .replace(/\b(foglio|FOGLIO|PIANO) [0-9A-Z]{4}/g, '$1 xxxx')
  // La pedana da ricontare la sceglie il caso tra quelle di prova: cliente e cartoni cambiano a ogni giro.
  .replace(/PEDANA DA RICONTARE OGGI[\s\S]*?ALLA PARTENZA/g, 'PEDANA DA RICONTARE OGGI … ALLA PARTENZA');
const norm = value => JSON.parse(JSON.stringify(value), (_k, v) => typeof v === 'string' ? normalize(v) : v);

const FIXED = '2026-12-17';
const clockDiffers = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date()) !== FIXED;
const hydration = [];

async function snapshot(browser, url) {
  const res = {}; const errors = [];
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: w, height: h } });
    // Orologio fermo al 17/12 e server di sviluppo in un altro giorno: React segnala la data diversa fra server e
    // browser («Hydration failed», solo la data in alto) e vinext mette davanti la sua finestra degli errori, che
    // blocca i clic. Solo in quel caso: errore contato a parte e finestra nascosta (correzione finale, 18/12/2026).
    page.on('pageerror', e => { if (clockDiffers && /^Hydration failed/.test(e.message)) hydration.push(w); else errors.push(`${w} pageerror ${e.message}`); });
    if (clockDiffers) await page.addInitScript(() => { const css = '#__vinext_dev_error_overlay_root{display:none!important}'; const add = () => { const st = document.createElement('style'); st.textContent = css; document.documentElement.appendChild(st); }; if (document.documentElement) add(); else document.addEventListener('DOMContentLoaded', add); });
    page.on('console', m => { if (m.type() === 'error') errors.push(`${w} console ${m.text()}`); });
    await page.clock.install({ time: new Date('2026-12-17T09:00:00+01:00') });
    await page.goto(url + '/#settings');
    await page.getByRole('button', { name: 'Attiva la modalità prova' }).click();
    await page.locator('.trial-chip').waitFor();
    // Interruttore delle pedane scritto SPENTO nei dati di prova (di partenza non c'è: f585c06 non lo conosce).
    await page.evaluate(() => { const key = 'prima-colazione-prova-v1'; const s = JSON.parse(localStorage.getItem(key)); s.palletCfg = { seq: 60, blank: 20, ...s.palletCfg, on: false }; localStorage.setItem(key, JSON.stringify(s)); });
    await page.reload(); await page.locator('.trial-chip').waitFor();
    await page.addInitScript(() => { window.print = () => {}; });
    for (const v of ['overview', 'loads', 'calendar', 'inventory', 'production', 'orders', 'settings']) {
      await page.goto(url + '/#' + v); await page.waitForTimeout(1200);
      res[`${w}:${v}:topbar`] = await page.locator('header.topbar').innerText();
      res[`${w}:${v}:main`] = await page.locator('main').innerText();
      res[`${w}:${v}:topbarH`] = Math.round((await page.locator('header.topbar').boundingBox()).height);
    }
    // Ricontrollo 89b, s3: finestra «Nuovo mezzo» (niente «Pedane affiancate» né «Sponda idraulica») e indirizzo #cella
    // (la pagina resta, come f585c06), a freddo e cambiando l'indirizzo a pagina aperta.
    await page.goto(url + '/#settings'); await page.waitForTimeout(1200);
    await page.getByRole('button', { name: 'Aggiungi un mezzo' }).first().evaluate(e => e.click());
    res[`${w}:mezzo-nuovo`] = await page.locator('section[role=dialog]').innerText().catch(() => 'nessuna');
    await page.keyboard.press('Escape');
    await page.goto(url + '/#cella'); await page.waitForTimeout(2000);
    res[`${w}:cella`] = new URL(page.url()).pathname + new URL(page.url()).hash + ' | ' + await page.locator('main').innerText().catch(() => 'nessuna');
    await page.goto(url + '/#loads'); await page.waitForTimeout(1200); await page.evaluate(() => { location.hash = 'cella'; }); await page.waitForTimeout(1200);
    res[`${w}:cella-cambio`] = new URL(page.url()).pathname + new URL(page.url()).hash + ' | ' + await page.locator('main').innerText().catch(() => 'nessuna');
    // A spento il riquadro delle pedane si apre solo con #pedane nell'indirizzo (non è una pagina di f585c06: fuori confronto).
    await page.goto(url + '/#pedane'); await page.waitForTimeout(1200);
    res[`${w}:pedane-indirizzo`] = await page.locator('main').innerText();
    await page.goto(url + '/#loads'); await page.waitForTimeout(800);
    await page.keyboard.press('Control+k'); await page.waitForTimeout(500);
    res[`${w}:ctrlk`] = await page.locator('[cmdk-root], [role=dialog]').first().innerText().catch(() => 'nessuna');
    await page.keyboard.type('%%%'); await page.waitForTimeout(600);
    res[`${w}:ctrlk-%%%`] = await page.locator('[cmdk-root], [role=dialog]').first().innerText().catch(() => 'nessuna');
    await page.keyboard.press('Escape');
    await page.goto(url + '/#loads'); await page.waitForTimeout(800);
    const recallButtons = page.getByRole('button', { name: /Richiamo di un lotto|Cerca il lotto/ });
    res[`${w}:richiamo-tasti`] = await recallButtons.allInnerTexts();
    res[`${w}:richiamo-tab`] = await page.getByRole('tab').allInnerTexts().catch(() => []);
    if (await recallButtons.count()) {
      await recallButtons.first().click(); await page.waitForTimeout(600);
      const lotIn = page.getByRole('dialog').getByLabel(/Lotto/).first();
      if (await lotIn.count()) { await lotIn.fill('261216').catch(() => {}); await page.keyboard.press('Enter'); await page.waitForTimeout(800); }
      res[`${w}:richiamo`] = await page.getByRole('dialog').first().innerText().catch(() => 'nessuna');
      res[`${w}:richiamo-nome`] = await page.getByRole('dialog').first().getAttribute('aria-label').catch(() => null)
        ?? await page.getByRole('dialog').first().evaluate(d => document.getElementById(d.getAttribute('aria-labelledby') ?? '')?.textContent ?? '').catch(() => '');
      await page.keyboard.press('Escape');
    }
    await page.goto(url + '/#loads'); await page.waitForTimeout(800);
    const menus = page.locator('summary', { hasText: 'Stampa il carico' });
    res[`${w}:menuStampa`] = [];
    if (await menus.count()) {
      await menus.first().click(); await page.waitForTimeout(300);
      const items = await menus.first().locator('xpath=..').locator('button').allInnerTexts();
      res[`${w}:menuStampa`] = items;
      for (let i = 0; i < items.length; i++) {
        await page.goto(url + '/#loads'); await page.reload(); await page.waitForTimeout(1500);
        await page.locator('summary', { hasText: 'Stampa il carico' }).first().click();
        const b = page.locator('summary', { hasText: 'Stampa il carico' }).first().locator('xpath=..').locator('button').nth(i);
        if (await b.isDisabled()) continue;
        await b.click({ timeout: 8000 }).catch(() => errors.push(`${w} stampa ${i} non cliccabile`)); await page.waitForTimeout(1000);
        res[`${w}:stampa-${i}`] = await page.locator('.pick-print').first().innerText().catch(() => 'nessuna');
      }
    }
    await page.close();
  }
  res.errors = errors;
  return norm(res);
}

const browser = await chromium.launch({ args: ['--lang=it-IT'] });
const now = await snapshot(browser, base.replace(/\/$/, ''));
const ref = other ? await snapshot(browser, other.replace(/\/$/, '')) : norm(JSON.parse(readFileSync(refFile, 'utf8')));
await browser.close();

// 1. Confronto voce per voce con f585c06 (la voce «richiamo-nome» non c'è nel riferimento salvato: si controlla sotto).
const keys = Object.keys(ref).filter(k => k !== 'errors' && !k.endsWith(':pedane-indirizzo') && k in ref);
const diverse = keys.filter(k => JSON.stringify(now[k]) !== JSON.stringify(ref[k]));
for (const k of diverse) {
  const a = JSON.stringify(ref[k]), b = JSON.stringify(now[k]); let i = 0; while (a[i] === b[i]) i++;
  console.log(`DIVERSO ${k}\n  f585c06: …${a.slice(Math.max(0, i - 60), i + 80)}\n  questo : …${b.slice(Math.max(0, i - 60), i + 80)}`);
}
assert.ok(keys.length >= 56, `voci confrontate: ${keys.length}`);
assert.deepEqual(diverse, [], 'a interruttore spento pagine e stampe uguali a f585c06');
log(`${keys.length} voci uguali a f585c06 (${other ? 'dal vivo su ' + other : 'riferimento salvato'}), 1280 e 390 px`);

// 2. Le frasi di M8, una per una (docs/revisione-89/r4.md).
for (const w of [1280, 390]) {
  for (const v of ['overview', 'loads', 'calendar', 'inventory', 'production', 'orders']) {
    assert.doesNotMatch(now[`${w}:${v}:topbar`], /Cerca il lotto/, `${w} ${v}: niente tasto fisso «Cerca il lotto»`);
  }
  assert.deepEqual(now[`${w}:richiamo-tasti`], ['Richiamo di un lotto'], `${w}: tasto «Richiamo di un lotto» in Carichi`);
  assert.ok(now[`${w}:richiamo-tab`].includes('Richiamo di un lotto'), `${w}: scheda «Richiamo di un lotto»`);
  assert.doesNotMatch(now[`${w}:richiamo`], /A chi, quando, quanto/, `${w}: finestra del richiamo senza il disegno nuovo`);
  assert.match(now[`${w}:ctrlk`], /Richiamo di un lotto/, `${w}: voce del richiamo in Ctrl K`);
  assert.match(now[`${w}:loads:main`], /\d+ di \d+ posti/, `${w}: «N di M posti» sul cassone`);
  assert.doesNotMatch(now[`${w}:loads:main`], /camion n\.|Stampa per il reparto|SPONDA IDRAULICA/, `${w}: niente camion n., sponda, Stampa per il reparto`);
  assert.match(now[`${w}:stampa-0`], /FOGLIO DEL MEZZO/, `${w}: la stampa si chiama «FOGLIO DEL MEZZO»`);
  assert.doesNotMatch(now[`${w}:stampa-0`], /camion n\.|FOGLIO DEL CAMION/i, `${w}: niente «camion n.» in stampa`);
}
log('frasi di M8: niente «Cerca il lotto», richiamo in Carichi e Ctrl K, «N di M posti», «FOGLIO DEL MEZZO»');
// Correzione finale della revisione 89 (18/12/2026): a spento Configurazione non mostra il riquadro delle pedane.
for (const w of [1280, 390]) assert.doesNotMatch(now[`${w}:settings:main`], /Pedane con codice/, `${w}: Configurazione senza «Pedane con codice» a spento`);
log('Configurazione a spento senza «Pedane con codice»');
for (const w of [1280, 390]) assert.match(now[`${w}:pedane-indirizzo`], /Pedane con codice: spente/, `${w}: con #pedane il riquadro c'è`);
log('con #pedane nell’indirizzo il riquadro «Pedane con codice: spente» c’è');
assert.equal(now['390:loads:topbarH'], ref['390:loads:topbarH'], 'barra a 390 px alta come in f585c06');
log(`barra a 390 px: ${now['390:loads:topbarH']} px come f585c06`);
// Ricontrollo 89b, s3 (docs/revisione-89/s3.md, casi 1, 5, 7): a spento finestra del mezzo e #cella come f585c06.
for (const w of [1280, 390]) {
  assert.doesNotMatch(now[`${w}:mezzo-nuovo`], /Pedane affiancate|Sponda idraulica/, `${w}: finestra del mezzo come f585c06`);
  assert.match(now[`${w}:cella`], /^\/#cella \|/, `${w}: /#cella resta sulla pagina di sempre`);
  assert.match(now[`${w}:cella-cambio`], /^\/#cella \|/, `${w}: cambio di indirizzo in #cella, la pagina resta`);
}
log('a spento: finestra del mezzo senza i due campi nuovi, #cella resta sulla pagina di sempre');
// Caso 6: ad acceso /#cella porta a /cella, dopo la lettura dello stato (modalità prova con l'interruttore acceso).
{
  const page = await (await chromium.launch()).newPage();
  await page.goto(base + '/#settings'); await page.getByRole('button', { name: 'Attiva la modalità prova' }).evaluate(e => e.click());
  await page.locator('.trial-chip').waitFor();
  await page.evaluate(() => { const key = 'prima-colazione-prova-v1'; const s = JSON.parse(localStorage.getItem(key)); s.palletCfg = { seq: 60, blank: 20, ...s.palletCfg, on: true }; localStorage.setItem(key, JSON.stringify(s)); });
  await page.reload(); await page.locator('.trial-chip').waitFor();
  await page.goto(base + '/#cella'); await page.waitForURL(u => new URL(u).pathname === '/cella', { timeout: 15000 });
  await page.goto(base + '/#loads'); await page.locator('.trial-chip').waitFor(); await page.evaluate(() => { location.hash = 'cella'; });
  await page.waitForURL(u => new URL(u).pathname === '/cella', { timeout: 15000 });
  await page.context().browser().close();
  log('acceso: /#cella e il cambio di indirizzo in #cella portano a /cella');
}
assert.deepEqual(now.errors, [], 'errori nella pagina');
if (hydration.length) log(`data del server diversa dall'orologio fermo: ${hydration.length} avvisi «Hydration failed» contati a parte (solo server di sviluppo)`);
log('PROVA superata');
