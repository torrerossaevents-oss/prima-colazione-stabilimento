/**
 * Ricerca scrivendo di articoli e lotti (richiesta di Teo del 15/12/2026) nel browser, SOLO su un gestionale di prova
 * locale con dati inventati («PROVA»). Uso: gestionale di prova acceso (strumenti/locale.sh), poi
 *   node tests/ui/ricerca-scrivendo.mjs http://127.0.0.1:5233 [cartella delle schermate]
 * Va anche su un archivio non vuoto: aggiunge articoli con codici nuovi. Controlla nel richiamo (campo «Articolo»):
 * parte della descrizione in disordine, senza maiuscole e accenti, scelta con il clic e con frecce + Invio, risultato;
 * codice del lotto («L …») che sceglie articolo e lotto; «Nessun articolo o lotto con …»; testo non scelto → messaggio;
 * EAN scritto come una pistola (tasti veloci + Invio); freccia = tutti gli articoli; 390 px a tocco: voci di almeno
 * 44 px, testo nero peso 400, nessuno scorrimento orizzontale; nessuna POST dalla pagina. Non fa parte di npm test.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-ricerca-scrivendo-output';
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(base)) throw new Error('Solo un gestionale di prova locale (127.0.0.1 o localhost).');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
let version = (await (await fetch(base + '/api/workspace')).json()).version;
let seq = 0;
async function post(action) {
  for (let i = 0; i < 2; i++) {
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { origin: new URL(base).origin, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: version, requestId: `ui-scrivendo-${Date.now()}-${++seq}` }) });
    const body = await res.json();
    if (res.status === 409 && i === 0) { version = (await (await fetch(base + '/api/workspace')).json()).version; continue; }
    assert.equal(res.status, 200, `${action.type}: ${body.error}`); version = body.version; return body.state;
  }
}
const ean13 = d12 => d12 + (10 - [...d12].reduce((s, c, i) => s + Number(c) * (i % 2 ? 3 : 1), 0) % 10) % 10;

// Dati PROVA con codici nuovi (S = 4 cifre a caso).
const S = String(Date.now()).slice(-4);
const [cA, cB, cC] = ['1', '2', '3'].map(n => `R${S}${n}`);
const ean = ean13(`80${S}000001`);
const lotCode = `29${S}`;
let s = await post({ type: 'product.add', product: { code: cA, name: 'Biscotto PROVA alla crème di nocciola', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, ean } });
s = await post({ type: 'product.add', product: { code: cB, name: 'Crostata PROVA albicocca', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
s = await post({ type: 'product.add', product: { code: cC, name: 'Biscotto PROVA al cacao', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
const pA = s.products.find(p => p.code === cA);
s = await post({ type: 'lot.receive', lot: { productId: pA.id, code: lotCode, expiry: '2027-12-04', area: 'Cella PROVA', quantity: 30 } });
const versionAfterSeed = version;
log(`dati PROVA: ${cA} (EAN ${ean}), ${cB}, ${cC}, lotto ${lotCode}`);

const browser = await chromium.launch({ args: ['--lang=it-IT'] });
const errors = [];
const posts = [];
async function openPage(options) {
  const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', ...options });
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => { if (r.method() === 'POST') posts.push(r.url()); });
  await page.goto(base + '/#overview'); await page.getByText('Archivio connesso').first().waitFor({ state: 'attached' }); // a 390 px sta nel menu chiuso
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog', { name: 'Cerca o vai a' }).waitFor();
  await page.keyboard.type('richiamo');
  await page.getByRole('option', { name: /Richiamo di un lotto/ }).click();
  return page;
}

// 1. Computer, 1440 × 900.
let page = await openPage({ viewport: { width: 1440, height: 900 } });
const dialog = () => page.getByRole('dialog', { name: 'Richiamo di un lotto' });
const box = () => dialog().getByRole('combobox', { name: 'Articolo' });
const list = () => dialog().getByRole('listbox', { name: 'Articolo' });
const options = () => list().getByRole('option');
/** Testi delle voci su una riga (codice e descrizione sono due blocchi). */
const texts = async () => (await options().allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
await dialog().waitFor();

await box().fill(`CREME biscotto ${S}`); // S nel codice: vale anche su un archivio già usato
await options().first().waitFor();
assert.deepEqual(await texts(), [`${cA} Biscotto PROVA alla crème di nocciola`], 'descrizione in disordine, senza accenti e maiuscole');
await page.screenshot({ path: `${out}/scrivendo-descrizione-1440.png` });
await options().first().click();
assert.equal(await box().inputValue(), `${cA} · Biscotto PROVA alla crème di nocciola`);
await dialog().getByText(`Cerchi le uscite di ${cA} · Biscotto PROVA alla crème di nocciola nel periodo`, { exact: false }).waitFor();
await dialog().getByRole('button', { name: 'Cerca' }).click();
await dialog().getByText(`STORICO DELL’ARTICOLO ${cA} · Biscotto PROVA alla crème di nocciola`).waitFor();
log('parte della descrizione («CREME biscotto …»), clic sulla voce, «Cerca»: storico dell’articolo');

// Frecce + Invio: «biscotto» trova due articoli, la freccia giù porta al secondo.
await box().fill(`biscotto ${S}`);
await options().nth(1).waitFor();
const two = await texts();
assert.equal(two.length, 2, 'due biscotti');
await box().press('ArrowDown'); await box().press('Enter');
assert.equal(await list().count(), 0, 'elenco chiuso dopo la scelta');
const second = two[1].replace(' ', ' · ');
assert.equal(await box().inputValue(), second);
log('frecce + Invio: scelto il secondo risultato', second);

// Codice del lotto: «L …» sceglie articolo e lotto.
await box().fill(`L ${lotCode}`);
await options().first().waitFor();
assert.deepEqual(await texts(), [`L ${lotCode} ${cA} · Biscotto PROVA alla crème di nocciola · TMC 04/12/2027`]);
await box().press('Enter');
assert.equal(await dialog().getByRole('textbox', { name: 'Lotto', exact: true }).inputValue(), lotCode);
await dialog().getByText(`Cerchi il lotto ${lotCode} dell’articolo ${cA}`, { exact: false }).waitFor();
await dialog().getByRole('button', { name: 'Cerca' }).click();
await dialog().getByText(`RICHIAMO DEL LOTTO L ${lotCode}`).waitFor();
await page.screenshot({ path: `${out}/scrivendo-lotto-1440.png`, fullPage: true });
log('codice del lotto con Invio (un solo risultato): lotto e articolo scelti, richiamo del lotto');

// Nessun risultato; testo scritto e non scelto.
await dialog().getByRole('textbox', { name: 'Lotto', exact: true }).fill('');
await box().fill('zzz PROVA inesistente');
await list().getByText('Nessun articolo o lotto con «zzz PROVA inesistente».').waitFor();
await box().press('Escape');
assert.equal(await dialog().count(), 1, 'Esc nel campo chiude solo l’elenco, non la finestra');
await dialog().getByRole('button', { name: 'Cerca' }).click();
await dialog().getByRole('alert').getByText('Scegli l’articolo dall’elenco sotto il campo', { exact: false }).waitFor();
log('nessun risultato: «Nessun articolo o lotto con …»; Esc chiude solo l’elenco; testo non scelto: messaggio');

// Pistola: EAN battuto veloce + Invio, senza guardare l'elenco.
await box().fill('');
await box().press('Escape');
await box().focus();
await page.keyboard.type(ean, { delay: 4 }); await page.keyboard.press('Enter');
assert.equal(await box().inputValue(), `${cA} · Biscotto PROVA alla crème di nocciola`, 'EAN letto: articolo scelto');
await dialog().getByText(`Cerchi le uscite di ${cA}`, { exact: false }).waitFor();
log('EAN come una pistola (tasti veloci + Invio): articolo scelto subito');

// Freccia: tutti gli articoli, con «Tutti gli articoli» in testa.
await dialog().getByRole('button', { name: 'Mostra tutti gli articoli' }).click();
await options().nth(3).waitFor();
assert.equal((await texts())[0], 'Tutti gli articoli (cerca solo il lotto)');
const allTexts = await texts();
for (const c of [cA, cB, cC]) assert.ok(allTexts.some(t => t.startsWith(c + ' ')), `manca ${c} nell’elenco completo`);
await options().first().click();
assert.equal(await box().inputValue(), '');
log(`freccia: elenco completo (${allTexts.length - 1} articoli) e «Tutti gli articoli» toglie la scelta`);
await page.close();

// 2. Telefono 390 × 844 a tocco.
page = await openPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
await dialog().waitFor();
await box().tap();
await box().fill(`crostata ${S}`);
await options().first().waitFor();
const look = await options().first().evaluate(el => {
  const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); const code = getComputedStyle(el.querySelector('.item-opt-code'));
  return { h: r.height, left: r.left, right: r.right, color: cs.color, weight: cs.fontWeight, codeColor: code.color, codeWeight: code.fontWeight };
});
assert.ok(look.h >= 44, `voce alta ${look.h} px`);
assert.ok(look.left >= 0 && look.right <= 390, `voce fuori schermo ${look.left}-${look.right}`);
assert.deepEqual([look.color, look.weight, look.codeColor, look.codeWeight], ['rgb(0, 0, 0)', '400', 'rgb(0, 0, 0)', '400'], 'testo nero peso 400');
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390, 'scorrimento orizzontale a 390');
await page.screenshot({ path: `${out}/scrivendo-390.png` });
await options().first().tap();
assert.equal(await box().inputValue(), `${cB} · Crostata PROVA albicocca`);
await dialog().getByRole('button', { name: 'Cerca' }).tap();
await dialog().getByText(`STORICO DELL’ARTICOLO ${cB} · Crostata PROVA albicocca`).waitFor();
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390, 'scorrimento orizzontale a 390 dopo la ricerca');
await page.screenshot({ path: `${out}/scrivendo-390-risultato.png` });
log(`390 px a tocco: voce alta ${Math.round(look.h)} px, nera peso 400, scelta col tocco, risultato senza scorrimento orizzontale`);

await browser.close();
assert.deepEqual(posts, [], 'la ricerca non scrive niente');
assert.equal((await (await fetch(base + '/api/workspace')).json()).version, versionAfterSeed, 'versione invariata');
assert.deepEqual(errors.filter(e => !/Failed to load resource|net::/.test(e)), [], 'errori nella pagina');
log('nessuna POST dalla pagina, versione invariata, nessun errore');
console.log('RICERCA SCRIVENDO SUPERATA');
