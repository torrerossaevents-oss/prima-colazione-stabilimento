/**
 * Collaudo 3 della scheda TeamSystem (14/12/2026), in MODALITÀ PROVA: solo dati «PROVA» costruiti nel browser, nessuna
 * scrittura sul server. Controlla a video:
 * - R3: «Lotto preso diverso» per 1 cartone su 3 di una riga spuntata: compare «Gli altri 2 … sono davvero del lotto …»;
 *   senza la casella la stessa riga si riapre per il resto, con la casella il segno sparisce;
 * - R5: fattura accompagnatoria 9101 corretta in DDT 9101 da «Altro › Documento emesso in TeamSystem»: compare «Il numero
 *   era sbagliato, in TeamSystem non esiste», dal 14/12 sera «Il numero di prima non è di questo ordine (era sbagliato o è di un’altra uscita)»; spuntata, la fattura 9101 torna libera e un altro ordine la registra;
 * - «Correggi documento» dopo la partenza: la stessa casella compare e libera il numero di prima solo se spuntata.
 * Usage: dev server, then: node tests/ui/scheda-collaudo3.mjs http://127.0.0.1:5193 [outDir] (outDir fuori dal repository).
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
const year = romeToday.slice(0, 4);
const KEY = 'prima-colazione-prova-v1';
const WRONG = 'Il numero di prima non è di questo ordine (era sbagliato o è di un’altra uscita)';
/** In «Correggi documento» la casella parla dell'uscita (collaudo 8). */
const WRONG_EXIT = 'Il numero di prima non è di questa uscita (era sbagliato o è di un’altra uscita)';

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'it-IT' });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const writes = []; page.on('request', r => { if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
const nav = name => page.getByRole('navigation').getByRole('button', { name }).click();
const swapDialog = () => page.getByRole('dialog', { name: /^Lotto preso diverso – Uscita 1/ });
const issueDialog = () => page.getByRole('dialog', { name: 'Documento emesso in TeamSystem' });
const trialState = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
const cardOf = rif => page.locator('article.oc').filter({ hasText: `Rif. vs. ordine ${rif}` });
const orderOf = async rif => (await trialState()).orders.find(o => o.customerRef?.number === rif);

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

async function openIssue(card) {
  await card.locator('summary', { hasText: 'Altro' }).click();
  await card.getByRole('button', { name: 'Documento emesso in TeamSystem', exact: true }).click();
  await issueDialog().waitFor();
  return issueDialog();
}

try {
  await page.goto(base + '/#orders');
  await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' });
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Modalità prova' }).click(); await page.getByText('Prova della linea').first().waitFor();
  await trialManualUnload(page); // regole del numero prima della partenza: scarico automatico spento
  await page.waitForTimeout(500);
  await nav('Ordini');

  // R3. Riga 00215 × 3 spuntata «ha preso un altro lotto»: cambio di 1 cartone.
  const c = await newOrder('7700003', [['00215', 3]]);
  // Pronto «di prima» con la riga spuntata «ha preso un altro lotto» (correzione giro 1: la conferma non lo offre più).
  await injectOldAltLot(page, st => st.orders.find(o => o.customerRef?.number === '7700003'));
  await page.getByRole('navigation').waitFor(); await nav('Ordini');
  await cardOf('7700003').locator('.oc-missing summary').click();
  await cardOf('7700003').locator('.oc-missing-fix', { hasText: 'Manca il lotto preso davvero' }).first().click();
  await swapDialog().waitFor();
  const from = await swapDialog().locator('select[name="fromLotId"]').inputValue();
  const fromCode = (await trialState()).lots.find(l => l.id === from).code;
  const rest = swapDialog().getByLabel(new RegExp(`^Gli altri 2 .* sono davvero del lotto ${fromCode}$`));
  await swapDialog().locator('input[name="quantity"]').fill('3');
  assert.equal(await rest.count(), 0, 'tutta la riga: nessuna domanda sul resto');
  await swapDialog().locator('input[name="quantity"]').fill('1');
  await rest.waitFor();
  await swapDialog().locator('textarea[name="reason"]').fill('Un cartone dal lotto davanti (prova)');
  await swapDialog().screenshot({ path: `${out}/r3-resto-domanda.png` });
  await swapDialog().getByRole('button', { name: 'Registra il lotto preso' }).click();
  // Senza la casella la stessa riga si riapre per il resto (2 cartoni).
  await page.waitForFunction(() => document.querySelector('input[name="quantity"]')?.getAttribute('max') === '2');
  assert.equal(await swapDialog().locator('select[name="fromLotId"]').inputValue(), from, 'si riapre la stessa riga');
  let o = await orderOf('7700003');
  assert.deepEqual(o.prepared.lines.map(l => [l.quantity, l.altLot === true]), [[2, true], [1, false]], 'il segno resta sui 2 cartoni');
  await swapDialog().locator('input[name="quantity"]').fill('1');
  await swapDialog().getByLabel(new RegExp(`^Gli altri 1 .* sono davvero del lotto ${fromCode}$`)).check();
  await swapDialog().locator('textarea[name="reason"]').fill('Un altro cartone dal lotto davanti (prova)');
  await swapDialog().getByRole('button', { name: 'Registra il lotto preso' }).click();
  await swapDialog().waitFor({ state: 'detached' });
  o = await orderOf('7700003');
  assert.deepEqual(o.prepared.lines.map(l => [l.quantity, l.altLot === true]), [[1, false], [2, false]], 'con la casella il segno sparisce');
  assert.equal(await cardOf('7700003').locator('.oc-missing', { hasText: 'Manca il lotto preso davvero' }).count(), 0);
  log('R3: cambio di 1 su 3 → domanda sul resto; senza casella la riga si riapre, con la casella il segno sparisce');

  // R5. Fattura 9101 corretta in DDT 9101 (solo il tipo).
  const a = await newOrder('7700005', [['00123', 1]]);
  await a.getByRole('button', { name: 'Conferma il carico' }).click();
  await typeTrialSheet(page, st => st.orders.find(o => o.customerRef?.number === '7700005'));
  await page.getByRole('dialog').last().getByRole('button', { name: /Tutto come da foglio/ }).click();
  const b = await newOrder('7700006', [['00210', 1]]);
  await b.getByRole('button', { name: 'Conferma il carico' }).click();
  await typeTrialSheet(page, st => st.orders.find(o => o.customerRef?.number === '7700006'));
  await page.getByRole('dialog').last().getByRole('button', { name: /Tutto come da foglio/ }).click();
  let d = await openIssue(a);
  await d.locator('label', { hasText: /^Fattura/ }).first().click();
  await d.locator('input[name="number"]').fill('9101');
  await d.getByRole('button', { name: 'Registra il documento' }).click(); await d.waitFor({ state: 'detached' });
  d = await openIssue(a);
  assert.equal(await d.getByLabel(WRONG).count(), 0, 'stesso documento: niente casella');
  await d.locator('label', { hasText: /^DDT/ }).first().click();
  await d.getByLabel(WRONG).waitFor();
  await d.screenshot({ path: `${out}/r5-tipo-cambiato.png` });
  await d.locator('label', { hasText: /^Fattura/ }).first().click();
  assert.equal(await d.getByLabel(WRONG).count(), 0, 'di nuovo fattura 9101: la casella sparisce');
  await d.locator('label', { hasText: /^DDT/ }).first().click();
  await d.getByLabel(WRONG).check();
  await d.getByRole('button', { name: 'Registra il documento' }).click(); await d.waitFor({ state: 'detached' });
  let s = await trialState();
  assert.equal((s.docIndex?.['F|' + year] ?? []).includes('9101'), false, 'la fattura 9101 torna libera');
  assert.equal((s.docIndex?.['D|' + year] ?? []).includes('9101'), true);
  d = await openIssue(b);
  await d.locator('label', { hasText: /^Fattura/ }).first().click();
  await d.locator('input[name="number"]').fill('9101');
  await d.getByRole('button', { name: 'Registra il documento' }).click(); await d.waitFor({ state: 'detached' });
  assert.equal((await orderOf('7700006')).ts.number, '9101', 'la vera fattura 9101 sull’altro ordine');
  log('R5: fattura 9101 → DDT 9101: la casella compare; spuntata, la fattura 9101 torna libera e l’altro ordine la registra');

  // Correggi documento dopo la partenza: ordine 7700006 parte con la fattura 9101, poi si corregge in 9102.
  await b.getByRole('button', { name: 'Registra la partenza' }).click();
  const dispatch = page.getByRole('dialog').last(); await dispatch.locator('.dispatch-doc').waitFor();
  const plate = dispatch.locator('input[name="plate"]');
  if (await plate.count()) await plate.fill('PR123VA');
  await dispatch.getByLabel('Confermo la partenza effettiva della merce indicata.').check();
  await dispatch.getByRole('button', { name: 'Registra la partenza' }).click(); await dispatch.waitFor({ state: 'detached' });
  await page.waitForFunction(k => JSON.parse(localStorage.getItem(k)).orders.some(o => o.customerRef?.number === '7700006' && o.documents.length), KEY);
  // Partito tutto: l'ordine è fra i «Completati».
  await page.getByRole('group', { name: 'Fasi degli ordini' }).getByRole('button', { name: /Completati/ }).click();
  await b.waitFor();
  await b.locator('summary', { hasText: 'Altro' }).click();
  await b.getByRole('button', { name: 'Correggi documento', exact: true }).click();
  const fix = page.getByRole('dialog').last(); await fix.locator('input[name="responsible"]').waitFor();
  await fix.locator('label', { hasText: /^Fattura/ }).first().click();
  await fix.locator('input[name="number"]').fill('9102');
  await fix.getByLabel(WRONG_EXIT).waitFor();
  await fix.screenshot({ path: `${out}/r6-correggi-documento.png` });
  await fix.locator('textarea[name="reason"]').fill('Numero battuto male (prova)');
  await fix.locator('input[name="responsible"]').fill('Ufficio PROVA');
  await fix.getByRole('button', { name: /^(Registra|Correggi|Salva)/ }).last().click(); await fix.waitFor({ state: 'detached' });
  s = await trialState();
  assert.deepEqual((s.docIndex?.['F|' + year] ?? []).filter(x => x.startsWith('910')).sort(), ['9101', '9102'], 'senza casella la fattura 9101 resta usata');
  log('Correggi documento: la casella compare; senza spunta il numero di prima resta fra i numeri usati');

  assert.deepEqual(errors, [], 'nessun errore in console');
  assert.deepEqual(writes, [], 'in prova nessuna scrittura sul server');
  console.log('COLLAUDO 3 SUPERATO');
} catch (e) {
  await page.screenshot({ path: `${out}/errore.png` }).catch(() => {});
  throw e;
} finally {
  await browser.close();
}
