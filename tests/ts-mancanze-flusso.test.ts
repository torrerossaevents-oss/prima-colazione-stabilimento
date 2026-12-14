/**
 * Flusso completo, pezzo F1b (progetto v4 + correzioni v4.1 punto 4): le mancanze della scheda TeamSystem conoscono la
 * conferma del carico. Tre voci nuove, sempre etichette calcolate che non bloccano «Copia» né ts.send:
 * - «Manca la conferma del carico» per un pronto senza prepared.confirm (pronti di prima);
 * - «Da chiarire» per un ordine con order.unclear (sparisce con la conferma);
 * - «Scarto non registrato» per un cartone rotto deciso e non ancora scartato; con il «da decidere» del laboratorio
 *   «Scarto da registrare dall’amministrazione». Sparisce dopo lot.scrap con brokenOf, anche dopo la partenza.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { type Action, type State } from '../lib/domain.ts';
import { tsMancanze } from '../lib/ts-mancanze.ts';
import { trialVat } from '../lib/trial.ts';
import { act, base, customer, dispatch, lastOrder, lotId, newOrder, NOW, order, prepare, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

/** Cliente 8101 completo, impostazioni a posto: le sole mancanze sono quelle della prova. */
function complete(s: State): State {
  const c = customer(s, '8101');
  s = act(s, { type: 'customer.update', customerId: c.id, customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', vatNumber: trialVat('9000000077'), legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', addresses: c.addresses.map(a => ({ id: a.id, ...(a.label ? { label: a.label } : {}), address: a.address })) } });
  return act(s, { type: 'carichi.update', settings: { tsCustomerCode: true } });
}
/** A (Market, 8101) 00123 lotto 261204 × 40 con il mezzo nel piano; B (Bar) ne prende 160: libero 0. */
function setup(): { s: State; a: string; b: string } {
  let s = complete(base()); s = newOrder(s, '8101', [['261204', 40]]); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: vehicleId(s, 'Furgone PROVA 1'), stop: 1 }] });
  s = newOrder(s, '8102', [['261204', 160]]);
  return { s, a, b: lastOrder(s) };
}
const P = (s: State, orderId: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.prepare', orderId, ...extra } as Action);
const reduced = (s: State) => [{ lotId: lotId(s, '261204'), quantity: 39, reason: 'altro', note: 'cartone rotto' }];
const scrap = (s: State, brokenOf: Record<string, unknown>) =>
  act(s, { type: 'lot.scrap', lotId: lotId(s, '261204'), quantity: 1, fromBlocked: false, reason: 'Cartone rotto (prova)', responsible: 'Ufficio PROVA', brokenOf } as Action);
const issueAndGo = (s: State, a: string) => {
  s = send(s, [a]);
  s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '812', date: TODAY }], source: 'mano' });
  return dispatch(s, a);
};

test('pronto confermato da questa versione: nessuna mancanza nuova', () => {
  const { s: s0, a } = setup();
  const s = prepare(s0, a);
  assert.ok(order(s, a).prepared!.confirm, 'ogni pronto salvato è la conferma');
  assert.deepEqual(tsMancanze(s, [a]), []);
});

test('pronto di prima, senza conferma: mancanza «conferma» che porta alla conferma del carico', () => {
  const { s: s0, a } = setup();
  const s = structuredClone(prepare(s0, a)); delete order(s, a).prepared!.confirm;
  assert.deepEqual(tsMancanze(s, [a]), [{ key: `conferma:${a}`, testo: 'Manca la conferma del carico di Market PROVA Bianchi', dove: { kind: 'conferma', orderId: a } }]);
  // Pronto di prima ancora più vecchio: nessun prepared.
  const old = structuredClone(s); delete order(old, a).prepared;
  assert.deepEqual(tsMancanze(old, [a]).map(m => m.key), [`conferma:${a}`]);
  // Su un ordine non pronto la conferma non manca: c'è ancora da fare il pronto.
  assert.deepEqual(tsMancanze(s0, [a]), []);
});

test('«da chiarire» fra le mancanze, con la riga del foglio; la conferma la toglie', () => {
  const { s: s0, a } = setup();
  const s = act(s0, { type: 'order.unclear', orderId: a, note: 'Lotto illeggibile PROVA', row: 2 } as Action);
  assert.deepEqual(tsMancanze(s, [a]), [{ key: `chiarire:${a}`, testo: 'Da chiarire: riga R2 di Market PROVA Bianchi (Lotto illeggibile PROVA)', dove: { kind: 'conferma', orderId: a } }]);
  const noRow = act(s0, { type: 'order.unclear', orderId: a, note: 'Cartoni non leggibili PROVA' } as Action);
  assert.equal(tsMancanze(noRow, [a])[0].testo, 'Da chiarire: ordine di Market PROVA Bianchi (Cartoni non leggibili PROVA)');
  assert.deepEqual(tsMancanze(prepare(s, a), [a]), [], 'la conferma toglie «da chiarire»');
});

test('cartone rotto deciso: «Scarto non registrato» finché non c’è lo scarto con brokenOf; non ferma ts.send', () => {
  const { s: s0, a, b } = setup();
  const s = P(s0, a, { lines: reduced(s0), broken: [{ lotId: lotId(s0, '261204'), quantity: 1, later: false }] });
  const L = lotId(s, '261204');
  assert.deepEqual(tsMancanze(s, [a]), [{ key: `scarto:${a}:1:${L}`, testo: 'Scarto non registrato: 00123 lotto 261204 × 1 (cartone rotto)', dove: { kind: 'scarto', orderId: a, n: 1, lotId: L } }]);
  assert.deepEqual(tsMancanze(s, [b]).filter(m => m.key.startsWith('scarto:')), [], 'gli altri ordini non hanno la voce');
  const sent = send(s, [a]);
  assert.ok(order(sent, a).ts?.sentAt, 'la mancanza non blocca il passaggio a TeamSystem');
  assert.deepEqual(tsMancanze(scrap(s, { orderId: a, n: 1 }), [a]), [], 'sparisce dopo lo scarto');
});

test('cartone rotto con «lo vuole dopo»: sparisce con lo scarto; senza scarto resta anche dopo la partenza', () => {
  const { s: s0, a } = setup();
  const s = P(s0, a, { lines: reduced(s0), broken: [{ lotId: lotId(s0, '261204'), quantity: 1, later: true }] });
  const voce = (x: State) => tsMancanze(x, [a]).filter(m => m.key.startsWith('scarto:')).map(m => m.testo);
  assert.deepEqual(voce(s), ['Scarto non registrato: 00123 lotto 261204 × 1 (cartone rotto)']);
  assert.deepEqual(voce(issueAndGo(scrap(s, { orderId: a, n: 1 }), a)), [], 'scarto prima della partenza: niente');
  const gone = issueAndGo(s, a);
  assert.equal(order(gone, a).status, 'partial');
  assert.deepEqual(voce(gone), ['Scarto non registrato: 00123 lotto 261204 × 1 (cartone rotto)'], 'la voce resta sull’uscita partita');
});

test('caso 23b: «da decidere» del laboratorio → «Scarto da registrare dall’amministrazione»; sparisce dopo il Sì o il No', () => {
  const { s: s0, a } = setup();
  const s = P(s0, a, { lines: reduced(s0), broken: [{ lotId: lotId(s0, '261204'), quantity: 1, decide: true }] });
  const L = lotId(s, '261204');
  assert.deepEqual(tsMancanze(s, [a]), [{ key: `scarto:${a}:1:${L}`, testo: 'Scarto da registrare dall’amministrazione: 00123 lotto 261204 × 1 (cartone rotto)', dove: { kind: 'scarto', orderId: a, n: 1, lotId: L } }]);
  assert.deepEqual(tsMancanze(scrap(s, { orderId: a, n: 1, later: true }), [a]), []);
  // Il No la chiude anche lui; la partenza aspetta la risposta (collaudo F1, difetto 2).
  assert.throws(() => issueAndGo(s, a), /Cartone rotto da decidere \(00123 lotto 261204 × 1\)/);
  const no = scrap(s, { orderId: a, n: 1, later: false });
  assert.deepEqual(tsMancanze(no, [a]).filter(m => m.key.startsWith('scarto:')), []);
  assert.equal(order(issueAndGo(no, a), a).status, 'dispatched');
});

test('scarto non registrato: «Annulla pronto» si rifiuta e la voce resta; dopo lo scarto il pronto si annulla senza voci', () => {
  const { s: s0, a } = setup();
  let s = P(s0, a, { lines: reduced(s0), broken: [{ lotId: lotId(s0, '261204'), quantity: 1, later: false }] });
  assert.throws(() => act(s, { type: 'order.unprepare', orderId: a, reason: 'Prova annullamento' } as Action, NOW), /registra prima lo scarto, poi annulla il pronto/);
  assert.equal(tsMancanze(s, [a]).filter(m => m.key.startsWith('scarto:')).length, 1);
  s = scrap(s, { orderId: a, n: 1 });
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Prova annullamento' } as Action, NOW);
  assert.deepEqual(tsMancanze(s, [a]).filter(m => m.key.startsWith('scarto:') || m.key.startsWith('conferma:')), []);
});
