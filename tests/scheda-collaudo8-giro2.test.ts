/**
 * Collaudo 8, giro 2, sulla PR #69 (15/12/2026, testa 974ab77). Ogni prova è stata prima rossa su 974ab77.
 * - «Annulla tutto» su un ordine con un documento unico già partito (o ancora valido) per un altro ordine: la voce dice di
 *   correggere il documento togliendo l'ordine, non di annullarlo (come «Annulla il passaggio»).
 * - Documento unico: il rif. ordine del cliente scritto dopo su uno degli ordini non lo divide in due documenti
 *   («Correggi documento» li corregge insieme) e un ordine non prende mai il numero dell'uscita dopo dell'altro ordine.
 * - Voce «annullato»: se la merce parte con quel documento anche con un altro ordine dello stesso documento di prima, la
 *   voce dice di non annullarlo.
 * - validateState: forma delle chiavi di docWhere e tipo delle voci «Da correggere».
 * Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State } from '../lib/domain.ts';
import { validateState } from '../lib/domain.ts';
import { act, base, check, dispatch, emitted, lastOrder, lotId, newOrder, order, prepare, rejects, TODAY } from './helpers/carichi-prova.ts';

const docFix = (s: State, id: string, number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.docFix', orderId: id, n: 1, doc: { kind: 'DDT', number, date: TODAY }, reason: 'Numero sbagliato (prova)', responsible: 'Ufficio PROVA', ...extra });
const issueRef = (s: State, ref: string, number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'ts.issue', entries: [{ ref, number, date: TODAY, ...extra }], source: 'mano' });
const issueIds = (s: State, ids: string[], number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'ts.issue', entries: [{ orderIds: ids, number, date: TODAY, ...extra }], source: 'mano' });
const customerRef = (s: State, id: string, number: string) => act(s, { type: 'order.customerRef', orderId: id, number, date: TODAY });
const exits = (s: State, id: string) => order(s, id).documents.map(d => `${d.n}:${d.doc?.number}`).join(' ');
const annulled = (s: State) => (s.tsFixes ?? []).filter(f => f.kind === 'annullato').map(f => f.text);

/** Ordine nei testi: le prime 8 lettere, maiuscole. */
const S = (id: string) => id.slice(0, 8).toUpperCase();
/**
 * Collaudo 8, giro 3: il testo della voce lo calcola annulledText e nomina l'ordine che tiene il documento e quello da
 * togliere (prima: «è già partito con un altro ordine: … correggilo togliendo questo ordine»).
 */
const KEEP_10 = (keep: string, gone: string, left = 'già partito') => `il DDT 10 del 11/12/2026 vale ancora per l’ordine ${S(keep)} di Market PROVA Bianchi (${left}): non annullarlo in TeamSystem. In TeamSystem togli da quel documento la merce dell’ordine ${S(gone)} di Market PROVA Bianchi. Poi chiudi questa voce.`;

/** A e B (stesso cliente, tutti e due pronti per intero) con il documento unico DDT 10. */
function shared(): { s: State; a: string; b: string; ref: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 3]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 3]]); const b = lastOrder(s);
  s = prepare(s, a); s = prepare(s, b);
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a, b], kind: 'DDT' }] });
  const ref = order(s, a).ts!.ref;
  s = issueRef(s, ref, '10');
  return { s, a, b, ref };
}

/** A e B con il documento unico DDT 10; B parte prima con una parte, A resta pronto. */
function sharedPartial(): { s: State; a: string; b: string; ref: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 3]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 2]]); const b = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: a });
  s = act(s, { type: 'order.prepare', orderId: b, lines: [{ lotId: lotId(s, '261205'), quantity: 1, reason: 'dopo' }], confirmPartial: true });
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a, b], kind: 'DDT' }] });
  const ref = order(s, a).ts!.ref;
  s = issueRef(s, ref, '10');
  s = dispatch(s, b);
  return { s, a, b, ref };
}

test('Annulla tutto su A dopo la partenza di B con il documento unico: la voce dice di correggerlo, non di annullarlo', () => {
  let { s, a, b } = shared();
  s = dispatch(s, b);
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'Cliente PROVA rinuncia' });
  assert.deepEqual(annulled(s), [`Ordine annullato dopo l’emissione: ${KEEP_10(b, a)}`]);
  assert.ok(s.audit.at(-1)!.detail.endsWith(` Voce in «Da correggere in TeamSystem»: ${KEEP_10(b, a)}`));
  check(s);
});

test('Annulla pronto su A, partenza di B, poi Annulla tutto su A: resta una voce sola, che dice di correggerlo', () => {
  let { s, a, b } = shared();
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Rifare il foglio PROVA' });
  s = dispatch(s, b);
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'Cliente PROVA rinuncia' });
  assert.deepEqual(annulled(s), [`Ordine annullato dopo l’emissione: ${KEEP_10(b, a)}`]);
  check(s);
});

test('Annulla tutto su A con il documento unico ancora valido per B (non partito): non dice di annullarlo', () => {
  let { s, a, b } = shared();
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'Cliente PROVA rinuncia' });
  const keep = `Ordine annullato dopo l’emissione: ${KEEP_10(b, a, 'non ancora partito')}`;
  assert.deepEqual(annulled(s), [keep]);
  assert.ok(s.audit.at(-1)!.detail.endsWith(` Voce in «Da correggere in TeamSystem»: ${KEEP_10(b, a, 'non ancora partito')}`));
  // B parte con il DDT 10: la voce dice ancora di togliere A, ora con B già partito (giro 3: testo dallo stato di adesso).
  const gone = dispatch(s, b);
  assert.deepEqual(annulled(gone), [`Ordine annullato dopo l’emissione: ${KEEP_10(b, a)}`]);
  // Se invece anche B lascia il documento, la voce torna a dire di annullarlo, sempre una sola, sull'ordine B.
  const both = act(s, { type: 'ts.cancel', orderIds: [b], reason: 'Annullato (prova)' });
  assert.deepEqual(annulled(both), [`Passaggio a TeamSystem annullato dopo l’emissione: annulla in TeamSystem il DDT 10 del 11/12/2026 di Market PROVA Bianchi (ordini ${S(a)}, ${S(b)}).`]);
  assert.equal(both.tsFixes![0].orderId, b);
  check(gone); check(both);
});

test('Annulla tutto di un ordine da solo dopo l’emissione: la voce dice di annullarlo, come prima', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 2]]); const id = lastOrder(s);
  s = emitted(s, [id], '160');
  s = act(s, { type: 'order.cancel', orderId: id, reason: 'Disdetto (prova)' });
  assert.deepEqual(annulled(s), [`Ordine annullato dopo l’emissione: annulla in TeamSystem il DDT 160 del 11/12/2026 di Market PROVA Bianchi (ordine ${S(id)}).`]);
  assert.match(s.audit.at(-1)!.detail, / Annulla il DDT 160 del 11\/12\/2026 anche in TeamSystem\.$/);
});

test('documento unico con il rif. cliente scritto dopo su B: A non prende il DDT 11 della seconda uscita di B', () => {
  let { s, a, b, ref } = sharedPartial();
  s = customerRef(s, b, 'PO-PROVA-8');
  s = docFix(s, b, '12', { wrongPrevious: true });
  assert.equal(order(s, a).ts!.number, '12', 'il passaggio di A segue la correzione dello stesso documento');
  s = act(s, { type: 'order.prepare', orderId: b });
  s = issueIds(s, [b], '11');
  s = dispatch(s, b);
  rejects(() => issueRef(s, ref, '11', { wrongPrevious: true }), /^Il DDT 11 del 2026 è già registrato: Market PROVA Bianchi, ordine /);
  s = dispatch(s, a);
  assert.equal(exits(s, a), '1:12');
  check(s);
});

test('documento unico: A cambia numero e poi prende il DDT 11 della seconda uscita di B: rifiutato; il suo 10 torna', () => {
  let { s, b, ref } = sharedPartial();
  s = act(s, { type: 'order.prepare', orderId: b });
  s = issueIds(s, [b], '11');
  s = dispatch(s, b);
  s = issueRef(s, ref, '12');
  rejects(() => issueRef(s, ref, '11', { wrongPrevious: true }), /^Il DDT 11 del 2026 è già registrato: Market PROVA Bianchi, ordine /);
  rejects(() => issueRef(s, ref, '11'), /^Il DDT 11 del 2026 è già registrato: Market PROVA Bianchi, ordine /);
  s = issueRef(s, ref, '10');
  assert.match(s.audit.at(-1)!.detail, /Documento emesso in TeamSystem: DDT 10 del 11\/12\/2026 per Market PROVA Bianchi/);
  check(s);
});

test('documento unico partito, passaggio salvato prima di questa correzione (senza ts.departed): conta l’uscita con lo stesso numero', () => {
  let { s, a, ref } = sharedPartial();
  assert.deepEqual(order(s, a).ts!.departed?.length, 1, 'la partenza di B resta scritta nel passaggio di A');
  for (const o of s.orders) if (o.ts) delete o.ts.departed;
  // Il suo numero si conferma ancora: l'uscita di B con il DDT 10 è lo stesso documento.
  const same = issueRef(s, ref, '10');
  assert.match(same.audit.at(-1)!.detail, /Documento emesso in TeamSystem: DDT 10 del 11\/12\/2026 .*confermato dopo la correzione/);
  // Cambiato numero, senza l'uscita salvata il gestionale non sa più che il 10 di B è lo stesso documento: rifiuta (mai un doppione).
  s = issueRef(s, ref, '12');
  rejects(() => issueRef(s, ref, '10'), /^Il DDT 10 del 2026 è già registrato: Market PROVA Bianchi, ordine /);
  check(s);
});

test('documento unico con un ordine annullato: l’altro ordine non prende il numero di una sua uscita di prima', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 4]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 2]]); const b = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: lotId(s, '261204'), quantity: 2, reason: 'dopo' }], confirmPartial: true });
  s = issueIds(s, [a], '5');
  s = dispatch(s, a);
  s = prepare(s, a); s = prepare(s, b);
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a, b], kind: 'DDT' }] });
  const ref = order(s, b).ts!.ref;
  s = issueRef(s, ref, '10');
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'Disdetto (prova)' });
  rejects(() => issueRef(s, ref, '5', { wrongPrevious: true }), /^Il DDT 5 del 2026 è già registrato: Market PROVA Bianchi, ordine /);
  check(s);
});

/** A e B partiti con il documento unico DDT 128. */
function sharedDeparted(): { s: State; a: string; b: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 3]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 3]]); const b = lastOrder(s);
  s = prepare(s, a); s = prepare(s, b);
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a, b], kind: 'DDT' }] });
  s = issueRef(s, order(s, a).ts!.ref, '128');
  s = dispatch(s, a); s = dispatch(s, b);
  return { s, a, b };
}

test('documento unico partito, rif. cliente scritto dopo su B: Correggi documento su A corregge anche B', () => {
  let { s, a, b } = sharedDeparted();
  s = customerRef(s, b, 'PO-PROVA-7');
  s = docFix(s, a, '127', { wrongPrevious: true });
  assert.equal(exits(s, a), '1:127');
  assert.equal(exits(s, b), '1:127');
  assert.match(s.audit.at(-1)!.detail, /«DDT 128 del 11\/12\/2026» non è di questa uscita: torna libero; stesso documento corretto anche per Market PROVA Bianchi \(ordine [0-9A-F]{8}, uscita 1\)\./);
  assert.deepEqual(s.docIndex!['D|2026'], ['127']);
  check(s);
});

test('documento unico, A partito e B ancora pronto con il rif. cliente scritto dopo: Correggi documento cambia anche il passaggio di B', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 3]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 3]]); const b = lastOrder(s);
  s = prepare(s, a); s = prepare(s, b);
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a, b], kind: 'DDT' }] });
  s = issueRef(s, order(s, a).ts!.ref, '128');
  s = dispatch(s, a);
  s = customerRef(s, b, 'PO-PROVA-9');
  s = docFix(s, a, '127', { wrongPrevious: true });
  assert.equal(order(s, b).ts!.number, '127');
  s = dispatch(s, b);
  assert.equal(exits(s, b), '1:127');
  check(s);
});

for (const who of ['B', 'A'] as const) test(`voce «annullato»: annullo il passaggio di A+B (DDT 10), poi parte solo ${who} con il DDT 10: non annullarlo`, () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 2]]); const b = lastOrder(s);
  s = emitted(s, [a, b], '10');
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Annullato (prova)' });
  const x = who === 'B' ? b : a;
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [x], kind: 'DDT' }] });
  s = issueIds(s, [x], '10');
  s = dispatch(s, x);
  // Giro 3: il passaggio annullato era di A e B; parte solo x, quindi la merce dell'altro ordine va tolta dal documento.
  assert.deepEqual(annulled(s), [`Passaggio a TeamSystem annullato dopo l’emissione: ${KEEP_10(x, x === a ? b : a)}`]);
  check(s);
});

test('voce «annullato»: annullo il passaggio di A+B, poi B da solo con lo stesso DDT e Annulla tutto: una voce sola', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 2]]); const b = lastOrder(s);
  s = emitted(s, [a, b], '10');
  s = act(s, { type: 'ts.cancel', orderIds: [a], reason: 'Annullato (prova)' });
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [b], kind: 'DDT' }] });
  s = issueIds(s, [b], '10');
  s = act(s, { type: 'order.cancel', orderId: b, reason: 'Disdetto (prova)' });
  assert.deepEqual(annulled(s), [`Ordine annullato dopo l’emissione: annulla in TeamSystem il DDT 10 del 11/12/2026 di Market PROVA Bianchi (ordini ${S(a)}, ${S(b)}).`]);
  check(s);
});

test('validateState: chiavi di docWhere nella forma «D|AAAA|numero» e tipo delle voci «Da correggere»', () => {
  const s = check(sharedDeparted().s);
  const bad = (change: (x: State) => void, message: RegExp) => { const x = structuredClone(s); change(x); assert.throws(() => validateState(x), message); };
  bad(x => { x.docWhere = { pippo: 'era sull’uscita 1 di PROVA' }; }, /numeri dei documenti/);
  bad(x => { x.docWhere = { [`D|2026|${'1'.repeat(100_000)}`]: 'era sull’uscita 1 di PROVA' }; }, /numeri dei documenti/);
  bad(x => { x.tsFixes = [{ id: 'f1', at: '2026-12-11T09:00:00.000Z', kind: 'pippo' as never, text: 'PROVA' }]; }, /da correggere in TeamSystem/);
  bad(x => { (x.orders.find(o => o.ts) ?? x.orders[0]).ts = { n: 1, ref: 'PC PROVA-1', kind: 'DDT', departed: 'x' as never }; }, /documento in TeamSystem di un ordine/);
  const ok = structuredClone(s); ok.docWhere = { 'D|2026|128': 'era sull’uscita 1 di PROVA', 'F|2025|7/A': 'era di PROVA' };
  ok.tsFixes = [{ id: 'f1', at: '2026-12-11T09:00:00.000Z', kind: 'spostato', text: 'PROVA' }];
  validateState(ok);
});

/** Generatore con seme fisso (mulberry32), uno per sequenza: una differenza resta nella sua sequenza. */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/**
 * 300 sequenze a caso (seme 20261219, 30 passi): quelle del collaudo 8 (seme 20261218) con in più il rif. ordine del
 * cliente scritto o tolto e «Annulla tutto». Dopo ogni passo accettato:
 * - un numero mai su due documenti diversi (un documento = il passaggio con cui è partito o la sua correzione);
 * - un documento corretto non resta col numero di prima su nessuna uscita o passaggio dello stesso documento;
 * - nessuna voce «annullato» dice di annullare un documento con cui è partita della merce.
 */
test('300 sequenze a caso con rif. cliente e Annulla tutto (seme 20261219): nessun doppione, nessun documento con due numeri, voci vere', () => {
  const SEED = 20261219; const KEY = 'D|2026';
  let s0 = base(); const ids: string[] = []; const lot: Record<string, string> = {};
  for (const [c, l] of [['8101', '261204'], ['8101', '261205'], ['8102', '261206'], ['8103', '261207']] as const) {
    s0 = newOrder(s0, c, [[l, 6]]); const id = lastOrder(s0); ids.push(id); lot[id] = lotId(s0, l);
  }
  let s1 = s0;
  for (const id of ids.slice(0, 2)) s1 = act(s1, { type: 'order.prepare', orderId: id, lines: [{ lotId: lot[id], quantity: 2, reason: 'dopo' }], confirmPartial: true });
  s1 = act(s1, { type: 'ts.send', groups: [{ orderIds: ids.slice(0, 2), kind: 'DDT' }] });
  s1 = act(s1, { type: 'ts.issue', entries: [{ ref: order(s1, ids[0]).ts!.ref, number: '1', date: TODAY }], source: 'mano' });
  const problems: string[] = []; const kinds: Record<string, number> = {}; const seen: Record<string, number> = {};
  for (let run = 0; run < 300; run++) {
    const r = rng(SEED + run); const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
    let s = run % 2 ? s1 : s0; const ident = new Map<string, string>(); const history: string[] = [];
    const bad = (text: string) => { const kind = text.replace(/\d+/g, '#').slice(0, 40); kinds[kind] = (kinds[kind] ?? 0) + 1; if (problems.length < 5) problems.push(`sequenza ${run}: ${text}\n  ${history.slice(-8).join('\n  ')}`); };
    for (let step = 0; step < 30; step++) {
      const o = order(s, r() < 0.6 ? ids[Math.floor(r() * 2)] : pick(ids)); let num = String(1 + Math.floor(r() * 6));
      const onExits = s.orders.flatMap(x => x.documents.map(d => d.doc?.number ?? '')).filter(Boolean);
      if (r() < 0.35 && onExits.length) num = pick(onExits);
      const wp = r() < 0.4 ? true : r() < 0.5 ? undefined : false; const reuse = r() < 0.5; const roll = r(); const extra = r(); const other = pick(ids);
      const flags = { ...(wp !== undefined ? { wrongPrevious: wp } : {}), ...(reuse ? { reuse: true } : {}) };
      const exitsOf = [...new Set(o.documents.map(d => d.n!))];
      let label = ''; let run1: () => State;
      if (roll < 0.14) { label = 'pronto'; run1 = () => act(s, extra < 0.5 ? { type: 'order.prepare', orderId: o.id } : { type: 'order.prepare', orderId: o.id, lines: [{ lotId: lot[o.id], quantity: 1, reason: 'dopo' }], confirmPartial: true }); }
      else if (roll < 0.25) { label = 'passaggio'; const pair = ids.slice(0, 2).includes(o.id) && extra < 0.85 && ids.slice(0, 2).every(id => order(s, id).status === 'prepared'); run1 = () => act(s, { type: 'ts.send', groups: [{ orderIds: pair ? ids.slice(0, 2) : [o.id], kind: 'DDT' }] }); }
      else if (roll < 0.43) {
        label = 'emesso';
        const one = (x: typeof o, n: string) => ({ ...(x.ts ? { ref: x.ts.ref } : { orderIds: [x.id] }), kind: 'DDT' as const, number: n, date: TODAY, ...flags });
        const entries = [one(o, num)]; const x = order(s, other);
        if (extra < 0.25 && x.id !== o.id && x.ts && x.ts.ref !== o.ts?.ref) entries.push(one(x, String(1 + Math.floor(extra * 24))));
        run1 = () => act(s, { type: 'ts.issue', entries, source: entries.length > 1 ? 'xml' : 'mano' });
      }
      else if (roll < 0.50) { label = 'annulla pronto'; run1 = () => act(s, { type: 'order.unprepare', orderId: o.id, reason: 'Rifatto (prova)' }); }
      else if (roll < 0.56) { label = 'annulla passaggio'; run1 = () => act(s, { type: 'ts.cancel', orderIds: [o.id], reason: 'Annullato (prova)' }); }
      else if (roll < 0.59) { label = 'annulla tutto'; run1 = () => act(s, { type: 'order.cancel', orderId: o.id, reason: 'Disdetto (prova)' }); }
      else if (roll < 0.66) { label = 'rif. cliente'; run1 = () => act(s, { type: 'order.customerRef', orderId: o.id, number: extra < 0.2 ? '' : `PO-PROVA-${Math.floor(extra * 3)}`, date: TODAY }); }
      else if (roll < 0.80) { label = 'partenza'; const ready = ids.filter(id => order(s, id).status === 'prepared' && order(s, id).ts?.number); const who = ready.length && extra < 0.8 ? ready[Math.floor(extra / 0.8 * ready.length)] : o.id; run1 = () => dispatch(s, who); }
      else { if (!exitsOf.length) continue; label = 'correggi'; const n = exitsOf[Math.floor(extra * exitsOf.length)]; run1 = () => act(s, { type: 'order.docFix', orderId: o.id, n, doc: { kind: 'DDT', number: num, date: TODAY }, reason: 'Correzione (prova)', responsible: 'Ufficio PROVA', ...flags }); }
      const before = s; let next: State | undefined; let err = '';
      try { next = run1(); } catch (e) { err = (e as Error).message; }
      history.push(`${label} ${o.id.slice(0, 8)} n.${num} ${JSON.stringify(flags)} → ${next ? 'ok' : err.slice(0, 120)}`);
      if (!next) continue;
      seen[label] = (seen[label] ?? 0) + 1; s = next;
      const changed: string[] = [];
      for (const x of s.orders) for (const d of x.documents) {
        const k = `${x.id}|${d.n}`; const was = before.orders.find(y => y.id === x.id)?.documents.find(y => y.n === d.n);
        if (!was) ident.set(k, before.orders.find(y => y.id === x.id)?.ts?.ref ?? `libero:${k}`);
        else if (was.doc?.number !== d.doc?.number) changed.push(k);
      }
      if (label === 'correggi') {
        const oldIdent = ident.get(changed[0]); const [cid, cn] = changed[0].split('|');
        const oldNumber = before.orders.find(y => y.id === cid)!.documents.find(d => String(d.n) === cn)!.doc?.number;
        const pending = s.orders.find(x => x.ts && before.orders.find(y => y.id === x.id)?.ts?.number !== x.ts?.number);
        for (const k of changed) ident.set(k, pending?.ts?.ref ?? `fix:${changed[0]}`);
        for (const x of s.orders) {
          for (const d of x.documents) if (oldNumber && d.doc?.number === oldNumber && ident.get(`${x.id}|${d.n}`) === oldIdent) bad(`documento corretto rimasto anche col DDT ${oldNumber} (${x.id.slice(0, 8)} uscita ${d.n})`);
          if (oldNumber && x.ts?.ref === oldIdent && x.ts?.number === oldNumber) bad(`documento corretto rimasto col DDT ${oldNumber} sul passaggio di ${x.id.slice(0, 8)}`);
        }
      }
      const held = new Map<string, Set<string>>();
      const hold = (n: string, who: string) => { if (!held.has(n)) held.set(n, new Set()); held.get(n)!.add(who); };
      const onExit = new Set<string>();
      for (const x of s.orders) {
        for (const d of x.documents) if (d.doc?.number) { hold(d.doc.number, ident.get(`${x.id}|${d.n}`)!); onExit.add(d.doc.number); }
        if (x.ts?.number && x.ts.date) hold(x.ts.number, x.ts.ref);
      }
      const index = new Set(s.docIndex?.[KEY] ?? []);
      for (const [n, who] of held) {
        if (who.size > 1) bad(`DDT ${n} su due documenti diversi: ${[...who].join(' + ')}`);
        if (!index.has(n)) bad(`DDT ${n} tenuto ma fuori dall’indice`);
      }
      for (const f of s.tsFixes ?? []) {
        const m = f.kind === 'annullato' ? /: annulla in TeamSystem il DDT (\d+) del [0-9/]+ di /.exec(f.text) : null;
        if (m && onExit.has(m[1])) bad(`voce «annulla il DDT ${m[1]}» ma con il DDT ${m[1]} è partita della merce`);
      }
      if (step % 10 === 9) { try { check(s); } catch (e) { bad((e as Error).message); } }
    }
  }
  assert.deepEqual({ kinds, problems }, { kinds: {}, problems: [] });
  for (const label of ['pronto', 'passaggio', 'emesso', 'annulla pronto', 'annulla passaggio', 'annulla tutto', 'rif. cliente', 'partenza', 'correggi']) assert.ok((seen[label] ?? 0) > 20, `casi vari: ${JSON.stringify(seen)}`);
});
