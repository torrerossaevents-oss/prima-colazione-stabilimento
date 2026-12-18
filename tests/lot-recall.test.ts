/** Richiamo di un lotto (carichi 5/9): calcolo puro, testi, CSV e pagine della stampa. Solo dati inventati, con «PROVA». */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type Order, type State } from '../lib/domain.ts';
import { partition } from '../lib/archive.ts';
import { balanceLine, fullTraceText, lotFormatNote, movesFromAudit, normalizeLotQuery, recallCsv, recallCsvName, recallLimitsText, recallLot, recallNoContactText, recallPages, recallSearchLine, RECALL_HEAD_MM, RECALL_PAGE_MM, RECALL_SIGN_MM, RECALL_TRUNCATED_TEXT, type RecallResult } from '../lib/lot-recall.ts';

let seq = 0;
const today = '2026-12-11';
const act = (s: State, action: Action, at = '2026-12-11T08:00:00.000Z') => applyAction(s, action, { now: at, id: () => `id-${++seq}`, actor: 'Ufficio PROVA', legacyDispatch: true });

/** Due articoli fatti lo stesso giorno (lotto 261204), un cliente con telefono, uscite oggi e 40 giorni fa. */
function fixture() {
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: '00123', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, '2026-10-01T08:00:00.000Z');
  s = act(s, { type: 'product.add', product: { code: '00124', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, '2026-10-01T08:00:00.000Z');
  const [p1, p2] = s.products;
  s = act(s, { type: 'customer.add', customer: { code: 'C0123', name: 'Market PROVA', addresses: [{ address: 'Via PROVA 1, Verona' }], phone: '045 1234567', email: 'ordini@prova.example' } }, '2026-10-01T08:00:00.000Z');
  s = act(s, { type: 'customer.add', customer: { code: 'C0200', name: 'Bar PROVA', addresses: [{ address: 'Piazza PROVA 2, Verona' }] } }, '2026-10-01T08:00:00.000Z');
  const [market, bar] = s.customers!;
  s = act(s, { type: 'lot.receive', lot: { productId: p1.id, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 540 } }, '2026-10-30T08:00:00.000Z');
  s = act(s, { type: 'lot.receive', lot: { productId: p2.id, code: '261204', expiry: '2027-12-04', area: 'Cella PROVA', quantity: 60 } }, '2026-10-30T08:00:00.000Z');
  const [l1, l2] = s.lots;
  // Uscita vecchia (01/11): Bar PROVA, 100 cartoni, ritira il cliente.
  s = act(s, { type: 'order.create', order: { customerId: bar.id, delivery: 'ritira', lines: [{ lotId: l1.id, quantity: 100 }] } }, '2026-11-01T07:00:00.000Z');
  const old = s.orders.at(-1)!.id;
  s = act(s, { type: 'order.prepare', orderId: old }, '2026-11-01T07:30:00.000Z');
  s = act(s, { type: 'order.dispatch', orderId: old, documentRef: 'DDT PROVA 7' }, '2026-11-01T08:00:00.000Z');
  // Uscita di oggi: Market PROVA, 300 cartoni del Cornetto e 20 della Treccia.
  s = act(s, { type: 'order.create', order: { customerId: market.id, delivery: 'noi', deliveryAddressId: market.addresses[0].id, lines: [{ lotId: l1.id, quantity: 300 }, { lotId: l2.id, quantity: 20 }] } }, '2026-12-10T07:00:00.000Z');
  const fresh = s.orders.at(-1)!.id;
  s = act(s, { type: 'order.prepare', orderId: fresh }, '2026-12-11T06:00:00.000Z');
  s = act(s, { type: 'order.dispatch', orderId: fresh, documentRef: 'DDT PROVA 128' }, '2026-12-11T06:30:00.000Z');
  // Ordine aperto che prenota 30 del lotto; scarto, consumo, rettifica e reso.
  s = act(s, { type: 'order.create', order: { customerId: market.id, delivery: 'noi', deliveryAddressId: market.addresses[0].id, lines: [{ lotId: l1.id, quantity: 30 }] } }, '2026-12-11T07:00:00.000Z');
  s = act(s, { type: 'lot.scrap', lotId: l1.id, quantity: 12, fromBlocked: false, reason: 'Cartoni rotti PROVA', responsible: 'Resp PROVA' });
  s = act(s, { type: 'lot.consume', lotId: l1.id, quantity: 5, reason: 'Assaggi PROVA', responsible: 'Resp PROVA' });
  s = act(s, { type: 'lot.adjust', lotId: l1.id, delta: -3, reason: 'Conta PROVA', responsible: 'Resp PROVA' });
  s = act(s, { type: 'lot.return', lot: { productId: p1.id, code: '261204', expiry: '2027-12-04', area: '', quantity: 4 }, reason: 'Reso PROVA', reference: 'Nota PROVA 1' }); // reso: record suo nell'area del lotto, tutto bloccato (giro 3)
  return { s, p1, p2, l1, l2, market, bar, old, fresh };
}

test('normalizeLotQuery: spazi e «L» davanti', () => {
  assert.equal(normalizeLotQuery('L 261204'), '261204');
  assert.equal(normalizeLotQuery(' l261204 '), '261204');
  assert.equal(normalizeLotQuery('LOT-PROVA'), 'LOT-PROVA');
  assert.equal(normalizeLotQuery('L-261204'), 'L-261204');
  assert.equal(normalizeLotQuery(42), '');
});

test('lotto in un ordine caldo e in uno archiviato: clienti, telefono, documenti, date, cartoni; conto che torna', () => {
  const f = fixture();
  // Lo stato del server dopo l'archiviazione: l'ordine del 01/11 è nell'archivio, lo storico fuori dallo stato.
  const { hot, rows, audit } = partition(f.s, today);
  const archivedOrders = rows.filter(r => r.kind === 'order').map(r => JSON.parse(r.payload) as Order);
  assert.deepEqual(archivedOrders.map(o => o.id), [f.old], 'l’ordine vecchio è archiviato');
  assert.ok(!hot.orders.some(o => o.id === f.old));
  const r = recallLot({ state: hot, lot: '261204', productId: f.p1.id, archivedOrders, moves: movesFromAudit(audit), archiveIncluded: true, today, now: '2026-12-11T15:42:00.000Z' });
  assert.equal(r.items.length, 1);
  const it = r.items[0];
  assert.deepEqual([it.code, it.name, it.unit, it.lot, it.expiries], ['00123', 'Cornetto PROVA', 'CRT', '261204', ['2027-12-04']]);
  assert.deepEqual(it.received.map(x => [x.customer, x.customerCode, x.phone ?? '', x.document, x.date, x.cartons, x.destination]), [
    ['Bar PROVA', 'C0200', '', 'DDT PROVA 7', '2026-11-01', 100, 'Ritira il cliente'],
    ['Market PROVA', 'C0123', '045 1234567', 'DDT PROVA 128', '2026-12-11', 300, 'Via PROVA 1, Verona'],
  ]);
  assert.equal(it.received[1].email, 'ordini@prova.example');
  assert.deepEqual(it.inStock.map(x => [x.area, x.quantity, x.blocked, x.reserved]), [['Cella PROVA', 120, 0, 30], ['Cella PROVA · reso Nota PROVA 1', 4, 4, 0]], 'il reso sta a parte, bloccato, e la riga lo dice (giro 4)');
  assert.deepEqual(it.openOrders.map(o => [o.customer, o.quantity, o.status]), [['Market PROVA', 30, 'reserved']]);
  assert.deepEqual(it.otherMoves.map(m => [m.kind, m.delta]), [['receive', 540], ['scrap', -12], ['consume', -5], ['adjust', -3], ['return', 4]]);
  assert.match(it.otherMoves[1].detail, /Cartoni rotti PROVA/);
  const b = it.balance;
  assert.deepEqual([b.produced, b.shipped, b.stock, b.scrapped, b.consumed, b.adjusted, b.returned, b.diff, b.ok], [540, 400, 124, 12, 5, -3, 4, 0, true]);
  assert.equal(balanceLine(b, 'CRT'), 'Entrati 540 + resi 4 = partiti 400 + in magazzino 124 + scartati 12 + consumati 5 + rettifiche in meno 3: il conto torna');
  assert.equal(recallSearchLine(r), 'Ricerca del 11/12/2026 alle 16:42 · comprende gli ordini archiviati: SÌ');
  // Senza l'archivio (come in prova) l'ordine vecchio non c'è, e il conto lo dice.
  const hotOnly = recallLot({ state: hot, lot: '261204', productId: f.p1.id, moves: movesFromAudit(audit), archiveIncluded: false, today });
  assert.deepEqual(hotOnly.items[0].received.map(x => x.document), ['DDT PROVA 128']);
  assert.equal(recallLimitsText(hotOnly), 'In prova l’archivio non si legge: solo i dati di questo browser.');
});

test('conto che non torna: «Mancano 6 CRT» e «Ci sono 6 CRT in più»; «Prodotti» con la produzione', () => {
  const f = fixture();
  const moves = movesFromAudit(f.s.audit);
  const less = { ...f.s, lots: f.s.lots.map(l => l.id === f.l1.id ? { ...l, quantity: l.quantity - 6 } : l) };
  assert.equal(balanceLine(recallLot({ state: less, lot: '261204', productId: f.p1.id, moves, archiveIncluded: true, today }).items[0].balance, 'CRT'),
    'Entrati 540 + resi 4 ≠ partiti 400 + in magazzino 118 + scartati 12 + consumati 5 + rettifiche in meno 3. Mancano 6 CRT: da verificare.');
  const more = { ...f.s, lots: f.s.lots.map(l => l.id === f.l1.id ? { ...l, quantity: l.quantity + 6 } : l) };
  assert.match(balanceLine(recallLot({ state: more, lot: '261204', productId: f.p1.id, moves, archiveIncluded: true, today }).items[0].balance, 'CRT'), /Ci sono 6 CRT in più: da verificare\.$/);
  const produced = recallLot({ state: f.s, lot: '261204', productId: f.p2.id, archiveIncluded: true, today, moves: [
    { at: '2026-12-04T15:00:00.000Z', action: 'production.close', detail: 'Chiusura PROVA', lotId: f.l2.id, delta: 60, kind: 'produce' },
    { at: '2026-12-11T06:30:00.000Z', action: 'order.dispatch', detail: 'Partenza PROVA', lotId: f.l2.id, delta: -20, kind: 'dispatch' },
  ] });
  assert.equal(balanceLine(produced.items[0].balance, 'CRT'), 'Prodotti 60 = partiti 20 + in magazzino 40: il conto torna');
});

test('dopo order.fixShippedLot il cliente vede il lotto giusto', () => {
  const f = fixture();
  let s = act(f.s, { type: 'lot.receive', lot: { productId: f.p1.id, code: '261205', expiry: '2027-12-05', area: 'Cella PROVA', quantity: 50 } });
  const l3 = s.lots.at(-1)!;
  // Stato come lo lascia order.fixShippedLot (pezzo 2): 20 CRT dell'uscita 1 spostati dal lotto scritto a quello partito,
  // nelle righe e nei documenti dell'uscita, con la voce in swaps e due movimenti 'dispatch'.
  s = { ...s, lots: s.lots.map(l => l.id === f.l1.id ? { ...l, quantity: l.quantity + 20 } : l.id === l3.id ? { ...l, quantity: l.quantity - 20 } : l),
    orders: s.orders.map(o => o.id !== f.fresh ? o : { ...o,
      lines: [...o.lines.map(l => l.lotId === f.l1.id ? { ...l, quantity: l.quantity - 20, shipped: l.shipped - 20 } : l), { lotId: l3.id, quantity: 20, shipped: 20 }],
      documents: o.documents.map((d, i) => i ? d : { ...d, quantities: [...d.quantities.map(q => q.lotId === f.l1.id ? { ...q, quantity: q.quantity - 20 } : q), { lotId: l3.id, quantity: 20 }],
        swaps: [{ at: '2026-12-11T10:00:00.000Z', fromLotId: f.l1.id, toLotId: l3.id, quantity: 20, reason: 'Lotto preso diverso PROVA', responsible: 'Resp PROVA' }] }) }) };
  const moves = [...movesFromAudit(s.audit),
    { at: '2026-12-11T10:00:00.000Z', action: 'order.fixShippedLot', detail: 'Correzione PROVA', lotId: f.l1.id, delta: 20, kind: 'dispatch' as const },
    { at: '2026-12-11T10:00:00.000Z', action: 'order.fixShippedLot', detail: 'Correzione PROVA', lotId: l3.id, delta: -20, kind: 'dispatch' as const }];
  const right = recallLot({ state: s, lot: '261205', productId: f.p1.id, moves, archiveIncluded: true, today });
  assert.deepEqual(right.items[0].received.map(x => [x.customer, x.cartons, x.corrected]), [['Market PROVA', 20, true]]);
  assert.equal(right.items[0].balance.ok, true);
  const wrong = recallLot({ state: s, lot: '261204', productId: f.p1.id, moves, archiveIncluded: true, today });
  const market = wrong.items[0].received.find(x => x.customer === 'Market PROVA')!;
  assert.deepEqual([market.cartons, market.corrected], [280, true]);
  assert.equal(wrong.items[0].balance.ok, true, 'il conto del lotto scritto torna anche dopo la correzione');
});

test('ricerca per giorno: due articoli con lo stesso lotto, con «L» davanti; con l’articolo uno solo', () => {
  const f = fixture();
  const all = recallLot({ state: f.s, lot: 'L 261204', moves: movesFromAudit(f.s.audit), archiveIncluded: false, today });
  assert.equal(all.lot, '261204');
  assert.deepEqual(all.items.map(i => [i.code, i.received.reduce((t, x) => t + x.cartons, 0)]), [['00123', 400], ['00124', 20]]);
  assert.equal(all.productId, undefined);
  const one = recallLot({ state: f.s, lot: '261204', productId: f.p2.id, archiveIncluded: false, today });
  assert.deepEqual(one.items.map(i => i.code), ['00124']);
  assert.equal(recallLot({ state: f.s, lot: '999999', archiveIncluded: false, today }).items.length, 0);
});

test('frase di fullTraceSince e risultato tagliato', () => {
  const f = fixture();
  const withDate = recallLot({ state: { ...f.s, carichi: { fullTraceSince: '2026-12-15' } }, lot: '261204', archiveIncluded: true, truncated: true, today });
  assert.equal(withDate.fullTraceSince, '2026-12-15');
  assert.equal(fullTraceText(withDate.fullTraceSince), 'Il gestionale vede tutte le uscite dal 15/12/2026. Prima di quella data, e per i lotti che non conosce, controlla anche i DDT in TeamSystem.');
  assert.equal(fullTraceText(undefined), 'Non è ancora indicato da quando tutte le uscite passano dal gestionale: controlla anche i DDT in TeamSystem.');
  assert.equal(withDate.truncated, true);
  assert.equal(recallLimitsText(withDate), RECALL_TRUNCATED_TEXT);
  assert.equal(recallLot({ state: f.s, lot: '261204', archiveIncluded: true, today }).truncated, false);
});

test('CSV: BOM, punto e virgola, CRLF, celle protette, nome con lotto e giorno', () => {
  const f = fixture();
  const r = recallLot({ state: f.s, lot: '261204', productId: f.p1.id, moves: movesFromAudit(f.s.audit), archiveIncluded: true, today, now: '2026-12-11T15:42:00.000Z' });
  const csv = recallCsv(r);
  assert.ok(csv.startsWith('﻿"Sezione";"Codice articolo"'));
  assert.ok(csv.endsWith('\r\n'));
  assert.ok(!/[^\r]\n/.test(csv), 'solo CRLF');
  const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines.filter(l => l.startsWith('"Ricevuto"')).length, 2);
  assert.ok(lines.some(l => l.includes('"Market PROVA";"C0123";"045 1234567"')));
  assert.ok(lines.some(l => l.startsWith('"Rettifica"') && l.includes(`"'-3"`)), 'un numero negativo non diventa una formula');
  assert.ok(lines.at(-1)!.startsWith('"Limiti"'));
  assert.equal(recallCsvName(r), 'prima-colazione-richiamo-261204-2026-12-11.csv');
  assert.ok(!csv.includes('SIMULAZIONE'), 'il richiamo vero non parla di simulazione');
});

test('CSV della simulazione: «SIMULAZIONE» nella riga in testa e nel nome del file', () => {
  const f = fixture();
  const r = recallLot({ state: f.s, lot: '261204', productId: f.p1.id, moves: movesFromAudit(f.s.audit), archiveIncluded: true, today, now: '2026-12-11T15:42:00.000Z' });
  const simulation = { startedAt: '2026-12-11T15:30:00.000Z', endedAt: '2026-12-11T15:42:00.000Z' };
  const csv = recallCsv(r, { simulation });
  assert.ok(csv.startsWith('﻿"SIMULAZIONE – NON È UN RICHIAMO · inizio 16:30 · fine 16:42"\r\n"Sezione";"Codice articolo"'));
  const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines.filter(l => l.startsWith('"Ricevuto"')).length, 2, 'stesse righe del richiamo vero');
  assert.equal(csv, '﻿' + lines[0] + '\r\n' + recallCsv(r).slice(1), 'solo la riga in testa in più');
  assert.equal(recallCsvName(r, { simulation: true }), 'prima-colazione-richiamo-SIMULAZIONE-261204-2026-12-11.csv');
  assert.equal(recallCsvName(r, { simulation: false }), 'prima-colazione-richiamo-261204-2026-12-11.csv');
});

test('pagine della stampa: ogni pagina sta nei 277 mm, i titoli non restano soli, la firma sull’ultima', () => {
  const f = fixture();
  const base = recallLot({ state: f.s, lot: '261204', productId: f.p1.id, moves: movesFromAudit(f.s.audit), archiveIncluded: true, today });
  const many: RecallResult = { ...base, items: [{ ...base.items[0], received: Array.from({ length: 40 }, (_, i) => ({ ...base.items[0].received[i % 2], n: i + 1 })) }] };
  for (const opts of [{ trial: false, simulation: false }, { trial: true, simulation: true }]) {
    const pages = recallPages(many, opts);
    const room = RECALL_PAGE_MM - RECALL_HEAD_MM - (opts.trial ? 9 : 0) - (opts.simulation ? 14 : 0);
    assert.ok(pages.length >= 3);
    pages.forEach((p, i) => {
      const used = p.reduce((t, b) => t + b.mm, 0) + (i === pages.length - 1 ? RECALL_SIGN_MM : 0);
      assert.ok(used <= room, `pagina ${i + 1}: ${used} mm su ${room}`);
      assert.notEqual(p.at(-1)?.kind, 'section', 'un titolo non chiude la pagina');
    });
    assert.equal(pages.flat().filter(b => b.kind === 'received').length, 40);
    assert.equal(pages[1][0].kind, 'section', 'la tabella che continua ripete il titolo');
  }
  const none = recallPages(recallLot({ state: f.s, lot: '999999', archiveIncluded: true, today }), { trial: false, simulation: false });
  assert.equal(none.length, 1);
  assert.match((none[0][0] as { text: string }).text, /non è nel gestionale/);
});

test('giro 1, punto 14: sulla stampa del richiamo «Senza recapito: N clienti»', () => {
  const f = fixture();
  const r = recallLot({ state: f.s, lot: '261204', productId: f.p1.id, moves: [], archiveIncluded: false, today });
  // Giro 2 (punto 12): totale unico per tutto il richiamo, l'elenco nel CSV (non si taglia più a due righe).
  assert.equal(recallNoContactText(r), 'Senza recapito: 1 cliente, elenco nel CSV. Cerca telefono o email prima di chiamare.');
  const onlyMarket = { items: [{ ...r.items[0], received: r.items[0].received.filter(x => x.customer === 'Market PROVA') }] };
  assert.equal(recallNoContactText(onlyMarket), '');
  // Cinque clienti senza recapito: sempre una riga sola.
  const many = { items: [{ ...r.items[0], received: Array.from({ length: 5 }, (_, i) => ({ ...r.items[0].received[0], customer: `Cliente PROVA ${i}`, phone: undefined, email: undefined })) }] };
  assert.equal(recallNoContactText(many), 'Senza recapito: 5 clienti, elenco nel CSV. Cerca telefono o email prima di chiamare.');
});

test('collaudo C+D (F10): avviso sul lotto che non è una data AAMMGG; la ricerca non si rifiuta', () => {
  for (const ok of ['261204', '240229', '', '991231']) assert.equal(lotFormatNote(ok), '', ok);
  const note = '«2612» non è un lotto della produzione: quelli sono una data di 6 cifre AAMMGG, per esempio 261204. Si cerca lo stesso fra i lotti scritti così (materie prime, imballi).';
  assert.equal(lotFormatNote('2612'), note);
  for (const bad of ['abc!', '261332', '250229', '2612045', 'MP-778']) assert.match(lotFormatNote(bad), /non è un lotto della produzione/, bad);
  assert.equal(lotFormatNote(normalizeLotQuery('L 261204')), '', 'con la L davanti va bene');
});
