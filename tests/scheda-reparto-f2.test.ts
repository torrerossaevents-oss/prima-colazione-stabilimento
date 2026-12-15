/**
 * Revisione del reparto sulla testa a43d4ec (15/12/2026), F2: Market PROVA Bianchi, ordine A, DDT 10 emesso, «Annulla pronto»
 * (nasce la voce «annullato» con il fatto), «Conferma il carico» di nuovo e ts.issue con il numero 11 spuntando «Il numero di prima
 * non è di questo ordine» (wrongPrevious). Prima la voce diceva «annulla in TeamSystem il DDT 10 … di Market PROVA Bianchi»,
 * uguale con o senza casella. Decisione del capo-squadra: la casella segna nel fatto `ann.notOurs` (solo se il numero
 * dichiarato non nostro è proprio quello della voce e l'ordine è fra quelli della voce) e la voce dice di controllare di chi
 * è il documento prima di annullarlo. Vale anche per «Correggi documento» (order.docFix) con la casella. Se il numero torna
 * a un ordine della voce (registrato di nuovo o ripreso con «usalo qui»), il segno cade e valgono di nuovo i casi normali.
 * Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State, TsFix } from '../lib/domain.ts';
import { validateState } from '../lib/domain.ts';
import { act, base, check, dispatch, emitted, lastOrder, newOrder, order, prepare, send, TODAY } from './helpers/carichi-prova.ts';

const S = (id: string) => id.slice(0, 8).toUpperCase();
const B = 'Market PROVA Bianchi';
const annulled = (s: State) => (s.tsFixes ?? []).filter(f => f.kind === 'annullato');
const texts = (s: State) => annulled(s).map(f => f.text);
const issueTo = (s: State, id: string, number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'ts.issue', entries: [{ ref: order(s, id).ts!.ref, kind: 'DDT', number, date: TODAY, ...extra }], source: 'mano' });
const docFix = (s: State, id: string, number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.docFix', orderId: id, n: 1, doc: { kind: 'DDT', number, date: TODAY }, reason: 'Numero sbagliato (prova)', responsible: 'Ufficio PROVA', ...extra });
const unprepare = (s: State, id: string) => act(s, { type: 'order.unprepare', orderId: id, reason: 'Annullato il pronto (prova)' });

const annulla = (a: string, how = 'Pronto annullato') => `${how} dopo l’emissione: annulla in TeamSystem il DDT 10 del 11/12/2026 di ${B} (ordine ${S(a)}).`;
const nonNostro = (a: string, how = 'Pronto annullato') => `${how} dopo l’emissione: il DDT 10 del 11/12/2026 non era dell’ordine ${S(a)} di ${B} (lo ha detto l’amministrazione correggendo il numero): in TeamSystem controlla di chi è prima di annullarlo.`;

/** Ordine A di Bianchi, DDT 10 emesso, «Annulla pronto», «Conferma il carico» di nuovo: la voce c'è, il passaggio tiene ancora il 10. */
function annullatoEPronto() {
  let s = base();
  s = newOrder(s, '8101', [['261204', 2]]); const a = lastOrder(s);
  s = emitted(s, [a], '10');
  s = unprepare(s, a);
  assert.equal(annulled(s).length, 1);
  s = prepare(s, a);
  return { s, a };
}

/** Come sopra, poi il 10 confermato e partito: l'uscita 1 ha il DDT 10 e la voce dice «vale ancora». */
function partitoCol10() {
  let { s, a } = annullatoEPronto();
  s = issueTo(s, a, '10'); s = dispatch(s, a);
  assert.match(texts(s)[0], /vale ancora per l’ordine .* \(già partito\): non annullarlo in TeamSystem\./);
  return { s, a };
}

test('F2, ts.issue con la casella: la voce non ordina più di annullare il DDT 10 per Bianchi, dice di controllare di chi è', () => {
  let { s, a } = annullatoEPronto();
  s = issueTo(s, a, '11', { wrongPrevious: true }); check(s);
  assert.deepEqual(texts(s), [nonNostro(a)]);
  assert.equal(annulled(s)[0].ann?.notOurs, true);
  assert.equal(annulled(s)[0].ann?.number, '10');
});

test('F2, ts.issue senza la casella: la voce resta «annulla in TeamSystem il DDT 10» e il fatto non ha il segno', () => {
  let { s, a } = annullatoEPronto();
  s = issueTo(s, a, '11'); check(s);
  assert.deepEqual(texts(s), [annulla(a)]);
  assert.equal(annulled(s)[0].ann?.notOurs, undefined);
});

test('F2, Correggi documento con la casella: l’uscita passa dal DDT 10 all’11 e la voce dice di controllare di chi è il 10', () => {
  let { s, a } = partitoCol10();
  s = docFix(s, a, '11', { wrongPrevious: true }); check(s);
  assert.deepEqual(texts(s), [nonNostro(a)]);
  assert.equal(annulled(s)[0].ann?.notOurs, true);
});

test('F2, Correggi documento senza la casella: la voce resta «annulla in TeamSystem il DDT 10»', () => {
  let { s, a } = partitoCol10();
  s = docFix(s, a, '11'); check(s);
  assert.deepEqual(texts(s), [annulla(a)]);
  assert.equal(annulled(s)[0].ann?.notOurs, undefined);
});

test('F2, il numero torna all’ordine (registrato di nuovo): il segno cade e, lasciato senza casella, la voce torna a «annulla»', () => {
  let { s, a } = annullatoEPronto();
  s = issueTo(s, a, '11', { wrongPrevious: true });
  s = issueTo(s, a, '10'); check(s);
  assert.equal(annulled(s)[0].ann?.notOurs, undefined, 'il 10 è di nuovo di quest’ordine');
  assert.match(texts(s)[0], /vale ancora per l’ordine .* \(non ancora partito\): non annullarlo in TeamSystem\./);
  s = issueTo(s, a, '12'); check(s);
  assert.deepEqual(texts(s), [annulla(a)]);
});

test('F2, il numero torna all’uscita (Correggi documento): il segno cade e la voce torna ai casi normali', () => {
  let { s, a } = partitoCol10();
  s = docFix(s, a, '11', { wrongPrevious: true });
  s = docFix(s, a, '10'); check(s);
  assert.equal(annulled(s)[0].ann?.notOurs, undefined);
  assert.match(texts(s)[0], /vale ancora per l’ordine .* \(già partito\): non annullarlo in TeamSystem\./);
  s = docFix(s, a, '12'); check(s);
  assert.deepEqual(texts(s), [annulla(a)]);
});

test('F2, il numero torna con «usalo qui»: Rossi lo prende e lo lascia senza casella, A lo riprende confermando', () => {
  let { s, a } = annullatoEPronto();
  s = issueTo(s, a, '11', { wrongPrevious: true });
  s = newOrder(s, '8102', [['261205', 2]]); const c = lastOrder(s);
  s = emitted(s, [c], '10');
  assert.equal(annulled(s)[0].ann?.notOurs, true, 'un altro cliente col 10 non lo riporta a quest’ordine');
  assert.match(texts(s)[0], /è stato riusato per Bar PROVA Rossi/);
  s = issueTo(s, c, '13'); check(s);
  assert.deepEqual(texts(s), [nonNostro(a)], 'il 10 resta fra i numeri usati ma non è di nessuno: il segno resta');
  s = issueTo(s, a, '10', { reuse: true }); check(s);
  assert.equal(annulled(s)[0].ann?.notOurs, undefined);
  assert.match(texts(s)[0], /vale ancora per l’ordine .* \(non ancora partito\)/);
});

test('F2, la casella di un altro ordine dello stesso cliente non segna la voce di A', () => {
  let { s, a } = annullatoEPronto();
  s = issueTo(s, a, '11', { wrongPrevious: false }); // A lascia il 10 senza casella: resta fra i numeri usati
  s = newOrder(s, '8101', [['261205', 2]]); const c = lastOrder(s);
  s = prepare(s, c); s = send(s, [c]); s = issueTo(s, c, '10', { reuse: true });
  s = issueTo(s, c, '14', { wrongPrevious: true }); check(s);
  assert.equal(annulled(s)[0].ann?.notOurs, undefined, 'C non è nella voce: la voce di A resta «annulla»');
  assert.deepEqual(texts(s), [annulla(a)]);
});

test('F2, validateState: notOurs nel fatto solo come true o assente', () => {
  let { s, a } = annullatoEPronto();
  s = issueTo(s, a, '11', { wrongPrevious: true });
  validateState(s);
  const bad = (v: unknown) => { const x = structuredClone(s); ((x.tsFixes![0] as TsFix).ann as unknown as Record<string, unknown>).notOurs = v; assert.throws(() => validateState(x), /da correggere in TeamSystem/); };
  bad(false); bad('sì'); bad(1); bad(null);
  const x = structuredClone(s); delete (x.tsFixes![0] as TsFix).ann!.notOurs; validateState(x);
});

/** Generatore con seme fisso (mulberry32): le stesse sequenze a ogni giro. */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('F2, prova a caso (seme 20261215, 320 casi): il segno solo se nessun ordine della voce tiene il numero; senza casella mai', () => {
  const r = rng(20261215);
  let marked = 0;
  for (let i = 0; i < 320; i++) {
    let { s, a } = annullatoEPronto();
    let ticked = false;
    for (let step = 0; step < 6; step++) {
      const o = order(s, a); const n = String(10 + Math.floor(r() * 4)); const box = r() < 0.5;
      const pick = r();
      try {
        if (o.status === 'prepared' && o.ts && pick < 0.45) s = issueTo(s, a, n, box ? { wrongPrevious: true } : {});
        else if (o.status === 'prepared' && o.ts?.number && pick < 0.6) s = dispatch(s, a);
        else if (o.documents.length && pick < 0.85) s = docFix(s, a, n, box ? { wrongPrevious: true } : {});
        else if (o.status === 'prepared' && pick < 0.95) s = unprepare(s, a);
        else if (o.status === 'reserved' || o.status === 'partial') s = prepare(s, a);
        else continue;
        if (box) ticked = true;
      } catch { continue; }
      check(s);
      for (const f of annulled(s)) {
        const ann = f.ann!;
        const holds = s.orders.some(x => ann.orders.includes(x.id) && (x.documents.some(d => d.doc?.number === ann.number) || (x.ts?.number === ann.number && x.status !== 'dispatched' && x.status !== 'cancelled')));
        if (ann.notOurs) {
          marked++;
          assert.equal(holds, false, `caso ${i}, passo ${step}: segno su un numero tenuto da un ordine della voce`);
          assert.ok(ticked, `caso ${i}: segno senza casella`);
          assert.doesNotMatch(f.text, /annulla in TeamSystem/);
        }
      }
    }
  }
  assert.ok(marked > 50, `il segno deve comparire in molti casi (${marked})`);
});
