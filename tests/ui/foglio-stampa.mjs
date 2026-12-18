/**
 * Campioni e controllo di stampa del foglio di preparazione, con dati INVENTATI.
 * - consegna o ritiro (PR 51): l'ordine di 2 righe lo ritira il cliente, gli altri li consegniamo noi; l'ordine di 1 riga è
 *   senza data consigliata;
 * - ordine di 30 righe (codici di 7-8 caratteri con «/», sciolti in PZ e KG, un lotto spostato con lot.transfer, un lotto
 *   più vecchio con un codice di 21 caratteri senza spazi nell'allegato dell'ufficio; T10 ha due titoli nel catalogo,
 *   «titolo non certo»), ordini di 1, 2, 3, 5 e 6 righe, cartello;
 * - ordine con lotti che scadono domani, stampato con l'orologio del browser fra 3 giorni: righe «LOTTO SCADUTO» con
 *   codice lungo (T11, codice e lotto troppo larghi: «…» e testo intero sotto) e con codice corto (T12); i totali e
 *   «Cartoni contati» contano solo le righe da preparare;
 * - controllo, con tre caratteri: quello del sito (qui Inter; sul PC reparto Edge usa Segoe UI), Liberation Sans (stesse
 *   misure di Arial) e DejaVu Sans (più largo). Ogni .pick-page e ogni .pick-row stanno nella loro altezza, con un margine
 *   libero in fondo alla pagina di almeno 5 mm (carattere del sito), 3 mm (Arial) e 0 mm (DejaVu Sans); codice, lotto e
 *   quantità non escono dalla colonna, o mostrano «…» con il testo intero ripetuto nella riga.
 * - uscite parziali: un ordine di 16 righe dopo l'uscita 1 (tutte le righe con un residuo), foglio dell'uscita 2 con
 *   «USCITA 2» e la riga «RESIDUO» in tutte e due le copie, con la stessa prova di altezza.
 * - passo 2 «da produrre»: ordine di 11 righe con due articoli da produrre e «Parte subito»: riquadro «DA PRODURRE – NON
 *   PREPARARE» in fondo (posti riga interi, mai diviso fra due pagine), «PARTE SOLO QUESTO» in testa e «Codice foglio».
 * - uscita 2 di un ordine «Parte subito» con da produrre: «PARTE SOLO QUESTO» e «RESIDUO» su due righe della testa
 *   (una riga in meno per pagina nelle due copie).
 * - COPIA CELLA da confermare a penna (flusso di Teo del 14/12/2026): righe R1… con OK, «SE DIVERSO, SCRIVI» lotto preso
 *   (6 caselle) e cartoni, pedana; in fondo pedane «intera / resto / mista», pedane e colli in tutto, note e firma, una
 *   volta sola sull'ultima pagina; «R1 di N» nella copia dell'ufficio; nessun «€» e nessun «altro camion».
 * - prezzi (pezzo G3, criterio 3 del giudice del listino): un ordine di un cliente sul listino 5, con i prezzi congelati;
 *   nel foglio (cella e ufficio) e nel cartello nessun «€», nessuna parola «prezzo» e nessuno dei prezzi; nella scheda
 *   dell'ordine, a video per l'amministrazione, l'importo indicativo c'è.
 * Uso: npm run dev (altro terminale, database locale nuovo), poi: node tests/ui/foglio-stampa.mjs http://localhost:5173 [cartella]
 * Non fa parte di `npm test`. Gli esempi in docs/esempi/ vengono da qui (carattere del sito). Esce con errore se
 * qualcosa non sta nella pagina.
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { partiConDocumento } from './partenza-prova.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
import { withSheet } from './foglio-codice.mjs';
const base = process.argv[2] || 'http://localhost:5173'; const out = process.argv[3] || 'foglio-stampa-output'; mkdirSync(out, { recursive: true });
const api = async () => (await (await fetch(base + '/api/workspace')).json());
// Con il server di sviluppo appena avviato una richiesta può arrivare due volte: un 409 si riprova con la versione nuova.
const post = async action => { action = await withSheet(base, action);
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'campione-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 3) continue;
    assert.equal(res.status, 200, await res.text()); return;
  }
};
assert.equal((await api()).version, 0, 'database di prova vuoto');
const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });


const names = ['Cornetto vuoto PROVA', 'Cornetto albicocca PROVA', 'Treccia crema PROVA', 'Girella cacao PROVA', 'Fagottino mela PROVA', 'Saccottino PROVA', 'Ciambella fritta PROVA', 'Lunetta crema PROVA', 'Biscotto burro PROVA', 'Crostatina PROVA'];
const codes = ['T01', 'T02', 'T03', 'T04/PAX', 'T05/PAXY', 'T06', 'T07', 'T08', 'T09', 'T10'];
const units = { 7: ['KG', 10], 8: ['PZ', 24] };
for (let i = 0; i < 10; i++) await post({ type: 'product.add', product: { code: codes[i], name: names[i], kind: 'finished', unit: units[i]?.[0] ?? 'CRT', unitsPerBox: units[i]?.[1] ?? 1, minStock: 0 } });
// T11: codice e lotto troppo larghi per la colonna; T12: codice corto. Tutti e due con un lotto che scade domani.
await post({ type: 'product.add', product: { code: 'T11/PROVA-LUNGO', name: 'Brioche speciale PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
await post({ type: 'product.add', product: { code: 'T12', name: 'Ciambellina PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await api();
const pid = i => s.state.products[i].id;
const exp = ['2027-09-15', '2027-10-20', '2027-11-25'];
for (let i = 0; i < 10; i++) for (let k = 0; k < 3; k++) await post({ type: 'lot.receive', lot: { productId: pid(i), code: `26${String(9 + k).padStart(2, '0')}${String(10 + i).padStart(2, '0')}`, expiry: exp[k], area: i < 5 ? 'Cella 1 PROVA' : 'Cella 2 PROVA', quantity: units[i] ? 2400 : 300 } });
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
await post({ type: 'order.create', order: { customer: 'Altro cliente PROVA con una ragione sociale molto lunga per provare il cartello S.r.l.', delivery: 'noi', deliveryAddress: 'Via Altra 2, località di prova con un nome molto lungo, presso il magazzino del cliente, piano terra (prova)', date: day(1), lines: [{ lotId: lotsOf(0)[0].id, quantity: 300 }] } });
const all = [];
for (let i = 0; i < 10; i++) lotsOf(i).forEach((l, k) => { if (i === 0 && k === 0) return; all.push({ lotId: l.id, quantity: units[i] ? 100 + k * 7 : 5 + ((i + k) % 6) }); });
const BIG = 30;
assert.equal(all.length, BIG, `${BIG} lotti per l'ordine grande`);
const sizes = [BIG, 1, 2, 3, 5, 6, 8, 14, 16];
for (const size of sizes) await post({ type: 'order.create', order: { customer: `Cliente ${size} righe PROVA`, ...(size === 2 ? { delivery: 'ritira' } : { delivery: 'noi', deliveryAddress: size === BIG ? 'Via dell’Esempio 10, Città di prova, presso il magazzino del cliente, piano terra, scala B, citofono «Prova»' : `Via Prova ${size} (prova)` }), ...(size === 1 ? {} : { date: day(1) }), lines: all.slice(0, size).map(l => ({ ...l, quantity: Math.min(l.quantity, 3) * (size === BIG ? 2 : 1) })) } });
// Uscite parziali: 16 righe, uscita 1 con 2 cartoni su 3 per riga («mancano in cella»), poi il foglio dell'uscita 2.
await post({ type: 'order.create', order: { customer: 'Cliente residuo PROVA', delivery: 'noi', deliveryAddress: 'Via del Residuo 16, Città di prova, presso il magazzino del cliente (prova)', date: day(1), lines: all.slice(0, 16).map(l => ({ ...l, quantity: 3 })) } });
s = await api();
{
  const o = s.state.orders.find(x => x.customer === 'Cliente residuo PROVA');
  await post({ type: 'order.prepare', orderId: o.id, lines: o.lines.map(l => ({ lotId: l.lotId, quantity: 2, reason: 'mancano' })) });
  // Giro 2, punto 8: parte con il documento emesso in TeamSystem e con il mezzo.
  await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } });
  await partiConDocumento({ post, state: async () => (await api()).state, orderId: o.id, number: '123', date: day(0), vehicleId: (await api()).state.vehicles[0].id });
}
// Allegato dell'ufficio: lotto più vecchio di T07, arrivato dopo gli ordini, con un codice lungo senza spazi né trattini.
await post({ type: 'lot.receive', lot: { productId: pid(6), code: 'LOTTOLUNGHISSIMO2026X', expiry: '2027-09-01', area: 'Cella 2 PROVA', quantity: 7 } });
// Ordine con lotti che scadono domani: il foglio si stampa con l'orologio del browser fra 3 giorni (lotti scaduti).
await post({ type: 'lot.receive', lot: { productId: pid(10), code: 'LOTTO-PROVA-123', expiry: day(1), area: 'Cella 1 PROVA', quantity: 20 } });
await post({ type: 'lot.receive', lot: { productId: pid(10), code: '261130', expiry: '2027-11-30', area: 'Cella 1 PROVA', quantity: 20 } });
await post({ type: 'lot.receive', lot: { productId: pid(10), code: '261020', expiry: '2027-10-20', area: 'Cella 1 PROVA', quantity: 10 } });
await post({ type: 'lot.receive', lot: { productId: pid(11), code: '261105', expiry: day(1), area: 'Cella 2 PROVA', quantity: 10 } });
await post({ type: 'lot.receive', lot: { productId: pid(11), code: '261201', expiry: '2027-12-01', area: 'Cella 2 PROVA', quantity: 10 } });
for (const [code, expiry] of [['261210', '2027-12-10'], ['261220', '2027-12-20']]) await post({ type: 'lot.receive', lot: { productId: pid(11), code, expiry, area: 'Cella 2 PROVA', quantity: 10 } });
s = await api();
// Un altro ordine prenota tutto il lotto 261020: la riga 261130 avrebbe anche la nota del lotto più vecchio.
await post({ type: 'order.create', order: { customer: 'Altro cliente T11 PROVA', delivery: 'noi', deliveryAddress: 'Via Altra 3 (prova)', date: day(1), lines: [{ lotId: s.state.lots.find(l => l.code === '261020').id, quantity: 10 }] } });
s = await api();
const lotId = code => s.state.lots.find(l => l.code === code).id;
// Da preparare: T11 261130 ×5 e T12 261201, 261210, 261220 ×5 (20 cartoni; 6 righe, l'ultima pagina ne ha 2).
// Scaduti: T11 ×5 e T12 ×10 (15 CRT, non si preparano).
await post({ type: 'order.create', order: { customer: 'Cliente scaduto PROVA', delivery: 'noi', deliveryAddress: 'Via Scaduta 1 (prova)', date: day(1), lines: [{ lotId: lotId('LOTTO-PROVA-123'), quantity: 5 }, { lotId: lotId('261130'), quantity: 5 }, { lotId: lotId('261105'), quantity: 10 }, { lotId: lotId('261201'), quantity: 5 }, { lotId: lotId('261210'), quantity: 5 }, { lotId: lotId('261220'), quantity: 5 }] } });
// Passo 2: ordine di 11 righe con due articoli da produrre e «Parte subito»: riquadro «DA PRODURRE – NON PREPARARE» nei
// posti riga in fondo (non si divide fra due pagine), «PARTE SOLO QUESTO» in testa e il codice del foglio nelle due copie.
await post({ type: 'product.add', product: { code: 'T13', name: 'Treccia da produrre PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
await post({ type: 'product.add', product: { code: 'T14/PROVA', name: 'Girella da produrre PROVA con un nome lungo per provare la riga del riquadro', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
s = await api();
{ const byCodeP = c => s.state.products.find(p => p.code === c).id;
  await post({ type: 'order.create', order: { customer: 'Cliente da produrre PROVA', delivery: 'noi', deliveryAddress: 'Via da Produrre 13 (prova)', date: day(1), waitAll: false, lines: [...all.slice(0, 11).map(l => ({ lotId: l.lotId, quantity: 1 })), { productId: byCodeP('T13'), quantity: 12 }, { productId: byCodeP('T14/PROVA'), quantity: 3 }] } }); }
// Uscita 2 di un ordine «Parte subito» con da produrre: «PARTE SOLO QUESTO» e «RESIDUO» su due righe della testa.
{ const byCodeP = c => s.state.products.find(p => p.code === c).id;
  await post({ type: 'order.create', order: { customer: 'Cliente uscita 2 da produrre PROVA', delivery: 'noi', deliveryAddress: 'Via del Secondo Giro 2 (prova)', date: day(1), waitAll: false, lines: [...all.slice(13, 26).map(l => ({ lotId: l.lotId, quantity: 1 })), { productId: byCodeP('T13'), quantity: 2 }] } });
  const o = (await api()).state.orders.find(x => x.customer === 'Cliente uscita 2 da produrre PROVA');
  await post({ type: 'order.prepare', orderId: o.id, lines: o.lines.map((l, i) => ({ lotId: l.lotId, quantity: i < 7 ? 1 : 0, ...(i < 7 ? {} : { reason: 'mancano' }) })) });
  await partiConDocumento({ post, state: async () => (await api()).state, orderId: o.id, number: '777', date: day(0), vehicleId: (await api()).state.vehicles[0].id }); }
// Pezzo G3: ordine con i prezzi del listino (cliente in anagrafica sul listino 5): il foglio non deve avere né «€» né
// prezzi (3,217 / 4,05 / 12,5 / 0,987), nella copia della cella, in quella dell'ufficio e nel cartello.
s = await api();
await post({ type: 'catalog.prices', updatedAt: day(0), rows: [[0, 3.217], [1, 4.05], [2, 12.5], [5, 0.987]].map(([i, price]) => ({ productId: pid(i), lists: { '5': price }, vatRate: 10, tsUnit: 'CRT' })) });
await post({ type: 'customer.add', customer: { code: '9401', name: 'Bar Listino PROVA', delivery: 'ritira', priceList: 5 } });
s = await api();
await post({ type: 'order.create', order: { customerId: s.state.customers.find(c => c.code === '9401').id, delivery: 'ritira', date: day(1), lines: [0, 1, 2, 5].map(i => ({ lotId: lotsOf(i)[2].id, quantity: 2 })) } });
s = await api();
const PRICED = 'Bar Listino PROVA';
const PRICE_TEXTS = ['3,217', '3.217', '4,05', '12,5', '0,987', '0,99', '6,43', '6,434'];
assert.equal(Object.keys(s.state.orders.find(o => o.customer === PRICED).prices ?? {}).length, 4, 'l’ordine del foglio ha i prezzi (la prova parte da qui)');
console.log('ordini', s.state.orders.map(o => `${o.customer}: ${o.lines.length}`).join(' | '));

// Caratteri della prova: il primo è quello del sito (esempi), gli altri solo per il controllo.
const FONTS = [{ label: 'carattere del sito', family: '', slackMm: 5 }, { label: 'Arial (Liberation Sans)', family: '"Liberation Sans"', slackMm: 3 }, { label: 'DejaVu Sans', family: '"DejaVu Sans"', slackMm: 0 }];
const setFont = (pg, family) => pg.evaluate(f => {
  let el = document.getElementById('font-prova');
  if (!el) { el = document.createElement('style'); el.id = 'font-prova'; document.head.append(el); }
  el.textContent = f ? `.pick-print, .pick-print * { font-family: ${f} !important; }` : '';
}, family);

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
let page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 900 } });
await page.goto(base + '/#orders'); await page.getByText(`Cliente ${BIG} righe PROVA`).first().waitFor();
await page.evaluate(() => { window.print = () => {}; });
const card = (pg, name) => pg.locator('article.oc', { hasText: name });
const failures = [];
async function measure(pg, label, slackMm, family = '') {
  const r = await pg.evaluate((slackPx) => {
    const bad = [];
    let minSlack = Infinity;
    document.querySelectorAll('.pick-print .pick-page, .pick-print .pick-sign').forEach(el => {
      if (el.scrollHeight > el.clientHeight) bad.push(`${el.getAttribute('aria-label')}: pagina ${el.scrollHeight} > ${el.clientHeight}`);
      if (!el.classList.contains('pick-page')) return;
      const bottom = Math.max(...[...el.children].map(c => c.getBoundingClientRect().bottom));
      const slack = el.getBoundingClientRect().bottom - bottom; minSlack = Math.min(minSlack, slack);
      if (slack < slackPx) bad.push(`${el.getAttribute('aria-label')}: margine libero ${(slack / 3.78).toFixed(1)} mm`);
    });
    document.querySelectorAll('.pick-print .pick-row').forEach((el, i) => { if (el.scrollHeight > el.clientHeight) bad.push(`riga ${i + 1}: ${el.scrollHeight} > ${el.clientHeight}`); const m = el.querySelector('.pick-main'); if (m && m.scrollHeight > m.clientHeight) bad.push(`riga ${i + 1} (contenuto): ${m.scrollHeight} > ${m.clientHeight}`); });
    document.querySelectorAll('.pick-print .pick-code, .pick-print .pick-lot, .pick-print .pick-qty').forEach(el => { if (el.closest('.pick-cols')) return; if (el.scrollWidth <= el.clientWidth) return;
      // Troppo largo: ammesso solo con «…» visibile e il testo intero ripetuto nella riga.
      const row = el.closest('.pick-row'); const shown = getComputedStyle(el).textOverflow === 'ellipsis' && row && row.textContent.split(el.textContent).length > 2;
      if (!shown) bad.push(`«${el.textContent}» esce dalla colonna senza testo intero: ${el.scrollWidth} > ${el.clientWidth}`); });
    // COPIA CELLA: ogni riga nella sua altezza; codice, lotto e cartoni nella colonna, oppure «…» con il testo
    // intero sulla riga piccola sotto.
    document.querySelectorAll('.pick-print .cell-row').forEach((el, i) => { if (el.scrollHeight > el.clientHeight) bad.push(`cella, riga ${i}: ${el.scrollHeight} > ${el.clientHeight}`); });
    // Fondo della copia della cella (pedane, totali, firma) e righe delle pedane: dentro la loro altezza.
    document.querySelectorAll('.pick-print .cell-foot, .pick-print .cf-pallet').forEach((el, i) => { if (el.scrollHeight > el.clientHeight) bad.push(`cella, fondo ${i}: ${el.scrollHeight} > ${el.clientHeight}`); });
    // Le colonne da scrivere a penna non escono dalla riga: caselle del lotto, cartoni e pedana dentro la pagina.
    document.querySelectorAll('.pick-print .cell-row:not(.cell-th)').forEach((el, i) => { if (el.scrollWidth > el.clientWidth) bad.push(`cella, riga ${i}: larga ${el.scrollWidth} > ${el.clientWidth}`); });
    document.querySelectorAll('.pick-print .cell-big').forEach(el => { if (el.scrollWidth <= el.clientWidth) return;
      const small = el.parentElement.querySelector('.cell-small');
      if (!(getComputedStyle(el).textOverflow === 'ellipsis' && small && small.textContent === el.textContent && small.scrollWidth <= small.clientWidth)) bad.push(`cella: «${el.textContent}» esce dalla colonna senza testo intero sotto`); });
    // Allegato dell'ufficio: nessuna cella più larga della tabella.
    document.querySelectorAll('.pick-print .pick-older table').forEach(t => { if (t.scrollWidth > t.parentElement.clientWidth) bad.push(`allegato: tabella ${t.scrollWidth} > ${t.parentElement.clientWidth}`); });
    const first = document.querySelector('.pick-print .pick-code, .pick-print .cell-code, .pick-print .sign-customer');
    return { bad, pages: document.querySelectorAll('.pick-print .pick-page, .pick-print .pick-sign').length, minSlack, font: first ? getComputedStyle(first).fontFamily : '' };
  }, slackMm * 3.78);
  // Il carattere della prova è davvero quello usato.
  if (family && !r.font.startsWith(family)) failures.push(`${label}: carattere ${r.font} invece di ${family}`);
  console.log(`${label}: ${r.pages} pagine, margine minimo ${Number.isFinite(r.minSlack) ? (r.minSlack / 3.78).toFixed(1) + ' mm' : '—'}, ${r.bad.length ? 'PROBLEMI ' + r.bad.join(' | ') : 'tutto dentro'}`);
  failures.push(...r.bad.map(b => `${label}: ${b}`));
}
async function openPrint(pg, name, button, selector, size) {
  await pg.emulateMedia({ media: 'screen' }); await pg.setViewportSize({ width: 1280, height: 900 });
  // Il cartello ordine sta in «Altro» dal 14/12/2026 (direttore artistico): prima si apre il menu.
  if (button === 'Stampa cartello ordine') { await card(pg, name).locator('.oc-more > summary').click(); await card(pg, name).locator('.oc-more[open]').getByRole('button', { name: button }).click(); }
  else await card(pg, name).getByRole('button', { name: button }).click();
  await pg.locator(selector).first().waitFor({ state: 'attached' });
  await pg.emulateMedia({ media: 'print' }); await pg.setViewportSize(size);
}
async function closePrint(pg) {
  await pg.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await pg.locator('.pick-print').waitFor({ state: 'detached' });
}
const A4 = { width: 794, height: 1123 };
/** Righe per pagina della COPIA CELLA, ordine per ordine (stessi dati di prova di sopra). */
const CELL_PAGES = {
  [`Cliente ${BIG} righe PROVA`]: [13, 13, 4], 'Cliente 8 righe PROVA': [8], 'Cliente 1 righe PROVA': [1], 'Cliente 2 righe PROVA': [2],
  'Cliente 3 righe PROVA': [3], 'Cliente 5 righe PROVA': [5], 'Cliente 6 righe PROVA': [6], 'Cliente 14 righe PROVA': [13, 1],
  'Cliente 16 righe PROVA': [13, 3], [PRICED]: [4], 'Cliente da produrre PROVA': [10, 1], 'Cliente uscita 2 da produrre PROVA': [6, 0], 'Cliente residuo PROVA': [12, 4],
};
async function sheet(font, name, size, shots, extra = []) {
  await openPrint(page, name, 'Foglio di preparazione', '.pick-print .pick-page', A4);
  await measure(page, `${font.label}, ordine di ${size} righe`, font.slackMm, font.family);
  const text = await page.locator('.pick-print').innerText();
  const cell = (await page.locator('.pick-print .cell-page').allInnerTexts()).join('\n');
  const cellPages = await page.locator('.pick-print .cell-page').count();
  // Consegna o ritiro (PR 51); l'ordine di 1 riga è senza data; T10 con due titoli nella copia dell'ufficio.
  const expect = { [BIG]: ['CONSEGNIAMO NOI', 'Via dell’Esempio 10', 'titolo non certo: '], 2: ['RITIRA IL CLIENTE'], 1: ['Senza data'], 13: ['DA PRODURRE – NON PREPARARE', 'PARTE SOLO QUESTO: il resto è da produrre', 'T13 · Treccia da produrre PROVA: 12 CRT', 'T14/PROVA', 'Codice foglio '] }[size] ?? [];
  for (const t of expect) if (!text.includes(t)) failures.push(`ordine di ${size} righe: manca «${t}»`);
  // COPIA CELLA da confermare a penna (flusso di Teo del 14/12/2026): righe R1… con OK, «SE DIVERSO, SCRIVI» lotto preso
  // e cartoni, pedana; in fondo, solo sull'ultima pagina, pedane «intera / resto / mista», totali, note e firma.
  // «pag.» solo con più pagine; niente controllo finale della copia dell'ufficio; nessun prezzo, nessun «altro camion».
  // Righe per pagina con un valore preciso (cellRowsPerPage in lib/pick-list.ts): 13 sulle pagine piene, 8 sull'ultima
  // con 2 righe di pedane, una riga in meno per ogni riga in più della testa; il riquadro «da produrre» non si divide e
  // può prendere una pagina sua (0 righe). Uguali con ogni carattere: le altezze sono in mm.
  const perPage = await page.locator('.pick-print .cell-page').evaluateAll(ps => ps.map(p => p.querySelectorAll('.cell-row:not(.cell-th)').length));
  const want = CELL_PAGES[name];
  if (!want) failures.push(`${name}: manca il valore atteso delle pagine della cella`);
  else if (JSON.stringify(perPage) !== JSON.stringify(want)) failures.push(`${name}: righe per pagina nella copia della cella ${JSON.stringify(perPage)}, attese ${JSON.stringify(want)}`);
  const cellRows = await page.locator('.pick-print .cell-page .cell-row:not(.cell-th)').count();
  for (const t of ['COPIA CELLA', 'USCITA ', 'Giorno previsto:', 'Prendi i lotti scritti. Lotto e cartoni giusti: spunta OK.', 'SE DIVERSO, SCRIVI', 'LOTTO PRESO', 'PEDANA', 'R1', `R${cellRows}`, 'Totale: ', 'PEDANE: spunta intera / resto / mista', 'Proposta: ', 'Pedane in tutto', 'Colli in tutto', 'Note:', 'Firma del magazziniere', ...(cellPages > 1 ? [`pag. 1 di ${cellPages}`] : [])]) if (!cell.includes(t)) failures.push(`ordine di ${size} righe, cella: manca «${t}»`);
  if (cell.split('Firma del magazziniere').length !== 2) failures.push(`ordine di ${size} righe, cella: la firma non è una sola, in fondo`);
  for (const t of ['Controllo finale', 'SCADE PRIMA', 'CONTROLLO', 'lotto più vecchio', 'CERCA IL LOTTO', ...(cellPages > 1 ? [] : ['pag. '])]) if (cell.includes(t)) failures.push(`ordine di ${size} righe, cella: c'è ancora «${t}»`);
  // Nessun prezzo e nessuna casella «altro camion» (un solo camion, fascicolo 14/12) in tutte e due le copie.
  if (text.includes('€') || /prezz/i.test(text) || /altro camion/i.test(text)) failures.push(`ordine di ${size} righe: prezzo o «altro camion» sul foglio`);
  for (const t of PRICE_TEXTS) if (name === PRICED && text.includes(t)) failures.push(`${name}: prezzo «${t}» sul foglio`);
  if (!new RegExp(`R1\\s+di ${cellRows}\\b`).test(text)) failures.push(`ordine di ${size} righe, ufficio: manca «R1 di ${cellRows}»`);
  for (const t of extra) if (!cell.includes(t)) failures.push(`${name}, cella: manca «${t}»`);
  if (size === BIG) for (const t of ['CONSEGNIAMO NOI – Via dell’Esempio 10', 'Cella 1 PROVA', 'Cella 3 PROVA', '6 KG', '6 PZ']) if (!cell.includes(t)) failures.push(`ordine di ${size} righe, cella: manca «${t}»`);
  if (shots) {
    const labels = await page.locator('.pick-print .pick-page').evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
    for (const [i, file] of shots(labels)) await page.locator('.pick-print .pick-page').nth(i).screenshot({ path: `${out}/${file}` });
    await page.pdf({ path: `${out}/foglio-${size}-righe-PROVA.pdf`, preferCSSPageSize: true, printBackground: true });
  }
  await closePrint(page);
}

// Pagina con l'orologio fra 3 giorni per i lotti scaduti: orologio vero al caricamento (niente differenze con la pagina
// del server), poi avanti di 3 giorni e un minuto di attesa.
const ctx = await browser.newContext({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 900 } });
const later = await ctx.newPage();
await later.clock.install();
await later.goto(base + '/#orders'); await later.getByText('Cliente scaduto PROVA').first().waitFor();
await later.clock.setSystemTime(new Date(Date.now() + 3 * 864e5)); await later.clock.runFor(61_000);
await later.evaluate(() => { window.print = () => {}; });

for (const [f, font] of FONTS.entries()) {
  const samples = f === 0;
  await setFont(page, font.family); await setFont(later, font.family);
  const cellLast = labels => labels.filter(x => x.startsWith('COPIA CELLA')).length - 1;
  await sheet(font, `Cliente ${BIG} righe PROVA`, BIG, samples && (labels => [[0, 'foglio-cella-30-righe-pag1-PROVA.png'], [cellLast(labels), 'foglio-cella-30-righe-ultima-PROVA.png'], [cellLast(labels) + 1, 'foglio-ufficio-pag1-PROVA.png'], [labels.length - 1, 'foglio-ufficio-ultima-PROVA.png']]));
  await sheet(font, 'Cliente 8 righe PROVA', 8, samples && (() => [[0, 'foglio-cella-8-righe-PROVA.png']]));
  for (const size of [1, 2, 3, 5, 6, 14, 16]) await sheet(font, `Cliente ${size} righe PROVA`, size);
  // G3: ordine con i prezzi; sulla pagina (amministrazione) l'importo c'è, sul foglio e sul cartello no.
  if (samples) {
    const shown = await card(page, PRICED).innerText();
    if (!/Importo indicativo/.test(shown) || !shown.includes('€')) failures.push(`${PRICED}: la scheda dell’ordine non mostra l’importo indicativo all’amministrazione`);
  }
  await sheet(font, PRICED, 4, samples && (() => [[0, 'foglio-cella-con-prezzi-PROVA.png']]));
  await openPrint(page, PRICED, 'Stampa cartello ordine', '.pick-print .pick-sign', { width: 1123, height: 794 });
  { const sign = await page.locator('.pick-print').innerText(); if (sign.includes('€') || /prezz/i.test(sign) || PRICE_TEXTS.some(t => sign.includes(t))) failures.push(`${PRICED}: prezzo sul cartello`); }
  await closePrint(page);
  await sheet(font, 'Cliente da produrre PROVA', 13, samples && (labels => [[0, 'foglio-cella-da-produrre-PROVA.png'], [labels.length - 1, 'foglio-ufficio-da-produrre-ultima-PROVA.png']]), ['DA PRODURRE – NON PREPARARE', 'PARTE SOLO QUESTO: il resto è da produrre', 'Codice foglio ']);
  await sheet(font, 'Cliente uscita 2 da produrre PROVA', 6, samples && (labels => [[0, 'foglio-cella-uscita-2-da-produrre-PROVA.png'], [labels.findIndex(x => x.startsWith('COPIA UFFICIO')), 'foglio-ufficio-uscita-2-da-produrre-PROVA.png']]), ['USCITA 2', 'PARTE SOLO QUESTO: il resto è da produrre', 'RESIDUO – già partiti 7 CRT (uscita 1 del ', 'DA PRODURRE – NON PREPARARE']);
  await sheet(font, 'Cliente residuo PROVA', 16, samples && (() => [[0, 'foglio-cella-uscita-2-PROVA.png']]), ['USCITA 2', 'RESIDUO – già partiti 32 CRT (uscita 1 del ']);
  // Lotti scaduti: righe che non si preparano e totali solo delle righe da preparare.
  await openPrint(later, 'Cliente scaduto PROVA', 'Foglio di preparazione', '.pick-print .pick-page', A4);
  const text = await later.locator('.pick-print').innerText();
  for (const t of ['LOTTO SCADUTO: NON PREPARARE, AVVISA L’UFFICIO', 'annullare il residuo e reinserire l’ordine', 'intero: T11/PROVA-LUNGO · LOTTO-PROVA-123', 'Brioche speciale PROVA', 'Ciambellina PROVA',
    '4 righe da preparare · 20 cartoni (+ 15 CRT di lotti scaduti: non preparare)', 'Cartoni contati: 20 cartoni', 'LOTTO SCADUTO – NON PREPARARE', 'Totale: 20 cartoni (lotti scaduti, da non preparare: 15 CRT)']) if (!text.includes(t)) failures.push(`${font.label}, ordine con lotti scaduti: manca «${t}»`);
  await measure(later, `${font.label}, ordine con lotti scaduti`, font.slackMm, font.family);
  if (samples) {
    const labels = await later.locator('.pick-print .pick-page').evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
    await later.locator('.pick-print .pick-page').first().screenshot({ path: `${out}/foglio-lotto-scaduto-cella-PROVA.png` });
    await later.locator('.pick-print .pick-page').nth(labels.findIndex(x => x.startsWith('COPIA UFFICIO'))).screenshot({ path: `${out}/foglio-lotto-scaduto-ufficio-PROVA.png` });
  }
  await closePrint(later);
  // Cartello ordine.
  await openPrint(page, `Cliente ${BIG} righe PROVA`, 'Stampa cartello ordine', '.pick-print .pick-sign', { width: 1123, height: 794 });
  await measure(page, `${font.label}, cartello`, 0, font.family);
  if (samples) {
    await page.locator('.pick-print .pick-sign').screenshot({ path: `${out}/cartello-ordine-PROVA.png` });
    await page.pdf({ path: `${out}/cartello-ordine-PROVA.pdf`, preferCSSPageSize: true, printBackground: true });
  }
  await closePrint(page);
  // Cartello con cliente e indirizzo lunghi: al massimo 2 righe ciascuno, tutto nella pagina.
  await openPrint(page, 'Altro cliente PROVA con', 'Stampa cartello ordine', '.pick-print .pick-sign', { width: 1123, height: 794 });
  await measure(page, `${font.label}, cartello con testi lunghi`, 0, font.family);
  if (samples) await page.locator('.pick-print .pick-sign').screenshot({ path: `${out}/cartello-ordine-lungo-PROVA.png` });
  await closePrint(page);
}
await ctx.close();
await browser.close();
assert.deepEqual(failures, [], 'tutto dentro le pagine e le colonne');
console.log('CONTROLLO DI STAMPA SUPERATO');
