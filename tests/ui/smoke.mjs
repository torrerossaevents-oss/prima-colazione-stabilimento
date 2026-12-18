/**
 * Browser walk-through on a LOCAL preview with an empty test database (fictitious data only).
 * Usage: npm run dev (other terminal), then: node tests/ui/smoke.mjs http://localhost:5173 [outDir]
 * Requires Playwright with Chromium available to Node. Not part of `npm test`.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { orderSheetCode } from '../../lib/domain.ts';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const api = async () => (await (await fetch(base + '/api/workspace')).json());
/** Correzione giro 1: la conferma del carico vuole il codice del foglio; la prova lo calcola come il foglio stampato. */
const typeSheet = async (orderId) => { const st = (await api()).state; const o = orderId ? st.orders.find(x => x.id === orderId) : st.orders.find(x => x.status === 'reserved' || x.status === 'partial'); await dialog().locator('input[name="sheetCode"]').first().fill(orderSheetCode(o)); };
/** Rilegge il server dal Node fino a 5 s (waitForFunction con una funzione asincrona potrebbe non riprovare): poi assert. */
const serverUntil = async (pred, label, ms = 5_000) => {
  let last = null;
  for (let t = 0; t <= ms; t += 100) { last = await api(); if (pred(last)) return last; await new Promise(x => setTimeout(x, 100)); }
  assert.fail(`${label}: dopo ${ms} ms il server dice ${JSON.stringify(last?.state?.settings ?? null)}`);
};
const dialog = () => page.getByRole('dialog');
/** Una voce di «Altro» nella scheda dell'unico ordine visibile (annullamenti e cartello stanno lì dal 14/12/2026). */
async function orderMore(name) {
  const menus = page.locator('summary[aria-label^="Altre operazioni sull’ordine"]');
  assert.equal(await menus.count(), 1, `«${name}»: una sola scheda d’ordine visibile`);
  await menus.click(); await page.locator('.oc-more[open]').getByRole('button', { name, exact: true }).click();
}

await page.goto(base + '/#overview'); await page.getByText('Archivio connesso').first().waitFor();
assert.equal((await api()).version, 0, 'test database must start empty');
log('panoramica vuota caricata');

// Scenario 1: create 00123, progressive search, edit.
await page.goto(base + '/#inventory'); await page.getByRole('button', { name: 'Nuovo prodotto' }).first().click();
await dialog().getByLabel('Codice articolo *').fill('00123');
await dialog().getByLabel('Descrizione *').fill('Cornetto fittizio di prova');
await dialog().getByLabel('Unità di misura *').fill('CRT');
const upb = dialog().getByLabel('Unità per cartone *'); if (await upb.isEditable()) await upb.fill('1');
await dialog().getByRole('button', { name: 'Crea prodotto' }).click();
await page.getByRole('status').filter({ hasText: /salvat|creat/i }).first().waitFor();
const search = page.getByLabel('Cerca prodotti per codice, descrizione o lotto');
await search.fill('001'); await page.getByText('Cornetto fittizio di prova').first().waitFor();
await search.fill('cornetto fitt'); await page.getByText('00123').first().waitFor();
log('prodotto 00123 creato e trovato con ricerca progressiva per codice e descrizione');
let s = await api(); assert.equal(s.state.products[0].code, '00123'); assert.equal(s.state.lots.length, 0);
const pid = s.state.products[0].id;

// Receive 150 via the lots tab.
await page.getByRole('tab', { name: /Giacenze e lotti/ }).click();
await page.getByRole('button', { name: 'Registra entrata' }).first().click();
await dialog().locator('select[name=productId]').selectOption(pid);
await dialog().getByLabel('Lotto').fill('LOT-PROVA-1'); await dialog().getByLabel('Scadenza').fill('2099-12-31');
await dialog().getByLabel('Ubicazione').fill('Area A'); await dialog().getByLabel('Quantità effettiva').fill('150');
await dialog().getByRole('button', { name: 'Conferma e salva' }).click(); await dialog().waitFor({ state: 'detached' });
await page.getByRole('group', { name: 'Vista della giacenza' }).getByRole('button', { name: 'Per lotto' }).click(); // lot actions are in the per-lot view
await page.getByRole('button', { name: 'Blocco' }).first().click();
await dialog().getByLabel('Quantità totale da tenere bloccata').fill('2'); await dialog().getByRole('button', { name: 'Conferma e salva' }).click(); await dialog().waitFor({ state: 'detached' });
log('entrata 150 e blocco 2 registrati');

// Scenario 4 in the UI: order 30 → 118 available; prepare; partial 20 with reason; cancel; invoice.
await page.goto(base + '/#orders'); await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
// Anagrafica ancora vuota: si parte dal cliente scritto a mano; consegna o ritiro obbligatorio.
await dialog().getByLabel('Cliente (scritto a mano)').fill('Cliente fittizio');
await dialog().getByRole('radio', { name: 'La consegniamo noi' }).check({ force: true }); await dialog().getByLabel('Indirizzo di consegna').fill('Destinazione fittizia');
await dialog().locator('.order-row select').first().selectOption({ index: 1 }); await dialog().getByLabel('Quantità da prenotare').fill('30');
await dialog().locator('.fefo-plan').getByText(/Lotti assegnati in automatico/).waitFor(); // FEFO preview before confirming
await dialog().getByRole('button', { name: 'Conferma e prenota' }).click(); await dialog().waitFor({ state: 'detached' });
s = await api(); const lotId = s.state.lots[0].id;
// Foglio di preparazione (M1, solo lettura): stampa finta, due copie (cella e ufficio), pagine e righe numerate
// dal programma, scadenza da cercare, controllo finale; il cartello ordine si stampa a parte; niente va al server.
const versionPick = s.version;
await page.evaluate(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
await page.getByRole('button', { name: 'Foglio di preparazione' }).click();
await page.waitForFunction(() => window.__prints === 1);
assert.ok(await page.evaluate(() => document.body.classList.contains('printing-pick')), 'pagina pronta per la stampa del foglio');
const pickText = await page.locator('.pick-print').textContent();
for (const t of ['Senza data', 'COPIA CELLA', 'COPIA UFFICIO', 'Cliente fittizio', 'CONSEGNIAMO NOI', 'Destinazione fittizia', 'pag. 1 di 1', 'R1 di 1', 'SCADE PRIMA', 'SCADE IL 31/12/2099', 'CERCA IL LOTTO CHE SCADE PRIMA', 'SE LA SCADENZA SUL CARTONE È DIVERSA, CONTA IL LOTTO', 'IL LOTTO LO DECIDE IL FOGLIO', 'Controllo finale', '30 CRT'])
  assert.ok(pickText.includes(t), `foglio di preparazione: «${t}»`);
assert.equal(await page.locator('.pick-print .pick-page').count(), 2, 'una pagina per copia');
await page.emulateMedia({ media: 'print' });
assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.pick-print .pick-page, .pick-print .pick-row')].filter(el => el.scrollHeight > el.clientHeight).map(el => el.className)), [], 'in stampa ogni pagina e ogni riga stanno nella loro altezza');
await page.emulateMedia({ media: 'screen' });
assert.equal(await page.locator('.pick-print .pick-foot').count(), 1, 'controllo finale solo nella copia dell’ufficio');
// COPIA CELLA da confermare a penna (flusso di Teo del 14/12/2026): righe R1…, «SE DIVERSO, SCRIVI», pedane e firma.
const cellText = await page.locator('.pick-print .cell-page').innerText();
for (const t of ['COPIA CELLA', 'USCITA 1', 'Cliente fittizio', 'CONSEGNIAMO NOI – Destinazione fittizia', 'Senza data', 'Giorno previsto:', 'Prendi i lotti scritti.', 'R1', 'SE DIVERSO, SCRIVI', 'LOTTO PRESO', 'Totale: 30 cartoni', 'PEDANE: spunta intera / resto / mista', 'Note:', 'Firma del magazziniere'])
  assert.ok(cellText.includes(t), `copia della cella: «${t}»`);
for (const t of ['Controllo finale', 'SCADE PRIMA', '€', 'pag. '])
  assert.ok(!cellText.includes(t), `copia della cella senza «${t}»`);
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await page.locator('.pick-print').waitFor({ state: 'detached' });
assert.ok(!(await page.evaluate(() => document.body.classList.contains('printing-pick'))));
await page.getByText(/Foglio USCITA 1 mandato in stampa il \d\d\/\d\d alle \d\d:\d\d/).waitFor();
await orderMore('Stampa cartello ordine'); // dal 14/12/2026 sta in «Altro» (direttore artistico)
await page.waitForFunction(() => window.__prints === 2);
assert.equal(await page.locator('.pick-print .pick-sign').count(), 1, 'cartello ordine, A4 orizzontale a parte');
assert.equal(await page.locator('.pick-print .pick-page').count(), 0, 'nel cartello niente fogli verticali');
assert.match(await page.locator('.pick-print').textContent(), /USCITA 1.*PEDANA.*DI.*PRONTO alle.*CONTROLLATO da/s);
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await page.locator('.pick-print').waitFor({ state: 'detached' });
assert.equal((await api()).version, versionPick, 'la stampa del foglio non scrive niente sul server');
log('foglio di preparazione: copia della cella da confermare a penna e copia dell’ufficio completa, cartello a parte, promemoria di stampa, niente scritto');
// Collaudo giro 1: con i nostri mezzi si parte solo scegliendo il mezzo, con l'ATP valido. Il mezzo PROVA arriva dall'API
// e la pagina lo rilegge (evento «online»). Dal pezzo F5 (14/12/2026) serve già alla conferma del carico: con «consegniamo
// noi» le pedane confermate portano il mezzo, e l'unico mezzo attivo è già scelto (tests/load-confirm-pallets.test.ts).
{
  const { version } = await api();
  const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action: { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } }, expectedVersion: version, requestId: 'smoke-mezzo-' + crypto.randomUUID() }) });
  assert.equal(res.status, 200, await res.text());
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
}
// Uscite parziali: «Conferma il carico» apre la finestra dell'uscita 1. «Ci sono differenze» mostra la riga con il residuo
// e, se si riduce, il motivo obbligatorio; «Indietro» non cambia niente.
await page.getByRole('button', { name: 'Conferma il carico' }).click();
await dialog().getByText('Controlla che il foglio dica USCITA 1.').waitFor();
await typeSheet();
await dialog().getByRole('button', { name: /Ci sono differenze/ }).click();
assert.equal(await dialog().locator(`input[name="pq-${lotId}"]`).inputValue(), '30', 'la riga parte dal residuo');
await dialog().locator(`input[name="pq-${lotId}"]`).fill('25');
await dialog().locator(`select[name="pr-${lotId}"]`).waitFor();
await dialog().getByRole('button', { name: 'Indietro' }).click(); await dialog().waitFor({ state: 'detached' });
assert.equal((await api()).state.orders[0].status, 'reserved', 'chiusa la finestra: ordine ancora da preparare');
// La bozza resta nel browser anche dopo «Indietro» (collaudo A+B, F3: tests/load-confirm-draft.test.ts): riaprendo torna
// quello che era scritto (25), con «Bozza ripresa»; «Ricomincia da capo» riparte dalle righe del foglio (30).
await page.getByRole('button', { name: 'Conferma il carico' }).click();
await dialog().getByText(/^Bozza ripresa/).waitFor();
assert.equal(await dialog().locator(`input[name="pq-${lotId}"]`).inputValue(), '25', 'la bozza ripresa ha il 25 scritto prima');
await dialog().getByRole('button', { name: 'Ricomincia da capo' }).click();
assert.equal(await dialog().getByText(/^Bozza ripresa/).count(), 0, 'dopo «Ricomincia da capo» niente bozza');
assert.equal(await dialog().locator(`input[name="pq-${lotId}"]`).inputValue(), '30', 'di nuovo le righe del foglio');
// Correzione giro 1: senza codice il campo torna anche nella vista delle differenze e il salvataggio resta spento.
assert.equal(await dialog().getByRole('button', { name: 'Salva la conferma' }).isDisabled(), true, 'senza codice del foglio non si salva');
await typeSheet();
await dialog().getByRole('button', { name: 'Salva la conferma' }).click(); await dialog().waitFor({ state: 'detached' });
await page.getByText('Pronto per l’uscita 1').first().waitFor();
s = await api(); assert.equal(s.state.orders[0].status, 'prepared'); assert.deepEqual(s.state.orders[0].prepared.lines.map(l => [l.quantity, l.open]), [[30, 30]]);
assert.equal(s.state.lots[0].quantity, 150, 'il pronto non scarica');
// «Annulla pronto» con il motivo: l'ordine torna da preparare, nessun movimento; poi di nuovo pronto.
await orderMore('Annulla pronto'); await dialog().getByLabel('Motivo').fill('Prova: pedana rifatta');
await dialog().getByRole('button', { name: 'Conferma e salva' }).click(); await dialog().waitFor({ state: 'detached' });
s = await api(); assert.equal(s.state.orders[0].status, 'reserved'); assert.equal(s.state.orders[0].prepared, undefined); assert.equal(s.state.lots[0].quantity, 150);
await page.getByRole('button', { name: 'Conferma il carico' }).click();
assert.equal(await dialog().getByRole('button', { name: /Tutto come da foglio/ }).isDisabled(), true, 'correzione giro 1: senza codice del foglio «Tutto come da foglio» è spento');
await typeSheet();
await dialog().getByRole('button', { name: /Tutto come da foglio/ }).click(); await dialog().waitFor({ state: 'detached' });
// Dal pezzo F6 il numero del documento scarica da solo l'uscita con il carico confermato (tests/ui/scarico.mjs). Qui si
// prova la partenza a mano, parziale, con il residuo: «scarico a mano» acceso fino alla fine delle uscite parziali.
/** «Scarico a mano» (autoUnload spento: on = a mano) acceso o spento dall'API; la pagina rilegge con l'evento «online». */
const manualUnload = async on => {
  const { version } = await api();
  const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action: { type: 'carichi.update', settings: { autoUnload: !on } }, expectedVersion: version, requestId: 'smoke-scarico-' + crypto.randomUUID() }) });
  assert.equal(res.status, 200, await res.text());
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
};
await manualUnload(true);
// Carichi 7/9: la partenza solo con il documento emesso in TeamSystem. Senza, la scheda non offre «Registra la partenza»;
// l'amministrazione registra numero e data da «Altro › Documento emesso in TeamSystem» (riserva a mano), poi si parte.
const todayIt = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
const docRef = `DDT 1 del ${todayIt}`;
assert.equal(await page.getByRole('button', { name: 'Registra la partenza' }).count(), 0, 'senza documento di TeamSystem niente partenza');
// Le schede si cercano sempre per numero dell'ordine, mai per nome del cliente (gli ordini di esempio cambiano).
await page.locator('article.oc', { hasText: `Ordine ${s.state.orders[0].id.slice(0, 8).toUpperCase()}` }).locator('summary', { hasText: 'Altro' }).click();
await page.getByRole('button', { name: 'Documento emesso in TeamSystem' }).click();
await dialog().getByLabel('Numero', { exact: true }).fill('1');
await dialog().getByRole('button', { name: 'Registra il documento' }).click(); await dialog().waitFor({ state: 'detached' });
await page.getByRole('button', { name: 'Registra la partenza' }).click();
await dialog().locator('.dispatch-doc', { hasText: docRef }).waitFor();
await dialog().locator('select[name="vehicleId"] option', { hasText: 'Furgone PROVA 1 · PROVA01' }).waitFor({ state: 'attached' });
await dialog().locator('select[name="vehicleId"]').selectOption({ label: 'Furgone PROVA 1 · PROVA01' });
await dialog().locator(`input[name="qty-${lotId}"]`).fill('20');
await dialog().getByLabel('Confermo la partenza effettiva della merce indicata.').check();
await dialog().getByRole('button', { name: 'Registra la partenza' }).click();
await dialog().getByRole('alert').filter({ hasText: /motivo/i }).waitFor();
assert.equal(await dialog().locator(`input[name="qty-${lotId}"]`).inputValue(), '20', 'form data kept after a validation error');
log('consegna parziale senza motivo rifiutata dal server, dati del modulo conservati');
await dialog().getByLabel('Motivo della differenza').fill('Residuo al prossimo giro');
await dialog().getByRole('button', { name: 'Registra la partenza' }).click(); await dialog().waitFor({ state: 'detached' });
s = await api(); assert.equal(s.state.lots[0].quantity, 130);
assert.deepEqual(s.state.orders[0].documents.map(d => [d.n, d.reference]), [[1, docRef]]);
await page.getByText('Partiti 20 su 30 pronti').waitFor(); await page.getByText('Motivo: Residuo al prossimo giro').waitFor(); // sulla scheda il motivo scritto e il partito contro il pronto
// Residuo: niente partenza diretta, si stampa il foglio dell'uscita 2 (con «RESIDUO») e si segna pronto.
await page.getByText('Prossimo passo').first().waitFor();
assert.equal(await page.getByRole('button', { name: 'Registra partenza' }).count(), 0, 'dal residuo non si parte senza il pronto');
await page.getByRole('button', { name: 'Conferma il carico' }).waitFor();
await page.getByRole('button', { name: 'Foglio di preparazione' }).click();
await page.waitForFunction(() => window.__prints === 3);
const residualText = await page.locator('.pick-print').textContent();
for (const t of ['USCITA 2', 'RESIDUO – già partiti 20 CRT: uscita 1 del', `(${docRef})`, '10 CRT'])
  assert.ok(residualText.includes(t), `foglio del residuo: «${t}»`);
const residualCell = await page.locator('.pick-print .cell-page').innerText();
for (const t of ['USCITA 2', 'RESIDUO – già partiti 20 CRT (uscita 1 del ']) assert.ok(residualCell.includes(t), `copia della cella del residuo: «${t}»`);
assert.ok(!residualCell.includes('MANCAVANO') && !residualCell.includes(docRef), 'nella copia della cella niente documento né note lunghe');
await page.emulateMedia({ media: 'print' });
assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.pick-print .pick-page, .pick-print .pick-row')].filter(el => el.scrollHeight > el.clientHeight).map(el => el.className)), [], 'foglio del residuo: ogni pagina e ogni riga stanno nella loro altezza');
await page.emulateMedia({ media: 'screen' });
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await page.locator('.pick-print').waitFor({ state: 'detached' });
await page.getByText(/Foglio USCITA 2 mandato in stampa il/).waitFor();
log('uscite parziali: pronto dalla finestra, annulla pronto, foglio USCITA 2 con il residuo, nessuna partenza senza pronto');
await manualUnload(false);
await orderMore('Annulla il residuo');
await dialog().getByRole('button', { name: 'Conferma e salva' }).click();
assert.equal(await dialog().locator('select[name="cancelReason"]').evaluate(el => el.validity.valueMissing), true, 'motivo dell’annullamento obbligatorio');
await dialog().locator('select[name="cancelReason"]').selectOption('Il cliente non lo vuole più');
await dialog().getByRole('button', { name: 'Conferma e salva' }).click(); await dialog().waitFor({ state: 'detached' });
s = await api(); assert.equal(s.state.orders[0].cancelNote, 'Il cliente non lo vuole più');
await page.getByRole('group', { name: 'Fasi degli ordini' }).getByRole('button', { name: /Completati/ }).click();
await page.getByRole('button', { name: 'Collega documento' }).click(); await dialog().getByLabel('Riferimento del documento').fill('Fattura fittizia 9');
await dialog().getByRole('button', { name: 'Conferma e salva' }).click(); await dialog().waitFor({ state: 'detached' });
s = await api(); assert.equal(s.state.lots[0].quantity, 130);
await page.goto(base + '/#inventory'); await page.getByRole('tab', { name: /Giacenze e lotti/ }).click();
// Stock opens per product: one total, the lots on click (FEFO order).
await page.getByRole('group', { name: 'Vista della giacenza' }).getByRole('button', { name: 'Per prodotto' }).click();
const stockRow = page.locator('tr.stock-row', { hasText: '00123' }); await stockRow.waitFor();
assert.match((await stockRow.locator('td').allInnerTexts())[1], /130/);
await stockRow.getByRole('button').click(); await page.locator('.stock-lot-list li', { hasText: 'LOT-PROVA-1' }).waitFor();
await page.getByRole('group', { name: 'Vista della giacenza' }).getByRole('button', { name: 'Per lotto' }).click();
const row = page.locator('tr', { hasText: 'LOT-PROVA-1' }); await row.waitFor();
const cells = await row.locator('td').allInnerTexts();
assert.match(cells[3], /130/); assert.match(cells[6], /^128/);
log('scenario 4 nell’interfaccia: presenti 130, disponibili 128 dopo annullamento e fattura senza nuovo scarico');

// Network loss during a save: no false confirmation, uncertain state, same-id recovery.
await page.locator('summary[aria-label^="Altre operazioni sul lotto"]').first().click(); await page.getByRole('button', { name: 'Rettifica' }).first().click();
await dialog().getByLabel('Variazione di quantità').fill('-1'); await dialog().getByLabel('Responsabile della verifica').fill('Responsabile prova');
await dialog().getByLabel('Motivo della rettifica').fill('Riconto di prova'); await dialog().getByRole('checkbox').check();
await page.route('**/api/workspace', r => r.request().method() === 'POST' ? r.abort('connectionreset') : r.continue());
await dialog().getByRole('button', { name: 'Conferma e salva' }).click();
await page.getByText('Da verificare').first().waitFor();
assert.equal(await dialog().getByLabel('Motivo della rettifica').inputValue(), 'Riconto di prova');
await page.unroute('**/api/workspace');
await dialog().getByRole('button', { name: 'Conferma e salva' }).click(); await dialog().waitFor({ state: 'detached' });
s = await api(); assert.equal(s.state.lots[0].quantity, 129);
log('connessione persa: stato «Da verificare», modulo conservato, ripetizione con lo stesso id salvata una volta');
// Expired platform session: a 200 HTML login page must never count as «saved».
await page.locator('summary[aria-label^="Altre operazioni sul lotto"]').first().click(); await page.getByRole('button', { name: 'Rettifica' }).first().click();
await dialog().getByLabel('Variazione di quantità').fill('-1'); await dialog().getByLabel('Responsabile della verifica').fill('Responsabile prova');
await dialog().getByLabel('Motivo della rettifica').fill('Pagina di accesso'); await dialog().getByRole('checkbox').check();
await page.route('**/api/workspace', r => r.request().method() === 'POST' ? r.fulfill({ status: 200, contentType: 'text/html', body: '<html>Accedi</html>' }) : r.continue());
await dialog().getByRole('button', { name: 'Conferma e salva' }).click();
await page.getByText('Da verificare').first().waitFor();
assert.equal(await page.getByText(/^Salvato alle/).count(), 0, 'no false «saved»');
await page.unroute('**/api/workspace');
await dialog().getByRole('button', { name: 'Indietro' }).click();
page.once('dialog', d => d.accept());
await page.getByRole('button', { name: 'Scarta' }).click();
await page.getByText('Operazione scartata').waitFor();
s = await api(); assert.equal(s.state.lots[0].quantity, 129, 'nothing saved by the HTML answer nor after «Scarta»');
log('risposta 200 in HTML (accesso scaduto): nessun falso «Salvato»; «Scarta» annulla l’identificativo sul server');
// Lost response after commit: the server saves, the browser never sees the answer.
await page.locator('summary[aria-label^="Altre operazioni sul lotto"]').first().click(); await page.getByRole('button', { name: 'Rettifica' }).first().click();
await dialog().getByLabel('Variazione di quantità').fill('-1'); await dialog().getByLabel('Responsabile della verifica').fill('Responsabile prova');
await dialog().getByLabel('Motivo della rettifica').fill('Risposta persa'); await dialog().getByRole('checkbox').check();
await page.route('**/api/workspace', async r => { if (r.request().method() !== 'POST') return r.continue(); await r.fetch(); await r.abort('timedout'); });
await dialog().getByRole('button', { name: 'Conferma e salva' }).click(); await page.getByText('Da verificare').first().waitFor();
await page.unroute('**/api/workspace');
await page.reload(); await page.getByText('Un’operazione è da verificare').or(page.getByText('risulta già salvata')).first().waitFor();
await page.getByText('risulta già salvata').waitFor({ timeout: 10000 });
s = await api(); assert.equal(s.state.lots[0].quantity, 128, 'saved exactly once');
log('risposta persa dopo il salvataggio: dopo ricarica la ricevuta del server conferma, nessun doppione');

// Scrap from blocked stock.
await page.goto(base + '/#inventory'); await page.getByRole('tab', { name: /Giacenze e lotti/ }).click();
await page.getByRole('group', { name: 'Vista della giacenza' }).getByRole('button', { name: 'Per lotto' }).click();
await page.locator('summary[aria-label^="Altre operazioni sul lotto"]').first().click(); await page.getByRole('button', { name: 'Scarto' }).first().click();
await dialog().getByLabel('Quantità scartata').fill('2'); await dialog().getByLabel('Responsabile').fill('Responsabile prova'); await dialog().getByLabel('Motivo').fill('Cartoni danneggiati');
await dialog().getByRole('button', { name: 'Conferma e salva' }).click(); await dialog().waitFor({ state: 'detached' });
s = await api(); assert.equal(s.state.lots[0].quantity, 126); assert.equal(s.state.lots[0].blocked, 0);
await page.getByLabel('Cerca in magazzino').fill('LOT-PROVA'); await row.waitFor();
log('scarto dalla quantità bloccata e ricerca per lotto');

// Production loads stock only into an area chosen explicitly: without it the production page says so.
await page.goto(base + '/#production'); await page.getByText('Scegli l’area di carico').first().waitFor();
await page.goto(base + '/#settings'); await page.getByLabel('Area di carico della produzione').fill('Cella frigo');
await page.getByRole('button', { name: 'Salva impostazioni' }).click(); await page.getByText('Impostazioni di produzione salvate').waitFor();
assert.equal((await api()).state.settings.productionArea, 'Cella frigo');
log('area di carico della produzione scelta in Configurazione');
// Inventario iniziale da Excel: modello, anteprima con un errore, file corretto, conferma, giacenze aggiornate; lo stesso file due volte no.
{
  await page.goto(base + '/#inventory'); await page.getByRole('tab', { name: /Giacenze e lotti/ }).click();
  await page.getByRole('button', { name: 'Inventario da Excel' }).click();
  const inv = page.getByRole('dialog', { name: 'Inventario iniziale da Excel' });
  const [download] = await Promise.all([page.waitForEvent('download'), inv.getByRole('button', { name: 'Scarica il modello Excel' }).click()]);
  assert.match(download.suggestedFilename(), /^Modello_inventario_Prima_Colazione_\d{4}-\d{2}-\d{2}\.xlsx$/);
  assert.equal(readFileSync(await download.path()).subarray(0, 2).toString(), 'PK', 'il modello è un file .xlsx');
  const head = 'Codice articolo;Lotto;Scadenza (gg/mm/aaaa);Quantità;Area;Note\r\n';
  const csv = rows => ({ name: 'inventario-prova.csv', mimeType: 'text/csv', buffer: Buffer.from('﻿' + head + rows.join('\r\n') + '\r\n', 'utf8') });
  const input = inv.locator('input[type=file]');
  await input.setInputFiles(csv(['00123;INV-PROVA-1;31/12/2099;12;;prima fila', 'NONCE;INV-PROVA-2;31/12/2099;3;;', '00123;LOT-PROVA-1;31/12/2099;5;Area A;']));
  await inv.getByText('1 riga ha un errore').waitFor();
  await inv.getByText('l’articolo NONCE non è nel catalogo.').waitFor();
  await inv.getByText(/lotto già presente nel gestionale: 126 CRT in Area A/).waitFor();
  assert.equal(await inv.getByRole('button', { name: 'Carica inventario' }).isDisabled(), true, 'con un errore non si carica niente');
  await input.setInputFiles(csv(['00123;INV-PROVA-1;31/12/2099;12;;prima fila', '00123;INV-PROVA-2;31/12/2099;3;Area A;', '00123;LOT-PROVA-1;31/12/2099;5;Area A;', '00123;INV-SCADUTO;01/01/2020;4;Area A;in fondo']));
  await inv.getByRole('button', { name: 'Carica 2 righe' }).waitFor();
  // Merce scaduta: non si carica e non si può forzare (decisione di Teo del 01/12/2026).
  await inv.locator('tr', { hasText: 'INV-SCADUTO' }).getByText('Scaduto: non caricato', { exact: true }).waitFor();
  assert.equal(await inv.locator('tr', { hasText: 'INV-SCADUTO' }).getByRole('checkbox').count(), 0, 'niente «Carica comunque» per la merce scaduta');
  assert.equal(await inv.getByText('1 riga ha un errore').count(), 0);
  await inv.getByLabel('Responsabile del conteggio').fill('Responsabile prova');
  assert.equal(await inv.getByRole('button', { name: 'Carica 2 righe' }).isDisabled(), true, 'serve «Ho contato i cartoni reali»');
  await inv.getByLabel(/Ho contato i cartoni reali/).check();
  await inv.getByRole('button', { name: 'Carica 2 righe' }).click(); await inv.waitFor({ state: 'detached' });
  await page.getByText('Inventario iniziale caricato: 2 righe').waitFor();
  s = await api();
  assert.deepEqual(s.state.lots.filter(l => l.code.startsWith('INV-PROVA')).map(l => [l.code, l.area, l.quantity, l.blocked]).sort(), [['INV-PROVA-1', 'Cella frigo', 12, 0], ['INV-PROVA-2', 'Area A', 3, 0]]);
  assert.equal(s.state.lots[0].quantity, 126, 'il lotto già presente non si carica di nuovo');
  assert.equal(s.state.lots.some(l => l.code === 'INV-SCADUTO'), false, 'la merce scaduta non entra in magazzino');
  assert.equal(s.state.inventoryImports.length, 1);
  // Lo stesso file una seconda volta: il server lo rifiuta e niente cambia.
  await page.getByRole('button', { name: 'Inventario da Excel' }).click();
  await input.setInputFiles(csv(['00123;INV-PROVA-1;31/12/2099;12;;prima fila', '00123;INV-PROVA-2;31/12/2099;3;Area A;', '00123;LOT-PROVA-1;31/12/2099;5;Area A;', '00123;INV-SCADUTO;01/01/2020;4;Area A;in fondo']));
  await inv.getByText(/lotto già presente nel gestionale: 12 CRT in Cella frigo/).waitFor();
  await inv.getByText(/lotto già presente nel gestionale: 3 CRT in Area A/).waitFor();
  await inv.getByText(/Questo inventario è già stato caricato il \d{2}\/\d{2}\/\d{4} \(file «inventario-prova\.csv»\): allora 2 righe caricate e 2 non caricate \(1 lotto presente con giacenza, 1 scaduta\)/).waitFor();
  assert.equal(await inv.getByRole('button', { name: /^Carica/ }).count(), 0, 'già caricato: niente pulsante per caricarlo di nuovo');
  await inv.getByRole('button', { name: 'Chiudi', exact: true }).click(); await inv.waitFor({ state: 'detached' });
  assert.equal((await api()).state.inventoryImports.length, 1);
  await page.goto(base + '/#settings'); // i passi seguenti partono da Configurazione
}
log('inventario iniziale da Excel: modello scaricato, anteprima con errore e lotto già presente, file corretto caricato in una sola operazione, ripetizione senza righe da caricare');
// Anagrafica clienti (inventati, «PROVA»): nuovo cliente con un errore poi corretto, import con anteprima, errore, file corretto.
{
  // P.IVA inventata con la cifra di controllo calcolata (non è di un'azienda vera).
  const vat = body => { const sum = [...body].reduce((t, c, i) => { let d = Number(c); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } return t + d; }, 0); return body + ((10 - sum % 10) % 10); };
  await page.goto(base + '/#customers'); await page.getByRole('heading', { name: 'Clienti', level: 1 }).waitFor();
  await page.getByRole('button', { name: 'Nuovo cliente' }).click();
  const card = page.getByRole('dialog', { name: 'Nuovo cliente' });
  await card.getByLabel(/^Codice cliente/).fill('9101');
  await card.getByLabel(/^Ragione sociale/).fill('Cliente UI PROVA');
  await card.getByLabel(/^Partita IVA/).fill('12345678901');
  await card.getByRole('button', { name: 'Aggiungi cliente' }).click();
  await card.getByText(/Partita IVA 12345678901: servono 11 cifre/).waitFor();
  assert.equal(await card.getByLabel(/^Ragione sociale/).inputValue(), 'Cliente UI PROVA', 'l’errore non cancella i dati inseriti');
  await card.getByLabel(/^Partita IVA/).fill(vat('9100000001'));
  await card.getByRole('button', { name: 'Aggiungi indirizzo di consegna' }).click();
  await card.getByRole('textbox', { name: 'Indirizzo di consegna 1', exact: true }).fill('Via del Banco 4 (prova)');
  await card.getByRole('button', { name: 'Aggiungi cliente' }).click(); await card.waitFor({ state: 'detached' });
  await page.getByText('Cliente 9101 aggiunto').waitFor();
  await page.getByLabel('Cerca clienti').fill('ui prova');
  await page.getByRole('button', { name: 'Cliente UI PROVA' }).waitFor();
  // Import da Configurazione: modello, anteprima con un errore (CAP), file corretto, conferma.
  await page.goto(base + '/#settings');
  await page.getByRole('button', { name: 'Importa clienti' }).click();
  const imp = page.getByRole('dialog', { name: 'Importa clienti da file' });
  const [download] = await Promise.all([page.waitForEvent('download'), imp.getByRole('button', { name: 'Scarica il modello Excel' }).click()]);
  assert.match(download.suggestedFilename(), /^Modello_clienti_Prima_Colazione_\d{4}-\d{2}-\d{2}\.xlsx$/);
  const head = 'codice;cod_secondario;ragione_sociale;partita_iva;codice_fiscale;sede_legale_indirizzo;sede_legale_cap;sede_legale_comune;sede_legale_prov;consegna;indirizzo_consegna;note\r\n';
  const csv = rows => ({ name: 'clienti-prova.csv', mimeType: 'text/csv', buffer: Buffer.from('﻿' + head + rows.join('\r\n') + '\r\n', 'utf8') });
  const input = imp.locator('input[type=file]');
  await input.setInputFiles(csv([`9101;1;Cliente UI PROVA;;;Via di Prova 9;184;Città di Prova;RM;noi;[Bar] Piazza Prova 2;`, `9102/7;;Secondo cliente PROVA;${vat('9100000002')};;;;;;ritira;;`]));
  await imp.getByText('1 riga ha un errore').waitFor();
  await imp.getByText('CAP 184: 3 cifre invece di 5, zeri iniziali persi', { exact: false }).waitFor();
  assert.equal(await imp.getByRole('button', { name: /^Importa/ }).isDisabled(), true, 'con un errore non si importa niente');
  await input.setInputFiles(csv([`9101;1;Cliente UI PROVA;;;Via di Prova 9;00184;Città di Prova;RM;noi;[Bar] Piazza Prova 2;`, `9102/7;;Secondo cliente PROVA;${vat('9100000002')};;;;;;ritira;;`]));
  await imp.getByRole('button', { name: 'Importa 2 clienti' }).waitFor();
  await imp.locator('tr', { hasText: '9101' }).getByText('Aggiornato', { exact: true }).waitFor();
  await imp.locator('tr', { hasText: '9102' }).getByText('Nuovo', { exact: true }).waitFor();
  await imp.getByRole('button', { name: 'Importa 2 clienti' }).click(); await imp.waitFor({ state: 'detached' });
  await page.getByText('Clienti importati: 1 nuovo, 1 aggiornato').waitFor();
  const saved = (await api()).state.customers;
  const a = saved.find(c => c.code === '9101'), b = saved.find(c => c.code === '9102');
  assert.equal(a.vatNumber, vat('9100000001'), 'cella vuota: resta la P.IVA salvata');
  assert.deepEqual(a.addresses.map(x => [x.label ?? '', x.address]), [['', 'Via del Banco 4 (prova)'], ['Bar', 'Piazza Prova 2']], 'gli indirizzi nuovi si aggiungono');
  assert.deepEqual([a.legalCap, b.secondaryCode, b.delivery, b.active], ['00184', '7', 'ritira', true]);
  await page.goto(base + '/#customers'); await page.getByRole('button', { name: 'Secondo cliente PROVA' }).waitFor();
  // Da completare (decisione di Teo del 02/12/2026): etichetta sulla riga e filtro con il numero; ai due manca qualcosa.
  // Giro 2 (punto 17): un solo segno per riga che dice cosa manca («Da completare: …, recapito»).
  await page.locator('tr', { hasText: 'Secondo cliente PROVA' }).locator('.customer-incomplete', { hasText: /^Da completare: / }).waitFor();
  assert.equal(await page.locator('tr', { hasText: 'Secondo cliente PROVA' }).locator('.customer-incomplete').count(), 1, 'un solo segno «Da completare» per cliente');
  await page.getByRole('button', { name: /^Da completare\s*2$/ }).click();
  assert.equal(await page.locator('.customers-table tbody tr').count(), 2, 'il filtro mostra i due clienti da completare');
  await page.getByRole('button', { name: 'Modifica il cliente 9102' }).click();
  await page.getByRole('dialog', { name: 'Modifica cliente' }).getByText(/Da completare: codice fiscale, indirizzo della sede legale, CAP, comune, provincia\. Il cliente si salva lo stesso/).waitFor();
  await page.keyboard.press('Escape'); await page.getByRole('dialog', { name: 'Modifica cliente' }).waitFor({ state: 'detached' });
  // Lo stesso file con una colonna in più: niente da importare, ma l'avviso delle colonne ignorate resta visibile.
  await page.goto(base + '/#settings');
  await page.getByRole('button', { name: 'Importa clienti' }).click();
  await imp.locator('input[type=file]').setInputFiles({ name: 'clienti-prova.csv', mimeType: 'text/csv', buffer: Buffer.from('﻿' + head.replace('\r\n', ';colonna_strana\r\n') + `9101;1;Cliente UI PROVA;;;Via di Prova 9;00184;Città di Prova;RM;noi;[Bar] Piazza Prova 2;;x\r\n`, 'utf8') });
  await imp.getByText('Tutte le righe sono già uguali all’anagrafica: non c’è niente da importare.').waitFor();
  await imp.getByText('Colonne non riconosciute e ignorate: «colonna_strana».').waitFor();
  await imp.getByRole('button', { name: 'Chiudi', exact: true }).click(); await imp.waitFor({ state: 'detached' });
  // Import pronto, poi la modalità prova dalla ricerca (Ctrl K): la finestra si chiude e niente entra nella prova né sul server.
  await page.getByRole('button', { name: 'Importa clienti' }).click();
  await imp.locator('input[type=file]').setInputFiles(csv([`9103;;Cliente da non importare PROVA;${vat('9100000003')};;;;;;noi;;`]));
  await imp.getByRole('button', { name: 'Importa 1 cliente' }).waitFor();
  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name: /Attiva la modalità prova/ }).click();
  await imp.waitFor({ state: 'detached' });
  await page.goto(base + '/#customers'); await page.getByRole('heading', { name: 'Clienti', level: 1 }).waitFor();
  await page.getByLabel('Cerca clienti').fill('9103');
  await page.getByText('Nessun cliente con questi filtri').waitFor();
  assert.equal(await page.evaluate(() => (localStorage.getItem('prima-colazione-prova-v1') ?? '').includes('9103')), false, 'il file non è nei dati di prova');
  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name: /Esci dalla modalità prova/ }).click();
  assert.equal((await api()).state.customers.some(c => c.code === '9103'), false, 'niente sul server');
  await page.goto(base + '/#settings'); // i passi seguenti partono da Configurazione
}
log('anagrafica clienti: nuovo cliente con errore corretto senza perdere i dati, import con anteprima, errore e file corretto; indirizzi aggiunti, niente cancellato; con la prova attivata a import pronto niente viene importato');
// Nuovo ordine (prova, dati inventati): cliente dall'elenco a tendina con ricerca, cliente aggiunto dalla finestra,
// poi «Ritira il cliente / La consegniamo noi» nella stessa finestra, senza niente proposto (Teo, 02/12/2026).
{
  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name: /Attiva la modalità prova/ }).click();
  await page.goto(base + '/#orders'); await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
  const d = dialog();
  const combo = d.getByRole('combobox', { name: 'Cliente' });
  const opts = () => d.getByRole('listbox', { name: 'Clienti' }).getByRole('option');
  const trialState = () => page.evaluate(() => JSON.parse(localStorage.getItem('prima-colazione-prova-v1') ?? '{}'));
  // Ricerca: codice/secondario, nome a pezzi in qualsiasi ordine, comune; il disattivato si vede ma non si sceglie.
  await combo.fill('9001/1'); assert.deepEqual(await opts().allTextContents(), ['9001/1 · Bar Centrale PROVA · Città di Prova', 'Cliente non in elenco: aggiungilo']);
  await combo.fill('centrale bar'); assert.equal(await opts().first().textContent(), '9001/1 · Bar Centrale PROVA · Città di Prova');
  await combo.fill('rivendita'); const off = opts().filter({ hasText: 'disattivato' });
  assert.equal(await off.getAttribute('aria-disabled'), 'true'); await off.click({ force: true });
  assert.equal(await d.locator('.customer-picked').count(), 0, 'il cliente disattivato non si sceglie');
  await combo.fill('città di prova'); assert.ok((await opts().count()) >= 4, 'ricerca per comune');
  // Cliente non in elenco: aggiunto dalla finestra, poi già scelto nell'ordine.
  await combo.fill('Bar Nuovo PROVA'); await opts().filter({ hasText: 'Cliente non in elenco: aggiungilo' }).click();
  const card = d.getByRole('region', { name: 'Nuovo cliente' });
  assert.equal(await card.getByLabel('Ragione sociale').inputValue(), 'Bar Nuovo PROVA');
  // Invio nel campo del codice salva il cliente, non manda l'ordine: la finestra resta aperta.
  const ordersBeforeNew = (await trialState()).orders.length;
  await card.getByLabel('Codice cliente').fill('9105'); await card.getByLabel('Codice cliente').press('Enter');
  await d.locator('.customer-picked').getByText('9105 · Bar Nuovo PROVA').waitFor();
  assert.equal(await d.count(), 1, 'Invio nel cliente nuovo: la finestra resta aperta');
  assert.equal((await trialState()).orders.length, ordersBeforeNew, 'Invio nel cliente nuovo: nessun ordine');
  assert.ok((await trialState()).customers.some(c => c.code === '9105' && c.active), 'cliente nuovo salvato (in prova)');
  // Tastiera: cambio cliente, ricerca e Invio.
  await d.getByRole('button', { name: 'Cambia cliente' }).click(); await combo.fill('9001'); await combo.press('Enter');
  await d.locator('.customer-picked').getByText('9001/1 · Bar Centrale PROVA · Città di Prova').waitFor();
  // Il fuoco resta nella finestra: sul pulsante «Cambia cliente» del cliente scelto.
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cambia cliente', 'fuoco su «Cambia cliente» dopo la scelta');
  await d.getByRole('group', { name: 'Cliente scelto: 9001/1 · Bar Centrale PROVA · Città di Prova' }).waitFor();
  // Consegna o ritiro: niente proposto, il modo abituale è solo un suggerimento; senza la scelta nessun ordine.
  await d.getByText('Di solito: la consegniamo noi.').waitFor();
  assert.equal(await d.getByRole('radio', { name: 'La consegniamo noi' }).isChecked(), false, 'niente proposto');
  assert.equal(await d.getByRole('radio', { name: 'Ritira il cliente (a suo carico)' }).isChecked(), false, 'niente proposto');
  assert.equal(await d.getByLabel('Data consigliata (facoltativa)').inputValue(), '', 'data consigliata facoltativa, vuota (Teo, 02/12/2026)');
  await d.locator('.order-row select').first().selectOption({ index: 1 }); await d.getByLabel('Quantità da prenotare').fill('1');
  const before = (await trialState()).orders.length;
  const idsBefore = new Set((await trialState()).orders.map(o => o.id));
  await d.getByRole('button', { name: 'Conferma e prenota' }).click(); await page.waitForTimeout(300);
  assert.equal(await d.count(), 1, 'senza consegna o ritiro la finestra resta aperta');
  // Correzione giro 1 (osservatore): la finestra dice nel suo riquadro quale campo manca, in italiano.
  assert.match(await d.getByText(/^Manca: «/).first().innerText(), /^Manca: «.+»\. /, 'messaggio del campo mancante nella finestra');
  assert.equal((await trialState()).orders.length, before, 'senza consegna o ritiro nessun ordine');
  await d.getByRole('radio', { name: 'Ritira il cliente (a suo carico)' }).check({ force: true });
  await d.getByText('l’ordine non ha un indirizzo di consegna').waitFor();
  await d.getByRole('radio', { name: 'La consegniamo noi' }).check({ force: true });
  // Correzione giro 1 (osservatore): con «noi» e un solo indirizzo del cliente, quello è già scelto (si può cambiare).
  assert.equal(await d.getByRole('radio', { name: 'Bancone: Via Roma 1 (prova)' }).isChecked(), true, 'unico indirizzo proposto');
  await d.getByRole('radio', { name: 'Scrivi un indirizzo' }).check({ force: true });
  await d.getByLabel('Indirizzo scritto a mano').fill('Via del Furgone 7 (prova)');
  await d.getByRole('radio', { name: 'Bancone: Via Roma 1 (prova)' }).check({ force: true });
  assert.equal(await d.getByLabel('Indirizzo scritto a mano').count(), 0, 'indirizzo del cliente scelto: niente campo a mano');
  await d.getByRole('button', { name: 'Conferma e prenota' }).click(); await d.waitFor({ state: 'detached' });
  await page.getByText('Ordine prenotato · la consegniamo noi · 9001/1 · Bar Centrale PROVA').first().waitFor();
  // Anche l'ordine di esempio della prova (PROVA-C3) è di 9001 con consegna a Via Roma 1: si cerca la scheda per numero.
  const newOrder = (await trialState()).orders.find(o => !idsBefore.has(o.id));
  assert.ok(newOrder, 'ordine nuovo nello stato di prova');
  const orderCard = page.locator('article.oc').filter({ hasText: `Ordine ${newOrder.id.slice(0, 8).toUpperCase()}` }).filter({ hasText: 'Conferma il carico' });
  await orderCard.getByText('La consegniamo noi: Via Roma 1 (prova)').waitFor();
  await orderCard.getByText('Senza data').first().waitFor();
  assert.ok((await trialState()).orders.some(o => o.customerCode === '9001' && o.customer === 'Bar Centrale PROVA' && o.delivery === 'noi' && o.deliveryAddress === 'Via Roma 1 (prova)' && o.status === 'reserved'), 'ordine di prova salvato con cliente, consegna e indirizzo');
  // «Cambia cliente» (revisione del PC reparto): scelto 9001 con consegna e indirizzo, poi «Cambia cliente» e 9003
  // scritto ma non scelto: «Conferma e prenota» non registra niente, tanto meno per 9001.
  await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
  assert.equal(await d.getByRole('radio', { name: 'La consegniamo noi' }).count(), 0, 'consegna o ritiro solo dopo il cliente');
  await d.locator('.order-row select').first().selectOption({ index: 1 }); await d.getByLabel('Quantità da prenotare').fill('1');
  // Giro 2, punto 11 (smoke a volte rosso): fuori dal campo e dentro di nuovo prima dei 150 ms della chiusura dell'elenco,
  // poi Invio dopo quei 150 ms. Prima il timer chiudeva l'elenco e l'Invio non sceglieva il cliente; ora si annulla.
  await combo.focus(); await d.getByLabel('Quantità da prenotare').focus(); await page.waitForTimeout(50);
  await combo.fill('9001'); await page.waitForTimeout(200); await combo.press('Enter');
  await d.locator('.customer-picked').getByText('9001/1 · Bar Centrale PROVA').waitFor({ timeout: 2000 });
  await d.getByRole('radio', { name: 'La consegniamo noi' }).check({ force: true });
  await d.getByRole('radio', { name: 'Bancone: Via Roma 1 (prova)' }).check({ force: true });
  const ordersBefore = (await trialState()).orders.length;
  await d.getByRole('button', { name: 'Cambia cliente' }).click();
  assert.equal(await d.locator('.customer-picked').count(), 0, '«Cambia cliente» toglie il cliente scelto');
  assert.equal(await d.getByRole('radio', { name: 'La consegniamo noi' }).count(), 0, '«Cambia cliente» toglie consegna e indirizzo');
  await combo.fill('9003');
  await d.getByRole('button', { name: 'Conferma e prenota' }).click(); await page.waitForTimeout(300);
  await d.getByRole('alert').filter({ hasText: /Scegli il cliente/ }).waitFor();
  assert.equal(await d.count(), 1, 'la finestra resta aperta');
  assert.equal((await trialState()).orders.length, ordersBefore, 'nessun ordine, né per 9001 né per 9003');
  // Scelto 9003 con Invio: consegna e indirizzo ripartono da capo; il fuoco è nella finestra ed Esc la chiude ancora.
  await combo.press('Enter');
  await d.locator('.customer-picked').getByText('9003 · ').waitFor();
  assert.equal(await d.getByRole('radio', { name: 'La consegniamo noi' }).isChecked(), false, 'consegna non ereditata dal cliente di prima');
  assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('[role=dialog]'))), true, 'fuoco dentro la finestra');
  await page.keyboard.press('Escape'); await d.waitFor({ state: 'detached' });
  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name: /Esci dalla modalità prova/ }).click();
  await page.goto(base + '/#settings'); // i passi seguenti partono da Configurazione
}
log('nuovo ordine (prova): elenco a tendina dei clienti (codice/secondario, nome a pezzi, comune; disattivato non sceglibile), cliente aggiunto dalla finestra e già scelto, tastiera; ritira/consegniamo senza niente proposto e obbligatorio; indirizzo del cliente scelto; scheda con la consegna; «Cambia cliente» con un altro codice scritto: nessun ordine');

// Controllo della versione: il server risponde con un'altra versione (pubblicazione nel frattempo) → avviso fisso e
// niente salvataggi finché non si ricarica; la modalità prova continua a funzionare.
{
  // Pagina ferma che non ha riletto i dati dopo la pubblicazione: il primo invio porta la versione vecchia, il server lo
  // rifiuta senza registrare niente e la pagina mostra l'avviso.
  await page.route('**/api/workspace', async r => {
    if (r.request().method() !== 'POST') return r.continue();
    await r.continue({ postData: JSON.stringify({ ...JSON.parse(r.request().postData() ?? '{}'), appVersion: 'versione-vecchia-prova' }) });
  });
  await page.goto(base + '/#customers'); await page.getByRole('heading', { name: 'Clienti', level: 1 }).waitFor();
  await page.getByRole('button', { name: 'Nuovo cliente' }).click();
  const card = page.getByRole('dialog', { name: 'Nuovo cliente' });
  await card.getByLabel(/^Codice cliente/).fill('9199');
  await card.getByLabel(/^Ragione sociale/).fill('Cliente pagina vecchia PROVA');
  await card.getByRole('button', { name: 'Aggiungi cliente' }).click();
  await page.getByText(/finché non la ricarichi non si salva niente/).first().waitFor();
  assert.equal(await card.getByLabel(/^Ragione sociale/).inputValue(), 'Cliente pagina vecchia PROVA', 'i dati inseriti restano');
  assert.equal((await api()).state.customers.some(c => c.code === '9199'), false, 'pagina vecchia: niente salvato');
  await page.unroute('**/api/workspace');
  // Uscita con la scheda compilata: si conferma l'uscita dalla pagina (solo per questa ricarica).
  const leave = d => { if (d.type() === 'beforeunload') void d.accept(); };
  page.on('dialog', leave);
  await page.goto(base + '/#orders'); await page.reload();
  page.off('dialog', leave);
  await page.route('**/api/workspace', async r => {
    if (r.request().method() !== 'GET') return r.continue();
    const res = await r.fetch(); const body = await res.json();
    // La ricarica subito dopo il goto può interrompere la lettura della pagina di prima: quella richiesta non conta.
    await r.fulfill({ response: res, json: { ...body, appVersion: 'versione-nuova-prova' } }).catch(e => { if (!/already handled/.test(String(e))) throw e; });
  });
  await page.goto(base + '/#orders'); await page.reload();
  await page.getByRole('alert').filter({ hasText: 'Pagina non aggiornata: ricarica (F5)' }).waitFor();
  await page.getByRole('button', { name: 'Ricarica la pagina' }).waitFor();
  assert.equal(await page.locator('.page-actions button', { hasText: 'Nuovo ordine' }).first().isDisabled(), true, 'pagina vecchia: niente nuovi ordini');
  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name: /Attiva la modalità prova/ }).click();
  await page.goto(base + '/#orders');
  assert.equal(await page.getByText('Pagina non aggiornata: ricarica (F5)').count(), 0, 'in prova nessun avviso');
  await page.locator('.page-actions button:not([disabled])', { hasText: 'Nuovo ordine' }).first().click(); // in prova si lavora
  {
    const d = dialog(); const trialOrders = () => page.evaluate(() => JSON.parse(localStorage.getItem('prima-colazione-prova-v1') ?? '{}').orders?.length ?? 0);
    const before = await trialOrders();
    await d.locator('.order-row select').first().selectOption({ index: 1 }); await d.getByLabel('Quantità da prenotare').fill('1');
    await d.getByRole('combobox', { name: 'Cliente' }).fill('9003'); await d.getByRole('combobox', { name: 'Cliente' }).press('Enter');
    await d.getByRole('radio', { name: 'Ritira il cliente (a suo carico)' }).check({ force: true });
    await d.getByRole('button', { name: 'Conferma e prenota' }).click(); await d.waitFor({ state: 'detached' });
    assert.equal(await trialOrders(), before + 1, 'in prova l’ordine si salva anche con la pagina vecchia');
  }
  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name: /Esci dalla modalità prova/ }).click();
  await page.unroute('**/api/workspace');
  await page.goto(base + '/#orders'); await page.reload();
  // Pulsante attivo appena caricati i dati: con la stessa versione nessun avviso.
  await page.locator('.page-actions button:not([disabled])', { hasText: 'Nuovo ordine' }).first().waitFor();
  assert.equal(await page.getByText('Pagina non aggiornata: ricarica (F5)').count(), 0, 'stessa versione: nessun avviso');
  // La ricarica riporta il magazzino alla vista «Per prodotto»: i passi seguenti (ricerca globale) si aspettano «Per lotto».
  await page.goto(base + '/#inventory'); await page.getByRole('tab', { name: /Giacenze e lotti/ }).click();
  await page.getByRole('group', { name: 'Vista della giacenza' }).getByRole('button', { name: 'Per lotto' }).click();
  await page.goto(base + '/#settings'); // i passi seguenti partono da Configurazione
}
log('versione diversa: invio di una pagina vecchia rifiutato dal server senza salvare; avviso «Pagina non aggiornata: ricarica (F5)» e salvataggi bloccati; in prova si lavora (ordine di prova salvato); stessa versione nessun avviso');
// Catalogo delle etichette (solo riferimenti, modelli PROVA inventati): importato in Configurazione, stampa spenta.
{
  const catalogFile = { etichette: [{ id: 'prova-cornetto', folder: 'PROVA CORNETTI', name: 'CORNETTO PROVA.nlbl', codes: ['00123'], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: 'a'.repeat(64) }, { id: 'prova-manca', folder: 'PROVA', name: 'MANCA PROVA.nlbl', codes: ['00124'], status: 'manca', warnings: ['nessuna etichetta'] }] };
  const section = page.getByRole('region', { name: 'Modelli di etichetta' });
  await section.getByText('Nessun catalogo importato.').waitFor();
  // Una riga che non è un oggetto si segnala con le regole del server, senza far cadere la pagina.
  await section.locator('input[type=file]').setInputFiles({ name: 'catalogo-rotto.json', mimeType: 'application/json', buffer: Buffer.from('{"etichette":[null]}') });
  await section.getByRole('alert').getByText('riga 1 non valida').waitFor();
  assert.equal(await section.getByRole('button', { name: 'Importa il catalogo' }).count(), 0);
  await section.locator('input[type=file]').setInputFiles({ name: 'catalogo-etichette.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(catalogFile)) });
  await section.getByText('2 modelli: 1 ok, 0 con avviso, 0 bloccati, 1 mancanti').first().waitFor();
  await section.getByRole('button', { name: 'Importa il catalogo' }).click();
  await page.getByText('Catalogo etichette importato').first().waitFor();
  const s = await api(); assert.equal(s.state.labels.length, 2); assert.equal(s.state.settings.labelPrint, undefined, 'stampa automatica spenta');
  await section.getByText('Stampa automatica: spenta').waitFor();
  await section.getByText('Da controllare: 1 modelli').waitFor();
  log('catalogo etichette importato in Configurazione, stampa automatica spenta');
}
// Interruttore della stampa automatica: chiede conferma (con l'avviso del ponte non pronto), si salva subito, si rispegne subito.
{
  const box = page.getByLabel(/^Stampa automatica delle etichette/);
  assert.equal(await box.isChecked(), false, 'spenta di default');
  page.once('dialog', d => d.dismiss()); await box.click();
  assert.equal(await box.isChecked(), false, 'conferma rifiutata: resta spenta');
  // Una modifica non ancora salvata negli altri campi resta dopo il salvataggio dell'interruttore.
  const producer = page.getByLabel('Produttore e indirizzo in etichetta');
  const producerBefore = await producer.inputValue();
  await producer.fill('Produttore PROVA non salvato');
  let text = '';
  page.once('dialog', d => { text = d.message(); void d.accept(); }); await box.click();
  await page.getByText('Stampa automatica delle etichette accesa').first().waitFor();
  assert.equal(await producer.inputValue(), 'Produttore PROVA non salvato', 'il campo non salvato non si perde');
  await producer.fill(producerBefore);
  assert.equal((await api()).state.settings.labelPrint, 'automatica', 'salvata subito, senza «Salva impostazioni»');
  assert.match(text, /il ponte collegato non è pronto/, 'senza un ponte 1.4.2 in automatica la conferma lo dice');
  await page.getByLabel(/^Stampa automatica delle etichette/).click();
  await serverUntil(st => st.state.settings.labelPrint === undefined, 'spenta sul server');
  await page.getByText('Stampa automatica delle etichette spenta').first().waitFor();
  assert.equal(await page.getByLabel(/^Stampa automatica delle etichette/).isChecked(), false, 'la casella torna spenta');
  log('stampa automatica: conferma con avviso del ponte non pronto, salvata subito, rispenta subito');
}
// Interruttore con risposte perse, trattenute o vecchie (ricontrollo del PC reparto, punti 40, 41 e 42).
{
  const box = () => page.getByLabel(/^Stampa automatica delle etichette/);
  const producer = page.getByLabel('Produttore e indirizzo in etichetta');
  const before = await producer.inputValue();
  const toVerify = page.getByText('Accensione da verificare: usa «Verifica sul server» nel riquadro arancione in alto.');
  const checkedWithin = async (want, ms) => { for (let t = 0; t < ms && (await box().isChecked()) !== want; t += 100) await page.waitForTimeout(100); return box().isChecked(); };
  // 40a. Accensione trattenuta e interrotta prima del server: non salvata, accanto alla casella «da verificare».
  let first = true;
  await page.route('**/api/workspace', async r => { if (r.request().method() !== 'POST' || !first) return r.continue(); first = false; await new Promise(x => setTimeout(x, 1_000)); await r.abort('connectionreset'); });
  page.once('dialog', d => void d.accept()); await box().click();
  await toVerify.waitFor({ timeout: 3_000 });
  assert.equal(await box().isChecked(), false, 'non salvata: casella spenta');
  assert.equal((await api()).state.settings.labelPrint, undefined);
  await page.unroute('**/api/workspace');
  // 41a. Con l'operazione in sospeso e nessuna finestra aperta il messaggio indica il riquadro arancione; il campo resta.
  await producer.fill('Produttore PROVA in attesa');
  await page.getByRole('button', { name: 'Salva impostazioni' }).click();
  await page.getByText('Prima verifica l’operazione in sospeso con i pulsanti del riquadro arancione in alto.').waitFor();
  assert.equal(await page.getByText(/Chiudi questa finestra/).count(), 0, 'nessuna finestra da chiudere');
  assert.equal(await producer.inputValue(), 'Produttore PROVA in attesa', 'il campo non si perde');
  await producer.fill(before);
  // 40b. Ripetuta: arriva al server ma la risposta si perde; la ricevuta si controlla subito e la casella si spunta.
  await page.route('**/api/workspace', async r => { if (r.request().method() !== 'POST') return r.continue(); await r.fetch(); await r.abort('connectionreset'); });
  page.once('dialog', d => void d.accept()); await box().click();
  assert.equal(await checkedWithin(true, 3_000), true, 'salvata sul server: casella spuntata entro 3 s');
  await page.getByText('L’operazione in sospeso risulta già salvata: non va ripetuta.').first().waitFor();
  assert.equal(await toVerify.count(), 0);
  assert.equal((await api()).state.settings.labelPrint, 'automatica');
  await page.unroute('**/api/workspace');
  log('accensione senza risposta: ricevuta controllata subito, casella spuntata se salvata, altrimenti «da verificare»; messaggio senza «finestra»');
  // 41b. «Salva impostazioni» trattenuto 3 s e intanto lo spegnimento: spenta sul server, il salvataggio vecchio riceve 409, il campo resta.
  await page.route('**/api/workspace', async r => { if (r.request().method() === 'POST' && (r.request().postData() ?? '').includes('labelProducer')) await new Promise(x => setTimeout(x, 3_000)); return r.continue(); });
  await producer.fill('Produttore PROVA trattenuto');
  await page.getByRole('button', { name: 'Salva impostazioni' }).click();
  await page.waitForTimeout(300);
  await box().click();
  await page.getByText('Stampa automatica delle etichette spenta').first().waitFor();
  assert.equal((await api()).state.settings.labelPrint, undefined, 'spenta sul server');
  await page.getByText(/aggiornato i dati|aggiornati da un altro dispositivo/).first().waitFor({ timeout: 6_000 });
  assert.equal(await producer.inputValue(), 'Produttore PROVA trattenuto', 'il campo resta compilato dopo il 409');
  assert.notEqual((await api()).state.settings.labelProducer, 'Produttore PROVA trattenuto', 'il salvataggio vecchio non è passato');
  assert.equal(await box().isChecked(), false);
  await page.unroute('**/api/workspace');
  await producer.fill(before);
  log('salvataggio trattenuto e spegnimento nel frattempo: spenta sul server, il salvataggio vecchio riceve 409, il campo resta');
  // 40c. Accensione arrivata al server con la risposta persa, ricevuta «salvata» ma rilettura fallita: la casella non resta
  //      spenta senza spiegazione (nota accanto alla casella, messaggio e riquadro arancione); «Ricarica dati» la spunta.
  let blockGet = false;
  await page.route('**/api/workspace', async r => {
    if (r.request().method() === 'POST') { await r.fetch(); blockGet = true; return r.abort('connectionreset'); }
    return blockGet ? r.abort('connectionreset') : r.continue();
  });
  page.once('dialog', d => void d.accept()); await box().click();
  const reloadNote = page.getByText('Accensione salvata sul server, ma la pagina non si è aggiornata: premi «Ricarica dati».');
  await reloadNote.waitFor({ timeout: 5_000 });
  // Il messaggio si controlla subito: la lettura ogni 15 s, bloccata anche lei, può sostituirlo durante la pausa.
  assert.equal(await reloadNote.count(), 1, 'il messaggio');
  assert.equal((await api()).state.settings.labelPrint, 'automatica', 'accesa sul server');
  // Con SMOKE_ONLINE_40C=1 una rilettura (bloccata anche lei) parte durante la pausa: casella, nota e riquadro non cambiano.
  if (process.env.SMOKE_ONLINE_40C === '1') { await page.waitForTimeout(300); await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(700); log('40c: evento «online» durante la pausa'); }
  else await page.waitForTimeout(1_000);
  assert.equal(await box().isChecked(), false, 'pagina non aggiornata: casella ancora spenta…');
  assert.equal(await toVerify.count(), 1, '…ma con la nota accanto alla casella');
  assert.equal(await page.getByRole('button', { name: 'Verifica sul server' }).count(), 1, '…e il riquadro arancione');
  await page.unroute('**/api/workspace');
  // Una lettura riuscita dopo lo sblocco può aver già aggiornato la pagina: si clicca solo se il pulsante c'è ancora.
  { const again = page.getByRole('button', { name: 'Ricarica dati' }); if (await again.count()) await again.first().click(); }
  assert.equal(await checkedWithin(true, 3_000), true, '«Ricarica dati»: casella spuntata entro 3 s');
  assert.equal(await toVerify.count(), 0);
  // La ricevuta l'aveva già data per salvata: con la rilettura riuscita il riquadro arancione si chiude da solo.
  await page.getByText('L’operazione in sospeso risulta già salvata: non va ripetuta.').first().waitFor();
  assert.equal(await page.getByRole('button', { name: 'Verifica sul server' }).count(), 0, 'riquadro arancione chiuso senza «Verifica sul server»');
  await box().click();
  await page.getByText('Stampa automatica delle etichette spenta').first().waitFor();
  assert.equal((await api()).state.settings.labelPrint, undefined);
  log('accensione salvata ma rilettura fallita: casella spenta solo con nota, messaggio e riquadro arancione; «Ricarica dati» la spunta e chiude il riquadro');
  const verifyButton = () => page.getByRole('button', { name: 'Verifica sul server' });
  const offOnServer = async () => { await serverUntil(st => st.state.settings.labelPrint === undefined, 'spenta sul server'); assert.equal(await checkedWithin(false, 3_000), false); };
  // Accensione arrivata al server con la risposta persa e la rilettura bloccata: resta in sospeso, già data per salvata.
  const committedButNotShown = async () => {
    let blocked = false;
    await page.route('**/api/workspace', async r => {
      if (r.request().method() === 'POST') { await r.fetch(); blocked = true; return r.abort('connectionreset'); }
      return blocked ? r.abort('connectionreset') : r.continue();
    });
    page.once('dialog', d => void d.accept()); await box().click();
    await reloadNote.waitFor({ timeout: 5_000 });
    await page.unroute('**/api/workspace');
  };
  // 40d (S2). «Ripeti la stessa operazione» con il POST trattenuto e una rilettura riuscita nel mezzo (evento 'online'):
  //      il riquadro non si chiude durante l'invio; il POST interrotto lascia il riquadro, «Aggiorna dati» lo chiude.
  {
    await committedButNotShown();
    let releasePost; const postGate = new Promise(x => { releasePost = x; });
    let postSeen; const postArrived = new Promise(x => { postSeen = x; });
    await page.route('**/api/workspace', async r => { if (r.request().method() !== 'POST') return r.continue(); postSeen(); await postGate; await r.abort('connectionreset'); });
    const repeat = page.getByRole('button', { name: 'Ripeti la stessa operazione' });
    if (!(await repeat.count())) {
      // Una lettura riuscita dopo lo sblocco ha già chiuso il riquadro (ricevuta «salvata»): lo stato atteso, subito.
      assert.equal(await checkedWithin(true, 3_000), true); assert.equal(await verifyButton().count(), 0);
      await page.unroute('**/api/workspace'); await box().click(); await offOnServer();
      log('40d: riquadro già chiuso da una lettura riuscita prima del clic su «Ripeti» (stato giusto, variante senza clic)');
    } else {
    await repeat.click();
    await postArrived;
    const reread = page.waitForResponse(r => r.url().endsWith('/api/workspace') && r.request().method() === 'GET' && r.ok());
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await reread; await page.waitForTimeout(300);
    releasePost();
    await verifyButton().waitFor({ timeout: 3_000 });
    await page.unroute('**/api/workspace');
    await page.getByRole('button', { name: 'Aggiorna dati' }).click();
    for (let t = 0; t < 3_000 && await verifyButton().count(); t += 100) await page.waitForTimeout(100);
    assert.equal(await verifyButton().count(), 0, '«Aggiorna dati»: riquadro chiuso');
    await page.getByText(/^Salvato/).first().waitFor({ timeout: 3_000 });
    assert.equal(await checkedWithin(true, 3_000), true);
    await box().click(); await offOnServer();
    log('«Ripeti» trattenuto con una rilettura nel mezzo: il riquadro resta finché l’invio non finisce; «Aggiorna dati» lo chiude con «Salvato»');
    }
  }
  // 40e (S4). Accensione salvata, verifica della ricevuta interrotta, rilettura bloccata e «Scarta»: non scartata, e la
  //      casella non resta spenta senza nota; tolto il blocco, «Ricarica dati» la spunta.
  {
    let blocked = false;
    await page.route('**/api/workspace', async r => {
      if (r.request().method() === 'POST') { await r.fetch(); blocked = true; return r.abort('connectionreset'); }
      return blocked ? r.abort('connectionreset') : r.continue();
    });
    await page.route('**/api/workspace/receipt**', r => r.request().method() === 'GET' ? r.abort('connectionreset') : r.continue());
    page.once('dialog', d => void d.accept()); await box().click();
    await page.getByRole('button', { name: 'Scarta' }).waitFor({ timeout: 5_000 });
    page.once('dialog', d => void d.accept()); await page.getByRole('button', { name: 'Scarta' }).click();
    const kept = page.getByText('Accensione già salvata sul server (non scartata), ma la pagina non si è aggiornata: premi «Ricarica dati».');
    await kept.waitFor({ timeout: 5_000 });
    assert.equal(await kept.count(), 1, 'messaggio nuovo');
    assert.equal((await api()).state.settings.labelPrint, 'automatica', 'accesa sul server, non scartata');
    assert.equal(await box().isChecked(), false, 'pagina non aggiornata: casella spenta…');
    assert.equal(await toVerify.count(), 1, '…con la nota accanto alla casella');
    assert.equal(await verifyButton().count(), 1, '…e il riquadro arancione');
    await page.unroute('**/api/workspace/receipt**'); await page.unroute('**/api/workspace');
    { const again = page.getByRole('button', { name: 'Ricarica dati' }); if (await again.count()) await again.first().click(); }
    assert.equal(await checkedWithin(true, 3_000), true, '«Ricarica dati»: casella spuntata entro 3 s');
    for (let t = 0; t < 3_000 && await verifyButton().count(); t += 100) await page.waitForTimeout(100);
    assert.equal(await verifyButton().count(), 0);
    await box().click(); await offOnServer();
    log('«Scarta» su un’accensione salvata con la rilettura fallita: non scartata, nota, messaggio e riquadro; «Ricarica dati» la spunta');
  }
  // 40f (S1). La verifica partita da sola ha la rilettura trattenuta; intanto «Verifica sul server» riesce e chiude il
  //      riquadro. La rilettura trattenuta poi fallisce: il riquadro non torna.
  {
    let posted = false; let held = false; let receiptDone = false;
    let releaseGet; const getGate = new Promise(x => { releaseGet = x; });
    let getSeen; const getArrived = new Promise(x => { getSeen = x; });
    let failedSent; const getFailed = new Promise(x => { failedSent = x; });
    await page.route('**/api/workspace', async r => {
      if (r.request().method() === 'POST') { await r.fetch(); posted = true; return r.abort('connectionreset'); }
      // Risposta d'errore e non connessione interrotta: Chromium ripete da solo un GET interrotto, che allora riuscirebbe.
      if (posted && receiptDone && !held) { held = true; getSeen(); await getGate; await r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Lettura PROVA non riuscita."}' }); return failedSent(); }
      return r.continue();
    });
    await page.route('**/api/workspace/receipt**', async r => { const response = await r.fetch(); receiptDone = true; await r.fulfill({ response }); });
    page.once('dialog', d => void d.accept()); await box().click();
    await getArrived;
    await page.unroute('**/api/workspace/receipt**');
    await verifyButton().click();
    assert.equal(await checkedWithin(true, 3_000), true, '«Verifica sul server»: casella spuntata');
    for (let t = 0; t < 3_000 && await verifyButton().count(); t += 100) await page.waitForTimeout(100);
    assert.equal(await verifyButton().count(), 0, 'riquadro chiuso');
    // Il riquadro, se tornasse, si richiuderebbe alla lettura riuscita dopo: si osserva la pagina per tutto il tempo.
    await page.evaluate(() => { window.__riquadro = false; const seen = () => { if ([...document.querySelectorAll('button')].some(b => b.textContent === 'Verifica sul server')) window.__riquadro = true; }; window.__riquadroObs = new MutationObserver(seen); window.__riquadroObs.observe(document.body, { childList: true, subtree: true }); });
    releaseGet(); await getFailed; await page.waitForTimeout(1_000);
    assert.equal(await page.evaluate(() => { window.__riquadroObs.disconnect(); return window.__riquadro; }), false, 'la rilettura vecchia fallita non riapre il riquadro, neanche per un momento');
    assert.equal(await verifyButton().count(), 0, 'la rilettura vecchia fallita non riapre il riquadro');
    assert.equal(await page.getByText('Accensione salvata sul server, ma la pagina non si è aggiornata').count(), 0, 'nessun messaggio di pagina non aggiornata');
    assert.equal(await toVerify.count(), 0);
    await page.unroute('**/api/workspace');
    await box().click(); await offOnServer();
    log('verifica con la rilettura trattenuta e «Verifica sul server» riuscita nel mezzo: nessun riquadro a pagina aggiornata');
  }
  // 40g (S3). Accensione salvata con la risposta e la ricevuta perse, pagina poi aggiornata (casella spuntata) e spegnimento
  //      riuscito: l'accensione in sospeso si chiude, e la riaccensione al primo clic accende davvero.
  {
    let first = true;
    await page.route('**/api/workspace', async r => { if (r.request().method() !== 'POST' || !first) return r.continue(); first = false; await r.fetch(); await r.abort('connectionreset'); });
    await page.route('**/api/workspace/receipt**', r => r.request().method() === 'GET' ? r.abort('connectionreset') : r.continue());
    page.once('dialog', d => void d.accept()); await box().click();
    await verifyButton().waitFor({ timeout: 5_000 });
    await page.unroute('**/api/workspace/receipt**'); await page.unroute('**/api/workspace');
    await page.getByRole('button', { name: 'Aggiorna dati' }).click();
    assert.equal(await checkedWithin(true, 3_000), true, 'pagina aggiornata: casella spuntata');
    assert.equal(await verifyButton().count(), 1, 'l’accensione resta in sospeso');
    await box().click(); await offOnServer();
    for (let t = 0; t < 3_000 && await verifyButton().count(); t += 100) await page.waitForTimeout(100);
    assert.equal(await verifyButton().count(), 0, 'spegnimento salvato: l’accensione in sospeso si chiude');
    page.once('dialog', d => void d.accept()); await box().click();
    await serverUntil(st => st.state.settings.labelPrint === 'automatica', 'accesa sul server');
    assert.equal(await checkedWithin(true, 3_000), true, 'accesa al primo clic');
    assert.equal(await page.getByText('Operazione già registrata: nessun doppione.').count(), 0);
    await box().click(); await offOnServer();
    log('accensione in sospeso superata dallo spegnimento: si chiude, la riaccensione al primo clic accende');
  }
  // Accensione salvata ma rimasta in sospeso (risposta e verifica automatica perse), poi pagina aggiornata: casella spuntata.
  const pendingOn = async () => {
    let first = true;
    await page.route('**/api/workspace', async r => { if (r.request().method() !== 'POST' || !first) return r.continue(); first = false; await r.fetch(); await r.abort('connectionreset'); });
    let tried; const receiptTried = new Promise(x => { tried = x; });
    await page.route('**/api/workspace/receipt**', r => { if (r.request().method() !== 'GET') return r.continue(); tried(); return r.abort('connectionreset'); });
    page.once('dialog', d => void d.accept()); await box().click();
    await verifyButton().waitFor({ timeout: 5_000 });
    // La verifica automatica della ricevuta è partita ed è fallita: dopo lo sblocco non può più chiudere il riquadro da sola.
    await receiptTried; await page.waitForTimeout(300);
    await page.unroute('**/api/workspace/receipt**'); await page.unroute('**/api/workspace');
    await page.getByRole('button', { name: 'Aggiorna dati' }).click();
    assert.equal(await checkedWithin(true, 3_000), true, 'pagina aggiornata: casella spuntata');
    assert.equal(await verifyButton().count(), 1, 'l’accensione resta in sospeso');
  };
  const onAtFirstClick = async () => {
    page.once('dialog', d => void d.accept()); await box().click();
    await serverUntil(st => st.state.settings.labelPrint === 'automatica', 'accesa al primo clic');
    assert.equal(await checkedWithin(true, 3_000), true, 'accesa al primo clic');
    assert.equal(await page.getByText('Operazione già registrata: nessun doppione.').count(), 0);
    await box().click(); await offOnServer();
  };
  // 40h (S3, rilettura). Spegnimento arrivato al server con la risposta persa e rilettura riuscita: l'accensione in sospeso si chiude.
  {
    await pendingOn();
    // Il messaggio «spenta» di 40g (dura 4,5 s) deve essere sparito: quello che si aspetta qui è dello spegnimento nuovo.
    await page.getByText('Stampa automatica delle etichette spenta').first().waitFor({ state: 'hidden', timeout: 6_000 });
    let first = true;
    await page.route('**/api/workspace', async r => { if (r.request().method() !== 'POST' || !first) return r.continue(); first = false; await r.fetch(); await r.abort('connectionreset'); });
    await box().click();
    await page.getByText('Stampa automatica delle etichette spenta').first().waitFor({ timeout: 5_000 });
    await serverUntil(st => st.state.settings.labelPrint === 'spenta' || st.state.settings.labelPrint === undefined, 'spenta sul server');
    for (let t = 0; t < 3_000 && await verifyButton().count(); t += 100) await page.waitForTimeout(100);
    assert.equal(await verifyButton().count(), 0, 'spegnimento riletto: l’accensione in sospeso si chiude');
    await page.unroute('**/api/workspace');
    await onAtFirstClick();
    log('spegnimento con la risposta persa e la rilettura spenta: l’accensione in sospeso si chiude, la riaccensione al primo clic accende');
  }
  // 40i (S3, «già spenta»). Primo spegnimento salvato ma senza conferma (letture bloccate), secondo clic con le letture
  //      ancora bloccate: 409 «già spenta», l'accensione in sospeso si chiude; poi accesa al primo clic.
  {
    await pendingOn();
    let first = true;
    await page.route('**/api/workspace', async r => {
      if (r.request().method() === 'POST') { if (!first) return r.continue(); first = false; await r.fetch(); return r.abort('connectionreset'); }
      // Risposta d'errore e non connessione interrotta: Chromium ripete da solo un GET interrotto.
      return r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Lettura PROVA non riuscita."}' });
    });
    await box().click();
    await page.getByText(/Spegnimento della stampa automatica non confermato/).first().waitFor({ timeout: 5_000 });
    await serverUntil(st => st.state.settings.labelPrint === 'spenta' || st.state.settings.labelPrint === undefined, 'spenta sul server');
    assert.equal(await verifyButton().count(), 1, 'spegnimento non confermato: l’accensione resta in sospeso');
    await box().click();
    await page.getByText('Stampa automatica delle etichette già spenta').first().waitFor({ timeout: 5_000 });
    for (let t = 0; t < 3_000 && await verifyButton().count(); t += 100) await page.waitForTimeout(100);
    assert.equal(await verifyButton().count(), 0, '«già spenta»: l’accensione in sospeso si chiude');
    await page.unroute('**/api/workspace');
    await page.getByRole('button', { name: 'Aggiorna dati' }).click();
    assert.equal(await checkedWithin(false, 3_000), false);
    await onAtFirstClick();
    log('secondo spegnimento con risposta «già spenta» (409): l’accensione in sospeso si chiude, la riaccensione al primo clic accende');
  }
  // 40j (S1). «Verifica sul server» con la ricevuta trattenuta e «Ripeti» con il POST trattenuto: la ricevuta dice salvata
  //      mentre «Ripeti» è in corso, il POST poi si interrompe: il riquadro resta; «Aggiorna dati» lo chiude con «Salvato».
  {
    await pendingOn();
    let releaseReceipt; const receiptGate = new Promise(x => { releaseReceipt = x; });
    let receiptSeen; const receiptArrived = new Promise(x => { receiptSeen = x; });
    let receiptSent; const receiptDone = new Promise(x => { receiptSent = x; });
    await page.route('**/api/workspace/receipt**', async r => { if (r.request().method() !== 'GET') return r.continue(); receiptSeen(); await receiptGate; const response = await r.fetch(); await r.fulfill({ response }); receiptSent(); });
    let releasePost; const postGate = new Promise(x => { releasePost = x; });
    let postSeen; const postArrived = new Promise(x => { postSeen = x; });
    await page.route('**/api/workspace', async r => { if (r.request().method() !== 'POST') return r.continue(); postSeen(); await postGate; await r.abort('connectionreset'); });
    await verifyButton().click();
    await receiptArrived;
    await page.getByRole('button', { name: 'Ripeti la stessa operazione' }).click();
    await postArrived;
    const reread = page.waitForResponse(r => r.url().endsWith('/api/workspace') && r.request().method() === 'GET' && r.ok());
    releaseReceipt(); await receiptDone; await reread; await page.waitForTimeout(300);
    releasePost();
    await verifyButton().waitFor({ timeout: 3_000 });
    await page.unroute('**/api/workspace'); await page.unroute('**/api/workspace/receipt**');
    await page.getByRole('button', { name: 'Aggiorna dati' }).click();
    for (let t = 0; t < 3_000 && await verifyButton().count(); t += 100) await page.waitForTimeout(100);
    assert.equal(await verifyButton().count(), 0, '«Aggiorna dati»: riquadro chiuso');
    await page.getByText(/^Salvato/).first().waitFor({ timeout: 3_000 });
    assert.equal(await checkedWithin(true, 3_000), true);
    await box().click(); await offOnServer();
    log('verifica salvata mentre «Ripeti» è in corso e poi interrotto: il riquadro resta; «Aggiorna dati» lo chiude con «Salvato»');
  }
  // 40k (S1). Verifica automatica con la ricevuta trattenuta; intanto pagina aggiornata e spegnimento riuscito (l'accensione
  //      in sospeso si chiude). La ricevuta arriva dopo con un errore (503 con JSON, poi connessione interrotta): niente
  //      «Da verificare» nel chip in alto né messaggio d'errore.
  const saveChip = page.locator('.topbar-right [role=status]');
  for (const variant of ['503', 'interrotta']) {
    let first = true;
    await page.route('**/api/workspace', async r => { if (r.request().method() !== 'POST' || !first) return r.continue(); first = false; await r.fetch(); await r.abort('connectionreset'); });
    let releaseReceipt; const receiptGate = new Promise(x => { releaseReceipt = x; });
    let receiptSeen; const receiptArrived = new Promise(x => { receiptSeen = x; });
    let receiptSent; const receiptDone = new Promise(x => { receiptSent = x; });
    await page.route('**/api/workspace/receipt**', async r => { if (r.request().method() !== 'GET') return r.continue(); receiptSeen(); await receiptGate; if (variant === '503') await r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Ricevuta PROVA non disponibile."}' }); else await r.abort('connectionreset'); receiptSent(); });
    page.once('dialog', d => void d.accept()); await box().click();
    await receiptArrived;
    await page.unroute('**/api/workspace');
    await page.getByRole('button', { name: 'Aggiorna dati' }).click();
    assert.equal(await checkedWithin(true, 3_000), true, 'pagina aggiornata: casella spuntata');
    await box().click(); await offOnServer();
    for (let t = 0; t < 3_000 && await verifyButton().count(); t += 100) await page.waitForTimeout(100);
    assert.equal(await verifyButton().count(), 0, 'spegnimento salvato: l’accensione in sospeso si chiude');
    releaseReceipt(); await receiptDone; await page.waitForTimeout(500);
    const noTrace = async () => {
      assert.equal(await toVerify.count(), 0, 'niente «da verificare»');
      assert.match(await saveChip.innerText(), /^Salvato/, `chip in alto «Salvato», non «Da verificare» (${variant})`);
      assert.equal(await page.getByText(/Ricevuta PROVA non disponibile|Verifica dell’operazione sospesa non riuscita|Connessione al server non riuscita/).count(), 0, 'nessun messaggio d’errore della verifica vecchia');
      assert.equal(await verifyButton().count(), 0);
    };
    await noTrace();
    await page.unroute('**/api/workspace/receipt**');
    await page.getByRole('button', { name: 'Aggiorna dati' }).click(); await page.waitForTimeout(500);
    await noTrace();
    log(`ricevuta trattenuta e arrivata con un errore (${variant}) dopo lo spegnimento riuscito: nessuna traccia, chip «Salvato», anche dopo «Aggiorna dati»`);
  }
  // 40l (S1, guardia dopo la ricevuta). Accensione interrotta prima del server; la verifica automatica legge subito la
  //      ricevuta («non salvata») e la risposta resta trattenuta; «Ripeti la stessa operazione» riesce; poi la ricevuta
  //      vecchia arriva: niente «Da verificare» nel chip in alto, nessuna nota, nessun riquadro.
  {
    let first = true;
    await page.route('**/api/workspace', async r => { if (r.request().method() !== 'POST' || !first) return r.continue(); first = false; await r.abort('connectionreset'); });
    let releaseReceipt; const receiptGate = new Promise(x => { releaseReceipt = x; });
    let receiptRead; const receiptFetched = new Promise(x => { receiptRead = x; });
    let receiptSent; const receiptDone = new Promise(x => { receiptSent = x; });
    let held = false;
    await page.route('**/api/workspace/receipt**', async r => { if (r.request().method() !== 'GET' || held) return r.continue(); held = true; const response = await r.fetch(); receiptRead(); await receiptGate; await r.fulfill({ response }); receiptSent(); });
    page.once('dialog', d => void d.accept()); await box().click();
    await receiptFetched;
    await page.getByRole('button', { name: 'Ripeti la stessa operazione' }).click();
    await page.getByText('Stampa automatica delle etichette accesa').first().waitFor({ timeout: 5_000 });
    await serverUntil(st => st.state.settings.labelPrint === 'automatica', 'accesa con «Ripeti»');
    for (let t = 0; t < 3_000 && await verifyButton().count(); t += 100) await page.waitForTimeout(100);
    assert.equal(await verifyButton().count(), 0, '«Ripeti» riuscito: riquadro chiuso');
    releaseReceipt(); await receiptDone; await page.waitForTimeout(500);
    assert.match(await saveChip.innerText(), /^Salvato/, 'ricevuta «non salvata» arrivata dopo «Ripeti»: chip «Salvato», non «Da verificare»');
    assert.equal(await toVerify.count(), 0);
    assert.equal(await verifyButton().count(), 0);
    assert.equal(await checkedWithin(true, 3_000), true);
    await page.unroute('**/api/workspace/receipt**'); await page.unroute('**/api/workspace');
    await box().click(); await offOnServer();
    log('ricevuta «non salvata» letta prima di «Ripeti» e arrivata dopo il suo successo: chip «Salvato», nessuna traccia');
  }
  // 40m (S1, verifica in volo durante «Ripeti»). Accensione interrotta prima del server; la verifica automatica resta
  //      trattenuta e poi risponde 503 mentre il POST di «Ripeti» è trattenuto; il POST poi riesce: subito dopo
  //      «accesa» nessun errore della verifica e chip «Salvato».
  {
    let first = true;
    let releasePost; const postGate = new Promise(x => { releasePost = x; });
    let postSeen; const postArrived = new Promise(x => { postSeen = x; });
    await page.route('**/api/workspace', async r => { if (r.request().method() !== 'POST') return r.continue(); if (first) { first = false; return r.abort('connectionreset'); } postSeen(); await postGate; await r.continue(); });
    let releaseReceipt; const receiptGate = new Promise(x => { releaseReceipt = x; });
    let receiptSeen; const receiptArrived = new Promise(x => { receiptSeen = x; });
    let receiptSent; const receiptDone = new Promise(x => { receiptSent = x; });
    let held = false;
    await page.route('**/api/workspace/receipt**', async r => { if (r.request().method() !== 'GET' || held) return r.continue(); held = true; receiptSeen(); await receiptGate; await r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Ricevuta PROVA non disponibile."}' }); receiptSent(); });
    page.once('dialog', d => void d.accept()); await box().click();
    await receiptArrived;
    await page.getByRole('button', { name: 'Ripeti la stessa operazione' }).click();
    await postArrived;
    releaseReceipt(); await receiptDone; await page.waitForTimeout(300);
    releasePost();
    await page.getByText('Stampa automatica delle etichette accesa').first().waitFor({ timeout: 5_000 });
    assert.equal(await page.getByText('Ricevuta PROVA non disponibile').count(), 0, 'verifica fallita durante «Ripeti» riuscito: nessun errore');
    assert.match(await saveChip.innerText(), /^Salvato/, 'chip in alto «Salvato»');
    await serverUntil(st => st.state.settings.labelPrint === 'automatica', 'accesa con «Ripeti»');
    await page.unroute('**/api/workspace/receipt**'); await page.unroute('**/api/workspace');
    assert.equal(await checkedWithin(true, 3_000), true);
    await box().click(); await offOnServer();
    log('verifica in 503 mentre «Ripeti» è in corso, poi «Ripeti» riuscito: nessun errore, chip «Salvato»');
  }
  // 42. Una lettura partita prima dello spegnimento e arrivata dopo non riaccende la casella.
  page.once('dialog', d => void d.accept()); await box().click();
  await page.getByText('Stampa automatica delle etichette accesa').first().waitFor();
  let fetched; const gotOld = new Promise(x => { fetched = x; });
  let release; const gate = new Promise(x => { release = x; });
  let delivered; const arrived = new Promise(x => { delivered = x; });
  let heldGet = true;
  await page.route('**/api/workspace', async r => { if (r.request().method() !== 'GET' || !heldGet) return r.continue(); heldGet = false; const response = await r.fetch(); fetched(); await gate; await r.fulfill({ response }); delivered(); });
  await page.getByRole('button', { name: 'Aggiorna dati' }).click();
  await gotOld;
  await box().click();
  await page.getByText('Stampa automatica delle etichette spenta').first().waitFor();
  assert.equal(await box().isChecked(), false);
  release(); await arrived; await page.waitForTimeout(500);
  assert.equal(await box().isChecked(), false, 'la risposta vecchia non riaccende la casella');
  assert.equal((await api()).state.settings.labelPrint, undefined);
  await page.unroute('**/api/workspace');
  log('lettura vecchia arrivata dopo lo spegnimento: scartata, la casella resta spenta');
}

// Scenario 7 in the UI: A 200 closes, unknown code refused, B starts from zero.
await page.goto(base + '/#production'); await page.getByRole('button', { name: 'Nuova lavorazione' }).first().click();
await dialog().getByRole('button', { name: 'Usa fotocamera' }).click();
await dialog().getByText(/non è supportata|Fotocamera non disponibile|Permission|denied/i).first().waitFor();
log('fotocamera non supportata o negata: messaggio chiaro, inserimento con lettore/tastiera disponibile');
await dialog().getByPlaceholder('Codice dell’etichetta').fill('99999');
await dialog().getByText('Codice non presente nel catalogo').waitFor();
assert.equal(await dialog().getByRole('button', { name: 'Conferma e avvia' }).isDisabled(), true);
await dialog().getByPlaceholder('Codice dell’etichetta').fill('00123');
await dialog().getByText(/^Codice 00123/).waitFor();
await dialog().getByText('Etichetta: PROVA CORNETTI · CORNETTO PROVA.nlbl.').waitFor();
// Lot = production day AAMMGG, expiry = +12 months: shown before starting, nothing to type.
const romeDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const autoLot = romeDay.slice(2).replaceAll('-', '');
await dialog().locator('.auto-lot').getByText(autoLot).waitFor(); await dialog().locator('.carton-label').waitFor();
assert.ok((await dialog().locator('.auto-lot').boundingBox()).height > 40, 'lot and expiry box fully visible inside the dialog');
await dialog().getByLabel('Operatore').fill('Operatore prova');
await dialog().getByLabel(/^IDENT\./).fill('63/1');
// Lotto scritto a mano (27/11/2026): solo una data vera AAMMGG; una data diversa da oggi chiede conferma.
const versionBeforeLot = (await api()).version;
await dialog().getByText('Lotto o scadenza diversi').click();
const lotInput = dialog().locator('input[name=lotCode]');
await lotInput.fill('L-PROVA');
await dialog().getByRole('button', { name: 'Conferma e avvia' }).click();
await dialog().getByRole('alert').filter({ hasText: 'Il lotto deve essere la data di produzione, 6 cifre: AAMMGG, es. 261127' }).waitFor();
assert.equal(await dialog().getByLabel('Operatore').inputValue(), 'Operatore prova', 'dati inseriti conservati dopo l’errore sul lotto');
const otherLot = autoLot === '250101' ? '250102' : '250101';
await lotInput.fill(otherLot);
{ const d = `${otherLot.slice(4, 6)}/${otherLot.slice(2, 4)}/${2001 + Number(otherLot.slice(0, 2))}`; await dialog().locator('.auto-lot').getByText(d).waitFor(); } // scadenza dalla data del lotto, come sul server
const asked = new Promise(resolve => page.once('dialog', async d => { const text = d.message(); await d.dismiss(); resolve(text); }));
await dialog().getByRole('button', { name: 'Conferma e avvia' }).click();
assert.match(await asked, new RegExp(`Il lotto ${otherLot} .*non quella di oggi \\(${autoLot}\\)`));
await page.waitForTimeout(300);
assert.equal(await dialog().getByRole('alert').count(), 0, 'lotto corretto e conferma annullata: non resta l’errore vecchio');
assert.equal((await api()).version, versionBeforeLot, 'lotto non valido o conferma rifiutata: nessuna lavorazione avviata');
await lotInput.fill('');
log('lotto a mano: formato sbagliato rifiutato con messaggio chiaro, data diversa da oggi con richiesta di conferma');
await dialog().getByRole('button', { name: 'Conferma e avvia' }).click(); await dialog().waitFor({ state: 'detached' });
// IDENT. scritto all'avvio e cambiato durante la lavorazione, senza fermarla (Teo, 28/11/2026).
const facts = page.locator('.station-facts');
await facts.getByText('63/1').waitFor();
await facts.getByRole('button', { name: 'Cambia' }).click();
await dialog().getByLabel('Nuovo IDENT.').fill('72'); await dialog().getByRole('button', { name: 'Conferma e salva' }).click(); await dialog().waitFor({ state: 'detached' });
await facts.getByText('72').waitFor();
{ const run = (await api()).state.sessions.find(x => x.status === 'active'); assert.equal(run.ident, '72'); assert.deepEqual(run.identChanges.map(c => [c.from, c.to]), [['63/1', '72']]); }
log('IDENT. scritto all’avvio e cambiato durante la lavorazione, salvato con lo storico del cambio');
await page.getByRole('button', { name: 'Aggiungi cartoni' }).click(); await dialog().getByLabel('Cartoni da aggiungere').fill('200');
await dialog().getByRole('button', { name: 'Conferma e salva' }).click(); await dialog().waitFor({ state: 'detached' });
await page.getByRole('button', { name: 'Chiudi / salva lavorazione' }).click(); await dialog().getByRole('checkbox').check();
await dialog().getByRole('button', { name: 'Salva lavorazione' }).click(); await dialog().waitFor({ state: 'detached' });
await page.locator('tr', { hasText: autoLot }).first().waitFor();
const daySheet = page.locator('#produzione-del-giorno');
await daySheet.getByText('Confermata alle').first().waitFor();
const sheetText = await daySheet.innerText();
assert.match(sheetText, /Cartoni confermati\s+200/); assert.match(sheetText, /Totale giorno\s+1\s+200/);
s = await api(); assert.equal(s.state.sessions[0].cartons, 200); assert.equal(s.state.sessions[0].lotCode, autoLot);
const produced = s.state.lots.find(l => l.id === s.state.sessions[0].loadedLotId); assert.equal(produced.code, autoLot); assert.equal(produced.quantity, 200, 'good cartons loaded at the close');
log('lavorazione 200 cartoni: lotto automatico ' + autoLot + ', chiusura con carico di 200 a magazzino, scheda del giorno con totale');

// Administration corrects the cartons with a mandatory reason: recorded, visible, stock follows.
await daySheet.getByRole('button', { name: 'Correggi cartoni' }).first().click();
await dialog().getByLabel('Cartoni da aggiungere o togliere').fill('-2'); await dialog().getByLabel('Responsabile').fill('Ufficio prova');
await dialog().getByRole('checkbox').check(); await dialog().getByRole('button', { name: 'Registra la correzione' }).click();
await dialog().getByLabel('Causale').evaluate(el => el.validity.valueMissing).then(missing => assert.ok(missing, 'reason required'));
await dialog().getByLabel('Causale').fill('Due cartoni rotti trovati in cella'); await dialog().getByRole('button', { name: 'Registra la correzione' }).click(); await dialog().waitFor({ state: 'detached' });
await page.locator('.corrections-panel').getByText('Due cartoni rotti trovati in cella').waitFor();
s = await api(); assert.equal(s.state.sessions[0].cartons, 198); assert.equal(s.state.lots.find(l => l.id === s.state.sessions[0].loadedLotId).quantity, 198);
log('correzione −2 cartoni con causale: registro correzioni, lavorazione e magazzino aggiornati');
await page.screenshot({ path: `${out}/produzione-desktop.png`, fullPage: true });

// Global search: Ctrl K, find the lot, open it in the stock list.
await page.keyboard.press('Control+k'); await page.locator('[cmdk-input]').fill('LOT-PROVA');
await page.keyboard.press('Enter'); await page.locator('tr', { hasText: 'LOT-PROVA-1' }).first().waitFor();
log('ricerca globale (Ctrl K): trova il lotto e apre la giacenza filtrata');

// History search and settings.
await page.goto(base + '/#history'); await page.getByLabel('Cerca nello storico').fill('Riconto di prova'); await page.getByText('Riconto di prova').first().waitFor();
await page.goto(base + '/#settings'); await page.getByRole('heading', { name: 'Backup completo' }).waitFor(); await page.getByRole('heading', { name: 'Dispositivi del conta-cartoni' }).waitFor();
log('storico con ricerca e pagina Configurazione con backup e dispositivi');

// History by day and type: today has the operations above, yesterday none; the filters combine.
await page.goto(base + '/#history'); await page.getByLabel('Cerca nello storico').fill('');
await page.getByRole('button', { name: 'Oggi', exact: true }).click(); await page.locator('.history-day-head').first().waitFor();
assert.match(await page.locator('.history-day-head').first().innerText(), /^Oggi/);
await page.getByRole('button', { name: 'Giorno precedente' }).click(); await page.getByText(/Nessuna operazione il /).waitFor();
await page.getByRole('button', { name: 'Tutti i giorni' }).click();
await page.getByRole('group', { name: 'Tipo di operazione' }).getByRole('button', { name: 'Catalogo' }).click();
await page.locator('.timeline-item').first().waitFor(); assert.ok((await page.locator('.timeline-item small').allInnerTexts()).every(t => t.includes('Catalogo')));
log('storico per giorno (oggi, giorno precedente, tutti) e per tipo di operazione');

// Side menu: hidden on request, remembered after a reload, shown again.
await page.getByRole('button', { name: 'Nascondi il menu laterale' }).click(); await page.waitForTimeout(300);
assert.equal(await page.locator('#menu-laterale').isVisible(), false);
await page.reload(); await page.getByRole('button', { name: 'Mostra il menu laterale' }).click(); await page.waitForTimeout(300);
assert.equal(await page.locator('#menu-laterale').isVisible(), true);
log('menu laterale a tendina: nascosto, ricordato dopo la ricarica, riaperto');

// The line's button closes the run: a device (fake bridge) closes it, the open page shows it by itself.
const deviceRes = await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'create', name: 'PC linea prova' }) });
const device = await deviceRes.json(); assert.ok(device.token, 'device created');
await page.goto(base + '/#production'); await page.reload();
await page.getByRole('button', { name: 'Nuova lavorazione' }).first().click();
await dialog().getByPlaceholder('Codice dell’etichetta').fill('00123'); await dialog().getByText(/^Codice 00123/).waitFor();
await dialog().getByLabel('Operatore').fill('Operatore prova');
await dialog().getByLabel(/^IDENT\./).fill('63/1');
assert.equal(await dialog().locator('input[name=counting][value=device]').isChecked(), true, 'with a bridge the counting comes from the line by default');
// Ponte che non risponde (nessun segnale ancora): avviso prima di confermare, solo con le fotocellule; non blocca l'avvio.
const startWarn = dialog().getByRole('alert').filter({ hasText: 'Il ponte non risponde: i cartoni non verranno contati finché non compare «Ponte agganciato». Avvia la linea solo dopo.' });
await startWarn.waitFor();
await dialog().locator('input[name=counting][value=manual]').check();
assert.equal(await startWarn.count(), 0, 'conteggio manuale: nessun avviso del ponte');
await dialog().locator('input[name=counting][value=device]').check();
await startWarn.waitFor();
assert.equal(await dialog().getByRole('button', { name: 'Conferma e avvia' }).isEnabled(), true, 'l’avviso non blocca l’avvio');
log('avvio con le fotocellule e ponte che non risponde: avviso prima di confermare, non blocca');
// Scelta del conteggio controllata. Con la finestra aperta, «Nuova lavorazione» dalla ricerca (Ctrl K) non la riapre:
// resta «Manuale», senza avviso.
await dialog().locator('input[name=counting][value=manual]').check();
await page.keyboard.press('Control+k'); await page.locator('[cmdk-input]').fill('Nuova lavorazione'); await page.keyboard.press('Enter');
await page.locator('[cmdk-input]').waitFor({ state: 'detached' });
assert.equal(await dialog().locator('input[name=counting][value=manual]').isChecked(), true, 'ricerca con la finestra aperta: resta «Manuale»');
assert.equal(await dialog().locator('input[name=counting][value=device]').isChecked(), false);
assert.equal(await startWarn.count(), 0, 'ricerca con la finestra aperta: nessun avviso');
// «Manuale», «Indietro» e riapertura tornano alle fotocellule, con l'avviso.
await dialog().getByRole('button', { name: 'Indietro' }).click(); await dialog().waitFor({ state: 'detached' });
await page.getByRole('button', { name: 'Nuova lavorazione' }).first().click();
assert.equal(await dialog().locator('input[name=counting][value=device]').isChecked(), true, 'riaperta: fotocellule scelte');
assert.equal(await dialog().locator('input[name=counting][value=manual]').isChecked(), false);
await dialog().locator('input[name=counting][value=device]').check();
await startWarn.waitFor();
// Il ponte risponde (un segnale): l'avviso sparisce alla lettura dopo.
const hbStart = await fetch(base + '/api/devices/production', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + device.token }, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.0.0', queueLength: 0, plc: { reachable: true, lastReadAt: new Date().toISOString() }, session: null }) });
assert.equal(hbStart.status, 200, await hbStart.text());
await startWarn.waitFor({ state: 'detached', timeout: 15_000 });
log('scelta del conteggio controllata dopo la riapertura; avviso tolto quando il ponte risponde');
// Ponte vivo e pagina ricaricata: aprendo la finestra di avvio l'avviso non deve mai comparire, nemmeno per un attimo.
await dialog().getByRole('button', { name: 'Indietro' }).click(); await dialog().waitFor({ state: 'detached' });
const hbFresh = await fetch(base + '/api/devices/production', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + device.token }, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.0.0', queueLength: 0, plc: { reachable: true, lastReadAt: new Date().toISOString() }, session: null }) });
assert.equal(hbFresh.status, 200, await hbFresh.text());
await page.reload();
await page.evaluate(() => { window.__flashWarn = 0; new MutationObserver(() => { if (document.body.innerText.includes('Il ponte non risponde: i cartoni')) window.__flashWarn++; }).observe(document.body, { childList: true, subtree: true, characterData: true }); });
await page.getByRole('button', { name: 'Nuova lavorazione' }).first().click();
await page.waitForTimeout(12_000);
assert.equal(await page.evaluate(() => window.__flashWarn), 0, 'ponte vivo: nessun lampo dell’avviso all’apertura');
assert.equal(await startWarn.count(), 0);
log('ponte vivo: nessun lampo dell’avviso nei 12 s dopo l’apertura della finestra di avvio');
// Letture del ponte che non arrivano: niente avviso nei primi secondi, poi compare entro 12 s dall'apertura.
await dialog().getByRole('button', { name: 'Indietro' }).click(); await dialog().waitFor({ state: 'detached' });
await page.route('**/api/workspace/live', r => r.abort());
await page.reload();
await page.getByRole('button', { name: 'Nuova lavorazione' }).first().click();
const openedGrace = Date.now();
await page.waitForTimeout(5_000);
assert.equal(await startWarn.count(), 0, 'letture non arrivate: niente avviso a 5 s');
await startWarn.waitFor({ timeout: Math.max(1_000, 12_000 - (Date.now() - openedGrace)) });
await page.unroute('**/api/workspace/live');
log('letture del ponte non arrivate: niente avviso a 5 s, avviso entro 12 s dall’apertura');
await dialog().getByPlaceholder('Codice dell’etichetta').fill('00123'); await dialog().getByText(/^Codice 00123/).waitFor();
await dialog().getByLabel('Operatore').fill('Operatore prova');
await dialog().getByLabel(/^IDENT\./).fill('63/1');
await dialog().getByRole('button', { name: 'Conferma e avvia' }).click(); await dialog().waitFor({ state: 'detached' });
const runId = (await api()).state.sessions.find(x => x.status === 'active').id;
// Live count: the bridge heartbeat shows the cartons read so far, without any click.
const beat = await fetch(base + '/api/devices/production', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + device.token }, body: JSON.stringify({ eventId: 'hb_' + crypto.randomUUID(), type: 'heartbeat', at: new Date().toISOString(), bridgeVersion: '1.0.0', queueLength: 0, plc: { reachable: true, lastReadAt: new Date().toISOString() }, session: { id: runId, cartons: 12 } }) });
assert.equal(beat.status, 200, await beat.text());
await page.locator('.counter-number', { hasText: /^12 cartoni letti dalle fotocellule/ }).waitFor({ timeout: 15_000 });
await page.getByText(/Ponte agganciato · aggiornato \d+ s fa/).waitFor();
log('conteggio dal vivo: 12 cartoni letti dal ponte mostrati da soli, ponte agganciato');
const lineClose = await fetch(base + '/api/devices/production', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + device.token }, body: JSON.stringify({ eventId: 'evt_smoke_1', type: 'session.close', sessionId: runId, closeRequestId: 'req_smoke_1', counterStart: 0, counterEnd: 54, cartons: 54, closedAt: new Date().toISOString() }) });
assert.equal(lineClose.status, 200, await lineClose.text());
await page.getByText(/chiusa dal contapezzi: 54 cartoni/).waitFor({ timeout: 40_000 }); // nobody clicked anything on the page
s = await api(); const lineRun = s.state.sessions.find(x => x.id === runId);
assert.equal(lineRun.status, 'closed'); assert.equal(s.state.lots.find(l => l.id === lineRun.loadedLotId).quantity >= 54, true);
await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'revoke', id: device.device.id }) });
log('pulsante della linea: lavorazione chiusa dal contapezzi, carico automatico, avviso nella pagina senza clic');

// Passo 2 «da produrre» (Teo, 02/12/2026 e 03/12/2026): ordine oltre il disponibile salvato con la scelta obbligatoria,
// fase «In attesa di produzione», colonna «Da produrre»; l'entrata della merce lo assegna da sola e il registro lo dice.
{
  const post = async action => {
    for (let attempt = 0; ; attempt++) {
      const { version } = await api();
      const r = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'smoke-dp-' + crypto.randomUUID() }) });
      if (r.status === 409 && attempt < 3) continue;
      assert.equal(r.status, 200, await r.text()); return;
    }
  };
  await post({ type: 'product.add', product: { code: 'DP001', name: 'Treccia da produrre PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  await page.goto(base + '/#orders'); await page.reload(); await page.getByText('Archivio connesso').first().waitFor();
  await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
  const d = dialog();
  // Con l'anagrafica piena il cliente scritto a mano si sceglie con «scrivilo a mano».
  const manual = d.getByRole('button', { name: 'Cliente non in anagrafica: scrivilo a mano' });
  await manual.or(d.getByLabel('Cliente (scritto a mano)')).first().waitFor();
  if (await manual.count()) await manual.dispatchEvent('click'); // l'elenco aperto copre il pulsante
  await d.getByLabel('Cliente (scritto a mano)').fill('Bar da produrre PROVA');
  await d.getByRole('radio', { name: 'Ritira il cliente (a suo carico)' }).check({ force: true });
  await d.locator('.order-row select').first().selectOption({ label: 'DP001 · Treccia da produrre PROVA · niente disponibile: da produrre' });
  await d.getByLabel('Quantità da prenotare').fill('4');
  await d.locator('.fefo-plan').getByText(/Disponibili 0 CRT: 4 CRT da produrre/).waitFor();
  const choice = d.getByRole('group', { name: /Una parte è da produrre/ });
  assert.equal(await choice.getByRole('radio', { name: 'Parte subito quello che c’è' }).isChecked(), false, 'niente proposto');
  assert.equal(await choice.getByRole('radio', { name: /Aspetta tutto/ }).isChecked(), false, 'niente proposto');
  const v0 = (await api()).version;
  await d.getByRole('button', { name: 'Conferma e prenota' }).click(); await page.waitForTimeout(400);
  assert.equal(await d.count(), 1, 'senza la scelta la finestra resta aperta'); assert.equal((await api()).version, v0, 'senza la scelta niente salvato');
  await choice.getByRole('radio', { name: /Aspetta tutto/ }).check({ force: true });
  await d.getByRole('button', { name: 'Conferma e prenota' }).click(); await d.waitFor({ state: 'detached' });
  let o = (await api()).state.orders.find(x => x.customer === 'Bar da produrre PROVA');
  assert.deepEqual([o.lines.length, o.toProduce[0].quantity, o.waitAll], [0, 4, true]);
  await page.locator('.orders-stages').getByRole('button', { name: /In attesa di produzione/ }).click();
  const card = page.locator('article.oc', { hasText: `Ordine ${o.id.slice(0, 8).toUpperCase()}` });
  await card.locator('.chip', { hasText: 'In attesa di produzione' }).waitFor();
  await card.getByText('Il cliente aspetta tutto.').waitFor();
  await card.locator('.oc-counts', { hasText: 'da produrre 4' }).waitFor();
  assert.equal(await card.getByRole('button', { name: 'Conferma il carico' }).count(), 0, 'niente da preparare');
  await card.screenshot({ path: `${out}/ordine-in-attesa-di-produzione.png` });
  // Colonna «Da produrre» nel riquadro «Ordini e disponibilità».
  await page.goto(base + '/#production');
  const demandRow = page.locator('.demand-row', { hasText: 'DP001' });
  assert.match(await demandRow.locator('td[data-label="Da produrre"]').innerText(), /^4 CRT/);
  // Entra la merce: l'ordine la prende da solo nello stesso evento, il registro lo scrive.
  await post({ type: 'lot.receive', lot: { productId: o.toProduce[0].productId, code: '261206', expiry: '2099-12-06', area: 'Area A', quantity: 10 } });
  o = (await api()).state.orders.find(x => x.id === o.id);
  assert.equal(o.toProduce, undefined); assert.equal(o.lines[0].quantity, 4); assert.equal(o.log[0].cause, 'lot.receive');
  await page.goto(base + '/#orders'); await page.reload(); await page.getByText('Archivio connesso').first().waitFor();
  const card2 = page.locator('article.oc', { hasText: `Ordine ${o.id.slice(0, 8).toUpperCase()}` });
  await card2.getByText(/Registro dell’ordine/).click();
  await card2.getByText(/assegnati 4 CRT DP001 lotto 261206 \(Area A\) · entrata/).waitFor();
  await card2.getByRole('button', { name: 'Conferma il carico' }).waitFor();
  await card2.screenshot({ path: `${out}/ordine-da-produrre-assegnato.png` });
  log('da produrre: ordine oltre il disponibile con la scelta obbligatoria, in attesa di produzione, colonna nel riquadro, assegnazione da sola all’entrata con il registro');
}

// Codice del foglio, strada «arrivata dopo la stampa» (UI-1, revisione del 07/12/2026): 18 CRT, ordine di 30 «Parte
// subito» (18 prenotati, 12 da produrre), foglio stampato, entrano 5 CRT che l'ordine prende da solo; nel pronto il
// codice del foglio mostra le righe arrivate dopo e il pronto le lascia fuori con il motivo «dopo». La finestra non
// deve rompersi (prima andava in errore e cadeva tutta la pagina).
{
  const post = async action => {
    for (let attempt = 0; ; attempt++) {
      const { version } = await api();
      const r = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'smoke-after-' + crypto.randomUUID() }) });
      if (r.status === 409 && attempt < 3) continue;
      assert.equal(r.status, 200, await r.text()); return;
    }
  };
  await post({ type: 'product.add', product: { code: 'DP002', name: 'Girella foglio PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const productId = (await api()).state.products.find(p => p.code === 'DP002').id;
  await post({ type: 'lot.receive', lot: { productId, code: '261201', expiry: '2099-12-01', area: 'Area A', quantity: 18 } });
  await post({ type: 'order.create', order: { customer: 'Bar foglio PROVA', delivery: 'ritira', waitAll: false, lines: [{ productId, quantity: 30 }] } });
  let o = (await api()).state.orders.find(x => x.customer === 'Bar foglio PROVA');
  assert.deepEqual([o.lines.map(l => l.quantity), o.toProduce[0].quantity, o.waitAll], [[18], 12, false]);
  await page.goto(base + '/#orders'); await page.reload(); await page.getByText('Archivio connesso').first().waitFor();
  await page.locator('.orders-stages').getByRole('button', { name: /Da completare/ }).click();
  const card = page.locator('article.oc', { hasText: `Ordine ${o.id.slice(0, 8).toUpperCase()}` });
  await page.evaluate(() => { window.__afterPrints = 0; window.print = () => { window.__afterPrints++; }; });
  await card.getByRole('button', { name: 'Foglio di preparazione' }).click();
  await page.waitForFunction(() => window.__afterPrints === 1);
  const code = (await page.locator('.pick-print').textContent()).match(/Codice foglio ([0-9A-Z]{4})/)[1];
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.locator('.pick-print').waitFor({ state: 'detached' });
  await post({ type: 'lot.receive', lot: { productId, code: '261207', expiry: '2099-12-07', area: 'Area A', quantity: 5 } });
  o = (await api()).state.orders.find(x => x.id === o.id);
  assert.deepEqual([o.lines.map(l => l.quantity), o.toProduce[0].quantity], [[18, 5], 7], 'i 5 CRT entrati vanno da soli all’ordine');
  await page.reload(); await page.getByText('Archivio connesso').first().waitFor();
  await card.getByRole('button', { name: 'Conferma il carico' }).click();
  await dialog().locator('input[name="sheetCode"]').fill(code);
  const after = dialog().getByRole('status').filter({ hasText: 'Dopo la stampa sono arrivati:' });
  await after.waitFor();
  assert.match(await after.innerText(), /DP002 lotto 261207 · \+5 CRT/);
  await dialog().screenshot({ path: `${out}/pronto-arrivati-dopo-la-stampa.png` });
  await dialog().getByRole('button', { name: /Pronto come da foglio stampato/ }).click(); await dialog().waitFor({ state: 'detached' });
  o = (await api()).state.orders.find(x => x.id === o.id);
  const lots = (await api()).state.lots;
  assert.equal(o.status, 'prepared');
  assert.deepEqual(o.prepared.lines.map(l => [lots.find(x => x.id === l.lotId).code, l.quantity, l.open, l.reason ?? '']), [['261201', 18, 18, ''], ['261207', 0, 5, 'dopo']]);
  log('codice del foglio: righe arrivate dopo la stampa mostrate, pronto come da foglio con il motivo «dopo»');
}

// G2-2: un dispositivo attivo durante la prova, così Configurazione leggerebbe /api/workspace/live fuori dalla prova
// (controllo dopo l'uscita): il contatore delle letture dal vivo della prova può scattare.
const liveDevice = await (await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'create', name: 'PC prova G2-2' }) })).json();
assert.ok(liveDevice.token, 'dispositivo di prova creato');
await page.reload(); await page.getByText('Archivio connesso').first().waitFor();
// Trial mode: sample week, simulated counter, close without stock change, nothing sent to the server.
const versionBefore = (await api()).version; let trialPosts = 0;
const countPosts = r => { if (r.method() === 'POST' && r.url().includes('/api/')) trialPosts++; }; page.on('request', countPosts);
// G2-2: in prova nemmeno le letture dal vivo del ponte.
let trialLive = 0; const countLive = r => { if (new URL(r.url()).pathname === '/api/workspace/live') trialLive++; }; page.on('request', countLive);
await page.getByRole('button', { name: 'Modalità prova' }).click(); await page.getByText('Prova della linea').waitFor();
const cartons = async () => Number((await page.locator('.counter-number').innerText()).match(/\d+/)[0]);
const startCount = await cartons();
await page.getByRole('button', { name: 'Avvia contatore simulato' }).click(); await page.waitForTimeout(11_500);
await page.getByRole('button', { name: 'Ferma contatore' }).click(); await page.waitForTimeout(200);
assert.ok(await cartons() >= startCount + 10, 'il contatore simulato registra i cartoni');
await page.getByRole('button', { name: 'Chiudi / salva lavorazione' }).click();
await dialog().getByRole('checkbox').check(); await dialog().getByRole('button', { name: 'Salva lavorazione' }).click();
await page.getByText('solo in prova, nulla salvato').waitFor();
await page.goto(base + '/#history'); await page.getByText('operazioni di prova', { exact: false }).first().waitFor();
await page.getByRole('button', { name: 'Giorno precedente' }).click();
await page.getByRole('group', { name: 'Tipo di operazione' }).getByRole('button', { name: 'Produzione' }).click();
assert.match(await page.locator('.history-day-head').first().innerText(), /^Ieri/);
await page.screenshot({ path: `${out}/storico-prova.png` });
// In prova: «Stampa fogli di oggi, domani e senza data» stampa l'ordine di prova senza data, che ritira il cliente; la seconda volta chiede se ristampare.
await page.goto(base + '/#orders');
await page.evaluate(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
await page.getByRole('button', { name: 'Stampa fogli di oggi, domani e senza data' }).click();
await page.waitForFunction(() => window.__prints === 1);
assert.match(await page.locator('.pick-print').textContent(), /Ditta individuale PROVA Mario Esempio.*COPIA CELLA.*RITIRA IL CLIENTE.*Senza data.*COPIA UFFICIO/s);
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
await page.locator('.pick-print').waitFor({ state: 'detached' });
let againMessage = '';
page.once('dialog', d => { againMessage = d.message(); void d.dismiss(); });
await page.getByRole('button', { name: 'Stampa fogli di oggi, domani e senza data' }).click();
await page.waitForTimeout(300);
assert.match(againMessage, /già il foglio mandato in stampa/);
assert.equal(await page.evaluate(() => window.__prints), 1, 'annullando la ristampa non si stampa niente');
log('modalità prova: fogli di oggi, domani e senza data stampati, ristampa solo su richiesta');
await page.evaluate(() => { location.hash = '#settings'; }); await page.locator('.trial-card').waitFor(); await page.waitForTimeout(7_000);
page.off('request', countLive);
assert.equal(trialLive, 0, 'nessuna lettura dal vivo (/api/workspace/live) durante la prova, anche in Configurazione con un dispositivo attivo');
await page.getByRole('button', { name: 'Esci dalla prova' }).first().click(); await page.getByText('Archivio connesso').first().waitFor();
page.off('request', countPosts);
assert.equal(trialPosts, 0, 'nessuna scrittura verso il server durante la prova'); assert.equal((await api()).version, versionBefore);
let outLive = 0; const countOut = r => { if (new URL(r.url()).pathname === '/api/workspace/live') outLive++; }; page.on('request', countOut);
await page.goto(base + '/#settings'); await page.reload(); await page.locator('.trial-card').waitFor();
for (let i = 0; i < 40 && outLive === 0; i++) await page.waitForTimeout(250);
page.off('request', countOut);
assert.ok(outLive > 0, 'fuori prova la stessa Configurazione legge /api/workspace/live: il contatore della prova poteva scattare');
await fetch(base + '/api/devices', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ op: 'revoke', id: liveDevice.device.id }) });
await page.reload(); await page.getByText('Archivio connesso').first().waitFor();
log('modalità prova: settimana di esempio, contatore simulato, chiusura, storico di ieri, nessun dato inviato; nessuna lettura dal vivo in prova, anche in Configurazione con un dispositivo attivo (fuori prova sì)');

// Typography rule and layout at three widths.
const sizes = { telefono: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, desktop: { width: 1440, height: 900 } };
for (const mode of ['archivio', 'prova']) {
if (mode === 'prova') {
  await page.setViewportSize(sizes.desktop); await page.goto(base + '/#settings'); await page.getByRole('button', { name: 'Attiva la modalità prova' }).click(); await page.locator('.trial-banner').waitFor();
  // In prova il catalogo delle etichette non si importa (i nomi veri dei modelli non finiscono nel browser).
  await page.goto(base + '/#settings');
  const labelsSection = page.getByRole('region', { name: 'Modelli di etichetta' });
  await labelsSection.getByText('In modalità prova il catalogo delle etichette non si importa').waitFor();
  assert.equal(await labelsSection.locator('input[type=file]').count(), 0, 'nessun import in prova');
}
for (const [label, viewport] of Object.entries(sizes)) {
  await page.setViewportSize(viewport);
  for (const view of ['overview', 'inventory', 'production', 'orders', 'calendar', 'loads', 'customers', 'history', 'settings']) {
    await page.goto(base + '/#' + view); await page.waitForTimeout(250);
    // Le transizioni CSS finite prima di misurare: a metà del passaggio di colore di una voce del menu (140 ms) il fondo è
    // semitrasparente e il controllo lo leggeva come chiaro («Produzione» e «Magazzino» bianchi su chiaro, falso allarme).
    await page.waitForFunction(() => document.getAnimations().every(a => !(a instanceof CSSTransition) || a.playState !== 'running'));
    const report = await page.evaluate(() => {
      const bad = []; const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
      const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
      const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const seen = new Set();
      while (walker.nextNode()) {
        const el = walker.currentNode.parentElement; if (!el || seen.has(el) || !walker.currentNode.textContent.trim()) continue; seen.add(el);
        const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none' || el.closest('svg')) continue;
        const dark = isDark(bgOf(el)); const color = st.color;
        const okColor = dark ? color === 'rgb(255, 255, 255)' : color === 'rgb(0, 0, 0)';
        if (st.fontWeight !== '400' || !okColor) bad.push(`${el.tagName.toLowerCase()}.${el.className} «${walker.currentNode.textContent.trim().slice(0, 30)}» ${color} w${st.fontWeight} su ${dark ? 'scuro' : 'chiaro'}`);
      }
      const small = [...document.querySelectorAll('button, a.button')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 34; }).map(b => (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 30));
      return { overflow, bad: bad.slice(0, 8), badCount: bad.length, small: small.slice(0, 6) };
    });
    if (report.overflow || report.badCount || report.small.length) console.log('!', mode, label, view, JSON.stringify(report));
  }
  await page.goto(base + '/#inventory'); await page.screenshot({ path: `${out}/magazzino-${mode}-${label}.png`, fullPage: false });
}
}
log('controllo tipografia, larghezza e altezza pulsanti eseguito su telefono, tablet e desktop, anche in modalità prova');
assert.deepEqual(errors.filter(e => !/Failed to load resource|ERR_CONNECTION_RESET|ERR_TIMED_OUT|net::/.test(e)), [], 'no runtime errors');
await browser.close();
console.log('UI SMOKE SUPERATO');
