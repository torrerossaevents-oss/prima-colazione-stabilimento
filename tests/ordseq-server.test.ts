/**
 * File ORDSEQ per TeamSystem: interruttore, porte del server e prezzo (pezzo F12 del flusso completo, 14/12/2026).
 * Criteri (progetto-pezzi-v4.json, F12): «ORDSEQ spento = nessun file»; criterio 6 del giudice del listino per ORDSEQ
 * (spento: zeri alle posizioni 148-161 e file byte per byte uguale a prima; acceso: 3 decimali virtuali); nessuna parola
 * «riport» o «Rif. ns» nel file. Correzioni v4.1, punto 9: listino più vecchio di 30 giorni = prezzo 0 con l'avviso.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { applyAction, initialState, validateState, type Action, type LinePrice, type State } from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import { bollaDrafts } from '../lib/bolla.ts';
import { netUnit } from '../lib/order-price.ts';
import type { PrezzoParte } from '../lib/teamsystem-export.ts';
import { ORDSEQ_CAMPI, ORDSEQ_PROVA_TEXT, ORDSEQ_SPENTO_TEXT, leggiOrdseq, ordseqBozze, ordseqDocumenti, ordseqFile, ordseqPrezzi, type OrdseqBozza } from '../lib/teamsystem-ordseq.ts';
import { leggiNumero } from '../lib/tracciato-fisso.ts';
import { trialVat } from '../lib/trial.ts';
import { casiOrdseq, type CasoOrdseq } from './helpers/ordseq-casi.ts';

let seq = 0;
const act = (s: State, a: Action, now = '2026-12-11T09:00:00.000Z') => applyAction(s, a, { now, id: () => `${(++seq).toString(16).padStart(8, '0')}-prova`, actor: 'Ufficio PROVA', legacyDispatch: true });
const ON_DOCUMENT = /riport|Rif\.\s*ns/i;
const corpo = (chiave: string) => ORDSEQ_CAMPI.find(c => c.rec === 'CORPO' && c.chiave === chiave)!;

/** Conferma del carico e «da chiarire» (F1, ramo A): finché A non è unito, la prova li scrive nello stato. DA COLLEGARE DOPO F1. */
function conferma(s: State, orderId: string): State {
  const next = structuredClone(s); const o = next.orders.find(x => x.id === orderId)!;
  (o.prepared as unknown as { confirm: { at: string } }).confirm = { at: '2026-12-11T09:30:00.000Z' };
  return next;
}
function daChiarire(s: State, orderId: string): State {
  const next = structuredClone(s); const o = next.orders.find(x => x.id === orderId)!;
  (o as unknown as { unclear: { at: string; note: string } }).unclear = { at: '2026-12-11T09:40:00.000Z', note: 'lotto illeggibile sul foglio' };
  return next;
}

/**
 * Cliente K PROVA (listino 2, ritira, codice 9101 uguale a TeamSystem). Listino del 01/12: X01 3,20 €. A del 14/12: X 100,
 * 60 in cella, 40 riportati; A parte. 20/12: X01 passa a 3,40 €. B del 21/12: X 50 + il riporto (40 a 3,20 €) = 90 dal
 * lotto 261210, pronto e confermato. Come lo scenario di tests/ts-price.test.ts (G4), con la conferma del carico.
 */
function scenario(opts: { ordseq?: boolean; prezzo?: boolean } = {}) {
  let s = act(initialState(), { type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, '2026-12-01T08:00:00.000Z');
  const p = s.products[0].id;
  // Listino spento di base (flusso-g5, revisione del reparto 17/12): i prezzi si caricano con l'interruttore acceso; senza
  // «prezzo» si spegne alla fine, così il file esce come con il prezzo verso TeamSystem spento (unione 17/12).
  s = act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true } }, '2026-12-01T08:00:00.000Z');
  s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-01', rows: [{ productId: p, lists: { '2': 3.2 }, vatRate: 10, tsUnit: 'CR' }] }, '2026-12-01T08:00:00.000Z');
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 60 } }, '2026-12-01T08:00:00.000Z');
  s = act(s, { type: 'customer.add', customer: { code: '9101', name: 'Bar PROVA', priceList: 2, delivery: 'ritira', vatNumber: trialVat('9000000077'), legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM' } }, '2026-12-01T08:00:00.000Z');
  s = act(s, { type: 'carichi.update', settings: { carryEnabled: true, tsCustomerCode: true, ...(opts.ordseq ? { ordseqEnabled: true } : {}), ...(opts.prezzo ? { tsPriceEnabled: true } : {}) } }, '2026-12-01T08:00:00.000Z');
  const k = s.customers![0].id;
  s = act(s, { type: 'order.create', order: { customerId: k, delivery: 'ritira', lines: [{ productId: p, quantity: 100 }], waitAll: false } } as Action, '2026-12-14T09:00:00.000Z');
  const a = s.orders.at(-1)!.id;
  s = act(s, { type: 'order.carry', orderId: a, productId: p, quantity: 40 }, '2026-12-14T09:05:00.000Z');
  s = act(s, { type: 'order.prepare', orderId: a }, '2026-12-14T10:00:00.000Z');
  s = act(s, { type: 'order.dispatch', orderId: a, documentRef: 'DDT PROVA 10' }, '2026-12-14T11:00:00.000Z');
  s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-20', rows: [{ productId: p, lists: { '2': 3.4 }, vatRate: 10, tsUnit: 'CR' }] }, '2026-12-20T08:00:00.000Z');
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 150 } }, '2026-12-20T08:00:00.000Z');
  s = act(s, { type: 'order.create', order: { customerId: k, delivery: 'ritira', lines: [{ productId: p, quantity: 50 }], waitAll: true, carry: { take: s.carryovers!.map(c => c.id), keep: [], cancel: [] } } } as Action, '2026-12-21T09:00:00.000Z');
  const b = s.orders.at(-1)!.id;
  s = act(s, { type: 'order.prepare', orderId: b }, '2026-12-21T09:30:00.000Z');
  if (!opts.prezzo) s = act(s, { type: 'carichi.update', settings: { tsPriceEnabled: false } }, '2026-12-21T09:30:00.000Z');
  return { s: conferma(s, b), p, a, b };
}
const ordseqSend = (s: State, orderIds: string[], now = '2026-12-21T09:45:00.000Z') => act(s, { type: 'ts.send', groups: [{ orderIds, kind: 'FA' }], via: 'ordseq' } as Action, now);

/* ---------- Interruttore e porte del server ---------- */

test('interruttore ORDSEQ: spento di base, si accende e si spegne in Configurazione con lo storico; lo stato lo convalida', () => {
  let s = initialState();
  assert.equal(s.carichi?.ordseqEnabled, undefined);
  s = act(s, { type: 'carichi.update', settings: { ordseqEnabled: true } });
  assert.equal(s.carichi?.ordseqEnabled, true);
  assert.match(s.audit.at(-1)!.detail, /file ORDSEQ per TeamSystem \(ordini\) sì/);
  validateState(s);
  s = act(s, { type: 'carichi.update', settings: { ordseqEnabled: false } });
  assert.equal(s.carichi?.ordseqEnabled, undefined);
  assert.match(s.audit.at(-1)!.detail, /file ORDSEQ per TeamSystem \(ordini\) no/);
  assert.throws(() => act(s, { type: 'carichi.update', settings: { ordseqEnabled: 'sì' } } as unknown as Action), /Impostazione non valida/);
  const bad = structuredClone(s); (bad.carichi as Record<string, unknown>) = { ordseqEnabled: 'sì' };
  assert.throws(() => validateState(bad), /impostazioni dei carichi/);
  // Il laboratorio non cambia le impostazioni e non passa documenti a TeamSystem.
  assert.equal(canRecord('laboratorio', 'carichi.update'), false);
  assert.equal(canRecord('laboratorio', 'ts.send'), false);
});

test('ts.send con il file ORDSEQ: spento = rifiutato e stato invariato; acceso = salvato con via «ordseq»', () => {
  const off = scenario();
  const before = JSON.stringify(off.s);
  assert.throws(() => ordseqSend(off.s, [off.b]), (e: Error) => e.message === 'Il file ORDSEQ per TeamSystem è spento: si accende in Configurazione solo dopo il Test in TeamSystem con Teo.');
  assert.equal(JSON.stringify(off.s), before);
  const on = scenario({ ordseq: true });
  const s = ordseqSend(on.s, [on.b]);
  const o = s.orders.find(x => x.id === on.b)!;
  assert.equal(o.ts?.via, 'ordseq'); assert.equal(o.ts?.kind, 'FA');
  assert.match(s.audit.at(-1)!.detail, /· file ORDSEQ per TeamSystem\./);
  validateState(s);
  // Passaggio a mano dopo: il segno «ordseq» sparisce (il documento è un altro).
  const manual = act(s, { type: 'ts.send', groups: [{ orderIds: [on.b], kind: 'FA' }], manual: true }, '2026-12-21T09:50:00.000Z');
  assert.equal(manual.orders.find(x => x.id === on.b)!.ts?.via, undefined);
});

test('ts.send con il file ORDSEQ: senza conferma del carico o «da chiarire» rifiutato; via sconosciuta o insieme a «a mano» non valida', () => {
  const on = scenario({ ordseq: true });
  const senza = structuredClone(on.s); delete (senza.orders.find(x => x.id === on.b)!.prepared as unknown as { confirm?: unknown }).confirm;
  assert.throws(() => ordseqSend(senza, [on.b]), (e: Error) => e.message === 'Per l’ordine di Bar PROVA manca la conferma del carico: nel file ORDSEQ vanno solo lotti e quantità confermati dal magazzino.');
  assert.throws(() => ordseqSend(daChiarire(on.s, on.b), [on.b]), (e: Error) => e.message === 'L’ordine di Bar PROVA è da chiarire (lotto illeggibile sul foglio): prima si chiarisce, poi si passa a TeamSystem.');
  for (const via of ['bolseq', 1, '']) assert.throws(() => act(on.s, { type: 'ts.send', groups: [{ orderIds: [on.b], kind: 'FA' }], via } as unknown as Action), /Passaggio a TeamSystem non valido/, String(via));
  assert.throws(() => act(on.s, { type: 'ts.send', groups: [{ orderIds: [on.b], kind: 'FA' }], via: 'ordseq', manual: true } as Action), /Passaggio a TeamSystem non valido/);
  // Senza «via» il passaggio resta quello di prima (BOLSEQ o a mano): la conferma non serve, come oggi.
  const plain = structuredClone(senza);
  assert.equal(act(plain, { type: 'ts.send', groups: [{ orderIds: [on.b], kind: 'FA' }] }).orders.find(x => x.id === on.b)!.ts?.via, undefined);
  // Lo stato rifiuta un via sconosciuto.
  const bad = ordseqSend(on.s, [on.b]); (bad.orders.find(x => x.id === on.b)!.ts as unknown as { via: string }).via = 'bolseq';
  assert.throws(() => validateState(bad), /documento in TeamSystem di un ordine/);
});

/* ---------- Spento = nessun file ---------- */

test('ORDSEQ spento = nessun file: testo vuoto e il motivo; in prova nessun file anche acceso', () => {
  const off = scenario();
  const drafts = bollaDrafts(off.s, [off.b], '2026-12-21');
  const spento = ordseqDocumenti(off.s, drafts, '2026-12-21', { trial: false });
  assert.equal(spento.testo, ''); assert.deepEqual(spento.inclusi, []); assert.equal(spento.blocco, ORDSEQ_SPENTO_TEXT);
  const on = scenario({ ordseq: true });
  const draftsOn = bollaDrafts(on.s, [on.b], '2026-12-21');
  const prova = ordseqDocumenti(on.s, draftsOn, '2026-12-21', { trial: true });
  assert.equal(prova.testo, ''); assert.deepEqual(prova.inclusi, []); assert.equal(prova.blocco, ORDSEQ_PROVA_TEXT);
  const acceso = ordseqDocumenti(on.s, draftsOn, '2026-12-21', { trial: false });
  assert.equal(acceso.blocco, ''); assert.deepEqual(acceso.inclusi, [draftsOn[0].id]);
  const [t, c] = leggiOrdseq(acceso.testo);
  assert.equal(t.valori['ORS-RIFVSORD'], draftsOn[0].ref, 'il riferimento è quello del documento, come lo scrive ts.send');
  assert.equal(t.valori['ORS-SERIEORD'], '00');
  assert.equal(leggiNumero(c.valori['ORS-QTAORD'], corpo('ORS-QTAORD')), 90);
  assert.equal(c.valori['ORS-PREZZO'], '0'.repeat(14), 'prezzo a TeamSystem spento: zero');
  // Anche se chi guarda può vedere i prezzi: con l'interruttore «Prezzo a TeamSystem» spento il prezzo resta a zero.
  const conPrezzi = ordseqDocumenti(on.s, draftsOn, '2026-12-21', { trial: false, prezzi: true });
  assert.equal(conPrezzi.testo, acceso.testo);
  // Un ordine non confermato tiene fuori tutto il suo documento, con il motivo.
  const senza = structuredClone(on.s); delete (senza.orders.find(x => x.id === on.b)!.prepared as unknown as { confirm?: unknown }).confirm;
  const fuori = ordseqDocumenti(senza, bollaDrafts(senza, [on.b], '2026-12-21'), '2026-12-21', { trial: false });
  assert.equal(fuori.testo, ''); assert.match(fuori.rifiuti[draftsOn[0].id].join(' '), /Manca la conferma del carico/);
});

/* ---------- Criterio 6, spento ---------- */

const opzioni = (c: CasoOrdseq) => ({ oggi: c.oggi, ...(c.nota ? { nota: c.nota } : {}) });

test('criterio 6, spento: sui 300 casi a caso (seme fisso) il file è byte per byte quello di prima di F12, prezzo a zero in 148-161', () => {
  const h = createHash('sha256'); let corpi = 0;
  for (const c of casiOrdseq()) {
    const e = ordseqFile(c.bozze, opzioni(c)); h.update(JSON.stringify(e));
    for (const line of e.testo ? e.testo.split('\r\n').slice(0, -1) : []) if (line.startsWith('CORPO')) { corpi++; assert.equal(line.slice(147, 161), '0'.repeat(14)); }
  }
  // Impronta calcolata sul ramo E prima di F12 (8106c26, ordseqFile di F11 = dbc6f8e) con gli stessi 300 casi: 358 bozze nel file, 219 rifiutate, 1234 righe.
  assert.equal(h.digest('hex'), 'f8c0db6ab34e615fb286b58ce70da085b62a74aa6b5316a41b04e4c26b9fcd8c');
  assert.ok(corpi > 800, String(corpi));
});

/* ---------- Criterio 6, acceso ---------- */

/** Il prezzo che deve andare nel file, scritto qui senza il codice provato: millesimi, 0 se manca, da controllare o vecchio. */
function atteso(x: { price: LinePrice | null; listDate?: string }, day: string): number {
  const p = x.price; if (!p) return 0;
  if (p.source !== 'manuale') {
    if (p.check) return 0;
    if (x.listDate && (Date.parse(day) - Date.parse(x.listDate)) / 86_400_000 > 30) return 0;
  }
  return Math.round(netUnit(p) * 1000);
}

test('criterio 6, acceso: 300 casi a caso; prezzo con 3 decimali alle posizioni 148-161, listino in testata, mai «riport»', () => {
  let split = 0, zeri = 0, prezzi = 0, pezzi = 0;
  for (const c of casiOrdseq()) {
    const off = ordseqFile(c.bozze, opzioni(c));
    const on = ordseqFile(c.bozze, { ...opzioni(c), prezzi: c.prezzi as Record<string, PrezzoParte[][]> });
    // Stesse bozze dentro e fuori, stessi motivi: il prezzo non decide mai chi entra nel file.
    assert.deepEqual(on.inclusi, off.inclusi); assert.deepEqual(on.rifiuti, off.rifiuti);
    assert.doesNotMatch(on.testo, ON_DOCUMENT);
    const offRec = leggiOrdseq(off.testo); const onRec = leggiOrdseq(on.testo);
    const onLines = on.testo ? on.testo.split('\r\n').slice(0, -1) : [];
    let iOff = 0, iOn = 0;
    for (const id of off.inclusi) {
      const d = c.bozze.find(x => x.id === id)!;
      const testaOff = offRec[iOff++]; const testaOn = onRec[iOn++];
      assert.equal(testaOn.rec, 'TESTA');
      // Il prezzo si manda solo per cartoni e con parti che tornano con la riga: altrimenti la riga va a 0 tutta intera.
      const parti = (i: number) => d.rows[i].quantity === d.rows[i].cartons && c.prezzi[id][i].reduce((t, x) => t + x.quantity, 0) === d.rows[i].quantity ? c.prezzi[id][i] : [];
      const liste = new Set(d.rows.flatMap((_, i) => parti(i).filter(x => atteso(x, d.deliveryDay) > 0).map(x => x.price!.list)));
      const lista = liste.size === 1 && [...liste][0] ? String([...liste][0]) : '0';
      assert.equal(testaOn.valori['ORS-LISTINO'], lista);
      assert.deepEqual({ ...testaOn.valori, 'ORS-LISTINO': '0' }, testaOff.valori);
      d.rows.forEach((r, i) => {
        const base = offRec[iOff++];
        const gruppi: { milli: number; q: number }[] = [];
        const tot = c.prezzi[id][i].reduce((t, x) => t + x.quantity, 0);
        if (r.quantity !== r.cartons || tot !== r.quantity || !c.prezzi[id][i].length) gruppi.push({ milli: 0, q: r.cartons });
        else for (const x of c.prezzi[id][i]) { const m = atteso(x, d.deliveryDay); const g = gruppi.find(y => y.milli === m); if (g) g.q += x.quantity; else gruppi.push({ milli: m, q: x.quantity }); }
        if (r.quantity !== r.cartons) pezzi++;
        if (gruppi.length > 1) split++;
        for (const g of gruppi) {
          const line = onLines[iOn]; const rec = onRec[iOn++];
          assert.equal(rec.rec, 'CORPO');
          assert.equal(line.slice(147, 161), String(g.milli).padStart(14, '0'), `posizioni 148-161: ${id} riga ${i + 1}`);
          if (g.milli) prezzi++; else zeri++;
          assert.equal(leggiNumero(rec.valori['ORS-QTAORD'], corpo('ORS-QTAORD')), g.q);
          assert.equal(leggiNumero(rec.valori['ORS-COLLI'], corpo('ORS-COLLI')), g.q);
          assert.equal(rec.valori['ORS-IMPORTO'], '0'.repeat(15), 'importo: lo calcola TeamSystem');
          assert.deepEqual({ ...rec.valori, 'ORS-PREZZO': '', 'ORS-QTAORD': '', 'ORS-COLLI': '' }, { ...base.valori, 'ORS-PREZZO': '', 'ORS-QTAORD': '', 'ORS-COLLI': '' });
        }
        if (gruppi.some(g => g.milli === 0)) assert.ok((on.avvisi[id] ?? []).some(w => w.startsWith(`Riga ${i + 1} (`) && /Nel file c’è 0/.test(w)), `avviso del prezzo 0: ${id} riga ${i + 1}`);
        if (gruppi.length > 1) assert.ok((on.avvisi[id] ?? []).some(w => w.startsWith(`Riga ${i + 1} (`) && /nel file sono \d righe/.test(w)), `avviso della riga divisa: ${id} riga ${i + 1}`);
      });
    }
    assert.equal(iOn, onRec.length); assert.equal(iOff, offRec.length);
  }
  assert.ok(split > 20 && zeri > 50 && prezzi > 200 && pezzi > 5, `${split} ${zeri} ${prezzi} ${pezzi}`);
});

test('acceso, ordine con il riporto: due righe (40 a 3,200 e 50 a 3,400), listino 2 in testata; mai «riport» né «Rif. ns»', () => {
  const on = scenario({ ordseq: true, prezzo: true });
  const drafts = bollaDrafts(on.s, [on.b], '2026-12-21');
  const e = ordseqDocumenti(on.s, drafts, '2026-12-21', { trial: false, prezzi: true });
  const rec = leggiOrdseq(e.testo);
  assert.deepEqual(rec.filter(r => r.rec === 'CORPO').map(r => [leggiNumero(r.valori['ORS-QTAORD'], corpo('ORS-QTAORD')), leggiNumero(r.valori['ORS-PREZZO'], corpo('ORS-PREZZO')), r.valori['ORS-COD-LOTTO']]), [[40, 3.2, '261210'], [50, 3.4, '261210']]);
  assert.equal(rec[0].valori['ORS-LISTINO'], '2');
  const avvisi = e.avvisi[drafts[0].id];
  assert.ok(avvisi.includes('Riga 1 (X01 lotto 261210): prezzi diversi (40 CRT a 3,20 € + 50 CRT a 3,40 €): nel file sono 2 righe.'), JSON.stringify(avvisi));
  assert.doesNotMatch(e.testo, ON_DOCUMENT);
  // Spento lo stesso ordine: una riga sola, prezzo 0, niente listino.
  const spento = ordseqDocumenti(on.s, drafts, '2026-12-21', { trial: false });
  const r0 = leggiOrdseq(spento.testo);
  assert.deepEqual(r0.filter(r => r.rec === 'CORPO').map(r => [r.valori['ORS-QTAORD'], r.valori['ORS-PREZZO']]), [['000000090000', '0'.repeat(14)]]);
  assert.equal(r0[0].valori['ORS-LISTINO'], '0');
  assert.doesNotMatch(spento.testo, ON_DOCUMENT);
  // I prezzi della bozza sono quelli della scheda (draftPrices): 40 riportati a 3,20 dall'ordine di origine, 50 a 3,40.
  const [b] = ordseqBozze(on.s, [on.b], '2026-12-21');
  assert.deepEqual(ordseqPrezzi(on.s, [b])[b.id][0].map(x => [x.quantity, x.price?.unit, Boolean(x.riporto)]), [[40, 3.2, true], [50, 3.4, false]]);
});

test('acceso, listino più vecchio di 30 giorni: prezzo 0 con l’avviso; il prezzo a mano resta; righe in pezzi a 0', () => {
  const on = scenario({ ordseq: true });
  const [b] = ordseqBozze(on.s, [on.b], '2026-12-21');
  const una = (parts: PrezzoParte[]) => leggiOrdseq(ordseqFile([b], { oggi: '2026-12-21', prezzi: { [b.id]: [parts] } }).testo).filter(r => r.rec === 'CORPO').map(r => leggiNumero(r.valori['ORS-PREZZO'], corpo('ORS-PREZZO')));
  const vecchio: PrezzoParte = { quantity: 90, price: { unit: 3.2, list: 2 }, listDate: '2026-11-20' };
  assert.deepEqual(una([vecchio]), [0]);
  const e = ordseqFile([b], { oggi: '2026-12-21', prezzi: { [b.id]: [[vecchio]] } });
  assert.ok(e.avvisi[b.id].includes('Riga 1 (X01 lotto 261210): prezzo del listino del 20/11, più vecchio di 30 giorni. Nel file c’è 0: TeamSystem mette il prezzo del suo listino. Controllalo.'), JSON.stringify(e.avvisi));
  assert.deepEqual(una([{ ...vecchio, listDate: '2026-11-21' }]), [3.2], '30 giorni esatti vanno ancora bene');
  assert.deepEqual(una([{ quantity: 90, price: { unit: 3, source: 'manuale' }, listDate: '2026-10-01' }]), [3], 'il prezzo scritto a mano vale sempre');
  // Riga in pezzi (6 per cartone): il prezzo del gestionale è per pezzo, nel file la quantità è in cartoni: 0 con l'avviso.
  const pz: OrdseqBozza = { ...b, rows: [{ ...b.rows[0], unit: 'pz', quantity: 540, cartons: 90 }] };
  const ep = ordseqFile([pz], { oggi: '2026-12-21', prezzi: { [pz.id]: [[{ quantity: 540, price: { unit: 0.5, list: 2 }, listDate: '2026-12-20' }]] } });
  assert.deepEqual(leggiOrdseq(ep.testo).filter(r => r.rec === 'CORPO').map(r => [leggiNumero(r.valori['ORS-QTAORD'], corpo('ORS-QTAORD')), r.valori['ORS-PREZZO']]), [[90, '0'.repeat(14)]]);
  assert.ok(ep.avvisi[pz.id].includes('Riga 1 (X01 lotto 261210): quantità in pz, nel file in cartoni. Nel file c’è 0: TeamSystem mette il prezzo del suo listino.'), JSON.stringify(ep.avvisi));
});
