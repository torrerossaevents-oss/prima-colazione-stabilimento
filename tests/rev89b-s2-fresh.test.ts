/**
 * Ricontrollo del reparto alla #89 (18/12/2026), gruppo s2, C2: stato della Cella più vecchio di 45 s con la rete lenta o
 * assente. Una prova per ogni riga della tabella C2 (revisione-89b/gruppo-s2.md). Con una lettura leggera muta o in errore
 * si va con lo stato che c'è, si aspetta 15 s, poi 30, poi 60 prima di riprovare (le letture in mezzo non aspettano) e un
 * ricontrollo continua in sottofondo. La lettura completa ha un tetto di 3 s: una lettura non aspetta mai più di 5 s.
 * Orologio finto. Solo dati PROVA.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { BACKOFF_MS, CODA, FULL_MS, freshGate, freshLive, LIGHT_MS, STALE_MS, type Fresh } from '../lib/pallets-read.ts';
import { cellaJson } from '../lib/cella-net.ts';
import { seeded } from './fixtures/pallets-demo.ts';
import type { State } from '../lib/domain.ts';

const T0 = 10_000_000;
const st = (tag: string) => ({ products: [], lots: [], orders: [], sessions: [], audit: [], tag }) as unknown as State;
async function settle() { for (let k = 0; k < 20; k++) await Promise.resolve(); }
async function advance(ms: number, step = 10) { for (let t = 0; t < ms; t += step) { mock.timers.tick(step); await settle(); } }
function clock() { mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 }); }
const after = <T>(ms: number, v: T) => new Promise<T>(res => setTimeout(() => res(v), ms));
const never = <T>() => new Promise<T>(() => undefined);
/** Una lettura (come scan nella pagina): quanto aspetta e cosa torna. */
async function timed<T>(p: Promise<T>) { const t = Date.now(); let out: T | undefined; let done = false; void p.then(v => { out = v; done = true; }); for (let k = 0; k < 3_000; k++) { await settle(); if (done) break; mock.timers.tick(10); } return { waited: Date.now() - t, out: out!, done }; }

test('C2 riga 1: stato di meno di 45 s: scheda subito, nessuna lettura', async () => {
  clock();
  try {
    let calls = 0; const gate = freshGate();
    const cur: Fresh = { state: st('a'), version: 7, at: T0 - 10_000 };
    const got = await timed(freshLive(cur, Date.now(), async () => { calls++; return 7; }, async () => { calls++; return undefined; }, LIGHT_MS, { gate }));
    assert.equal(got.waited, 0); assert.equal(calls, 0); assert.equal(got.out.oldS, undefined);
  } finally { mock.timers.reset(); }
});

test('C2 riga 2: oltre 45 s, versione uguale in 0,3 s: scheda subito, ora aggiornata', async () => {
  clock();
  try {
    const cur: Fresh = { state: st('a'), version: 7, at: T0 - STALE_MS - 1 };
    const got = await timed(freshLive(cur, Date.now(), () => after(300, 7), async () => undefined, LIGHT_MS, { gate: freshGate() }));
    assert.ok(got.waited <= 310); assert.equal(got.out.live.at, T0); assert.equal(got.out.oldS, undefined);
  } finally { mock.timers.reset(); }
});

test('C2 riga 3: oltre 45 s, versione cambiata, stato in 1 s: stato nuovo', async () => {
  clock();
  try {
    const cur: Fresh = { state: st('a'), version: 7, at: T0 - 50_000 };
    const got = await timed(freshLive(cur, Date.now(), () => after(100, 8), () => after(1_000, { state: st('b'), version: 8 }), LIGHT_MS, { gate: freshGate() }));
    assert.equal(got.out.live.version, 8); assert.equal(got.out.oldS, undefined); assert.ok(got.waited <= 1_110);
  } finally { mock.timers.reset(); }
});

test('C2 righe 4-6 (rossa): lettura leggera muta: avviso dopo 2 s; le 5 letture dopo non aspettano; il ricontrollo in sottofondo aggiorna lo stato dopo 8 s', async () => {
  clock();
  try {
    const gate = freshGate(); const later: Fresh[] = []; let lights = 0;
    let live: Fresh = { state: st('a'), version: 7, at: T0 - 50_000 };
    const light = () => { lights++; return after(8_000, 8); };
    const full = () => after(200, { state: st('b'), version: 8 });
    const opts = { gate, later: (f: Fresh) => { later.push(f); live = f; } };
    const first = await timed(freshLive(live, Date.now(), light, full, LIGHT_MS, opts));
    assert.equal(first.waited, LIGHT_MS); assert.equal(first.out.oldS, 50);
    assert.equal(CODA.oldData(first.out.oldS!), 'Dati di 50 s fa');
    for (let k = 0; k < 5; k++) {
      await advance(1_000, 100);
      const next = await timed(freshLive(live, Date.now(), light, full, LIGHT_MS, opts));
      assert.equal(next.waited, 0, `lettura ${k + 1}: nessuna attesa`);
      assert.equal(next.out.oldS, Math.round((Date.now() - live.at) / 1000), 'l’avviso dice l’età vera');
    }
    assert.equal(lights, 1, 'una sola lettura leggera in volo');
    await advance(2_000, 100); // il ricontrollo risponde a 8 s, poi lo stato in 0,2 s
    assert.equal(later.length, 1); assert.equal(later[0].version, 8);
    const fresh = await timed(freshLive(live, Date.now(), light, full, LIGHT_MS, opts));
    assert.equal(fresh.waited, 0); assert.equal(fresh.out.oldS, undefined, 'avviso sparito');
  } finally { mock.timers.reset(); }
});

test('C2 riga 7 (rossa): stato con intestazioni rapide e corpo fermo: dopo 3 s lo stato che c’è; la lettura dopo non si ferma', async () => {
  clock();
  try {
    const gate = freshGate();
    const cur: Fresh = { state: st('a'), version: 7, at: T0 - 60_000 };
    const got = await timed(freshLive(cur, Date.now(), () => after(100, 8), never, LIGHT_MS, { gate, later: () => undefined }));
    assert.ok(got.done); assert.equal(got.waited, 100 + FULL_MS); assert.equal(got.out.live.version, 7); assert.ok(got.out.oldS! >= 60);
    const next = await timed(freshLive(cur, Date.now(), () => after(100, 8), never, LIGHT_MS, { gate }));
    assert.equal(next.waited, 0);
  } finally { mock.timers.reset(); }
});

test('C2 riga 8: rete assente (errore subito): nessuna attesa di 2 s; backoff 15, 30, 60 s', async () => {
  clock();
  try {
    const gate = freshGate(); let lights = 0;
    const cur: Fresh = { state: st('a'), version: 7, at: T0 - 60_000 };
    const light = async () => { lights++; throw new TypeError('Failed to fetch'); };
    const got = await timed(freshLive(cur, Date.now(), light, async () => undefined, LIGHT_MS, { gate }));
    assert.equal(got.waited, 0); assert.equal(got.out.oldS, 60); assert.equal(lights, 1);
    assert.deepEqual([...BACKOFF_MS], [15_000, 30_000, 60_000]);
    await advance(14_000, 1_000); await freshLive(cur, Date.now(), light, async () => undefined, LIGHT_MS, { gate });
    assert.equal(lights, 1, 'dentro i 15 s nessun tentativo');
    await advance(1_000, 1_000); await freshLive(cur, Date.now(), light, async () => undefined, LIGHT_MS, { gate });
    assert.equal(lights, 2);
    await advance(29_000, 1_000); await freshLive(cur, Date.now(), light, async () => undefined, LIGHT_MS, { gate });
    assert.equal(lights, 2, 'poi 30 s');
    await advance(1_000, 1_000); await freshLive(cur, Date.now(), light, async () => undefined, LIGHT_MS, { gate });
    assert.equal(lights, 3);
    await advance(60_000, 1_000); await freshLive(cur, Date.now(), light, async () => undefined, LIGHT_MS, { gate });
    assert.equal(lights, 4, 'poi 60 s');
    await advance(60_000, 1_000);
    const ok = await freshLive(cur, Date.now(), async () => 7, async () => undefined, LIGHT_MS, { gate });
    assert.equal(ok.oldS, undefined); assert.equal(gate.fails, 0, 'dopo un tentativo riuscito il backoff ricomincia da 15 s');
  } finally { mock.timers.reset(); }
});

test('C2 riga 9: rete lenta, leggera 1,5 s e completa 4 s: dopo 4,5 s lo stato che c’è, poi il nuovo in sottofondo', async () => {
  clock();
  try {
    const later: Fresh[] = [];
    const cur: Fresh = { state: st('a'), version: 7, at: T0 - 46_000 };
    const got = await timed(freshLive(cur, Date.now(), () => after(1_500, 8), () => after(4_000, { state: st('b'), version: 8 }), LIGHT_MS, { gate: freshGate(), later: f => later.push(f) }));
    assert.equal(got.waited, 1_500 + FULL_MS); assert.ok(got.waited <= LIGHT_MS + FULL_MS); assert.equal(got.out.live.version, 7);
    await advance(1_100, 100);
    assert.equal(later.length, 1); assert.equal(later[0].version, 8);
  } finally { mock.timers.reset(); }
});

test('C2, una lettura non aspetta mai più di 5 s: 300 casi a caso (seme 20261218)', async () => {
  clock();
  try {
    const rnd = seeded(20261218);
    for (let c = 0; c < 300; c++) {
      const gate = freshGate();
      let live: Fresh = { state: st('a'), version: 7, at: Date.now() - 46_000 - Math.floor(rnd() * 60_000) };
      for (let k = 0; k < 6; k++) {
        const lightMs = [100, 1_500, 2_500, 8_000, -1][Math.floor(rnd() * 5)];
        const fullMs = [200, 2_000, 4_000, -1][Math.floor(rnd() * 4)];
        const v = rnd() < 0.5 ? live.version : live.version + 1;
        const light = () => lightMs < 0 ? Promise.reject(new TypeError('rete')) : after(lightMs, v);
        const full = () => fullMs < 0 ? never<{ state: State; version: number }>() : after(fullMs, { state: st('n'), version: v });
        const t = Date.now(); const at = live.at;
        const got = await timed(freshLive(live, t, light, full, LIGHT_MS, { gate, later: f => { if (f.version >= live.version) live = f; } }));
        assert.ok(got.done && got.waited <= LIGHT_MS + FULL_MS, `caso ${c}.${k}: ${got.waited} ms`);
        if (got.out.live.version >= live.version) live = got.out.live;
        if (got.out.oldS !== undefined) assert.equal(got.out.oldS, Math.round((t - at) / 1000), `caso ${c}.${k}: età vera`);
        await advance(Math.floor(rnd() * 20) * 1_000, 1_000);
      }
    }
  } finally { mock.timers.reset(); }
});

test('C2 riga 10: salvataggio con corpo fermo: dopo 20 s esito «rete» (0), così la coda ripete con lo stesso requestId', async () => {
  clock();
  const real = globalThis.fetch;
  try {
    globalThis.fetch = (async () => new Response(new ReadableStream({ start() { /* il corpo non arriva mai */ } }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
    const got = await timed(cellaJson('/api/workspace', { method: 'POST' }, 20_000));
    assert.ok(got.done); assert.equal(got.out.status, 0); assert.equal(got.out.data, undefined);
    assert.ok(got.waited >= 19_990 && got.waited <= 20_010, `${got.waited}`);
  } finally { globalThis.fetch = real; mock.timers.reset(); }
});
