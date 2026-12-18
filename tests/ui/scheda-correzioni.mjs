/**
 * Correzioni dopo simulazioni e osservatore (14/12/2026), in MODALITÀ PROVA: solo dati «PROVA» costruiti nel browser,
 * nessuna scrittura sul server. Controlla a video quello che le prove del dominio non vedono:
 * - «Conferma il carico»: non offre più «ha preso un altro lotto» (correzione giro 1); un pronto «di prima» così segnato apre subito
 *   «Lotto preso diverso»; chiuso con «Indietro», la riga resta «Manca il lotto preso davvero»; i messaggi dei moduli
 *   sono in italiano (più righe spuntate: tests/ui/scheda-altro-lotto.mjs);
 * - scheda: «Copia» della quantità = solo il numero; niente «Copia» su anagrafica e Sez./Num./Dep./C.t.; piede con le
 *   parole della guida; titolo del blocco con «Vs. ordine»;
 * - «Salva il numero»: avviso se il numero è lontano dall'ultimo dello stesso tipo e anno;
 * - partenza: avviso se la data del documento non è oggi;
 * - con un solo mezzo attivo nessuna scheda dice «Manca il mezzo»;
 * - Configurazione: l'interruttore dei codici clienti dice di premere «Salva le impostazioni».
 * Usage: dev server, then: node tests/ui/scheda-correzioni.mjs http://127.0.0.1:5193 [outDir] (outDir fuori dal repository).
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
import { injectOldAltLot, trialManualUnload, typeTrialSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const romeToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dayBefore = (d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); })(romeToday);
const dmy = d => d.split('-').reverse().join('/');
const RITIRA = 'Ditta individuale PROVA Mario Esempio';
const RIF = '4500099077';

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'it-IT' });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const writes = []; page.on('request', r => { if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
const nav = name => page.getByRole('navigation').getByRole('button', { name }).click();
const tsDialog = () => page.getByRole('dialog', { name: 'TeamSystem' });
const missingText = () => page.locator('article.oc').evaluateAll(xs => xs.map(x => x.querySelector('.oc-missing')?.textContent ?? '').join('\n'));

try {
  // 0. Modalità prova.
  await page.goto(base + '/#orders');
  await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' });
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Modalità prova' }).click(); await page.getByText('Prova della linea').first().waitFor();
  await trialManualUnload(page); // regole del numero prima della partenza: scarico automatico spento
  await page.waitForTimeout(500);

  // 1. Mezzo: con due mezzi attivi una consegna nostra senza piano dice «Manca il mezzo»; con uno solo no.
  await nav('Ordini');
  const before = await missingText();
  await page.evaluate(() => {
    const key = 'prima-colazione-prova-v1'; const s = JSON.parse(localStorage.getItem(key));
    for (const v of s.vehicles) v.active = v.name === 'Furgone PROVA 1';
    localStorage.setItem(key, JSON.stringify(s));
  });
  await page.reload();
  await page.getByRole('button', { name: 'Esci dalla prova' }).first().waitFor();
  await nav('Ordini');
  await page.locator('article.oc').first().waitFor();
  const after = await missingText();
  assert.ok(!after.includes('Manca il mezzo'), 'un solo mezzo attivo: il mezzo si propone da solo');
  assert.ok(!after.includes('Manca la conferma che i codici dei clienti'), 'la conferma delle impostazioni non è sulle schede');
  log(`mezzo proposto da solo (prima «Manca il mezzo» ${before.includes('Manca il mezzo') ? 'c’era' : 'non c’era'}, ora no); niente conferma delle impostazioni sulle schede`);

  // 2. Ordine nuovo per chi ritira, poi «Conferma il carico» con «un altro lotto».
  await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
  const form = page.getByRole('dialog').last();
  await page.getByRole('combobox', { name: 'Cliente' }).fill('9003'); await page.getByRole('option', { name: new RegExp(RITIRA) }).click();
  await page.locator('.order-customer .segmented label', { hasText: 'Ritira il cliente' }).click();
  await form.getByLabel('Rif. ordine del cliente (facoltativo)').fill(RIF);
  const product = await form.locator('.order-row select option').evaluateAll(o => o.find(x => x.textContent.startsWith('00131')).value);
  await form.locator('.order-row select').first().selectOption(product);
  await form.getByLabel('Quantità da prenotare').fill('6');
  await form.getByRole('button', { name: 'Conferma e prenota' }).click();
  await page.getByRole('combobox', { name: 'Cliente' }).waitFor({ state: 'detached' });
  const card = page.locator('article.oc').filter({ hasText: `Rif. vs. ordine ${RIF}` });
  await card.waitFor();
  const shortId = (await card.locator('.oc-id').innerText()).replace(/^Ordine\s+/, '');
  await card.getByRole('button', { name: 'Conferma il carico' }).click();
  const prep = page.getByRole('dialog').last();
  await prep.getByRole('button', { name: /Tutto come da foglio/ }).waitFor();
  // Correzione giro 1: la conferma del carico non offre più «ha preso un altro lotto» (il carico si conferma dal foglio).
  assert.equal(await prep.getByRole('button', { name: /altro lotto/ }).count(), 0, 'niente pulsante «un altro lotto»');
  await prep.screenshot({ path: `${out}/c1-pronto-altro-lotto.png` });
  await typeTrialSheet(page, st => st.orders.find(o => o.customerRef?.number === RIF));
  await prep.getByRole('button', { name: /Ci sono differenze/ }).click();
  assert.equal(await prep.getByLabel(/Il magazziniere ha preso un altro lotto/).count(), 0, 'nelle differenze niente casella per riga');
  await prep.getByRole('button', { name: 'Indietro' }).click(); await prep.waitFor({ state: 'detached' });
  // I pronti «di prima» con la riga spuntata restano e si chiudono con «Lotto preso diverso».
  await injectOldAltLot(page, st => st.orders.find(o => o.customerRef?.number === RIF));
  await page.getByRole('navigation').waitFor(); await nav('Ordini');
  await card.locator('.oc-missing summary').click();
  await card.locator('.oc-missing-fix', { hasText: 'Manca il lotto preso davvero' }).first().click();
  const swap = page.getByRole('dialog', { name: /^Lotto preso diverso – Uscita 1/ });
  await swap.waitFor();
  await card.locator('.oc-flow-now', { hasText: 'Passo 4 di 6 · TeamSystem' }).waitFor({ state: 'attached' });
  // Messaggi del modulo in italiano: «Registra il lotto preso» con la quantità vuota.
  await swap.getByRole('button', { name: 'Registra il lotto preso' }).click();
  const msg = await swap.locator('input[name="quantity"], textarea[name="reason"]').evaluateAll(xs => xs.map(x => x.validationMessage).filter(Boolean));
  assert.ok(msg.length >= 1, 'il modulo si ferma');
  assert.ok(msg.every(m => /^(Compila questo campo\.|Scegli|Il valore)/.test(m)), `messaggi in italiano: ${msg.join(' | ')}`);
  await swap.screenshot({ path: `${out}/c2-lotto-preso-diverso.png` });
  await swap.getByRole('button', { name: 'Indietro' }).click(); await swap.waitFor({ state: 'detached' });
  // Chiuso senza registrare: il lotto preso davvero manca (collaudo finale, 14/12).
  assert.match(await card.locator('.oc-missing').textContent(), /Manca il lotto preso davvero al posto del lotto \d{6} \(00131\)/);
  log(`conferma senza «un altro lotto»; pronto di prima: ordine ${shortId} e «Lotto preso diverso» dalla mancanza; chiuso con «Indietro» resta «Manca il lotto preso davvero»; messaggi in italiano (${msg[0]})`);

  // 3. Scheda: copie, piede, titolo.
  await card.getByRole('button', { name: 'Apri la scheda TeamSystem' }).click();
  await tsDialog().waitFor();
  const draft = tsDialog().locator('.ts-draft').filter({ hasText: `Ordine ${shortId}` });
  await draft.waitFor();
  assert.equal(await draft.locator('.ts-draft-title').innerText(), `${RITIRA} · Vs. ordine ${RIF}`);
  for (const campo of ['Sez.', 'Num.', 'Dep.', 'C.t.', 'Ragione sociale', 'Procedura']) assert.equal(await draft.getByRole('button', { name: `Copia ${campo}`, exact: true }).count(), 0, `niente Copia su ${campo}`);
  await draft.getByRole('button', { name: 'Copia quantità, riga 1' }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '6', 'la quantità si copia solo come numero');
  await draft.getByRole('button', { name: 'Copia riga 1' }).click();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^00131\t[^\t]+\t6\t\d{6}\t\d{2}\/\d{2}\/\d{4}$/, 'la riga: colonne con Tab, quantità senza unità');
  // Il cambio non è registrato: niente «confermati dal magazzino», l'avviso al suo posto; l'aiuto della quantità resta.
  assert.match(await draft.locator('.ts-rows-dacambiare').innerText(), /^Manca il lotto preso davvero/);
  assert.doesNotMatch(await draft.locator('.ts-rows-help').innerText(), /confermati dal magazzino/);
  assert.match(await draft.locator('.ts-rows-help').innerText(), /solo il numero, nell’unità dell’articolo/);
  const piede = await draft.locator('[data-sezione="piede"] .ts-row-campo').allInnerTexts();
  assert.deepEqual(piede.slice(0, 3), ['Spedizione', 'Aspetto beni', '1^ Vettore']);
  assert.match(await draft.locator('[data-sezione="piede"] .ts-row', { hasText: 'Spedizione' }).innerText(), /Mezzo destinatario/);
  assert.match(await draft.locator('[data-sezione="piede"] .ts-lascia').innerText(), /Imballo · 2\^ Vettore/);
  await draft.locator('[data-sezione="righe"]').screenshot({ path: `${out}/c3-righe.png` });
  await draft.locator('[data-sezione="piede"]').screenshot({ path: `${out}/c3-piede.png` });
  log('scheda: titolo con «Vs. ordine», quantità copiata come numero, niente Copia sui campi fissi, piede con le parole della guida');

  // 4a. Revisione del reparto (S2): con la riga ancora «ha preso un altro lotto» il numero è rifiutato con il messaggio che
  // porta a «Lotto preso diverso»; registrato il lotto preso davvero, il numero si salva.
  {
    const box = draft.locator('.ts-save');
    await box.getByLabel('Numero di TeamSystem').fill('8999');
    await box.getByRole('button', { name: 'Salva il numero' }).click();
    await box.getByRole('button', { name: 'Sì, salva il numero' }).click();
    await box.locator('.ts-save-error').filter({ hasText: /è segnata «Il magazziniere ha preso un altro lotto»: prima registra il lotto preso davvero con «Lotto preso diverso»/ }).waitFor();
    await tsDialog().getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click(); await tsDialog().waitFor({ state: 'detached' });
    if (!(await card.getByText(/Manca il lotto preso davvero/).first().isVisible())) await card.getByText(/Manca qualcosa/).first().click();
    await card.getByText(/Manca il lotto preso davvero/).first().click(); await swap.waitFor();
    await swap.locator('input[name="quantity"]').fill(await swap.locator('input[name="quantity"]').getAttribute('max'));
    await swap.locator('textarea[name="reason"]').fill('Preso il lotto davanti (prova)');
    await swap.getByRole('button', { name: 'Registra il lotto preso' }).click(); await swap.waitFor({ state: 'detached' });
    await card.getByRole('button', { name: 'Apri la scheda TeamSystem' }).click(); await tsDialog().waitFor(); await draft.waitFor();
    log('S2: con la riga «ha preso un altro lotto» «Salva il numero» è rifiutato e porta a «Lotto preso diverso»; registrato il lotto, si va avanti');
  }

  // 4. «Salva il numero» con un numero lontano e la data di ieri: avviso nel riepilogo, poi salvataggio.
  const save = draft.locator('.ts-save');
  await save.getByLabel('Numero di TeamSystem').fill('9000');
  await save.getByLabel('Data del documento').fill(dayBefore);
  await save.getByRole('button', { name: 'Salva il numero' }).click();
  await save.getByText(`«Fattura accompagnatoria n. 9000 del ${dmy(dayBefore)} · ${RITIRA} · Vs. ordine ${RIF} · ordine ${shortId}» Confermi?`).waitFor();
  const far = await save.locator('.ts-save-far').count();
  if (far) assert.match(await save.locator('.ts-save-far').innerText(), /^Attenzione: l’ultimo numero di fattura salvato del \d{4} è il \d+\. Controlla che 9000 sia giusto\.$/);
  await save.screenshot({ path: `${out}/c4-numero-lontano.png` });
  await save.getByRole('button', { name: 'Sì, salva il numero' }).click();
  await tsDialog().locator('.ts-saved').waitFor();
  await tsDialog().getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click(); await tsDialog().waitFor({ state: 'detached' });
  log(`numero salvato con la data di ieri${far ? '; avviso del numero lontano nel riepilogo' : ' (nessun numero di fattura di prima in prova: avviso non atteso)'}`);

  // 5. Partenza: la data del documento non è oggi.
  await nav('Ordini');
  await card.getByRole('button', { name: 'Registra la partenza' }).click();
  const disp = page.getByRole('dialog').last();
  const note = disp.locator('.dispatch-docdate');
  await note.waitFor();
  assert.equal(await note.innerText(), dmy(dayBefore).slice(6) !== dmy(romeToday).slice(6)
    ? `Attenzione, cambia l’anno: il documento è del ${dmy(dayBefore)} e la merce parte oggi, ${dmy(romeToday)}. Prima di partire chiedi all’amministrazione se il documento va rifatto con la data di oggi.`
    : `Il documento è del ${dmy(dayBefore)} e la merce parte oggi, ${dmy(romeToday)}: controlla con l’amministrazione che la data del documento vada bene.`);
  await disp.screenshot({ path: `${out}/c5-partenza-data.png` });
  await disp.getByRole('button', { name: 'Indietro' }).click(); await disp.waitFor({ state: 'detached' });
  log('partenza: avviso «il documento è di ieri»');

  // 6. Configurazione: l'interruttore dei codici clienti dice di salvare.
  await page.getByRole('button', { name: /^Configurazione/ }).first().click();
  await page.locator('#carichi-tscode-help').waitFor();
  assert.match(await page.locator('#carichi-tscode-help').innerText(), /poi premi «Salva le impostazioni»\.$/);
  log('Configurazione: testo dell’interruttore dei codici clienti con «Salva le impostazioni»');

  assert.deepEqual(errors, [], 'nessun errore in console');
  assert.deepEqual(writes, [], 'in prova nessuna scrittura sul server');
  console.log('CORREZIONI SCHEDA SUPERATO');
} finally {
  await browser.close();
}
