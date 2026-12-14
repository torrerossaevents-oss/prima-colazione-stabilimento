/**
 * «Ordini e disponibilità» (passo 1, 02/12/2026): prenotato per articolo e giorno di consegna, accanto a
 * presenti e disponibili della stessa stockIndex; e in Magazzino → Per prodotto i numeri dell'articolo che
 * cambiano solo con l'area. Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, allocateFefo, applyAction, initialState, stockIndex, type Action, type State } from '../lib/domain.ts';
import { deliveryBand, deliveryLabel, orderDemand, cartons } from '../lib/order-demand.ts';
import { productStockRows } from '../lib/stock-rows.ts';
import { buildTrialState } from '../lib/trial.ts';

const TODAY = '2026-11-16';
let seq = 0; const ctx = { now: TODAY + 'T09:00:00.000Z', id: () => 'id-' + (++seq) };
const act = (s: State, a: Action) => applyAction(s, a, { ...ctx, legacyDispatch: true });
function product(s: State, code: string, extra: Partial<{ kind: 'finished' | 'raw' | 'packaging'; unit: string; unitsPerBox: number; minStock: number }> = {}) {
  s = act(s, { type: 'product.add', product: { code, name: `Articolo ${code} PROVA`, kind: extra.kind ?? 'finished', unit: extra.unit ?? 'CRT', unitsPerBox: extra.unitsPerBox ?? 1, minStock: extra.minStock ?? 0 } });
  return { s, id: s.products.at(-1)!.id };
}
function receive(s: State, productId: string, code: string, expiry: string, quantity: number, area = 'Cella PROVA') { return act(s, { type: 'lot.receive', lot: { productId, code, expiry, area, quantity } }); }
function order(s: State, productId: string, quantity: number, date: string, customer = 'Bar PROVA') { return act(s, { type: 'order.create', order: { customer, delivery: 'noi', deliveryAddress: 'Via PROVA 1', date, lines: [{ productId, quantity }] } }); }
/** Ogni lettura controlla anche che lo stato non cambi: la copia si fa PRIMA della chiamata. */
function row(s: State, productId: string, today = TODAY) {
  const before = structuredClone(s);
  const found = orderDemand(s, today).find(r => r.productId === productId);
  assert.deepEqual(s, before, 'orderDemand non cambia lo stato');
  return found;
}

/** h. Invarianti: totale = prenotati di stockIndex, presenti e disponibili uguali; lo stato non cambia. */
function invariants(s: State, today = TODAY) {
  const before = structuredClone(s);
  const rows = orderDemand(s, today); const index = stockIndex(s, today);
  for (const r of rows) {
    const t = index.totals(r.productId);
    assert.equal(r.totale, t.reserved, `${r.codice}: totale = prenotati`);
    assert.equal(r.presenti, t.present); assert.equal(r.disponibili, t.available); assert.equal(r.prenotati, t.reserved);
    assert.equal(Object.values(r.fasce).reduce((a, b) => a + b, 0), r.totale, `${r.codice}: le fasce sommano il totale`);
  }
  assert.deepEqual(s, before, 'orderDemand non cambia lo stato');
  return rows;
}

test('a. 100 presenti, ordine da 60 per domani: domani 60, totale 60, disponibili 40', () => {
  let { s, id } = product(initialState(), 'T01');
  s = receive(s, id, '261001', '2027-10-01', 100);
  s = order(s, id, 60, addDays(TODAY, 1));
  const r = row(s, id)!;
  assert.equal(r.fasce.domani, 60); assert.equal(r.totale, 60); assert.equal(r.presenti, 100); assert.equal(r.disponibili, 40);
  assert.equal(r.primaConsegna, addDays(TODAY, 1));
  invariants(s);
});

test('b. fasce di consegna e testo della consegna', () => {
  let { s, id } = product(initialState(), 'T02');
  s = receive(s, id, '261001', '2027-10-01', 600);
  const offsets = [-1, 0, 1, 2, 7, 8];
  for (const d of offsets) s = order(s, id, 10, addDays(TODAY, d), `Cliente ${d} PROVA`);
  const r = row(s, id)!;
  assert.deepEqual(r.fasce, { ritardo: 10, oggi: 10, domani: 10, fra2e7: 20, oltre: 10, senzaData: 0 });
  assert.equal(r.totale, 60); assert.equal(r.primaConsegna, addDays(TODAY, -1));
  assert.deepEqual(offsets.map(d => deliveryBand(addDays(TODAY, d), TODAY)), ['ritardo', 'oggi', 'domani', 'fra2e7', 'fra2e7', 'oltre']);
  assert.equal(deliveryLabel({ status: 'reserved', date: addDays(TODAY, -1) }, TODAY).label, 'Oltre la data consigliata');
  assert.equal(deliveryLabel({ status: 'reserved', date: TODAY }, TODAY).label, 'Consigliato oggi');
  assert.equal(deliveryLabel({ status: 'prepared', date: addDays(TODAY, 1) }, TODAY).label, 'Consigliato domani');
  assert.match(deliveryLabel({ status: 'reserved', date: addDays(TODAY, 5) }, TODAY).label, /^Consigliato \S+ 21 nov$/);
  // Ordini in ordine di data, poi cliente.
  assert.deepEqual(r.ordini.map(o => o.data), offsets.map(d => addDays(TODAY, d)));
  invariants(s);
});

test('c. partenza parziale: residuo 40, stato parziale; partiti e annullati esclusi, pronti inclusi', () => {
  let { s, id } = product(initialState(), 'T03');
  s = receive(s, id, '261001', '2027-10-01', 200);
  s = order(s, id, 60, addDays(TODAY, 1), 'Parziale PROVA');
  const partial = s.orders.at(-1)!.id;
  s = act(s, { type: 'order.prepare', orderId: partial });
  s = act(s, { type: 'order.dispatch', orderId: partial, documentRef: 'DDT PROVA 1', quantities: [{ lotId: s.orders.at(-1)!.lines[0].lotId, quantity: 20 }], note: 'Mancano cartoni PROVA' });
  s = order(s, id, 30, addDays(TODAY, 2), 'Pronto PROVA'); const ready = s.orders.at(-1)!.id; s = act(s, { type: 'order.prepare', orderId: ready });
  s = order(s, id, 15, addDays(TODAY, 2), 'Partito PROVA'); const gone = s.orders.at(-1)!.id; s = act(s, { type: 'order.prepare', orderId: gone }); s = act(s, { type: 'order.dispatch', orderId: gone, documentRef: 'DDT PROVA 2' });
  s = order(s, id, 5, addDays(TODAY, 3), 'Annullato PROVA'); s = act(s, { type: 'order.cancel', orderId: s.orders.at(-1)!.id });
  const r = row(s, id)!;
  assert.deepEqual(r.ordini.map(o => [o.cliente, o.stato, o.residuo]), [['Parziale PROVA', 'Parziale', 40], ['Pronto PROVA', 'Pronto', 30]]);
  assert.equal(r.totale, 70);
  invariants(s);
});

test('d. lotto scaduto prenotato: avviso; scaduto in parte bloccato senza doppia sottrazione; imballaggio senza scadenza senza avviso', () => {
  let { s, id } = product(initialState(), 'T04');
  s = receive(s, id, '261120', '2026-11-20', 50);
  s = order(s, id, 30, addDays(TODAY, 1));
  const later = '2026-11-25';
  const r = row(s, id, later)!;
  assert.equal(r.avvisi.prenotatiSuScaduti.length, 1);
  assert.deepEqual(r.avvisi.prenotatiSuScaduti[0], { lotId: s.lots[0].id, lotto: '261120', scadenza: '2026-11-20', orderId: s.orders[0].id, quantita: 30 });
  assert.equal(r.avvisi.scadePrimaDellaConsegna.length, 0, 'un lotto già scaduto non è «scade prima»');
  invariants(s, later);
  // Scaduto e in parte bloccato: disponibili come stockIndex (0), non presenti − bloccati − scaduti.
  let t = product(initialState(), 'T05', { minStock: 5 }); let s2 = t.s;
  s2 = receive(s2, t.id, '261118', '2026-11-18', 40); s2 = act(s2, { type: 'lot.block', lotId: s2.lots[0].id, blocked: 10 });
  const r2 = row(s2, t.id, later)!;
  assert.equal(r2.disponibili, stockIndex(s2, later).totals(t.id).available); assert.equal(r2.disponibili, 0);
  assert.equal(r2.bloccati, 10); assert.equal(r2.scaduti, 40);
  // Imballaggio PROVA senza scadenza in un ordine aperto: nessun avviso.
  const pk = product(initialState(), 'IMB', { kind: 'packaging', unit: 'PZ' }); let s3 = pk.s;
  s3 = receive(s3, pk.id, 'IMB-1', '', 500); s3 = order(s3, pk.id, 100, addDays(TODAY, 10));
  const r3 = row(s3, pk.id, later)!;
  assert.equal(r3.avvisi.prenotatiSuScaduti.length + r3.avvisi.scadePrimaDellaConsegna.length, 0);
  assert.equal(r3.ordini[0].lotti[0].scadenza, '');
  invariants(s3, later);
});

test('e. lotto che scade prima della consegna: avviso con le due date', () => {
  let { s, id } = product(initialState(), 'T06');
  s = receive(s, id, '261125', '2026-11-25', 20);
  // Dalla #51 order.create non prenota un lotto che scade prima della data consigliata: l'ordine si crea
  // con una data vicina e poi la data si sposta a mano nello stato (come un ordine già salvato).
  s = order(s, id, 20, addDays(TODAY, 1)); s.orders.at(-1)!.date = '2026-12-03';
  const r = row(s, id)!;
  assert.deepEqual(r.avvisi.scadePrimaDellaConsegna.map(w => [w.lotto, w.scadenza, w.dataOrdine, w.quantita]), [['261125', '2026-11-25', '2026-12-03', 20]]);
  assert.equal(r.avvisi.prenotatiSuScaduti.length, 0);
  // Scade proprio il giorno della consegna: nessun avviso.
  let t = product(initialState(), 'T07'); let s2 = receive(t.s, t.id, '261203', '2026-12-03', 5); s2 = order(s2, t.id, 5, '2026-12-03');
  assert.equal(row(s2, t.id)!.avvisi.scadePrimaDellaConsegna.length, 0);
  invariants(s);
});

test('f. articolo finito sotto scorta senza ordini: riga in fondo; minimo 0 o non finito: nessuna riga', () => {
  let s = initialState();
  const a = product(s, 'T08', { minStock: 50 }); s = receive(a.s, a.id, '261001', '2027-10-01', 20);
  const b = product(s, 'T09', { minStock: 0 }); s = receive(b.s, b.id, '261001', '2027-10-01', 1);
  const c = product(s, 'MP1', { kind: 'raw', unit: 'KG', minStock: 100 }); s = receive(c.s, c.id, 'MP-1', '2027-10-01', 10);
  const d = product(s, 'T10'); s = receive(d.s, d.id, '261001', '2027-10-01', 30); s = order(s, d.id, 5, addDays(TODAY, 3));
  const rows = orderDemand(s, TODAY);
  assert.deepEqual(rows.map(r => r.codice), ['T10', 'T08'], 'prima chi ha ordini, gli articoli solo «sotto scorta» in fondo');
  const low = rows.find(r => r.codice === 'T08')!;
  assert.equal(low.sottoScorta, true); assert.equal(low.totale, 0); assert.equal(low.primaConsegna, null); assert.deepEqual(low.ordini, []);
  invariants(s);
});

test('g. due lotti nello stesso ordine: una riga, un ordine con due lotti; stesso codice lotto in due aree', () => {
  let { s, id } = product(initialState(), 'T11');
  s = receive(s, id, '261001', '2027-10-01', 10); s = receive(s, id, '261101', '2027-11-01', 10);
  s = order(s, id, 15, addDays(TODAY, 2));
  let r = row(s, id)!;
  assert.equal(orderDemand(s, TODAY).filter(x => x.productId === id).length, 1);
  assert.equal(r.ordini.length, 1); assert.deepEqual(r.ordini[0].lotti.map(l => [l.codice, l.residuo]), [['261001', 10], ['261101', 5]]);
  // Stesso codice lotto in due aree dopo un trasferimento: due lotti, ognuno con la sua area.
  let t = product(initialState(), 'T12'); let s2 = receive(t.s, t.id, '261005', '2027-10-05', 20);
  s2 = act(s2, { type: 'lot.transfer', lotId: s2.lots[0].id, quantity: 8, area: 'Cella DUE PROVA' });
  s2 = order(s2, t.id, 20, addDays(TODAY, 1));
  r = row(s2, t.id)!;
  assert.deepEqual(r.ordini[0].lotti.map(l => [l.codice, l.area, l.residuo]).sort(), [['261005', 'Cella DUE PROVA', 8], ['261005', 'Cella PROVA', 12]]);
  invariants(s); invariants(s2);
});

test('ordine senza data (data consigliata facoltativa, decisione di Teo del 02/12/2026): colonna «Senza data»', () => {
  let { s, id } = product(initialState(), 'T14');
  s = receive(s, id, '261125', '2026-11-25', 100);
  s = order(s, id, 20, addDays(TODAY, 1), 'Con data PROVA'); s.orders.at(-1)!.date = '2026-12-03'; // data spostata a mano (vedi caso e.)
  s = order(s, id, 30, addDays(TODAY, 1), 'Senza data PROVA');
  // Il tipo della #51 renderà la data facoltativa; qui si toglie a mano sull'ordine salvato.
  const undated = structuredClone(s); (undated.orders[1] as { date?: string }).date = undefined;
  const empty = structuredClone(s); empty.orders[1].date = '';
  for (const state of [undated, empty]) {
    const r = row(state, id)!;
    assert.equal(r.fasce.senzaData, 30); assert.equal(r.fasce.domani, 0); assert.equal(r.totale, 50);
    assert.equal(r.primaConsegna, '2026-12-03', 'solo gli ordini con la data contano per la prima consegna');
    assert.deepEqual(r.ordini.map(o => [o.cliente, o.data, o.consegna]), [['Con data PROVA', '2026-12-03', r.ordini[0].consegna], ['Senza data PROVA', '', 'Senza data']]);
    // «Scade prima della consegna» solo per l'ordine con la data.
    assert.deepEqual(r.avvisi.scadePrimaDellaConsegna.map(w => w.orderId), [state.orders[0].id]);
    invariants(state);
  }
  assert.equal(deliveryBand(undefined, TODAY), 'senzaData'); assert.equal(deliveryBand('', TODAY), 'senzaData');
  assert.equal(deliveryLabel({ status: 'reserved', date: '' }, TODAY).label, 'Senza data');
  assert.equal(deliveryLabel({ status: 'reserved' }, TODAY).label, 'Senza data');
  // Articolo con soli ordini senza data: dopo quelli con la data, prima dei soli «sotto scorta».
  let t = product(undated, 'T15'); let s2 = receive(t.s, t.id, '261001', '2027-10-01', 10); s2 = order(s2, t.id, 5, addDays(TODAY, 4));
  (s2.orders.at(-1) as { date?: string }).date = undefined;
  const low = product(s2, 'T16', { minStock: 9 }); s2 = low.s;
  assert.deepEqual(orderDemand(s2, TODAY).map(r => r.codice), ['T14', 'T15', 'T16']);
});

test('ordinamenti: ordini per data poi cliente, senza data in fondo; lotti per scadenza; righe per prima consegna e codice', () => {
  let { s, id } = product(initialState(), 'T20');
  s = receive(s, id, '261001', '2027-10-01', 500);
  // (3) un ordine senza data creato prima degli altri: va in fondo.
  s = order(s, id, 1, addDays(TODAY, 1), 'Senza data PROVA'); (s.orders.at(-1) as { date?: string }).date = undefined;
  // (1) ordini creati in ordine di data decrescente.
  s = order(s, id, 2, addDays(TODAY, 9), 'Bar Nove PROVA'); s = order(s, id, 3, addDays(TODAY, 5), 'Bar Cinque PROVA');
  // (2) stessa data: «Zeta» creato prima di «Alfa».
  s = order(s, id, 4, addDays(TODAY, 2), 'Zeta PROVA'); s = order(s, id, 5, addDays(TODAY, 2), 'Alfa PROVA');
  let r = row(s, id)!;
  assert.deepEqual(r.ordini.map(o => o.cliente), ['Alfa PROVA', 'Zeta PROVA', 'Bar Cinque PROVA', 'Bar Nove PROVA', 'Senza data PROVA']);
  // (4) lotti prenotati a mano in ordine di scadenza decrescente: elencati per scadenza.
  let t = product(initialState(), 'T21'); let s2 = t.s;
  s2 = receive(s2, t.id, 'L-TARDI', '2027-12-01', 10); s2 = receive(s2, t.id, 'L-PRESTO', '2027-02-01', 10); s2 = receive(s2, t.id, 'L-MEZZO', '2027-06-01', 10);
  const lotId = (code: string) => s2.lots.find(l => l.code === code)!.id;
  s2 = act(s2, { type: 'order.create', order: { customer: 'Lotti PROVA', delivery: 'noi', deliveryAddress: 'Via PROVA', date: addDays(TODAY, 3), lines: [{ lotId: lotId('L-TARDI'), quantity: 1 }, { lotId: lotId('L-MEZZO'), quantity: 1 }, { lotId: lotId('L-PRESTO'), quantity: 1 }] } });
  assert.deepEqual(row(s2, t.id)!.ordini[0].lotti.map(l => l.codice), ['L-PRESTO', 'L-MEZZO', 'L-TARDI']);
  // (5) righe: create al contrario dell'ordine atteso.
  let s3 = initialState();
  const low = product(s3, 'Z99', { minStock: 50 }); s3 = receive(low.s, low.id, '261001', '2027-10-01', 1);   // solo sotto scorta: in fondo
  const late = product(s3, 'A01'); s3 = receive(late.s, late.id, '261001', '2027-10-01', 10); s3 = order(s3, late.id, 1, addDays(TODAY, 6)); // consegna più lontana
  const tieB = product(s3, 'M02'); s3 = receive(tieB.s, tieB.id, '261001', '2027-10-01', 10); s3 = order(s3, tieB.id, 1, addDays(TODAY, 1)); // stessa prima consegna: codice M02
  const tieA = product(s3, 'K01'); s3 = receive(tieA.s, tieA.id, '261001', '2027-10-01', 10); s3 = order(s3, tieA.id, 1, addDays(TODAY, 1)); // …dopo K01
  assert.deepEqual(orderDemand(s3, TODAY).map(x => x.codice), ['K01', 'M02', 'A01', 'Z99']);
  invariants(s); invariants(s2); invariants(s3);
});

test('i. modalità prova: nessun errore e invarianti rispettate', () => {
  const now = new Date('2026-12-02T10:00:00.000Z');
  const trial = buildTrialState(now);
  const rows = invariants(trial, '2026-12-02');
  assert.ok(Array.isArray(rows));
});

test('cartoni: per eccesso per le consegne, per difetto per presenti e disponibili; niente con 1 unità per cartone', () => {
  assert.equal(cartons(25, 12, 'up'), 3); assert.equal(cartons(25, 12, 'down'), 2); assert.equal(cartons(25, 1, 'up'), null);
});

test('j. Per prodotto: i numeri dell\'articolo cambiano solo con l\'area; filtro e ricerca scelgono i lotti', () => {
  let { s, id } = product(initialState(), 'T13');
  s = receive(s, id, '261001', '2027-10-01', 50); s = receive(s, id, '261101', '2027-11-01', 50);
  s = receive(s, id, '261201', '2027-12-01', 30, 'Cella DUE PROVA');
  s = order(s, id, 50, addDays(TODAY, 1)); // prenota tutto il lotto 261001, che sparisce dal filtro «Disponibili»
  const index = stockIndex(s, TODAY); const info = (lotId: string) => index.lot(lotId);
  const area = s.lots.filter(l => l.area === 'Cella PROVA');
  const all = productStockRows(area, area, info, TODAY)[0];
  assert.deepEqual([all.present, all.reserved, all.available, all.total], [100, 50, 50, 2]);
  // Filtro «Disponibili» (lotti con disponibilità): stessi numeri, «1 di 2» lotti, il lotto che esce per primo non è nell'elenco.
  const available = area.filter(l => index.lot(l.id).available > 0);
  const filtered = productStockRows(available, area, info, TODAY)[0];
  assert.deepEqual([filtered.present, filtered.reserved, filtered.available, filtered.next], [all.present, all.reserved, all.available, all.next]);
  assert.deepEqual([filtered.listed.length, filtered.total], [1, 2]);
  assert.equal(all.first?.code, '261101'); assert.equal(filtered.firstListed, true);
  // Ricerca di un codice lotto: numeri dell'articolo uguali, un solo lotto elencato.
  const searched = productStockRows(area.filter(l => l.code === '261001'), area, info, TODAY)[0];
  assert.deepEqual([searched.present, searched.reserved, searched.available], [100, 50, 50]);
  assert.equal(searched.firstListed, false, 'il lotto che esce per primo non è nell\'elenco: niente chip');
  // L'area cambia i numeri.
  const other = s.lots.filter(l => l.area === 'Cella DUE PROVA');
  assert.deepEqual(productStockRows(other, other, info, TODAY)[0].present, 30);
  // Tutte le aree: tutti i lotti.
  assert.equal(productStockRows(s.lots, s.lots, info, TODAY)[0].present, 130);
});

test('Per prodotto: «N di M» e prossima scadenza senza i lotti a zero; stesso codice lotto in due aree come allocateFefo', () => {
  let { s, id } = product(initialState(), 'T30');
  s = receive(s, id, '261001', '2027-01-10', 10); s = receive(s, id, '261101', '2027-03-01', 10);
  s = act(s, { type: 'lot.consume', lotId: s.lots[0].id, quantity: 10, reason: 'Prova PROVA', responsible: 'Operatore PROVA' }); // il primo lotto va a zero
  const index = stockIndex(s, TODAY); const info = (lotId: string) => index.lot(lotId);
  const r = productStockRows(s.lots, s.lots, info, TODAY)[0];
  assert.equal(s.lots[0].quantity, 0);
  assert.deepEqual([r.total, r.listedStocked, r.next], [1, 1, '2027-03-01'], 'il lotto a zero non conta né per i lotti né per la prossima scadenza');
  // Stesso codice e scadenza in due aree: «esce per primo» è il lotto che l'ordine prende per primo.
  let t = product(initialState(), 'T31'); let s2 = receive(t.s, t.id, '261005', '2027-10-05', 20, 'Zeta PROVA');
  s2 = act(s2, { type: 'lot.transfer', lotId: s2.lots[0].id, quantity: 8, area: 'Alfa PROVA' });
  const index2 = stockIndex(s2, TODAY); const lots2 = s2.lots; // Zeta prima (ordine di creazione), ma l'ordine prende Alfa
  const first = productStockRows(lots2, lots2, (lotId: string) => index2.lot(lotId), TODAY)[0].first!;
  const fefo = allocateFefo(s2, t.id, 1, TODAY).lines[0].lotId;
  assert.equal(first.id, fefo); assert.equal(first.area, 'Alfa PROVA');
});
