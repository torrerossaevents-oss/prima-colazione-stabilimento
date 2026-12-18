/**
 * Ricontrollo del reparto alla #89 (18/12/2026), gruppo s2, C1: la coda di una scheda presa da un'altra scheda.
 * Una prova per ogni riga della tabella C1 (revisione-89b/gruppo-s2.md) e una prova a caso con 300 casi, seme fisso
 * 20261218. Ogni elemento della coda ha un `qid`: la scheda vecchia, al risveglio, toglie solo gli elementi che l'altra
 * scheda ha preso; quelli fatti dopo restano e la sua chiave nella memoria torna scritta. Orologio finto. Solo dati PROVA.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { PalletAction, PalletRead } from '../lib/pallets.ts';
import { CODA, queueLine, queueStore, SaveQueue, type QueueItem, type SendResult } from '../lib/pallets-read.ts';
import { seeded } from './fixtures/pallets-demo.ts';

const T0 = Date.parse('2026-12-18T08:00:00.000Z');
const r = (code: string, k = 0): PalletRead => ({ at: new Date(T0 + k * 1000).toISOString(), code, esito: 'ok' });
const place = (code: string) => ({ type: 'pallet.place', code, l: 'LA05' }) as unknown as PalletAction;
const readsOf = (a: PalletAction) => a.type === 'pallet.read' ? [...(a.earlier ?? []), a.read].map(x => x.code) : [];
const codesOf = (a: PalletAction) => a.type === 'pallet.read' ? readsOf(a) : [`posto:${(a as unknown as { code: string }).code}`];

async function settle() { for (let k = 0; k < 20; k++) await Promise.resolve(); }
async function advance(ms: number, step = 10) { for (let t = 0; t < ms; t += step) { mock.timers.tick(step); await settle(); } }
function fakeClock() { mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 }); }

function memoryStorage() {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); }, map: m };
}
type Sent = { action: PalletAction; id: string };
type SendLike = (a: PalletAction, id: string) => Promise<SendResult>;
/** Server con le ricevute: stesso requestId e stesso contenuto = nessun doppione. `how` decide l'esito di ogni chiamata. */
function server(how: (call: number) => 'ok' | 'rete' | 'salva-e-perdi' = () => 'ok') {
  const receipts = new Map<string, string>(); const saved: string[] = []; const sent: Sent[] = []; let call = 0;
  const send = async (action: PalletAction, id: string): Promise<SendResult> => {
    sent.push({ action: structuredClone(action), id });
    const h = how(call++);
    if (h === 'rete') return { ok: false, status: 0 };
    const digest = JSON.stringify(action);
    const seen = receipts.get(id);
    if (seen !== undefined) return seen === digest ? { ok: true } : { ok: false, status: 409, code: 'event-id-reused' };
    receipts.set(id, digest); saved.push(...codesOf(action));
    return h === 'ok' ? { ok: true } : { ok: false, status: 0 };
  };
  return { send, saved, sent };
}
let ids = 0; const newId = () => `req-${++ids}`;
/** Una scheda: la sua memoria (queueStore) e la sua coda, collegate come nella pagina. */
function tab(disk: ReturnType<typeof memoryStorage>, name: string, send: (a: PalletAction, id: string) => Promise<SendResult>) {
  const st = queueStore(disk, name, () => Date.now());
  const q = new SaveQueue(send, newId, { onSave: s => st.save(s), taken: () => st.takenIds() }, 0, 1_000);
  return { st, q };
}
const keyOf = (name: string) => `pedane-cella-coda:${name}`;
const onDisk = (disk: ReturnType<typeof memoryStorage>, name: string) => { const t = disk.getItem(keyOf(name)); return t ? (JSON.parse(t) as { items: QueueItem[] }).items : undefined; };
const itemCodes = (items: QueueItem[] | undefined) => (items ?? []).map(it => it.kind === 'read' ? it.read.code : codesOf(it.action).join('+'));

/** A con 3 letture senza rete, sospesa oltre 60 s; B (nuova) le prende. */
async function takeover() {
  const disk = memoryStorage();
  const srvA = server(() => 'rete'); const srvB = server();
  const A = tab(disk, 'A', srvA.send);
  for (let k = 0; k < 3; k++) A.q.push({ kind: 'read', read: r(`P261218000${k}`, k) });
  await advance(30, 10);
  A.q.stop(); // l'iPad sospende la scheda: niente timer
  mock.timers.tick(61_000); await settle();
  const B = tab(disk, 'B', srvB.send);
  B.q.adopt(B.st.adopt());
  return { disk, srvA, srvB, A, B };
}

test('C1 riga 1: A sospesa con 3 letture, B le prende e le manda; A al risveglio toglie quelle 3 senza rimandarle', async () => {
  fakeClock();
  try {
    const { srvA, srvB, A, B } = await takeover();
    await advance(200, 10);
    assert.deepEqual(srvB.saved, ['P2612180000', 'P2612180001', 'P2612180002']);
    const before = srvA.sent.length;
    A.q.wake(); await advance(5_000, 50);
    assert.equal(srvA.sent.length, before, 'A non manda di nuovo le letture prese');
    assert.equal(A.q.waiting, 0);
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 2 (rossa): A al risveglio ha fatto 2 letture e un «Metti al posto» dopo la presa: li tiene, la chiave torna scritta, li manda', async () => {
  fakeClock();
  try {
    const { disk, srvA, srvB, A, B } = await takeover();
    await advance(200, 10);
    // Al risveglio la rete di A è ancora assente: i 3 elementi nuovi restano e tornano nella memoria.
    A.q.push({ kind: 'read', read: r('P2612180010', 100) });
    A.q.push({ kind: 'read', read: r('P2612180011', 101) });
    A.q.push({ kind: 'action', action: place('P2612180011') });
    A.q.wake(); await advance(300, 10);
    assert.equal(A.q.waiting, 3, 'i 3 elementi nuovi restano');
    assert.deepEqual(itemCodes(onDisk(disk, 'A')), ['P2612180010', 'P2612180011', 'posto:P2612180011'], 'la chiave di A torna scritta, solo con i nuovi');
    // La rete torna: partono i 3 nuovi, una volta sola; le 3 prese le ha mandate solo B.
    const srvOk = server();
    (A.q as unknown as { send: typeof srvOk.send }).send = srvOk.send;
    A.q.wake(); await advance(3_000, 50);
    assert.deepEqual(srvOk.saved, ['P2612180010', 'P2612180011', 'posto:P2612180011']);
    assert.equal(srvA.saved.length, 0);
    assert.deepEqual(srvB.saved, ['P2612180000', 'P2612180001', 'P2612180002']);
    assert.equal(A.q.waiting, 0); assert.equal(onDisk(disk, 'A'), undefined);
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 3: niente di nuovo in A: A vuota, ma «Tutto mandato» solo quando anche B ha mandato (others = 0)', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const A = tab(disk, 'A', server(() => 'rete').send);
    for (let k = 0; k < 3; k++) A.q.push({ kind: 'read', read: r(`P261218002${k}`, k) });
    await advance(30, 10); A.q.stop();
    mock.timers.tick(61_000); await settle();
    const srvB = server(() => 'rete');
    const B = tab(disk, 'B', srvB.send);
    B.q.adopt(B.st.adopt());
    await advance(100, 10); B.q.stop(); // B senza rete: le tiene
    A.q.wake(); await advance(200, 10);
    assert.equal(A.q.waiting, 0);
    // Le 3 letture erano già partite insieme (un pacchetto): nella coda di B sono un elemento solo.
    assert.equal(A.st.others(), B.q.waiting); assert.ok(B.q.waiting > 0, 'A vede la coda di B');
    const line = queueLine({ ready: true, offline: false, waiting: A.q.waiting, others: A.st.others() });
    assert.notEqual(line, 'Tutto mandato'); assert.equal(line, `Da mandare: ${B.q.waiting}`);
    B.q.wake(); (B.q as unknown as { send: SendLike }).send = server().send; await advance(2_000, 50);
    assert.equal(B.q.waiting, 0); assert.equal(queueLine({ ready: true, offline: false, waiting: A.q.waiting, others: A.st.others() }), 'Tutto mandato', 'B ha mandato: ora sì');
    assert.equal(queueLine({ ready: true, offline: false, waiting: 0, others: 0 }), 'Tutto mandato');
    assert.equal(queueLine({ ready: true, offline: false, waiting: 0, others: 0, inFlight: true }), 'Da mandare: 1', 'niente «Tutto mandato» con qualcosa in viaggio');
    assert.equal(queueLine({ ready: false, offline: false, waiting: 0, others: 0 }), ' ');
    A.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 4: pacchetto di A in viaggio quando B lo prende: stesso requestId, il server non fa doppioni; A lo toglie con l’ok', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const srv = server();
    let release: (v: SendResult) => void = () => undefined; let calls = 0;
    const slow = (a: PalletAction, id: string) => calls++ ? srv.send(a, id) : new Promise<SendResult>(res => { release = v => { void srv.send(a, id).then(() => res(v)); }; });
    const A = tab(disk, 'A', slow);
    A.q.push({ kind: 'read', read: r('P2612180030') }); A.q.push({ kind: 'read', read: r('P2612180031', 1) });
    await advance(30, 10); // il pacchetto parte e resta in viaggio
    mock.timers.tick(61_000); await settle();
    const B = tab(disk, 'B', srv.send);
    B.q.adopt(B.st.adopt());
    await advance(100, 10);
    release({ ok: true }); await advance(100, 10);
    A.q.push({ kind: 'read', read: r('P2612180032', 2) }); // fatta dopo la presa
    await advance(2_000, 50);
    assert.deepEqual(srv.saved, ['P2612180030', 'P2612180031', 'P2612180032'], 'ogni lettura salvata una volta');
    assert.equal(srv.sent.filter(s => readsOf(s.action).includes('P2612180030')).map(s => s.id).filter((v, i, a) => a.indexOf(v) === i).length, 1, 'stesso requestId da A e da B');
    assert.equal(A.q.waiting, 0); assert.equal(B.q.waiting, 0);
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 6: rete assente durante la presa: B «Rete assente: 3 da mandare», A conta anche le sue nuove', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const A = tab(disk, 'A', server(() => 'rete').send);
    for (let k = 0; k < 3; k++) A.q.push({ kind: 'read', read: r(`P261218004${k}`, k) });
    await advance(30, 10); A.q.stop();
    mock.timers.tick(61_000); await settle();
    const B = tab(disk, 'B', server(() => 'rete').send);
    B.q.adopt(B.st.adopt()); await advance(100, 10);
    const nB = B.q.waiting; // il pacchetto già partito delle 3 letture è un elemento solo
    assert.equal(queueLine({ ready: true, offline: B.q.isOffline, waiting: B.q.waiting, others: B.st.others() }), `Rete assente: ${nB} da mandare, partono da sole`);
    A.q.push({ kind: 'read', read: r('P2612180049', 9) }); A.q.wake(); await advance(200, 10);
    assert.equal(A.q.waiting, 1);
    assert.equal(queueLine({ ready: true, offline: A.q.isOffline, waiting: A.q.waiting, others: A.st.others() }), `Rete assente: ${nB + 1} da mandare, partono da sole`);
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 7: richiesta di A ferma oltre 60 s, B prende: stesso requestId, nessun doppione; A non butta gli elementi nuovi', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const srv = server();
    let first = true; let late: (v: SendResult) => void = () => undefined;
    const send = (a: PalletAction, id: string) => first ? (first = false, new Promise<SendResult>(res => { late = res; })) : srv.send(a, id);
    const A = tab(disk, 'A', send);
    A.q.push({ kind: 'read', read: r('P2612180050') });
    await advance(30, 10);
    mock.timers.tick(61_000); await settle();
    const B = tab(disk, 'B', srv.send);
    B.q.adopt(B.st.adopt()); await advance(100, 10);
    A.q.push({ kind: 'read', read: r('P2612180051', 1) }); A.q.push({ kind: 'action', action: place('P2612180051') });
    late({ ok: false, status: 0 }); // la risposta persa arriva come rete assente
    await advance(3_000, 50);
    assert.deepEqual(srv.saved, ['P2612180050', 'P2612180051', 'posto:P2612180051']);
    assert.equal(A.q.waiting, 0);
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 8: Safari privato (memoria vietata): niente presa, niente perdite', async () => {
  fakeClock();
  try {
    const broken = { length: 0, key: () => null, getItem: () => null, setItem: () => { throw new Error('vietata'); }, removeItem: () => undefined };
    const st = queueStore(broken, 'x', () => Date.now());
    const srv = server(() => 'rete');
    const q = new SaveQueue(srv.send, newId, { onSave: s => st.save(s), taken: () => st.takenIds() }, 0, 1_000);
    q.push({ kind: 'read', read: r('P2612180060') });
    await advance(5_000, 50);
    assert.equal(st.takenIds(), undefined); assert.equal(q.waiting, 1);
    q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 9: ricarica della stessa scheda: riprende la sua coda con gli stessi qid', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const A = tab(disk, 'A', server(() => 'rete').send);
    A.q.push({ kind: 'read', read: r('P2612180070') }); A.q.push({ kind: 'action', action: place('P2612180070') });
    await advance(30, 10); A.q.stop();
    const qids = (onDisk(disk, 'A') ?? []).map(it => it.qid);
    assert.equal(qids.length, 2); assert.ok(qids.every(x => typeof x === 'string' && x.length > 0));
    const snap = queueStore(disk, 'A', () => Date.now()).load()!;
    assert.deepEqual(snap.items.map(it => it.qid), qids);
    const srv = server(); const A2 = tab(disk, 'A', srv.send); A2.q.restore(snap);
    await advance(2_000, 50);
    assert.deepEqual(srv.saved, ['P2612180070', 'posto:P2612180070']);
    A2.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 10: B riprende di nuovo da A dopo altri 60 s: solo gli elementi nuovi, mai doppioni', async () => {
  fakeClock();
  try {
    const { disk, srvB, A, B } = await takeover();
    await advance(200, 10);
    A.q.push({ kind: 'read', read: r('P2612180080', 200) });
    A.q.wake(); await advance(100, 10); A.q.stop(); // A senza rete, poi sospesa di nuovo
    mock.timers.tick(61_000); await settle();
    B.q.adopt(B.st.adopt()); await advance(500, 10);
    assert.deepEqual(srvB.saved, ['P2612180000', 'P2612180001', 'P2612180002', 'P2612180080']);
    A.q.wake(); await advance(2_000, 50);
    assert.equal(A.q.waiting, 0);
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 11: 401 in A dopo la presa: coda ferma e niente tolto finché la coda è ferma', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const A = tab(disk, 'A', async () => ({ ok: false, status: 401 }));
    A.q.push({ kind: 'read', read: r('P2612180090') });
    await advance(30, 10);
    assert.equal(A.q.halted, 'login'); assert.equal(CODA.login, 'Accedi di nuovo');
    mock.timers.tick(61_000); await settle();
    const B = tab(disk, 'B', server().send); B.q.adopt(B.st.adopt());
    A.q.push({ kind: 'read', read: r('P2612180091', 1) });
    await advance(2_000, 50);
    assert.equal(A.q.waiting, 2, 'ferma: niente tolto');
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 12: memoria piena a metà: nessun errore, la coda resta in memoria', async () => {
  fakeClock();
  try {
    const disk = memoryStorage(); let full = false;
    const d = { ...disk, get length() { return disk.length; }, setItem: (k: string, v: string) => { if (full) throw new Error('piena'); disk.setItem(k, v); } };
    const st = queueStore(d, 'A', () => Date.now());
    const q = new SaveQueue(server(() => 'rete').send, newId, { onSave: s => st.save(s), taken: () => st.takenIds() }, 0, 1_000);
    q.push({ kind: 'read', read: r('P2612180100') }); await advance(30, 10);
    full = true;
    q.push({ kind: 'read', read: r('P2612180101', 1) }); await advance(3_000, 50);
    assert.equal(q.waiting, 2);
    q.stop();
  } finally { mock.timers.reset(); }
});

test('C1, 300 casi a caso (seme 20261218): presa, letture nuove dopo la presa, rete a caso: ogni elemento salvato una volta, nessuno perso', async () => {
  fakeClock();
  try {
    const rnd = seeded(20261218);
    for (let c = 0; c < 300; c++) {
      const disk = memoryStorage();
      const plan = Array.from({ length: 12 }, () => (['ok', 'salva-e-perdi', 'rete'] as const)[Math.floor(rnd() * 3)]);
      const srv = server(call => plan[call] ?? 'ok');
      const A = tab(disk, 'A', srv.send);
      const codes: string[] = [];
      const push = (q: SaveQueue, k: number) => {
        const code = `P26121${String(c).padStart(3, '0')}${String(k).padStart(2, '0')}`;
        if (rnd() < 0.25) { codes.push(`posto:${code}`); q.push({ kind: 'action', action: place(code) }); }
        else { codes.push(code); q.push({ kind: 'read', read: r(code, k) }); }
      };
      let k = 0;
      const before = 1 + Math.floor(rnd() * 4);
      for (let i = 0; i < before; i++) { push(A.q, k++); await advance(10 + Math.floor(rnd() * 3) * 10, 10); }
      A.q.stop(); mock.timers.tick(61_000); await settle();
      const B = tab(disk, 'B', srv.send);
      B.q.adopt(B.st.adopt());
      await advance(Math.floor(rnd() * 4) * 20 + 10, 10);
      const after = Math.floor(rnd() * 4);
      for (let i = 0; i < after; i++) push(A.q, k++);
      A.q.wake();
      if (rnd() < 0.3) { // A sospesa di nuovo, B riprende
        await advance(20, 10); A.q.stop(); mock.timers.tick(61_000); await settle();
        B.q.adopt(B.st.adopt()); A.q.wake();
      }
      await advance(40_000, 200);
      const why = `caso ${c}: ${JSON.stringify({ plan, before, after, sent: srv.sent.map(s => [s.id, codesOf(s.action)]) })}`;
      for (const code of codes) assert.equal(srv.saved.filter(x => x === code).length, 1, `${why} · ${code}`);
      assert.equal(A.q.waiting + B.q.waiting, 0, `${why} · coda non vuota`);
      A.q.stop(); B.q.stop();
    }
  } finally { mock.timers.reset(); }
});

// ——— Correzione dopo il collaudo s2 (difetto 1, riga 13 della tabella C1) ———————————————————————————————————
// La coda di A è ferma su «Accedi di nuovo» (401) quando B la prende; A legge ancora e fa un «Metti al posto»; il
// magazziniere preme «Ricarica». Le cose nuove devono essere nella memoria dell'iPad e partire dopo la ricarica.
test('C1 riga 13 (rossa): coda ferma su «Accedi di nuovo», B la prende, A legge ancora e ricarica: le cose nuove restano nell’iPad e partono', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const A = tab(disk, 'A', async () => ({ ok: false, status: 401 }));
    A.q.push({ kind: 'read', read: r('P2612180110') });
    await advance(30, 10);
    assert.equal(A.q.halted, 'login');
    mock.timers.tick(61_000); await settle();
    const srv = server();
    const B = tab(disk, 'B', srv.send); B.q.adopt(B.st.adopt());
    await advance(200, 10);
    assert.deepEqual(srv.saved, ['P2612180110']);
    A.q.push({ kind: 'read', read: r('P2612180111', 1) });
    A.q.push({ kind: 'read', read: r('P2612180112', 2) });
    A.q.push({ kind: 'action', action: place('P2612180112') });
    assert.deepEqual(itemCodes(onDisk(disk, 'A')), ['P2612180111', 'P2612180112', 'posto:P2612180112'], 'nella memoria di A solo le cose nuove, subito');
    assert.equal(A.q.waiting, 4, 'coda ferma: in memoria della pagina niente tolto (riga 11)');
    // «Ricarica»: la memoria della pagina sparisce, resta quello che è nell'iPad.
    A.q.stop();
    const A2 = tab(disk, 'A', srv.send);
    const snap = A2.st.load(); assert.ok(snap); A2.q.restore(snap);
    await advance(2_000, 50);
    assert.deepEqual(srv.saved, ['P2612180110', 'P2612180111', 'P2612180112', 'posto:P2612180112'], 'ognuna una volta sola');
    assert.equal(A2.q.waiting, 0); assert.equal(onDisk(disk, 'A'), undefined);
    B.q.stop(); A2.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 13: come sopra ma A accede di nuovo senza ricaricare (wake): toglie solo quello preso, manda il nuovo', async () => {
  fakeClock();
  try {
    const disk = memoryStorage();
    const A = tab(disk, 'A', async () => ({ ok: false, status: 401 }));
    A.q.push({ kind: 'read', read: r('P2612180120') }); await advance(30, 10);
    mock.timers.tick(61_000); await settle();
    const srv = server();
    const B = tab(disk, 'B', srv.send); B.q.adopt(B.st.adopt()); await advance(200, 10);
    A.q.push({ kind: 'read', read: r('P2612180121', 1) });
    (A.q as unknown as { send: SendLike }).send = srv.send;
    A.q.wake(); await advance(2_000, 50);
    assert.deepEqual(srv.saved, ['P2612180120', 'P2612180121']);
    assert.equal(A.q.waiting, 0); assert.equal(onDisk(disk, 'A'), undefined);
    A.q.stop(); B.q.stop();
  } finally { mock.timers.reset(); }
});

test('C1 riga 13, 300 casi a caso (seme 20261219): coda ferma (401 o pagina vecchia) o in viaggio, presa, cose nuove, poi ricarica o nuovo accesso: ogni elemento salvato una volta, nessuno perso', async () => {
  fakeClock();
  try {
    const rnd = seeded(20261219);
    for (let c = 0; c < 300; c++) {
      const disk = memoryStorage();
      const srv = server();
      const stopWith = (['401', 'outdated', 'rete'] as const)[Math.floor(rnd() * 3)];
      const blocked: SendLike = async () => stopWith === '401' ? { ok: false, status: 401 } : stopWith === 'outdated' ? { ok: false, status: 409, code: 'page-outdated' } : { ok: false, status: 0 };
      const A = tab(disk, 'A', blocked);
      const codes: string[] = []; let k = 0;
      const push = (q: SaveQueue) => {
        const code = `P26121${String(c).padStart(3, '0')}${String(k++).padStart(2, '0')}`;
        if (rnd() < 0.3) { codes.push(`posto:${code}`); q.push({ kind: 'action', action: place(code) }); }
        else { codes.push(code); q.push({ kind: 'read', read: r(code, k) }); }
      };
      const before = 1 + Math.floor(rnd() * 4);
      for (let i = 0; i < before; i++) { push(A.q); await advance(10 + Math.floor(rnd() * 3) * 10, 10); }
      if (rnd() < 0.5) A.q.stop(); // sospesa oppure ancora aperta ma ferma
      mock.timers.tick(61_000); await settle();
      const B = tab(disk, 'B', srv.send); B.q.adopt(B.st.adopt());
      await advance(Math.floor(rnd() * 4) * 20 + 10, 10);
      const after = Math.floor(rnd() * 5);
      for (let i = 0; i < after; i++) push(A.q);
      if (rnd() < 0.3) { // l'intervallo di 20 s riscrive la memoria anche a coda ferma
        if (A.q.waiting) A.st.save(A.q.snapshot());
      }
      let last = A;
      if (stopWith === 'outdated' || rnd() < 0.6) { // «Ricarica»
        A.q.stop();
        const A2 = tab(disk, 'A', srv.send); const snap = A2.st.load(); if (snap) A2.q.restore(snap); last = A2;
      } else { (A.q as unknown as { send: SendLike }).send = srv.send; A.q.wake(); }
      await advance(5_000, 100);
      const why = `caso ${c}: ${JSON.stringify({ stopWith, before, after, saved: srv.saved })}`;
      for (const code of codes) assert.equal(srv.saved.filter(x => x === code).length, 1, `${why} · ${code}`);
      assert.equal(last.q.waiting + B.q.waiting, 0, `${why} · coda non vuota`);
      A.q.stop(); last.q.stop(); B.q.stop();
    }
  } finally { mock.timers.reset(); }
});
