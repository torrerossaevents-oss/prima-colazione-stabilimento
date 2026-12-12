/**
 * «Sposta consegna» del calendario (decisione di Teo dell'11/12/2026: «creami un bel calendario dove si possono vedere gli
 * ordini per quando sono e quando consegneremo»). order.reschedule: regole, effetti e storico. Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, reservationIndex, validateState, type Action, type State } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import { rescheduleWarnings } from '../lib/calendar.ts';

let seq = 0;
const NOW = '2026-12-11T09:00:00.000Z'; // venerdì 11/12/2026, 10:00 a Roma
const TODAY = '2026-12-11';
const act = (s: State, a: Action) => applyAction(s, a, { now: NOW, id: () => `id-${++seq}`, legacyDispatch: true });
const pid = (s: State, code: string) => s.products.find(p => p.code === code)!.id;

/** 00123 con un lotto che scade il 14/12/2026 e uno lontano; un ordine consegnato da noi per sabato 12/12. */
function base(): State {
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, '00123'), code: '261105', expiry: '2026-12-14', area: 'Cella PROVA', quantity: 30 } });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, '00123'), code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 200 } });
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpExpiry: '2026-12' } });
  s = act(s, { type: 'order.create', order: { customer: 'Market Bianchi PROVA', delivery: 'noi', deliveryAddress: 'Via PROVA 1, Verona', date: '2026-12-12', lines: [{ productId: pid(s, '00123'), quantity: 60 }] } });
  return s;
}
const orderOf = (s: State) => s.orders.at(-1)!;
const move = (s: State, day: string, reason?: string) => act(s, { type: 'order.reschedule', orderId: orderOf(s).id, day, ...(reason ? { reason } : {}) });
const reject = (s: State, day: string, message: string, orderId = orderOf(s).id) => {
  const before = structuredClone(s);
  assert.throws(() => act(s, { type: 'order.reschedule', orderId, day }), (e: Error) => { assert.equal(e.message, message); return true; });
  assert.deepEqual(s, before, 'rifiutato: stato invariato');
};

test('sposta avanti e indietro (non nel passato): data consigliata nuova, dettaglio con i giorni e il motivo', () => {
  let s = base();
  s = move(s, '2026-12-18', 'Il cliente chiude per inventario');
  assert.equal(orderOf(s).date, '2026-12-18');
  assert.equal(s.audit.at(-1)!.action, 'order.reschedule');
  assert.equal(s.audit.at(-1)!.detail.split(' Attenzione')[0], 'Ordine Market Bianchi PROVA: consegna spostata da sabato 12/12/2026 a venerdì 18/12/2026. Motivo: Il cliente chiude per inventario.');
  s = move(s, TODAY);
  assert.equal(orderOf(s).date, TODAY, 'indietro fino a oggi');
  assert.match(s.audit.at(-1)!.detail, /^Ordine Market Bianchi PROVA: consegna spostata da venerdì 18\/12\/2026 a venerdì 11\/12\/2026\.$/);
  validateState(s);
});

test('rifiuti: passato, oltre 180 giorni, stesso giorno, data non valida, ordine non trovato', () => {
  const s = base();
  reject(s, '2026-12-10', 'Non puoi spostare una consegna nel passato.');
  reject(s, '2027-06-10', 'Nuovo giorno: al massimo fra 180 giorni.');
  assert.doesNotThrow(() => move(s, '2027-06-09'), '180 giorni esatti si possono');
  reject(s, '2026-12-12', 'La consegna è già sabato 12/12/2026: niente da spostare.');
  reject(s, '2026-02-30', 'Nuovo giorno di consegna: data non valida.');
  reject(s, '2026-12-15', 'Ordine non trovato.', 'non-esiste');
});

test('ordine partito e ordine annullato: rifiutati con il nome del cliente', () => {
  let s = base();
  const id = orderOf(s).id;
  s = act(s, { type: 'order.prepare', orderId: id });
  s = act(s, { type: 'order.dispatch', orderId: id, documentRef: 'DDT PROVA 1' });
  reject(s, '2026-12-15', 'L\'ordine di Market Bianchi PROVA è già partito: non si sposta.');
  let c = base();
  c = act(c, { type: 'order.cancel', orderId: orderOf(c).id });
  reject(c, '2026-12-15', 'L\'ordine di Market Bianchi PROVA è annullato: non si sposta.');
});

test('con il piano di carico: plan.day aggiornato, fermata tolta (detto nello storico), mezzo tenuto se attivo, data e piano coerenti', () => {
  let s = base();
  const vehicleId = s.vehicles![0].id;
  s = structuredClone(s); orderOf(s).plan = { day: '2026-12-14', vehicleId, stop: 2, at: NOW };
  validateState(s);
  reject(s, '2026-12-14', 'La consegna è già lunedì 14/12/2026: niente da spostare.');
  s = move(s, '2026-12-12');
  const o = orderOf(s);
  assert.deepEqual(o.plan, { day: '2026-12-12', vehicleId, at: NOW }, 'fermata tolta, mezzo attivo tenuto');
  assert.equal(o.date, o.plan!.day, 'data consigliata e giorno di carico uguali');
  assert.match(s.audit.at(-1)!.detail, /da lunedì 14\/12\/2026 a sabato 12\/12\/2026\. La fermata nel giro va rifatta in Carichi\.$/);
  // Mezzo disattivato: si toglie dal piano.
  s = act(s, { type: 'vehicle.active', vehicleId, active: false });
  s = move(s, '2026-12-13');
  assert.deepEqual(orderOf(s).plan, { day: '2026-12-13', at: NOW }, 'mezzo disattivato tolto');
  validateState(s);
});

test('ordine senza data: «Metti in un giorno»', () => {
  let s = base();
  s = act(s, { type: 'order.create', order: { customer: 'Bar PROVA Rossi', delivery: 'ritira', lines: [{ productId: pid(s, '00123'), quantity: 5 }] } });
  s = move(s, '2026-12-15');
  assert.equal(orderOf(s).date, '2026-12-15');
  assert.match(s.audit.at(-1)!.detail, /^Ordine Bar PROVA Rossi: consegna fissata a martedì 15\/12\/2026 \(prima senza data\)\./);
});

test('nessun movimento, prenotazioni e codice del foglio invariati, anche con il pronto', () => {
  let s = base();
  const id = orderOf(s).id;
  const before = { code: orderSheetCode(orderOf(s)), reserved: [...reservationIndex(s)], lines: structuredClone(orderOf(s).lines), lots: structuredClone(s.lots) };
  s = move(s, '2026-12-16');
  assert.deepEqual(s.audit.at(-1)!.moves ?? [], [], 'nessun movimento');
  assert.equal(orderSheetCode(orderOf(s)), before.code, 'codice del foglio invariato');
  assert.deepEqual([...reservationIndex(s)], before.reserved, 'prenotazioni invariate');
  assert.deepEqual(orderOf(s).lines, before.lines, 'righe invariate');
  assert.deepEqual(s.lots, before.lots, 'giacenze invariate');
  s = act(s, { type: 'order.prepare', orderId: id });
  const prepared = structuredClone(orderOf(s).prepared);
  s = move(s, '2026-12-17');
  assert.equal(orderOf(s).status, 'prepared');
  assert.deepEqual(orderOf(s).prepared, prepared, 'il pronto resta com’è');
  validateState(s);
});

test('lotto che scade prima del nuovo giorno: avviso nello storico e nel calendario, il FEFO non cambia', () => {
  let s = base();
  const lines = structuredClone(orderOf(s).lines);
  assert.ok(lines.some(l => s.lots.find(x => x.id === l.lotId)!.code === '261105'), 'il FEFO ha preso il lotto che scade il 14/12');
  assert.deepEqual(rescheduleWarnings(s, orderOf(s).id, '2026-12-15', TODAY).filter(w => w.startsWith('Il lotto')), ['Il lotto 261105 di 00123 scade il 14/12/2026, prima della consegna.']);
  assert.deepEqual(rescheduleWarnings(s, orderOf(s).id, '2026-12-14', TODAY).filter(w => w.startsWith('Il lotto')), [], 'scade il giorno stesso: va bene');
  s = move(s, '2026-12-15');
  assert.match(s.audit.at(-1)!.detail, / Attenzione: il lotto 261105 di 00123 scade il 14\/12\/2026, prima della consegna\.$/);
  assert.deepEqual(orderOf(s).lines, lines, 'righe e lotti invariati');
});

test('con il documento già emesso in TeamSystem: lo spostamento si fa e lo storico dice di avvisare l\'amministrazione', () => {
  let s = base();
  const id = orderOf(s).id;
  s = act(s, { type: 'order.prepare', orderId: id });
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [id], kind: 'DDT' }] });
  s = move(s, '2026-12-14');
  assert.doesNotMatch(s.audit.at(-1)!.detail, /già emess/, 'solo passato, senza numero: nessuna frase');
  assert.ok(!rescheduleWarnings(s, orderOf(s).id, '2026-12-15', TODAY).some(w => w.includes('già emess')), 'solo passato: nessun avviso nella finestra');
  s = act(s, { type: 'ts.issue', entries: [{ ref: orderOf(s).ts!.ref, number: '128', date: TODAY }], source: 'mano' });
  const ts = structuredClone(orderOf(s).ts);
  s = move(s, '2026-12-15', 'Il cliente chiede martedì');
  assert.match(s.audit.at(-1)!.detail, /^Ordine Market Bianchi PROVA: consegna spostata da lunedì 14\/12\/2026 a martedì 15\/12\/2026\. Motivo: Il cliente chiede martedì\./);
  assert.match(s.audit.at(-1)!.detail, / Il DDT 128 del 11\/12\/2026 è già emesso: avvisa l'amministrazione per la data del trasporto\.$/);
  // La finestra «Sposta consegna» lo dice prima di salvare, con la stessa frase dello storico.
  assert.deepEqual(rescheduleWarnings(s, orderOf(s).id, '2026-12-16', TODAY).filter(w => w.includes('già emess')), ["Il DDT 128 del 11/12/2026 è già emesso: avvisa l'amministrazione per la data del trasporto."]);
  assert.deepEqual(orderOf(s).ts, ts, 'il documento di TeamSystem resta com’è');
  // Fattura accompagnatoria: «La fattura accompagnatoria … è già emessa».
  let f = base();
  const fid = orderOf(f).id;
  f = act(f, { type: 'order.prepare', orderId: fid });
  f = act(f, { type: 'ts.send', groups: [{ orderIds: [fid], kind: 'FA' }] });
  f = act(f, { type: 'ts.issue', entries: [{ ref: orderOf(f).ts!.ref, number: '12', date: TODAY }], source: 'mano' });
  f = move(f, '2026-12-14');
  assert.match(f.audit.at(-1)!.detail, / La fattura accompagnatoria 12 del 11\/12\/2026 è già emessa: avvisa l'amministrazione per la data del trasporto\.$/);
  assert.deepEqual(rescheduleWarnings(f, orderOf(f).id, '2026-12-16', TODAY).filter(w => w.includes('già emess')), ["La fattura accompagnatoria 12 del 11/12/2026 è già emessa: avvisa l'amministrazione per la data del trasporto."]);
  validateState(s); validateState(f);
});

test('motivo facoltativo fino a 300 caratteri', () => {
  const s = base();
  assert.throws(() => move(s, '2026-12-15', 'x'.repeat(301)), /Motivo: massimo 300 caratteri\./);
  assert.doesNotThrow(() => move(s, '2026-12-15', 'x'.repeat(300)));
});

test('permessi: anche il laboratorio sposta una consegna; gruppo Ordini dello storico', () => {
  assert.equal(canRecord('laboratorio', 'order.reschedule'), true);
  assert.equal(canRecord('amministrazione', 'order.reschedule'), true);
});

test('validateState su ogni stato, anche dopo backup e ripristino (JSON)', () => {
  let s = base();
  validateState(s);
  s = move(s, '2026-12-20', 'PROVA');
  validateState(s);
  const restored = JSON.parse(JSON.stringify(s)) as State;
  validateState(restored);
  assert.deepEqual(restored.orders.at(-1)!.date, '2026-12-20');
});
