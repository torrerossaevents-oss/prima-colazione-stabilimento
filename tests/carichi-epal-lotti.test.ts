/**
 * Carichi 2/9 · saldo EPAL (rese e rettifiche), correzione del documento di un'uscita e lotto preso diverso, prima e dopo
 * la partenza. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { orderToProduceTotal, validateState, type State } from '../lib/domain.ts';
import { act, base, check, customer, dispatch, emitted, lotId, lastOrder, newOrder, order, prepare, rejects, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const lot = (s: State, code: string) => s.lots.find(l => l.code === code)!;

test('epal.return: il saldo può andare sotto zero; dettaglio con prima → dopo; valori e clienti controllati', () => {
  let s = base(); const c = customer(s, '8101');
  rejects(() => act(s, { type: 'epal.return', customerId: 'non-esiste', quantity: 1 }), 'Cliente non trovato.');
  for (const q of [0, 1000, 1.5]) rejects(() => act(s, { type: 'epal.return', customerId: c.id, quantity: q }), 'EPAL rese: un numero intero da 1 a 999.');
  s = act(s, { type: 'epal.return', customerId: c.id, quantity: 2, note: 'Rientro del giro (prova)' });
  assert.equal(s.epal![c.id].balance, -2, 'sotto zero: le dobbiamo noi');
  assert.equal(s.audit.at(-1)!.detail, 'EPAL rese da 8101 · Market PROVA Bianchi: 2. Saldo 0 → −2. Saldo iniziale da registrare. Nota: Rientro del giro (prova).');
  s = act(s, { type: 'epal.adjust', customerId: c.id, delta: 9, kind: 'iniziale', reason: 'Saldo firmato (prova)', responsible: 'Ufficio PROVA' });
  s = act(s, { type: 'epal.return', customerId: c.id, quantity: 2 });
  assert.equal(s.audit.at(-1)!.detail, 'EPAL rese da 8101 · Market PROVA Bianchi: 2. Saldo 7 → 5.');
  check(s);
});

test('epal.return ed epal.adjust oltre EPAL_BALANCES_MAX: rifiutati per un saldo nuovo, ammessi per uno che c’è', () => {
  const s = base(); const c = customer(s, '8101');
  const full: State = { ...s, epal: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [i ? `cliente-prova-${i}` : c.id, { balance: 1, firstAt: TODAY, lastAt: TODAY }])) };
  validateState(full);
  const other = customer(s, '8102');
  const max = 'Ci sono già 400 saldi EPAL: è il massimo. Avvisa chi segue il gestionale.';
  rejects(() => act(full, { type: 'epal.return', customerId: other.id, quantity: 1 }), max);
  rejects(() => act(full, { type: 'epal.adjust', customerId: other.id, delta: 3, kind: 'iniziale', reason: 'Saldo firmato (prova)', responsible: 'Ufficio PROVA' }), max);
  assert.equal(act(full, { type: 'epal.return', customerId: c.id, quantity: 1 }).epal![c.id].balance, 0);
});

test('epal.adjust: saldo iniziale una volta sola, rettifica diversa da zero, motivo e responsabile obbligatori', () => {
  let s = base(); const c = customer(s, '8101');
  const adjust = (extra: Record<string, unknown>) => act(s, { type: 'epal.adjust', customerId: c.id, reason: 'Conta in cella (prova)', responsible: 'Ufficio PROVA', ...extra } as never);
  rejects(() => adjust({ delta: 1, kind: 'altro' }), 'Tipo: saldo iniziale oppure rettifica.');
  for (const delta of [0, 1000, -1000, 1.5]) rejects(() => adjust({ delta, kind: 'rettifica' }), 'Rettifica: scrivi quante EPAL aggiungere o togliere (fino a 999).');
  for (const delta of [-1, 1000, 2.5]) rejects(() => adjust({ delta, kind: 'iniziale' }), 'Saldo iniziale: un numero intero da 0 a 999.');
  rejects(() => adjust({ delta: 4, kind: 'iniziale', reason: '' }), /^Motivo/);
  rejects(() => adjust({ delta: 4, kind: 'iniziale', responsible: '' }), /^Responsabile/);
  s = adjust({ delta: 4, kind: 'iniziale' });
  assert.equal(s.epal![c.id].started, true);
  assert.equal(s.audit.at(-1)!.detail, 'EPAL di 8101 · Market PROVA Bianchi: saldo iniziale firmato +4. Saldo 0 → 4. Motivo: Conta in cella (prova). Responsabile: Ufficio PROVA.');
  rejects(() => adjust({ delta: 5, kind: 'iniziale' }), 'Il saldo iniziale di Market PROVA Bianchi è già registrato: per cambiarlo usa una rettifica.');
  s = adjust({ delta: -6, kind: 'rettifica' });
  assert.equal(s.audit.at(-1)!.detail, 'EPAL di 8101 · Market PROVA Bianchi: rettifica −6. Saldo 4 → −2. Motivo: Conta in cella (prova). Responsabile: Ufficio PROVA.');
  check(s);
});

test('order.docFix: nuovo numero sull’uscita, indice aggiornato, doppioni e «già questo» rifiutati, carico invariato', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]]); const b = lastOrder(s);
  s = emitted(s, [a], '128'); s = emitted(s, [b], '130');
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 1, epalIn: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1') } }); s = dispatch(s, b);
  const fix = (extra: Record<string, unknown>) => act(s, { type: 'order.docFix', orderId: a, n: 1, doc: { kind: 'DDT', number: '131', date: TODAY }, reason: 'Numero battuto male (prova)', responsible: 'Ufficio PROVA', ...extra } as never);
  rejects(() => fix({ n: 2 }), 'Uscita 2 non trovata in questo ordine.');
  rejects(() => fix({ doc: { kind: 'DDT', number: '', date: TODAY } }), 'Scrivi il numero che ti ha dato TeamSystem.');
  rejects(() => fix({ doc: { kind: 'DDT', number: '131', date: '2026-12-12' } }), 'La data del documento non può essere dopo oggi.');
  rejects(() => fix({ doc: { kind: 'DDT', number: '128', date: TODAY } }), 'Il documento è già questo: niente da correggere.');
  rejects(() => fix({ doc: { kind: 'DDT', number: '130', date: TODAY } }), `Il DDT 130 del 2026 è già registrato: Bar PROVA Rossi, ordine ${b.slice(0, 8).toUpperCase()}, 11/12/2026. Controlla il numero su TeamSystem. Se i numeri di due uscite sono scambiati, metti prima qui un numero di appoggio che in TeamSystem non c’è, spuntando «Il numero di prima non è di questa uscita»; poi correggi l’altra uscita e infine torna qui con il numero giusto, spuntando di nuovo la casella: così il numero di appoggio torna libero.`);
  rejects(() => act({ ...s, docIndex: { 'D|2026': ['128', '130', '131'] } }, { type: 'order.docFix', orderId: a, n: 1, doc: { kind: 'DDT', number: '131', date: TODAY }, reason: 'Prova', responsible: 'Ufficio PROVA' }), 'Il DDT 131 del 2026 è già registrato: non è su nessun ordine aperto o chiuso da poco, quindi è di un ordine annullato, di un ordine archiviato o di un documento sostituito prima. Controlla il numero su TeamSystem.');
  rejects(() => fix({ reason: '' }), /^Motivo della correzione/);
  const load = structuredClone(order(s, a).documents.at(-1)!.load);
  // Senza la casella il 128 era un documento vero e resta fra i numeri usati (collaudo 3, prova tests/scheda-collaudo3.test.ts).
  assert.deepEqual(fix({}).docIndex, { 'D|2026': ['128', '130', '131'] });
  s = fix({ wrongPrevious: true });
  const doc = order(s, a).documents.at(-1)!;
  assert.equal(doc.reference, 'DDT 131 del 11/12/2026'); assert.deepEqual(doc.doc, { kind: 'DDT', number: '131', date: TODAY });
  assert.equal(order(s, a).documentRef, 'DDT 131 del 11/12/2026');
  assert.deepEqual(doc.load, load, 'carico invariato');
  assert.deepEqual(s.docIndex, { 'D|2026': ['130', '131'] }, 'il numero sbagliato esce dall’indice');
  assert.equal(s.audit.at(-1)!.detail, 'Ordine Market PROVA Bianchi, uscita 1: documento corretto da «DDT 128 del 11/12/2026» a «DDT 131 del 11/12/2026»; «DDT 128 del 11/12/2026» non è di questa uscita: torna libero. Motivo: Numero battuto male (prova). Responsabile: Ufficio PROVA. Pedane, EPAL e mezzo invariati.');
  assert.equal(s.audit.at(-1)!.moves, undefined);
  check(s);
});

test('order.docFix su un’uscita registrata con il solo riferimento libero: scrive il documento vero', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a); s = dispatch(s, a, { documentRef: 'Bolla a mano PROVA 3' });
  s = act(s, { type: 'order.docFix', orderId: a, n: 1, doc: { kind: 'FA', number: '45', date: TODAY }, reason: 'Uscita registrata col codice di prima (prova)', responsible: 'Ufficio PROVA' });
  assert.deepEqual(order(s, a).documents.at(-1)!.doc, { kind: 'FA', number: '45', date: TODAY });
  assert.deepEqual(s.docIndex, { 'F|2026': ['45'] });
  check(s);
});

test('order.swapLot: pronto e righe aggiornati, nessun movimento, due voci nel registro, rilascio da un ordine non pronto', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54]]); const a = lastOrder(s);
  // Il lotto 261205 (100) è tutto prenotato: 90 da un ordine non pronto.
  s = newOrder(s, '8102', [['261205', 90]]); const other = lastOrder(s);
  s = newOrder(s, '8102', [['261205', 10]], { deliveryAddressId: customer(s, '8102').addresses[0].id });
  const swap = (extra: Record<string, unknown>) => act(s, { type: 'order.swapLot', orderId: a, fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261205'), quantity: 20, reason: 'Pila davanti (prova)', ...extra } as never);
  rejects(() => swap({}), 'Il lotto preso diverso si registra sull’ordine pronto, prima della partenza. Dopo la partenza lo corregge l’amministrazione.');
  s = prepare(s, a);
  // Pronto «vecchio», senza la conferma del carico (F4b, caso 5): solo lì si registra ancora il lotto preso diverso.
  delete order(s, a).prepared!.confirm;
  rejects(() => swap({ toLotId: lotId(s, '261204') }), 'Scegli un lotto diverso da quello scritto.');
  rejects(() => swap({ fromLotId: lotId(s, '261206') }), 'Il lotto 261206 non è nel pronto di questo ordine.');
  rejects(() => swap({ quantity: 55 }), 'Nel pronto ci sono solo 54 CRT del lotto 261204.');
  rejects(() => swap({ toLotId: lotId(s, '261206') }), 'Il lotto 261206 è di un altro articolo: il lotto preso deve essere dello stesso articolo.');
  rejects(() => swap({ reason: '' }), /^Motivo/);
  const lotsBefore = structuredClone(s.lots); const logBefore = order(s, a).log?.length ?? 0;
  s = swap({});
  const o = order(s, a);
  assert.deepEqual(o.lines.map(l => [lot(s, '261204').id === l.lotId ? '261204' : '261205', l.quantity]), [['261204', 34], ['261205', 20]]);
  assert.deepEqual(o.prepared!.lines.map(l => [l.lotId === lotId(s, '261204') ? '261204' : '261205', l.quantity, l.open]), [['261204', 34, 34], ['261205', 20, 20]]);
  assert.deepEqual(s.lots, lotsBefore, 'giacenza fisica invariata');
  assert.equal(s.audit.at(-1)!.moves, undefined, 'nessun movimento');
  assert.equal((o.log?.length ?? 0) - logBefore, 2, 'due voci nel registro dell’ordine');
  // Regola di release: prima l'ordine più recente (10), poi il precedente (10).
  assert.equal(orderToProduceTotal(order(s, other)), 10, 'tornano «da produrre» negli ordini non pronti');
  assert.equal(orderToProduceTotal(s.orders.at(-1)!), 10);
  assert.match(s.audit.at(-1)!.detail, /^Ordine Market PROVA Bianchi: lotto preso diverso nel pronto dell’uscita 1: 00123 lotto 261205 × 20 al posto del lotto 261204\. Motivo: Pila davanti \(prova\)\. Giacenza fisica invariata\.\nOrdini: tornati «da produrre» 10 CRT di 00123 lotto 261205 nell’ordine Bar PROVA Rossi/);
  check(s);
});

test('order.swapLot: lotto prenotato da un altro ordine pronto, scaduto o senza merce: rifiutato', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261205', 100]]); const b = lastOrder(s);
  s = prepare(s, a); s = prepare(s, b);
  const swap = (to: string, quantity = 10) => act(s, { type: 'order.swapLot', orderId: a, fromLotId: lotId(s, '261204'), toLotId: lotId(s, to), quantity, reason: 'Pila davanti (prova)' });
  rejects(() => swap('261205'), 'Il lotto 261205 è prenotato dall’ordine Bar PROVA Rossi, che è pronto: registra prima la partenza oppure «Annulla pronto».');
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '251101', expiry: '2026-12-01', area: 'Cella PROVA', quantity: 30 } });
  rejects(() => swap('251101'), 'Il lotto 251101 è scaduto: non può partire.');
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261209', expiry: '2027-12-09', area: 'Cella PROVA', quantity: 5 } });
  rejects(() => swap('261209'), 'Nel gestionale il lotto 261209 ha solo 5 CRT non bloccati: controlla il lotto preso.');
  check(s);
});

test('order.fixShippedLot: movimenti ±q «dispatch», quantità dell’uscita, correzioni salvate, ordine ancora partito', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54]]); const a = lastOrder(s);
  s = emitted(s, [a], '128'); s = dispatch(s, a);
  const fix = (extra: Record<string, unknown>) => act(s, { type: 'order.fixShippedLot', orderId: a, n: 1, fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261205'), quantity: 20, reason: 'In cella hanno preso il 261205 (prova)', responsible: 'Ufficio PROVA', ...extra } as never);
  rejects(() => fix({ n: 2 }), 'Uscita 2 non trovata in questo ordine.');
  rejects(() => fix({ quantity: 60 }), 'All’uscita 1 sono partiti solo 54 CRT del lotto 261204.');
  rejects(() => fix({ toLotId: lotId(s, '261206') }), 'Il lotto 261206 è di un altro articolo: il lotto preso deve essere dello stesso articolo.');
  rejects(() => fix({ responsible: '' }), /^Responsabile/);
  s = fix({});
  const o = order(s, a); const doc = o.documents.at(-1)!;
  assert.equal(o.status, 'dispatched');
  assert.equal(lot(s, '261204').quantity, 166); assert.equal(lot(s, '261205').quantity, 80);
  assert.deepEqual(s.audit.at(-1)!.moves!.map(m => [m.delta, m.kind]), [[20, 'dispatch'], [-20, 'dispatch']]);
  assert.deepEqual(doc.quantities.map(q => [q.lotId === lotId(s, '261204') ? '261204' : '261205', q.quantity]), [['261204', 34], ['261205', 20]]);
  assert.deepEqual(o.lines.map(l => [l.lotId === lotId(s, '261204') ? '261204' : '261205', l.quantity, l.shipped]), [['261204', 34, 34], ['261205', 20, 20]]);
  assert.equal(doc.swaps!.length, 1);
  assert.equal(s.audit.at(-1)!.detail, 'Ordine Market PROVA Bianchi, uscita 1 (DDT 128 del 11/12/2026): partito il lotto 261205 al posto del lotto 261204 per 20 CRT. Giacenze: 261204 +20, 261205 −20. Motivo: In cella hanno preso il 261205 (prova). Responsabile: Ufficio PROVA.');
  check(s);
  // Al massimo 20 correzioni per documento: la 21ª è rifiutata.
  for (let i = 0; i < 19; i++) s = act(s, { type: 'order.fixShippedLot', orderId: a, n: 1, fromLotId: lotId(s, i % 2 ? '261205' : '261204'), toLotId: lotId(s, i % 2 ? '261204' : '261205'), quantity: 1, reason: 'Prova', responsible: 'Ufficio PROVA' });
  assert.equal(order(s, a).documents.at(-1)!.swaps!.length, 20);
  rejects(() => act(s, { type: 'order.fixShippedLot', orderId: a, n: 1, fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261205'), quantity: 1, reason: 'Prova', responsible: 'Ufficio PROVA' }), 'Troppe correzioni su questo documento.');
  check(s);
});

test('order.fixShippedLot: un lotto scaduto dopo la partenza era valido quel giorno', () => {
  let s = base();
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '251212', expiry: '2026-12-12', area: 'Cella PROVA', quantity: 30 } });
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '128'); s = dispatch(s, a);
  const later = '2026-12-20T09:00:00.000Z';
  s = act(s, { type: 'order.fixShippedLot', orderId: a, n: 1, fromLotId: lotId(s, '261204'), toLotId: lotId(s, '251212'), quantity: 5, reason: 'Preso il lotto vecchio (prova)', responsible: 'Ufficio PROVA' }, later);
  assert.equal(lot(s, '251212').quantity, 25);
  check(s);
});

test('giro 1, punto 2 (giro 3): il reso è un record separato nell’area scelta; NON CARICARE con quantità, riferimento e area', async () => {
  const { dayLoads } = await import('../lib/day-loads.ts');
  const { doNotLoadLines } = await import('../lib/load-sheet.ts');
  let s = base();
  const p = s.products.find(x => x.code === '00123')!;
  // Giro 3: nessuna area in più; con tre aree il reso sta in una di quelle.
  s = act(s, { type: 'lot.receive', lot: { productId: p.id, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA 2', quantity: 10 } });
  s = act(s, { type: 'lot.receive', lot: { productId: p.id, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA 3', quantity: 10 } });
  // Il reso nell'area della merce buona sta su un record suo, tutto bloccato.
  s = act(s, { type: 'lot.return', lot: { productId: p.id, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 15 }, reason: 'Consegna non riuscita (prova)', reference: 'Bar PROVA 138' });
  const back = s.lots.find(l => l.code === '261204' && l.returnRef)!;
  assert.equal(back.area, 'Cella PROVA');
  assert.equal(s.areas?.length, 3);
  assert.deepEqual([back.quantity, back.blocked, back.returnRef], [15, 15, 'Bar PROVA 138']);
  assert.equal(s.lots.find(l => l.code === '261204' && l.area === 'Cella PROVA')!.blocked, 0, 'la merce buona resta libera');
  validateState(s);
  // L'ordine prenota lo stesso lotto: la scheda dice quanti cartoni e dove sono quelli da non caricare.
  s = newOrder(s, '8101', [['261204', 9]], { date: TODAY });
  const stop = dayLoads(s, TODAY, TODAY).unassigned[0];
  assert.ok(stop.doNotLoad.includes('00123: lotto 261204 15 CRT di reso (Bar PROVA 138), pedana con il cartello RESO, area Cella PROVA'), stop.doNotLoad.join(' | '));
  assert.ok(doNotLoadLines(s, stop, TODAY).includes('00123 · LOTTO 261204 · 15 CRT DI RESO (BAR PROVA 138) · PEDANA CON IL CARTELLO RESO, AREA CELLA PROVA'));
  check(s);
});
