/**
 * «Il magazziniere ha preso un altro lotto» su più righe del pronto (collaudo finale della scheda TeamSystem, 14/12/2026).
 * Ogni riga spuntata resta «Manca il lotto preso davvero» finché il suo «Lotto preso diverso» non è registrato: così la
 * scheda non dice mai «confermati dal magazzino» con il lotto proposto. Il segno sta nella riga del pronto (altLot,
 * facoltativo): lo toglie order.swapLot su tutta la riga, o su una parte con «il resto è davvero del lotto scritto»
 * (restSame, collaudo 3), e «Annulla pronto» toglie tutto il pronto. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateState, type State } from '../lib/domain.ts';
import { tsMancanze } from '../lib/ts-mancanze.ts';
import { act, base, check, lastOrder, lotId, newOrder, order, rejects } from './helpers/carichi-prova.ts';

const pending = (s: State, id: string) => tsMancanze(s, [id]).filter(m => m.dove.kind === 'lottoPreso');
const swap = (s: State, orderId: string, from: string, to: string, quantity: number) => act(s, { type: 'order.swapLot', orderId, fromLotId: lotId(s, from), toLotId: lotId(s, to), quantity, reason: 'Preso il lotto davanti (prova)' });

/** Ordine per chi ritira con due righe (00123 lotto 261204 e 00124 lotto 261206), pronto con le caselle date. */
function twoRows(alt: [boolean, boolean]): { s: State; id: string } {
  let s = base(); s = newOrder(s, '8103', [['261204', 6], ['261206', 4]]); const id = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotId(s, '261204'), quantity: 6, ...(alt[0] ? { altLot: true } : {}) }, { lotId: lotId(s, '261206'), quantity: 4, ...(alt[1] ? { altLot: true } : {}) }] });
  return { s, id };
}

test('pronto con due righe spuntate: tutte e due «Manca il lotto preso davvero», ognuna porta al suo cambio', () => {
  const { s, id } = twoRows([true, true]);
  assert.deepEqual(order(s, id).prepared!.lines.map(l => l.altLot), [true, true]);
  assert.deepEqual(pending(s, id), [
    { key: `lotto-preso:${id}:${lotId(s, '261204')}`, testo: 'Manca il lotto preso davvero al posto del lotto 261204 (00123)', dove: { kind: 'lottoPreso', orderId: id, lotId: lotId(s, '261204') } },
    { key: `lotto-preso:${id}:${lotId(s, '261206')}`, testo: 'Manca il lotto preso davvero al posto del lotto 261206 (00124)', dove: { kind: 'lottoPreso', orderId: id, lotId: lotId(s, '261206') } },
  ]);
  check(s);
});

test('il cambio registrato toglie solo la sua riga; l’altra resta finché non si registra', () => {
  let { s, id } = twoRows([true, true]);
  s = swap(s, id, '261204', '261205', 6);
  assert.deepEqual(pending(s, id).map(m => m.testo), ['Manca il lotto preso davvero al posto del lotto 261206 (00124)']);
  assert.equal(order(s, id).prepared!.lines.find(l => l.lotId === lotId(s, '261205'))!.altLot, undefined, 'la riga del lotto preso non è da cambiare');
  check(s);
  // Cambio di una parte della riga: il segno resta finché non si dice che il resto è davvero del lotto scritto (restSame,
  // collaudo 3 del 14/12; prima il cambio parziale toglieva il segno senza chiedere).
  let t = twoRows([false, true]); t.s = act(t.s, { type: 'lot.receive', lot: { productId: t.s.lots.find(l => l.code === '261206')!.productId, code: '261208', expiry: '2027-12-08', area: 'Cella PROVA', quantity: 10 } });
  const part = swap(t.s, t.id, '261206', '261208', 1);
  assert.deepEqual(pending(part, t.id).map(m => m.testo), ['Manca il lotto preso davvero al posto del lotto 261206 (00124)']);
  t.s = act(t.s, { type: 'order.swapLot', orderId: t.id, fromLotId: lotId(t.s, '261206'), toLotId: lotId(t.s, '261208'), quantity: 1, reason: 'Preso il lotto davanti (prova)', restSame: true });
  assert.deepEqual(pending(t.s, t.id), []);
  check(t.s);
});

test('nessuna casella, riga a zero o «Annulla pronto»: niente da cambiare', () => {
  let { s, id } = twoRows([false, false]);
  assert.deepEqual(pending(s, id), []);
  assert.equal(order(s, id).prepared!.lines.some(l => 'altLot' in l), false, 'senza casella nessun campo in più');
  // Riga a zero spuntata: non parte, non c'è niente da cambiare.
  s = base(); s = newOrder(s, '8103', [['261204', 6], ['261206', 4]]); id = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotId(s, '261204'), quantity: 6 }, { lotId: lotId(s, '261206'), quantity: 0, reason: 'dopo', altLot: true }] });
  assert.deepEqual(pending(s, id), []);
  const u = twoRows([true, true]);
  const back = act(u.s, { type: 'order.unprepare', orderId: u.id, reason: 'Rifatto il foglio (prova)' });
  assert.deepEqual(pending(back, u.id), []);
});

test('forma: la casella è solo sì/no; nell’archivio il segno è solo true', () => {
  let s = base(); s = newOrder(s, '8103', [['261204', 6]]); const id = lastOrder(s);
  rejects(() => act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotId(s, '261204'), quantity: 6, altLot: 'si' as never }] }), 'Righe del pronto non valide.');
  s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotId(s, '261204'), quantity: 6, altLot: true }] });
  const bad = structuredClone(s); (order(bad, id).prepared!.lines[0] as { altLot?: unknown }).altLot = 'si';
  assert.throws(() => validateState(bad), /Archivio non valido: pronto di un ordine \(lotto preso\)\./);
});
