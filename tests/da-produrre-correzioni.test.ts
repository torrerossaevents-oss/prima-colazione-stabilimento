/**
 * Correzioni del «da produrre» (revisione del 07/12/2026): F1 (articolo in uso con un ordine da produrre) e
 * caricamento di un archivio scritto dal programma di prima (ordine partito con una parte da produrre). Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, productReferenced, upgradeState, validateState, type Action, type Context, type State } from '../lib/domain.ts';
import { parseState } from '../lib/server/workspace.ts';

let seq = 0;
const act = (s: State, a: Action, extra: Partial<Context> = {}) => applyAction(s, a, { now: '2026-12-07T09:00:00.000Z', id: () => `id-${++seq}`, ...extra });
const product = { code: 'PROVA-21', name: 'Cornetto PROVA', kind: 'finished' as const, unit: 'CRT', unitsPerBox: 1, minStock: 0 };
/** Articolo mai prodotto (nessun lotto, nessuna lavorazione) con un ordine tutto da produrre. */
function neverProduced(): State {
  let s = act(initialState(), { type: 'product.add', product });
  s = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', waitAll: true, lines: [{ productId: s.products[0].id, quantity: 7 }] } });
  assert.deepEqual(s.orders[0].toProduce, [{ productId: s.products[0].id, quantity: 7 }]);
  assert.equal(s.lots.length + s.sessions.length, 0);
  return s;
}

test('F1 e A56-1: un ordine aperto con parte da produrre blocca codice, unità, confezionamento e tipo, senza accendere inUse', () => {
  const s = neverProduced(); const p = s.products[0];
  assert.equal(p.inUse, undefined, 'il «da produrre» non mette l’articolo in uso per sempre (A56-1)');
  const { id: _id, ...fields } = p;
  for (const change of [{ unit: 'PZ' }, { unit: 'PZ', unitsPerBox: 6 }, { kind: 'raw' as const }, { code: 'PROVA-22' }]) {
    assert.throws(() => act(s, { type: 'product.update', productId: p.id, product: { ...fields, ...change } }), /è da produrre nell’ordine aperto di Bar PROVA: .*finché l’ordine non è annullato/);
  }
  for (const change of [{ unit: 'PZ' }, { unit: 'PZ', unitsPerBox: 6 }, { kind: 'raw' as const }]) {
    assert.throws(() => act(s, { type: 'product.import', products: [{ ...fields, ...change }], mode: 'update' }), /è da produrre nell’ordine aperto/);
  }
  const renamed = act(s, { type: 'product.update', productId: p.id, product: { ...fields, name: 'Cornetto PROVA nuovo', minStock: 3 } });
  assert.equal(renamed.products[0].name, 'Cornetto PROVA nuovo', 'descrizione e scorta minima restano modificabili');
});

test('F1: archivio di prima (senza inUse) con un ordine da produrre aperto: bloccato dal vivo, il caricamento non accende inUse', () => {
  const s = neverProduced(); delete s.products[0].inUse; const p = s.products[0];
  const { id: _id, ...fields } = p;
  assert.equal(productReferenced(s, p), true, 'anche il catalogo lo vede in uso');
  assert.throws(() => act(s, { type: 'product.update', productId: p.id, product: { ...fields, unit: 'PZ' } }), /è da produrre nell’ordine aperto/);
  const up = upgradeState(s);
  assert.equal(up.products[0].inUse, undefined, 'A56-1: nessun inUse dal «da produrre»');
  assert.equal(productReferenced(up, up.products[0]), true);
  assert.deepEqual(upgradeState(up), up, 'idempotente');
  // Un ordine annullato non tiene bloccato un articolo che non ha altro.
  const closed = structuredClone(s); closed.orders[0].status = 'cancelled'; delete closed.orders[0].toProduce;
  assert.equal(productReferenced(closed, closed.products[0]), false);
  assert.equal(upgradeState(closed).products[0].inUse, undefined);
  // A56-1 punto 3: un inUse già acceso (anche dal «da produrre» di prima) resta acceso.
  const legacy = structuredClone(closed); legacy.products[0].inUse = true;
  assert.equal(upgradeState(legacy).products[0].inUse, true);
  assert.throws(() => act(legacy, { type: 'product.update', productId: p.id, product: { ...fields, unit: 'PZ' } }), /è già stato usato \(lotti, lavorazioni o un «da produrre»/);
});

test('archivio del programma di prima: ordine partito con «da produrre» → residuo annullato con nota, archivio valido, saldi invariati', () => {
  let s = act(initialState(), { type: 'product.add', product });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 18 } });
  s = act(s, { type: 'order.create', order: { customer: 'Bar PROVA', delivery: 'ritira', waitAll: false, lines: [{ productId: s.products[0].id, quantity: 30 }] } });
  // Come lo scrive f11112b: consegna delle 18 prenotate e ordine chiuso, ma la parte da produrre resta nell'ordine.
  const old = structuredClone(s); const o = old.orders[0];
  o.lines[0].shipped = o.lines[0].quantity; old.lots[0].quantity -= o.lines[0].quantity; o.status = 'dispatched'; o.closedAt = '2026-12-08T10:00:00.000Z';
  assert.throws(() => validateState(old), /ordine chiuso con una parte da produrre/);
  const up = upgradeState(old); const u = up.orders[0];
  assert.equal(u.toProduce, undefined); assert.equal(u.status, 'dispatched');
  assert.equal(u.cancelNote, 'Da produrre annullato al caricamento (ordine chiuso dal programma di prima): PROVA-21 12 CRT');
  assert.deepEqual(up.lots, old.lots, 'nessun saldo cambia');
  assert.deepEqual(u.lines, o.lines);
  validateState(up);
  assert.deepEqual(upgradeState(up), up, 'idempotente');
  // Il server lo carica (parseState) invece di rifiutare l'intero archivio.
  assert.equal(parseState(JSON.stringify(old)).orders[0].toProduce, undefined);
  // Un motivo già presente resta, la nota si aggiunge.
  const noted = structuredClone(old); noted.orders[0].cancelNote = 'Motivo PROVA';
  assert.match(upgradeState(noted).orders[0].cancelNote!, /^Motivo PROVA · Da produrre annullato/);
});
