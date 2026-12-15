/**
 * Collaudo 7 e revisore del codice sulla PR #69 (14/12/2026). Ogni prova è stata prima rossa sul commit 71db39f.
 * - docFix e numeri scambiati fra due uscite partite: il numero tolto senza casella resta fra i numeri usati, ma
 *   «Correggi documento» lo può riprendere con la stessa conferma di ts.issue («Sì, il DDT 160 è di questo ordine:
 *   usalo qui», reuse), come promette l'aiuto della casella. Senza conferma il rifiuto la offre.
 * - S3: la deduplica della voce «annullato» guarda anche il numero del documento: un DDT nuovo ha la sua voce.
 * - ts.issue da file con un ordine segnato «ha preso un altro lotto»: il rifiuto dice che nessun documento del file è
 *   stato registrato.
 * Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State } from '../lib/domain.ts';
import { act, base, check, dispatch, emitted, lastOrder, lotId, newOrder, order, rejects, TODAY } from './helpers/carichi-prova.ts';
/**
 * Unione finale: con lo scarico automatico (flusso completo, F6) il documento emesso fa partire subito l'ordine di chi
 * ritira. Le prove che annullano il pronto dopo l'emissione o registrano la partenza a mano partono con lo scarico a mano.
 */
const manualBase = () => act(base(), { type: 'carichi.update', settings: { manualUnload: true } });

const docFix = (s: State, id: string, number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.docFix', orderId: id, n: 1, doc: { kind: 'DDT', number, date: TODAY }, reason: 'Numeri scambiati (prova)', responsible: 'Ufficio PROVA', ...extra });

/** P partita con il DDT 160, Q partita con il DDT 161; poi P corretta in 162 senza casella. */
function twoExits(): { s: State; p: string; q: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 5]]); const p = lastOrder(s);
  s = emitted(s, [p], '160'); s = dispatch(s, p);
  s = newOrder(s, '8102', [['261205', 5]]); const q = lastOrder(s);
  s = emitted(s, [q], '161'); s = dispatch(s, q);
  s = docFix(s, p, '162');
  return { s, p, q };
}

test('docFix: Q da 161 a 160 (tolto da P senza casella) senza conferma è rifiutato e il messaggio offre la conferma', () => {
  const { s, q } = twoExits();
  rejects(() => docFix(s, q, '160'), /^Il DDT 160 del 2026 è fra i numeri già usati: era sull’uscita 1 di Market PROVA Bianchi, corretta l’11\/12\/2026 in «DDT 162 del 11\/12\/2026»\. Nessun documento del gestionale lo usa adesso\. Se è davvero di questo ordine, conferma «Sì, il DDT 160 è di questo ordine: usalo qui»\.$/);
});

test('docFix: Q da 161 a 160 passa con la conferma; il 161 resta usato e lo storico dice dov’era il 160', () => {
  let { s, q } = twoExits();
  s = docFix(s, q, '160', { reuse: true });
  assert.equal(order(s, q).documents[0].doc!.number, '160');
  assert.deepEqual([...s.docIndex!['D|2026']].sort(), ['160', '161', '162']);
  assert.ok(!s.docWhere?.['D|2026|160'], 'ripreso: la traccia del 160 non serve più');
  assert.match(s.docWhere?.['D|2026|161'] ?? '', /^era sull’uscita 1 di Bar PROVA Rossi/);
  assert.match(s.audit.at(-1)!.detail, /«DDT 160 del 11\/12\/2026» era fra i numeri già usati \(era sull’uscita 1 di Market PROVA Bianchi, corretta l’11\/12\/2026 in «DDT 162 del 11\/12\/2026»\): confermato che è di questa uscita\./);
  check(s);
});

test('docFix: P che torna da 162 a 160 passa con la conferma', () => {
  let { s, p } = twoExits();
  rejects(() => docFix(s, p, '160'), /Se è davvero di questo ordine, conferma «Sì, il DDT 160 è di questo ordine: usalo qui»\.$/);
  s = docFix(s, p, '160', { reuse: true });
  assert.equal(order(s, p).documents[0].doc!.number, '160');
  check(s);
});

test('docFix: la conferma non scavalca un documento vero né un numero archiviato; forma solo sì/no', () => {
  const { s, p, q } = twoExits();
  rejects(() => docFix(s, q, '162', { reuse: true }), /^Il DDT 162 del 2026 è già registrato: Market PROVA Bianchi/);
  const archived = { ...s, docIndex: { 'D|2026': [...s.docIndex!['D|2026'], '170'] } };
  rejects(() => docFix(archived, q, '170', { reuse: true }), /^Il DDT 170 del 2026 è già registrato: non è su nessun ordine aperto o chiuso da poco/);
  rejects(() => docFix(s, p, '163', { reuse: 'si' }), 'Correzione del documento non valida.');
});

test('docFix: la casella «Sì, … usalo qui» arriva al dominio solo se spuntata', async () => {
  const { fixAction } = await import('../lib/dispatch-input.ts');
  const { s, q } = twoExits();
  const fields = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
  const common = { exit: '1', kind: 'DDT', number: '160', date: TODAY, reason: 'Numeri scambiati (prova)', responsible: 'Ufficio PROVA' };
  const on = fixAction('docfix', fields({ ...common, reuse: 'si' }), q, s);
  const off = fixAction('docfix', fields(common), q, s);
  assert.ok('action' in on && 'action' in off);
  assert.equal((on.action as { reuse?: boolean }).reuse, true);
  assert.equal('reuse' in (off.action as object), false);
  check(act(s, on.action));
});

test('S3: DDT 49 annullato, poi DDT 50 che lo sostituisce e di nuovo annullato: due voci, una per documento', () => {
  let s = manualBase(); s = newOrder(s, '8103', [['261204', 6]]); const id = lastOrder(s);
  s = emitted(s, [id], '49');
  s = act(s, { type: 'order.unprepare', orderId: id, reason: 'Rifatto il foglio (prova)' });
  s = act(s, { type: 'order.prepare', orderId: id });
  s = act(s, { type: 'ts.issue', entries: [{ orderIds: [id], number: '50', date: TODAY }], source: 'mano' });
  s = act(s, { type: 'order.unprepare', orderId: id, reason: 'Rifatto ancora (prova)' });
  const fixes = (s.tsFixes ?? []).filter(f => f.kind === 'annullato' && f.orderId === id);
  assert.equal(fixes.length, 2);
  assert.ok(fixes.some(f => /DDT 49\b/.test(f.text)) && fixes.some(f => /DDT 50\b/.test(f.text)));
  // Di nuovo con lo stesso DDT 50: nessuna voce in più.
  s = act(s, { type: 'order.prepare', orderId: id });
  s = act(s, { type: 'order.unprepare', orderId: id, reason: 'Terza volta (prova)' });
  assert.equal((s.tsFixes ?? []).filter(f => f.kind === 'annullato' && f.orderId === id).length, 2);
  check(s);
});

test('ts.issue da file: un ordine segnato «ha preso un altro lotto» ferma tutto il file e il rifiuto lo dice', () => {
  let s = base();
  s = newOrder(s, '8101', [['261205', 5]]); const a = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: a });
  s = newOrder(s, '8103', [['261204', 6]]); const b = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: b });
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a], kind: 'DDT' }, { orderIds: [b], kind: 'FA' }], manual: true });
  s = act(s, { type: 'order.unprepare', orderId: b, reason: 'Rifatto il foglio (prova)' });
  s = act(s, { type: 'order.prepare', orderId: b, lines: [{ lotId: lotId(s, '261204'), quantity: 6, altLot: true }] });
  const before = structuredClone(s);
  const file = { type: 'ts.issue' as const, entries: [{ ref: order(s, a).ts!.ref, number: '171', date: TODAY }, { ref: order(s, b).ts!.ref, number: '45', date: TODAY }], source: 'xml' as const };
  rejects(() => act(s, file), /^Nel pronto di Forno PROVA Verdi la riga del lotto 261204 \(00123\) è segnata «Il magazziniere ha preso un altro lotto»: .* Il documento si fa con i lotti confermati dal magazzino\. Nessun documento del file è stato registrato: ricarica il file dopo aver registrato il lotto preso\.$/);
  assert.deepEqual(s, before);
  // Scritto a mano, un documento solo: il messaggio resta quello di prima.
  rejects(() => act(s, { ...file, entries: [file.entries[1]], source: 'mano' }), /Il documento si fa con i lotti confermati dal magazzino\.$/);
});

/** Generatore con seme fisso (mulberry32). */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/**
 * 300 sequenze a caso (seme 20261217) di «Correggi documento» su tre uscite partite (DDT 1, 2, 3), con casella e conferma a
 * caso, confrontate con un modello: un numero tenuto da un'altra uscita mai; un numero rimasto solo fra i numeri usati solo
 * con la conferma; con la casella il numero di prima torna libero; lo stesso numero è «niente da correggere».
 */
test('300 sequenze a caso di «Correggi documento» (seme 20261217): accettato o rifiutato come dice il modello', () => {
  let start = base(); const ids: string[] = [];
  for (const [code, lot, num] of [['8101', '261204', '1'], ['8102', '261205', '2'], ['8101', '261206', '3']] as const) {
    start = newOrder(start, code, [[lot, 2]]); const id = lastOrder(start); ids.push(id);
    start = emitted(start, [id], num); start = dispatch(start, id);
  }
  const r = rng(20261217); let steps = 0; let reusedOk = 0; let reuseRefused = 0; let freed = 0;
  for (let k = 0; k < 300; k++) {
    let s = start; const held = new Map(ids.map((id, i) => [id, String(i + 1)])); const used = new Set(['1', '2', '3']);
    for (let step = 0; step < 8; step++) {
      const id = ids[Math.floor(r() * 3)]; const number = String(1 + Math.floor(r() * 5)); const roll = r(); const reuse = r() < 0.5;
      const wrongPrevious = roll < 0.5 ? undefined : roll < 0.75;
      const prev = held.get(id)!;
      const heldByOther = [...held.entries()].some(([o, x]) => o !== id && x === number);
      const onlyIndex = used.has(number) && ![...held.values()].includes(number);
      const expectOk = number !== prev && !heldByOther && (!used.has(number) || (onlyIndex && reuse));
      let next: State | undefined;
      try { next = docFix(s, id, number, { ...(wrongPrevious !== undefined ? { wrongPrevious } : {}), ...(reuse ? { reuse: true } : {}) }); } catch { next = undefined; }
      steps++;
      assert.equal(Boolean(next), expectOk, `sequenza ${k}, passo ${step}: uscita ${id.slice(0, 8)}, numero ${number}, prima ${prev}, casella ${String(wrongPrevious)}, conferma ${reuse}, usati ${[...used].join(',')}`);
      if (onlyIndex) { if (next) reusedOk++; else reuseRefused++; }
      if (!next) continue;
      s = next; held.set(id, number); used.add(number);
      if (wrongPrevious === true && ![...held.values()].includes(prev)) { used.delete(prev); freed++; }
      assert.deepEqual([...(s.docIndex?.['D|2026'] ?? [])].sort(), [...used].sort(), `sequenza ${k}, passo ${step}: indice dei numeri`);
      for (const x of used) assert.equal(Boolean(s.docWhere?.[`D|2026|${x}`]), ![...held.values()].includes(x), `sequenza ${k}, passo ${step}: traccia del ${x}`);
    }
    if (k % 60 === 0) check(s);
  }
  assert.ok(steps === 2400 && reusedOk > 50 && reuseRefused > 50 && freed > 50, `casi vari: ${steps} passi, ${reusedOk} ripresi con la conferma, ${reuseRefused} rifiutati senza, ${freed} liberati`);
});
