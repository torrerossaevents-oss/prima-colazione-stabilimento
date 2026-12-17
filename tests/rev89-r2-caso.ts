/**
 * Un caso a caso della coda dell'iPad (revisione 89, gruppo r2): elementi, risposte del server, poi la ricarica con un
 * server che dice sempre ok. Usato dalla prova delle proprietà (tests/rev89-r2-coda.test.ts) e dal confronto
 * prima/dopo con lo stesso seme. Va chiamato con l'orologio finto acceso (mock.timers). Solo dati PROVA.
 */
import { mock } from 'node:test';
import type { PalletAction, PalletRead } from '../lib/pallets.ts';
import { queueStore, type QueueItem, type SaveQueue, type SendResult } from '../lib/pallets-read.ts';

const T0 = Date.parse('2026-12-17T08:00:00.000Z');
const r = (code: string, k = 0): PalletRead => ({ at: new Date(T0 + k * 1000).toISOString(), code, esito: 'ok' });
const place = (code: string) => ({ type: 'pallet.place', code, l: 'LA05' }) as unknown as PalletAction;
const readsOf = (a: PalletAction) => a.type === 'pallet.read' ? [...(a.earlier ?? []), a.read].map(x => x.code) : [];
async function settle() { for (let k = 0; k < 20; k++) await Promise.resolve(); }
async function advance(ms: number, step = 10) { for (let t = 0; t < ms; t += step) { mock.timers.tick(step); await settle(); } }
function memoryStorage() {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); } };
}
function fakeServer(script: (call: number, action: PalletAction, id: string) => SendResult) {
  let call = 0;
  return { send: async (action: PalletAction, id: string) => script(call++, action, id) };
}
let ids = 0; const newId = () => `req-${++ids}`;
const OUTDATED: SendResult = { ok: false, status: 409, code: 'page-outdated', error: 'Pagina vecchia' } as SendResult;

const ANSWERS: SendResult[] = [
  { ok: true }, { ok: true }, { ok: true },
  { ok: false, status: 0 }, { ok: false, status: 503 },
  { ok: false, status: 409 }, { ok: false, status: 409, state: {} as never }, OUTDATED,
  { ok: false, status: 401 }, { ok: false, status: 400, error: 'no' }, { ok: false, status: 403, error: 'no' }, { ok: false, status: 422, error: 'no' },
];
/** Un caso: elementi, risposte del server; poi la ricarica con un server che dice sempre ok. */
export async function caso(rnd: () => number, Queue: typeof SaveQueue) {
  const disk = memoryStorage();
  const items: QueueItem[] = []; const n = 1 + Math.floor(rnd() * 5);
  for (let k = 0; k < n; k++) items.push(rnd() < 0.7 ? { kind: 'read', read: r(`R${k}`, k) } : { kind: 'action', action: place(`A${k}`), recheck: () => place(`A${k}`) });
  const script = Array.from({ length: 12 }, () => ANSWERS[Math.floor(rnd() * ANSWERS.length)]);
  const saved: string[] = []; const refused: string[] = []; const conflicted: string[] = []; const done = new Set<string>();
  const posts: { at: number; after?: SendResult }[] = [];
  const label = (a: PalletAction) => a.type === 'pallet.read' ? readsOf(a) : [(a as unknown as { code: string }).code];
  const store = queueStore(disk, 'c', () => Date.now());
  let last: SendResult | undefined;
  const srv = fakeServer((call, a, id) => {
    const res = script[call] ?? { ok: true };
    posts.push({ at: Date.now(), after: last }); last = res;
    if (res.ok && !done.has(id)) { done.add(id); saved.push(...label(a)); }
    if (!res.ok && [400, 403, 422].includes(res.status)) refused.push(...label(a));
    if (!res.ok && res.status === 409 && res.state && a.type !== 'pallet.read') conflicted.push(...label(a));
    return res;
  });
  const q = new Queue(srv.send, newId, { onSave: s => store.save(s) }, 0, 1_000);
  for (const it of items) q.push(it);
  await advance(90_000, 250);
  q.stop();
  const left = q.waiting;
  // Ricarica: la coda salvata riparte con un server che risponde ok.
  const okSrv = fakeServer((_, a, id) => { if (!done.has(id)) { done.add(id); saved.push(...label(a)); } return { ok: true }; });
  const q2 = new Queue(okSrv.send, newId);
  const snap = queueStore(disk, 'c', () => Date.now()).load();
  if (snap) q2.restore(snap);
  await advance(5_000, 50);
  q2.stop();
  return { n, items: items.map(it => it.kind === 'read' ? it.read.code : (it.action as unknown as { code: string }).code), script: script.map(s => s.ok ? 'ok' : `${s.status}${s.state ? 's' : ''}${s.code ? 'v' : ''}`), saved, refused, conflicted, left, posts, after: q2.waiting };
}

