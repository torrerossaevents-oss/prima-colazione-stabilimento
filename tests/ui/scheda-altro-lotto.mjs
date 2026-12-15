/**
 * Collaudo finale della scheda TeamSystem (14/12/2026), in MODALITÀ PROVA: solo dati «PROVA» costruiti nel browser,
 * nessuna scrittura sul server. Controlla a video:
 * - pronto con 2 e con 3 righe spuntate «Il magazziniere ha preso un altro lotto»: si apre «Lotto preso diverso» per
 *   ognuna, una dopo l'altra; chiudendo con «Indietro» a metà, scheda dell'ordine e scheda TeamSystem dicono «Manca il
 *   lotto preso davvero» (e non «confermati dal magazzino») finché il cambio non è registrato; la mancanza porta al cambio;
 * - «Salva il numero»: data futura e numero come «abc» fermati prima del riepilogo, con messaggi in italiano;
 * - numero sostituito: torna libero solo con «Il numero di prima non è di questo ordine (era sbagliato o è di un’altra uscita)» (revisione del reparto, S1);
 * - a 390 px le righe della scheda sono in verticale, senza scorrere di lato.
 * Usage: dev server, then: node tests/ui/scheda-altro-lotto.mjs http://127.0.0.1:5193 [outDir] (outDir fuori dal repository).
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
import { injectOldAltLot, typeTrialSheet, trialManualUnload } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const romeToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dayAfter = (d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); })(romeToday);
const dmy = d => d.split('-').reverse().join('/');
const KEY = 'prima-colazione-prova-v1';

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'it-IT' });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const writes = []; page.on('request', r => { if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
const nav = name => page.getByRole('navigation').getByRole('button', { name }).click();
const tsDialog = () => page.getByRole('dialog', { name: 'TeamSystem' });
const swapDialog = () => page.getByRole('dialog', { name: /^Lotto preso diverso – Uscita 1/ });
const trialState = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
const cardOf = rif => page.locator('article.oc').filter({ hasText: `Rif. vs. ordine ${rif}` });

/** Nuovo ordine per chi ritira (fattura accompagnatoria): righe [codice articolo, quantità]. */
async function newOrder(rif, rows) {
  await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
  const form = page.getByRole('dialog').last();
  await page.getByRole('combobox', { name: 'Cliente' }).fill('9003'); await page.getByRole('option').first().click();
  await page.locator('.order-customer .segmented label', { hasText: 'Ritira il cliente' }).click();
  await form.getByLabel('Rif. ordine del cliente (facoltativo)').fill(rif);
  for (let i = 0; i < rows.length; i++) {
    if (i > 0) await form.getByRole('button', { name: /Aggiungi/ }).first().click();
    const sel = form.locator('.order-row select').nth(i);
    await sel.selectOption(await sel.locator('option').evaluateAll((o, c) => o.find(x => x.textContent.startsWith(c)).value, rows[i][0]));
    await form.getByLabel('Quantità da prenotare').nth(i).fill(String(rows[i][1]));
  }
  await form.getByRole('button', { name: 'Conferma e prenota' }).click();
  await page.getByRole('combobox', { name: 'Cliente' }).waitFor({ state: 'detached' });
  await cardOf(rif).waitFor();
  return cardOf(rif);
}

/**
 * Pronto «di prima» con tutte le righe spuntate «ha preso un altro lotto» (correzione giro 1: la conferma del carico non
 * offre più quel pulsante; i pronti salvati dalla versione pubblicata restano e si chiudono con «Lotto preso diverso»).
 * Lo stato si scrive nel browser (foglio-codice.mjs, injectOldAltLot); il cambio si apre dalla mancanza dell'ordine.
 */
async function prepareAllOtherLot(rif, rows) {
  await injectOldAltLot(page, st => st.orders.find(o => o.customerRef?.number === rif));
  await page.getByRole('navigation').waitFor(); await nav('Ordini');
  const card = cardOf(rif); await card.waitFor();
  await card.locator('.oc-missing summary').click();
  const fixes = card.locator('.oc-missing-fix', { hasText: 'Manca il lotto preso davvero' });
  assert.equal(await fixes.count(), rows, `una mancanza per ognuna delle ${rows} righe`);
  await fixes.first().click();
  await swapDialog().waitFor();
}

/** Registra il cambio aperto (tutta la quantità della riga, primo lotto proposto). Restituisce il lotto scritto cambiato. */
async function registerSwap() {
  const d = swapDialog();
  const from = await d.locator('select[name="fromLotId"]').inputValue();
  const max = await d.locator('input[name="quantity"]').getAttribute('max');
  await d.locator('input[name="quantity"]').fill(max);
  await d.locator('textarea[name="reason"]').fill('Preso il lotto davanti (prova)');
  await d.getByRole('button', { name: 'Registra il lotto preso' }).click();
  // Il cambio dopo si apre da solo nella stessa finestra (altra riga), oppure la finestra si chiude.
  await page.waitForFunction(prev => { const s = document.querySelector('select[name="fromLotId"]'); return !s || s.value !== prev; }, from);
  return from;
}

const pendingOf = (s, rif) => { const o = s.orders.find(x => x.customerRef?.number === rif); return o.prepared.lines.filter(l => l.altLot === true).length; };

try {
  await page.goto(base + '/#orders');
  await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' });
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Modalità prova' }).click(); await page.getByText('Prova della linea').first().waitFor();
  await trialManualUnload(page); // regole del numero prima della partenza: scarico automatico spento
  await page.waitForTimeout(500);
  await nav('Ordini');

  // 1. Due righe spuntate: due cambi uno dopo l'altro, poi la scheda dice «confermati».
  const two = await newOrder('4500077002', [['00124', 3], ['00131', 3]]);
  await prepareAllOtherLot('4500077002', 2);
  assert.match(await swapDialog().locator('.swap-pending').innerText(), /^Dopo questa resta 1 riga spuntata «ha preso un altro lotto»/);
  await swapDialog().screenshot({ path: `${out}/a1-cambio-1-di-2.png` });
  await registerSwap();
  await swapDialog().waitFor();
  assert.match(await swapDialog().locator('.swap-pending').innerText(), /^Ultima riga spuntata/);
  await registerSwap();
  await swapDialog().waitFor({ state: 'detached' });
  assert.equal(pendingOf(await trialState(), '4500077002'), 0, 'due cambi registrati');
  log('2 righe spuntate: due «Lotto preso diverso» uno dopo l’altro, nessuna riga da cambiare');

  // 2. Tre righe spuntate, «Indietro» al secondo cambio.
  const three = await newOrder('4500077003', [['00124', 3], ['00131', 3], ['00215', 3]]);
  await prepareAllOtherLot('4500077003', 3);
  assert.match(await swapDialog().locator('.swap-pending').innerText(), /^Dopo questa restano 2 righe spuntate/);
  await registerSwap();
  await swapDialog().waitFor();
  await swapDialog().getByRole('button', { name: 'Indietro' }).click(); await swapDialog().waitFor({ state: 'detached' });
  assert.equal(pendingOf(await trialState(), '4500077003'), 2, 'due righe ancora da cambiare');
  const missing = await three.locator('.oc-missing').textContent();
  assert.equal((missing.match(/Manca il lotto preso davvero al posto del lotto \d{6} \(00(131|215)\)/g) ?? []).length, 2, `scheda dell'ordine: ${missing}`);
  await three.screenshot({ path: `${out}/a2-ordine-dopo-indietro.png` });
  // Scheda TeamSystem: niente «confermati dal magazzino», avviso e righe segnate.
  await three.getByRole('button', { name: 'Apri la scheda TeamSystem' }).click();
  await tsDialog().waitFor();
  let draft = tsDialog().locator('.ts-draft').filter({ hasText: 'Vs. ordine 4500077003' });
  await draft.waitFor();
  assert.equal(await draft.locator('.ts-manca-item', { hasText: 'Manca il lotto preso davvero' }).count(), 2);
  assert.match(await draft.locator('.ts-rows-dacambiare').innerText(), /^Manca il lotto preso davvero: nelle righe segnate c’è ancora il lotto proposto/);
  assert.doesNotMatch(await draft.locator('[data-sezione="righe"]').innerText(), /confermati dal magazzino/);
  assert.equal(await draft.locator('tr.ts-row-dacambiare').count(), 2, 'due righe segnate «da cambiare»');
  await draft.locator('[data-sezione="righe"]').screenshot({ path: `${out}/a3-righe-da-cambiare-1280.png` });
  // La mancanza porta al cambio di quella riga; poi si apre da solo l'ultimo.
  await draft.locator('.ts-manca-item', { hasText: 'Manca il lotto preso davvero' }).first().click();
  await tsDialog().waitFor({ state: 'detached' }); await swapDialog().waitFor();
  assert.match(await swapDialog().locator('.swap-pending').innerText(), /^Dopo questa resta 1 riga spuntata/);
  await registerSwap(); await swapDialog().waitFor();
  await registerSwap(); await swapDialog().waitFor({ state: 'detached' });
  assert.equal(pendingOf(await trialState(), '4500077003'), 0);
  await three.getByRole('button', { name: 'Apri la scheda TeamSystem' }).click();
  await tsDialog().waitFor();
  draft = tsDialog().locator('.ts-draft').filter({ hasText: 'Vs. ordine 4500077003' });
  assert.match(await draft.locator('.ts-rows-help').innerText(), /^Lotti e quantità sono quelli confermati dal magazzino con «Conferma il carico»\./);
  assert.equal(await draft.locator('.ts-rows-dacambiare').count(), 0);
  log('3 righe spuntate, «Indietro» a metà: «Manca il lotto preso davvero» sull’ordine e nella scheda, niente «confermati»; la mancanza porta al cambio; dopo i cambi «confermati»');

  // 3. «Salva il numero»: data futura e numero sbagliato fermati prima del riepilogo, in italiano.
  const save = draft.locator('.ts-save');
  const num = save.getByLabel('Numero di TeamSystem'); const day = save.getByLabel('Data del documento');
  await num.fill('8801'); await day.fill(dayAfter);
  await save.getByRole('button', { name: 'Salva il numero' }).click();
  assert.equal(await day.evaluate(x => x.validationMessage), `La data non può essere dopo il ${dmy(romeToday)}.`);
  await day.fill(romeToday);
  for (const bad of ['abc', '0', '-5', '12 a']) {
    await num.fill(bad);
    await save.getByRole('button', { name: 'Salva il numero' }).click();
    assert.equal(await num.evaluate(x => x.validationMessage), 'Scrivi il numero di TeamSystem, per esempio 128 oppure 128/A.', bad);
    assert.equal(await save.locator('.ts-save-confirm').count(), 0, `«${bad}»: nessun riepilogo`);
  }
  await num.fill('8801');
  await save.getByRole('button', { name: 'Salva il numero' }).click();
  await save.getByRole('button', { name: 'Sì, salva il numero' }).click();
  await tsDialog().locator('.ts-saved').waitFor();
  // Secondo ordine: 8802.
  const draft2 = tsDialog().locator('.ts-draft').filter({ hasText: 'Vs. ordine 4500077002' });
  // La scheda si ridisegna dopo il salvataggio dell'8801: si riscrive finché il numero resta nella casella.
  const num2 = draft2.locator('.ts-save').getByLabel('Numero di TeamSystem');
  for (let i = 0; i < 10 && (await num2.inputValue()) !== '8802'; i++) { await num2.fill('8802'); await page.waitForTimeout(200); }
  await draft2.locator('.ts-save').getByRole('button', { name: 'Salva il numero' }).click();
  await draft2.locator('.ts-save').getByRole('button', { name: 'Sì, salva il numero' }).click();
  await page.waitForFunction(k => JSON.parse(localStorage.getItem(k)).orders.some(o => o.ts?.number === '8802' || o.documents?.some(d => d.doc?.number === '8802')), KEY);
  await tsDialog().getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click(); await tsDialog().waitFor({ state: 'detached' });
  log('«Salva il numero»: data futura e «abc», «0», «-5», «12 a» fermati prima del riepilogo con messaggi in italiano');

  // 4. Numero sostituito: senza la casella il vecchio resta usato; con la casella torna libero.
  const issueFrom = async (card, number, wrong) => {
    await card.locator('summary', { hasText: 'Altro' }).click();
    await card.getByRole('button', { name: 'Documento emesso in TeamSystem', exact: true }).click();
    const d = page.getByRole('dialog', { name: 'Documento emesso in TeamSystem' }); await d.waitFor();
    await d.locator('input[name="number"]').fill(number);
    const box = d.getByLabel('Il numero di prima non è di questo ordine (era sbagliato o è di un’altra uscita)');
    await box.waitFor();
    if (wrong) await box.check();
    await d.getByRole('button', { name: 'Registra il documento' }).click();
    return d;
  };
  let d = await issueFrom(three, '8803', false); await d.waitFor({ state: 'detached' });
  assert.deepEqual([...(await trialState()).docIndex['F|' + romeToday.slice(0, 4)]].filter(x => x.startsWith('880')).sort(), ['8801', '8802', '8803'], 'senza la casella l’8801 resta usato');
  d = await issueFrom(two, '8801', false);
  // Revisione del reparto (S1): il rifiuto dice dov'era l'8801; la conferma «Sì, … usala qui» c'è ma non è spuntata.
  await d.getByRole('alert').filter({ hasText: /8801 del \d{4} è fra i numeri già usati: era di / }).waitFor();
  await d.getByLabel('Sì, la fattura accompagnatoria 8801 è di questo ordine: usala qui').waitFor();
  await d.screenshot({ path: `${out}/a4-doppione-rifiutato.png` });
  await d.getByRole('button', { name: 'Indietro' }).click(); await d.waitFor({ state: 'detached' });
  d = await issueFrom(three, '8804', true); await d.waitFor({ state: 'detached' });
  d = await issueFrom(two, '8803', false); await d.waitFor({ state: 'detached' });
  const s = await trialState();
  assert.equal(s.orders.find(o => o.customerRef?.number === '4500077002').ts.number, '8803', 'l’8803 sbagliato è tornato libero');
  log('numero sostituito: senza «non è di questo ordine» il vecchio resta usato (doppione rifiutato), con la casella torna libero');

  // 5. A 390 px le righe della scheda sono in verticale.
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
  const four = await newOrder('4500077004', [['00123', 2], ['00210', 2]]);
  await four.getByRole('button', { name: 'Conferma il carico' }).click();
  await typeTrialSheet(page, st => st.orders.find(o => o.customerRef?.number === '4500077004'));
  await page.getByRole('dialog').last().getByRole('button', { name: /Tutto come da foglio/ }).click();
  await four.getByRole('button', { name: 'Apri la scheda TeamSystem' }).click();
  await tsDialog().waitFor();
  const rows = tsDialog().locator('.ts-draft').filter({ hasText: 'Vs. ordine 4500077004' }).locator('[data-sezione="righe"]');
  await rows.scrollIntoViewIfNeeded();
  const box = await rows.evaluate(sec => { const scroll = sec.querySelector('.table-scroll'); const td = sec.querySelector('tbody td.ts-col-lotto'); return { over: scroll.scrollWidth - scroll.clientWidth, display: getComputedStyle(td).display, label: getComputedStyle(td, '::before').content, head: sec.querySelector('thead').getBoundingClientRect().width }; });
  assert.equal(box.over, 0, 'le righe non scorrono di lato');
  assert.equal(box.display, 'grid', 'ogni cella è una riga «nome: valore»');
  assert.equal(box.label, '"Lotto"');
  assert.ok(box.head <= 1, 'intestazione della tabella nascosta');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'la pagina non scorre di lato');
  await rows.screenshot({ path: `${out}/a5-righe-390.png` });
  log('390 px: righe della scheda in verticale, niente scorrimento di lato');

  assert.deepEqual(errors, [], 'nessun errore in console');
  assert.deepEqual(writes, [], 'in prova nessuna scrittura sul server');
  console.log('ALTRO LOTTO E NUMERO SUPERATO');
} finally {
  await browser.close();
}
