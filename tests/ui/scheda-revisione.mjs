/**
 * Revisione del PC reparto sulla scheda TeamSystem (PR #69, 14/12/2026 20:12), COL SERVER VERO: gestionale di prova
 * acceso, archivio di prova VUOTO, solo dati «PROVA» scritti con le API locali. Non usa la modalità prova (dove la finestra
 * si smonta e il difetto UI-1 non si vede). Controlla a video:
 * - UI-1: «Lotto preso diverso» cambiato in parte senza la casella sul resto si riapre con quantità, motivo e lotto preso
 *   vuoti; un secondo clic non registra niente;
 * - S2: con la riga ancora «ha preso un altro lotto» la mancanza si vede e «Salva il numero» è rifiutato con il messaggio
 *   che porta a «Lotto preso diverso»; dopo «nessun cambio» il numero si salva;
 * - UI-4: con «Documento per chi ritira» = DDT in Configurazione la scheda dice «Proposto … (scelta di Configurazione)»;
 * - S1: numeri scambiati fra due uscite: il rifiuto dice dov’era il DDT e «Sì, il DDT … è di questo ordine: usalo qui» lo
 *   registra (storico con autore e ora); in «Correggi il documento» la casella dice «Il numero di prima non è di questa uscita…» (collaudo 8);
 * - collaudo 7: «Correggi documento» riprende un numero tolto senza casella solo con la conferma «usalo qui»;
 * - UI-3: dopo un numero rifiutato, un errore di «Segna come passati» compare in alto, non come «Numero non salvato…»;
 * - UI-2: «Manca la partita IVA…» apre la scheda del cliente una volta sola; rientrando in Clienti non si riapre; lo
 *   stesso per l’interruttore di Configurazione;
 * - moduli in italiano (ITALIAN_VALIDITY): invio fermato → campo corretto → reinvio, in Nuova lavorazione, Aggiungi cartoni,
 *   Chiudi lavorazione, Correggi cartoni e «Salva il numero»: il campo non resta bloccato.
 * Usage: LOCALE_PORTA=5210 locale.sh riparti, poi: NODE_PATH=… node tests/ui/scheda-revisione.mjs http://127.0.0.1:5210 [outDir]
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const { chromium } = createRequire(import.meta.url)('playwright');
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://127.0.0.1:5210';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const romeToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// ---- Dati PROVA dal server (le stesse API della pagina)
const ws = async () => (await fetch(base + '/api/workspace')).json();
async function post(action) {
  action = await withSheet(base, action);
  const { version } = await ws();
  const r = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: randomUUID() }) });
  const body = await r.json().catch(() => ({}));
  if (r.status !== 200) throw new Error(`${action.type}: ${r.status} ${body.error ?? ''}`);
  return body;
}
const state = async () => (await ws()).state;
const history = async () => (await (await fetch(base + '/api/workspace/history')).json()).items ?? [];

const first = await state();
if (first.orders.length || first.products.length) throw new Error('Serve l’archivio di prova vuoto: locale.sh riparti.');
await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
await post({ type: 'settings.update', settings: { productionArea: 'Cella PROVA' } });
let s = await state(); const pid = s.products[0].id;
for (const [code, expiry, quantity] of [['261204', '2027-12-04', 200], ['261205', '2027-12-05', 100]]) await post({ type: 'lot.receive', lot: { productId: pid, code, expiry, area: 'Cella PROVA', quantity } });
await post({ type: 'customer.add', customer: { code: '8103', name: 'Forno PROVA Verdi', delivery: 'ritira', addresses: [] } });
await post({ type: 'carichi.update', settings: { pickupKind: 'DDT' } });
s = await state(); const cid = s.customers[0].id; const L = code => s.lots.find(l => l.code === code).id;
for (const rif of ['7700001', '7700002', '7700003']) await post({ type: 'order.create', order: { customerId: cid, delivery: 'ritira', customerRef: { number: rif }, lines: [{ lotId: L('261204'), quantity: rif === '7700001' ? 6 : 3 }] } });
s = await state(); const oid = rif => s.orders.find(o => o.customerRef?.number === rif).id;
const [O1, X, Y] = ['7700001', '7700002', '7700003'].map(oid);
await post({ type: 'order.prepare', orderId: O1, lines: [{ lotId: L('261204'), quantity: 6, altLot: true }] });
// Numeri scambiati: X parte con il DDT 128 (che è di Y), poi è corretta in 127 senza casella.
await post({ type: 'order.prepare', orderId: X });
await post({ type: 'ts.issue', entries: [{ orderIds: [X], kind: 'DDT', number: '128', date: romeToday }], source: 'mano' });
// Dal pezzo F6 il numero scarica da solo l'uscita con il carico confermato (ritiro: niente mezzo): la partenza a mano solo
// se l'ordine è ancora pronto (unione finale, 14/12/2026).
if ((await state()).orders.find(o => o.id === X).status === 'prepared') await post({ type: 'order.dispatch', orderId: X });
await post({ type: 'order.docFix', orderId: X, n: 1, doc: { kind: 'DDT', number: '127', date: romeToday }, reason: 'Numeri scambiati (prova)', responsible: 'Ufficio PROVA' });
await post({ type: 'order.prepare', orderId: Y });
log('dati PROVA scritti sul server di prova');

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'it-IT' });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()); });
const posts = []; page.on('request', r => { if (r.url().includes('/api/workspace') && r.method() === 'POST') posts.push(r.postDataJSON()?.action?.type); });
const nav = name => page.getByRole('navigation').getByRole('button', { name }).click();
const swapDialog = () => page.getByRole('dialog', { name: /^Lotto preso diverso – Uscita 1/ });
const tsDialog = () => page.getByRole('dialog', { name: 'TeamSystem' });
const dialog = () => page.getByRole('dialog').last();
const cardOf = rif => page.locator('article.oc').filter({ hasText: `Rif. vs. ordine ${rif}` });
const draftOf = rif => tsDialog().locator('article.ts-draft').filter({ hasText: `Vs. ordine ${rif}` });
const settle = () => page.waitForTimeout(400);
/** Apre «Manca qualcosa» della scheda (se è chiuso) e preme la mancanza. */
async function fixFrom(card, text) {
  const item = card.getByText(text).first();
  if (!(await item.isVisible())) { await card.getByText(/Manca qualcosa/).first().click(); await settle(); }
  await item.click();
}

try {
  await page.goto(base + '/#orders');
  await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' });
  await settle(); await nav('Ordini'); await cardOf('7700001').waitFor();

  // ---- UI-1: cambio parziale senza la casella sul resto, poi la finestra riaperta è vuota.
  const c1 = cardOf('7700001');
  await fixFrom(c1, /Manca il lotto preso davvero/); await swapDialog().waitFor();
  await swapDialog().locator('input[name="quantity"]').fill('2');
  await swapDialog().locator('textarea[name="reason"]').fill('Due cartoni dal lotto davanti (prova)');
  await swapDialog().getByRole('button', { name: 'Registra il lotto preso' }).click();
  await page.waitForFunction(() => document.querySelector('input[name="quantity"]')?.getAttribute('max') === '4');
  await settle();
  assert.equal(await swapDialog().locator('input[name="quantity"]').inputValue(), '', 'UI-1: quantità vuota alla riapertura');
  assert.equal(await swapDialog().locator('textarea[name="reason"]').inputValue(), '', 'UI-1: motivo vuoto alla riapertura');
  assert.equal(await swapDialog().getByRole('checkbox').count(), 0, 'UI-1: nessuna casella «gli altri…» rimasta');
  await swapDialog().screenshot({ path: `${out}/rev-ui1-riaperta-vuota.png` });
  const swapsBefore = (await state()).orders.find(o => o.id === O1).log.filter(e => e.cause === 'order.swapLot').length;
  const postsBefore = posts.length; const vBefore = (await ws()).version;
  await swapDialog().getByRole('button', { name: 'Registra il lotto preso' }).click(); await settle();
  assert.equal(posts.length, postsBefore, 'UI-1: il secondo clic non manda niente al server');
  assert.equal((await ws()).version, vBefore, 'UI-1: versione invariata');
  assert.equal((await state()).orders.find(o => o.id === O1).log.filter(e => e.cause === 'order.swapLot').length, swapsBefore, 'UI-1: nessun cambio in più');
  assert.match(await swapDialog().locator('input[name="quantity"]').evaluate(el => el.validationMessage), /Compila questo campo/, 'messaggio in italiano');
  await swapDialog().getByRole('button', { name: 'Indietro' }).click(); await swapDialog().waitFor({ state: 'detached' });
  log('UI-1 (server vero): «Lotto preso diverso» riaperto per il resto con i campi vuoti; il secondo clic non registra niente');

  // ---- S2, UI-4, S1, UI-3 nella finestra TeamSystem.
  await page.getByRole('button', { name: 'TeamSystem', exact: true }).first().click(); await tsDialog().waitFor();
  const d1 = draftOf('7700001'); const dy = draftOf('7700003');
  await d1.getByText('Manca il lotto preso davvero al posto del lotto 261204 (00123)').first().waitFor();
  assert.equal(await dy.locator('.ts-save-kind').innerText(), 'Proposto perché ritira il cliente (scelta di Configurazione).', 'UI-4: tipo proposto da Configurazione');
  assert.equal(await tsDialog().getByText(/^Scelto a mano/).count(), 0, 'UI-4: niente «Scelto a mano…» falso');
  log('UI-4: con «Documento per chi ritira» = DDT la scheda dice «Proposto … (scelta di Configurazione)», non «Scelto a mano»');
  // S2: la mancanza c'è prima del rifiuto; il numero è rifiutato con il messaggio che porta a «Lotto preso diverso».
  const saveOn = async (draft, number) => {
    const box = draft.locator('form.ts-save');
    await box.getByLabel('Numero di TeamSystem').fill(number);
    await box.getByRole('button', { name: 'Salva il numero' }).click();
    await box.getByRole('button', { name: 'Sì, salva il numero' }).click();
  };
  await saveOn(d1, '200');
  await d1.locator('.ts-save-error').filter({ hasText: 'Nel pronto di Forno PROVA Verdi la riga del lotto 261204 (00123) è segnata «Il magazziniere ha preso un altro lotto»: prima registra il lotto preso davvero con «Lotto preso diverso»' }).waitFor();
  assert.equal((await state()).orders.find(o => o.id === O1).ts, undefined, 'S2: niente passaggio né numero');
  await d1.screenshot({ path: `${out}/rev-s2-rifiuto.png` });
  log('S2: con la riga «ha preso un altro lotto» la mancanza si vede e il numero è rifiutato con il messaggio giusto');
  // S1: il rifiuto dice dov'era e offre la conferma.
  await saveOn(dy, '128');
  const err = dy.locator('.ts-save-error');
  await err.filter({ hasText: 'Il DDT 128 del 2026 è fra i numeri già usati: era sull’uscita 1 di Forno PROVA Verdi' }).waitFor();
  assert.doesNotMatch(await err.innerText(), /archiviato/, 'S1: niente «ordine archiviato»');
  const reuse = dy.getByRole('button', { name: 'Sì, il DDT 128 è di questo ordine: usalo qui' });
  await reuse.waitFor();
  await dy.screenshot({ path: `${out}/rev-s1-conferma.png` });
  // UI-3: «Segna come passati» con un ordine ancora segnato → errore in alto, non «Numero non salvato…» nella scheda di Y.
  await tsDialog().getByRole('button', { name: 'Segna come passati (copiati a mano)' }).click(); await settle();
  await tsDialog().locator('.ts-body > .alert-error').filter({ hasText: 'Nel pronto di Forno PROVA Verdi' }).waitFor();
  assert.equal(await dy.locator('.ts-save-error').count(), 0, 'UI-3: l’errore del passaggio non compare come «Numero non salvato…»');
  assert.equal(await reuse.count(), 0, 'UI-3: la conferma resta solo per il numero rifiutato');
  log('UI-3: dopo un numero rifiutato, l’errore di «Segna come passati» compare in alto e non come «Numero non salvato…»');
  // Di nuovo il 128 su Y, poi la conferma esplicita.
  await dy.locator('form.ts-save').getByRole('button', { name: 'Salva il numero' }).click();
  await dy.locator('form.ts-save').getByRole('button', { name: 'Sì, salva il numero' }).click();
  await reuse.waitFor(); await reuse.click();
  await tsDialog().locator('.ts-saved').filter({ hasText: 'DDT 128 del' }).waitFor();
  s = await state();
  // Dal pezzo F6 il numero può aver già scaricato Y (carico confermato): allora il DDT sta nel documento dell'uscita.
  const yo = s.orders.find(o => o.id === Y);
  assert.equal(yo.ts?.number ?? yo.documents?.find(d => d.quantities?.length)?.doc.number, '128', 'S1: Y ha il DDT 128');
  assert.equal(s.orders.find(o => o.id === X).documents[0].doc.number, '127', 'S1: X resta con il 127');
  const ev = (await history()).find(a => a.action === 'ts.issue');
  assert.match(ev.detail, /DDT 128 del \d\d\/\d\d\/\d{4} era fra i numeri già usati \(era sull’uscita 1 di Forno PROVA Verdi, corretta .* in «DDT 127 del \d\d\/\d\d\/\d{4}»\): confermato che è di questo ordine\./);
  assert.ok(ev.at && ev.actor, 'S1: storico con autore e ora');
  log(`S1: rifiuto con dov’era il 128 e «Sì, il DDT 128 è di questo ordine: usalo qui»: registrato (autore ${ev.actor})`);
  // S2: «nessun cambio» sul resto di O1, poi il numero si salva.
  await tsDialog().getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click(); await tsDialog().waitFor({ state: 'detached' });
  await fixFrom(c1, /Manca il lotto preso davvero/); await swapDialog().waitFor();
  await swapDialog().getByRole('button', { name: 'I rimanenti 4 CRT sono del lotto 261204: nessun cambio' }).click(); await swapDialog().waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'TeamSystem', exact: true }).first().click(); await tsDialog().waitFor();
  await saveOn(draftOf('7700001'), '200');
  await tsDialog().locator('.ts-saved').filter({ hasText: 'DDT 200 del' }).waitFor();
  await tsDialog().getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click(); await tsDialog().waitFor({ state: 'detached' });
  log('S2: dopo «nessun cambio» il numero si salva');

  // ---- S1: la casella di «Correggi il documento».
  await page.getByRole('button', { name: 'Mostra tutti' }).click(); await settle();
  const cx = cardOf('7700002'); await cx.waitFor();
  await cx.locator('summary', { hasText: 'Altro' }).click(); await settle();
  await cx.getByRole('button', { name: 'Correggi documento' }).click();
  await dialog().getByLabel('Numero').fill('126');
  await dialog().getByText('Il numero di prima non è di questa uscita (era sbagliato o è di un’altra uscita)').waitFor();
  assert.equal(await dialog().getByText(/in TeamSystem non esiste/).count(), 0, 'testo vecchio sparito');
  await dialog().screenshot({ path: `${out}/rev-s1-casella.png` });
  log('S1: in «Correggi il documento» la casella dice «Il numero di prima non è di questa uscita (era sbagliato o è di un’altra uscita)» (collaudo 8)');
  // Collaudo 7: X va al 126 senza casella (il 127 resta usato), poi torna al 127: serve la conferma «usalo qui».
  await dialog().locator('textarea[name="reason"]').fill('Numeri scambiati (prova)');
  await dialog().locator('input[name="responsible"]').fill('Ufficio PROVA');
  await dialog().getByRole('button', { name: 'Correggi il documento' }).click(); await dialog().waitFor({ state: 'detached' }); await settle();
  assert.equal((await state()).orders.find(o => o.id === X).documents[0].doc.number, '126', 'collaudo 7: X al 126');
  await cx.locator('summary', { hasText: 'Altro' }).click(); await settle();
  await cx.getByRole('button', { name: 'Correggi documento' }).click();
  await dialog().locator('input[name="number"]').fill('127');
  await dialog().locator('textarea[name="reason"]').fill('Torna al suo numero (prova)');
  await dialog().locator('input[name="responsible"]').fill('Ufficio PROVA');
  const reuseBox = dialog().getByLabel('Sì, il DDT 127 è di questo ordine: usalo qui');
  await reuseBox.waitFor();
  await dialog().getByText('è fra i numeri già usati: era sull’uscita 1 di Forno PROVA Verdi').waitFor();
  // Senza la conferma il server rifiuta e il messaggio la offre; quello che è scritto resta.
  await dialog().getByRole('button', { name: 'Correggi il documento' }).click(); await settle();
  await dialog().locator('.alert-error').filter({ hasText: 'Se è davvero di questo ordine, conferma «Sì, il DDT 127 è di questo ordine: usalo qui».' }).waitFor();
  assert.equal(await dialog().locator('input[name="number"]').inputValue(), '127', 'dopo il rifiuto il numero resta scritto');
  assert.equal((await state()).orders.find(o => o.id === X).documents[0].doc.number, '126', 'collaudo 7: senza conferma niente cambia');
  await dialog().screenshot({ path: `${out}/rev-c7-docfix-conferma.png` });
  await reuseBox.check();
  await dialog().getByRole('button', { name: 'Correggi il documento' }).click(); await dialog().waitFor({ state: 'detached' }); await settle();
  assert.equal((await state()).orders.find(o => o.id === X).documents[0].doc.number, '127', 'collaudo 7: X di nuovo al 127');
  const fixEv = (await history()).find(a => a.action === 'order.docFix');
  assert.match(fixEv.detail, /«DDT 127 del \d\d\/\d\d\/\d{4}» era fra i numeri già usati \(era sull’uscita 1 di Forno PROVA Verdi, corretta .* in «DDT 126 del \d\d\/\d\d\/\d{4}»\): confermato che è di questa uscita\./);
  assert.ok(fixEv.at && fixEv.actor, 'collaudo 7: storico con autore e ora');
  log('collaudo 7: «Correggi documento» riporta X al 127 solo con «Sì, il DDT 127 è di questo ordine: usalo qui»; senza, il rifiuto la offre');

  // ---- UI-2: «Manca la partita IVA…» apre il cliente una volta sola.
  await post({ type: 'order.create', order: { customerId: cid, delivery: 'ritira', customerRef: { number: '7700004' }, lines: [{ lotId: L('261205'), quantity: 2 }] } });
  s = await state(); await post({ type: 'order.prepare', orderId: s.orders.find(o => o.customerRef?.number === '7700004').id });
  await page.reload(); await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' }); await settle();
  await nav('Ordini');
  const c4 = cardOf('7700004'); await c4.waitFor();
  await fixFrom(c4, 'Manca la partita IVA o il codice fiscale di Forno PROVA Verdi');
  const custDialog = page.getByRole('dialog').filter({ hasText: 'Forno PROVA Verdi' });
  await custDialog.waitFor();
  await custDialog.getByRole('button', { name: /^Chiudi|Annulla|Indietro/ }).first().click(); await custDialog.waitFor({ state: 'detached' });
  await nav('Ordini'); await settle(); await nav('Clienti'); await page.waitForTimeout(800);
  assert.equal(await page.getByRole('dialog').count(), 0, 'UI-2: rientrando in Clienti non si riapre la scheda');
  log('UI-2: rientrando in Clienti la scheda del cliente non si riapre da sola');
  // Configurazione: l'interruttore dei codici dei clienti (mancanza generale della finestra TeamSystem).
  await nav('Ordini'); await page.getByRole('button', { name: 'TeamSystem', exact: true }).first().click(); await tsDialog().waitFor();
  const general = tsDialog().getByText('Manca la conferma che i codici dei clienti sono quelli di TeamSystem').first();
  await general.click(); await page.waitForTimeout(800);
  const isSwitch = () => page.evaluate(() => { const el = document.activeElement; return Boolean(el && el.getAttribute('role') === 'switch' && el.closest('label')?.textContent?.includes('Codici dei clienti uguali a TeamSystem')); });
  assert.ok(await isSwitch(), 'il primo clic porta all’interruttore');
  await nav('Ordini'); await settle(); await page.locator('body').click({ position: { x: 5, y: 5 } }); await page.evaluate(() => { location.hash = '#settings'; }); await page.waitForTimeout(800);
  assert.equal(await isSwitch(), false, 'UI-2: rientrando in Configurazione il cursore non torna da solo sull’interruttore');
  log('UI-2: rientrando in Configurazione il cursore non torna da solo sull’interruttore');

  // ---- Moduli in italiano: invio fermato → campo corretto → reinvio (finestre di produzione).
  const blockedThenFixed = async (submitName, field, fix) => {
    const n0 = posts.length;
    await dialog().getByRole('button', { name: submitName }).click(); await settle();
    const msg = await field.evaluate(el => el.validationMessage);
    assert.match(msg, /^(Compila questo campo|Spunta la casella|Il valore più piccolo)/, `messaggio italiano: ${msg}`);
    assert.equal(posts.length, n0, 'invio fermato prima del server');
    await fix();
    assert.equal(await field.evaluate(el => el.validity.valid), true, 'campo corretto: torna valido');
    await dialog().getByRole('button', { name: submitName }).click(); await dialog().waitFor({ state: 'detached' });
  };
  await page.goto(base + '/#production'); await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' }); await settle();
  await page.getByRole('button', { name: 'Nuova lavorazione' }).first().click();
  await dialog().getByPlaceholder('Codice dell’etichetta').fill('00123'); await dialog().getByText(/^Codice 00123/).waitFor();
  await dialog().getByLabel(/^IDENT\./).fill('63/1');
  await blockedThenFixed('Conferma e avvia', dialog().getByLabel('Operatore'), () => dialog().getByLabel('Operatore').fill('Operatore PROVA'));
  log('Nuova lavorazione: Operatore vuoto fermato in italiano, poi corretto e avviata');
  await page.getByRole('button', { name: 'Aggiungi cartoni' }).click();
  await dialog().getByLabel('Cartoni da aggiungere').fill('0');
  await blockedThenFixed('Conferma e salva', dialog().getByLabel('Cartoni da aggiungere'), () => dialog().getByLabel('Cartoni da aggiungere').fill('20'));
  log('Aggiungi cartoni: 0 fermato in italiano, poi 20 salvati');
  await page.getByRole('button', { name: 'Chiudi / salva lavorazione' }).click();
  await blockedThenFixed('Salva lavorazione', dialog().getByRole('checkbox'), () => dialog().getByRole('checkbox').check());
  log('Chiudi lavorazione: casella non spuntata fermata in italiano, poi spuntata e salvata');
  const daySheet = page.locator('#produzione-del-giorno');
  await daySheet.getByRole('button', { name: 'Correggi cartoni' }).first().click();
  await dialog().getByLabel('Cartoni da aggiungere o togliere').fill('-1'); await dialog().getByLabel('Responsabile').fill('Ufficio PROVA');
  const box = dialog().getByRole('checkbox'); if (await box.count()) await box.check();
  await blockedThenFixed('Registra la correzione', dialog().getByLabel('Causale'), () => dialog().getByLabel('Causale').fill('Un cartone rotto (prova)'));
  log('Correggi cartoni: causale vuota fermata in italiano, poi scritta e registrata');
  s = await state();
  assert.equal(s.sessions[0].cartons, 19, 'lavorazione 20 − 1');
  // «Salva il numero»: «abc» fermato, poi corretto e salvato.
  await page.goto(base + '/#orders'); await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' }); await settle();
  await page.getByRole('button', { name: 'TeamSystem', exact: true }).first().click(); await tsDialog().waitFor();
  const d4 = draftOf('7700004').locator('form.ts-save'); const num = d4.getByLabel('Numero di TeamSystem');
  await num.fill('abc'); await d4.getByRole('button', { name: 'Salva il numero' }).click(); await settle();
  assert.equal(await num.evaluate(el => el.validationMessage), 'Scrivi il numero di TeamSystem, per esempio 128 oppure 128/A.');
  await num.fill('201'); assert.equal(await num.evaluate(el => el.validity.valid), true, '«Salva il numero»: il campo torna valido');
  await d4.getByRole('button', { name: 'Salva il numero' }).click(); await d4.getByRole('button', { name: 'Sì, salva il numero' }).click();
  await tsDialog().locator('.ts-saved').filter({ hasText: 'DDT 201 del' }).waitFor();
  log('«Salva il numero»: «abc» fermato in italiano, poi 201 salvato');

  assert.deepEqual(errors, [], 'nessun errore nella console');
  log('nessun errore nella console');
} finally {
  await browser.close();
}
