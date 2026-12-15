/**
 * Collaudo giro 1, punto 3: lista che resta «Da correggere in TeamSystem». Le voci nascono da annullamento e spostamento
 * con il documento emesso, partenza diversa dal pronto, reso con un DDT; si chiudono solo con ts.fixDone (amministrazione,
 * con motivo). Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, validateState } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import { act, base, check, dispatch, emitted, lastOrder, lotId, newOrder, order, rejects, TODAY, vehicleId } from './helpers/carichi-prova.ts';

test('annullato e spostato con il documento emesso: voce nella lista, che non sparisce a mezzanotte', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '160');
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'Il cliente ha disdetto (prova)' });
  assert.equal(s.tsFixes!.length, 1);
  assert.deepEqual([s.tsFixes![0].kind, s.tsFixes![0].orderId, s.tsFixes![0].customer], ['annullato', a, 'Market PROVA Bianchi']);
  // Collaudo 8, giro 3: il testo nomina cliente e ordine (annulledText).
  assert.equal(s.tsFixes![0].text, `Ordine annullato dopo l’emissione: annulla in TeamSystem il DDT 160 del 11/12/2026 di Market PROVA Bianchi (ordine ${a.slice(0, 8).toUpperCase()}).`);
  s = newOrder(s, '8102', [['261205', 10]]); const b = lastOrder(s);
  s = emitted(s, [b], '161');
  s = act(s, { type: 'order.reschedule', orderId: b, day: addDays(TODAY, 3) });
  assert.equal(s.tsFixes!.at(-1)!.kind, 'spostato');
  assert.equal(s.tsFixes!.at(-1)!.text, 'Consegna spostata a lunedì 14/12/2026: correggi la data del trasporto nel DDT 161 del 11/12/2026.');
  // Il giorno dopo (nessuna lettura periodica): le voci restano finché qualcuno non le chiude.
  const later = act(s, { type: 'customer.add', customer: { code: '8199', name: 'Cliente PROVA dopo', delivery: 'noi', addresses: [{ address: 'Via Dopo 1 (prova)' }] } }, '2026-12-13T09:00:00.000Z');
  assert.equal(later.tsFixes!.length, 2);
  check(s);
});

test('partenza diversa dal pronto e reso con un DDT: voci; ts.fixDone solo amministrazione e con il motivo', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54]]); const a = lastOrder(s);
  s = emitted(s, [a], '170');
  s = dispatch(s, a, { quantities: [{ lotId: lotId(s, '261204'), quantity: 50 }], note: 'Quattro rotti (prova)', load: { pallets: 1, epalOut: 1, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  const diff = s.tsFixes!.at(-1)!;
  assert.equal(diff.kind, 'partito-diverso');
  assert.equal(diff.text, 'Partito diverso dal DDT 170 del 11/12/2026 (00123 lotto 261204: 50 invece di 54): correggi il documento in TeamSystem.');
  const p = s.products.find(x => x.code === '00123')!;
  s = act(s, { type: 'lot.return', lot: { productId: p.id, code: '261204', expiry: '2027-12-04', area: '', quantity: 10 }, reason: 'Consegna non riuscita (prova)', reference: 'DDT 170' });
  assert.equal(s.tsFixes!.at(-1)!.kind, 'reso');
  assert.equal(s.tsFixes!.at(-1)!.text, 'Resi con il DDT 170 del 11/12/2026 (Market PROVA Bianchi): 10 CRT 00123 lotto 261204. Fai la nota di credito o correggi il documento in TeamSystem.');
  assert.equal(s.tsFixes!.at(-1)!.doc, 'DDT|170|2026');
  // Un reso senza documento (per esempio dal banco) non crea voci.
  const before = s.tsFixes!.length;
  s = act(s, { type: 'lot.return', lot: { productId: p.id, code: '261205', expiry: '2027-12-05', area: '', quantity: 1 }, reason: 'Cartone aperto (prova)', reference: 'Banco PROVA' });
  assert.equal(s.tsFixes!.length, before);
  // Chiusura: solo amministrazione, con il motivo.
  assert.equal(canRecord('laboratorio', 'ts.fixDone'), false); assert.equal(canRecord('amministrazione', 'ts.fixDone'), true);
  rejects(() => act(s, { type: 'ts.fixDone', fixId: diff.id, reason: '' }), 'Motivo: scrivi cosa hai corretto in TeamSystem.');
  rejects(() => act(s, { type: 'ts.fixDone', fixId: 'nessuna', reason: 'Fatto (prova)' }), 'Voce non trovata: forse è già stata chiusa. Ricarica la pagina.');
  s = act(s, { type: 'ts.fixDone', fixId: diff.id, reason: 'DDT 170 corretto a 50 (prova)' });
  assert.equal(s.tsFixes!.some(f => f.id === diff.id), false);
  assert.equal(s.audit.at(-1)!.detail, 'Da correggere in TeamSystem: chiusa la voce «Partito diverso dal DDT 170 del 11/12/2026 (00123 lotto 261204: 50 invece di 54): correggi il documento in TeamSystem.» (Market PROVA Bianchi). Motivo: DDT 170 corretto a 50 (prova).');
  validateState(s); check(s);
  // Forma controllata da validateState.
  assert.throws(() => validateState({ ...s, tsFixes: [{ id: 1 }] as never }), /Archivio non valido: da correggere in TeamSystem/);
  void order;
});

test('punto 17: «Consegna non riuscita» = reso in quarantena, EPAL rientrate e voce per la nota di credito, una volta sola', () => {
  let s = base();
  const c = s.customers!.find(x => x.code === '8101')!;
  s = act(s, { type: 'epal.adjust', customerId: c.id, delta: 5, kind: 'iniziale', reason: 'Foglio firmato (prova)', responsible: 'Ufficio PROVA' });
  s = newOrder(s, '8101', [['261204', 20], ['261205', 10]]); const a = lastOrder(s);
  s = emitted(s, [a], '180');
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 1, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  assert.equal(s.epal![c.id].balance, 6);
  rejects(() => act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: '', epalBack: true }), 'Motivo: scrivi perché la consegna non è riuscita.');
  rejects(() => act(s, { type: 'order.failedDelivery', orderId: a, n: 2, reason: 'Cliente chiuso (prova)', epalBack: true }), 'Uscita 2 non trovata in questo ordine.');
  s = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)', epalBack: true });
  const back = s.lots.filter(l => l.returnRef);
  assert.deepEqual(back.map(l => [l.code, l.area, l.quantity, l.blocked, l.returnRef]), [['261204', 'Cella PROVA', 20, 20, 'DDT 180 del 11/12/2026'], ['261205', 'Cella PROVA', 10, 10, 'DDT 180 del 11/12/2026']]);
  assert.equal(s.epal![c.id].balance, 5, 'EPAL rientrate');
  assert.equal(s.tsFixes!.at(-1)!.kind, 'non-riuscita');
  assert.equal(s.tsFixes!.at(-1)!.text, 'Consegna non riuscita con il DDT 180 del 11/12/2026 (Market PROVA Bianchi). Rientrati in tutto: 20 CRT 00123 lotto 261204; 10 CRT 00123 lotto 261205. Fai la nota di credito o annulla il documento in TeamSystem.');
  assert.equal(s.audit.at(-1)!.detail, 'Ordine Market PROVA Bianchi: consegna non riuscita dell’uscita 1 (DDT 180 del 11/12/2026). Motivo: Cliente chiuso (prova). Merce tornata in quarantena, bloccata, nell’area del lotto: 00123 lotto 261204 × 20 in Cella PROVA; 00123 lotto 261205 × 10 in Cella PROVA. EPAL tornate come prima della partenza: consegnate 1, rese 0 (saldo Market PROVA Bianchi 6 → 5). Da fare in TeamSystem: nota di credito o annullamento del documento.');
  rejects(() => act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Di nuovo (prova)' }), 'La consegna non riuscita dell’uscita 1 è già registrata.');
  validateState(s); check(s);
});
