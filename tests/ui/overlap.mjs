/**
 * Layout check on a local preview: finds visible text boxes that overlap each other
 * or are clipped by their container, on every view and several widths, and on the Linea page with its alerts
 * (G1-3, G6-3) in landscape and portrait (bridge data and the open run's counting simulated in the page, nothing written);
 * at 390 and 1440 px every visible search field (.search-field) is at least 38 px tall.
 * Usage: node tests/ui/overlap.mjs http://localhost:5173
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const base = process.argv[2] || 'http://localhost:5173';
const widths = (process.argv[3] || '390,820,1024,1280,1440').split(',').map(Number);
const browser = await chromium.launch({ args: ['--lang=it-IT'] }); // date dei campi nativi in italiano (15/12/2026)
let problems = 0;
for (const width of widths) {
  const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport: { width, height: 900 } });
  for (const view of ['overview', 'inventory', 'inventory-lots', 'production', 'orders', 'calendar', 'loads', 'customers', 'history', 'settings', 'edit-product']) {
    await page.goto(base + '/#' + (view.startsWith('inventory') || view === 'edit-product' ? 'inventory' : view));
    await page.locator('.site-status').filter({ hasText: 'Archivio connesso' }).first().waitFor({ state: 'attached' });
    if (view === 'inventory-lots') await page.getByRole('tab', { name: /Giacenze/ }).click();
    if (view === 'edit-product') { await page.getByRole('tab', { name: /Prodotti/ }).click(); await page.getByRole('button', { name: /^Modifica prodotto/ }).first().click(); }
    if (view === 'inventory') await page.getByRole('tab', { name: /Prodotti/ }).click();
    await page.waitForTimeout(350);
    const found = await page.evaluate(scan, width === 390 || width === 1440);
    if (found.length) { problems += found.length; console.log(`! ${width}px ${view}:\n  ` + found.join('\n  ')); }
  }
  await page.close();
}
// Pagina Linea con gli avvisi della linea (G1-3): CHIUDI in attesa, cartoni senza lavorazione, fotocellule, riga di stato.
const iso = ms => new Date(ms).toISOString();
const ALL = ['closePending', 'sensors', 'unattributed', 'total', 'anom', 'lastClose', 'clockSkew', 'bridgeStartedAt'];
for (const viewport of [{ width: 1180, height: 820 }, { width: 820, height: 1180 }, { width: 1600, height: 900 }, { width: 390, height: 844 }]) {
  const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport });
  await page.route('**/api/workspace', async r => { if (r.request().method() !== 'GET') return r.continue(); const res = await r.fetch(); return r.fulfill({ response: res, json: { ...(await res.json()), devicesEnabled: true } }); });
  await page.route('**/api/workspace/live', r => { const now = Date.now(); return r.fulfill({ json: { serverTime: iso(now), live: { lastSeenAt: iso(now - 1_000), at: iso(now - 1_000), plcReachable: true, sessionId: null, cartons: null, queueLength: 0, bridgeVersion: '1.4.8', printer: null, hookedAt: null, cartonsChangedAt: iso(now - 60_000), capabilities: ALL,
    closePending: { requestValue: 4, since: iso(now - 75_000), sessionId: 'sess-prova', sensors: { a: true, b: true } }, sensors: { a: { covered: true, since: iso(now - 75_000) }, b: { covered: false, since: iso(now - 5_000) } }, total: 5414,
    unattributed: { count: 32, firstAt: iso(now - 22 * 60_000), lastAt: iso(now - 60_000) } } } }); });
  await page.goto(base + '/linea');
  await page.locator('.line-alerts .line-alert').nth(1).waitFor();
  await page.locator('.line-alert-status').waitFor();
  await page.waitForTimeout(350);
  const found = await page.evaluate(scan);
  if (found.length) { problems += found.length; console.log(`! ${viewport.width}x${viewport.height} linea con avvisi:\n  ` + found.join('\n  ')); }
  await page.close();
}
// Pagina Linea con gli avvisi del ponte 1.4.6 (G1-3) e il promemoria dopo una chiusura a mano (G6-3): aggancio ambra e
// rosso, riga verde, numero fermo con «Perché?» aperto e ridotto con «Ho visto», promemoria sulla schermata di avvio. La
// lavorazione aperta dei dati di prova diventa da fotocellule (o chiusa a mano) solo nella pagina: nessuna scrittura.
const seeded = (await (await fetch(base + '/api/workspace')).json()).state.sessions.find(s => s.status === 'active');
if (!seeded) { problems++; console.log('! dati di prova senza lavorazione aperta: avvisi del ponte 1.4.6 non controllati'); }
const why = async a => { await a.getByRole('button', { name: 'Perché?' }).click(); await a.locator('.line-alert-why').waitFor(); };
const cases146 = [
  ['aggancio ambra', now => ({ cartonsChangedAt: iso(now - 5_000) }), false, p => p.locator('.line-alert.amber').waitFor()],
  ['aggancio rosso con «Perché?»', now => ({ cartonsChangedAt: iso(now - 2 * 3_600_000) }), false, p => why(p.locator('.line-alert.red'))],
  ['riga verde', now => ({ sessionId: seeded.id, hookedAt: iso(now - 20_000), cartonsChangedAt: iso(now - 20_000) }), false, p => p.locator('.line-alert.green').waitFor()],
  ['numero fermo con «Perché?»', now => ({ sessionId: seeded.id, hookedAt: iso(now - 30 * 60_000), cartonsChangedAt: iso(now - 11 * 60_000) }), false, p => why(p.locator('.line-alert.amber', { hasText: 'Il numero non sale da' }))],
  ['numero fermo ridotto con «Ho visto»', now => ({ sessionId: seeded.id, hookedAt: iso(now - 30 * 60_000), cartonsChangedAt: iso(now - 11 * 60_000) }), false, async p => { await p.locator('.line-alert.amber').getByRole('button', { name: 'Ho visto' }).click(); await p.locator('.line-alert.amber.seen').waitFor(); }],
  ['promemoria dopo una chiusura a mano', now => ({ sessionId: seeded.id, hookedAt: iso(now - 60_000), cartonsChangedAt: iso(now - 10_000) }), true, async p => { await p.locator('.ipad-start').waitFor(); await p.locator('.line-alert.amber', { hasText: 'La lavorazione appena chiusa a mano' }).waitFor(); }],
];
for (const viewport of seeded ? [{ width: 1180, height: 820 }, { width: 820, height: 1180 }, { width: 390, height: 844 }] : []) {
  for (const [label, over, closed, show] of cases146) {
    const page = await browser.newPage({ locale: 'it-IT', timezoneId: 'Europe/Rome', viewport });
    await page.route('**/api/workspace', async r => {
      if (r.request().method() !== 'GET') return r.continue();
      const res = await r.fetch(); const json = await res.json(); const now = Date.now();
      const s = json.state.sessions.find(x => x.id === seeded.id);
      if (s) Object.assign(s, { source: 'device', startedAt: iso(now - 10 * 60_000) }, closed ? { status: 'closed', closedAt: iso(now - 30_000), closedBy: 'manual-override' } : {});
      return r.fulfill({ response: res, json: { ...json, devicesEnabled: true } });
    });
    await page.route('**/api/workspace/live', r => { const now = Date.now(); return r.fulfill({ json: { serverTime: iso(now), live: { lastSeenAt: iso(now - 1_000), at: iso(now - 1_000), plcReachable: true, sessionId: null, cartons: 64, queueLength: 0, bridgeVersion: '1.4.6', printer: null, hookedAt: null, cartonsChangedAt: iso(now - 60_000), ...over(now) } } }); });
    await page.goto(base + '/linea');
    await show(page);
    await page.waitForTimeout(350);
    const found = await page.evaluate(scan);
    if (found.length) { problems += found.length; console.log(`! ${viewport.width}x${viewport.height} linea, ${label}:\n  ` + found.join('\n  ')); }
    await page.close();
  }
}
await browser.close();
console.log(problems ? `${problems} problemi di impaginazione` : 'Nessuna scritta sovrapposta o tagliata');
process.exitCode = problems ? 1 : 0;

/** Visible text boxes that overlap or are clipped; runs in the page. */
function scan(checkSearch = false) {
  const root = document.querySelector('[role=dialog]') ?? document.body;
  const nodes = []; const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const t = walker.currentNode; if (!t.textContent.trim()) continue;
    const el = t.parentElement; if (!el || el.closest('.sr-only, svg, option, datalist, [aria-hidden=true], details:not([open]) > :not(summary)')) continue;
    const st = getComputedStyle(el); if (st.visibility === 'hidden' || st.display === 'none') continue;
    const range = document.createRange(); range.selectNodeContents(t);
    // Clip each text box to its scrolling/overflow ancestors: what is scrolled away is not painted.
    const clips = []; for (let e = el; e && e !== document.body; e = e.parentElement) { const o = getComputedStyle(e); if (o.overflowX !== 'visible' || o.overflowY !== 'visible') clips.push(e.getBoundingClientRect()); }
    for (const raw of range.getClientRects()) { let r = { left: raw.left, right: raw.right, top: raw.top, bottom: raw.bottom }; for (const c of clips) r = { left: Math.max(r.left, c.left), right: Math.min(r.right, c.right), top: Math.max(r.top, c.top), bottom: Math.min(r.bottom, c.bottom) }; if (r.right - r.left > 1 && r.bottom - r.top > 1) nodes.push({ el, r, text: t.textContent.trim().slice(0, 32) }); }
  }
  const out = [];
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j]; if (a.el === b.el) continue;
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (x > 2 && y > 3) out.push(`sovrapposti: «${a.text}» / «${b.text}»`);
  }
  for (const { el, text } of nodes) { const box = el.getBoundingClientRect(); if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === 'hidden' && getComputedStyle(el).textOverflow !== 'ellipsis' && box.width > 0) out.push(`tagliato: «${text}»`); }
  // Campi di ricerca: almeno 38 px di altezza, sul telefono e sul computer.
  if (checkSearch) for (const f of document.querySelectorAll('.search-field')) { const r = f.getBoundingClientRect(); if (r.width > 0 && r.height > 0 && r.height < 38) out.push(`ricerca bassa (${Math.round(r.height)} px): «${(f.querySelector('input')?.getAttribute('aria-label') ?? f.textContent ?? '').trim().slice(0, 32)}»`); }
  return [...new Set(out)].slice(0, 12);
}
