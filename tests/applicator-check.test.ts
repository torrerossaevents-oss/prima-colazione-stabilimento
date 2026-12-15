/**
 * Riquadro «Guarda l'applicatore» (lib/applicator-check.ts, G3-2): le prove 1-16 del brief al livello puro, con letture
 * finte in fila e un orologio finto. Lo stato si costruisce con il dominio vero (applyAction), come
 * tests/label-line.test.ts; la riga dell'etichetta si calcola come in RunView (components/line-app.tsx). Il ponte manda un
 * heartbeat ogni 6 s, la pagina legge ogni 1, 3 o 10 s e ridisegna anche con il battito di 5 s. Solo dati PROVA e id
 * inventati: dal registro vero si prendono solo gli intervalli di tempo.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LABEL_JOBS_KEPT, activeSession, applyAction, initialState, labelJobDue, type Action, type LabelJob, type LabelTemplate, type Session, type State } from '../lib/domain.ts';
import { APPLICATOR_CONTINUOUS_MS, APPLICATOR_RETURN_EVERY_MS, APPLICATOR_SHOW_MS, APPLICATOR_SILENCE_MS, APPLICATOR_TEXT, applicatorBox, applicatorStep, newApplicatorMemory, otherDayLot, type ApplicatorBox, type ApplicatorMemory } from '../lib/applicator-check.ts';
import { CLOCK_CAPABILITY, QUEUE_SUSPECT_TEXT, hhmm, lastJobView, sentClock, sessionLabelLine, type LabelLine } from '../lib/label-line.ts';
import { bridgeStatus, type Live, type LivePrinter } from '../lib/live.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Orologio finto: T0 è l'avvio, giovedì 04/12/2026 alle 07:20:00 di Roma. Tutte le ore delle prove sono secondi da T0.
const T0 = Date.parse('2026-12-04T06:20:00.000Z');
const DAY = 86_400_000;
const sec = (s: number) => T0 + Math.round(s * 1000);
const iso = (t: number) => new Date(t).toISOString();
let seq = 0;
const act = (st: State, a: Action, t: number) => applyAction(st, a, { now: iso(t), id: () => `prova-${++seq}`, devicesEnabled: true });
const TEMPLATE: LabelTemplate = { id: 'prova-cornetto', folder: 'PROVA CORNETTI', name: 'CORNETTO PROVA.nlbl', codes: ['C1'], status: 'ok', zplFile: 'PROVA__CORNETTO.zpl', zplSha256: 'a'.repeat(64), nlblSha256: 'b'.repeat(64) };

type LotKind = 'today' | 'continue' | 'manual';
/** Lotto del giorno, lotto continuato dal giorno prima («Continua il lotto del…») e lotto scritto a mano di un altro giorno. */
const LOT = { today: { lot: '261204', expiry: '04/12/2027' }, continue: { lot: '261203', expiry: '03/12/2027' }, manual: { lot: '261201', expiry: '01/12/2027' } } as const;
const OTHER_LOTS: LotKind[] = ['continue', 'manual'];
const facts = (k: LotKind, ident = '63/1') => `Lotto ${LOT[k].lot} · Scadenza ${LOT[k].expiry} · IDENT. ${ident}`;
// Frasi del brief, copiate qui a parte: la prova non le prende dal modulo.
const PRODUCT = 'C1 · Cornetto PROVA';
// Rimedio: decisione di Teo del 15/12 (frasi A e B, approvate parola per parola), sempre il PC del reparto.
const PHRASE_A = 'Se l’etichetta non esce, stampala dal PC del reparto.';
const PHRASE_B = 'Se il lotto è di un altro giorno, lotto e scadenza devono essere quelli della lavorazione, non quelli di oggi.';
const REMEDY_TODAY = PHRASE_A;
const REMEDY_OTHER = `${PHRASE_A} ${PHRASE_B}`;
const waitRemedy = (until: string, other: boolean) => `Il ponte può ancora mandarla fino alle ${until}. Se dopo quell’ora l’etichetta non esce, stampala dal PC del reparto.${other ? ` ${PHRASE_B}` : ''}`;
const FIRST = (hm: string) => `Prima etichetta mandata alla Zebra alle ${hm}: guarda se è uscita sull’applicatore.`;
const UPDATED = (hm: string) => `Etichetta aggiornata mandata alla Zebra alle ${hm}: guarda se è uscita sull’applicatore.`;
const NOT_SENT = 'Prima etichetta di questa lavorazione: ';
const NOT_SENT_OTHER = 'Prima etichetta di questa lavorazione: guarda l’applicatore.';
const NO_LABEL = 'Per questo articolo l’etichetta non parte da sola: stampala dal PC del reparto e guarda l’applicatore.';
const NO_LABEL_OTHER = `Per questo articolo l’etichetta non parte da sola: stampala dal PC del reparto. ${PHRASE_B}`;
const BACK_SECONDS = (n: number, to: string) => `Il ponte non ha risposto per circa ${n} secondi (fino alle ${to}): guarda se sull’applicatore c’è l’etichetta giusta.`;
const BACK_MINUTES = (n: number, from: string, to: string) => `Il ponte non ha risposto per circa ${n} minuti (dalle ${from} alle ${to}): guarda se sull’applicatore c’è l’etichetta giusta.`;
// Messaggi del ponte come li scrive bridge/core/printer.mjs (gli stessi di tests/label-line.test.ts).
const REFUSED = 'RIFIUTATA: coda occupata';
const TOLTA = 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda di Windows per 15 s: tolta dalla coda, NON stampata';
const SUPERSEDED = 'Superata da un invio più recente o lavorazione chiusa: non stampata.';
const EXPIRED = 'Invio scaduto prima di partire: non stampato.';

// ---------------------------------------------------------------------------------------------------------------------
// Linea finta: catalogo PROVA, stampa automatica accesa, avvio con le fotocellule a startS e azioni nel tempo.
type LineOptions = { lot?: LotKind; label?: 'ok' | 'bloccata' | 'none'; mismatch?: boolean; print?: boolean; startS?: number };
type Step = [number, (sid: string) => Action];
type Line = { sid: string; lotText: string | null; stateAt(t: number): State; sessionAt(t: number): Session; job(id: string): LabelJob | undefined };
const ident = (s: number, value: string): Step => [s, sid => ({ type: 'production.ident', sessionId: sid, ident: value })];
const close = (s: number): Step => [s, sid => ({ type: 'production.close', sessionId: sid, override: 'Chiusura PROVA', cartons: 0 })];
const printOff = (s: number): Step => [s, () => ({ type: 'settings.update', settings: { labelPrint: 'spenta' } })];

function makeLine(opts: LineOptions = {}, steps: Step[] = []): Line {
  const ready = T0 - DAY;
  let st = act(initialState(), { type: 'product.add', product: { code: 'C1', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, ready);
  if (opts.label !== 'none') st = act(st, { type: 'labels.import', labels: [{ ...TEMPLATE, status: opts.label ?? 'ok' }] }, ready);
  st = act(st, { type: 'settings.update', settings: { labelPrint: 'automatica' } }, ready);
  if (opts.lot === 'continue') {
    // Il giorno prima: una lavorazione di C1 chiusa con 5 cartoni, di cui oggi si continua il lotto.
    st = act(st, { type: 'production.start', code: 'C1', operator: 'Operatore PROVA', ident: '62/1', counting: 'manual' }, ready);
    const prev = activeSession(st)!;
    st = act(st, { type: 'production.count', sessionId: prev.id, cartons: 5 }, ready + 60_000);
    st = act(st, { type: 'production.close', sessionId: prev.id }, ready + 120_000);
  }
  if (opts.print === false) st = act(st, { type: 'settings.update', settings: { labelPrint: 'spenta' } }, ready);
  const startAt = sec(opts.startS ?? 0);
  st = act(st, { type: 'production.start', code: 'C1', operator: 'Operatore PROVA', ident: '63/1', counting: 'device', ...(opts.lot === 'continue' ? { continueLot: true } : opts.lot === 'manual' ? { lotCode: '261201' } : {}), ...(opts.mismatch ? { labelFileSha256: 'c'.repeat(64) } : {}) }, startAt);
  const sid = activeSession(st)!.id;
  const timeline: Array<{ t: number; state: State }> = [{ t: startAt, state: st }];
  const jobs = new Map<string, LabelJob>();
  const note = (x: State) => { for (const j of x.sessions.find(s => s.id === sid)?.label?.jobs ?? []) jobs.set(j.id, j); };
  note(st);
  for (const [s, make] of [...steps].sort((a, b) => a[0] - b[0])) { st = act(st, make(sid), sec(s)); timeline.push({ t: sec(s), state: st }); note(st); }
  const stateAt = (t: number) => { let found = timeline[0].state; for (const x of timeline) if (x.t <= t) found = x.state; return found; };
  return { sid, lotText: st.sessions.find(s => s.id === sid)!.label?.lotText ?? null, stateAt, sessionAt: t => stateAt(t).sessions.find(s => s.id === sid)!, job: id => jobs.get(id) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Ponte finto: heartbeat all'ora del server beats (lastSeenAt), lastJob = ultimo esito scritto prima dell'invio del heartbeat.
type Outcome = { s: number; n: number; result: string; message?: string };
type Job = NonNullable<LivePrinter['lastJob']>;
type Bridge = {
  beats: number[];
  outcomes?: Outcome[];
  /** lastJob della lavorazione prima, finché non c'è un esito di questa. */
  previous?: Job;
  /** Ponte 1.4.6: orologio del PC avanti (+) o indietro (−), in secondi; at e lastJob.at sull'ora del PC. */
  skewS?: number;
  /** Ponte nuovo con la capability dell'orologio: lastJob.at già sull'ora del server, clockSkewMs solo diagnostica. */
  clockSkewMs?: number;
  /** live.at assente, come il /live finto di tests/ui/linea.mjs. */
  noAt?: boolean;
  /** Ritardo di rete del heartbeat (secondi), per secondo di arrivo. */
  delayS?: (beat: number) => number;
  mode?: string;
  queueSuspect?: boolean;
};
const grid = (from: number, to: number, every = 6) => { const out: number[] = []; for (let s = from; s <= to; s += every) out.push(s); return out; };
/** Heartbeat ogni 6 s da −60 s a to, con i silenzi [a, z]: l'ultimo segnale ad a, il primo dopo a z, poi di nuovo ogni 6 s. */
function beatsWith(silences: Array<[number, number]>, to = 3000): number[] {
  const out: number[] = [];
  let from = -60;
  for (const [a, z] of [...silences].sort((x, y) => x[0] - y[0])) {
    for (let s = from; s < a; s += 6) out.push(s);
    out.push(a); from = z;
  }
  for (let s = from; s <= to; s += 6) out.push(s);
  return out;
}
const lastAtOrBefore = (list: number[], t: number) => { let lo = 0, hi = list.length - 1, found = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (list[mid] <= t) { found = mid; lo = mid + 1; } else hi = mid - 1; } return found; };

function liveOf(l: Line, b: Bridge, beatsMs: number[], t: number): Live | null {
  const i = lastAtOrBefore(beatsMs, t);
  if (i < 0) return null;
  const beat = beatsMs[i];
  const sent = beat - Math.round((b.delayS?.((beat - T0) / 1000) ?? 0) * 1000);
  const out = (b.outcomes ?? []).filter(o => sec(o.s) <= sent).at(-1);
  const pcShift = b.clockSkewMs ?? (b.skewS ?? 0) * 1000;
  const jobShift = b.clockSkewMs === undefined ? (b.skewS ?? 0) * 1000 : 0;
  const id = out ? `${l.sid}:${out.n}` : null;
  const lastJob: Job | null = out && id ? { id, at: iso(sec(out.s) + jobShift), result: out.result, message: out.message ?? null, lotText: l.lotText, ident: l.job(id)?.ident ?? null } : b.previous ?? null;
  return {
    lastSeenAt: iso(beat), at: b.noAt ? null : iso(sent + pcShift), plcReachable: true, sessionId: l.sid, cartons: 0,
    printer: { mode: b.mode ?? 'automatica', state: null, message: null, templates: 1, lastSentAt: null, queueSuspect: b.queueSuspect ? { at: iso(beat) } : null, lateWarning: null, lastJob },
    ...(b.clockSkewMs === undefined ? {} : { capabilities: [CLOCK_CAPABILITY], clockSkewMs: b.clockSkewMs }),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Pagina finta: letture riuscite in fila (receivedAt sempre nuovo), pagina nascosta (niente letture e niente riquadro; al
// ritorno visibile legge subito) e letture fallite (niente letture, l'ora del server va avanti come con performance.now()).
type Page = { open: number; end: number; every: number | ((s: number) => number); hidden?: Array<[number, number]>; failing?: Array<[number, number]> };
type Read = { t: number; memory: ApplicatorMemory; live: Live | null };
type View = { box: ApplicatorBox | null; row: LabelLine | null; live: Live | null; session: Session; state: State; memory: ApplicatorMemory };
type Episode = { kind: ApplicatorBox['kind']; from: number; to: number; boxes: ApplicatorBox[] };
/** Ogni riquadro visto dalle prove, per la prova 13; quelli con il lotto di un altro giorno anche a parte (prova 15). */
const SEEN = new Map<string, ApplicatorBox>();
const SEEN_OTHER = new Map<string, ApplicatorBox>();
const boxText = (b: ApplicatorBox) => [b.title, b.product, b.facts, b.remedy ?? ''].join('\n');

function viewOf(l: Line, r: Read, t: number): View {
  const state = l.stateAt(t); const session = state.sessions.find(x => x.id === l.sid)!;
  const serverTime = iso(t);
  // Come RunView: riga dell'etichetta con il dato dal vivo della pagina e l'ora del server di adesso.
  const row = sessionLabelLine(session, state, r.live?.printer ?? null, serverTime, Boolean(r.live), bridgeStatus(r.live, serverTime, session.id).silent, r.live);
  const box = applicatorBox(r.memory, t, { session, state, labelLine: row, live: r.live });
  if (box) { SEEN.set(box.key, box); if (otherDayLot(session)) SEEN_OTHER.set(box.key, box); }
  return { box, row, live: r.live, session, state, memory: r.memory };
}

function simulate(l: Line, b: Bridge, p: Page) {
  const beatsMs = [...b.beats].sort((x, y) => x - y).map(sec);
  const bridge = { ...b, outcomes: [...(b.outcomes ?? [])].sort((x, y) => x.s - y.s) };
  const span = (t: number, list?: Array<[number, number]>) => (list ?? []).find(([a, z]) => t >= sec(a) && t < sec(z));
  const reads: Read[] = [];
  let memory = newApplicatorMemory(l.sid); let received = 0;
  for (let t = sec(p.open); t <= sec(p.end);) {
    const hidden = span(t, p.hidden);
    if (hidden) { t = sec(hidden[1]); continue; }
    if (!span(t, p.failing)) {
      const live = liveOf(l, bridge, beatsMs, t);
      memory = applicatorStep(memory, { receivedAt: ++received, serverTime: iso(t), live }, l.sessionAt(t));
      reads.push({ t, memory, live });
    }
    t += Math.round((typeof p.every === 'function' ? p.every((t - T0) / 1000) : p.every) * 1000);
  }
  const readTimes = reads.map(r => r.t);
  const view = (t: number): View | null => {
    const i = lastAtOrBefore(readTimes, t);
    return span(t, p.hidden) || i < 0 ? null : viewOf(l, reads[i], t);
  };
  // Il riquadro si ricalcola a ogni lettura e con il battito di 5 s.
  const times = new Set<number>(readTimes);
  for (let t = sec(p.open); t <= sec(p.end); t += 5000) times.add(t);
  const samples = [...times].sort((x, y) => x - y).map(t => ({ t, box: view(t)?.box ?? null }));
  const episodes: Episode[] = [];
  let cur: Episode | null = null;
  for (const { t, box } of samples) {
    if (!box) { cur = null; continue; }
    if (!cur || cur.kind !== box.kind) { cur = { kind: box.kind, from: t, to: t, boxes: [box] }; episodes.push(cur); continue; }
    cur.to = t; if (cur.boxes.at(-1)!.key !== box.key) cur.boxes.push(box);
  }
  return { reads, samples, episodes, kinds: episodes.map(e => e.kind), view, at: (s: number) => view(sec(s)), boxAt: (t: number) => view(t)?.box ?? null, memoryAt: (s: number) => reads[lastAtOrBefore(readTimes, sec(s))].memory };
}

const ALIVE = grid(-60, 6000);
const SENT_AT_4: Outcome[] = [{ s: 4, n: 1, result: 'inviata' }];
const strip = (b: ApplicatorBox | null | undefined) => { assert.ok(b, 'riquadro atteso'); const { key, ...rest } = b; assert.equal(typeof key, 'string'); return rest; };

// ---------------------------------------------------------------------------------------------------------------------
test('costanti tutte in un punto, con i valori del brief', () => {
  assert.equal(APPLICATOR_SHOW_MS, 180_000);
  assert.equal(APPLICATOR_SILENCE_MS, 40_000);
  assert.equal(APPLICATOR_CONTINUOUS_MS, 15_000);
  assert.equal(APPLICATOR_RETURN_EVERY_MS, 900_000);
});

test('Prova 1: caso normale, :1 «inviata» 4 s dopo l’aggancio: riquadro fino a 3:00 esatti sull’ora del server, poi sparisce; sparisce anche alla chiusura', () => {
  for (const every of [1, 3, 10]) {
    const l = makeLine({}, [close(600)]);
    const sim = simulate(l, { beats: ALIVE, outcomes: SENT_AT_4 }, { open: 0, end: 700, every });
    assert.deepEqual(sim.kinds, ['first'], `letture ogni ${every} s`);
    const [ep] = sim.episodes;
    assert.equal(ep.boxes.length, 1, 'un solo riquadro, sempre uguale');
    assert.deepEqual(strip(ep.boxes[0]), { sessionId: l.sid, kind: 'first', tone: 'info', title: FIRST('07:20'), product: PRODUCT, facts: facts('today'), remedy: REMEDY_TODAY, until: sec(184) });
    // Compare alla prima lettura che vede l'«inviata» (heartbeat delle 07:20:06).
    assert.equal(ep.from, sec(every === 10 ? 10 : 6));
    // Sparisce esattamente a T + 3:00 (T = 07:20:04, ora dell'invio sul server).
    assert.ok(sim.boxAt(sec(184) - 1));
    assert.equal(sim.boxAt(sec(184)), null);
    assert.ok(ep.to < sec(184));
  }
  // Chiusura mentre è visibile: niente riquadro dalla chiusura.
  const l = makeLine({}, [close(100)]);
  const sim = simulate(l, { beats: ALIVE, outcomes: SENT_AT_4 }, { open: 0, end: 300, every: 3 });
  assert.ok(sim.boxAt(sec(100) - 1));
  assert.equal(sim.boxAt(sec(100)), null);
  assert.deepEqual(sim.kinds, ['first']);
  assert.ok(sim.episodes[0].to < sec(100));
});

/** Sequenza modellata sul 04/12: avvio 4 s prima del primo invio, 13 cambi di IDENT. 3 s prima dei loro invii. */
const SENDS_0412 = [0, 597, 1103, 1550, 1885, 2208, 2635, 3234, 3559, 3579, 4016, 4370, 4867, 5505];
function line0412(lot: LotKind = 'today') {
  const l = makeLine({ lot, startS: -4 }, [...SENDS_0412.slice(1).map((s, i) => ident(s - 3, `63/${i + 2}`)), close(5807)]);
  return { l, bridge: { beats: grid(-60, 5900), outcomes: SENDS_0412.map((s, i) => ({ s, n: i + 1, result: 'inviata' })) } };
}

test('Prova 2: sequenza del 04/12 (avvio + 13 cambi di IDENT., chiusura a 5807 s): un solo riquadro nei primi 3 minuti, nessun ritorno', () => {
  for (const every of [1, 3, 10]) {
    const { l, bridge } = line0412();
    const sim = simulate(l, bridge, { open: -4, end: 5900, every });
    assert.deepEqual(sim.kinds, ['first'], `letture ogni ${every} s`);
    const [ep] = sim.episodes;
    assert.ok(ep.from >= sec(0) && ep.to < sec(180), 'nei primi 3 minuti');
    assert.deepEqual(ep.boxes.map(strip), [{ sessionId: l.sid, kind: 'first', tone: 'info', title: FIRST('07:20'), product: PRODUCT, facts: facts('today'), remedy: REMEDY_TODAY, until: sec(180) }]);
    assert.equal(l.sessionAt(sec(5806)).label!.jobs.at(-1)!.id, `${l.sid}:14`);
  }
  // Variante con il lotto del giorno prima: rimedio del lotto di un altro giorno, nessun «ZebraDesigner».
  const { l, bridge } = line0412('continue');
  const sim = simulate(l, bridge, { open: -4, end: 5900, every: 3 });
  assert.deepEqual(sim.kinds, ['first']);
  assert.deepEqual(sim.episodes[0].boxes.map(strip), [{ sessionId: l.sid, kind: 'first', tone: 'info', title: FIRST('07:20'), product: PRODUCT, facts: facts('continue'), remedy: REMEDY_OTHER, until: sec(180) }]);
  assert.doesNotMatch(boxText(sim.episodes[0].boxes[0]), /ZebraDesigner/);
});

test('Prova 3: IDENT. corretto 7 s dopo l’avvio', () => {
  for (const every of [1, 3]) {
    // (a) Avvio già «inviata»: riquadro dal :1; al :2 si aggiorna (dati e ora del :2) senza ricomparire e senza allungarsi.
    const a = makeLine({}, [ident(7, '63/2')]);
    const simA = simulate(a, { beats: ALIVE, outcomes: [{ s: 4, n: 1, result: 'inviata' }, { s: 9, n: 2, result: 'inviata' }] }, { open: 0, end: 400, every });
    assert.deepEqual(simA.kinds, ['first'], `(a) ogni ${every} s`);
    assert.deepEqual(simA.episodes[0].boxes.map(b => [b.title, b.facts, b.until]), [[FIRST('07:20'), facts('today'), sec(184)], [UPDATED('07:20'), facts('today', '63/2'), sec(184)]]);
    assert.equal(simA.boxAt(sec(184)), null);
    // (b) Avvio 'scaduta' («Superata da un invio più recente…») e :2 «inviata»: riquadro al :2, dalla sua ora.
    const b = makeLine({}, [ident(7, '63/2')]);
    const simB = simulate(b, { beats: ALIVE, outcomes: [{ s: 8, n: 1, result: 'scaduta', message: SUPERSEDED }, { s: 14, n: 2, result: 'inviata' }] }, { open: 0, end: 400, every });
    assert.deepEqual(simB.kinds, ['first'], `(b) ogni ${every} s`);
    assert.deepEqual(simB.episodes[0].boxes.map(strip), [{ sessionId: b.sid, kind: 'first', tone: 'info', title: FIRST('07:20'), product: PRODUCT, facts: facts('today', '63/2'), remedy: REMEDY_TODAY, until: sec(194) }]);
    // (c) Avvio 'errore', poi :2 «inviata»: prima il caso 2, poi il caso 1.
    const c = makeLine({}, [ident(7, '63/2')]);
    const simC = simulate(c, { beats: ALIVE, outcomes: [{ s: 1, n: 1, result: 'errore', message: REFUSED }, { s: 9, n: 2, result: 'inviata' }] }, { open: 0, end: 400, every });
    assert.deepEqual(simC.kinds, ['notSent', 'first'], `(c) ogni ${every} s`);
    assert.deepEqual(strip(simC.episodes[0].boxes[0]), { sessionId: c.sid, kind: 'notSent', tone: 'info', title: `${NOT_SENT}etichetta non ancora partita (coda occupata): il ponte riprova da solo fino alle 07:30, poi stamparla da ZebraDesigner.`, product: PRODUCT, facts: facts('today'), remedy: null, until: sec(181) });
    assert.deepEqual(strip(simC.episodes[1].boxes[0]), { sessionId: c.sid, kind: 'first', tone: 'info', title: FIRST('07:20'), product: PRODUCT, facts: facts('today', '63/2'), remedy: REMEDY_TODAY, until: sec(189) });
  }
});

test('Prova 4: pagina aperta dopo l’avvio: 1 minuto dopo il primo invio per i 2 minuti che restano; 4 minuti dopo niente; dopo il 7° cambio di IDENT. niente', () => {
  const l = makeLine();
  const late = simulate(l, { beats: ALIVE, outcomes: SENT_AT_4 }, { open: 64, end: 400, every: 3 });
  assert.deepEqual(late.kinds, ['first']);
  assert.equal(late.episodes[0].from, sec(64));
  assert.equal(late.episodes[0].boxes[0].until, sec(184));
  assert.ok(late.boxAt(sec(184) - 1)); assert.equal(late.boxAt(sec(184)), null);
  assert.equal(late.reads[0].memory.mode, 'reload');
  assert.deepEqual(simulate(l, { beats: ALIVE, outcomes: SENT_AT_4 }, { open: 244, end: 600, every: 3 }).kinds, []);
  // 7 cambi di IDENT. (:2…:8), ognuno partito 2 s dopo; pagina aperta 1 minuto dopo il 7°.
  const changes = [30, 60, 90, 120, 150, 180, 210];
  const many = makeLine({}, changes.map((s, i) => ident(s, `63/${i + 2}`)));
  const outcomes = [...SENT_AT_4, ...changes.map((s, i) => ({ s: s + 2, n: i + 2, result: 'inviata' }))];
  for (const every of [1, 3, 10]) assert.deepEqual(simulate(many, { beats: ALIVE, outcomes }, { open: 270, end: 900, every }).kinds, []);
});

test('Prova 5: iPad addormentato durante il primo invio (2 minuti senza letture), sveglio con lastJob :5 «inviata»: niente', () => {
  const l = makeLine({}, [ident(20, '63/2'), ident(40, '63/3'), ident(60, '63/4'), ident(80, '63/5')]);
  const outcomes = [...SENT_AT_4, ...[20, 40, 60, 80].map((s, i) => ({ s: s + 2, n: i + 2, result: 'inviata' }))];
  const sim = simulate(l, { beats: ALIVE, outcomes }, { open: 0, end: 600, every: 3, hidden: [[3, 123]] });
  assert.deepEqual(sim.kinds, []);
  assert.equal(sim.memoryAt(123).mode, 'reload');
  // Senza altri invii si sveglia con il :1 «inviata»: il riquadro torna per i minuti che restano (va bene).
  const one = makeLine();
  const simOne = simulate(one, { beats: ALIVE, outcomes: SENT_AT_4 }, { open: 0, end: 600, every: 3, hidden: [[3, 123]] });
  assert.deepEqual(simOne.kinds, ['first']);
  assert.equal(simOne.episodes[0].from, sec(123)); assert.equal(simOne.episodes[0].boxes[0].until, sec(184));
  // Riquadro già visibile, poi un buco: resta solo se lastJob è ancora il :1 «inviata», mai per gli invii dopo.
  const still = simulate(one, { beats: ALIVE, outcomes: SENT_AT_4 }, { open: 0, end: 600, every: 3, hidden: [[30, 90]] });
  assert.deepEqual(still.kinds, ['first', 'first']);
  assert.equal(still.episodes[1].from, sec(90)); assert.equal(still.episodes[1].boxes[0].until, sec(184));
  const moved = makeLine({}, [ident(40, '63/2')]);
  const gone = simulate(moved, { beats: ALIVE, outcomes: [...SENT_AT_4, { s: 42, n: 2, result: 'inviata' }] }, { open: 0, end: 600, every: 3, hidden: [[30, 90]] });
  assert.deepEqual(gone.kinds, ['first']);
  assert.ok(gone.episodes[0].to < sec(30));
});

test('Prova 6: lavorazione nuova con nel heartbeat ancora la «inviata» della lavorazione prima: niente finché non parte un invio di questa', () => {
  const previous: Job = { id: 'prova-prima:3', at: iso(sec(-30)), result: 'inviata', message: null, lotText: '261204', ident: '62/9' };
  for (const every of [1, 3, 10]) {
    const l = makeLine();
    const sim = simulate(l, { beats: ALIVE, previous, outcomes: [{ s: 20, n: 1, result: 'inviata' }] }, { open: 0, end: 400, every });
    assert.deepEqual(sim.kinds, ['first'], `ogni ${every} s`);
    assert.ok(sim.samples.filter(x => x.t < sec(24)).every(x => x.box === null), 'niente prima del :1');
    assert.equal(sim.reads[0].memory.mode, 'start');
    assert.equal(sim.episodes[0].boxes[0].until, sec(200));
  }
});

test('Prova 7: orologio: ponte 1.4.6 con il PC indietro o avanti di 2 minuti, ponte nuovo con clockSkewMs ±120 000, live.at assente', () => {
  const cases: Array<[string, Partial<Bridge>, number]> = [
    ['1.4.6, PC indietro di 2 minuti', { skewS: -120 }, 184],
    ['1.4.6, PC avanti di 2 minuti', { skewS: 120 }, 184],
    // Capability dell'orologio: ore già del server, clockSkewMs non sposta niente.
    ['ponte nuovo, clockSkewMs +120 000', { clockSkewMs: 120_000 }, 184],
    ['ponte nuovo, clockSkewMs −120 000', { clockSkewMs: -120_000 }, 184],
    // live.at assente: T = lastJob.at, mai prima della creazione dell'invio e mai dopo la lettura.
    ['live.at assente', { noAt: true }, 184],
    ['live.at assente e PC indietro di 2 minuti: non prima di LabelJob.at', { noAt: true, skewS: -120 }, 180],
    ['live.at assente e PC avanti di 2 minuti: non dopo la lettura', { noAt: true, skewS: 120 }, 186],
  ];
  for (const [name, extra, untilS] of cases) {
    const l = makeLine();
    const sim = simulate(l, { beats: ALIVE, outcomes: SENT_AT_4, ...extra }, { open: 0, end: 400, every: 1 });
    assert.deepEqual(sim.kinds, ['first'], name);
    assert.equal(sim.episodes[0].from, sec(6), name);
    assert.equal(sim.episodes[0].boxes[0].until, sec(untilS), name);
    assert.ok(sim.boxAt(sec(untilS) - 1), name); assert.equal(sim.boxAt(sec(untilS)), null, name);
    assert.equal(sim.memoryAt(10).first!.job.at, sec(untilS) - APPLICATOR_SHOW_MS, name);
  }
});

test('Prova 7: ora dell’invio non valida: in «dall’inizio» vale l’ora della lettura (titolo senza «alle», come la riga); in «ricarica» niente', () => {
  const l = makeLine(); const s = l.sessionAt(sec(10)); const state = l.stateAt(sec(10));
  const live = (job: Job | null, seenS: number): Live => ({ lastSeenAt: iso(sec(seenS)), at: iso(sec(seenS)), plcReachable: true, sessionId: l.sid, cartons: 0, printer: { mode: 'automatica', state: null, message: null, templates: 1, lastJob: job } });
  const sent: Job = { id: `${l.sid}:1`, at: null, result: 'inviata', message: null, lotText: '261204', ident: '63/1' };
  let m = applicatorStep(newApplicatorMemory(l.sid), { receivedAt: 1, serverTime: iso(sec(3)), live: live(null, 0) }, s);
  m = applicatorStep(m, { receivedAt: 2, serverTime: iso(sec(7)), live: live(sent, 6) }, s);
  assert.equal(m.mode, 'start'); assert.equal(m.first!.until, sec(7) + APPLICATOR_SHOW_MS);
  const now = sec(20); const lv = live(sent, 18);
  const row = sessionLabelLine(s, state, lv.printer!, iso(now), true, false, lv)!;
  assert.equal(row.text, 'ultimo invio alla Zebra (IDENT. 63/1): guarda l’applicatore.');
  assert.equal(applicatorBox(m, now, { session: s, state, labelLine: row, live: lv })!.title, 'Prima etichetta mandata alla Zebra: guarda se è uscita sull’applicatore.');
  const reload = applicatorStep(newApplicatorMemory(l.sid), { receivedAt: 1, serverTime: iso(sec(7)), live: live(sent, 6) }, s);
  assert.deepEqual([reload.mode, reload.first, reload.sent], ['reload', null, true]);
});

test('Prova 8: «Avvia» 5 minuti prima che il ponte parta: al :1 compare la prima etichetta, non il ritorno, per 3 minuti dall’invio', () => {
  // Ponte fermo da 20 minuti; riparte con il :1 già «inviata» nel primo heartbeat. Lettura ogni 1 s per il primo minuto.
  const l = makeLine();
  const beats = [-1200, ...grid(306, 600), ...grid(645, 1200)];
  const sim = simulate(l, { beats, outcomes: [{ s: 304, n: 1, result: 'inviata' }] }, { open: 0, end: 1100, every: s => s < 60 ? 1 : 3 });
  assert.deepEqual(sim.kinds, ['notSent', 'first', 'return']);
  const [wait, first, back] = sim.episodes;
  // Prima: caso 2 con la riga del ponte che non risponde (aspetta notAfter, nessun rimedio a mano), dall'avvio per 3 minuti.
  assert.deepEqual(strip(wait.boxes[0]), { sessionId: l.sid, kind: 'notSent', tone: 'info', title: `${NOT_SENT}ponte non risponde: se torna entro le 07:30 l’etichetta parte da sola, quindi non stamparla a mano prima. Dopo quell’ora, stamparla da ZebraDesigner (IDENT. 63/1).`, product: PRODUCT, facts: facts('today'), remedy: null, until: sec(180) });
  // Poi la prima etichetta dall'ora dell'invio (07:25:04), non da LabelJob.at (07:20:00).
  assert.equal(first.from, sec(306));
  assert.equal(first.boxes[0].title, FIRST('07:25'));
  assert.equal(first.boxes[0].until, sec(484));
  assert.ok(sim.boxAt(sec(484) - 1)); assert.equal(sim.boxAt(sec(484)), null);
  // Il ritorno nascosto dalla prima etichetta non conta per i 15 minuti: il ritorno dopo, 5 minuti più tardi, si vede.
  assert.equal(back.from, sec(645));
  assert.equal(back.boxes[0].title, BACK_SECONDS(45, '07:30'));
});

/** Lavorazione con la prima etichetta partita alle 07:20:04 e i silenzi del ponte dati. */
function returns(silences: Array<[number, number]>, every: number | ((s: number) => number) = 3, page: Partial<Page> = {}, lot: LotKind = 'today') {
  const l = makeLine({ lot }, [close(3000)]);
  return simulate(l, { beats: beatsWith(silences), outcomes: SENT_AT_4 }, { open: 0, end: 2990, every, ...page });
}
const backs = (sim: ReturnType<typeof simulate>) => sim.episodes.filter(e => e.kind === 'return');

test('Prova 9: ritorno del ponte alla cadenza del Passo 0 e ogni 3 s', () => {
  for (const every of [1, 3, 10]) {
    // Silenzio di 45 s, dalle 07:40:10 alle 07:40:55: un riquadro, mai «dalle 07:40 alle 07:40».
    const sim = returns([[1210, 1255]], every);
    assert.deepEqual(sim.kinds, ['first', 'return'], `ogni ${every} s`);
    const [back] = backs(sim);
    assert.deepEqual(back.boxes.map(strip), [{ sessionId: back.boxes[0].sessionId, kind: 'return', tone: 'info', title: BACK_SECONDS(45, '07:40'), product: PRODUCT, facts: facts('today'), remedy: REMEDY_TODAY, until: sec(1435) }]);
    assert.doesNotMatch(back.boxes[0].title, /dalle/);
    assert.ok(sim.boxAt(sec(1435) - 1)); assert.equal(sim.boxAt(sec(1435)), null);
    // Silenzio di 25 s: niente.
    assert.deepEqual(returns([[1210, 1235]], every).kinds, ['first'], `25 s ogni ${every} s`);
    // Pagina nascosta 2 minuti con il ponte vivo: niente.
    assert.deepEqual(returns([], every, { hidden: [[1200, 1320]] }).kinds, ['first'], `nascosta ogni ${every} s`);
  }
  // Silenzio di 40 s esatti, letture ogni 3 s: la lettura prima del ritorno vedeva il ponte muto da 38 s, vale la regola (b).
  const exact = returns([[1210, 1250]], 3);
  const before = exact.memoryAt(1248).prev!;
  assert.equal(before.serverTime - before.lastSeenAt!, 38_000);
  assert.deepEqual(backs(exact).map(e => e.boxes[0].title), [BACK_SECONDS(40, '07:40')]);
  // Due silenzi a 5 minuti di distanza: un solo riquadro; dopo 15 minuti (dal ritorno mostrato) torna a comparire.
  const twice = returns([[1210, 1255], [1510, 1555], [2110, 2155]]);
  assert.deepEqual(backs(twice).map(e => e.boxes[0].until), [sec(1255 + 180), sec(2155 + 180)]);
  assert.deepEqual(backs(returns([[1210, 1255], [2109, 2154]])).map(e => e.boxes[0].until), [sec(1255 + 180)], '899 s dopo: ancora no');
  // Silenzio dalle 07:40:50 alle 07:43:05: «circa 3 minuti (dalle 07:40 alle 07:43)».
  assert.deepEqual(backs(returns([[1250, 1385]])).map(e => e.boxes[0].title), [BACK_MINUTES(3, '07:40', '07:43')]);
  // Bordi del testo: 119 s → secondi arrotondati per difetto ai 5 s; 120 s → minuti fra le due ore scritte.
  assert.deepEqual(backs(returns([[1250, 1369]])).map(e => e.boxes[0].title), [BACK_SECONDS(115, '07:42')]);
  assert.deepEqual(backs(returns([[1250, 1370]])).map(e => e.boxes[0].title), [BACK_MINUTES(2, '07:40', '07:42')]);
  assert.deepEqual(backs(returns([[1210, 1252]])).map(e => e.boxes[0].title), [BACK_SECONDS(40, '07:40')], '42 s → 40');
  // Dopo un buco della pagina la regola (a) non vale (correzione del PC reparto, 14/12): l'ultima lettura prima del buco
  // vedeva il ponte muto da 45 s; il ponte torna a 1260 s (07:41:00), la pagina solo a 1500 s. Con le due letture non
  // continue la durata sarebbe dal segnale vecchio al più nuovo visto (5 minuti invece di 1): niente riquadro.
  const gap = returns([[1200, 1260]], 3, { hidden: [[1246, 1500]] });
  assert.deepEqual(backs(gap), [], 'dopo un buco delle letture nessun ritorno con una durata più lunga del vero');
});

test('Prova 9: ritorno a cavallo della mezzanotte: il numero viene dalle due ore troncate al minuto', () => {
  const l = makeLine();
  const s = l.sessionAt(sec(10));
  const job: Job = { id: `${l.sid}:1`, at: iso(sec(4)), result: 'inviata', message: null, lotText: '261204', ident: '63/1' };
  const live = (seen: string): Live => ({ lastSeenAt: seen, at: seen, plcReachable: true, sessionId: l.sid, cartons: 0, printer: { mode: 'automatica', state: null, message: null, templates: 1, lastJob: job } });
  let m = applicatorStep(newApplicatorMemory(l.sid), { receivedAt: 1, serverTime: '2026-12-04T23:01:38.000Z', live: live('2026-12-04T22:59:30.000Z') }, s);
  m = applicatorStep(m, { receivedAt: 2, serverTime: '2026-12-04T23:01:41.000Z', live: live('2026-12-04T23:01:40.000Z') }, s);
  const now = Date.parse('2026-12-04T23:01:45.000Z');
  const state = l.stateAt(sec(10));
  const box = applicatorBox(m, now, { session: s, state, labelLine: sessionLabelLine(s, state, live('2026-12-04T23:01:40.000Z').printer!, iso(now), true, false, live('2026-12-04T23:01:40.000Z')), live: live('2026-12-04T23:01:40.000Z') })!;
  assert.equal(box.title, BACK_MINUTES(2, '23:59 del 04/12', '00:01'));
});

test('Prova 10: rete giù per la pagina e per il ponte: torna prima la pagina → riquadro; torna prima il ponte → niente (limite noto)', () => {
  const l = makeLine({}, [close(3000)]);
  // La pagina torna a 1260 s e vede il ponte muto; il ponte torna a 1290 s: (a) vale, 90 s senza risposta.
  const pageFirst = simulate(l, { beats: [...grid(-60, 1200), ...grid(1290, 2990)], outcomes: SENT_AT_4 }, { open: 0, end: 2990, every: 3, failing: [[1200, 1260]] });
  assert.deepEqual(backs(pageFirst).map(e => [e.from, e.boxes[0].title]), [[sec(1290), BACK_SECONDS(90, '07:41')]]);
  // Il ponte torna a 1260 s, la pagina solo a 1290 s: le due letture non sono continue e l'ultima vedeva il ponte vivo.
  const bridgeFirst = simulate(l, { beats: [...grid(-60, 1200), ...grid(1260, 2990)], outcomes: SENT_AT_4 }, { open: 0, end: 2990, every: 3, failing: [[1200, 1290]] });
  assert.deepEqual(bridgeFirst.kinds, ['first']);
});

/** Caso 2: varianti del brief (prova 11), ognuna con il lotto del giorno e con i due lotti di un altro giorno. */
type Variant = { name: string; opts: LineOptions; bridge: Omit<Bridge, 'beats'> & { beats?: number[] }; row: string | null; waits: boolean };
const VARIANTS: Variant[] = [
  { name: 'modello bloccato', opts: { label: 'bloccata' }, bridge: {}, row: 'da stampare da ZebraDesigner (modello bloccato o mancante).', waits: false },
  { name: 'file diverso', opts: { mismatch: true }, bridge: {}, row: 'file caricato diverso dal catalogo: stampare da ZebraDesigner e rifare il catalogo sul PC del reparto.', waits: false },
  { name: 'ponte che non risponde prima del primo invio', opts: {}, bridge: { beats: [-600] }, row: 'ponte non risponde: se torna entro le 07:30 l’etichetta parte da sola, quindi non stamparla a mano prima. Dopo quell’ora, stamparla da ZebraDesigner (IDENT. 63/1).', waits: true },
  { name: 'non ancora partita, il ponte riprova', opts: {}, bridge: { outcomes: [{ s: 2, n: 1, result: 'errore', message: REFUSED }] }, row: 'etichetta non ancora partita (coda occupata): il ponte riprova da solo fino alle 07:30, poi stamparla da ZebraDesigner.', waits: true },
  { name: 'tolta dalla coda', opts: {}, bridge: { outcomes: [{ s: 2, n: 1, result: 'errore', message: TOLTA }] }, row: 'etichetta non partita: guarda l’applicatore; se manca, stampala da ZebraDesigner (IDENT. 63/1).', waits: false },
  { name: 'articolo senza etichetta, stampa automatica accesa', opts: { label: 'none' }, bridge: {}, row: null, waits: false },
];
const variantSim = (v: Variant, lot: LotKind, steps: Step[] = []) => {
  const l = makeLine({ ...v.opts, lot }, steps);
  return { l, sim: simulate(l, { beats: ALIVE, ...v.bridge }, { open: 0, end: 200, every: 3 }) };
};

test('Prova 11: caso 2, testo giusto e tono sempre info; con il lotto di un altro giorno il riquadro non ripete la riga e ha un solo rimedio', () => {
  for (const v of VARIANTS) {
    for (const lot of ['today', ...OTHER_LOTS] as LotKind[]) {
      const { l, sim } = variantSim(v, lot);
      const at = sim.at(30)!;
      const box = at.box!;
      const other = lot !== 'today';
      const name = `${v.name}, lotto ${LOT[lot].lot}`;
      assert.ok(box, name);
      assert.equal(box.kind, 'notSent', name); assert.equal(box.tone, 'info', name);
      assert.deepEqual(sim.kinds, ['notSent'], name);
      if (v.row === null) {
        assert.equal(at.row, null);
        // Con il lotto di un altro giorno anche la scadenza della lavorazione (la frase B chiede di usarla).
        assert.deepEqual(strip(box), { sessionId: l.sid, kind: 'notSent', tone: 'info', title: other ? NO_LABEL_OTHER : NO_LABEL, product: PRODUCT, facts: other ? facts(lot) : `Lotto ${LOT[lot].lot} · IDENT. 63/1`, remedy: null, until: sec(180) }, name);
        continue;
      }
      // La riga della pagina (RunView) è quella del brief: ambra o rossa, con waitUntil solo quando aspetta il ponte.
      assert.equal(at.row!.text, v.row, name);
      assert.ok(at.row!.tone === 'amber' || at.row!.tone === 'bad', name);
      assert.equal(Boolean(at.row!.waitUntil), v.waits, name);
      if (!other) {
        assert.deepEqual(strip(box), { sessionId: l.sid, kind: 'notSent', tone: 'info', title: NOT_SENT + v.row, product: PRODUCT, facts: facts('today'), remedy: null, until: box.until }, name);
        // Il ponte che può ancora mandarla: nessun «stampala da ZebraDesigner» prima di notAfter.
        if (v.waits) assert.doesNotMatch(boxText(box), /stampala da ZebraDesigner/, name);
      } else {
        const remedy = v.waits ? waitRemedy(hhmm(at.row!.waitUntil!), true) : REMEDY_OTHER;
        assert.deepEqual(strip(box), { sessionId: l.sid, kind: 'notSent', tone: 'info', title: NOT_SENT_OTHER, product: PRODUCT, facts: facts(lot), remedy, until: box.until }, name);
        assert.ok(!box.title.includes(v.row), name);
        assert.doesNotMatch(boxText(box), /ZebraDesigner/, name);
        // Il ponte che può ancora mandarla: nessun «stampala» senza l'ora davanti.
        if (v.waits) assert.doesNotMatch(boxText(box).replace('Se dopo quell’ora l’etichetta non esce, stampala dal PC del reparto.', ''), /stampala/, name);
      }
    }
  }
  // Stampa automatica spenta in Configurazione e lotto di un altro giorno: il caso 2 non compare.
  for (const v of VARIANTS) for (const lot of OTHER_LOTS) {
    const { sim } = variantSim(v, lot, [printOff(0)]);
    assert.deepEqual(sim.kinds, [], `${v.name}, lotto ${LOT[lot].lot}, stampa spenta`);
  }
  // «Etichetta in attesa del ponte» diventata ambra per l'etichetta ferma nella coda: il ponte vivo può ancora mandarla e la
  // riga non ha waitUntil. Con il lotto del giorno il riquadro ripete la riga (nessun rimedio a mano); con il lotto di un
  // altro giorno direbbe subito «stampala dal PC del reparto», senza l'ora: niente riquadro.
  for (const lot of ['today', ...OTHER_LOTS] as LotKind[]) {
    const l = makeLine({ lot });
    const sim = simulate(l, { beats: ALIVE, queueSuspect: true }, { open: 0, end: 200, every: 3 });
    const v = sim.at(30)!;
    assert.deepEqual(v.row, { text: `etichetta in attesa del ponte (IDENT. 63/1). ${QUEUE_SUSPECT_TEXT}`, tone: 'amber' });
    if (lot === 'today') assert.deepEqual([v.box!.title, v.box!.remedy, sim.kinds], [NOT_SENT + v.row!.text, null, ['notSent']]);
    else assert.deepEqual(sim.kinds, [], lot);
  }
  // Stampa automatica spenta per la lavorazione (all'avvio): la riga è info e il riquadro non compare, anche se l'etichetta
  // del ponte ferma nella coda la fa diventare ambra.
  for (const queueSuspect of [false, true]) {
    const l = makeLine({ print: false }, [[1, () => ({ type: 'settings.update', settings: { labelPrint: 'automatica' } })]]);
    const sim = simulate(l, { beats: ALIVE, queueSuspect }, { open: 0, end: 200, every: 3 });
    assert.equal(sim.at(30)!.row!.tone, queueSuspect ? 'amber' : 'info');
    assert.deepEqual(sim.kinds, []);
  }
});

test('Prova 12: anteprima sul PC mai il caso 1; più di 20 invii (LABEL_JOBS_KEPT) senza errori e senza riquadri in più', () => {
  const changes = [30, 60, 90, 400];
  const preview = makeLine({}, changes.map((s, i) => ident(s, `63/${i + 2}`)));
  const outcomes = [{ s: 4, n: 1, result: 'anteprima' }, ...changes.map((s, i) => ({ s: s + 2, n: i + 2, result: 'anteprima' }))];
  for (const every of [1, 3, 10]) {
    const sim = simulate(preview, { beats: beatsWith([[600, 700]], 900), outcomes, mode: 'anteprima' }, { open: 0, end: 900, every });
    assert.ok(!sim.kinds.includes('first') && !sim.kinds.includes('return'), `anteprima ogni ${every} s: ${sim.kinds.join(', ')}`);
  }
  // 25 cambi di IDENT. ogni 30 s, tutti partiti: un solo riquadro (aggiornato nei suoi 3 minuti), nessun errore.
  const times = grid(30, 750, 30);
  const l = makeLine({}, [...times.map((s, i) => ident(s, `63/${i + 2}`)), close(900)]);
  const sim = simulate(l, { beats: ALIVE, outcomes: [...SENT_AT_4, ...times.map((s, i) => ({ s: s + 2, n: i + 2, result: 'inviata' }))] }, { open: 0, end: 950, every: 3 });
  assert.deepEqual(sim.kinds, ['first']);
  assert.ok(sim.episodes[0].boxes.every(b => b.until === sec(184)));
  const jobs = l.sessionAt(sec(899)).label!.jobs;
  assert.equal(jobs.length, LABEL_JOBS_KEPT);
  assert.equal(jobs.at(-1)!.id, `${l.sid}:26`);
});

test('Prova 14: stesso minuto ovunque: un invio alle 07:26:39 si legge 07:26 nel riquadro, nella riga e in «Ultimo invio alla Zebra»', () => {
  const minuteOf = (text: string) => /alle (\d{2}:\d{2})/.exec(text)?.[1];
  for (const extra of [{ skewS: -120 }, { skewS: 120 }, { clockSkewMs: 120_000 }, { noAt: true }] as Partial<Bridge>[]) {
    const l = makeLine({ startS: 395 });
    const sim = simulate(l, { beats: ALIVE, outcomes: [{ s: 399, n: 1, result: 'inviata' }], ...extra }, { open: 395, end: 700, every: 3 });
    const v = sim.at(410)!;
    const due = labelJobDue(v.state, v.session.label, v.session);
    assert.equal(v.box!.title, FIRST('07:26'), JSON.stringify(extra));
    assert.equal(v.row!.text, 'ultimo invio alla Zebra alle 07:26 (IDENT. 63/1): guarda l’applicatore.');
    assert.equal(lastJobView(v.live!.printer!.lastJob!, due, iso(sec(410)), 'automatica', v.live).time, '07:26');
  }
  // A cavallo del minuto: invio alle 07:26:59,6; il primo heartbeat arriva con 0,2 s di rete, i seguenti con 0,6 s. L'ora
  // fermata in memoria resta 07:26:59,8, ma la riga e «Ultimo invio alla Zebra» passano a 07:27: il riquadro dice come loro.
  const l = makeLine({ startS: 395 });
  const sim = simulate(l, { beats: ALIVE, outcomes: [{ s: 419.6, n: 1, result: 'inviata' }], skewS: -120, delayS: s => s === 420 ? 0.2 : 0.6 }, { open: 395, end: 700, every: 1 });
  assert.equal(sentClock(iso(sim.memoryAt(430).first!.job.at!), iso(sec(430))), '07:26');
  const seen = new Set<string>();
  for (const { t, box } of sim.samples) {
    if (!box) continue;
    const v = sim.view(t)!;
    const due = labelJobDue(v.state, v.session.label, v.session);
    const minute = minuteOf(box.title)!;
    assert.equal(minute, minuteOf(v.row!.text), iso(t));
    assert.equal(minute, lastJobView(v.live!.printer!.lastJob!, due, iso(t), 'automatica', v.live).time, iso(t));
    seen.add(minute);
  }
  assert.deepEqual([...seen], ['07:26', '07:27']);
});

test('Prova 15: lotto di un altro giorno nei casi 1, 2 e 3: un solo rimedio, il PC del reparto con lotto e scadenza della lavorazione (frasi A e B di Teo, 15/12), nessun «ZebraDesigner» né «ufficio»', () => {
  for (const lot of OTHER_LOTS) {
    // Caso 1.
    const l = makeLine({ lot });
    const first = simulate(l, { beats: ALIVE, outcomes: SENT_AT_4 }, { open: 0, end: 300, every: 3 });
    assert.deepEqual(first.episodes.map(e => e.boxes.map(strip)), [[{ sessionId: l.sid, kind: 'first', tone: 'info', title: FIRST('07:20'), product: PRODUCT, facts: facts(lot), remedy: REMEDY_OTHER, until: sec(184) }]]);
    // Caso 3.
    const back = backs(returns([[1210, 1255]], 3, {}, lot));
    assert.deepEqual(back.map(e => [e.boxes[0].facts, e.boxes[0].remedy]), [[facts(lot), REMEDY_OTHER]]);
    // Caso 2: nella prova 11, per ogni variante.
  }
  // Un lotto che non si legge come una data è sempre di un altro giorno.
  assert.equal(otherDayLot({ lotCode: '261204', day: '2026-12-04' }), false);
  assert.equal(otherDayLot({ lotCode: '261203', day: '2026-12-04' }), true);
  assert.equal(otherDayLot({ lotCode: 'L-PROVA', day: '2026-12-04' }), true);
  const l = makeLine({ label: 'none' });
  const state = structuredClone(l.stateAt(sec(0)));
  const s = state.sessions.find(x => x.id === l.sid)!; s.lotCode = 'L-PROVA';
  const memory = applicatorStep(newApplicatorMemory(l.sid), { receivedAt: 1, serverTime: iso(sec(3)), live: null }, s);
  const box = applicatorBox(memory, sec(30), { session: s, state, labelLine: null, live: null })!;
  SEEN_OTHER.set(box.key, box); SEEN.set(box.key, box);
  assert.deepEqual([box.title, box.facts, box.remedy], [NO_LABEL_OTHER, `Lotto L-PROVA · Scadenza ${LOT.today.expiry} · IDENT. 63/1`, null]);
  // Ogni riquadro con il lotto di un altro giorno visto da tutte le prove: nell'ultima prova del file.
});

test('Prova 16: il rimedio non consiglia mai un’etichetta a mano prima di waitUntil, con la stessa ora della riga', () => {
  for (const lot of ['today', ...OTHER_LOTS] as LotKind[]) {
    const other = lot !== 'today';
    // Caso 2 con il ponte che riprova: pagina aperta a 470 s (il :1 non è ancora «inviata»: modo «dall'inizio»). Prima di
    // notAfter (07:30) l'ora; dopo, il rimedio senza ora. I 3 minuti partono dalla prima lettura con il :1 (466 s), anche
    // quando il ponte lo segna «scaduto»: un esito nuovo dello stesso invio non li allunga.
    const retries = [...grid(2, 598, 4).map(s => ({ s, n: 1, result: 'errore', message: REFUSED })), { s: 602, n: 1, result: 'scaduta', message: EXPIRED }];
    const l = makeLine({ lot });
    const sim = simulate(l, { beats: ALIVE, outcomes: retries }, { open: 470, end: 900, every: 3 });
    const before = sim.at(590)!; const after = sim.at(610)!;
    if (other) {
      assert.equal(before.box!.remedy, waitRemedy('07:30', true), lot);
      assert.ok(before.row!.text.includes(`fino alle ${hhmm(before.row!.waitUntil!)}`) && hhmm(before.row!.waitUntil!) === '07:30');
      assert.equal(after.box!.remedy, REMEDY_OTHER);
      assert.equal(after.row!.waitUntil, undefined);
    } else {
      assert.equal(before.box!.title, `${NOT_SENT}etichetta non ancora partita (coda occupata): il ponte riprova da solo fino alle 07:30, poi stamparla da ZebraDesigner.`);
      assert.equal(after.box!.title, `${NOT_SENT}${after.row!.text}`);
    }
    assert.deepEqual(sim.kinds, ['notSent'], lot);
    assert.equal(sim.episodes[0].boxes[0].until, sec(646), lot);
    assert.equal(sim.boxAt(sec(646)), null);
    // Caso 1 visibile, poi un cambio di IDENT. con il nuovo invio rifiutato che il ponte riprova: il rimedio comincia con
    // l'ora di waitUntil (07:30:30 → 07:31, la stessa della riga); titolo e dati restano quelli della prima etichetta.
    const c1 = makeLine({ lot }, [ident(30, '63/2')]);
    const sim1 = simulate(c1, { beats: ALIVE, outcomes: [...SENT_AT_4, { s: 32, n: 2, result: 'errore', message: REFUSED }] }, { open: 0, end: 300, every: 3 });
    const v1 = sim1.at(40)!;
    assert.equal(v1.row!.text, 'etichetta non ancora partita (coda occupata): il ponte riprova da solo fino alle 07:31, poi stamparla da ZebraDesigner.');
    assert.deepEqual([v1.box!.kind, v1.box!.title, v1.box!.facts, v1.box!.remedy], ['first', FIRST('07:20'), facts(lot), waitRemedy('07:31', other)]);
    // Caso 3 visibile, poi lo stesso: il rimedio comincia con l'ora (invio delle 07:41:40, notAfter 07:51:40 → 07:52).
    const c3 = makeLine({ lot }, [ident(1300, '63/2'), close(3000)]);
    const sim3 = simulate(c3, { beats: beatsWith([[1210, 1255]]), outcomes: [...SENT_AT_4, { s: 1302, n: 2, result: 'errore', message: REFUSED }] }, { open: 0, end: 2990, every: 3 });
    const v3 = sim3.at(1310)!;
    assert.deepEqual([v3.box!.kind, v3.box!.remedy], ['return', waitRemedy('07:52', other)]);
    // Ponte vivo e cambio di IDENT. nei 3 minuti della prima etichetta, con l'invio che parte subito: il rimedio non cambia.
    const quick = makeLine({ lot }, [ident(30, '63/2')]);
    const simQ = simulate(quick, { beats: ALIVE, outcomes: [...SENT_AT_4, { s: 32, n: 2, result: 'inviata' }] }, { open: 0, end: 300, every: 1 });
    assert.deepEqual(simQ.kinds, ['first']);
    assert.deepEqual([...new Set(simQ.episodes[0].boxes.map(b => b.remedy))], [other ? REMEDY_OTHER : REMEDY_TODAY]);
    assert.deepEqual(simQ.episodes[0].boxes.map(b => b.title), [FIRST('07:20'), UPDATED('07:20')]);
    // Caso 1 o 3 visibile, cambio di IDENT. con l'invio rifiutato, poi stampa automatica spenta in Configurazione: la riga
    // dice di aspettare 2 minuti dallo spegnimento (il ponte può avere già in invio l'etichetta), quindi il riquadro non dà
    // un rimedio a mano: sparisce. Spenta con l'ultimo invio uscito e nessun invio aperto, la riga è info e il riquadro resta.
    const off1 = makeLine({ lot }, [ident(30, '63/2'), printOff(50)]);
    const simOff1 = simulate(off1, { beats: ALIVE, outcomes: [...SENT_AT_4, { s: 32, n: 2, result: 'errore', message: REFUSED }] }, { open: 0, end: 300, every: 3 });
    assert.equal(simOff1.at(45)!.box!.remedy, waitRemedy('07:31', other));
    const held = simOff1.at(60)!;
    assert.equal(held.row!.tone, 'amber'); assert.match(held.row!.text, /Prima aspettare 2 minuti dallo spegnimento/);
    assert.equal(held.box, null);
    assert.ok(simOff1.samples.every(x => x.t < sec(50) || x.box === null));
    const off3 = makeLine({ lot }, [ident(1300, '63/2'), printOff(1320), close(3000)]);
    const simOff3 = simulate(off3, { beats: beatsWith([[1210, 1255]]), outcomes: [...SENT_AT_4, { s: 1302, n: 2, result: 'errore', message: REFUSED }] }, { open: 0, end: 2990, every: 3 });
    assert.equal(simOff3.at(1310)!.box!.kind, 'return');
    assert.equal(simOff3.at(1330)!.box, null);
    const keep = makeLine({ lot }, [printOff(50)]);
    const simKeep = simulate(keep, { beats: ALIVE, outcomes: SENT_AT_4 }, { open: 0, end: 300, every: 3 });
    assert.equal(simKeep.at(60)!.row!.tone, 'info');
    assert.deepEqual([simKeep.at(60)!.box!.kind, simKeep.at(60)!.box!.remedy], ['first', other ? REMEDY_OTHER : REMEDY_TODAY]);
  }
});

test('memoria: una lettura già elaborata o senza receivedAt restituisce la stessa memoria, senza cambiarla', () => {
  const l = makeLine();
  const s = l.sessionAt(sec(10));
  const live: Live = { lastSeenAt: iso(sec(6)), at: iso(sec(6)), plcReachable: true, sessionId: l.sid, cartons: 0, printer: { mode: 'automatica', state: null, message: null, templates: 1, lastJob: { id: `${l.sid}:1`, at: iso(sec(4)), result: 'inviata', message: null, lotText: '261204', ident: '63/1' } } };
  const m0 = newApplicatorMemory(l.sid);
  const m1 = applicatorStep(m0, { receivedAt: 7, serverTime: iso(sec(7)), live }, s);
  assert.notEqual(m1, m0);
  assert.deepEqual(m0, newApplicatorMemory(l.sid), 'la memoria ricevuta non cambia');
  const snapshot = JSON.stringify(m1);
  assert.equal(applicatorStep(m1, { receivedAt: 7, serverTime: iso(sec(8)), live }, s), m1, 'stesso receivedAt');
  assert.equal(applicatorStep(m1, { receivedAt: null, serverTime: iso(sec(8)), live }, s), m1);
  assert.equal(applicatorStep(m1, { receivedAt: undefined, serverTime: iso(sec(8)), live }, s), m1);
  assert.equal(JSON.stringify(m1), snapshot);
  // Lettura senza ora del server valida: non conta, e dopo le letture non sono più continue.
  const bad = applicatorStep(m1, { receivedAt: 8, serverTime: 'non valida', live }, s);
  assert.deepEqual([bad.receivedAt, bad.prev, bad.mode, bad.first], [8, null, 'reload', m1.first]);
});

test('ritorno visibile della pagina: senza una lettura nuova niente riquadro, la memoria resta; con la lettura nuova torna', () => {
  const l = makeLine();
  const sim = simulate(l, { beats: ALIVE, outcomes: SENT_AT_4 }, { open: 0, end: 100, every: 3 });
  const v = sim.at(60)!;
  const view = { session: v.session, state: v.state, labelLine: v.row, live: v.live };
  assert.ok(applicatorBox(v.memory, sec(60), view));
  assert.equal(applicatorBox(v.memory, null, view), null);
  assert.equal(applicatorBox(v.memory, NaN, view), null);
  const back = applicatorStep(v.memory, { receivedAt: 999, serverTime: iso(sec(70)), live: v.live }, v.session);
  assert.equal(applicatorBox(back, sec(70), view)!.key, applicatorBox(v.memory, sec(60), view)!.key, 'stessi valori, stessa chiave');
  // Chiave stabile: stessi valori → stessa chiave in momenti diversi dello stesso minuto.
  assert.equal(applicatorBox(v.memory, sec(61), view)!.key, applicatorBox(v.memory, sec(62), view)!.key);
});

test('niente riquadro per una lavorazione chiusa, manuale, o con la memoria di un’altra lavorazione', () => {
  const l = makeLine();
  const sim = simulate(l, { beats: ALIVE, outcomes: SENT_AT_4 }, { open: 0, end: 100, every: 3 });
  const v = sim.at(60)!;
  const view = { session: v.session, state: v.state, labelLine: v.row, live: v.live };
  assert.ok(applicatorBox(v.memory, sec(60), view));
  assert.equal(applicatorBox(v.memory, sec(60), { ...view, session: { ...v.session, status: 'closed' } }), null);
  assert.equal(applicatorBox(v.memory, sec(60), { ...view, session: { ...v.session, source: 'manual' } }), null);
  assert.equal(applicatorBox({ ...v.memory, sessionId: 'prova-altra' }, sec(60), view), null);
  assert.equal(applicatorBox(newApplicatorMemory(l.sid), sec(60), view), null, 'prima della prima lettura');
  // Il passo con la memoria di un'altra lavorazione riparte da capo.
  const fresh = applicatorStep({ ...v.memory, sessionId: 'prova-altra' }, { receivedAt: 5000, serverTime: iso(sec(61)), live: v.live }, v.session);
  assert.equal(fresh.sessionId, l.sid); assert.equal(fresh.mode, 'reload');
});

test('Prova 13: nessun testo del modulo contiene Pronta, PAUSE, FEED, CANCEL, Rimanda, «ferma la linea» o «muto»', () => {
  const words = /pronta|pause|feed|cancel|rimanda|ferma la linea|muto/i;
  // Il sorgente intero, commenti compresi.
  assert.doesNotMatch(readFileSync(new URL('../lib/applicator-check.ts', import.meta.url), 'utf8'), words);
  // Le frasi del modulo e ogni riquadro visto dalle prove (compresi i casi 2 che ripetono la riga dell'etichetta).
  const T = APPLICATOR_TEXT;
  const texts = [T.first('07:20'), T.first(''), T.updated('07:20'), T.resent('07:20'), T.resent(''), T.notSent('riga'), T.notSentOtherDay, T.noLabel, T.noLabelOtherDay, T.returnSeconds(45, '07:40'), T.returnMinutes(3, '07:40', '07:43'),
    T.remedy(false, null), T.remedy(true, null), T.remedy(false, '07:30'), T.remedy(true, '07:30'), T.product('C1', 'Cornetto PROVA'), T.facts('261204', '04/12/2027', '63/1')];
  assert.ok(SEEN.size > 20);
  for (const text of [...texts, ...[...SEEN.values()].map(boxText)]) assert.doesNotMatch(text, words, text);
  // Ora sconosciuta: senza «alle», come la riga.
  assert.equal(T.first(''), 'Prima etichetta mandata alla Zebra: guarda se è uscita sull’applicatore.');
});

test('Prova 15: ogni riquadro visto da tutte le prove: il rimedio è sempre il PC del reparto, mai «ufficio» né «ZebraDesigner»; con il lotto di un altro giorno (casi 1, 2 e 3, anche con waitUntil) finisce con la frase B', () => {
  const kinds = new Set([...SEEN_OTHER.values()].map(b => b.kind));
  assert.deepEqual([...kinds].sort(), ['first', 'notSent', 'return']);
  assert.ok([...SEEN_OTHER.values()].some(b => b.remedy?.startsWith('Il ponte può ancora mandarla fino alle')));
  const withHour = /^Il ponte può ancora mandarla fino alle \d{2}:\d{2}\. Se dopo quell’ora l’etichetta non esce, stampala dal PC del reparto\.$/;
  // Campo del rimedio di ogni riquadro, di qualsiasi lotto. Il caso 2 con il lotto del giorno ripete la riga dell'etichetta
  // nel titolo («stamparla da ZebraDesigner», che è sul PC del reparto) e non ha rimedio: resta così.
  for (const b of SEEN.values()) {
    if (b.remedy === null) continue;
    assert.doesNotMatch(b.remedy, /ufficio|ZebraDesigner/, b.remedy);
    const other = SEEN_OTHER.has(b.key);
    const print = other ? b.remedy.slice(0, -(PHRASE_B.length + 1)) : b.remedy;
    if (other) assert.ok(b.remedy.endsWith(` ${PHRASE_B}`), boxText(b));
    assert.ok(print === PHRASE_A || withHour.test(print), boxText(b));
  }
  // Ogni riquadro con il lotto di un altro giorno, testo intero: mai «ufficio» né «ZebraDesigner»; senza rimedio (articolo
  // senza etichetta) il titolo finisce con la frase B e in grande c'è la scadenza della lavorazione.
  for (const b of SEEN_OTHER.values()) {
    assert.doesNotMatch(boxText(b), /ufficio|ZebraDesigner/, b.title);
    if (b.remedy === null) { assert.equal(b.title, NO_LABEL_OTHER, boxText(b)); assert.match(b.facts, / · Scadenza \d{2}\/\d{2}\/\d{4} · /, boxText(b)); }
  }
});

test('G3-3: un invio rimandato uscito si chiama «mandata di nuovo», anche se è la prima «inviata» della lavorazione', () => {
  const resendOn: Step = [2, () => ({ type: 'settings.update', settings: { labelResend: true } })];
  const resendAt = (s: number, n: number): Step => [s, sid => ({ type: 'production.labelResend', sessionId: sid, lastJobId: `${sid}:${n}` })];
  const RESENT = (hm: string) => `Etichetta mandata di nuovo alla Zebra alle ${hm}: guarda se è uscita sull’applicatore.`;
  for (const every of [1, 3]) {
    // (a) :1 «inviata», :2 rimandata e «inviata» mentre il riquadro è visibile: «mandata di nuovo», non «aggiornata».
    const a = makeLine({}, [resendOn, resendAt(30, 1)]);
    assert.equal(a.job(`${a.sid}:2`)?.kind, 'rimanda');
    const simA = simulate(a, { beats: ALIVE, outcomes: [{ s: 4, n: 1, result: 'inviata' }, { s: 34, n: 2, result: 'inviata' }] }, { open: 0, end: 400, every });
    assert.deepEqual(simA.episodes[0].boxes.map(b => b.title), [FIRST('07:20'), RESENT('07:20')], `(a) ogni ${every} s`);
    // (b) :1 con esito incerto (mai «inviata»), :2 rimandata e «inviata»: «mandata di nuovo», mai «Prima etichetta».
    const b = makeLine({}, [resendOn, resendAt(30, 1)]);
    const simB = simulate(b, { beats: ALIVE, outcomes: [{ s: 4, n: 1, result: 'incerta', message: 'ESITO INCERTO: risposta non riconosciuta' }, { s: 34, n: 2, result: 'inviata' }] }, { open: 0, end: 400, every });
    const titles = simB.episodes.flatMap(e => e.boxes.map(x => x.title));
    assert.ok(titles.includes(RESENT('07:20')), `(b) ogni ${every} s: ${JSON.stringify(titles)}`);
    assert.ok(!titles.some(t => t.startsWith('Prima etichetta mandata')), `(b) ogni ${every} s: ${JSON.stringify(titles)}`);
  }
});
