/**
 * Carichi 6/9 · stampe del carico (lib/load-sheet.ts): colonne entro 188 mm, pagine entro 277 mm con il blocco finale
 * solo sull'ultima, NON CARICARE con «e altri», cartelli «PEDANA i DI M», tipi delle pedane, pedana da ricontare stabile,
 * testo mai sotto i minimi, niente temperature, pedane scelte nel configuratore, riquadro DOCUMENTO, elenco con lo stato
 * in TeamSystem. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { dayLoads } from '../lib/day-loads.ts';
import { configuredPlan, itemsOfOrder } from '../lib/pallet-config.ts';
import {
  FINAL_MM, FIXED_MM, HEAD_FIRST_MM, TABLE_HEAD_MM, LOAD_ROW_MM, LOAD_ROW_LONG_MM, loadNameLines, loadRowMm, ncMm, ncRowMm, LOAD_COL, LOAD_TOTAL_CHARS, LOAD_FREE_MM, PAGE_MM, adminCustomerText, adminList, carichiDocs, doNotLoadLines, jobOrderIds, jobPlans, loadRowLayout, loadSheet, loadSheetPages,
  loadTotalText, placardKindText, placardNumberFit, placardsOf, sheetsCount, stopPallets, vehicleSheet, type LoadPage,
} from '../lib/load-sheet.ts';
import { act, base, emitted, lastOrder, lotId, newOrder, order, prepare, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const pageOk = (pages: LoadPage[], label: string) => {
  pages.forEach((p, i) => assert.ok(p.heightMm <= PAGE_MM - LOAD_FREE_MM, `${label}: pagina ${i + 1} alta ${p.heightMm} mm`));
  assert.deepEqual(pages.map(p => p.final), pages.map((_, i) => i === pages.length - 1), `${label}: blocco finale solo sull'ultima`);
};

test('colonne della scheda: 187 mm, entro i 188 utili', () => {
  const sum = Object.values(LOAD_COL).reduce((t, v) => t + v, 0);
  assert.equal(sum, 187);
  assert.ok(sum <= 188);
});

test('pagine entro 277 mm (3 liberi) per 1–30 righe, 1–3 ordini, 0–5 righe NON CARICARE, anche in prova', () => {
  for (const rows of [1, 5, 6, 11, 12, 13, 14, 30]) for (const orders of [1, 2, 3]) for (const nc of [0, 1, 3, 5]) for (const trial of [false, true]) {
    // Righe divise fra gli ordini (ognuno almeno una): 5 righe in 3 ordini = 2 + 2 + 1.
    const sizes = Array.from({ length: orders }, (_, i) => Math.max(1, Math.floor(rows / orders) + (i < rows % orders ? 1 : 0)));
    const blocks = sizes.map(n => ({ rows: Array(n).fill(0) }));
    const ncLines = Array.from({ length: Math.min(nc, 3) + (nc > 3 ? 1 : 0) }, () => '');
    const pages = loadSheetPages({ blocks, nc: ncLines }, { trial });
    const label = `${rows} righe, ${orders} ordini, ${nc} NON CARICARE${trial ? ', prova' : ''}`;
    pageOk(pages, label);
    // Tutte le righe ci sono, una volta sola, nell'ordine.
    const seen = pages.flatMap(p => p.items.filter(x => x.kind === 'row').map(x => `${x.block}:${(x as { row: number }).row}`));
    assert.deepEqual(seen, blocks.flatMap((b, i) => b.rows.map((_, r) => `${i}:${r}`)), label);
    // Ogni pagina con righe comincia con il sottotitolo dell'ordine (ripetuto se l'ordine continua).
    for (const p of pages) if (p.items.length) assert.equal(p.items[0].kind, 'order', label);
  }
});

test('blocco finale che non entra: pagina in più con il solo blocco finale', () => {
  // 1 ordine: prima pagina 58 + 8 + 21 + 9 = 96 mm; 9 righe = 162 → 258 mm, il finale (98) non entra.
  const pages = loadSheetPages({ blocks: [{ rows: Array(9).fill(0) }], nc: [] });
  assert.equal(pages.length, 2);
  assert.deepEqual(pages[1].items, []);
  assert.ok(pages[1].final && pages[1].heightMm >= FINAL_MM);
  pageOk(pages, '9 righe');
});

test('150 cartoni 9 × 6: TOTALE 150 CARTONI · 3 PEDANE: 2 INTERE + 1 DA 42, tre cartelli da 1 DI 3 a 3 DI 3', () => {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 150]], { date: TODAY }); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }] });
  const day = dayLoads(s, TODAY, TODAY); const v = day.vehicles.find(x => x.vehicle.id === van)!; const stop = v.stops[0];
  const sheet = loadSheet(s, stop, TODAY, { vehicle: v });
  assert.equal(sheet.totalText, 'TOTALE 150 CARTONI · 3 PEDANE: 2 INTERE + 1 DA 42');
  assert.equal(sheet.dayLine, 'VENERDÌ 11/12/2026 · FURGONE PROVA 1 · AB123CD');
  assert.equal(sheet.deliveryText, 'CONSEGNIAMO NOI – Via di Prova 9 (prova)');
  assert.equal(sheet.blocks.length, 1);
  assert.match(sheet.blocks[0].title, /^ORDINE [0-9A-F]{8} · USCITA 1 · FOGLIO [0-9A-Z]{4} · 1 riga · 150 cartoni$/);
  assert.deepEqual(sheet.blocks[0].rows.map(r => [r.code, r.lot, r.tmc, r.cartons, r.pallets]), [['00123', '261204', '04/12/2027', 150, '1-3']]);
  const placards = placardsOf(s, stop, TODAY, v.vehicle);
  assert.deepEqual(placards.map(p => p.numberText), ['1 DI 3', '2 DI 3', '3 DI 3']);
  assert.deepEqual(placards.map(p => p.kindText), ['INTERA · 54 CARTONI', 'INTERA · 54 CARTONI', '42 CARTONI · 4 STRATI + 6 SCIOLTI']);
  assert.deepEqual(placards.map(p => p.stopText), ['FERMATA 1 DI 1', 'FERMATA 1 DI 1', 'FERMATA 1 DI 1']);
  assert.match(placards[2].rows[0], /^00123 · L 261204 · TMC 04\/12\/2027 · 42 CRT$/);
  assert.match(placards[0].footText, /^VENERDÌ 11\/12\/2026 · ORDINE [0-9A-F]{8} · FOGLIO [0-9A-Z]{4}$/);
  // Il documento non è ancora emesso.
  assert.deepEqual(sheet.doc, { emitted: false, lines: ['DOCUMENTO DA EMETTERE IN TEAMSYSTEM: LA MERCE NON PARTE SENZA'], kind: 'DDT' });
  assert.equal(sheet.epalExpected, 3);
  assert.deepEqual(sheet.vehicleLines, ['FURGONE PROVA 1 · AB123CD', 'ATP FRC fino 03/2027', 'Ultima: vicino alle porte.']);
});

test('riga del totale troppo lunga: forma corta con intere e non intere, sempre entro LOAD_TOTAL_CHARS', () => {
  const p = (n: number, kind: 'intera' | 'mista', cartons: number) => ({ index: n - 1, number: n, count: 8, orderIds: [], kind, cartons, layers: [], rows: [] });
  const many = [1, 2, 3, 4, 5, 6].map(n => p(n, 'intera', 54)).concat([p(7, 'mista', 42), p(8, 'mista', 24)]);
  assert.equal(loadTotalText(many), 'TOTALE 390 CARTONI · 8 PEDANE: 6 INTERE + 2 NON INTERE');
  assert.ok(loadTotalText(many).length <= LOAD_TOTAL_CHARS);
  // Giro 1: una sola pedana nella forma corta = «1 PEDANA», mai «1 PEDANE: 1 NON INTERA».
  const layer = (cartons: number) => ({ code: '00123', cartons, full: false });
  const one = [{ ...p(1, 'mista', 999_999), layers: [layer(9), layer(9), layer(9), layer(9), layer(9), layer(9)] }];
  assert.equal(loadTotalText(one), 'TOTALE 999.999 CARTONI · 1 PEDANA');
});

test('tipi dei cartelli: intera, mista, strati con e senza sciolti; oltre 3 righe «+ N righe»', () => {
  assert.equal(placardKindText({ kind: 'intera', cartons: 54, layers: [] }), 'INTERA · 54 CARTONI');
  assert.equal(placardKindText({ kind: 'mista', cartons: 42, layers: [] }), 'MISTA · 42 CARTONI');
  assert.equal(placardKindText({ kind: 'strati', cartons: 36, layers: Array(4).fill({ code: 'A', cartons: 9, full: true }) }), '36 CARTONI · 4 STRATI');
  assert.equal(placardKindText({ kind: 'strati', cartons: 1, layers: [{ code: 'A', cartons: 1, full: false }] }), '1 CARTONI · 1 SCIOLTO');
  let s = base();
  const p = s.products.find(x => x.code === '00123')!.id;
  for (const [code, expiry] of [['261101', '2027-11-01'], ['261102', '2027-11-02'], ['261103', '2027-11-03'], ['261104', '2027-11-04']]) s = act(s, { type: 'lot.receive', lot: { productId: p, code, expiry, area: 'Cella PROVA', quantity: 5 } });
  s = newOrder(s, '8101', [['261101', 5], ['261102', 5], ['261103', 5], ['261104', 5], ['261204', 5]], { date: TODAY });
  const stop = dayLoads(s, TODAY, TODAY).unassigned[0];
  const [pl] = placardsOf(s, stop, TODAY);
  assert.equal(pl.stopText, 'MEZZO DA ASSEGNARE');
  assert.equal(pl.rows.length, 3); assert.equal(pl.more, 2);
});

test('NON CARICARE: al massimo 3 righe più «e altri N: chiedi all’ufficio»', () => {
  let s = base();
  const p = s.products.find(x => x.code === '00123')!.id;
  for (const [code, expiry] of [['251101', '2026-12-01'], ['251102', '2026-12-02'], ['251103', '2026-12-03'], ['251104', '2026-12-04']]) s = act(s, { type: 'lot.receive', lot: { productId: p, code, expiry, area: 'Cella PROVA', quantity: 5 } });
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA 2', quantity: 5 } });
  s = act(s, { type: 'lot.block', lotId: lotId(s, '261210'), blocked: 5 });
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY });
  const stop = dayLoads(s, TODAY, TODAY).unassigned[0];
  const nc = doNotLoadLines(s, stop, TODAY);
  // Giro 2 (punto 3): testo corto, in maiuscolo, senza il nome dell'articolo (stava tagliato sulla carta).
  assert.deepEqual(nc, ['00123 · LOTTO 251101 · SCADUTO · CELLA PROVA', '00123 · LOTTO 251102 · SCADUTO · CELLA PROVA', '00123 · LOTTO 251103 · SCADUTO · CELLA PROVA', 'e altri 2: chiedi all’ufficio']);
  const sheet = loadSheet(s, stop, TODAY);
  pageOk(sheet.pages, 'con NON CARICARE');
  assert.equal(sheet.dayLine, 'VENERDÌ 11/12/2026 · MEZZO DA ASSEGNARE');
});

test('giro 2, punto 3: NON CARICARE di un reso con area lunga va a capo e la pagina lo conta', () => {
  let s = base();
  const p = s.products.find(x => x.code === '00123')!.id;
  s = act(s, { type: 'lot.return', lot: { productId: p, code: '261204', expiry: '2027-12-04', area: '', quantity: 20 }, reason: 'Consegna non riuscita (prova)', reference: 'Rientro del 11/12/2026, Market PROVA Bianchi magazzino centrale' });
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261211', expiry: '2027-12-11', area: 'Cella PROVA lunga di fondo vicino alla porta', quantity: 5 } });
  s = act(s, { type: 'lot.block', lotId: lotId(s, '261211'), blocked: 5 });
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY });
  const stop = dayLoads(s, TODAY, TODAY).unassigned[0];
  const nc = doNotLoadLines(s, stop, TODAY);
  assert.deepEqual(nc, ['00123 · LOTTO 261204 · 20 CRT DI RESO (RIENTRO DEL 11/12/2026, MARKET PROVA BI…) · PEDANA CON IL CARTELLO RESO, AREA CELLA PROVA', '00123 · LOTTO 261211 · 5 CRT BLOCCATI · CELLA PROVA LUNGA DI FONDO VICINO ALLA PORTA']);
  // La seconda riga non sta in una riga da 8 mm a 16 pt: il riquadro è più alto di 10 + 8 × 2.
  assert.ok(ncRowMm(nc[1]) > 8, `riga lunga ${ncRowMm(nc[1])} mm`);
  assert.ok(Math.abs(ncMm(nc) - (10 + ncRowMm(nc[0]) + ncRowMm(nc[1]))) < 1e-9);
  const sheet = loadSheet(s, stop, TODAY);
  assert.equal(sheet.pages[0].heightMm >= HEAD_FIRST_MM + FIXED_MM + ncMm(nc) + TABLE_HEAD_MM, true);
  pageOk(sheet.pages, 'NON CARICARE lungo');
});

test('pedane scelte nel configuratore: righe e cartelli uguali alle pedane scelte', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 60], ['261206', 30]], { date: TODAY, pallets: [{ items: [{ code: '00123', cartons: 54 }] }, { items: [{ code: '00123', cartons: 6 }, { code: '00124', cartons: 30 }] }] }); const a = lastOrder(s);
  const stop = dayLoads(s, TODAY, TODAY).unassigned[0];
  const chosen = configuredPlan(s, order(s, a).pallets!, itemsOfOrder(s, order(s, a), 'aperte'));
  const placards = placardsOf(s, stop, TODAY);
  assert.deepEqual(placards.map(p => [p.numberText, p.kindText, p.pallet.cartons]), chosen.pallets.map(p => [`${p.index} DI ${chosen.count}`, placardKindText(p), p.cartons]));
  assert.deepEqual(placards.map(p => p.kindText), ['INTERA · 54 CARTONI', 'MISTA · 36 CARTONI']);
  const sheet = loadSheet(s, stop, TODAY);
  assert.deepEqual(sheet.blocks[0].rows.map(r => [r.code, r.cartons, r.pallets]), [['00123', 60, '1-2'], ['00124', 30, '2']]);
  assert.equal(sheet.totalText, 'TOTALE 90 CARTONI · 2 PEDANE: 1 INTERA + 1 MISTA DA 36');
});

test('riquadro DOCUMENTO: emesso con il numero, altrimenti da emettere; da rifare se il pronto cambia', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261206', 10]], { date: TODAY }); const b = lastOrder(s);
  s = emitted(s, [a], '128');
  s = prepare(s, b); s = send(s, [b]);
  const day = dayLoads(s, TODAY, TODAY);
  const sa = day.unassigned.find(x => x.orderIds.includes(a))!; const sb = day.unassigned.find(x => x.orderIds.includes(b))!;
  assert.deepEqual(loadSheet(s, sa, TODAY).doc, { emitted: true, lines: ['DDT 128 DEL 11/12/2026', 'EMESSO IN TEAMSYSTEM'], ddt: 'DDT 128 DEL 11/12/2026', kind: 'DDT' });
  assert.equal(loadSheet(s, sb, TODAY).doc.emitted, false);
  // Elenco per l'amministrazione con lo stato in TeamSystem.
  const rows = adminList(s, day, TODAY);
  assert.deepEqual(rows.map(r => [r.customer, r.code, r.kind, r.tsText, r.number ?? '', r.date ?? '']), [['Bar PROVA Rossi', '8102', 'DDT', 'passato', '', ''], ['Market PROVA Bianchi', '8101', 'DDT', 'emesso', '128', '11/12/2026']], 'in ordine di consegna (orario del cliente)');
  assert.deepEqual(rows.map(adminCustomerText), ['8102 · Bar PROVA Rossi', '8101 · Market PROVA Bianchi'], 'prima il codice, poi il nome (che si può tagliare)');
  assert.equal(adminCustomerText({ customer: 'Occasionale PROVA' }), 'Occasionale PROVA', 'senza codice: solo il nome');
});

test('foglio del mezzo: cassone dalla cabina, ordine di carico, pedana da ricontare uguale a ogni chiamata, codice del piano', () => {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 150]], { date: TODAY }); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261206', 20]], { date: TODAY }); const b = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }, { orderId: b, vehicleId: van, stop: 2 }] });
  const v = dayLoads(s, TODAY, TODAY).vehicles.find(x => x.vehicle.id === van)!;
  const sheet = vehicleSheet(v, TODAY);
  assert.equal(sheet.title, 'FURGONE PROVA 1 · AB123CD');
  assert.deepEqual(sheet.atp, { text: 'ATP FRC fino 03/2027', expired: false });
  assert.deepEqual(sheet.slots, [2, 1, 1, 1, null, null, null, null], 'si carica prima l’ultima consegna, verso la cabina');
  assert.deepEqual(sheet.loadOrder.map(x => [x.n, x.customer, x.pallets, x.stop]), [[1, 'Bar PROVA Rossi', 1, 2], [2, 'Market PROVA Bianchi', 3, 1]]);
  assert.equal(sheet.planCode, v.code);
  const again = vehicleSheet(dayLoads(s, TODAY, TODAY).vehicles.find(x => x.vehicle.id === van)!, TODAY);
  assert.deepEqual(again.recount, sheet.recount);
  assert.ok(sheet.recount && sheet.recount.count >= 1 && sheet.recount.cartons > 0);
  // Mezzo con l'ATP scaduto.
  const old = dayLoads(s, TODAY, TODAY).vehicles.find(x => x.vehicle.name === 'Furgone PROVA 2')!;
  assert.deepEqual(vehicleSheet(old, TODAY).atp, { text: 'NON PARTE · ATP SCADUTO (11/2026)', expired: true });
});

test('lavoro «carico»: mezzo, schede in ordine di carico, da assegnare, ritiri; ordini per il promemoria; piani; numeri', () => {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 150]], { date: TODAY }); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261206', 20]], { date: TODAY }); const b = lastOrder(s);
  s = newOrder(s, '8103', [['261207', 10]], { date: TODAY }); const r = lastOrder(s);
  s = act(s, { type: 'order.create', order: { customer: 'Cliente PROVA occasionale', delivery: 'noi', deliveryAddress: 'Via Occasionale 1 (prova)', date: TODAY, lines: [{ lotId: lotId(s, '261205'), quantity: 3 }] } }); const f = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van, stop: 1 }, { orderId: b, vehicleId: van, stop: 2 }] });
  const job = { kind: 'carico', day: TODAY, withVehicleSheets: true, withPlacards: true } as const;
  const docs = carichiDocs(s, job, TODAY);
  assert.deepEqual(docs.map(d => d.kind === 'load' ? `scheda ${d.sheet.customer} ${d.sheet.cornerText}` : d.kind), ['vehicle', 'scheda Bar PROVA Rossi CARICA 1° DI 2', 'scheda Market PROVA Bianchi CARICA 2° DI 2', 'scheda Cliente PROVA occasionale SENZA MEZZO', 'scheda Forno PROVA Verdi RITIRO 1 DI 1', 'placards']);
  assert.deepEqual(jobOrderIds(s, job, TODAY), [b, a, f, r]);
  assert.deepEqual(jobPlans(s, job, TODAY), [{ key: `${TODAY}|${van}`, code: dayLoads(s, TODAY, TODAY).vehicles.find(x => x.vehicle.id === van)!.code }]);
  assert.deepEqual(sheetsCount(s, job, TODAY), { schede: 4, mezzi: 1, cartelli: 6, riepiloghi: 0, pagine: 11 });
  assert.deepEqual(jobOrderIds(s, { kind: 'cartelli', day: TODAY }, TODAY), [], 'i cartelli non sono il foglio');
  assert.equal(sheetsCount(s, { kind: 'cartelli', day: TODAY }, TODAY).cartelli, 6);
  // Bolla ed elenco.
  const bolla = carichiDocs(s, { kind: 'bolla', day: TODAY, orderIds: [a] }, TODAY);
  assert.equal(bolla.length, 1);
  assert.ok(bolla[0].kind === 'bolla' && bolla[0].draft.pieces === 150 && bolla[0].pages.length === 1);
  const elenco = carichiDocs(s, { kind: 'elenco', day: TODAY }, TODAY);
  assert.ok(elenco[0].kind === 'elenco' && elenco[0].rows.length === 4);
  // Niente temperature da scrivere sulla carta: nessun «°C» nei testi calcolati.
  assert.doesNotMatch(JSON.stringify(docs), /°C|temperatura|Temp\./i);
  // Una fermata già partita non si ristampa.
  assert.equal(stopPallets({ groups: [] }).length, 0);
});

test('senza mezzo e ritiri: niente «CARICO n DI m» fra clienti che non sono sullo stesso mezzo', () => {
  // Due ordini di oggi senza mezzo (Bar 06:00, Market 07:00) e due ritiri: nessun piano di carico.
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY });
  s = newOrder(s, '8102', [['261206', 10]], { date: TODAY });
  s = newOrder(s, '8103', [['261207', 5]], { date: TODAY });
  s = act(s, { type: 'order.create', order: { customer: 'Ritiro PROVA occasionale', delivery: 'ritira', date: TODAY, lines: [{ lotId: lotId(s, '261205'), quantity: 3 }] } });
  const docs = carichiDocs(s, { kind: 'carico', day: TODAY, withVehicleSheets: true, withPlacards: false }, TODAY);
  const sheets = docs.flatMap(d => d.kind === 'load' ? [`${d.sheet.customer}: ${d.sheet.cornerText}`] : [d.kind]);
  // Da assegnare nell'ordine di consegna (come nella schermata dei carichi e nell'elenco), poi i ritiri nell'ordine in
  // cui passano i clienti, con il numero del ritiro.
  assert.deepEqual(sheets, ['Bar PROVA Rossi: SENZA MEZZO', 'Market PROVA Bianchi: SENZA MEZZO', 'Forno PROVA Verdi: RITIRO 1 DI 2', 'Ritiro PROVA occasionale: RITIRO 2 DI 2']);
  for (const d of docs) if (d.kind === 'load') {
    assert.doesNotMatch(d.sheet.cornerText, /CARICO/);
    assert.match(d.sheet.dayLine, d.sheet.stop.delivery === 'ritira' ? /RITIRA IL CLIENTE · \d DI 2$/ : /MEZZO DA ASSEGNARE$/);
  }
  // Con il mezzo resta «CARICO n DI m».
  const van = vehicleId(s, 'Furgone PROVA 1');
  const ids = s.orders.filter(o => o.delivery === 'noi').map(o => o.id);
  s = act(s, { type: 'load.plan', day: TODAY, entries: ids.map((orderId, i) => ({ orderId, vehicleId: van, stop: i + 1 })) });
  const onVan = carichiDocs(s, { kind: 'carico', day: TODAY, vehicleIds: [van], withVehicleSheets: false, withPlacards: false }, TODAY);
  assert.deepEqual(onVan.map(d => d.kind === 'load' ? `${d.sheet.customer}: ${d.sheet.cornerText}` : d.kind), ['Bar PROVA Rossi: CARICA 1° DI 2', 'Market PROVA Bianchi: CARICA 2° DI 2']);
});

test('testo grande: mai sotto i minimi del design (codice 16, lotto 18, cartoni 20, «3 DI 3» 72) né sotto 14 pt', () => {
  const long = { code: 'W'.repeat(40), lot: 'M'.repeat(40), cartonsText: '9999 + 99 PZ', toProduce: false };
  const l = loadRowLayout(long);
  assert.deepEqual([l.code.pt, l.lot.pt, l.cartons.pt], [16, 18, 20]);
  assert.equal(l.code.fits, false);
  const short = loadRowLayout({ code: '00123', lot: '261204', cartonsText: '54', toProduce: false });
  assert.ok(short.code.pt <= 24 && short.code.pt >= 16 && short.lot.pt <= 28 && short.cartons.pt <= 32 && short.code.fits && short.lot.fits && short.cartons.fits);
  assert.equal(placardNumberFit('3 DI 3').pt, 110);
  assert.ok(placardNumberFit('12 DI 14').pt >= 72 && placardNumberFit('99 DI 99').pt >= 72);
  for (const r of [l, short]) for (const x of [r.code, r.lot, r.cartons]) assert.ok(x.pt >= 14);
});

test('giro 3: il nome lungo dell’articolo va a capo su 2 righe e la riga è più alta (24 mm), la pagina lo conta', () => {
  assert.equal(loadNameLines('Plumcake'), 1);
  assert.equal(loadNameLines('Cornetto vuoto PROVA'), 2);
  assert.equal(loadRowMm({ name: 'Plumcake' }), LOAD_ROW_MM);
  assert.equal(loadRowMm({ name: 'Cornetto vuoto PROVA' }), LOAD_ROW_LONG_MM);
  assert.equal(loadRowMm({}), LOAD_ROW_MM);
  const short = loadSheetPages({ blocks: [{ rows: [{ name: 'Plumcake' }, { name: 'Plumcake' }] }], nc: [] });
  const long = loadSheetPages({ blocks: [{ rows: [{ name: 'Cornetto vuoto PROVA' }, { name: 'Plumcake' }] }], nc: [] });
  assert.equal(long[0].heightMm - short[0].heightMm, LOAD_ROW_LONG_MM - LOAD_ROW_MM);
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY });
  const sheet = loadSheet(s, dayLoads(s, TODAY, TODAY).unassigned[0], TODAY);
  assert.equal(sheet.blocks[0].rows[0].name, 'Cornetto vuoto PROVA');
  pageOk(sheet.pages, 'nome lungo');
});
