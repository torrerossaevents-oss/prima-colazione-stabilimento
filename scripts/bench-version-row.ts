/**
 * G2-2: tempo di readVersionRow (lib/server/version.ts), la lettura della versione che /api/workspace/live fa a ogni
 * lettura della pagina Linea. D1 locale di Miniflare (workerd, lo stesso motore di `npm run dev` e `npm start`), con una
 * riga dell'archivio grande come quella vera: stati inventati del generatore di scripts/bench-workspace.ts, a 30 e a 90
 * giorni, sia la parte che resta nella riga dopo il trasferimento in archivio sia lo stato intero (0,6 e 1,8 MB).
 * Il tempo si misura dentro il Worker (come una richiesta vera): stessa query (VERSION_SQL), ms a metà, 95° percentile e
 * massimo su 1.000 letture (l'orologio di workerd va a passi di 1 ms); per confronto la stessa misura di `SELECT 1` e
 * della lettura della riga con il payload; tempo del database (meta.duration di D1) e righe lette.
 * Uso: node --experimental-strip-types scripts/bench-version-row.ts
 */
import { synthetic } from './bench-workspace.ts';
import { partition } from '../lib/archive.ts';
import { addDays } from '../lib/domain.ts';
import { VERSION_SQL } from '../lib/server/version.ts';
import { WORKSPACE_ID } from '../lib/server/workspace.ts';
import { migrations } from '../tests/helpers/d1.ts';

const RUNS = 1_000;
const worker = `export default { async fetch(request, env) {
  const { sql, id, runs } = await request.json();
  const time = async (query, bind) => { const out = []; for (let i = 0; i < runs; i++) { const start = performance.now(); const s = env.DB.prepare(query); await (bind ? s.bind(id) : s).first(); out.push(performance.now() - start); } return out; };
  const db = []; let rowsRead = null;
  for (let i = 0; i < runs; i++) { const meta = (await env.DB.prepare(sql).bind(id).all()).meta; db.push(meta.duration); rowsRead = meta.rows_read ?? null; }
  return Response.json({ version: await time(sql, true), one: await time('SELECT 1', false), payload: await time('SELECT payload, version, last_request_id, updated_at FROM workspaces WHERE id = ?', true), db, rowsRead });
} };`;
const stats = (values: number[]) => { const v = [...values].sort((a, b) => a - b); const at = (q: number) => +v[Math.min(v.length - 1, Math.floor(q * v.length))].toFixed(2); return { mid: at(0.5), p95: at(0.95), max: at(1) }; };
const { Miniflare } = await import('miniflare');
const mf = new Miniflare({ modules: true, script: worker, d1Databases: ['DB'] });
const rows = [];
try {
  const db = await mf.getD1Database('DB');
  for (const statement of await migrations()) await db.prepare(statement).run();
  for (const days of [30, 90]) {
    const state = synthetic(days);
    for (const [kind, payload] of [['riga dopo l’archivio', JSON.stringify(partition(state, addDays('2026-01-01', days - 1)).hot)], ['stato intero', JSON.stringify(state)]] as const) {
      await db.prepare('DELETE FROM workspaces').run();
      await db.prepare("INSERT INTO workspaces (id, payload, version, request_ids, updated_at, last_request_id) VALUES (?, ?, 1234, '[]', ?, ?)").bind(WORKSPACE_ID, payload, '2026-12-12T08:00:00.000Z', 'prova-' + 'x'.repeat(30)).run();
      await mf.dispatchFetch('http://prova/', { method: 'POST', body: JSON.stringify({ sql: VERSION_SQL, id: WORKSPACE_ID, runs: 20 }) });
      const r = await (await mf.dispatchFetch('http://prova/', { method: 'POST', body: JSON.stringify({ sql: VERSION_SQL, id: WORKSPACE_ID, runs: RUNS }) })).json() as { version: number[]; one: number[]; payload: number[]; db: number[]; rowsRead: number | null };
      const v = stats(r.version), one = stats(r.one), p = stats(r.payload), d = stats(r.db);
      rows.push({ giorni: days, riga: kind, kB: Math.round(payload.length / 1024), versioneMeta: v.mid, versioneP95: v.p95, versioneMax: v.max, select1Meta: one.mid, select1P95: one.p95, select1Max: one.max, dbMeta: d.mid, dbMax: d.max, conPayloadMeta: p.mid, righeLette: r.rowsRead });
    }
  }
} finally { await mf.dispose(); }
console.table(rows);
