/**
 * Pedane, correzione 2 (17/12/2026, difetto 15): durante il carico ogni gesto in cella cambia la versione (le letture
 * pure no, dalla revisione 89, M7). Il salvataggio
 * dell'ufficio con la versione di prima passa se nel frattempo ci sono state solo azioni della cella; con un'altra azione
 * dell'ufficio in mezzo resta il 409 di sempre. Database sqlite in memoria (tests/helpers/d1.ts). Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type State } from '../lib/domain.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';

type Route = { POST: (r: Request) => Promise<Response> };
type Body = { version: number; error?: string };
const origin = 'https://stabilimento.example';
const owner = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
const P1 = 'P2612150001';

function cella(): State {
  const now = new Date(Date.now() - 3_600_000).toISOString();
  let s = applyAction(initialState(), { type: 'product.add', product: { code: 'A1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } } as Action, { now } as never);
  s = applyAction(s, { type: 'pallet.config', on: true } as Action, { now } as never);
  s.pallets = [{ c: P1, s: 'n', r: [] }];
  return { ...s, audit: [] };
}

test('difetto 15: solo letture in cella in mezzo = il salvataggio dell\'ufficio passa; un\'altra azione dell\'ufficio = 409', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  await t.db.prepare('INSERT INTO workspaces (id, payload, version, request_ids, updated_at) VALUES (?, ?, ?, ?, ?)').bind('prima-colazione', JSON.stringify(cella()), 1, '[]', '2026-01-01T00:00:00.000Z').run();
  const route = await loadRoute<Route>('app/api/workspace/route.ts');
  let k = 0;
  const post = async (action: unknown, expectedVersion: number) => {
    const res = await route.POST(new Request(origin + '/api/workspace', { method: 'POST', headers: owner, body: JSON.stringify({ action, expectedVersion, requestId: `req-prova-${++k}` }) }));
    return { status: res.status, body: await res.json() as Body };
  };
  const read = (at: string) => ({ type: 'pallet.read', read: { at, code: P1, esito: 'ok' } });
  // Revisione 89 (M7): tre letture della pistola non cambiano la versione (resta 1); l'ufficio con la 1 salva senza rebase.
  let v = 1;
  for (const at of ['2026-12-17T08:00:00.000Z', '2026-12-17T08:00:05.000Z', '2026-12-17T08:00:09.000Z']) { const r = await post(read(at), v); assert.equal(r.status, 200, r.body.error); v = r.body.version; }
  assert.equal(v, 1);
  // Versioni vere della cella (qui simulate nello storico, una riga per versione come le scrive commit): 1 → 4.
  for (const n of [2, 3, 4]) await t.db.prepare('INSERT INTO workspace_audit (id, workspace_id, at, action, detail, actor, moves, version, continuation) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, 0)').bind(`cella-${n}`, 'prima-colazione', `2026-12-17T08:00:1${n}.000Z`, 'pallet.place', 'PROVA', n).run();
  await t.db.prepare('UPDATE workspaces SET version = 4 WHERE id = ?').bind('prima-colazione').run();
  // L'ufficio salva con la versione 1: passa, versione 5.
  const office = await post({ type: 'product.add', product: { code: 'B2', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, 1);
  assert.equal(office.status, 200, office.body.error);
  assert.equal(office.body.version, 5);
  // Un'altra azione dell'ufficio in mezzo (versione 5): chi ha ancora la 4 riceve il 409 di sempre.
  const stale = await post({ type: 'product.add', product: { code: 'C3', name: 'Ciambella PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, 4);
  assert.equal(stale.status, 409);
  // Un'azione delle pedane con la versione vecchia resta al 409 (la coda dell'iPad ha il suo ricalcolo).
  const r1 = await post(read('2026-12-17T08:01:00.000Z'), 5); assert.equal(r1.status, 200); assert.equal(r1.body.version, 5);
  const cellOld = await post(read('2026-12-17T08:01:30.000Z'), 4);
  assert.equal(cellOld.status, 409);
});
