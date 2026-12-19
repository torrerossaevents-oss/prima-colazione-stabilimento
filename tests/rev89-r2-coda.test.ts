/**
 * Revisione del reparto alla #89, gruppo r2 (17/12/2026): coda dei salvataggi dell'iPad della Cella.
 * Una prova per ogni riga della tabella di revisione-89/gruppo-r2.md (righe 1-11, 17) e le tre proprietà con 300 casi
 * a caso, seme fisso 20261217. L'orologio è finto (mock.timers): le attese vere (1 s, 2 s … 30 s) si provano senza
 * aspettarle. Solo dati PROVA.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { PalletAction, PalletRead } from '../lib/pallets.ts';
import { CODA, conflictWait, queueStore, SaveQueue, STUCK_AFTER, type QueueItem, type SendResult } from '../lib/pallets-read.ts';
import { seeded } from './fixtures/pallets-demo.ts';
import { caso } from './rev89-r2-caso.ts';

const T0 = Date.parse('2026-12-17T08:00:00.000Z');
const r = (code: string, k = 0): PalletRead => ({ at: new Date(T0 + k * 1000).toISOString(), code, esito: 'ok' });
const place = (code: string) => ({ type: 'pallet.place', code, l: 'LA05' }) as unknown as PalletAction;
const readsOf = (a: PalletAction) => a.type === 'pallet.read' ? [...(a.earlier ?? []), a.read].map(x => x.code) : [];

/** Orologio finto: avanza a passi di `step` ms lasciando correre le promesse in mezzo. */
async function settle() { for (let k = 0; k < 20; k++) await Promise.resolve(); }
async function advance(ms: number, step = 10) { for (let t = 0; t < ms; t += step) { mock.timers.tick(step); await settle(); } }
function fakeClock() { mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 }); }

type Sent = { at: number; action: PalletAction; id: string };
function fakeServer(script: (call: number, action: PalletAction, id: string) => SendResult) {
  const sent: Sent[] = []; let call = 0;
  const send = async (action: PalletAction, id: string) => { sent.push({ at: Date.now(), action: structuredClone(action), id }); return script(call++, action, id); };
  return { sent, send };
}
let ids = 0; const newId = () => `req-${++ids}`;
const OUTDATED: SendResult = { ok: false, status: 409, code: 'page-outdated', error: 'Pagina vecchia' };

test('rossa A2: 409 page-outdated con una lettura in testa = un solo POST in 0,5 s (prima: giro stretto)', async () => {
  fakeClock();
  try {
    const srv = fakeServer(() => OUTDATED);
    const q = new SaveQueue(srv.send, newId);
    q.push({ kind: 'read', read: r('P2612170001') });
    await advance(500, 1);
    assert.equal(srv.sent.length, 1);
    q.stop();
  } finally { mock.timers.reset(); }
});

test('riga 1: 409 page-outdated, lettura in testa: coda ferma, niente tolto, «Pagina non aggiornata: ricarica»; nessun altro POST', async () => {
  fakeClock();
  try {
    const srv = fakeServer(() => OUTDATED);
    const infos: { halt?: string }[] = [];
    const q = new SaveQueue(srv.send, newId, { onChange: i => infos.push(i) });
    q.push({ kind: 'read', read: r('P2612170001') }); q.push({ kind: 'read', read: r('P2612170002', 1) });
    await advance(60_000, 100);
    assert.equal(srv.sent.length, 1); assert.equal(q.waiting, 2); assert.equal(q.halted, 'outdated');
    assert.equal(infos.at(-1)?.halt, 'outdated');
    assert.equal(CODA.outdated, 'Pagina non aggiornata: ricarica');
    q.wake(); // la rete che torna non sblocca una pagina vecchia
    await advance(5_000, 100);
    assert.equal(srv.sent.length, 1);
    q.stop();
  } finally { mock.timers.reset(); }
});

test('riga 2: 409 page-outdated, azione in testa: resta in coda (anche nella memoria), nessun «Il magazzino è cambiato»', async () => {
  fakeClock();
  try {
    const srv = fakeServer(() => OUTDATED);
    const conflicts: unknown[] = []; const saved: number[] = [];
    const q = new SaveQueue(srv.send, newId, { onConflict: s => conflicts.push(s), onSave: s => saved.push(s.items.length) });
    q.push({ kind: 'action', action: place('P2612170001'), recheck: a => place('P2612170001') ?? a });
    await advance(10_000, 100);
    assert.equal(srv.sent.length, 1); assert.equal(q.waiting, 1); assert.equal(conflicts.length, 0);
    assert.equal(saved.at(-1), 1, 'la memoria dell’iPad tiene l’azione');
    q.stop();
  } finally { mock.timers.reset(); }
});

test('riga 3: dopo la ricarica (versione nuova) la coda salvata riparte e si svuota, stessi requestId', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const old = fakeServer(() => OUTDATED);
    const q1 = new SaveQueue(old.send, newId, { onSave: s => queueStore(disk, 'tab', () => Date.now()).save(s) });
    q1.push({ kind: 'read', read: r('P2612170001') }); q1.push({ kind: 'action', action: place('P2612170001') });
    await advance(1_000, 10);
    q1.stop();
    const fresh = fakeServer(() => ({ ok: true }));
    const q2 = new SaveQueue(fresh.send, newId);
    q2.restore(queueStore(disk, 'tab', () => Date.now()).load()!);
    await advance(1_000, 10);
    assert.equal(q2.waiting, 0);
    assert.deepEqual(fresh.sent.map(s => s.action.type), ['pallet.read', 'pallet.place']);
    assert.equal(fresh.sent[0].id, old.sent[0].id, 'stesso pacchetto, stesso requestId');
  } finally { mock.timers.reset(); }
});

test('riga 4: 409 senza stato e senza codice: attesa 1, 2, 4, 8, 16, 30 s, mai subito; al 5° di fila l’avviso', async () => {
  fakeClock();
  try {
    const srv = fakeServer(() => ({ ok: false, status: 409 }));
    const infos: { stuck?: boolean }[] = [];
    const q = new SaveQueue(srv.send, newId, { onChange: i => infos.push(i) });
    q.push({ kind: 'action', action: place('P2612170001') });
    await advance(62_000, 50);
    const gaps = srv.sent.slice(1).map((s, k) => s.at - srv.sent[k].at);
    assert.deepEqual(gaps.slice(0, 6), [1_000, 2_000, 4_000, 8_000, 16_000, 30_000]);
    assert.equal(q.waiting, 1, 'niente tolto');
    assert.ok(infos.some(i => i.stuck), 'avviso presente');
    assert.equal(CODA.stuck, 'Non riesco a salvare: ricarica');
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(k => conflictWait(k, 1_000)), [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
    q.stop();
  } finally { mock.timers.reset(); }
});

test('riga 4: l’avviso arriva al 5° 409 di fila, non prima; un ok lo toglie', async () => {
  fakeClock();
  try {
    let fail = true;
    const srv = fakeServer(() => fail ? { ok: false, status: 409 } : { ok: true });
    const stuck: boolean[] = [];
    const q = new SaveQueue(srv.send, newId, { onChange: i => stuck.push(!!i.stuck) });
    q.push({ kind: 'read', read: r('P2612170001') });
    await advance(15_100, 50); // 0, 1, 3, 7, 15 s = 5 POST (il primo parte al primo passo dell'orologio)
    assert.equal(srv.sent.length, STUCK_AFTER); assert.equal(q.stuck, true);
    fail = false;
    await advance(20_000, 50);
    assert.equal(q.waiting, 0); assert.equal(q.stuck, false); assert.equal(stuck.at(-1), false);
  } finally { mock.timers.reset(); }
});

// Correzione finale 89d (avversario finale, difetto 4): dopo un 409 con stato le letture ripartono con lo STESSO requestId
// (prima: nuovo). Il gestionale scrive la ricevuta solo quando salva, così una richiesta di una scheda morta salvata dopo
// il 409 non si applica due volte (prova: tests/rev89d-fin-coda.test.ts).
test('riga 5: 409 con stato, lettura in testa: rimandata uguale con lo stesso requestId', async () => {
  fakeClock();
  try {
    const srv = fakeServer(call => call === 0 ? { ok: false, status: 409, state: {} as never } : { ok: true });
    const q = new SaveQueue(srv.send, newId);
    q.push({ kind: 'read', read: r('P2612170001') });
    await advance(200, 10);
    assert.equal(srv.sent.length, 2); assert.equal(srv.sent[0].id, srv.sent[1].id); assert.deepEqual(srv.sent[0].action, srv.sent[1].action);
  } finally { mock.timers.reset(); }
});

test('riga 6: 409 con stato, azione in testa: ricalcolo una volta, poi la scheda «cambiato»', async () => {
  fakeClock();
  try {
    const srv = fakeServer(() => ({ ok: false, status: 409, state: {} as never }));
    const conflicts: unknown[] = [];
    const q = new SaveQueue(srv.send, newId, { onConflict: s => conflicts.push(s) });
    q.push({ kind: 'action', action: place('P2612170001'), recheck: () => place('P2612170001') });
    await advance(500, 10);
    assert.equal(srv.sent.length, 2); assert.equal(conflicts.length, 1); assert.equal(q.waiting, 0);
  } finally { mock.timers.reset(); }
});

test('riga 7: 401 = coda ferma e tenuta, «Accedi di nuovo»; niente tolto; dopo l’accesso (wake) riparte', async () => {
  fakeClock();
  try {
    let logged = false;
    const srv = fakeServer(() => logged ? { ok: true } : { ok: false, status: 401, error: 'Accedi prima di salvare.' });
    const errors: string[] = [];
    const q = new SaveQueue(srv.send, newId, { onError: e => errors.push(e) });
    q.push({ kind: 'read', read: r('P2612170001') });
    await advance(30_000, 100);
    assert.equal(srv.sent.length, 1); assert.equal(q.waiting, 1); assert.equal(q.halted, 'login'); assert.deepEqual(errors, []);
    assert.equal(CODA.login, 'Accedi di nuovo');
    logged = true; q.wake();
    await advance(200, 10);
    assert.equal(q.waiting, 0); assert.equal(q.halted, undefined);
  } finally { mock.timers.reset(); }
});

test('riga 8: 400 (rifiuto vero) = elemento tolto con il perché; righe 9: rete persa e 5xx = offline e riprova', async () => {
  fakeClock();
  try {
    const srv = fakeServer(call => call === 0 ? { ok: false, status: 400, error: 'Codice letto non valido.' } : call < 3 ? { ok: false, status: call === 1 ? 0 : 503 } : { ok: true });
    const errors: string[] = [];
    const q = new SaveQueue(srv.send, newId, { onError: e => errors.push(e) });
    q.push({ kind: 'action', action: place('P2612170001') });
    await advance(100, 10);
    assert.equal(q.waiting, 0); assert.deepEqual(errors, ['Codice letto non valido.']);
    q.push({ kind: 'read', read: r('P2612170002') });
    await advance(50, 10);
    assert.equal(q.isOffline, true);
    await advance(5_000, 50);
    assert.equal(q.waiting, 0); assert.equal(q.isOffline, false);
    assert.equal(srv.sent[1].id, srv.sent[3].id, 'stesso requestId dopo la rete persa');
  } finally { mock.timers.reset(); }
});

// ---------- Righe 10 e 11: code delle schede chiuse ----------

function memoryStorage(seed: Record<string, string> = {}) {
  const m = new Map(Object.entries(seed));
  return { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); }, map: m };
}

test('riga 10: /cella chiusa e riaperta entro 60 s: la coda orfana non si prende all’apertura ma al controllo dopo i 60 s; intanto si conta', () => {
  let now = T0;
  const disk = memoryStorage();
  queueStore(disk, 'vecchia', () => now).save({ items: [{ kind: 'read', read: r('P2612170001') }, { kind: 'read', read: r('P2612170002', 1) }] });
  now += 10_000; // riaperta dopo 10 s, con un id di scheda nuovo
  const store = queueStore(disk, 'nuova', () => now);
  assert.equal(store.load(), undefined, 'scheda forse ancora aperta: non si prende');
  assert.equal(store.others(), 2, 'la pagina sa che ci sono 2 letture di un’altra scheda');
  assert.deepEqual(store.adopt(), [], 'a 10 s non è ancora orfana');
  now += 51_000;
  const taken = store.adopt();
  assert.deepEqual(taken.map(it => it.kind === 'read' ? it.read.code : ''), ['P2612170001', 'P2612170002']);
  assert.equal(disk.map.has('pedane-cella-coda:vecchia'), false);
  assert.equal(store.others(), 0);
  assert.deepEqual(store.adopt(), [], 'una volta sola');
});

test('riga 10: la coda prende le letture orfane e le manda; la scheda vecchia che si risveglia non le rimanda (taken)', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const oldStore = queueStore(disk, 'vecchia', () => Date.now());
    const oldSrv = fakeServer(() => ({ ok: false, status: 0 }));
    const q1 = new SaveQueue(oldSrv.send, newId, { onSave: s => oldStore.save(s), taken: () => oldStore.takenIds() }, 0, 1_000);
    q1.push({ kind: 'read', read: r('P2612170001') });
    await advance(20, 10);
    // L'iPad sospende la scheda vecchia (niente timer): dopo 61 s la nuova la prende.
    q1.stop();
    mock.timers.tick(61_000); await settle();
    const store = queueStore(disk, 'nuova', () => Date.now());
    const srv = fakeServer(() => ({ ok: true }));
    const q2 = new SaveQueue(srv.send, newId, { onSave: s => store.save(s) });
    q2.adopt(store.adopt());
    const atTakeover = oldSrv.sent.length;
    await advance(100, 10);
    assert.deepEqual(srv.sent.flatMap(s => readsOf(s.action)), ['P2612170001']);
    // La scheda vecchia riprova: la sua coda non è più sua, la lascia senza mandarla di nuovo.
    q1.wake();
    await advance(15_000, 100);
    assert.equal(oldSrv.sent.length, atTakeover, 'nessun POST in più dopo la presa');
    assert.equal(q1.waiting, 0);
    q1.stop(); q2.stop();
  } finally { mock.timers.reset(); }
});

test('riga 10: Safari privato (memoria vietata) non fa mai «presa» per sbaglio', () => {
  const broken = { length: 0, key: () => null, getItem: () => null, setItem: () => { throw new Error('QuotaExceeded'); }, removeItem: () => undefined };
  const store = queueStore(broken, 'x');
  store.save({ items: [{ kind: 'read', read: r('P2612170001') }] });
  assert.equal(store.taken(), false);
  assert.equal(store.others(), 0); assert.deepEqual(store.adopt(), []);
});

test('riga 11: due schede aperte insieme: ognuna manda solo la sua coda (nessun doppione)', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const saved = new Map<string, number>();
    const server = (action: PalletAction): SendResult => { for (const c of readsOf(action)) saved.set(c, (saved.get(c) ?? 0) + 1); return { ok: true }; };
    const mk = (tab: string) => { const st = queueStore(disk, tab, () => Date.now()); const srv = fakeServer((_, a) => server(a)); return { st, srv, q: new SaveQueue(srv.send, newId, { onSave: s => st.save(s), taken: () => st.takenIds() }) }; };
    const a = mk('a'), b = mk('b');
    for (let k = 0; k < 20; k++) {
      (k % 2 ? a : b).q.push({ kind: 'read', read: r(`P26121700${String(k).padStart(2, '0')}`, k) });
      await advance(1_000, 50);
      if (k % 5 === 4) { a.q.adopt(a.st.adopt()); b.q.adopt(b.st.adopt()); } // il controllo ogni 20 s
    }
    assert.equal(saved.size, 20); assert.ok([...saved.values()].every(n => n === 1));
  } finally { mock.timers.reset(); }
});

// ---------- Riga 17: due iPad nella cella ----------

test('riga 17: due iPad, 50 letture e 10 gesti ciascuno alternati: ogni lettura salvata una volta, nessun gesto perso in silenzio, POST ≤ 2 per elemento', async () => {
  fakeClock();
  try {
    let version = 1;
    const savedReads = new Map<string, number>(); const savedActs = new Set<string>(); const doneIds = new Set<string>();
    const mk = (name: string) => {
      let known = 1; const conflicts: string[] = []; let posts = 0;
      const send = async (action: PalletAction, id: string): Promise<SendResult> => {
        posts++;
        if (doneIds.has(id)) return { ok: true };
        if (known !== version) { known = version; return { ok: false, status: 409, state: {} as never }; }
        version++; known = version; doneIds.add(id);
        for (const c of readsOf(action)) savedReads.set(c, (savedReads.get(c) ?? 0) + 1);
        if (action.type !== 'pallet.read') savedActs.add((action as unknown as { code: string }).code);
        return { ok: true };
      };
      const q = new SaveQueue(send, newId, { onConflict: () => conflicts.push(name) });
      return { q, conflicts, get posts() { return posts; } };
    };
    const a = mk('A'), b = mk('B');
    const rnd = seeded(20261217);
    const acts: string[] = [];
    for (let k = 0; k < 120; k++) {
      const ipad = k % 2 ? a : b; const name = k % 2 ? 'A' : 'B'; const j = k >> 1;
      if (j % 6 === 5) { const code = `P26121${name === 'A' ? '7' : '8'}${String(j).padStart(4, '0')}`; acts.push(code); ipad.q.push({ kind: 'action', action: place(code), recheck: () => place(code) }); }
      else ipad.q.push({ kind: 'read', read: r(`${name}-${j}`, k) });
      await advance(Math.floor(200 + rnd() * 1_800), 20);
    }
    await advance(5_000, 50);
    const reads = [...savedReads.entries()];
    assert.equal(reads.length, 100, 'tutte le letture'); assert.ok(reads.every(([, n]) => n === 1), 'una volta sola');
    const lost = acts.filter(c => !savedActs.has(c));
    assert.equal(lost.length, a.conflicts.length + b.conflicts.length, 'ogni gesto non salvato ha avuto la sua scheda');
    assert.ok((a.posts + b.posts) / 120 <= 2, `POST per elemento: ${(a.posts + b.posts) / 120}`);
  } finally { mock.timers.reset(); }
});

// ---------- Proprietà, 300 casi a caso, seme 20261217 ----------

test('proprietà 1-3, 300 casi a caso (seme 20261217): esce solo con ok o rifiuto vero; mai due POST di fila dopo un 409 senza stato; dopo la ricarica tutto arriva una volta', async () => {
  fakeClock();
  try {
    const rnd = seeded(20261217);
    for (let c = 0; c < 300; c++) {
      const out = await caso(rnd, SaveQueue);
      const why = `caso ${c}: ${JSON.stringify({ items: out.items, script: out.script })}`;
      // (1) e (3): ogni elemento è salvato una volta, oppure rifiutato davvero, oppure ha avuto la scheda «cambiato».
      for (const code of out.items) {
        const s = out.saved.filter(x => x === code).length;
        assert.ok(s === 1 || (s === 0 && (out.refused.includes(code) || out.conflicted.includes(code))), `${why} · ${code} salvato ${s} volte`);
      }
      assert.equal(out.after, 0, `${why} · dopo la ricarica la coda è vuota`);
      // (2) dopo un 409 senza stato il POST seguente aspetta almeno 1 s.
      out.posts.forEach((p, k) => {
        if (k && p.after && !p.after.ok && p.after.status === 409 && !p.after.state && !p.after.code) assert.ok(p.at - out.posts[k - 1].at >= 1_000, `${why} · POST ${k} troppo presto`);
      });
    }
  } finally { mock.timers.reset(); }
});

// ---------- Correzione r2 (collaudo, difetto medio): la presa tiene il requestId del pacchetto già partito ----------

/** Server come quello vero (lib/server/workspace.ts, commit): stesso requestId e stesso contenuto = ok senza salvare due volte. */
function dedupServer(lose: (call: number) => 'ok' | 'salva-e-perdi' | 'rete') {
  const receipts = new Map<string, string>(); const saved: string[] = []; const sent: Sent[] = []; let call = 0;
  const send = async (action: PalletAction, id: string): Promise<SendResult> => {
    sent.push({ at: Date.now(), action: structuredClone(action), id });
    const how = lose(call++);
    if (how === 'rete') return { ok: false, status: 0 };
    const digest = JSON.stringify(action);
    const seen = receipts.get(id);
    if (seen !== undefined) return seen === digest ? { ok: true } : { ok: false, status: 409, code: 'event-id-reused', error: 'id già usato' };
    receipts.set(id, digest); saved.push(...readsOf(action));
    return how === 'ok' ? { ok: true } : { ok: false, status: 0 };
  };
  return { send, saved, sent };
}

test('correzione r2: coda orfana con un pacchetto già partito, presa con adopt: stesso requestId e stesse letture, niente riga doppia', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const server = dedupServer(call => call === 0 ? 'salva-e-perdi' : 'ok');
    const storeA = queueStore(disk, 'A', () => Date.now());
    const qa = new SaveQueue(server.send, newId, { onSave: s => storeA.save(s) }, 0, 60_000);
    qa.push({ kind: 'read', read: r('P2612170001') });
    await advance(50, 5);
    qa.push({ kind: 'read', read: r('P2612170002', 1) }); // arrivata dopo: non era nel pacchetto partito
    await advance(10, 5);
    qa.stop();
    mock.timers.tick(70_000); await settle();
    const storeB = queueStore(disk, 'B', () => Date.now());
    const qb = new SaveQueue(server.send, newId, { onSave: s => storeB.save(s), taken: () => storeB.takenIds() }, 0, 1_000);
    qb.push({ kind: 'read', read: r('P2612170009', 9) }); // lettura di B già in coda quando arriva la presa
    qb.adopt(storeB.adopt());
    await advance(2_000, 10); qb.stop();
    const idA = server.sent[0].id;
    const again = server.sent.slice(1).filter(s => s.id === idA);
    assert.equal(again.length, 1, 'il pacchetto partito torna una volta con lo stesso requestId');
    assert.deepEqual(again[0].action, server.sent[0].action, 'contenuto identico (il server confronta anche il contenuto)');
    assert.deepEqual([...server.saved].sort(), ['P2612170001', 'P2612170002', 'P2612170009'], 'ogni lettura salvata una volta');
    assert.equal(qb.waiting, 0);
  } finally { mock.timers.reset(); }
});

test('correzione r2: all’apertura due code orfane, ognuna con il suo pacchetto partito: tutte e due tengono il loro requestId', () => {
  let now = T0;
  const disk = memoryStorage();
  queueStore(disk, 'uno', () => now).save({ items: [{ kind: 'read', read: r('P2612170001') }, { kind: 'read', read: r('P2612170002', 1) }], batch: { id: 'rq-uno', count: 1 } });
  now += 1_000;
  queueStore(disk, 'due', () => now).save({ items: [{ kind: 'read', read: r('P2612170003', 2) }, { kind: 'read', read: r('P2612170004', 3) }], batch: { id: 'rq-due', count: 2 } });
  now += 61_000;
  const snap = queueStore(disk, 'nuova', () => now).load()!;
  assert.deepEqual(snap.batch, { id: 'rq-uno', count: 1 });
  const sealed = snap.items.find(it => it.kind === 'action');
  assert.ok(sealed && sealed.kind === 'action');
  assert.equal(sealed.requestId, 'rq-due');
  assert.deepEqual(sealed.action, { type: 'pallet.read', read: r('P2612170004', 3), earlier: [r('P2612170003', 2)] });
});

test('correzione r2: pacchetto preso con 409 con stato: rimandato con lo stesso requestId (correzione finale 89d), nessuna scheda «Il magazzino è cambiato»', async () => {
  fakeClock();
  try {
    const srv = fakeServer(call => call === 0 ? { ok: false, status: 409, state: {} as never } : { ok: true });
    let conflicts = 0;
    const q = new SaveQueue(srv.send, newId, { onConflict: () => { conflicts++; } });
    const disk = memoryStorage({ 'pedane-cella-coda:vecchia': JSON.stringify({ items: [{ kind: 'read', read: r('P2612170001') }], batch: { id: 'rq-vecchio', count: 1 }, at: T0 - 120_000 }) });
    q.adopt(queueStore(disk, 'nuova', () => Date.now()).adopt());
    await advance(200, 10); q.stop();
    assert.equal(srv.sent[0].id, 'rq-vecchio');
    assert.equal(srv.sent.length, 2); assert.equal(srv.sent[1].id, 'rq-vecchio'); assert.deepEqual(srv.sent[1].action, srv.sent[0].action);
    assert.equal(conflicts, 0); assert.equal(q.waiting, 0);
  } finally { mock.timers.reset(); }
});

test('correzione r2, proprietà 3 con la presa, 300 casi a caso (seme 20261218): scheda chiusa a metà, l’altra la prende (adopt o apertura): ogni lettura salvata una volta sola', async () => {
  fakeClock();
  try {
    const rnd = seeded(20261218);
    for (let c = 0; c < 300; c++) {
      const disk = memoryStorage();
      const plan = Array.from({ length: 6 }, () => (['ok', 'salva-e-perdi', 'rete'] as const)[Math.floor(rnd() * 3)]);
      const server = dedupServer(call => plan[call] ?? 'ok');
      const tabs = 1 + Math.floor(rnd() * 2);
      const codes: string[] = [];
      for (let t = 0; t < tabs; t++) {
        const st = queueStore(disk, `chiusa${t}`, () => Date.now());
        const q = new SaveQueue(server.send, newId, { onSave: s => st.save(s) }, 0, 60_000);
        const n = 1 + Math.floor(rnd() * 4);
        for (let k = 0; k < n; k++) {
          const code = `P26121${String(c).padStart(3, '0')}${t}${k}`; codes.push(code);
          q.push({ kind: 'read', read: r(code, k) });
          await advance(Math.floor(rnd() * 3) * 10 + 10, 10);
        }
        q.stop();
      }
      mock.timers.tick(61_000); await settle();
      const st = queueStore(disk, 'nuova', () => Date.now());
      const q = new SaveQueue(server.send, newId, { onSave: s => st.save(s), taken: () => st.takenIds() }, 0, 1_000);
      if (rnd() < 0.5) { const snap = st.load(); if (snap) q.restore(snap); } else q.adopt(st.adopt());
      await advance(20_000, 100); q.stop();
      const why = `caso ${c}: ${JSON.stringify({ plan, tabs, sent: server.sent.map(s => [s.id, readsOf(s.action)]) })}`;
      for (const code of codes) assert.equal(server.saved.filter(x => x === code).length, 1, `${why} · ${code}`);
      assert.equal(q.waiting, 0, `${why} · coda non vuota`);
    }
  } finally { mock.timers.reset(); }
});
