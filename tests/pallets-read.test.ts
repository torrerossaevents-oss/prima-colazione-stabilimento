/**
 * Pedane P4 (15/12/2026): ordine delle letture (nextStep), pistola (pallets-places) e coda dei salvataggi dell'iPad.
 * Casi del progetto: 9, 10, 11, 17, 33, 34, G21; proprietà 5 (coppia letta al contrario) e «ogni scansione si salva»
 * con 300 sequenze a caso a seme fisso 20261215. Solo dati PROVA.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type Order, type State } from '../lib/domain.ts';
import { palletBalance, type CellPallet, type PalletAction, type PalletRead } from '../lib/pallets.ts';
import { classifyScan, cleanScan, placeCode } from '../lib/pallets-places.ts';
import { canUndo, cartonsOk, nextStep, queueStore, recheckFrom, SaveQueue, type QueueItem, type QueueSnapshot, type SendResult, type Step } from '../lib/pallets-read.ts';
import { CELLA, PEDANE, parolaVietata } from '../lib/pedane-parole.ts';
import { seeded } from './fixtures/pallets-demo.ts';
import { applyLoad, type LoadAction } from '../lib/pallets-load.ts';

const NOW = '2026-12-15T09:00:00.000Z';
let n = 0;
const ctx = (actor = 'lab-prova') => ({ now: NOW, id: () => `id-${++n}`, actor });
const A = 'P2612150031', B = 'P2612150007', Z = 'P2612150003', X = 'P2612150050', NEW = 'P2612150091', K = 'P2612150060';

function demo(): State {
  const on = applyAction(initialState(), { type: 'pallet.config', on: true }, ctx('admin-prova'));
  const pallets: CellPallet[] = [
    { c: A, s: 'c', r: [['lot-L1', 54]], l: 'LA03' },
    { c: B, s: 'n', r: [['lot-L1', 24]] },
    { c: Z, s: 'z', r: [], why: 'P2612150031' },
    { c: X, s: 'x', r: [['lot-L1', 54]] },
    { c: NEW, s: 'b', r: [] },
    { c: K, s: 'k', r: [['lot-L1', 20]], o: '130' },
  ];
  const order = { id: 'ord-125', customer: 'Cliente PROVA', destination: 'PROVA', status: 'reserved', lines: [{ lotId: 'lot-L1', quantity: 54, shipped: 0 }], documents: [] } as unknown as Order;
  return { ...on, pallets, orders: [order] };
}
const r = (code: string, k = 0): PalletRead => ({ at: new Date(Date.parse(NOW) + k * 1000).toISOString(), code, esito: 'ok' });
/** Letture in fila come l'iPad: ogni passo ripassa le letture del gesto aperto. */
function run(state: State, codes: string[], orderId?: string, plan?: Parameters<typeof nextStep>[2]['plan']): Step[] {
  let gesture: PalletRead[] = []; let order = orderId; const out: Step[] = [];
  codes.forEach((code, k) => { const step = nextStep(state, [...gesture, r(code, k)], { now: NOW, orderId: order, ...(plan ? { plan } : {}) }); gesture = step.reads; order = step.order; out.push(step); });
  return out;
}
/**
 * applyAction senza l'ordine finto (non ha un lotto vero): le azioni di P4 toccano solo le pedane. Il carico guidato (P6,
 * pallet.load) ha bisogno dell'ordine: lì le stesse regole del server (applyLoad) su una copia dello stato.
 */
function apply(state: State, action: PalletAction): State {
  if (action.type !== 'pallet.load') return { ...applyAction({ ...state, orders: [] }, action, ctx()), orders: state.orders };
  const copy = structuredClone(state);
  const done = applyLoad(copy, action as unknown as LoadAction, NOW);
  if ('error' in done) throw new Error(done.error);
  return copy;
}
const savedRead = (s: Step) => s.read ?? (s.action as { read?: PalletRead } | undefined)?.read;

test('caso 34: la pistola scrive L/A03, L-A03, la03, con sigla e separatore: sempre posto LA03', () => {
  for (const raw of ['LA03', 'L/A03', 'L-A03', 'la03', ' la03 ', ']C0LA03', 'LA03\u001d', 'l a 03']) assert.equal(placeCode(raw), 'LA03', raw);
  assert.equal(placeCode('XA03'), undefined);
  assert.equal(cleanScan('p2612150031'), 'P2612150031');
  const s = demo();
  assert.equal(classifyScan(s, 'L/A03').kind, 'place');
  assert.equal(classifyScan(s, NEW).kind, 'new');
  assert.equal(classifyScan(s, A.toLowerCase()).kind, 'pallet');
  assert.equal(classifyScan(s, 'P2612159999').kind, 'unknown');
  assert.equal(classifyScan(s, orderSheetCode(s.orders[0])).kind, 'sheet');
});

test('passo 3: pedana letta da sola = scheda subito «Leggi dove metti, oppure OK»; poi il posto = Metti al posto', () => {
  const s = demo();
  const [first, second] = run(s, [B, 'L-A05']);
  assert.equal(first.card.kind, 'pedana'); assert.equal(first.card.title, '24'); assert.equal(first.bip, 1);
  assert.equal(first.dopo, CELLA.readWhere); assert.equal(first.ask, CELLA.orOk); assert.equal(first.action, undefined);
  assert.equal(first.read?.code, B, 'la lettura a metà gesto si salva subito');
  assert.equal(second.action?.type, 'pallet.place'); assert.equal(second.read, undefined, 'la scansione che chiude il gesto viaggia nell’azione');
  assert.deepEqual((second.action as unknown as { code: string; l: string }).l, 'LA05');
  const after = apply(s, second.action!);
  const p = after.pallets!.find(x => x.c === B)!;
  assert.equal(p.l, 'LA05'); assert.equal(p.s, 'c'); assert.deepEqual(p.r, [['lot-L1', 24]]);
  assert.deepEqual(after.audit.slice(-2).map(a => a.action), ['pallet.read', 'pallet.place'], 'due righe nello stesso salvataggio');
  assert.deepEqual(palletBalance(after), palletBalance(s), 'i cartoni del lotto non cambiano');
});

test('caso 9: la stessa coppia letta due volte non fa una seconda azione', () => {
  const s = demo();
  const [, place] = run(s, [B, 'LA05']);
  const after = apply(s, place.action!);
  const again = run(after, [B, 'LA05']);
  assert.equal(again[1].action, undefined); assert.equal(again[1].bip, 1); assert.equal(again[1].card.title, CELLA.already(B, 'LA05'));
  assert.ok(again[1].read, 'la lettura c’è comunque nel registro');
  // Doppia lettura della pistola (stessa pedana due volte di fila): il gesto resta aperto, nessuna azione.
  const twice = run(s, [B, B, 'LA06']);
  assert.equal(twice[1].action, undefined); assert.equal(twice[2].action?.type, 'pallet.place');
});

test('caso 10: Sposta con 0 cartoni = rifiuto gentile; caso 17: Annulla l’ultima solo entro 2 minuti', () => {
  assert.equal(cartonsOk(0, 54), CELLA.zero); assert.equal(cartonsOk(-3, 54), CELLA.zero); assert.equal(cartonsOk(20, 54), undefined);
  assert.equal(cartonsOk(60, 54), CELLA.cartons(54));
  assert.equal(canUndo('2026-12-15T08:58:30.000Z', NOW), true);
  assert.equal(canUndo('2026-12-15T08:57:59.000Z', NOW), false);
  assert.equal(canUndo(undefined, NOW), false);
});

test('caso 11: pedana chiusa «…0003 è chiusa: unita in …0031»; partita e in uscita: 2 bip, niente si muove', () => {
  const s = demo();
  const [closed] = run(s, [Z]);
  assert.equal(closed.bip, 2); assert.equal(closed.card.title, CELLA.closed(Z, A)); assert.equal(closed.card.title, '…0003 è chiusa: unita in …0031');
  assert.equal(closed.action, undefined); assert.equal(closed.read?.esito, 'att');
  assert.equal(run(s, [X])[0].bip, 2);
  const out = run(s, [K, 'LA09']);
  assert.equal(out[1].bip, 2); assert.equal(out[1].action, undefined); assert.equal(out[1].card.title, CELLA.ofOrder(K, '130'));
});

test('G21: foglio PEDANA NUOVA prima della pedana = 2 bip «Prima leggi la pedana» + Vai al posto; resta bianca', () => {
  const s = demo();
  const guide = () => ({ orderId: 'ord-125', done: false, rows: [{ productId: 'X', lotId: 'lot-L1', cartons: 54, pallet: A, place: 'LA03' }] });
  const [sheet, blank] = run(s, [orderSheetCode(s.orders[0]), NEW], undefined, { guide });
  assert.equal(sheet.order, 'ord-125'); assert.equal(sheet.bip, 1); assert.equal(sheet.dopo, PEDANE.goTo('LA03', A));
  assert.equal(blank.bip, 2); assert.equal(blank.card.title, PEDANE.firstPallet); assert.equal(blank.dopo, PEDANE.goTo('LA03', A));
  assert.equal(blank.action, undefined); assert.deepEqual(blank.reads, []); assert.equal(blank.order, 'ord-125');
  assert.equal(blank.read?.dopo, PEDANE.goTo('LA03', A), 'la lettura dice cosa ha proposto l’iPad');
});

test('caso 33 e caso 4: pedana → PEDANA NUOVA passa a planMove con (da, verso) e la scansione va nell’azione', () => {
  const s = demo();
  const calls: string[][] = [];
  const move = (_s: State, from: string, to: string): Step => { calls.push([from, to]); return { card: { kind: 'pedana', title: '20' }, bip: 1, dopo: PEDANE.readAgainNew(to), reads: [], action: { type: 'pallet.move' } as PalletAction }; };
  const steps = run(s, [B, NEW], undefined, { move });
  assert.deepEqual(calls, [[B, NEW]]);
  assert.equal(steps[1].action?.type, 'pallet.move'); assert.equal((steps[1].action as { read?: PalletRead }).read?.code, NEW);
  assert.equal(steps[1].dopo, PEDANE.readAgainNew(NEW));
  // Carico guidato: checkLoad sulla pedana prima del foglio bianco; FERMO = 3 bip, niente entra.
  const check = () => ({ esito: 'fermo' as const, why: PEDANE.lotBlocked });
  const fermo = run(s, [orderSheetCode(s.orders[0]), A], undefined, { check });
  assert.equal(fermo[1].bip, 3); assert.equal(fermo[1].card.kind, 'fermo'); assert.equal(fermo[1].action, undefined); assert.equal(fermo[1].read?.esito, 'fermo');
});

test('proprietà 5 e «ogni scansione si salva»: 300 sequenze a caso, seme 20261215', () => {
  const rnd = seeded(20261215);
  const s = demo();
  const codes = [A, B, Z, X, NEW, K, 'LA03', 'L-A05', 'la07', 'P2612159999', 'XYZ', orderSheetCode(s.orders[0])];
  const dest = ['LA03', 'L/A05', NEW];
  for (let k = 0; k < 300; k++) {
    // Coppia al contrario: prima dove metti, poi la pedana → 2 bip, niente si muove.
    const rev = run(s, [dest[Math.floor(rnd() * dest.length)], [A, B][Math.floor(rnd() * 2)]]);
    assert.equal(rev[0].bip, 2, `giro ${k}`); assert.equal(rev[0].action, undefined); assert.equal(rev[1].action, undefined);
    // Sequenza qualsiasi di 1-8 letture: ogni scansione produce esattamente una lettura salvata; i cartoni non cambiano.
    const seq = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => codes[Math.floor(rnd() * codes.length)]);
    let state = s;
    let gesture: PalletRead[] = []; let order: string | undefined;
    seq.forEach((code, i) => {
      const step = nextStep(state, [...gesture, r(code, i)], { now: NOW, orderId: order });
      const saved = savedRead(step);
      assert.ok(saved, `giro ${k}, lettura ${i} (${code}): nessuna lettura salvata`);
      assert.ok(!(step.read && step.action && (step.action as { read?: PalletRead }).read), 'mai due volte la stessa lettura');
      assert.equal(parolaVietata(step.card.title + ' ' + step.dopo), undefined);
      assert.ok(step.dopo, 'ogni schermata ha «Dopo:»');
      if (step.action) state = apply(state, step.action);
      gesture = step.reads; order = step.order;
    });
    // Revisione PR #89, secondo giro (A1): la pedana partita X letta e poi il posto torna in cella («È qui: rimettila in
    // cella»): i suoi cartoni tornano sulle pedane vive. Le altre pedane non cambiano mai.
    const back = (state.pallets ?? []).filter(p => p.c === X && p.s === 'c');
    const want = palletBalance(s); for (const p of back) for (const [id, n] of p.r) want.set(id, (want.get(id) ?? 0) + n);
    assert.deepEqual(palletBalance(state), want, `giro ${k}: i cartoni del lotto sono cambiati`);
  }
});

test('server: Metti al posto rifiuta pedane in uscita, chiuse, posti non validi e interruttore spento', () => {
  const s = demo();
  assert.throws(() => apply(s, { type: 'pallet.place', code: K, l: 'LA03' } as unknown as PalletAction), /non si mette al posto/);
  assert.throws(() => apply(s, { type: 'pallet.place', code: Z, l: 'LA03' } as unknown as PalletAction), /non si mette al posto/);
  assert.throws(() => apply(s, { type: 'pallet.place', code: B, l: 'ZZ' } as unknown as PalletAction), /Codice letto non valido/);
  const off = { ...s, palletCfg: { ...s.palletCfg!, on: false } };
  assert.throws(() => apply(off, { type: 'pallet.place', code: B, l: 'LA03' } as unknown as PalletAction), /Pedane spente/);
});

// ---------- Coda dei salvataggi ----------

/** La coda con il suo contatore: a fine file i timer dei nuovi tentativi (rete tolta) si fermano, se no node:test non esce (npm test restava appeso). */
const code: SaveQueue[] = [];
class CodaProva extends SaveQueue { constructor(...a: ConstructorParameters<typeof SaveQueue>) { super(...a); code.push(this); } }
/** Ferma la coda: il salvataggio già in viaggio finisce e rimette un timer (senza stop nella libreria): si aspetta che finisca e si ferma di nuovo. */
async function fermaDel(q: SaveQueue) { q.stop(); while (q.inFlight) await new Promise(res => setTimeout(res, 2)); q.stop(); }
after(async () => { for (const q of code) await fermaDel(q); });

type Sent = { action: PalletAction; id: string };
function fakeServer(script: (call: number, action: PalletAction) => SendResult | Promise<SendResult>, delay = 5) {
  const sent: Sent[] = []; let call = 0;
  const send = async (action: PalletAction, id: string) => { sent.push({ action: structuredClone(action), id }); await new Promise(res => setTimeout(res, delay)); return script(call++, action); };
  return { sent, send };
}
let ids = 0; const newId = () => `req-${++ids}`;
const readsOf = (a: PalletAction) => a.type === 'pallet.read' ? [...(a.earlier ?? []), a.read].map(x => x.code) : [];

test('coda: un salvataggio alla volta, in ordine; le letture arrivate intanto partono insieme nel successivo', async () => {
  const srv = fakeServer(() => ({ ok: true }), 20);
  const q = new CodaProva(srv.send, newId);
  q.push({ kind: 'read', read: r('P1') });
  await new Promise(res => setTimeout(res, 5));
  q.push({ kind: 'read', read: r('P2') }); q.push({ kind: 'read', read: r('P3') });
  await q.drain();
  assert.deepEqual(srv.sent.map(s => readsOf(s.action)), [['P1'], ['P2', 'P3']]);
  // Un'azione dopo le letture parte da sola, dopo di loro.
  q.push({ kind: 'read', read: r('P4') }); q.push({ kind: 'action', action: { type: 'pallet.place', code: B, l: 'LA05' } as unknown as PalletAction });
  await q.drain();
  assert.deepEqual(srv.sent.slice(2).map(s => s.action.type), ['pallet.read', 'pallet.place']);
});

test('coda: rete tolta e rimessa: 4 letture arrivano in ordine con l’ora vera, il pacchetto ripetuto è identico', async () => {
  let online = false;
  const srv = fakeServer(() => online ? { ok: true } : { ok: false, status: 0 }, 2);
  const q = new CodaProva(srv.send, newId, {}, 0, 10);
  const times = [0, 7, 15, 30].map(k => r(`P${k}`, k));
  q.push({ kind: 'read', read: times[0] });
  await new Promise(res => setTimeout(res, 15));
  assert.equal(q.isOffline, true);
  for (const t of times.slice(1)) q.push({ kind: 'read', read: t });
  online = true; q.wake();
  await q.drain();
  const ok = srv.sent.filter((_, i) => i >= srv.sent.length - 2);
  const all = ok.flatMap(s => s.action.type === 'pallet.read' ? [...(s.action.earlier ?? []), s.action.read] : []);
  assert.deepEqual(all.map(x => x.at), times.map(t => t.at), 'ora vera, in ordine');
  const firstTries = srv.sent.filter(s => readsOf(s.action)[0] === 'P0');
  assert.ok(firstTries.length >= 2); assert.ok(firstTries.every(s => s.id === firstTries[0].id && readsOf(s.action).length === 1), 'stesso pacchetto, stesso requestId');
});

test('coda: 409 su pallet.read si rimanda così com’è; 409 su un’azione ripete una volta solo se l’esito è lo stesso', async () => {
  const s = demo();
  const srv = fakeServer(call => call === 0 ? { ok: false, status: 409, state: s } : { ok: true });
  const q = new CodaProva(srv.send, newId);
  q.push({ kind: 'read', read: r('P9') });
  await q.drain();
  assert.equal(srv.sent.length, 2); assert.deepEqual(srv.sent[0].action, srv.sent[1].action);

  const conflicts: unknown[] = [];
  const srv2 = fakeServer(() => ({ ok: false, status: 409, state: s }));
  const action = { type: 'pallet.place', code: B, l: 'LA05' } as unknown as PalletAction;
  const q2 = new CodaProva(srv2.send, newId, { onConflict: st => conflicts.push(st) });
  q2.push({ kind: 'action', action, recheck: () => action } satisfies QueueItem);
  await q2.drain();
  assert.equal(srv2.sent.length, 2, 'una sola ripetizione'); assert.notEqual(srv2.sent[0].id, srv2.sent[1].id, 'nuovo requestId');
  assert.equal(conflicts.length, 1, 'poi la scheda nuova con 2 bip');

  const srv3 = fakeServer(() => ({ ok: false, status: 409, state: s }));
  const conflicts3: unknown[] = [];
  const q3 = new CodaProva(srv3.send, newId, { onConflict: st => conflicts3.push(st) });
  q3.push({ kind: 'action', action, recheck: () => undefined });
  await q3.drain();
  assert.equal(srv3.sent.length, 1, 'esito diverso: nessuna ripetizione'); assert.equal(conflicts3.length, 1);
});

// ---------- Coda salvata nell'iPad (collaudo P4, difetto 1: senza rete la pagina si ricarica e le letture spariscono) ----------

/** Memoria del browser finta (localStorage), con la stessa interfaccia minima. */
function memoryStorage(seed: Record<string, string> = {}) {
  const m = new Map(Object.entries(seed));
  return { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); }, map: m };
}

test('coda salvata: rete tolta, 2 letture (pedana e posto), la pagina si ricarica: al ritorno partono con lo stesso requestId', async () => {
  const s = demo();
  const disk = memoryStorage();
  const offline = fakeServer(() => ({ ok: false, status: 0 }), 1);
  const q1 = new CodaProva(offline.send, newId, { onSave: snap => queueStore(disk, 'scheda-1').save(snap) }, 0, 5);
  const steps = run(s, [B, 'LA80']);
  q1.push({ kind: 'read', read: steps[0].read! });
  const redo = { reads: [...steps[0].reads, r('LA80', 1)], now: NOW, type: steps[1].action!.type, bip: steps[1].bip };
  q1.push({ kind: 'action', action: steps[1].action!, redo });
  await new Promise(res => setTimeout(res, 30));
  await fermaDel(q1); // la pagina vecchia è chiusa: niente più tentativi, nemmeno quello in viaggio
  assert.equal(q1.waiting, 2); assert.equal(q1.isOffline, true);
  const firstIds = [...new Set(offline.sent.map(x => x.id))];

  // Ricarica: una coda nuova nella stessa scheda ritrova le 2 letture e le manda, in ordine, con gli stessi requestId.
  const back = fakeServer(() => ({ ok: true }), 1);
  const store = queueStore(disk, 'scheda-1');
  const q2 = new CodaProva(back.send, newId, { onSave: snap => store.save(snap) });
  const snap = store.load();
  assert.ok(snap, 'la coda è nella memoria dell’iPad');
  q2.restore(snap!);
  await q2.drain();
  assert.deepEqual(back.sent.map(x => x.action.type), ['pallet.read', 'pallet.place']);
  assert.equal(back.sent[0].id, firstIds[0], 'stesso pacchetto di letture: il server non fa doppioni');
  assert.equal((back.sent[1].action as { l?: string }).l, 'LA80');
  assert.equal(q2.waiting, 0); assert.equal(disk.map.size, 0, 'coda vuota: niente resta nella memoria');
});

test('coda salvata: dopo la ricarica il 409 su un’azione si ricalcola ancora (redo), senza funzioni salvate', async () => {
  const s = demo();
  const steps = run(s, [B, 'LA80']);
  const redo = { reads: [...steps[0].reads, r('LA80', 1)], now: NOW, type: steps[1].action!.type, bip: steps[1].bip };
  assert.equal(recheckFrom(redo)(s)?.type, 'pallet.place', 'stesso stato: stesso esito');
  const disk = memoryStorage();
  queueStore(disk, 't').save({ items: [{ kind: 'action', action: steps[1].action!, requestId: 'req-x', redo }] });
  const srv = fakeServer(call => call === 0 ? { ok: false, status: 409, state: s } : { ok: true });
  const q = new CodaProva(srv.send, newId);
  q.restore(queueStore(disk, 't').load()!);
  await q.drain();
  assert.equal(srv.sent.length, 2, 'ripetuto una volta'); assert.equal(srv.sent[0].id, 'req-x'); assert.notEqual(srv.sent[1].id, 'req-x');
});

test('coda salvata: memoria rovinata o di un’altra pagina non entra; scheda chiusa da oltre 1 minuto si recupera', () => {
  const now = 1_000_000;
  const good = JSON.stringify({ at: now - 120_000, items: [{ kind: 'read', read: r('P2612150101') }] });
  const disk = memoryStorage({
    'pedane-cella-coda:rotta': '{non è json',
    'pedane-cella-coda:strana': JSON.stringify({ at: 0, items: [{ kind: 'action', action: { type: 'order.cancel' } }, { kind: 'read', read: { code: 5 } }] }),
    'pedane-cella-coda:viva': JSON.stringify({ at: now - 5_000, items: [{ kind: 'read', read: r('P2612150102') }] }),
    'pedane-cella-coda:chiusa': good,
    'altra-chiave': good,
  });
  const store = queueStore(disk, 'nuova', () => now);
  const snap = store.load();
  assert.deepEqual(snap?.items.map(i => i.kind === 'read' ? i.read.code : '?'), ['P2612150101'], 'solo la scheda chiusa, valida');
  assert.equal(disk.map.has('pedane-cella-coda:viva'), true, 'la scheda ancora viva non si tocca');
  assert.equal(disk.map.has('altra-chiave'), true);
  assert.equal(disk.map.has('pedane-cella-coda:chiusa'), false, 'presa in carico: passa alla scheda nuova');
  // Memoria piena o vietata (Safari privato): la coda continua in memoria, nessun errore.
  const broken = { length: 0, key: () => null, getItem: () => { throw new Error('vietato'); }, setItem: () => { throw new Error('pieno'); }, removeItem: () => { throw new Error('vietato'); } };
  assert.doesNotThrow(() => queueStore(broken, 'x').save({ items: [{ kind: 'read', read: r('P1') }] }));
  assert.equal(queueStore(broken, 'x').load(), undefined);
});

test('coda: lo stato salvato segue ogni cambio (onSave) e porta il pacchetto in viaggio', async () => {
  const snaps: QueueSnapshot[] = [];
  const srv = fakeServer(() => ({ ok: false, status: 0 }), 1);
  const q = new CodaProva(srv.send, newId, { onSave: s => snaps.push(structuredClone(s)) }, 0, 1_000);
  q.push({ kind: 'read', read: r('P1') });
  await new Promise(res => setTimeout(res, 20));
  q.stop();
  const last = snaps.at(-1)!;
  assert.equal(last.items.length, 1); assert.equal(last.batch?.id, srv.sent[0].id); assert.equal(last.batch?.count, 1);
  assert.ok(snaps.every(s => s.items.every(i => !('recheck' in i))), 'niente funzioni nella memoria');
});
