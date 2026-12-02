/**
 * Campioni e controllo di stampa del foglio di preparazione, con dati INVENTATI.
 * - ordine di 28 righe (codici di 7-8 caratteri con «/», un lotto spostato con lot.transfer), ordine di 2 righe, cartello;
 * - ordine con un lotto che scade domani, stampato con l'orologio del browser fra 3 giorni (riga «LOTTO SCADUTO»), con codice e
 *   lotto troppo larghi per la colonna («…» e testo intero sotto); T10 ha due titoli nel catalogo («titolo non certo»);
 * - controllo: per ordini di 1, 2, 3, 5, 6 e 28 righe ogni .pick-page e ogni .pick-row stanno nella loro altezza
 *   (scrollHeight ≤ clientHeight) con almeno 5 mm liberi in fondo alla pagina, e codice, lotto e quantità non escono
 *   dalla colonna (scrollWidth ≤ clientWidth; se un testo non entra il foglio mostra «…» e lo ripete intero sotto).
 * - Gli esempi usano il carattere di questo browser (Inter), non quello del PC dell'ufficio: per questo il margine di 5 mm.
 * Uso: npm run dev (altro terminale, database locale nuovo), poi: node tests/ui/foglio-stampa.mjs http://localhost:5173 [cartella]
 * Non fa parte di `npm test`. Gli esempi in docs/esempi/ vengono da qui. Esce con errore se qualcosa non sta nella pagina.
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.argv[2] || 'http://localhost:5173'; const out = process.argv[3] || 'foglio-stampa-output'; mkdirSync(out, { recursive: true });
const api = async () => (await (await fetch(base + '/api/workspace')).json());
// Con il server di sviluppo appena avviato una richiesta può arrivare due volte: un 409 si riprova con la versione nuova.
const post = async action => {
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'campione-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 3) continue;
    assert.equal(res.status, 200, await res.text()); return;
  }
};
assert.equal((await api()).version, 0, 'database di prova vuoto');

const names = ['Cornetto vuoto PROVA', 'Cornetto albicocca PROVA', 'Treccia crema PROVA', 'Girella cacao PROVA', 'Fagottino mela PROVA', 'Saccottino PROVA', 'Ciambella fritta PROVA', 'Lunetta crema PROVA', 'Biscotto burro PROVA', 'Crostatina PROVA'];
const codes = ['T01', 'T02', 'T03', 'T04/PAX', 'T05/PAXY', 'T06', 'T07', 'T08', 'T09', 'T10'];
for (let i = 0; i < 10; i++) await post({ type: 'product.add', product: { code: codes[i], name: names[i], kind: 'finished', unit: i === 8 ? 'PZ' : 'CRT', unitsPerBox: i === 8 ? 24 : 1, minStock: 0 } });
// Articolo con codice e lotto troppo larghi per la colonna e un lotto che scade domani; T10 ha due titoli nel catalogo.
await post({ type: 'product.add', product: { code: 'T11/PROVA-LUNGO', name: 'Brioche speciale PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await api();
const pid = i => s.state.products[i].id;
const exp = ['2027-09-15', '2027-10-20', '2027-11-25'];
for (let i = 0; i < 10; i++) for (let k = 0; k < 3; k++) await post({ type: 'lot.receive', lot: { productId: pid(i), code: `26${String(9 + k).padStart(2, '0')}${String(10 + i).padStart(2, '0')}`, expiry: exp[k], area: i < 5 ? 'Cella 1 PROVA' : 'Cella 2 PROVA', quantity: i === 8 ? 2400 : 300 } });
// Lotti più vecchi non assegnati (copia dell'ufficio): uno scaduto e uno bloccato.
await post({ type: 'lot.receive', lot: { productId: pid(2), code: '250101', expiry: '2026-01-10', area: 'Cella 1 PROVA', quantity: 4 } });
await post({ type: 'lot.receive', lot: { productId: pid(5), code: '260801', expiry: '2027-08-01', area: 'Cella 2 PROVA', quantity: 6 } });
s = await api();
await post({ type: 'lot.block', lotId: s.state.lots.find(l => l.code === '260801').id, blocked: 6 });
// Un lotto spostato in un'altra area (nuovo id del lotto).
await post({ type: 'lot.transfer', lotId: s.state.lots.find(l => l.code === '261013').id, quantity: 100, area: 'Cella 3 PROVA' });
await post({ type: 'labels.import', labels: names.map((n, i) => ({ id: `prova-${i + 1}`, folder: 'PROVA', name: `Modello ${i + 1} PROVA`, title: i % 3 === 0 ? `${n.toUpperCase()} — TITOLO LUNGO DELL’ETICHETTA DI PROVA SU DUE RIGHE` : n.toUpperCase(), codes: [codes[i]], status: 'manca' })).concat(['PRIMO TITOLO PROVA', 'SECONDO TITOLO PROVA'].map((t, k) => ({ id: `prova-t10-${k}`, folder: 'PROVA', name: `Modello T10 bis ${k + 1} PROVA`, title: t, codes: ['T10'], status: 'manca' }))) });
s = await api();
const lotsOf = i => s.state.lots.filter(l => l.productId === pid(i) && l.expiry >= '2027-09-01').sort((a, b) => a.expiry.localeCompare(b.expiry) || a.area.localeCompare(b.area));
// Un altro ordine prenota TUTTO il lotto più vecchio dell'articolo 1 (nota sulla riga).
await post({ type: 'order.create', order: { customer: 'Altro cliente PROVA', destination: 'Via Altra 2 (prova)', date: '2026-12-03', lines: [{ lotId: lotsOf(0)[0].id, quantity: 300 }] } });
const all = [];
for (let i = 0; i < 10; i++) lotsOf(i).forEach((l, k) => { if (i === 0 && k === 0) return; all.push({ lotId: l.id, quantity: i === 8 ? 100 + k * 7 : 5 + ((i + k) % 6) }); });
const sizes = [28, 1, 2, 3, 5, 6];
for (const size of sizes) await post({ type: 'order.create', order: { customer: `Cliente ${size} righe PROVA`, destination: size === 28 ? 'Via dell’Esempio 10, Città di prova' : `Via Prova ${size} (prova)`, date: '2026-12-03', lines: all.slice(0, size).map(l => ({ ...l, quantity: Math.min(l.quantity, 3) * (size === 28 ? 2 : 1) })) } });
// Ordine con il lotto che scade domani: il foglio si stampa con l'orologio del browser fra 3 giorni (lotto scaduto).
const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
await post({ type: 'lot.receive', lot: { productId: pid(10), code: 'LOTTO-PROVA-123', expiry: day(1), area: 'Cella 1 PROVA', quantity: 20 } });
await post({ type: 'lot.receive', lot: { productId: pid(10), code: '261130', expiry: '2027-11-30', area: 'Cella 1 PROVA', quantity: 20 } });
await post({ type: 'lot.receive', lot: { productId: pid(10), code: '261020', expiry: '2027-10-20', area: 'Cella 1 PROVA', quantity: 10 } });
s = await api();
// Un altro ordine prenota tutto il lotto 261020: la riga 261130 avrebbe anche la nota del lotto più vecchio.
await post({ type: 'order.create', order: { customer: 'Altro cliente T11 PROVA', destination: 'Via Altra 3 (prova)', date: day(1), lines: [{ lotId: s.state.lots.find(l => l.code === '261020').id, quantity: 10 }] } });
s = await api();
await post({ type: 'order.create', order: { customer: 'Cliente scaduto PROVA', destination: 'Via Scaduta 1 (prova)', date: day(1), lines: s.state.lots.filter(l => l.productId === pid(10) && l.code !== '261020').map(l => ({ lotId: l.id, quantity: 5 })) } });
s = await api();
console.log('ordini', s.state.orders.map(o => `${o.customer}: ${o.lines.length}`).join(' | '));

const browser = await chromium.launch();
let page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(base + '/#orders'); await page.getByText('Cliente 28 righe PROVA').first().waitFor();
await page.evaluate(() => { window.print = () => {}; });
const card = name => page.locator('article.oc', { hasText: name });
const failures = [];
async function measure(label) {
  const r = await page.evaluate(() => {
    const bad = [];
    // Margine libero in fondo a ogni pagina del foglio: almeno 5 mm (≈ 19 px), per un carattere più largo sul PC dell'ufficio.
    let minSlack = Infinity;
    document.querySelectorAll('.pick-print .pick-page, .pick-print .pick-sign').forEach(el => {
      if (el.scrollHeight > el.clientHeight) bad.push(`${el.getAttribute('aria-label')}: pagina ${el.scrollHeight} > ${el.clientHeight}`);
      if (!el.classList.contains('pick-page')) return;
      const bottom = Math.max(...[...el.children].map(c => c.getBoundingClientRect().bottom));
      const slack = el.getBoundingClientRect().bottom - bottom; minSlack = Math.min(minSlack, slack);
      if (slack < 18.9) bad.push(`${el.getAttribute('aria-label')}: margine libero ${slack.toFixed(1)} px < 5 mm`);
    });
    document.querySelectorAll('.pick-print .pick-row').forEach((el, i) => { if (el.scrollHeight > el.clientHeight) bad.push(`riga ${i + 1}: ${el.scrollHeight} > ${el.clientHeight}`); const m = el.querySelector('.pick-main'); if (m && m.scrollHeight > m.clientHeight) bad.push(`riga ${i + 1} (contenuto): ${m.scrollHeight} > ${m.clientHeight}`); });
    document.querySelectorAll('.pick-print .pick-code, .pick-print .pick-lot, .pick-print .pick-qty').forEach(el => { if (el.closest('.pick-cols')) return; if (el.scrollWidth <= el.clientWidth) return;
      // Troppo largo anche a 14 pt: ammesso solo con «…» visibile e il testo intero ripetuto nella riga.
      const row = el.closest('.pick-row'); const shown = getComputedStyle(el).textOverflow === 'ellipsis' && row && row.textContent.split(el.textContent).length > 2;
      if (!shown) bad.push(`«${el.textContent}» esce dalla colonna: ${el.scrollWidth} > ${el.clientWidth}`); });
    return { bad, pages: document.querySelectorAll('.pick-print .pick-page, .pick-print .pick-sign').length, minSlack };
  });
  console.log(`${label}: ${r.pages} pagine, margine minimo ${Number.isFinite(r.minSlack) ? (r.minSlack / 3.78).toFixed(1) + ' mm' : '—'}, ${r.bad.length ? 'PROBLEMI ' + r.bad.join(' | ') : 'tutto dentro'}`);
  failures.push(...r.bad.map(b => `${label}: ${b}`));
}
async function sheet(name, size, shots) {
  await page.emulateMedia({ media: 'screen' }); await page.setViewportSize({ width: 1280, height: 900 });
  await card(name).getByRole('button', { name: 'Foglio di preparazione' }).click();
  await page.locator('.pick-print .pick-page').first().waitFor({ state: 'attached' });
  await page.emulateMedia({ media: 'print' }); await page.setViewportSize({ width: 794, height: 1123 });
  await measure(`ordine di ${size} righe`);
  if (size === 28 && !(await page.locator('.pick-print').innerText()).includes('titolo non certo: ')) failures.push('ordine di 28 righe: manca «titolo non certo» (T10)');
  if (shots) {
    const labels = await page.locator('.pick-print .pick-page').evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
    const cellaLast = labels.filter(x => x.startsWith('COPIA CELLA')).length - 1;
    for (const [i, file] of shots(labels.length, cellaLast)) await page.locator('.pick-print .pick-page').nth(i).screenshot({ path: `${out}/${file}` });
    await page.pdf({ path: `${out}/foglio-${size}-righe-PROVA.pdf`, preferCSSPageSize: true, printBackground: true });
  }
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.locator('.pick-print').waitFor({ state: 'detached' });
}
await sheet('Cliente 28 righe PROVA', 28, (total, cellaLast) => [[0, 'foglio-cella-pag1-PROVA.png'], [3, 'foglio-cella-pag4-PROVA.png'], [6, 'foglio-cella-pag7-PROVA.png'], [cellaLast, 'foglio-cella-ultima-PROVA.png'], [total - 1, 'foglio-ufficio-ultima-PROVA.png']]);
await sheet('Cliente 2 righe PROVA', 2, () => [[0, 'foglio-2-righe-cella-PROVA.png']]);
for (const size of [1, 3, 5, 6]) await sheet(`Cliente ${size} righe PROVA`, size);
// Lotto scaduto, codice e lotto troppo larghi: browser con l'orologio fra 3 giorni.
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p2 = await ctx.newPage();
  // Orologio vero al caricamento (niente differenze con la pagina del server), poi avanti di 3 giorni e un minuto di attesa.
  await p2.clock.install();
  await p2.goto(base + '/#orders'); await p2.getByText('Cliente scaduto PROVA').first().waitFor();
  await p2.clock.setSystemTime(new Date(Date.now() + 3 * 864e5)); await p2.clock.runFor(61_000);
  await p2.evaluate(() => { window.print = () => {}; });
  await p2.locator('article.oc', { hasText: 'Cliente scaduto PROVA' }).getByRole('button', { name: 'Foglio di preparazione' }).click();
  await p2.locator('.pick-print .pick-page').first().waitFor({ state: 'attached' });
  await p2.emulateMedia({ media: 'print' }); await p2.setViewportSize({ width: 794, height: 1123 });
  const text = await p2.locator('.pick-print').innerText();
  for (const t of ['LOTTO SCADUTO: NON PREPARARE, AVVISA L’UFFICIO', 'annullare il residuo e reinserire l’ordine', 'intero: T11/PROVA-LUNGO · LOTTO-PROVA-123', 'Brioche speciale PROVA']) if (!text.includes(t)) failures.push(`ordine con lotto scaduto: manca «${t}»`);
  const saved = page; page = p2; await measure('ordine con lotto scaduto'); page = saved;
  await p2.locator('.pick-print .pick-page').first().screenshot({ path: `${out}/foglio-lotto-scaduto-cella-PROVA.png` });
  await p2.locator('.pick-print .pick-page').nth(1).screenshot({ path: `${out}/foglio-lotto-scaduto-ufficio-PROVA.png` });
  await ctx.close();
}
// Cartello ordine.
await page.emulateMedia({ media: 'screen' }); await page.setViewportSize({ width: 1280, height: 900 });
await card('Cliente 28 righe PROVA').getByRole('button', { name: 'Stampa cartello ordine' }).click();
await page.locator('.pick-print .pick-sign').waitFor({ state: 'attached' });
await page.emulateMedia({ media: 'print' }); await page.setViewportSize({ width: 1123, height: 794 });
await measure('cartello');
await page.locator('.pick-print .pick-sign').screenshot({ path: `${out}/cartello-ordine-PROVA.png` });
await page.pdf({ path: `${out}/cartello-ordine-PROVA.pdf`, preferCSSPageSize: true, printBackground: true });
await browser.close();
assert.deepEqual(failures, [], 'tutto dentro le pagine e le colonne');
console.log('CONTROLLO DI STAMPA SUPERATO');
