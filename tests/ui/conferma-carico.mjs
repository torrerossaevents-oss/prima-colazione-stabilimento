/**
 * Flusso completo, pezzo F3 (14/12/2026): pagina «Conferma del carico», su un gestionale LOCALE con archivio di prova VUOTO.
 * Solo dati PROVA. Si prova a 1440 px e a 390×844:
 * - «Tutto come da foglio» = un clic, un salvataggio;
 * - righe R1, R2… nell'ordine del foglio; «Parte al prossimo giro» = riga a 0 con «Non sta sul mezzo»;
 * - cartone rotto: domanda obbligatoria «Il cliente lo vuole dopo?», poi lo scarto già compilato (due salvataggi);
 * - R4: lotto ancora in produzione (frase esatta, «Falli partire dopo», «Segna da chiarire») e cartoni in più che sono
 *   di altri ordini (frase esatta, «Tolti dal camion»); «Non si legge» = order.unclear con la riga;
 * - R6: codice del foglio vecchio → salvataggio spento e «Ristampa»;
 * - bozza conservata dopo un conflitto di salvataggio (409); «Correggi la conferma» riapre le righe di prima;
 * - F5, pedane e mezzo: proposta delle pedane già pronta e mezzo già scelto quando c'è un solo mezzo attivo; «Tutto come
 *   da foglio» manda anche le pedane; somme sbagliate = pulsante spento e messaggio; con «ritira» nessun mezzo; con due
 *   mezzi attivi «Scegli il mezzo», pulsante acceso (il mezzo si chiede alla partenza);
 * - testo nero peso 400, niente scorrimento orizzontale, pulsanti di almeno 44 px a 390 px.
 * Uso: gestionale di prova acceso e vuoto, poi: node tests/ui/conferma-carico.mjs http://127.0.0.1:5212 <cartella fuori dal repo>
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { orderSheetCode } from '../../lib/domain.ts';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-conferma-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => {
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'conferma-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue; // un server appena acceso può vedere due volte la stessa richiesta
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');

// Dati PROVA. 00123: 261204 (200), 261205 (100). 00124: 261201 (50), 261206 (100, 95 bloccati) in produzione oggi.
for (const [code, name] of [['00123', 'Cornetto vuoto PROVA'], ['00124', 'Cornetto albicocca PROVA']]) await post({ type: 'product.add', product: { code, name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const pid = code => s.products.find(p => p.code === code).id;
for (const [p, code, expiry, quantity] of [['00123', '261204', '2027-12-04', 200], ['00123', '261205', '2027-12-05', 100], ['00124', '261201', '2027-12-01', 50], ['00124', '261206', '2027-12-06', 100]])
  await post({ type: 'lot.receive', lot: { productId: pid(p), code, expiry, area: 'Cella PROVA', quantity } });
await post({ type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }] } });
await post({ type: 'customer.add', customer: { code: '8102', name: 'Bar PROVA Rossi', delivery: 'noi', addresses: [{ address: 'Piazza di Prova 1 (prova)' }] } });
await post({ type: 'customer.add', customer: { code: '8103', name: 'Forno PROVA Verdi', delivery: 'ritira', addresses: [] } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03' } });
s = await stateOf();
const lot = code => s.lots.find(l => l.code === code).id;
await post({ type: 'lot.block', lotId: lot('261206'), blocked: 95 });
const newOrder = async (code, lines) => { const c = s.customers.find(x => x.code === code); await post({ type: 'order.create', order: { customerId: c.id, delivery: c.delivery, ...(c.delivery === 'ritira' ? {} : { deliveryAddressId: c.addresses[0].id }), lines: lines.map(([l, quantity]) => ({ lotId: lot(l), quantity })) } }); return (await stateOf()).orders.at(-1).id; };
const D = await newOrder('8101', [['261204', 12]]);
const A = await newOrder('8101', [['261204', 30], ['261205', 20]]);
const B = await newOrder('8102', [['261205', 70]]);
const C = await newOrder('8103', [['261201', 10], ['261204', 5]]);
const E = await newOrder('8102', [['261201', 30]]);
const F = await newOrder('8103', [['261204', 6]]);
await post({ type: 'production.start', code: '00124', operator: 'Operatore PROVA', ident: 'P1', lotCode: '261206', expiry: '2027-12-06' });
// Foglio di E stampato, poi una rettifica toglie a E 10 cartoni: il codice stampato è vecchio (R6).
const sheetE = orderSheetCode((await stateOf()).orders.find(o => o.id === E));
await post({ type: 'lot.adjust', lotId: lot('261201'), delta: -20, reason: 'Conteggio in cella (prova)', responsible: 'Ufficio PROVA' });

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
await page.addInitScript(() => { window.print = () => { window.__printed = (window.__printed ?? 0) + 1; }; });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/409|Conflict/.test(m.text())) errors.push(m.text()); });
const posts = []; const sent = []; page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/workspace')) { posts.push(r.postDataJSON()?.action?.type); sent.push(r.postDataJSON()?.action); } });
const dialog = () => page.getByRole('dialog').last();
const short = id => 'Ordine ' + id.slice(0, 8).toUpperCase();
const card = id => page.locator('article.oc', { hasText: short(id) }).first();
const order = async id => (await stateOf()).orders.find(o => o.id === id);
const openConfirm = async id => {
  await page.goto(base + '/#orders'); await page.waitForLoadState('networkidle');
  const all = page.getByRole('button', { name: 'Mostra tutti' }); if (await all.count()) await all.click();
  await card(id).getByRole('button', { name: 'Conferma il carico' }).click();
  await dialog().getByRole('heading', { name: /^Conferma del carico – Uscita \d$/ }).waitFor();
  // Correzione giro 1: il codice del foglio serve sempre; l'ufficio lo copia dal foglio stampato.
  await dialog().locator('input[name="sheetCode"]').fill(orderSheetCode(await order(id)));
};
const row = r => dialog().locator('fieldset.confirm-row', { has: page.locator('legend', { hasText: new RegExp(`^${r}`) }) });

/** Testo nero su chiaro e bianco su scuro, peso 400; niente esce a destra; con minTouch i pulsanti sono alti almeno 44 px. */
async function look(where, minTouch = false) {
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
  const report = await page.locator('.modal').last().evaluate((root, minTouch) => {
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
    const small = minTouch ? [...root.querySelectorAll('button, .segmented label, input:not([type=checkbox]):not([type=radio]), select')].filter(x => x.getClientRects().length && x.getBoundingClientRect().height < 43.5).map(x => `${x.tagName.toLowerCase()} «${(x.textContent || x.name || x.ariaLabel || '').trim().slice(0, 25)}» ${Math.round(x.getBoundingClientRect().height)}`) : [];
    const wide = [...root.querySelectorAll('*')].filter(x => x.getClientRects().length && x.getBoundingClientRect().right > window.innerWidth + 1).map(x => `${x.tagName.toLowerCase()}.${x.className}`).slice(0, 5);
    return { bad, small, wide, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 || root.scrollWidth > root.clientWidth + 1 };
  }, minTouch);
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.deepEqual(report.small, [], `${where}: pulsanti e campi di almeno 44 px`);
  assert.deepEqual(report.wide, [], `${where}: niente esce a destra`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}

const vehicle1 = s.vehicles.find(v => v.name === 'Furgone PROVA 1').id;
const load = () => dialog().locator('section.lcp-confirm');

// 1. «Tutto come da foglio»: un clic, un salvataggio, con le pedane proposte e l'unico mezzo attivo già scelto (F5).
await openConfirm(D);
await dialog().getByText('Controlla che il foglio dica USCITA 1.').waitFor();
await load().getByRole('heading', { name: 'Pedane e mezzo' }).waitFor();
assert.deepEqual(await load().locator('.lcp-list li').allInnerTexts(), ['P1\nresto · 00123 lotto 261204 × 12']);
assert.equal(await load().getByLabel('Mezzo').inputValue(), vehicle1, 'un solo mezzo attivo: già scelto');
await load().getByText('Proposto: è l’unico mezzo attivo.').waitFor();
assert.equal(await load().getByLabel('EPAL consegnate').inputValue(), '1', 'EPAL proposte = pedane');
await look('scelta 1440');
await page.locator('.modal').last().screenshot({ path: `${out}/scelta-1440.png` });
posts.length = 0;
await dialog().getByRole('button', { name: /Tutto come da foglio/ }).click(); await page.locator('.modal').waitFor({ state: 'detached' });
assert.deepEqual(posts, ['order.prepare']);
assert.equal((await order(D)).status, 'prepared');
assert.ok((await order(D)).prepared.confirm, 'conferma del carico salvata');
assert.deepEqual(sent.at(-1).load, { pallets: [{ k: 'strati', r: [[lot('261204'), 12]] }], vehicleId: vehicle1, epalOut: 1 });
assert.deepEqual((await order(D)).prepared.loads.map(l => [l.v, l.pallets.length, l.vehicleId, l.epalOut]), [[1, 1, vehicle1, 1]]);
log('«Tutto come da foglio»: un clic, un salvataggio, conferma e pedane v1 salvate, mezzo già scelto');
// Ricorrezione g2 (17/12, tests/revisione-reparto-g2.test.ts, caso 1): senza codice del foglio e con le pedane proposte il foglio
// non è confermato, quindi in «Altro» resta «Lotto preso diverso» come su main (prima della correzione spariva).
await card(D).locator('summary', { hasText: 'Altro' }).click();
await card(D).getByRole('button', { name: 'Lotto preso diverso', exact: true }).waitFor();
await card(D).locator('summary', { hasText: 'Altro' }).click();
log('pronto dalla pagina senza codice, pedane proposte: «Lotto preso diverso» c’è in «Altro»');

// 2. Ordine A: righe R1 e R2 nell'ordine del foglio; R2 «Parte al prossimo giro»; R1 cartone rotto, Sì; poi lo scarto.
await openConfirm(A);
await dialog().getByRole('button', { name: /Ci sono differenze/ }).click();
assert.deepEqual(await dialog().locator('fieldset.confirm-row legend').allTextContents(), ['R1 00123 · Cornetto vuoto PROVA', 'R2 00123 · Cornetto vuoto PROVA']);
await row('R1').getByText('Sul foglio: lotto 261204 · 04/12/2027 · 30 CRT').waitFor();
await row('R2').getByRole('button', { name: 'Parte al prossimo giro' }).click();
assert.equal(await row('R2').locator('input[name^="pq-"]').inputValue(), '0');
assert.equal(await row('R2').locator('select[name^="pr-"]').inputValue(), 'mezzo');
await row('R1').getByLabel('Cartoni presi del lotto 261204').fill('29');
await row('R1').locator('select[name^="pr-"]').selectOption('altro');
await row('R1').getByLabel('Scrivi il motivo').fill('Cartone rotto in cella (prova)');
assert.equal(await row('R1').getByLabel(/È un cartone rotto/).isChecked(), true, 'la nota «rotto» spunta il cartone rotto');
await row('R1').getByText('Il cliente lo vuole dopo?').waitFor();
await dialog().getByLabel('Fatto: sulla pedana c’è solo il pronto').check();
posts.length = 0;
await dialog().getByRole('button', { name: 'Salva la conferma' }).click();
await row('R1').getByText('R1: cartone rotto, il cliente lo vuole dopo? Scegli Sì o No.').waitFor();
assert.deepEqual(posts, [], 'senza la risposta niente invio');
await row('R1').getByText('Sì, parte dopo').click();
await dialog().locator('.confirm-summary', { hasText: '00123 lotto 261204 × 29' }).waitFor();
// F5: la proposta segue le righe (29 cartoni); pedane scritte a mano con un cartone in meno = pulsante spento e messaggio.
assert.deepEqual(await load().locator('.lcp-list li').allInnerTexts(), ['P1\nresto · 00123 lotto 261204 × 29']);
await load().getByRole('button', { name: 'Pedane diverse dal foglio' }).click();
await load().getByLabel('Cartoni').fill('28');
const sumsText = 'Le pedane non tornano con il carico confermato: 261204 28 invece di 29.';
await load().getByText(sumsText, { exact: true }).waitFor();
await load().getByText('00123 lotto 261204: 28 su 29 CRT, mancano 1').waitFor();
assert.equal(await dialog().getByRole('button', { name: 'Salva la conferma' }).isDisabled(), true, 'somme sbagliate: pulsante spento');
await look('pedane sbagliate 1440');
await page.locator('.modal').last().screenshot({ path: `${out}/pedane-sbagliate-1440.png`, fullPage: true });
await load().getByRole('button', { name: 'Aggiungi una pedana' }).click();
await load().locator('fieldset.lcp-pallet').nth(1).getByLabel('Lotto').selectOption({ label: '00123 lotto 261204' });
await load().locator('fieldset.lcp-pallet').nth(1).getByLabel('Cartoni').fill('1');
await load().locator('fieldset.lcp-pallet').nth(1).getByText('resto').click();
await load().getByText('2 pedane · scritte dal foglio').waitFor();
assert.equal(await load().getByText(sumsText).count(), 0);
assert.equal(await dialog().getByRole('button', { name: 'Salva la conferma' }).isDisabled(), false, 'somme giuste: pulsante acceso');
await look('differenze 1440');
await page.locator('.modal').last().screenshot({ path: `${out}/differenze-cartone-rotto-1440.png`, fullPage: true });
await dialog().getByRole('button', { name: 'Salva la conferma' }).click();
await dialog().getByRole('heading', { name: 'Scarto del cartone rotto' }).waitFor();
assert.equal(await dialog().locator('textarea[name=reason]').inputValue(), 'Cartone rotto al carico: ordine Market PROVA Bianchi, uscita 1');
await dialog().getByLabel('Responsabile').fill('Ufficio PROVA');
await page.locator('.modal').last().screenshot({ path: `${out}/scarto-compilato-1440.png` });
await dialog().getByRole('button', { name: 'Registra lo scarto' }).click(); await page.locator('.modal').waitFor({ state: 'detached' });
assert.deepEqual(posts, ['order.prepare', 'lot.scrap'], 'due salvataggi');
s = await stateOf();
const a = s.orders.find(o => o.id === A);
assert.deepEqual(a.prepared.lines.map(l => [s.lots.find(x => x.id === l.lotId).code, l.quantity, l.open, l.reason ?? '']), [['261204', 29, 29, ''], ['261205', 0, 20, 'mezzo']]);
assert.deepEqual(a.prepared.broken.map(b => [b.quantity, b.later, b.scrapped]), [[1, true, true]]);
assert.equal(s.lots.find(l => l.code === '261204').quantity, 199, 'scarto di 1 cartone');
assert.deepEqual(a.prepared.loads[0].pallets, [{ k: 'strati', r: [[lot('261204'), 28]] }, { k: 'strati', r: [[lot('261204'), 1]] }], 'pedane come scritte dal foglio');
log('R1/R2 come il foglio; «Parte al prossimo giro» = 0 con «mezzo»; cartone rotto con la domanda, poi lo scarto compilato: 2 salvataggi');
log('F5: pedane scritte dal foglio, somme sbagliate = «Salva la conferma» spento e la frase del dominio; giuste = salvate così');

// 3. R4: lotto ancora in produzione → «Falli partire dopo».
await openConfirm(C);
await dialog().getByRole('button', { name: /Ci sono differenze/ }).click();
const rC = (await dialog().locator('fieldset.confirm-row legend').allTextContents()).findIndex(x => x.includes('00124')) + 1;
await row('R' + rC).getByRole('button', { name: 'Lotto diverso' }).click();
await row('R' + rC).getByLabel('Lotto preso davvero').selectOption({ label: '261206 · 06/12/2027 · in produzione' });
const prodText = 'Il lotto 261206 è ancora in produzione: si carica solo merce di lavorazioni chiuse. Chiudi la lavorazione, falli partire dopo oppure segna da chiarire.';
await row('R' + rC).getByText(prodText, { exact: true }).waitFor();
await row('R' + rC).getByRole('button', { name: 'Segna da chiarire' }).waitFor();
await page.locator('.modal').last().screenshot({ path: `${out}/lotto-in-produzione-1440.png`, fullPage: true });
await row('R' + rC).getByRole('button', { name: 'Falli partire dopo' }).click();
await load().getByText('Ritira il cliente: nessun nostro mezzo.').waitFor();
assert.equal(await load().getByLabel('Mezzo').count(), 0, 'ritira: nessun campo del mezzo');
assert.equal(await row('R' + rC).locator('select[name^="pr-"]').inputValue(), 'mancano');
posts.length = 0;
await dialog().getByRole('button', { name: 'Salva la conferma' }).click(); await page.locator('.modal').waitFor({ state: 'detached' });
assert.deepEqual(posts, ['order.prepare']);
s = await stateOf();
assert.deepEqual(s.orders.find(o => o.id === C).prepared.lines.map(l => [s.lots.find(x => x.id === l.lotId).code, l.quantity, l.reason ?? '']), [['261201', 0, 'mancano'], ['261204', 5, '']]);
assert.equal(s.orders.find(o => o.id === C).prepared.loads[0].vehicleId, undefined, 'ritira: nessun mezzo salvato');
log('R4 lotto in produzione: frase esatta, «Falli partire dopo» = riga ridotta con «Mancano in cella»');

// 4. R4: cartoni in più che sono di altri ordini → «Tolti dal camion»; poi «Non si legge» = da chiarire con la riga.
await openConfirm(B);
await dialog().getByRole('button', { name: /Ci sono differenze/ }).click();
await row('R1').getByLabel('Cartoni presi del lotto 261205').fill('85');
await row('R1').getByText('Sono cartoni di altri ordini: toglili dal camion oppure segna da chiarire.', { exact: true }).waitFor();
await row('R1').getByRole('button', { name: 'Tolti dal camion' }).click();
assert.equal(await row('R1').locator('input[name^="pq-"]').inputValue(), '70');
await row('R1').getByRole('button', { name: 'Non si legge' }).click();
assert.equal(await row('R1').getByLabel('Che cosa non è chiaro su R1?').inputValue(), 'R1: non si legge');
posts.length = 0;
await row('R1').getByRole('button', { name: 'Segna da chiarire' }).click(); await page.locator('.modal').waitFor({ state: 'detached' });
assert.deepEqual(posts, ['order.unclear']);
assert.deepEqual((await order(B)).unclear.row, 1);
log('R4 cartoni in più di altri ordini: frase esatta e «Tolti dal camion»; «Non si legge» = da chiarire su R1');

// 5. R6: foglio vecchio → salvataggio spento e «Ristampa».
await openConfirm(E);
await dialog().getByLabel(/Codice del foglio/).fill(sheetE);
await dialog().getByText('Il foglio è vecchio: l’ordine è cambiato dopo la stampa. Ristampa il foglio e fallo ricontrollare.').waitFor();
assert.equal(await dialog().getByRole('button', { name: /Tutto come da foglio/ }).isDisabled(), true);
assert.equal(await dialog().getByRole('button', { name: /Ci sono differenze/ }).isDisabled(), true);
await dialog().getByRole('button', { name: 'Ristampa' }).click();
await page.waitForFunction(() => window.__printed === 1);
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await page.locator('.modal').last().screenshot({ path: `${out}/foglio-vecchio-1440.png` });
await dialog().getByRole('button', { name: 'Indietro' }).click();
log('R6: codice vecchio, salvataggio spento e «Ristampa» manda il foglio in stampa');

// 6. Conflitto di salvataggio (409): la bozza resta e si salva al secondo tentativo.
await openConfirm(F);
await dialog().getByRole('button', { name: /Ci sono differenze/ }).click();
await row('R1').getByLabel('Cartoni presi del lotto 261204').fill('4');
await row('R1').locator('select[name^="pr-"]').selectOption('cliente');
await post({ type: 'lot.receive', lot: { productId: pid('00123'), code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 5 } });
await dialog().getByLabel('Fatto: sulla pedana c’è solo il pronto').check();
posts.length = 0;
await dialog().getByRole('button', { name: 'Salva la conferma' }).click();
await page.getByText(/aggiornato i dati|Dati aggiornati/).first().waitFor();
assert.equal(await row('R1').locator('input[name^="pq-"]').inputValue(), '4', 'la bozza resta dopo il 409');
assert.equal(await row('R1').locator('select[name^="pr-"]').inputValue(), 'cliente');
await dialog().getByRole('button', { name: 'Salva la conferma' }).click(); await page.locator('.modal').waitFor({ state: 'detached' });
assert.deepEqual(posts, ['order.prepare', 'order.prepare']);
assert.equal((await order(F)).prepared.lines[0].quantity, 4);
log('409: la bozza resta, si ricontrolla e si salva al secondo tentativo');

// 7. «Correggi la conferma»: annulla il pronto e riapre la conferma con le righe di prima.
await page.goto(base + '/#orders');
await card(F).locator('summary', { hasText: 'Altro' }).click(); await card(F).getByRole('button', { name: 'Correggi la conferma', exact: true }).click();
await dialog().getByRole('heading', { name: 'Correggi la conferma – Uscita 1' }).waitFor();
assert.equal(await dialog().getByLabel('Motivo').inputValue(), 'Correzione della conferma del carico');
await dialog().getByRole('button', { name: 'Annulla il pronto e correggi' }).click();
await dialog().getByRole('heading', { name: 'Conferma del carico – Uscita 1' }).waitFor();
assert.equal(await row('R1').locator('input[name^="pq-"]').inputValue(), '4', 'riga di prima');
assert.equal(await row('R1').locator('select[name^="pr-"]').inputValue(), 'cliente');
log('«Correggi la conferma»: la conferma riparte dalle righe di quella annullata');

// 8. 390×844: niente scorrimento orizzontale, pulsanti di almeno 44 px.
await page.setViewportSize({ width: 390, height: 844 });
await row('R1').getByRole('button', { name: 'Lotto diverso' }).click();
await row('R1').getByLabel('Lotto preso davvero').selectOption({ index: 1 });
await look('differenze 390', true);
await page.locator('.modal').last().screenshot({ path: `${out}/differenze-390.png`, fullPage: true });
await dialog().getByRole('button', { name: 'Indietro' }).click();
await openConfirm(E);
await look('scelta 390', true);
await page.locator('.modal').last().screenshot({ path: `${out}/scelta-390.png`, fullPage: true });
await dialog().getByRole('button', { name: 'Indietro' }).click();
log('390×844: niente scorrimento orizzontale, pulsanti e campi di almeno 44 px, testo nero peso 400');

// 9. F5: due mezzi attivi e nessun piano = nessuna proposta, «Scegli il mezzo»; il pulsante resta acceso (il mezzo si
// chiede alla partenza, revisione del reparto 17/12, PR #77 punto 4).
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 2', plate: 'EF789GH', slots: 6, atpClass: 'FRC', atpExpiry: '2027-06' } });
s = await stateOf();
const G = await newOrder('8101', [['261204', 3]]);
await openConfirm(G);
assert.equal(await load().getByLabel('Mezzo').inputValue(), '', 'due mezzi: nessuno scelto');
assert.equal(await load().getByText('Scegli il mezzo che parte.', { exact: true }).count(), 0, 'nessun messaggio sul mezzo');
assert.equal(await dialog().getByRole('button', { name: /Tutto come da foglio/ }).isDisabled(), false, 'senza mezzo: pulsante acceso');
await look('mezzo da scegliere 390', true);
await page.locator('.modal').last().screenshot({ path: `${out}/mezzo-da-scegliere-390.png`, fullPage: true });
await load().getByLabel('Mezzo').selectOption(vehicle1);
await load().getByLabel('Autista (facoltativo)').fill('Autista PROVA');
posts.length = 0;
await dialog().getByRole('button', { name: /Tutto come da foglio/ }).click(); await page.locator('.modal').waitFor({ state: 'detached' });
assert.deepEqual(posts, ['order.prepare']);
assert.deepEqual((await order(G)).prepared.loads.map(l => [l.vehicleId, l.driver, l.epalOut]), [[vehicle1, 'Autista PROVA', 1]]);
log('F5: due mezzi attivi = «Scegli il mezzo», pulsante acceso; scelto il mezzo, un clic e un salvataggio con mezzo e autista');

assert.deepEqual(errors, [], 'nessun errore nella pagina');
await browser.close();
console.log('CONFERMA DEL CARICO: TUTTO VERDE');
