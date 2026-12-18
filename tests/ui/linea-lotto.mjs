/**
 * App «Linea» (iPad 1180×820 con tocco) su un'anteprima LOCALE con archivio di prova VUOTO: lotto scritto a mano
 * sulla schermata di avvio (Teo, 18/12/2026). Chi non tocca niente avvia come prima; «Scrivi un altro lotto» apre un
 * campo grande con i controlli del server (6 cifre, data vera, non futura, entro 365 giorni, scadenza non passata),
 * anteprima dell'etichetta e pulsante con il lotto scritto; il registro dice il lotto proposto. Solo dati PROVA.
 * Ritocchi dopo la revisione del reparto (18/12/2026): R2 lotto di oggi FERMO → avviso giallo senza tocchi in più; R3 motivo
 * anche sopra «Avvia»; R4 cambiando articolo il lotto scritto si azzera; R5 «Continua» → «Scrivi un altro lotto» → torna
 * al continuato; R8 fila «Lotto» su una riga, pulsanti ≥ 56 px, «Avvia» nella schermata dopo lo scorrimento automatico.
 * Uso: gestionale di prova acceso, poi: node tests/ui/linea-lotto.mjs http://127.0.0.1:<porta> [cartella foto]
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const base = process.argv[2] || 'http://127.0.0.1:5298';
const out = process.argv[3] || 'ui-smoke-output';
mkdirSync(out, { recursive: true });
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { const { version } = await api(); const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'linea-lotto-' + crypto.randomUUID() }) }); assert.equal(res.status, 200, await res.text()); };
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');

// Giorni come li vede il gestionale (ora di Roma).
const romeDay = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date(Date.now() + offset * 86_400_000));
const lotOf = day => day.slice(2).replaceAll('-', '');
const it = day => day.split('-').reverse().join('/');
const plusYear = day => `${Number(day.slice(0, 4)) + 1}${day.slice(4)}`;
const today = romeDay(), todayLot = lotOf(today);
const typedDay = romeDay(-2), typedLot = lotOf(typedDay);      // lotto nuovo scritto a mano
const stockDay = romeDay(-3), stockLot = lotOf(stockDay);      // lotto già in magazzino con un'altra scadenza
const stockExpiry = romeDay(200);

const code = '00310';
await post({ type: 'product.add', product: { code, name: 'Cornetto lotto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, piecesPerCarton: 20, pieceWeightG: 50 } });
await post({ type: 'settings.update', settings: { productionArea: 'Cella PROVA' } });
await post({ type: 'labels.import', labels: [{ id: 'prova-cornetto-lotto', folder: 'PROVA LOTTO', name: 'CORNETTO LOTTO.nlbl', codes: [code], status: 'ok', zplFile: 'PROVA__CORNETTO_LOTTO.zpl', zplSha256: 'a'.repeat(64) }] });
await post({ type: 'product.add', product: { code: '00311', name: 'Altro articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
const pid = (await api()).state.products.find(p => p.code === code).id;
await post({ type: 'lot.receive', lot: { productId: pid, code: stockLot, expiry: stockExpiry, area: 'Cella PROVA', quantity: 4 } });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: false });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const shot = async name => { await page.screenshot({ path: join(out, name), fullPage: true }); };
const card = () => page.locator('.ipad-card', { hasText: 'Avvio della produzione' });
const lotGroup = () => page.getByRole('group', { name: 'Lotto' });
const startBtn = () => card().getByRole('button', { name: /^Avvia produzione/ });
const field = () => page.getByLabel('Lotto scritto a mano (6 cifre: anno, mese, giorno)');
const facts = async () => (await card().locator('.ipad-facts').innerText()).replace(/\s+/g, ' ');
const preview = () => card().locator('.carton-label-lot');

async function pickArticle() {
  await page.goto(base + '/linea'); await page.getByText('Etichetta del prodotto').waitFor();
  await page.getByLabel('Oppure scrivi il codice o l’EAN').fill(code);
  await page.getByRole('button', { name: 'Cerca' }).tap();
  await page.getByText('Avvio della produzione').waitFor();
  await page.getByLabel('Operatore').fill('Operatore PROVA');
  await page.getByLabel(/^IDENT\./).fill('63/1');
}

// Caso 1: nessun tocco sul lotto → come prima.
await pickArticle();
const todayBtn = lotGroup().getByRole('button', { name: `Lotto di oggi ${todayLot}` });
assert.equal(await todayBtn.getAttribute('aria-pressed'), 'true');
assert.equal(await lotGroup().getByRole('button', { name: /Continua il lotto/ }).count(), 0, 'nessuna produzione nei giorni prima: niente «Continua»');
assert.equal(await field().count(), 0, 'il campo si apre solo toccando');
assert.equal((await startBtn().innerText()).trim(), 'Avvia produzione');
assert.match(await facts(), new RegExp(`Lotto ${todayLot} Scadenza ${it(plusYear(today))}`));
// R8: fila «Lotto» su una riga, pulsanti grandi, «Avvia» nella schermata dopo lo scorrimento automatico alla scheda.
await page.evaluate(() => document.activeElement?.blur()); await page.waitForTimeout(800);
const r8 = await page.evaluate(() => { const b = [...document.querySelectorAll('.ipad-card button')].find(x => /^Avvia produzione/.test(x.textContent.trim())); const g = document.querySelector('[aria-label="Lotto"]'); return { bottom: b.getBoundingClientRect().bottom, inner: innerHeight, row: g.getBoundingClientRect().height, btns: [...document.querySelectorAll('.ipad-start .ipad-btn')].map(x => x.getBoundingClientRect().height) }; });
assert.ok(r8.row <= 60, `fila Lotto su una riga: ${r8.row}px`);
assert.ok(r8.btns.every(h => h >= 56), `pulsanti alti almeno 56 px: ${r8.btns}`);
assert.ok(r8.bottom <= r8.inner, `«Avvia» nella schermata: bottom ${r8.bottom} su ${r8.inner}`);
await shot('lotto-1-proposto.png');
log(`R8: fila Lotto ${r8.row}px, «Avvia» bottom ${Math.round(r8.bottom)} su ${r8.inner}, pulsanti ${Math.min(...r8.btns)}px o più`);
log(`senza tocchi: lotto di oggi ${todayLot}, pulsante «Avvia produzione» come prima`);

// Tocco su «Scrivi un altro lotto»: campo grande, già col cursore dentro.
await lotGroup().getByRole('button', { name: 'Scrivi un altro lotto' }).tap();
await field().waitFor();
assert.equal(await field().evaluate(e => e === document.activeElement), true, 'cursore già nel campo');
assert.deepEqual(await field().evaluate(e => [e.inputMode, e.maxLength]), ['numeric', 6]);
const sizes = await page.evaluate(() => {
  const input = document.querySelector('.ipad-lot-input input'); const s = getComputedStyle(input);
  const buttons = [...document.querySelectorAll('[aria-label="Lotto"] button, .ipad-lot-write button')].map(b => b.getBoundingClientRect().height);
  return { h: input.getBoundingClientRect().height, font: parseFloat(s.fontSize), buttons };
});
assert.ok(sizes.h >= 64 && sizes.font >= 32, `campo grande: ${sizes.h}px, carattere ${sizes.font}px`);
assert.ok(sizes.buttons.every(h => h >= 56), `pulsanti alti almeno 56 px: ${sizes.buttons}`);
await page.getByText(`Campo vuoto: si usa il lotto proposto ${todayLot}.`).waitFor();
assert.equal(await startBtn().isEnabled(), true, 'campo vuoto: si avvia con il lotto proposto');
assert.equal(await card().locator('.ipad-start-why').count(), 0, 'campo vuoto: nessuna riga sopra «Avvia»');
log(`campo del lotto: ${sizes.h}px di altezza, carattere ${sizes.font}px, pulsanti ${Math.min(...sizes.buttons)}px o più`);

// Caso 12: meno di 6 cifre (le lettere non entrano).
await field().fill('26a1');
assert.equal(await field().inputValue(), '261');
await page.getByText(/^Scrivi 6 cifre: anno, mese, giorno\. Es\. \d{6} = \d{2}\/\d{2}\/\d{4}\.$/).waitFor();
assert.equal(await startBtn().isDisabled(), true);
// R3: il motivo anche subito sopra «Avvia».
const why = card().locator('.ipad-start-why');
assert.equal((await why.innerText()).trim(), 'Scrivi tutte e 6 le cifre del lotto.');
const gap = await page.evaluate(() => { const w = document.querySelector('.ipad-start-why').getBoundingClientRect(); const b = [...document.querySelectorAll('.ipad-card button')].find(x => /^Avvia produzione/.test(x.textContent.trim())).getBoundingClientRect(); return b.top - w.bottom; });
assert.ok(gap >= 0 && gap <= 20, `riga subito sopra «Avvia»: ${gap}px`);
log('meno di 6 cifre: «Scrivi 6 cifre…», Avvia spento; le lettere non entrano');

// Caso 10: data futura.
const future = lotOf(romeDay(1));
await field().fill(future);
await card().getByRole('alert').filter({ hasText: `Il lotto ${future} è una data futura (${it(romeDay(1))}): il lotto non può essere dopo oggi.` }).waitFor();
assert.equal(await startBtn().isDisabled(), true);
assert.equal((await card().locator('.ipad-start-why').innerText()).trim(), 'Il lotto scritto non si può usare: leggi il messaggio sopra.');
await shot('lotto-2-futuro.png');
// Caso 11 e 13: data non vera, troppo vecchia.
await field().fill(`${todayLot.slice(0, 2)}1332`);
await card().getByRole('alert').filter({ hasText: 'Il lotto deve essere la data di produzione, 6 cifre: AAMMGG, es. 261127.' }).waitFor();
const old = lotOf(romeDay(-366));
await field().fill(old);
await card().getByRole('alert').filter({ hasText: `più di 365 giorni fa` }).waitFor();
assert.equal(await startBtn().isDisabled(), true);
log('data futura, data non vera e più di 365 giorni fa: messaggio rosso, Avvia spento');

// Caso 26: lotto vero ma di un mese fa (una cifra sbagliata) → niente secondo tocco (Teo, 17/12: sulla Linea niente
// conferme in più); la data a parole è sul pulsante di avvio, che resta acceso.
const monthAgo = romeDay(-30), monthLot = lotOf(monthAgo);
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const words = day => `${Number(day.slice(8, 10))} ${MESI[Number(day.slice(5, 7)) - 1]}${day.slice(0, 4) !== today.slice(0, 4) ? ` ${day.slice(0, 4)}` : ''}`;
await field().fill(monthLot);
await page.getByText(`${monthLot} = ${it(monthAgo)}.`, { exact: false }).waitFor();
assert.equal(await startBtn().isDisabled(), false, 'lotto vecchio nuovo: Avvia acceso, nessun secondo tocco');
assert.equal((await startBtn().innerText()).trim(), `Avvia produzione con il lotto ${monthLot} · ${words(monthAgo)}`);
assert.equal(await card().getByRole('button', { name: /^Sì, il lotto/ }).count(), 0, 'nessun pulsante «Sì, è giusto»');
const lotButtons = await card().getByRole('button').allInnerTexts();
await shot('lotto-5-vecchio.png');
await page.getByText('Nel registro il lotto risulta scritto da: Operatore PROVA. Se non sei tu, cambia il nome nel campo «Operatore» qui sotto.').waitFor();
log(`lotto di un mese fa ${monthLot}: nessun secondo tocco, pulsante «… ${monthLot} · ${words(monthAgo)}»; pulsanti: ${lotButtons.map(t => t.trim()).filter(Boolean).join(' | ')}`);

// Caso 8: lotto già in magazzino → sua scadenza.
await field().fill(stockLot);
await page.getByText(`Il lotto ${stockLot} c’è già per questo articolo: si usa la sua scadenza ${it(stockExpiry)} e i cartoni entrano in quel lotto.`).waitFor();
assert.match(await facts(), new RegExp(`Lotto ${stockLot} Scadenza ${it(stockExpiry)}`));
assert.equal(await card().locator('.carton-label-date').innerText(), it(stockExpiry), 'anteprima con la scadenza vera');
await card().getByText(`lotto ${stockLot} scritto a mano, scadenza ${it(stockExpiry)} (quella del lotto già esistente)`, { exact: false }).waitFor();
assert.equal((await startBtn().innerText()).trim(), `Avvia produzione con il lotto ${stockLot}`, 'lotto già esistente: niente data a parole');
log(`lotto già esistente ${stockLot}: scadenza ${it(stockExpiry)} del magazzino, anche nell'anteprima e nella sua nota`);

// Finestra d'avvio dell'ufficio (verificatore, bloccante 2): «Lotto diverso» già in magazzino → scadenza vera del lotto.
{
  const office = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  office.on('pageerror', e => errors.push(e.message));
  await office.goto(base + '/#production'); await office.getByRole('button', { name: 'Nuova lavorazione' }).first().click();
  const dlg = office.getByRole('dialog');
  await dlg.getByPlaceholder('Codice dell’etichetta').fill(code);
  await dlg.getByText(`Codice ${code}`, { exact: false }).first().waitFor();
  const box = () => dlg.getByRole('group', { name: 'Lotto e scadenza calcolati' });
  assert.match((await box().innerText()).replace(/\s+/g, ' '), new RegExp(`Lotto ${todayLot} .*Scadenza ${it(plusYear(today))} produzione \\+ 12 mesi`), 'senza lotto scritto: invariato');
  await dlg.getByText('Lotto o scadenza diversi').click();
  // Verificatore della PR #92: 1-5 cifre → «Conferma e avvia» spento, con il motivo anche vicino al pulsante.
  const confirmBtn = dlg.getByRole('button', { name: 'Conferma e avvia' });
  const why = dlg.locator('footer').getByRole('status');
  await dlg.getByLabel('Lotto diverso').fill(todayLot.slice(0, 5));
  await why.filter({ hasText: 'Lotto diverso: Scrivi tutte e 6 le cifre del lotto.' }).waitFor();
  assert.equal(await confirmBtn.isDisabled(), true, '1-5 cifre: «Conferma e avvia» spento');
  await dlg.getByText('Lotto o scadenza diversi').click();
  assert.equal(await dlg.getByLabel('Lotto diverso').isVisible(), false, 'riquadro chiuso');
  assert.equal(await why.isVisible(), true, 'il motivo resta visibile vicino a «Conferma e avvia»');
  await office.screenshot({ path: join(out, 'lotto-6-ufficio-cinque-cifre.png'), fullPage: true });
  await dlg.getByText('Lotto o scadenza diversi').click();
  await dlg.getByLabel('Lotto diverso').fill('');
  assert.equal(await why.count(), 0, 'campo vuoto: nessun motivo');
  assert.equal(await confirmBtn.isEnabled(), true);
  log(`ufficio: «Lotto diverso» ${todayLot.slice(0, 5)} → «Conferma e avvia» spento, motivo vicino al pulsante anche a riquadro chiuso`);
  await dlg.getByLabel('Lotto diverso').fill(stockLot);
  await box().getByText(it(stockExpiry)).waitFor();
  assert.match((await box().innerText()).replace(/\s+/g, ' '), new RegExp(`Lotto ${stockLot} scritto a mano Scadenza ${it(stockExpiry)} la stessa del lotto già in magazzino`));
  assert.equal(await dlg.locator('.carton-label-date').innerText(), it(stockExpiry), 'anteprima dell’ufficio con la scadenza vera');
  await dlg.getByLabel('Lotto diverso').fill(typedLot);
  await box().getByText(it(plusYear(typedDay))).waitFor();
  await office.screenshot({ path: join(out, 'lotto-6-ufficio.png'), fullPage: true });
  await office.close();
  log(`ufficio: «Lotto diverso» ${stockLot} → ${it(stockExpiry)} (quella del magazzino); ${typedLot} nuovo → ${it(plusYear(typedDay))}`);
}

// «Usa il lotto proposto» chiude il campo.
await card().getByRole('button', { name: `Usa il lotto proposto ${todayLot}` }).tap();
assert.equal(await field().count(), 0);
assert.equal((await startBtn().innerText()).trim(), 'Avvia produzione');

// Caso 6 + 20: lotto nuovo scritto a mano, anteprima dell'etichetta, avvio, registro.
await lotGroup().getByRole('button', { name: 'Scrivi un altro lotto' }).tap();
await field().fill(typedLot);
const typedExpiry = plusYear(typedDay);
await page.getByText(`${typedLot} = ${it(typedDay)}. Scadenza ${it(typedExpiry)} (data del lotto + 12 mesi).`).waitFor();
assert.match(await facts(), new RegExp(`Lotto ${typedLot} Scadenza ${it(typedExpiry)}`));
assert.match(await preview().innerText(), new RegExp(`Lotto: ${typedLot}`), 'anteprima dell’etichetta con il lotto scritto');
assert.equal(await card().locator('.carton-label-date').innerText(), it(typedExpiry));
assert.equal((await startBtn().innerText()).trim(), `Avvia produzione con il lotto ${typedLot}`);
// Tipografia: nero (o bianco sui pulsanti pieni), peso 400 nelle parti nuove.
const typo = await page.evaluate(() => [...document.querySelectorAll('.ipad-lot-write *, [aria-label="Lotto"] *')].filter(e => !e.closest('svg') && e.childElementCount === 0 && e.textContent.trim()).map(e => getComputedStyle(e)).filter(s => !['rgb(0, 0, 0)', 'rgb(255, 255, 255)'].includes(s.color) || s.fontWeight !== '400').length);
assert.equal(typo, 0, 'testi neri o bianchi, peso 400');
await shot('lotto-3-scritto.png');
await startBtn().tap();
await page.getByText(`Produzione avviata: ${code}, lotto ${typedLot} (scritto a mano)`).waitFor();
let st = (await api()).state;
let run = st.sessions.find(s => s.status === 'active');
assert.deepEqual([run.lotCode, run.expiry, run.manualLot, run.label.lotText], [typedLot, typedExpiry, { proposed: todayLot }, typedLot]);
const hist = await (await fetch(base + '/api/workspace/history?q=' + encodeURIComponent('scritto a mano'))).json();
const row = JSON.stringify(hist.items ?? hist);
assert.match(row, new RegExp(`lotto ${typedLot} scritto a mano \\(proposto ${todayLot}\\)`), 'registro: lotto scritto e proposto');
assert.match(row, /Operatore PROVA/, 'registro: chi');
log(`avviato con il lotto ${typedLot} scritto a mano: lavorazione, etichetta e registro (proposto ${todayLot})`);
// Caso 19: a lavorazione aperta la schermata di avvio non c'è (il lotto non si cambia).
assert.equal(await page.getByText('Avvio della produzione').count(), 0);
assert.equal(await page.getByRole('button', { name: 'Scrivi un altro lotto' }).count(), 0);
await post({ type: 'production.count', sessionId: run.id, cartons: 5 });
await post({ type: 'production.close', sessionId: run.id });
st = (await api()).state;
const loaded = st.lots.find(l => l.id === st.sessions.find(s => s.id === run.id).loadedLotId);
assert.deepEqual([loaded.code, loaded.expiry, loaded.quantity], [typedLot, typedExpiry, 5], 'alla chiusura i cartoni entrano nel lotto scritto');

// Caso 17 corretto (collaudo, difetto 1): dopo un lotto scritto a mano chi non tocca niente riceve il lotto di oggi.
await pickArticle();
await lotGroup().getByRole('button', { name: `Lotto di oggi ${todayLot}` }).waitFor();
assert.equal(await lotGroup().getByRole('button', { name: /^Lotto già usato oggi/ }).count(), 0);
await shot('lotto-4-dopo-lotto-a-mano.png');
await startBtn().tap();
await page.getByText(`Produzione avviata: ${code}, lotto ${todayLot}`).waitFor();
run = (await api()).state.sessions.find(s => s.status === 'active');
assert.deepEqual([run.lotCode, run.manualLot], [todayLot, undefined]);
await post({ type: 'production.count', sessionId: run.id, cartons: 2 });
await post({ type: 'production.close', sessionId: run.id });
log(`dopo il lotto a mano ${typedLot}: senza tocchi lotto di oggi ${todayLot}, senza segno`);

// Casi 16: oggi l'articolo ha già il lotto di oggi; se ne scrivo un altro vale quello scritto.
await pickArticle();
await lotGroup().getByRole('button', { name: `Lotto già usato oggi ${todayLot}` }).waitFor();
await lotGroup().getByRole('button', { name: 'Scrivi un altro lotto' }).tap();
await field().fill(typedLot);
await page.getByText(`Oggi questo articolo ha già il lotto ${todayLot}: questa lavorazione userà il lotto ${typedLot}.`).waitFor();
await startBtn().tap();
await page.getByText(`Produzione avviata: ${code}, lotto ${typedLot} (scritto a mano)`).waitFor();
run = (await api()).state.sessions.find(s => s.status === 'active');
assert.deepEqual([run.lotCode, run.manualLot], [typedLot, { proposed: todayLot }]);
log(`oggi già ${todayLot}: scritto ${typedLot}, la lavorazione usa ${typedLot} (proposto ${todayLot} nel registro)`);

await post({ type: 'production.count', sessionId: run.id, cartons: 1 });
await post({ type: 'production.close', sessionId: run.id });

// R4: lotto scritto e non avviato, poi un altro articolo e di nuovo il primo → lotto proposto, campo chiuso.
await pickArticle();
await lotGroup().getByRole('button', { name: 'Scrivi un altro lotto' }).tap();
await field().fill(typedLot);
await startBtn().filter({ hasText: `con il lotto ${typedLot}` }).waitFor();
await page.getByLabel('Oppure scrivi il codice o l’EAN').fill('00311');
await page.getByRole('button', { name: 'Cerca' }).tap();
await page.getByRole('heading', { name: 'Altro articolo PROVA' }).waitFor();
await page.getByLabel('Oppure scrivi il codice o l’EAN').fill(code);
await page.getByRole('button', { name: 'Cerca' }).tap();
await lotGroup().getByRole('button', { name: `Lotto già usato oggi ${todayLot}` }).waitFor();
assert.equal(await field().count(), 0, 'il lotto scritto non ricompare');
assert.equal(await lotGroup().getByRole('button', { name: `Lotto già usato oggi ${todayLot}` }).getAttribute('aria-pressed'), 'true');
assert.equal((await startBtn().innerText()).trim(), 'Avvia produzione');
log(`R4: scritto ${typedLot}, altro articolo e ritorno → lotto proposto ${todayLot}, campo chiuso`);

// R5: domani (orologio della pagina un giorno avanti, solo vista: niente avvio) «Continua» → «Scrivi un altro lotto» →
// «Usa il lotto continuato» torna a «Continua»; a campo vuoto vale il continuato.
{
// Contesto a parte: l'orologio finto vale per tutto il contesto, non solo per la pagina.
const ctx2 = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: false });
const p2 = await ctx2.newPage();
p2.on('pageerror', e => errors.push(e.message));
await p2.clock.setFixedTime(new Date(Date.now() + 86_400_000));
await p2.goto(base + '/linea'); await p2.getByText('Etichetta del prodotto').waitFor();
await p2.getByLabel('Oppure scrivi il codice o l’EAN').fill(code);
await p2.getByRole('button', { name: 'Cerca' }).tap();
const g2 = p2.getByRole('group', { name: 'Lotto' });
const cont = g2.getByRole('button', { name: `Continua il lotto del ${it(today)} · ${todayLot}` });
await cont.tap();
assert.equal(await cont.getAttribute('aria-pressed'), 'true');
await g2.getByRole('button', { name: 'Scrivi un altro lotto' }).tap();
await p2.getByText(`Campo vuoto: si usa il lotto continuato ${todayLot}.`).waitFor();
assert.match((await p2.locator('.ipad-card', { hasText: 'Avvio della produzione' }).locator('.ipad-facts').innerText()).replace(/\s+/g, ' '), new RegExp(`Lotto ${todayLot}`));
await p2.getByRole('button', { name: `Usa il lotto continuato ${todayLot}` }).tap();
assert.equal(await cont.getAttribute('aria-pressed'), 'true', 'torna al lotto continuato');
assert.equal(await p2.getByLabel('Lotto scritto a mano (6 cifre: anno, mese, giorno)').count(), 0);
await p2.screenshot({ path: join(out, 'lotto-r5-continua.png'), fullPage: true });
await ctx2.close();
log(`R5: «Continua» ${todayLot} → «Scrivi un altro lotto» → «Usa il lotto continuato» torna a «Continua»`);
}

// R2: lotto di oggi FERMO e nessun lotto scritto → avviso giallo, «Avvia» acceso, nessun pulsante in più.
{
const st2 = (await api()).state;
await post({ type: 'lot.block', lotId: st2.lots.find(l => l.code === todayLot && l.productId === pid).id, blocked: 1 });
await pickArticle();
const warn = card().getByRole('status').filter({ hasText: `Il lotto ${todayLot} di oggi è FERMO (merce bloccata o reso)` });
await warn.waitFor();
assert.equal(await warn.evaluate(e => e.classList.contains('amber')), true, 'avviso giallo');
assert.deepEqual((await lotGroup().getByRole('button').allInnerTexts()).map(t => t.trim()), [`Lotto già usato oggi ${todayLot}`, 'Scrivi un altro lotto'], 'nessun pulsante in più');
assert.equal(await startBtn().isEnabled(), true, 'nessuna conferma: «Avvia» acceso');
await shot('lotto-r2-oggi-fermo.png');
await lotGroup().getByRole('button', { name: 'Scrivi un altro lotto' }).tap();
await field().fill(typedLot);
await startBtn().filter({ hasText: `con il lotto ${typedLot}` }).waitFor();
assert.equal(await warn.count(), 0, 'con un lotto scritto l’avviso sparisce');
log(`R2: lotto di oggi ${todayLot} FERMO → avviso giallo, «Avvia» acceso, nessun tocco in più`);
// R2 nell'ufficio (verificatore della PR #92): stesso avviso giallo, «Conferma e avvia» acceso, nessun passo in più.
const office = await browser.newPage({ viewport: { width: 1440, height: 900 } });
office.on('pageerror', e => errors.push(e.message));
await office.goto(base + '/#production'); await office.getByRole('button', { name: 'Nuova lavorazione' }).first().click();
const dlg = office.getByRole('dialog');
await dlg.getByPlaceholder('Codice dell’etichetta').fill(code);
const owarn = dlg.getByRole('status').filter({ hasText: `Il lotto ${todayLot} di oggi è FERMO (merce bloccata o reso): avviando, i cartoni nuovi entrano in quel lotto.` });
await owarn.waitFor();
assert.equal(await owarn.evaluate(e => e.classList.contains('amber')), true, 'avviso giallo nell’ufficio');
assert.equal(await dlg.getByRole('button', { name: 'Conferma e avvia' }).isEnabled(), true, 'l’avvio resta permesso');
await office.screenshot({ path: join(out, 'lotto-r2-ufficio-oggi-fermo.png'), fullPage: true });
await office.close();
log(`R2 ufficio: lotto di oggi ${todayLot} FERMO → avviso giallo, «Conferma e avvia» acceso`);
}

assert.deepEqual(errors.filter(e => !/favicon|Failed to load resource/.test(e)), [], 'nessun errore nella pagina');
await browser.close();
log('fatto: foto in ' + out);
