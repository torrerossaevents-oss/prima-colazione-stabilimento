/**
 * Pedane P7 (15/12/2026) · Pedane da sistemare, Pedane miste da sciogliere e riepilogo di fine turno in Magazzino, su
 * un'anteprima LOCALE in modalità prova (stato nel browser, solo dati PROVA). Controlla: ogni avviso nel suo elenco e in
 * ordine di priorità (FERMO in cima), le miste in un elenco a parte con l'avviso giallo, «Dopo:» con il rimedio, il rimedio
 * fatto in cella (stato cambiato come lo cambierebbe il server) fa sparire l'avviso, riepilogo a video e in stampa (solo il
 * riepilogo esce sul foglio), 390 px senza scorrimento orizzontale, interruttore spento = niente.
 * Uso: node tests/ui/pedane-sistemare.mjs http://127.0.0.1:5251 [cartella delle foto, fuori dal repository]
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { SISTEMA } from '../../lib/pallets-issues.ts';
import { parolaVietata } from '../../lib/pedane-parole.ts';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const out = process.argv[3] || 'ui-smoke-output';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Solo anteprima locale.');
mkdirSync(out, { recursive: true });
const log = (...a) => console.log('✓', ...a);
const KEY = 'prima-colazione-prova-v1';

const browser = await chromium.launch({ args: ['--lang=it-IT'] });
const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width: 1280, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript(() => { window.print = () => { window.__prints = (window.__prints || 0) + 1; }; });

await page.goto(base + '/#settings');
await page.getByRole('button', { name: 'Attiva la modalità prova' }).click();
await page.waitForFunction(k => !!localStorage.getItem(k), KEY);
const st = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
const finished = st.products.filter(p => p.kind === 'finished');
assert.ok(finished.length >= 2, 'servono due articoli finiti di prova');
const [X, Y] = finished;
// Lotti PROVA nuovi: la giacenza è uguale ai cartoni sulle pedane (nessun conto che non torna), LB bloccato.
const lot = (id, productId, code, quantity, blocked = 0) => ({ id, productId, code, expiry: '2027-12-01', area: st.lots[0]?.area ?? 'cella', quantity, blocked });
const L1 = 'lot-prova-p7-1', LY = 'lot-prova-p7-y', LB = 'lot-prova-p7-b';
st.lots.push(lot(L1, X.id, 'PROVA-P7-1', 84), lot(LY, Y.id, 'PROVA-P7-Y', 24), lot(LB, X.id, 'PROVA-P7-B', 20, 20));
const A = 'P2612140003', B = 'P2612140007', C = 'P2612140011';
const blanks = Array.from({ length: 20 }, (_, k) => ({ c: `P26121409${String(k).padStart(2, '0')}`, s: 'b', r: [], f: 1, fl: '' }));
st.palletCfg = { on: true, seq: 100, blank: 20 };
st.pallets = [
  { c: A, s: 'c', r: [[L1, 30], [LY, 24]], l: 'LA03', f: 1, d: '2026-12-14' },   // mista da sciogliere
  { c: B, s: 'c', r: [[L1, 54]], l: 'LA07', f: 1, d: '2026-12-14', ok: false },   // da confermare
  { c: C, s: 'c', r: [[LB, 20]], l: 'LA09', f: 1, d: '2026-12-14' },             // lotto bloccato
  ...blanks,
];
const save = s => page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [KEY, s]);
await save(st);
await page.goto(base + '/#inventory'); await page.reload();
// Correzione 1, D12: in Magazzino le pedane stanno in una riga chiusa; «Apri pedane» mostra elenchi e coda.
await page.locator('details.pedane-dettagli').waitFor(); await page.locator('details.pedane-dettagli').evaluate(d => { d.open = true; });

const fix = page.locator('section.pedane-sistemare');
const mix = page.locator('section.pedane-miste');
const sum = page.locator('section.pedane-riepilogo');
await fix.getByRole('heading', { name: SISTEMA.title }).waitFor();
const kinds = async loc => loc.locator('li[data-kind]').evaluateAll(ls => ls.map(l => `${l.getAttribute('data-kind')}:${l.getAttribute('data-code')}`));
assert.deepEqual(await kinds(fix), [`fermo:${C}`, `conferma:${B}`], 'FERMO in cima, poi da confermare');
assert.deepEqual(await kinds(mix), [`mista:${A}`], 'miste in elenco separato');
await mix.locator('.notice.amber').getByText(SISTEMA.mixedWarn).waitFor();
await fix.locator(`li[data-code="${C}"]`).getByText(/^Dopo: Portala al posto BLOCCATI/).waitFor();
await fix.locator(`li[data-code="${B}"]`).getByText('Dopo: In cella: leggi la pedana e tocca OK').waitFor();
await mix.locator(`li[data-code="${A}"]`).getByText(/…0003 al posto LA03: PROVA-P7-1 30 cartoni, PROVA-P7-Y 24 cartoni/).waitFor();
const numbers = await sum.locator('[data-testid="pedane-riepilogo-numeri"] > div').evaluateAll(ds => ds.map(d => `${d.querySelector('dt').textContent}=${d.querySelector('dd').textContent}`));
assert.ok(numbers.includes(`${SISTEMA.summaryRows.inCell}=3`), numbers.join());
assert.ok(numbers.includes(`${SISTEMA.summaryRows.toFix}=2`), numbers.join());
assert.ok(numbers.includes(`${SISTEMA.summaryRows.mixed}=1`), numbers.join());
const cols = () => sum.locator('[data-testid="pedane-riepilogo-numeri"]').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
assert.equal(await cols(), 4, '8 numeri in 2 righe piene da 4');
await page.getByText('Pedane da sistemare: 2 · Pedane miste da sciogliere: 1').waitFor();
const allText = await page.locator('section.pedane-sistemare, section.pedane-miste, section.pedane-riepilogo').allInnerTexts();
for (const t of allText) assert.equal(parolaVietata(t), undefined, t);
await page.screenshot({ path: `${out}/p7-magazzino-1280.png`, fullPage: true });
log('elenchi: FERMO in cima, da confermare, mista a parte con avviso giallo; «Dopo:» con il rimedio; riepilogo con i numeri');

// Stampa del riepilogo: esce solo il riepilogo. A video gli avvisi aperti non si ripetono nel riepilogo.
assert.equal(await sum.locator('[data-testid="pedane-riepilogo-aperti"]').isVisible(), false);
await sum.getByRole('button', { name: SISTEMA.printSummary }).click();
assert.equal(await page.evaluate(() => window.__prints), 1);
await page.emulateMedia({ media: 'print' });
const vis = sel => page.locator(sel).first().evaluate(el => getComputedStyle(el).visibility);
assert.equal(await vis('section.pedane-riepilogo h2'), 'visible');
assert.equal(await vis('section.pedane-sistemare h2'), 'hidden');
assert.equal(await vis('section.pedane-miste h2'), 'hidden');
assert.equal(await sum.getByRole('button', { name: SISTEMA.printSummary }).isVisible(), false, 'il tasto non esce in stampa');
assert.equal(await sum.locator('[data-testid="pedane-riepilogo-aperti"]').isVisible(), true, 'in stampa: gli avvisi aperti sotto i numeri');
await page.screenshot({ path: `${out}/p7-riepilogo-stampa.png`, fullPage: true });
// page.pdf manda anche «afterprint»: va per ultimo.
writeFileSync(`${out}/p7-riepilogo.pdf`, await page.pdf({ format: 'A4', printBackground: true }));
await page.emulateMedia({ media: 'screen' });
await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
assert.equal(await page.evaluate(() => document.body.classList.contains('pedane-stampa-riepilogo')), false);
log('stampa: esce solo il riepilogo di fine turno, il tasto no; dopo la stampa la pagina torna normale');

// Rimedi fatti in cella (lo stato come lo lascia il server): OK su B, mista sciolta su un foglio PEDANA NUOVA, lotto sbloccato.
const now = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
const get = c => now.pallets.find(p => p.c === c);
delete get(B).ok;
get(A).r = [[L1, 30]];
Object.assign(get(blanks[0].c), { s: 'n', r: [[LY, 24]], d: '2026-12-15' });
now.lots.find(l => l.id === LB).blocked = 0;
await save(now);
await page.reload(); await page.locator('details.pedane-dettagli').evaluate(d => { d.open = true; });
await fix.getByRole('heading', { name: SISTEMA.title }).waitFor();
await fix.getByText(SISTEMA.none).waitFor();
await mix.getByText(SISTEMA.noneMixed).waitFor();
assert.equal(await mix.locator('.notice.amber').count(), 0);
await sum.getByText(SISTEMA.summaryAllOk).waitFor();
log('rimedi fatti: gli avvisi spariscono da soli, niente da sistemare');

// 390 px: niente scorrimento orizzontale.
await page.setViewportSize({ width: 390, height: 844 });
await page.reload(); await page.locator('details.pedane-dettagli').evaluate(d => { d.open = true; });
await fix.getByRole('heading', { name: SISTEMA.title }).waitFor();
const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
assert.ok(wide <= 1, `scorrimento orizzontale di ${wide} px`);
assert.equal(await cols(), 2, 'riepilogo a 2 colonne sul telefono');
await page.screenshot({ path: `${out}/p7-magazzino-390.png`, fullPage: true });
log('390 px: nessuno scorrimento orizzontale');

// Interruttore spento: Magazzino come oggi.
const off = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
off.palletCfg.on = false;
await save(off);
await page.setViewportSize({ width: 1280, height: 900 });
await page.reload();
await page.waitForTimeout(800);
assert.equal(await page.locator('section.pedane-sistemare, section.pedane-miste, section.pedane-riepilogo').count(), 0);
log('interruttore spento: nessun elenco');

assert.deepEqual(errors.filter(e => !/favicon/i.test(e)), [], 'errori nella pagina');
await browser.close();
console.log('pedane-sistemare: tutto bene');
