/**
 * Configurazione › Carichi e documenti (carichi, pezzo 4, 11/12/2026) su un'anteprima LOCALE con l'archivio VUOTO:
 * due mezzi (uno con l'ATP che scade entro 30 giorni), voce in «Da fare adesso», targa doppia rifiutata con il messaggio
 * del dominio, un terzo mezzo con l'ATP scaduto (chip e voce rossa «niente surgelati»),
 * modifica e disattivazione, impostazioni salvate con una sola operazione carichi.update, i 2 interruttori
 * (nessun interruttore del freddo o del numero), giorni degli ordini chiusi, spazio dei dati; tipografia, 44 px al tocco,
 * telefono senza scorrimento orizzontale; modalità prova senza richieste /api/. Solo dati inventati («PROVA»).
 * Pedane spente (archivio vuoto): finestra del mezzo e mezzi salvati come f585c06 (ricontrollo 89b, s3).
 * Uso: npm run dev (altro terminale), poi: node tests/ui/carichi-mezzi.mjs http://localhost:5173 [cartella]
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
assert.equal((await api()).version, 0, 'test database must start empty');

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());
const month = today.slice(0, 7);
const [y, m] = month.split('-').map(Number);
const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10).split('-').reverse().join('/');
const later = `${y + 1}-${String(m).padStart(2, '0')}`;
const before = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
const beforeEnd = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10).split('-').reverse().join('/');

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const errors = [];
const watch = page => { page.on('pageerror', e => errors.push(e.message)); page.on('console', msg => { if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text()); }); };
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'it-IT', timezoneId: 'Europe/Rome' });
const page = await context.newPage(); watch(page);
const panel = () => page.locator('section.carichi-settings');
const dialog = () => page.getByRole('dialog');
// Tipografia: testo nero (bianco solo sui pulsanti pieni) e peso 400, dentro il pannello e la finestra.
const typography = async selector => page.evaluate(sel => [...document.querySelectorAll(sel)].flatMap(root => [...root.querySelectorAll('*')].flatMap(e => {
  if (e.closest('svg') || e.childElementCount !== 0 || !e.textContent.trim()) return [];
  const s = getComputedStyle(e);
  const filled = e.closest('.button.primary, .segmented label.active');
  const okColor = filled ? s.color === 'rgb(255, 255, 255)' : s.color === 'rgb(0, 0, 0)';
  return okColor && s.fontWeight === '400' ? [] : [`${e.textContent.trim().slice(0, 40)} ${s.color} ${s.fontWeight}`];
})), selector);

await page.goto(base + '/#settings');
await panel().getByRole('heading', { name: 'Carichi e documenti' }).waitFor();
await panel().getByText('Nessun mezzo salvato. Aggiungi targa, posti pedana e scadenza dell’ATP: servono per la schermata Carichi e per la partenza.').waitFor();
await panel().getByText(/MB su 2 MB/).waitFor();
log('Configurazione › Carichi e documenti: nessun mezzo, spazio dei dati misurato (' + await panel().locator('.carichi-settings-space').innerText() + ')');

// 1. Due mezzi: il primo con l'ATP lontano, il secondo che scade alla fine di questo mese (entro 30 giorni).
async function addVehicle(name, plate, slots, expiry) {
  await panel().getByRole('button', { name: 'Aggiungi un mezzo' }).click();
  await dialog().getByRole('heading', { name: 'Nuovo mezzo' }).waitFor();
  assert.equal(await dialog().getByLabel('Classe ATP').inputValue(), 'FRC', 'FRC già scritto');
  await dialog().getByLabel('Nome').fill(name);
  await dialog().getByLabel('Targa').fill(plate);
  await dialog().getByLabel('Posti pedana EPAL').fill(String(slots));
  await dialog().getByLabel('Scadenza ATP').fill(expiry);
}
await addVehicle('Furgone PROVA 1', 'pr 001 va', 6, later);
// Ricontrollo 89b, s3 (M8): pedane spente (archivio vuoto), la finestra è quella di f585c06: niente «Pedane affiancate» né «Sponda idraulica».
assert.equal(await dialog().getByText(/Pedane affiancate|Sponda idraulica/).count(), 0, 'a pedane spente la finestra del mezzo è come f585c06');
await dialog().getByLabel('Numero dell’attestato').fill('IT-PROVA-1');
await page.screenshot({ path: `${out}/mezzo-nuovo-desktop.png` });
await dialog().getByRole('button', { name: 'Salva il mezzo' }).click(); await dialog().waitFor({ state: 'detached' });
await addVehicle('Furgone PROVA 2', 'PROVA002', 4, month);
await dialog().getByRole('button', { name: 'Salva il mezzo' }).click(); await dialog().waitFor({ state: 'detached' });
let vehicles = (await api()).state.vehicles;
// Ricontrollo 89b, s3 (M8): a pedane spente il mezzo salvato ha gli stessi campi di f585c06 (niente across né lift).
assert.deepEqual(vehicles.flatMap(v => Object.keys(v).filter(k => k === 'across' || k === 'lift')), [], 'mezzi salvati come f585c06');
assert.deepEqual(vehicles.map(v => [v.name, v.plate, v.slots, v.atpClass, v.atpExpiry, v.active]), [['Furgone PROVA 1', 'PR001VA', 6, 'FRC', later, true], ['Furgone PROVA 2', 'PROVA002', 4, 'FRC', month, true]]);
await panel().getByText(`ATP FRC valido fino al ${later.split('-').reverse().join('/')}`).waitFor();
await panel().locator('.chip.amber', { hasText: `(${monthEnd})` }).waitFor();
log('due mezzi aggiunti: targa normalizzata (PR001VA), FRC di base, chip dell’ATP verde e ambra');

// 2. Targa doppia: rifiutata con il messaggio del dominio, nella finestra.
await addVehicle('Furgone PROVA 3', 'prova 002', 2, later);
await dialog().getByRole('button', { name: 'Salva il mezzo' }).click();
await dialog().getByRole('alert').filter({ hasText: 'La targa PROVA002 è già del mezzo «Furgone PROVA 2».' }).waitFor();
await page.screenshot({ path: `${out}/targa-doppia-desktop.png` });
page.once('dialog', d => void d.accept());
await dialog().getByRole('button', { name: 'Indietro' }).click(); await dialog().waitFor({ state: 'detached' });
assert.equal((await api()).state.vehicles.length, 2);
log('targa doppia rifiutata: «La targa PROVA002 è già del mezzo «Furgone PROVA 2».»');

// 3. Modifica e disattivazione (con conferma), poi riattivazione.
await panel().getByRole('button', { name: 'Modifica Furgone PROVA 1' }).click();
await dialog().getByRole('heading', { name: 'Modifica mezzo' }).waitFor();
await dialog().getByLabel('Posti pedana EPAL').fill('7');
await dialog().getByRole('button', { name: 'Salva il mezzo' }).click(); await dialog().waitFor({ state: 'detached' });
await panel().getByText('7 posti').waitFor();
const row = name => panel().locator('tbody tr', { hasText: name });
page.once('dialog', d => void d.accept());
await row('Furgone PROVA 1').getByRole('button', { name: 'Disattiva' }).click();
await row('Furgone PROVA 1').getByText('Disattivato').waitFor();
page.once('dialog', d => void d.accept());
await row('Furgone PROVA 1').getByRole('button', { name: 'Riattiva' }).click();
await row('Furgone PROVA 1').getByText('Attivo', { exact: true }).waitFor();
vehicles = (await api()).state.vehicles;
assert.equal(vehicles[0].slots, 7); assert.equal(vehicles[0].active, true);
log('mezzo modificato (7 posti), disattivato e riattivato');

// 4. Un mezzo con l'ATP scaduto (fine del mese scorso): chip rosso nella tabella.
await addVehicle('Furgone PROVA 4', 'PROVA004', 3, before);
await dialog().getByRole('button', { name: 'Salva il mezzo' }).click(); await dialog().waitFor({ state: 'detached' });
await row('Furgone PROVA 4').locator('.chip.red', { hasText: `ATP scaduto il ${beforeEnd}: niente surgelati` }).waitFor();
log(`mezzo con l’ATP scaduto: chip rosso «ATP scaduto il ${beforeEnd}: niente surgelati»`);

// 5. «Da fare adesso»: ATP scaduto (voce rossa, per prima) e ATP del Furgone PROVA 2 entro 30 giorni (ambra).
await page.goto(base + '/#overview');
const expired = page.locator('.queue-item', { hasText: `ATP del Furgone PROVA 4 scaduto il ${beforeEnd}: niente surgelati` });
await expired.waitFor();
assert.match(await expired.getAttribute('class'), /\bstop\b/, 'ATP scaduto: voce rossa');
assert.equal(await expired.getByRole('button', { name: 'Apri i mezzi' }).count(), 1);
const atpItems = await page.locator('.queue-item', { hasText: /^ATP del / }).allInnerTexts();
assert.ok(atpItems[0]?.includes('Furgone PROVA 4'), 'la voce dell’ATP scaduto viene prima');
const item = page.locator('.queue-item', { hasText: `ATP del Furgone PROVA 2: scade il ${monthEnd}` });
await item.waitFor();
assert.match(await item.getAttribute('class'), /warn/);
await page.screenshot({ path: `${out}/da-fare-adesso-desktop.png` });
await item.getByRole('button', { name: 'Apri i mezzi' }).click();
await panel().getByRole('heading', { name: 'Carichi e documenti' }).waitFor();
log(`«Da fare adesso»: voce rossa «ATP del Furgone PROVA 4 scaduto il ${beforeEnd}: niente surgelati» e ambra «ATP del Furgone PROVA 2: scade il ${monthEnd}», con «Apri i mezzi»`);

// 6. Impostazioni: i 6 interruttori soli, tutti spenti di base (unione dei pezzi, 15/12/2026, e scarico automatico spento di base, revisione del reparto #78 difetto 6): BOLSEQ, codici dei clienti, «Scarico automatico al numero del documento, in prova»,
// «Riporti al prossimo ordine» (F16, prova tests/ui/riporti.mjs), «Prezzo a TeamSystem» (G4, prova tests/ui/prezzo-ts.mjs) e
// ORDSEQ (F12, prova tests/ui/ordseq.mjs). Una sola POST carichi.update con le sole chiavi cambiate.
const switches = panel().getByRole('switch');
assert.equal(await switches.count(), 6);
assert.deepEqual(await switches.evaluateAll(els => els.map(e => e.checked)), [false, false, false, false, false, false], 'interruttori spenti di base');
for (const name of ['Scarico automatico al numero del documento, in prova', 'Riporti al prossimo ordine', 'Prezzo a TeamSystem', 'File degli ordini per TeamSystem (ORDSEQ), in prova'])
  assert.equal(await panel().getByRole('switch', { name }).count(), 1, `interruttore: ${name}`);
assert.equal(await panel().getByText(/freddo|numero (del documento )?obbligatorio/i).count(), 0, 'nessun interruttore del freddo o del numero');
assert.equal(await panel().getByRole('radio', { name: 'Fattura accompagnatoria' }).isChecked(), true, 'per chi ritira: fattura accompagnatoria di base');
const select = panel().getByLabel('Ordini chiusi tenuti a portata di mano');
assert.deepEqual(await select.locator('option').allInnerTexts(), ['30 giorni', '21 giorni', '14 giorni (base)', '10 giorni', '7 giorni'] /* base 14 dal collaudo giro 1 */);
const save = panel().getByRole('button', { name: 'Salva le impostazioni' });
assert.equal(await save.isDisabled(), true, 'senza modifiche non si salva');
await panel().getByText('DDT', { exact: true }).click();
await panel().getByLabel('Causale del trasporto').fill('Vendita PROVA');
await panel().getByLabel('Valore di un’EPAL (euro)').fill('10,975');
await panel().getByText('Valore di un’EPAL: scrivi un importo come 10,97.').waitFor();
assert.equal(await save.isDisabled(), true, 'importo non valido: non si salva');
await panel().getByLabel('Valore di un’EPAL (euro)').fill('10,97');
await switches.nth(0).check(); await switches.nth(1).check();
await select.selectOption('21');
await panel().getByText('Modifiche non salvate').waitFor();
await page.screenshot({ path: `${out}/impostazioni-desktop.png`, fullPage: true });
const posts = [];
const onPost = r => { if (r.method() === 'POST' && r.url().includes('/api/')) posts.push(JSON.parse(r.postData() ?? '{}').action); };
page.on('request', onPost);
await save.click();
await page.getByText('Impostazioni dei carichi salvate').first().waitFor();
await page.waitForTimeout(400);
page.off('request', onPost);
assert.equal(posts.length, 1, 'una sola operazione');
assert.equal(posts[0].type, 'carichi.update');
assert.deepEqual(posts[0].settings, { pickupKind: 'DDT', transportReason: 'Vendita PROVA', epalValueCents: 1097, bolseqEnabled: true, tsCustomerCode: true, hotOrderDays: 21 });
assert.deepEqual((await api()).state.carichi, { pickupKind: 'DDT', transportReason: 'Vendita PROVA', epalValueCents: 1097, bolseqEnabled: true, tsCustomerCode: true, hotOrderDays: 21 });
await panel().getByText('Modifiche non salvate').waitFor({ state: 'detached' });
assert.equal(await save.isDisabled(), true, 'dopo il salvataggio la bozza riparte dal salvato');
assert.equal(await panel().getByLabel('Valore di un’EPAL (euro)').inputValue(), '10,97');
log('impostazioni salvate con una sola carichi.update (6 chiavi, nessuna del freddo o del numero)');

// 7. Tipografia del pannello e della finestra.
assert.deepEqual(await typography('section.carichi-settings'), [], 'pannello: testo nero, peso 400');
await panel().getByRole('button', { name: 'Aggiungi un mezzo' }).click(); await dialog().waitFor();
assert.deepEqual(await typography('.veh-modal'), [], 'finestra: testo nero, peso 400');
await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'detached' });
await page.screenshot({ path: `${out}/carichi-desktop.png`, fullPage: true });
log('tipografia: tutto nero (bianco sui pulsanti pieni), peso 400');

// 8. Telefono 390 × 844 con il tocco: 44 px, niente scorrimento orizzontale.
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: 'it-IT', timezoneId: 'Europe/Rome' });
const mobile = await phone.newPage(); watch(mobile);
await mobile.goto(base + '/#settings'); await mobile.locator('section.carichi-settings').getByText('Furgone PROVA 2').waitFor();
await mobile.locator('section.carichi-settings').scrollIntoViewIfNeeded();
const small = await mobile.evaluate(() => [...document.querySelectorAll('section.carichi-settings :is(button, input:not([type=radio]):not([type=checkbox]), select, textarea, .check-label, .segmented label)')].flatMap(e => { const r = e.getBoundingClientRect(); return r.height && r.height < 44 ? [`${e.tagName} ${e.textContent.trim().slice(0, 30)} ${r.height}`] : []; }));
assert.deepEqual(small, [], '44 px al tocco');
assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'telefono: niente scorrimento orizzontale');
await mobile.locator('section.carichi-settings').screenshot({ path: `${out}/carichi-telefono.png` });
await mobile.locator('section.carichi-settings').getByRole('button', { name: 'Modifica Furgone PROVA 2' }).click();
await mobile.getByRole('dialog').waitFor();
await mobile.screenshot({ path: `${out}/mezzo-telefono.png` });
await mobile.keyboard.press('Escape');
await phone.close();
log('telefono: pulsanti e campi da 44 px, mezzi a schede, niente scorrimento orizzontale');

// 9. Laboratorio: sola lettura (stessa pagina con il ruolo letto dal server simulato).
await page.route('**/api/workspace', async route => {
  if (route.request().method() !== 'GET') return route.continue();
  const res = await route.fetch(); const body = await res.json();
  await route.fulfill({ response: res, json: { ...body, role: 'laboratorio' } });
});
await page.reload(); await panel().getByText('Le impostazioni dei carichi sono gestite dall’amministrazione.').waitFor();
assert.equal(await panel().getByRole('button', { name: /Aggiungi un mezzo|Modifica|Disattiva|Salva le impostazioni/ }).count(), 0, 'laboratorio: nessun pulsante');
assert.equal(await panel().locator('fieldset.carichi-settings-fields').evaluate(f => f.disabled), true, 'laboratorio: impostazioni in sola lettura');
await panel().getByText('Furgone PROVA 2').waitFor();
await page.unroute('**/api/workspace');
log('laboratorio: mezzi e impostazioni in sola lettura');

// 10. Modalità prova: spazio non misurato e nessuna richiesta /api/ mentre si aggiunge un mezzo e si salvano le impostazioni.
await page.reload(); await panel().getByRole('heading', { name: 'Carichi e documenti' }).waitFor();
await page.getByRole('button', { name: 'Attiva la modalità prova' }).click(); await page.locator('.trial-banner').waitFor();
const versionBefore = (await api()).version;
const trialRequests = [];
const onTrial = r => { if (r.url().includes('/api/')) trialRequests.push(`${r.method()} ${r.url()}`); };
page.on('request', onTrial);
await page.evaluate(() => { location.hash = 'settings'; });
await panel().getByText('In prova lo spazio non si misura.').waitFor();
await addVehicle('Furgone PROVA 9', 'PROVA009', 5, later);
await dialog().getByRole('button', { name: 'Salva il mezzo' }).click(); await dialog().waitFor({ state: 'detached' });
await panel().getByText('Furgone PROVA 9').waitFor();
await panel().getByLabel('Causale del trasporto').fill('Vendita in prova');
await panel().getByRole('button', { name: 'Salva le impostazioni' }).click();
await page.getByText('solo in prova, nulla salvato').first().waitFor();
await page.screenshot({ path: `${out}/carichi-prova-desktop.png`, fullPage: true });
page.off('request', onTrial);
// In prova nessuna richiesta /api/, nemmeno l'elenco dei dispositivi (GET /api/devices) aprendo Configurazione.
assert.deepEqual(trialRequests, [], 'in prova nessuna richiesta /api/');
assert.equal((await api()).version, versionBefore);
await page.getByRole('button', { name: 'Esci dalla prova' }).first().click();
log('modalità prova: mezzo e impostazioni solo nel browser, nessuna richiesta /api/ (nemmeno /api/devices)');

await browser.close();
assert.deepEqual(errors, [], 'nessun errore nella pagina');
console.log('CARICHI MEZZI SUPERATA');
