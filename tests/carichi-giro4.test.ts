/**
 * Collaudo giro 4 (12/12/2026): i resi si contano sul documento dell'uscita, non sul record del reso, così il controllo
 * resta con l'ordine anche quando il record vuoto va in archivio (partition a ogni salvataggio, come il server).
 * Rilascio del reso solo all'amministrazione, «Metti da parte», DDT inesistenti, una voce per documento. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveNeeds, partition, rehydrate, orderRow } from '../lib/archive.ts';
import { canRecord } from '../lib/permissions.ts';
import { refDoc, upgradeState, validateState, type Action, type State } from '../lib/domain.ts';
import { act, base, check, dispatch, emitted, lastOrder, newOrder, order, rejects, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const product = (s: State, code: string) => s.products.find(p => p.code === code)!;
/** Come il server (lib/server/workspace.ts): dopo ogni azione lo stato caldo passa da partition. */
const save = (s: State, a: Action, today = TODAY) => partition(act(s, a), today).hot;
const giveBack = (code: string, lot: string, expiry: string, quantity: number, reference: string, area = ''): Action =>
  ({ type: 'lot.return', lot: { productId: '', code: lot, expiry, area, quantity }, reason: 'Rientro (prova)', reference }) as Action;
const ret = (s: State, code: string, lot: string, expiry: string, quantity: number, reference: string, area = ''): Action => {
  const a = giveBack(code, lot, expiry, quantity, reference, area) as Extract<Action, { type: 'lot.return' }>;
  return { ...a, lot: { ...a.lot, productId: product(s, code).id } };
};
const load = (s: State) => ({ load: { pallets: 1, epalOut: 2, vehicleId: vehicleId(s, 'Furgone PROVA 1'), time: '05:40' } });
/** Cartoni in quarantena (record di reso) dello stato. */
const quarantined = (s: State) => s.lots.filter(l => l.returnRef).reduce((t, l) => t + l.quantity, 0);
const shippedOne = (number: string, lines: [string, number][] = [['261204', 20]]) => {
  let s = base();
  s = newOrder(s, '8101', lines); const a = lastOrder(s);
  s = emitted(s, [a], number);
  s = dispatch(s, a, load(s));
  return { s, a };
};

/* ----- 1. Il reso resta scritto sul documento: niente doppio conteggio dopo l'archiviazione ----- */

for (const outcome of ['Sposta', 'Scarto'] as const) {
  test(`giro 4: reso totale, ${outcome}, salvataggio (archivio), poi consegna non riuscita: nessun cartone in più`, () => {
    let { s, a } = shippedOne('140');
    s = partition(s, TODAY).hot;
    s = save(s, ret(s, '00123', '261204', '2027-12-04', 20, 'DDT 140'));
    const r = s.lots.find(l => l.returnRef)!;
    s = outcome === 'Sposta'
      ? save(s, { type: 'lot.returnRelease', lotId: r.id, quantity: 20, area: 'Cella PROVA', reason: 'Integro (prova)', responsible: 'Qualità PROVA' })
      : save(s, { type: 'lot.scrap', lotId: r.id, quantity: 20, fromBlocked: true, reason: 'Rotto (prova)', responsible: 'Qualità PROVA' });
    assert.equal(s.lots.filter(l => l.returnRef).length, 0, 'il record vuoto è andato in archivio');
    assert.deepEqual(order(s, a).documents[0].returned, [{ lotId: order(s, a).documents[0].quantities[0].lotId, quantity: 20 }]);
    s = save(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)', epalBack: true });
    assert.equal(quarantined(s), 0, 'la merce già resa non torna una seconda volta');
    assert.ok(order(s, a).documents[0].failed, 'la consegna non riuscita resta segnata sull’ordine');
    const fixes = (s.tsFixes ?? []).filter(f => f.text.includes('140'));
    assert.equal(fixes.length, 1, 'una sola voce per il documento');
    assert.equal(fixes[0].kind, 'non-riuscita');
    // Un altro reso dello stesso DDT, dopo tutto questo: rifiutato.
    rejects(() => act(s, ret(s, '00123', '261204', '2027-12-04', 1, 'DDT 140')), /consegna non riuscita|ne sono già tornati 20/);
    validateState(s);
  });
}

test('giro 4: partition dopo ogni passo, reso parziale e Sposta: il limite resta quello dei cartoni partiti', () => {
  let { s } = shippedOne('141');
  s = partition(s, TODAY).hot;
  s = save(s, ret(s, '00123', '261204', '2027-12-04', 12, 'DDT 141'));
  s = save(s, { type: 'lot.returnRelease', lotId: s.lots.find(l => l.returnRef)!.id, quantity: 12, area: 'Cella PROVA', reason: 'Integro (prova)', responsible: 'Qualità PROVA' });
  assert.equal(s.lots.filter(l => l.returnRef).length, 0);
  s = save(s, ret(s, '00123', '261204', '2027-12-04', 8, 'DDT 141'));
  rejects(() => act(s, ret(s, '00123', '261204', '2027-12-04', 1, 'DDT 141')), 'Con il DDT 141 sono partiti 20 CRT del lotto 261204 e ne sono già tornati 20: il reso non può superarli. Controlla quantità, lotto e riferimento.');
});

/* ----- 6. Consegna non riuscita dopo resi parziali: solo quello che manca, sempre segnata ----- */

test('giro 4: reso parziale, poi consegna non riuscita: in quarantena solo il resto, EPAL e una voce', () => {
  let { s, a } = shippedOne('142', [['261204', 20], ['261205', 10]]);
  const c = order(s, a).customerId!;
  assert.equal(s.epal?.[c]?.balance, 2, 'due EPAL consegnate con la partenza');
  s = act(s, ret(s, '00123', '261204', '2027-12-04', 15, 'DDT 142'));
  s = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)', epalBack: true });
  assert.deepEqual(s.lots.filter(l => l.returnRef).map(l => [l.code, l.quantity, l.blocked]), [['261204', 15, 15], ['261204', 5, 5], ['261205', 10, 10]]);
  assert.ok(order(s, a).documents[0].failed);
  assert.equal(s.epal?.[c]?.balance, 0, 'EPAL tornate come prima della partenza');
  assert.equal((s.tsFixes ?? []).filter(f => f.text.includes('142')).length, 1);
  check(s);
});

test('giro 4: reso totale, poi consegna non riuscita: accettata, zero cartoni nuovi, voce «annulla il documento»', () => {
  let { s, a } = shippedOne('143');
  s = act(s, ret(s, '00123', '261204', '2027-12-04', 20, 'DDT 143'));
  s = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)' });
  assert.equal(quarantined(s), 20);
  assert.match(s.audit.at(-1)!.detail, /già rientrata con i resi/);
  const fix = (s.tsFixes ?? []).filter(f => f.text.includes('143'));
  assert.equal(fix.length, 1);
  assert.match(fix[0].text, /annulla il documento/);
  check(s);
});

test('giro 4: due ordini sullo stesso DDT: la consegna non riuscita di A non ferma il reso di B, e al contrario', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 10]]); const b = lastOrder(s);
  s = emitted(s, [a, b], '150');
  s = dispatch(s, a, load(s)); s = dispatch(s, b, {});
  let one = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)' });
  one = act(one, ret(one, '00123', '261205', '2027-12-05', 3, 'DDT 150'));
  assert.equal(quarantined(one), 23);
  rejects(() => act(one, ret(one, '00123', '261204', '2027-12-04', 1, 'DDT 150')), 'Per il DDT 150 è già registrata la consegna non riuscita: il lotto 261204 è già in quarantena.');
  let two = act(s, ret(s, '00123', '261205', '2027-12-05', 3, 'DDT 150'));
  two = act(two, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)' });
  assert.equal(quarantined(two), 23);
  assert.equal((two.tsFixes ?? []).filter(f => f.text.includes('150')).length, 1, 'una voce per il documento');
  check(one); check(two);
});

/* ----- 2. Il rilascio del reso è dell'amministrazione ----- */

test('giro 4: il laboratorio non libera un reso; l’amministrazione sì', () => {
  assert.equal(canRecord('laboratorio', 'lot.returnRelease'), false);
  assert.equal(canRecord('laboratorio', 'lot.returnOutcome'), false);
  assert.equal(canRecord('amministrazione', 'lot.returnRelease'), true);
  assert.equal(canRecord('amministrazione', 'lot.returnOutcome'), true);
  assert.equal(canRecord('laboratorio', 'lot.transfer'), true, 'il laboratorio sposta la merce buona e mette da parte i resi');
});

test('giro 4: «Sposta» normale su un reso è rifiutato: per liberarlo serve l’esito del reso', () => {
  let s = base();
  s = act(s, ret(s, '00123', '261204', '2027-12-04', 10, 'Banco PROVA'));
  const r = s.lots.find(l => l.returnRef)!;
  rejects(() => act(s, { type: 'lot.transfer', lotId: r.id, quantity: 4, area: 'Cella PROVA', reason: 'Integro (prova)', responsible: 'Qualità PROVA' }), 'È un reso in quarantena: per liberarlo serve «Esito del reso» (amministrazione). Per spostarlo e lasciarlo in quarantena usa «Metti da parte».');
});

/* ----- 3. «Metti da parte»: cambia area, resta in quarantena ----- */

test('giro 4: «Metti da parte» sposta il reso in un’altra area e lo lascia in quarantena con il suo riferimento', () => {
  let s = base();
  s = act(s, { type: 'lot.receive', lot: { productId: product(s, '00123').id, code: '261299', expiry: '2027-12-29', area: 'Banchina PROVA', quantity: 1 } });
  s = act(s, ret(s, '00123', '261204', '2027-12-04', 10, 'Banco PROVA'));
  const r = s.lots.find(l => l.returnRef)!;
  rejects(() => act(s, { type: 'lot.transfer', lotId: r.id, quantity: 10, area: 'Cella PROVA', keepReturn: true }), 'Scegli un’area diversa da quella di partenza.');
  s = act(s, { type: 'lot.transfer', lotId: r.id, quantity: 10, area: 'Banchina PROVA', keepReturn: true });
  assert.deepEqual(s.lots.filter(l => l.returnRef).map(l => [l.area, l.quantity, l.blocked, l.returnRef]), [['Cella PROVA', 0, 0, 'Banco PROVA'], ['Banchina PROVA', 10, 10, 'Banco PROVA']]);
  assert.match(s.audit.at(-1)!.detail, /^Reso messo da parte: 10 CRT · 00123 · lotto 261204 da Cella PROVA a Banchina PROVA, resta in quarantena\./);
  check(s);
});

/* ----- 7. DDT inesistenti, scritti male o archiviati ----- */

test('giro 4: un DDT mai emesso è rifiutato; una lettera attaccata alle cifre anche', () => {
  const { s } = shippedOne('302');
  rejects(() => act(s, ret(s, '00123', '261204', '2027-12-04', 50, 'DDT 999')), 'Il DDT 999 non risulta: controlla il numero.');
  rejects(() => act(s, ret(s, '00123', '261204', '2027-12-04', 5, 'DDT 3O2')), '«DDT 3O2»: nel numero del documento ci sono lettere attaccate alle cifre. Controlla il numero (per esempio «DDT 302»).');
  assert.equal(quarantined(act(s, ret(s, '00123', '261204', '2027-12-04', 5, 'DDT 302'))), 5);
});

test('giro 4: DDT di un ordine archiviato: archiveNeeds lo riporta e il limite vale', () => {
  let { s, a } = shippedOne('303');
  const later = '2027-01-20';
  const { hot, rows } = partition(s, later);
  assert.equal(hot.orders.some(o => o.id === a), false, 'l’ordine è in archivio');
  const action = ret(hot, '00123', '261204', '2027-12-04', 30, 'DDT 303');
  const needs = archiveNeeds(action, hot);
  assert.deepEqual(needs.orderSearch, ['%ddt 303 del %']);
  assert.ok(orderRow(order(s, a)).search.includes('ddt 303 del 11/12/2026'));
  s = rehydrate(hot, rows.filter(r => r.kind === 'order' || r.kind === 'lot'));
  rejects(() => act(s, action, '2027-01-20T09:00:00.000Z'), 'Con il DDT 303 sono partiti 20 CRT del lotto 261204: il reso non può superarli. Controlla quantità, lotto e riferimento.');
  // Senza riportarlo (ricerca fallita), il numero è nell'indice: rifiutato con un messaggio chiaro.
  rejects(() => act(hot, action, '2027-01-20T09:00:00.000Z'), 'Il DDT 303 è di un ordine archiviato che non si è potuto ricaricare, oppure di un ordine annullato (merce mai partita): controlla il numero e riprova; se si ripete avvisa chi segue il gestionale.');
});

test('giro 4: stesso numero di DDT in due anni senza anno scritto: chiede l’anno', () => {
  let { s } = shippedOne('140');
  s = newOrder(s, '8101', [['261204', 5]]); const b = lastOrder(s);
  s = emitted(s, [b], '140', undefined, '2027-01-04', '2027-01-04T09:00:00.000Z');
  s = dispatch(s, b, load(s), '2027-01-04T09:00:00.000Z');
  rejects(() => act(s, ret(s, '00123', '261204', '2027-12-04', 2, 'DDT 140'), '2027-01-05T09:00:00.000Z'), 'Il DDT 140 c’è nel 2026 e nel 2027 con il lotto 261204: scrivi anche la data, per esempio «DDT 140 del 11/12/2026».');
  s = act(s, ret(s, '00123', '261204', '2027-12-04', 2, 'DDT 140 del 11/12/2026'), '2027-01-05T09:00:00.000Z');
  assert.equal(s.lots.find(l => l.returnRef)!.returnDoc, 'DDT|140|2026');
});

/* ----- 12. «fa» e «ft» in minuscolo senza separatore non sono documenti ----- */

test('giro 4: «tornato 3 giorni fa 2 CRT», «consegna fa 10», «cliente ft 3 pedane» non sono documenti', () => {
  for (const ref of ['tornato 3 giorni fa 2 CRT', 'consegna fa 10 cartoni', 'cliente ft 3 pedane', 'fa 12', 'ft 3']) assert.equal(refDoc(ref), undefined, ref);
  for (const [ref, number] of [['FA 12', '12'], ['FT 3', '3'], ['fa/12', '12'], ['fa n. 12', '12'], ['ft. 3', '3'], ['Fatt. 12', '12'], ['fattura 5', '5'], ['DDT141', '141']] as const) assert.equal(refDoc(ref)?.number, number, ref);
});

/* ----- 8. Una voce per documento ed esito per documento ----- */

test('giro 4: tre resi parziali sullo stesso DDT: una voce sola con il totale', () => {
  let { s } = shippedOne('304', [['261204', 20], ['261206', 10]]);
  s = act(s, ret(s, '00123', '261204', '2027-12-04', 5, 'DDT 304'));
  s = act(s, ret(s, '00123', '261204', '2027-12-04', 3, 'DDT 304'));
  s = act(s, ret(s, '00124', '261206', '2027-12-06', 4, 'DDT 304'));
  const fixes = (s.tsFixes ?? []).filter(f => f.text.includes('304'));
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].doc, 'DDT|304|2026');
  assert.match(fixes[0].text, /8 CRT 00123 lotto 261204/);
  assert.match(fixes[0].text, /4 CRT 00124 lotto 261206/);
});

test('giro 4: esito del reso per documento: una scelta per tutti i record dello stesso DDT', () => {
  let { s, a } = shippedOne('305', [['261204', 20], ['261206', 10]]);
  s = act(s, ret(s, '00123', '261204', '2027-12-04', 5, 'DDT 305'));
  s = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)' });
  assert.equal(s.lots.filter(l => l.returnDoc === 'DDT|305|2026' && l.blocked > 0).length, 3);
  const released = act(s, { type: 'lot.returnOutcome', returnDoc: 'DDT|305|2026', outcome: 'release', reason: 'Tutto integro (prova)', responsible: 'Qualità PROVA' });
  assert.equal(quarantined(released), 0);
  assert.match(released.audit.at(-1)!.detail, /^Esito del reso del DDT 305: torna merce buona, 30 CRT in 3 righe\./);
  const scrapped = act(s, { type: 'lot.returnOutcome', returnDoc: 'DDT|305|2026', outcome: 'scrap', reason: 'Catena del freddo interrotta (prova)', responsible: 'Qualità PROVA' });
  assert.equal(quarantined(scrapped), 0);
  assert.equal(scrapped.lots.filter(l => !l.returnRef).reduce((t, l) => t + l.quantity, 0), s.lots.filter(l => !l.returnRef).reduce((t, l) => t + l.quantity, 0));
  rejects(() => act(s, { type: 'lot.returnOutcome', returnDoc: 'DDT|999|2026', outcome: 'scrap', reason: 'x (prova)', responsible: 'Qualità PROVA' }), 'Nessun reso in quarantena per questo documento: forse è già stato chiuso. Ricarica la pagina.');
  check(released); check(scrapped);
});

/* ----- 14. Dopo il ritorno a main: la parte libera di un record di reso torna su un record buono ----- */

test('giro 4: upgradeState sposta la parte libera di un record di reso (entrata o blocco 0 fatti in main)', () => {
  let s = base();
  s = act(s, ret(s, '00123', '261204', '2027-12-04', 10, 'Banco PROVA'));
  const main = structuredClone(s);
  const r = main.lots.find(l => l.returnRef)!; r.quantity += 30; // main: entrata di 30 sul record del reso
  const up = upgradeState(main);
  assert.deepEqual(up.lots.filter(l => l.code === '261204').map(l => [l.quantity, l.blocked, l.returnRef ?? null]), [[230, 0, null], [10, 10, 'Banco PROVA']]);
  validateState(up);
});

/* ----- 4. La consegna non riuscita non ha numero, non occupa posti e non entra nei totali ----- */

test('giro 4: fermata con la consegna non riuscita: senza numero, fuori da posti, totali e foglio del mezzo; «CARICA n° DI m»', async () => {
  const { dayLoads } = await import('../lib/day-loads.ts');
  const { loadSheet, vehicleSheet } = await import('../lib/load-sheet.ts');
  const { calendarDays } = await import('../lib/calendar.ts');
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const m = lastOrder(s);
  s = newOrder(s, '8102', [['261206', 30]], { date: TODAY }); const b = lastOrder(s);
  s = act(s, { type: 'order.create', order: { customer: 'Cliente PROVA occasionale', delivery: 'noi', deliveryAddress: 'Via Occasionale 1 (prova)', date: TODAY, lines: [{ lotId: s.lots.find(l => l.code === '261207')!.id, quantity: 10 }] } }); const o = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: m, vehicleId: van, stop: 1 }, { orderId: b, vehicleId: van, stop: 2 }, { orderId: o, vehicleId: van, stop: 3 }] });
  s = emitted(s, [b], '160');
  s = dispatch(s, b, { load: { pallets: 1, epalOut: 0, vehicleId: van, stop: 2 } });
  s = act(s, { type: 'order.failedDelivery', orderId: b, n: 1, reason: 'Cliente chiuso (prova)' });
  const day = dayLoads(s, TODAY, TODAY);
  const v = day.vehicles.find(x => x.vehicle.id === van)!;
  assert.deepEqual(v.stops.map(x => [x.customer, x.index, x.loadIndex, x.loadCount]), [['Market PROVA Bianchi', 1, 2, 2], ['Bar PROVA Rossi', 0, 0, 2], ['Cliente PROVA occasionale', 2, 1, 2]]);
  assert.equal(v.slotsUsed, v.stops.filter(x => !x.failed).reduce((t, x) => t + x.loadPallets, 0));
  assert.equal(v.stops.find(x => x.failed)!.loadPallets, 0);
  assert.equal(day.totals.customers, 2, 'il Bar non consegnato non conta fra i clienti');
  assert.equal(day.totals.cartons, 30, '20 al Market e 10 all’occasionale: i 30 del Bar sono tornati');
  const market = loadSheet(s, v.stops[0], TODAY, { vehicle: v });
  assert.equal(market.cornerText, 'CARICA 2° DI 2');
  assert.equal(market.vehicleLines[2], 'Ultima: vicino alle porte.');
  const occ = loadSheet(s, v.stops[2], TODAY, { vehicle: v });
  assert.equal(occ.cornerText, 'CARICA 1° DI 2');
  assert.equal(occ.vehicleLines[2], 'Dopo questa: MARKET PROVA BIANCHI');
  assert.doesNotMatch(market.dayLine, /FERMATA/);
  const vs = vehicleSheet(v, TODAY);
  assert.deepEqual(vs.loadOrder.map(x => [x.n, x.customer, x.stop]), [[1, 'Cliente PROVA occasionale', 2], [2, 'Market PROVA Bianchi', 1]]);
  assert.ok(!vs.slots.includes(0), 'nessun posto con il numero 0');
  const cell = calendarDays(s, TODAY, TODAY, TODAY)[0];
  assert.equal(cell.totals.crt, 30, 'la cella del Calendario non conta i cartoni tornati');
});

test('giro 4: le pedane che non stanno sul mezzo: «NON STA SUL MEZZO» sulla scheda, non «vicino alle porte»', async () => {
  const { dayLoads } = await import('../lib/day-loads.ts');
  const { loadSheet } = await import('../lib/load-sheet.ts');
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s.vehicles!.find(x => x.id === van)!.slots = 1;
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const m = lastOrder(s);
  s = newOrder(s, '8102', [['261206', 20]], { date: TODAY }); const b = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: b, vehicleId: van, stop: 1 }, { orderId: m, vehicleId: van, stop: 2 }] });
  const v = dayLoads(s, TODAY, TODAY).vehicles.find(x => x.vehicle.id === van)!;
  const first = v.stops[0];
  assert.equal(first.outPallets, 1);
  const sheet = loadSheet(s, first, TODAY, { vehicle: v });
  // Fascia nera a tutta larghezza come il NON CARICARE (nel riquadro MEZZO da 40 mm non ci stava: collaudo UI giro 4).
  assert.equal(sheet.overLine, 'NON STA SUL MEZZO: 1 PEDANA FUORI — chiedi all’ufficio');
  assert.ok(!sheet.vehicleLines.some(l => /vicino alle porte|NON STA/.test(l)));
  assert.ok(sheet.vehicleLines.length <= 3, 'il riquadro MEZZO resta di tre righe al massimo');
  const { loadSheetPages, overMm } = await import('../lib/load-sheet.ts');
  assert.ok(overMm(sheet.overLine) >= 10);
  const plain = loadSheetPages({ blocks: [{ rows: [{ name: 'Plumcake' }] }], nc: [] });
  const over = loadSheetPages({ blocks: [{ rows: [{ name: 'Plumcake' }] }], nc: [], over: sheet.overLine });
  assert.equal(Math.round((over[0].heightMm - plain[0].heightMm) * 10) / 10, overMm(sheet.overLine), 'la fascia conta nell’altezza della prima pagina');
});

/* ----- 13. NON CARICARE negli avvisi del giorno: una riga per articolo e lotto ----- */

test('giro 4: negli avvisi del giorno il NON CARICARE è uno per lotto, con i clienti; sulla scheda resta per cliente', async () => {
  const { dayLoads } = await import('../lib/day-loads.ts');
  let s = base();
  s = act(s, ret(s, '00123', '261204', '2027-12-04', 12, 'Banco PROVA'));
  s = newOrder(s, '8101', [['261204', 9]], { date: TODAY });
  s = newOrder(s, '8102', [['261205', 5]], { date: TODAY });
  const day = dayLoads(s, TODAY, TODAY);
  const nc = day.warnings.filter(w => w.startsWith('NON CARICARE'));
  assert.deepEqual(nc, ['NON CARICARE 00123 lotto 261204: 12 CRT di reso, pedana con il cartello RESO in Cella PROVA (2 clienti: Bar PROVA Rossi, Market PROVA Bianchi).']);
  assert.equal(day.unassigned.filter(x => x.doNotLoad.length).length, 2, 'ogni scheda tiene la sua riga');
});

/* ----- 10 e 11. Nomi sulla carta: più larghi, a capo fino a 3 righe, mai «…» ----- */

test('giro 4: il nome dell’articolo sotto PEDANA e CODICE: i nomi corti restano su una riga (18 mm), i lunghi fino a 3 (30 mm)', async () => {
  const { loadNameLines, loadRowMm, LOAD_ROW_MM, LOAD_ROW_3_MM, LOAD_NAME_MM, placardCustomerFit, adminRowMm, ADMIN_MM, vsheetLoadMm, VSHEET_MM } = await import('../lib/load-sheet.ts');
  assert.equal(LOAD_NAME_MM, 53);
  for (const name of ['Treccia PROVA 1', 'Plumcake PROVA', 'Burro PROVA 10 kg']) { assert.equal(loadNameLines(name), 1, name); assert.equal(loadRowMm({ name }), LOAD_ROW_MM, name); }
  const long = 'Cornetto integrale ai cereali con miele di acacia e farcitura PROVA';
  assert.equal(loadNameLines(long), 3);
  assert.equal(loadRowMm({ name: long }), LOAD_ROW_3_MM);
  // Cartello: il nome lungo scende di carattere ma sta tutto (al massimo 3 righe nei 27 mm).
  const fit = placardCustomerFit('Supermercato PROVA GDO con un nome molto lungo di prova Srl');
  assert.ok(fit.pt < 36 && fit.pt >= 20 && fit.lines <= 3 && fit.lines * fit.pt * 0.3528 * 1.05 <= 27, JSON.stringify(fit));
  assert.deepEqual(placardCustomerFit('Bar PROVA'), { pt: 36, lines: 1 });
  // Elenco per l'amministrazione e foglio del mezzo: la riga cresce invece di tagliare.
  assert.equal(adminRowMm({ customer: 'Bar PROVA' }), ADMIN_MM.row);
  assert.ok(adminRowMm({ customer: 'Supermercato PROVA GDO con un nome molto lungo di prova Srl', code: 'C0001' }) > ADMIN_MM.row);
  assert.equal(vsheetLoadMm({ n: 1, customer: 'Bar PROVA', pallets: 1, stop: 1 }), VSHEET_MM.row);
  assert.ok(vsheetLoadMm({ n: 1, customer: 'Supermercato PROVA GDO con un nome molto lungo di prova Srl e magazzino centrale', pallets: 2, stop: 1 }) > VSHEET_MM.row);
});

test('giro 4: richiamo, «Ancora in magazzino»: il reso dice il documento nella colonna Area', async () => {
  const { recallArea } = await import('../lib/lot-recall.ts');
  assert.equal(recallArea({ area: 'Cella PROVA', returnRef: 'DDT 130', returnDoc: 'DDT|130|2026' }), 'Cella PROVA · reso DDT 130');
  assert.equal(recallArea({ area: 'Cella PROVA', returnRef: 'Banco PROVA' }), 'Cella PROVA · reso Banco PROVA');
  assert.equal(recallArea({ area: 'Cella PROVA' }), 'Cella PROVA');
});

/* ----- 9. Piano cambiato da un'altra postazione, schede superate, segno «stampato» nello stato ----- */

test('giro 4: la scheda stampata con un mezzo o una fermata diversi risulta superata, anche a ordine pronto', async () => {
  const { pickSheetSuperseded, pickPrintedCurrent } = await import('../lib/pick-list.ts');
  const { planMark, orderSheetCode, orderShipments } = await import('../lib/domain.ts');
  let s = base();
  const van1 = vehicleId(s, 'Furgone PROVA 1'); const van2 = vehicleId(s, 'Furgone PROVA 2');
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van1, stop: 2 }] });
  const o = order(s, a);
  const printed = { at: '2026-12-11T08:00:00.000Z', n: 1, docs: orderShipments(o).length, code: orderSheetCode(o), plan: planMark(o) };
  assert.equal(pickPrintedCurrent(printed, o), true);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: van2, stop: 1 }] });
  assert.equal(pickSheetSuperseded(printed, order(s, a)), true, 'mezzo e fermata nuovi: la scheda va ristampata');
  s = act(s, { type: 'order.prepare', orderId: a });
  assert.equal(pickSheetSuperseded(printed, order(s, a)), true, 'anche a ordine pronto');
  assert.equal(pickSheetSuperseded({ ...printed, plan: undefined }, order(s, a)), false, 'il foglio di preparazione non guarda il mezzo');
});

test('giro 4: «load.printed» scrive il segno nello stato (anche il laboratorio), con un tetto', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20]], { date: TODAY }); const a = lastOrder(s);
  assert.equal(canRecord('laboratorio', 'load.printed'), true);
  s = act(s, { type: 'load.printed', plans: [{ key: `${TODAY}|v1`, code: 'AB12' }], sheets: [{ orderId: a, n: 1, docs: 0, code: 'CD34', plan: '-' }] });
  assert.deepEqual(s.loadPrints?.plans[`${TODAY}|v1`], { code: 'AB12', at: '2026-12-11T09:00:00.000Z' });
  assert.deepEqual(s.loadPrints?.sheets[a], { at: '2026-12-11T09:00:00.000Z', n: 1, docs: 0, code: 'CD34', plan: '-' });
  assert.match(s.audit.at(-1)!.detail, /^Stampa dei carichi: 1 scheda e 1 Foglio del camion mandati in stampa\./);
  rejects(() => act(s, { type: 'load.printed', plans: [], sheets: [] }), 'Stampa dei carichi non valida.');
  rejects(() => act(s, { type: 'load.printed', plans: [], sheets: [{ orderId: a, n: 0, docs: 0, code: 'X', plan: '-' }] }), 'Stampa dei carichi non valida.');
  validateState(s);
  const bad = structuredClone(s); (bad.loadPrints!.sheets[a] as { n: number }).n = 0;
  assert.throws(() => validateState(bad));
});

test('giro 4: piano cambiato da un’altra postazione: si vede chi è cambiato', async () => {
  const { planChanges, placeText } = await import('../lib/loads-view.ts');
  const before = { day: TODAY, stops: [{ key: 'k1', stopKey: 's1', vehicleId: 'v1', position: 1, orderIds: ['a'] }, { key: 'k2', stopKey: 's2', vehicleId: 'v1', position: 2, orderIds: ['b'] }] };
  const after = { day: TODAY, stops: [{ key: 'k2', stopKey: 's2', vehicleId: 'v2', position: 1, orderIds: ['b'] }, { key: 'k1', stopKey: 's1', vehicleId: 'v1', position: 1, orderIds: ['a'] }] };
  const changes = planChanges(before, after);
  assert.deepEqual(changes.map(c => c.orderId), ['b']);
  const name = (id: string) => ({ v1: 'Furgone PROVA 1', v2: 'Furgone PROVA 2' } as Record<string, string>)[id];
  assert.equal(`${placeText(changes[0].from, name)} → ${placeText(changes[0].to, name)}`, 'Furgone PROVA 1 · fermata 2 → Furgone PROVA 2 · fermata 1');
});
