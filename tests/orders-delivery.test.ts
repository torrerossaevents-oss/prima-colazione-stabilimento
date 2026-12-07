/** Ordini: consegna o ritiro, cliente dall'anagrafica, nuovo o scritto a mano (02/12/2026). Solo dati inventati, con «PROVA». */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderDateText, orderDeliveryText, orderSearchText, validateState, DELIVERY_NAMES, type Action, type State } from '../lib/domain.ts';
import { orderRow } from '../lib/archive.ts';
import { buildTrialState } from '../lib/trial.ts';
import { changeCustomer, compareClosed, compareOrders, customerOptionLabel, customerPickList, emptyOrderHead, newCustomerDraft, orderHeadInput, orderHeadName, orderHeadProblem, MANUAL_ADDRESS } from '../lib/order-head.ts';
import { sqliteDb, setEnv } from './helpers/d1.ts';

let sequence = 0;
const now = '2026-12-02T10:00:00.000Z';
const act = (state: State, action: Action) => applyAction(state, action, { now, id: () => `id-${++sequence}` });

function fixture(): State {
  let s = act(initialState(), { type: 'product.add', product: { code: 'T01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 100 } });
  s = act(s, { type: 'customer.add', customer: { code: '7001', name: 'Bar Consegna PROVA', delivery: 'noi', addresses: [{ label: 'Banco', address: 'Via di Prova 1' }, { address: 'Via di Prova 2' }] } });
  s = act(s, { type: 'customer.add', customer: { code: '7002', name: 'Bar Ritira PROVA', delivery: 'ritira' } });
  return s;
}
const lines = (s: State, quantity = 5) => [{ productId: s.products[0].id, quantity }];
const byCode = (s: State, code: string) => s.customers!.find(c => c.code === code)!;

test('consegna con un indirizzo del cliente: collegamento all’anagrafica, indirizzo e destinazione ripetuta', () => {
  const s = fixture(); const c = byCode(s, '7001');
  const o = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[1].id, date: '2026-12-03', lines: lines(s) } }).orders.at(-1)!;
  assert.deepEqual([o.customer, o.customerId, o.customerCode, o.delivery, o.deliveryAddress, o.deliveryAddressId, o.destination], ['Bar Consegna PROVA', c.id, '7001', 'noi', 'Via di Prova 2', c.addresses[1].id, 'Via di Prova 2']);
  assert.equal(orderDeliveryText(o), `${DELIVERY_NAMES.noi}: Via di Prova 2`);
});

test('ritiro: niente indirizzo; un indirizzo con «ritira» è rifiutato', () => {
  const s = fixture(); const c = byCode(s, '7002');
  const next = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'ritira', date: '2026-12-03', lines: lines(s) } });
  const o = next.orders.at(-1)!;
  assert.equal(o.delivery, 'ritira'); assert.equal(o.deliveryAddress, undefined); assert.equal(o.destination, DELIVERY_NAMES.ritira);
  assert.match(next.audit.at(-1)!.detail, /Ritira il cliente/);
  assert.throws(() => act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'ritira', deliveryAddress: 'Via X', date: '2026-12-03', lines: lines(s) } }), /non ha un indirizzo/);
});

test('consegna o ritiro obbligatorio; con «noi» serve l’indirizzo', () => {
  const s = fixture(); const c = byCode(s, '7001');
  assert.throws(() => act(s, { type: 'order.create', order: { customerId: c.id, date: '2026-12-03', lines: lines(s) } }), /consegniamo noi o la ritira il cliente/);
  assert.throws(() => act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', date: '2026-12-03', lines: lines(s) } }), /Indirizzo di consegna/);
  assert.throws(() => act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddress: '   ', date: '2026-12-03', lines: lines(s) } }), /Indirizzo di consegna/);
  assert.throws(() => act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: 'altro', date: '2026-12-03', lines: lines(s) } }), /non trovato fra quelli del cliente/);
  assert.throws(() => act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddress: 'x'.repeat(301), date: '2026-12-03', lines: lines(s) } }), /Indirizzo di consegna/);
  // Indirizzo scritto a mano per un cliente dell'anagrafica.
  const o = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddress: 'Fiera PROVA, padiglione 2', date: '2026-12-03', lines: lines(s) } }).orders.at(-1)!;
  assert.equal(o.deliveryAddress, 'Fiera PROVA, padiglione 2'); assert.equal(o.deliveryAddressId, undefined);
});

test('cliente sconosciuto o disattivato: ordine rifiutato', () => {
  const s = fixture();
  assert.throws(() => act(s, { type: 'order.create', order: { customerId: 'nessuno', delivery: 'ritira', date: '2026-12-03', lines: lines(s) } }), /non trovato nell’anagrafica/);
  const off = act(s, { type: 'customer.active', customerId: byCode(s, '7002').id, active: false });
  assert.throws(() => act(off, { type: 'order.create', order: { customerId: byCode(off, '7002').id, delivery: 'ritira', date: '2026-12-03', lines: lines(off) } }), /disattivato/);
});

test('cliente aggiunto dalla finestra dell’ordine: customer.add, poi l’ordine con quel cliente; «da completare»', () => {
  const s = fixture();
  const added = act(s, { type: 'customer.add', customer: { code: '7003', name: 'Bar Nuovo PROVA' } });
  const c = byCode(added, '7003');
  assert.deepEqual([c.name, c.active, c.addresses.length], ['Bar Nuovo PROVA', true, 0]);
  const o = act(added, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddress: 'Via Nuova 3', date: '2026-12-03', lines: lines(added) } }).orders.at(-1)!;
  assert.deepEqual([o.customerId, o.customerCode, o.customer], [c.id, '7003', 'Bar Nuovo PROVA']);
  assert.throws(() => act(added, { type: 'customer.add', customer: { code: '7003', name: 'Doppio PROVA' } }), /Il codice cliente 7003 esiste già \(Bar Nuovo PROVA\)/);
  // Codice di un cliente disattivato: il messaggio dice di riattivarlo, non «esiste già».
  const off = act(added, { type: 'customer.active', customerId: c.id, active: false });
  assert.throws(() => act(off, { type: 'customer.add', customer: { code: '7003', name: 'Doppio PROVA' } }), /Il codice 7003 è del cliente disattivato «Bar Nuovo PROVA»: riattivalo nella pagina Clienti, poi sceglilo dall'elenco/);
});

test('«Cambia cliente» toglie cliente, consegna e indirizzo: con l’elenco aperto il modulo non parte', () => {
  const s = fixture(); const c = byCode(s, '7001');
  const chosen = { ...emptyOrderHead(s.customers!), who: 'registry' as const, customerId: c.id, delivery: 'noi' as const, addressId: c.addresses[0].id };
  assert.equal(orderHeadProblem(s.customers!, chosen), '');
  assert.equal(orderHeadName(s.customers!, chosen), '7001 · Bar Consegna PROVA');
  const changed = changeCustomer({ ...chosen, manualAddress: 'Via Vecchia 9' });
  assert.deepEqual([changed.who, changed.customerId, changed.delivery, changed.addressId, changed.manualAddress], ['registry', '', '', '', '']);
  assert.match(orderHeadProblem(s.customers!, changed), /Scegli il cliente/);
  assert.equal(orderHeadInput(changed).customerId, '', 'nessun cliente di prima nell’azione');
  assert.throws(() => act(s, { type: 'order.create', order: { ...orderHeadInput(changed), lines: lines(s) } }), /consegniamo noi o la ritira/);
  assert.equal(orderHeadName(s.customers!, { ...emptyOrderHead([]), who: 'free', freeName: ' Bar a mano PROVA ' }), 'Bar a mano PROVA');
});

test('«aggiungilo»: un codice cercato va nel campo codice, il resto nel nome', () => {
  assert.deepEqual(newCustomerDraft(' 9105 '), { newCode: '9105', newName: '' });
  assert.deepEqual(newCustomerDraft('9105/1'), { newCode: '9105', newName: '' });
  assert.deepEqual(newCustomerDraft('Bar Stazione PROVA'), { newCode: '', newName: 'Bar Stazione PROVA' });
  assert.deepEqual(newCustomerDraft('91 Bar'), { newCode: '', newName: '91 Bar' });
  assert.deepEqual(newCustomerDraft(''), { newCode: '', newName: '' });
});

test('pagina di prima (destinazione senza consegna o ritiro): rifiutata con l’invito a ricaricare', () => {
  const s = fixture();
  assert.throws(() => act(s, { type: 'order.create', order: { customer: 'Bar PROVA', destination: 'Via di Prova 9', date: '2026-12-03', lines: lines(s) } }), /: Pagina non aggiornata: ricarica la pagina \(F5\) e scegli consegna o ritiro\.$/);
  assert.equal(s.orders.length, 0);
});

test('l’ordine tiene codice e nome del cliente com’erano: si legge anche dopo una modifica o la disattivazione', () => {
  const s = fixture(); const c = byCode(s, '7002');
  let next = act(s, { type: 'order.create', order: { customerId: c.id, delivery: 'ritira', date: '2026-12-03', lines: lines(s) } });
  next = act(next, { type: 'customer.update', customerId: c.id, customer: { code: '7002', name: 'Bar Ritira RINOMINATO PROVA', delivery: 'ritira' } });
  next = act(next, { type: 'customer.active', customerId: c.id, active: false });
  const o = next.orders.at(-1)!;
  assert.deepEqual([o.customer, o.customerCode, o.customerId], ['Bar Ritira PROVA', '7002', c.id]);
  validateState(next);
});

test('cliente scritto a mano (non in anagrafica): ordine possibile, senza collegamento', () => {
  const s = fixture();
  const o = act(s, { type: 'order.create', order: { customer: 'Cliente occasionale PROVA', delivery: 'ritira', date: '2026-12-03', lines: lines(s) } }).orders.at(-1)!;
  assert.deepEqual([o.customer, o.customerId, o.customerCode], ['Cliente occasionale PROVA', undefined, undefined]);
  assert.throws(() => act(s, { type: 'order.create', order: { customer: '  ', delivery: 'ritira', date: '2026-12-03', lines: lines(s) } }), /Cliente/);
  // Chiamate di prima: destination vale come indirizzo scritto a mano.
  const legacy = act(s, { type: 'order.create', order: { customer: 'Cliente PROVA', delivery: 'noi', destination: 'Via Vecchia 9', date: '2026-12-03', lines: lines(s) } }).orders.at(-1)!;
  assert.equal(legacy.deliveryAddress, 'Via Vecchia 9');
});

test('ordini di prima (solo destination) restano validi e leggibili; ricerca e archivio trovano consegna e codice', () => {
  const s = fixture();
  const old = { id: 'ord-vecchio', customer: 'Bar di prima PROVA', destination: 'Via del Passato 1', date: '2026-11-20', status: 'dispatched' as const, lines: [], documents: [] };
  const withOld = { ...s, orders: [...s.orders, old] };
  validateState(withOld);
  assert.equal(orderDeliveryText(old), 'Destinazione (scritta a mano): Via del Passato 1');
  const o = act(withOld, { type: 'order.create', order: { customerId: byCode(s, '7002').id, delivery: 'ritira', date: '2026-12-03', lines: lines(s) } }).orders.at(-1)!;
  assert.match(orderSearchText(o), /7002/); assert.match(orderSearchText(o), /Ritira il cliente/);
  assert.match(orderRow(o).search, /7002/); assert.match(orderRow(o).search, /ritira il cliente/);
  assert.match(orderRow(old).search, /via del passato 1/);
  // Valori non validi nei campi nuovi: lo stato non passa.
  assert.throws(() => validateState({ ...s, orders: [{ ...o, delivery: 'altro' as never }] }), /consegna o ritiro/);
  assert.throws(() => validateState({ ...s, orders: [{ ...o, deliveryAddress: 'x'.repeat(301) }] }), /dati del cliente/);
});

test('modulo del nuovo ordine: i dati che manda corrispondono a quelli che il server accetta', () => {
  const s = fixture(); const c = byCode(s, '7001');
  const head = { ...emptyOrderHead(s.customers!), customerId: c.id, delivery: 'noi' as const, addressId: c.addresses[0].id };
  assert.equal(emptyOrderHead(s.customers!).who, 'registry');
  assert.equal(emptyOrderHead([]).who, 'free', 'senza clienti attivi si parte dal cliente scritto a mano (da lì «Aggiungi il cliente all’anagrafica» per l’amministrazione)');
  const inactiveOnly = act(s, { type: 'customer.active', customerId: c.id, active: false });
  assert.equal(emptyOrderHead(inactiveOnly.customers!.filter(x => x.id === c.id)).who, 'free', 'solo clienti disattivati: si parte dal cliente scritto a mano');
  const o = act(s, { type: 'order.create', order: { ...orderHeadInput(head), date: '2026-12-03', lines: lines(s) } }).orders.at(-1)!;
  assert.equal(o.deliveryAddress, 'Via di Prova 1');
  const manual = orderHeadInput({ ...head, addressId: MANUAL_ADDRESS, manualAddress: 'A mano 5' });
  assert.equal(emptyOrderHead(s.customers!).delivery, '', 'consegna o ritiro mai proposto: si sceglie ogni volta');
  assert.deepEqual(manual, { customerId: c.id, delivery: 'noi', deliveryAddress: 'A mano 5' });
  assert.deepEqual(orderHeadInput({ ...head, delivery: 'ritira' }), { customerId: c.id, delivery: 'ritira' });
  assert.deepEqual(orderHeadInput({ ...head, who: 'new', newCode: '7010', newName: 'N PROVA', delivery: 'ritira' }), { delivery: 'ritira' }, 'cliente nuovo non ancora salvato: niente cliente');
  assert.deepEqual(orderHeadInput({ ...head, who: 'free', freeName: 'F PROVA', addressId: '', manualAddress: 'Via F' }), { customer: 'F PROVA', delivery: 'noi', deliveryAddress: 'Via F' });
});

test('modalità prova: ordini di esempio con tutte e due le modalità, dai clienti inventati', () => {
  const s = buildTrialState(new Date('2026-12-02T12:00:00.000Z'));
  const modes = new Set(s.orders.map(o => o.delivery));
  assert.ok(modes.has('noi') && modes.has('ritira'));
  for (const o of s.orders) { assert.ok(o.customerId, 'collegati all’anagrafica di prova'); assert.match(o.customer, /PROVA/); }
});

test('backup: i campi di consegna si esportano e si ripristinano uguali', async () => {
  const { commit, readWorkspace } = await import('../lib/server/workspace.ts');
  const { exportBackup, restoreBackup } = await import('../lib/server/backup.ts');
  const source = await sqliteDb(); const target = await sqliteDb();
  try {
    setEnv(source.db);
    let version = 0;
    const run = async (action: Action) => { const r = await commit(source.db, { action, expectedVersion: version, requestId: `ord-${version}-${action.type}`, actor: 'admin-prova' }); assert.ok(r.ok, r.ok ? '' : r.error); version = r.version; };
    await run({ type: 'product.add', product: { code: 'T01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    let { state } = await readWorkspace(source.db);
    await run({ type: 'lot.receive', lot: { productId: state.products[0].id, code: '261201', expiry: '2099-12-01', area: 'Cella PROVA', quantity: 100 } });
    await run({ type: 'customer.add', customer: { code: '7001', name: 'Bar Consegna PROVA', delivery: 'noi', addresses: [{ address: 'Via di Prova 1' }] } });
    ({ state } = await readWorkspace(source.db));
    const c = state.customers![0];
    await run({ type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses[0].id, date: '2099-01-01', lines: [{ productId: state.products[0].id, quantity: 5 }] } });
    await run({ type: 'order.create', order: { customer: 'Cliente a mano PROVA', delivery: 'ritira', date: '2099-01-01', lines: [{ productId: state.products[0].id, quantity: 5 }] } });
    const backup = await exportBackup(source.db);
    setEnv(target.db);
    await restoreBackup(target.db, JSON.parse(JSON.stringify(backup)));
    const restored = (await readWorkspace(target.db)).state;
    assert.deepEqual(restored.orders.map(o => [o.customerCode ?? '', o.customer, o.delivery, o.deliveryAddress ?? '']), [['7001', 'Bar Consegna PROVA', 'noi', 'Via di Prova 1'], ['', 'Cliente a mano PROVA', 'ritira', '']]);
    assert.equal(restored.customers!.length, 1);
  } finally { source.close(); target.close(); }
});

test('elenco a tendina dei clienti: codice, codice/secondario, nome a pezzi, comune; solo attivi sceglibili', () => {
  let s = fixture();
  s = act(s, { type: 'customer.add', customer: { code: '7010', secondaryCode: '3', name: 'Pasticceria Aurora PROVA', legalCity: 'Borgo di Prova', delivery: 'noi', addresses: [{ address: 'Via Aurora 1' }] } });
  s = act(s, { type: 'customer.add', customer: { code: '7011', name: 'Forno Aurora Chiuso PROVA', legalCity: 'Borgo di Prova' } });
  s = act(s, { type: 'customer.active', customerId: byCode(s, '7011').id, active: false });
  const codes = (q: string) => customerPickList(s.customers!, q).active.map(c => c.code);
  assert.deepEqual(codes('7010'), ['7010'], 'codice');
  assert.deepEqual(codes('7010/3'), ['7010'], 'codice/secondario');
  assert.deepEqual(codes('aurora pasticc'), ['7010'], 'nome a pezzi, in qualsiasi ordine');
  assert.deepEqual(codes('borgo'), ['7010'], 'comune; il disattivato non è fra gli sceglibili');
  assert.deepEqual(customerPickList(s.customers!, 'borgo').inactive.map(c => c.code), ['7011'], 'il disattivato compare a parte, non sceglibile');
  assert.equal(codes('').length, 3, 'senza ricerca tutti gli attivi');
  assert.equal(customerPickList(s.customers!, '', 2).more, 1, 'oltre il massimo: «altri N»');
  assert.equal(customerOptionLabel(byCode(s, '7010')), '7010/3 · Pasticceria Aurora PROVA · Borgo di Prova');
  // Un cliente disattivato non si sceglie nemmeno «a mano» con il suo id: il modulo e il server lo rifiutano.
  const head = { ...emptyOrderHead(s.customers!), customerId: byCode(s, '7011').id, delivery: 'ritira' as const };
  assert.match(orderHeadProblem(s.customers!, head), /Scegli il cliente/);
  assert.throws(() => act(s, { type: 'order.create', order: { ...orderHeadInput(head), date: '2026-12-03', lines: lines(s) } }), /disattivato/);
});

test('senza cliente o senza «ritira / consegniamo noi» l’ordine non si crea (modulo e server)', () => {
  const s = fixture(); const c = byCode(s, '7001');
  const empty = emptyOrderHead(s.customers!);
  assert.match(orderHeadProblem(s.customers!, empty), /Scegli il cliente/);
  assert.match(orderHeadProblem(s.customers!, { ...empty, customerId: c.id }), /ritira il cliente o la consegniamo noi/);
  assert.match(orderHeadProblem(s.customers!, { ...empty, customerId: c.id, delivery: 'noi' }), /Scegli l’indirizzo/);
  assert.match(orderHeadProblem(s.customers!, { ...empty, customerId: c.id, delivery: 'noi', addressId: MANUAL_ADDRESS }), /Scrivi l’indirizzo/);
  assert.equal(orderHeadProblem(s.customers!, { ...empty, customerId: c.id, delivery: 'noi', addressId: c.addresses[0].id }), '');
  assert.match(orderHeadProblem(s.customers!, { ...empty, who: 'free' }), /Scrivi il nome del cliente/);
  assert.match(orderHeadProblem(s.customers!, { ...empty, who: 'new', newCode: '7020', newName: 'X PROVA' }), /Salva prima il cliente nuovo/);
  // Server: senza cliente (né anagrafica né scritto a mano) e senza scelta, niente ordine.
  assert.throws(() => act(s, { type: 'order.create', order: { delivery: 'ritira', date: '2026-12-03', lines: lines(s) } }), /Cliente/);
  assert.throws(() => act(s, { type: 'order.create', order: { customerId: c.id, date: '2026-12-03', lines: lines(s) } }), /ritira il cliente/);
});

// Data consigliata facoltativa (decisione di Teo del 02/12/2026): «Nessuna data al momento … potremmo mettere una data consigliata».
function dated(): State {
  let s = act(initialState(), { type: 'product.add', product: { code: 'T02', name: 'Crostata PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const productId = s.products[0].id;
  s = act(s, { type: 'lot.receive', lot: { productId, code: 'L-PRIMA', expiry: '2026-12-09', area: 'Cella PROVA', quantity: 5 } });
  s = act(s, { type: 'lot.receive', lot: { productId, code: 'L-GIORNO', expiry: '2026-12-10', area: 'Cella PROVA', quantity: 5 } });
  return s;
}
const codesOf = (s: State) => s.orders.at(-1)!.lines.map(l => s.lots.find(x => x.id === l.lotId)!.code);

test('data consigliata facoltativa: un ordine senza data si crea, si rilegge e vale come oggi', () => {
  const s = dated();
  const next = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', lines: [{ productId: s.products[0].id, quantity: 6 }] } });
  const o = next.orders.at(-1)!;
  assert.equal('date' in o, false, 'campo assente, non vuoto');
  assert.deepEqual(codesOf(next), ['L-PRIMA', 'L-GIORNO'], 'senza data: lotti validi oggi, prima quello che scade prima');
  assert.equal(orderDateText(o), 'Senza data');
  assert.match(orderSearchText(o), /senza data/);
  assert.doesNotMatch(orderSearchText(o), /data consigliata/i, 'cercando «data» non escono tutti gli ordini');
  validateState(next);
  validateState(JSON.parse(JSON.stringify(next)) as State);
  assert.equal(act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', date: '', lines: [{ productId: s.products[0].id, quantity: 1 }] } }).orders.at(-1)!.date, undefined, 'data vuota = senza data');
  assert.throws(() => validateState({ ...next, orders: [{ ...o, date: '' }] }), /data di un ordine/);
});

test('con la data consigliata: escluso il lotto che scade il giorno prima, incluso quello che scade quel giorno', () => {
  const s = dated(); const productId = s.products[0].id;
  const next = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', date: '2026-12-10', lines: [{ productId, quantity: 5 }] } });
  assert.deepEqual(codesOf(next), ['L-GIORNO']);
  assert.equal(next.orders.at(-1)!.date, '2026-12-10');
  assert.match(next.audit.at(-1)!.detail, /Data consigliata 10\/12\/2026/);
  // Passo 2: oltre il disponibile l'ordine si salva con la parte che manca «da produrre» (anche quella che scade prima).
  assert.throws(() => act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', date: '2026-12-10', lines: [{ productId, quantity: 6 }] } }), /Parte subito quello che c’è/);
  const over = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', date: '2026-12-10', waitAll: false, lines: [{ productId, quantity: 6 }] } });
  assert.deepEqual(codesOf(over), ['L-GIORNO']); assert.deepEqual(over.orders.at(-1)!.toProduce, [{ productId, quantity: 1 }]);
  assert.match(over.audit.at(-1)!.detail, /Da produrre \(senza lotto, non prenotato\): T02 1 CRT \(altri 5 CRT scadono prima della data consigliata 10\/12\/2026\)/);
  // Un lotto senza scadenza vale sempre.
  let pack = act(s, { type: 'product.add', product: { code: 'IMB-PROVA', name: 'Vassoio PROVA', kind: 'packaging', unit: 'PZ', unitsPerBox: 1, minStock: 0 } });
  const packId = pack.products.find(p => p.code === 'IMB-PROVA')!.id;
  pack = act(pack, { type: 'lot.receive', lot: { productId: packId, code: 'L-SENZA', expiry: '', area: 'Cella PROVA', quantity: 3 } });
  assert.deepEqual(codesOf(act(pack, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', date: '2026-12-31', lines: [{ productId: packId, quantity: 3 }] } })), ['L-SENZA']);
  assert.throws(() => act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', date: '2026-02-30', lines: [{ productId, quantity: 1 }] } }), /Data consigliata: data non valida/);
  // Righe con il lotto scritto (non FEFO): stessa regola, anche sul server.
  const byCode2 = (code: string) => s.lots.find(l => l.code === code)!.id;
  assert.throws(() => act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', date: '2026-12-10', lines: [{ lotId: byCode2('L-PRIMA'), quantity: 1 }] } }), /Il lotto L-PRIMA scade prima della data consigliata 10\/12\/2026/);
  assert.deepEqual(codesOf(act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', date: '2026-12-10', lines: [{ lotId: byCode2('L-GIORNO'), quantity: 1 }] } })), ['L-GIORNO']);
});

test('ordini di prima (con la data) e archivio di un ordine senza data', () => {
  const s = dated(); const productId = s.products[0].id;
  const old = { id: 'ord-prima', customer: 'Bar di prima PROVA', destination: 'Via del Passato 1', date: '2026-11-20', status: 'reserved' as const, lines: [], documents: [] };
  validateState({ ...s, orders: [old] });
  assert.equal(orderDateText(old), 'Data consigliata 20/11/2026');
  let next = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', lines: [{ productId, quantity: 1 }] } });
  next = act(next, { type: 'order.cancel', orderId: next.orders.at(-1)!.id });
  const row = orderRow(next.orders.at(-1)!);
  assert.match(row.day, /^\d{4}-\d{2}-\d{2}$/, 'giorno dall’annullamento');
  assert.match(row.search, /senza data/);
});

test('backup di prima (ordine con data, senza consegna) ripristinato e letto', async () => {
  const { commit, readWorkspace } = await import('../lib/server/workspace.ts');
  const { exportBackup, restoreBackup, digestOf } = await import('../lib/server/backup.ts');
  const source = await sqliteDb(); const target = await sqliteDb();
  try {
    setEnv(source.db);
    const r = await commit(source.db, { action: { type: 'product.add', product: { code: 'T03', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, expectedVersion: 0, requestId: 'prima-0', actor: 'admin-prova' });
    assert.ok(r.ok);
    const backup = await exportBackup(source.db);
    const payload = JSON.parse(backup.data.workspace!.payload) as State;
    payload.orders.push({ id: 'ord-prima', customer: 'Bar di prima PROVA', destination: 'Via del Passato 1', date: '2026-11-20', status: 'cancelled', lines: [], documents: [], closedAt: '2026-11-21T08:00:00.000Z' });
    backup.data.workspace!.payload = JSON.stringify(payload);
    backup.digest = await digestOf(backup.data);
    setEnv(target.db);
    await restoreBackup(target.db, JSON.parse(JSON.stringify(backup)));
    const { state } = await readWorkspace(target.db);
    assert.deepEqual(state.orders.map(o => [o.customer, o.destination, o.date, o.delivery]), [['Bar di prima PROVA', 'Via del Passato 1', '2026-11-20', undefined]]);
  } finally { source.close(); target.close(); }
});

test('elenco degli ordini: aperti prima con la data (crescente) e senza data in fondo; completati per chiusura, il più recente prima', () => {
  const o = (id: string, date?: string, closedAt?: string) => ({ id, customer: 'Bar PROVA ' + id, destination: '', ...(date ? { date } : {}), status: 'dispatched' as const, lines: [], documents: [], ...(closedAt ? { closedAt } : {}) });
  const orders = [o('a'), o('b', '2026-12-05'), o('c'), o('d', '2026-12-03')];
  assert.deepEqual([...orders].sort(compareOrders(orders)).map(x => x.id), ['d', 'b', 'a', 'c']);
  const closed = [o('a', undefined, '2026-12-04T10:00:00.000Z'), o('b', '2026-12-05', '2026-12-01T10:00:00.000Z'), o('c', undefined, '2026-12-06T10:00:00.000Z'), o('d', '2026-12-03', '2026-12-05T10:00:00.000Z')];
  assert.deepEqual([...closed].sort(compareClosed(closed)).map(x => x.id), ['c', 'd', 'a', 'b'], 'completati: chiusura più recente prima, con o senza data');
});
