/**
 * Revisione del PC reparto sulla scheda TeamSystem (PR #69, 14/12/2026 20:12). Ogni prova riproduce un punto confermato
 * dai revisori: prima rossa sul commit f1234db, poi verde.
 * - S1: numeri scambiati fra due uscite. X parte con il DDT 128 (che è di Y) e si corregge in 127 senza casella: il 128
 *   resta fra i numeri usati. ts.issue 128 su Y è rifiutato con un messaggio vero (dove era, non «ordine archiviato») e
 *   passa solo con la conferma esplicita «Sì, il DDT 128 è di questo ordine: usalo qui» (reuse), scritta nello storico.
 *   La protezione resta per i numeri usati davvero da un documento.
 * - S2: con una riga «Il magazziniere ha preso un altro lotto» (altLot) ancora da registrare, ts.send e ts.issue sono
 *   rifiutati (il foglio confermato viene prima del documento, flusso di Teo); la partenza non si blocca, ma lascia una
 *   voce in «Da correggere».
 * - S3: «Annulla pronto» ripetuto dopo l'emissione lascia una sola voce «annullato».
 * Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State } from '../lib/domain.ts';
import { docUsedOnlyInIndex } from '../lib/domain.ts';
import { act, base, check, dispatch, emitted, lastOrder, lotId, newOrder, order, rejects, TODAY } from './helpers/carichi-prova.ts';

/**
 * Unione finale: con lo scarico automatico (flusso completo, F6) il documento emesso fa partire subito l'ordine di chi
 * ritira. Le prove che annullano il pronto dopo l'emissione o registrano la partenza a mano partono con lo scarico a mano.
 */
const manualBase = () => act(base(), { type: 'carichi.update', settings: { manualUnload: true } });
const issueOn = (s: State, id: string, number: string, extra: Record<string, unknown> = {}) => act(s, { type: 'ts.issue', entries: [{ orderIds: [id], number, date: TODAY, ...extra }], source: 'mano' });
const docFix = (s: State, id: string, number: string, wrongPrevious?: boolean) => act(s, { type: 'order.docFix', orderId: id, n: 1, doc: { kind: 'DDT', number, date: TODAY }, reason: 'Numeri scambiati (prova)', responsible: 'Ufficio PROVA', ...(wrongPrevious !== undefined ? { wrongPrevious } : {}) });

/** X (Market PROVA Bianchi) partita con il DDT 128, poi corretta in 127 senza casella; Y (Bar PROVA Rossi) pronta. */
function swapped(): { s: State; x: string; y: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 5]]); const x = lastOrder(s);
  s = emitted(s, [x], '128');
  s = dispatch(s, x);
  s = newOrder(s, '8102', [['261205', 5]]); const y = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: y });
  s = docFix(s, x, '127');
  return { s, x, y };
}

test('S1: il 128 tolto da X senza casella resta usato; su Y il rifiuto dice dove era, non «ordine archiviato»', () => {
  const { s, y } = swapped();
  assert.deepEqual([...s.docIndex!['D|2026']].sort(), ['127', '128']);
  rejects(() => issueOn(s, y, '128'), /^Il DDT 128 del 2026 è fra i numeri già usati: era sull’uscita 1 di Market PROVA Bianchi, corretta l’11\/12\/2026 in «DDT 127 del 11\/12\/2026»\. Nessun documento del gestionale lo usa adesso\. Se è davvero di questo ordine, conferma «Sì, il DDT 128 è di questo ordine: usalo qui»\.$/);
  assert.throws(() => issueOn(s, y, '128'), (e: Error) => !/archiviato/.test(e.message));
  // La pagina riconosce lo stesso caso dallo stato (per mostrare la conferma).
  assert.match(docUsedOnlyInIndex(s, 'DDT', TODAY, '128') ?? '', /^era sull’uscita 1 di Market PROVA Bianchi/);
  assert.equal(docUsedOnlyInIndex(s, 'DDT', TODAY, '127'), undefined, 'il 127 lo usa un documento: niente conferma');
  assert.equal(docUsedOnlyInIndex(s, 'DDT', TODAY, '129'), undefined, 'il 129 non è usato');
});

test('S1: con «Sì, il DDT 128 è di questo ordine: usalo qui» Y prende il 128; lo storico lo dice con autore e ora', () => {
  let { s, y } = swapped();
  s = issueOn(s, y, '128', { reuse: true });
  assert.equal(order(s, y).ts!.number, '128');
  const last = s.audit.at(-1)!;
  assert.match(last.detail, /DDT 128 del 11\/12\/2026 era fra i numeri già usati \(era sull’uscita 1 di Market PROVA Bianchi, corretta l’11\/12\/2026 in «DDT 127 del 11\/12\/2026»\): confermato che è di questo ordine\. Scarico non fatto per Bar PROVA Rossi: Manca il mezzo nelle pedane confermate: registra la partenza scegliendo il mezzo\.$/);
  assert.ok(last.at, 'ora nello storico');
  assert.deepEqual([...s.docIndex!['D|2026']].sort(), ['127', '128']);
  check(s);
});

test('S1: la conferma non scavalca un documento vero (ordine caldo o uscita partita)', () => {
  let { s, x, y } = swapped();
  // Il 127 è del documento di X, partita: rifiutato anche con la conferma.
  rejects(() => issueOn(s, y, '127', { reuse: true }), /^Il DDT 127 del 2026 è già registrato: Market PROVA Bianchi/);
  s = issueOn(s, y, '128', { reuse: true });
  // Ora il 128 è di Y: un terzo ordine non lo prende, nemmeno con la conferma.
  s = newOrder(s, '8101', [['261206', 2]]); const z = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: z });
  rejects(() => issueOn(s, z, '128', { reuse: true }), /^Il DDT 128 del 2026 è già registrato: Bar PROVA Rossi/);
  // Forma: solo sì/no.
  rejects(() => issueOn(s, z, '130', { reuse: 'si' }), 'Documenti emessi non validi.');
  assert.equal(order(s, x).documents[0].doc!.number, '127');
});

test('S1: con la casella «Il numero di prima non è di questo ordine» il 128 torna libero e Y lo prende senza conferma', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 5]]); const x = lastOrder(s);
  s = emitted(s, [x], '128'); s = dispatch(s, x);
  s = newOrder(s, '8102', [['261205', 5]]); const y = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: y });
  s = docFix(s, x, '127', true);
  assert.deepEqual(s.docIndex!['D|2026'], ['127']);
  s = issueOn(s, y, '128');
  assert.equal(order(s, y).ts!.number, '128');
  check(s);
});

test('S1: numero nell’indice senza traccia di una correzione (ordine archiviato): rifiutato anche con la conferma, nessun «archiviato» inventato per le correzioni', () => {
  let s = base();
  s = newOrder(s, '8102', [['261205', 5]]); const y = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: y });
  s = { ...s, docIndex: { 'D|2026': ['128'] } };
  const ARCHIVED = 'Il DDT 128 del 2026 è già registrato: non è su nessun ordine aperto o chiuso da poco, quindi è di un ordine annullato, di un ordine archiviato o di un documento sostituito prima. Controlla il numero su TeamSystem.';
  rejects(() => issueOn(s, y, '128'), ARCHIVED);
  rejects(() => issueOn(s, y, '128', { reuse: true }), ARCHIVED);
  assert.equal(docUsedOnlyInIndex(s, 'DDT', TODAY, '128'), undefined, 'nessuna conferma da offrire');
});

test('S1: anche ts.issue che sostituisce senza casella dice dove era; con la casella non resta traccia', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 5]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261205', 5]]); const b = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: a }); s = act(s, { type: 'order.prepare', orderId: b });
  s = issueOn(s, a, '128'); s = issueOn(s, a, '131');
  const where = docUsedOnlyInIndex(s, 'DDT', TODAY, '128')!;
  assert.match(where, /^era di Market PROVA Bianchi \(ordine [0-9A-F]{8}\), sostituito l’11\/12\/2026 con «DDT 131 del 11\/12\/2026»$/);
  rejects(() => issueOn(s, b, '128'), new RegExp(`^Il DDT 128 del 2026 è fra i numeri già usati: ${where.replace(/[()]/g, '\\$&')}\\. `));
  const taken = issueOn(s, b, '128', { reuse: true });
  assert.equal(taken.docWhere, undefined, 'ripreso: la traccia non serve più');
  check(taken);
  // Con «Il numero di prima non è di questo ordine» il 128 esce dall'indice e non resta nessuna traccia.
  let t = base(); t = newOrder(t, '8101', [['261204', 5]]); const c = lastOrder(t); t = act(t, { type: 'order.prepare', orderId: c });
  t = issueOn(t, c, '128'); t = issueOn(t, c, '131', { wrongPrevious: true });
  assert.equal(t.docWhere, undefined);
  assert.deepEqual(t.docIndex!['D|2026'], ['131']);
});

/** Ordine per chi ritira, pronto con la riga 261204 segnata «ha preso un altro lotto». */
function marked(): { s: State; id: string } {
  let s = base(); s = newOrder(s, '8103', [['261204', 6]]); const id = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotId(s, '261204'), quantity: 6, altLot: true }] });
  return { s, id };
}
const ALT_TEXT = /^Nel pronto di Forno PROVA Verdi la riga del lotto 261204 \(00123\) è segnata «Il magazziniere ha preso un altro lotto»: prima registra il lotto preso davvero con «Lotto preso diverso» \(o, per i rimanenti di una riga già cambiata, «nessun cambio»\)\. Il documento si fa con i lotti confermati dal magazzino\.$/;

test('S2: ts.send e ts.issue rifiutati finché resta una riga «ha preso un altro lotto»', () => {
  const { s, id } = marked();
  const before = structuredClone(s);
  rejects(() => act(s, { type: 'ts.send', groups: [{ orderIds: [id], kind: 'FA' }], manual: true }), ALT_TEXT);
  rejects(() => issueOn(s, id, '45', { kind: 'FA' }), ALT_TEXT);
  assert.deepEqual(s, before, 'rifiuto: stato invariato');
  // Registrato il lotto preso davvero, il documento passa.
  const ok = act(s, { type: 'order.swapLot', orderId: id, fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261205'), quantity: 6, reason: 'Preso il lotto davanti (prova)' });
  const sent = act(ok, { type: 'ts.send', groups: [{ orderIds: [id], kind: 'FA' }], manual: true });
  assert.ok(order(sent, id).ts);
  check(issueOn(ok, id, '45', { kind: 'FA' }));
});

test('S2: passato prima del segno (dopo «Annulla pronto»): anche la conferma del numero è rifiutata', () => {
  let s = manualBase(); s = newOrder(s, '8103', [['261204', 6]]); const id = lastOrder(s);
  s = emitted(s, [id], '46');
  s = act(s, { type: 'order.unprepare', orderId: id, reason: 'Rifatto il foglio (prova)' });
  s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotId(s, '261204'), quantity: 6, altLot: true }] });
  rejects(() => act(s, { type: 'ts.issue', entries: [{ ref: order(s, id).ts!.ref, number: '46', date: TODAY }], source: 'mano' }), ALT_TEXT);
});

test('S2: la partenza non si blocca, ma con la riga ancora segnata lascia una voce in «Da correggere»', () => {
  let s = manualBase(); s = newOrder(s, '8103', [['261204', 6]]); const id = lastOrder(s);
  s = emitted(s, [id], '47');
  s = act(s, { type: 'order.unprepare', orderId: id, reason: 'Rifatto il foglio (prova)' });
  s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotId(s, '261204'), quantity: 6, altLot: true }] });
  const fixesBefore = s.tsFixes?.length ?? 0;
  s = dispatch(s, id);
  assert.equal(order(s, id).status, 'dispatched');
  const fix = s.tsFixes!.at(-1)!;
  assert.equal(s.tsFixes!.length, fixesBefore + 1);
  assert.equal(fix.kind, 'partito-diverso');
  assert.equal(fix.orderId, id);
  assert.match(fix.text, /^Partito con il lotto da confermare: nel pronto dell’uscita 1 la riga del lotto 261204 \(00123\) era segnata «Il magazziniere ha preso un altro lotto» e il lotto preso davvero non è stato registrato\. Il gestionale ha scaricato il lotto 261204: controlla con il magazzino quale lotto è partito davvero; se è partito un altro lotto usa «Lotto partito diverso» e correggi il documento in TeamSystem\.$/);
  assert.match(s.audit.at(-1)!.detail, /Lotto da confermare: 261204/);
  check(s);
});

test('S2: partenza senza righe segnate: nessuna voce nuova', () => {
  let s = manualBase(); s = newOrder(s, '8103', [['261204', 6]]); const id = lastOrder(s);
  s = emitted(s, [id], '48');
  s = dispatch(s, id);
  assert.equal((s.tsFixes ?? []).filter(f => f.kind === 'partito-diverso').length, 0);
});

test('S3: «Annulla pronto» ripetuto dopo l’emissione lascia una sola voce «annullato» per l’ordine', () => {
  let s = manualBase(); s = newOrder(s, '8103', [['261204', 6]]); const id = lastOrder(s);
  s = emitted(s, [id], '49');
  for (let i = 0; i < 3; i++) {
    s = act(s, { type: 'order.unprepare', orderId: id, reason: `Rifatto il foglio ${i} (prova)` });
    s = act(s, { type: 'order.prepare', orderId: id });
  }
  assert.equal((s.tsFixes ?? []).filter(f => f.kind === 'annullato' && f.orderId === id).length, 1);
  // Chiusa la voce, un nuovo annullamento la rimette (una).
  s = act(s, { type: 'ts.fixDone', fixId: s.tsFixes!.find(f => f.kind === 'annullato')!.id, reason: 'Visto (prova)' });
  s = act(s, { type: 'order.unprepare', orderId: id, reason: 'Ancora (prova)' });
  assert.equal((s.tsFixes ?? []).filter(f => f.kind === 'annullato' && f.orderId === id).length, 1);
  check(s);
});

test('S1: un reso con il DDT tolto da un’uscita dice dov’era, non «ordine archiviato»', () => {
  const { s } = swapped();
  const p = s.products.find(x => x.code === '00123')!.id;
  rejects(() => act(s, { type: 'lot.return', lot: { productId: p, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 1 }, reason: 'Cartoni schiacciati (prova)', reference: 'DDT 128' }),
    'Il DDT 128 non è più su nessuna uscita: era sull’uscita 1 di Market PROVA Bianchi, corretta l’11/12/2026 in «DDT 127 del 11/12/2026». Scrivi il documento con cui è partita la merce.');
});

test('S1: la casella «Sì, … è di questo ordine: usalo qui» arriva al dominio solo se spuntata', async () => {
  const { fixAction } = await import('../lib/dispatch-input.ts');
  const { docReuseText } = await import('../lib/domain.ts');
  const { s, y } = swapped();
  const fields = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
  const on = fixAction('tsissue', fields({ kind: 'DDT', number: '128', date: TODAY, reuse: 'si' }), y, s);
  const off = fixAction('tsissue', fields({ kind: 'DDT', number: '128', date: TODAY }), y, s);
  assert.ok('action' in on && 'action' in off);
  assert.equal((on.action as { entries: { reuse?: boolean }[] }).entries[0].reuse, true);
  assert.equal('reuse' in (off.action as { entries: object[] }).entries[0], false);
  check(act(s, on.action));
  assert.equal(docReuseText('DDT', '128'), 'Sì, il DDT 128 è di questo ordine: usalo qui');
  assert.equal(docReuseText('FA', '45'), 'Sì, la fattura accompagnatoria 45 è di questo ordine: usala qui');
});
