/**
 * Collaudo 8, giro 3, sulla PR #69 (15/12/2026, testa 62df74a): voci «annullato» di «Da correggere in TeamSystem».
 * Principio (decisione del capo-squadra): una voce nasce da un fatto fisso, «il documento K (tipo, anno, numero, data) era
 * stato emesso in TeamSystem per gli ordini G di un documento (cliente e indirizzo) ed è stato tolto dal gestionale»; il
 * testo lo calcola una sola funzione (annulledText in lib/domain.ts) dallo stato di adesso, dopo ogni azione:
 * - K non è più di nessuna uscita né di nessun passaggio: annullalo in TeamSystem;
 * - K vale ancora per un ordine dello stesso documento: non annullarlo, togli la merce degli ordini tolti;
 * - K è solo sul passaggio di un ordine della voce con il pronto annullato: annullalo se la merce non parte;
 * - K è di un altro cliente (numero riusato): controlla che sia intestato all'altro cliente.
 * Il testo nomina sempre il cliente e gli ordini; una voce sola per documento e numero; la voce sta sull'ordine dell'ultima
 * azione. Sonde del controllo del giro 3 (revisore-compat-g3 «sonda», revisore-testi-g3 T1, regole-g3 V1-V4), prima rosse
 * su 62df74a. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { State, TsFix } from '../lib/domain.ts';
import { validateState } from '../lib/domain.ts';
import { act, base, check, customer, dispatch, emitted, issue, lastOrder, lotId, newOrder, order, prepare, send, TODAY } from './helpers/carichi-prova.ts';

const S = (id: string) => id.slice(0, 8).toUpperCase();
const annulled = (s: State) => (s.tsFixes ?? []).filter(f => f.kind === 'annullato');
const texts = (s: State) => annulled(s).map(f => f.text);
const issueTo = (s: State, id: string, number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'ts.issue', entries: [{ ref: order(s, id).ts!.ref, kind: 'DDT', number, date: TODAY, ...extra }], source: 'mano' });
const docFix = (s: State, id: string, number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.docFix', orderId: id, n: 1, doc: { kind: 'DDT', number, date: TODAY }, reason: 'Numero sbagliato (prova)', responsible: 'Ufficio PROVA', ...extra });
const B = 'Market PROVA Bianchi';

test('M1: Bianchi annulla il passaggio del DDT 10, Bar PROVA Rossi lo registra e parte: la voce dice che è stato riusato', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = emitted(s, [a], '10');
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Passaggio sbagliato (prova)' });
  assert.deepEqual(texts(s), [`Passaggio a TeamSystem annullato dopo l’emissione: annulla in TeamSystem il DDT 10 del 11/12/2026 di ${B} (ordine ${S(a)}).`]);
  s = newOrder(s, '8102', [['261205', 2]]); const c = lastOrder(s);
  s = emitted(s, [c], '10');
  const reused = `Passaggio a TeamSystem annullato dopo l’emissione: il DDT 10 del 11/12/2026 era di ${B} (ordine ${S(a)}) ed è stato riusato per Bar PROVA Rossi: in TeamSystem controlla che il DDT 10 sia intestato a Bar PROVA Rossi e non contenga merce di ${B}.`;
  assert.deepEqual(texts(s), [reused]);
  s = dispatch(s, c);
  assert.deepEqual(texts(s), [reused]);
  assert.equal(annulled(s)[0].orderId, a);
  check(s);
});

test('M2: A e B nel DDT 10, B «Annulla pronto», A «Annulla tutto»: una voce, sull’ordine A, che nomina A e B', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 2]]); const b = lastOrder(s);
  s = emitted(s, [a, b], '10');
  s = act(s, { type: 'order.unprepare', orderId: b, reason: 'prova' });
  assert.deepEqual(texts(s), [`Pronto annullato dopo l’emissione: il DDT 10 del 11/12/2026 vale ancora per l’ordine ${S(a)} di ${B} (non ancora partito): non annullarlo in TeamSystem. Se la merce dell’ordine ${S(b)} di ${B} non parte più, toglila da quel documento. Poi chiudi questa voce.`]);
  assert.equal(annulled(s)[0].orderId, b);
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'Annullato (prova)' });
  assert.deepEqual(texts(s), [`Ordine annullato dopo l’emissione: il DDT 10 del 11/12/2026 è in TeamSystem per merce non partita. Se la merce dell’ordine ${S(b)} di ${B} non parte, annullalo lì; se rifate il pronto uguale, togli da quel documento la merce dell’ordine ${S(a)}, conferma il numero e chiudi questa voce.`]);
  assert.equal(annulled(s)[0].orderId, a, 'la voce sta sull’ordine dell’ultima azione');
  assert.match(s.audit.at(-1)!.detail, new RegExp(`Voce in «Da correggere in TeamSystem»: il DDT 10 del 11/12/2026 è in TeamSystem per merce non partita\\. Se la merce dell’ordine ${S(b)} `));
  check(s);
});

/** Unione del flusso: start = scarico a mano dove la prova annulla dopo l'emissione di chi ritira (scarico automatico, F6). */
function dueClienti(start: () => State = base) {
  let s = start();
  s = newOrder(s, '8101', [['261204', 2]]); const A = lastOrder(s);
  s = newOrder(s, '8103', [['261207', 2]]); const C = lastOrder(s);
  return { s, A, C };
}

test('M3 (V1): il DDT 3 annullato di A viene registrato da Forno PROVA Verdi: la voce di A non dice più di annullarlo', () => {
  let { s, A, C } = dueClienti();
  s = prepare(s, A); s = send(s, [A]); s = issueTo(s, A, '3');
  s = act(s, { type: 'ts.cancel', orderIds: [A], reason: 'Annullato (prova)' });
  s = prepare(s, C); s = send(s, [C]); s = issueTo(s, C, '3'); check(s);
  assert.deepEqual(texts(s), [`Passaggio a TeamSystem annullato dopo l’emissione: il DDT 3 del 11/12/2026 era di ${B} (ordine ${S(A)}) ed è stato riusato per Forno PROVA Verdi: in TeamSystem controlla che il DDT 3 sia intestato a Forno PROVA Verdi e non contenga merce di ${B}.`]);
});

test('M3 (V2): A riprende il proprio DDT 3 dopo «Annulla il passaggio»: la voce dice di non annullarlo, poi «controlla di chi è» se A lo lascia con la casella', () => {
  let { s, A } = dueClienti();
  s = prepare(s, A); s = send(s, [A]); s = issueTo(s, A, '3');
  s = act(s, { type: 'ts.cancel', orderIds: [A], reason: 'Annullato (prova)' });
  s = send(s, [A]); s = issueTo(s, A, '3'); check(s);
  assert.deepEqual(texts(s), [`Passaggio a TeamSystem annullato dopo l’emissione: il DDT 3 del 11/12/2026 vale ancora per l’ordine ${S(A)} di ${B} (non ancora partito): non annullarlo in TeamSystem. Controlla che corrisponda alla merce da far partire, poi chiudi questa voce.`]);
  // Revisione del reparto sulla testa a43d4ec (F2, tests/scheda-reparto-f2.test.ts): con la casella l'amministrazione ha detto
  // che il 3 non è di A, quindi la voce non ordina più di annullarlo per Bianchi.
  s = issueTo(s, A, '4', { wrongPrevious: true });
  assert.deepEqual(texts(s), [`Passaggio a TeamSystem annullato dopo l’emissione: il DDT 3 del 11/12/2026 non era dell’ordine ${S(A)} di ${B} (lo ha detto l’amministrazione correggendo il numero): in TeamSystem controlla di chi è prima di annullarlo.`]);
});

test('B1 (V4): la voce «non annullarlo» torna a dire di annullare il DDT 1 quando l’uscita passa al DDT 6', () => {
  let { s, A } = dueClienti();
  s = prepare(s, A); s = send(s, [A]); s = issueTo(s, A, '1');
  s = act(s, { type: 'ts.cancel', orderIds: [A], reason: 'Annullato (prova)' });
  s = send(s, [A]); s = issueTo(s, A, '1'); s = dispatch(s, A);
  assert.deepEqual(texts(s), [`Passaggio a TeamSystem annullato dopo l’emissione: il DDT 1 del 11/12/2026 vale ancora per l’ordine ${S(A)} di ${B} (già partito): non annullarlo in TeamSystem. Controlla che corrisponda alla merce partita, poi chiudi questa voce.`]);
  s = docFix(s, A, '6'); check(s);
  assert.deepEqual(texts(s), [`Passaggio a TeamSystem annullato dopo l’emissione: annulla in TeamSystem il DDT 1 del 11/12/2026 di ${B} (ordine ${S(A)}).`]);
  // Riportata al DDT 1 (confermato «usalo qui»): di nuovo «non annullarlo».
  s = docFix(s, A, '1', { reuse: true }); check(s);
  assert.match(texts(s)[0], /vale ancora per l’ordine .* \(già partito\): non annullarlo in TeamSystem\./);
});

test('B2 (V3): il DDT 3 annullato da due clienti diversi: due voci che nominano ognuna il suo cliente', () => {
  let { s, A, C } = dueClienti(() => act(base(), { type: 'carichi.update', settings: { manualUnload: true } }));
  s = prepare(s, A); s = send(s, [A]); s = issueTo(s, A, '3');
  s = act(s, { type: 'ts.cancel', orderIds: [A], reason: 'Annullato (prova)' });
  s = prepare(s, C); s = send(s, [C]); s = issueTo(s, C, '3', { reuse: true });
  s = act(s, { type: 'ts.cancel', orderIds: [C], reason: 'Annullato (prova)' }); check(s);
  assert.deepEqual(texts(s), [
    `Passaggio a TeamSystem annullato dopo l’emissione: annulla in TeamSystem il DDT 3 del 11/12/2026 di ${B} (ordine ${S(A)}).`,
    `Passaggio a TeamSystem annullato dopo l’emissione: annulla in TeamSystem il DDT 3 del 11/12/2026 di Forno PROVA Verdi (ordine ${S(C)}).`,
  ]);
  assert.deepEqual(annulled(s).map(f => f.customer), [B, 'Forno PROVA Verdi']);
});

test('Annulla il passaggio di A+B (DDT 10), poi parte solo B con il DDT 10: non annullarlo, togli la merce di A', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 2]]); const b = lastOrder(s);
  s = emitted(s, [a, b], '10');
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Annullato (prova)' });
  assert.deepEqual(texts(s), [`Passaggio a TeamSystem annullato dopo l’emissione: annulla in TeamSystem il DDT 10 del 11/12/2026 di ${B} (ordini ${S(a)}, ${S(b)}).`]);
  s = send(s, [b]); s = issueTo(s, b, '10'); s = dispatch(s, b);
  assert.deepEqual(texts(s), [`Passaggio a TeamSystem annullato dopo l’emissione: il DDT 10 del 11/12/2026 vale ancora per l’ordine ${S(b)} di ${B} (già partito): non annullarlo in TeamSystem. In TeamSystem togli da quel documento la merce dell’ordine ${S(a)} di ${B}. Poi chiudi questa voce.`]);
  check(s);
});

test('voce scritta da 62df74a (senza il fatto): resta com’è, si legge, e una voce nuova dello stesso documento la sostituisce', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = emitted(s, [a], '10');
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'prova' });
  const old = structuredClone(s);
  const f = old.tsFixes![0] as TsFix & { ann?: unknown };
  delete f.ann; f.text = 'Pronto annullato dopo l’emissione: il DDT 10 del 11/12/2026 è in TeamSystem per merce non partita. Se la merce non parte, annullalo lì; se rifate il pronto uguale, conferma il numero e chiudi questa voce.';
  validateState(old);
  let t = prepare(old, a);
  assert.deepEqual(texts(t), [f.text], 'la voce di prima non si riscrive');
  t = act(t, { type: 'ts.cancel', orderIds: [a], reason: 'Annullato (prova)' });
  assert.deepEqual(texts(t), [`Passaggio a TeamSystem annullato dopo l’emissione: annulla in TeamSystem il DDT 10 del 11/12/2026 di ${B} (ordine ${S(a)}).`]);
  check(t);
});

test('archiviato: un ordine partito con il numero della voce esce dallo stato (archivio): il testo resta com’era', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 2]]); const b = lastOrder(s);
  s = emitted(s, [a, b], '10');
  s = dispatch(s, b);
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'Disdetto (prova)' });
  const before = texts(s);
  assert.match(before[0], /vale ancora per l’ordine .* \(già partito\): non annullarlo/);
  assert.deepEqual(annulled(s)[0].ann?.held, [b]);
  // L'ordine B partito va nell'archivio (fuori dallo stato caldo): la voce non torna a dire «annulla».
  const hot = structuredClone(s); hot.orders = hot.orders.filter(o => o.id !== b);
  const next = act(hot, { type: 'settings.update', settings: { productionArea: 'Cella PROVA' } });
  assert.deepEqual(texts(next), before);
});

test('validateState: il fatto della voce «annullato» (facoltativo) ha la sua forma', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = emitted(s, [a], '10');
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'prova' });
  validateState(s);
  const bad = (change: (f: Record<string, unknown>) => void) => { const x = structuredClone(s); change(x.tsFixes![0] as never); assert.throws(() => validateState(x), /da correggere in TeamSystem/); };
  bad(f => { f.ann = 'x'; });
  bad(f => { (f.ann as Record<string, unknown>).kind = 'XX'; });
  bad(f => { (f.ann as Record<string, unknown>).orders = []; });
  bad(f => { (f.ann as Record<string, unknown>).how = 'altro'; });
  bad(f => { (f.ann as Record<string, unknown>).held = 'x'; });
  bad(f => { (f.ann as Record<string, unknown>).number = ''; });
});

test('B3: la guida rapida non cita i file delle prove', () => {
  const guide = readFileSync(new URL('../docs/GUIDA-RAPIDA.md', import.meta.url), 'utf8');
  assert.doesNotMatch(guide, /tests\//);
});

/** Generatore con seme fisso (mulberry32), uno per sequenza. */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/**
 * Oracolo del principio, scritto a parte dal codice: tiene i fatti (numero, documento = cliente, ordini tolti, ultimo ordine)
 * dalle azioni riuscite e, dopo ogni passo, guarda chi tiene ogni numero e controlla il testo di ogni voce.
 */
test('500 sequenze a caso (seme 20261220): ogni voce «annullato» dice il vero secondo il principio', () => {
  const SEED = 20261220;
  let s0 = base(); const ids: string[] = []; const lot: Record<string, string> = {};
  for (const [c, l] of [['8101', '261204'], ['8101', '261205'], ['8102', '261206'], ['8103', '261207']] as const) {
    s0 = newOrder(s0, c, [[l, 6]]); const id = lastOrder(s0); ids.push(id); lot[id] = lotId(s0, l);
  }
  const problems: string[] = []; const seen: Record<string, number> = {}; const cases: Record<string, number> = {};
  for (let run = 0; run < 500; run++) {
    const r = rng(SEED + run); const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
    let s = s0; const history: string[] = [];
    type Fact = { number: string; customerId: string; customer: string; orders: string[]; last: string };
    let facts: Fact[] = [];
    const bad = (text: string) => { if (problems.length < 6) problems.push(`sequenza ${run}: ${text}\n  ${history.slice(-10).join('\n  ')}`); };
    for (let step = 0; step < 30; step++) {
      const o = order(s, r() < 0.5 ? ids[Math.floor(r() * 2)] : pick(ids)); let num = String(1 + Math.floor(r() * 4));
      // Metà delle volte un numero di una voce aperta: così si vedono i numeri ripresi o riusati da un altro cliente.
      if (facts.length && r() < 0.5) num = pick(facts).number;
      const roll = r(); const extra = r(); const flags = { ...(r() < 0.4 ? { wrongPrevious: true } : {}), ...(r() < 0.5 ? { reuse: true } : {}) };
      let label = ''; let run1: () => State;
      if (roll < 0.15) { label = 'pronto'; run1 = () => act(s, extra < 0.5 ? { type: 'order.prepare', orderId: o.id } : { type: 'order.prepare', orderId: o.id, lines: [{ lotId: lot[o.id], quantity: 1, reason: 'dopo' }], confirmPartial: true }); }
      else if (roll < 0.27) { label = 'passaggio'; const pair = ids.slice(0, 2).includes(o.id) && extra < 0.7 && ids.slice(0, 2).every(id => order(s, id).status === 'prepared'); run1 = () => act(s, { type: 'ts.send', groups: [{ orderIds: pair ? ids.slice(0, 2) : [o.id], kind: 'DDT' }] }); }
      else if (roll < 0.45) {
        label = 'emesso';
        // A volte il numero di una voce aperta sull'ordine pronto di un altro cliente (numero riusato).
        const f = facts.length && extra < 0.4 ? pick(facts) : undefined;
        const x = f ? s.orders.find(y => ids.includes(y.id) && y.customerId !== f.customerId && y.status === 'prepared') ?? o : o; if (f) num = f.number;
        run1 = () => act(s, { type: 'ts.issue', entries: [{ ...(x.ts ? { ref: x.ts.ref } : { orderIds: [x.id] }), kind: 'DDT', number: num, date: TODAY, ...flags }], source: 'mano' });
      }
      else if (roll < 0.53) { label = 'annulla pronto'; run1 = () => act(s, { type: 'order.unprepare', orderId: o.id, reason: 'Rifatto (prova)' }); }
      else if (roll < 0.61) { label = 'annulla passaggio'; run1 = () => act(s, { type: 'ts.cancel', orderIds: [o.id], reason: 'Annullato (prova)' }); }
      else if (roll < 0.64) { label = 'annulla tutto'; run1 = () => act(s, { type: 'order.cancel', orderId: o.id, reason: 'Disdetto (prova)' }); }
      else if (roll < 0.80) { label = 'partenza'; run1 = () => dispatch(s, o.id); }
      else if (roll < 0.95) { const n = o.documents[0]?.n; if (!n) continue; label = 'correggi'; run1 = () => act(s, { type: 'order.docFix', orderId: o.id, n, doc: { kind: 'DDT', number: num, date: TODAY }, reason: 'Correzione (prova)', responsible: 'Ufficio PROVA', ...flags }); }
      else { const f = annulled(s)[0]; if (!f) continue; label = 'chiudi voce'; run1 = () => act(s, { type: 'ts.fixDone', fixId: f.id, reason: 'Fatto (prova)' }); }
      const before = s; let next: State | undefined; let err = '';
      try { next = run1(); } catch (e) { err = (e as Error).message; }
      history.push(`${label} ${S(o.id)} n.${num} ${JSON.stringify(flags)} → ${next ? 'ok' : err.slice(0, 100)}`);
      if (!next) continue;
      seen[label] = (seen[label] ?? 0) + 1; s = next;
      // Fatti nuovi: l'ordine (o il passaggio) che perde un documento emesso.
      const removed = (gone: string[], who: string) => {
        const was = order(before, who).ts!; const k = facts.find(f => f.number === was.number && f.customerId === order(before, who).customerId);
        const fact = k ?? { number: was.number!, customerId: order(before, who).customerId!, customer: order(before, who).customer, orders: [], last: who };
        if (!k) facts.push(fact);
        for (const id of gone) if (!fact.orders.includes(id)) fact.orders.push(id);
        fact.last = who;
      };
      const had = order(before, o.id).ts; const issued = Boolean(had?.number && had.date);
      if (issued && (label === 'annulla pronto' || label === 'annulla tutto')) removed([o.id], o.id);
      if (issued && label === 'annulla passaggio') removed(before.orders.filter(x => x.ts?.ref === had!.ref).map(x => x.id), o.id);
      if (label === 'chiudi voce') { const f = annulled(before)[0]; facts = facts.filter(x => !(x.last === f.orderId && f.text.includes(`DDT ${x.number} del`) && f.customer === x.customer)); }
      // Controllo di ogni voce.
      // Le voci di un passaggio senza numero («numero non registrato») non hanno un documento: fuori dall'oracolo.
      const list = annulled(s).filter(f => !f.text.includes('numero non registrato'));
      if (list.length !== facts.length) bad(`${list.length} voci per ${facts.length} fatti: ${list.map(f => f.text).join(' / ')}`);
      for (const fact of facts) {
        const mine = list.filter(f => f.orderId === fact.last && f.customer === fact.customer && f.text.includes(`DDT ${fact.number} del`));
        if (mine.length !== 1) { bad(`fatto DDT ${fact.number} di ${fact.customer} (ultimo ${S(fact.last)}): ${mine.length} voci`); continue; }
        const text = mine[0].text;
        const exits = s.orders.filter(x => x.documents.some(d => d.doc?.number === fact.number));
        const passes = s.orders.filter(x => !exits.includes(x) && x.status !== 'cancelled' && x.status !== 'dispatched' && x.ts?.number === fact.number && x.ts.date);
        const inG = (x: { id: string }) => fact.orders.includes(x.id);
        const valid = [...exits, ...passes.filter(x => !inG(x) || x.status === 'prepared')].filter(x => x.customerId === fact.customerId);
        const fermi = passes.filter(x => inG(x) && x.status !== 'prepared');
        const foreign = [...exits, ...passes].filter(x => x.customerId !== fact.customerId);
        const want = valid.length ? 'vale ancora' : fermi.length ? 'fermo' : foreign.length ? 'riusato' : 'annulla';
        cases[want] = (cases[want] ?? 0) + 1;
        const ok = want === 'vale ancora' ? text.includes(`: il DDT ${fact.number} del 11/12/2026 vale ancora per `) && text.includes('non annullarlo in TeamSystem') && valid.every(x => text.includes(`l’ordine ${S(x.id)} di ${x.customer} (${exits.includes(x) ? 'già partito' : 'non ancora partito'})`))
          : want === 'fermo' ? text.includes(`: il DDT ${fact.number} del 11/12/2026 è in TeamSystem per merce non partita. Se la merce `) && fermi.every(x => text.includes(S(x.id)))
          : want === 'riusato' ? text.includes(`ed è stato riusato per `) && foreign.every(x => text.includes(x.customer)) && !text.includes('annulla in TeamSystem')
          : text.includes(`: annulla in TeamSystem il DDT ${fact.number} del 11/12/2026 di ${fact.customer} (`);
        if (!ok) bad(`atteso «${want}» per il DDT ${fact.number} di ${fact.customer}: ${text}`);
        if (!text.includes(fact.customer)) bad(`la voce non nomina il cliente: ${text}`);
        for (const id of fact.orders) if (!text.includes(S(id))) bad(`la voce non nomina l’ordine ${S(id)}: ${text}`);
      }
      if (step % 10 === 9) { try { check(s); } catch (e) { bad((e as Error).message); } }
    }
  }
  assert.deepEqual(problems, []);
  for (const label of ['pronto', 'passaggio', 'emesso', 'annulla pronto', 'annulla passaggio', 'annulla tutto', 'partenza', 'correggi', 'chiudi voce']) assert.ok((seen[label] ?? 0) > 30, `azioni: ${JSON.stringify(seen)}`);
  for (const c of ['vale ancora', 'fermo', 'riusato', 'annulla']) assert.ok((cases[c] ?? 0) > 30, `casi: ${JSON.stringify(cases)}`);
});

/*
 * Collaudo 9, giro 1, sulla PR #69 (15/12/2026, testa e8dd8fc): sonde dei revisori (revisore-regole-g1 mirate A, F e
 * vecchie; giro1 rompi-g1 R1, R2, R3; revisore-compat-testi-g1 sonde 3 e 4a), prima rosse su e8dd8fc. Stesso principio:
 * il testo lo calcola annulledText dallo stato di adesso.
 */
const VIA = 'Via di Prova 9 (prova)';
const DEPOSITO = 'Via del Deposito 2 (prova)';

test('R1 (4a, A): stesso cliente, altro indirizzo riusa il DDT 10: la voce distingue le due consegne', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = emitted(s, [a], '10');
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Sbagliato (prova)' });
  s = newOrder(s, '8101', [['261205', 2]], { deliveryAddressId: customer(s, '8101').addresses[1].id }); const m = lastOrder(s);
  s = prepare(s, m); s = send(s, [m]); s = issueTo(s, m, '10'); check(s);
  assert.deepEqual(texts(s), [`Passaggio a TeamSystem annullato dopo l’emissione: il DDT 10 del 11/12/2026 era di ${B} per la consegna a «${VIA}» (ordine ${S(a)}) ed è stato riusato per la consegna a «${DEPOSITO}» dello stesso cliente (ordine ${S(m)}): in TeamSystem controlla che il DDT 10 abbia la consegna a «${DEPOSITO}» e non contenga la merce dell’ordine ${S(a)}.`]);
  s = dispatch(s, m); check(s);
  assert.match(texts(s)[0], /dello stesso cliente \(ordine .*\): in TeamSystem controlla che il DDT 10 abbia la consegna a «Via del Deposito 2 \(prova\)»/);
});

test('R3: il numero riusato da un altro cliente con un’altra data: la voce dice la data nuova', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = emitted(s, [a], '10');
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Sbagliato (prova)' });
  s = newOrder(s, '8102', [['261205', 2]]); s = emitted(s, [lastOrder(s)], '10', undefined, '2026-12-10'); check(s);
  assert.deepEqual(texts(s), [`Passaggio a TeamSystem annullato dopo l’emissione: il DDT 10 del 11/12/2026 era di ${B} (ordine ${S(a)}) ed è stato riusato per Bar PROVA Rossi con la data 10/12/2026: in TeamSystem controlla che il DDT 10 sia intestato a Bar PROVA Rossi e non contenga merce di ${B}.`]);
});

test('R3: l’ordine riprende il proprio numero con un’altra data: «vale ancora» dice la data nuova', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = emitted(s, [a], '3');
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Sbagliato (prova)' });
  s = send(s, [a]); s = issue(s, a, '3', '2026-12-10'); check(s);
  assert.deepEqual(texts(s), [`Passaggio a TeamSystem annullato dopo l’emissione: il DDT 3 del 11/12/2026 vale ancora per l’ordine ${S(a)} di ${B} (non ancora partito, con la data 10/12/2026): non annullarlo in TeamSystem. Controlla che corrisponda alla merce da far partire, poi chiudi questa voce.`]);
});

/** Voce «annullato» come la scrive main da4c386: senza il fatto, testo «annulla … in TeamSystem.». */
const mainVoice = (s: State, text: string) => { const x = structuredClone(s); const f = x.tsFixes![0] as TsFix; delete f.ann; f.text = text; validateState(x); return x; };

test('vecchie: voce di main «annulla il DDT 10», poi Bar PROVA Rossi registra il DDT 10 e parte: la voce dice che è stato riusato', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = emitted(s, [a], '10');
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Prova su main' });
  const old = 'Passaggio a TeamSystem annullato dopo l’emissione: annulla il DDT 10 del 11/12/2026 in TeamSystem.';
  s = mainVoice(s, old);
  s = newOrder(s, '8102', [['261205', 2]]); const c = lastOrder(s);
  assert.deepEqual(texts(s), [old], 'finché nessuno tiene il numero la voce di main resta com’era');
  assert.equal(annulled(s)[0].ann, undefined);
  s = emitted(s, [c], '10');
  const reused = `Passaggio a TeamSystem annullato dopo l’emissione: il DDT 10 del 11/12/2026 era di ${B} (ordine ${S(a)}) ed è stato riusato per Bar PROVA Rossi: in TeamSystem controlla che il DDT 10 sia intestato a Bar PROVA Rossi e non contenga merce di ${B}.`;
  assert.deepEqual(texts(s), [reused]);
  s = dispatch(s, c); check(s);
  assert.deepEqual(texts(s), [reused]);
  assert.equal(annulled(s)[0].orderId, a);
});

test('vecchie: voce di main «annulla il DDT 10» su un documento unico ancora valido per l’ordine partito: non annullarlo', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 2]]); const b = lastOrder(s);
  s = emitted(s, [a, b], '10'); s = dispatch(s, b);
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'Disdetto (prova)' });
  s = mainVoice(s, 'Ordine annullato dopo l’emissione: annulla il DDT 10 del 11/12/2026 in TeamSystem.');
  s = act(s, { type: 'settings.update', settings: { productionArea: 'Cella PROVA' } }); check(s);
  assert.deepEqual(texts(s), [`Ordine annullato dopo l’emissione: il DDT 10 del 11/12/2026 vale ancora per l’ordine ${S(b)} di ${B} (già partito): non annullarlo in TeamSystem. In TeamSystem togli da quel documento la merce dell’ordine ${S(a)} di ${B}. Poi chiudi questa voce.`]);
});

test('F: 55 volte il DDT 3 dello stesso cliente emesso e «Annulla il passaggio» senza chiudere la voce: sempre accettato', () => {
  let s = base();
  for (let i = 0; i < 55; i++) {
    s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: `L${i}`, expiry: '2027-12-01', area: 'Cella PROVA', quantity: 5 } });
    s = newOrder(s, '8101', [[`L${i}`, 1]]); const a = lastOrder(s);
    s = emitted(s, [a], '3');
    s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Annullato (prova)' });
    assert.ok(annulled(s)[0].ann!.orders.includes(a));
  }
  check(s);
  assert.equal(annulled(s).length, 1);
  assert.equal(annulled(s)[0].ann!.orders.length, 50, 'restano gli ultimi 50 ordini');
});

test('R2: cliente scritto a mano lungo e indirizzo lungo: «Annulla pronto», «Annulla il passaggio» e «Annulla tutto» riescono', () => {
  for (const how of ['order.unprepare', 'ts.cancel', 'order.cancel'] as const) {
    let s = base();
    s = act(s, { type: 'order.create', order: { customer: `Cliente PROVA ${'x'.repeat(140)}`, delivery: 'noi', deliveryAddress: `Via di Prova ${'y'.repeat(280)}`, lines: [{ lotId: lotId(s, '261204'), quantity: 2 }] } });
    const a = lastOrder(s);
    s = emitted(s, [a], '30');
    s = act(s, how === 'ts.cancel' ? { type: how, orderIds: [a], reason: 'prova' } : { type: how, orderId: a, reason: 'prova' });
    check(s);
    assert.equal(annulled(s).length, 1, how);
  }
});

test('validateState: il fatto «annullato» con una forma impossibile (backup ritoccato a mano) è rifiutato', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = emitted(s, [a], '10');
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'prova' });
  const bad = (change: (f: Record<string, unknown>, ann: Record<string, unknown>) => void) => { const x = structuredClone(s); const f = x.tsFixes![0] as unknown as Record<string, unknown>; change(f, f.ann as Record<string, unknown>); assert.throws(() => validateState(x), /da correggere in TeamSystem/); };
  bad((_, x) => { x.date = '2026-13-45'; });
  bad((_, x) => { x.date = '2026-02-30'; });
  bad((_, x) => { x.number = '   '; });
  bad((_, x) => { x.number = '010'; });
  bad((_, x) => { x.doc = ''; });
  bad((_, x) => { x.orders = [a, a]; });
  bad((_, x) => { x.held = [a, a]; });
  bad((_, x) => { x.extra = 1; });
  bad(f => { f.kind = 'reso'; });
});
