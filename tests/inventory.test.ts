/** Inventario iniziale da Excel: lettura del file, anteprima e azione inventory.import. Solo dati di prova riconoscibili. */
import test from 'node:test';
import assert from 'node:assert/strict';
import Excel from 'exceljs';
import JSZip from 'jszip';
import { applyAction, availableForLot, auditGroupOf, initialState, planInventoryImport, AUDIT_DETAIL_MAX, INVENTORY_EXPIRED, type Action, type InventoryRowInput, type State } from '../lib/domain.ts';
import { inventoryDay, inventoryWorkbook, parseInventoryCsv, parseInventoryRows, readInventoryFile } from '../lib/inventory-io.ts';
import { archiveNeeds, lotRef } from '../lib/archive.ts';
import { sqliteDb, setEnv } from './helpers/d1.ts';
import { canRecord } from '../lib/permissions.ts';

let sequence = 0;
const now = '2026-12-01T10:00:00.000Z';
const today = '2026-12-01';
const act = (state: State, action: Action, extra = {}) => applyAction(state, action, { now, id: () => `id-${++sequence}`, ...extra });
function fixture(): State {
  let state = initialState();
  state = act(state, { type: 'product.add', product: { code: 'PROVA1', name: 'Cornetto di prova', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  state = act(state, { type: 'product.add', product: { code: '008P', name: 'Prova con zero iniziale', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  state = act(state, { type: 'product.add', product: { code: 'IMB-PROVA', name: 'Imballaggio di prova', kind: 'packaging', unit: 'PZ', unitsPerBox: 100, minStock: 0 } });
  state = act(state, { type: 'lot.receive', lot: { productId: state.products[0].id, code: '261130', expiry: '2027-11-30', area: 'Cella prova', quantity: 133 } });
  state = act(state, { type: 'lot.receive', lot: { productId: state.products[1].id, code: 'L-PRIMA', expiry: '2027-01-01', area: 'Secco prova', quantity: 1 } });
  return act(state, { type: 'settings.update', settings: { productionArea: 'Cella prova' } });
}
const row = (r: Partial<InventoryRowInput> & { row: number }): InventoryRowInput => ({ code: 'PROVA1', lot: 'L-1', expiry: '2027-06-30', quantity: 10, area: '', note: '', ...r });
const inventory = (rows: InventoryRowInput[], extra: Partial<Extract<Action, { type: 'inventory.import' }>> = {}): Action => ({ type: 'inventory.import', file: 'inventario-prova.xlsx', rows, responsible: 'Responsabile prova', counted: true, ...extra });

test('anteprima: ogni errore della riga, con il numero di riga del file', () => {
  const state = fixture();
  const plan = planInventoryImport(state, [
    row({ row: 2, code: 'NONCE' }),
    row({ row: 3, lot: '' }),
    row({ row: 4, lot: 'X'.repeat(81) }),
    row({ row: 5, expiry: '31/02/2027' }),
    row({ row: 6, expiry: '' }),
    row({ row: 7, quantity: 0 }),
    row({ row: 8, quantity: 1.5 }),
    row({ row: 9, quantity: 'dodici' }),
    row({ row: 10, area: 'Garage' }),
    row({ row: 11, lot: '261130', expiry: '2027-12-01' }),
  ], today);
  const errors = Object.fromEntries(plan.rows.map(r => [r.row, r.errors.join(' ')]));
  assert.match(errors[2], /NONCE non è nel catalogo/);
  assert.match(errors[3], /manca il lotto/);
  assert.match(errors[4], /lotto troppo lungo/);
  assert.match(errors[5], /scadenza «31\/02\/2027» non valida: scrivila come gg\/mm\/aaaa/);
  assert.match(errors[6], /manca la scadenza/);
  assert.match(errors[7], /quantità «0» non valida/);
  assert.match(errors[8], /quantità «1.5» non valida/);
  assert.match(errors[9], /quantità «dodici» non valida/);
  assert.match(errors[10], /area «Garage» sconosciuta: usa «Cella prova», «Secco prova»/);
  assert.match(errors[11], /lotto 261130 è già presente con scadenza 30\/11\/2027/);
  assert.equal(plan.errors, 10);
  assert.equal(plan.loadRows, 0);
});

test('anteprima: righe doppie e scadenze diverse nello stesso file sono errori; area vuota = area di produzione', () => {
  const state = fixture();
  const plan = planInventoryImport(state, [
    row({ row: 2 }),
    row({ row: 3, area: 'cella prova' }),
    row({ row: 4, lot: 'L-2', area: 'Cella prova' }),
    row({ row: 5, lot: 'L-2', area: 'Secco prova', expiry: '2027-07-01' }),
  ], today);
  assert.equal(plan.rows[0].area, 'Cella prova');
  assert.equal(plan.rows[0].errors.length, 0);
  assert.match(plan.rows[1].errors.join(' '), /riga doppia: stesso articolo, lotto e area della riga 2/);
  assert.match(plan.rows[3].errors.join(' '), /il lotto L-2 ha un’altra scadenza alla riga 4/);
  // Senza area di produzione, una riga senza area è un errore.
  const noArea = structuredClone(state); delete noArea.settings!.productionArea;
  assert.match(planInventoryImport(noArea, [row({ row: 2 })], today).rows[0].errors.join(' '), /area vuota e area di produzione non impostata/);
});

test('anteprima: lotto già presente non caricato di base, scaduto caricato bloccato, imballaggio senza scadenza', () => {
  const state = fixture();
  const plan = planInventoryImport(state, [
    row({ row: 2, lot: '261130', expiry: '2027-11-30' }),
    row({ row: 3, lot: '261130', expiry: '2027-11-30', area: 'Secco prova', loadExisting: true }),
    row({ row: 4, lot: 'VECCHIO', expiry: '2026-11-30', note: 'cartoni in fondo alla cella' }),
    row({ row: 5, code: 'IMB-PROVA', lot: 'C-1', expiry: '', quantity: 500 }),
  ], today);
  assert.equal(plan.errors, 0);
  assert.match(plan.rows[0].existing!, /lotto già presente nel gestionale: 133 CRT in Cella prova/);
  assert.equal(plan.rows[0].load, false);
  assert.equal(plan.rows[1].load, true);
  assert.equal(INVENTORY_EXPIRED, 'blocca');
  assert.deepEqual([plan.rows[2].expired, plan.rows[2].load, plan.rows[2].blocked], [true, true, true]);
  assert.equal(plan.rows[3].load, true);
  assert.equal(plan.skipped, 1);
  const prova1 = plan.byProduct.find(t => t.code === 'PROVA1')!;
  assert.deepEqual([prova1.rows, prova1.quantity, prova1.blocked], [2, 20, 10]);
});

test('inventory.import: una sola operazione, movimenti di carico, scaduti bloccati, lotto presente saltato', () => {
  let state = fixture();
  const before = state.audit.length;
  state = act(state, inventory([
    row({ row: 2, lot: 'L-1', quantity: 40 }),
    row({ row: 3, lot: 'L-1', area: 'Secco prova', quantity: 2 }),
    row({ row: 4, lot: 'VECCHIO', expiry: '2026-11-30', quantity: 7, note: 'in fondo' }),
    row({ row: 5, lot: '261130', expiry: '2027-11-30', quantity: 133 }),
    row({ row: 6, code: '008p', lot: 'L-PRIMA', expiry: '2027-01-01', area: 'Secco prova', quantity: 5, loadExisting: true }),
  ]), { actor: 'admin-prova' });
  assert.equal(state.audit.length, before + 1);
  const entry = state.audit.at(-1)!;
  assert.equal(entry.action, 'inventory.import');
  assert.equal(auditGroupOf(entry.action), 'inventory');
  assert.equal(entry.moves!.length, 4);
  assert.ok(entry.moves!.every(m => m.kind === 'receive' && m.delta > 0));
  assert.match(entry.detail, /Inventario iniziale dal file «inventario-prova\.xlsx»: 4 righe caricate/);
  assert.match(entry.detail, /Scaduti, caricati come bloccati: PROVA1 lotto VECCHIO × 7/);
  assert.match(entry.detail, /Non caricate 1 righe \(lotti già presenti\)/);
  assert.match(entry.detail, /Responsabile: Responsabile prova/);
  const p = state.products[0];
  const old = state.lots.find(l => l.productId === p.id && l.code === 'VECCHIO')!;
  assert.deepEqual([old.quantity, old.blocked], [7, 7]);
  assert.equal(availableForLot(state, old.id, today), 0);
  assert.equal(state.lots.find(l => l.productId === p.id && l.code === '261130')!.quantity, 133, 'la produzione già caricata non si conta due volte');
  assert.equal(state.lots.find(l => l.code === 'L-PRIMA')!.quantity, 6);
  assert.equal(state.inventoryImports!.length, 1);
  assert.equal(state.inventoryImports![0].actor, 'admin-prova');
  // Il libro dei movimenti torna con le giacenze.
  const sums = new Map<string, number>();
  for (const a of state.audit) for (const m of a.moves ?? []) sums.set(m.lotId, (sums.get(m.lotId) ?? 0) + m.delta);
  for (const lot of state.lots) assert.equal(sums.get(lot.id) ?? 0, lot.quantity);
});

test('inventory.import: lo stesso contenuto non si carica due volte, anche in un altro ordine e con un altro nome', () => {
  let state = fixture();
  const rows = [row({ row: 2, lot: 'A' }), row({ row: 3, lot: 'B', quantity: 3 })];
  state = act(state, inventory(rows));
  assert.throws(() => act(state, inventory([{ ...rows[1], row: 2, note: 'altra nota' }, { ...rows[0], row: 3 }], { file: 'copia.csv' })), /già stato caricato il 01\/12\/2026 \(file «inventario-prova\.xlsx»\)/);
  // Un file diverso (un cartone in più) si carica.
  state = act(state, inventory([row({ row: 2, lot: 'C' })]));
  assert.equal(state.inventoryImports!.length, 2);
});

test('inventory.import: niente salvato con un errore, senza conferma del conteggio o senza responsabile', () => {
  const state = fixture();
  assert.throws(() => act(state, inventory([row({ row: 2 }), row({ row: 3, code: 'NONCE' })])), /Inventario non caricato: 1 riga da correggere\. Riga 3: l’articolo NONCE non è nel catalogo/);
  assert.throws(() => act(state, inventory([row({ row: 2 })], { counted: false })), /Conferma di aver contato i cartoni reali/);
  assert.throws(() => act(state, inventory([row({ row: 2 })], { responsible: ' ' })), /Responsabile/);
  assert.throws(() => act(state, inventory([row({ row: 2, lot: '261130', expiry: '2027-11-30' })])), /Nessuna riga da caricare/);
  assert.throws(() => act(state, inventory([])), /nessuna riga/);
  assert.throws(() => act(state, inventory(Array.from({ length: 351 }, (_, i) => row({ row: i + 2, lot: `L${i}` })))), /al massimo 350 righe/);
});

test('inventory.import: solo amministrazione; l’archivio riporta i lotti vuoti dello stesso articolo e lotto', () => {
  assert.equal(canRecord('amministrazione', 'inventory.import'), true);
  assert.equal(canRecord('laboratorio', 'inventory.import'), false);
  const state = fixture();
  const needs = archiveNeeds(inventory([row({ row: 2, code: ' prova1 ', lot: ' L-9 ' }), row({ row: 3, code: 'NONCE' })]), state);
  assert.deepEqual(needs.lotRef, [lotRef(state.products[0].id, 'L-9')]);
});

test('lettura: intestazioni del modello, date gg/mm/aaaa e di Excel, quantità e avvisi sui codici numerici', () => {
  const parsed = parseInventoryRows([
    ['Inventario cella'],
    ['Codice articolo', 'Lotto', 'Scadenza (gg/mm/aaaa)', 'Quantità', 'Area', 'Note'],
    ['prova1', 'L-1', '30/11/2027', 12, '', 'prima fila'],
    [8, 261130, new Date(Date.UTC(2027, 10, 30)), '7', 'Cella prova', ''],
    ['PROVA1', 'L-2', '31/02/2027', '1,5', '', ''],
    [null, null, null, null, null, null],
  ]);
  assert.deepEqual(parsed.rows.map(r => [r.row, r.code, r.lot, r.expiry, r.quantity, r.area, r.note]), [
    [3, 'PROVA1', 'L-1', '2027-11-30', 12, '', 'prima fila'],
    [4, '8', '261130', '2027-11-30', 7, 'Cella prova', ''],
    [5, 'PROVA1', 'L-2', '31/02/2027', '1,5', '', ''],
  ]);
  assert.match(parsed.warnings.join(' '), /1 codice articolo scritto come numero: controlla gli zeri iniziali/);
  assert.match(parsed.warnings.join(' '), /1 lotto scritto come numero/);
  assert.equal(inventoryDay('1-2-2027'), '2027-02-01');
  assert.equal(inventoryDay('2027-02-01'), '2027-02-01');
  assert.equal(inventoryDay('30/11/27'), '30/11/27');
  assert.throws(() => parseInventoryRows([['Codice', 'Lotto', 'Quantità']]), /Intestazioni mancanti: servono Codice articolo, Lotto, Scadenza \(gg\/mm\/aaaa\), Quantità/);
  assert.throws(() => parseInventoryRows([['Codice articolo', 'Lotto', 'Scadenza', 'Quantità']]), /non contiene righe di inventario/);
  assert.throws(() => parseInventoryRows([['Codice articolo', 'Lotto', 'Scadenza', 'Quantità', 'Lotto']]), /La colonna Lotto compare più volte/);
});

test('lettura: CSV italiano con punto e virgola, e il modello Excel riletto', async () => {
  const csv = '﻿Codice articolo;Lotto;Scadenza (gg/mm/aaaa);Quantità;Area;Note\r\nPROVA1;"L;1";30/11/2027;3;;"nota ""tra"" virgolette"\r\n';
  const parsed = parseInventoryCsv(csv);
  assert.deepEqual(parsed.rows[0], { row: 2, code: 'PROVA1', lot: 'L;1', expiry: '2027-11-30', quantity: 3, area: '', note: 'nota "tra" virgolette' });
  const state = fixture();
  const template = await inventoryWorkbook(state.products);
  await assert.rejects(readInventoryFile(new File([new Uint8Array(template)], 'modello.xlsx')), /non contiene righe di inventario/);
  // Il modello compilato: la colonna codice è Testo, lo zero iniziale resta.
  const workbook = new Excel.Workbook();
  await workbook.xlsx.load(template as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const sheet = workbook.getWorksheet('Inventario')!;
  sheet.addRow(['008P', 'L-PRIMA', '01/01/2027', 4, 'Secco prova', '']);
  assert.equal(sheet.getColumn(1).numFmt, '@');
  const filled = new Uint8Array(await workbook.xlsx.writeBuffer());
  const read = await readInventoryFile(new File([filled], 'inventario.xlsx'));
  assert.deepEqual(read.rows.map(r => [r.code, r.lot, r.expiry, r.quantity, r.area]), [['008P', 'L-PRIMA', '2027-01-01', 4, 'Secco prova']]);
  assert.equal(planInventoryImport(state, read.rows, today).rows[0].existing, 'lotto già presente nel gestionale: 1 CRT in Secco prova');
  await assert.rejects(readInventoryFile(new File(['x'], 'inventario.xls')), /Scegli un file Excel \.xlsx oppure un CSV/);
});

test('lotto della lavorazione aperta: errore nell’inventario; dopo la chiusura è un lotto già presente, mai contato due volte', () => {
  let state = fixture();
  state = act(state, { type: 'production.start', code: 'PROVA1', operator: 'Operatore prova', ident: 'P1' });
  const session = state.sessions.find(s => s.status === 'active')!;
  state = act(state, { type: 'production.count', sessionId: session.id, cartons: 5 });
  const same = row({ row: 2, lot: session.lotCode, expiry: session.expiry, quantity: 5 });
  assert.match(planInventoryImport(state, [same], today).rows[0].errors.join(' '), /lotto in lavorazione adesso: i cartoni entrano in magazzino alla chiusura; chiudi la lavorazione prima dell’inventario/);
  assert.throws(() => act(state, inventory([same])), /Inventario non caricato: 1 riga da correggere\. Riga 2: lotto in lavorazione adesso/);
  // «Carica comunque» non scavalca l'errore.
  assert.throws(() => act(state, inventory([{ ...same, loadExisting: true }])), /lotto in lavorazione adesso/);
  state = act(state, { type: 'production.close', sessionId: session.id });
  const lot = () => state.lots.find(l => l.productId === session.productId && l.code === session.lotCode)!;
  assert.equal(lot().quantity, 5);
  const plan = planInventoryImport(state, [same], today);
  assert.equal(plan.errors, 0); assert.match(plan.rows[0].existing!, /già presente/); assert.equal(plan.rows[0].load, false);
  assert.throws(() => act(state, inventory([same])), /Nessuna riga da caricare/);
  assert.equal(lot().quantity, 5, 'i cartoni della lavorazione contati una volta sola');
});

test('una scadenza per lotto anche con la scadenza vuota (imballaggi), confronto come il carico manuale', () => {
  let state = fixture();
  const imb = state.products.find(p => p.code === 'IMB-PROVA')!;
  state = act(state, { type: 'lot.receive', lot: { productId: imb.id, code: 'C-DATATO', expiry: '2027-01-01', area: 'Cella prova', quantity: 10 } });
  state = act(state, { type: 'lot.receive', lot: { productId: imb.id, code: 'C-SENZA', expiry: '', area: 'Cella prova', quantity: 10 } });
  const plan = planInventoryImport(state, [
    row({ row: 2, code: 'IMB-PROVA', lot: 'C-DATATO', expiry: '', area: 'Secco prova' }),
    row({ row: 3, code: 'IMB-PROVA', lot: 'C-SENZA', expiry: '2027-01-01', area: 'Secco prova' }),
  ], today);
  assert.match(plan.rows[0].errors.join(' '), /il lotto C-DATATO è già presente con scadenza 01\/01\/2027/);
  assert.match(plan.rows[1].errors.join(' '), /il lotto C-SENZA è già presente con scadenza non indicata/);
  // La riga senza scadenza su un lotto senza scadenza va bene.
  assert.equal(planInventoryImport(state, [row({ row: 2, code: 'IMB-PROVA', lot: 'C-SENZA', expiry: '', area: 'Secco prova', loadExisting: true })], today).rows[0].errors.length, 0);
  assert.throws(() => act(state, inventory([row({ row: 2, code: 'IMB-PROVA', lot: 'C-DATATO', expiry: '', area: 'Secco prova' })])), /già presente con scadenza 01\/01\/2027/);
});

test('impronta: quantità e area contano; ordine delle righe e note no; l’anteprima dice se è già caricato', () => {
  let state = fixture();
  const base = [row({ row: 2, lot: 'A', quantity: 4 }), row({ row: 3, lot: 'B', quantity: 3, area: 'Secco prova' })];
  const fp = (rows: InventoryRowInput[]) => planInventoryImport(state, rows, today).fingerprint;
  assert.notEqual(fp(base), fp([base[0], { ...base[1], quantity: 4 }]), 'un cartone in più cambia l’impronta');
  assert.notEqual(fp(base), fp([base[0], { ...base[1], area: 'Cella prova' }]), 'un’altra area cambia l’impronta');
  assert.equal(fp(base), fp([{ ...base[1], row: 2, note: 'altra nota' }, { ...base[0], row: 3, note: 'x' }]), 'ordine e note non contano');
  state = act(state, inventory(base));
  const again = planInventoryImport(state, [{ ...base[1], row: 2, note: 'altra nota' }, { ...base[0], row: 3 }], today);
  assert.equal(again.alreadyLoaded?.file, 'inventario-prova.xlsx');
  assert.equal(planInventoryImport(state, [base[0], { ...base[1], quantity: 4 }], today).alreadyLoaded, undefined);
  assert.equal(planInventoryImport(state, [base[0], { ...base[1], area: 'Cella prova' }], today).alreadyLoaded, undefined);
  // Un file diverso (un cartone in più e una riga nuova) si carica: le righe dei lotti già presenti non si caricano.
  state = act(state, inventory([base[0], { ...base[1], quantity: 4 }, row({ row: 4, lot: 'C' })]));
  assert.equal(state.inventoryImports!.length, 2);
  assert.match(state.audit.at(-1)!.detail, /Non caricate 2 righe/);
  assert.equal(state.inventoryImports![1].skipped, 2);
  assert.throws(() => act(state, inventory([row({ row: 4, lot: 'C' }), base[0], { ...base[1], quantity: 4 }])), /già stato caricato il 01\/12\/2026 \(file «inventario-prova\.xlsx»\): allora 1 riga caricata e 2 non caricate/);
});

test('lettura Excel: formule con il valore salvato (data, numero, testo) caricate e contate; formula senza valore rifiutata', async () => {
  const workbook = new Excel.Workbook();
  const sheet = workbook.addWorksheet('Inventario');
  sheet.addRow(['Codice articolo', 'Lotto', 'Scadenza (gg/mm/aaaa)', 'Quantità', 'Area', 'Note']);
  sheet.addRow(['PROVA1', 'L-F', { formula: 'DATE(2027,11,30)', result: new Date(Date.UTC(2027, 10, 30)) }, { formula: '6*2', result: 12 }, '', { formula: '"nota"&" prova"', result: 'nota prova' }]);
  sheet.getCell('C2').numFmt = 'dd/mm/yyyy';
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
  const read = await readInventoryFile(new File([bytes], 'formule.xlsx'));
  assert.deepEqual(read.rows.map(r => [r.expiry, r.quantity, r.note]), [['2027-11-30', 12, 'nota prova']]);
  assert.match(read.warnings[0], /^3 celle con formula: caricato il valore già calcolato e salvato nel file/);
  const broken = new Excel.Workbook();
  const bs = broken.addWorksheet('Inventario');
  bs.addRow(['Codice articolo', 'Lotto', 'Scadenza (gg/mm/aaaa)', 'Quantità']);
  bs.addRow(['PROVA1', 'L-G', { formula: 'TODAY()+365' }, 3]);
  const rotta = await readInventoryFile(new File([new Uint8Array(await broken.xlsx.writeBuffer())], 'rotta.xlsx'));
  // Errore della riga (nell'anteprima), non del file intero.
  assert.deepEqual(rotta.rows[0].issues?.map(i => i.field), ['expiry']);
  assert.match(rotta.rows[0].issues![0].text, /^Scadenza: la formula non ha un valore salvato utilizzabile/);
  const plan = planInventoryImport(fixture(), rotta.rows, today);
  assert.deepEqual(plan.rows[0].errors, [rotta.rows[0].issues![0].text], 'nessun altro errore sulla scadenza');
});

test('lettura Excel: i messaggi del file parlano dell’inventario, non del catalogo', async () => {
  const empty = await new JSZip().generateAsync({ type: 'uint8array' });
  await assert.rejects(readInventoryFile(new File([new Uint8Array(empty)], 'vuoto.xlsx')), /Copia l’inventario nel modello disponibile/);
});

test('backup: un inventario di 350 righe con le note si esporta e si ripristina; il dettaglio dello storico resta entro il limite', async () => {
  const { commit } = await import('../lib/server/workspace.ts');
  const { exportBackup, restoreBackup } = await import('../lib/server/backup.ts');
  const source = await sqliteDb(); const target = await sqliteDb();
  try {
    setEnv(source.db);
    let version = 0;
    const run = async (action: Action) => { const r = await commit(source.db, { action, expectedVersion: version, requestId: `inv-${version}-${action.type}`, actor: 'admin-prova' }); assert.ok(r.ok, r.ok ? '' : r.error); version = r.version; return r; };
    await run({ type: 'product.add', product: { code: 'PROVA1', name: 'Cornetto di prova', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    await run({ type: 'settings.update', settings: { productionArea: 'Cella prova' } });
    const rows = Array.from({ length: 350 }, (_, i) => row({ row: i + 2, lot: `LOTTO-PROVA-${String(i).padStart(3, '0')}`, quantity: 1 + (i % 9), note: `nota di prova della riga ${i + 2}, cartoni contati in cella` }));
    const done = await run(inventory(rows));
    const entry = done.recentAudit.find(a => a.action === 'inventory.import')!;
    assert.ok(entry.detail.length <= AUDIT_DETAIL_MAX, `dettaglio di ${entry.detail.length} caratteri`);
    assert.match(entry.detail, /… e altre \d+/);
    assert.equal(entry.moves!.length, 350);
    assert.equal(done.state.inventoryImports![0].notes!.length, 350, 'le note restano con l’inventario');
    const backup = await exportBackup(source.db);
    setEnv(target.db);
    const restored = await restoreBackup(target.db, JSON.parse(JSON.stringify(backup)));
    assert.equal(restored.counts.audit, backup.data.audit.length);
  } finally { await source.close(); await target.close(); }
});

test('il dettaglio di qualsiasi operazione resta entro il limite dello storico', () => {
  let state = fixture();
  const p = state.products[0];
  for (let i = 0; i < 200; i++) state = act(state, { type: 'lot.receive', lot: { productId: p.id, code: `LUNGO-PROVA-${String(i).padStart(3, '0')}-${'X'.repeat(50)}`, expiry: '2027-12-31', area: 'Cella prova', quantity: 2 } });
  state = act(state, { type: 'order.create', order: { customer: 'Cliente prova', destination: 'Destinazione prova', date: today, lines: [{ productId: p.id, quantity: 330 }] } });
  const detail = state.audit.at(-1)!.detail;
  assert.ok(detail.length <= AUDIT_DETAIL_MAX, `dettaglio di ${detail.length} caratteri`);
  assert.ok(detail.endsWith('…'));
});

test('lotto già in un inventario caricato prima: avviso anche se oggi è a zero, caricato solo con «Carica comunque»', () => {
  let state = fixture();
  state = act(state, inventory([row({ row: 2, lot: 'GIRO', quantity: 3 }), row({ row: 3, lot: '261130', expiry: '2027-11-30', quantity: 133 })]));
  const lot = state.lots.find(l => l.code === 'GIRO')!;
  state = act(state, { type: 'lot.adjust', lotId: lot.id, delta: -3, reason: 'Merce partita, prova', responsible: 'Responsabile prova' });
  const plan = planInventoryImport(state, [row({ row: 2, lot: 'GIRO', quantity: 3 }), row({ row: 3, lot: '261130', expiry: '2027-11-30', quantity: 4 })], today);
  assert.equal(plan.rows[0].existing, 'lotto già in un inventario caricato prima (oggi a zero: la merce può essere partita)');
  assert.equal(plan.rows[0].load, false);
  // Anche la riga non caricata del primo inventario (lotto già presente) è ricordata.
  assert.match(plan.rows[1].existing!, /lotto già presente nel gestionale: 133 CRT in Cella prova; lotto già in un inventario caricato prima$/);
  const forced = planInventoryImport(state, [row({ row: 2, lot: 'GIRO', quantity: 3, loadExisting: true })], today);
  assert.equal(forced.rows[0].load, true);
});

test('lotti trasformati in numero da Excel, codice e lotto non testo: errori della riga', () => {
  const state = fixture();
  const plan = planInventoryImport(state, [
    row({ row: 2, lot: '261130,0' }),
    row({ row: 3, lot: '261130.00' }),
    row({ row: 4, lot: '2,6113E+05' }),
    { ...row({ row: 5 }), code: 8 as unknown as string },
    { ...row({ row: 6 }), lot: 261130 as unknown as string },
  ], today);
  assert.match(plan.rows[0].errors.join(' '), /lotto con decimali \(«261130,0»\): Excel l’ha trasformato in numero, scrivilo come testo/);
  assert.match(plan.rows[1].errors.join(' '), /lotto con decimali/);
  assert.match(plan.rows[2].errors.join(' '), /lotto in notazione scientifica \(«2,6113E\+05»\)/);
  assert.match(plan.rows[3].errors.join(' '), /codice articolo non valido: scrivilo come testo/);
  assert.match(plan.rows[4].errors.join(' '), /lotto non valido: scrivilo come testo/);
});

test('note troppo lunghe in tutto il file: errore dalla riga che supera il totale', () => {
  const plan = planInventoryImport(fixture(), Array.from({ length: 80 }, (_, i) => row({ row: i + 2, lot: `N${i}`, note: 'x'.repeat(300) })), today);
  assert.equal(plan.rows[65].errors.length, 0);
  assert.match(plan.rows[66].errors.join(' '), /note troppo lunghe nel file: in tutto al massimo 20\.000 caratteri/);
});

test('scadenza di una lavorazione chiusa senza carico: stessa regola del carico manuale', () => {
  let state = fixture();
  state = act(state, { type: 'settings.update', settings: { autoLoad: false } });
  state = act(state, { type: 'production.start', code: 'PROVA1', operator: 'Operatore prova', ident: 'P2' });
  const session = state.sessions.find(s => s.status === 'active')!;
  state = act(state, { type: 'production.count', sessionId: session.id, cartons: 3 });
  state = act(state, { type: 'production.close', sessionId: session.id });
  assert.equal(state.lots.some(l => l.code === session.lotCode), false, 'senza carico non c’è il lotto');
  const plan = planInventoryImport(state, [row({ row: 2, lot: session.lotCode, expiry: '2030-01-01' })], today);
  assert.match(plan.rows[0].errors.join(' '), new RegExp(`il lotto ${session.lotCode} è stato prodotto con scadenza ${session.expiry.split('-').reverse().join('/')}: usa la stessa scadenza`));
  assert.equal(planInventoryImport(state, [row({ row: 2, lot: session.lotCode, expiry: session.expiry })], today).rows[0].errors.length, 0);
});

test('lettura: celle sbagliate come errori della riga; colonne ignorate, Area mancante e intestazione ripetuta', () => {
  const parsed = parseInventoryRows([
    ['Codice articolo', 'Lotto', 'Scadenza', 'Quantità', 'Area', 'Note', 'Colore'],
    [new Date(Date.UTC(2027, 0, 1)), { text: 'L-1', hyperlink: 'https://example.invalid' }, '30/11/2027', 3, { error: '#N/A' }, new Date(Date.UTC(2027, 10, 30)), 'rosso'],
    ['PROVA1', 'L-2', { error: '#VALUE!' }, { error: '#DIV/0!' }, '', 'ok', ''],
  ]);
  assert.match(parsed.warnings.join(' '), /Colonne non riconosciute e ignorate: «Colore»/);
  assert.deepEqual(parsed.rows[0].issues!.map(i => i.field), ['code', 'lot', 'area']);
  assert.match(parsed.rows[0].issues![0].text, /^Codice articolo: la cella è una data/);
  assert.match(parsed.rows[0].issues![1].text, /^Lotto: la cella è un collegamento/);
  assert.match(parsed.rows[0].issues![2].text, /^Area: la cella contiene un errore di Excel \(#N\/A\)/);
  assert.equal(parsed.rows[0].note, '30/11/2027', 'una data nelle note diventa testo gg/mm/aaaa');
  assert.deepEqual(parsed.rows[1].issues!.map(i => i.field), ['expiry', 'quantity']);
  const plan = planInventoryImport(fixture(), parsed.rows, today);
  assert.equal(plan.rows[0].errors.length, 3, 'solo gli errori delle celle: niente «manca il codice/lotto»');
  assert.match(parseInventoryRows([['Codice articolo', 'Lotto', 'Scadenza', 'Quantità'], ['PROVA1', 'L', '30/11/2027', 1]]).warnings.join(' '), /Manca la colonna Area: tutte le righe vanno nell’area di produzione/);
  assert.throws(() => parseInventoryRows([['Codice articolo', 'Codice articolo', 'Lotto', 'Scadenza', 'Quantità'], ['PROVA1', 'X', 'L', '30/11/2027', 1]]), /La colonna Codice articolo compare più volte nell’intestazione/);
});

test('modello: codice, lotto, scadenza, area e note sono colonne di testo; cambia solo la quantità → contenuto nuovo', async () => {
  const workbook = new Excel.Workbook();
  await workbook.xlsx.load((await inventoryWorkbook(fixture().products)) as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const sheet = workbook.getWorksheet('Inventario')!;
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(c => sheet.getColumn(c).numFmt ?? ''), ['@', '@', '@', '', '@', '@']);
  let state = fixture();
  state = act(state, inventory([row({ row: 2, lot: 'Q', quantity: 5 })]));
  const changed = planInventoryImport(state, [row({ row: 2, lot: 'Q', quantity: 6 })], today);
  assert.equal(changed.alreadyLoaded, undefined, 'solo la quantità cambiata: non è lo stesso inventario');
  assert.match(changed.rows[0].existing!, /già presente/);
});
