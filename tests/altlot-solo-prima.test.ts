/**
 * «Ha preso un altro lotto» (altLot, scheda TeamSystem) dopo l'unione con il flusso completo (collaudo dell'unione, difetto 3,
 * 15/12/2026). Nessuna pagina lo manda più: il lotto preso davvero si scrive nella conferma del carico con «Lotto diverso».
 * Resta per i pronti salvati dalla versione di prima e per le pagine di prima ancora aperte (API senza conferma): lì
 * «Lotto preso diverso» lo registra come prima. Con il foglio, le pedane o «Lotto diverso» l'API lo rifiuta.
 * Prima rossa su 96c2662 (rompi 4: altLot accettato insieme alla conferma del carico). Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALT_LOT_WITH_CONFIRM_TEXT, orderSheetCode, type LoadPallet, type State } from '../lib/domain.ts';
import { act, base, check, lastOrder, lotId, newOrder, order, rejects, vehicleId } from './helpers/carichi-prova.ts';

const pal = (s: State, ...rows: [string, number][]): LoadPallet => ({ k: 'mista', r: rows.map(([code, q]) => [lotId(s, code), q]) });
const start = () => { const s = newOrder(base(), '8101', [['261204', 6]]); return { s, id: lastOrder(s) }; };
const alt = (s: State) => [{ lotId: lotId(s, '261204'), quantity: 6, altLot: true }];
const escaped = ALT_LOT_WITH_CONFIRM_TEXT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('altLot con le pedane confermate: rifiutato, il lotto preso si scrive con «Lotto diverso» (rompi 4)', () => {
  const { s, id } = start();
  rejects(() => act(s, { type: 'order.prepare', orderId: id, lines: alt(s), load: { pallets: [pal(s, ['261204', 6])], vehicleId: vehicleId(s, 'Furgone PROVA 1'), epalOut: 1 } }), new RegExp(`^${escaped}$`));
});

test('altLot con il codice del foglio o con «Lotto diverso»: rifiutato', () => {
  const { s, id } = start();
  rejects(() => act(s, { type: 'order.prepare', orderId: id, lines: alt(s), sheet: orderSheetCode(order(s, id)) }), new RegExp(`^${escaped}$`));
  rejects(() => act(s, { type: 'order.prepare', orderId: id, lines: alt(s), swaps: [{ fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261205'), quantity: 2, reason: 'preso in cella' }] }), new RegExp(`^${escaped}$`));
});

test('altLot senza conferma del carico (pagina o API di prima): accettato come prima, la riga resta da registrare', () => {
  const { s, id } = start();
  const after = check(act(s, { type: 'order.prepare', orderId: id, lines: alt(s) }));
  assert.equal(order(after, id).prepared!.lines[0].altLot, true);
  // altLot false con le pedane: nessun rifiuto (è la pagina nuova che non lo spunta).
  const ok = check(act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotId(s, '261204'), quantity: 6, altLot: false }], load: { pallets: [pal(s, ['261204', 6])], vehicleId: vehicleId(s, 'Furgone PROVA 1'), epalOut: 1 } }));
  assert.equal(order(ok, id).prepared!.lines[0].altLot, undefined);
});
