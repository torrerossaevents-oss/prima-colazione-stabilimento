/**
 * Flusso completo, pezzo F6 (progetto v2/v3/v4, R2 «un solo camion»): scarico automatico al numero del documento.
 * Decisione di Teo (flusso a 8 passi, fascicolo 14/12): lo scarico del magazzino avviene da solo quando si salva il numero
 * del documento emesso in TeamSystem (ts.issue), nello stesso evento, solo con il carico confermato, senza «da chiarire»,
 * con la firma uguale a quella passata a TeamSystem e, per «consegniamo noi», con il mezzo delle pedane confermate.
 * Altrimenti il numero si registra e lo scarico no: unloadBlock dice il motivo. ts.issue non fallisce mai per lo scarico.
 * Casi: C3 (uno scarico per ordine e uscita), numero nel documento, due ordini sullo stesso documento, ts.issue ripetuto,
 * firma cambiata / conferma mancante, documento del 31/12 registrato il 2/1 (Move.day), casi 10, 11 e 13 della v4
 * (ordine diviso, un camion), scarico a mano acceso, porte (unloadBlock = scarico). Prova a caso, seme fisso 20261217.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { autoUnloadOn, docReference, initialState, orderSheetCode, orderTsSig, unloadBlock, validateState, type Action, type LoadPallet, type State } from '../lib/domain.ts';
import { movesFromAudit, recallLot } from '../lib/lot-recall.ts';
import { tsMancanze } from '../lib/ts-mancanze.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';
import { act, base, check, customer, dispatch, lastOrder, lotId, newOrder, NOW, order, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const M1 = 'Furgone PROVA 1';
const M2 = 'Furgone PROVA 2';
const P = (s: State, orderId: string, extra: Record<string, unknown> = {}, now = NOW) => act(s, { type: 'order.prepare', orderId, ...extra } as Action, now);
const ISSUE = (s: State, orderId: string, number: string, date = TODAY, now = NOW) =>
  act(s, { type: 'ts.issue', entries: [{ ref: order(s, orderId).ts!.ref, number, date }], source: 'mano' }, now);
const pal = (s: State, k: LoadPallet['k'], ...rows: [string, number][]): LoadPallet => ({ k, r: rows.map(([code, q]) => [lotId(s, code), q]) });
const qty = (s: State, code: string) => s.lots.find(l => l.code === code)!.quantity;
const lastMoves = (s: State) => s.audit.at(-1)!.moves ?? [];
const dispatchMoves = (s: State) => s.audit.flatMap(a => a.moves ?? []).filter(m => m.kind === 'dispatch');

/** Ordine di Market PROVA Bianchi (consegniamo noi), confermato con le pedane e il mezzo M1, passato a TeamSystem. */
function confirmedSent(lines: [string, number][], pallets: (s: State) => LoadPallet[], extra: Record<string, unknown> = {}): { s: State; a: string } {
  let s = base();
  s = newOrder(s, '8101', lines); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: pallets(s), vehicleId: vehicleId(s, M1), epalOut: pallets(s).length, driver: 'Autista PROVA A' }, ...extra });
  s = send(s, [a]);
  return { s, a };
}

test('C3 e numero nel documento: ts.issue con il carico confermato scarica una volta sola, nello stesso evento', () => {
  const made = confirmedSent([['261204', 54], ['261206', 10]], s => [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261206', 10])]);
  const { a } = made; let { s } = made;
  assert.equal(unloadBlock(s, order(s, a), TODAY), 'Manca il numero del documento di TeamSystem.');
  const events = s.audit.length;
  s = ISSUE(s, a, '812');
  assert.equal(s.audit.length, events + 1, 'un solo evento');
  const o = order(s, a); const doc = o.documents.at(-1)!;
  assert.equal(o.status, 'dispatched');
  assert.equal(o.documents.filter(d => d.quantities.length).length, 1, 'una sola uscita');
  assert.deepEqual(doc.doc, { kind: 'DDT', number: '812', date: TODAY });
  assert.equal(doc.reference, docReference({ kind: 'DDT', number: '812', date: TODAY }));
  assert.equal(doc.tsRef, 'PC ' + a.slice(0, 8).toUpperCase() + '-1');
  assert.deepEqual(doc.quantities.map(q => [s.lots.find(l => l.id === q.lotId)!.code, q.quantity]), [['261204', 54], ['261206', 10]]);
  assert.deepEqual(doc.load, { pallets: 2, epalOut: 2, epalIn: 0, vehicleId: vehicleId(s, M1), vehicleName: M1, plate: 'AB123CD', atpClass: 'FRC', atpExpiry: '2027-03', driver: 'Autista PROVA A', day: TODAY });
  assert.deepEqual(lastMoves(s).map(m => [s.lots.find(l => l.id === m.lotId)!.code, m.delta, m.kind, 'day' in m]), [['261204', -54, 'dispatch', false], ['261206', -10, 'dispatch', false]], 'Move.day solo se la data del documento non è oggi');
  assert.equal(qty(s, '261204'), 146); assert.equal(qty(s, '261206'), 90);
  assert.equal(o.ts, undefined, 'documento in TeamSystem consumato'); assert.equal(o.plan, undefined);
  const detail = s.audit.at(-1)!.detail;
  assert.match(detail, /^Documento emesso in TeamSystem: DDT 812 del 11\/12\/2026 per Market PROVA Bianchi/);
  assert.match(detail, /Scarico automatico: Ordine Market PROVA Bianchi: uscita 1 completa, documento DDT 812 del 11\/12\/2026\. Giacenza aggiornata una sola volta\./);
  assert.match(detail, /emesso in TeamSystem/);
  assert.doesNotMatch(detail, /non è servito/);
  assert.equal(s.epal![customer(s, '8101').id].balance, 2, 'EPAL dalla conferma');
  assert.equal(unloadBlock(s, o, TODAY), 'L’ordine non è pronto.');
  check(s);
});

test('ritira il cliente: fattura accompagnatoria, scarico senza mezzo; pedane dalla conferma se ci sono', () => {
  let s = base();
  s = newOrder(s, '8103', [['261205', 30]]); const a = lastOrder(s);
  s = P(s, a);
  s = send(s, [a], 'FA');
  s = ISSUE(s, a, '45');
  const o = order(s, a);
  assert.equal(o.status, 'dispatched');
  assert.deepEqual(o.documents.at(-1)!.doc, { kind: 'FA', number: '45', date: TODAY });
  assert.equal(o.documents.at(-1)!.load, undefined, 'senza pedane confermate nessun carico');
  assert.equal(qty(s, '261205'), 70);
  check(s);
});

test('documento con 1, 2 o 3 ordini: ogni ordine registra le sue pedane e le sue EPAL, una volta sola (revisione del reparto #78, difetto 5)', () => {
  // Tabella entrata → uscita: [pedane/EPAL di ogni ordine] → load.pallets e epalOut di ogni uscita, saldo EPAL del cliente.
  // Il caso con un ordine solo non cambia (era già così prima della correzione).
  const casi: { n: number[]; shared: boolean[] }[] = [
    { n: [2], shared: [false] },
    { n: [1, 3], shared: [false, true] },
    { n: [2, 1, 1], shared: [false, true, true] },
  ];
  const lots = ['261204', '261205', '261206'];
  for (const caso of casi) {
    let s = base(); const ids: string[] = [];
    for (let i = 0; i < caso.n.length; i++) { s = newOrder(s, '8101', [[lots[i], 10 * caso.n[i]]]); ids.push(lastOrder(s)); }
    for (let i = 0; i < ids.length; i++) {
      const pallets = Array.from({ length: caso.n[i] }, () => pal(s, 'strati', [lots[i], 10]));
      s = P(s, ids[i], { load: { pallets, vehicleId: vehicleId(s, M1), epalOut: caso.n[i] } });
    }
    s = send(s, ids);
    s = ISSUE(s, ids[0], '813');
    const docs = ids.map(id => order(s, id).documents.at(-1)!);
    assert.deepEqual(ids.map(id => order(s, id).status), ids.map(() => 'dispatched'));
    assert.deepEqual(docs.map(d => d.load?.pallets), caso.n, `pedane di ogni ordine (${caso.n.join('+')})`);
    assert.deepEqual(docs.map(d => d.load?.epalOut), caso.n, 'EPAL di ogni ordine');
    assert.deepEqual(docs.map(d => d.load?.vehicleId), ids.map(() => vehicleId(s, M1)));
    assert.deepEqual(docs.map(d => d.doc?.shared === true), caso.shared);
    const total = caso.n.reduce((a, b) => a + b, 0);
    assert.equal(s.epal![customer(s, '8101').id].balance, total, 'saldo EPAL = somma, senza doppioni');
    assert.equal(lastMoves(s).length, ids.length, 'un movimento per lotto');
    // Ripetuto: niente di nuovo, nessun doppione.
    const again = act(s, { type: 'ts.issue', entries: [{ orderIds: ids, number: '813', date: TODAY }], source: 'mano' });
    assert.equal(again.epal![customer(again, '8101').id].balance, total, 'ts.issue ripetuto: saldo EPAL uguale');
    assert.deepEqual(ids.map(id => order(again, id).documents.length), ids.map(id => order(s, id).documents.length));
    // «Non parte più» per tutti gli ordini del documento: il saldo EPAL torna a 0, nessuna EPAL persa o tolta due volte.
    let gone = s;
    for (const id of ids) gone = act(gone, { type: 'order.notLeft', orderId: id, n: 1, mode: 'never', reason: 'Camion guasto (prova)', epalBack: true } as Action);
    assert.equal(gone.epal![customer(gone, '8101').id].balance, 0, `non parte più nessuno (${caso.n.join('+')}): saldo EPAL a 0`);
    check(gone);
    check(s);
  }
});

test('partenza a mano di un ordine su documento condiviso: pedane ed EPAL restano sul primo (come prima)', () => {
  let s = act(base(), { type: 'carichi.update', settings: { autoUnload: false } });
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261206', 10]]); const b = lastOrder(s);
  s = P(s, a, { load: { pallets: [pal(s, 'strati', ['261204', 20])], vehicleId: vehicleId(s, M1), epalOut: 1 } });
  s = P(s, b, { load: { pallets: [pal(s, 'strati', ['261206', 10])], vehicleId: vehicleId(s, M1), epalOut: 1 } });
  s = send(s, [a, b]);
  s = ISSUE(s, a, '813');
  s = act(s, { type: 'order.dispatch', orderId: a, load: { pallets: 2, epalOut: 2, vehicleId: vehicleId(s, M1) } } as Action);
  assert.throws(() => act(s, { type: 'order.dispatch', orderId: b, load: { pallets: 1, epalOut: 1, vehicleId: vehicleId(s, M1) } } as Action), /pedane, EPAL e mezzo sono già lì/);
  s = act(s, { type: 'order.dispatch', orderId: b } as Action);
  assert.equal(order(s, b).documents.at(-1)!.load, undefined);
  assert.equal(s.epal![customer(s, '8101').id].balance, 2);
  check(s);
});

test('ts.issue ripetuto (per riferimento o per ordini): «già registrato», nessun secondo scarico', () => {
  const made = confirmedSent([['261204', 20]], s => [pal(s, 'strati', ['261204', 20])]);
  const { a } = made; let { s } = made;
  const ref = order(s, a).ts!.ref;
  s = ISSUE(s, a, '814');
  assert.equal(qty(s, '261204'), 180);
  s = act(s, { type: 'ts.issue', entries: [{ ref, number: '814', date: TODAY }], source: 'mano' });
  assert.equal(lastMoves(s).length, 0, 'nessun movimento');
  assert.match(s.audit.at(-1)!.detail, /già registrato/);
  s = act(s, { type: 'ts.issue', entries: [{ orderIds: [a], number: '814', date: TODAY }], source: 'mano' });
  assert.equal(lastMoves(s).length, 0);
  assert.equal(qty(s, '261204'), 180, 'scaricato una volta sola');
  assert.equal(dispatchMoves(s).length, 1);
  // Unione finale: stesso numero e stessa data ma l'altro tipo (fattura invece di DDT) non è lo stesso documento, niente
  // «già registrato» in silenzio: rifiuto visibile che rimanda a «Correggi documento» (revisione del reparto 17/12; tabella
  // completa in tests/ts-tipo-diverso.test.ts).
  assert.throws(() => act(s, { type: 'ts.issue', entries: [{ orderIds: [a], kind: 'FA', number: '814', date: TODAY }], source: 'mano' }), /DDT 814 del 11\/12\/2026 già registrato per Market PROVA Bianchi e la merce è già scaricata: con il tipo «Fattura accompagnatoria» non è lo stesso documento\. Per cambiare il tipo usa «Correggi documento» \(scheda dell’ordine › Altro\)\.$/);
  assert.throws(() => act(s, { type: 'ts.issue', entries: [{ ref, kind: 'FA', number: '814', date: TODAY }], source: 'mano' }), /Per cambiare il tipo usa «Correggi documento»/);
  check(s);
});

test('stesso requestId dall’API: nessun secondo scarico', async () => {
  const t = await sqliteDb(); setEnv(t.db);
  type Route = { POST: (r: Request) => Promise<Response> };
  type Body = { state: State; version: number; error?: string };
  const workspace = await loadRoute<Route>('app/api/workspace/route.ts');
  const origin = 'https://stabilimento.example';
  const headers = { origin, 'oai-authenticated-user-id': 'test-owner', 'content-type': 'application/json' };
  let version = 0; let seq = 0;
  const post = async (action: Action, requestId = `scarico-prova-${++seq}`) => {
    const res = await workspace.POST(new Request(origin + '/api/workspace', { method: 'POST', headers, body: JSON.stringify({ action, expectedVersion: version, requestId }) }));
    const body = await res.json() as Body; if (res.ok) version = body.version;
    assert.equal(res.status, 200, body.error); return body.state;
  };
  try {
    await post({ type: 'carichi.update', settings: { autoUnload: true } }); // spento di base (revisione #78, difetto 6)
    let s = await post({ type: 'product.add', product: { code: 'PROVA-81', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
    s = await post({ type: 'lot.receive', lot: { productId: s.products[0].id, code: '261211', expiry: '2099-12-11', area: 'Cella PROVA', quantity: 40 } });
    s = await post({ type: 'order.create', order: { customer: 'Forno PROVA Verdi', delivery: 'ritira', lines: [{ productId: s.products[0].id, quantity: 20 }] } });
    const orderId = s.orders[0].id;
    await post({ type: 'order.prepare', orderId, sheet: orderSheetCode(s.orders[0]) });
    const issue: Action = { type: 'ts.issue', entries: [{ orderIds: [orderId], kind: 'FA', number: '46', date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date()) }], source: 'mano' };
    s = await post(issue, 'numero-46');
    assert.equal(s.lots[0].quantity, 20);
    s = await post(issue, 'numero-46');
    assert.equal(s.lots[0].quantity, 20, 'stessa richiesta: nessun secondo scarico');
    assert.equal(s.orders[0].documents.filter(d => d.quantities.length).length, 1, 'una sola uscita');
  } finally { await t.close(); }
});

test('firma cambiata dopo il passaggio: numero registrato, nessuno scarico, motivo; lo stesso numero di nuovo = conferma e scarico', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20], ['261206', 10]]); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: [pal(s, 'mista', ['261204', 20], ['261206', 10])], vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]);
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Un cartone in meno (prova)' });
  s = P(s, a, { lines: [{ lotId: lotId(s, '261204'), quantity: 20 }, { lotId: lotId(s, '261206'), quantity: 9, reason: 'mancano' }], load: { pallets: [pal(s, 'mista', ['261204', 20], ['261206', 9])], vehicleId: vehicleId(s, M1) } });
  const sentSig = order(s, a).ts!.sig;
  assert.notEqual(orderTsSig(order(s, a)), sentSig);
  s = ISSUE(s, a, '815');
  const o = order(s, a);
  assert.equal(o.status, 'prepared', 'nessuno scarico'); assert.equal(o.ts!.number, '815', 'numero registrato');
  assert.equal(o.ts!.sig, sentSig, 'la firma resta quella passata a TeamSystem');
  assert.equal(lastMoves(s).length, 0);
  const why = 'Il carico è cambiato dopo il passaggio a TeamSystem: controlla il documento in TeamSystem e registra di nuovo lo stesso numero per confermarlo.';
  assert.equal(unloadBlock(s, o, TODAY), why);
  assert.match(s.audit.at(-1)!.detail, new RegExp(`Scarico non fatto per Market PROVA Bianchi: ${why.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  // L'amministrazione controlla e registra di nuovo lo stesso numero: conferma, firma nuova e scarico.
  s = ISSUE(s, a, '815');
  assert.equal(order(s, a).status, 'partial');
  assert.equal(qty(s, '261204'), 180); assert.equal(qty(s, '261206'), 91);
  check(s);
});

test('conferma mancante (pronto di prima) e «da chiarire»: numero registrato, nessuno scarico, unloadBlock dice il motivo', () => {
  let s = base();
  s = newOrder(s, '8103', [['261205', 10]]); const a = lastOrder(s);
  s = P(s, a);
  // Pronto salvato da una versione di prima: senza la conferma del carico.
  s = structuredClone(s); delete order(s, a).prepared!.confirm; validateState(s);
  s = send(s, [a], 'FA');
  s = ISSUE(s, a, '47');
  assert.equal(order(s, a).status, 'prepared');
  assert.equal(order(s, a).ts!.number, '47');
  assert.equal(unloadBlock(s, order(s, a), TODAY), 'Pronto senza la conferma del carico (ordine di prima): registra la partenza a mano.');
  // La partenza a mano resta possibile.
  s = dispatch(s, a);
  assert.equal(order(s, a).status, 'dispatched'); assert.equal(qty(s, '261205'), 90);
  check(s);
});

test('consegniamo noi senza mezzo nelle pedane, mezzo disattivato o ATP scaduto: numero registrato, scarico no, motivo', () => {
  // Senza pedane confermate (pronto senza load): manca il mezzo.
  let s = base();
  s = newOrder(s, '8101', [['261204', 10]]); const a = lastOrder(s);
  s = P(s, a); s = send(s, [a]); s = ISSUE(s, a, '816');
  assert.equal(order(s, a).status, 'prepared');
  assert.equal(unloadBlock(s, order(s, a), TODAY), 'Manca il mezzo nelle pedane confermate: registra la partenza scegliendo il mezzo.');
  // La partenza a mano con il mezzo resta possibile.
  s = act(s, { type: 'order.dispatch', orderId: a, load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, M1) } } as Action);
  assert.equal(order(s, a).status, 'dispatched');
  // Mezzo delle pedane disattivato dopo la conferma.
  const made = confirmedSent([['261204', 10]], x => [pal(x, 'strati', ['261204', 10])]); let t = made.s;
  t = act(t, { type: 'vehicle.active', vehicleId: vehicleId(t, M1), active: false });
  t = ISSUE(t, made.a, '817');
  assert.equal(order(t, made.a).status, 'prepared');
  assert.equal(unloadBlock(t, order(t, made.a), TODAY), 'Il mezzo Furgone PROVA 1 è disattivato: registra la partenza con un altro mezzo.');
  // ATP scaduto il giorno del numero (gennaio dopo marzo 2027 non serve: si prova con un mezzo che scade a fine dicembre).
  let u = base();
  u = act(u, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 3', plate: 'EF789GH', slots: 6, atpClass: 'FRC', atpExpiry: '2026-12' } });
  u = newOrder(u, '8101', [['261204', 10]]); const c = lastOrder(u);
  u = P(u, c, { load: { pallets: [pal(u, 'strati', ['261204', 10])], vehicleId: vehicleId(u, 'Furgone PROVA 3') } });
  u = send(u, [c]);
  u = ISSUE(u, c, '1', '2027-01-02', '2027-01-02T09:00:00.000Z');
  assert.equal(order(u, c).status, 'prepared');
  assert.equal(unloadBlock(u, order(u, c), '2027-01-02'), 'ATP del Furgone PROVA 3 scaduto il 31/12/2026: registra la partenza con un altro mezzo.');
  check(s); check(t); check(u);
});

test('lotto scaduto fra il pronto e il numero: numero registrato, scarico no, motivo', () => {
  let s = base();
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[2].id, code: '261101', expiry: '2026-12-12', area: 'Cella PROVA', quantity: 20 } });
  s = newOrder(s, '8101', [['261101', 10]]); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: [pal(s, 'strati', ['261101', 10])], vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]);
  s = ISSUE(s, a, '819', '2026-12-12', '2026-12-13T09:00:00.000Z');
  assert.equal(order(s, a).status, 'prepared');
  assert.equal(unloadBlock(s, order(s, a), '2026-12-13'), 'Il lotto 261101 è scaduto: non parte.');
  check(s);
});

test('scarico automatico spento in Configurazione: il numero si registra, lo scarico no; spento di base (revisione #78, difetto 6)', () => {
  // Tabella entrata → uscita: impostazione assente (dati salvati prima) → spento; true → acceso; false o null → assente.
  const vuoto = initialState();
  assert.equal(vuoto.carichi?.autoUnload, undefined); assert.equal(autoUnloadOn(vuoto), false, 'si pubblica spento');
  validateState({ ...vuoto, carichi: { bolseqEnabled: true } }); // dati salvati senza il campo: validi
  assert.throws(() => validateState({ ...vuoto, carichi: { autoUnload: 'sì' } } as unknown as State), /impostazioni dei carichi/);
  const on = act(vuoto, { type: 'carichi.update', settings: { autoUnload: true } });
  assert.equal(on.carichi?.autoUnload, true); assert.equal(autoUnloadOn(on), true);
  assert.equal(act(on, { type: 'carichi.update', settings: { autoUnload: null } }).carichi?.autoUnload, undefined);
  assert.throws(() => act(vuoto, { type: 'carichi.update', settings: { manualUnload: true } } as unknown as Action), /Impostazione non valida/);
  const made = confirmedSent([['261204', 20]], s => [pal(s, 'strati', ['261204', 20])]);
  const { a } = made; let { s } = made;
  s = act(s, { type: 'carichi.update', settings: { autoUnload: false } });
  assert.equal(s.carichi?.autoUnload, undefined);
  assert.match(s.audit.at(-1)!.detail, /scarico automatico al numero del documento no/);
  s = ISSUE(s, a, '818');
  assert.equal(order(s, a).status, 'prepared');
  assert.equal(unloadBlock(s, order(s, a), TODAY), 'Scarico automatico spento in Configurazione: registra la partenza a mano.');
  assert.doesNotMatch(s.audit.at(-1)!.detail, /Scarico non fatto/, 'spento: lo storico è quello di prima');
  s = act(s, { type: 'carichi.update', settings: { autoUnload: true } });
  assert.equal(s.carichi?.autoUnload, true);
  assert.match(s.audit.at(-1)!.detail, /scarico automatico al numero del documento sì/);
  check(s);
});

test('documento del 31/12 registrato il 2/1: Move.day = 31/12 e il richiamo lo mostra', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 30]], {}, '2026-12-31T08:00:00.000Z'); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: [pal(s, 'strati', ['261204', 30])], vehicleId: vehicleId(s, M1) } }, '2026-12-31T09:00:00.000Z');
  s = send(s, [a], 'DDT', '2026-12-31T09:30:00.000Z');
  s = ISSUE(s, a, '900', '2026-12-31', '2027-01-02T08:00:00.000Z');
  assert.equal(order(s, a).status, 'dispatched');
  assert.deepEqual(lastMoves(s).map(m => [m.delta, m.kind, m.day]), [[-30, 'dispatch', '2026-12-31']]);
  const moves = movesFromAudit(s.audit);
  assert.equal(moves.find(m => m.kind === 'dispatch')!.day, '2026-12-31');
  const r = recallLot({ state: s, lot: '261204', moves, archiveIncluded: false, today: '2027-01-02' });
  assert.equal(r.items[0].received[0].date, '2026-12-31');
  assert.equal(r.items[0].received[0].document, 'DDT 900 del 31/12/2026');
  assert.equal(r.items[0].balance.diff, 0);
  check(s);
  // validateState accetta Move.day solo come AAAA-MM-GG.
  const bad = structuredClone(s); bad.audit.at(-1)!.moves![0].day = '31/12/2026';
  assert.throws(() => validateState(bad), /movimenti dello storico/);
});

test('casi 10, 11 e 13 della v4 (ordine diviso, un camion): due uscite, due documenti, due scarichi, sempre M1', () => {
  let s = base();
  // Un solo mezzo attivo: M2 disattivato.
  s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, M2), active: false });
  s = newOrder(s, '8101', [['261204', 60], ['261206', 60]]); const c = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: c, vehicleId: vehicleId(s, M1), stop: 1 }] });
  // Caso 10: uscita 1 con R2 = 0 «Non sta sul mezzo»; mezzo proposto (dal piano).
  s = P(s, c, { lines: [{ lotId: lotId(s, '261204'), quantity: 60 }, { lotId: lotId(s, '261206'), quantity: 0, reason: 'mezzo' }], load: { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261204', 6])] } });
  assert.equal(order(s, c).prepared!.loads![0].vehicleId, vehicleId(s, M1));
  s = send(s, [c]); s = ISSUE(s, c, '820');
  let o = order(s, c);
  assert.equal(o.status, 'partial');
  assert.equal(o.plan, undefined, 'piano cancellato');
  assert.deepEqual(lastMoves(s).map(m => [s.lots.find(l => l.id === m.lotId)!.code, m.delta]), [['261204', -60]], 'scarico solo R1');
  const first = structuredClone(o.documents[0]);
  // Caso 11: conferma dell'uscita 2, piano cancellato, un solo mezzo attivo: M1 proposto, salvataggio riuscito.
  s = P(s, c, { load: { pallets: [pal(s, 'intera', ['261206', 54]), pal(s, 'strati', ['261206', 6])] } });
  o = order(s, c);
  assert.equal(o.prepared!.n, 2);
  assert.equal(o.prepared!.loads![0].vehicleId, vehicleId(s, M1), 'M1 proposto (unico attivo)');
  // Caso 13: DDT 821 per l'uscita 2.
  s = send(s, [c]); s = ISSUE(s, c, '821');
  o = order(s, c);
  assert.equal(o.status, 'dispatched');
  assert.deepEqual(o.documents[0], first, 'documents[0] invariato');
  assert.equal(o.documents[0].doc!.number, '820'); assert.equal(o.documents[1].doc!.number, '821');
  assert.equal(o.documents[1].n, 2);
  assert.equal(o.documents[0].load!.vehicleId, vehicleId(s, M1)); assert.equal(o.documents[1].load!.vehicleId, vehicleId(s, M1));
  assert.deepEqual(dispatchMoves(s).map(m => [s.lots.find(l => l.id === m.lotId)!.code, m.delta]), [['261204', -60], ['261206', -60]], 'due Move dispatch');
  assert.equal(qty(s, '261204'), 140); assert.equal(qty(s, '261206'), 40);
  check(s);
});

test('mancanze della scheda: il mezzo delle pedane confermate vale come mezzo del piano', () => {
  const made = confirmedSent([['261204', 20]], s => [pal(s, 'strati', ['261204', 20])]);
  const { a, s } = made;
  assert.equal(order(s, a).plan, undefined);
  const keys = tsMancanze(s, [a]).map(m => m.key);
  assert.equal(keys.includes(`mezzo:${a}`), false);
  // Senza pedane né piano la mancanza resta, se non c'è un unico mezzo attivo con l'ATP valido da proporre (decisione 1 del
  // capo-squadra; collaudo dell'unione, difetto 2: qui anche il secondo mezzo ha l'ATP valido).
  let t = base(); t = newOrder(t, '8101', [['261204', 20]]); const b = lastOrder(t); t = P(t, b);
  t = structuredClone(t); t.vehicles!.find(v => v.name === 'Furgone PROVA 2')!.atpExpiry = '2027-03';
  assert.equal(tsMancanze(t, [b], TODAY).some(m => m.key === `mezzo:${b}`), true);
});

/* ---------- Porte e prova a caso: unloadBlock dice il vero, lo scarico è quello della partenza a mano ---------- */

function rng(seed: number) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Riassunto per confrontare due stati: giacenze, righe e stato degli ordini, saldi EPAL. */
const summary = (s: State) => ({
  lots: s.lots.map(l => [l.code, l.quantity, l.blocked]),
  orders: s.orders.map(o => [o.status, o.lines.map(l => [l.lotId, l.quantity, l.shipped]), o.documents.map(d => [d.reference, d.quantities, d.doc, d.load?.pallets, d.load?.vehicleId, d.load?.epalOut])]),
  epal: s.epal,
});

test('prova a caso, seme 20261217, 360 casi: ts.issue non fallisce, scarica se e solo se unloadBlock non dice niente, come la partenza a mano', () => {
  const rand = rng(20261217); const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  let unloaded = 0; let blocked = 0; let sharedWithLoad = 0;
  for (let i = 0; i < 360; i++) {
    let s = base();
    const who = pick(['8101', '8101', '8103'] as const);
    const lines: [string, number][] = [['261204', 1 + Math.floor(rand() * 80)]];
    if (rand() < 0.6) lines.push(['261206', 1 + Math.floor(rand() * 40)]);
    s = newOrder(s, who, lines); const a = lastOrder(s);
    const two = rand() < 0.25;
    let b: string | undefined;
    if (two) { s = newOrder(s, who, [['261205', 1 + Math.floor(rand() * 20)]]); b = lastOrder(s); }
    const withLoad = rand() < 0.75;
    const prep = (id: string) => {
      const o = order(s, id);
      const reduce = rand() < 0.3;
      const ls = o.lines.map((l, k) => ({ lotId: l.lotId, quantity: reduce && k === 0 ? Math.max(0, l.quantity - 1 - Math.floor(rand() * 3)) : l.quantity, ...(reduce && k === 0 ? { reason: pick(['mancano', 'mezzo'] as const) } : {}) }));
      const ready = ls.filter(l => l.quantity > 0);
      if (!ready.length) { ls[0].quantity = 1; ready.push(ls[0]); }
      const pallets: LoadPallet[] = [{ k: 'mista', r: ready.map(l => [l.lotId, l.quantity] as [string, number]) }];
      const noi = o.delivery === 'noi';
      s = P(s, id, { lines: ls, ...(withLoad ? { load: { pallets, ...(noi ? { vehicleId: vehicleId(s, M1) } : {}), ...(rand() < 0.7 ? { epalOut: Math.floor(rand() * 3) } : {}) } } : {}) });
    };
    prep(a); if (b) prep(b);
    const ids = b ? [a, b] : [a];
    s = send(s, ids, who === '8103' ? 'FA' : 'DDT');
    // Disturbi fra il passaggio e il numero.
    const noise = rand();
    if (noise < 0.08) s = act(s, { type: 'carichi.update', settings: { autoUnload: false } });
    else if (noise < 0.14) s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, M1), active: false });
    else if (noise < 0.22) { const lot = s.lots.find(l => l.code === '261204')!; const free = lot.quantity - lot.blocked - s.orders.flatMap(o => o.lines).filter(l => l.lotId === lot.id).reduce((t, l) => t + l.quantity - l.shipped, 0); if (free > 0) s = act(s, { type: 'lot.block', lotId: lot.id, blocked: lot.blocked + 1 + Math.floor(rand() * free) }); }
    else if (noise < 0.3) { s = structuredClone(s); for (const id of ids) delete order(s, id).prepared!.confirm; }
    else if (noise < 0.38) { s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Ricontato (prova)' }); prep(a); }
    const before = s;
    const blocks = ids.map(id => unloadBlock(before, { ...order(before, id), ts: { ...order(before, id).ts!, number: '9' + i, date: TODAY } }, TODAY));
    let after: State;
    try { after = ISSUE(before, a, String(700 + i)); } catch (e) { assert.fail(`caso ${i}: ts.issue rifiutato: ${(e as Error).message}`); }
    // Uno scarico per ordine e uscita, solo se non c'era motivo; e lo stesso risultato della partenza a mano.
    for (const [k, id] of ids.entries()) {
      const o = order(after, id);
      const moved = o.status !== 'prepared';
      if (k === 0 || !two) assert.equal(moved, blocks[k] === undefined, `caso ${i}, ordine ${k}: scarico = nessun motivo (${blocks[k]})`);
      if (moved) { unloaded++; assert.equal(o.documents.filter(d => d.quantities.length).length, 1); assert.equal(unloadBlock(after, o, TODAY), 'L’ordine non è pronto.'); }
      else { blocked++; assert.ok(unloadBlock(after, o, TODAY), `caso ${i}: motivo dopo il numero`); assert.equal(o.ts?.number, String(700 + i)); }
    }
    check(after);
    // Confronto con il percorso di prima: numero con lo scarico a mano acceso, poi la partenza a mano con il carico confermato.
    if (order(after, a).status !== 'prepared' && !!before.carichi?.autoUnload) {
      let manual = act(before, { type: 'carichi.update', settings: { autoUnload: false } });
      manual = ISSUE(manual, a, String(700 + i));
      for (const id of ids) {
        const o = order(manual, id); if (o.status !== 'prepared') continue;
        if (order(after, id).status === 'prepared') continue;
        const last = o.prepared!.loads?.at(-1);
        const shared = o.documents.length > 0 || ids.some(x => x !== id && order(manual, x).documents.some(d => d.doc?.number === String(700 + i)));
        const load = last ? { pallets: last.pallets.length, epalOut: last.epalOut ?? 0, epalIn: 0, ...(last.vehicleId ? { vehicleId: last.vehicleId } : {}), ...(last.driver ? { driver: last.driver } : {}) } : undefined;
        if (!shared) { manual = act(manual, { type: 'order.dispatch', orderId: id, ...(load ? { load } : {}) } as Action); continue; }
        // Difetto 5 della revisione #78: a mano il documento condiviso non prende pedane; lo scarico al numero sì, quelle
        // confermate di quest'ordine. Il confronto aggiunge allo stato «a mano» proprio quelle, e il loro saldo EPAL.
        manual = act(manual, { type: 'order.dispatch', orderId: id } as Action);
        if (load) {
          sharedWithLoad++;
          manual = structuredClone(manual); const d = order(manual, id).documents.at(-1)!; d.load = order(after, id).documents.at(-1)!.load;
          assert.deepEqual([d.load?.pallets, d.load?.epalOut, d.load?.vehicleId], [load.pallets, load.epalOut, load.vehicleId], `caso ${i}: pedane confermate dell'ordine condiviso`);
          const c = o.customerId!; if (load.epalOut) { manual.epal = { ...manual.epal }; const e = manual.epal[c]; manual.epal[c] = e ? { ...e, balance: e.balance + load.epalOut } : { balance: load.epalOut, firstAt: TODAY, lastAt: TODAY }; }
        }
      }
      const x = summary(after); const y = summary(manual);
      assert.deepEqual(x.lots, y.lots, `caso ${i}: giacenze come la partenza a mano`);
      assert.deepEqual(x.orders, y.orders, `caso ${i}: ordini come la partenza a mano`);
      assert.deepEqual(x.epal, y.epal, `caso ${i}: EPAL come la partenza a mano`);
    }
    // ts.issue ripetuto: nessun secondo scarico.
    if (order(after, a).status !== 'prepared') {
      const again = act(after, { type: 'ts.issue', entries: [{ orderIds: [a], number: String(700 + i), date: TODAY }], source: 'mano' });
      assert.equal((again.audit.at(-1)!.moves ?? []).length, 0, `caso ${i}: ripetuto senza movimenti`);
    }
  }
  assert.ok(unloaded > 150, `scaricati ${unloaded}`); assert.ok(blocked > 40, `fermati ${blocked}`); assert.ok(sharedWithLoad > 10, `condivisi con pedane ${sharedWithLoad}`);
  console.log(`prova a caso F6: scaricati ${unloaded}, fermati ${blocked}, condivisi con le loro pedane ${sharedWithLoad}`);
});

test('collaudo finale 15/12: pronto parziale 25 di 40 (stesso lotto, «mezzo») con il mezzo parte da solo; senza pedane il motivo è nello storico', () => {
  // Con le pedane e il mezzo confermati (come la pagina): parte 25, restano 15 da preparare.
  let s = base();
  s = newOrder(s, '8101', [['261205', 40]]); const a = lastOrder(s);
  s = P(s, a, { lines: [{ lotId: lotId(s, '261205'), quantity: 25, reason: 'mezzo' }], load: { pallets: [pal(s, 'strati', ['261205', 25])], vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]); s = ISSUE(s, a, '833');
  let o = order(s, a);
  assert.equal(o.status, 'partial');
  assert.deepEqual(o.lines.map(l => [l.quantity, l.shipped]), [[40, 25]]);
  assert.equal(qty(s, '261205'), 75);
  check(s);
  // Pronto parziale dall'API senza pedane né mezzo (come percorso.mjs): numero registrato, scarico no, motivo scritto.
  let t = base();
  t = newOrder(t, '8101', [['261205', 40]]); const b = lastOrder(t);
  t = P(t, b, { lines: [{ lotId: lotId(t, '261205'), quantity: 25, reason: 'mezzo' }] });
  t = send(t, [b]); t = ISSUE(t, b, '834');
  o = order(t, b);
  assert.equal(o.status, 'prepared');
  assert.deepEqual(o.lines.map(l => [l.quantity, l.shipped]), [[40, 0]]);
  assert.match(t.audit.at(-1)!.detail, /Scarico non fatto per Market PROVA Bianchi: Manca il mezzo nelle pedane confermate/);
  check(t);
});
