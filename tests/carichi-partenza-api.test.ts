/**
 * Carichi 7/9 via API (motori sqlite e d1), richiesta del capo-squadra dell'11/12/2026: la partenza mandata come la
 * mandava la finestra di prima (solo documentRef, quantità e motivo) con un documento già emesso in TeamSystem. Il
 * riferimento libero non scavalca TeamSystem: con il pronto cambiato il server rifiuta ('ts-changed') e il magazzino non
 * scende; dopo la conferma dell'amministrazione la partenza usa il documento emesso, mai il testo scritto. È il buco
 * trovato dal revisore delle regole dei carichi: questa prova serve a non riaprirlo. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { docReference, orderSheetCode, todayRome, type Action, type State } from '../lib/domain.ts';
import { loadRoute, miniflareDb, setEnv, sqliteDb } from './helpers/d1.ts';

type Route = { GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
type Body = { state: State; version: number; error?: string; code?: string };
const origin = 'https://stabilimento.example';
const owner = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };

for (const engine of ['sqlite', 'd1'] as const) {
  test(`[${engine}] documento emesso: la partenza con il solo riferimento libero (finestra di prima) non scavalca TeamSystem`, async () => {
    const t = await (engine === 'sqlite' ? sqliteDb : miniflareDb)(); setEnv(t.db);
    const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
    let version = 0; let seq = 0;
    const post = async (action: Action) => {
      const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify({ action, expectedVersion: version, requestId: `partenza-prova-${engine}-${++seq}` }) }));
      const body = await res.json() as Body; if (res.ok) version = body.version;
      return { status: res.status, body };
    };
    const ok = async (action: Action) => { const r = await post(action); assert.equal(r.status, 200, r.body.error); return r.body.state; };
    try {
      const today = todayRome();
      let s = await ok({ type: 'product.add', product: { code: 'PROVA-71', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
      s = await ok({ type: 'lot.receive', lot: { productId: s.products[0].id, code: '261210', expiry: '2099-12-10', area: 'Cella PROVA', quantity: 40 } });
      const lotId = s.lots[0].id;
      // F6: qui si prova la partenza a mano (finestra di prima), con lo scarico automatico al numero spento (piano B).
      await ok({ type: 'carichi.update', settings: { manualUnload: true } });
      s = await ok({ type: 'order.create', order: { customer: 'Market PROVA Bianchi', delivery: 'ritira', lines: [{ productId: s.products[0].id, quantity: 20 }] } });
      const orderId = s.orders[0].id;
      await ok({ type: 'order.prepare', orderId, sheet: orderSheetCode(s.orders[0]) });
      await ok({ type: 'ts.issue', entries: [{ orderIds: [orderId], kind: 'DDT', number: '128', date: today }], source: 'mano' });
      // Il pronto cambia dopo l'emissione: meno cartoni.
      s = await ok({ type: 'order.unprepare', orderId, reason: 'Pedana rifatta (prova)' });
      await ok({ type: 'order.prepare', orderId, lines: [{ lotId, quantity: 15, reason: 'mancano' }], sheet: orderSheetCode(s.orders[0]) });
      // La finestra di prima mandava sempre documentRef, le quantità e il motivo.
      const legacy: Action = { type: 'order.dispatch', orderId, documentRef: 'DDT PROVA scritto a mano', quantities: [{ lotId, quantity: 15 }], note: 'Cinque cartoni in meno (prova)' };
      const refused = await post(legacy);
      assert.equal(refused.status, 409, 'rifiutata dal server');
      assert.equal(refused.body.code, 'ts-changed');
      let read = await (await workspace.GET(new Request(origin + '/api/workspace', { headers: owner }))).json() as Body;
      assert.equal(read.state.lots[0].quantity, 40, 'il magazzino non scende');
      assert.equal(read.state.orders[0].status, 'prepared'); assert.equal(read.state.orders[0].ts?.number, '128', 'il documento emesso resta');
      // L'amministrazione conferma lo stesso numero: ora parte, ma con il documento emesso, non con il testo scritto.
      await ok({ type: 'ts.issue', entries: [{ orderIds: [orderId], number: '128', date: today }], source: 'mano' });
      s = await ok({ ...legacy });
      const doc = s.orders[0].documents.at(-1)!;
      assert.equal(doc.reference, docReference({ kind: 'DDT', number: '128', date: today }));
      assert.deepEqual(doc.doc, { kind: 'DDT', number: '128', date: today });
      assert.equal(s.lots[0].quantity, 25, 'scarico una volta sola');
      read = await (await workspace.GET(new Request(origin + '/api/workspace', { headers: owner }))).json() as Body;
      assert.equal(read.state.orders[0].ts, undefined, 'documento in TeamSystem consumato');
      assert.equal(read.state.orders[0].documents.some(d => d.reference.includes('scritto a mano')), false, 'il riferimento libero non entra');
    } finally { await t.close(); }
  });
}
