/**
 * Revisione del reparto alla #89, gruppo r4 (17/12/2026): i bassi dei Fogli pedana in Produzione.
 * Tabella dei casi dell'architetto (revisione-89/gruppo-r4.md), righe 12-14:
 * 12. acceso, fogli di ieri alle 00:30 → il tasto mostra ancora i fogli delle pedane di ieri non stampati;
 * 13. acceso, nessun foglio da attaccare → nessuna frase «Dopo: attacca i fogli»;
 * 14. acceso, domanda «I fogli sono usciti bene?» aperta, cambio pagina e ritorno → domanda ancora lì; la ristampa
 *     esce con COPIA.
 * Più: le pedane di due giorni fa restano alla coda dell'ufficio; a interruttore spento niente. Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type Context, type State } from '../lib/domain.ts';
import { LINEA_START, lineaAnswer, lineaFlowKeep, lineaFlowKept, lineaNext, lineaPrint, lineaSheets, lineaView } from '../lib/pallets-linea.ts';
import { printedKeys, sheetData } from '../lib/pallets-sheets.ts';

let seq = 0;
const ctx = (now: string): Context => ({ now, id: () => `r4-${++seq}`, actor: 'reparto-prova' });
const act = (s: State, a: Action, now: string) => applyAction(s, a, ctx(now));

function base(on = true): State {
  const now = '2026-12-10T09:00:00.000Z';
  let s = act(initialState(), { type: 'product.add', product: { code: 'PROVA01', name: 'Cornetto PROVA', kind: 'finished', unit: 'confezioni', unitsPerBox: 12, minStock: 0, cartonsPerLayer: 9, layersPerPallet: 6 } }, now);
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: 'LOT-PROVA', expiry: '2027-12-31', area: 'Area PROVA', quantity: 12 } }, now);
  s.settings = { productionArea: 'Area PROVA' };
  if (on) s = act(s, { type: 'pallet.config', on: true } as Action, now);
  return s;
}
function produce(s: State, cartons: number, now: string): State {
  s = act(s, { type: 'production.start', code: 'PROVA01', operator: 'Operatore PROVA', ident: 'I1', lotCode: now.slice(2, 10).replace(/-/g, ''), expiry: '2027-12-15' }, now);
  const id = s.sessions.find(x => x.status === 'active')!.id;
  s = act(s, { type: 'production.count', sessionId: id, cartons }, now);
  return act(s, { type: 'production.close', sessionId: id }, now);
}

test('12. dopo mezzanotte il tasto mostra ancora i fogli delle pedane di ieri non stampati', () => {
  const s = produce(base(), 130, '2026-12-14T21:30:00.000Z');
  const yesterday = lineaSheets(s, '2026-12-14')!.codes;
  assert.equal(yesterday.length, 3);
  // Il 15 alle 00:30 (ora di Roma): gli stessi tre fogli.
  assert.deepEqual(lineaSheets(s, '2026-12-15')!.codes, yesterday);
  assert.deepEqual(lineaView(lineaSheets(s, '2026-12-15'), LINEA_START), { kind: 'stampa', n: 3, no: false });
});

test('12b. le pedane di due giorni fa restano alla coda dell’ufficio; a spento nessun foglio', () => {
  const s = produce(base(), 130, '2026-12-13T09:00:00.000Z');
  assert.deepEqual(lineaSheets(s, '2026-12-15')!.codes, []);
  assert.equal(lineaSheets(produce(base(false), 130, '2026-12-15T09:00:00.000Z'), '2026-12-15'), null);
});

test('13. «Dopo: attacca i fogli» solo dopo un Sì con dei fogli, mai senza fogli', () => {
  assert.equal(lineaNext({ kind: 'nulla' }), false);
  assert.equal(lineaNext({ kind: 'stampa', n: 2, no: false }), false);
  assert.equal(lineaNext({ kind: 'domanda', n: 2 }), false);
  assert.equal(lineaNext({ kind: 'fatto', n: 2 }), true);
});

test('14. la domanda resta cambiando pagina; dopo il Sì la ristampa esce con COPIA', () => {
  const now = '2026-12-15T09:00:00.000Z';
  const s = produce(base(), 60, now);
  const codes = lineaSheets(s, '2026-12-15')!.codes;
  assert.ok(codes.length >= 1);
  const asked = lineaPrint(LINEA_START, s, codes);
  lineaFlowKeep(false, asked);
  // Cambio pagina: il riquadro si smonta e si rimonta; riparte da quello salvato.
  assert.deepEqual(lineaFlowKept(false), asked);
  assert.deepEqual(lineaView(lineaSheets(s, '2026-12-15'), lineaFlowKept(false)), { kind: 'domanda', n: codes.length });
  // La modalità prova non vede la domanda dell'archivio vero (e viceversa).
  assert.deepEqual(lineaFlowKept(true), LINEA_START);
  const saved = act(s, { type: 'pallet.printed', codes: asked.codes, keys: asked.keys } as unknown as Action, now);
  const done = lineaAnswer(asked, true, true);
  lineaFlowKeep(false, done);
  assert.deepEqual(lineaView(lineaSheets(saved, '2026-12-15'), lineaFlowKept(false)), { kind: 'fatto', n: codes.length });
  for (const c of lineaFlowKept(false).last) assert.equal(sheetData(saved, c)!.mark, 'COPIA');
  assert.deepEqual(printedKeys(saved, codes).length, codes.length);
  lineaFlowKeep(false, LINEA_START);
});
