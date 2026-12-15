/**
 * Carichi 7/9 · finestra «Registra la partenza» e correzioni della scheda (Teo, 11/12/2026: «da li si scarica il
 * magazzino e segna la partenza»; «la temperatura da inserire la puoi togliere»). Calcolo puro della finestra
 * (lib/dispatch-input.ts) e la stessa strada fino al dominio. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { type Action } from '../lib/domain.ts';
import { confirmedLoadWarning, dispatchAction, dispatchMessage, dispatchPrefill, dispatchSummary, fixAction, tsChangedText, tsIssueAction, TS_MISSING_TEXT, vehicleAtpLine, type Fields } from '../lib/dispatch-input.ts';
import { canRecord } from '../lib/permissions.ts';
import { act, base, check, customer, dispatch, emitted, issue, lastOrder, lotId, newOrder, order, prepare, rejects, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const fields = (values: Record<string, string | number>): Fields => ({ get: (k: string) => (k in values ? String(values[k]) : null) });
const TEMP_KEYS = ['tempC', 'tempC2', 'tempBoxC', 'clean', 'receipt', 'fridgeSeen', 'qaName', 'nc'];

test('i testi dei documenti mancanti o da rifare sono quelli del server', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a);
  rejects(() => dispatch(s, a, { doc: { kind: 'DDT', number: '1', date: TODAY } }), TS_MISSING_TEXT, 'ts-missing');
  assert.deepEqual(dispatchPrefill(s, order(s, a), TODAY).blocked, { code: 'ts-missing', text: TS_MISSING_TEXT });
  s = send(s, [a]);
  assert.equal(dispatchPrefill(s, order(s, a), TODAY).blocked?.code, 'ts-missing', 'passato ma non emesso: manca ancora');
  s = issue(s, a, '128');
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Pedana rifatta (prova)' });
  s = act(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: lotId(s, '261204'), quantity: 19, reason: 'mancano' }] });
  const text = tsChangedText({ kind: 'DDT', number: '128', date: TODAY });
  rejects(() => dispatch(s, a, { note: 'Un cartone in meno (prova)' }), text, 'ts-changed');
  const pre = dispatchPrefill(s, order(s, a), TODAY);
  assert.deepEqual(pre.blocked, { code: 'ts-changed', text }); assert.equal(pre.doc, undefined);
  assert.equal(tsChangedText({ kind: 'FA', number: '45', date: TODAY }), 'Il pronto è cambiato dopo l’emissione della fattura accompagnatoria 45 del 11/12/2026: l’amministrazione deve correggere il documento in TeamSystem e confermarlo di nuovo.');
});

test('dispatchPrefill: documento da order.ts, pedane dal pronto o dal configuratore, mezzo dal piano, ultimo autista, fermata', () => {
  let s = base();
  const furgone = vehicleId(s, 'Furgone PROVA 1');
  // Una partenza di prima con il Furgone PROVA 1 e l'autista A.
  s = newOrder(s, '8102', [['261205', 10]]); const old = lastOrder(s);
  s = emitted(s, [old], '120');
  s = dispatch(s, old, { load: { pallets: 1, epalOut: 1, vehicleId: furgone, driver: 'Autista PROVA A' } });
  // Ordine nuovo: 150 cartoni dello stesso articolo (base 9 × 6): 2 intere + 1 da 42, sul piano alla fermata 1 di 2.
  s = newOrder(s, '8101', [['261204', 150]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261206', 10]]); const b = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: furgone, stop: 1 }, { orderId: b, vehicleId: furgone, stop: 2 }] });
  s = emitted(s, [a], '0128');
  const pre = dispatchPrefill(s, order(s, a), TODAY);
  assert.deepEqual(pre.doc, { kind: 'DDT', number: '128', date: TODAY });
  assert.equal(pre.reference, 'DDT 128 del 11/12/2026'); assert.equal(pre.tsState, 'emesso'); assert.equal(pre.blocked, undefined);
  assert.equal(pre.pallets, 3, 'pedane dalla proposta automatica'); assert.equal(pre.epalOut, 3, 'EPAL consegnate = pedane');
  assert.equal(pre.palletText, '3 pedane (2 intere + 1 da 42) · proposta automatica');
  assert.equal(pre.vehicleId, furgone); assert.equal(pre.driver, 'Autista PROVA A', 'ultimo autista di quel mezzo');
  assert.equal(pre.stopText, 'fermata 1 di 2');
  assert.equal(pre.headText, 'Market PROVA Bianchi · consegniamo noi · Furgone PROVA 1 · fermata 1 di 2');
  assert.deepEqual(pre.exits, []); assert.equal(pre.nextN, 1);
  // Pedane contate al pronto: valgono quelle.
  let s2 = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Prova (prova)' });
  s2 = act(s2, { type: 'order.unprepare', orderId: a, reason: 'Rifaccio (prova)' });
  s2 = prepare(s2, a, 4);
  const p2 = dispatchPrefill(s2, order(s2, a), TODAY);
  assert.equal(p2.pallets, 4, 'pedane del pronto');
  assert.equal(p2.palletText, '3 pedane (2 intere + 1 da 42) · proposta automatica');
  assert.equal(p2.palletCountText, 'al pronto ne avete contate 4', 'il piano dice 3, il pronto 4: si dice accanto');
  assert.equal(pre.palletCountText, undefined, 'senza pedane contate al pronto: niente');
  let s5 = act(s2, { type: 'order.unprepare', orderId: a, reason: 'Rifaccio (prova)' }); s5 = prepare(s5, a, 3);
  assert.equal(dispatchPrefill(s5, order(s5, a), TODAY).palletCountText, undefined, 'stesso numero: niente');
  s5 = act(s5, { type: 'order.unprepare', orderId: a, reason: 'Rifaccio (prova)' }); s5 = prepare(s5, a, 1);
  assert.equal(dispatchPrefill(s5, order(s5, a), TODAY).palletCountText, 'al pronto ne avete contata 1');
  // Pedane scelte nell'ordine (configuratore): il testo lo dice.
  let s3 = newOrder(s, '8101', [['261205', 60]]); const c = lastOrder(s3);
  s3 = act(s3, { type: 'order.pallets', orderId: c, pallets: [{ items: [{ code: '00123', cartons: 30 }] }, { items: [{ code: '00123', cartons: 30 }] }] });
  s3 = prepare(s3, c);
  const p3 = dispatchPrefill(s3, order(s3, c), TODAY);
  assert.equal(p3.pallets, 2); assert.equal(p3.palletText, '2 pedane (1 da 30 + 1 da 30) · scelte nell’ordine');
  // Senza piano né pedane confermate: l'unico mezzo con l'ATP valido (il Furgone PROVA 2 è scaduto) è già proposto.
  assert.equal(p3.headText, 'Market PROVA Bianchi · consegniamo noi · Furgone PROVA 1');
  // Chi ritira: niente mezzo.
  let s4 = newOrder(s, '8103', [['261207', 5]]); const d = lastOrder(s4); s4 = prepare(s4, d);
  const p4 = dispatchPrefill(s4, order(s4, d), TODAY);
  assert.equal(p4.headText, 'Forno PROVA Verdi · ritira il cliente'); assert.equal(p4.vehicleId, undefined);
});

test('dispatchSummary: una riga sopra «Registra la partenza» con merce, pedane, mezzo e documento', () => {
  const ddt = { kind: 'DDT' as const, number: '128', date: TODAY };
  assert.equal(dispatchSummary({ goods: '30 CRT', pallets: 3, vehicle: 'Furgone 1', doc: ddt }), 'Partono 30 CRT · 3 pedane · Furgone 1 · DDT 128');
  assert.equal(dispatchSummary({ goods: '54 CRT + 2 KG', pallets: 1, doc: ddt }), 'Partono 54 CRT + 2 KG · 1 pedana · mezzo da scegliere · DDT 128');
  assert.equal(dispatchSummary({ goods: '5 CRT', pallets: 0, pickup: true, doc: { kind: 'FA', number: '12', date: TODAY } }), 'Partono 5 CRT · 0 pedane · ritira il cliente · Fattura accompagnatoria 12');
  assert.equal(dispatchSummary({ goods: '10 CRT', doc: ddt }), 'Partono 10 CRT · DDT 128', 'documento già registrato con un altro ordine: pedane e mezzo sono lì');
  assert.equal(dispatchSummary({ goods: '20 CRT', correctionOf: 2 }), 'Correzione dell’uscita 2: partono 20 CRT');
  // Giro 1 (piccolo 5): campo Pedane vuoto, niente «0 pedane».
  assert.equal(dispatchSummary({ goods: '30 CRT', pallets: null, vehicle: 'Furgone 1', doc: ddt }), 'Partono 30 CRT · pedane da scrivere · Furgone 1 · DDT 128');
});

test('dispatchAction: azione completa con il documento emesso, senza nessuna chiave di temperatura; il dominio la accetta', () => {
  let s = base();
  const furgone = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 54], ['261205', 36]]); const a = lastOrder(s);
  s = emitted(s, [a], '128', 2);
  const o = order(s, a);
  const built = dispatchAction(fields({ exit: 'nuova', [`qty-${lotId(s, '261204')}`]: 54, [`qty-${lotId(s, '261205')}`]: 36, note: '', pallets: 2, epalOut: 2, epalIn: 1, vehicleId: furgone, driver: 'Autista PROVA B', tempC: '-21', nc: 'on' }), o, s, TODAY);
  assert.ok('action' in built, 'error' in built ? built.error : '');
  assert.deepEqual(built.action, { type: 'order.dispatch', orderId: a, quantities: [{ lotId: lotId(s, '261204'), quantity: 54 }, { lotId: lotId(s, '261205'), quantity: 36 }], doc: { kind: 'DDT', number: '128', date: TODAY }, load: { pallets: 2, epalOut: 2, epalIn: 1, vehicleId: furgone, driver: 'Autista PROVA B' } });
  for (const key of TEMP_KEYS) assert.equal(key in built.action.load!, false, key);
  assert.equal(dispatchMessage(built.action, o), 'Partenza registrata: DDT 128 del 11/12/2026 · 2 EPAL.');
  s = act(s, built.action);
  assert.equal(order(s, a).documents.at(-1)!.reference, 'DDT 128 del 11/12/2026');
  assert.equal(s.lots.find(l => l.code === '261204')!.quantity, 146);
  check(s);
});

test('dispatchAction: senza documento emesso nessuna azione; ATP scaduto lo rifiuta il server', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a);
  assert.deepEqual(dispatchAction(fields({ [`qty-${lotId(s, '261204')}`]: 20, pallets: 1, epalOut: 1 }), order(s, a), s, TODAY), { error: TS_MISSING_TEXT });
  s = send(s, [a]); s = issue(s, a, '130');
  const built = dispatchAction(fields({ [`qty-${lotId(s, '261204')}`]: 20, pallets: 1, epalOut: 1, vehicleId: vehicleId(s, 'Furgone PROVA 2') }), order(s, a), s, TODAY);
  assert.ok('action' in built);
  rejects(() => act(s, built.action), 'ATP del Furgone PROVA 2 scaduto il 30/11/2026: con questo mezzo i surgelati non partono. Scegli un altro mezzo.', 'atp-expired');
  assert.deepEqual(vehicleAtpLine(s.vehicles![1], TODAY), { text: 'ATP FRC del Furgone PROVA 2 scaduto (11/2026): con questo mezzo i surgelati non partono.', tone: 'stop' });
  assert.deepEqual(vehicleAtpLine(s.vehicles![0], TODAY), { text: 'ATP FRC valido fino al 03/2027', tone: 'ok' });
  assert.deepEqual(vehicleAtpLine({ name: 'Furgone PROVA affitto' }, TODAY), { text: 'Furgone PROVA affitto: scrivi la scadenza dell’ATP di questo mezzo in Configurazione prima di caricare surgelati.', tone: 'stop' });
});

test('dispatchAction: correzione di un’uscita senza documento né carico; ritiro con la targa del cliente', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 30]]); const a = lastOrder(s);
  s = emitted(s, [a], '128');
  s = dispatch(s, a, { quantities: [{ lotId: lotId(s, '261204'), quantity: 20 }], note: 'Il resto al prossimo giro (prova)', load: { pallets: 1, epalOut: 1, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  s = act(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: lotId(s, '261204'), quantity: 5, reason: 'correzione' }] });
  const pre = dispatchPrefill(s, order(s, a), TODAY);
  assert.deepEqual(pre.exits, [{ n: 1, reference: 'DDT 128 del 11/12/2026' }]); assert.equal(pre.nextN, 2); assert.equal(pre.correctionFirst, true);
  assert.equal(pre.blocked?.code, 'ts-missing', 'per una nuova uscita servirebbe un altro documento');
  const built = dispatchAction(fields({ exit: '1', [`qty-${lotId(s, '261204')}`]: 5, note: 'Cartoni dimenticati (prova)', pallets: 9, vehicleId: 'x' }), order(s, a), s, TODAY);
  assert.ok('action' in built);
  assert.deepEqual(built.action, { type: 'order.dispatch', orderId: a, quantities: [{ lotId: lotId(s, '261204'), quantity: 5 }], note: 'Cartoni dimenticati (prova)', correctionOf: 1 });
  assert.equal(dispatchMessage(built.action, order(s, a)), 'Correzione dell’uscita 1 registrata: DDT 128 del 11/12/2026.');
  s = act(s, built.action);
  assert.equal(order(s, a).documents.length, 2);
  // Ritiro: la targa del cliente al posto del mezzo, il mezzo scritto si ignora.
  s = newOrder(s, '8103', [['261207', 5]]); const r = lastOrder(s);
  // F6: la finestra della partenza a mano serve con lo scarico automatico spento (piano B).
  s = act(s, { type: 'carichi.update', settings: { manualUnload: true } });
  s = prepare(s, r); s = send(s, [r], 'FA'); s = issue(s, r, '45');
  const pick = dispatchAction(fields({ [`qty-${lotId(s, '261207')}`]: 5, pallets: 1, epalOut: 0, plate: 'xy 123 zz', vehicleId: vehicleId(s, 'Furgone PROVA 1') }), order(s, r), s, TODAY);
  assert.ok('action' in pick);
  assert.deepEqual(pick.action.load, { pallets: 1, epalOut: 0, epalIn: 0, plate: 'xy 123 zz' });
  s = act(s, pick.action);
  assert.equal(order(s, r).documents.at(-1)!.load!.plate, 'XY123ZZ');
  check(s);
});

test('stesso documento già partito con un altro ordine: niente carico nella seconda partenza', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 10]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 10]]); const b = lastOrder(s);
  s = emitted(s, [a, b], '140');
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 1, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  const pre = dispatchPrefill(s, order(s, b), TODAY);
  assert.equal(pre.sharedWith, a);
  const built = dispatchAction(fields({ [`qty-${lotId(s, '261205')}`]: 10, pallets: 1, epalOut: 1 }), order(s, b), s, TODAY);
  assert.ok('action' in built); assert.equal(built.action.load, undefined);
  s = act(s, built.action);
  assert.equal(order(s, b).documents.at(-1)!.doc!.shared, true);
  check(s);
});

test('tsIssueAction: numero, data e ordini dello stesso riferimento; doppione rifiutato con il messaggio esatto', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 10]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 10]]); const b = lastOrder(s);
  s = prepare(s, a); s = prepare(s, b);
  // Senza passaggio: solo questo ordine, tipo di base DDT.
  const alone = tsIssueAction(fields({ number: '128', date: TODAY }), order(s, a), s);
  assert.deepEqual(alone, { action: { type: 'ts.issue', entries: [{ orderIds: [a], kind: 'DDT', number: '128', date: TODAY }], source: 'mano' } });
  assert.deepEqual(tsIssueAction(fields({ number: ' ', date: TODAY }), order(s, a), s), { error: 'Scrivi il numero che ti ha dato TeamSystem.' });
  // Passati insieme: tutti e due, con il tipo scelto.
  s = send(s, [a, b]);
  const both = tsIssueAction(fields({ kind: 'FA', number: '45', date: TODAY }), order(s, b), s);
  assert.ok('action' in both);
  assert.deepEqual(both.action.entries, [{ orderIds: [b, a], kind: 'FA', number: '45', date: TODAY }]);
  const done = act(s, both.action);
  assert.equal(order(done, a).ts!.number, '45'); assert.equal(order(done, b).ts!.source, 'mano');
  // Un numero già usato da un altro cliente: il server lo rifiuta con il messaggio esatto.
  s = newOrder(done, '8102', [['261206', 10]]); const c = lastOrder(s); s = prepare(s, c);
  const dup = tsIssueAction(fields({ kind: 'FA', number: '045', date: TODAY }), order(s, c), s);
  assert.ok('action' in dup);
  rejects(() => act(s, dup.action), 'La fattura accompagnatoria 45 del 2026 è già registrata: Market PROVA Bianchi, ordine ' + a.slice(0, 8).toUpperCase() + ', 11/12/2026. Controlla il numero su TeamSystem.');
  const fix = fixAction('tsissue', fields({ kind: 'DDT', number: '7', date: TODAY }), c, s);
  assert.ok('action' in fix); assert.equal(fix.message, 'Documento registrato: DDT 7 del 11/12/2026');
  // «Il numero di prima non è di questo ordine (era sbagliato o è di un’altra uscita)» (casella wrongPrevious = 'si'): solo allora va al server (collaudo finale, 14/12; testo della revisione del reparto).
  const wrong = tsIssueAction(fields({ kind: 'FA', number: '46', date: TODAY, wrongPrevious: 'si' }), order(done, a), done);
  assert.ok('action' in wrong); assert.equal(wrong.action.entries[0].wrongPrevious, true);
  const kept = tsIssueAction(fields({ kind: 'FA', number: '46', date: TODAY }), order(done, a), done);
  assert.ok('action' in kept); assert.equal('wrongPrevious' in kept.action.entries[0], false);
  const after = act(done, wrong.action);
  assert.deepEqual(after.docIndex!['F|2026'], ['46'], 'il 45 sbagliato torna libero');
});

test('fixAction: le correzioni della scheda passano dal dominio con i permessi giusti', () => {
  let s = base();
  const c = customer(s, '8101');
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a);
  // Pronto «vecchio», senza la conferma del carico (F4b, caso 5): solo lì si registra ancora il lotto preso diverso.
  delete order(s, a).prepared!.confirm;
  // Lotto preso diverso sul pronto (dal 14/12/2026 solo l'amministrazione: permissions-flusso.test.ts).
  const swap = fixAction('swaplot', fields({ fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261205'), quantity: 5, reason: 'Preso dalla pedana accanto (prova)' }), a, s);
  assert.ok('action' in swap); s = act(s, swap.action);
  assert.deepEqual(order(s, a).prepared!.lines.map(l => [l.lotId, l.quantity]), [[lotId(s, '261204'), 15], [lotId(s, '261205'), 5]]);
  s = send(s, [a]); s = issue(s, a, '150');
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 2, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  // Correggi documento, lotto partito diverso, rif. del cliente.
  const doc = fixAction('docfix', fields({ exit: 1, kind: 'DDT', number: '151', date: TODAY, reason: 'Numero sbagliato (prova)', responsible: 'Ufficio PROVA' }), a, s);
  assert.ok('action' in doc); s = act(s, doc.action);
  assert.equal(order(s, a).documents.at(-1)!.reference, 'DDT 151 del 11/12/2026');
  const lot = fixAction('fixlot', fields({ exit: 1, fromLotId: lotId(s, '261205'), toLotId: lotId(s, '261204'), quantity: 5, reason: 'Visto al controllo (prova)', responsible: 'Ufficio PROVA' }), a, s);
  assert.ok('action' in lot); s = act(s, lot.action);
  assert.equal(order(s, a).documents.at(-1)!.swaps!.length, 1);
  const ref = fixAction('custref', fields({ refNumber: '4500012345', refDate: '2026-12-05' }), a, s);
  assert.ok('action' in ref); assert.equal(ref.message, 'Rif. ordine del cliente: 4500012345 del 05/12/2026'); s = act(s, ref.action);
  assert.deepEqual(order(s, a).customerRef, { number: '4500012345', date: '2026-12-05' });
  // EPAL: saldo iniziale, rese, rettifica in meno.
  const start = fixAction('epaladjust', fields({ epalKind: 'iniziale', quantity: 4, reason: 'Foglio firmato (prova)', responsible: 'Ufficio PROVA' }), c.id, s);
  assert.ok('action' in start); s = act(s, start.action);
  const back = fixAction('epalrese', fields({ quantity: 3, note: 'Riportate dall’autista (prova)' }), c.id, s);
  assert.ok('action' in back); s = act(s, back.action);
  const minus = fixAction('epaladjust', fields({ epalKind: 'rettifica', direction: 'meno', quantity: 1, reason: 'Conta al rientro (prova)', responsible: 'Ufficio PROVA' }), c.id, s);
  assert.ok('action' in minus); assert.equal((minus.action as Extract<Action, { type: 'epal.adjust' }>).delta, -1); s = act(s, minus.action);
  assert.equal(s.epal![c.id].balance, 2 + 4 - 3 - 1);
  assert.deepEqual(fixAction('docfix', fields({}), 'nessuno', s), { error: 'Ordine non trovato: ricarica la pagina.' });
  // Permessi: il laboratorio fa partenza ed EPAL rese; lotto preso diverso (dal 14/12/2026) e il resto solo l'amministrazione.
  const lab = ['order.dispatch', 'epal.return'].filter(t => canRecord('laboratorio', t));
  const admin = ['order.swapLot', 'ts.issue', 'order.docFix', 'order.fixShippedLot', 'order.customerRef', 'epal.adjust'].filter(t => !canRecord('laboratorio', t) && canRecord('amministrazione', t));
  assert.deepEqual([lab.length, admin.length], [2, 6]);
  check(s);
});

test('giro 1, punto 6: ora vera di partenza, solo informazione (non scavalca il documento)', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 10]]); const a = lastOrder(s);
  s = prepare(s, a);
  rejects(() => dispatch(s, a, { load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1'), time: '05:35' } }), TS_MISSING_TEXT, 'ts-missing');
  s = send(s, [a]); s = issue(s, a, '160');
  rejects(() => dispatch(s, a, { load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1'), time: '25:00' } }), 'Ora vera di partenza: scrivi ore e minuti, per esempio 05:35.');
  const built = dispatchAction(fields({ [`qty-${lotId(s, '261204')}`]: 10, pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1'), time: '05:35' }), order(s, a), s, TODAY);
  assert.ok('action' in built); assert.equal(built.action.load!.time, '05:35');
  s = act(s, built.action);
  assert.equal(order(s, a).documents.at(-1)!.load!.time, '05:35');
  assert.match(s.audit.at(-1)!.detail, /Ora vera di partenza 05:35\./);
  check(s);
});

test('collaudo A+B difetto 1: la partenza propone pedane, EPAL, mezzo e autista confermati al carico; diversi = avviso nella finestra e nello storico', () => {
  let s = base(); s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, 'Furgone PROVA 2'), active: false } as Action);
  s = act(s, { type: 'carichi.update', settings: { manualUnload: true } } as Action);
  const m1 = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 30], ['261205', 20]]); const a = lastOrder(s);
  const pallet = { k: 'mista', r: [[lotId(s, '261204'), 30], [lotId(s, '261205'), 20]] };
  s = act(s, { type: 'order.prepare', orderId: a, load: { pallets: [pallet], epalOut: 1, driver: 'Autista PROVA C' } } as Action);
  assert.equal(order(s, a).prepared!.loads![0].vehicleId, m1, 'unico mezzo attivo: messo dal server');
  s = issue(send(s, [a]), a, '902');
  assert.equal(order(s, a).status, 'prepared', 'scarico a mano acceso: la merce non è ancora partita');
  const pre = dispatchPrefill(s, order(s, a), TODAY);
  assert.equal(pre.vehicleId, m1, 'mezzo confermato, non «mezzo da scegliere»');
  assert.equal(pre.headText, 'Market PROVA Bianchi · consegniamo noi · Furgone PROVA 1');
  assert.equal(pre.pallets, 1); assert.equal(pre.epalOut, 1); assert.equal(pre.driver, 'Autista PROVA C');
  assert.equal(pre.palletText, '1 pedana (1 mista) · confermate al carico (v1)');
  assert.deepEqual(pre.confirmed, { pallets: 1, vehicleId: m1, v: 1 });
  const warn = 'Attenzione: partono 5 pedane, al carico ne sono state confermate 1. Se il foglio dice così, correggi le pedane (Altro › Correggi le pedane).';
  assert.equal(confirmedLoadWarning(s, pre.confirmed, 1, m1), '', 'uguali: niente');
  assert.equal(confirmedLoadWarning(s, pre.confirmed, 5, m1), warn);
  // Dall'API: 5 pedane contro 1 confermata = la partenza passa (il foglio vince) ma lo storico lo dice.
  const t = act(s, { type: 'order.dispatch', orderId: a, load: { pallets: 5, epalOut: 5, vehicleId: m1 } } as Action);
  assert.ok(t.audit.at(-1)!.detail.endsWith(warn), t.audit.at(-1)!.detail);
  check(t);
  // Uguali: nessun avviso.
  const u = act(s, { type: 'order.dispatch', orderId: a, load: { pallets: 1, epalOut: 1, vehicleId: m1 } } as Action);
  assert.doesNotMatch(u.audit.at(-1)!.detail, /Attenzione: partono/);
  // Mezzo diverso da quello confermato: lo stesso avviso, con i nomi.
  let w = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 3', plate: 'EF789GH', slots: 4, atpClass: 'FRC', atpExpiry: '2027-06' } } as Action);
  w = act(w, { type: 'order.dispatch', orderId: a, load: { pallets: 1, epalOut: 1, vehicleId: vehicleId(w, 'Furgone PROVA 3') } } as Action);
  assert.match(w.audit.at(-1)!.detail, /Attenzione: parte il Furgone PROVA 3, al carico era confermato il Furgone PROVA 1\./);
});

test('dispatchPrefill senza pedane confermate e senza piano: un solo mezzo con l’ATP valido = proposto (fatto fisso «un solo camion»)', () => {
  let s = base(); s = newOrder(s, '8101', [['261205', 10]]); const a = lastOrder(s); s = prepare(s, a);
  const pre = dispatchPrefill(s, order(s, a), TODAY);
  assert.equal(pre.vehicleId, vehicleId(s, 'Furgone PROVA 1'));
  assert.equal(pre.confirmed, undefined);
});
