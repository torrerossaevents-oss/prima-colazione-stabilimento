/**
 * Listino da TeamSystem (PR G, pezzo G2, 14/12/2026) su un gestionale di prova LOCALE con l'archivio VUOTO: «Importa
 * listino» con il file inventato tests/fixtures/listino-PROVA.xlsx (forma della griglia degli articoli di TeamSystem),
 * anteprima senza salvare (caso 33), riga con unità diversa bloccata (caso 32), seconda conferma, prezzi «aggiornato al»
 * e «non aggiornato» nella scheda, listino dei clienti dal .gam inventato, campo Listino nella scheda del cliente.
 * Controllo tipografico (nero o bianco, peso 400) e niente scorrimento orizzontale a 1440 e a 390 × 844. Solo dati PROVA.
 * Uso: gestionale di prova acceso, poi: node tests/ui/listino.mjs http://127.0.0.1:5206 [cartella delle foto]
 * La cartella delle foto va fuori dal repository.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const fixture = name => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => {
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'listino-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue; // un server appena acceso può vedere due volte la stessa richiesta
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve essere vuoto');

// Listino acceso: a interruttore spento «Importa listino» non c'è e catalog.prices è rifiutato (tests/revisione-reparto-g5.test.ts).
await post({ type: 'carichi.update', settings: { tsPriceEnabled: true } });
// Catalogo PROVA come in tests/listino-import.test.ts: A003 a kg (riga con unità diversa nel file), A004 non nel file.
for (const [code, name, unit, unitsPerBox, kind] of [['A001', 'Cornetto vuoto PROVA', 'CRT', 1, 'finished'], ['A002', 'Treccia PROVA', 'CRT', 1, 'finished'], ['A003', 'Farina PROVA 25 kg', 'KG', 25, 'raw'], ['A004', 'Ciambella PROVA', 'CRT', 1, 'finished'], ['A005', 'Brioche PROVA', 'CRT', 1, 'finished'], ['A006', 'Bomba crema PROVA', 'PZ', 10, 'finished'], ['A007', 'Plumcake PROVA', 'CRT', 1, 'finished'], ['A008', 'Saccottino PROVA', 'CRT', 1, 'finished']])
  await post({ type: 'product.add', product: { code, name, kind, unit, unitsPerBox, minStock: 0 } });
let s = await stateOf();
const pid = code => s.products.find(p => p.code === code).id;
await post({ type: 'catalog.prices', updatedAt: '2026-12-01', rows: [
  { productId: pid('A001'), lists: { 3: 3, 5: 3.2 }, tsUnit: 'cr' }, { productId: pid('A002'), lists: { 5: 2.1 }, vatRate: 10, tsUnit: 'crt' },
  { productId: pid('A003'), lists: { 5: 1 }, tsUnit: 'kg' }, { productId: pid('A004'), lists: { 5: 5 }, tsUnit: 'cr' }, { productId: pid('A007'), lists: { 3: 9, 5: 10 }, tsUnit: 'cr' },
] });
for (const [code, name, priceList] of [['9001', 'Bar Listino PROVA', 3], ['9002', 'Bar Senza Listino PROVA'], ['9003', 'Bar Listino Uno PROVA', 1], ['9004', 'Bar Diversi PROVA'], ['9005', 'Caffè Niente PROVA'], ['9006', 'Bar Famiglia PROVA']])
  await post({ type: 'customer.add', customer: { code, name, ...(priceList ? { priceList } : {}) } });

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::/.test(m.text())) errors.push(m.text()); });

/** Testo nero sulle superfici chiare e bianco su quelle scure, peso 400; niente scorrimento orizzontale. */
async function typography(scope, where) {
  const report = await page.locator(scope).first().evaluate(root => {
    const bad = [];
    const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
    const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const seen = new Set();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement; if (!el || seen.has(el) || !walker.currentNode.textContent.trim()) continue; seen.add(el);
      const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none' || el.closest('svg') || !el.getClientRects().length) continue;
      const dark = isDark(bgOf(el)); const ok = dark ? st.color === 'rgb(255, 255, 255)' : st.color === 'rgb(0, 0, 0)';
      if (st.fontWeight !== '400' || !ok) bad.push(`${el.tagName.toLowerCase()}.${el.className} «${walker.currentNode.textContent.trim().slice(0, 30)}» ${st.color} w${st.fontWeight}`);
    }
    return { bad, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}
const dialog = () => page.getByRole('dialog', { name: 'Importa listino da TeamSystem' });
const countOf = async label => Number((await dialog().locator('.listino-count', { hasText: label }).locator('strong').innerText()).replace(/\./g, ''));
async function openCatalog() {
  await page.goto(base + '/#inventory');
  await page.getByRole('tab', { name: /^Prodotti/ }).first().click();
  await page.getByRole('button', { name: 'Importa listino' }).waitFor();
}

// 1. Catalogo: una colonna di prezzo per il listino scelto (predefinito 5), nessun nome di azienda.
await openCatalog();
await page.getByRole('columnheader', { name: /Listino 5/ }).waitFor();
await page.getByRole('row', { name: /A001/ }).getByText('3,20 €').waitFor();
await typography('.catalog-panel', 'catalogo 1440');
log('catalogo: colonna del listino 5 e prezzi in sola lettura');

// 2. Articoli: anteprima, niente salvato prima di «Conferma» (caso 33), UM diversa bloccata (caso 32).
await page.getByRole('button', { name: 'Importa listino' }).click();
await dialog().waitFor();
const versionBefore = (await api()).version;
await dialog().getByLabel('Scegli il file degli articoli').setInputFiles(fixture('listino-PROVA.xlsx'));
await dialog().locator('.listino-count').first().waitFor();
assert.deepEqual([await countOf('Cambiati'), await countOf('Nuovi'), await countOf('Uguali'), await countOf('Da controllare'), await countOf('Da sistemare'), await countOf('Non nel file')], [5, 3, 1, 2, 5, 1]);
await dialog().getByText('Listino 5: 3,20 → 3,40').waitFor();
await dialog().locator('.listino-count', { hasText: 'Da sistemare' }).click();
await dialog().getByText('Unità di misura diversa: pz nel file, kg nel gestionale. Il prezzo non si importa: sistema l’articolo.').waitFor();
await dialog().locator('.listino-count', { hasText: 'Nuovi' }).click();
await dialog().getByLabel('Crea l’articolo B100').check();
await dialog().locator('.listino-count', { hasText: 'Da controllare' }).click();
await typography('.listino-modal', 'anteprima articoli 1440');
await page.screenshot({ path: `${out}/listino-anteprima-1440.png` });
assert.equal((await api()).version, versionBefore, 'caso 33: l’anteprima non salva niente');
await dialog().getByRole('button', { name: 'Conferma e importa' }).click();
await dialog().getByText('Cambio grande: controlla prima di importare').waitFor();
await page.screenshot({ path: `${out}/listino-seconda-conferma-1440.png` });
assert.equal((await api()).version, versionBefore, 'la prima «Conferma» chiede la seconda e non salva');
await dialog().getByRole('button', { name: 'Sì, importa i prezzi' }).click();
await dialog().waitFor({ state: 'detached' });
s = await stateOf();
const product = code => s.products.find(p => p.code === code);
assert.deepEqual(product('A001').priceLists, { 3: 3, 5: 3.4 });
assert.deepEqual(product('A003').priceLists, { 5: 1 }, 'caso 32: A003 invariato');
assert.deepEqual(product('A007').priceLists, { 5: 13 }, 'cella vuota = prezzo tolto');
assert.ok(product('B100'), 'articolo nuovo creato con la spunta');
assert.equal(product('B101'), undefined, 'senza spunta non si crea');
assert.equal(s.carichi?.priceImportMap?.aList5, 'Prezzo vendita(5)', 'colonne ricordate nelle impostazioni');
assert.deepEqual(s.priceListToFix?.rows.map(r => r.code), ['A003', 'B102', 'B103', 'B103', 'B104'], 'correzioni v4.1 punto 7: righe da sistemare salvate');
log('articoli: anteprima, seconda conferma, prezzi salvati, colonne ricordate');

// 2b. Dopo «Conferma» le righe da sistemare restano nel catalogo (A003: pz nel file, kg nel gestionale).
const toFix = page.locator('.listino-tofix');
await toFix.getByText('Da sistemare nel listino: 5 righe').waitFor();
await toFix.locator('summary').click();
await toFix.getByText(/Unità di misura diversa: pz nel file, kg nel gestionale/).waitFor();
await typography('.listino-tofix', 'da sistemare nel catalogo 1440');
await page.screenshot({ path: `${out}/listino-da-sistemare-catalogo-1440.png` });
await page.getByRole('button', { name: 'Scheda A003', exact: true }).click();
await page.getByText(/Da sistemare nel listino del \d\d\/\d\d\/\d{4}: Unità di misura diversa/).waitFor();
await page.keyboard.press('Escape');
log('da sistemare: elenco nel catalogo e segno nella scheda di A003 dopo l’importazione');

// 3. Scheda dell'articolo: «aggiornato al» e «non aggiornato» (A004 non era nel file).
await page.getByRole('button', { name: 'Scheda A004', exact: true }).click();
await page.getByText('Prezzo non aggiornato: l’articolo non era nell’ultimo listino importato').waitFor();
await page.keyboard.press('Escape');
await page.getByRole('button', { name: 'Scheda A001', exact: true }).click();
await page.getByText(/Da TeamSystem, aggiornato al \d\d\/\d\d\/\d{4}/).waitFor();
await page.screenshot({ path: `${out}/listino-scheda-articolo-1440.png` });
await page.keyboard.press('Escape');

// 4. Clienti: nomi dei listini, .gam in ISO-8859, listino articolo → numero, 1 e 9 da controllare, sconti.
await page.getByRole('button', { name: 'Importa listino' }).click();
await dialog().getByRole('button', { name: 'Listino dei clienti' }).click();
await dialog().getByText('Nomi dei listini').click();
await dialog().getByLabel('Listino 5', { exact: true }).fill('Distribuzione PROVA');
await dialog().getByRole('button', { name: 'Salva i nomi' }).click();
await page.waitForFunction(async url => (await (await fetch(url)).json()).state.carichi?.priceListNames?.['5'] === 'Distribuzione PROVA', base + '/api/workspace');
const beforeCustomers = (await api()).version;
await dialog().getByLabel('Scegli il file dei clienti').setInputFiles(fixture('clienti-PROVA.gam'));
await dialog().locator('.listino-count').first().waitFor();
assert.deepEqual([await countOf('Cambiati'), await countOf('Uguali'), await countOf('Da controllare'), await countOf('Non in anagrafica')], [3, 3, 4, 1]);
await dialog().getByText('«Famiglia ignota PROVA»: 1 cliente.', { exact: false }).waitFor();
await typography('.listino-modal', 'anteprima clienti 1440');
await page.screenshot({ path: `${out}/listino-clienti-1440.png` });
assert.equal((await api()).version, beforeCustomers, 'anteprima dei clienti: niente salvato');
await dialog().getByRole('button', { name: 'Conferma e importa' }).click();
await dialog().waitFor({ state: 'detached' });
s = await stateOf();
const customer = code => s.customers.find(c => c.code === code);
assert.equal(customer('9001').priceList, 5); assert.deepEqual(customer('9001').discounts, [35]);
assert.equal(customer('9003').priceList, 1, 'listino 9 non esiste: resta quello salvato');
log('clienti: listino e sconti importati solo per quelli in anagrafica');

// 5. Scheda del cliente: campo Listino e sconti in sola lettura.
await page.goto(base + '/#customers'); await page.getByRole('heading', { name: 'Clienti', level: 1 }).waitFor();
await page.getByRole('button', { name: 'Modifica il cliente 9001' }).click();
await page.getByRole('heading', { name: 'Modifica cliente' }).waitFor();
assert.equal(await page.locator('select[data-campo="priceList"]').inputValue(), '5');
await page.getByText(/35%, a cascata\./).waitFor();
await page.locator('select[data-campo="priceList"]').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/listino-scheda-cliente-1440.png` });
await page.getByRole('button', { name: 'Chiudi', exact: true }).click();
log('scheda del cliente: listino 5 e sconti di TeamSystem');

// 6. Telefono 390 × 844: la stessa anteprima si legge senza scorrere di lato.
await page.setViewportSize({ width: 390, height: 844 });
await openCatalog();
await typography('.catalog-panel', 'catalogo 390');
await page.getByRole('button', { name: 'Importa listino' }).click();
await dialog().getByLabel('Scegli il file degli articoli').setInputFiles(fixture('listino-PROVA.csv'));
await dialog().locator('.listino-count').first().waitFor();
assert.equal(await countOf('Cambiati'), 0, 'stesso file di nuovo: niente cambia');
await typography('.listino-modal', 'anteprima articoli 390');
await page.screenshot({ path: `${out}/listino-anteprima-390.png`, fullPage: false });
await dialog().locator('.listino-count', { hasText: 'Da sistemare' }).click();
await dialog().locator('.listino-preview tbody tr').first().scrollIntoViewIfNeeded();
await typography('.listino-modal', 'da sistemare 390');
await page.screenshot({ path: `${out}/listino-da-sistemare-390.png` });
await dialog().getByRole('button', { name: 'Chiudi', exact: true }).click();
log('telefono 390 × 844: anteprima leggibile, niente scorrimento orizzontale');

assert.deepEqual(errors, [], 'nessun errore nella pagina');
await browser.close();
console.log('PROVA DEL LISTINO SUPERATA');
