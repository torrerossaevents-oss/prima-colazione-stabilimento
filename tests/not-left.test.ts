/**
 * Flusso completo, pezzo F7 (progetto v2/v3/v4): «Merce non partita» (order.notLeft) e storni.
 * Con lo scarico automatico al numero del documento (F6) il magazzino scende quando si salva il numero; se poi la merce
 * non parte, l'amministrazione sceglie una strada:
 * - «Parte più tardi» (later): giorno e posto (cella o camion) obbligatori, nessun movimento, voce «spostato» e avviso
 *   sulla catena del freddo; avviso se un lotto dell'uscita scade prima del giorno;
 * - «Non parte più» (never): storno per lotto (movimento 'dispatch' positivo), merce bloccata nel suo lotto, shipped
 *   ridotto, voce «annullato» (annulla il documento in TeamSystem); l'ordine resta chiuso, annullato se non è partito niente.
 * Una volta per strada e per uscita ('later' poi 'never' sì, il contrario no). Solo amministrazione, anche per chi ritira.
 * Casi C4, ritiro, seconda volta, uscite più di una, ordine ancora aperto, documento condiviso, porte (consegna non
 * riuscita, reso, lotto corretto, ts.cancel, archivio, API con lo stesso requestId), prova a caso con seme fisso 20261219.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { notLeftColdText, orderSheetCode, validateState, type Action, type LoadPallet, type State } from '../lib/domain.ts';
import { archiveNeeds } from '../lib/archive.ts';
import { canRecordAction } from '../lib/permissions.ts';
import { movesFromAudit, recallLot } from '../lib/lot-recall.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';
import { act, base, check, customer, lastOrder, lotId, newOrder, NOW, order, rejects, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const M1 = 'Furgone PROVA 1';
const P = (s: State, orderId: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.prepare', orderId, ...extra } as Action);
const ISSUE = (s: State, orderId: string, number: string) => act(s, { type: 'ts.issue', entries: [{ ref: order(s, orderId).ts!.ref, number, date: TODAY }], source: 'mano' });
const NL = (s: State, orderId: string, extra: Record<string, unknown>) => act(s, { type: 'order.notLeft', orderId, n: 1, reason: 'Camion guasto (prova)', ...extra } as Action);
const pal = (s: State, k: LoadPallet['k'], ...rows: [string, number][]): LoadPallet => ({ k, r: rows.map(([code, q]) => [lotId(s, code), q]) });
const lot = (s: State, code: string) => s.lots.find(l => l.code === code)!;
const lastMoves = (s: State) => s.audit.at(-1)!.moves ?? [];
const fixes = (s: State, kind: string) => (s.tsFixes ?? []).filter(f => f.kind === kind);

/** Market PROVA Bianchi (consegniamo noi): 54 + 10, pedane e mezzo M1, 2 EPAL, DDT 812 con lo scarico automatico. */
function departedNoi(): { s: State; a: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]]); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261206', 10])], vehicleId: vehicleId(s, M1), epalOut: 2 } });
  s = send(s, [a]);
  s = ISSUE(s, a, '812');
  assert.equal(order(s, a).status, 'dispatched');
  return { s, a };
}
/** Forno PROVA Verdi (ritira): 30 dal lotto 261205, fattura accompagnatoria 45 con lo scarico automatico. */
function departedRitira(): { s: State; a: string } {
  let s = base();
  s = newOrder(s, '8103', [['261205', 30]]); const a = lastOrder(s);
  s = P(s, a); s = send(s, [a], 'FA'); s = ISSUE(s, a, '45');
  assert.equal(order(s, a).status, 'dispatched');
  return { s, a };
}

test('C4 «Parte più tardi»: nessun movimento, voce «spostato», testo sulla catena del freddo', () => {
  const made = departedNoi(); const { a } = made; let { s } = made;
  const before = structuredClone(s.lots);
  s = NL(s, a, { mode: 'later', day: '2026-12-14', where: 'camion' });
  assert.deepEqual(lastMoves(s), [], 'nessun movimento');
  assert.deepEqual(s.lots, before, 'giacenze invariate');
  const o = order(s, a);
  assert.equal(o.status, 'dispatched');
  assert.deepEqual(o.documents.at(-1)!.late, { at: NOW, day: '2026-12-14', where: 'camion', reason: 'Camion guasto (prova)' });
  assert.equal(o.documents.at(-1)!.notLeft, undefined);
  const fix = fixes(s, 'spostato');
  assert.equal(fix.length, 1);
  assert.equal(fix[0].text, 'Merce non partita con il DDT 812 del 11/12/2026: parte lunedì 14/12/2026. Correggi la data del trasporto in TeamSystem.');
  assert.equal(fix[0].orderId, a);
  const detail = s.audit.at(-1)!.detail;
  assert.equal(s.audit.at(-1)!.action, 'order.notLeft');
  assert.equal(detail, `Ordine Market PROVA Bianchi, uscita 1 (DDT 812 del 11/12/2026): merce non partita, parte più tardi, lunedì 14/12/2026. Motivo: Camion guasto (prova). ${notLeftColdText('camion')} Nessun movimento: la giacenza resta quella già scaricata.`);
  assert.equal(notLeftColdText('camion'), 'Merce surgelata ferma sul camion: controlla la temperatura (catena del freddo) prima di farla ripartire; se non è sicura usa «Non parte più».');
  assert.equal(notLeftColdText('cella'), 'Merce surgelata ferma in cella: controlla la temperatura (catena del freddo) prima di farla ripartire; se non è sicura usa «Non parte più».');
  check(s);
});

test('«Parte più tardi» in cella con un lotto che scade prima del giorno: avviso come nello spostamento della consegna', () => {
  let s = base();
  s = act(s, { type: 'lot.receive', lot: { productId: s.products.find(p => p.code === '00210')!.id, code: '261130', expiry: '2026-12-12', area: 'Cella PROVA', quantity: 20 } });
  s = newOrder(s, '8103', [['261130', 20]]); const a = lastOrder(s);
  s = P(s, a); s = send(s, [a], 'FA'); s = ISSUE(s, a, '46');
  s = NL(s, a, { mode: 'later', day: '2026-12-14', where: 'cella' });
  const detail = s.audit.at(-1)!.detail;
  assert.match(detail, /Merce surgelata ferma in cella: controlla la temperatura/);
  assert.match(detail, / Attenzione: il lotto 261130 di 00210 scade il 12\/12\/2026, prima della consegna\.$/);
  assert.equal(fixes(s, 'spostato')[0].text, 'Merce non partita con la fattura accompagnatoria 46 del 11/12/2026: parte lunedì 14/12/2026. Correggi la data del trasporto in TeamSystem.');
  check(s);
});

test('«Parte più tardi»: giorno, posto e motivo obbligatori; niente giorni passati o oltre 180', () => {
  const { s, a } = departedNoi();
  rejects(() => NL(s, a, { mode: 'later', where: 'cella' }), 'Giorno della partenza: inserisci un valore valido (massimo 10 caratteri).');
  rejects(() => NL(s, a, { mode: 'later', day: '2026-12-14' }), 'Dove resta la merce: in cella oppure sul camion.');
  rejects(() => NL(s, a, { mode: 'later', day: '2026-12-14', where: 'furgone' }), 'Dove resta la merce: in cella oppure sul camion.');
  rejects(() => NL(s, a, { mode: 'later', day: '2026-12-10', where: 'cella' }), 'Il giorno della partenza non può essere nel passato.');
  rejects(() => NL(s, a, { mode: 'later', day: '2027-06-30', where: 'cella' }), 'Giorno della partenza: al massimo fra 180 giorni.');
  rejects(() => NL(s, a, { mode: 'later', day: '2026-12-14', where: 'cella', reason: ' ' }), 'Motivo: inserisci un valore valido (massimo 300 caratteri).');
  rejects(() => NL(s, a, { mode: 'forse' }), 'Scegli «Parte più tardi» oppure «Non parte più».');
  rejects(() => NL(s, a, { mode: 'never', n: 2 }), 'Uscita 2 non trovata in questo ordine.');
  rejects(() => act(s, { type: 'order.notLeft', orderId: 'nessuno', n: 1, mode: 'never', reason: 'Prova' } as Action), 'Ordine non trovato.');
});

test('C4 «Non parte più»: storno per lotto, merce bloccata, conto del lotto a 0, il richiamo vede i due movimenti', () => {
  const made = departedNoi(); const { a } = made; let { s } = made;
  assert.equal(lot(s, '261204').quantity, 146); assert.equal(s.epal![customer(s, '8101').id].balance, 2);
  s = NL(s, a, { mode: 'never', reason: 'Il cliente non la vuole più (prova)' });
  assert.deepEqual(lastMoves(s).map(m => [s.lots.find(l => l.id === m.lotId)!.code, m.delta, m.kind]), [['261204', 54, 'dispatch'], ['261206', 10, 'dispatch']]);
  assert.equal(lot(s, '261204').quantity, 200); assert.equal(lot(s, '261204').blocked, 54);
  assert.equal(lot(s, '261206').quantity, 100); assert.equal(lot(s, '261206').blocked, 10);
  const o = order(s, a);
  assert.deepEqual(o.lines.map(l => l.shipped), [0, 0]);
  assert.equal(o.status, 'cancelled', 'non è partito niente');
  assert.equal(o.cancelNote, 'Non parte più: Il cliente non la vuole più (prova)');
  assert.deepEqual(o.documents.at(-1)!.notLeft, { at: NOW, reason: 'Il cliente non la vuole più (prova)' });
  assert.equal(o.documents.at(-1)!.load?.pallets, 2, 'le pedane dell’uscita restano');
  assert.equal(s.epal![customer(s, '8101').id].balance, 0, 'EPAL come prima della partenza');
  const fix = fixes(s, 'annullato');
  assert.equal(fix.length, 1);
  assert.equal(fix[0].text, 'Merce non partita, non parte più (Market PROVA Bianchi): annulla il DDT 812 del 11/12/2026 in TeamSystem.');
  assert.equal(s.audit.at(-1)!.detail, 'Ordine Market PROVA Bianchi, uscita 1 (DDT 812 del 11/12/2026): la merce non parte più. Motivo: Il cliente non la vuole più (prova). Merce tornata nel suo lotto e bloccata: 00123 lotto 261204 × 54; 00124 lotto 261206 × 10. Controllo della catena del freddo prima di sbloccarla. Ordine chiuso: non è partito niente. EPAL tornate come prima della partenza: consegnate 2, rese 0 (saldo Market PROVA Bianchi 2 → 0). Da fare in TeamSystem: annulla il DDT 812 del 11/12/2026.');
  // Il richiamo: tutti e due i movimenti, partiti 0, conto che torna.
  const moves = movesFromAudit(s.audit).filter(m => m.lotId === lotId(s, '261204') && m.kind === 'dispatch');
  assert.deepEqual(moves.map(m => [m.delta, m.action]), [[-54, 'ts.issue'], [54, 'order.notLeft']]);
  const r = recallLot({ state: s, lot: '261204', moves: movesFromAudit(s.audit), archiveIncluded: false, today: TODAY });
  assert.ok(r.items[0].balance.shipped === 0, 'partiti 0'); assert.equal(r.items[0].balance.diff, 0);
  assert.equal(lot(s, '261204').quantity - lot(s, '261204').blocked, 146, 'la merce bloccata non è libera');
  check(s);
});

test('ritira il cliente: tutte e due le strade funzionano (fattura accompagnatoria)', () => {
  const made = departedRitira();
  let s = NL(made.s, made.a, { mode: 'later', day: '2026-12-12', where: 'cella' });
  assert.equal(order(s, made.a).documents.at(-1)!.late?.where, 'cella');
  assert.deepEqual(lastMoves(s), []);
  s = NL(s, made.a, { mode: 'never' });
  assert.equal(lot(s, '261205').quantity, 100); assert.equal(lot(s, '261205').blocked, 30);
  assert.equal(order(s, made.a).status, 'cancelled');
  assert.equal(fixes(s, 'annullato')[0].text, 'Merce non partita, non parte più (Forno PROVA Verdi): annulla la fattura accompagnatoria 45 del 11/12/2026 in TeamSystem.');
  assert.equal(fixes(s, 'spostato').length, 0, 'la voce «spostato» di questo documento non serve più');
  check(s);
});

test('seconda volta sulla stessa uscita: rifiutata; «Parte più tardi» poi «Non parte più» sì, il contrario no', () => {
  const made = departedNoi();
  let s = NL(made.s, made.a, { mode: 'later', day: '2026-12-14', where: 'camion' });
  rejects(() => NL(s, made.a, { mode: 'later', day: '2026-12-15', where: 'cella' }), '«Parte più tardi» per l’uscita 1 è già registrato.');
  s = NL(s, made.a, { mode: 'never' });
  rejects(() => NL(s, made.a, { mode: 'never' }), '«Non parte più» per l’uscita 1 è già registrato.');
  rejects(() => NL(s, made.a, { mode: 'later', day: '2026-12-15', where: 'cella' }), '«Non parte più» per l’uscita 1 è già registrato.');
  check(s);
});

test('due uscite partite: «Non parte più» sull’uscita 1 lascia l’uscita 2; l’ordine resta chiuso (partito)', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 60], ['261206', 40]]); const a = lastOrder(s);
  // Uscita 1: 60, la seconda riga a 0 «Non sta sul mezzo» (un solo camion).
  s = P(s, a, { lines: [{ lotId: lotId(s, '261204'), quantity: 60 }, { lotId: lotId(s, '261206'), quantity: 0, reason: 'mezzo' }], load: { pallets: [pal(s, 'mista', ['261204', 60])], vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]); s = ISSUE(s, a, '820');
  assert.equal(order(s, a).status, 'partial');
  // Ordine ancora aperto: «Non parte più» rifiutata finché il resto non si annulla.
  rejects(() => NL(s, a, { mode: 'never' }), 'L’ordine di Market PROVA Bianchi ha ancora merce da far partire: prima annulla il resto dell’ordine (Annulla ordine), poi registra «Non parte più».');
  s = P(s, a, { load: { pallets: [pal(s, 'mista', ['261206', 40])], vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]); s = ISSUE(s, a, '821');
  assert.equal(order(s, a).status, 'dispatched');
  s = NL(s, a, { mode: 'never' });
  const o = order(s, a);
  assert.equal(o.status, 'dispatched', 'resta partita l’uscita 2');
  assert.deepEqual(o.lines.map(l => [lot(s, s.lots.find(x => x.id === l.lotId)!.code).code, l.shipped]), [['261204', 0], ['261206', 40]]);
  assert.equal(lot(s, '261204').quantity, 200); assert.equal(lot(s, '261204').blocked, 60);
  assert.equal(lot(s, '261206').quantity, 60); assert.equal(lot(s, '261206').blocked, 0);
  assert.match(s.audit.at(-1)!.detail, /Ordine chiuso: restano partite le altre uscite\./);
  assert.equal(o.documents.filter(d => d.notLeft).length, 1);
  check(s);
});

test('ordine ancora aperto: dopo «Annulla ordine» lo storno si fa e l’ordine resta annullato', () => {
  let s = base();
  s = newOrder(s, '8103', [['261205', 30], ['261207', 10]]); const a = lastOrder(s);
  s = P(s, a, { lines: [{ lotId: lotId(s, '261205'), quantity: 30 }, { lotId: lotId(s, '261207'), quantity: 0, reason: 'mancano' }] });
  s = send(s, [a], 'FA'); s = ISSUE(s, a, '47');
  assert.equal(order(s, a).status, 'partial');
  s = act(s, { type: 'order.cancel', orderId: a, reason: 'Il cliente rinuncia (prova)' });
  s = NL(s, a, { mode: 'never' });
  assert.equal(order(s, a).status, 'cancelled');
  assert.equal(order(s, a).cancelNote, 'Il cliente rinuncia (prova)', 'il motivo dell’annullamento resta');
  assert.equal(lot(s, '261205').quantity, 100); assert.equal(lot(s, '261205').blocked, 30);
  check(s);
});

test('documento condiviso da due ordini: storno solo del primo, la voce dice di correggere (non annullare), EPAL da controllare', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 10]]); const b = lastOrder(s);
  s = P(s, a, { load: { pallets: [pal(s, 'strati', ['261204', 20])], vehicleId: vehicleId(s, M1), epalOut: 1 } });
  s = P(s, b, { load: { pallets: [pal(s, 'strati', ['261206', 10])], vehicleId: vehicleId(s, M1), epalOut: 1 } });
  s = send(s, [a, b]); s = ISSUE(s, a, '813');
  s = NL(s, a, { mode: 'never' });
  assert.equal(lot(s, '261204').quantity, 200); assert.equal(lot(s, '261206').quantity, 90, 'l’altro ordine resta partito');
  assert.equal(order(s, b).status, 'dispatched');
  assert.equal(fixes(s, 'annullato')[0].text, 'Merce non partita, non parte più (Market PROVA Bianchi): correggi il DDT 813 del 11/12/2026 in TeamSystem togliendo questa merce (nel documento c’è anche merce di altri ordini).');
  assert.equal(s.epal![customer(s, '8101').id].balance, 2, 'saldo EPAL non cambiato (1 + 1: ogni ordine le sue, difetto 5 della revisione #78)');
  assert.match(s.audit.at(-1)!.detail, /Saldo EPAL non cambiato: nello stesso documento c’è merce di altri ordini\./);
  // Anche il secondo: ora la voce dice di annullare e le EPAL del documento tornano.
  s = NL(s, b, { mode: 'never' });
  assert.equal(lot(s, '261206').quantity, 100);
  assert.equal(s.epal![customer(s, '8101').id].balance, 0, 'EPAL del documento (di tutti e due gli ordini) tornate una volta');
  assert.equal(fixes(s, 'annullato').at(-1)!.text, 'Merce non partita, non parte più (Market PROVA Bianchi): annulla il DDT 813 del 11/12/2026 in TeamSystem.');
  check(s);
});

test('porte: consegna non riuscita, reso, lotto corretto e ts.cancel dopo lo storno; «Non parte più» dopo una consegna non riuscita', () => {
  const made = departedNoi(); const { a } = made;
  const s = NL(made.s, a, { mode: 'never' });
  rejects(() => act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Prova' }), 'La merce dell’uscita 1 non è partita («Non parte più»): la consegna non riuscita non serve.');
  rejects(() => act(s, { type: 'lot.return', lot: { productId: s.products[0].id, code: '261204', expiry: '2027-12-04', area: '', quantity: 5 }, reason: 'Rientro (prova)', reference: 'DDT 812 del 11/12/2026' }), 'Con il DDT 812 la merce del lotto 261204 non è partita («Non parte più»): niente reso.');
  rejects(() => act(s, { type: 'order.fixShippedLot', orderId: a, n: 1, fromLotId: lotId(s, '261204'), toLotId: lotId(s, '261205'), quantity: 5, reason: 'Prova', responsible: 'Ufficio PROVA' }), 'La merce dell’uscita 1 non è partita («Non parte più»): niente da correggere.');
  // Consegna non riuscita prima: la merce è partita, «Merce non partita» non vale.
  const failed = act(made.s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)' });
  rejects(() => NL(failed, a, { mode: 'never' }), 'Per l’uscita 1 è già registrata la consegna non riuscita: la merce è partita.');
  rejects(() => NL(failed, a, { mode: 'later', day: '2026-12-14', where: 'cella' }), 'Per l’uscita 1 è già registrata la consegna non riuscita: la merce è partita.');
  // Un reso con il documento: la merce è partita.
  const back = act(made.s, { type: 'lot.return', lot: { productId: s.products[0].id, code: '261204', expiry: '2027-12-04', area: '', quantity: 5 }, reason: 'Rientro (prova)', reference: 'DDT 812 del 11/12/2026' });
  rejects(() => NL(back, a, { mode: 'never' }), 'Per l’uscita 1 ci sono già dei resi: la merce è partita. Usa «Reso».');
  // ts.cancel su un ordine già scaricato: rimanda a «Merce non partita».
  rejects(() => act(made.s, { type: 'ts.cancel', orderIds: [a], reason: 'Prova' }), 'L’ordine di Market PROVA Bianchi è già scaricato con DDT 812 del 11/12/2026: se la merce non è partita usa «Merce non partita» nella scheda dell’ordine.');
});

test('porte: solo l’amministrazione; archivio; forma nello stato', () => {
  const action = { type: 'order.notLeft', orderId: 'o1', n: 1, mode: 'never', reason: 'Prova' };
  assert.equal(canRecordAction('laboratorio', action), false);
  assert.equal(canRecordAction('amministrazione', action), true);
  const { s, a } = departedNoi();
  const empty = { ...s, orders: [] };
  assert.deepEqual(archiveNeeds({ ...action, orderId: a } as Action, empty).order, [a], 'un ordine archiviato torna');
  assert.deepEqual(archiveNeeds({ ...action, orderId: a } as Action, s).order, [], 'già caldo');
  const done = NL(NL(s, a, { mode: 'later', day: '2026-12-14', where: 'cella' }), a, { mode: 'never' });
  validateState(done);
  for (const bad of [
    (x: State) => { order(x, a).documents.at(-1)!.late = { at: NOW, day: '14/12/2026', where: 'cella', reason: 'x' }; },
    (x: State) => { (order(x, a).documents.at(-1)!.late as unknown as Record<string, unknown>).where = 'furgone'; },
    (x: State) => { (order(x, a).documents.at(-1)!.late as unknown as Record<string, unknown>).reason = 3; },
    (x: State) => { (order(x, a).documents.at(-1) as unknown as Record<string, unknown>).notLeft = 'sì'; },
    (x: State) => { (order(x, a).documents.at(-1)!.notLeft as unknown as Record<string, unknown>).at = undefined; },
  ]) { const x = structuredClone(done); bad(x); assert.throws(() => validateState(x), /dati della partenza/); }
});

test('[sqlite] API: «Non parte più» con lo stesso requestId non storna due volte', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  type Route = { POST: (r: Request) => Promise<Response> };
  type Body = { state: State; version: number; error?: string };
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const origin = 'https://stabilimento.example';
  const headers = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
  let version = 0; let seq = 0;
  const post = async (action: Action, requestId = `storno-prova-${++seq}`) => {
    const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers, body: JSON.stringify({ action, expectedVersion: version, requestId }) }));
    const body = await res.json() as Body; if (res.ok) version = body.version;
    assert.equal(res.status, 200, body.error); return body.state;
  };
  try {
    await post({ type: 'carichi.update', settings: { autoUnload: true } }); // spento di base (revisione #78, difetto 6)
    let s = await post({ type: 'product.add', product: { code: 'PROVA-71', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    s = await post({ type: 'lot.receive', lot: { productId: s.products[0].id, code: '261211', expiry: '2099-12-11', area: 'Cella PROVA', quantity: 40 } });
    s = await post({ type: 'order.create', order: { customer: 'Forno PROVA Verdi', delivery: 'ritira', lines: [{ productId: s.products[0].id, quantity: 20 }] } });
    const orderId = s.orders[0].id;
    await post({ type: 'order.prepare', orderId, sheet: orderSheetCode(s.orders[0]) });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());
    s = await post({ type: 'ts.issue', entries: [{ orderIds: [orderId], kind: 'FA', number: '71', date: today }], source: 'mano' });
    assert.equal(s.lots[0].quantity, 20);
    const never: Action = { type: 'order.notLeft', orderId, n: 1, mode: 'never', reason: 'Il cliente non passa più (prova)' };
    s = await post(never, 'storno-71');
    assert.deepEqual([s.lots[0].quantity, s.lots[0].blocked], [40, 20]);
    s = await post(never, 'storno-71');
    assert.deepEqual([s.lots[0].quantity, s.lots[0].blocked], [40, 20], 'stessa richiesta: nessun secondo storno');
    assert.equal(s.orders[0].status, 'cancelled'); assert.ok(s.orders[0].documents.at(-1)!.notLeft);
  } finally { await t.close(); }
});

/* ---------- Prova a caso: il conto del lotto torna sempre, lo storno è esatto, mai due volte ---------- */

function rng(seed: number) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('prova a caso, seme 20261219, 400 casi: storno esatto per lotto, nessun movimento con «più tardi», mai due volte', () => {
  const rand = rng(20261219); const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const seen = { later: 0, never: 0, refused: 0, twoExits: 0, cancelled: 0 };
  for (let i = 0; i < 400; i++) {
    let s = base();
    const who = pick(['8101', '8101', '8103'] as const);
    const lines: [string, number][] = [['261204', 1 + Math.floor(rand() * 80)]];
    if (rand() < 0.6) lines.push(['261206', 1 + Math.floor(rand() * 40)]);
    s = newOrder(s, who, lines); const a = lastOrder(s);
    const kind = who === '8103' ? 'FA' : 'DDT';
    const twoExits = lines.length === 2 && rand() < 0.4;
    const exit = (rows: [string, number][], number: string) => {
      const o = order(s, a);
      const ls = o.lines.filter(l => l.quantity > l.shipped).map(l => { const code = s.lots.find(x => x.id === l.lotId)!.code; const q = rows.find(r => r[0] === code)?.[1] ?? 0; return { lotId: l.lotId, quantity: q, ...(q < l.quantity - l.shipped ? { reason: 'mezzo' } : {}) }; });
      const load = { pallets: [{ k: 'mista' as const, r: ls.filter(l => l.quantity > 0).map(l => [l.lotId, l.quantity] as [string, number]) }], ...(who === '8101' ? { vehicleId: vehicleId(s, M1) } : {}), epalOut: Math.floor(rand() * 3) };
      s = P(s, a, { lines: ls, load }); s = send(s, [a], kind); s = ISSUE(s, a, number);
    };
    if (twoExits) { seen.twoExits++; exit([lines[0]], String(600 + 2 * i)); exit([lines[1]], String(601 + 2 * i)); }
    else exit(lines, String(600 + 2 * i));
    assert.equal(order(s, a).status, 'dispatched', `caso ${i}`);
    const exits = twoExits ? 2 : 1;
    const done = new Map<number, Set<string>>();
    for (let step = 0; step < 4; step++) {
      const n = 1 + Math.floor(rand() * exits); const mode = pick(['later', 'later', 'never'] as const);
      const extra = mode === 'later' ? { day: pick(['2026-12-11', '2026-12-12', '2026-12-20', '2026-12-10']), where: pick(['cella', 'camion', 'furgone']) } : {};
      const before = s; const prev = done.get(n) ?? new Set<string>();
      const validLater = mode !== 'later' || (extra.day !== '2026-12-10' && extra.where !== 'furgone');
      const allowed = validLater && !prev.has('never') && !(mode === 'later' && prev.has('later'));
      let after: State | undefined;
      try { after = act(s, { type: 'order.notLeft', orderId: a, n, mode, reason: 'Prova a caso', ...extra } as Action); }
      catch (e) { assert.equal((e as Error).name, 'DomainError', `caso ${i}: ${(e as Error).message}`); }
      assert.equal(Boolean(after), allowed, `caso ${i}, passo ${step}: ${mode} sull’uscita ${n} (${[...prev].join(',')})`);
      if (!after) { seen.refused++; continue; }
      prev.add(mode); done.set(n, prev); s = after;
      const exitQty = new Map<string, number>();
      for (const d of order(before, a).documents.filter(d => d.n === n && d.quantities.length)) for (const q of d.quantities) exitQty.set(q.lotId, (exitQty.get(q.lotId) ?? 0) + q.quantity);
      if (mode === 'later') {
        seen.later++;
        assert.deepEqual(lastMoves(s), []); assert.deepEqual(s.lots, before.lots);
      } else {
        seen.never++;
        assert.deepEqual(lastMoves(s).map(m => [m.lotId, m.delta, m.kind]).sort(), [...exitQty].map(([id, q]) => [id, q, 'dispatch']).sort());
        for (const l of s.lots) {
          const prevLot = before.lots.find(x => x.id === l.id)!; const q = exitQty.get(l.id) ?? 0;
          assert.deepEqual([l.quantity, l.blocked], [prevLot.quantity + q, prevLot.blocked + q], `caso ${i}, lotto ${l.code}`);
        }
      }
      // shipped = merce delle uscite ancora partite; stato: annullato solo se non è partito niente.
      const o = order(s, a);
      const sent = new Map<string, number>();
      for (const d of o.documents) if (d.quantities.length && !o.documents.some(x => x.n === d.n && x.notLeft)) for (const q of d.quantities) sent.set(q.lotId, (sent.get(q.lotId) ?? 0) + q.quantity);
      for (const l of o.lines) assert.equal(l.shipped, sent.get(l.lotId) ?? 0, `caso ${i}`);
      assert.equal(o.status, o.lines.some(l => l.shipped > 0) ? 'dispatched' : 'cancelled', `caso ${i}`);
      if (o.status === 'cancelled') seen.cancelled++;
      for (const code of ['261204', '261206']) assert.equal(recallLot({ state: s, lot: code, moves: movesFromAudit(s.audit), archiveIncluded: false, today: TODAY }).items[0].balance.diff, 0);
      check(s);
    }
  }
  // La prova tocca davvero tutte le strade.
  assert.ok(seen.later > 100 && seen.never > 100 && seen.refused > 100 && seen.twoExits > 50 && seen.cancelled > 50, JSON.stringify(seen));
});
