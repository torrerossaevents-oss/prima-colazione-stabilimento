/**
 * Revisione del reparto del 17/12/2026 sulla PR #77, difetto 4: con «consegniamo noi» il mezzo (e il controllo ATP) si
 * chiede SOLO alla partenza, come su main. La conferma del carico registra le pedane senza chiedere il mezzo; il mezzo
 * proposto si mette ancora quando c'è; un mezzo scelto con l'ATP scaduto o senza scadenza è un avviso, non un rifiuto.
 * Alla partenza il controllo resta identico (vehicle-missing, atp-expired).
 *
 * Tabella entrata → uscita (base: Furgone PROVA 1 ATP fino a 03/2027, Furgone PROVA 2 ATP scaduto il 30/11/2026):
 *  1. noi, due mezzi attivi con l'ATP valido, nessun piano, conferma senza mezzo     → pronto, pedane v1 senza mezzo   (prima: vehicle-missing)
 *  2. noi, attivo solo il mezzo con ATP scaduto, senza mezzo         → pronto, avviso nel dettaglio     (prima: vehicle-missing)
 *  3. noi, scelto a mano il mezzo con ATP scaduto                    → pronto, avviso nel dettaglio     (prima: atp-expired)
 *  4. noi, un solo mezzo attivo                                      → mezzo proposto e messo           (invariato)
 *  5. noi, mezzo inesistente                                         → «Mezzo non trovato o disattivato.» (invariato)
 *  6. ritira con un nostro mezzo                                     → rifiutato                        (invariato)
 *  7. partenza senza mezzo dopo la conferma senza mezzo              → vehicle-missing                  (invariato)
 *  8. partenza con il mezzo dall'ATP scaduto                         → atp-expired                      (invariato)
 *  9. partenza con il mezzo buono                                    → partita                          (invariato)
 * 10. correzione delle pedane prima e dopo la partenza senza mezzo   → accettata                        (prima: vehicle-missing)
 * 11. pagina (buildLoad / loadBlockers): senza mezzo nessun problema, l'ATP scaduto è un avviso.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, type Action, type LoadPallet, type State } from '../lib/domain.ts';
import { allOpenLines, buildConfirm, buildLoad, emptyDraft, fillDraft, loadBlockers, loadedOf, withLoad } from '../lib/load-confirm.ts';
import { act, base, check, lastOrder, lotId, newOrder, NOW, order, rejects, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const M1 = 'Furgone PROVA 1';
const M2 = 'Furgone PROVA 2';
const P = (s: State, orderId: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.prepare', orderId, ...extra } as Action);
const pal = (s: State, k: LoadPallet['k'], ...rows: [string, number][]): LoadPallet => ({ k, r: rows.map(([code, q]) => [lotId(s, code), q]) });
const deactivate = (s: State, name: string) => act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, name), active: false } as Action);
/** Partenza vera (senza legacyDispatch), con il documento emesso. */
const depart = (s: State, orderId: string, load: Record<string, unknown>) =>
  applyAction(s, { type: 'order.dispatch', orderId, load } as Action, { now: NOW, id: (() => { let i = 0; return () => `${(++i).toString(16).padStart(8, '0')}-part`; })() });
const issued = (s: State, a: string, number: string) => { const t = send(s, [a]); return act(t, { type: 'ts.issue', entries: [{ ref: order(t, a).ts!.ref, number, date: TODAY }], source: 'mano' } as Action); };

/** Un terzo mezzo con l'ATP valido (collaudo A+B, F3): con due mezzi validi attivi e nessun piano il mezzo non si propone. */
const secondValid = (s: State) => act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 3', plate: 'EF789GH', slots: 4, atpClass: 'FRC', atpExpiry: '2027-06' } } as Action);

/** Ordine A (consegniamo noi): 00123 L261204 × 60, 00124 L261206 × 10; pedane giuste: intera 54 + mista 6 + 10. */
function orderA(): { s: State; a: string } {
  let s = base(); s = newOrder(s, '8101', [['261204', 60], ['261206', 10]]);
  return { s, a: lastOrder(s) };
}
const palletsA = (s: State) => [pal(s, 'intera', ['261204', 54]), pal(s, 'mista', ['261204', 6], ['261206', 10])];

test('1. consegniamo noi, due mezzi con l’ATP valido e nessun piano: la conferma registra le pedane senza mezzo', () => {
  const made = orderA(); const { a } = made; const s = secondValid(made.s);
  assert.equal(order(s, a).delivery, 'noi');
  const t = check(P(s, a, { load: { pallets: palletsA(s) } }));
  const v1 = order(t, a).prepared!.loads![0];
  assert.equal(order(t, a).status, 'prepared');
  assert.equal(v1.vehicleId, undefined);
  assert.deepEqual(v1.pallets, palletsA(s));
  assert.doesNotMatch(t.audit.at(-1)!.detail, /Mezzo/);
});

test('2. attivo solo il mezzo con l’ATP scaduto: nessuna proposta, pronto con l’avviso', () => {
  const made = orderA(); const { a } = made; let { s } = made; s = deactivate(s, M1);
  const t = check(P(s, a, { load: { pallets: palletsA(s) } }));
  assert.equal(order(t, a).prepared!.loads![0].vehicleId, undefined);
  assert.match(t.audit.at(-1)!.detail, /Attenzione: .*ATP del Furgone PROVA 2 scaduto il 30\/11\/2026: nessun mezzo proposto\./);
});

test('3. mezzo scelto a mano con l’ATP scaduto o senza scadenza: pronto con l’avviso; il rifiuto è alla partenza', () => {
  const { s, a } = orderA();
  const t = check(P(s, a, { load: { pallets: palletsA(s), vehicleId: vehicleId(s, M2) } }));
  assert.equal(order(t, a).prepared!.loads![0].vehicleId, vehicleId(s, M2));
  assert.match(t.audit.at(-1)!.detail, /Attenzione: .*ATP del Furgone PROVA 2 scaduto il 30\/11\/2026: alla partenza scegli un altro mezzo\./);
  const s3 = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 3', plate: 'EF789GH', slots: 4 } } as Action);
  const t3 = check(P(s3, a, { load: { pallets: palletsA(s3), vehicleId: vehicleId(s3, 'Furgone PROVA 3') } }));
  assert.match(t3.audit.at(-1)!.detail, /Attenzione: .*Manca la scadenza dell’ATP del Furgone PROVA 3: scrivila in Configurazione prima della partenza\./);
});

test('4-6. invariati: un solo mezzo = proposto; mezzo inesistente e ritira con un nostro mezzo rifiutati', () => {
  const made = orderA(); const { a } = made; let { s } = made; s = deactivate(s, M2);
  const t = P(s, a, { load: { pallets: palletsA(s) } });
  assert.equal(order(t, a).prepared!.loads![0].vehicleId, vehicleId(s, M1));
  assert.match(t.audit.at(-1)!.detail, /Mezzo Furgone PROVA 1 · AB123CD \(proposto\)\./);
  rejects(() => P(s, a, { load: { pallets: palletsA(s), vehicleId: 'mezzo-inesistente' } }), 'Mezzo non trovato o disattivato.');
  let r = base(); r = newOrder(r, '8103', [['261205', 20]]); const c = lastOrder(r);
  assert.equal(order(r, c).delivery, 'ritira');
  rejects(() => P(r, c, { load: { pallets: [pal(r, 'strati', ['261205', 20])], vehicleId: vehicleId(r, M1) } }), 'Ritira il cliente: non scegliere un nostro mezzo.');
});

test('7-9. partenza identica: senza mezzo rifiutata, ATP scaduto rifiutato, mezzo buono parte', () => {
  const made = orderA(); const { a } = made; const s0 = secondValid(made.s);
  const s = issued(P(s0, a, { load: { pallets: palletsA(s0) } }), a, '830');
  rejects(() => depart(s, a, { pallets: 2, epalOut: 2 }), 'Scegli il mezzo che parte.', 'vehicle-missing');
  rejects(() => applyAction(s, { type: 'order.dispatch', orderId: a } as Action, { now: NOW, id: () => 'x' }), 'Scegli il mezzo che parte.', 'vehicle-missing');
  rejects(() => depart(s, a, { pallets: 2, epalOut: 2, vehicleId: vehicleId(s, M2) }), 'ATP del Furgone PROVA 2 scaduto il 30/11/2026: con questo mezzo i surgelati non partono. Scegli un altro mezzo.', 'atp-expired');
  const t = check(depart(s, a, { pallets: 2, epalOut: 2, vehicleId: vehicleId(s, M1) }));
  assert.equal(order(t, a).status, 'dispatched');
  assert.equal(order(t, a).documents.at(-1)!.load!.vehicleId, vehicleId(s, M1));
});

test('10. correzione delle pedane senza mezzo: accettata prima e dopo la partenza', () => {
  const made = orderA(); const { a } = made; const s0 = secondValid(made.s);
  let s = P(s0, a, { load: { pallets: palletsA(s0) } });
  const two = [pal(s, 'strati', ['261204', 30]), pal(s, 'mista', ['261204', 30], ['261206', 10])];
  s = check(act(s, { type: 'order.palletsFix', orderId: a, load: { pallets: two }, reason: 'Pedane ricontate (prova)' } as Action));
  assert.equal(order(s, a).prepared!.loads!.at(-1)!.vehicleId, undefined);
  s = check(depart(issued(s, a, '831'), a, { pallets: 2, epalOut: 2, vehicleId: vehicleId(s, M1) }));
  s = check(act(s, { type: 'order.palletsFix', orderId: a, n: 1, load: { pallets: palletsA(s) }, reason: 'Pedane ricontate dopo (prova)' } as Action));
  assert.equal(order(s, a).documents[0].prepared!.loads!.at(-1)!.v, 3);
});

test('11. pagina: senza mezzo nessun problema e pulsante acceso; ATP scaduto = avviso', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 10]]); const a = lastOrder(s);
  const loaded = loadedOf({ lines: allOpenLines(order(s, a)) });
  const s3 = secondValid(s);
  const none = buildLoad(s3, order(s3, a), {}, loaded, TODAY);
  assert.equal(none.vehicle.mode, 'noi');
  assert.deepEqual(none.problems, []);
  assert.deepEqual(none.load, { pallets: [{ k: 'strati', r: [[lotId(s, '261204'), 10]] }], epalOut: 1 });
  const expired = buildLoad(s, order(s, a), { vehicleId: vehicleId(s, M2) }, loaded, TODAY);
  assert.deepEqual(expired.problems, []);
  assert.ok(expired.warnings.includes('ATP del Furgone PROVA 2 scaduto il 30/11/2026: alla partenza scegli un altro mezzo.'));
  const only2 = deactivate(s, M1);
  const later = buildLoad(only2, order(only2, a), {}, loaded, TODAY);
  assert.deepEqual(later.problems, []);
  assert.ok(later.warnings.includes('ATP del Furgone PROVA 2 scaduto il 30/11/2026: nessun mezzo proposto.'));
  const draft = withLoad(fillDraft(emptyDraft(), order(s, a)));
  assert.deepEqual(loadBlockers(s, order(s, a), draft, 'laboratorio', TODAY), []);
  const built = buildConfirm(s, order(s, a), draft, 'laboratorio', TODAY).built!;
  check(act(s, built.action));
});
