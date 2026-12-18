/**
 * Quarto ricontrollo del reparto alla #89 (19/12/2026), gruppo u2: i tre bassi della coda della Cella
 * (revisione-89d/rilievi-reparto.md, «BASSI»). Orologio finto, memoria finta. Solo dati PROVA.
 * - U1 memoria piena: la chiave non si toglie mai; resta la copia vecchia senza quello che è già salvato, con l'ora
 *   rinfrescata (un'altra scheda non la prende mentre questa è aperta). Una ricarica ritrova le letture scritte prima.
 *   La pagina sa quante letture NON sono nella memoria (per dirlo prima di chiedere la ricarica).
 * - U2 scheda duplicata con l'originale sospesa da oltre 60 s: id nuovo; la sospesa al risveglio toglie solo quello che
 *   la copia ha preso (qid). Niente perso, niente doppio.
 * - U3 400/413/422 senza la risposta del gestionale: dopo 20 di fila «Il gestionale non accetta questa lettura: chiama
 *   l'ufficio» al posto di «Rete assente»; l'elemento resta in coda e parte quando il gestionale risponde.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { PalletAction, PalletRead } from '../lib/pallets.ts';
import { claimTab, CODA, NOT_ACCEPTED_AFTER, queueLine, queueStore, SaveQueue, showDiskFull, type SendResult } from '../lib/pallets-read.ts';
import { cellaJson } from '../lib/cella-net.ts';
import { CELLA } from '../lib/pedane-parole.ts';

const T0 = Date.parse('2026-12-20T08:00:00.000Z');
const r = (code: string, k = 0): PalletRead => ({ at: new Date(T0 + k * 1000).toISOString(), code, esito: 'ok' });
const codesOf = (a: PalletAction) => a.type === 'pallet.read' ? [...(a.earlier ?? []), a.read].map(x => x.code) : [`posto:${(a as unknown as { code: string }).code}`];
async function settle() { for (let k = 0; k < 20; k++) await Promise.resolve(); }
async function advance(ms: number, step = 50) { for (let t = 0; t < ms; t += step) { mock.timers.tick(step); await settle(); } }
/** Memoria finta con un tetto in caratteri, come quella vera: una scrittura che la fa crescere oltre il tetto fallisce. */
function disk(limit = Infinity) {
  const m = new Map<string, string>(); const lim = { v: limit };
  const size = () => [...m].reduce((n, [k, v]) => n + k.length + v.length, 0);
  return {
    get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { const grow = k.length + String(v).length - (m.has(k) ? k.length + m.get(k)!.length : 0); if (grow > 0 && size() + grow > lim.v) throw new Error('QuotaExceededError'); m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); }, map: m, size, lim,
  };
}
function server() {
  const receipts = new Set<string>(); const saved: string[] = [];
  const mode: { now: 'ok' | 'rete' | 'html' } = { now: 'ok' };
  const send = async (action: PalletAction, id: string): Promise<SendResult> => {
    if (mode.now === 'rete') return { ok: false, status: 0 };
    if (mode.now === 'html') return { ok: false, status: 0, odd: 400 };
    if (!receipts.has(id)) { receipts.add(id); saved.push(...codesOf(action)); }
    return { ok: true };
  };
  return { send, saved, mode };
}
let n = 0; const newId = () => `req-${++n}`;
function tab(d: ReturnType<typeof disk>, name: string, send: (a: PalletAction, id: string) => Promise<SendResult>) {
  const st = queueStore(d, name, () => Date.now());
  const q = new SaveQueue(send, newId, { onSave: s => st.save(s), taken: () => st.takenIds(), saved: () => st.saved() }, 0, 1_000);
  const s = st.load(); if (s) q.restore(s);
  return { st, q, alive: () => { if (q.waiting) st.save(q.snapshot()); q.adopt(st.adopt()); } };
}
const line = (t: ReturnType<typeof tab>) => queueLine({ ready: true, offline: t.q.isOffline, waiting: t.q.waiting, inFlight: t.q.inFlight, others: t.st.others() });

test('U1 (rossa): memoria piena dopo che la chiave era scritta: la copia vecchia resta, la ricarica ritrova le letture scritte prima', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const d = disk(); const srv = server(); srv.mode.now = 'rete';
    const A = tab(d, 'A', srv.send);
    A.q.push({ kind: 'read', read: r('P2612200301') }); A.q.push({ kind: 'read', read: r('P2612200302', 1) }); await advance(100);
    assert.ok(d.getItem('pedane-cella-coda:A'));
    d.lim.v = d.size(); // memoria piena: niente può crescere
    A.q.push({ kind: 'read', read: r('P2612200303', 2) }); await advance(100);
    const kept = d.getItem('pedane-cella-coda:A');
    assert.ok(kept, 'la chiave resta');
    assert.deepEqual(JSON.parse(kept!).items.map((it: { read: PalletRead }) => it.read.code), ['P2612200301', 'P2612200302']);
    assert.equal(A.st.full, true, 'la pagina sa che la memoria è piena');
    assert.equal(A.st.unsaved(A.q.snapshot()), 1, 'una lettura non è nella memoria');
    // Ricarica in quel momento: le due letture scritte prima ci sono ancora.
    A.q.stop();
    const A2 = tab(d, 'A', srv.send);
    assert.equal(A2.q.waiting, 2, 'ricarica: ritrova le letture scritte prima');
    srv.mode.now = 'ok'; A2.q.wake(); await advance(3_000);
    assert.deepEqual(srv.saved, ['P2612200301', 'P2612200302']);
    A2.q.stop();
  } finally { mock.timers.reset(); }
});

test('U1: memoria piena, quello già salvato esce dalla copia vecchia e l\'ora si rinfresca: nessun\'altra scheda la prende', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const d = disk(); const srv = server(); srv.mode.now = 'rete';
    const A = tab(d, 'A', srv.send);
    A.q.push({ kind: 'read', read: r('P2612200311') }); await advance(100);
    d.lim.v = d.size();
    A.q.push({ kind: 'read', read: r('P2612200312', 1) }); await advance(100);
    for (let k = 0; k < 4; k++) { await advance(20_000, 1_000); A.alive(); }
    const B = tab(d, 'B', srv.send); B.alive();
    assert.equal(B.q.waiting, 0, 'A è aperta: B non prende la sua copia');
    srv.mode.now = 'ok'; A.q.wake(); await advance(3_000);
    assert.deepEqual(srv.saved, ['P2612200311', 'P2612200312']);
    assert.equal(A.q.waiting, 0);
    assert.equal(d.getItem('pedane-cella-coda:A'), null, 'coda vuota: chiave tolta (togliere non fa crescere)');
    assert.equal(A.st.full, false, 'svuotata la coda la memoria non è più piena per noi');
    for (let k = 0; k < 4; k++) { await advance(20_000, 1_000); B.alive(); }
    assert.deepEqual(srv.saved, ['P2612200311', 'P2612200312'], 'niente doppio');
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('U1: le scritte della memoria piena e della ricarica con letture non salvate', () => {
  assert.equal(CODA.diskFull, 'Non riesco a salvare sull’iPad: tieni aperta questa pagina, non ricaricare');
  assert.equal(CODA.lostOnReload(1), 'Una lettura non è nella memoria dell’iPad: ricaricando si perde. Prima chiama l’ufficio');
  assert.equal(CODA.lostOnReload(3), '3 letture non sono nella memoria dell’iPad: ricaricando si perdono. Prima chiama l’ufficio');
});

function session() { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m }; }
const copy = (s: ReturnType<typeof session>) => { const c = session(); for (const [k, v] of s.m) c.m.set(k, v); return c; };

test('U2 (rossa): scheda duplicata con l\'originale sospesa da oltre 60 s: id nuovo, niente perso e niente doppio', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const d = disk(); const srv = server(); srv.mode.now = 'rete';
    const s1 = session();
    const c1 = claimTab(s1, d, newId, () => Date.now());
    const A = tab(d, c1.id, srv.send);
    A.q.push({ kind: 'read', read: r('a1') }); await advance(100);
    A.q.stop(); mock.timers.tick(61_000); await settle(); // A sospesa oltre 60 s, senza pagehide
    const c2 = claimTab(copy(s1), d, newId, () => Date.now());
    assert.notEqual(c2.id, c1.id, 'la copia non prende mai l\'id dell\'originale');
    srv.mode.now = 'ok';
    const C = tab(d, c2.id, srv.send);
    C.q.push({ kind: 'read', read: r('c1', 1) });
    await advance(2_000);
    // A si risveglia: fa una lettura nuova e riparte.
    c1.refresh(); A.q.push({ kind: 'read', read: r('a2', 2) }); A.q.wake(); await advance(3_000);
    for (let k = 0; k < 4; k++) { await advance(20_000, 1_000); A.alive(); C.alive(); }
    assert.deepEqual([...srv.saved].sort(), ['a1', 'a2', 'c1']);
    assert.equal(line(A), CELLA.queueSent); assert.equal(line(C), CELLA.queueSent);
    A.q.stop(); C.q.stop();
  } finally { mock.timers.reset(); }
});

test('U2: ricarica con pagehide: stesso id (come prima)', () => {
  const d = disk(); const s = session();
  const a = claimTab(s, d, newId, () => T0);
  a.release();
  assert.equal(claimTab(s, d, newId, () => T0 + 120_000).id, a.id);
});

test('U3 (rossa): 400 con una pagina HTML venti volte di fila: errore chiaro, l\'elemento resta e parte quando il gestionale risponde', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const d = disk(); const srv = server(); srv.mode.now = 'html';
    const seen: Array<{ offline: boolean; notAccepted?: boolean }> = [];
    const st = queueStore(d, 'A', () => Date.now());
    const q = new SaveQueue(srv.send, newId, { onSave: s => st.save(s), onChange: i => seen.push(i) }, 0, 1_000);
    q.push({ kind: 'read', read: r('P2612200401') });
    await advance(30_000, 250);
    assert.equal(q.notAccepted, false, 'prima dei 20 tentativi: niente errore');
    await advance(300_000, 1_000);
    assert.equal(q.notAccepted, true, 'dopo 20 di fila: errore chiaro');
    assert.equal(q.isOffline, false, 'non «Rete assente»');
    assert.equal(seen.at(-1)?.notAccepted, true);
    assert.equal(q.waiting, 1, 'l\'elemento non si perde');
    assert.ok(d.getItem('pedane-cella-coda:A'), 'ed è nella memoria');
    srv.mode.now = 'ok'; q.wake(); await advance(2_000);
    assert.deepEqual(srv.saved, ['P2612200401']);
    assert.equal(q.notAccepted, false);
    q.stop();
  } finally { mock.timers.reset(); }
});

test('U3: rete assente vera (status 0 senza risposta) resta «Rete assente» anche dopo 20 tentativi', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const srv = server(); srv.mode.now = 'rete';
    const q = new SaveQueue(srv.send, newId, {}, 0, 1_000);
    q.push({ kind: 'read', read: r('P2612200402') });
    await advance(330_000, 1_000);
    assert.equal(q.notAccepted, false); assert.equal(q.isOffline, true);
    q.stop();
  } finally { mock.timers.reset(); }
});

test('U3: la scritta e il numero', () => {
  assert.equal(NOT_ACCEPTED_AFTER, 20);
  assert.equal(CODA.notAccepted, 'Il gestionale non accetta questa lettura: chiama l’ufficio');
  assert.equal(CODA.retry, 'Riprova');
});

test('U3: cella-net dice quale numero ha avuto (400 HTML, 413 HTML, 422 JSON senza error) senza cambiare lo stato 0', async () => {
  const old = globalThis.fetch;
  try {
    const cases: Array<[number, string, string]> = [[400, 'text/html', '<html>proxy</html>'], [413, 'text/html', '<html>x</html>'], [422, 'application/json', '{"ok":false}']];
    for (const [status, type, body] of cases) {
      globalThis.fetch = (async () => new Response(body, { status, headers: { 'content-type': type } })) as typeof fetch;
      const got = await cellaJson('/api/workspace', { method: 'POST' }, 2_000);
      assert.deepEqual(got, { status: 0, odd: status }, `${status} ${type}`);
    }
    globalThis.fetch = (async () => { throw new TypeError('rete'); }) as typeof fetch;
    assert.deepEqual(await cellaJson('/api/workspace', {}, 2_000), { status: 0 });
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'Lettura non valida (PROVA)' }), { status: 422, headers: { 'content-type': 'application/json' } })) as typeof fetch;
    assert.equal((await cellaJson('/api/workspace', {}, 2_000)).status, 422, 'il rifiuto vero resta 422');
  } finally { globalThis.fetch = old; }
});

// Collaudo u2 (18/12/2026), difetti 1-3: memoria piena con un invio in viaggio, scheda duplicata con la memoria piena,
// scheda «ricarica» insieme all'avviso «non ricaricare». Oracolo: ogni lettura (o azione) va al gestionale sempre con
// lo stesso requestId, anche dopo una ricarica (altrimenti il gestionale la salva due volte).
function wire() {
  const ids = new Map<string, Set<string>>(); const out: { mode: 'ok' | 'rete' } = { mode: 'rete' }; const srv = server();
  const send = async (action: PalletAction, id: string): Promise<SendResult> => {
    for (const c of codesOf(action)) { const s = ids.get(c) ?? new Set(); s.add(id); ids.set(c, s); }
    srv.mode.now = out.mode; return srv.send(action, id);
  };
  const twice = () => [...ids].filter(([, s]) => s.size > 1).map(([c]) => c);
  return { send, out, saved: srv.saved, twice };
}

test('Collaudo u2, difetto 1 (rossa): memoria piena, pacchetto partito dopo il riempimento e ricarica: stesso requestId', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const d = disk(); const w = wire();
    const A = tab(d, 'A', w.send);
    A.q.stop(); // il pacchetto non parte ancora
    A.q.push({ kind: 'read', read: r('PROVA-D1-1') }); A.q.stop();
    d.lim.v = d.size(); // memoria piena: il numero del pacchetto non si scrive
    A.q.push({ kind: 'read', read: r('PROVA-D1-2', 1) }); // non è nella memoria
    await advance(100); // parte il pacchetto (rete assente: nessuna risposta)
    A.q.stop();
    const A2 = tab(d, 'A', w.send); // ricarica
    w.out.mode = 'ok'; A2.q.wake(); await advance(3_000);
    assert.deepEqual(w.twice(), [], 'nessuna lettura con due requestId');
    A2.q.stop();
  } finally { mock.timers.reset(); }
});

test('Collaudo u2, difetto 1 (rossa): memoria piena, azione scritta prima e mandata dopo, ricarica: stesso requestId', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const d = disk(); const w = wire();
    const A = tab(d, 'A', w.send);
    A.q.push({ kind: 'action', action: { type: 'pallet.place', code: 'PROVA-PA1', place: 'PROVA-01' } as unknown as PalletAction }); A.q.stop();
    d.lim.v = d.size();
    await advance(100); A.q.wake(); await advance(100); A.q.stop();
    const A2 = tab(d, 'A', w.send);
    w.out.mode = 'ok'; A2.q.wake(); await advance(3_000);
    assert.deepEqual(w.twice(), []);
    assert.deepEqual(w.saved, ['posto:PROVA-PA1']);
    A2.q.stop();
  } finally { mock.timers.reset(); }
});

test('Collaudo u2, difetto 2 (rossa): memoria piena all\'apertura, scheda duplicata con l\'originale aperta: id nuovo', () => {
  const d = disk(); d.setItem('altro', 'x'.repeat(50)); d.lim.v = d.size();
  const s1 = session();
  const a = claimTab(s1, d, newId, () => T0);
  const b = claimTab(copy(s1), d, newId, () => T0 + 1_000);
  assert.notEqual(b.id, a.id, 'la copia non prende l\'id dell\'originale');
});

test('Collaudo u2, difetto 2: memoria piena, ricarica con pagehide: stesso id (la pagina ritrova la sua coda)', () => {
  const d = disk(); d.setItem('altro', 'x'.repeat(50)); d.lim.v = d.size();
  const s1 = session();
  const a = claimTab(s1, d, newId, () => T0);
  a.release();
  assert.equal(claimTab(s1, d, newId, () => T0 + 1_000).id, a.id);
});

test('Collaudo u2, difetto 3 (rossa): con «ricarica» sulla scheda ferma l\'avviso «non ricaricare» non compare', () => {
  assert.equal(showDiskFull({ diskFull: true, waiting: 2 }), true);
  assert.equal(showDiskFull({ diskFull: true, waiting: 2, notAccepted: true }), true, '«Riprova» non contraddice');
  assert.equal(showDiskFull({ diskFull: true, waiting: 2, halt: 'outdated' }), false);
  assert.equal(showDiskFull({ diskFull: true, waiting: 2, halt: 'login' }), false);
  assert.equal(showDiskFull({ diskFull: true, waiting: 2, stuck: true }), false);
  assert.equal(showDiskFull({ diskFull: false, waiting: 2 }), false);
  assert.equal(showDiskFull({ diskFull: true, waiting: 0 }), false);
});

test('Collaudo u2, difetto 1 (rossa): memoria piena, pacchetto in viaggio e scheda chiusa: l\'altra scheda che prende la coda usa lo stesso requestId', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  try {
    const d = disk(); const w = wire();
    const A = tab(d, 'A', w.send);
    A.q.push({ kind: 'read', read: r('PROVA-D1-9') }); A.q.stop();
    d.lim.v = d.size() + 5; // memoria piena: il numero del pacchetto non ci sta
    await advance(100); A.q.wake(); await advance(100); A.q.stop(); // il pacchetto parte, la risposta non arriva; A chiusa
    d.lim.v = Infinity;
    const B = tab(d, 'B', w.send); // aperta subito: la coda di A non è ancora ferma da 1 minuto
    mock.timers.tick(61_000); await settle(); B.alive(); // dopo 1 minuto la prende (adopt)
    w.out.mode = 'ok'; await advance(3_000);
    assert.deepEqual(w.twice(), [], 'la lettura va sempre con lo stesso requestId');
    assert.deepEqual(w.saved, ['PROVA-D1-9']);
    B.q.stop();
  } finally { mock.timers.reset(); }
});
