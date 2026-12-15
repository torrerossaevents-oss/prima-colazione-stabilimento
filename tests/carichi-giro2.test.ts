/**
 * Collaudo giro 2: resi separati dalla merce buona (punto 4), «Da correggere in TeamSystem» che nascono sempre (punto 6),
 * consegna non riuscita (punto 7), partenza senza mezzo o senza documento (punto 8), mezzo senza ATP (punto 5).
 * Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, allocateFefo, TS_FIXES_MAX, TS_FIXES_WARN, validateState, type State } from '../lib/domain.ts';
import { act, base, check, dispatch, emitted, issue, lastOrder, lotId, newOrder, order, prepare, rejects, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const product = (s: State, code: string) => s.products.find(p => p.code === code)!;
const giveBack = (s: State, code: string, lot: string, expiry: string, quantity: number, reference = 'Banco PROVA', area = '') =>
  act(s, { type: 'lot.return', lot: { productId: product(s, code).id, code: lot, expiry, area, quantity }, reason: 'Rientro (prova)', reference });

/* ----- Punto 4: resi mai mescolati con la merce buona (dal giro 3 senza area speciale: tests/carichi-giro3.test.ts) ----- */

test('punto 4: il reso è un record suo, tutto bloccato, nell’area scelta', () => {
  let s = base();
  s = giveBack(s, '00123', '261299', '2027-12-29', 10, 'Banco PROVA', 'Cella PROVA');
  const r = s.lots.filter(l => l.code === '261299');
  assert.deepEqual(r.map(l => [l.area, l.quantity, l.blocked, l.returnRef]), [['Cella PROVA', 10, 10, 'Banco PROVA']]);
  check(s);
});

test('punto 4: un carico buono dello stesso lotto non si unisce al record del reso', () => {
  let s = base();
  s = giveBack(s, '00123', '261299', '2027-12-29', 10, 'Banco PROVA', 'Cella PROVA');
  s = act(s, { type: 'lot.receive', lot: { productId: product(s, '00123').id, code: '261299', expiry: '2027-12-29', area: 'Cella PROVA', quantity: 30 } });
  const rows = s.lots.filter(l => l.code === '261299').map(l => [l.area, l.quantity, l.blocked, l.returnRef ?? null]);
  assert.deepEqual(rows, [['Cella PROVA', 10, 10, 'Banco PROVA'], ['Cella PROVA', 30, 0, null]]);
  check(s);
});

test('punto 4: il reso resta bloccato; il rientro vuole motivo e responsabile e va su un record buono', () => {
  let s = base();
  s = giveBack(s, '00123', '261299', '2027-12-29', 10, 'Banco PROVA', 'Cella PROVA');
  const ret = s.lots.find(l => l.returnRef)!;
  rejects(() => act(s, { type: 'lot.block', lotId: ret.id, blocked: 0 }), 'È un reso in quarantena: il blocco non si toglie. Se è buono serve «Esito del reso» (amministrazione), se no «Scarto».');
  // Giro 4: il rientro è «Esito del reso» (lot.returnRelease, solo amministrazione).
  rejects(() => act(s, { type: 'lot.returnRelease', lotId: ret.id, quantity: 4, area: 'Cella PROVA' } as never), 'Motivo del rientro in cella: inserisci un valore valido (massimo 300 caratteri).');
  rejects(() => act(s, { type: 'lot.returnRelease', lotId: ret.id, quantity: 11, area: 'Cella PROVA', reason: 'Controllato (prova)', responsible: 'Qualità PROVA' }), 'Puoi rimettere in cella al massimo la quantità bloccata del reso.');
  s = act(s, { type: 'lot.returnRelease', lotId: ret.id, quantity: 4, area: 'Cella PROVA', reason: 'Controllato, integro (prova)', responsible: 'Qualità PROVA' });
  const rows = s.lots.filter(l => l.code === '261299').map(l => [l.area, l.quantity, l.blocked, l.returnRef ?? null]);
  assert.deepEqual(rows, [['Cella PROVA', 6, 6, 'Banco PROVA'], ['Cella PROVA', 4, 0, null]]);
  assert.match(s.audit.at(-1)!.detail, /^Esito del reso: rientro in cella\. 4 CRT · 00123 · lotto 261299 da Cella PROVA a Cella PROVA, ora libero\. Reso: Banco PROVA\. Motivo: Controllato, integro \(prova\)\. Responsabile: Qualità PROVA\./);
  check(s);
});

test('punto 4: il FEFO non prenota mai dal reso, anche con un lotto più vecchio', () => {
  let s = base();
  s = giveBack(s, '00123', '261101', '2027-11-01', 10, 'Banco PROVA', 'Cella PROVA');
  // Anche se un archivio di prima lo avesse sbloccato: il FEFO lo salta.
  const unlocked = structuredClone(s); unlocked.lots.find(l => l.returnRef)!.blocked = 0;
  const pick = allocateFefo(unlocked, product(s, '00123').id, 5, TODAY);
  assert.deepEqual(pick.lines.map(l => unlocked.lots.find(x => x.id === l.lotId)!.code), ['261204']);
});

/* ----- Punto 6: «Da correggere in TeamSystem» ----- */

test('punto 6: riferimenti del reso con un documento: FT 12, DDT138, D.D.T., Bolla, fattura n.', () => {
  // Giro 4: il documento deve essere partito dal gestionale (un numero mai emesso è rifiutato).
  const shippedAs = (kind: 'DDT' | 'FA', number: string) => {
    let s = base();
    s = newOrder(s, '8101', [['261204', 5]]); const a = lastOrder(s);
    s = prepare(s, a); s = send(s, [a], kind); s = issue(s, a, number);
    return dispatch(s, a, { load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  };
  for (const [reference, kind, number] of [['FT 12', 'FA', '12'], ['DDT138', 'DDT', '138'], ['D.D.T. 40', 'DDT', '40'], ['Bolla 7', 'DDT', '7'], ['fattura n. 5', 'FA', '5'], ['FA 3', 'FA', '3']] as const) {
    const s = giveBack(shippedAs(kind, number), '00123', '261204', '2027-12-04', 1, reference);
    assert.equal(s.tsFixes?.at(-1)?.kind, 'reso', reference);
  }
  for (const reference of ['Banco PROVA', 'Cliente PROVA', 'FAX']) assert.equal(giveBack(base(), '00123', '261204', '2027-12-04', 1, reference).tsFixes, undefined, reference);
});

test('punto 6: «Annulla il passaggio» dopo l’emissione crea la voce', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '190');
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Sbagliato cliente (prova)' });
  assert.equal(s.tsFixes!.at(-1)!.kind, 'annullato');
  // Collaudo 8, giro 3: il testo nomina cliente e ordine (annulledText).
  assert.equal(s.tsFixes!.at(-1)!.text, `Passaggio a TeamSystem annullato dopo l’emissione: annulla in TeamSystem il DDT 190 del 11/12/2026 di Market PROVA Bianchi (ordine ${a.slice(0, 8).toUpperCase()}).`);
  check(s);
});

test('punto 6: ordine annullato dopo il passaggio ma prima del numero: voce «controlla se il documento è già fatto»', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = prepare(s, a); s = send(s, [a]);
  const ref = order(s, a).ts!.ref;
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'Disdetto (prova)' });
  assert.equal(s.tsFixes!.at(-1)!.kind, 'annullato');
  assert.equal(s.tsFixes!.at(-1)!.text, `Ordine annullato dopo il passaggio a TeamSystem (rif. ${ref}), numero non registrato: controlla se il documento è già fatto in TeamSystem e, se c’è, annullalo.`);
  check(s);
});

test('punto 6: spostare due volte la consegna lascia una voce sola, con l’ultimo giorno', () => {
  let s = base();
  s = newOrder(s, '8102', [['261205', 10]]); const b = lastOrder(s);
  s = emitted(s, [b], '161');
  s = act(s, { type: 'order.reschedule', orderId: b, day: addDays(TODAY, 3) });
  s = act(s, { type: 'order.reschedule', orderId: b, day: addDays(TODAY, 4) });
  const moved = s.tsFixes!.filter(f => f.kind === 'spostato' && f.orderId === b);
  assert.equal(moved.length, 1);
  assert.equal(moved[0].text, 'Consegna spostata a martedì 15/12/2026: correggi la data del trasporto nel DDT 161 del 11/12/2026.');
  check(s);
});

test('punto 6: oltre il tetto la voce più vecchia esce con una riga nello storico; avviso da 200 voci', () => {
  let s = base();
  s.tsFixes = Array.from({ length: TS_FIXES_MAX }, (_, i) => ({ id: `fix-${i}`, at: '2026-12-01T08:00:00.000Z', kind: 'reso' as const, text: `Voce PROVA ${i}` }));
  validateState(s);
  s = newOrder(s, '8101', [['261204', 5]]); const a = lastOrder(s);
  s = emitted(s, [a], '501');
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  s = giveBack(s, '00123', '261204', '2027-12-04', 1, 'DDT 501');
  assert.equal(s.tsFixes!.length, TS_FIXES_MAX);
  assert.equal(s.tsFixes![0].id, 'fix-1');
  assert.match(s.audit.at(-1)!.detail, /Lista «Da correggere in TeamSystem» piena \(300 voci\): è uscita la voce più vecchia, ancora aperta: «Voce PROVA 0»\. Controllala in TeamSystem\./);
  assert.equal(TS_FIXES_WARN, 200);
});

/* ----- Punto 7: consegna non riuscita ----- */

test('punto 7: con EPAL rese alla partenza il saldo torna a quello di prima', () => {
  let s = base();
  const c = s.customers!.find(x => x.code === '8101')!;
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '182');
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 2, epalIn: 2, vehicleId: vehicleId(s, 'Furgone PROVA 1') } });
  assert.equal(s.epal![c.id].balance, 0);
  s = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)', epalBack: true });
  assert.equal(s.epal![c.id].balance, 0);
  assert.match(s.audit.at(-1)!.detail, /EPAL tornate come prima della partenza: consegnate 2, rese 2 \(saldo Market PROVA Bianchi 0 → 0\)\./);
  check(s);
});

test('punto 7: su un ritiro del cliente la consegna non riuscita non si registra', () => {
  let s = base();
  s = newOrder(s, '8103', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '183');
  // F6: chi ritira parte da solo al numero del documento (scarico automatico).
  assert.equal(order(s, a).status, 'dispatched');
  rejects(() => act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Non è venuto (prova)' }), 'Il cliente ha ritirato: usa «Reso» se riporta la merce.');
});

/* ----- Punto 8: partenza senza mezzo o senza documento ----- */

test('punto 8: «consegniamo noi» senza il blocco del carico è rifiutata; il riferimento libero senza TeamSystem anche', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '184');
  rejects(() => act(s, { type: 'order.dispatch', orderId: a }), 'Scegli il mezzo che parte.', 'vehicle-missing');
  s = newOrder(s, '8102', [['261205', 10]]); const b = lastOrder(s);
  s = prepare(s, b);
  rejects(() => act(s, { type: 'order.dispatch', orderId: b, documentRef: 'DDT 999 PROVA', load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1') } }), /prima l’amministrazione deve emettere il documento in TeamSystem/, 'ts-missing');
  // Chi ritira: il mezzo non serve.
  s = newOrder(s, '8103', [['261205', 5]]); const c = lastOrder(s);
  s = emitted(s, [c], '185');
  // F6: parte da solo al numero del documento, senza mezzo.
  assert.equal(order(s, c).status, 'dispatched');
  check(s);
});

/* ----- Punto 5: mezzo senza ATP ----- */

test('punto 5: un mezzo nuovo senza ATP è accettato, con l’avviso che prima di usarlo serve l’ATP', () => {
  let s = base();
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA affitto', plate: 'ZZ999ZZ', slots: 4 } });
  assert.match(s.audit.at(-1)!.detail, /Prima di usarlo serve l’ATP: scrivi classe e scadenza, senza non parte\./);
  void issue;
});

/* ----- Punto 13: risposte 409 e duplicate senza contare l'archivio ----- */

test('punto 13: la risposta a un duplicato e a un 409 non conta l’archivio; la stessa riga si rilegge senza rifare i controlli', async () => {
  const { sqliteDb } = await import('./helpers/d1.ts');
  const { commit, readWorkspace } = await import('../lib/server/workspace.ts');
  const t = await sqliteDb();
  try {
    const add = { type: 'product.add', product: { code: 'P-PROVA', name: 'Articolo PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } } as const;
    const first = await commit(t.db, { action: add, expectedVersion: 0, requestId: 'richiesta-prova-1', actor: 'Ufficio PROVA' });
    assert.equal(first.ok, true);
    const again = await commit(t.db, { action: add, expectedVersion: 0, requestId: 'richiesta-prova-1', actor: 'Ufficio PROVA' }) as Record<string, unknown>;
    assert.equal(again.duplicate, true); assert.equal('archive' in again, false);
    const stale = await commit(t.db, { action: { ...add, product: { ...add.product, code: 'P-PROVA-2' } }, expectedVersion: 0, requestId: 'richiesta-prova-2', actor: 'Ufficio PROVA' }) as Record<string, unknown>;
    assert.equal(stale.status, 409); assert.equal('archive' in stale, false);
    // Lettura normale: i conteggi ci sono; due letture della stessa riga danno lo stesso stato.
    const a = await readWorkspace(t.db); const b = await readWorkspace(t.db, { counts: false });
    assert.ok(a.archive); assert.deepEqual(a.state, b.state);
  } finally { await t.close(); }
});
