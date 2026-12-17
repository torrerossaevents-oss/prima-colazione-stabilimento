/**
 * Ricerca scrivendo di articoli e lotti (richiesta di Teo del 15/12/2026) nel browser, SOLO su un gestionale di prova
 * locale con dati inventati («PROVA»). Uso: gestionale di prova acceso (strumenti/locale.sh), poi
 *   node tests/ui/ricerca-scrivendo.mjs http://127.0.0.1:5233 [cartella delle schermate]
 * Va anche su un archivio non vuoto: aggiunge articoli con codici nuovi. Controlla nel richiamo (campo «Articolo»):
 * parte della descrizione in disordine, senza maiuscole e accenti, scelta con il clic e con frecce + Invio, risultato;
 * codice del lotto («L …»): Invio cerca il lotto in tutti gli articoli, il tocco sulla riga sceglie articolo e lotto,
 * × sull'articolo svuota anche il lotto messo dalla scelta (revisione del reparto del 17/12/2026); «Nessun articolo o lotto con …»; testo non scelto → messaggio;
 * EAN scritto come una pistola (tasti veloci + Invio) e seconda lettura subito dopo (sostituisce la prima); voce scelta
 * accorciata di 3 lettere (il «·» non conta); freccia = tutti gli articoli; solo «·» = campo vuoto; «Giacenze e lotti» senza accenti e con
 * l'EAN; 390 px a tocco: voci di almeno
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
const eanC = ean13(`80${S}000003`);
const lotCode = `29${S}`;
let s = await post({ type: 'product.add', product: { code: cA, name: 'Biscotto PROVA alla crème di nocciola', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, ean } });
s = await post({ type: 'product.add', product: { code: cB, name: 'Crostata PROVA albicocca', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
s = await post({ type: 'product.add', product: { code: cC, name: 'Biscotto PROVA al cacao', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, ean: eanC } });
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
  // P8: un solo ingresso, il tasto fisso «Cerca il lotto» in alto a destra.
  // Finestra già aperta (stessa pagina): si chiude prima, come farebbe Teo con «Indietro».
  if (await page.getByRole('dialog', { name: 'Cerca il lotto' }).isVisible()) await page.keyboard.press('Escape');
  await page.locator('header.topbar').getByRole('button', { name: 'Cerca il lotto' }).click();
  return page;
}

// 1. Computer, 1440 × 900.
let page = await openPage({ viewport: { width: 1440, height: 900 } });
const dialog = () => page.getByRole('dialog', { name: 'Cerca il lotto' });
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

// Codice del lotto (revisione del reparto del 17/12): Invio (la pistola) cerca il lotto in tutti gli articoli.
const lotBox = () => dialog().getByRole('textbox', { name: 'Lotto', exact: true });
await box().fill(`L ${lotCode}`);
await options().first().waitFor();
assert.deepEqual(await texts(), [`L ${lotCode} tutti gli articoli del lotto (1)`, `L ${lotCode} ${cA} · Biscotto PROVA alla crème di nocciola · TMC 04/12/2027`]);
await box().press('Enter');
assert.equal(await lotBox().inputValue(), lotCode);
assert.equal(await box().inputValue(), '', 'lotto letto: nessun articolo scelto');
await dialog().getByText(`Cerchi il lotto ${lotCode} in tutti gli articoli che lo hanno.`).waitFor();
log('codice del lotto con Invio: lotto in tutti gli articoli, nessun articolo scelto');
// Il tocco sulla riga dell'articolo sceglie articolo e lotto; × sull'articolo svuota anche quel lotto.
await box().fill(`L ${lotCode}`);
await options().nth(1).click();
assert.equal(await lotBox().inputValue(), lotCode);
await dialog().getByText(`Cerchi il lotto ${lotCode} dell’articolo ${cA}`, { exact: false }).waitFor();
await dialog().getByRole('button', { name: 'Cancella articolo' }).click();
assert.equal(await lotBox().inputValue(), '', '× sull’articolo: via anche il lotto della scelta');
await box().press('Escape');
await box().fill(`L ${lotCode}`);
await options().nth(1).click();
await dialog().getByRole('button', { name: 'Cerca' }).click();
await dialog().getByText(`RICHIAMO DEL LOTTO L ${lotCode}`).waitFor();
await page.screenshot({ path: `${out}/scrivendo-lotto-1440.png`, fullPage: true });
log('riga dell’articolo: lotto e articolo scelti, richiamo del lotto; × svuota anche il lotto della scelta');

// Nessun risultato; testo scritto e non scelto.
await dialog().getByRole('textbox', { name: 'Lotto', exact: true }).fill('');
await box().fill('%%%');
await list().getByText('Nessun articolo o lotto con «%%%».').waitFor();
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

// Collaudo del 15/12: seconda lettura subito dopo, senza toccare niente. Il testo scelto è selezionato e viene sostituito.
assert.deepEqual(await box().evaluate(el => [el.selectionStart, el.selectionEnd, el.value.length]), [0, `${cA} · Biscotto PROVA alla crème di nocciola`.length, `${cA} · Biscotto PROVA alla crème di nocciola`.length], 'testo scelto tutto selezionato');
await page.keyboard.type(eanC, { delay: 4 }); await page.keyboard.press('Enter');
assert.equal(await box().inputValue(), `${cC} · Biscotto PROVA al cacao`, 'seconda lettura: sostituisce la prima');
await dialog().getByText(`Cerchi le uscite di ${cC}`, { exact: false }).waitFor();
log('seconda lettura della pistola subito dopo: sostituisce la prima (nessun «…cacao8…» in coda)');

// Collaudo del 15/12: voce scelta, poi 3 lettere cancellate in fondo: la voce si trova ancora (il «·» non conta).
await box().press('End');
for (let i = 0; i < 3; i++) await box().press('Backspace');
assert.equal(await box().inputValue(), `${cC} · Biscotto PROVA al ca`);
await options().first().waitFor();
assert.deepEqual(await texts(), [`${cC} Biscotto PROVA al cacao`], 'voce accorciata ritrovata');
await box().press('Enter');
assert.equal(await box().inputValue(), `${cC} · Biscotto PROVA al cacao`);
log('voce scelta accorciata di 3 lettere: si trova ancora e si riprende con Invio');

// Freccia: tutti gli articoli, con «Tutti gli articoli» in testa ma evidenziato l'articolo scelto (Invio non lo toglie).
await dialog().getByRole('button', { name: 'Mostra tutti gli articoli' }).click();
await options().nth(3).waitFor();
assert.equal((await texts())[0], 'Tutti gli articoli (cerca solo il lotto)');
assert.ok((await list().locator('[aria-selected="true"]').innerText()).startsWith(cC), 'evidenziato l’articolo scelto');
const allTexts = await texts();
for (const c of [cA, cB, cC]) assert.ok(allTexts.some(t => t.startsWith(c + ' ')), `manca ${c} nell’elenco completo`);
await options().first().click();
assert.equal(await box().inputValue(), '');
log(`freccia: elenco completo (${allTexts.length - 1} articoli) e «Tutti gli articoli» toglie la scelta`);

// Campo con solo «·» = campo vuoto (collaudo del 15/12/2026): «Tutti gli articoli» in testa, come con il campo vuoto.
await box().fill(' · ');
await options().nth(3).waitFor();
assert.equal((await texts())[0], 'Tutti gli articoli (cerca solo il lotto)', 'solo «·»: voce del campo vuoto in testa');
await box().fill('');
log('solo «·» nel campo: «Tutti gli articoli» in testa, come il campo vuoto');

// «Giacenze e lotti»: accenti, maiuscole e punteggiatura non contano; si trova anche con l'EAN.
await page.close();
page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
page.on('pageerror', e => errors.push(e.message)); page.on('request', r => { if (r.method() === 'POST') posts.push(r.url()); });
await page.goto(base + '/#inventory'); await page.getByText('Archivio connesso').first().waitFor({ state: 'attached' });
await page.getByRole('tab', { name: /Giacenze e lotti/ }).click();
const stock = page.getByRole('textbox', { name: 'Cerca in magazzino' });
for (const q of [`CREME, nocciola ${lotCode}`, ean]) {
  await stock.fill(q);
  await page.getByText('Biscotto PROVA alla crème di nocciola', { exact: false }).first().waitFor();
  assert.equal(await page.getByText('Nessun risultato').count(), 0, `giacenze: «${q}»`);
}
await stock.fill(`crème zzz ${lotCode}`);
await page.getByText('Nessun risultato').waitFor();
log('Giacenze e lotti: «CREME, nocciola …» e l’EAN trovano il lotto; una parola che non c’è no');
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
