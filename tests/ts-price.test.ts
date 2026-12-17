/**
 * Prezzo atteso nella scheda TeamSystem e prezzo nel file BOLSEQ dietro l'interruttore «Prezzo a TeamSystem» (PR H,
 * pezzo G4, 14/12/2026). Criteri: 6 del giudice del listino (BOLSEQ byte per byte, spento e acceso) e «l'avviso interno
 * del riporto mai dentro un campo copiato». Sostituisce, per il prezzo, la prova di scheda-teamsystem/progetto.md:44
 * (tests/ts-scheda.test.ts, «pagamento, banca, Tipo IVA, listino e IVA…»). Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { applyAction, initialState, type Action, type LinePrice, type State } from '../lib/domain.ts';
import { bollaDrafts, type BollaDraft } from '../lib/bolla.ts';
import { TS_SCHEDA } from '../lib/ts-scheda-ordine.ts';
import { copiaSezione, schedaSezioni } from '../lib/ts-scheda.ts';
import { carryPriceNotes, copiaTutto, ddtCsv, draftPrices, rowPriceParts, rowPriceText, type PrezzoParte } from '../lib/teamsystem-export.ts';
import { bolseqFile, parseBolseq } from '../lib/teamsystem-bolseq.ts';
import { netUnit } from '../lib/order-price.ts';
import { trialVat } from '../lib/trial.ts';
import { casi, type Caso } from './helpers/bolseq-casi.ts';

let seq = 0;
const act = (s: State, a: Action, now: string) => applyAction(s, a, { now, id: () => `${(++seq).toString(16).padStart(8, '0')}-prova`, actor: 'Ufficio PROVA', legacyDispatch: true });
const lotId = (s: State, code: string) => s.lots.find(l => l.code === code)!.id;
const ON_DOCUMENT = /riport|Rif\.\s*ns|verifica lo sconto/i;

/**
 * Cliente K (listino 2, ritira). Listino del 01/12: X01 3,20 €. A del 14/12: X 100, 60 in cella, 40 riportati; A parte.
 * 20/12: X01 passa a 3,40 €. B del 21/12: X 50 + il riporto (40 a 3,20 €) = 90 dal lotto 261210, in una uscita oppure
 * (twoExits) 30 dal 261205 il 21/12 e 60 dal 261210 il 22/12: la merce partita copre per prima il riporto.
 */
function scenario(opts: { twoExits?: boolean } = {}) {
  let s = act(initialState(), { type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, '2026-12-01T08:00:00.000Z');
  const p = s.products[0].id;
  // Listino acceso: spento di base, i prezzi esistono solo con l'interruttore (flusso-g5, revisione del reparto 17/12; unione 17/12).
  s = act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true } }, '2026-12-01T08:00:00.000Z');
  s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-01', rows: [{ productId: p, lists: { '2': 3.2 }, vatRate: 10, tsUnit: 'CR' }] }, '2026-12-01T08:00:00.000Z');
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 60 } }, '2026-12-01T08:00:00.000Z');
  s = act(s, { type: 'customer.add', customer: { code: '9101', name: 'Bar PROVA', priceList: 2, delivery: 'ritira', vatNumber: trialVat('9000000077'), legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM' } }, '2026-12-01T08:00:00.000Z');
  s = act(s, { type: 'carichi.update', settings: { carryEnabled: true } }, '2026-12-01T08:00:00.000Z');
  const k = s.customers![0].id;
  s = act(s, { type: 'order.create', order: { customerId: k, delivery: 'ritira', lines: [{ productId: p, quantity: 100 }], waitAll: false } } as Action, '2026-12-14T09:00:00.000Z');
  const a = s.orders.at(-1)!.id;
  s = act(s, { type: 'order.carry', orderId: a, productId: p, quantity: 40 }, '2026-12-14T09:05:00.000Z');
  s = act(s, { type: 'order.prepare', orderId: a }, '2026-12-14T10:00:00.000Z');
  const draftA = ddt(bollaDrafts(s, [a], '2026-12-14')[0]); const prezziA = draftPrices(s, draftA);
  s = act(s, { type: 'order.dispatch', orderId: a, documentRef: 'DDT PROVA 10' }, '2026-12-14T11:00:00.000Z');
  s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-20', rows: [{ productId: p, lists: { '2': 3.4 }, vatRate: 10, tsUnit: 'CR' }] }, '2026-12-20T08:00:00.000Z');
  if (opts.twoExits) s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261205', expiry: '2027-12-05', area: 'Cella PROVA', quantity: 30 } }, '2026-12-20T08:00:00.000Z');
  s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261210', expiry: '2027-12-10', area: 'Cella PROVA', quantity: 150 } }, '2026-12-20T08:00:00.000Z');
  s = act(s, { type: 'order.create', order: { customerId: k, delivery: 'ritira', lines: [{ productId: p, quantity: 50 }], waitAll: true, carry: { take: s.carryovers!.map(c => c.id), keep: [], cancel: [] } } } as Action, '2026-12-21T09:00:00.000Z');
  const b = s.orders.at(-1)!.id;
  // Ogni bozza con i prezzi calcolati in quel momento (dopo, il pronto è un altro).
  const drafts: BollaDraft[] = []; const prezzi: PrezzoParte[][][] = [];
  const take = (day: string) => { const d = ddt(bollaDrafts(s, [b], day)[0]); drafts.push(d); prezzi.push(draftPrices(s, d)); };
  if (opts.twoExits) {
    const l1 = lotId(s, '261205'); const l2 = lotId(s, '261210');
    const second = s.orders.find(o => o.id === b)!.lines.find(l => l.lotId === l2)!.quantity;
    s = act(s, { type: 'order.prepare', orderId: b, lines: [{ lotId: l1, quantity: 30 }, { lotId: l2, quantity: 0, reason: 'cliente' }], confirmPartial: true }, '2026-12-21T09:30:00.000Z');
    take('2026-12-21');
    s = act(s, { type: 'order.dispatch', orderId: b, documentRef: 'DDT PROVA 21', quantities: [{ lotId: l1, quantity: 30 }] }, '2026-12-21T10:00:00.000Z');
    s = act(s, { type: 'order.prepare', orderId: b }, '2026-12-22T09:30:00.000Z');
    take('2026-12-22');
    assert.equal(second, 60);
    s = act(s, { type: 'order.dispatch', orderId: b, documentRef: 'DDT PROVA 22', quantities: [{ lotId: l2, quantity: second }] }, '2026-12-22T10:00:00.000Z');
  } else {
    s = act(s, { type: 'order.prepare', orderId: b }, '2026-12-21T09:30:00.000Z');
    take('2026-12-21');
  }
  return { s, p, a, b, draftA, prezziA, drafts, prezzi };
}
/** Il cliente ritira, quindi la bozza è una fattura accompagnatoria, che il file non prende ancora: qui serve un DDT. */
const ddt = (d: BollaDraft): BollaDraft => ({ ...d, kind: 'DDT', kindName: 'DDT' });
const parts = (list: PrezzoParte[]) => list.map(x => [x.quantity, x.price?.unit ?? null, x.riporto ? x.riporto.fromDate : null]);

test('scheda: «Prezzo» passa da «lo propone TeamSystem» a «controlla», con il prezzo atteso del listino del gestionale', () => {
  const prezzo = TS_SCHEDA.find(c => c.voce === 'prezzo')!;
  assert.equal(prezzo.fonte, 'controlla');
  assert.match(prezzo.aiuto!, /sconti del cliente esclusi/);
  // Le altre voci che propone TeamSystem restano senza valore (criterio 4 della scheda, tests/ts-scheda.test.ts).
  for (const voce of ['condPagamento', 'banca', 'tipoIva', 'listino', 'iva']) assert.equal(TS_SCHEDA.find(c => c.voce === voce)!.fonte, 'teamsystem', voce);
});

test('prezzo atteso di una riga intera, di una riga con il riporto e di una riga senza prezzo', () => {
  const f = scenario();
  const [d] = f.drafts; const [prezzi] = f.prezzi;
  assert.deepEqual(d.rows.map(r => [r.lot, r.quantity]), [['261210', 90]]);
  assert.deepEqual(parts(prezzi[0]), [[40, 3.2, '2026-12-14'], [50, 3.4, null]]);
  assert.equal(prezzi[0][0].listDate, '2026-12-01'); assert.equal(prezzi[0][1].listDate, '2026-12-20');
  assert.equal(rowPriceText(prezzi[0], 'CRT'), '40 CRT a 3,20 € + 50 CRT a 3,40 €');
  // A: una riga sola, un prezzo solo.
  const pa = f.prezziA;
  assert.deepEqual(parts(pa[0]), [[60, 3.2, null]]);
  assert.equal(rowPriceText(pa[0], 'CRT'), '3,20 €');
  // Sconti di listino a cascata e prezzo mancante.
  const scontato: LinePrice = { unit: 4, discounts: [10, 5] };
  assert.equal(rowPriceText([{ quantity: 10, price: scontato }], 'CRT'), '4,00 €, sconti di listino 10 + 5 %');
  assert.equal(rowPriceText([{ quantity: 10, price: null }], 'CRT'), '');
  assert.equal(rowPriceText([{ quantity: 10, price: { unit: 1.125 } }, { quantity: 5, price: null }], 'pz'), '10 pz a 1,125 € + 5 pz senza prezzo');
});

test('due uscite: la merce partita copre per prima il riporto (uscita 1: 30 riportati; uscita 2: 10 riportati e 50 dell’ordine)', () => {
  const f = scenario({ twoExits: true });
  const [u1, u2] = f.drafts; const [p1, p2] = f.prezzi;
  assert.deepEqual(parts(p1[0]), [[30, 3.2, '2026-12-14']]);
  // La bozza di un'uscita già partita (u2 rifatta dopo la partenza) ha gli stessi prezzi: l'uscita non si conta due volte.
  assert.deepEqual(draftPrices(f.s, u2), p2);
  assert.deepEqual(u2.rows.map(r => [r.lot, r.quantity]), [['261210', 60]]);
  assert.deepEqual(parts(p2[0]), [[10, 3.2, '2026-12-14'], [50, 3.4, null]]);
  assert.deepEqual(carryPriceNotes(u2, p2), ['Riporto dall’ordine del 14/12: X01 10 CRT, prezzo di origine 3,20 €; verifica lo sconto del cliente in TeamSystem.']);
});

test('nella scheda il prezzo atteso si legge ma non si copia; senza prezzi (laboratorio) la cella dice «da TeamSystem»', () => {
  const f = scenario();
  const [d] = f.drafts; const [prezzi] = f.prezzi;
  const righe = schedaSezioni(d, TS_SCHEDA, prezzi).find(s => s.sezione === 'righe')!;
  const k = righe.campi.findIndex(c => c.voce === 'prezzo');
  assert.equal(righe.campi[k].fonte, 'controlla');
  assert.equal(righe.righe![0].valori[k], '40 CRT a 3,20 € + 50 CRT a 3,40 €');
  assert.equal(righe.righe![0].copie[k], '', 'il prezzo non entra nei «Copia»');
  assert.match(righe.campi[k].aiuto!, /sconti del cliente esclusi/);
  assert.doesNotMatch(copiaSezione(righe), /€|3,20|3,40/);
  // Senza prezzi: niente valore, l'aiuto di prima.
  const senza = schedaSezioni(d).find(s => s.sezione === 'righe')!;
  assert.equal(senza.righe![0].valori[k], '');
  assert.equal(senza.campi[k].aiuto, 'Lo propone TeamSystem dal listino: controlla');
  // IVA e le voci di testata che propone TeamSystem restano vuote anche con i prezzi.
  for (const s of schedaSezioni(d, TS_SCHEDA, prezzi)) for (const c of s.campi) if (c.fonte === 'teamsystem' || c.fonte === 'lascia') assert.equal(c.valore, '', c.voce);
  const iva = righe.campi.findIndex(c => c.voce === 'iva');
  assert.equal(righe.righe![0].valori[iva], '');
});

test('l’avviso interno del riporto non entra mai in un campo copiato, nel CSV o nel file BOLSEQ (spento e acceso)', () => {
  for (const f of [scenario(), scenario({ twoExits: true })]) for (const [i, d] of f.drafts.entries()) {
    const prezzi = f.prezzi[i];
    const note = carryPriceNotes(d, prezzi);
    assert.ok(note.length > 0 && note.every(n => /^Riporto dall’ordine del \d\d\/\d\d: X01 \d+ CRT, prezzo di origine 3,20 €; verifica lo sconto del cliente in TeamSystem\.$/.test(n)), note.join(' | '));
    const sezioni = schedaSezioni(d, TS_SCHEDA, prezzi);
    const copie = [copiaTutto(d), ddtCsv([d]), ...sezioni.map(copiaSezione), ...sezioni.flatMap(s => (s.righe ?? []).flatMap(r => r.copie)), ...sezioni.flatMap(s => s.campi.filter(c => c.fonte === 'copia').map(c => c.valore))];
    for (const t of copie) assert.doesNotMatch(t, ON_DOCUMENT);
    for (const e of [bolseqFile([d]), bolseqFile([d], { prezzi: { [d.id]: prezzi } })]) { assert.deepEqual(e.inclusi, [d.id], JSON.stringify(e.rifiuti)); assert.doesNotMatch(e.testo, ON_DOCUMENT); }
  }
});

/* ---------- BOLSEQ ---------- */

const opzioni = (c: Caso) => ({ codiciClienti: c.codiciClienti, ...(c.nota ? { nota: c.nota } : {}) });

test('criterio 6, spento: sui 300 casi a caso (seme fisso) il file è byte per byte quello di prima di G4', () => {
  const h = createHash('sha256');
  for (const c of casi()) h.update(JSON.stringify(bolseqFile(c.drafts, opzioni(c))));
  // Impronta calcolata sul commit 4a8088a (prima di G4) con gli stessi 300 casi: 416 bozze nel file, 191 rifiutate, 1409 righe.
  assert.equal(h.digest('hex'), '7da2140a95e95835e7676cd92ec2299e5f296559031df7a8f5aaec16d60d0dee');
});

/** Il prezzo che deve andare nel file, scritto qui senza il codice provato: millesimi, 0 se manca, da controllare o vecchio. */
function atteso(x: { price: LinePrice | null; listDate?: string }, day: string): number {
  const p = x.price; if (!p) return 0;
  if (p.source !== 'manuale') {
    if (p.check) return 0;
    if (x.listDate && (Date.parse(day) - Date.parse(x.listDate)) / 86_400_000 > 30) return 0;
  }
  return Math.round(netUnit(p) * 1000);
}

test('criterio 6, acceso: 300 casi a caso; prezzo con 3 decimali alle posizioni 138-151, quantità e resto del record invariati', () => {
  let split = 0, zeri = 0, prezzi = 0;
  for (const c of casi()) {
    const off = bolseqFile(c.drafts, opzioni(c));
    const on = bolseqFile(c.drafts, { ...opzioni(c), prezzi: c.prezzi as Record<string, PrezzoParte[][]> });
    // Stesse bozze dentro e fuori, stessi motivi di rifiuto: il prezzo non decide mai chi entra nel file.
    assert.deepEqual(on.inclusi, off.inclusi); assert.deepEqual(on.rifiuti, off.rifiuti);
    const offRec = parseBolseq(off.testo); const onRec = parseBolseq(on.testo);
    const onLines = on.testo ? on.testo.split('\r\n').slice(0, -1) : [];
    let iOff = 0, iOn = 0;
    for (const id of off.inclusi) {
      const d = c.drafts.find(x => x.id === id)!;
      const testaOff = offRec[iOff++]; const testaOn = onRec[iOn++];
      assert.equal(testaOn.rec, 'TESTA');
      // TESTA uguale, tranne BS-LISTINO: il numero del listino solo se tutti i prezzi mandati sono dello stesso listino.
      const liste = new Set(d.rows.flatMap((_, i) => c.prezzi[id][i].filter(x => atteso(x, d.transportDay) > 0).map(x => x.price!.list)));
      const lista = liste.size === 1 && [...liste][0] ? String([...liste][0]) : '0';
      assert.equal(testaOn.campi['BS-LISTINO'], lista);
      assert.deepEqual({ ...testaOn.campi, 'BS-LISTINO': '0' }, testaOff.campi);
      let prog = 0;
      d.rows.forEach((r, i) => {
        const base = offRec[iOff++];
        // Gruppi attesi: un record per prezzo diverso, nell'ordine in cui compare, con le quantità sommate.
        const gruppi: { milli: number; q: number }[] = [];
        for (const x of c.prezzi[id][i]) { const m = atteso(x, d.transportDay); const g = gruppi.find(y => y.milli === m); if (g) g.q += x.quantity; else gruppi.push({ milli: m, q: x.quantity }); }
        if (gruppi.length > 1) split++;
        for (const g of gruppi) {
          const line = onLines[iOn]; const rec = onRec[iOn++];
          assert.equal(rec.rec, 'CORPO');
          assert.equal(line.slice(137, 151), String(g.milli).padStart(14, '0'), `posizioni 138-151: ${id} riga ${i + 1}`);
          if (g.milli) prezzi++; else zeri++;
          assert.equal(Number(rec.campi['BS-QUANTITA']), g.q);
          assert.equal(Number(rec.campi['BS-COLLI']), gruppi.length === 1 ? r.cartons : g.q);
          assert.equal(Number(rec.campi['BS-PROG']), ++prog);
          assert.deepEqual({ ...rec.campi, 'BS-PREZZO': '', 'BS-QUANTITA': '', 'BS-COLLI': '', 'BS-PROG': '' }, { ...base.campi, 'BS-PREZZO': '', 'BS-QUANTITA': '', 'BS-COLLI': '', 'BS-PROG': '' });
        }
        // Ogni prezzo a 0 dove c'era una parte ha il suo avviso; una riga divisa lo dice.
        if (gruppi.some(g => g.milli === 0)) assert.ok((on.avvisi[id] ?? []).some(w => w.startsWith(`Riga ${i + 1} (`) && /Nel file c’è 0/.test(w)), `avviso del prezzo 0: ${id} riga ${i + 1}`);
        if (gruppi.length > 1) assert.ok((on.avvisi[id] ?? []).some(w => w.startsWith(`Riga ${i + 1} (`) && /nel file sono \d righe/.test(w)), `avviso della riga divisa: ${id} riga ${i + 1}`);
      });
    }
    assert.equal(iOn, onRec.length); assert.equal(iOff, offRec.length);
  }
  // I casi coprono davvero le tre strade.
  assert.ok(split > 20 && zeri > 50 && prezzi > 200, `${split} ${zeri} ${prezzi}`);
});

test('acceso, riga con il riporto: due record (40 a 3,200 e 50 a 3,400), listino 2 in testata; spento tutto a zero come oggi', () => {
  const f = scenario(); const [d] = f.drafts; const [prezzi] = f.prezzi;
  const off = parseBolseq(bolseqFile([d]).testo);
  assert.deepEqual(off.filter(r => r.rec === 'CORPO').map(r => [r.campi['BS-QUANTITA'], r.campi['BS-PREZZO']]), [['000000000090', '00000000000000']]);
  const e = bolseqFile([d], { prezzi: { [d.id]: prezzi } });
  const on = parseBolseq(e.testo);
  assert.deepEqual(on.filter(r => r.rec === 'CORPO').map(r => [Number(r.campi['BS-QUANTITA']), Number(r.campi['BS-PREZZO']), r.campi['BS-CODLOTTO']]), [[40, 3200, '261210'], [50, 3400, '261210']]);
  assert.equal(on[0].campi['BS-LISTINO'], '2');
  assert.ok(e.avvisi[d.id].some(w => w === 'Riga 1 (X01 lotto 261210): prezzi diversi (40 CRT a 3,20 € + 50 CRT a 3,40 €): nel file sono 2 righe.'), JSON.stringify(e.avvisi));
});

test('acceso, listino più vecchio di 30 giorni: prezzo 0 (TeamSystem mette il suo listino) e avviso; il prezzo scritto a mano resta', () => {
  const f = scenario(); const d = f.draftA;
  const vecchio: PrezzoParte[][] = [[{ quantity: 60, price: { unit: 3.2, list: 2 }, listDate: '2026-11-13' }]];
  const e = bolseqFile([d], { prezzi: { [d.id]: vecchio } });
  assert.equal(Number(parseBolseq(e.testo)[1].campi['BS-PREZZO']), 0);
  assert.ok(e.avvisi[d.id].some(w => w === 'Riga 1 (X01 lotto 261201): prezzo del listino del 13/11, più vecchio di 30 giorni. Nel file c’è 0: TeamSystem mette il prezzo del suo listino. Controllalo.'), JSON.stringify(e.avvisi));
  // 30 giorni esatti vanno ancora bene.
  const giusto = bolseqFile([d], { prezzi: { [d.id]: [[{ ...vecchio[0][0], listDate: '2026-11-14' }]] } });
  assert.equal(Number(parseBolseq(giusto.testo)[1].campi['BS-PREZZO']), 3200);
  // Prezzo a mano (source 'manuale'): non è del listino, va anche se vecchio.
  const mano = bolseqFile([d], { prezzi: { [d.id]: [[{ quantity: 60, price: { unit: 3, source: 'manuale' }, listDate: '2026-10-01' }]] } });
  assert.equal(Number(parseBolseq(mano.testo)[1].campi['BS-PREZZO']), 3000);
  // Riporto con il listino vecchio: 0 e, nell'avviso, il prezzo di allora da rimettere a mano.
  const rip = bolseqFile([d], { prezzi: { [d.id]: [[{ quantity: 60, price: { unit: 3.2, list: 2 }, listDate: '2026-11-01', riporto: { fromOrderId: 'o1', fromDate: '2026-11-02' } }]] } });
  assert.ok(rip.avvisi[d.id].some(w => /arrivati da un ordine di prima vale il prezzo di allora, 3,20 €: se serve, correggilo in TeamSystem\./.test(w)), JSON.stringify(rip.avvisi));
});

/* ---------- Cella «Prezzo» da controllare (collaudo H, 14/12: stessa regola del file BOLSEQ) ---------- */

test('scheda: un prezzo da controllare (listino del cliente senza prezzi) o di un listino di oltre 30 giorni lo dice nella cella', () => {
  const day = '2026-12-14';
  const fresco: PrezzoParte = { quantity: 10, price: { unit: 3.2, list: 5 }, listDate: '2026-12-01' };
  // Già deciso: il prezzo fresco resta com'era (tests/ui/prezzo-ts.mjs), anche con il giorno del documento.
  assert.equal(rowPriceText([fresco], 'CRT', day), '3,20 €');
  // Cliente sul listino 1 (senza prezzi): il prezzo è del predefinito, il BOLSEQ acceso manda 0.
  assert.equal(rowPriceText([{ ...fresco, price: { unit: 3.2, list: 5, check: true } }], 'CRT', day), '3,20 € (da controllare: il listino del cliente non ha prezzi, è quello predefinito)');
  // Listino del 01/10 e documento del 14/12: più di 30 giorni. 30 giorni esatti vanno ancora bene (come il BOLSEQ).
  assert.equal(rowPriceText([{ ...fresco, listDate: '2026-10-01' }], 'CRT', day), '3,20 € (da controllare: listino del 01/10, più vecchio di 30 giorni)');
  assert.equal(rowPriceText([{ ...fresco, listDate: '2026-11-14' }], 'CRT', day), '3,20 €');
  // Il prezzo scritto a mano vale sempre; il riporto vecchio ha il prezzo dell'ordine di origine (fatto fisso 3), che non si segna.
  assert.equal(rowPriceText([{ ...fresco, price: { unit: 3, source: 'manuale', check: true }, listDate: '2026-10-01' }], 'CRT', day), '3,00 €');
  assert.equal(rowPriceText([{ ...fresco, listDate: '2026-10-01', riporto: { fromOrderId: 'o1', fromDate: '2026-10-02' } }], 'CRT', day), '3,20 €');
  // Riga divisa: il segno sta sulla parte che lo ha; stesso prezzo ma una parte vecchia = due parti.
  assert.equal(rowPriceText([{ ...fresco, quantity: 40, listDate: '2026-10-01' }, { ...fresco, quantity: 50 }], 'CRT', day), '40 CRT a 3,20 € (da controllare: listino del 01/10, più vecchio di 30 giorni) + 50 CRT a 3,20 €');
  // Senza giorno (chiamate di prima): nessun segno.
  assert.equal(rowPriceText([{ ...fresco, listDate: '2026-10-01' }], 'CRT'), '3,20 €');
});

test('scheda e BOLSEQ dicono la stessa cosa: segno nella cella se e solo se il file acceso manda 0 per un prezzo che c’è (300 casi, seme fisso)', () => {
  let segni = 0, puliti = 0;
  for (const c of casi()) for (const d of c.drafts) {
    const prezzi = c.prezzi[d.id] as PrezzoParte[][];
    const righe = schedaSezioni(d, TS_SCHEDA, prezzi).find(s => s.sezione === 'righe')!;
    const k = righe.campi.findIndex(x => x.voce === 'prezzo');
    d.rows.forEach((r, i) => {
      const cella = righe.righe![i].valori[k];
      const zeroConPrezzo = prezzi[i].some(x => x.price && !x.riporto && atteso(x, d.transportDay) === 0) || prezzi[i].some(x => x.price?.check && x.price.source !== 'manuale');
      assert.equal(/da controllare/.test(cella), zeroConPrezzo, `${d.id} riga ${i + 1}: «${cella}»`);
      if (zeroConPrezzo) segni++; else puliti++;
      assert.equal(righe.righe![i].copie[k], '', 'il prezzo non entra nei «Copia»');
    });
    assert.doesNotMatch(copiaSezione(righe), /da controllare|€/);
  }
  assert.ok(segni > 50 && puliti > 200, `${segni} ${puliti}`);
});

test('cliente sul listino 1 e listino del 01/10: la cella della scheda lo dice (prove del collaudo H)', () => {
  for (const [lista, aggiornato, segno] of [[1, '2026-12-01', /da controllare: il listino del cliente non ha prezzi/], [5, '2026-10-01', /da controllare: listino del 01\/10, più vecchio di 30 giorni/], [5, '2026-12-01', null]] as const) {
    let s = act(initialState(), { type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } }, '2026-12-14T08:00:00.000Z');
    const p = s.products[0].id;
    // Listino acceso: spento di base, i prezzi esistono solo con l'interruttore (flusso-g5, revisione del reparto 17/12; unione 17/12).
    s = act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true } }, '2026-12-14T08:00:00.000Z');
    s = act(s, { type: 'catalog.prices', updatedAt: aggiornato, rows: [{ productId: p, lists: { '5': 3.2, '3': 2.9, '7': 3.1 }, vatRate: 10, tsUnit: 'CR' }] }, '2026-12-14T08:00:00.000Z');
    s = act(s, { type: 'lot.receive', lot: { productId: p, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 100 } }, '2026-12-14T08:00:00.000Z');
    s = act(s, { type: 'customer.add', customer: { code: '9101', name: 'Bar PROVA', priceList: lista, delivery: 'ritira', vatNumber: trialVat('9000000077'), legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM' } }, '2026-12-14T08:00:00.000Z');
    s = act(s, { type: 'order.create', order: { customerId: s.customers![0].id, delivery: 'ritira', lines: [{ productId: p, quantity: 10 }], waitAll: false } } as Action, '2026-12-14T08:00:00.000Z');
    s = act(s, { type: 'order.prepare', orderId: s.orders.at(-1)!.id }, '2026-12-14T08:00:00.000Z');
    const d = ddt(bollaDrafts(s, [s.orders.at(-1)!.id], '2026-12-14')[0]); const prezzi = draftPrices(s, d);
    const righe = schedaSezioni(d, TS_SCHEDA, prezzi).find(x => x.sezione === 'righe')!;
    const cella = righe.righe![0].valori[righe.campi.findIndex(c => c.voce === 'prezzo')];
    assert.match(cella, /^3,20 €/);
    if (segno) assert.match(cella, segno); else assert.equal(cella, '3,20 €');
    // Il file acceso manda 0 proprio quando la cella lo segna.
    const corpo = parseBolseq(bolseqFile([d], { prezzi: { [d.id]: prezzi } }).testo).find(r => r.rec === 'CORPO')!;
    assert.equal(Number(corpo.campi['BS-PREZZO']), segno ? 0 : 3200);
  }
});

/* ---------- Cella «Prezzo» a parti (rifiniture del 15/12: niente più divisione del testo su « + ») ---------- */

test('cella Prezzo a parti: «10 + 5 %» resta un pezzo solo della sua parte, il segno sta a parte', () => {
  const day = '2026-12-14';
  const scontato: PrezzoParte = { quantity: 10, price: { unit: 4, discounts: [10, 5] }, listDate: '2026-12-01' };
  assert.deepEqual(rowPriceParts([scontato], 'CRT', day), [{ testo: '4,00 €', sconti: '10 + 5 %' }]);
  assert.deepEqual(rowPriceParts([{ ...scontato, quantity: 40 }, { quantity: 50, price: { unit: 3.4 } }], 'CRT', day), [{ testo: '40 CRT a 4,00 €', sconti: '10 + 5 %' }, { testo: '50 CRT a 3,40 €' }]);
  assert.deepEqual(rowPriceParts([{ ...scontato, listDate: '2026-10-01' }], 'CRT', day), [{ testo: '4,00 €', sconti: '10 + 5 %', segno: 'da controllare: listino del 01/10, più vecchio di 30 giorni' }]);
  assert.deepEqual(rowPriceParts([{ quantity: 10, price: null }], 'CRT', day), []);
});

test('cella Prezzo a parti: rimesse insieme danno sempre rowPriceText (400 casi, seme fisso)', () => {
  let seed = 20261215;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
  let conSconti = 0, divise = 0, segni = 0;
  for (let n = 0; n < 400; n++) {
    const parts: PrezzoParte[] = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => {
      if (rnd() < 0.15) return { quantity: 1 + Math.floor(rnd() * 90), price: null };
      const discounts = rnd() < 0.5 ? Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => pick([5, 10, 2.5, 3])) : undefined;
      const price: LinePrice = { unit: pick([3.2, 3.4, 1.125, 4]), ...(discounts ? { discounts } : {}), ...(rnd() < 0.15 ? { check: true as const } : {}), ...(rnd() < 0.1 ? { source: 'manuale' as const } : {}) };
      return { quantity: 1 + Math.floor(rnd() * 90), price, listDate: pick(['2026-12-01', '2026-10-01', '2026-11-14']), ...(rnd() < 0.15 ? { riporto: { fromOrderId: 'o1', fromDate: '2026-10-02' } } : {}) };
    });
    const unit = pick(['CRT', 'pz', 'kg']); const day = rnd() < 0.8 ? '2026-12-14' : undefined;
    const celle = rowPriceParts(parts, unit, day);
    assert.equal(celle.map(c => c.testo + (c.sconti ? `, sconti di listino ${c.sconti}` : '') + (c.segno ? ` (${c.segno})` : '')).join(' + '), rowPriceText(parts, unit, day), `caso ${n}`);
    for (const c of celle) { assert.doesNotMatch(c.testo, /\+|\(da controllare|sconti/, `caso ${n}`); if (c.sconti) assert.match(c.sconti, /^[\d,]+( \+ [\d,]+)* %$/); if (c.segno) { assert.match(c.segno, /^da controllare: /); segni++; } }
    if (celle.some(c => c.sconti?.includes(' + '))) conSconti++;
    if (celle.length > 1) divise++;
  }
  assert.ok(conSconti > 50 && divise > 50 && segni > 30, `${conSconti} ${divise} ${segni}`);
});

test('revisione del reparto 17/12 (punto 4): la cella «Prezzo» va a capo fra i prezzi, mai dentro gli sconti «10 + 5 %»', async () => {
  const { rowPriceParts } = await import('../lib/teamsystem-export.ts');
  const { readFileSync } = await import('node:fs');
  const scontato: LinePrice = { unit: 4, discounts: [10, 5] };
  const dubbio: LinePrice = { unit: 4, discounts: [10, 5], check: true };
  // entrata → righe della cella (testo, segno); il testo intero (rowPriceText) NON cambia
  const table: [PrezzoParte[], string, [string, string?][], string][] = [
    [[{ quantity: 10, price: { unit: 3.2 } }], 'CRT', [['3,20 €']], '3,20 €'],
    [[{ quantity: 40, price: { unit: 3.2 } }, { quantity: 50, price: { unit: 3.4 } }], 'CRT', [['40 CRT a 3,20 €'], ['50 CRT a 3,40 €']], '40 CRT a 3,20 € + 50 CRT a 3,40 €'],
    [[{ quantity: 10, price: scontato }], 'CRT', [['4,00 €, sconti di listino 10 + 5 %']], '4,00 €, sconti di listino 10 + 5 %'],
    [[{ quantity: 10, price: scontato }, { quantity: 5, price: { unit: 3.4 } }], 'CRT', [['10 CRT a 4,00 €, sconti di listino 10 + 5 %'], ['5 CRT a 3,40 €']], '10 CRT a 4,00 €, sconti di listino 10 + 5 % + 5 CRT a 3,40 €'],
    [[{ quantity: 10, price: dubbio }], 'CRT', [['4,00 €, sconti di listino 10 + 5 %', 'da controllare: il listino del cliente non ha prezzi, è quello predefinito']], '4,00 €, sconti di listino 10 + 5 % (da controllare: il listino del cliente non ha prezzi, è quello predefinito)'],
    [[{ quantity: 10, price: { unit: 1.125 } }, { quantity: 5, price: null }], 'pz', [['10 pz a 1,125 €'], ['5 pz senza prezzo']], '10 pz a 1,125 € + 5 pz senza prezzo'],
    [[{ quantity: 10, price: null }], 'CRT', [], ''],
  ];
  for (const [input, unit, cell, text] of table) {
    // Unione 17/12 con le rifiniture del 15/12: gli sconti stanno nella loro parte (campo `sconti`), qui rimessi nel testo.
    assert.deepEqual(rowPriceParts(input, unit, '2026-12-14').map(p => { const t = p.testo + (p.sconti ? `, sconti di listino ${p.sconti}` : ''); return p.segno ? [t, p.segno] : [t]; }), cell);
    assert.equal(rowPriceText(input, unit, '2026-12-14'), text);
  }
  // La pagina usa le parti già divise, non spezza più il testo a ogni « + ».
  const view = readFileSync('components/ts-scheda-view.tsx', 'utf8');
  assert.doesNotMatch(view, /split\(' \+ '\)/);
  assert.match(view, /r\.prezzo/);
});
