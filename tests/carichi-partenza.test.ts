/**
 * Carichi 2/9 · partenza con il documento emesso in TeamSystem (Teo, 11/12/2026: «da li si scarica il magazzino e segna
 * la partenza»; «la temperatura da inserire la puoi togliere»). Ogni messaggio di prima resta. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, orderTsSig, validateState, type State } from '../lib/domain.ts';
import { act, base, check, customer, dispatch, emitted, issue, lotId, lastOrder, newOrder, order, prepare, rejects, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const TS_MISSING = 'Manca il documento di TeamSystem: prima l’amministrazione lo emette e registra numero e data (scheda dell’ordine › Altro › Documento emesso in TeamSystem, oppure «TeamSystem»).';

test('senza documento emesso la merce non parte (ts-missing), neanche con il solo passaggio o un documento scritto', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a);
  rejects(() => dispatch(s, a), TS_MISSING, 'ts-missing');
  rejects(() => dispatch(s, a, { doc: { kind: 'DDT', number: '128', date: TODAY } }), TS_MISSING, 'ts-missing');
  rejects(() => dispatch(s, a, { doc: { kind: 'DDT', date: TODAY } }), TS_MISSING, 'ts-missing');
  s = send(s, [a]);
  rejects(() => dispatch(s, a), TS_MISSING, 'ts-missing');
  assert.equal(s.lots.find(l => l.code === '261204')!.quantity, 200, 'magazzino invariato');
  check(s);
});

test('con il documento emesso parte: documento preso da order.ts, indice, plan e ts tolti, dettaglio completo', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54], ['261205', 36]]); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: vehicleId(s, 'Furgone PROVA 1'), stop: 2 }] });
  s = act(s, { type: 'epal.adjust', customerId: customer(s, '8101').id, delta: 4, kind: 'iniziale', reason: 'Saldo firmato (prova)', responsible: 'Ufficio PROVA' });
  s = emitted(s, [a], '0128', 2);
  rejects(() => dispatch(s, a, { doc: { kind: 'DDT', number: '129', date: TODAY } }), 'Il documento emesso per quest’uscita è il DDT 128 del 11/12/2026: ricarica la pagina.');
  rejects(() => dispatch(s, a, { load: { pallets: 100, epalOut: 0 } }), 'Pedane: un numero intero da 0 a 99.');
  rejects(() => dispatch(s, a, { load: { pallets: 2, epalOut: 1000 } }), 'EPAL consegnate: un numero intero da 0 a 999.');
  rejects(() => dispatch(s, a, { load: { pallets: 2, epalOut: 2, epalIn: -1 } }), 'EPAL rese: un numero intero da 0 a 999.');
  s = dispatch(s, a, { doc: { kind: 'DDT', number: '128', date: TODAY }, load: { pallets: 2, epalOut: 2, epalIn: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1'), driver: 'Autista PROVA A', tempC: -21.5, tempC2: -19, tempBoxC: -20, clean: true, receipt: true, fridgeSeen: true, qaName: 'Qualità PROVA', nc: true } });
  const o = order(s, a); const doc = o.documents.at(-1)!;
  assert.equal(o.status, 'dispatched');
  assert.equal(doc.reference, 'DDT 128 del 11/12/2026');
  assert.deepEqual(doc.doc, { kind: 'DDT', number: '128', date: TODAY });
  assert.deepEqual(doc.load, { pallets: 2, epalOut: 2, epalIn: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1'), vehicleName: 'Furgone PROVA 1', plate: 'AB123CD', atpClass: 'FRC', atpExpiry: '2027-03', driver: 'Autista PROVA A', day: TODAY, stop: 2 }, 'temperature ignorate, giorno e fermata dal piano');
  for (const key of ['tempC', 'tempC2', 'tempBoxC', 'clean', 'receipt', 'fridgeSeen', 'qaName', 'nc']) assert.equal(key in doc.load!, false, key);
  assert.equal(o.plan, undefined, 'piano consumato'); assert.equal(o.ts, undefined, 'documento in TeamSystem consumato');
  assert.equal(s.docsPending, undefined, 'nessun documento da numerare');
  assert.deepEqual(s.docIndex, { 'D|2026': ['128'] });
  assert.equal(s.epal![customer(s, '8101').id].balance, 6);
  assert.equal(s.audit.at(-1)!.detail, 'Ordine Market PROVA Bianchi: uscita 1 completa, documento DDT 128 del 11/12/2026. Giacenza aggiornata una sola volta. Documento: DDT 128 del 11/12/2026 (emesso in TeamSystem). Pedane 2 · EPAL consegnate 2, rese 0 (saldo Market PROVA Bianchi 4 → 6). Mezzo Furgone PROVA 1 · AB123CD (ATP FRC fino a 03/2027), autista Autista PROVA A. Lotti: 00123 L 261204 × 54; 00123 L 261205 × 36.');
  assert.equal(s.lots.find(l => l.code === '261204')!.quantity, 146);
  check(s);
});

test('pronto cambiato dopo l’emissione: partenza bloccata (ts-changed) finché l’amministrazione non conferma', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20], ['261206', 10]]); const a = lastOrder(s);
  s = emitted(s, [a], '128');
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Cartone rotto (prova)' });
  s = act(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: lotId(s, '261204'), quantity: 20 }, { lotId: lotId(s, '261206'), quantity: 9, reason: 'mancano' }] });
  assert.notEqual(orderTsSig(order(s, a)), order(s, a).ts!.sig);
  rejects(() => dispatch(s, a, { note: 'Un cartone in meno (prova)' }), 'Il pronto è cambiato dopo l’emissione del DDT 128 del 11/12/2026: l’amministrazione deve correggere il documento in TeamSystem e confermarlo di nuovo.', 'ts-changed');
  s = issue(s, a, '128');
  s = dispatch(s, a, { note: 'Un cartone in meno (prova)' });
  assert.equal(order(s, a).status, 'partial');
  // L'uscita 2 vuole un documento nuovo: quello di prima è stato consumato.
  s = prepare(s, a);
  rejects(() => dispatch(s, a), TS_MISSING, 'ts-missing');
  check(s);
});

test('due ordini con lo stesso documento: pedane ed EPAL una volta sola, il secondo condiviso da sé', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 10]]); const b = lastOrder(s);
  s = emitted(s, [a, b], '128');
  assert.equal(order(s, a).ts!.ref, order(s, b).ts!.ref);
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 3, epalIn: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  const short = a.slice(0, 8).toUpperCase();
  rejects(() => dispatch(s, b, { load: { pallets: 1, epalOut: 3, epalIn: 0 } }), `Lo stesso documento è già registrato con l’ordine ${short}: pedane, EPAL e mezzo sono già lì.`);
  s = dispatch(s, b);
  const second = order(s, b).documents.at(-1)!;
  assert.deepEqual(second.doc, { kind: 'DDT', number: '128', date: TODAY, shared: true });
  assert.equal(second.load, undefined);
  assert.match(s.audit.at(-1)!.detail, new RegExp(`Stesso documento dell’ordine ${short}: pedane, EPAL e mezzo sono registrati lì\\.`));
  assert.equal(s.epal![customer(s, '8101').id].balance, 3, 'EPAL contate una volta');
  assert.deepEqual(s.docIndex, { 'D|2026': ['128'] });
  check(s);
});

test('correzione dell’uscita: stesso documento, niente carico, saldo EPAL invariato', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 30]]); const a = lastOrder(s);
  s = emitted(s, [a], '128');
  s = dispatch(s, a, { quantities: [{ lotId: lotId(s, '261204'), quantity: 20 }], note: 'Una pedana dopo (prova)', load: { pallets: 1, epalOut: 1, epalIn: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  const balance = s.epal![customer(s, '8101').id].balance;
  s = prepare(s, a);
  rejects(() => dispatch(s, a, { correctionOf: 1, doc: { kind: 'DDT', number: '128', date: TODAY } }), 'Correzione: non scrivere un altro documento.');
  rejects(() => dispatch(s, a, { correctionOf: 3 }), 'Uscita 3 non trovata in questo ordine.');
  rejects(() => dispatch(s, a, { correctionOf: 1, load: { pallets: 1, epalOut: 1, epalIn: 0 } }), 'Correzione dell’uscita 1: pedane, EPAL e mezzo restano quelli della prima registrazione. Per le EPAL usa «Rettifica EPAL».');
  s = dispatch(s, a, { correctionOf: 1 });
  const fix = order(s, a).documents.at(-1)!;
  assert.equal(fix.n, 1); assert.equal(fix.reference, 'DDT 128 del 11/12/2026'); assert.equal(fix.load, undefined);
  assert.equal(order(s, a).status, 'dispatched');
  assert.equal(s.epal![customer(s, '8101').id].balance, balance, 'saldo invariato');
  check(s);
});

test('solo documentRef (pagine di prima): come oggi, senza documento e senza indice', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a);
  rejects(() => dispatch(s, a, { documentRef: '' }), /Riferimento documento di uscita/);
  s = dispatch(s, a, { documentRef: 'DDT PROVA 7' });
  const doc = order(s, a).documents.at(-1)!;
  assert.equal(doc.reference, 'DDT PROVA 7'); assert.equal(doc.doc, undefined);
  assert.equal(s.docIndex, undefined); assert.equal(s.docsPending, undefined);
  assert.equal(s.audit.at(-1)!.detail, 'Ordine Market PROVA Bianchi: uscita 1 completa, documento DDT PROVA 7. Giacenza aggiornata una sola volta. Lotti: 00123 L 261204 × 20.');
  check(s);
});

test('passato a TeamSystem senza numero: il documentRef libero è rifiutato finché non c’è il numero o si annulla il passaggio', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a);
  s = send(s, [a]);
  const ref = order(s, a).ts!.ref;
  rejects(() => dispatch(s, a, { documentRef: 'DDT PROVA scritto a mano' }), `L’ordine è già passato a TeamSystem (rif. ${ref}) ma il numero del documento non è registrato: scrivi il numero del documento emesso (scheda dell’ordine › Altro › Documento emesso in TeamSystem, oppure «TeamSystem») oppure annulla il passaggio a TeamSystem.`, 'ts-missing');
  assert.equal(order(s, a).status, 'prepared');
  assert.equal(s.lots.find(l => l.code === '261204')!.quantity, 200, 'magazzino invariato');
  // Annullato il passaggio, la finestra di prima torna a funzionare come prima.
  s = act(s, { type: 'ts.cancel', orderIds: [a] });
  s = dispatch(s, a, { documentRef: 'DDT PROVA scritto a mano' });
  assert.equal(order(s, a).documents.at(-1)!.reference, 'DDT PROVA scritto a mano');
  check(s);
});

test('passato a TeamSystem senza numero, poi il numero: parte con il documento emesso, non con il riferimento scritto', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a);
  s = send(s, [a]);
  s = issue(s, a, '130');
  s = dispatch(s, a, { documentRef: 'DDT PROVA scritto a mano' });
  assert.equal(order(s, a).documents.at(-1)!.reference, 'DDT 130 del 11/12/2026');
  check(s);
});

test('documento emesso: il documentRef libero non scavalca le regole di TeamSystem (ts-changed, documento da order.ts)', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '128');
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Cartone rotto (prova)' });
  s = act(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: lotId(s, '261204'), quantity: 10, reason: 'mancano' }] });
  // La finestra di partenza manda sempre documentRef: con il documento emesso e il pronto cambiato resta bloccata.
  rejects(() => dispatch(s, a, { documentRef: 'DDT PROVA a caso', note: 'Metà (prova)' }), 'Il pronto è cambiato dopo l’emissione del DDT 128 del 11/12/2026: l’amministrazione deve correggere il documento in TeamSystem e confermarlo di nuovo.', 'ts-changed');
  assert.equal(order(s, a).ts!.number, '128', 'order.ts resta');
  assert.equal(s.lots.find(l => l.code === '261204')!.quantity, 200, 'magazzino invariato');
  // Dopo la conferma parte con il documento emesso, non con il riferimento scritto.
  s = issue(s, a, '128');
  s = dispatch(s, a, { documentRef: 'DDT PROVA a caso', note: 'Metà (prova)' });
  const doc = order(s, a).documents.at(-1)!;
  assert.equal(doc.reference, 'DDT 128 del 11/12/2026');
  assert.deepEqual(doc.doc, { kind: 'DDT', number: '128', date: TODAY });
  assert.equal(order(s, a).ts, undefined, 'documento in TeamSystem consumato');
  check(s);
});

test('mezzo: ATP scaduto rifiutato (atp-expired); chi ritira non usa i nostri mezzi; targa del cliente normalizzata', () => {
  let s = base();
  // F6: regole della partenza a mano, con lo scarico automatico spento (piano B, Configurazione).
  s = act(s, { type: 'carichi.update', settings: { manualUnload: true } });
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8103', [['261206', 10]]); const r = lastOrder(s);
  s = emitted(s, [a], '128'); s = emitted(s, [r], '129');
  rejects(() => dispatch(s, a, { load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 2') } }), 'ATP del Furgone PROVA 2 scaduto il 30/11/2026: con questo mezzo i surgelati non partono. Scegli un altro mezzo.', 'atp-expired');
  rejects(() => dispatch(s, a, { load: { pallets: 1, epalOut: 0, vehicleId: 'non-esiste' } }), 'Mezzo non trovato o disattivato.');
  rejects(() => dispatch(s, r, { load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1') } }), 'Ritira il cliente: non scegliere un nostro mezzo. Scrivi la targa del suo, se vuoi.');
  rejects(() => dispatch(s, r, { load: { pallets: 1, epalOut: 0, plate: 'X Y!' } }), 'Targa del mezzo del cliente: lettere e cifre senza spazi.');
  s = dispatch(s, r, { load: { pallets: 1, epalOut: 0, plate: 'xy 123-zz' } });
  assert.equal(order(s, r).documents.at(-1)!.load!.plate, 'XY123ZZ');
  assert.match(s.audit.at(-1)!.detail, /Ritira il cliente con il mezzo XY123ZZ\./);
  check(s);
});

test('doppioni per serie e anno: DDT 1 del 2026 e DDT 1 del 2027 non sono doppioni', () => {
  const jan = '2027-01-02T09:00:00.000Z';
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]], {}, jan); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]], {}, jan); const b = lastOrder(s);
  s = emitted(s, [a], '1', undefined, '2026-12-31', jan);
  s = emitted(s, [b], '1', undefined, '2027-01-02', jan);
  s = dispatch(s, a, {}, jan); s = dispatch(s, b, {}, jan);
  assert.deepEqual(s.docIndex, { 'D|2026': ['1'], 'D|2027': ['1'] });
  check(s);
});

test('saldi EPAL al massimo: la partenza parte lo stesso e il dettaglio lo dice', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '128');
  const full: State = { ...s, epal: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`cliente-prova-${i}`, { balance: 1, firstAt: TODAY, lastAt: TODAY }])) };
  validateState(full);
  const out = dispatch(full, a, { load: { pallets: 1, epalOut: 2, epalIn: 0, vehicleId: vehicleId(full, 'Furgone PROVA 1') } });
  assert.equal(order(out, a).status, 'dispatched');
  assert.match(out.audit.at(-1)!.detail, /Pedane 1 · EPAL consegnate 2, rese 0\. Saldo EPAL non aggiornato: 400 saldi, il massimo\./);
  assert.equal(Object.keys(out.epal!).length, 400);
  check(out);
});

test('ordine senza anagrafica: niente saldo EPAL, scritto nel dettaglio; dati vecchi senza order.ts leggibili', () => {
  let s = base();
  s = act(s, { type: 'order.create', order: { customer: 'Cliente PROVA occasionale', delivery: 'noi', deliveryAddress: 'Via Occasionale 1 (prova)', lines: [{ lotId: lotId(s, '261204'), quantity: 5 }] } });
  const a = s.orders.at(-1)!.id;
  s = emitted(s, [a], '140', undefined, addDays(TODAY, -1));
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 1, epalIn: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  assert.match(s.audit.at(-1)!.detail, /Pedane 1 · EPAL consegnate 1, rese 0\. Cliente non in anagrafica: saldo EPAL non aggiornato\./);
  assert.equal(s.epal, undefined);
  check(s);
});

test('giro 1, punto 1: con «consegniamo noi» il mezzo è obbligatorio e l’ATP deve avere la scadenza', () => {
  let s = base();
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA affitto', plate: 'EF789GH', slots: 6 } });
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '128');
  rejects(() => dispatch(s, a, { load: { pallets: 1, epalOut: 0 } }), 'Scegli il mezzo che parte.', 'vehicle-missing');
  rejects(() => dispatch(s, a, { load: { pallets: 1, epalOut: 0, vehicleId: '' } }), 'Scegli il mezzo che parte.', 'vehicle-missing');
  rejects(() => dispatch(s, a, { load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA affitto') } }), 'Scrivi la scadenza dell’ATP di questo mezzo in Configurazione prima di caricare surgelati.', 'atp-missing');
  assert.equal(s.lots.find(l => l.code === '261204')!.quantity, 200, 'magazzino invariato');
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  assert.equal(order(s, a).status, 'dispatched');
  // Chi ritira non sceglie un nostro mezzo: nessun obbligo.
  s = newOrder(s, '8103', [['261205', 5]]); const b = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: b }); s = act(s, { type: 'ts.send', groups: [{ orderIds: [b], kind: 'FA' }] }); s = issue(s, b, '7');
  // F6: parte da solo al numero del documento.
  assert.equal(order(s, b).status, 'dispatched');
  check(s);
});
