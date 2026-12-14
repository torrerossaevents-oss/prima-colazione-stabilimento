/**
 * Numero del documento sostituito con «ts.issue» (collaudo finale della scheda TeamSystem, 14/12/2026). Il numero di prima
 * torna libero solo se chi scrive conferma «Il numero era sbagliato, in TeamSystem non esiste» (wrongPrevious sull'entrata,
 * nessun campo nuovo nello stato); altrimenti era un documento vero e resta fra i numeri usati, così il doppione è
 * rifiutato. Prove: le porte una per una, poi 300 sequenze a caso con seme fisso confrontate con un modello. Solo «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State } from '../lib/domain.ts';
import { act, base, check, lastOrder, newOrder, order, rejects, TODAY } from './helpers/carichi-prova.ts';

type Entry = { number: string; wrongPrevious?: boolean };
const issueOn = (s: State, id: string, e: Entry) => act(s, { type: 'ts.issue', entries: [{ orderIds: [id], number: e.number, date: TODAY, ...(e.wrongPrevious !== undefined ? { wrongPrevious: e.wrongPrevious } : {}) }], source: 'mano' });
const DOPPIONE = /^Il DDT 128 del 2026 è già registrato/;

/** Due ordini pronti per chi riceve la consegna (Market e Bar PROVA): il primo con il DDT 128. */
function twoOrders(): { s: State; a: string; b: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 5]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261205', 5]]); const b = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: a }); s = act(s, { type: 'order.prepare', orderId: b });
  s = issueOn(s, a, { number: '128' });
  return { s, a, b };
}

test('sostituito senza conferma: il 128 era vero, resta usato e il doppione è rifiutato', () => {
  let { s, a, b } = twoOrders();
  s = issueOn(s, a, { number: '131' });
  assert.equal(order(s, a).ts!.number, '131');
  assert.deepEqual(s.docIndex!['D|2026'], ['128', '131'], 'il 128 resta fra i numeri usati');
  // Flusso completo (F6): ts.issue prova anche lo scarico; questi pronti non hanno il mezzo nelle pedane confermate.
  assert.match(s.audit.at(-1)!.detail, / · sostituisce DDT 128 del 11\/12\/2026, che resta fra i numeri usati\. Scarico non fatto per Market PROVA Bianchi: Manca il mezzo nelle pedane confermate: registra la partenza scegliendo il mezzo\.$/);
  rejects(() => issueOn(s, b, { number: '128' }), DOPPIONE);
  // Anche tornare al 128 sullo stesso ordine vuole la conferma che il 131 era sbagliato: il 128 è ancora usato.
  rejects(() => issueOn(s, a, { number: '128' }), DOPPIONE);
  check(s);
});

test('sostituito con «il numero era sbagliato, in TeamSystem non esiste»: il 128 torna libero', () => {
  let { s, a, b } = twoOrders();
  s = issueOn(s, a, { number: '131', wrongPrevious: true });
  assert.deepEqual(s.docIndex!['D|2026'], ['131'], 'il numero sbagliato torna libero');
  assert.match(s.audit.at(-1)!.detail, / · sostituisce DDT 128 del 11\/12\/2026, scritto sbagliato: torna libero\. Scarico non fatto per Market PROVA Bianchi: Manca il mezzo nelle pedane confermate: registra la partenza scegliendo il mezzo\.$/);
  s = issueOn(s, b, { number: '128' });
  assert.equal(order(s, b).ts!.number, '128', 'il vero DDT 128, dopo, si registra');
  check(s);
});

test('stesso numero (conferma dopo un cambio del pronto) o numero tenuto da un altro documento: la conferma non cambia niente', () => {
  let { s, a } = twoOrders();
  s = issueOn(s, a, { number: '128', wrongPrevious: true });
  assert.deepEqual(s.docIndex!['D|2026'], ['128'], 'la conferma dello stesso numero non libera niente');
  assert.doesNotMatch(s.audit.at(-1)!.detail, /torna libero|resta fra i numeri usati/);
  // La conferma accetta solo sì/no.
  rejects(() => act(s, { type: 'ts.issue', entries: [{ orderIds: [a], number: '131', date: TODAY, wrongPrevious: 'si' as never }], source: 'mano' }), 'Documenti emessi non validi.');
});

/** Generatore con seme fisso (mulberry32): le stesse sequenze a ogni giro. */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('300 sequenze a caso (seme 20261214): accettato o rifiutato sempre come dice il modello dei numeri usati', () => {
  // Tre ordini con il DDT (consegniamo noi): stessa serie di numeri.
  const start = (() => {
    let s = base(); const ids: string[] = [];
    for (const [code, lot] of [['8101', '261204'], ['8102', '261205'], ['8101', '261206']] as const) { s = newOrder(s, code, [[lot, 2]]); ids.push(lastOrder(s)); s = act(s, { type: 'order.prepare', orderId: lastOrder(s) }); }
    return { s, ids };
  })();
  const r = rng(20261214); let steps = 0; let accepted = 0; let freed = 0;
  for (let k = 0; k < 300; k++) {
    let s = start.s; const held = new Map<string, string>(); const used = new Set<string>();
    for (let step = 0; step < 8; step++) {
      const id = start.ids[Math.floor(r() * 3)]; const number = String(1 + Math.floor(r() * 5)); const roll = r();
      const prev = held.get(id);
      if (roll < 0.1 && prev) {
        // Annulla il passaggio dopo l'emissione: il numero esce dall'indice (regola che c'era già, ts.cancel).
        s = act(s, { type: 'ts.cancel', orderIds: [id], reason: 'Rifatto in TeamSystem (prova)' }); held.delete(id);
        if (![...held.values()].includes(prev)) used.delete(prev);
        continue;
      }
      const wrongPrevious = roll < 0.55 ? undefined : roll < 0.8;
      const expectOk = number === prev || !used.has(number);
      let next: State | undefined;
      try { next = issueOn(s, id, { number, ...(wrongPrevious !== undefined ? { wrongPrevious } : {}) }); } catch { next = undefined; }
      steps++;
      assert.equal(Boolean(next), expectOk, `sequenza ${k}, passo ${step}: ordine ${id.slice(0, 8)}, numero ${number}, prima ${prev ?? '—'}, conferma ${String(wrongPrevious)}, usati ${[...used].join(',')}`);
      if (!next) continue;
      s = next; accepted++; held.set(id, number); used.add(number);
      if (prev && prev !== number && wrongPrevious === true && ![...held.values()].includes(prev)) { used.delete(prev); freed++; }
      assert.deepEqual([...(s.docIndex?.['D|2026'] ?? [])].sort(), [...used].sort(), `sequenza ${k}, passo ${step}: indice dei numeri`);
    }
    validateLater.push(s);
  }
  for (const s of validateLater.splice(0, 5)) check(s);
  assert.ok(steps >= 2000 && accepted > 300 && freed > 20, `casi vari: ${steps} passi, ${accepted} accettati, ${freed} liberati`);
});
const validateLater: State[] = [];
