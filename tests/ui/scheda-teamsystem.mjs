/**
 * Scheda TeamSystem e percorso dell'ordine (14/12/2026), in MODALITÀ PROVA: solo dati «PROVA» costruiti nel browser,
 * nessuna scrittura sul server. Controlla:
 * - percorso completo: nuovo ordine (con la proposta delle pedane) → pedane → «Segna pronto» → «Apri la scheda
 *   TeamSystem» → «Salva il numero» (fattura accompagnatoria proposta per chi ritira) → «Registra la partenza»;
 * - a ogni passo lo stesso stato nella scheda dell'ordine, in «Da fare adesso» e nella finestra TeamSystem, con un solo
 *   pulsante principale per scheda e la striscia dei 6 passi;
 * - ogni «Manca…» porta il cursore sul campo giusto (cliente, sede legale, articolo, Configurazione), anche dalla
 *   finestra TeamSystem, e nessuna mancanza disattiva «Copia»;
 * - numero già usato: rifiutato, errore dentro il riquadro, numero non cancellato;
 * - telefono 390 × 844: «Passo n di 6», testo nero peso 400, niente scorrimento orizzontale, nemmeno dentro la finestra
 *   TeamSystem; tasti «Copia» da almeno 44 px; articoli dell'ordine come schede;
 * - correzioni del direttore artistico (14/12/2026): testata su due colonne, niente caselle vuote né bollini «controlla»
 *   ripetuti, pagamento e listino in una riga sola, Sez./Num./Dep./C.t. con il valore, file spento = niente pulsante del
 *   file, «Annulla pronto» e «Annulla tutto» in «Altro», tipo del documento come intestazione con «cambia».
 * Le mancanze di cliente e articolo non esistono nei dati di prova: si creano togliendo nella copia di prova del browser
 * (localStorage) partita IVA e CAP di un cliente e il codice di un articolo. L'archivio vero non si tocca.
 * Usage: dev server (anche con archivio vuoto), then: node tests/ui/scheda-teamsystem.mjs http://127.0.0.1:5193 [outDir]
 * outDir must be outside the repository.
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const romeToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dmy = d => d.split('-').reverse().join('/');
const RITIRA = 'Ditta individuale PROVA Mario Esempio';
const RIF = '4500099001'; // rif. ordine del cliente: rende riconoscibile l'ordine nuovo fra quelli di prova

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'it-IT' });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const writes = []; page.on('request', r => { if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });

/** Testo nero su chiaro e bianco su scuro, peso 400; niente esce a destra (come tests/ui/carichi-teamsystem.mjs). */
async function typography(scope, where) {
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
  const report = await page.locator(scope).first().evaluate(root => {
    const bad = [];
    const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
    const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const seen = new Set();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement; if (!el || seen.has(el) || !walker.currentNode.textContent.trim()) continue; seen.add(el);
      const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none' || el.closest('svg, option, .sr-only') || !el.getClientRects().length) continue;
      const dark = isDark(bgOf(el)); const ok = dark ? st.color === 'rgb(255, 255, 255)' : st.color === 'rgb(0, 0, 0)';
      if (st.fontWeight !== '400' || !ok) bad.push(`${el.tagName.toLowerCase()}.${el.className} «${walker.currentNode.textContent.trim().slice(0, 30)}» ${st.color} w${st.fontWeight}`);
    }
    const wide = [...root.querySelectorAll('*')].filter(x => x.getClientRects().length && !x.closest('.table-scroll') && x.getBoundingClientRect().right > window.innerWidth + 1).map(x => `${x.tagName.toLowerCase()}.${x.className}`).slice(0, 5);
    return { bad, wide, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.deepEqual(report.wide, [], `${where}: niente esce a destra`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}
const nav = name => page.getByRole('navigation').getByRole('button', { name }).click(); // il nome ha anche il numero («Ordini 14»)
const tsDialog = () => page.getByRole('dialog', { name: 'TeamSystem' });
const active = () => page.evaluate(() => { const a = document.activeElement; return { tag: a?.tagName, campo: a?.getAttribute('data-campo') ?? '', role: a?.getAttribute('role') ?? '', label: a?.closest('label')?.textContent ?? '', value: a && 'value' in a ? a.value : '', hash: location.hash }; });
/** Una scheda d'ordine: passi, passo attuale, pulsanti principali. */
async function flowOf(card) {
  return card.evaluate(el => ({
    steps: [...el.querySelectorAll('.oc-flow-steps li')].map(li => li.className),
    current: [...el.querySelectorAll('.oc-flow-steps li')].findIndex(li => li.getAttribute('aria-current') === 'step'),
    now: el.querySelector('.oc-flow-now p')?.textContent ?? '',
    primary: [...el.querySelectorAll('.button.primary')].map(b => b.textContent.trim()),
  }));
}
/** Le voci di «Da fare adesso» per un cliente. */
async function queueOf(customer) {
  await nav('Panoramica');
  const items = page.locator('.queue-item').filter({ hasText: customer });
  await page.locator('#queue-title').waitFor();
  return items.evaluateAll(xs => xs.map(x => ({ title: x.querySelector('.queue-text b')?.textContent ?? '', detail: x.querySelector('.queue-text small')?.textContent ?? '', action: x.querySelector('button')?.textContent ?? '' })));
}
async function openTs() {
  await nav('Ordini');
  await page.getByRole('button', { name: 'TeamSystem', exact: true }).click();
  await tsDialog().waitFor();
}
async function closeTs() { await tsDialog().getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click(); await tsDialog().waitFor({ state: 'detached' }); }

// 0. Modalità prova; nella copia di prova del browser un cliente senza partita IVA e CAP e un articolo senza codice.
await page.goto(base + '/#orders');
await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' });
await page.waitForTimeout(1500); // idratazione della pagina
await page.getByRole('button', { name: 'Modalità prova' }).click(); await page.getByText('Prova della linea').first().waitFor();
await page.waitForTimeout(500);
await page.evaluate(() => {
  const key = 'prima-colazione-prova-v1'; const s = JSON.parse(localStorage.getItem(key));
  const sole = s.customers.find(c => c.code === '9002'); delete sole.vatNumber; delete sole.taxCode; delete sole.legalCap;
  s.products.find(p => p.code === '00124').code = '';
  localStorage.setItem(key, JSON.stringify(s));
});
await page.reload();
await page.getByRole('button', { name: 'Esci dalla prova' }).first().waitFor();
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('prima-colazione-prova-v1')));
assert.equal(stored.customers.find(c => c.code === '9002').vatNumber, undefined, 'la prova tiene il cliente senza partita IVA');
log('modalità prova, con un cliente da completare e un articolo senza codice');

// 1. Ordine nuovo: ritira il cliente, con la proposta delle pedane già nella finestra.
await nav('Ordini');
await page.getByRole('button', { name: 'Nuovo ordine' }).first().click();
const form = page.getByRole('dialog').last();
await page.getByRole('combobox', { name: 'Cliente' }).fill('9003'); await page.getByRole('option', { name: new RegExp(RITIRA) }).click();
await page.locator('.order-customer .segmented label', { hasText: 'Ritira il cliente' }).click();
await form.getByLabel('Rif. ordine del cliente (facoltativo)').fill(RIF);
const product = await form.locator('.order-row select option').evaluateAll(o => o.find(x => x.textContent.startsWith('00131')).value);
await form.locator('.order-row select').first().selectOption(product);
await form.getByLabel('Quantità da prenotare').fill('6');
await form.locator('.pal-summary', { hasText: '1 pedana: 1 da 6' }).waitFor();
await form.getByRole('button', { name: 'Conferma e prenota' }).click();
await page.getByRole('combobox', { name: 'Cliente' }).waitFor({ state: 'detached' });
const card = page.locator('article.oc').filter({ hasText: `Rif. vs. ordine ${RIF}` });
await card.waitFor();
assert.equal(await card.count(), 1);
const shortId = (await card.locator('.oc-id').innerText()).replace(/^Ordine\s+/, '');
assert.match(shortId, /^[0-9A-F]{8}$/, 'ordine nuovo con un identificativo proprio');
let f = await flowOf(card);
assert.deepEqual(f.steps, ['done', 'done', 'current', 'todo', 'todo', 'todo']);
assert.equal(f.current, 2); assert.equal(f.now, 'Passo 3 di 6 · Carico confermato'); assert.deepEqual(f.primary, ['Segna pronto']);
log(`ordine ${shortId}: Passo 3 di 6 · Carico confermato, un solo pulsante principale «Segna pronto»`);

// 2. Pedane: la finestra mostra la proposta automatica dell'ordine.
await card.getByRole('button', { name: 'Pedane', exact: true }).click();
const pallets = page.getByRole('dialog', { name: `Pedane – ${RITIRA}` });
await pallets.locator('.pal-summary', { hasText: '1 pedana: 1 da 6' }).waitFor();
assert.match(await pallets.innerText(), /proposta automatica/);
await pallets.getByRole('button', { name: 'Indietro' }).click(); await pallets.waitFor({ state: 'detached' });
log('pedane: proposta automatica, 1 pedana da 6');

// 3. Segna pronto «Tutto come da foglio» → Passo 4 di 6 · TeamSystem, mai la partenza.
await card.getByRole('button', { name: 'Segna pronto' }).click();
await page.getByRole('dialog').last().getByRole('button', { name: /Tutto come da foglio/ }).click();
await card.locator('.oc-flow-now', { hasText: 'Passo 4 di 6 · TeamSystem' }).waitFor({ state: 'attached' }); // sopra 600 px si vede la striscia
f = await flowOf(card);
assert.deepEqual(f.steps, ['done', 'done', 'done', 'current', 'todo', 'todo']);
assert.deepEqual(f.primary, ['Apri la scheda TeamSystem']);
assert.equal(await card.getByRole('button', { name: 'Registra la partenza' }).count(), 0, 'niente partenza senza documento');
// In fila il principale e i secondari di tutti i giorni; annullamenti e cartello in «Altro», lontani dal principale.
const row = await card.locator('.oc-actions > button').allInnerTexts();
assert.deepEqual(row.map(t => t.trim()), ['Apri la scheda TeamSystem', 'Foglio di preparazione', 'Pedane'], `pulsanti in fila: ${row.join(' | ')}`);
await card.locator('.oc-more > summary').click();
const altro = (await card.locator('.oc-more[open] button').allInnerTexts()).map(t => t.trim());
for (const t of ['Stampa cartello ordine', 'Annulla pronto', 'Annulla tutto']) assert.ok(altro.includes(t), `«${t}» in Altro: ${altro.join(' | ')}`);
await card.locator('.oc-more > summary').click();
await card.screenshot({ path: `${out}/p5-ordine-passo4-1280.png` });
let q = await queueOf(RITIRA);
const toCopy = q.filter(x => x.title === `Da copiare in TeamSystem: ${RITIRA}`);
assert.ok(toCopy.length >= 1, 'in «Da fare adesso» c’è la voce da copiare');
for (const x of toCopy) { assert.match(x.detail, /^Passo 4 di 6 · TeamSystem · /); assert.equal(x.action, 'Apri la scheda TeamSystem'); }
assert.equal(q.filter(x => /^Pronto per il ritiro/.test(x.title)).length, 0, '«Da fare adesso» non propone la partenza');
await page.screenshot({ path: `${out}/p5-da-fare-passo4-1280.png` });
await openTs();
assert.match(await tsDialog().getByRole('tab', { name: /^Da passare/ }).getAttribute('aria-selected'), /true/);
const draft = tsDialog().locator('.ts-draft').filter({ hasText: `Ordine ${shortId}` });
await draft.waitFor();
// Scheda (direttore artistico 14/12): nessuna casella vuota, nessun bollino «controlla» ripetuto, una riga per i campi
// che riempie TeamSystem, Sez./Num./Dep./C.t. con il valore e «Copia», testata su due colonne (sinistra Cli, destra Data).
assert.equal(await draft.locator('.ts-blank').count(), 0, 'niente caselle vuote da riempire');
assert.ok((await draft.locator('.ts-tag').allInnerTexts()).every(t => t === 'proposta'), 'solo i bollini «proposta» (Ns. ordine, Note): niente «controlla» ripetuto');
assert.match(await draft.locator('[data-sezione="dati-aggiuntivi"] .ts-auto').innerText(), /^Li riempie TeamSystem dal codice cliente, dai solo un’occhiata: Cond\. Pagam\. · Spese incasso · Banca · Agente · Tipo IVA · Listino · Lettera di intento$/);
for (const [campo, v] of [['Sez.', '0'], ['Num.', '0'], ['Dep.', '0'], ['C.t.', '1']]) {
  const r = draft.locator('[data-sezione="testata"] .ts-row').filter({ has: page.locator('.ts-row-campo', { hasText: new RegExp(`^${campo.replace('.', '\\.')}$`) }) });
  assert.equal(await r.locator('.ts-val').innerText(), v, campo); assert.equal(await r.getByRole('button', { name: `Copia ${campo}` }).count(), 0, `niente Copia su ${campo}: TeamSystem lo mette già (osservatore 14/12)`);
}
const cols = await draft.locator('[data-sezione="testata"] .ts-cols > .ts-rows-list').evaluateAll(xs => xs.map(x => ({ x: Math.round(x.getBoundingClientRect().left), text: x.innerText })));
assert.equal(cols.length, 2); assert.ok(cols[1].x > cols[0].x + 200, 'a 1280 px la testata ha due colonne');
assert.match(cols[0].text, /^Procedura[\s\S]*Cli[\s\S]*Destinazione/); assert.match(cols[1].text, /^Data[\s\S]*Sez\.[\s\S]*Num\.[\s\S]*Dep\.[\s\S]*C\.t\./);
assert.match(await draft.locator('.ts-row', { hasText: 'Pedane EPAL' }).locator('.ts-val').innerText(), /^\d+$/, 'Pedane EPAL: solo il numero');
// Piede della finestra con il file spento: niente pulsante del file, istruzioni chiuse, due pulsanti secondari.
assert.equal(await tsDialog().getByRole('button', { name: 'Scarica il file per TeamSystem' }).count(), 0);
assert.equal(await tsDialog().locator('.ts-file-how').evaluate(d => d.open), false, '«Come si importa il file» chiuso');
assert.equal(await tsDialog().locator('.ts-foot .button.primary').count(), 0, 'nel piede nessun pulsante principale');
await draft.locator('[data-sezione="testata"]').screenshot({ path: `${out}/fix1-testata-1280.png` });
await draft.locator('[data-sezione="dati-aggiuntivi"]').screenshot({ path: `${out}/fix1-dati-aggiuntivi-1280.png` });
await tsDialog().locator('.ts-foot').screenshot({ path: `${out}/fix1-piede-finestra-1280.png` });
// «Copiato» torna «Copia» dopo due secondi.
await draft.getByRole('button', { name: 'Copia Cli' }).click();
await draft.getByRole('button', { name: 'Cli: copiato' }).waitFor();
await page.waitForTimeout(2300);
assert.equal(await draft.getByRole('button', { name: 'Copia Cli' }).count(), 1, '«Copiato» torna «Copia»');
assert.equal(await draft.getByRole('button', { name: 'Copia TMC, riga 1' }).count(), 1, 'le sigle restano maiuscole');
assert.equal(await tsDialog().locator('.ts-wait').filter({ hasText: shortId }).count(), 0);
await closeTs();
log('Passo 4 di 6 · TeamSystem uguale in Ordini, «Da fare adesso» e nella finestra (Da passare)');

// 3b. Lo stesso per un ordine già passato e senza numero (Passo 5 di 6 · Numero).
await nav('Ordini');
const sole = page.locator('article.oc.state-prepared').filter({ hasText: 'Pasticceria Sole PROVA' });
f = await flowOf(sole);
assert.equal(f.now, 'Passo 5 di 6 · Numero'); assert.deepEqual(f.primary, ['Salva il numero']);
q = await queueOf('Pasticceria Sole PROVA');
const toNumber = q.filter(x => x.title === 'Numero del documento da salvare: Pasticceria Sole PROVA');
assert.equal(toNumber.length, 1); assert.match(toNumber[0].detail, /^Passo 5 di 6 · Numero · /); assert.equal(toNumber[0].action, 'Salva il numero');
await openTs();
await tsDialog().getByRole('tab', { name: /^In TeamSystem/ }).click();
await tsDialog().locator('.ts-wait').filter({ hasText: 'Pasticceria Sole PROVA' }).waitFor();
log('Passo 5 di 6 · Numero uguale nelle tre schermate (In TeamSystem)');

// 4. «Manca…» dalla finestra TeamSystem: chiude la finestra e porta al campo; «Copia» sempre attivo.
const wait = tsDialog().locator('.ts-wait').filter({ hasText: 'Pasticceria Sole PROVA' });
await wait.getByRole('button', { name: 'Rivedi i dati' }).click();
const manca = await wait.locator('.ts-manca li').allInnerTexts();
assert.deepEqual(manca, ['Manca la partita IVA o il codice fiscale di Pasticceria Sole PROVA', 'Manca nella sede legale di Pasticceria Sole PROVA: CAP', 'Manca il codice dell’articolo Cornetto albicocca PROVA 50 x 80 g']);
assert.equal(await tsDialog().locator('button.ts-copy:disabled, .ts-row button:disabled, .ts-sez-copy:disabled').count(), 0, 'nessuna mancanza disattiva «Copia»');
// La partita IVA vuota è gialla nella riga, con il clic che porta al campo (il codice fiscale manca anche lui).
assert.equal(await wait.locator('.ts-row', { hasText: 'Partita IVA' }).getByRole('button', { name: 'Manca la partita IVA o il codice fiscale di Pasticceria Sole PROVA: vai a sistemare' }).count(), 1);
await page.screenshot({ path: `${out}/p5-ts-mancanze-1280.png` });
await wait.locator('.ts-manca-item', { hasText: 'partita IVA' }).click();
await tsDialog().waitFor({ state: 'detached' });
await page.waitForFunction(() => document.activeElement?.getAttribute('data-campo') === 'vatNumber');
let a = await active();
assert.equal(a.hash, '#customers');
assert.match(await page.getByRole('dialog').last().innerText(), /Pasticceria Sole PROVA/);
await page.screenshot({ path: `${out}/p5-manca-partita-iva-1280.png` });
await page.keyboard.press('Escape');
await openTs();
await tsDialog().locator('.ts-manca-item', { hasText: 'Manca la conferma che i codici dei clienti sono quelli di TeamSystem' }).first().click();
await tsDialog().waitFor({ state: 'detached' });
await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'switch');
a = await active();
assert.equal(a.hash, '#settings'); assert.match(a.label, /Codici dei clienti uguali a TeamSystem/);
log('dalla finestra TeamSystem: «Manca la partita IVA» → Clienti, campo Partita IVA; «Manca la conferma» → interruttore in Configurazione');

// 5. «Manca…» dalla scheda dell'ordine: sede legale (CAP) e codice dell'articolo.
for (const [text, hash, campo] of [['sede legale', '#customers', 'legalCap'], ['codice dell’articolo', '#inventory', 'code']]) {
  await nav('Ordini');
  await sole.locator('.oc-missing summary').click();
  await sole.locator('.oc-missing-fix', { hasText: text }).click();
  await page.waitForFunction(c => document.activeElement?.getAttribute('data-campo') === c, campo);
  a = await active();
  assert.equal(a.hash, hash, text);
  if (campo === 'code') { assert.equal(a.value, '', 'il codice dell’articolo è proprio quello vuoto'); await page.waitForFunction(() => document.getAnimations().every(x => x.playState !== 'running')); await page.waitForTimeout(400); await page.screenshot({ path: `${out}/p5-manca-codice-articolo-1280.png` }); }
  await page.keyboard.press('Escape');
}
log('dalla scheda dell’ordine: «Manca nella sede legale» → campo CAP; «Manca il codice dell’articolo» → Catalogo, campo codice');

// 6. «Salva il numero» nella scheda: fattura accompagnatoria proposta per chi ritira, riepilogo, conferma.
await nav('Ordini');
await card.getByRole('button', { name: 'Apri la scheda TeamSystem' }).click();
await tsDialog().waitFor();
await draft.waitFor();
assert.match(await draft.locator('.ts-save h3').innerText(), new RegExp(`^Fattura accompagnatoria n\\. ___[\\s\\S]*del ${dmy(romeToday).replace(/\//g, '\\/')}$`));
assert.equal(await draft.locator('.ts-save-kind').innerText(), 'Proposto perché ritira il cliente.');
await draft.locator('.ts-save').getByRole('button', { name: 'cambia' }).click();
assert.equal(await page.evaluate(() => document.activeElement?.closest('.ts-kind') !== null && document.activeElement.checked), true, '«cambia» porta alla scelta del tipo');
await typography('.ts-modal', 'scheda 1280');
await draft.locator('.ts-save').getByLabel('Numero di TeamSystem').fill('77');
assert.equal(await draft.locator('.ts-save h3').innerText(), `Fattura accompagnatoria n. 77 del ${dmy(romeToday)}`);
await draft.locator('.ts-save').screenshot({ path: `${out}/fix1-numero-1280.png` });
await draft.locator('.ts-save').getByRole('button', { name: 'Salva il numero' }).click();
await draft.locator('.ts-save').getByText(`«Fattura accompagnatoria n. 77 del ${dmy(romeToday)} · ${RITIRA} · Vs. ordine ${RIF} · ordine ${shortId}» Confermi?`).waitFor();
await draft.locator('.ts-save').evaluate(el => el.scrollIntoView({ block: 'center' }));
await page.screenshot({ path: `${out}/p5-conferma-numero-1280.png` });
await draft.locator('.ts-save').getByRole('button', { name: 'Sì, salva il numero' }).click();
await tsDialog().locator('.ts-saved').getByText(`Fattura accompagnatoria 77 del ${dmy(romeToday)} salvata per ${RITIRA}. Ora la merce può partire: registra la partenza dall’ordine.`).waitFor();
assert.equal(await tsDialog().locator('.ts-draft').filter({ hasText: `Ordine ${shortId}` }).count(), 0, 'la scheda esce da «Da passare»');
await page.screenshot({ path: `${out}/p5-numero-salvato-1280.png` });
log('«Salva il numero»: fattura accompagnatoria 77 salvata, la scheda esce da «Da passare»');

// 7. Doppione: la stessa fattura 77 per l'altro ritiro → rifiutata, errore nel riquadro, numero ancora scritto.
const other = tsDialog().locator('.ts-draft').filter({ hasText: RITIRA });
assert.equal(await other.count(), 1, 'c’è un altro ritiro da passare');
await other.locator('.ts-save').getByLabel('Numero di TeamSystem').fill('77');
await other.locator('.ts-save').getByRole('button', { name: 'Salva il numero' }).click();
await other.locator('.ts-save').getByRole('button', { name: 'Sì, salva il numero' }).click();
await other.locator('.ts-save .ts-save-error').waitFor();
assert.match(await other.locator('.ts-save-error').innerText(), /^Numero non salvato\..*77.*già registrat/s);
assert.equal(await other.locator('.ts-save').getByLabel('Numero di TeamSystem').inputValue(), '77', 'il numero resta scritto');
assert.equal(await tsDialog().locator('.ts-body > .alert-error').count(), 0, 'l’errore si legge una volta sola');
await other.locator('.ts-save').evaluate(el => el.scrollIntoView({ block: 'center' }));
await page.screenshot({ path: `${out}/p5-doppione-1280.png` });
log('doppione: fattura 77 rifiutata per l’altro cliente, numero non cancellato');

// 8. Dopo il numero: Passo 6 di 6 · Partito, «Registra la partenza» uguale ovunque; non più nelle liste di TeamSystem.
await tsDialog().getByRole('tab', { name: /^In TeamSystem/ }).click();
assert.equal(await tsDialog().locator('.ts-wait').filter({ hasText: shortId }).count(), 0, 'non resta «In TeamSystem»');
await closeTs();
await nav('Ordini');
f = await flowOf(card);
assert.deepEqual(f.steps, ['done', 'done', 'done', 'done', 'done', 'current']);
assert.equal(f.now, 'Passo 6 di 6 · Partito'); assert.deepEqual(f.primary, ['Registra la partenza']);
q = await queueOf(RITIRA);
const go = q.filter(x => x.title === `Pronto per il ritiro: ${RITIRA}`);
assert.equal(go.length, 1); assert.match(go[0].detail, /^Passo 6 di 6 · Partito · /); assert.equal(go[0].action, 'Registra la partenza');
log('Passo 6 di 6 · Partito uguale in Ordini e «Da fare adesso»; fuori dalle liste di TeamSystem');

// 9. Registra la partenza: documento in sola lettura, poi l'ordine è partito (tutti i passi fatti).
await nav('Ordini');
await card.getByRole('button', { name: 'Registra la partenza' }).click();
const dispatch = page.getByRole('dialog').last();
await dispatch.getByText(`Fattura accompagnatoria 77 del ${dmy(romeToday)} · emessa in TeamSystem`).waitFor();
await dispatch.getByLabel('Confermo la partenza effettiva della merce indicata.').check();
await dispatch.getByRole('button', { name: 'Registra la partenza' }).click();
await dispatch.waitFor({ state: 'detached' });
await page.getByRole('button', { name: 'Mostra tutti' }).click();
await card.locator('.oc-flow-steps').waitFor();
f = await flowOf(card);
assert.deepEqual(f.steps, ['done', 'done', 'done', 'done', 'done', 'done']); assert.deepEqual(f.primary, []);
const trial = await page.evaluate(() => JSON.parse(localStorage.getItem('prima-colazione-prova-v1')));
const mine = trial.orders.find(o => o.customerRef?.number === RIF);
assert.equal(mine.status, 'dispatched');
const doc = mine.documents.find(d => d.quantities?.length)?.doc;
assert.equal(doc?.kind, 'FA'); assert.equal(doc?.number, '77'); assert.equal(doc?.date, romeToday);
await card.screenshot({ path: `${out}/p5-ordine-partito-1280.png` });
log('partenza registrata: ordine partito con la fattura accompagnatoria 77, sei passi fatti');

// 10. Telefono 390 × 844: «Passo n di 6» al posto della striscia, scheda TeamSystem leggibile.
await page.setViewportSize({ width: 390, height: 844 }); // si resta in Ordini: al telefono il menu è chiuso
await sole.waitFor();
await sole.locator('.oc-head').evaluate(el => el.scrollIntoView({ block: 'start' }));
assert.equal(await sole.locator('.oc-flow-now').isVisible(), true);
assert.equal(await sole.locator('.oc-flow-now p').innerText(), 'Passo 5 di 6 · Numero');
assert.equal(await sole.locator('.button.primary').count(), 1);
// Articoli dell'ordine come schede: niente tabella che scorre, «Partito» si legge.
const lines = await sole.locator('.oc-lines').evaluate(t => ({ sw: t.scrollWidth, cw: t.parentElement.clientWidth, head: getComputedStyle(t.querySelector('thead')).display, label: getComputedStyle(t.querySelector('td[data-label="Partito"]'), '::before').content }));
assert.equal(lines.head, 'none'); assert.equal(lines.label, '"Partito"'); assert.ok(lines.sw <= lines.cw + 1, `articoli dentro la scheda: ${lines.sw} su ${lines.cw}`);
await typography('main', 'Ordini 390');
await page.screenshot({ path: `${out}/p5-ordini-390.png` });
await page.getByRole('button', { name: 'TeamSystem', exact: true }).click(); await tsDialog().waitFor();
await tsDialog().locator('.ts-draft').first().locator('.ts-row-key').scrollIntoViewIfNeeded();
await typography('body', 'scheda 390');
// Collaudo 14/12: la finestra non scorre di lato (le scritte nascoste della tabella uscivano dal riquadro).
const modal = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].map(d => { d.scrollLeft = 400; return { sw: d.scrollWidth, cw: d.clientWidth, left: d.scrollLeft }; }));
for (const m of modal) { assert.ok(m.sw <= m.cw + 1, `finestra larga ${m.sw} su ${m.cw}`); assert.equal(m.left, 0, 'niente scorrimento di lato'); }
const small = await tsDialog().locator('.ts-copy-icon, .ts-row .ts-copy').evaluateAll(bs => bs.filter(b => b.getClientRects().length).map(b => b.getBoundingClientRect()).filter(r => r.width < 44 || r.height < 44).length);
assert.equal(small, 0, 'al telefono i tasti «Copia» sono di almeno 44 px');
assert.equal(await tsDialog().locator('.ts-row-parola').first().isVisible(), false, 'al telefono la spiegazione lunga del codice si toglie');
await page.screenshot({ path: `${out}/p5-scheda-390.png` });
await tsDialog().locator('.ts-draft').first().locator('[data-sezione="righe"]').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/fix1-righe-390.png` });
await closeTs();
log('390 × 844: «Passo 5 di 6 · Numero», un pulsante principale, testo nero 400, niente scorrimento orizzontale');

assert.deepEqual(writes, [], `in prova nessuna scrittura sul server: ${writes.join(', ')}`);
assert.deepEqual(errors, [], 'nessun errore in console');
await browser.close();
console.log('SCHEDA TEAMSYSTEM SUPERATO');
