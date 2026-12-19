/**
 * Collaudo 4 della scheda TeamSystem (14/12/2026). Solo dati «PROVA».
 * Vicolo cieco (rompi4, passo E): dopo un cambio parziale senza «Gli altri N … sono davvero del lotto …» la riga resta
 * segnata «ha preso un altro lotto». Per togliere «Manca il lotto preso davvero» bisognava registrare un lotto mai preso.
 * Ora c'è order.keepLot: «I rimanenti N CRT sono del lotto X: nessun cambio». Toglie solo il segno della riga, non cambia
 * pronto, prenotazioni né giacenza, resta nello storico con autore e ora; il server lo accetta solo per righe segnate.
 * Collaudo 5: e solo se la riga è già cambiata in parte in questo pronto (stessa regola di swapReopened, che decide il
 * pulsante): una riga segnata mai cambiata si registra con «Lotto preso diverso», non con «nessun cambio».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALT_LOT_WITH_CONFIRM_TEXT, applyAction, orderSheetCode, sheetConfirmed, SWAP_CONFIRMED_TEXT, type State } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import { altPending, swapReopened, tsMancanze } from '../lib/ts-mancanze.ts';
import { act, base, check, lastOrder, lotId, newOrder, NOW, order, rejects } from './helpers/carichi-prova.ts';

/** Ordine per chi ritira con 00123 ×3 dal lotto 261204, riga spuntata «ha preso un altro lotto». */
function marked(): { s: State; id: string } {
  let s = base(); s = newOrder(s, '8103', [['261204', 3]]); const id = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotId(s, '261204'), quantity: 3, altLot: true }] });
  return { s, id };
}
const swap = (s: State, id: string, quantity: number, extra: Record<string, unknown> = {}) =>
  act(s, { type: 'order.swapLot', orderId: id, fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261205'), quantity, reason: 'Preso il lotto davanti (prova)', ...extra } as never);
let keepSeq = 0;
const keep = (s: State, id: string, code = '261204', actor?: string) =>
  applyAction(s, { type: 'order.keepLot', orderId: id, lotId: lotId(s, code) } as never, { now: NOW, id: () => `keep-${String(++keepSeq)}-prova`, ...(actor ? { actor } : {}) });
const pending = (s: State, id: string) => tsMancanze(s, [id]).filter(m => m.dove.kind === 'lottoPreso').map(m => m.testo);
/** Lo stato senza il segno e senza lo storico: keepLot non deve cambiare nient'altro. */
const sameBut = (s: State) => JSON.stringify({ ...s, audit: [], version: 0, orders: s.orders.map(o => ({ ...o, prepared: o.prepared && { ...o.prepared, lines: o.prepared.lines.map(({ altLot: _a, ...l }) => l) } })) });

test('vicolo cieco: dopo 1 su 3 senza conferma, «i rimanenti 2 CRT sono del lotto 261204: nessun cambio» toglie la mancanza', () => {
  const { s: start, id } = marked();
  const s = swap(start, id, 1);
  assert.deepEqual(pending(s, id), ['Manca il lotto preso davvero al posto del lotto 261204 (00123)']);
  assert.equal(swapReopened(order(s, id), lotId(s, '261204')), true, 'riga riaperta per il resto');
  const after = keep(s, id, '261204', 'ufficio@prova.local');
  assert.deepEqual(pending(after, id), []);
  assert.deepEqual(altPending(order(after, id)), []);
  assert.deepEqual(order(after, id).prepared!.lines.map(l => [l.quantity, l.open, l.altLot ?? false]), [[2, 2, false], [1, 1, false]]);
  assert.equal(sameBut(after), sameBut(s), 'pronto, prenotazioni, lotti e registro dell’ordine invariati');
  const event = after.audit.at(-1)!;
  assert.equal(event.action, 'order.keepLot');
  assert.equal(event.actor, 'ufficio@prova.local', 'autore');
  assert.equal(event.at, NOW, 'ora');
  assert.equal(event.moves, undefined, 'nessun movimento');
  assert.equal(event.detail, 'Ordine Forno PROVA Verdi: nel pronto dell’uscita 1 i rimanenti 2 CRT sono davvero del lotto 261204 (00123): nessun cambio. Pronto, prenotazioni e giacenza invariati.');
  check(after);
});

const notYet = (code: string) => `Il lotto ${code} non è ancora cambiato in questo pronto: registra il lotto preso davvero con «Lotto preso diverso». «Nessun cambio» vale solo per i rimanenti di una riga già cambiata in parte.`;

test('order.keepLot si accetta solo per una riga segnata del pronto', () => {
  const { s: start, id } = marked();
  // Riga non segnata (resto già confermato con la casella): niente da confermare.
  const confirmed = swap(start, id, 1, { restSame: true });
  rejects(() => keep(confirmed, id), 'La riga del lotto 261204 non è segnata «ha preso un altro lotto»: niente da confermare.');
  // Lotto preso (riga nuova, mai segnata).
  rejects(() => keep(swap(start, id, 1), id, '261205'), 'La riga del lotto 261205 non è segnata «ha preso un altro lotto»: niente da confermare.');
  // Lotto che non è nel pronto.
  rejects(() => keep(start, id, '261207'), 'Il lotto 261207 non è nel pronto di questo ordine.');
  // Ordine non pronto.
  let s = base(); s = newOrder(s, '8103', [['261204', 3]]); const open = lastOrder(s);
  rejects(() => keep(s, open), 'Il lotto rimasto si conferma sull’ordine pronto, prima della partenza.');
  // Due volte: la seconda è rifiutata (il segno non c'è più).
  const once = keep(swap(start, id, 1), id);
  rejects(() => keep(once, id), 'La riga del lotto 261204 non è segnata «ha preso un altro lotto»: niente da confermare.');
  rejects(() => applyAction(start, { type: 'order.keepLot', orderId: id, lotId: 7 } as never, { now: NOW }), 'Lotto rimasto non valido.');
});

test('collaudo 5: «nessun cambio» solo se la riga è già cambiata in parte in questo pronto, come il pulsante', () => {
  const { s: start, id } = marked();
  const from = lotId(start, '261204');
  // Riga segnata, mai cambiata: il pulsante non c'è e il server rifiuta (422, senza codice).
  assert.equal(swapReopened(order(start, id), from), false);
  rejects(() => keep(start, id), notYet('261204'), undefined);
  assert.throws(() => keep(start, id), (e: { code?: string }) => e.code === undefined, 'errore 422, non 409');
  // Cambiata in parte in un pronto di prima, poi «Annulla pronto» e nuovo pronto segnato: il cambio vecchio non conta.
  const s = swap(start, id, 1);
  let again = act(s, { type: 'order.unprepare', orderId: id, reason: 'Rifatto (prova)' }, '2026-12-11T09:05:00.000Z');
  again = act(again, { type: 'order.prepare', orderId: id, lines: order(again, id).lines.map(l => ({ lotId: l.lotId, quantity: l.quantity, ...(l.lotId === from ? { altLot: true } : {}) })) }, '2026-12-11T09:06:00.000Z');
  assert.equal(swapReopened(order(again, id), from), false);
  rejects(() => keep(again, id), notYet('261204'));
  // Cambiata in parte in questo pronto: il pulsante c'è e il server accetta.
  assert.equal(swapReopened(order(s, id), from), true);
  assert.deepEqual(altPending(order(keep(s, id), id)), []);
});

test('order.keepLot: anche il laboratorio (conferma il lotto scritto); «Lotto preso diverso» solo l’amministrazione', () => {
  assert.equal(canRecord('laboratorio', 'order.keepLot'), true);
  // Unione finale: dal flusso completo (A2, decisione della squadra del 14/12) il laboratorio non cambia più lotto.
  assert.equal(canRecord('laboratorio', 'order.swapLot'), false);
});

test('swapReopened: il pulsante compare solo sulla riga segnata già cambiata in parte in questo pronto', () => {
  const { s: start, id } = marked();
  const from = lotId(start, '261204');
  assert.equal(swapReopened(order(start, id), from), false, 'riga segnata, mai cambiata: si registra il lotto preso');
  const s = swap(start, id, 1);
  assert.equal(swapReopened(order(s, id), from), true);
  assert.equal(swapReopened(order(s, id), lotId(s, '261205')), false, 'riga del lotto preso');
  assert.equal(swapReopened(order(swap(start, id, 1, { restSame: true }), id), from), false, 'resto già confermato');
  // Annulla pronto e nuovo pronto segnato: il cambio di prima non conta (è di un altro pronto).
  let again = act(s, { type: 'order.unprepare', orderId: id, reason: 'Rifatto (prova)' }, '2026-12-11T09:05:00.000Z');
  again = act(again, { type: 'order.prepare', orderId: id, lines: order(again, id).lines.map(l => ({ lotId: l.lotId, quantity: l.quantity, ...(l.lotId === from ? { altLot: true } : {}) })) }, '2026-12-11T09:06:00.000Z');
  assert.equal(swapReopened(order(again, id), from), false, 'nuovo pronto');
  assert.equal(swapReopened(undefined, from), false);
});

/** Generatore con seme fisso (mulberry32). */
function rng(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/**
 * 300 sequenze a caso (seme 20261216) su due righe spuntate (00123 ×4 dal 261204, 00124 ×3 dal 261206): cambi parziali o
 * totali, con o senza «il resto è del lotto scritto», e «nessun cambio» su righe a caso. Un modello dice quali righe sono
 * segnate e quali già cambiate in questo pronto: keepLot passa solo sulle righe segnate e già cambiate (collaudo 5), non cambia
 * altro che il segno, e la mancanza c'è finché resta una riga segnata.
 * Pronto semplice senza codice e uguale al foglio (revisione del reparto 17/12, difetto 3, come main): il cambio passa anche
 * sulle righe non segnate. Dall'unione finale (64863d1) «ha preso un altro lotto» non si salva con il codice del foglio
 * (ALT_LOT_WITH_CONFIRM_TEXT, prova sotto): la variante «pronto con codice» dei gruppi 2-7 qui non si può costruire.
 */
test('pronto con codice del foglio e righe «ha preso un altro lotto»: rifiutato al salvataggio (unione finale)', () => {
  let s0 = base(); s0 = newOrder(s0, '8103', [['261204', 4], ['261206', 3]]); const id = lastOrder(s0);
  rejects(() => act(s0, { type: 'order.prepare', orderId: id, sheet: orderSheetCode(order(s0, id)), lines: [{ lotId: lotId(s0, '261204'), quantity: 4, altLot: true }, { lotId: lotId(s0, '261206'), quantity: 3, altLot: true }] } as never), ALT_LOT_WITH_CONFIRM_TEXT);
});
for (const coded of [false]) test(`300 sequenze a caso (seme 20261216), pronto ${coded ? 'con codice del foglio' : 'semplice senza codice'}: «nessun cambio» passa solo sulle righe segnate già cambiate in parte e toglie solo il segno`, () => {
  let s0 = base(); s0 = newOrder(s0, '8103', [['261204', 4], ['261206', 3]]); const id = lastOrder(s0);
  s0 = act(s0, { type: 'lot.receive', lot: { productId: s0.lots.find(l => l.code === '261206')!.productId, code: '261209', expiry: '2027-12-09', area: 'Cella PROVA', quantity: 50 } });
  s0 = act(s0, { type: 'order.prepare', orderId: id, ...(coded ? { sheet: orderSheetCode(order(s0, id)) } : {}), lines: [{ lotId: lotId(s0, '261204'), quantity: 4, altLot: true }, { lotId: lotId(s0, '261206'), quantity: 3, altLot: true }] } as never);
  assert.equal(sheetConfirmed(order(s0, id).prepared), coded, 'il pronto di partenza è confermato solo con il codice del foglio');
  const pairs: Record<string, string> = { '261204': '261205', '261206': '261209' };
  const r = rng(20261216); let kept = 0; let refused = 0; let notSwapped = 0; let swaps = 0; let swapRefused = 0; let swapsUnmarked = 0;
  for (let k = 0; k < 300; k++) {
    let s = s0; const markedNow = new Map<string, number>([['261204', 4], ['261206', 3]]); const swapped = new Set<string>();
    for (let step = 0; step < 6; step++) {
      const code = r() < 0.5 ? '261204' : '261206';
      const line = order(s, id).prepared!.lines.find(l => l.lotId === lotId(s, code));
      const where = `sequenza ${k}, passo ${step}, lotto ${code}`;
      if (r() < 0.45) {
        // Nessun cambio.
        const expectOk = markedNow.has(code) && swapped.has(code);
        let after: State | undefined; let message = ''; try { after = keep(s, id, code); } catch (e) { after = undefined; message = (e as Error).message; }
        assert.equal(Boolean(after), expectOk, `${where}: nessun cambio`);
        if (!after) { refused++; if (markedNow.has(code)) { notSwapped++; assert.equal(message, notYet(code), `${where}: messaggio`); } continue; }
        assert.equal(sameBut(after), sameBut(s), `${where}: solo il segno`);
        markedNow.delete(code); kept++; s = after;
      } else {
        if (!line || line.quantity < 1) continue;
        const quantity = 1 + Math.floor(r() * line.quantity); const restSame = r() < 0.3;
        // Carico confermato (pronto con codice): il cambio passa solo sulle righe ancora segnate; sulle altre il lotto si cambia
        // rifacendo la conferma. Pronto semplice senza codice: il cambio passa su tutte le righe, come su main.
        const swapAction = { type: 'order.swapLot', orderId: id, fromLotId: line.lotId, toLotId: lotId(s, pairs[code]), quantity, reason: 'prova', ...(restSame ? { restSame: true } : {}) } as const;
        if (coded && !markedNow.has(code)) { assert.throws(() => act(s, swapAction), { message: SWAP_CONFIRMED_TEXT }, `${where}: cambio su riga non segnata`); swapRefused++; continue; }
        s = act(s, swapAction);
        swaps++; swapped.add(code); if (!markedNow.has(code)) swapsUnmarked++;
        if (markedNow.has(code)) { const left = markedNow.get(code)! - quantity; if (left === 0 || restSame) markedNow.delete(code); else markedNow.set(code, left); }
      }
      const model = [...markedNow.keys()].sort();
      assert.deepEqual(altPending(order(s, id)).map(l => s.lots.find(x => x.id === l.lotId)!.code).sort(), model, `${where}: righe segnate`);
      assert.equal(pending(s, id).length, model.length, `${where}: mancanze`);
      assert.equal(sheetConfirmed(order(s, id).prepared), coded, `${where}: il cambio non cambia lo stato della conferma`);
    }
    if (k < 5) check(s);
  }
  const counts = `casi vari: ${kept} «nessun cambio», ${refused} rifiutati (${notSwapped} su righe segnate mai cambiate), ${swaps} cambi (${swapsUnmarked} su righe non segnate), ${swapRefused} cambi rifiutati su righe non segnate`;
  if (coded) assert.ok(kept > 50 && refused > 150 && notSwapped > 50 && swaps > 600 && swapRefused > 100 && swapsUnmarked === 0, counts);
  else assert.ok(kept > 50 && refused > 150 && notSwapped > 50 && swaps > 600 && swapRefused === 0 && swapsUnmarked > 100, counts);
});

// La metà «con codice» delle 300 sequenze, con la regola dell'unione finale (ALT_LOT_WITH_CONFIRM_TEXT): il pronto con
// codice non ha righe segnate, quindi ogni cambio si rifiuta con «Correggi la conferma» e ogni «nessun cambio» si rifiuta;
// lo stato resta quello di partenza (unione pedane + ritocchi del 17/12/2026: la prova non si abbassa).
test('300 sequenze a caso (seme 20261216), pronto con codice del foglio: senza righe segnate ogni cambio e ogni «nessun cambio» si rifiutano, stato invariato', () => {
  let s0 = base(); s0 = newOrder(s0, '8103', [['261204', 4], ['261206', 3]]); const id = lastOrder(s0);
  s0 = act(s0, { type: 'lot.receive', lot: { productId: s0.lots.find(l => l.code === '261206')!.productId, code: '261209', expiry: '2027-12-09', area: 'Cella PROVA', quantity: 50 } });
  s0 = act(s0, { type: 'order.prepare', orderId: id, sheet: orderSheetCode(order(s0, id)), lines: [{ lotId: lotId(s0, '261204'), quantity: 4 }, { lotId: lotId(s0, '261206'), quantity: 3 }] } as never);
  assert.equal(sheetConfirmed(order(s0, id).prepared), true, 'pronto confermato con il codice del foglio');
  assert.deepEqual(altPending(order(s0, id)), [], 'nessuna riga segnata');
  const start = JSON.stringify(s0); const pairs: Record<string, string> = { '261204': '261205', '261206': '261209' };
  const r = rng(20261216); let swapRefused = 0; let keepRefused = 0;
  for (let k = 0; k < 300; k++) for (let step = 0; step < 6; step++) {
    const code = r() < 0.5 ? '261204' : '261206'; const where = `sequenza ${k}, passo ${step}, lotto ${code}`;
    const line = order(s0, id).prepared!.lines.find(l => l.lotId === lotId(s0, code))!;
    if (r() < 0.45) { assert.throws(() => keep(s0, id, code), { message: `La riga del lotto ${code} non è segnata «ha preso un altro lotto»: niente da confermare.` }, `${where}: nessun cambio`); keepRefused++; continue; }
    const quantity = 1 + Math.floor(r() * line.quantity); const restSame = r() < 0.3;
    assert.throws(() => act(s0, { type: 'order.swapLot', orderId: id, fromLotId: line.lotId, toLotId: lotId(s0, pairs[code]), quantity, reason: 'prova', ...(restSame ? { restSame: true } : {}) } as never), { message: SWAP_CONFIRMED_TEXT }, `${where}: cambio`);
    swapRefused++;
  }
  assert.equal(JSON.stringify(s0), start, 'stato invariato');
  assert.ok(swapRefused > 600 && keepRefused > 500, `cambi rifiutati ${swapRefused}, «nessun cambio» rifiutati ${keepRefused}`);
});

test('«dopo l’emissione» con l’articolo giusto per tipo: della fattura accompagnatoria, del DDT', async () => {
  const { issuedOfText } = await import('../lib/dispatch-input.ts');
  assert.equal(issuedOfText({ kind: 'FA', number: '9403', date: '2026-12-14' }), 'della fattura accompagnatoria 9403 del 14/12/2026');
  assert.equal(issuedOfText({ kind: 'DDT', number: '128', date: '2026-12-11' }), 'del DDT 128 del 11/12/2026');
});
