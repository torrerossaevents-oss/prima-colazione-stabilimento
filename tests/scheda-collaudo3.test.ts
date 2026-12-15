/**
 * Collaudo 3 della scheda TeamSystem (14/12/2026). Solo dati «PROVA».
 * 1. Documento sostituito anche quando cambia solo il tipo o l'anno (FA 9101 → DDT 9101): la casella «Il numero era
 *    sbagliato, in TeamSystem non esiste», dal 14/12 sera «Il numero di prima non è di questo ordine…») compare (docReplaces, la stessa regola di ts.issue) e libera il numero di prima.
 * 2. «Lotto preso diverso» per una parte della riga spuntata: il segno resta finché non si dice che il resto è davvero del
 *    lotto scritto (restSame) o non si cambia anche il resto.
 * 3. «Correggi documento» dopo la partenza: il numero di prima torna libero solo con la stessa casella (wrongPrevious).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { docReplaces, type DocKind, type State } from '../lib/domain.ts';
import { fixAction } from '../lib/dispatch-input.ts';
import { tsMancanze } from '../lib/ts-mancanze.ts';
import { act, base, check, dispatch, emitted, lastOrder, lotId, newOrder, order, rejects, TODAY } from './helpers/carichi-prova.ts';

const issueOn = (s: State, id: string, kind: DocKind, number: string, wrongPrevious?: boolean, date = TODAY, now?: string) =>
  act(s, { type: 'ts.issue', entries: [{ orderIds: [id], kind, number, date, ...(wrongPrevious !== undefined ? { wrongPrevious } : {}) }], source: 'mano' }, now);
const fields = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });

test('docReplaces: sostituisce se cambia il numero, il tipo o l’anno; non se cambia solo il giorno', () => {
  const prev = { kind: 'FA' as const, number: '9101', date: TODAY };
  assert.equal(docReplaces(undefined, 'DDT', '9101', TODAY), false, 'niente di salvato');
  assert.equal(docReplaces(prev, 'FA', '9101', TODAY), false, 'stesso documento: conferma');
  assert.equal(docReplaces(prev, 'FA', '09101', '2026-12-01'), false, 'stesso anno, altro giorno, «09101» = «9101»');
  assert.equal(docReplaces(prev, 'DDT', '9101', TODAY), true, 'cambia solo il tipo');
  assert.equal(docReplaces(prev, 'FA', '9101', '2025-12-30'), true, 'cambia l’anno');
  assert.equal(docReplaces(prev, 'FA', '9102', TODAY), true, 'cambia il numero');
  assert.equal(docReplaces(prev, 'FA', 'abc', TODAY), false, 'numero non valido: ancora niente da chiedere');
  assert.equal(docReplaces(prev, 'FA', '9102', ''), true, 'data ancora vuota: conta il numero');
});

test('R5: fattura 9101 corretta in DDT 9101 con «era sbagliato»: la fattura 9101 torna libera per l’ordine dopo', () => {
  // Unione finale: con lo scarico automatico (F6) la fattura scaricherebbe subito l'ordine di chi ritira; qui si prova il
  // numero sostituito con ts.issue, quindi scarico a mano (dopo lo scarico il numero si cambia con order.docFix, più sotto).
  let s = act(base(), { type: 'carichi.update', settings: { manualUnload: true } });
  s = newOrder(s, '8103', [['261204', 5]]); const a = lastOrder(s);
  s = newOrder(s, '8103', [['261205', 5]]); const b = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: a }); s = act(s, { type: 'order.prepare', orderId: b });
  s = issueOn(s, a, 'FA', '9101');
  // Senza casella: la fattura 9101 era vera, resta usata.
  const kept = issueOn(s, a, 'DDT', '9101');
  assert.deepEqual(kept.docIndex, { 'F|2026': ['9101'], 'D|2026': ['9101'] });
  // Revisione del reparto (S1): il rifiuto dice dove era la fattura e chiede la conferma esplicita.
  rejects(() => issueOn(kept, b, 'FA', '9101'), /^La fattura accompagnatoria 9101 del 2026 è fra i numeri già usati: era di Forno PROVA Verdi \(ordine [0-9A-F]{8}\), sostituita l’11\/12\/2026 con «DDT 9101 del 11\/12\/2026»\. Nessun documento del gestionale lo usa adesso\. Se è davvero di questo ordine, conferma «Sì, la fattura accompagnatoria 9101 è di questo ordine: usala qui»\.$/);
  // Con la casella: torna libera e la vera fattura 9101 si registra sull'altro ordine.
  s = issueOn(s, a, 'DDT', '9101', true);
  assert.deepEqual(s.docIndex, { 'D|2026': ['9101'] });
  assert.match(s.audit.at(-1)!.detail, / · sostituisce Fattura accompagnatoria 9101 del 11\/12\/2026, non è di questo ordine: torna libero\.$/);
  s = issueOn(s, b, 'FA', '9101');
  assert.equal(order(s, b).ts!.number, '9101');
  check(s);
});

/** Ordine per chi ritira con 00215 ×3 dal lotto 261204, riga spuntata «ha preso un altro lotto». */
function marked(): { s: State; id: string } {
  let s = base(); s = newOrder(s, '8103', [['261204', 3]]); const id = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotId(s, '261204'), quantity: 3, altLot: true }] });
  return { s, id };
}
const swap = (s: State, id: string, quantity: number, extra: Record<string, unknown> = {}) =>
  act(s, { type: 'order.swapLot', orderId: id, fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261205'), quantity, reason: 'Preso il lotto davanti (prova)', ...extra } as never);
const pending = (s: State, id: string) => tsMancanze(s, [id]).filter(m => m.dove.kind === 'lottoPreso').map(m => m.testo);

test('R3: cambio di 1 cartone su 3 senza conferma del resto: la riga resta «Manca il lotto preso davvero»', () => {
  const { s: start, id } = marked();
  const s = swap(start, id, 1);
  assert.deepEqual(order(s, id).prepared!.lines.map(l => [l.quantity, l.altLot ?? false]), [[2, true], [1, false]]);
  assert.deepEqual(pending(s, id), ['Manca il lotto preso davvero al posto del lotto 261204 (00123)']);
  assert.match(s.audit.at(-1)!.detail, /Il resto del lotto 261204 \(2 CRT\) resta da confermare: registra anche quello\.$/);
  // Il resto cambiato anche lui: il segno sparisce.
  const all = swap(s, id, 2);
  assert.deepEqual(pending(all, id), []);
  check(s); check(all);
});

test('R3: cambio di 1 su 3 con «il resto è davvero del lotto scritto»: il segno sparisce', () => {
  const { s: start, id } = marked();
  const s = swap(start, id, 1, { restSame: true });
  assert.deepEqual(order(s, id).prepared!.lines.map(l => [l.quantity, l.altLot ?? false]), [[2, false], [1, false]]);
  assert.deepEqual(pending(s, id), []);
  assert.match(s.audit.at(-1)!.detail, /Il resto \(2 CRT\) è davvero del lotto 261204\.$/);
  // Cambio di tutta la riga: nessuna domanda, il segno sparisce come prima.
  assert.deepEqual(pending(swap(start, id, 3), id), []);
  rejects(() => swap(start, id, 1, { restSame: 'si' }), 'Lotto preso diverso non valido.');
  check(s);
});

test('order.docFix: il numero di prima resta usato; torna libero solo con «Il numero di prima non è di questo ordine»', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]]); const b = lastOrder(s);
  s = emitted(s, [a], '128'); s = dispatch(s, a);
  s = act(s, { type: 'order.prepare', orderId: b });
  const fix = (extra: Record<string, unknown>) => act(s, { type: 'order.docFix', orderId: a, n: 1, doc: { kind: 'DDT', number: '131', date: TODAY }, reason: 'Numero battuto male (prova)', responsible: 'Ufficio PROVA', ...extra } as never);
  const kept = fix({});
  assert.deepEqual(kept.docIndex, { 'D|2026': ['128', '131'] }, 'il 128 resta fra i numeri usati');
  assert.match(kept.audit.at(-1)!.detail, /a «DDT 131 del 11\/12\/2026»; «DDT 128 del 11\/12\/2026» resta fra i numeri usati\. Motivo/);
  rejects(() => issueOn(kept, b, 'DDT', '128'), /^Il DDT 128 del 2026 è fra i numeri già usati: era sull’uscita 1 di Market PROVA Bianchi, corretta l’11\/12\/2026 in «DDT 131 del 11\/12\/2026»\./);
  const freed = fix({ wrongPrevious: true });
  assert.deepEqual(freed.docIndex, { 'D|2026': ['131'] }, 'il 128 sbagliato torna libero');
  assert.match(freed.audit.at(-1)!.detail, /a «DDT 131 del 11\/12\/2026»; «DDT 128 del 11\/12\/2026» non è di questa uscita: torna libero\. Motivo/);
  assert.equal(order(issueOn(freed, b, 'DDT', '128'), b).ts!.number, '128');
  rejects(() => fix({ wrongPrevious: 'si' }), 'Correzione del documento non valida.');
  check(kept); check(freed);
});

test('fixAction: le caselle «era sbagliato» e «il resto è del lotto scritto» arrivano al dominio solo se spuntate', () => {
  const { s, id } = marked();
  const yes = fixAction('swaplot', fields({ fromLotId: 'x', toLotId: 'y', quantity: '1', reason: 'r', restSame: 'si' }), id, s);
  const no = fixAction('swaplot', fields({ fromLotId: 'x', toLotId: 'y', quantity: '1', reason: 'r' }), id, s);
  assert.ok('action' in yes && 'action' in no);
  assert.equal((yes.action as { restSame?: boolean }).restSame, true); assert.equal('restSame' in no.action, false);
  const fy = fixAction('docfix', fields({ exit: '1', kind: 'DDT', number: '131', date: TODAY, reason: 'r', responsible: 'p', wrongPrevious: 'si' }), id, s);
  const fn = fixAction('docfix', fields({ exit: '1', kind: 'DDT', number: '131', date: TODAY, reason: 'r', responsible: 'p' }), id, s);
  assert.ok('action' in fy && 'action' in fn);
  assert.equal((fy.action as { wrongPrevious?: boolean }).wrongPrevious, true); assert.equal('wrongPrevious' in fn.action, false);
});

/** Generatore con seme fisso (mulberry32). */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('300 sequenze a caso (seme 20261215) con tipo, numero e anno: la casella compare quando ts.issue sostituisce, e i numeri usati seguono il modello', () => {
  const start = (() => {
    // Unione finale: scarico a mano, così ts.issue lascia gli ordini pronti e il modello dei numeri resta quello della scheda.
    let s = act(base(), { type: 'carichi.update', settings: { manualUnload: true } }); const ids: string[] = [];
    for (const [code, lot] of [['8101', '261204'], ['8103', '261205'], ['8102', '261206']] as const) { s = newOrder(s, code, [[lot, 2]]); ids.push(lastOrder(s)); s = act(s, { type: 'order.prepare', orderId: lastOrder(s) }); }
    return { s, ids };
  })();
  const r = rng(20261215); let steps = 0; let replaced = 0; let freed = 0;
  // Si registra il 10/01/2027: le date possibili cadono in due anni (cambio d'anno = altro documento).
  const now = '2027-01-10T09:00:00.000Z'; const days = ['2027-01-10', '2027-01-02', '2026-12-20'];
  for (let k = 0; k < 300; k++) {
    let s = start.s; const held = new Map<string, { kind: DocKind; number: string; date: string }>(); const used = new Set<string>();
    const keyOf = (d: { kind: DocKind; number: string; date: string }) => `${d.kind === 'DDT' ? 'D' : 'F'}|${d.date.slice(0, 4)}|${d.number}`;
    for (let step = 0; step < 8; step++) {
      const id = start.ids[Math.floor(r() * 3)]; const kind: DocKind = r() < 0.5 ? 'DDT' : 'FA';
      const number = String(1 + Math.floor(r() * 3)); const date = days[Math.floor(r() * 3)]; const roll = r();
      const wrongPrevious = roll < 0.4 ? undefined : roll < 0.75;
      const prev = held.get(id); const next = { kind, number, date }; const key = keyOf(next);
      const expectOk = (prev !== undefined && keyOf(prev) === key) || !used.has(key);
      const asks = docReplaces(prev, kind, number, date);
      let after: State | undefined;
      try { after = issueOn(s, id, kind, number, wrongPrevious, date, now); } catch { after = undefined; }
      steps++;
      const where = `sequenza ${k}, passo ${step}: ${kind} ${number} del ${date}, prima ${prev ? keyOf(prev) : '—'}, conferma ${String(wrongPrevious)}`;
      assert.equal(Boolean(after), expectOk, where);
      if (!after) continue;
      s = after;
      // La casella compare esattamente quando il dominio scrive «sostituisce».
      assert.equal(asks, /· sostituisce /.test(s.audit.at(-1)!.detail), `${where}: casella`);
      if (asks) replaced++;
      held.set(id, next); used.add(key);
      if (asks && wrongPrevious === true && ![...held.values()].some(d => keyOf(d) === keyOf(prev!))) { used.delete(keyOf(prev!)); freed++; }
      const index = Object.entries(s.docIndex ?? {}).flatMap(([series, list]) => list.map(n => `${series}|${n}`)).sort();
      assert.deepEqual(index, [...used].sort(), `${where}: numeri usati`);
    }
    if (k < 5) check(s);
  }
  assert.ok(steps >= 2400 && replaced > 300 && freed > 50, `casi vari: ${steps} passi, ${replaced} sostituzioni, ${freed} liberati`);
});
