/**
 * Collaudo 4 della scheda TeamSystem (14/12/2026), in MODALITÀ PROVA: solo dati «PROVA» costruiti nel browser, nessuna
 * scrittura sul server. Controlla a video:
 * - vicolo cieco (rompi4, passo E): 00215 × 3 spuntata «ha preso un altro lotto», cambio di 1 senza «Gli altri 2 …»; la
 *   riga si riapre per il resto con «I rimanenti 2 CRT sono del lotto X: nessun cambio» (al primo cambio il pulsante non
 *   c'è); dopo Indietro e F5 lo si raggiunge da «Manca il lotto preso davvero»; premuto, il segno sparisce, pronto e
 *   prenotazioni restano uguali e lo storico scrive «nessun cambio»; 390 px senza scorrimento di lato;
 * - avviso al singolare quando resta una riga: «Finché non la registri»;
 * - finestra TeamSystem › In TeamSystem › «Conferma il numero»: «dopo l’emissione della fattura accompagnatoria …» e la
 *   casella «Il numero di prima non è di questo ordine…» torna vuota quando sparisce e ricompare.
 * Usage: dev server, then: node tests/ui/scheda-collaudo4.mjs http://127.0.0.1:5193 [outDir] (outDir fuori dal repository).
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
import { injectOldAltLot, injectOldPrepare, trialManualUnload } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const romeToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dmy = d => d.split('-').reverse().join('/');
const KEY = 'prima-colazione-prova-v1';
const WRONG = 'Il numero di prima non è di questo ordine (era sbagliato o è di un’altra uscita)';

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'it-IT' });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const writes = []; page.on('request', r => { if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
const nav = name => page.getByRole('navigation').getByRole('button', { name }).click();
const swapDialog = () => page.getByRole('dialog', { name: /^Lotto preso diverso – Uscita 1/ });
const tsDialog = () => page.getByRole('dialog', { name: 'TeamSystem' });
const trialState = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
const cardOf = rif => page.locator('article.oc').filter({ hasText: `Rif. vs. ordine ${rif}` });
const orderOf = async rif => (await trialState()).orders.find(o => o.customerRef?.number === rif);
const lines = o => o.prepared.lines.map(l => `${l.quantity}${l.altLot ? '*' : ''}`).join(',');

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
async function reload() {
  await page.reload();
  await page.locator('.site-status').first().waitFor({ state: 'attached' });
  await page.waitForTimeout(1500);
  if (await page.getByText('Prova della linea').count() === 0 && await page.getByRole('button', { name: 'Modalità prova' }).count()) {
    await page.getByRole('button', { name: 'Modalità prova' }).click(); await page.getByText('Prova della linea').first().waitFor();
  }
  await nav('Ordini'); await page.waitForTimeout(500);
}

try {
  await page.goto(base + '/#orders');
  await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' });
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Modalità prova' }).click(); await page.getByText('Prova della linea').first().waitFor();
  await page.waitForTimeout(500);
  await trialManualUnload(page); // regole del numero prima della partenza: scarico automatico spento
  await nav('Ordini');

  // 1. Vicolo cieco: 00215 × 3 spuntata, cambio di 1 senza la casella sul resto.
  const c = await newOrder('8800008', [['00215', 3]]);
  // Pronto «di prima» con la riga spuntata «ha preso un altro lotto» (correzione giro 1: la conferma non lo offre più).
  await injectOldAltLot(page, st => st.orders.find(o => o.customerRef?.number === '8800008'));
  await page.getByRole('navigation').waitFor(); await nav('Ordini');
  await cardOf('8800008').locator('.oc-missing summary').click();
  await cardOf('8800008').locator('.oc-missing-fix', { hasText: 'Manca il lotto preso davvero' }).first().click();
  await swapDialog().waitFor();
  const from = await swapDialog().locator('select[name="fromLotId"]').inputValue();
  const fromCode = (await trialState()).lots.find(l => l.id === from).code;
  const keep = swapDialog().getByRole('button', { name: `I rimanenti 2 CRT sono del lotto ${fromCode}: nessun cambio` });
  assert.equal(await swapDialog().getByRole('button', { name: /nessun cambio/ }).count(), 0, 'al primo cambio il pulsante non c’è');
  assert.match(await swapDialog().locator('.swap-pending').innerText(), /Finché non la registri, la scheda per TeamSystem dice «Manca il lotto preso davvero»\.$/, 'una riga sola: singolare');
  await swapDialog().locator('input[name="quantity"]').fill('1');
  await swapDialog().locator('textarea[name="reason"]').fill('Un cartone dal lotto davanti (prova)');
  await swapDialog().getByRole('button', { name: 'Registra il lotto preso' }).click();
  await page.waitForFunction(() => document.querySelector('input[name="quantity"]')?.getAttribute('max') === '2');
  await keep.waitFor();
  assert.equal(lines(await orderOf('8800008')), '2*,1');
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
  await swapDialog().screenshot({ path: `${out}/c4-nessun-cambio-390.png` });
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(over <= 0, `390 px: nessuno scorrimento di lato (${over})`);
  await page.setViewportSize({ width: 1280, height: 900 });
  log('Cambio parziale senza casella: la riga si riapre con «I rimanenti 2 CRT sono del lotto … : nessun cambio»; 390 px ok');

  // Indietro e F5: la mancanza porta alla stessa finestra, con il pulsante.
  await swapDialog().getByRole('button', { name: 'Indietro' }).click(); await swapDialog().waitFor({ state: 'detached' });
  await reload();
  const card = cardOf('8800008');
  await card.getByText(/Manca qualcosa/).first().click(); await page.waitForTimeout(300);
  await card.getByText(/Manca il lotto preso davvero/).first().click(); await swapDialog().waitFor();
  const before = await orderOf('8800008');
  await swapDialog().screenshot({ path: `${out}/c4-nessun-cambio.png` });
  await keep.click(); await swapDialog().waitFor({ state: 'detached' });
  const after = await orderOf('8800008');
  assert.equal(lines(after), '2,1', 'segno tolto, quantità uguali');
  assert.deepEqual(after.lines, before.lines, 'prenotazioni dell’ordine invariate');
  assert.deepEqual(after.prepared.lines.map(l => [l.lotId, l.quantity, l.open]), before.prepared.lines.map(l => [l.lotId, l.quantity, l.open]), 'pronto invariato');
  const ev = (await trialState()).audit.at(-1);
  assert.equal(ev.action, 'order.keepLot');
  assert.match(ev.detail, new RegExp(`i rimanenti 2 CRT sono davvero del lotto ${fromCode} \\(00215\\): nessun cambio\\.`));
  assert.ok(ev.actor && ev.at, 'autore e ora');
  assert.equal(await cardOf('8800008').getByText(/Manca il lotto preso davvero/).count(), 0, 'la mancanza sparisce');
  log('Dopo Indietro e F5: «nessun cambio» toglie «Manca il lotto preso davvero» senza registrare un lotto mai preso');

  // 2. Conferma il numero dopo un cambio del pronto: articolo giusto e casella che ricompare vuota.
  const a = await newOrder('8800005', [['00215', 3]]);
  // Pronto «di prima» (senza conferma del carico): solo lì si registra ancora «Lotto preso diverso» (F5b).
  await injectOldPrepare(page, st => st.orders.find(o => o.customerRef?.number === '8800005'));
  await nav('Ordini');
  await a.getByRole('button', { name: 'Apri la scheda TeamSystem' }).click(); await tsDialog().waitFor();
  const save = tsDialog().locator('.ts-draft').filter({ hasText: 'Vs. ordine 8800005' }).locator('.ts-save');
  await save.getByLabel('Numero di TeamSystem').fill('9403');
  await save.getByRole('button', { name: 'Salva il numero' }).click();
  await save.getByRole('button', { name: 'Sì, salva il numero' }).click();
  await page.waitForFunction(k => JSON.parse(localStorage.getItem(k)).orders.some(o => o.customerRef?.number === '8800005' && (o.ts?.number === '9403' || o.documents?.some(d => d.doc?.number === '9403'))), KEY);
  await tsDialog().getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click(); await tsDialog().waitFor({ state: 'detached' });
  await a.locator('summary', { hasText: 'Altro' }).click();
  await a.getByRole('button', { name: /^Lotto preso diverso/ }).first().click(); await swapDialog().waitFor();
  await swapDialog().locator('input[name="quantity"]').fill('3'); await swapDialog().locator('textarea[name="reason"]').fill('Preso il lotto davanti (prova)');
  await swapDialog().getByRole('button', { name: 'Registra il lotto preso' }).click(); await swapDialog().waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'TeamSystem', exact: true }).first().click(); await tsDialog().waitFor();
  await tsDialog().getByRole('tab', { name: /In TeamSystem/ }).click();
  const wait = tsDialog().locator('article.ts-wait').filter({ hasText: 'Vs. ordine 8800005' });
  await wait.getByText(`Il pronto è cambiato dopo l’emissione della fattura accompagnatoria 9403 del ${dmy(romeToday)}: correggi il documento in TeamSystem, poi conferma il numero.`).waitFor();
  await wait.getByRole('button', { name: 'Conferma il numero' }).click();
  const form = wait.locator('form.ts-number');
  await form.locator('label', { hasText: /^DDT/ }).click();
  await form.getByLabel(WRONG).check();
  await form.locator('label', { hasText: /^Fattura/ }).click();
  assert.equal(await form.getByLabel(WRONG).count(), 0, 'di nuovo fattura 9403: la casella sparisce');
  await form.locator('label', { hasText: /^DDT/ }).click();
  assert.equal(await form.getByLabel(WRONG).isChecked(), false, 'ricompare vuota');
  await wait.screenshot({ path: `${out}/c4-conferma-numero.png` });
  await tsDialog().getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click(); await tsDialog().waitFor({ state: 'detached' });
  log('Conferma il numero: «dopo l’emissione della fattura accompagnatoria …», la casella ricompare vuota');

  assert.deepEqual(errors, [], 'nessun errore in console');
  assert.deepEqual(writes, [], 'in prova nessuna scrittura sul server');
  console.log('COLLAUDO 4 SUPERATO');
} catch (e) {
  await page.screenshot({ path: `${out}/errore.png` }).catch(() => {});
  throw e;
} finally {
  await browser.close();
}
