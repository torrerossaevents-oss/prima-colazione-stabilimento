/**
 * Flusso completo, pezzo F8b (14/12/2026): «Merce non partita», cartello «VENDUTA» e riepilogo prima del numero, su un
 * gestionale LOCALE con archivio di prova VUOTO. Solo dati PROVA. Si prova a 1440 px e a 390×844:
 * - finestra TeamSystem: prima di salvare il numero il riepilogo dice cliente, lotti, pedane e «si scarica adesso: sì/no,
 *   perché» (con lo scarico a mano acceso: no, con il motivo); un solo POST ts.issue per salvataggio;
 * - scheda dell'ordine › Altro › «Merce non partita»: «Parte più tardi» in cella; l'avviso sulla catena del freddo si
 *   vede prima del salvataggio; un solo POST order.notLeft; poi «Stampa il cartello VENDUTA» con le 4 informazioni
 *   (VENDUTA, cliente, documento, parte il gg/mm), nessun POST e nessun file scaricato;
 * - la scheda dice «Parte il gg/mm · in cella»; riaperta: «Parte più tardi» già registrato, «Non parte più» = un POST;
 * - chi ritira: «Parte più tardi» sul camion, niente cartello, la finestra si chiude;
 * - testo nero peso 400, niente scorrimento orizzontale, pulsanti e campi di almeno 44 px a 390 px.
 * Uso: gestionale di prova acceso e vuoto, poi: node tests/ui/scarico.mjs http://127.0.0.1:5213 <cartella fuori dal repo>
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-scarico-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { action = await withSheet(base, action);
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'scarico-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue;
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const plusDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const dm = day => day.slice(8, 10) + '/' + day.slice(5, 7);
const dmy = day => day.split('-').reverse().join('/');

// Dati PROVA. 00123: 261204 (200), 261205 (100). 00124: 261206 (100). Un solo mezzo attivo.
for (const [code, name] of [['00123', 'Cornetto vuoto PROVA'], ['00124', 'Cornetto albicocca PROVA']]) await post({ type: 'product.add', product: { code, name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const pid = code => s.products.find(p => p.code === code).id;
for (const [p, code, expiry, quantity] of [['00123', '261204', '2027-12-04', 200], ['00123', '261205', '2027-12-05', 100], ['00124', '261206', '2027-12-06', 100]])
  await post({ type: 'lot.receive', lot: { productId: pid(p), code, expiry, area: 'Cella PROVA', quantity } });
await post({ type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }] } });
await post({ type: 'customer.add', customer: { code: '8103', name: 'Forno PROVA Verdi', delivery: 'ritira', addresses: [] } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03' } });
await post({ type: 'carichi.update', settings: { autoUnload: true } }); // scarico al numero acceso: si pubblica spento (revisione #78, difetto 6)
s = await stateOf();
const lot = code => s.lots.find(l => l.code === code).id;
const M1 = s.vehicles[0].id;
const newOrder = async (code, lines) => { const c = s.customers.find(x => x.code === code); await post({ type: 'order.create', order: { customerId: c.id, delivery: c.delivery, ...(c.delivery === 'ritira' ? {} : { deliveryAddressId: c.addresses[0].id }), lines: lines.map(([l, quantity]) => ({ lotId: lot(l), quantity })) } }); return (await stateOf()).orders.at(-1).id; };
// A: consegniamo noi, 54 + 10, pedane confermate e mezzo M1, già passato a TeamSystem (numero da scrivere).
const A = await newOrder('8101', [['261204', 54], ['261206', 10]]);
await post({ type: 'order.prepare', orderId: A, load: { pallets: [{ k: 'intera', r: [[lot('261204'), 54]] }, { k: 'strati', r: [[lot('261206'), 10]] }], vehicleId: M1, epalOut: 2 } });
await post({ type: 'ts.send', groups: [{ orderIds: [A], kind: 'DDT' }] });
// B: ritira il cliente, 30 dal 261205, pronto e non ancora passato (scheda «Da passare»).
const B = await newOrder('8103', [['261205', 30]]);
await post({ type: 'order.prepare', orderId: B });

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/409|Conflict/.test(m.text())) errors.push(m.text()); });
const sent = []; page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/workspace')) sent.push(r.postDataJSON()?.action); });
const downloads = []; page.on('download', d => downloads.push(d.suggestedFilename()));
const short = id => 'Ordine ' + id.slice(0, 8).toUpperCase();
const card = id => page.locator('article.oc', { hasText: short(id) }).first();
const order = async id => (await stateOf()).orders.find(o => o.id === id);
const tsDialog = () => page.getByRole('dialog', { name: 'TeamSystem', exact: true });
const nlDialog = name => page.getByRole('dialog', { name: `Merce non partita – ${name}`, exact: true });
const goOrders = async () => {
  // Stesso indirizzo con #: goto non ricarica; reload rilegge lo stato cambiato dall'API (scarico a mano).
  if (page.url().startsWith(base + '/#')) { await page.goto(base + '/#orders'); await page.reload(); } else await page.goto(base + '/#orders');
  await page.waitForLoadState('networkidle');
  const all = page.getByRole('button', { name: 'Mostra tutti' }); if (await all.count()) await all.click();
};
const openTs = async () => { await goOrders(); await page.getByRole('button', { name: 'TeamSystem', exact: true }).click(); await tsDialog().waitFor(); };
const closeTs = async () => { await tsDialog().getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click(); await tsDialog().waitFor({ state: 'detached' }); };
const openNotLeft = async (id, name) => {
  await goOrders();
  await card(id).locator('summary', { hasText: 'Altro' }).click();
  await card(id).getByRole('button', { name: 'Merce non partita', exact: true }).click();
  await nlDialog(name).waitFor();
};
/** Il cartello si manda in stampa: si cattura il testo e si salva un PDF della pagina di stampa per la foto. */
const stubPrint = () => page.evaluate(() => { window.__printed = []; window.print = () => { const el = document.querySelector('.pick-print[data-kind="sold-sign"]'); window.__printed.push(el ? el.innerText : ''); }; });

/** Testo nero su chiaro e bianco su scuro, peso 400; niente esce a destra; con minTouch pulsanti e campi alti almeno 44 px. */
async function look(where, root, minTouch = false) {
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
  const report = await root.evaluate((root, minTouch) => {
    const bad = [];
    const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
    const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const seen = new Set();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement; if (!el || seen.has(el) || !walker.currentNode.textContent.trim() || el.closest('style')) continue; seen.add(el);
      const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none' || el.closest('svg') || !el.getClientRects().length) continue;
      const dark = isDark(bgOf(el)); const ok = dark ? st.color === 'rgb(255, 255, 255)' : st.color === 'rgb(0, 0, 0)';
      if (st.fontWeight !== '400' || !ok) bad.push(`${el.tagName.toLowerCase()}.${el.className} «${walker.currentNode.textContent.trim().slice(0, 30)}» ${st.color} w${st.fontWeight}`);
    }
    const small = minTouch ? [...root.querySelectorAll('button, .segmented label, input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea')].filter(x => x.getClientRects().length && x.getBoundingClientRect().height < 43.5).map(x => `${x.tagName.toLowerCase()} «${(x.textContent || x.name || x.ariaLabel || '').trim().slice(0, 25)}» ${Math.round(x.getBoundingClientRect().height)}`) : [];
    const wide = [...root.querySelectorAll('*')].filter(x => x.getClientRects().length && x.getBoundingClientRect().right > window.innerWidth + 1).map(x => `${x.tagName.toLowerCase()}.${x.className}`).slice(0, 5);
    return { bad, small, wide, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
  }, minTouch);
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.deepEqual(report.small, [], `${where}: pulsanti e campi di almeno 44 px`);
  assert.deepEqual(report.wide, [], `${where}: niente esce a destra`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}

// 1. Riepilogo prima del numero, «Da passare» (chi ritira, non ancora passato): sì, si scarica adesso.
await openTs();
const draftB = tsDialog().locator('article.ts-draft', { hasText: 'Forno PROVA Verdi' });
await draftB.getByLabel('Numero di TeamSystem').fill('45');
await draftB.getByRole('button', { name: 'Salva il numero' }).click();
const sumB = draftB.getByRole('group', { name: 'Riepilogo prima del numero' });
await sumB.waitFor();
const textB = await sumB.innerText();
for (const t of ['Forno PROVA Verdi', '00123 · lotto 261205 · 30 CRT', 'Pedane: pedane non confermate · ritira il cliente', 'Si scarica adesso: sì, il magazzino scende subito di 30 CRT']) assert.ok(textB.includes(t), `riepilogo B: «${t}» in «${textB}»`);
assert.equal(sent.length, 0, 'nessun POST prima della conferma');
await look('riepilogo prima del numero 1440', tsDialog());
await tsDialog().screenshot({ path: `${out}/riepilogo-numero-1440.png` });
await draftB.getByRole('button', { name: 'Sì, salva il numero' }).click();
await page.getByText(/Numero salvato: .* 45 del /).first().waitFor();
assert.deepEqual(sent.map(a => a.type), ['ts.issue'], 'un solo POST ts.issue');
assert.equal((await order(B)).status, 'dispatched', 'B scaricato al numero');
await closeTs();
log('riepilogo prima del numero: cliente, lotti, pedane, «si scarica adesso: sì»; un solo POST; B scaricato');

// 2. «In TeamSystem» con lo scarico automatico spento: «no», con il motivo. Poi acceso: «sì» con pedane e mezzo, un POST.
await post({ type: 'carichi.update', settings: { autoUnload: false } });
await openTs();
await tsDialog().getByRole('tab', { name: /In TeamSystem/ }).click();
const waitA = tsDialog().locator('article.ts-wait', { hasText: 'Market PROVA Bianchi' });
await waitA.getByRole('button', { name: 'Scrivi il numero a mano' }).click();
await waitA.getByLabel('Numero di TeamSystem').fill('812');
await waitA.getByText('Si scarica adesso: no. Perché: Scarico automatico spento in Configurazione: registra la partenza a mano.').waitFor();
await closeTs();
await post({ type: 'carichi.update', settings: { autoUnload: true } });
await openTs();
await tsDialog().getByRole('tab', { name: /In TeamSystem/ }).click();
await waitA.getByRole('button', { name: 'Scrivi il numero a mano' }).click();
await waitA.getByLabel('Numero di TeamSystem').fill('812');
const sumA = waitA.getByRole('group', { name: 'Riepilogo prima del numero' });
await sumA.getByText('Si scarica adesso: sì, il magazzino scende subito di 64 CRT').waitFor();
const textA = await sumA.innerText();
for (const t of ['00123 · lotto 261204 · 54 CRT', '00124 · lotto 261206 · 10 CRT', 'Pedane: 2 pedane: P1 intera, P2 resto · Furgone PROVA 1']) assert.ok(textA.includes(t), `riepilogo A: «${t}»`);
const before2 = sent.length;
await waitA.getByRole('button', { name: 'Registra il numero' }).click();
await page.getByText(/Numero registrato: DDT 812/).first().waitFor();
assert.deepEqual(sent.slice(before2).map(a => a.type), ['ts.issue'], 'un solo POST ts.issue');
assert.equal((await order(A)).status, 'dispatched', 'A scaricato al numero');
await closeTs();
log('«In TeamSystem»: con lo scarico a mano «no, perché…»; spento «sì» con pedane e mezzo; un POST; A scaricato');

// 3. «Merce non partita» › «Parte più tardi» in cella: avviso sulla catena del freddo prima del salvataggio, un POST.
await openNotLeft(A, 'Market PROVA Bianchi');
const nl = nlDialog('Market PROVA Bianchi');
await nl.getByText('Merce scaricata con DDT 812 del ' + dmy(today)).waitFor();
assert.equal(await nl.getByRole('button', { name: 'Registra: parte più tardi' }).isDisabled(), true, 'senza scelta il salvataggio è spento');
await nl.getByText('Parte più tardi', { exact: true }).click();
const day = plusDays(today, 3);
await nl.getByLabel('Giorno della partenza').fill(day);
await nl.getByText('In cella', { exact: true }).click();
await nl.getByText('Merce surgelata ferma in cella: controlla la temperatura (catena del freddo) prima di farla ripartire; se non è sicura usa «Non parte più».').waitFor();
await nl.getByLabel('Motivo').fill('Il cliente ha chiesto di spostare la consegna (prova)');
const before3 = sent.length;
assert.equal(before3, 2, 'fin qui solo i due POST ts.issue');
await look('merce non partita 1440', nl);
await nl.screenshot({ path: `${out}/merce-non-partita-1440.png` });
await nl.getByRole('button', { name: 'Registra: parte più tardi' }).click();
await nl.getByText(/Registrato: la merce parte il/).waitFor();
assert.deepEqual(sent.slice(before3), [{ type: 'order.notLeft', orderId: A, n: 1, mode: 'later', day, where: 'cella', reason: 'Il cliente ha chiesto di spostare la consegna (prova)' }], 'un solo POST order.notLeft');
log('«Parte più tardi» in cella: avviso sul freddo visibile prima di salvare, un solo POST');

// 4. Cartello «VENDUTA»: le 4 informazioni, nessun POST, nessun file.
await stubPrint();
const before4 = sent.length;
await nl.getByRole('button', { name: 'Stampa il cartello VENDUTA' }).click();
await page.waitForFunction(() => window.__printed?.length === 1);
const printed = await page.evaluate(() => window.__printed[0]);
for (const t of ['VENDUTA', 'Market PROVA Bianchi', `DDT 812 del ${dm(today)}`, `PARTE IL ${dm(day)}`]) assert.ok(printed.includes(t), `cartello: «${t}» in «${printed}»`);
assert.equal(sent.length, before4, 'la stampa non salva niente');
// Foto del cartello come esce in stampa (A4 orizzontale).
await page.emulateMedia({ media: 'print' });
await page.evaluate(() => document.body.classList.add('printing-pick'));
await page.locator('.pick-print[data-kind="sold-sign"] .sold-sign').screenshot({ path: `${out}/cartello-venduta.png` });
const fits = await page.locator('.pick-print[data-kind="sold-sign"] .sold-sign').evaluate(el => [...el.children].every(c => c.scrollWidth <= c.clientWidth + 1 && c.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1));
assert.ok(fits, 'il cartello sta nella pagina');
const style = await page.locator('.pick-print[data-kind="sold-sign"] .sold-sign-title').evaluate(el => { const st = getComputedStyle(el); return [st.color, st.fontWeight, parseFloat(st.fontSize)]; });
assert.deepEqual(style.slice(0, 2), ['rgb(0, 0, 0)', '400']); assert.ok(style[2] > 150, `VENDUTA molto grande (${style[2]} px)`);
await page.pdf({ path: `${out}/cartello-venduta.pdf`, landscape: true, format: 'A4', printBackground: true });
await page.evaluate(() => { document.body.classList.remove('printing-pick'); window.dispatchEvent(new Event('afterprint')); });
await page.emulateMedia({ media: 'screen' });
assert.deepEqual(downloads, [], 'nessun file scaricato');
log('cartello VENDUTA: VENDUTA, cliente, DDT 812, «PARTE IL», nero peso 400, nessun POST, nessun file');
await nl.getByRole('button', { name: 'Chiudi', exact: true }).click();
await nl.waitFor({ state: 'detached' });

// 5. Scheda: «Parte il gg/mm · in cella»; riaperta, «Non parte più» con un POST.
await goOrders();
await card(A).getByText(`Parte il ${dm(day)} · in cella`).waitFor();
await card(A).getByText(new RegExp(`Merce non partita: parte il ${dmy(day)}, in cella`)).waitFor();
await card(A).screenshot({ path: `${out}/scheda-parte-piu-tardi-1440.png` });
await openNotLeft(A, 'Market PROVA Bianchi');
await nl.getByText(`Già registrato: parte il ${dm(day)}, in cella.`).waitFor();
await nl.getByText('Parte più tardi', { exact: true }).click();
await nl.getByText(/«Parte più tardi» è già registrato/).waitFor();
assert.equal(await nl.getByRole('button', { name: 'Registra: parte più tardi' }).isDisabled(), true, 'seconda volta: spento');
await nl.getByText('Non parte più', { exact: true }).click();
await nl.getByText(/La merce torna nel suo lotto, bloccata/).waitFor();
await nl.getByLabel('Motivo').fill('Il cliente ha annullato (prova)');
const before5 = sent.length;
await nl.getByRole('button', { name: 'Registra: non parte più' }).click();
await nl.waitFor({ state: 'detached' });
assert.deepEqual(sent.slice(before5), [{ type: 'order.notLeft', orderId: A, n: 1, mode: 'never', reason: 'Il cliente ha annullato (prova)' }], 'un solo POST order.notLeft');
const a5 = await order(A); assert.equal(a5.status, 'cancelled');
await card(A).getByText(/Merce non partita, non parte più: tornata nel suo lotto, bloccata/).waitFor();
const moreA = card(A).locator('summary', { hasText: 'Altro' });
if (await moreA.count()) { await moreA.click(); assert.equal(await card(A).getByRole('button', { name: 'Merce non partita', exact: true }).count(), 0, 'dopo «Non parte più» la voce non c’è più'); await moreA.click(); }
log('scheda: «Parte il … · in cella»; seconda volta spenta; «Non parte più» un POST, ordine annullato, voce sparita');

// 6. Chi ritira: «Parte più tardi» sul camion, niente cartello, la finestra si chiude.
await openNotLeft(B, 'Forno PROVA Verdi');
const nlB = nlDialog('Forno PROVA Verdi');
await nlB.getByText('Parte più tardi', { exact: true }).click();
await nlB.getByText('Sul camion', { exact: true }).click();
await nlB.getByText(/Merce surgelata ferma sul camion/).waitFor();
await nlB.getByLabel('Motivo').fill('Il cliente non è passato (prova)');
const before6 = sent.length;
await nlB.getByRole('button', { name: 'Registra: parte più tardi' }).click();
await nlB.waitFor({ state: 'detached' });
assert.equal(sent.length - before6, 1, 'un solo POST');
assert.equal((await order(B)).documents.find(d => d.quantities.length).late.where, 'camion');
log('ritiro: «Parte più tardi» sul camion, un POST, niente cartello');

// 7. 390×844: niente scorrimento orizzontale, pulsanti e campi di almeno 44 px.
await page.setViewportSize({ width: 390, height: 844 });
await openNotLeft(B, 'Forno PROVA Verdi');
await nlB.getByText('Non parte più', { exact: true }).click();
await nlB.getByLabel('Motivo').fill('prova');
await look('merce non partita 390', nlB, true);
await nlB.screenshot({ path: `${out}/merce-non-partita-390.png` });
await nlB.getByRole('button', { name: 'Indietro' }).click();
await card(B).screenshot({ path: `${out}/scheda-ritiro-390.png` });
// Sulla scheda i 44 px valgono con il tocco (pointer: coarse, regole di prima): qui solo colore, peso e larghezza.
await look('scheda 390', card(B));
log('390×844: testo nero peso 400, niente scorrimento, pulsanti e campi di almeno 44 px');

assert.deepEqual(downloads, [], 'nessun file scaricato in tutta la prova');
assert.deepEqual(errors, [], 'nessun errore nella pagina');
await browser.close();
console.log('TUTTO VERDE');
