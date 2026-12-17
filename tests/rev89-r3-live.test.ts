/**
 * Revisione del reparto alla #89, gruppo r3, M6 (17/12/2026): la query del Magazzino dal vivo (LIVE_SQL) usa l'indice
 * workspace_audit_events sull'intervallo di `at`. Su 200.000 righe: piano con `at>?`, tempo ≤ 5 ms, e le stesse righe nello
 * stesso ordine della query di prima, anche con più righe alla stessa ora. Database node:sqlite in memoria, solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { LIVE_SQL } from '../lib/server/pallet-live.ts';
import { migrations } from './helpers/d1.ts';

/** La query di prima (a4d0695), solo per il confronto. */
const OLD_SQL = 'SELECT id, at, action, detail, actor FROM workspace_audit WHERE workspace_id = ? AND continuation = 0 AND (at > ? OR (at = ? AND id > ?)) AND action LIKE \'pallet.%\' ORDER BY at, id LIMIT ?';

function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }

test('#10 LIVE_SQL su 200.000 righe: indice sull\'intervallo di at, ≤ 5 ms, stesse righe e stesso ordine di prima', async () => {
  const db = new DatabaseSync(':memory:');
  for (const s of await migrations()) db.exec(s);
  const r = rng(20261217);
  const insert = db.prepare('INSERT INTO workspace_audit (id, workspace_id, at, action, detail, actor, moves, version, continuation) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)');
  const start = Date.parse('2026-06-01T00:00:00.000Z');
  const actions = ['pallet.read', 'pallet.place', 'order.create', 'lot.receive', 'pallet.load'];
  db.exec('BEGIN');
  let t = start;
  for (let i = 0; i < 200_000; i++) {
    // Circa una riga su tre ha la stessa ora della precedente (salvataggi con più righe).
    if (r() > 0.33) t += 1 + Math.floor(r() * 120_000);
    insert.run(`id-${Math.floor(r() * 1e9).toString(36)}-${i}`, i % 50 === 0 ? 'altro-archivio' : 'prima-colazione', new Date(t).toISOString(), actions[Math.floor(r() * actions.length)], 'PROVA', i, r() > 0.95 ? 1 : 0);
  }
  db.exec('COMMIT');
  db.exec('ANALYZE');

  const plan = (sql: string) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all('prima-colazione', 'x', 'x', 'x', 100).map(row => String((row as { detail: string }).detail)).join('\n');
  assert.match(plan(LIVE_SQL), /INDEX workspace_audit_events \(workspace_id=\? AND continuation=\? AND at>\?\)/);
  assert.doesNotMatch(plan(OLD_SQL), /at>\?/, 'controllo: la query di prima non usava l\'intervallo');

  // Segni presi da righe vere (stessa ora con id diversi) e a caso: stesse righe, stesso ordine.
  const all = db.prepare("SELECT id, at FROM workspace_audit WHERE workspace_id = 'prima-colazione' ORDER BY at, id").all() as { id: string; at: string }[];
  const newStmt = db.prepare(LIVE_SQL), oldStmt = db.prepare(OLD_SQL);
  for (let k = 0; k < 300; k++) {
    const pick = all[Math.floor(r() * all.length)];
    const mark = r() > 0.2 ? pick : { at: new Date(start + Math.floor(r() * (t - start))).toISOString(), id: r() > 0.5 ? '' : pick.id };
    const args = ['prima-colazione', mark.at, mark.at, mark.id, 100] as const;
    assert.deepEqual(newStmt.all(...args), oldStmt.all(...args), `segno ${k}: ${mark.at}|${mark.id}`);
  }

  // Tempo: segno di oggi (le ultime ore), il caso di tutti i giorni.
  const recent = all[all.length - 500];
  const args = ['prima-colazione', recent.at, recent.at, recent.id, 100] as const;
  const times: number[] = [];
  for (let k = 0; k < 15; k++) { const s = performance.now(); newStmt.all(...args); times.push(performance.now() - s); }
  times.sort((a, b) => a - b);
  const median = times[7];
  const oldTimes: number[] = [];
  for (let k = 0; k < 5; k++) { const s = performance.now(); oldStmt.all(...args); oldTimes.push(performance.now() - s); }
  oldTimes.sort((a, b) => a - b);
  console.log(`LIVE_SQL su 200.000 righe: nuova ${median.toFixed(2)} ms (mediana di 15), vecchia ${oldTimes[2].toFixed(2)} ms (mediana di 5)`);
  assert.ok(median <= 5, `nuova ${median} ms`);
});
