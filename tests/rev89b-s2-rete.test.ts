/**
 * Ricontrollo del reparto alla #89 (18/12/2026), gruppo s2, punti bassi della Cella: con l'accesso scaduto (rinvio alla
 * pagina di accesso, pagina HTML al posto dei dati, 401) la Cella dice «Accedi di nuovo» e mai «Rete assente»; la rete
 * persa vera resta «Rete assente». «Non la trovo» usa il giorno di Roma. lib/client-api.ts (lo usa anche la Linea) non
 * cambia: la lettura della Cella sta in lib/cella-net.ts. Solo dati PROVA.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cellaJson } from '../lib/cella-net.ts';
import { CODA, queueLine, SaveQueue, type SendResult } from '../lib/pallets-read.ts';
import { todayRome } from '../lib/domain.ts';
import type { PalletRead } from '../lib/pallets.ts';

function withFetch(fake: (url: string, init: RequestInit) => Promise<Response> | Response) {
  const real = globalThis.fetch; const calls: RequestInit[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push(init); return fake(url, init); }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = real; } };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('accesso (rossa): rinvio verso la pagina di accesso = 401, con redirect «manual» (mai rete persa)', async () => {
  const f = withFetch(() => { const r = new Response(null, { status: 200 }); Object.defineProperty(r, 'type', { value: 'opaqueredirect' }); Object.defineProperty(r, 'status', { value: 0 }); return r; });
  try {
    const out = await cellaJson('/api/workspace', { method: 'POST' }, 20_000);
    assert.equal(out.status, 401);
    assert.equal(f.calls[0].redirect, 'manual');
  } finally { f.restore(); }
});

test('accesso: pagina HTML al posto dei dati (200 text/html) = 401; 401 = 401', async () => {
  let f = withFetch(() => new Response('<html>Accedi</html>', { status: 200, headers: { 'content-type': 'text/html' } }));
  try { assert.equal((await cellaJson('/api/workspace', {}, 15_000)).status, 401); } finally { f.restore(); }
  f = withFetch(() => json({ error: 'Accesso scaduto' }, 401));
  try { assert.equal((await cellaJson('/api/workspace', {}, 15_000)).status, 401); } finally { f.restore(); }
});

test('rete: errore del server con pagina HTML (502) resta 502, rete persa (TypeError) = 0, dati veri passano', async () => {
  let f = withFetch(() => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }));
  try { assert.equal((await cellaJson('/x', {}, 15_000)).status, 502); } finally { f.restore(); }
  f = withFetch(() => { throw new TypeError('Failed to fetch'); });
  try { assert.equal((await cellaJson('/x', {}, 15_000)).status, 0); } finally { f.restore(); }
  f = withFetch(() => json({ version: 4 }));
  try { assert.deepEqual(await cellaJson('/x', {}, 15_000), { status: 200, data: { version: 4 } }); } finally { f.restore(); }
  f = withFetch(() => json({ error: 'no', code: 'page-outdated' }, 409));
  try { assert.deepEqual(await cellaJson('/x', {}, 15_000), { status: 409, data: { error: 'no', code: 'page-outdated' } }); } finally { f.restore(); }
});

test('accesso: dopo qualche invio senza rete, un 401 ferma la coda con «Accedi di nuovo» e la riga non dice più «Rete assente»', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-18T08:00:00Z') });
  try {
    let call = 0; const infos: { offline: boolean; halt?: string }[] = [];
    const send = async (): Promise<SendResult> => (call++ < 2 ? { ok: false, status: 0 } : { ok: false, status: 401 });
    const q = new SaveQueue(send, () => `id-${call}`, { onChange: i => infos.push(i) }, 0, 1_000);
    const read: PalletRead = { at: '2026-12-18T08:00:00.000Z', code: 'P2612180001', esito: 'ok' };
    q.push({ kind: 'read', read });
    for (let t = 0; t < 5_000; t += 10) { mock.timers.tick(10); for (let k = 0; k < 10; k++) await Promise.resolve(); }
    assert.equal(q.halted, 'login'); assert.equal(CODA.login, 'Accedi di nuovo');
    assert.equal(infos.at(-1)?.offline, false);
    assert.equal(queueLine({ ready: true, offline: q.isOffline, waiting: q.waiting, others: 0 }), 'Da mandare: 1');
    q.stop();
  } finally { mock.timers.reset(); }
});

test('«Non la trovo» (rossa): giorno di Roma, non quello di Greenwich (alle 00:30 di Roma è già il giorno dopo)', () => {
  assert.equal(todayRome('2026-12-17T23:30:00.000Z'), '2026-12-18');
  const src = readFileSync(new URL('../components/pedane-cella.tsx', import.meta.url), 'utf8');
  assert.ok(!/now\.slice\(0,\s*10\)/.test(src), 'pedane-cella.tsx non usa più now.slice(0, 10)');
  assert.match(src, /notFoundStep\(st, orderId, code, todayRome\(now\)\)/);
});

test('la Cella legge la rete solo con cellaJson (tetto su intestazioni e corpo); nessun res.json() senza tetto', () => {
  for (const file of ['../components/pedane-cella.tsx', '../components/cella-app.tsx']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.ok(!/\.json\(\)/.test(src), `${file}: nessun res.json() senza tetto`);
    assert.ok(!/\brequest\(/.test(src), `${file}: nessuna request() diretta`);
  }
});
