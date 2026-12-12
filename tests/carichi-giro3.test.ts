/**
 * Collaudo giro 3 (decisione del capo-squadra del 12/12/2026): la quarantena dei resi NON è una quarta area.
 * Ogni reso è un record di lotto separato, con returnRef e tutto bloccato, in una delle aree che ci sono; nessuna strada
 * lo usa come merce buona; niente doppio conteggio con lo stesso DDT; niente rettifica sui resi. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as domain from '../lib/domain.ts';
import { allocateFefo, RETURN_DOC_REF, validateState, type State } from '../lib/domain.ts';
import { act, base, check, dispatch, emitted, lastOrder, lotId, newOrder, prepare, rejects, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const product = (s: State, code: string) => s.products.find(p => p.code === code)!;
const giveBack = (s: State, code: string, lot: string, expiry: string, quantity: number, reference = 'Banco PROVA', area = '') =>
  act(s, { type: 'lot.return', lot: { productId: product(s, code).id, code: lot, expiry, area, quantity }, reason: 'Rientro (prova)', reference });
const rows = (s: State, code: string) => s.lots.filter(l => l.code === code).map(l => [l.area, l.quantity, l.blocked, l.returnRef ?? null]);
const ADJUST_TEXT = 'È un reso in quarantena: se è buono serve «Esito del reso» (amministrazione), se no «Scarto».';
/** Ordine di 20 CRT del lotto 261204 partito con il DDT dato (Furgone PROVA 1). */
function shipped(number: string, lines: [string, number][] = [['261204', 20]]) {
  let s = base();
  s = newOrder(s, '8101', lines); const a = lastOrder(s);
  s = emitted(s, [a], number);
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 1, vehicleId: vehicleId(s, 'Furgone PROVA 1'), time: '05:40' } });
  return { s, a };
}

/* ----- 1. Resi senza area speciale ----- */

test('giro 3: niente area speciale dei resi nel dominio', () => {
  assert.equal('RETURN_AREA' in domain, false);
  assert.equal('isReturnArea' in domain, false);
});

test('giro 3: il reso va di base nell’area del lotto di partenza, record separato, tutto bloccato', () => {
  let s = base();
  s = giveBack(s, '00123', '261204', '2027-12-04', 15);
  assert.deepEqual(rows(s, '261204'), [['Cella PROVA', 200, 0, null], ['Cella PROVA', 15, 15, 'Banco PROVA']]);
  assert.deepEqual(s.areas, ['Cella PROVA']);
  check(s);
});

test('giro 3: un reso non si fonde mai con un altro reso né con la merce buona', () => {
  let s = base();
  s = giveBack(s, '00123', '261204', '2027-12-04', 5, 'Cliente PROVA A');
  s = giveBack(s, '00123', '261204', '2027-12-04', 7, 'Cliente PROVA B');
  s = act(s, { type: 'lot.receive', lot: { productId: product(s, '00123').id, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 30 } });
  assert.deepEqual(rows(s, '261204'), [['Cella PROVA', 230, 0, null], ['Cella PROVA', 5, 5, 'Cliente PROVA A'], ['Cella PROVA', 7, 7, 'Cliente PROVA B']]);
  check(s);
});

test('giro 3: con tre aree il reso sta in una di quelle; «Resi – quarantena» non è più un’area in più', () => {
  let s = base();
  const p = product(s, '00123').id;
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA 2', quantity: 10 } });
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261204', expiry: '2027-12-04', area: 'Banchina PROVA', quantity: 10 } });
  s = giveBack(s, '00123', '261204', '2027-12-04', 4, 'Banco PROVA', 'Banchina PROVA');
  assert.deepEqual(s.lots.filter(l => l.returnRef).map(l => [l.area, l.quantity, l.blocked]), [['Banchina PROVA', 4, 4]]);
  rejects(() => giveBack(s, '00123', '261204', '2027-12-04', 4, 'Banco PROVA', 'Resi – quarantena'), 'Sono previste al massimo 3 aree. Scegli una delle aree già presenti.');
  assert.equal(domain.knownAreas(s).length, 3);
  // Il limite è di nuovo quello di main: quattro aree nell'archivio non passano.
  assert.throws(() => validateState({ ...s, areas: [...s.areas!, 'Resi – quarantena'] }), /Sono previste al massimo 3 aree\./);
  check(s);
});

test('giro 3: la merce buona può stare nell’area chiamata come la vecchia quarantena (nessun nome speciale)', () => {
  let s = base();
  s = act(s, { type: 'lot.receive', lot: { productId: product(s, '00123').id, code: '261299', expiry: '2027-12-29', area: 'Resi – quarantena', quantity: 3 } });
  assert.deepEqual(rows(s, '261299'), [['Resi – quarantena', 3, 0, null]]);
});

/* ----- Tutte le strade escludono i record di reso ----- */

test('giro 3: FEFO e ordini non prendono mai un reso, nemmeno se un archivio di prima l’avesse sbloccato', () => {
  let s = base();
  // Un lotto che in magazzino non c'è: l'area va scelta.
  rejects(() => giveBack(s, '00123', '261101', '2027-11-01', 10), 'Scegli l’area del reso: il lotto 261101 non è in magazzino.');
  s = giveBack(s, '00123', '261101', '2027-11-01', 10, 'Banco PROVA', 'Cella PROVA');
  const unlocked = structuredClone(s); unlocked.lots.find(l => l.returnRef)!.blocked = 0;
  assert.deepEqual(allocateFefo(unlocked, product(s, '00123').id, 5, TODAY).lines.map(l => unlocked.lots.find(x => x.id === l.lotId)!.code), ['261204']);
  rejects(() => newOrder(unlocked, '8101', [['261101', 2]]), 'Il lotto 261101 è un reso in quarantena: non si può ordinare né caricare.');
});

test('giro 3: «lotto preso diverso» e «lotto partito diverso» rifiutano un reso', () => {
  let s = base();
  s = giveBack(s, '00123', '261204', '2027-12-04', 10);
  const retId = s.lots.find(l => l.returnRef)!.id;
  const good = s.lots.find(l => l.code === '261205')!.id;
  s = newOrder(s, '8101', [['261205', 5]]); const a = lastOrder(s);
  s = prepare(s, a);
  const unlocked = structuredClone(s); unlocked.lots.find(l => l.returnRef)!.blocked = 0;
  rejects(() => act(unlocked, { type: 'order.swapLot', orderId: a, fromLotId: good, toLotId: retId, quantity: 2, reason: 'Preso altro (prova)' }), 'Il lotto 261204 è un reso in quarantena: non si può ordinare né caricare.');
  let d = act(s, { type: 'ts.send', groups: [{ orderIds: [a], kind: 'DDT' }] });
  d = act(d, { type: 'ts.issue', entries: [{ ref: d.orders.find(o => o.id === a)!.ts!.ref, number: '151', date: TODAY }], source: 'mano' });
  d = dispatch(d, a, { load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(d, 'Furgone PROVA 1') } });
  rejects(() => act(d, { type: 'order.fixShippedLot', orderId: a, n: 1, fromLotId: good, toLotId: retId, quantity: 2, reason: 'Preso altro (prova)', responsible: 'Ufficio PROVA' }), 'Il lotto 261204 è un reso in quarantena: non si può ordinare né caricare.');
});

test('giro 3: entrata, inventario, produzione e trasferimento non fondono la merce buona nel reso', () => {
  let s = base();
  const p = product(s, '00123').id;
  s = giveBack(s, '00123', '261211', '2027-12-11', 6, 'Banco PROVA', 'Cella PROVA');
  // Produzione con carico nella stessa area e nello stesso lotto del reso.
  s = act(s, { type: 'production.start', ident: 'P1', code: '00123', operator: 'Operatore PROVA', lotCode: '261211', expiry: '2027-12-11' });
  s = act(s, { type: 'production.count', sessionId: s.sessions[0].id, cartons: 12 });
  s = act(s, { type: 'production.close', sessionId: s.sessions[0].id });
  assert.deepEqual(rows(s, '261211'), [['Cella PROVA', 6, 6, 'Banco PROVA'], ['Cella PROVA', 12, 0, null]]);
  // Trasferimento verso l'area del reso: va sul record buono.
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261211', expiry: '2027-12-11', area: 'Cella PROVA 2', quantity: 3 } });
  s = act(s, { type: 'lot.transfer', lotId: s.lots.find(l => l.code === '261211' && l.area === 'Cella PROVA 2')!.id, quantity: 3, area: 'Cella PROVA' });
  assert.deepEqual(rows(s, '261211'), [['Cella PROVA', 6, 6, 'Banco PROVA'], ['Cella PROVA', 15, 0, null], ['Cella PROVA 2', 0, 0, null]]);
  check(s);
});

test('giro 3: l’inventario da Excel non scrive mai nel record del reso', () => {
  let s = base();
  s = giveBack(s, '00124', '261299', '2027-12-29', 4, 'Banco PROVA', 'Cella PROVA');
  s = act(s, { type: 'inventory.import', file: 'inventario-prova.xlsx', responsible: 'Ufficio PROVA', counted: true, rows: [{ row: 2, code: '00124', lot: '261299', expiry: '2027-12-29', area: 'Cella PROVA', quantity: 9, loadExisting: true }] });
  assert.deepEqual(rows(s, '261299'), [['Cella PROVA', 4, 4, 'Banco PROVA'], ['Cella PROVA', 9, 0, null]]);
  check(s);
});

/* ----- «Sposta» e «Scarto» sono le sole uscite; niente rettifica ----- */

test('giro 3: «Sposta» porta il reso buono sulla merce buona, anche nella stessa area; il blocco non scende', () => {
  let s = base();
  s = giveBack(s, '00123', '261204', '2027-12-04', 10);
  const ret = s.lots.find(l => l.returnRef)!;
  rejects(() => act(s, { type: 'lot.block', lotId: ret.id, blocked: 0 }), 'È un reso in quarantena: il blocco non si toglie. Se è buono serve «Esito del reso» (amministrazione), se no «Scarto».');
  // Giro 4: il rilascio è «Esito del reso» (lot.returnRelease), solo amministrazione.
  s = act(s, { type: 'lot.returnRelease', lotId: ret.id, quantity: 4, area: 'Cella PROVA', reason: 'Controllato, integro (prova)', responsible: 'Qualità PROVA' });
  assert.deepEqual(rows(s, '261204'), [['Cella PROVA', 204, 0, null], ['Cella PROVA', 6, 6, 'Banco PROVA']]);
  assert.match(s.audit.at(-1)!.detail, /^Esito del reso: rientro in cella\. 4 CRT · 00123 · lotto 261204 da Cella PROVA a Cella PROVA, ora libero\. Reso: Banco PROVA\./);
  s = act(s, { type: 'lot.scrap', lotId: ret.id, quantity: 6, fromBlocked: true, reason: 'Rotto (prova)', responsible: 'Qualità PROVA' });
  assert.deepEqual(rows(s, '261204'), [['Cella PROVA', 204, 0, null], ['Cella PROVA', 0, 0, 'Banco PROVA']]);
  check(s);
});

test('giro 3: la rettifica su un reso è rifiutata, in più e in meno', () => {
  let s = base();
  s = giveBack(s, '00123', '261204', '2027-12-04', 10);
  const ret = s.lots.find(l => l.returnRef)!;
  rejects(() => act(s, { type: 'lot.adjust', lotId: ret.id, delta: 1, reason: 'Trovato uno in più (prova)', responsible: 'Ufficio PROVA' }), ADJUST_TEXT);
  rejects(() => act(s, { type: 'lot.adjust', lotId: ret.id, delta: -1, reason: 'Uno in meno (prova)', responsible: 'Ufficio PROVA' }), ADJUST_TEXT);
  rejects(() => act(s, { type: 'lot.consume', lotId: ret.id, quantity: 1, reason: 'Assaggio (prova)', responsible: 'Ufficio PROVA' }), ADJUST_TEXT);
});

/* ----- 2. Niente doppio conteggio con lo stesso DDT ----- */

test('giro 3 (giro 4): un reso con il DDT, poi la consegna non riuscita dello stesso DDT mette in quarantena solo il resto', () => {
  let { s, a } = shipped('140');
  s = giveBack(s, '00123', '261204', '2027-12-04', 15, 'DDT 140');
  const failed = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)' });
  assert.deepEqual(failed.lots.filter(l => l.returnRef).map(l => [l.quantity, l.blocked]), [[15, 15], [5, 5]]);
  // Il resto con un altro reso: fino ai 20 partiti, non oltre.
  s = giveBack(s, '00123', '261204', '2027-12-04', 5, 'ddt nr 140');
  assert.deepEqual(s.lots.filter(l => l.returnRef).map(l => [l.area, l.quantity, l.blocked, l.returnRef]), [['Cella PROVA', 15, 15, 'DDT 140'], ['Cella PROVA', 5, 5, 'ddt nr 140']]);
  rejects(() => giveBack(s, '00123', '261204', '2027-12-04', 1, 'DDT-140'), 'Con il DDT 140 sono partiti 20 CRT del lotto 261204 e ne sono già tornati 20: il reso non può superarli. Controlla quantità, lotto e riferimento.');
  assert.equal(s.tsFixes!.filter(f => f.kind === 'reso').length, 1, 'una voce per documento (giro 4)');
  check(s); check(failed);
});

test('giro 3: dopo la consegna non riuscita un reso con quel DDT è rifiutato', () => {
  let { s, a } = shipped('141');
  s = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)', epalBack: true });
  rejects(() => giveBack(s, '00123', '261204', '2027-12-04', 15, 'DDT 141 del 11/12/2026'), 'Per il DDT 141 è già registrata la consegna non riuscita: il lotto 261204 è già in quarantena.');
  rejects(() => giveBack(s, '00123', '261204', '2027-12-04', 15, 'DDT141'), 'Per il DDT 141 è già registrata la consegna non riuscita: il lotto 261204 è già in quarantena.');
  assert.equal(s.tsFixes!.filter(f => f.text.includes('141')).length, 1, 'una sola voce «Da correggere» per il documento');
  check(s);
});

test('giro 3: un reso di un lotto che non è partito con quel DDT è rifiutato', () => {
  const { s } = shipped('142');
  rejects(() => giveBack(s, '00123', '261205', '2027-12-05', 2, 'DDT 142'), 'Il lotto 261205 non è partito con il DDT 142: controlla lotto e riferimento.');
});

test('giro 3 (giro 4): un DDT che il gestionale non conosce è rifiutato', () => {
  rejects(() => giveBack(base(), '00123', '261204', '2027-12-04', 30, 'DDT 999'), 'Il DDT 999 non risulta: controlla il numero.');
});

test('giro 3: la consegna non riuscita mette la merce nell’area del lotto partito, un record per lotto, mai fuso', () => {
  let { s, a } = shipped('143', [['261204', 20], ['261205', 10]]);
  s = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)' });
  assert.deepEqual(s.lots.filter(l => l.returnRef).map(l => [l.code, l.area, l.quantity, l.blocked, l.returnRef]), [['261204', 'Cella PROVA', 20, 20, 'DDT 143 del 11/12/2026'], ['261205', 'Cella PROVA', 10, 10, 'DDT 143 del 11/12/2026']]);
  assert.deepEqual(s.areas, ['Cella PROVA']);
  assert.match(s.audit.at(-1)!.detail, /Merce tornata in quarantena, bloccata, nell’area del lotto: 00123 lotto 261204 × 20 in Cella PROVA; 00123 lotto 261205 × 10 in Cella PROVA\./);
  check(s);
});

/* ----- 6. Riferimenti e NON CARICARE ----- */

test('giro 3: RETURN_DOC_REF riconosce DDT-140, ddt nr 5, FA/12 e Fatt. 12', () => {
  for (const ref of ['DDT-140', 'ddt nr 5', 'FA/12', 'Fatt. 12', 'DDT 140', 'D.D.T. 40', 'FT 12', 'Bolla 7', 'fattura n. 5', 'DDT n° 8', 'Fattura accompagnatoria 45 del 11/12/2026']) assert.ok(RETURN_DOC_REF.test(ref), ref);
  for (const ref of ['Banco PROVA', 'FAX', 'Cliente PROVA', 'Fattorino']) assert.equal(RETURN_DOC_REF.test(ref), false, ref);
});

test('giro 3: NON CARICARE dice quantità e riferimento del reso', async () => {
  const { dayLoads } = await import('../lib/day-loads.ts');
  const { doNotLoadLines } = await import('../lib/load-sheet.ts');
  let s = base();
  s = giveBack(s, '00123', '261204', '2027-12-04', 15, 'Banco PROVA 138');
  s = newOrder(s, '8101', [['261204', 9]], { date: TODAY });
  const stop = dayLoads(s, TODAY, TODAY).unassigned[0];
  assert.ok(stop.doNotLoad.includes('00123: lotto 261204 15 CRT di reso (Banco PROVA 138), pedana con il cartello RESO, area Cella PROVA'), stop.doNotLoad.join(' | '));
  assert.ok(doNotLoadLines(s, stop, TODAY).includes('00123 · LOTTO 261204 · 15 CRT DI RESO (BANCO PROVA 138) · PEDANA CON IL CARTELLO RESO, AREA CELLA PROVA'), doNotLoadLines(s, stop, TODAY).join(' | '));
});

test('giro 3: il lotto del reso resta lo stesso dell’ordine (stesso codice) ma l’ordine prende la merce buona', () => {
  let s = base();
  s = giveBack(s, '00123', '261204', '2027-12-04', 15);
  s = newOrder(s, '8101', [['261204', 9]]);
  const lines = s.orders.at(-1)!.lines;
  assert.equal(s.lots.find(l => l.id === lines[0].lotId)!.returnRef, undefined);
  assert.equal(lines[0].lotId, lotId(s, '261204'));
});
