/**
 * «Annulla pronto e blocca» (decisione di Teo del 15/12/2026). Prima: bloccare un lotto sospetto dentro un ordine pronto era
 * rifiutato e il lotto restava sbloccato (un DDT dopo poteva scaricarlo). Ora `lot.block` con `unprepare` (gli ordini pronti
 * dell'elenco di blockReadyOrders) toglie il pronto a quegli ordini, come «Annulla pronto» e con lo stesso storico, e blocca:
 * tutto o niente. Regola più sicura scelta per i documenti: se uno degli ordini pronti ha già il documento EMESSO in
 * TeamSystem (numero registrato) non si tocca niente e il messaggio dice di correggere prima in TeamSystem; passato a
 * TeamSystem senza numero si può (resta la stessa nota di «Annulla pronto»). Gli ordini partiti non sono pronti: non compaiono.
 * Il blocco senza `unprepare` resta quello di prima. Solo dati «PROVA».
 *
 * Tabella dei casi (C = cambia con questo lavoro, U = uguale a prima):
 *  1 U lotto in nessun ordine: blocco normale, elenco vuoto
 *  2 U lotto in un ordine non pronto: blocco normale, la merce torna «da produrre»
 *  3 U ordine pronto ma blocco che non tocca la sua merce: blocco normale passa, il pronto resta
 *  4 U ordine pronto e blocco normale che la tocca: rifiutato col messaggio di prima, lotto NON bloccato
 *  5 C «Annulla pronto e blocca»: ordine non più pronto, storico «pronto … annullato», lotto bloccato, giacenza fisica uguale
 *  6 C due ordini pronti con il lotto: tutti e due perdono il pronto in un solo evento
 *  7 C pronto passato a TeamSystem senza numero: si può, stesso esito di «Annulla pronto» poi blocco
 *  8 C pronto con documento emesso: niente pulsante (stop), rifiutato, niente cambia
 *  9 C elenco cambiato fra finestra e salvataggio (ordine in più o in meno): rifiutato
 * 10 C «Annulla pronto e blocca» con quantità non più alta (sblocco): rifiutato
 * 11 U sblocco (0) di un lotto dentro un ordine pronto: blocco normale passa
 * 12 U ordine già partito con il lotto: non è nell'elenco, il blocco normale tocca solo il resto in cella
 * 13 U permesso: lot.block resta dell'amministrazione
 * 14 C (collaudo 15/12) blocco che sta nella parte non pronta (lotto 200, pronto 150, blocco 10): «Annulla pronto e blocca»
 *      rifiutato («Non serve annullare il pronto»), niente cambia; il blocco normale passa e il pronto resta
 * 15 C il limite (blockReadyLimit) conta anche la merce degli ordini non pronti: fino al limite rifiutato, sopra accettato
 * 16 C dopo «Annulla pronto e blocca» il messaggio dice quali ordini hanno preso subito altri lotti (blockReadyTaken)
 * Più una prova a caso (seme fisso, 360 casi): sopra il limite la stessa cosa di «Annulla pronto» su ognuno, poi il blocco;
 * fino al limite rifiutato e il blocco normale passa (188 casi su 360 cambiati rispetto al commit f8f2dde, tutti così).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { blockReadyLimit, blockReadyOrders, blockReadyTaken, type State } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import { act, base, check, dispatch, emitted, issue, lastOrder, lotId, newOrder, order, prepare, rejects, send } from './helpers/carichi-prova.ts';

const L = '261204'; // 200 CRT
const block = (s: State, blocked: number, unprepare?: string[]) => act(s, { type: 'lot.block', lotId: lotId(s, L), blocked, ...(unprepare ? { unprepare } : {}) });
const lot = (s: State) => s.lots.find(l => l.code === L)!;
const OLD = (customer: string) => `Il lotto ${L} è nell’ordine ${customer}, già pronto: non farlo partire. Apri l’ordine, «Annulla pronto», poi blocca il lotto.`;

test('caso 1 e 2: lotto in nessun ordine o in un ordine non pronto = blocco di prima', () => {
  let s = base();
  assert.deepEqual(blockReadyOrders(s, lotId(s, L)), { orders: [] });
  s = check(block(s, 10)); assert.equal(lot(s).blocked, 10);
  s = newOrder(s, '8101', [[L, 150]]); const a = lastOrder(s);
  assert.deepEqual(blockReadyOrders(s, lotId(s, L)).orders, []);
  s = check(block(s, 100));
  // D2b: 50 tornano «da produrre» e vanno subito sull'altro lotto valido dello stesso articolo (261205).
  assert.deepEqual(order(s, a).lines.map(l => [s.lots.find(x => x.id === l.lotId)!.code, l.quantity]), [[L, 100], ['261205', 50]]);
});

test('caso 3 e 4: ordine pronto, blocco normale invariato (passa se non tocca il pronto, se no rifiutato e lotto libero)', () => {
  let s = base(); s = newOrder(s, '8101', [[L, 150]]); const a = lastOrder(s); s = prepare(s, a);
  assert.deepEqual(blockReadyOrders(s, lotId(s, L)), { orders: [{ id: a, customer: 'Market PROVA Bianchi', quantity: 150 }] });
  const ok = check(block(s, 50)); assert.equal(order(ok, a).status, 'prepared'); assert.equal(lot(ok).blocked, 50);
  rejects(() => block(s, 100), OLD('Market PROVA Bianchi'));
  assert.equal(lot(s).blocked, 0);
});

test('caso 5: «Annulla pronto e blocca» = pronto annullato con lo storico di «Annulla pronto», lotto bloccato, fisico uguale', () => {
  let s = base(); s = newOrder(s, '8101', [[L, 150]]); const a = lastOrder(s); s = prepare(s, a);
  const quantity = lot(s).quantity;
  const after = check(block(s, 100, [a]));
  assert.equal(order(after, a).status, 'reserved'); assert.equal(order(after, a).prepared, undefined);
  assert.equal(lot(after).blocked, 100); assert.equal(lot(after).quantity, quantity);
  const detail = after.audit.filter(e => e.action === 'lot.block').map(e => e.detail).join('\n');
  assert.match(detail, new RegExp(`Ordine Market PROVA Bianchi: pronto dell’uscita 1 annullato\\. Motivo: blocco del lotto ${L} \\(«Annulla pronto e blocca»\\)\\..* Giacenza fisica invariata\\.`));
  assert.match(detail, new RegExp(`Lotto ${L}: quantità bloccata impostata a 100\\.`));
  assert.ok(!(after.audit.at(-1)!.moves ?? []).length, 'nessun movimento del fisico');
});

test('caso 6 e 9: due ordini pronti, tutti e due in un evento; elenco diverso rifiutato', () => {
  let s = base(); s = newOrder(s, '8101', [[L, 80]]); const a = lastOrder(s); s = newOrder(s, '8102', [[L, 80]]); const b = lastOrder(s);
  s = prepare(s, a); s = prepare(s, b);
  assert.deepEqual(blockReadyOrders(s, lotId(s, L)).orders.map(o => o.id), [a, b]);
  const events = s.audit.length;
  const after = check(block(s, 150, [b, a]));
  assert.equal(order(after, a).status, 'reserved'); assert.equal(order(after, b).status, 'reserved'); assert.equal(lot(after).blocked, 150);
  assert.equal(new Set(after.audit.slice(events).map(e => e.id.slice(0, 13))).size, 1, 'un solo evento');
  rejects(() => block(s, 150, [a]), `Gli ordini pronti con il lotto ${L} sono cambiati: chiudi la finestra e riaprila.`);
  rejects(() => block(s, 150, [a, b, 'altro']), `Gli ordini pronti con il lotto ${L} sono cambiati: chiudi la finestra e riaprila.`);
  rejects(() => block(base(), 10, [a]), `Il lotto ${L} non è più in ordini pronti: chiudi la finestra e blocca di nuovo.`);
});

test('caso 7: pronto passato a TeamSystem senza numero = come «Annulla pronto» e poi il blocco', () => {
  let s = base(); s = newOrder(s, '8101', [[L, 150]]); const a = lastOrder(s); s = prepare(s, a); s = send(s, [a]);
  assert.equal(blockReadyOrders(s, lotId(s, L)).stop, undefined);
  const one = check(block(s, 100, [a]));
  const two = check(block(act(s, { type: 'order.unprepare', orderId: a, reason: `blocco del lotto ${L} («Annulla pronto e blocca»)` }), 100));
  assert.deepEqual(order(one, a), order(two, a)); assert.deepEqual(one.lots, two.lots); assert.deepEqual(one.tsFixes, two.tsFixes);
});

test('caso 8: documento emesso = niente pulsante e niente cambia; il messaggio dice di correggere prima in TeamSystem', () => {
  let s = base(); s = newOrder(s, '8101', [[L, 150]]); const a = lastOrder(s); s = emitted(s, [a], '812');
  const ready = blockReadyOrders(s, lotId(s, L));
  const stop = 'L’ordine Market PROVA Bianchi ha già il DDT 812 del 11/12/2026 emesso in TeamSystem: da qui non si tocca. Correggi prima in TeamSystem (annulla o rifai il documento), poi «Annulla pronto» nella scheda dell’ordine e blocca il lotto.';
  assert.equal(ready.stop, stop);
  rejects(() => block(s, 100, [a]), stop);
  rejects(() => block(s, 100), OLD('Market PROVA Bianchi'));
});

test('caso 10, 11 e 12: sblocco, partito, quantità non più alta', () => {
  let s = base(); s = block(s, 20); s = newOrder(s, '8101', [[L, 150]]); const a = lastOrder(s); s = prepare(s, a);
  rejects(() => block(s, 20, [a]), '«Annulla pronto e blocca» serve per bloccare: scrivi una quantità bloccata più alta di quella di adesso.');
  const free = check(block(s, 0)); assert.equal(lot(free).blocked, 0); assert.equal(order(free, a).status, 'prepared');
  // Partito: l'ordine non è pronto e non è nell'elenco; il blocco tocca solo il resto in cella.
  let d = base(); d = newOrder(d, '8103', [[L, 150]]); const c = lastOrder(d); d = emitted(d, [c], '813');
  if (order(d, c).status !== 'dispatched') d = check(dispatch(d, c));
  assert.equal(order(d, c).status, 'dispatched');
  assert.deepEqual(blockReadyOrders(d, lotId(d, L)).orders, []);
  d = check(block(d, 50)); assert.equal(lot(d).blocked, 50); assert.equal(lot(d).quantity, 50);
});

test('caso 13: il blocco resta dell’amministrazione', () => {
  assert.equal(canRecord('laboratorio', 'lot.block'), false); assert.equal(canRecord('amministrazione', 'lot.block'), true);
});

test('prova a caso (seme 20261215, 360 casi): «Annulla pronto e blocca» = «Annulla pronto» su ognuno, poi il blocco; tutto o niente', () => {
  let seed = 20261215; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const int = (n: number) => Math.floor(rnd() * n);
  let combined = 0; let stopped = 0; let plainRefused = 0; let notNeeded = 0;
  for (let k = 0; k < 360; k++) {
    let s = base(); if (rnd() < 0.3) s = block(s, int(30));
    const ids: string[] = [];
    for (const [i, code] of ['8101', '8102', '8103'].slice(0, 1 + int(3)).entries()) {
      const q = 1 + int(60); s = newOrder(s, code, [[L, q]]); const id = lastOrder(s); ids.push(id);
      const r = rnd(); if (r < 0.6) s = prepare(s, id);
      if (r < 0.15) { s = send(s, [id]); if (rnd() < 0.5) s = issue(s, id, String(1000 + k * 3 + i)); }
    }
    const want = Math.min(lot(s).quantity, lot(s).blocked + int(201));
    const ready = blockReadyOrders(s, lotId(s, L));
    const before = JSON.stringify(s);
    let plain: State | Error; try { plain = block(s, want); } catch (e) { plain = e as Error; }
    if (plain instanceof Error) { plainRefused++; assert.match(plain.message, /già pronto: non farlo partire|quantità bloccata|supera/); }
    if (!ready.orders.length) continue;
    const list = ready.orders.map(o => o.id);
    let one: State | Error; try { one = block(s, want, list); } catch (e) { one = e as Error; }
    assert.equal(JSON.stringify(s), before, 'lo stato di partenza non cambia mai');
    if (ready.stop) { stopped++; assert.ok(one instanceof Error && one.message === ready.stop, `caso ${k}`); continue; }
    if (want <= lot(s).blocked) { assert.ok(one instanceof Error); continue; }
    if (want <= blockReadyLimit(s, lotId(s, L))) {
      notNeeded++; assert.ok(one instanceof Error && one.message.startsWith('Non serve annullare il pronto'), `caso ${k}: non serve`);
      assert.ok(!(plain instanceof Error), `caso ${k}: il blocco normale passa`); continue;
    }
    assert.ok(plain instanceof Error, `caso ${k}: sopra il limite il blocco normale è rifiutato`);
    let two: State | Error;
    try { let t = s; for (const id of list) t = act(t, { type: 'order.unprepare', orderId: id, reason: `blocco del lotto ${L} («Annulla pronto e blocca»)` }); two = block(t, want); } catch (e) { two = e as Error; }
    if (one instanceof Error || two instanceof Error) { assert.equal(String(one instanceof Error ? one.message : 'accettato'), String(two instanceof Error ? two.message : 'accettato'), `caso ${k}`); continue; }
    combined++; check(one);
    assert.deepEqual(one.lots, two.lots, `caso ${k}: lotti`);
    for (const id of ids) { const x = order(one, id); const y = order(two, id); assert.deepEqual([x.status, x.lines, x.toProduce, x.prepared], [y.status, y.lines, y.toProduce, y.prepared], `caso ${k}: ordine`); }
    assert.deepEqual(blockReadyOrders(one, lotId(one, L)).orders, [], 'dopo, il lotto non è più in ordini pronti');
    assert.equal(lot(one).blocked, want);
  }
  assert.ok(combined > 40 && stopped > 5 && plainRefused > 30 && notNeeded > 100, `uniti ${combined}, fermati ${stopped}, rifiutati prima ${plainRefused}, non serve ${notNeeded}`);
});

const NOT_NEEDED = (blocked: number, limit: number) => `Non serve annullare il pronto: bloccando ${blocked} CRT la merce degli ordini pronti non si tocca (si arriva fino a ${limit} senza toccarla). Premi «Conferma e salva».`;

test('caso 14: blocco nella parte non pronta = «Annulla pronto e blocca» rifiutato, il pronto resta', () => {
  let s = base(); s = newOrder(s, '8101', [[L, 150]]); const a = lastOrder(s); s = prepare(s, a);
  assert.equal(blockReadyLimit(s, lotId(s, L)), 50);
  const before = JSON.stringify(s);
  rejects(() => block(s, 10, [a]), NOT_NEEDED(10, 50));
  rejects(() => block(s, 50, [a]), NOT_NEEDED(50, 50));
  assert.equal(JSON.stringify(s), before);
  const plain = check(block(s, 10)); assert.equal(order(plain, a).status, 'prepared'); assert.equal(lot(plain).blocked, 10);
  const one = check(block(s, 51, [a])); assert.equal(order(one, a).status, 'reserved'); assert.equal(lot(one).blocked, 51);
});

test('caso 15: il limite conta la merce degli ordini non pronti (prima si toglie a loro)', () => {
  let s = base(); s = newOrder(s, '8101', [[L, 100]]); const a = lastOrder(s); s = prepare(s, a); s = newOrder(s, '8102', [[L, 50]]);
  assert.equal(blockReadyLimit(s, lotId(s, L)), 100);
  rejects(() => block(s, 100, [a]), NOT_NEEDED(100, 100));
  check(block(s, 100)); rejects(() => block(s, 101), OLD('Market PROVA Bianchi'));
  assert.equal(order(check(block(s, 101, [a])), a).status, 'reserved');
});

test('caso 16: il messaggio dice quali ordini hanno preso subito altri lotti', () => {
  let s = base(); s = newOrder(s, '8101', [[L, 150]]); const a = lastOrder(s); s = prepare(s, a);
  const after = check(block(s, 200, [a]));
  assert.deepEqual(order(after, a).lines.map(l => after.lots.find(x => x.id === l.lotId)!.code), ['261205']);
  assert.equal(blockReadyTaken(s, after, [a]), 'L’ordine ha preso subito altri lotti: Market PROVA Bianchi (lotto 261205). Ristampa il foglio del magazzino.');
  // Senza altri lotti validi (261205 tutto bloccato) la parte tolta va «da produrre»: nessuna frase.
  const none = check(act(s, { type: 'lot.block', lotId: lotId(s, '261205'), blocked: 100 }));
  const small = check(block(none, 60, [a]));
  assert.equal(order(small, a).toProduce?.[0]?.quantity, 10);
  assert.equal(blockReadyTaken(none, small, [a]), '');
});
