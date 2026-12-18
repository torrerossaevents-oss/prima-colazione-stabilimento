/** Anagrafica clienti: controlli, azioni, import, lettura del file e backup. Solo clienti inventati, con «PROVA» nel nome. */
import test from 'node:test';
import assert from 'node:assert/strict';
import Excel from 'exceljs';
import { applyAction, auditGroupOf, customerMatches, customerMissing, customerNoContact, customerMissingText, initialState, normalizeCustomer, parseAddressCell, planCustomerImport, taxCodeCheckChar, taxCodeValid, vatNumberValid, validateState, CUSTOMERS_MAX, PROVINCE_CODES, type Action, type CustomerRowInput, type State } from '../lib/domain.ts';
import { customerWorkbook, parseCustomerCsv, parseCustomerRows, readCustomerFile } from '../lib/customer-io.ts';
import { buildTrialState, readTrialState, trialTaxCode, trialVat } from '../lib/trial.ts';
import { canRecord } from '../lib/permissions.ts';
import { sqliteDb, setEnv } from './helpers/d1.ts';

let sequence = 0;
const now = '2026-12-02T10:00:00.000Z';
const act = (state: State, action: Action) => applyAction(state, action, { now, id: () => `id-${++sequence}` });
// P.IVA e codici fiscali inventati, con il controllo calcolato: non sono di aziende o persone vere.
const VAT_A = trialVat('9000000011'), VAT_B = trialVat('9000000022'), VAT_C = trialVat('9000000033');
const CF_P = trialTaxCode('PRVPRV80A41H501');
const customer = (extra = {}) => ({ code: '7001', name: 'Cliente A PROVA', vatNumber: VAT_A, delivery: 'noi' as const, addresses: [{ label: 'Magazzino', address: 'Via di Prova 1, 00100 Città di Prova' }], ...extra });
const row = (r: Partial<CustomerRowInput> & { row: number }): CustomerRowInput => ({ code: '7001', name: 'Cliente A PROVA', vatNumber: VAT_A, ...r });
const importAction = (rows: CustomerRowInput[], file = 'clienti-prova.csv'): Action => ({ type: 'customer.import', file, rows });

test('cifre di controllo: vettori scritti a mano, calcolati a parte (non dal codice provato)', () => {
  // Esempi di scuola inventati, non persone o aziende vere. Controlli calcolati fuori dal gestionale.
  assert.equal(taxCodeCheckChar('RSSMRA85T10A562'), 'S');
  assert.equal(taxCodeCheckChar('RSSMRA85T10A56N'), 'H');
  assert.equal(taxCodeCheckChar('RSSMRAURTMLARSN'), 'L');
  assert.equal(taxCodeValid('RSSMRA85T10A562S'), true);
  assert.equal(taxCodeValid('RSSMRA85T10A562T'), false);
  // Corpo inventato 9876543210: dispari 9+7+5+3+1 = 25; pari 8→7, 6→3, 4→8, 2→4, 0→0 = 22; 47 → cifra 3.
  assert.equal(vatNumberValid('98765432103'), true);
  assert.equal(vatNumberValid('98765432104'), false);
  assert.equal(trialVat('9876543210'), '98765432103', 'il calcolo della prova coincide con quello a mano');
});

test('partita IVA: 11 cifre con la cifra di controllo, mai tutte zero', () => {
  for (const v of [VAT_A, VAT_B, VAT_C, trialVat('0123456789')]) assert.ok(vatNumberValid(v), v);
  const wrong = VAT_A.slice(0, 10) + String((Number(VAT_A[10]) + 1) % 10);
  assert.equal(vatNumberValid(wrong), false);
  assert.equal(vatNumberValid('00000000000'), false);
  assert.equal(vatNumberValid('1234567890'), false);
  assert.equal(vatNumberValid('1234567890A'), false);
});

test('codice fiscale: 16 caratteri con il controllo (anche omocodia), oppure 11 cifre come la P.IVA', () => {
  assert.ok(taxCodeValid(CF_P));
  assert.ok(taxCodeValid(trialTaxCode('PRVPRVLUALMHRQM')), 'omocodia: cifre sostituite da lettere');
  assert.equal(taxCodeValid(CF_P.slice(0, 15) + (CF_P[15] === 'A' ? 'B' : 'A')), false, 'controllo sbagliato');
  assert.equal(taxCodeValid('PRVPRV80A41H50'), false, 'troppo corto');
  assert.equal(taxCodeValid('PRVPRV80Z41H501X'), false, 'mese non valido');
  assert.ok(taxCodeValid(VAT_B));
  assert.equal(taxCodeValid('12345678901'), vatNumberValid('12345678901'));
});

test('scheda: IT e spazi tolti, CAP e provincia controllati, P.IVA e CF possono mancare', () => {
  const c = normalizeCustomer({ ...customer(), vatNumber: ` IT ${VAT_A.slice(0, 5)} ${VAT_A.slice(5)} `, taxCode: CF_P.toLowerCase(), legalCap: '00184', legalProvince: 'rm' });
  assert.equal(c.vatNumber, VAT_A);
  assert.equal(c.taxCode, CF_P);
  assert.equal(c.legalProvince, 'RM');
  assert.throws(() => normalizeCustomer({ ...customer(), legalCap: '184' }), /CAP 184: servono 5 cifre/);
  assert.throws(() => normalizeCustomer({ ...customer(), legalProvince: 'Roma' }), /Provincia ROMA/);
  assert.throws(() => normalizeCustomer({ ...customer(), vatNumber: '12345678901' }), /Partita IVA 12345678901/);
  assert.throws(() => normalizeCustomer({ ...customer(), code: '7001/2' }), /dopo la barra va nel codice secondario/);
  assert.throws(() => normalizeCustomer({ ...customer(), delivery: 'corriere' as never }), /Consegna/);
  assert.throws(() => normalizeCustomer({ ...customer(), addresses: [{ address: 'Via Uno 1' }, { address: 'via uno 1.' }] }), /scritto due volte/);
  assert.throws(() => normalizeCustomer({ ...customer(), addresses: Array.from({ length: 6 }, (_, i) => ({ address: `Via ${i}` })) }), /Al massimo 5 indirizzi/);
  const bare = normalizeCustomer({ code: '7009', name: 'Senza dati fiscali PROVA' });
  assert.equal(bare.vatNumber, undefined);
  assert.equal(bare.delivery, undefined);
});

test('azioni: crea, codice unico, aggiorna tenendo gli id degli indirizzi, disattiva e riattiva; nello storico tra gli Ordini', () => {
  let state = act(initialState(), { type: 'customer.add', customer: customer() });
  const c = state.customers![0];
  assert.equal(c.active, true);
  assert.ok(c.addresses[0].id);
  assert.throws(() => act(state, { type: 'customer.add', customer: customer({ name: 'Altro PROVA' }) }), /Il codice cliente 7001 esiste già/);
  const addressId = c.addresses[0].id;
  state = act(state, { type: 'customer.update', customerId: c.id, customer: { ...customer({ name: 'Cliente A PROVA srl', delivery: 'ritira', note: '' }), addresses: [{ id: addressId, label: 'Magazzino', address: 'Via di Prova 1, 00100 Città di Prova' }, { address: 'Via Nuova 2' }] } });
  const u = state.customers![0];
  assert.equal(u.name, 'Cliente A PROVA srl');
  assert.equal(u.delivery, 'ritira');
  assert.equal(u.addresses[0].id, addressId, 'l’indirizzo già salvato tiene il suo id');
  assert.ok(u.addresses[1].id && u.addresses[1].id !== addressId);
  state = act(state, { type: 'customer.update', customerId: c.id, customer: { code: '7001', name: 'Cliente A PROVA srl' } });
  assert.deepEqual(state.customers![0].addresses, [], 'la scheda può togliere indirizzi e campi');
  assert.equal(state.customers![0].vatNumber, undefined);
  state = act(state, { type: 'customer.active', customerId: c.id, active: false });
  assert.equal(state.customers![0].active, false);
  assert.throws(() => act(state, { type: 'customer.active', customerId: c.id, active: false }), /già disattivato/);
  state = act(state, { type: 'customer.active', customerId: c.id, active: true });
  assert.equal(state.customers![0].active, true);
  assert.equal(auditGroupOf('customer.add'), 'orders');
  assert.match(state.audit.at(-1)!.detail, /7001 · Cliente A PROVA srl riattivato/);
});

test('permessi: l’anagrafica è solo dell’amministrazione', () => {
  for (const type of ['customer.add', 'customer.update', 'customer.active', 'customer.import']) {
    assert.equal(canRecord('laboratorio', type), false, type);
    assert.equal(canRecord('amministrazione', type), true, type);
  }
});

test('import: nuovi, aggiornati, già uguali; una cella vuota tiene il valore; gli indirizzi si aggiungono; mai cancellazioni', () => {
  let state = act(initialState(), { type: 'customer.add', customer: customer() });
  state = act(state, { type: 'customer.add', customer: { code: '7002', name: 'Cliente B PROVA', vatNumber: VAT_B, legalCity: 'Città di Prova' } });
  state = act(state, { type: 'customer.add', customer: { code: '7005', name: 'Non nel file PROVA' } });
  const rows: CustomerRowInput[] = [
    row({ row: 2, vatNumber: '', addresses: '[Laboratorio] Via del Forno 3 | Via di Prova 1, 00100 Città di Prova', delivery: '' }),
    row({ row: 3, code: '7002', name: 'Cliente B PROVA', vatNumber: VAT_B, legalCity: '' }),
    row({ row: 4, code: '7003/4', name: 'Cliente C PROVA', vatNumber: VAT_C, taxCode: CF_P, delivery: 'Ritira', legalCap: '00100', legalProvince: 'rm' }),
  ];
  const plan = planCustomerImport(state, rows);
  assert.deepEqual([plan.added, plan.updated, plan.unchanged, plan.errors], [1, 1, 1, 0]);
  assert.deepEqual(plan.rows[0].changes, ['Indirizzi di consegna']);
  assert.equal(plan.rows[1].status, 'invariato');
  assert.equal(plan.rows[2].code, '7003');
  state = act(state, importAction(rows));
  const a = state.customers!.find(c => c.code === '7001')!;
  assert.equal(a.vatNumber, VAT_A, 'cella vuota: resta la P.IVA salvata');
  assert.equal(a.delivery, 'noi', 'consegna vuota: resta quella salvata');
  assert.deepEqual(a.addresses.map(x => [x.label, x.address]), [['Magazzino', 'Via di Prova 1, 00100 Città di Prova'], ['Laboratorio', 'Via del Forno 3']]);
  const c = state.customers!.find(x => x.code === '7003')!;
  assert.deepEqual([c.secondaryCode, c.delivery, c.legalProvince, c.active], ['4', 'ritira', 'RM', true]);
  assert.equal(state.customers!.find(x => x.code === '7002')!.legalCity, 'Città di Prova');
  assert.ok(state.customers!.some(x => x.code === '7005' && x.active), 'un cliente non presente nel file resta, attivo');
  assert.match(state.audit.at(-1)!.detail, /Import clienti dal file «clienti-prova\.csv»: 1 nuovo, 1 aggiornato, 1 già uguale\. Nessun cliente cancellato\./);
  assert.throws(() => act(state, importAction(rows)), /Nessun cliente da aggiungere o aggiornare/);
});

test('import: un errore in una riga ferma tutto il file; doppioni, consegna e celle sbagliate segnalati per riga', () => {
  const state = act(initialState(), { type: 'customer.add', customer: customer() });
  const rows: CustomerRowInput[] = [
    row({ row: 2, code: '7010', name: 'Buono PROVA', vatNumber: VAT_B }),
    row({ row: 3, code: '7011', name: 'P.IVA sbagliata PROVA', vatNumber: '12345678901' }),
    row({ row: 4, code: '7010', name: 'Doppione PROVA', vatNumber: '' }),
    row({ row: 5, code: '7012', name: 'Consegna strana PROVA', vatNumber: '', delivery: 'corriere' }),
    row({ row: 6, code: '7013', name: '', vatNumber: '' }),
    row({ row: 7, code: '7014', name: 'Cella data PROVA', vatNumber: '', issues: [{ field: 'note', text: 'note: la cella è una data: scrivi il valore come testo.' }] }),
    row({ row: 8, code: '7015', name: 'Stessa P.IVA PROVA', vatNumber: VAT_A }),
  ];
  const plan = planCustomerImport(state, rows);
  assert.equal(plan.errors, 5);
  assert.match(plan.rows[1].errors.join(' '), /Partita IVA 12345678901/);
  assert.match(plan.rows[2].errors.join(' '), /Codice 7010 già alla riga 2/);
  assert.match(plan.rows[3].errors.join(' '), /Consegna «corriere»/);
  assert.match(plan.rows[4].errors.join(' '), /Ragione sociale/);
  assert.match(plan.rows[5].errors.join(' '), /data/);
  assert.match(plan.rows[6].warnings.join(' '), /uguale a quella del cliente 7001/);
  assert.match(plan.rows[2].warnings.join(' ') + plan.rows[0].warnings.join(' '), /Da completare: /);
  assert.doesNotMatch(plan.rows.flatMap(r => r.warnings).join(' '), /consegna \(noi o ritira\)/, 'il modo di consegna non rende «da completare» («No, toglila»)');
  assert.throws(() => act(state, importAction(rows)), /Clienti non importati: 5 righe da correggere\. Riga 3: Partita IVA/);
  assert.equal(act(state, importAction([rows[0]])).customers!.length, 2);
});

test('import: oltre il limite dell’anagrafica non si importa niente', () => {
  const state: State = { ...initialState(), customers: Array.from({ length: CUSTOMERS_MAX }, (_, i) => ({ id: `c-${i}`, code: `P${i}`, name: `Cliente ${i} PROVA`, addresses: [], active: true })) };
  validateState(state);
  const plan = planCustomerImport(state, [row({ row: 2, code: 'NUOVO1', vatNumber: '' })]);
  assert.match(plan.fileError!, /al massimo 300 clienti/);
  assert.throws(() => act(state, importAction([row({ row: 2, code: 'NUOVO1', vatNumber: '' })])), /al massimo 300 clienti/);
});

test('indirizzi di consegna: separati da « | », nome facoltativo tra parentesi quadre', () => {
  assert.deepEqual(parseAddressCell(' [Magazzino] Via Uno 1 |Via Due 2 | | [Bar]Piazza Tre 3 '), [{ label: 'Magazzino', address: 'Via Uno 1' }, { address: 'Via Due 2' }, { label: 'Bar', address: 'Piazza Tre 3' }]);
});

test('file CSV: colonne del modello con il punto e virgola, BOM, colonne sconosciute segnalate', () => {
  const csv = '﻿codice;cod_secondario;ragione_sociale;partita_iva;codice_fiscale;sede_legale_indirizzo;sede_legale_cap;sede_legale_comune;sede_legale_prov;consegna;indirizzo_consegna;note;extra\r\n'
    + `7001;1;Cliente A PROVA;${VAT_A};;Via di Prova 1;00100;Città di Prova;RM;noi;[Magazzino] Via Uno 1 | Via Due 2;nota di prova;x\r\n`
    + `;;;;;;;;;;;;\r\n`
    + `7002/3;;Cliente B PROVA;;${CF_P};;;;;ritira;;;\r\n`;
  const file = parseCustomerCsv(csv);
  assert.equal(file.rows.length, 2);
  assert.deepEqual([file.rows[0].row, file.rows[0].code, file.rows[0].legalCap, file.rows[0].addresses], [2, '7001', '00100', '[Magazzino] Via Uno 1 | Via Due 2']);
  assert.match(file.warnings.join(' '), /Colonne non riconosciute e ignorate: «extra»/);
  const plan = planCustomerImport(initialState(), file.rows);
  assert.deepEqual([plan.added, plan.errors], [2, 0]);
  assert.deepEqual([plan.rows[1].code, plan.rows[1].next!.secondaryCode, plan.rows[1].next!.taxCode], ['7002', '3', CF_P]);
  assert.throws(() => parseCustomerCsv('nome;indirizzo\r\nA;B\r\n'), /Intestazioni mancanti: servono almeno codice e ragione_sociale/);
});

test('file Excel: modello con colonne Testo; P.IVA e CAP scritti come numero tornano con gli zeri; celle strane per riga', async () => {
  const template = new Excel.Workbook();
  await template.xlsx.load((await customerWorkbook()) as unknown as ArrayBuffer);
  const sheet = template.getWorksheet('Clienti')!;
  for (let c = 1; c <= 12; c++) assert.equal(sheet.getColumn(c).numFmt, '@', `colonna ${c} Testo`);
  assert.equal(sheet.getRow(1).getCell(1).value, 'codice');
  const vat0 = trialVat('0000000055');
  const added = sheet.addRow(['7001', 7, { text: 'Cliente A PROVA', hyperlink: 'https://example.invalid' }, Number(vat0), '', 'Via di Prova 1', 184, 'Città di Prova', 'RM', 'noi', '', new Date(Date.UTC(2026, 11, 2))]);
  added.getCell(12).numFmt = 'dd/mm/yyyy';
  const bytes = new Uint8Array(await template.xlsx.writeBuffer());
  const file = await readCustomerFile(new File([bytes], 'clienti-prova.xlsx'));
  assert.equal(file.rows[0].vatNumber, vat0, 'zeri iniziali rimessi');
  assert.equal(file.rows[0].legalCap, '00184');
  assert.match(file.warnings.join(' '), /partita IVA o codice fiscale scritto come numero/);
  assert.match(file.warnings.join(' '), /CAP scritto come numero/);
  assert.match(file.warnings.join(' '), /1 codice cliente o secondario scritto come numero/);
  assert.equal(file.rows[0].secondaryCode, '7');
  assert.equal(file.rows[0].note, '02/12/2026', 'una data nelle note diventa testo');
  assert.match(file.rows[0].issues![0].text, /ragione_sociale: la cella è un collegamento/);
  assert.equal(planCustomerImport(initialState(), file.rows).rows[0].status, 'errore');
  assert.throws(() => parseCustomerRows([['codice'], ['7001']]), /Intestazioni mancanti/);
});

test('stato: un cliente non valido o un codice doppio non passano validateState (anche nel ripristino del backup)', () => {
  const ok: State = { ...initialState(), customers: [{ id: 'c1', code: '7001', name: 'Cliente A PROVA', vatNumber: VAT_A, addresses: [{ id: 'a1', address: 'Via Uno 1' }], active: true }] };
  validateState(ok);
  assert.throws(() => validateState({ ...ok, customers: [{ ...ok.customers![0], vatNumber: '12345678901' }] }), /cliente 7001.*Partita IVA/);
  assert.throws(() => validateState({ ...ok, customers: [ok.customers![0], { ...ok.customers![0], id: 'c2', addresses: [] }] }), /Codice cliente 7001 duplicato/);
  assert.throws(() => validateState({ ...ok, customers: [{ ...ok.customers![0], active: 'si' as never }] }), /anagrafica clienti/);
  assert.throws(() => validateState({ ...ok, customers: [{ ...ok.customers![0], addresses: [{ id: '', address: 'Via Uno 1' }] }] }), /ndirizzi di consegna/i);
});

test('modalità prova: clienti inventati con «PROVA», P.IVA e CF validi, uno disattivato', () => {
  const state = buildTrialState(new Date('2026-12-02T09:00:00Z'));
  assert.ok(state.customers!.length >= 3);
  assert.ok(state.customers!.every(c => /PROVA/.test(c.name)));
  assert.ok(state.customers!.every(c => !c.vatNumber || vatNumberValid(c.vatNumber)));
  assert.ok(state.customers!.some(c => c.taxCode && taxCodeValid(c.taxCode)));
  assert.ok(state.customers!.some(c => !c.active));
  assert.ok(state.customers!.some(c => c.delivery === 'ritira') && state.customers!.some(c => c.delivery === 'noi'));
});

test('backup: i clienti sono nello stato, si esportano e si ripristinano uguali', async () => {
  const { commit, readWorkspace } = await import('../lib/server/workspace.ts');
  const { exportBackup, restoreBackup } = await import('../lib/server/backup.ts');
  const source = await sqliteDb(); const target = await sqliteDb();
  try {
    setEnv(source.db);
    let version = 0;
    const run = async (action: Action) => { const r = await commit(source.db, { action, expectedVersion: version, requestId: `cli-${version}-${action.type}`, actor: 'admin-prova' }); assert.ok(r.ok, r.ok ? '' : r.error); version = r.version; return r; };
    await run({ type: 'customer.add', customer: customer() });
    await run(importAction([row({ row: 2, code: '7002', name: 'Cliente B PROVA', vatNumber: VAT_B, addresses: '[Bar] Via Tre 3' }), row({ row: 3, code: '7003', name: 'Cliente C PROVA', vatNumber: '', taxCode: CF_P, delivery: 'ritira' })]));
    const backup = await exportBackup(source.db);
    const saved = (JSON.parse(backup.data.workspace!.payload) as State).customers!;
    assert.equal(saved.length, 3);
    setEnv(target.db);
    await restoreBackup(target.db, JSON.parse(JSON.stringify(backup)));
    const { state } = await readWorkspace(target.db);
    assert.deepEqual(state.customers, saved);
    // Un backup con un cliente non valido non si ripristina (stessi controlli di validateState).
    const broken = JSON.parse(JSON.stringify(backup));
    const payload = JSON.parse(broken.data.workspace.payload) as State; payload.customers![0].vatNumber = '12345678901';
    broken.data.workspace.payload = JSON.stringify(payload);
    const { digestOf } = await import('../lib/server/backup.ts');
    broken.digest = await digestOf(broken.data);
    const empty = await sqliteDb();
    try { setEnv(empty.db); await assert.rejects(restoreBackup(empty.db, broken), /cliente 7001\. Partita IVA 12345678901/); }
    finally { await empty.close(); }
  } finally { await source.close(); await target.close(); }
});

test('CSV salvato di nuovo da Excel: zeri iniziali persi in P.IVA, codice fiscale di cifre e CAP sono errori della riga', () => {
  const plan = planCustomerImport(initialState(), [row({ row: 2, code: '7020', vatNumber: '987654321', legalCap: '184' }), row({ row: 3, code: '7021', vatNumber: '', taxCode: '1234567890' })]);
  assert.match(plan.rows[0].errors.join(' '), /Partita IVA 987654321: 9 cifre invece di 11, zeri iniziali persi: riapri il file originale o usa il modello \.xlsx\./);
  assert.match(plan.rows[0].errors.join(' '), /CAP 184: 3 cifre invece di 5, zeri iniziali persi/);
  assert.match(plan.rows[1].errors.join(' '), /Codice fiscale 1234567890: 10 cifre invece di 11/);
});

test('ricerca: anche «codice/secondario» come nel report di TeamSystem, parole in qualsiasi ordine', () => {
  const c = { id: 'c1', code: '1234', secondaryCode: '56', name: 'Bar Esempio PROVA', addresses: [{ id: 'a1', label: 'Magazzino', address: 'Via Uno 1' }], active: true };
  assert.ok(customerMatches(c, '1234/56'));
  assert.ok(customerMatches(c, 'prova esempio'));
  assert.ok(customerMatches(c, 'magazzino'));
  assert.equal(customerMatches(c, '1234/57'), false);
  const d = { ...c, vatNumber: VAT_A, legalAddress: 'Via della Sede 9', legalCap: '00184' };
  assert.ok(customerMatches(d, `IT${VAT_A}`), 'P.IVA scritta con IT');
  assert.ok(customerMatches(d, 'sede 00184'), 'via e CAP della sede legale');
});

test('import: una cella P.IVA con «-», «.» o «IT» non cancella mai il valore salvato (errore della riga)', () => {
  const state = act(initialState(), { type: 'customer.add', customer: customer() });
  for (const value of ['-', '.', 'IT', ' it ']) {
    const plan = planCustomerImport(state, [row({ row: 2, vatNumber: value })]);
    assert.equal(plan.rows[0].status, 'errore', value);
    assert.match(plan.rows[0].errors.join(' '), /Lascia la cella vuota per tenere il valore salvato/, value);
    assert.throws(() => act(state, importAction([row({ row: 2, vatNumber: value })])), /Clienti non importati/);
  }
  assert.equal(planCustomerImport(state, [row({ row: 2, vatNumber: '' })]).rows[0].status, 'invariato', 'la cella vuota tiene il valore');
});

test('import: consegna solo noi/ritira/ritiro o le due scritte della scheda; codice con la barra e secondario; P.IVA cambiata nello stesso file; indirizzi al massimo', () => {
  let state = act(initialState(), { type: 'customer.add', customer: customer({ addresses: Array.from({ length: 5 }, (_, i) => ({ address: `Via Piena ${i}` })) }) });
  state = act(state, { type: 'customer.add', customer: { code: '7002', name: 'Cliente B PROVA', vatNumber: VAT_B } });
  const ok = planCustomerImport(state, [
    row({ row: 2, code: '7030', vatNumber: '', delivery: 'Ritiro' }),
    row({ row: 3, code: '7031', vatNumber: '', delivery: 'la consegniamo noi' }),
    row({ row: 4, code: '7032', vatNumber: '', delivery: 'RITIRA IL CLIENTE (A SUO CARICO)' }),
    row({ row: 5, code: '101/1', secondaryCode: '1', vatNumber: '' }),
  ]);
  assert.deepEqual(ok.rows.map(r => r.next?.delivery ?? r.errors.join(' ')), ['ritira', 'noi', 'ritira', '']);
  assert.deepEqual([ok.rows[3].code, ok.rows[3].next!.secondaryCode], ['101', '1']);
  const bad = planCustomerImport(state, [
    row({ row: 2, code: '7040', vatNumber: '', delivery: 'consegna' }),
    row({ row: 3, code: '102/1', secondaryCode: '2', vatNumber: '' }),
    row({ row: 4, addresses: 'Via Nuova 9' }),
  ]);
  assert.match(bad.rows[0].errors.join(' '), /Consegna «consegna»: scrivi «noi» oppure «ritira»/);
  assert.match(bad.rows[1].errors.join(' '), /Codice «102\/1» con il numero dopo la barra diverso da cod_secondario «2»/);
  assert.match(bad.rows[2].errors.join(' '), /ha già 5 indirizzi di consegna salvati, il massimo/);
  // 7002 prende la P.IVA che aveva 7001, e 7001 ne prende una nuova nello stesso file: nessun falso doppione.
  const swap = planCustomerImport(state, [row({ row: 2, code: '7002', name: 'Cliente B PROVA', vatNumber: VAT_A }), row({ row: 3, code: '7001', vatNumber: VAT_C })]);
  assert.deepEqual(swap.rows.map(r => r.warnings.filter(w => /uguale/.test(w))), [[], []]);
  const dup = planCustomerImport(state, [row({ row: 2, code: '7002', name: 'Cliente B PROVA', vatNumber: VAT_A })]);
  assert.match(dup.rows[0].warnings.join(' '), /Partita IVA uguale a quella del cliente 7001/);
});

test('scheda: un indirizzo senza testo dice il suo numero; aggiornamento senza modifiche niente storico; storico con i campi cambiati e il codice di prima', () => {
  let state = act(initialState(), { type: 'customer.add', customer: customer() });
  const c = state.customers![0];
  assert.throws(() => act(state, { type: 'customer.update', customerId: c.id, customer: { ...customer(), addresses: [{ address: 'Via Uno 1' }, { label: 'Vuoto', address: '' }] } }), /Indirizzo di consegna 2: manca l'indirizzo/);
  const events = state.audit.length;
  assert.throws(() => act(state, { type: 'customer.update', customerId: c.id, customer: { ...customer(), addresses: c.addresses } }), /Nessuna modifica da salvare/);
  assert.equal(state.audit.length, events);
  state = act(state, { type: 'customer.update', customerId: c.id, customer: { ...customer({ code: '7101', name: 'Cliente A PROVA due' }), addresses: c.addresses } });
  assert.match(state.audit.at(-1)!.detail, /Cliente 7101 · Cliente A PROVA due aggiornato: codice 7001 → 7101, Ragione sociale\./);
});

test('file: intestazioni alternative, colonna ripetuta con le scritte del file, foglio grande accanto non blocca', async () => {
  const csv = 'Codice;Ragione sociale;Indirizzo di consegna;Consegna abituale;Località\r\n7001;Cliente A PROVA;Via Uno 1;noi;Città di Prova\r\n';
  const file = parseCustomerCsv(csv);
  assert.deepEqual([file.rows[0].addresses, file.rows[0].delivery, file.rows[0].legalCity], ['Via Uno 1', 'noi', 'Città di Prova']);
  assert.throws(() => parseCustomerCsv('codice;Codice cliente;ragione_sociale\r\n1;2;A\r\n'), /stessa colonna: «codice» e «Codice cliente»/);
  const wb = new Excel.Workbook();
  const big = wb.addWorksheet('Dati grandi');
  for (let r = 1; r <= 2000; r++) big.addRow([`riga ${r}`, r]);
  const sheet = wb.addWorksheet('Clienti');
  sheet.addRow(['codice', 'ragione_sociale']); sheet.addRow(['7001', 'Cliente A PROVA']);
  const read = await readCustomerFile(new File([new Uint8Array(await wb.xlsx.writeBuffer())], 'clienti-prova.xlsx'));
  assert.deepEqual([read.rows.length, read.rows[0].code], [1, '7001']);
});

test('import: un segnaposto in qualsiasi campo non sostituisce mai il valore salvato (errore della riga)', () => {
  const state = act(initialState(), { type: 'customer.add', customer: { ...customer(), secondaryCode: '3', legalAddress: 'Via Salvata 1', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', note: 'nota salvata' } });
  const cases: [Partial<CustomerRowInput>, RegExp][] = [
    [{ name: '-' }, /Ragione sociale «-»/], [{ legalAddress: '.' }, /Indirizzo sede legale «\.»/], [{ legalCity: '—' }, /Comune «—»/],
    [{ note: '–' }, /Note «–»/], [{ name: 'n/a' }, /Ragione sociale «n\/a»/], [{ legalAddress: '0' }, /Indirizzo sede legale «0»/],
    [{ vatNumber: 'IT-' }, /Partita IVA «IT-»/], [{ legalCity: '​' }, /Comune/],
    [{ secondaryCode: '--' }, /Codice secondario «--»/], [{ addresses: '-' }, /Indirizzo di consegna «-»/], [{ addresses: '[Bar] n.d.' }, /Indirizzo di consegna «n\.d\.»/],
    [{ note: 'ND' }, /Note «ND»/],
  ];
  for (const [cell, message] of cases) {
    const plan = planCustomerImport(state, [row({ row: 2, ...cell })]);
    assert.equal(plan.rows[0].status, 'errore', JSON.stringify(cell));
    assert.match(plan.rows[0].errors.join(' '), message, JSON.stringify(cell));
    assert.match(plan.rows[0].errors.join(' '), /Lascia la cella vuota per tenere il valore salvato/);
  }
  // Un vero valore con caratteri invisibili si pulisce; il codice secondario 0 è un valore.
  const clean = planCustomerImport(state, [row({ row: 2, legalCity: '​Città Nuova​', secondaryCode: '0' })]);
  assert.equal(clean.rows[0].status, 'aggiornato');
  assert.deepEqual([clean.rows[0].next!.legalCity, clean.rows[0].next!.secondaryCode], ['Città Nuova', '0']);
});

test('CAP: 00000 non è un CAP; uno 0 numerico in un .xlsx è un errore della cella, non 00000', async () => {
  assert.throws(() => normalizeCustomer({ ...customer(), legalCap: '00000' }), /00000 non è un CAP/);
  const wb = new Excel.Workbook();
  const sheet = wb.addWorksheet('Clienti');
  sheet.addRow(['codice', 'ragione_sociale', 'sede_legale_cap', 'note']); sheet.addRow(['7001', 'Cliente A PROVA', 0, 0]);
  const read = await readCustomerFile(new File([new Uint8Array(await wb.xlsx.writeBuffer())], 'clienti-prova.xlsx'));
  assert.equal(read.rows[0].legalCap, '');
  assert.match(read.rows[0].issues!.map(i => i.text).join(' '), /sede_legale_cap: la cella contiene 0 \(di solito una formula o un collegamento a una cella vuota\), che non è un valore/);
  assert.match(read.rows[0].issues!.map(i => i.text).join(' '), /note: la cella contiene 0/);
  const state = act(initialState(), { type: 'customer.add', customer: { ...customer(), legalCap: '00100' } });
  assert.equal(planCustomerImport(state, read.rows).rows[0].status, 'errore');
});

test('modalità prova: una prova salvata oggi senza clienti li riceve', () => {
  const now = new Date('2026-12-02T09:00:00Z');
  const old = buildTrialState(now); delete old.customers;
  const state = readTrialState(JSON.stringify(old), now);
  assert.deepEqual(state.customers!.map(c => [c.code, c.name, c.active, c.delivery]), [
    ['9001', 'Bar Centrale PROVA', true, 'noi'], ['9002', 'Pasticceria Sole PROVA', true, 'noi'],
    ['9003', 'Ditta individuale PROVA Mario Esempio', true, 'ritira'], ['9004', 'Rivendita Chiusa PROVA', false, 'noi'],
  ]);
  assert.deepEqual(state.customers!.map(c => customerMissing(c).length > 0), [false, true, false, true], 'completi e da completare, per vederli tutti e due');
  assert.equal(state.products.length, old.products.length, 'il resto della prova non cambia');
});

test('da completare (decisioni di Teo del 02/12/2026): ogni dato mancante, il modo di consegna no («No, toglila»), «noi» senza indirizzo sì', () => {
  const full = { vatNumber: VAT_A, taxCode: VAT_A, legalAddress: 'Via Uno 1', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', delivery: 'noi' as const, addresses: [{ address: 'Via Due 2' }] };
  assert.deepEqual(customerMissing(full), []);
  assert.equal(customerMissingText([]), '');
  const cases: [Partial<typeof full>, string][] = [
    [{ vatNumber: '' }, 'partita IVA'], [{ taxCode: '' }, 'codice fiscale'], [{ legalAddress: '' }, 'indirizzo della sede legale'],
    [{ legalCap: '' }, 'CAP'], [{ legalCity: '' }, 'comune'], [{ legalProvince: '' }, 'provincia'],
    [{ addresses: [] }, 'indirizzo di consegna'],
  ];
  for (const [change, missing] of cases) assert.deepEqual(customerMissing({ ...full, ...change }), [missing], missing);
  assert.deepEqual(customerMissing({ ...full, delivery: 'ritira', addresses: [] }), [], '«ritira» non ha bisogno di un indirizzo');
  // Modo di consegna abituale facoltativo: P.IVA, CF e sede legale completi bastano.
  assert.deepEqual(customerMissing({ ...full, delivery: undefined, addresses: [] }), [], 'senza modo di consegna non è da completare');
  assert.deepEqual(customerMissing({ ...full, delivery: '' as never, addresses: [] }), []);
  assert.equal(customerMissingText(['partita IVA', 'CAP']), 'Da completare: partita IVA, CAP.');
  // Dati mancanti: si importa lo stesso, con l'avviso per riga; e si salva dalla scheda.
  const plan = planCustomerImport(initialState(), [{ row: 2, code: '7050', name: 'Solo il nome PROVA' }]);
  assert.deepEqual([plan.rows[0].status, plan.errors], ['nuovo', 0]);
  assert.match(plan.rows[0].warnings.join(' '), /^Da completare: partita IVA, codice fiscale, indirizzo della sede legale, CAP, comune, provincia\.$/);
  const state = act(initialState(), importAction([{ row: 2, code: '7050', name: 'Solo il nome PROVA' }]));
  assert.equal(state.customers!.length, 1);
  assert.equal(act(initialState(), { type: 'customer.add', customer: { code: '7051', name: 'Al volo PROVA' } }).customers!.length, 1);
});

test('segnaposto per un cliente nuovo: «lascia la cella vuota», senza «tenere il valore salvato»', () => {
  const plan = planCustomerImport(initialState(), [{ row: 2, code: '7060', name: 'Nuovo PROVA', legalCity: '-', vatNumber: 'IT' }]);
  const text = plan.rows[0].errors.join(' ');
  assert.match(text, /Comune «-»: non è un valore\. Lascia la cella vuota oppure scrivi il valore giusto\./);
  assert.match(text, /Partita IVA «IT»: non è un valore\. Lascia la cella vuota oppure scrivi il valore giusto\./);
  assert.doesNotMatch(text, /tenere il valore salvato/);
});

test('intestazioni secondarie accanto alle principali: ignorate con un avviso; testo libero in «Modo di consegna» è un errore', () => {
  const file = parseCustomerCsv('codice;ragione_sociale;Comune;Località;consegna;Modo di consegna;indirizzo_consegna;Indirizzo di consegna\r\n7001;Cliente A PROVA;Città di Prova;Frazione;noi;Vettore;Via Uno 1;Via Due 2\r\n');
  assert.deepEqual([file.rows[0].legalCity, file.rows[0].delivery, file.rows[0].addresses], ['Città di Prova', 'noi', 'Via Uno 1']);
  assert.match(file.warnings.join(' '), /Colonne ignorate perché c’è già quella principale: «Località» \(c’è già «Comune»\), «Modo di consegna» \(c’è già «consegna»\), «Indirizzo di consegna» \(c’è già «indirizzo_consegna»\)/);
  assert.throws(() => parseCustomerCsv('codice;ragione_sociale;Comune;Città\r\n1;A;B;C\r\n'), /stessa colonna: «Comune» e «Città»/);
  const only = parseCustomerCsv('codice;ragione_sociale;Modo di consegna\r\n7001;Cliente A PROVA;Vettore\r\n');
  assert.match(planCustomerImport(initialState(), only.rows).rows[0].errors.join(' '), /Consegna «Vettore»: scrivi «noi» oppure «ritira»/);
});

test('file Excel: intestazioni oltre le colonne lette danno il messaggio dei limiti; inventario con un altro foglio grande', async () => {
  const wb = new Excel.Workbook();
  const sheet = wb.addWorksheet('Clienti');
  const header: string[] = Array.from({ length: 45 }, (_, i) => `vuota ${i + 1}`); header.push('codice', 'ragione_sociale');
  sheet.addRow(header);
  await assert.rejects(readCustomerFile(new File([new Uint8Array(await wb.xlsx.writeBuffer())], 'clienti-prova.xlsx')), /Nessun foglio contiene le colonne codice e ragione_sociale\..* Il foglio «Clienti» ha 47 colonne, il limite è 40: se le intestazioni sono oltre, spostale nelle prime 40 colonne e cancella le colonne che non servono/);
  const inv = new Excel.Workbook();
  const big = inv.addWorksheet('Dati grandi'); for (let r = 1; r <= 2000; r++) big.addRow([`riga ${r}`, r]);
  const s2 = inv.addWorksheet('Inventario'); s2.addRow(['Codice articolo', 'Lotto', 'Scadenza (gg/mm/aaaa)', 'Quantità']); s2.addRow(['PROVA1', 'L-1', '30/06/2027', 3]);
  const { readInventoryFile } = await import('../lib/inventory-io.ts');
  const read = await readInventoryFile(new File([new Uint8Array(await inv.xlsx.writeBuffer())], 'inventario-prova.xlsx'));
  assert.deepEqual([read.rows.length, read.rows[0].code, read.rows[0].lot], [1, 'PROVA1', 'L-1']);
});

test('provincia NA (Napoli) e codice secondario NA/ND sono valori veri; un cliente salvato con NA si reimporta', () => {
  const rows = [row({ row: 2, code: '7070', name: 'Cliente di Napoli PROVA', vatNumber: '', legalProvince: 'NA', secondaryCode: 'NA' }), row({ row: 3, code: '7071', name: 'Altro PROVA', vatNumber: '', legalProvince: 'na', secondaryCode: 'ND' })];
  const plan = planCustomerImport(initialState(), rows);
  assert.deepEqual([plan.errors, plan.added], [0, 2]);
  const state = act(initialState(), importAction(rows));
  assert.deepEqual(state.customers!.map(c => [c.legalProvince, c.secondaryCode]), [['NA', 'NA'], ['NA', 'ND']]);
  const again = planCustomerImport(state, rows);
  assert.deepEqual(again.rows.map(r => r.status), ['invariato', 'invariato']);
  // Le altre colonne continuano a rifiutare i segnaposto, e la provincia IT non è una provincia.
  const bad = planCustomerImport(state, [row({ row: 2, code: '7070', vatNumber: '', legalCity: 'NA' }), row({ row: 3, code: '7071', vatNumber: '', legalProvince: 'IT' }), row({ row: 4, code: '7072', vatNumber: '', legalProvince: 'n/a' })]);
  assert.match(bad.rows[0].errors.join(' '), /Comune «NA»/);
  assert.match(bad.rows[1].errors.join(' '), /Provincia IT: non è una sigla di provincia italiana/);
  assert.match(bad.rows[2].errors.join(' '), /Provincia N\/A: non è una sigla/);
});

test('uno «0» in P.IVA o CAP dà un solo errore; «7001/-» è un segnaposto nel secondario; ragione sociale nuova: solo «scrivi il valore giusto»', () => {
  const state = act(initialState(), { type: 'customer.add', customer: customer({ legalCap: '00100' }) });
  const zero = planCustomerImport(state, [row({ row: 2, vatNumber: '0', legalCap: '0' })]);
  assert.equal(zero.rows[0].errors.length, 2, zero.rows[0].errors.join(' | '));
  assert.doesNotMatch(zero.rows[0].errors.join(' '), /zeri iniziali persi/);
  const slash = planCustomerImport(state, [row({ row: 2, code: '7001/-' })]);
  assert.match(slash.rows[0].errors.join(' '), /Codice «7001\/-»: dopo la barra «-» non è un codice secondario. Togli «\/-» dal codice oppure scrivi il numero giusto./);
  const name = planCustomerImport(initialState(), [{ row: 2, code: '7080', name: '-' }]);
  assert.match(name.rows[0].errors.join(' '), /Ragione sociale «-»: non è un valore\. Scrivi il valore giusto\./);
  assert.doesNotMatch(name.rows[0].errors.join(' '), /Lascia la cella vuota/);
});

test('provincia: solo le sigle italiane ed EE (estero); minuscole accettate e scritte maiuscole; «nd» e «XX» sono errori', () => {
  for (const p of ['NA', 'RM', 'MI', 'EE', 'SU']) assert.equal(normalizeCustomer({ ...customer(), legalProvince: p }).legalProvince, p, p);
  assert.equal(normalizeCustomer({ ...customer(), legalProvince: 'rm' }).legalProvince, 'RM');
  for (const p of ['XX', 'ND', 'IT']) assert.throws(() => normalizeCustomer({ ...customer(), legalProvince: p }), new RegExp(`Provincia ${p}: non è una sigla di provincia italiana`), p);
  // Un cliente salvato con RM non diventa «ND» da un file.
  const state = act(initialState(), { type: 'customer.add', customer: customer({ legalProvince: 'RM' }) });
  const plan = planCustomerImport(state, [row({ row: 2, legalProvince: 'nd' })]);
  assert.equal(plan.rows[0].status, 'errore');
  assert.match(plan.rows[0].errors.join(' '), /Provincia ND: non è una sigla di provincia italiana/);
  // Nessun segnaposto nella provincia: ogni valore fuori elenco è un errore della riga, mai «tieni il salvato».
  for (const p of ['-', 'n/a', 'n.d.', 'n/d', '0', 'IT', 'it-', 'XX', ' . ']) {
    const r = planCustomerImport(state, [row({ row: 2, legalProvince: p })]).rows[0];
    assert.equal(r.status, 'errore', p);
    assert.match(r.errors.join(' '), /^Provincia /, p);
  }
  assert.equal(planCustomerImport(state, [row({ row: 2, legalProvince: 'mi' })]).rows[0].next!.legalProvince, 'MI');
  assert.equal(PROVINCE_CODES.size >= 108, true, 'tutte le province e città metropolitane');
});

// ---------- Carichi (dal 11/12/2026): telefono, email, GDO, vita residua minima e orario di consegna ----------
const carichiCsv = (cells: string[]) => 'codice;ragione_sociale;telefono;email;gdo;vita_residua_min;orario_consegna\r\n' + cells.map(c => `7001;;${c}\r\n`).join('');
test('carichi: le 5 colonne nuove del file (sì, no, vuoto, 70, 70 %, 0,7, «abc»)', () => {
  let state = act(initialState(), { type: 'customer.add', customer: customer({ phone: '+39 000 1111111', gdo: true, minResidualPercent: 60, deliveryWindow: '05:00-06:00', email: 'a@prova.invalid' }) });
  const file = parseCustomerCsv(carichiCsv(['+39 000 2222222;b@prova.invalid;no;70 %;06:00-08:00']));
  assert.deepEqual([file.rows[0].phone, file.rows[0].email, file.rows[0].gdo, file.rows[0].minResidualPercent, file.rows[0].deliveryWindow], ['+39 000 2222222', 'b@prova.invalid', 'no', '70 %', '06:00-08:00']);
  const plan = planCustomerImport(state, file.rows);
  assert.equal(plan.errors, 0);
  assert.deepEqual(plan.rows[0].changes.sort(), ['Cliente GDO', 'Email', 'Orario di consegna', 'Telefono', 'Vita residua minima'].sort());
  state = act(state, importAction(file.rows));
  const c = state.customers![0];
  assert.deepEqual([c.phone, c.email, c.gdo, c.minResidualPercent, c.deliveryWindow], ['+39 000 2222222', 'b@prova.invalid', undefined, 70, '06:00-08:00']);
  // sì, «70», «70%»: GDO acceso e vita residua 70.
  for (const [gdo, residual] of [['sì', '70'], ['si', '70%'], ['x', '70'], ['GDO', '70 %']]) {
    const r = planCustomerImport(state, parseCustomerCsv(carichiCsv([`;;${gdo};${residual};`])).rows).rows[0];
    assert.equal(r.status, 'aggiornato', gdo); assert.equal(r.next!.gdo, true); assert.equal(r.next!.minResidualPercent, 70);
  }
  // Celle vuote: restano i valori salvati.
  const kept = planCustomerImport(state, parseCustomerCsv(carichiCsv([';;;;'])).rows).rows[0];
  assert.equal(kept.status, 'invariato');
  // 0,7 (cella percentuale di Excel), «abc», «forse».
  assert.match(planCustomerImport(state, parseCustomerCsv(carichiCsv([';;;0,7;'])).rows).rows[0].errors.join(' '), /Vita residua «0,7»: scrivi 70 per il 70 per cento\./);
  assert.match(planCustomerImport(state, parseCustomerCsv(carichiCsv([';;;abc;'])).rows).rows[0].errors.join(' '), /Vita residua minima: un numero intero da 1 a 100/);
  assert.match(planCustomerImport(state, parseCustomerCsv(carichiCsv([';;forse;;'])).rows).rows[0].errors.join(' '), /GDO «forse»: scrivi sì o no\./);
  assert.match(planCustomerImport(state, parseCustomerCsv(carichiCsv(['12;;;;'])).rows).rows[0].errors.join(' '), /Telefono: scrivi solo cifre/);
  assert.match(planCustomerImport(state, parseCustomerCsv(carichiCsv([';nome-senza-chiocciola;;;'])).rows).rows[0].errors.join(' '), /Email: scrivi un indirizzo come nome@dominio\.it\./);
});
test('carichi: un file senza le colonne nuove conserva telefono, email, GDO, vita residua e orario', () => {
  const extra = { phone: '+39 000 1111111', email: 'a@prova.invalid', gdo: true, minResidualPercent: 70, deliveryWindow: '06:00-08:00' };
  let state = act(initialState(), { type: 'customer.add', customer: customer(extra) });
  const file = parseCustomerCsv(`codice;ragione_sociale;note\r\n7001;;nota nuova PROVA\r\n`);
  state = act(state, importAction(file.rows));
  const c = state.customers![0];
  assert.equal(c.note, 'nota nuova PROVA');
  assert.deepEqual([c.phone, c.email, c.gdo, c.minResidualPercent, c.deliveryWindow], [extra.phone, extra.email, true, 70, extra.deliveryWindow]);
});
test('carichi: la modifica del solo telefono si salva (e il resto resta)', () => {
  let state = act(initialState(), { type: 'customer.add', customer: customer({ gdo: true, minResidualPercent: 70 }) });
  const saved = state.customers![0];
  state = act(state, { type: 'customer.update', customerId: saved.id, customer: { ...customer({ gdo: true, minResidualPercent: 70 }), addresses: saved.addresses, phone: '0000 123456' } });
  const c = state.customers![0];
  assert.equal(c.phone, '0000 123456'); assert.equal(c.gdo, true); assert.equal(c.minResidualPercent, 70);
  assert.match(state.audit.at(-1)!.detail, /Telefono/);
  // Lo stesso salvataggio una seconda volta: niente da salvare.
  assert.throws(() => act(state, { type: 'customer.update', customerId: saved.id, customer: { ...customer({ gdo: true, minResidualPercent: 70 }), addresses: saved.addresses, phone: '0000 123456' } }), /Nessuna modifica/);
});
test('carichi: modello Excel con le 5 colonne in fondo e le istruzioni', async () => {
  const workbook = new Excel.Workbook(); await workbook.xlsx.load(await customerWorkbook() as unknown as ArrayBuffer);
  const head = (workbook.getWorksheet('Clienti')!.getRow(1).values as unknown[]).slice(1);
  // Listino (PR G, pezzo G2): la colonna «listino» si aggiunge dopo le 5 dei carichi, che restano al loro posto.
  assert.deepEqual(head.slice(-6), ['telefono', 'email', 'gdo', 'vita_residua_min', 'orario_consegna', 'listino']);
  assert.deepEqual(head.slice(0, 12), ['codice', 'cod_secondario', 'ragione_sociale', 'partita_iva', 'codice_fiscale', 'sede_legale_indirizzo', 'sede_legale_cap', 'sede_legale_comune', 'sede_legale_prov', 'consegna', 'indirizzo_consegna', 'note']);
  const guide: string[] = []; workbook.getWorksheet('Istruzioni')!.eachRow(r => guide.push(String(r.getCell(1).value)));
  for (const name of ['telefono', 'email', 'gdo', 'vita_residua_min', 'orario_consegna', 'listino']) assert.ok(guide.includes(name), name);
  // Intestazioni alternative.
  const alt = parseCustomerCsv('codice;ragione_sociale;cellulare;mail;cliente gdo;vita residua minima;fascia oraria\r\n7001;Cliente A PROVA;333 1234567;c@prova.invalid;sì;80;07:00\r\n').rows[0];
  assert.deepEqual([alt.phone, alt.email, alt.gdo, alt.minResidualPercent, alt.deliveryWindow], ['333 1234567', 'c@prova.invalid', 'sì', '80', '07:00']);
});

test('file Excel: un telefono letto come numero ha perso lo 0 iniziale (045 → 45): avviso nella lettura (revisore anagrafiche, 11/12/2026)', () => {
  const file = parseCustomerRows([['codice', 'ragione_sociale', 'telefono'], ['7001', 'Bar PROVA Uno', 451234567], ['7002', 'Bar PROVA Due', '045 1234567']]);
  assert.equal(file.rows[0].phone, '451234567', 'il valore resta quello letto: lo zero non si può indovinare');
  assert.equal(file.rows[1].phone, '045 1234567');
  assert.match(file.warnings.join(' '), /1 telefono scritto come numero: Excel toglie lo 0 iniziale \(045 diventa 45\)/);
  const text = parseCustomerRows([['codice', 'ragione_sociale', 'telefono'], ['7001', 'Bar PROVA Uno', '0451234567']]);
  assert.doesNotMatch(text.warnings.join(' '), /telefon/, 'scritto come testo: nessun avviso');
});

test('giro 1, punto 14: «Recapito da completare» se mancano telefono ed email, solo per i clienti attivi', () => {
  assert.equal(customerNoContact({ delivery: 'noi', active: true }), true);
  assert.equal(customerNoContact({ delivery: 'noi', active: true, phone: '045 0000000' }), false);
  assert.equal(customerNoContact({ delivery: 'noi', active: true, email: 'ordini@prova.invalid' }), false);
  assert.equal(customerNoContact({ delivery: 'noi', active: false }), false, 'disattivato: niente avviso');
  assert.equal(customerNoContact({ delivery: 'ritira', active: true }), true, 'anche chi ritira va richiamato in caso di richiamo');
});
