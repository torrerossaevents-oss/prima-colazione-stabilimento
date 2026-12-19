/**
 * Terzo ricontrollo del reparto alla #89 (18/12/2026), gruppo t2, punti bassi della Cella: gate del backoff della lettura
 * leggera (G1-G4) e risposte 400/413/422 senza il JSON del gestionale (G5-G8). Tabella in revisione-89c/gruppo-t2.md.
 * Orologio finto. Solo dati PROVA.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cellaJson } from '../lib/cella-net.ts';
import { freshGate, freshLive, LIGHT_MS, resetGate, SaveQueue, stopGate, type Fresh, type SendResult } from '../lib/pallets-read.ts';
import type { State } from '../lib/domain.ts';
import type { PalletRead } from '../lib/pallets.ts';

const T0 = 10_000_000;
const st = (tag: string) => ({ products: [], lots: [], orders: [], sessions: [], audit: [], tag }) as unknown as State;
async function settle() { for (let k = 0; k < 20; k++) await Promise.resolve(); }
async function advance(ms: number, step = 500) { for (let t = 0; t < ms; t += step) { mock.timers.tick(step); await settle(); } }
const clock = () => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });

test('G1: lettura leggera con errore subito: backoff 15 s e UN ricontrollo in sottofondo dopo 15 s, che aggiorna lo stato', async () => {
  clock();
  try {
    const gate = freshGate(); const later: Fresh[] = []; let lights = 0; let up = false;
    const cur: Fresh = { state: st('a'), version: 7, at: T0 - 60_000 };
    const light = async () => { lights++; if (!up) throw new TypeError('Failed to fetch'); return 8; };
    const got = await freshLive(cur, Date.now(), light, async () => ({ state: st('b'), version: 8 }), LIGHT_MS, { gate, later: f => later.push(f) });
    assert.equal(got.oldS, 60); assert.equal(lights, 1); assert.equal(gate.until, T0 + 15_000);
    up = true;
    await advance(14_500); assert.equal(lights, 1, 'niente prima dei 15 s');
    await advance(1_000); assert.equal(lights, 2, 'un ricontrollo a 15 s');
    assert.equal(later.length, 1); assert.equal(later[0].version, 8);
    assert.equal(gate.fails, 0, 'riuscito: backoff azzerato');
    await advance(120_000); assert.equal(lights, 2, 'uno solo');
  } finally { mock.timers.reset(); }
});

test('G1: la pagina si chiude prima dei 15 s (stopGate): nessun ricontrollo', async () => {
  clock();
  try {
    const gate = freshGate(); let lights = 0;
    const cur: Fresh = { state: st('a'), version: 7, at: T0 - 60_000 };
    await freshLive(cur, Date.now(), async () => { lights++; throw new TypeError('x'); }, async () => undefined, LIGHT_MS, { gate, later: () => undefined });
    stopGate(gate); await advance(60_000);
    assert.equal(lights, 1);
  } finally { mock.timers.reset(); }
});

test('G2/G3: rete tornata o invio riuscito (resetGate) durante il backoff: la lettura dopo chiede subito la versione', async () => {
  clock();
  try {
    const gate = freshGate(); let lights = 0; let fail = true;
    const cur: Fresh = { state: st('a'), version: 7, at: T0 - 60_000 };
    const light = async () => { lights++; if (fail) throw new TypeError('x'); return 7; };
    await freshLive(cur, Date.now(), light, async () => undefined, LIGHT_MS, { gate });
    await advance(3_000);
    resetGate(gate); fail = false;
    assert.deepEqual({ until: gate.until, fails: gate.fails }, { until: 0, fails: 0 });
    const got = await freshLive(cur, Date.now(), light, async () => undefined, LIGHT_MS, { gate });
    assert.equal(lights, 2); assert.equal(got.oldS, undefined);
  } finally { mock.timers.reset(); }
});

test('G2/G3: la pagina azzera il gate con l\'evento online e dopo un invio riuscito', () => {
  const src = readFileSync(new URL('../components/pedane-cella.tsx', import.meta.url), 'utf8');
  assert.match(src, /const wake = \(\) => \{ resetGate\(gate\.current\); q\.wake\(\); \};/);
  assert.match(src, /if \(status >= 200 && status < 300\) resetGate\(gate\.current\);/);
  assert.match(src, /stopGate\(gate\.current\)/);
});

test('G4: tre errori di fila (senza ricontrollo in sottofondo): 15, 30, 60 s (=)', async () => {
  clock();
  try {
    const gate = freshGate(); const cur: Fresh = { state: st('a'), version: 7, at: T0 - 60_000 };
    const light = async () => { throw new TypeError('x'); };
    const waits: number[] = [];
    for (let k = 0; k < 3; k++) { await freshLive(cur, Date.now(), light, async () => undefined, LIGHT_MS, { gate }); waits.push(gate.until - Date.now()); await advance(gate.until - Date.now(), 1_000); }
    assert.deepEqual(waits, [15_000, 30_000, 60_000]);
  } finally { mock.timers.reset(); }
});

function withFetch(fake: () => Response) {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => fake()) as unknown as typeof fetch;
  return () => { globalThis.fetch = real; };
}
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('G5/G6 (rossa): 400, 413, 422 con pagina HTML, corpo illeggibile o JSON senza error = 0 (si riprova uguale)', async () => {
  const cases: [string, () => Response][] = [];
  for (const status of [400, 413, 422]) {
    cases.push([`${status} HTML`, () => new Response('<html>proxy</html>', { status, headers: { 'content-type': 'text/html' } })]);
    cases.push([`${status} illeggibile`, () => new Response('{rotto', { status, headers: { 'content-type': 'application/json' } })]);
    cases.push([`${status} JSON senza error`, () => json({ message: 'no' }, status)]);
  }
  for (const [name, fake] of cases) {
    const restore = withFetch(fake);
    try { assert.equal((await cellaJson('/api/workspace', { method: 'POST' }, 20_000)).status, 0, name); } finally { restore(); }
  }
});

test('G7: 422 con il JSON del gestionale e error: il numero resta (elemento tolto, scheda col motivo) (=)', async () => {
  const restore = withFetch(() => json({ error: 'Codice non valido' }, 422));
  try { const out = await cellaJson<{ error?: string }>('/api/workspace', { method: 'POST' }, 20_000); assert.equal(out.status, 422); assert.equal(out.data?.error, 'Codice non valido'); } finally { restore(); }
});

test('G8: 403 con pagina HTML = 401, «Accedi di nuovo» (=)', async () => {
  const restore = withFetch(() => new Response('<html>Accedi</html>', { status: 403, headers: { 'content-type': 'text/html' } }));
  try { assert.equal((await cellaJson('/api/workspace', {}, 15_000)).status, 401); } finally { restore(); }
});

test('G5 con la coda: un 400 HTML tiene la lettura e la riprova con lo stesso requestId, niente «Lettura non valida»', async () => {
  clock();
  try {
    let call = 0; const ids: string[] = []; const errors: string[] = [];
    const restore = withFetch(() => call++ === 0 ? new Response('<html>Bad request</html>', { status: 400, headers: { 'content-type': 'text/html' } }) : json({ ok: true }, 200));
    try {
      const send = async (_a: unknown, id: string): Promise<SendResult> => { ids.push(id); const { status } = await cellaJson('/api/workspace', { method: 'POST' }, 20_000); return status >= 200 && status < 300 ? { ok: true } : { ok: false, status }; };
      const q = new SaveQueue(send as never, () => `req-${ids.length + 1}`, { onError: e => errors.push(e) }, 0, 1_000);
      q.push({ kind: 'read', read: { at: new Date(T0).toISOString(), code: 'P2612200401', esito: 'ok' } as PalletRead });
      await advance(3_000, 100);
      assert.equal(q.waiting, 0); assert.deepEqual(errors, []); assert.equal(ids.length, 2); assert.equal(ids[0], ids[1], 'stesso requestId');
      q.stop();
    } finally { restore(); }
  } finally { mock.timers.reset(); }
});
