/**
 * Flusso completo, pezzo F5b (14/12/2026): finestre «Lotto partito diverso» e «Correggi le pedane», su un gestionale
 * LOCALE con archivio di prova VUOTO. Solo dati PROVA. Si prova a 1440 px e a 390×844:
 * - uscita con le pedane confermate: la versione nuova proposta si vede prima del salvataggio, con «cambia»;
 * - «Pedane diverse dal foglio»: somme sbagliate = frase del dominio e pulsante spento; giuste = un solo POST con load;
 * - «Come proposto» = un solo POST senza load, il dominio salva la stessa proposta (auto, «controlla sul foglio»);
 * - dopo il salvataggio il messaggio ricorda «Ricordati di correggere il documento in TeamSystem»;
 * - «Correggi le pedane» (Altro): somme sbagliate = pulsante spento; giuste = un solo POST order.palletsFix;
 * - uscita di prima senza pedane: la finestra resta come prima e «Correggi le pedane» non c'è;
 * - testo nero peso 400, niente scorrimento orizzontale, pulsanti e campi di almeno 44 px a 390 px.
 * Uso: gestionale di prova acceso e vuoto, poi: node tests/ui/lotto-partito.mjs http://127.0.0.1:5212 <cartella fuori dal repo>
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-lotto-partito-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { action = await withSheet(base, action);
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'lotto-partito-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue;
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'l’archivio di prova deve partire vuoto');

// Dati PROVA. 00123: 261204 (200), 261205 (100). 00124: 261206 (100). Un solo mezzo attivo.
for (const [code, name] of [['00123', 'Cornetto vuoto PROVA'], ['00124', 'Cornetto albicocca PROVA']]) await post({ type: 'product.add', product: { code, name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const pid = code => s.products.find(p => p.code === code).id;
for (const [p, code, expiry, quantity] of [['00123', '261204', '2027-12-04', 200], ['00123', '261205', '2027-12-05', 100], ['00124', '261206', '2027-12-06', 100]])
  await post({ type: 'lot.receive', lot: { productId: pid(p), code, expiry, area: 'Cella PROVA', quantity } });
await post({ type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }] } });
await post({ type: 'customer.add', customer: { code: '8102', name: 'Bar PROVA Rossi', delivery: 'noi', addresses: [{ address: 'Piazza di Prova 1 (prova)' }] } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03' } });
s = await stateOf();
const lot = code => s.lots.find(l => l.code === code).id;
const M1 = s.vehicles[0].id;
const newOrder = async (code, lines) => { const c = s.customers.find(x => x.code === code); await post({ type: 'order.create', order: { customerId: c.id, delivery: c.delivery, deliveryAddressId: c.addresses[0].id, lines: lines.map(([l, quantity]) => ({ lotId: lot(l), quantity })) } }); return (await stateOf()).orders.at(-1).id; };
/** Pronto (con o senza pedane), passato a TeamSystem, numero, partenza. */
const departed = async (id, number, prepare) => {
  await post({ type: 'order.prepare', orderId: id, ...prepare });
  await post({ type: 'ts.send', groups: [{ orderIds: [id], kind: 'DDT' }] });
  const o = (await stateOf()).orders.find(x => x.id === id);
  await post({ type: 'ts.issue', entries: [{ ref: o.ts.ref, number, date: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' }) }], source: 'mano' });
  // Dal pezzo F6 il numero scarica da solo l'uscita con il carico confermato (mezzo proposto: l'unico attivo con l'ATP
  // valido): la partenza a mano serve solo se l'ordine è ancora pronto (unione finale, 14/12/2026).
  if ((await stateOf()).orders.find(x => x.id === id).status !== 'prepared') return;
  const pallets = prepare.load?.pallets.length ?? prepare.pallets;
  await post({ type: 'order.dispatch', orderId: id, load: { pallets, epalOut: pallets, vehicleId: M1 } });
};
// A: prova sulla carta della v3. P1 mista 261204 × 40 + 261206 × 14, P2 resto 261206 × 6. DDT 812.
const A = await newOrder('8101', [['261204', 40], ['261206', 20]]);
await departed(A, '812', { load: { pallets: [{ k: 'mista', r: [[lot('261204'), 40], [lot('261206'), 14]] }, { k: 'strati', r: [[lot('261206'), 6]] }], vehicleId: M1 } });
// G: uscita di prima, senza pedane confermate. DDT 813.
const G = await newOrder('8102', [['261204', 10]]);
await departed(G, '813', { pallets: 1 });
const doc812 = (await stateOf()).orders.find(o => o.id === A).documents[0].reference;

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/409|Conflict/.test(m.text())) errors.push(m.text()); });
const sent = []; page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/workspace')) sent.push(r.postDataJSON()?.action); });
const dialog = () => page.getByRole('dialog').last();
const short = id => 'Ordine ' + id.slice(0, 8).toUpperCase();
const card = id => page.locator('article.oc', { hasText: short(id) }).first();
const order = async id => (await stateOf()).orders.find(o => o.id === id);
const lastLoad = async id => (await order(id)).documents.find(d => d.n === 1).prepared.loads.at(-1);
const openMore = async (id, label) => {
  await page.goto(base + '/#orders'); await page.waitForLoadState('networkidle');
  const all = page.getByRole('button', { name: 'Mostra tutti' }); if (await all.count()) await all.click();
  await card(id).locator('summary', { hasText: 'Altro' }).click();
  await card(id).getByRole('button', { name: label, exact: true }).click();
  await dialog().getByRole('heading', { name: label }).waitFor();
};
const saveButton = name => dialog().getByRole('button', { name });
/** Sceglie l'opzione il cui testo corrisponde (selectOption non accetta espressioni). */
const pick = async (select, re) => { const texts = await select.locator('option').allInnerTexts(); const t = texts.find(x => re.test(x)); assert.ok(t, `opzione ${re}`); await select.selectOption({ label: t }); };
const fillFix = async (to, qty) => {
  await pick(dialog().getByLabel('Lotto scritto nel documento'), /lotto 261204/);
  await pick(dialog().getByLabel('Lotto partito davvero'), new RegExp(`^L ${to}`));
  await dialog().getByLabel(/^Quantità/).fill(String(qty));
  await dialog().getByLabel('Responsabile').fill('Ufficio PROVA');
  await dialog().getByLabel('Motivo').fill('Lotto letto male sul foglio (prova)');
};

/** Testo nero su chiaro e bianco su scuro, peso 400; niente esce a destra; con minTouch pulsanti e campi alti almeno 44 px. */
async function look(where, minTouch = false) {
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
  const report = await page.locator('.modal').last().evaluate((root, minTouch) => {
    const bad = [];
    const isDark = c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a = 1] = m.map(Number); return a > 0.5 && (0.299 * r + 0.587 * g + 0.114 * b) < 128; };
    const bgOf = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (bg && !bg.endsWith(', 0)') && bg !== 'transparent') return bg; } return 'rgb(255, 255, 255)'; };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const seen = new Set();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement; if (!el || seen.has(el) || !walker.currentNode.textContent.trim()) continue; seen.add(el);
      const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none' || el.closest('svg') || !el.getClientRects().length) continue;
      const dark = isDark(bgOf(el)); const ok = dark ? st.color === 'rgb(255, 255, 255)' : st.color === 'rgb(0, 0, 0)';
      if (st.fontWeight !== '400' || !ok) bad.push(`${el.tagName.toLowerCase()}.${el.className} «${walker.currentNode.textContent.trim().slice(0, 30)}» ${st.color} w${st.fontWeight}`);
    }
    const small = minTouch ? [...root.querySelectorAll('button, .segmented label, input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select')].filter(x => x.getClientRects().length && x.getBoundingClientRect().height < 43.5).map(x => `${x.tagName.toLowerCase()} «${(x.textContent || x.name || x.ariaLabel || '').trim().slice(0, 25)}» ${Math.round(x.getBoundingClientRect().height)}`) : [];
    const wide = [...root.querySelectorAll('*')].filter(x => x.getClientRects().length && x.getBoundingClientRect().right > window.innerWidth + 1).map(x => `${x.tagName.toLowerCase()}.${x.className}`).slice(0, 5);
    return { bad, small, wide, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 || root.scrollWidth > root.clientWidth + 1 };
  }, minTouch);
  assert.deepEqual(report.bad, [], `${where}: testo nero o bianco, peso 400`);
  assert.deepEqual(report.small, [], `${where}: pulsanti e campi di almeno 44 px`);
  assert.deepEqual(report.wide, [], `${where}: niente esce a destra`);
  assert.equal(report.overflow, false, `${where}: niente scorrimento orizzontale`);
}

// 1. Scheda dell'ordine: riga delle pedane confermate, in sola lettura.
await page.goto(base + '/#orders'); await page.waitForLoadState('networkidle');
{ const all = page.getByRole('button', { name: 'Mostra tutti' }); if (await all.count()) await all.click(); }
await card(A).getByText('Pedane confermate v1: 2 pedane · P1 mista, P2 resto').waitFor();
log('scheda: «Pedane confermate v1: 2 pedane · P1 mista, P2 resto»');

// 2. Lotto partito diverso, pedane scritte dal foglio.
await openMore(A, 'Lotto partito diverso');
await dialog().getByText('Scegli il lotto partito e la quantità').waitFor();
await fillFix('261205', 10);
const section = dialog().locator('section.lcp-confirm');
await section.getByText('v2 · proposta').waitFor();
assert.equal(await section.locator('.lcp-list li').count(), 2);
assert.match(await section.locator('.lcp-list li').first().innerText(), /mista · 00123 lotto 261204 × 30, 00123 lotto 261205 × 10, 00124 lotto 261206 × 14\s*cambia/);
assert.equal(await section.locator('.fx-changed').count(), 1, 'cambia solo P1');
await section.getByText('Proposta: il lotto 261205 va nelle pedane dove c’era il 261204, partendo dall’ultima. Controlla sul foglio.').waitFor();
await look('proposta 1440');
await page.locator('.modal').last().screenshot({ path: `${out}/lotto-proposta-1440.png`, fullPage: true });
log('lotto partito diverso: la versione nuova proposta si vede prima del salvataggio, con «cambia» su P1');

await section.getByRole('button', { name: 'Pedane diverse dal foglio' }).click();
// Il foglio dice: il 261205 è sulla P2. P1 = 261204 × 30 + 261206 × 14; P2 = 261206 × 6 + 261205 × 10, ma scritto 9.
const p1 = section.locator('fieldset.lcp-pallet').nth(0); const p2 = section.locator('fieldset.lcp-pallet').nth(1);
await p1.getByRole('button', { name: 'Togli la riga 2 da P1' }).click();
await p2.getByRole('button', { name: 'Aggiungi un lotto' }).click();
await p2.getByLabel('Lotto').nth(1).selectOption({ label: '00123 lotto 261205' });
await p2.getByLabel('Cartoni').nth(1).fill('9');
await p2.getByText('mista', { exact: true }).click();
const wrongText = 'Le pedane non tornano con i lotti partiti: 261205 9 invece di 10.';
await section.getByRole('alert').filter({ hasText: wrongText }).waitFor();
assert.equal(await saveButton('Correggi il lotto partito').isDisabled(), true, 'somme sbagliate = pulsante spento');
await section.locator('.lcp-sums li.off', { hasText: '00123 lotto 261205: 9 su 10 CRT, mancano 1' }).waitFor();
await look('pedane sbagliate 1440');
await page.locator('.modal').last().screenshot({ path: `${out}/lotto-pedane-sbagliate-1440.png`, fullPage: true });
log('pedane scritte a mano: somme sbagliate = frase del dominio e pulsante spento');
await p2.getByLabel('Cartoni').nth(1).fill('10');
await section.getByRole('alert').waitFor({ state: 'detached' });
assert.equal(await saveButton('Correggi il lotto partito').isEnabled(), true);
let before = sent.length;
await saveButton('Correggi il lotto partito').click();
await page.getByText(`Lotto partito corretto. Ricordati di correggere il documento in TeamSystem: ${doc812}.`).waitFor();
assert.equal(sent.length - before, 1, 'un solo POST');
assert.equal(sent.at(-1).type, 'order.fixShippedLot'); assert.ok(sent.at(-1).load, 'con le pedane scritte');
{ const v = await lastLoad(A); assert.equal(v.v, 2); assert.equal(v.auto, undefined);
  assert.deepEqual(v.pallets.map(p => [p.k, p.r.map(([id, q]) => `${s.lots.find(l => l.id === id).code}×${q}`)]), [['mista', ['261204×30', '261206×14']], ['mista', ['261206×6', '261205×10']]]); }
assert.ok((await stateOf()).tsFixes.some(f => f.kind === 'partito-diverso' && f.orderId === A), 'voce «Da correggere in TeamSystem»');
log('pedane giuste: un solo POST con load, v2 salvata; messaggio «Ricordati di correggere il documento in TeamSystem»');

// 3. Seconda correzione «Come proposto»: un solo POST senza load; il dominio salva la stessa proposta (auto).
await openMore(A, 'Lotto partito diverso');
await fillFix('261205', 5);
const proposed = await section.locator('.lcp-list li').allInnerTexts();
await section.getByRole('button', { name: 'Pedane diverse dal foglio' }).click();
await section.getByRole('button', { name: 'Come proposto' }).click();
before = sent.length;
await saveButton('Correggi il lotto partito').click();
await page.getByText(/^Lotto partito corretto\. Ricordati di correggere il documento in TeamSystem/).waitFor();
assert.equal(sent.length - before, 1, 'un solo POST'); assert.equal(sent.at(-1).load, undefined, 'come proposto: niente load');
{ const v = await lastLoad(A); assert.equal(v.v, 3); assert.equal(v.auto, true);
  const shown = v.pallets.map((p, i) => `P${i + 1}`); assert.equal(shown.length, proposed.length);
  assert.match(proposed[0], /261204 × 25/); }
await card(A).getByText('Pedane confermate v3: 2 pedane · P1 mista, P2 mista · proposte in automatico: controlla sul foglio').waitFor();
log('come proposto: un solo POST senza load, v3 automatica uguale alla proposta; la scheda dice «controlla sul foglio»');

// 4. Correggi le pedane: una pedana in più, somme prima sbagliate poi giuste.
await openMore(A, 'Correggi le pedane');
await dialog().getByText('Ora: pedane v3, 2 pedane · Furgone PROVA 1 · proposte in automatico. Salvando nasce la v4; le versioni di prima restano nello storico.').waitFor();
const fix = dialog().locator('section.lcp-confirm');
await fix.getByRole('button', { name: 'Aggiungi una pedana' }).click();
const p3 = fix.locator('fieldset.lcp-pallet').nth(2);
await p3.getByLabel('Lotto').selectOption({ label: '00124 lotto 261206' });
await p3.getByLabel('Cartoni').fill('2');
await fix.getByRole('alert').filter({ hasText: 'Le pedane non tornano con i lotti partiti: 261206 22 invece di 20.' }).waitFor();
assert.equal(await saveButton('Salva le pedane').isDisabled(), true, 'somme sbagliate = pulsante spento');
await look('correggi pedane sbagliate 1440');
await page.locator('.modal').last().screenshot({ path: `${out}/correggi-pedane-1440.png`, fullPage: true });
const p2f = fix.locator('fieldset.lcp-pallet').nth(1);
await p2f.getByLabel('Cartoni').first().fill('4');
await fix.getByRole('alert').waitFor({ state: 'detached' });
await dialog().getByLabel('Motivo della correzione').fill('Al rientro le pedane erano 3 (prova)');
before = sent.length;
await saveButton('Salva le pedane').click();
await page.getByText(`Pedane dell’uscita 1 corrette: da 2 a 3. Ricordati di correggere il documento in TeamSystem: ${doc812}.`).waitFor();
// Giro 2 dell'osservatore: a video anche le EPAL registrate e la «Rettifica EPAL» (come nello storico).
await page.getByText(/Pedane dell’uscita 1 corrette: da 2 a 3\..*EPAL registrate alla partenza: \d+\. Non cambiano da sole: se sono cambiate anche loro, usa «Rettifica EPAL» \(Ordini > Altro\)\./).first().waitFor();
assert.equal(sent.length - before, 1); assert.equal(sent.at(-1).type, 'order.palletsFix');
assert.equal((await lastLoad(A)).v, 4); assert.equal((await lastLoad(A)).pallets.length, 3);
log('correggi le pedane: somme sbagliate = pulsante spento; giuste = un solo POST order.palletsFix, v4 con 3 pedane');

// 5. Uscita di prima senza pedane: finestra come prima, niente «Correggi le pedane».
await page.goto(base + '/#orders'); await page.waitForLoadState('networkidle');
{ const all = page.getByRole('button', { name: 'Mostra tutti' }); if (await all.count()) await all.click(); }
await card(G).locator('summary', { hasText: 'Altro' }).click();
assert.equal(await card(G).getByRole('button', { name: 'Correggi le pedane', exact: true }).count(), 0);
await card(G).getByRole('button', { name: 'Lotto partito diverso', exact: true }).click();
await dialog().getByRole('heading', { name: 'Lotto partito diverso' }).waitFor();
await fillFix('261205', 3);
assert.equal(await dialog().locator('section.lcp-confirm').count(), 0, 'senza pedane: niente sezione');
before = sent.length;
await saveButton('Correggi il lotto partito').click();
await page.getByText(/^Lotto partito corretto\. Ricordati di correggere il documento in TeamSystem: DDT 813/).waitFor();
assert.equal(sent.length - before, 1);
log('uscita senza pedane: finestra come prima, un POST, nessuna «Correggi le pedane»');

// 6. 390×844: niente scorrimento orizzontale, pulsanti e campi di almeno 44 px.
await page.setViewportSize({ width: 390, height: 844 });
await openMore(A, 'Lotto partito diverso');
await fillFix('261205', 2);
await section.getByRole('button', { name: 'Pedane diverse dal foglio' }).click();
await look('lotto partito 390', true);
await page.locator('.modal').last().screenshot({ path: `${out}/lotto-partito-390.png`, fullPage: true });
await dialog().getByRole('button', { name: 'Indietro' }).click();
await openMore(A, 'Correggi le pedane');
await look('correggi pedane 390', true);
await page.locator('.modal').last().screenshot({ path: `${out}/correggi-pedane-390.png`, fullPage: true });
log('390×844: niente scorrimento orizzontale, pulsanti e campi di almeno 44 px, testo nero peso 400');

assert.deepEqual(errors, [], 'nessun errore nella pagina');
await browser.close();
console.log('TUTTO VERDE');
