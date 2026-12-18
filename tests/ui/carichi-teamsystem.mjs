/**
 * Carichi · TeamSystem Azienda Cloud (11/12/2026), on a LOCAL preview with an EMPTY test database. Only PROVA data.
 * Decisione di Teo: «il DDT deve passare tutti i dati a teamsystem… l'amministratore fa come revisore e la manda».
 * Ordini › «TeamSystem»: «Da passare» with «Copia» and «Copia tutto»; the BOLSEQ file off by default, then on (locally):
 * BOLSEQ.TXT with 975-character records and ONE POST, downloaded only after ts.send is saved (a refused ts.send, 409,
 * downloads nothing; a quick double click gives one POST and one file); «Segna come passati» with one POST;
 * «In TeamSystem»: number written by hand with one POST, the order card says «DDT … emesso»; a pronto changed after the
 * emission asks «Conferma il numero» (one POST, same number); «Fine giornata» with five lists; no periodic request while the
 * window is open; in trial the file is off and no POST leaves the page; typography black 400, no horizontal scroll.
 * Usage: npm run dev (other terminal), then: node tests/ui/carichi-teamsystem.mjs http://127.0.0.1:5173 [outDir]
 * outDir must be outside the repository.
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { withSheet } from './foglio-codice.mjs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'ui-smoke-output';
const STILL_MS = Number(process.env.TEAMSYSTEM_ATTESA_MS || 20_000);
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const api = async () => (await (await fetch(base + '/api/workspace')).json());
const post = async action => { action = await withSheet(base, action);
  for (let attempt = 0; ; attempt++) {
    const { version } = await api();
    const res = await fetch(base + '/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ action, expectedVersion: version, requestId: 'teamsystem-' + crypto.randomUUID() }) });
    if (res.status === 409 && attempt < 2) continue;
    assert.equal(res.status, 200, await res.text()); return;
  }
};
const stateOf = async () => (await api()).state;
assert.equal((await api()).version, 0, 'test database must start empty');
const romeToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dmy = d => d.split('-').reverse().join('/');
/** Partita IVA inventata con la cifra di controllo giusta (come trialVat). */
const vat = body => { const sum = [...body].reduce((t, c, i) => { let d = Number(c); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } return t + d; }, 0); return body + ((10 - sum % 10) % 10); };
const VAT = vat('9000000077');

// Dati PROVA: due articoli, un mezzo, un cliente con partita IVA (DDT, consegniamo noi) e uno senza (ritira: fattura accompagnatoria).
await post({ type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
await post({ type: 'product.add', product: { code: '00124', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let s = await stateOf();
const [p1, p2] = s.products;
await post({ type: 'lot.receive', lot: { productId: p1.id, code: '261201', expiry: '2099-12-01', area: 'Cella PROVA', quantity: 600 } });
await post({ type: 'lot.receive', lot: { productId: p2.id, code: '261202', expiry: '2099-12-02', area: 'Cella PROVA', quantity: 600 } });
await post({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2099-12' } });
await post({ type: 'customer.add', customer: { code: '9101', name: 'Market Bianchi PROVA', vatNumber: VAT, legalAddress: 'Via Legale PROVA 3', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', delivery: 'noi', addresses: [{ address: 'Via PROVA 1, Verona' }] } });
await post({ type: 'customer.add', customer: { code: '9102', name: 'Forno Verdi PROVA', delivery: 'ritira', addresses: [] } });
s = await stateOf();
const [market, forno] = s.customers;
await post({ type: 'order.create', order: { customerId: market.id, delivery: 'noi', deliveryAddressId: market.addresses[0].id, date: romeToday, customerRef: { number: '4500012345', date: romeToday }, lines: [{ productId: p1.id, quantity: 54 }, { productId: p2.id, quantity: 10 }] } });
await post({ type: 'order.create', order: { customerId: forno.id, delivery: 'ritira', date: romeToday, lines: [{ productId: p2.id, quantity: 20 }] } });
s = await stateOf();
const [mOrder, fOrder] = s.orders;
await post({ type: 'load.plan', day: romeToday, entries: [{ orderId: mOrder.id, vehicleId: s.vehicles[0].id, stop: 1 }] });
await post({ type: 'order.prepare', orderId: mOrder.id, pallets: 2 });
await post({ type: 'order.prepare', orderId: fOrder.id, pallets: 1 });

const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
const context = await browser.newContext({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const posts = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/workspace')) posts.push(r.postDataJSON()?.action); });

/** Text black on light and white on dark, weight 400; no horizontal scroll. */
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
const shot = (name, full = false) => page.screenshot({ path: `${out}/${name}.png`, fullPage: full });
const dialog = () => page.getByRole('dialog', { name: 'TeamSystem' });
async function openTs() {
  await page.goto(base + '/#orders');
  await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'TeamSystem', exact: true }).click();
  await dialog().waitFor();
}

// 1. «Da passare»: due bozze, voci con «Copia», «Copiato» e gli appunti; file spento di base.
await openTs();
await dialog().getByRole('tab', { name: 'Da passare (2)' }).waitFor();
await shot('ts-da-passare-alto-1440');
const card = dialog().locator('.ts-draft').filter({ hasText: 'Market Bianchi PROVA' });
// Scheda a sezioni (14/12/2026): partita IVA su fondo grigio in testata (niente bollino ripetuto), poi «Vs. ordine» (OdA).
assert.match(await card.innerText(), /Partita IVA\s+\d{11}[\s\S]*Vs\. ordine\s+Ordine del cliente \(OdA\)\s+4500012345/);
assert.equal(await card.locator('.ts-row-controlla').filter({ hasText: 'Partita IVA' }).count(), 1, 'la partita IVA è sul fondo grigio «controlla»');
// «Copia» solo sui valori del gestionale (osservatore 14/12): la ragione sociale la riempie TeamSystem dal codice cliente.
assert.equal(await card.getByRole('button', { name: 'Copia Ragione sociale' }).count(), 0, 'niente Copia sull’anagrafica');
await card.getByRole('button', { name: 'Copia Cli' }).click();
await card.getByRole('button', { name: 'Cli: copiato' }).waitFor();
assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '9101');
await card.getByRole('button', { name: 'Copia tutto per Market Bianchi PROVA' }).click();
const all = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'); // Windows mette CRLF negli appunti
assert.match(all, /^Tipo di documento: DDT\nCodice cliente: 9101\nRagione sociale: Market Bianchi PROVA\n/);
assert.match(all, /1\. Codice articolo 00123 · Descrizione Cornetto vuoto PROVA · Quantità 54 CRT · Lotto 261201 · TMC 01\/12\/2099/);
const forCard = dialog().locator('.ts-draft').filter({ hasText: 'Forno Verdi PROVA' });
// Con il file spento gli avvisi sul file non si vedono (direttore artistico 14/12): chi copia a mano non ne ha bisogno.
assert.equal(await forCard.locator('.ts-refusal').count(), 0, 'file spento: niente avviso «Non va nel file»');
const fileButton = dialog().getByRole('button', { name: 'Scarica il file per TeamSystem' });
assert.equal(await fileButton.count(), 0, 'spento di base: il pulsante non si vede (collaudo giro 1)');
await dialog().locator('.ts-file-how > summary').click(); // istruzioni del file in un riquadro chiuso
await dialog().getByText('Prima l’amministrazione prova il file in TeamSystem con «Test» = Sì, poi lo accende in Configurazione.').waitFor();
await dialog().getByText(/^In TeamSystem: IMPASCII › Importazione BOLSEQ › Tracciato BOLSEQ-TUTTO\./).waitFor();
await dialog().getByText('Se l’importazione non va a buon fine, non riscaricare il file: guarda prima la scheda «In TeamSystem».').waitFor();
await typography('.ts-modal', 'Da passare 1440');
await shot('ts-da-passare-1440');
log('«Da passare»: voci con «Copia», «Copia tutto», rifiuto senza partita IVA, file spento di base');

// CSV del giorno.
const [csvDownload] = await Promise.all([page.waitForEvent('download'), dialog().getByRole('button', { name: 'Scarica CSV' }).click()]);
assert.equal(csvDownload.suggestedFilename(), `prima-colazione-ddt-${romeToday}.csv`);
const csv = readFileSync(await csvDownload.path(), 'utf8');
assert.ok(csv.startsWith('﻿id_uscita;rif_uscita;tipo_documento;')); assert.equal(csv.split('\r\n').length - 2, 3, 'tre righe di documento');
log('CSV del giorno: nome giusto, tre righe');

// 2. Interruttore acceso in locale: BOLSEQ.TXT con righe di 975 caratteri e UNA sola POST (ts.send del solo DDT).
await page.getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click();
await post({ type: 'carichi.update', settings: { bolseqEnabled: true } });
await page.reload();
await openTs();
await dialog().getByText('1 documento nel file BOLSEQ.TXT.').waitFor();
assert.match(await dialog().locator('.ts-draft').filter({ hasText: 'Forno Verdi PROVA' }).locator('.ts-refusal').innerText(), /Manca la partita IVA di Forno Verdi PROVA: senza, TeamSystem creerebbe un cliente nuovo\. Usa «Copia»\./);
const downloads = []; page.on('download', d => downloads.push(d.suggestedFilename()));

// 2a. ts.send rifiutata: un'altra persona salva mentre la finestra è aperta (409). Il file NON si scarica, avviso arancione.
await post({ type: 'product.add', product: { code: '00125', name: 'Brioche PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
let before = posts.length;
await dialog().getByRole('button', { name: 'Scarica il file per TeamSystem' }).click();
await dialog().getByRole('alert').filter({ hasText: 'Un altro dispositivo ha aggiornato i dati' }).waitFor();
await dialog().locator('.ts-file-failed').filter({ hasText: 'Il file non è stato scaricato: il passaggio a TeamSystem non risulta registrato. Leggi il messaggio in alto e riprova.' }).waitFor();
await page.waitForTimeout(1500);
assert.deepEqual(downloads, [], 'passaggio rifiutato: nessun file');
assert.deepEqual(posts.slice(before).map(a => a.type), ['ts.send'], 'una sola POST, rifiutata');
await dialog().getByRole('tab', { name: 'Da passare (2)' }).waitFor();
await typography('.ts-modal', 'file rifiutato 1440');
await dialog().locator('.ts-file').screenshot({ path: `${out}/ts-file-rifiutato-1440.png` });
log('ts.send rifiutata (409): nessun file scaricato, avviso arancione, ordini ancora da passare');

// 2b. Riprova con un doppio clic rapido: UNA sola POST e UN solo file, scaricato dopo la registrazione.
before = posts.length;
const [bolseq] = await Promise.all([page.waitForEvent('download'), dialog().getByRole('button', { name: 'Scarica il file per TeamSystem' }).dblclick()]);
await page.waitForTimeout(1500);
assert.deepEqual(downloads, ['BOLSEQ.TXT'], 'doppio clic: un solo file');
assert.equal(await dialog().locator('.ts-file-failed').count(), 0, 'avviso tolto alla nuova prova');
assert.equal(bolseq.suggestedFilename(), 'BOLSEQ.TXT');
const bytes = readFileSync(await bolseq.path());
const text = bytes.toString('latin1');
assert.ok([...bytes].every(b => b === 13 || b === 10 || (b >= 32 && b <= 126)), 'solo ASCII');
const records = text.split('\r\n'); assert.equal(records.pop(), '', 'CRLF anche in fondo');
assert.deepEqual(records.map(r => [r.slice(0, 5), r.length]), [['TESTA', 975], ['CORPO', 975], ['CORPO', 975]]);
assert.equal(records[0].slice(120, 131), VAT, 'BS-PARTIVA'); assert.equal(records[0].slice(13, 19), '000000', 'BS-NUMBOLLA 0');
assert.equal(records[1].slice(400, 401), 'N', 'BS-AGG-MOV');
await dialog().getByRole('tab', { name: 'Da passare (1)' }).waitFor();
assert.deepEqual(posts.slice(before).map(a => a.type), ['ts.send'], 'una sola POST');
assert.deepEqual(posts.at(-1).groups.map(g => [g.orderIds, g.kind]), [[[mOrder.id], 'DDT']]);
assert.equal(posts.at(-1).manual, undefined);
// Collaudo giro 1: segno dell'ultimo file scaricato, ricordato in questo browser.
await dialog().getByText(/^Ultimo file BOLSEQ\.TXT scaricato il \d\d\/\d\d\/\d{4} alle \d\d:\d\d\.$/).waitFor();
assert.ok(await page.evaluate(() => Boolean(localStorage.getItem('prima-colazione-bolseq-ultimo'))), 'segno salvato nel browser');
log('file BOLSEQ.TXT: 3 record da 975 caratteri, CRLF, ASCII; una sola POST ts.send');

// 3. «Segna come passati (copiati a mano)» per la fattura accompagnatoria: una POST con manual.
before = posts.length;
await dialog().getByRole('button', { name: 'Segna come passati (copiati a mano)' }).click();
await dialog().getByRole('tab', { name: 'Da passare (0)' }).waitFor();
assert.deepEqual(posts.slice(before).map(a => [a.type, a.manual, a.groups[0].kind]), [['ts.send', true, 'FA']]);
log('«Segna come passati»: una POST con manual, fattura accompagnatoria');

// 4. «In TeamSystem»: numero scritto a mano, una POST; la scheda dell'ordine dice «DDT … emesso».
await dialog().getByRole('tab', { name: 'In TeamSystem (2)' }).click();
const wait = dialog().locator('.ts-wait').filter({ hasText: 'Market Bianchi PROVA' });
await typography('.ts-modal', 'In TeamSystem 1440');
await shot('ts-in-teamsystem-1440');
await wait.getByRole('button', { name: 'Scrivi il numero a mano' }).click();
await wait.getByLabel('Numero di TeamSystem').fill('128');
await typography('.ts-modal', 'numero a mano 1440');
await shot('ts-numero-a-mano-1440');
before = posts.length;
await wait.getByRole('button', { name: 'Registra il numero' }).click();
await dialog().getByRole('tab', { name: 'In TeamSystem (1)' }).waitFor();
assert.deepEqual(posts.slice(before).map(a => [a.type, a.source, a.entries[0].number, a.entries[0].date]), [['ts.issue', 'mano', '128', romeToday]]);
log('numero a mano: una sola POST ts.issue');

// 5. «Fine giornata»: cinque elenchi, il DDT emesso e non partito.
await dialog().getByRole('tab', { name: /^Fine giornata/ }).click();
const lists = await dialog().locator('.ts-evening h4').allInnerTexts();
assert.deepEqual(lists.map(t => t.replace(/ \(\d+\)$/, '')), ['Documenti emessi, merce non ancora partita', 'Partenze senza documento di TeamSystem', 'Passati a TeamSystem, numero non ancora registrato', 'Partenze diverse dal documento', 'Partenze col riferimento libero mentre c’era un documento emesso']);
await dialog().getByText(`DDT 128 del ${dmy(romeToday)} · Market Bianchi PROVA: emesso in TeamSystem, merce non ancora partita.`).waitFor();
await dialog().getByText('In TeamSystem una seconda persona dell’ufficio deve poter emettere i documenti: controllate che ci sia (consiglio del commercialista).').waitFor();
await typography('.ts-modal', 'Fine giornata 1440');
await shot('ts-fine-giornata-1440');
log('«Fine giornata»: cinque elenchi');

// 6. Nessuna richiesta periodica con la finestra aperta.
const still = []; const onStill = r => still.push(`${r.method()} ${new URL(r.url()).pathname}`);
page.on('request', onStill); await page.waitForTimeout(STILL_MS); page.off('request', onStill);
assert.deepEqual(still, [], `finestra aperta ${STILL_MS / 1000} s: nessuna richiesta`);
log(`finestra aperta ${STILL_MS / 1000} s: nessuna richiesta`);

// «Apri l'ordine» porta alla scheda, che dice «DDT … emesso» nel chip, con la data (giro 2: la riga sotto non lo ripete).
await dialog().locator('.ts-evening li').filter({ hasText: 'DDT 128' }).getByRole('button', { name: 'Apri l’ordine' }).click();
await dialog().waitFor({ state: 'detached' });
const orderCard = page.locator('article.oc').filter({ hasText: 'Market Bianchi PROVA' });
await orderCard.locator('.oc-ts .chip.teal', { hasText: `DDT 128 del ${dmy(romeToday)} emesso` }).waitFor();
assert.equal(await orderCard.locator('.oc-tsdoc').count(), 0, 'la data del documento non si ripete sotto il chip');
await typography('article.oc', 'scheda ordine 1440');
await orderCard.screenshot({ path: `${out}/ts-scheda-ordine-1440.png` });
log('la scheda dell’ordine dice «DDT 128 del … emesso» una volta sola, nel chip');

// 6b. «Conferma il numero»: il pronto cambia dopo l'emissione (un cartone in meno). La scheda è «Da confermare» con l'avviso;
// il numero è già scritto, una sola POST ts.issue con lo stesso numero, poi il documento torna emesso.
s = await stateOf();
const lotOf = code => s.lots.find(l => l.code === code).id;
await post({ type: 'order.unprepare', orderId: mOrder.id, reason: 'Cartone rotto (prova)' });
await post({ type: 'order.prepare', orderId: mOrder.id, pallets: 2, lines: [{ lotId: lotOf('261201'), quantity: 53, reason: 'mancano' }, { lotId: lotOf('261202'), quantity: 10 }] });
await page.reload();
await openTs();
await dialog().getByRole('tab', { name: 'In TeamSystem (2)' }).click();
const changed = dialog().locator('.ts-wait').filter({ hasText: 'Market Bianchi PROVA' });
await changed.getByText('Da confermare', { exact: true }).waitFor();
await changed.getByText(`Il pronto è cambiato dopo l’emissione del DDT 128 del ${dmy(romeToday)}: correggi il documento in TeamSystem, poi conferma il numero.`).waitFor();
await changed.getByRole('button', { name: 'Conferma il numero' }).click();
assert.equal(await changed.getByLabel('Numero di TeamSystem').inputValue(), '128', 'il numero emesso è già scritto');
await typography('.ts-modal', 'conferma il numero 1440');
await shot('ts-conferma-numero-1440');
before = posts.length;
await changed.getByRole('button', { name: 'Registra il numero' }).click();
await dialog().getByRole('tab', { name: 'In TeamSystem (1)' }).waitFor();
assert.deepEqual(posts.slice(before).map(a => [a.type, a.source, a.entries[0].number, a.entries[0].date]), [['ts.issue', 'mano', '128', romeToday]]);
assert.equal((await stateOf()).orders.find(o => o.id === mOrder.id).ts.number, '128');
await page.getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click();
log('«Conferma il numero»: pronto cambiato dopo l’emissione, «Da confermare», una sola POST ts.issue con lo stesso numero');

// 7. Telefono 390 × 844: niente scorrimento orizzontale, tipografia.
await page.setViewportSize({ width: 390, height: 844 });
await post({ type: 'ts.cancel', orderIds: [fOrder.id] });
await page.reload();
await openTs();
await typography('body', 'Da passare 390');
// Giro 4: le quattro schede su una sola fila (stessa altezza dall'alto), ognuna di almeno 44 px.
const tabBoxes = await dialog().locator('.ts-tabs .tab').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), h: r.height }; }));
assert.equal(tabBoxes.length, 4);
assert.equal(new Set(tabBoxes.map(b => b.top)).size, 1, 'schede di TeamSystem su una sola fila a 390');
assert.ok(tabBoxes.every(b => b.h >= 43.5), 'schede di TeamSystem alte almeno 44 px a 390');
await shot('ts-da-passare-390');
await dialog().getByRole('tab', { name: /^In TeamSystem/ }).click();
await typography('body', 'In TeamSystem 390');
await shot('ts-in-teamsystem-390');
await dialog().getByRole('tab', { name: /^Fine giornata/ }).click();
await typography('body', 'Fine giornata 390');
await shot('ts-fine-giornata-390');
await page.getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click();
log('390 × 844: tipografia nera 400, niente scorrimento orizzontale');

// 8. Modalità prova: il file è spento con il suo motivo, «Segna come passati» resta nel browser, nessuna POST.
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(base + '/#orders');
await page.getByRole('button', { name: 'Modalità prova' }).click(); await page.getByText('Prova della linea').waitFor();
await page.waitForTimeout(500);
const trialRequests = []; const onTrial = r => { if (r.url().includes('/api/')) trialRequests.push(`${r.method()} ${new URL(r.url()).pathname}`); };
page.on('request', onTrial);
await page.getByRole('navigation').getByRole('button', { name: 'Ordini' }).click();
await page.getByRole('button', { name: 'TeamSystem', exact: true }).click();
await dialog().waitFor();
// I dati di prova hanno un pronto già passato: «Annulla il passaggio» (solo nel browser) lo riporta in «Da passare».
await dialog().getByRole('tab', { name: /^In TeamSystem/ }).click();
const trialWait = dialog().locator('.ts-wait').first();
await trialWait.getByRole('button', { name: 'Annulla il passaggio' }).click();
await trialWait.getByRole('button', { name: 'Annulla il passaggio' }).click();
await page.getByText('solo in prova, nulla salvato').first().waitFor();
await dialog().getByRole('tab', { name: /^Da passare/ }).click();
const trialFile = dialog().getByRole('button', { name: 'Scarica il file per TeamSystem' });
assert.equal(await trialFile.count(), 0, 'in prova il file è spento: il pulsante non si vede');
await dialog().locator('.ts-file-how > summary').click();
await dialog().getByText('In prova il file non si scarica: importato per errore senza Test, in TeamSystem consumerebbe un numero vero e creerebbe un cliente finto.').waitFor();
await typography('.ts-modal', 'prova 1440');
await shot('ts-prova-1440');
await dialog().getByRole('button', { name: 'Segna come passati (copiati a mano)' }).click();
await dialog().getByRole('tab', { name: 'Da passare (0)' }).waitFor();
await page.getByRole('button', { name: 'Chiudi la finestra TeamSystem' }).click();
page.off('request', onTrial);
assert.ok(trialRequests.every(r => r === 'GET /api/workspace'), `in prova nessuna richiesta nuova: ${trialRequests.join(', ')}`);
await page.getByRole('button', { name: 'Esci dalla prova' }).first().click(); await page.getByText('Archivio connesso').first().waitFor();
log(`modalità prova: file spento, nessuna POST (${trialRequests.length} riletture di sempre)`);

await browser.close();
// Il browser scrive in console la risposta 409 voluta al passo 2a: si toglie quella sola.
const conflict = errors.indexOf('Failed to load resource: the server responded with a status of 409 (Conflict)');
assert.notEqual(conflict, -1, 'il 409 del passo 2a è arrivato'); errors.splice(conflict, 1);
assert.deepEqual(errors, [], 'nessun errore nella pagina');
console.log('TEAMSYSTEM SUPERATO');
