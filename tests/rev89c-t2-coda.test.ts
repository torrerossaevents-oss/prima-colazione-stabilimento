/**
 * Terzo ricontrollo del reparto alla #89 (18/12/2026), gruppo t2, C1 (medio 4): gli elementi presi da un'altra scheda e
 * poi ripresi con adopt. Prima tenevano lo stesso qid, ancora fra quelli «presi» della scheda: save non li scriveva e
 * flush toglieva l'originale E la copia (persi in silenzio, «Tutto mandato»). Ora ogni elemento ripreso prende un qid
 * nuovo (requestId e redo restano). Righe 2, 3, 5, 8, 10 della tabella C1 (revisione-89c/gruppo-t2.md). Orologio finto.
 * Solo dati PROVA.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { PalletAction, PalletRead } from '../lib/pallets.ts';
import { queueLine, queueStore, SaveQueue, type QueueItem, type SendResult } from '../lib/pallets-read.ts';
import { CELLA } from '../lib/pedane-parole.ts';

const T0 = Date.parse('2026-12-20T08:00:00.000Z');
const r = (code: string, k = 0): PalletRead => ({ at: new Date(T0 + k * 1000).toISOString(), code, esito: 'ok' });
const place = (code: string): QueueItem => ({ kind: 'action', action: { type: 'pallet.place', code, l: 'LA05' } as unknown as PalletAction, redo: { reads: [], now: new Date(T0).toISOString(), type: 'pallet.place', bip: 1 } });
const codesOf = (a: PalletAction) => a.type === 'pallet.read' ? [...(a.earlier ?? []), a.read].map(x => x.code) : [`posto:${(a as unknown as { code: string }).code}`];
async function settle() { for (let k = 0; k < 20; k++) await Promise.resolve(); }
async function advance(ms: number, step = 50) { for (let t = 0; t < ms; t += step) { mock.timers.tick(step); await settle(); } }
function memoryStorage() {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); }, map: m };
}
/** Server con le ricevute. `mode` cambia l'esito per tutte le chiamate dopo. */
function server() {
  const receipts = new Set<string>(); const saved: string[] = []; const ids: Record<string, string[]> = {};
  const mode: { now: 'ok' | 'rete' | 401 | 'outdated' } = { now: 'ok' };
  const send = async (action: PalletAction, id: string): Promise<SendResult> => {
    if (mode.now === 'rete') return { ok: false, status: 0 };
    if (mode.now === 401) return { ok: false, status: 401 };
    if (mode.now === 'outdated') return { ok: false, status: 409, code: 'page-outdated' };
    if (!receipts.has(id)) { receipts.add(id); for (const c of codesOf(action)) { saved.push(c); (ids[c] ??= []).push(id); } }
    return { ok: true };
  };
  return { send, saved, ids, mode };
}
let n = 0; const newId = () => `req-${++n}`;
function tab(disk: ReturnType<typeof memoryStorage>, name: string, srv: ReturnType<typeof server>) {
  const st = queueStore(disk, name, () => Date.now());
  const local: { mode?: 'ok' | 'rete' | 401 | 'outdated' } = {};
  const send = (a: PalletAction, id: string) => { if (local.mode && local.mode !== 'ok') { const keep = srv.mode.now; srv.mode.now = local.mode; const p = srv.send(a, id); srv.mode.now = keep; return p; } return srv.send(a, id); };
  const q = new SaveQueue(send, newId, { onSave: s => st.save(s), taken: () => st.takenIds() }, 0, 1_000);
  return { st, q, local, alive: () => { if (q.waiting) st.save(q.snapshot()); q.adopt(st.adopt()); } };
}
const line = (t: ReturnType<typeof tab>) => queueLine({ ready: true, offline: t.q.isOffline, waiting: t.q.waiting, inFlight: t.q.inFlight, others: t.st.others() });
const onDisk = (disk: ReturnType<typeof memoryStorage>) => [...disk.map.values()].flatMap(v => (JSON.parse(v) as { items: QueueItem[] }).items).flatMap(it => it.kind === 'read' ? [it.read.code] : codesOf(it.action));

/** Righe 1-2: A ferma su 401 con R1, R2, M; B le prende; A legge R3; B si ferma (pagina vecchia) oltre 60 s; A riprende. */
async function pingPong(noticeFirst: boolean) {
  const disk = memoryStorage(); const srv = server();
  const A = tab(disk, 'A', srv); A.local.mode = 401;
  A.q.push({ kind: 'read', read: r('P2612200001') }); A.q.push({ kind: 'read', read: r('P2612200002', 1) }); A.q.push(place('P2612200003'));
  await advance(200);
  assert.equal(A.q.halted, 'login');
  mock.timers.tick(61_000); await settle(); // A sospesa oltre 60 s
  const B = tab(disk, 'B', srv); B.local.mode = 'outdated';
  B.alive(); await advance(200);
  assert.equal(B.q.halted, 'outdated'); assert.equal(B.q.waiting, 2, 'pacchetto R1+R2 chiuso (sealBatch) e M');
  if (noticeFirst) { A.q.push({ kind: 'read', read: r('P2612200004', 4) }); await advance(100); } // riga 1: A scrive solo R3
  mock.timers.tick(61_000); await settle(); // B ferma oltre 60 s
  A.alive(); await advance(100); // A riprende la chiave di B
  return { disk, srv, A, B };
}

test('C1 riga 2 (rossa): A riprende la chiave di B dopo essersi accorta della presa: qid nuovi, niente perso, una volta sola', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const { disk, srv, A, B } = await pingPong(true);
    const kept = onDisk(disk);
    for (const c of ['P2612200001', 'P2612200002', 'posto:P2612200003', 'P2612200004']) assert.ok(kept.includes(c), `${c} nella memoria dell'iPad`);
    assert.notEqual(line(A), CELLA.queueSent);
    A.local.mode = 'ok'; A.q.wake(); await advance(3_000);
    assert.deepEqual([...srv.saved].sort(), ['P2612200001', 'P2612200002', 'P2612200004', 'posto:P2612200003']);
    assert.equal(A.q.waiting, 0); assert.equal(line(A), CELLA.queueSent);
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 3 (rossa): A riprende prima di accorgersi della presa (nessun save in mezzo): stesso esito', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const { disk, srv, A, B } = await pingPong(false);
    const kept = onDisk(disk);
    for (const c of ['P2612200001', 'P2612200002', 'posto:P2612200003']) assert.equal(kept.filter(x => x === c).length, 1, `${c} una volta nella memoria`);
    A.local.mode = 'ok'; A.q.wake(); await advance(3_000);
    assert.deepEqual([...srv.saved].sort(), ['P2612200001', 'P2612200002', 'posto:P2612200003']);
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 2: il «Metti al posto» ripreso tiene il suo requestId (il server non fa doppioni)', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const disk = memoryStorage(); const srv = server();
    const A = tab(disk, 'A', srv); A.local.mode = 'rete';
    A.q.push(place('P2612200011')); await advance(200); // partito con un requestId, risposta persa
    const first = (JSON.parse(disk.getItem('pedane-cella-coda:A')!) as { items: (QueueItem & { requestId?: string; qid?: string })[] }).items[0];
    A.q.stop(); mock.timers.tick(61_000); await settle();
    const B = tab(disk, 'B', srv); B.local.mode = 'rete'; B.alive(); await advance(100);
    const copy = (JSON.parse(disk.getItem('pedane-cella-coda:B')!) as { items: (QueueItem & { requestId?: string; qid?: string })[] }).items[0];
    assert.equal(copy.requestId, first.requestId, 'stesso requestId'); assert.notEqual(copy.qid, first.qid, 'qid nuovo');
    B.q.stop(); A.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 5: ping-pong A↔B tre volte con 401 e 409 a turno: ogni elemento salvato una volta, mai «Tutto mandato» prima', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const disk = memoryStorage(); const srv = server();
    const A = tab(disk, 'A', srv); const B = tab(disk, 'B', srv);
    const codes: string[] = [];
    A.local.mode = 401; B.local.mode = 'outdated';
    for (let turn = 0; turn < 6; turn++) {
      const [me, other] = turn % 2 ? [B, A] : [A, B];
      const code = `P26122001${turn}0`; codes.push(code);
      me.q.push({ kind: 'read', read: r(code, turn) }); await advance(200);
      if (turn % 2 === 0) me.q.wake(); // 401: nuovo accesso, ancora 401
      mock.timers.tick(61_000); await settle();
      other.alive(); await advance(200);
      for (const t of [A, B]) assert.notEqual(line(t), CELLA.queueSent, `turno ${turn}`);
      const kept = onDisk(disk);
      for (const c of codes) assert.ok(kept.includes(c), `turno ${turn}: ${c} nella memoria`);
    }
    A.local.mode = 'ok'; A.q.wake();
    for (let k = 0; k < 4; k++) { mock.timers.tick(61_000); await settle(); A.alive(); await advance(2_000); }
    for (const c of codes) assert.equal(srv.saved.filter(x => x === c).length, 1, c);
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 8: due schede senza rete, il controllo dei 20 s prima della riprova: niente perso, «Tutto mandato» solo dopo tutti gli ok', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const disk = memoryStorage(); const srv = server(); srv.mode.now = 'rete';
    const A = tab(disk, 'A', srv); const B = tab(disk, 'B', srv);
    A.q.push({ kind: 'read', read: r('P2612200201') }); A.q.push(place('P2612200202')); B.q.push({ kind: 'read', read: r('P2612200203') });
    await advance(200);
    A.q.stop(); mock.timers.tick(61_000); await settle();
    B.alive(); await advance(100); // B prende A
    A.q.wake(); A.q.push({ kind: 'read', read: r('P2612200204') }); await advance(100);
    B.q.stop(); mock.timers.tick(61_000); await settle();
    A.alive(); await advance(100); // A riprende B (anche le sue di prima)
    for (const t of [A, B]) assert.notEqual(line(t), CELLA.queueSent);
    srv.mode.now = 'ok'; A.q.wake(); B.q.wake(); await advance(12_000, 100);
    assert.deepEqual([...srv.saved].sort(), ['P2612200201', 'P2612200203', 'P2612200204', 'posto:P2612200202']);
    assert.equal(line(A), CELLA.queueSent);
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

// Riga 10 cambiata dal quarto ricontrollo 89d (U1, tests/rev89d-u2-coda.test.ts): con la memoria piena la chiave vecchia
// resta (una ricarica non perde le letture scritte prima). Qui nessuna scrittura riesce, nemmeno quella più corta: dopo
// 60 s B prende la copia vecchia e A, al risveglio, toglie solo quell'elemento (qid). Niente perso, niente doppio.
test('C1 riga 10 (cambiata da 89d U1): memoria piena dopo che la chiave era scritta: la chiave vecchia resta, niente doppio', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const disk = memoryStorage(); let full = false;
    const d = { ...disk, get length() { return disk.length; }, setItem: (k: string, v: string) => { if (full && k.endsWith(':A')) throw new Error('piena'); disk.setItem(k, v); } };
    const srv = server(); srv.mode.now = 'rete';
    const st = queueStore(d, 'A', () => Date.now());
    const q = new SaveQueue(srv.send, newId, { onSave: s => st.save(s), taken: () => st.takenIds() }, 0, 1_000);
    q.push({ kind: 'read', read: r('P2612200301') }); await advance(100);
    assert.ok(disk.getItem('pedane-cella-coda:A'));
    full = true;
    q.push({ kind: 'read', read: r('P2612200302', 1) }); await advance(100);
    assert.ok(disk.getItem('pedane-cella-coda:A'), 'la chiave vecchia resta');
    mock.timers.tick(61_000); await settle();
    const B = tab(disk, 'B', srv); B.alive();
    assert.equal(B.q.waiting, 1, 'B prende la copia vecchia (ferma da oltre 60 s)');
    assert.equal(q.waiting, 2, 'la coda resta nella pagina');
    srv.mode.now = 'ok'; q.wake(); await advance(2_000); await advance(2_000);
    assert.deepEqual([...srv.saved].sort(), ['P2612200301', 'P2612200302'], 'una volta ciascuna');
    assert.equal(q.waiting, 0);
    q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});
