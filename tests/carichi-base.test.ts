/**
 * Carichi 1/9, base dei dati (decisioni di Teo del 10/12/2026: D1 pedane per articolo, D9 EPAL, D10 mezzi propri,
 * D11 GDO): pedana dell'articolo, contatti e GDO dei clienti, mezzi, impostazioni dei carichi, rif. ordine del cliente,
 * permessi, controlli di forma dello stato e funzioni pure. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, atpExpiryDay, atpStatus, auditGroupOf, docPendingReference, docReference, docSeriesKey, hotOrderDaysOf, initialState, normalizeDocNumber, normalizePlate, planCustomerImport, tempText, tenths, validateState, type Action, type CustomerInput, type CustomerRowInput, type State, type VehicleInput } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import { trialVat } from '../lib/trial.ts';

let seq = 0;
const NOW = '2026-12-10T09:00:00.000Z'; // 10:00 a Roma
const act = (s: State, a: Action) => applyAction(s, a, { now: NOW, id: () => `id-${++seq}`, legacyDispatch: true });
const VAT = trialVat('9000000077');

const productInput = (extra: Record<string, unknown> = {}) => ({ code: 'PROVA-21', name: 'Cornetto PROVA', kind: 'finished' as const, unit: 'CRT', unitsPerBox: 1, minStock: 0, ...extra });
const withProduct = (extra: Record<string, unknown> = {}) => act(initialState(), { type: 'product.add', product: productInput(extra) });
const customerInput = (extra: Partial<CustomerInput> = {}): CustomerInput => ({ code: '8101', name: 'Market PROVA Bianchi', vatNumber: VAT, delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }], ...extra });
const withCustomer = (extra: Partial<CustomerInput> = {}) => act(initialState(), { type: 'customer.add', customer: customerInput(extra) });
const vehicle = (extra: Partial<VehicleInput> = {}): VehicleInput => ({ name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03', ...extra });

test('pedana dell’articolo: null e vuoto tornano alla base, assente conserva, valori fuori misura rifiutati (D1)', () => {
  let s = withProduct({ cartonsPerLayer: 8, layersPerPallet: 5 });
  const p = () => s.products[0];
  assert.equal(p().cartonsPerLayer, 8); assert.equal(p().layersPerPallet, 5);
  s = act(s, { type: 'product.update', productId: p().id, product: productInput({ name: 'Cornetto PROVA nuovo' }) });
  assert.equal(p().cartonsPerLayer, 8, 'chiave assente: resta il salvato'); assert.equal(p().layersPerPallet, 5);
  s = act(s, { type: 'product.update', productId: p().id, product: productInput({ cartonsPerLayer: null, layersPerPallet: '' }) });
  assert.equal(p().cartonsPerLayer, undefined, 'null: torna alla base'); assert.equal(p().layersPerPallet, undefined, '«» torna alla base');
  assert.equal('cartonsPerLayer' in JSON.parse(JSON.stringify(s)).products[0], false, 'mai null salvato');
  const cartons = /Cartoni per strato: un numero intero da 1 a 99, oppure vuoto per la regola di base 9 × 6\./;
  const layers = /Strati per pedana: un numero intero da 1 a 30, oppure vuoto per la regola di base \(6 strati\)\./;
  for (const bad of [0, 100, 9.5]) assert.throws(() => act(s, { type: 'product.update', productId: p().id, product: productInput({ cartonsPerLayer: bad }) }), cartons);
  for (const bad of [0, 31, 2.5]) assert.throws(() => act(s, { type: 'product.update', productId: p().id, product: productInput({ layersPerPallet: bad }) }), layers);
  validateState(s);
});

test('pedana: si cambia anche per un articolo già usato; l’import senza colonne la conserva', () => {
  let s = withProduct({ cartonsPerLayer: 8, layersPerPallet: 5 });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 40 } });
  s = act(s, { type: 'product.update', productId: s.products[0].id, product: productInput({ cartonsPerLayer: 10, layersPerPallet: 4 }) });
  assert.equal(s.products[0].cartonsPerLayer, 10, 'articolo usato: pedana modificabile');
  assert.throws(() => act(s, { type: 'product.update', productId: s.products[0].id, product: productInput({ unit: 'pezzi' }) }), /categoria, scorta minima e pedana\./);
  s = act(s, { type: 'product.import', mode: 'update', products: [productInput({ name: 'Cornetto PROVA da file' })] });
  assert.equal(s.products[0].name, 'Cornetto PROVA da file');
  assert.equal(s.products[0].cartonsPerLayer, 10, 'import senza colonne: pedana conservata'); assert.equal(s.products[0].layersPerPallet, 4);
  validateState(s);
});

test('cliente: telefono, email, GDO, vita residua e orario validi e non validi, con i messaggi esatti (D11)', () => {
  const s = withCustomer({ phone: '+39 (000) 000.0001', email: 'ordini@prova.invalid', gdo: true, minResidualPercent: 70, deliveryWindow: '06:00-08:00' });
  const c = s.customers![0];
  assert.deepEqual([c.phone, c.email, c.gdo, c.minResidualPercent, c.deliveryWindow], ['+39 (000) 000.0001', 'ordini@prova.invalid', true, 70, '06:00-08:00']);
  const plain = withCustomer({ gdo: false, minResidualPercent: null, phone: '', email: '' }).customers![0];
  for (const key of ['phone', 'email', 'gdo', 'minResidualPercent', 'deliveryWindow']) assert.equal(key in plain, false, `${key} assente se vuoto`);
  const cases: [Partial<CustomerInput>, string][] = [
    [{ phone: '12345' }, 'Telefono: scrivi solo cifre, spazi e + ( ) . / -, almeno 6 cifre.'],
    [{ phone: '06 1234 abc' }, 'Telefono: scrivi solo cifre, spazi e + ( ) . / -, almeno 6 cifre.'],
    [{ email: 'ordini.prova.invalid' }, 'Email: scrivi un indirizzo come nome@dominio.it.'],
    [{ email: 'ordini@prova' }, 'Email: scrivi un indirizzo come nome@dominio.it.'],
    [{ minResidualPercent: 0 }, 'Vita residua minima: un numero intero da 1 a 100 (per cento), per esempio 70. Vuoto = nessun limite.'],
    [{ minResidualPercent: 0.7 }, 'Vita residua minima: un numero intero da 1 a 100 (per cento), per esempio 70. Vuoto = nessun limite.'],
    [{ minResidualPercent: 101 }, 'Vita residua minima: un numero intero da 1 a 100 (per cento), per esempio 70. Vuoto = nessun limite.'],
    [{ deliveryWindow: 'x'.repeat(61) }, 'Orario di consegna: massimo 60 caratteri, per esempio 06:00-08:00.'],
  ];
  for (const [extra, message] of cases) assert.throws(() => withCustomer(extra), (e: Error) => e.message === message, JSON.stringify(extra));
  validateState(s);
});

test('cliente: la modifica del solo telefono è una modifica; i campi entrano nello storico', () => {
  let s = withCustomer();
  s = act(s, { type: 'customer.update', customerId: s.customers![0].id, customer: customerInput({ phone: '06 000 0001' }) });
  assert.equal(s.customers![0].phone, '06 000 0001');
  assert.match(s.audit.at(-1)!.detail, /aggiornato: Telefono\./);
  s = act(s, { type: 'customer.update', customerId: s.customers![0].id, customer: customerInput({ phone: '06 000 0001', gdo: true }) });
  assert.match(s.audit.at(-1)!.detail, /Cliente GDO/);
  assert.throws(() => act(s, { type: 'customer.update', customerId: s.customers![0].id, customer: customerInput({ phone: '06 000 0001', gdo: true }) }), /Nessuna modifica/);
});

test('import clienti: senza colonne nuove conserva telefono ed email; GDO sì/no/vuoto/altro; 70% e 0,7', () => {
  const s = withCustomer({ phone: '06 000 0001', email: 'ordini@prova.invalid', gdo: true, minResidualPercent: 60, deliveryWindow: '06:00-08:00' });
  const row = (extra: Partial<CustomerRowInput> = {}): CustomerRowInput => ({ row: 2, code: '8101', name: 'Market PROVA Bianchi', vatNumber: VAT, ...extra });
  const plan = (extra: Partial<CustomerRowInput>) => planCustomerImport(s, [row(extra)]).rows[0];
  const kept = plan({ note: 'Nota PROVA' });
  assert.equal(kept.status, 'aggiornato');
  assert.deepEqual([kept.next!.phone, kept.next!.email, kept.next!.gdo, kept.next!.minResidualPercent, kept.next!.deliveryWindow], ['06 000 0001', 'ordini@prova.invalid', true, 60, '06:00-08:00'], 'celle vuote: restano i valori salvati');
  const done = act(s, { type: 'customer.import', file: 'clienti-prova.csv', rows: [row({ note: 'Nota PROVA' })] });
  assert.equal(done.customers![0].phone, '06 000 0001'); assert.equal(done.customers![0].email, 'ordini@prova.invalid');
  for (const yes of ['sì', 'si', 'X', 'GDO']) assert.equal(plan({ gdo: yes }).next!.gdo, true, yes);
  assert.equal(plan({ gdo: 'no' }).next!.gdo ?? false, false, '«no» toglie GDO');
  assert.equal(plan({ gdo: 'no' }).changes.includes('Cliente GDO'), true);
  assert.deepEqual(plan({ gdo: 'forse' }).errors, ['GDO «forse»: scrivi sì o no.']);
  for (const value of ['70', '70%', '70 %']) assert.equal(plan({ minResidualPercent: value }).next!.minResidualPercent, 70, value);
  assert.deepEqual(plan({ minResidualPercent: '0,7' }).errors, ['Vita residua «0,7»: scrivi 70 per il 70 per cento.']);
  assert.deepEqual(plan({ minResidualPercent: '0.7' }).errors, ['Vita residua «0.7»: scrivi 70 per il 70 per cento.']);
  assert.match(plan({ phone: 'n/a' }).errors.join(' '), /Telefono «n\/a»: non è un valore/);
  const fresh = planCustomerImport(initialState(), [{ row: 2, code: '8102', name: 'Bar PROVA Due', phone: '06 000 0002', gdo: 'sì', minResidualPercent: '75%', deliveryWindow: '07:00-09:00' }]).rows[0];
  assert.equal(fresh.status, 'nuovo'); assert.equal(fresh.next!.phone, '06 000 0002'); assert.equal(fresh.next!.gdo, true); assert.equal(fresh.next!.minResidualPercent, 75);
});

test('mezzi: targa normalizzata, doppioni anche disattivati, 21° rifiutato, ATP AAAA-MM (D10)', () => {
  let s = act(initialState(), { type: 'vehicle.add', vehicle: vehicle({ plate: 'ab 123.cd' }) });
  const v = () => s.vehicles![0];
  assert.equal(v().plate, 'AB123CD'); assert.equal(v().active, true);
  assert.equal(s.audit.at(-1)!.detail, 'Mezzo Furgone PROVA 1 · AB123CD aggiunto: 8 posti pedana, ATP FRC fino a 03/2027.');
  assert.deepEqual(s.audit.at(-1)!.moves ?? [], [], 'nessun movimento');
  s = act(s, { type: 'vehicle.active', vehicleId: v().id, active: false });
  assert.equal(s.audit.at(-1)!.detail, 'Mezzo Furgone PROVA 1 · AB123CD disattivato: non compare più nei carichi, i dati restano.');
  assert.throws(() => act(s, { type: 'vehicle.active', vehicleId: v().id, active: false }), /^DomainError: Il mezzo è già disattivato\.$|Il mezzo è già disattivato\./);
  assert.throws(() => act(s, { type: 'vehicle.add', vehicle: vehicle({ name: 'Furgone PROVA 9', plate: 'AB-123-CD' }) }), (e: Error) => e.message === 'La targa AB123CD è già del mezzo «Furgone PROVA 1».');
  s = act(s, { type: 'vehicle.active', vehicleId: v().id, active: true });
  assert.throws(() => act(s, { type: 'vehicle.active', vehicleId: v().id, active: true }), /Il mezzo è già attivo\./);
  const messages: [Partial<VehicleInput>, string][] = [
    [{ plate: 'A1' }, 'Targa: scrivi lettere e cifre senza spazi, per esempio AB123CD.'],
    [{ plate: 'AB*123' }, 'Targa: scrivi lettere e cifre senza spazi, per esempio AB123CD.'],
    [{ slots: 0 }, 'Posti pedana: un numero intero da 1 a 40.'],
    [{ slots: 41 }, 'Posti pedana: un numero intero da 1 a 40.'],
    [{ atpClass: 'F' }, 'Classe ATP: scrivi la sigla dell’attestato, per esempio FRC.'],
    [{ atpExpiry: '2027-13' }, 'Scadenza ATP: scegli mese e anno, come sulla targhetta del mezzo.'],
    [{ atpExpiry: '2027-03-31' }, 'Scadenza ATP: scegli mese e anno, come sulla targhetta del mezzo.'],
  ];
  for (const [extra, message] of messages) assert.throws(() => act(s, { type: 'vehicle.add', vehicle: vehicle({ plate: 'ZZ999ZZ', ...extra }) }), (e: Error) => e.message === message, JSON.stringify(extra));
  for (let k = 2; k <= 20; k++) s = act(s, { type: 'vehicle.add', vehicle: vehicle({ name: `Furgone PROVA ${k}`, plate: `PRV${String(k).padStart(3, '0')}` }) });
  assert.equal(s.vehicles!.length, 20);
  assert.throws(() => act(s, { type: 'vehicle.add', vehicle: vehicle({ plate: 'PRV999' }) }), (e: Error) => e.message === 'Al massimo 20 mezzi: disattiva quelli che non usi più.');
  validateState(s);
});

test('mezzi: modifica con i campi cambiati; uguale rifiutata; mezzo inesistente', () => {
  let s = act(initialState(), { type: 'vehicle.add', vehicle: vehicle() });
  const id = s.vehicles![0].id;
  assert.throws(() => act(s, { type: 'vehicle.update', vehicleId: id, vehicle: vehicle({ plate: 'ab123cd' }) }), (e: Error) => e.message === 'Nessuna modifica da salvare: il mezzo è uguale a quello salvato.');
  assert.throws(() => act(s, { type: 'vehicle.update', vehicleId: 'nessuno', vehicle: vehicle() }), /Mezzo non trovato\./);
  s = act(s, { type: 'vehicle.update', vehicleId: id, vehicle: vehicle({ slots: 6, atpExpiry: '2028-01' }) });
  assert.equal(s.vehicles![0].slots, 6);
  assert.equal(s.audit.at(-1)!.detail, 'Mezzo Furgone PROVA 1 · AB123CD aggiornato: posti pedana 8 → 6; scadenza ATP 03/2027 → 01/2028.');
  s = act(s, { type: 'vehicle.update', vehicleId: id, vehicle: vehicle({ slots: 6, atpExpiry: null, atpClass: '' }) });
  assert.equal(s.vehicles![0].atpExpiry, undefined); assert.equal(s.vehicles![0].atpClass, undefined);
  assert.equal(auditGroupOf('vehicle.update'), 'catalog');
  validateState(s);
});

test('impostazioni dei carichi: ogni chiave, null toglie, false spegne, messaggi', () => {
  let s = act(initialState(), { type: 'carichi.update', settings: { hotOrderDays: 14, requireColdChecks: true, requireDocNumber: true, epalValueCents: 850, fullTraceSince: '2026-12-01', bolseqEnabled: true, tsCustomerCode: true, transportReason: 'Vendita PROVA', footNotes: 'Nota PROVA', pickupKind: 'DDT' } });
  assert.deepEqual(s.carichi, { hotOrderDays: 14, requireColdChecks: true, requireDocNumber: true, epalValueCents: 850, fullTraceSince: '2026-12-01', bolseqEnabled: true, tsCustomerCode: true, transportReason: 'Vendita PROVA', footNotes: 'Nota PROVA', pickupKind: 'DDT' });
  assert.match(s.audit.at(-1)!.detail, /^Impostazioni dei carichi aggiornate: ordini chiusi a portata di mano 14 giorni; controlli del freddo obbligatori sì;/);
  assert.match(s.audit.at(-1)!.detail, /valore di un’EPAL 8,50 €/);
  assert.equal(hotOrderDaysOf(s), 14);
  s = act(s, { type: 'carichi.update', settings: { requireColdChecks: false, hotOrderDays: null, transportReason: '' } });
  assert.equal(s.carichi!.requireColdChecks, undefined, 'false spegne'); assert.equal(s.carichi!.hotOrderDays, undefined); assert.equal(s.carichi!.transportReason, undefined);
  assert.equal(s.carichi!.requireDocNumber, true, 'le chiavi assenti restano');
  assert.equal(hotOrderDaysOf(s), 14, 'di base 14 giorni (collaudo giro 1, punto 5)');
  assert.match(s.audit.at(-1)!.detail, /ordini chiusi a portata di mano 14 giorni/);
  const messages: [Record<string, unknown>, string][] = [
    [{ hotOrderDays: 6 }, 'Ordini chiusi a portata di mano: da 7 a 30 giorni.'],
    [{ hotOrderDays: 31 }, 'Ordini chiusi a portata di mano: da 7 a 30 giorni.'],
    [{ requireDocNumber: 'sì' }, 'Impostazione non valida.'],
    [{ epalValueCents: 100_001 }, 'Valore di un’EPAL: da 0 a 1.000 euro.'],
    [{ fullTraceSince: '2026-12-11' }, 'La data non può essere dopo oggi.'],
    [{ pickupKind: 'Bolla' }, 'Documento per chi ritira: DDT oppure fattura accompagnatoria.'],
    [{ nonEsiste: 1 }, 'Impostazione non valida.'],
    [{}, 'Nessuna impostazione da salvare.'],
  ];
  for (const [settings, message] of messages) assert.throws(() => act(s, { type: 'carichi.update', settings } as Action), (e: Error) => e.message === message, JSON.stringify(settings));
  assert.throws(() => act(s, { type: 'carichi.update', settings: { fullTraceSince: '2026-02-30' } }), /data non valida/);
  s = act(s, { type: 'carichi.update', settings: { requireDocNumber: false, epalValueCents: null, fullTraceSince: null, bolseqEnabled: false, tsCustomerCode: false, footNotes: null, pickupKind: '' } });
  assert.equal(s.carichi, undefined, 'tutto tolto: niente impostazioni');
  assert.equal(auditGroupOf('carichi.update'), 'catalog');
  validateState(s);
});

test('rif. ordine del cliente (OdA): nel nuovo ordine e con order.customerRef', () => {
  let s = act(initialState(), { type: 'product.add', product: productInput() });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 40 } });
  const line = [{ productId: s.products[0].id, quantity: 10 }];
  s = act(s, { type: 'order.create', order: { customer: 'Market PROVA Bianchi', delivery: 'ritira', customerRef: { number: '4500012345', date: '2026-12-05' }, lines: line } });
  assert.deepEqual(s.orders[0].customerRef, { number: '4500012345', date: '2026-12-05' });
  assert.match(s.audit.at(-1)!.detail, /Rif\. ordine del cliente 4500012345 del 05\/12\/2026\./);
  assert.throws(() => act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', customerRef: { number: '1', date: '2026-12-11' }, lines: line } }), /dopo oggi/);
  assert.throws(() => act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', customerRef: { number: 'x'.repeat(41) }, lines: line } }), /Riferimento dell’ordine del cliente: inserisci un valore valido \(massimo 40 caratteri\)/);
  const empty = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', customerRef: { number: '' }, lines: line } });
  assert.equal('customerRef' in empty.orders[1], false, 'numero vuoto: nessun riferimento');
  const id = s.orders[0].id;
  s = act(s, { type: 'order.customerRef', orderId: id, number: '4500099999' });
  assert.deepEqual(s.orders[0].customerRef, { number: '4500099999' });
  assert.equal(s.audit.at(-1)!.detail, 'Ordine Market PROVA Bianchi: rif. ordine del cliente 4500099999.');
  assert.throws(() => act(s, { type: 'order.customerRef', orderId: id, number: '4500099999' }), /niente da cambiare/);
  s = act(s, { type: 'order.customerRef', orderId: id, number: '' });
  assert.equal(s.orders[0].customerRef, undefined);
  assert.throws(() => act(s, { type: 'order.customerRef', orderId: id, number: '' }), /da togliere/);
  s = act(s, { type: 'order.cancel', orderId: id, reason: 'Prova' });
  assert.throws(() => act(s, { type: 'order.customerRef', orderId: id, number: '1' }), (e: Error) => e.message === 'L’ordine è annullato: il riferimento non serve.');
  validateState(s);
});

// Flusso completo (14/12/2026, A2): il lotto preso diverso passa all'amministrazione (conferma del carico).
test('permessi: il laboratorio fa piano ed EPAL rese; lotto preso diverso e il resto solo l’amministrazione', () => {
  for (const type of ['load.plan', 'epal.return']) assert.equal(canRecord('laboratorio', type), true, type);
  for (const type of ['order.swapLot', 'vehicle.add', 'vehicle.update', 'vehicle.active', 'carichi.update', 'order.customerRef', 'order.docFix', 'order.fixShippedLot', 'epal.adjust']) {
    assert.equal(canRecord('laboratorio', type), false, type); assert.equal(canRecord('amministrazione', type), true, type);
  }
  assert.equal(auditGroupOf('epal.adjust'), 'corrections'); assert.equal(auditGroupOf('epal.return'), 'orders'); assert.equal(auditGroupOf('load.plan'), 'orders');
  assert.equal(auditGroupOf('order.docFix'), 'corrections');
  assert.throws(() => act(initialState(), { type: 'load.plan', day: '2026-12-10', entries: [] }), /Piano di carico non valido\./, 'regole del pezzo 2 attive (11/12/2026): un piano vuoto è rifiutato');
});

test('validateState: lo stato di prima va bene; forme sbagliate dei campi nuovi rifiutate', () => {
  const before = withCustomer();
  validateState(before);
  const broken = (mutate: (s: State & Record<string, unknown>) => void) => { const s = structuredClone(before) as State & Record<string, unknown>; mutate(s); return () => validateState(s); };
  assert.throws(broken(s => { s.vehicles = {} as never; }), /Archivio non valido: mezzi\./);
  assert.throws(broken(s => { s.epal = { [s.customers![0].id]: { balance: 1.5, firstAt: '2026-12-01', lastAt: '2026-12-01' } }; }), /Archivio non valido: saldi EPAL\./);
  assert.throws(broken(s => { s.docIndex = [] as never; }), /Archivio non valido: numeri dei documenti\./);
  assert.throws(broken(s => { s.docsPending = [{ orderId: 'o', n: 0, at: NOW, customer: 'Bar', kind: 'DDT' }]; }), /Archivio non valido: documenti da numerare\./);
  assert.throws(broken(s => { s.carichi = { hotOrderDays: 'trenta' } as never; }), /Archivio non valido: impostazioni dei carichi\./);
  const fine = structuredClone(before);
  fine.vehicles = [{ id: 'v1', name: 'Furgone PROVA', plate: 'PROVA01', slots: 8, active: false }];
  fine.epal = { [before.customers![0].id]: { balance: -3, firstAt: '2026-12-01', lastAt: '2026-12-09' } };
  fine.docIndex = { 'D|2026': ['128', '128/A'], 'F|2025': ['45'] };
  fine.docsPending = [{ orderId: 'o1', n: 2, at: NOW, customer: 'Bar PROVA', kind: 'FA' }];
  fine.carichi = { hotOrderDays: 21, requireColdChecks: true };
  validateState(fine);
});

test('validateState: pedana, piano, pronto e dati della partenza di un ordine', () => {
  let s = act(initialState(), { type: 'product.add', product: productInput() });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 40 } });
  s = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', lines: [{ productId: s.products[0].id, quantity: 10 }] } });
  s = act(s, { type: 'order.prepare', orderId: s.orders[0].id });
  s = act(s, { type: 'order.dispatch', orderId: s.orders[0].id, documentRef: 'DDT 128 del 10/12/2026' });
  const good = structuredClone(s);
  good.orders[0].plan = { day: '2026-12-11', vehicleId: 'v1', stop: 2, doc: { kind: 'DDT', number: '129', date: '2026-12-10' }, at: NOW };
  good.orders[0].documents[0].doc = { kind: 'DDT', number: '128', date: '2026-12-10' };
  good.orders[0].documents[0].load = { pallets: 1, epalOut: 1, epalIn: 0, vehicleId: 'v1', vehicleName: 'Furgone PROVA', plate: 'PROVA01', tempC: -21.5, clean: true, stop: 2 };
  good.orders[0].documents[0].prepared!.pallets = 1;
  good.orders[0].documents[0].swaps = [{ at: NOW, fromLotId: 'a', toLotId: 'b', quantity: 2, reason: 'Prova', responsible: 'Ufficio PROVA' }];
  validateState(good);
  const broken = (mutate: (s: State) => void) => { const x = structuredClone(good); mutate(x); return () => validateState(x); };
  assert.throws(broken(x => { x.products[0].cartonsPerLayer = 0; }), /Archivio non valido: pedana di un articolo\./);
  assert.throws(broken(x => { x.orders[0].plan!.stop = 0; }), /Archivio non valido: piano di carico di un ordine\./);
  // Rifinitura 2 (11/12/2026): −80 °C non è più un errore (nessun massimo); un testo al posto del numero sì.
  assert.doesNotThrow(broken(x => { x.orders[0].documents[0].load!.tempC = -80; }));
  assert.throws(broken(x => { x.orders[0].documents[0].load!.tempC = '−80' as never; }), /Archivio non valido: dati della partenza\./);
  assert.throws(broken(x => { x.orders[0].documents[0].doc = { kind: 'XX' as never, date: '2026-12-10' }; }), /Archivio non valido: dati della partenza\./);
  assert.throws(broken(x => { x.orders[0].documents[0].prepared!.pallets = 1.5; }), /Archivio non valido: dati della partenza\./);
  assert.throws(broken(x => { x.orders[0].customerRef = { number: 5 } as never; }), /Archivio non valido: riferimento del cliente di un ordine\./);
});

test('validateState: solo la forma, nessun limite di quantità', () => {
  let s = act(initialState(), { type: 'product.add', product: productInput() });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 40 } });
  s = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', lines: [{ productId: s.products[0].id, quantity: 10 }] } });
  s = act(s, { type: 'order.prepare', orderId: s.orders[0].id });
  s = act(s, { type: 'order.dispatch', orderId: s.orders[0].id, documentRef: 'DDT 128 del 10/12/2026' });
  const big = structuredClone(s);
  // 11 serie (D|2016 … D|2026), una con 50.001 numeri.
  big.docIndex = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`D|${2016 + i}`, i === 10 ? Array.from({ length: 50_001 }, (_, n) => String(n + 1)) : ['1']]));
  big.epal = Object.fromEntries(Array.from({ length: 401 }, (_, i) => [`cliente-prova-${i}`, { balance: i % 2 ? -i : i, firstAt: '2026-12-01', lastAt: '2026-12-10' }]));
  big.vehicles = Array.from({ length: 21 }, (_, i) => ({ id: `mezzo-prova-${i}`, name: `Furgone PROVA ${i + 1}`, plate: `PROVA${String(i).padStart(2, '0')}`, slots: i === 0 ? 150 : 8, active: true, note: i === 0 ? 'x'.repeat(500) : undefined }));
  big.docsPending = Array.from({ length: 201 }, (_, i) => ({ orderId: `ordine-prova-${i}`, n: 1, at: NOW, customer: 'Bar PROVA', kind: 'DDT' as const }));
  big.orders[0].documents[0].swaps = Array.from({ length: 21 }, (_, i) => ({ at: NOW, fromLotId: 'a', toLotId: 'b', quantity: i + 1, reason: 'Prova', responsible: 'Ufficio PROVA' }));
  big.orders[0].documents[0].load = { pallets: 1, epalOut: 1, epalIn: 0, stop: 150 };
  big.orders[0].plan = { day: '2026-12-11', stop: 150, at: NOW };
  assert.equal(Object.keys(big.docIndex).length, 11); assert.equal(big.docIndex['D|2026'].length, 50_001);
  assert.equal(big.vehicles[0].note!.length, 500);
  assert.doesNotThrow(() => validateState(big));
  // I minimi e i tipi restano.
  const broken = (mutate: (x: State) => void) => { const x = structuredClone(big); mutate(x); return () => validateState(x); };
  assert.throws(broken(x => { x.vehicles![3].slots = 0; }), /Archivio non valido: mezzi\./);
  assert.throws(broken(x => { x.epal!['cliente-prova-7'].balance = 2.5; }), /Archivio non valido: saldi EPAL\./);
  assert.throws(broken(x => { x.docIndex!['D|2020'] = [12 as never]; }), /Archivio non valido: numeri dei documenti\./);
  assert.throws(broken(x => { x.orders[0].documents[0].swaps![0].quantity = 0; }), /Archivio non valido: dati della partenza\./);
  assert.throws(broken(x => { x.orders[0].documents[0].load!.epalOut = -1; }), /Archivio non valido: dati della partenza\./);
});

test('numeri dei documenti: normalizzazione, serie, riferimenti', () => {
  assert.equal(normalizeDocNumber('0123'), '123');
  assert.equal(normalizeDocNumber('123'), normalizeDocNumber('0123'), '«0123» = «123»');
  assert.equal(normalizeDocNumber('128/2026'), '128');
  assert.equal(normalizeDocNumber('128/a'), '128/A');
  assert.equal(normalizeDocNumber('n. 128'), '128');
  assert.equal(normalizeDocNumber('N° 0128'), '128');
  assert.equal(normalizeDocNumber(' 12 8 '), '128');
  for (const bad of ['0', '000', '12a', '', 'DDT', '1234567890', '128/ABCDEFG']) assert.equal(normalizeDocNumber(bad), null, bad);
  assert.equal(docSeriesKey('DDT', '2026-12-11'), 'D|2026'); assert.equal(docSeriesKey('FA', '2025-01-02'), 'F|2025');
  assert.equal(docReference({ kind: 'DDT', number: '128', date: '2026-12-11' }), 'DDT 128 del 11/12/2026');
  assert.equal(docReference({ kind: 'FA', number: '45', date: '2026-12-11' }), 'Fattura accompagnatoria 45 del 11/12/2026');
  assert.equal(docPendingReference('DDT', '90b910be-0000-4000-8000-000000000000', 2), 'DDT da numerare · ordine 90B910BE · uscita 2');
});

test('ATP ai bordi (61, 60, 31, 30, 0, −1 giorni) e targa', () => {
  assert.equal(atpExpiryDay('2027-03'), '2027-03-31'); assert.equal(atpExpiryDay('2028-02'), '2028-02-29');
  const v = { atpExpiry: '2027-03' }; // fine mese: 31/03/2027
  const daysBefore = (n: number) => new Date(Date.parse('2027-03-31T00:00:00Z') - n * 86_400_000).toISOString().slice(0, 10);
  assert.equal(atpStatus(v, daysBefore(61)), 'ok');
  assert.equal(atpStatus(v, daysBefore(60)), 'soon60');
  assert.equal(atpStatus(v, daysBefore(31)), 'soon60');
  assert.equal(atpStatus(v, daysBefore(30)), 'soon30');
  assert.equal(atpStatus(v, daysBefore(0)), 'soon30');
  assert.equal(atpStatus(v, daysBefore(-1)), 'expired');
  assert.equal(atpStatus({}, '2027-01-01'), 'missing');
  assert.equal(normalizePlate(' ab-123.cd '), 'AB123CD'); assert.equal(normalizePlate('AB1'), null); assert.equal(normalizePlate(12345), null);
});

test('temperature: decimi e testo', () => {
  assert.equal(tenths(-18.3), -18.3); assert.equal(tenths(-21), -21); assert.equal(tenths(0), 0);
  assert.equal(tenths(-18.35), undefined, 'due decimali'); assert.equal(tenths(-61), undefined); assert.equal(tenths(Number.NaN), undefined); assert.equal(tenths('-18'), undefined);
  assert.equal(tempText(-18.3), '−18,3 °C');
  assert.equal(tempText(-21.5), '−21,5 °C');
  assert.equal(tempText(3), '+3,0 °C');
});
