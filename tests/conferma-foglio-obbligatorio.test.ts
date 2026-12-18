/**
 * Correzione giro 1 (osservatore, difetto ALTO): la conferma del carico si salva solo con il codice del foglio stampato
 * (passi 3-5 di Teo, fascicolo 14/12 righe 28-30). Dal server (rotta dell'API) e dalla modalità prova il pronto senza
 * codice si rifiuta con 'sheet-missing'; con il codice giusto passa e lo storico dice «Conferma del carico (foglio XXXX)».
 * Le prove scritte prima chiamano applyAction senza sheetRequired e restano come erano. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, SHEET_MISSING_TEXT, todayRome, type Action, type State } from '../lib/domain.ts';
import { sheetStatus } from '../lib/load-confirm.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';

const today = todayRome();
const at = (h: number) => `${today}T${String(h).padStart(2, '0')}:00:00.000Z`;
let n = 0; const id = () => `prova-${++n}`;

function seed(): State {
  let s = initialState();
  const run = (a: Action, h: number) => { s = applyAction(s, a, { now: at(h), id }); };
  run({ type: 'product.add', product: { code: 'PROVA-13', name: 'Saccottino PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } } as Action, 6);
  run({ type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 40 } } as Action, 7);
  run({ type: 'order.create', order: { customer: 'Bar PROVA Rossi', delivery: 'ritira', lines: [{ productId: s.products[0].id, quantity: 10 }] } } as Action, 8);
  return s;
}

test('dominio con sheetRequired: senza codice il pronto si rifiuta, con il codice passa e lo storico lo dice', () => {
  const s = seed(); const order = s.orders[0];
  assert.throws(() => applyAction(s, { type: 'order.prepare', orderId: order.id }, { now: at(9), id, sheetRequired: true }),
    (e: Error & { code?: string }) => e.code === 'sheet-missing' && e.message === SHEET_MISSING_TEXT);
  assert.throws(() => applyAction(s, { type: 'order.prepare', orderId: order.id, sheet: '' }, { now: at(9), id, sheetRequired: true }), /codice del foglio/i);
  const code = orderSheetCode(order);
  const ok = applyAction(s, { type: 'order.prepare', orderId: order.id, sheet: code }, { now: at(9), id, sheetRequired: true });
  assert.equal(ok.orders[0].status, 'prepared');
  assert.equal(ok.orders[0].prepared?.confirm?.sheet, code);
  assert.match(ok.audit.at(-1)!.detail, new RegExp(`Conferma del carico \\(foglio ${code}\\)`));
  // Un codice sbagliato resta «ristampa», come prima.
  assert.throws(() => applyAction(s, { type: 'order.prepare', orderId: order.id, sheet: code === 'ZZZZ' ? 'YYYY' : 'ZZZZ' }, { now: at(9), id, sheetRequired: true }), (e: Error & { code?: string }) => e.code === 'reprint');
  // «ha preso un altro lotto» delle pagine di prima (altLot): resta senza codice (con il codice è rifiutato, difetto 3
  // dell'unione); il numero del documento resta fermo finché il lotto preso non è registrato (S2, tests/scheda-*.test.ts).
  const alt = applyAction(s, { type: 'order.prepare', orderId: order.id, lines: [{ lotId: order.lines[0].lotId, quantity: 10, altLot: true }] }, { now: at(9), id, sheetRequired: true });
  assert.equal(alt.orders[0].prepared?.confirm?.sheet, undefined);
  assert.throws(() => applyAction(alt, { type: 'ts.issue', entries: [{ orderIds: [order.id], kind: 'FA', number: '9', date: today }], source: 'mano' }, { now: at(10), id, sheetRequired: true }), /altro lotto|lotto preso/i);
  // Prove di prima (nessun sheetRequired): invariato.
  assert.equal(applyAction(s, { type: 'order.prepare', orderId: order.id }, { now: at(9), id }).orders[0].status, 'prepared');
});

test('pagina: il codice serve sempre, anche su un ordine mai partito e senza cambi', () => {
  const s = seed(); const order = s.orders[0];
  assert.deepEqual([sheetStatus(order, '').need, sheetStatus(order, '').blocked], [true, 'code']);
  assert.equal(sheetStatus(order, '7K').blocked, 'code');
  assert.equal(sheetStatus(order, orderSheetCode(order)).blocked, undefined);
});

test('API: il pronto senza codice del foglio è rifiutato (409 sheet-missing, come «ristampa»), con il codice passa', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  type Route = { POST: (r: Request) => Promise<Response> };
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const origin = 'https://stabilimento.example';
  const headers = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
  let version = 0; let seq = 0;
  const post = async (action: Action) => {
    const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers, body: JSON.stringify({ action, expectedVersion: version, requestId: `foglio-prova-${++seq}` }) }));
    const body = await res.json() as { state: State; version: number; error?: string; code?: string }; if (res.ok) version = body.version;
    return { status: res.status, body };
  };
  try {
    let s = (await post({ type: 'product.add', product: { code: 'PROVA-13', name: 'Saccottino PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } } as Action)).body.state;
    s = (await post({ type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 40 } } as Action)).body.state;
    s = (await post({ type: 'order.create', order: { customer: 'Bar PROVA Rossi', delivery: 'ritira', lines: [{ productId: s.products[0].id, quantity: 10 }] } } as Action)).body.state;
    const order = s.orders[0];
    const missing = await post({ type: 'order.prepare', orderId: order.id });
    assert.deepEqual([missing.status, missing.body.code, missing.body.error], [409, 'sheet-missing', SHEET_MISSING_TEXT]);
    const done = await post({ type: 'order.prepare', orderId: order.id, sheet: orderSheetCode(order) });
    assert.equal(done.status, 200, done.body.error);
    assert.equal(done.body.state.orders[0].prepared?.confirm?.sheet, orderSheetCode(order));
  } finally { await t.close(); }
});
