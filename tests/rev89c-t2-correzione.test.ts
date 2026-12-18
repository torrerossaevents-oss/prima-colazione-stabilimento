/**
 * Terzo ricontrollo alla #89, gruppo t2: correzioni dopo il collaudo (18/12/2026). Righe 15-19 della tabella C1
 * (revisione-89c/gruppo-t2.md). Orologio finto, memoria finta. Solo dati PROVA.
 * - Righe 15-16: la coda si svuota senza un invio riuscito (presa da un'altra scheda, rifiuto vero): niente più
 *   «Rete assente: 0 da mandare».
 * - Righe 17-19: id della scheda (claimTab). Una scheda duplicata (sessionStorage copiato) non tiene lo stesso id
 *   dell'originale aperta; la ricarica sì; una pagina morta senza pagehide prende un id nuovo e la sua coda vecchia
 *   arriva dopo 60 s (niente perso).
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { PalletAction, PalletRead } from '../lib/pallets.ts';
import { claimTab, queueLine, queueStore, SaveQueue, type QueueItem, type SendResult } from '../lib/pallets-read.ts';
import { CELLA } from '../lib/pedane-parole.ts';

const T0 = Date.parse('2026-12-20T08:00:00.000Z');
const r = (code: string, k = 0): PalletRead => ({ at: new Date(T0 + k * 1000).toISOString(), code, esito: 'ok' });
const codesOf = (a: PalletAction) => a.type === 'pallet.read' ? [...(a.earlier ?? []), a.read].map(x => x.code) : [`posto:${(a as unknown as { code: string }).code}`];
async function settle() { for (let k = 0; k < 20; k++) await Promise.resolve(); }
async function advance(ms: number, step = 50) { for (let t = 0; t < ms; t += step) { mock.timers.tick(step); await settle(); } }
function memoryStorage() {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); }, map: m };
}
function server() {
  const receipts = new Set<string>(); const saved: string[] = [];
  const mode: { now: 'ok' | 'rete' | 400 } = { now: 'ok' };
  const send = async (action: PalletAction, id: string): Promise<SendResult> => {
    if (mode.now === 'rete') return { ok: false, status: 0 };
    if (mode.now === 400) return { ok: false, status: 400, error: 'Lettura non valida' };
    if (!receipts.has(id)) { receipts.add(id); saved.push(...codesOf(action)); }
    return { ok: true };
  };
  return { send, saved, mode };
}
let n = 0; const newId = () => `req-${++n}`;
function tab(disk: ReturnType<typeof memoryStorage>, name: string, send: (a: PalletAction, id: string) => Promise<SendResult>) {
  const st = queueStore(disk, name, () => Date.now());
  const seen: boolean[] = [];
  const q = new SaveQueue(send, newId, { onSave: s => st.save(s), onChange: i => { seen.push(i.offline); }, taken: () => st.takenIds() }, 0, 1_000);
  const s = st.load(); if (s) q.restore(s);
  return { st, q, seen, alive: () => { if (q.waiting) st.save(q.snapshot()); q.adopt(st.adopt()); } };
}
const line = (t: ReturnType<typeof tab>) => queueLine({ ready: true, offline: t.q.isOffline, waiting: t.q.waiting, inFlight: t.q.inFlight, others: t.st.others() });

test('C1 riga 15 (rossa): coda presa da un\'altra scheda mentre era senza rete: la scheda vuota non dice «Rete assente: 0»', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const disk = memoryStorage(); const srv = server(); srv.mode.now = 'rete';
    const A = tab(disk, 'A', srv.send);
    A.q.push({ kind: 'read', read: r('P2612200001') });
    await advance(500);
    assert.equal(line(A), CELLA.queueOffline(1));
    A.q.stop(); mock.timers.tick(61_000); await settle(); // A sospesa oltre 60 s (niente timer)
    srv.mode.now = 'ok';
    const B = tab(disk, 'B', srv.send); B.alive(); await advance(1_000);
    assert.deepEqual(srv.saved, ['P2612200001'], 'B la manda una volta');
    A.q.wake(); await advance(2_000); // evento online in A
    assert.equal(A.q.waiting, 0);
    assert.equal(A.q.isOffline, false, 'coda vuota: niente «senza rete»');
    assert.equal(line(A), CELLA.queueSent);
    assert.deepEqual(srv.saved, ['P2612200001'], 'niente doppio');
  } finally { mock.timers.reset(); }
});

test('C1 riga 16 (rossa): rifiuto vero (400) dell\'ultima lettura dopo una rete persa: «Tutto mandato», non «Rete assente: 0»', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const disk = memoryStorage(); const srv = server(); srv.mode.now = 'rete';
    const A = tab(disk, 'A', srv.send);
    A.q.push({ kind: 'read', read: r('P2612200001') });
    await advance(500);
    assert.equal(A.q.isOffline, true);
    srv.mode.now = 400; await advance(3_000);
    assert.equal(A.q.waiting, 0);
    assert.equal(line(A), CELLA.queueSent);
  } finally { mock.timers.reset(); }
});

test('C1 riga 15: con letture ancora in coda la scritta «Rete assente» resta finché non arriva un ok (come prima)', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const disk = memoryStorage(); const srv = server(); srv.mode.now = 'rete';
    const A = tab(disk, 'A', srv.send);
    A.q.push({ kind: 'read', read: r('P2612200001') }); A.q.push({ kind: 'read', read: r('P2612200002', 1) });
    await advance(500);
    A.q.wake(); await advance(100);
    assert.equal(line(A), CELLA.queueOffline(2), 'wake non toglie lo stato senza rete');
  } finally { mock.timers.reset(); }
});

function session() { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m }; }
const copy = (s: ReturnType<typeof session>) => { const c = session(); for (const [k, v] of s.m) c.m.set(k, v); return c; };

test('C1 riga 17: scheda duplicata (sessionStorage copiato) con l\'originale aperta: id nuovo, la lettura di ognuna arriva una volta', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const disk = memoryStorage(); const srv = server(); srv.mode.now = 'rete';
    const s1 = session();
    const c1 = claimTab(s1, disk, newId, () => Date.now());
    const A1 = tab(disk, c1.id, srv.send);
    A1.q.push({ kind: 'read', read: r('a1') }); await advance(100);
    const s2 = copy(s1); // duplica la scheda
    const c2 = claimTab(s2, disk, newId, () => Date.now());
    assert.notEqual(c2.id, c1.id, 'la copia non usa l\'id dell\'originale aperta');
    const A2 = tab(disk, c2.id, srv.send);
    A2.q.push({ kind: 'read', read: r('b1') }); await advance(100);
    // A1 si ricarica: pagehide toglie il segno, la pagina nuova ritrova lo stesso id e la sua coda.
    c1.release(); A1.q.stop();
    const c1b = claimTab(s1, disk, newId, () => Date.now());
    assert.equal(c1b.id, c1.id, 'ricarica: stesso id');
    const A1b = tab(disk, c1b.id, srv.send);
    assert.equal(A1b.q.waiting, 1, 'ritrova a1');
    srv.mode.now = 'ok'; A1b.q.wake(); A2.q.wake(); await advance(5_000);
    assert.deepEqual([...srv.saved].sort(), ['a1', 'b1']);
  } finally { mock.timers.reset(); }
});

// Riga 18 cambiata dal quarto ricontrollo 89d (U2, tests/rev89d-u2-coda.test.ts): con il segno vecchio di un'altra pagina
// (morta, o sospesa da oltre 1 minuto e copiata) l'id è nuovo; prima era lo stesso. La coda vecchia la prende load/adopt.
test('C1 riga 18 (cambiata da 89d U2): ricarica (pagehide): stesso id; segno di un\'altra pagina, anche vecchio: id nuovo', () => {
  let now = T0; const disk = memoryStorage(); const s = session();
  const a = claimTab(s, disk, newId, () => now);
  a.release();
  assert.equal(claimTab(s, disk, newId, () => now).id, a.id, 'dopo pagehide');
  const b = claimTab(s, disk, newId, () => now); // senza pagehide (segno di un'altra pagina, fresco)
  assert.notEqual(b.id, a.id);
  now += 61_000; // pagina morta (o sospesa) da oltre 1 minuto senza pagehide
  const c = claimTab(s, disk, newId, () => now);
  assert.notEqual(c.id, b.id, 'segno vecchio: id nuovo');
  c.release();
  assert.equal(claimTab(s, disk, newId, () => now).id, c.id, 'e la sua ricarica ritrova il suo');
});

test('C1 riga 19: pagina morta senza pagehide e ricaricata subito: id nuovo, la coda vecchia arriva dopo 60 s, una volta', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const disk = memoryStorage(); const srv = server(); srv.mode.now = 'rete';
    const s = session();
    const c1 = claimTab(s, disk, newId, () => Date.now());
    const A = tab(disk, c1.id, srv.send);
    A.q.push({ kind: 'read', read: r('a1') }); await advance(100);
    A.q.stop(); // pagina uccisa: niente pagehide
    srv.mode.now = 'ok';
    const c2 = claimTab(s, disk, newId, () => Date.now());
    assert.notEqual(c2.id, c1.id);
    const B = tab(disk, c2.id, srv.send);
    assert.equal(line(B), CELLA.queueWaiting(1), 'la coda vecchia si conta: niente «Tutto mandato»');
    for (let k = 0; k < 4; k++) { await advance(20_000, 500); B.alive(); }
    await advance(2_000);
    assert.deepEqual(srv.saved, ['a1']);
    assert.equal(line(B), CELLA.queueSent);
  } finally { mock.timers.reset(); }
});
