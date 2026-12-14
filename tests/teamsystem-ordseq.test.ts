/**
 * TeamSystem Azienda Cloud · file ORDSEQ-TUTTO per IMPASCII (lib/teamsystem-ordseq.ts), pezzo F11 del flusso completo:
 * tabella dei 230 campi, record di 1013 caratteri con CRLF e solo ASCII, una TESTA per ordine e uscita, una riga per
 * lotto CONFERMATO, lotto in 875 e 956, scadenza in 1006 (AAAAMMGG), prezzo 0, rifiuti con il motivo (porte), rilettura
 * uguale anche su 400 casi a caso con seme fisso. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { ORDSEQ_CAMPI, ORDSEQ_FORMATO, ORDSEQ_LUNGHEZZA, leggiOrdseq, ordseqBozze, ordseqBytes, ordseqFile, type OrdseqBozza, type OrdseqRecord } from '../lib/teamsystem-ordseq.ts';
import { BOLSEQ_NOTA_BASE } from '../lib/teamsystem-bolseq.ts';
import { componiRecord, controllaTracciato, leggiData, leggiNumero, lunghezzaCampo } from '../lib/tracciato-fisso.ts';
import { trialVat } from '../lib/trial.ts';
import { act, base, customer, dispatch, issue, lastOrder, lotId, newOrder, order, prepare, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';
import type { State } from '../lib/domain.ts';

const VAT = trialVat('9000000077');
const fields = (rec: OrdseqRecord) => ORDSEQ_CAMPI.filter(c => c.rec === rec);
const field = (rec: OrdseqRecord, chiave: string) => fields(rec).find(c => c.chiave === chiave)!;
const at = (rec: OrdseqRecord, chiave: string) => { const c = field(rec, chiave); return [c.da, c.a]; };
/** Il testo del campo letto direttamente dalla riga, per posizione (prova che le posizioni sono quelle della stampa). */
const slice = (riga: string, da: number, a: number) => riga.slice(da - 1, a);

/** Market PROVA Bianchi con partita IVA e sede legale (dati inventati). */
function withVat(s: State, code = '8101', name = 'Market PROVA Bianchi', vatNumber = VAT): State {
  const c = customer(s, code);
  return act(s, { type: 'customer.update', customerId: c.id, customer: { code, name, delivery: c.delivery ?? 'noi', vatNumber, legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', addresses: c.addresses.map(a => ({ id: a.id, ...(a.label ? { label: a.label } : {}), address: a.address })) } });
}
/**
 * Conferma del carico. DA COLLEGARE DOPO F1: oggi il campo prepared.confirm non ha ancora un'azione, quindi la prova lo
 * scrive nello stato; con F1 si usa order.prepare con la conferma.
 */
function conferma(s: State, orderId: string): State {
  const next = structuredClone(s); const o = next.orders.find(x => x.id === orderId)!;
  (o.prepared as unknown as { confirm: { at: string } }).confirm = { at: '2026-12-11T09:30:00.000Z' };
  return next;
}
/**
 * Pronto senza conferma del carico: con F1 ogni pronto nuovo ha la conferma, quindi questo caso è solo dei pronti salvati
 * prima del flusso completo. Si toglie il campo dallo stato, così la prova vale con e senza F1 (collaudo fase 1, ramo E sopra A).
 */
function senzaConferma(s: State, orderId: string): State {
  const next = structuredClone(s); const o = next.orders.find(x => x.id === orderId)!;
  delete (o.prepared as unknown as { confirm?: unknown }).confirm;
  return next;
}
/** «Da chiarire» (F1, order.unclear): anche questo scritto nello stato finché F1 non c'è. DA COLLEGARE DOPO F1. */
function daChiarire(s: State, orderId: string, note: string): State {
  const next = structuredClone(s); const o = next.orders.find(x => x.id === orderId)!;
  (o as unknown as { unclear: { at: string; note: string } }).unclear = { at: '2026-12-11T09:40:00.000Z', note };
  return next;
}
/** Codici dei clienti uguali a TeamSystem: il codice 8101 vale anche in TeamSystem. */
const codiciUguali = (s: State) => act(s, { type: 'carichi.update', settings: { tsCustomerCode: true } });
/** Un ordine PROVA pronto e confermato con due righe (due lotti), piano di carico con il mezzo. */
function pronto(extra: Record<string, unknown> = {}): { s: State; id: string } {
  let s = codiciUguali(withVat(base()));
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]], extra); const id = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: id, vehicleId: vehicleId(s, 'Furgone PROVA 1'), stop: 1 }] });
  s = conferma(prepare(s, id, 2), id);
  return { s, id };
}

test('tabella: 105 campi in TESTA e 125 in CORPO, da 1 a 1013 senza sovrapposizioni, chiavi doppie con «-2»', () => {
  assert.deepEqual(controllaTracciato(ORDSEQ_CAMPI, ORDSEQ_LUNGHEZZA), []);
  assert.equal(fields('TESTA').length, 105); assert.equal(fields('CORPO').length, 125);
  for (const rec of ['TESTA', 'CORPO'] as const) {
    const used = new Array<boolean>(ORDSEQ_LUNGHEZZA + 1).fill(false);
    for (const c of fields(rec)) for (let p = c.da; p <= c.a; p++) used[p] = true;
    const holes: number[] = []; for (let p = 1; p <= ORDSEQ_LUNGHEZZA; p++) if (!used[p]) holes.push(p);
    assert.deepEqual(holes, rec === 'TESTA' ? [] : [304, 305, 306, 307, 308, 309], `${rec}: buchi come nella stampa`);
  }
  assert.deepEqual(fields('TESTA').filter(c => /^ORS-(SERIEORD|DEP)(-2)?$/.test(c.chiave)).map(c => [c.chiave, c.nome, c.da, c.a]),
    [['ORS-SERIEORD', 'ORS-SERIEORD', 12, 13], ['ORS-DEP', 'ORS-DEP', 148, 149], ['ORS-SERIEORD-2', 'ORS-SERIEORD', 676, 678], ['ORS-DEP-2', 'ORS-DEP', 679, 681]]);
  assert.deepEqual(fields('CORPO').filter(c => c.nome === 'ORS-COD-LOTTO').map(c => [c.chiave, c.da, c.a]), [['ORS-COD-LOTTO', 875, 894], ['ORS-COD-LOTTO-2', 956, 980]]);
  // Posizioni chiave come nella stampa STASCII del 14/12/2026.
  assert.deepEqual(at('TESTA', 'ORS-CODICE'), [20, 24]); assert.deepEqual(at('TESTA', 'ORS-PARTIVA'), [121, 131]);
  assert.deepEqual(at('TESTA', 'ORS-DATAORD'), [160, 165]); assert.deepEqual(at('TESTA', 'ORS-CODPAGAM'), [227, 229]);
  assert.deepEqual(at('TESTA', 'ORS-RIFVSORD'), [258, 294]); assert.deepEqual(at('TESTA', 'ORS-CODDEST'), [303, 307]);
  assert.deepEqual(at('CORPO', 'ORS-QTAORD'), [100, 111]); assert.deepEqual(at('CORPO', 'ORS-PREZZO'), [148, 161]);
  assert.deepEqual(at('CORPO', 'ORS-DATACONS'), [224, 229]); assert.deepEqual(at('CORPO', 'ORS-DATASCAD'), [1006, 1013]);
  assert.equal(field('CORPO', 'ORS-QTAORD').dec, 3); assert.equal(field('CORPO', 'ORS-QTAORD').segno, 'D');
  assert.equal(field('TESTA', 'ORS-TOTCOLLI').dec, 2); assert.equal(field('CORPO', 'ORS-DATASCAD').dec, 8);
  assert.equal(ORDSEQ_FORMATO.nomeFile, 'ORDSEQ.TXT');
});

test('un ordine confermato con 2 lotti: 3 record di 1013 caratteri, CRLF, solo ASCII; posizioni e rilettura uguali', () => {
  const { s, id } = pronto({ customerRef: { number: '4500', date: '2026-12-09' } });
  const [bozza] = ordseqBozze(s, [id], TODAY);
  assert.deepEqual(bozza.blocchi, []);
  const out = ordseqFile([bozza], { oggi: TODAY });
  assert.deepEqual(out.rifiuti, {}); assert.deepEqual(out.inclusi, [`${id}-U1`]);
  const rows = out.testo.split('\r\n');
  assert.equal(rows.pop(), '', 'CRLF anche dopo l’ultima riga');
  assert.equal(rows.length, 3);
  for (const r of rows) assert.equal(r.length, 1013);
  assert.match(out.testo, /^[\x20-\x7E\r\n]*$/, 'solo ASCII stampabile');
  assert.equal(out.testo.split('\n').length, out.testo.split('\r\n').length, 'nessun LF senza CR');
  assert.equal(ordseqBytes(out.testo).length, out.testo.length, 'un byte per carattere');
  const [t, c1, c2] = rows;
  // Per posizione, come la stampa.
  assert.equal(slice(t, 1, 5), 'TESTA'); assert.equal(slice(t, 10, 11), '01', 'ORS-TIPO 1 = ordine cliente');
  assert.equal(slice(t, 14, 19), '000000', 'il numero lo dà TeamSystem'); assert.equal(slice(t, 20, 24), '08101');
  assert.equal(slice(t, 121, 131), VAT); assert.equal(slice(t, 160, 165), '261211', 'data dell’ordine AAMMGG');
  assert.equal(slice(c1, 1, 5), 'CORPO'); assert.equal(slice(c1, 6, 25), '00123'.padEnd(20));
  assert.equal(slice(c1, 100, 111), '000000054000', 'quantità in cartoni con 3 decimali');
  assert.equal(slice(c1, 148, 161), '0'.repeat(14), 'prezzo 0 in F11');
  assert.equal(slice(c1, 875, 894), '261204'.padEnd(20)); assert.equal(slice(c1, 956, 980), '261204'.padEnd(25), 'lotto in tutte e due le posizioni');
  assert.equal(slice(c1, 1006, 1013), '20271204', 'scadenza AAAAMMGG');
  // Rilettura con la stessa tabella.
  const [lt, l1, l2] = leggiOrdseq(out.testo);
  assert.deepEqual([lt.rec, l1.rec, l2.rec], ['TESTA', 'CORPO', 'CORPO']);
  const v = lt.valori;
  assert.equal(v['ORS-RAGSOC'], 'Market PROVA Bianchi'); assert.equal(v['ORS-INDIRIZZO'], 'Via Legale 3 (prova)');
  assert.equal(v['ORS-CAP'], '00100'); assert.equal(v['ORS-LOCALITA'], "Citta' di Prova"); assert.equal(v['ORS-PROV'], 'RM');
  assert.equal(v['ORS-SERIEORD'], '00'); assert.equal(v['ORS-SERIEORD-2'], '000'); assert.equal(v['ORS-DEP'], '00'); assert.equal(v['ORS-DEP-2'], '000');
  assert.equal(v['ORS-CAUT'], '01'); assert.equal(v['ORS-CODPAGAM'], '000');
  assert.equal(leggiNumero(v['ORS-TOTCOLLI'], field('TESTA', 'ORS-TOTCOLLI')), 64);
  assert.equal(v['ORS-NUMVSORD'], '4500'); assert.equal(leggiData(v['ORS-DATAVSORD'], field('TESTA', 'ORS-DATAVSORD')), '2026-12-09');
  assert.equal(v['ORS-RIFVSORD'], bozza.ref); assert.match(bozza.ref, /^PC [0-9A-F]{8}-1$/);
  assert.equal(v['ORS-NOTE'], BOLSEQ_NOTA_BASE); assert.equal(v['ORS-SPESEINC'], 'N'); assert.equal(v['ORS-SPESEBOLLI'], 'N');
  assert.equal(v['ORS-CODDEST'], '00000');
  assert.deepEqual([l1, l2].map(c => [c.valori['ORS-CODART'], c.valori['ORS-DESCRIZ'], c.valori['ORS-UM'], leggiNumero(c.valori['ORS-QTAORD'], field('CORPO', 'ORS-QTAORD')), leggiNumero(c.valori['ORS-COLLI'], field('CORPO', 'ORS-COLLI')), c.valori['ORS-COD-LOTTO'], c.valori['ORS-COD-LOTTO-2'], leggiData(c.valori['ORS-DATASCAD'], field('CORPO', 'ORS-DATASCAD')), leggiData(c.valori['ORS-DATACONS'], field('CORPO', 'ORS-DATACONS'))]), [
    ['00123', 'Cornetto vuoto PROVA', 'CT', 54, 54, '261204', '261204', '2027-12-04', TODAY],
    ['00124', 'Cornetto albicocca PROVA', 'CT', 10, 10, '261206', '261206', '2027-12-06', TODAY],
  ]);
  for (const c of [l1, l2]) { assert.equal(c.valori['ORS-PREZZO'], '0'.repeat(14)); assert.equal(c.valori['ORS-IMPORTO'], '0'.repeat(15)); }
  // Avviso: destinazione senza codice di TeamSystem.
  assert.deepEqual(out.avvisi[bozza.id], ['Destinazione senza codice di TeamSystem: controllala nell’ordine in TeamSystem.']);
  // Nessuna nota sull'origine delle righe (Fatto fisso 4).
  assert.doesNotMatch(out.testo, /riport|rif\. ns/i);
});

test('righe solo dal pronto confermato: una per lotto, quantità confermate (non le proposte)', () => {
  let s = codiciUguali(withVat(base()));
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]]); const id = lastOrder(s);
  // Il magazzino ha caricato 50 del primo lotto e niente del secondo («Non sta sul mezzo»).
  s = act(s, { type: 'order.prepare', orderId: id, lines: [{ lotId: lotId(s, '261204'), quantity: 50, reason: 'mancano' }, { lotId: lotId(s, '261206'), quantity: 0, reason: 'mezzo' }] });
  s = conferma(s, id);
  const out = ordseqFile(ordseqBozze(s, [id], TODAY), { oggi: TODAY });
  const letti = leggiOrdseq(out.testo);
  assert.equal(letti.length, 2, 'TESTA + una sola riga: la riga a 0 non va nel file');
  assert.equal(leggiNumero(letti[1].valori['ORS-QTAORD'], field('CORPO', 'ORS-QTAORD')), 50);
  assert.equal(leggiNumero(letti[0].valori['ORS-TOTCOLLI'], field('TESTA', 'ORS-TOTCOLLI')), 50);
});

test('un ordine per uscita: due ordini = due TESTA; l’uscita 2 porta solo le sue righe e il suo riferimento', () => {
  let s = codiciUguali(withVat(base()));
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]]); const a = lastOrder(s);
  s = newOrder(s, '8101', [['261207', 5]]); const b = lastOrder(s);
  s = conferma(prepare(s, b), b);
  // Uscita 1 di A: solo il primo lotto; il secondo parte al prossimo giro.
  s = act(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: lotId(s, '261204'), quantity: 54 }, { lotId: lotId(s, '261206'), quantity: 0, reason: 'mezzo' }] });
  s = conferma(s, a);
  const uno = ordseqFile(ordseqBozze(s, [a, b], TODAY), { oggi: TODAY });
  assert.deepEqual(uno.inclusi, [`${a}-U1`, `${b}-U1`]);
  assert.deepEqual(leggiOrdseq(uno.testo).map(r => r.rec), ['TESTA', 'CORPO', 'TESTA', 'CORPO'], 'ogni TESTA seguita dalle sue righe');
  // Documento, partenza dell'uscita 1, poi pronto confermato dell'uscita 2.
  s = send(s, [a]); s = issue(s, a, '820'); s = dispatch(s, a);
  assert.equal(order(s, a).status, 'partial');
  s = conferma(prepare(s, a), a);
  const [bozza2] = ordseqBozze(s, [a], TODAY);
  assert.equal(bozza2.n, 2); assert.equal(bozza2.id, `${a}-U2`); assert.match(bozza2.ref, /-2$/);
  const due = leggiOrdseq(ordseqFile([bozza2], { oggi: TODAY }).testo);
  assert.deepEqual(due.map(r => r.rec), ['TESTA', 'CORPO']);
  assert.equal(due[1].valori['ORS-COD-LOTTO'], '261206', 'solo la riga dell’uscita 2');
  assert.equal(due[0].valori['ORS-RIFVSORD'], bozza2.ref);
});

test('porte del flusso: non pronto, carico non confermato, «da chiarire» = rifiuto con il motivo e nessun file', () => {
  let s = codiciUguali(withVat(base()));
  s = newOrder(s, '8101', [['261204', 10]]); const id = lastOrder(s);
  const nonPronto = ordseqFile(ordseqBozze(s, [id], TODAY), { oggi: TODAY });
  assert.equal(nonPronto.testo, ''); assert.deepEqual(nonPronto.rifiuti[`${id}-U1`], ['L’ordine non è pronto: nel file vanno solo i carichi confermati dal magazzino.', 'L’ordine non ha righe da passare.']);
  s = senzaConferma(prepare(s, id), id);
  const nonConfermato = ordseqFile(ordseqBozze(s, [id], TODAY), { oggi: TODAY });
  assert.equal(nonConfermato.testo, ''); assert.deepEqual(nonConfermato.rifiuti[`${id}-U1`], ['Manca la conferma del carico: nel file vanno solo lotti e quantità confermati dal magazzino.']);
  s = conferma(s, id);
  assert.notEqual(ordseqFile(ordseqBozze(s, [id], TODAY), { oggi: TODAY }).testo, '', 'confermato: entra');
  const chiarire = ordseqFile(ordseqBozze(daChiarire(s, id, 'R2 non si legge il lotto'), [id], TODAY), { oggi: TODAY });
  assert.equal(chiarire.testo, ''); assert.deepEqual(chiarire.rifiuti[`${id}-U1`], ['Da chiarire: R2 non si legge il lotto. Prima si chiarisce, poi si passa a TeamSystem.']);
  // Un ordine bloccato non ferma gli altri.
  s = newOrder(s, '8101', [['261206', 5]]); const altro = lastOrder(s); s = conferma(prepare(s, altro), altro);
  const misto = ordseqFile(ordseqBozze(daChiarire(s, id, 'nota PROVA'), [id, altro], TODAY), { oggi: TODAY });
  assert.deepEqual(misto.inclusi, [`${altro}-U1`]); assert.deepEqual(Object.keys(misto.rifiuti), [`${id}-U1`]);
});

test('porte dei dati: codice del cliente, partita IVA, codice articolo, lotto, scadenza, cartoni interi, righe', () => {
  const { s, id } = pronto();
  // Interruttore dei codici spento e nessun codice dato: niente codice cliente.
  const spento = act(s, { type: 'carichi.update', settings: { tsCustomerCode: false } });
  assert.deepEqual(ordseqFile(ordseqBozze(spento, [id], TODAY), { oggi: TODAY }).rifiuti[`${id}-U1`], ['Manca il codice TeamSystem di Market PROVA Bianchi (da 1 a 5 cifre): nell’ordine di TeamSystem è obbligatorio.']);
  // Codice dato da fuori: vale anche con l'interruttore spento.
  const c = customer(spento, '8101');
  const dato = leggiOrdseq(ordseqFile(ordseqBozze(spento, [id], TODAY, { clienti: { [c.id]: '42' }, destinazioni: { [c.addresses[0].id]: '3' } }), { oggi: TODAY }).testo);
  assert.equal(dato[0].valori['ORS-CODICE'], '00042'); assert.equal(dato[0].valori['ORS-CODDEST'], '00003', 'destinazione con il suo codice');
  // Partita IVA mancante o sbagliata.
  const senzaIva = withVat(s, '8101', 'Market PROVA Bianchi', '');
  assert.deepEqual(ordseqFile(ordseqBozze(senzaIva, [id], TODAY), { oggi: TODAY }).rifiuti[`${id}-U1`], ['Manca la partita IVA di Market PROVA Bianchi: nell’ordine di TeamSystem è obbligatoria.']);
  // Codice articolo oltre 20 caratteri o non ASCII.
  const p = s.products.find(x => x.code === '00123')!;
  const lungo = ordseqFile(ordseqBozze(s, [id], TODAY, { articoli: { [p.id]: 'A'.repeat(21) } }), { oggi: TODAY });
  assert.deepEqual(lungo.rifiuti[`${id}-U1`], [`Riga 2 (${'A'.repeat(21)} lotto 261204): il codice articolo non entra nel file così com’è.`], 'righe in ordine di codice: le cifre prima delle lettere');
  // Righe costruite a mano per i casi che lo stato non permette.
  const [b] = ordseqBozze(s, [id], TODAY);
  const riga = b.rows[0];
  const caso = (rows: OrdseqBozza['rows'], formato = ORDSEQ_FORMATO) => ordseqFile([{ ...b, rows }], { oggi: TODAY, formato }).rifiuti[b.id];
  assert.deepEqual(caso([{ ...riga, lot: '' }]), ['Riga 1 (00123): manca il lotto.']);
  assert.deepEqual(caso([{ ...riga, expiry: '' }]), ['Riga 1 (00123 lotto 261204): manca la scadenza.']);
  assert.deepEqual(caso([{ ...riga, unit: 'PZ', quantity: 14, cartons: 2, loose: 2 }]), ['Riga 1 (00123 lotto 261204): 14 PZ non sono cartoni interi.']);
  assert.deepEqual(caso([]), ['L’ordine non ha righe da passare.']);
  const lotto21 = 'L'.repeat(21);
  assert.deepEqual(caso([{ ...riga, lot: lotto21 }]), [`Riga 1 (00123 lotto ${lotto21}): il lotto non entra nel file così com’è (al massimo 20 caratteri).`], 'nel primo campo il lotto ha 20 caratteri');
  assert.equal(caso([{ ...riga, lot: lotto21 }], { ...ORDSEQ_FORMATO, lotto: 'secondo' }), undefined, 'solo nel secondo campo (25) entra');
});

test('ORDSEQ_FORMATO in un punto solo: serie della fattura accompagnatoria, lotto in un solo campo, segno «+»', () => {
  const { s, id } = pronto();
  const [b] = ordseqBozze(s, [id], TODAY);
  const f = { ...ORDSEQ_FORMATO, serieDdt: 2, serieFa: 7, lotto: 'primo' as const, segnoDopo: 'piu' as const, codPagamento: 15 };
  const [t, c] = ordseqFile([b], { oggi: TODAY, formato: f }).testo.split('\r\n');
  assert.equal(slice(t, 12, 13), '02'); assert.equal(slice(t, 676, 678), '002'); assert.equal(slice(t, 227, 229), '015');
  assert.equal(slice(c, 875, 894), '261204'.padEnd(20)); assert.equal(slice(c, 956, 980), ' '.repeat(25), 'solo il primo campo');
  assert.equal(slice(c, 100, 111), '00000054000+', 'segno dopo, con «+»');
  const fa = ordseqFile([{ ...b, kind: 'FA' }], { oggi: TODAY, formato: f }).testo;
  assert.equal(slice(fa, 12, 13), '07');
  // Rif. ordine del cliente oltre 8 caratteri: nel riferimento, dopo il nostro.
  const lungo = ordseqFile([{ ...b, customerRef: { number: '4500012345', date: '2026-12-09' } }], { oggi: TODAY });
  const [lt] = leggiOrdseq(lungo.testo);
  assert.equal(lt.valori['ORS-NUMVSORD'], ''); assert.equal(lt.valori['ORS-RIFVSORD'], `${b.ref} - 4500012345`);
  assert.equal(leggiData(lt.valori['ORS-DATAVSORD'], field('TESTA', 'ORS-DATAVSORD')), '2026-12-09', 'la data nel suo campo');
  const tagliato = ordseqFile([{ ...b, customerRef: { number: 'OdA-PROVA-1234567890-1234567890' } }], { oggi: TODAY });
  assert.equal(leggiOrdseq(tagliato.testo)[0].valori['ORS-RIFVSORD'].length, 37);
  assert.match(tagliato.avvisi[b.id].join(' '), /Riferimento dell’ordine tagliato a 37 caratteri/);
});

/** Generatore pseudo-casuale con seme fisso (mulberry32): stesse prove a ogni giro. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('rilettura a caso (seme 20261214, 400 record): ogni campo di ORDSEQ scritto si rilegge uguale', () => {
  const rnd = prng(20261214); const int = (n: number) => Math.floor(rnd() * n);
  const stampabile = () => String.fromCharCode(0x20 + int(0x5f));
  for (let k = 0; k < 400; k++) {
    const rec: OrdseqRecord = k % 2 ? 'CORPO' : 'TESTA';
    const valori: Record<string, string> = {};
    for (const c of fields(rec)) {
      if (c.nome === 'FILLER' || c.chiave === 'TIPO RECORD' || rnd() < 0.3) continue;
      const len = lunghezzaCampo(c);
      if (c.tipo === 'A') { let v = ''; for (let i = int(len + 1); i > 0; i--) v += stampabile(); valori[c.chiave] = c.all === 'D' ? v.trimStart() : v.trimEnd(); }
      else if (c.tipo === 'D') valori[c.chiave] = Array.from({ length: len }, () => String(int(10))).join('');
      else valori[c.chiave] = Array.from({ length: 1 + int(len) }, () => String(int(10))).join('');
    }
    const riga = componiRecord(ORDSEQ_CAMPI, ORDSEQ_LUNGHEZZA, rec, valori);
    assert.equal(riga.length, ORDSEQ_LUNGHEZZA);
    const [letto] = leggiOrdseq(riga + '\r\n');
    assert.equal(letto.rec, rec);
    for (const c of fields(rec)) {
      if (c.nome === 'FILLER' || c.chiave === 'TIPO RECORD') continue;
      const atteso = valori[c.chiave] ?? '';
      const len = lunghezzaCampo(c);
      assert.equal(letto.valori[c.chiave], c.tipo === 'A' ? atteso : atteso.padStart(len, '0'), `record ${k} ${rec} ${c.chiave}`);
    }
  }
});

test('generatore a caso (seme 14122026, 400 ordini): o rifiuto con motivo, o una riga per lotto con lotto, scadenza e cartoni uguali', () => {
  const rnd = prng(14122026); const int = (n: number) => Math.floor(rnd() * n);
  const { s, id } = pronto(); const [b] = ordseqBozze(s, [id], TODAY);
  let entrati = 0; let rifiutati = 0;
  for (let k = 0; k < 400; k++) {
    const n = int(6);
    const rows: OrdseqBozza['rows'] = Array.from({ length: n }, (_, i) => {
      const loose = rnd() < 0.05 ? 1 + int(5) : 0; const cartons = 1 + int(999);
      const lot = rnd() < 0.05 ? '' : rnd() < 0.05 ? 'X'.repeat(21 + int(5)) : `26${String(1 + int(12)).padStart(2, '0')}${String(1 + int(28)).padStart(2, '0')}${rnd() < 0.3 ? '-B' : ''}`;
      const expiry = rnd() < 0.05 ? '' : `${2027 + int(3)}-${String(1 + int(12)).padStart(2, '0')}-${String(1 + int(28)).padStart(2, '0')}`;
      return { productId: `p${i}`, code: rnd() < 0.03 ? 'Ç' + i : `0${100 + int(900)}`, description: `Articolo PROVA ${i}`, unit: 'CRT', quantity: cartons, cartons, loose, lotId: `l${k}-${i}`, lot, expiry };
    });
    const bozza = { ...b, id: `caso-${k}`, rows, deliveryDay: `2026-12-${String(1 + int(28)).padStart(2, '0')}` };
    const out = ordseqFile([bozza], { oggi: TODAY });
    const cattiva = !rows.length || rows.some(r => !r.lot || r.lot.length > 20 || !r.expiry || r.loose || !/^[\x20-\x7E]+$/.test(r.code));
    if (cattiva) {
      rifiutati++;
      assert.equal(out.testo, '', `caso ${k}: nessun file`); assert.ok(out.rifiuti[bozza.id]?.length, `caso ${k}: motivo`);
      continue;
    }
    entrati++;
    const letti = leggiOrdseq(out.testo);
    assert.equal(letti.length, 1 + rows.length, `caso ${k}`);
    assert.equal(leggiNumero(letti[0].valori['ORS-TOTCOLLI'], field('TESTA', 'ORS-TOTCOLLI')), rows.reduce((t, r) => t + r.cartons, 0));
    rows.forEach((r, i) => {
      const v = letti[1 + i].valori;
      assert.equal(letti[1 + i].rec, 'CORPO');
      assert.equal(v['ORS-COD-LOTTO'], r.lot); assert.equal(v['ORS-COD-LOTTO-2'], r.lot);
      assert.equal(leggiData(v['ORS-DATASCAD'], field('CORPO', 'ORS-DATASCAD')), r.expiry);
      assert.equal(leggiData(v['ORS-DATACONS'], field('CORPO', 'ORS-DATACONS')), bozza.deliveryDay);
      assert.equal(leggiNumero(v['ORS-QTAORD'], field('CORPO', 'ORS-QTAORD')), r.cartons);
      assert.equal(v['ORS-PREZZO'], '0'.repeat(14));
    });
  }
  assert.ok(entrati > 100 && rifiutati > 50, `casi entrati ${entrati}, rifiutati ${rifiutati}: tutte e due le strade provate`);
});

/**
 * Collaudo fase 1 (F11, difetto basso): dati obbligatori vuoti o non validi. Ragione sociale che non si scrive in lettere
 * latine o codice cliente 0 = rifiuto; codice della destinazione o codice fiscale non validi = avviso (il campo resta
 * vuoto); quantità che non entra nel campo o data non valida = rifiuto con il motivo, mai un'eccezione.
 */
test('dati della testa: ragione sociale vuota, codice 0, destinazione e codice fiscale non validi, quantità e date fuori campo', () => {
  const { s, id } = pronto(); const [b] = ordseqBozze(s, [id], TODAY);
  const con = (x: Partial<OrdseqBozza>, c: Partial<OrdseqBozza['customer']> = {}) => ordseqFile([{ ...b, ...x, customer: { ...b.customer, ...c } }], { oggi: TODAY });
  assert.deepEqual(con({}, { name: 'Кафе ПРОВА' }).rifiuti[b.id], ['La ragione sociale «Кафе ПРОВА» non si scrive in lettere latine: correggila nell’anagrafica.']);
  assert.deepEqual(con({}, { code: '000' }).rifiuti[b.id], ['Manca il codice TeamSystem di Market PROVA Bianchi (da 1 a 5 cifre): nell’ordine di TeamSystem è obbligatorio.']);
  const dest = con({ delivery: 'noi', destinationCode: '123456' });
  assert.deepEqual(dest.avvisi[b.id], ['Codice della destinazione «123456» non valido (da 1 a 5 cifre): destinazione senza codice, controllala nell’ordine in TeamSystem.']);
  const cfMin = con({ delivery: 'ritira' }, { taxCode: 'rssmra80a01h501u' });
  assert.equal(leggiOrdseq(cfMin.testo)[0].valori['ORS-CODFISC'], 'RSSMRA80A01H501U', 'minuscolo: scritto in maiuscolo');
  const cfBad = con({ delivery: 'ritira' }, { taxCode: 'RSS-MRA' });
  assert.equal(leggiOrdseq(cfBad.testo)[0].valori['ORS-CODFISC'], '');
  assert.deepEqual(cfBad.avvisi[b.id], ['Codice fiscale «RSS-MRA» di Market PROVA Bianchi non valido: lasciato vuoto, controllalo in TeamSystem.']);
  const tanti = con({ rows: [{ ...b.rows[0], quantity: 1e9, cartons: 1e9 }] });
  assert.equal(tanti.testo, ''); assert.deepEqual(tanti.rifiuti[b.id], ['Riga 1 (00123 lotto 261204): 1000000000 cartoni non entrano nel file.']);
  const giorno = con({ deliveryDay: '2026-02-30' });
  assert.equal(giorno.testo, ''); assert.deepEqual(giorno.rifiuti[b.id], ['Giorno del trasporto non valido (2026-02-30): controlla il piano di carico o la data dell’ordine.']);
  const scad = con({ rows: [{ ...b.rows[0], expiry: '2027-13-01' }] });
  assert.equal(scad.testo, ''); assert.deepEqual(scad.rifiuti[b.id], ['Riga 1 (00123 lotto 261204): scadenza non valida (2027-13-01).']);
  const rif = con({ customerRef: { number: 'A1', date: '2026-02-30' } });
  assert.equal(rif.testo, ''); assert.deepEqual(rif.rifiuti[b.id], ['Data dell’ordine del cliente non valida (2026-02-30): correggila nell’ordine.']);
});

test('dati della testa a caso (seme 15122026, 360 bozze): mai un’eccezione; dentro solo con ragione sociale e codice validi', () => {
  const rnd = prng(15122026); const int = (n: number) => Math.floor(rnd() * n); const pick = <T,>(xs: T[]) => xs[int(xs.length)];
  const { s, id } = pronto(); const [b] = ordseqBozze(s, [id], TODAY);
  const esiti: string[] = []; const falliti: string[] = [];
  for (let k = 0; k < 360; k++) {
    const name = pick(['Bar PROVA', 'Кафе ПРОВА', '  ', 'Caffè PROVA', '東京 PROVA', 'Forno PROVA Verdi S.r.l. con un nome molto lungo']);
    const code = pick(['123', '000', '0', '99999', '100000', 'A12', '7']);
    const taxCode = pick([undefined, 'RSSMRA80A01H501U', 'rssmra80a01h501u', 'RSS-MRA', '01234567897']);
    const destinationCode = pick([undefined, '3', '123456', 'ABC', '00000']);
    const delivery = pick(['noi', 'ritira'] as const);
    const cartons = pick([1, 10, 999, 1e9, 99999999]);
    const deliveryDay = pick(['2026-12-15', '2026-02-30', '2026-12-31']);
    const expiry = pick(['2027-12-04', '2027-13-01', '2027-02-29']);
    const bozza: OrdseqBozza = { ...b, id: `caso-${k}`, delivery, deliveryDay, ...(destinationCode ? { destinationCode } : {}),
      customer: { ...b.customer, name, code, ...(taxCode ? { taxCode } : {}) }, rows: [{ ...b.rows[0], quantity: cartons, cartons, expiry }] };
    let out: ReturnType<typeof ordseqFile>;
    try { out = ordseqFile([bozza], { oggi: TODAY }); } catch (e) { esiti.push(`caso ${k}: ECCEZIONE ${(e as Error).message}`); continue; }
    esiti.push(`caso ${k}: ${out.inclusi.length ? 'dentro' : 'fuori'} | rifiuti ${JSON.stringify(out.rifiuti[bozza.id] ?? [])} | avvisi ${JSON.stringify(out.avvisi[bozza.id] ?? [])}`);
    if (!out.inclusi.length) { if (!out.rifiuti[bozza.id]?.length) falliti.push(`caso ${k}: fuori senza motivo`); continue; }
    const [t] = leggiOrdseq(out.testo);
    if (t.valori['ORS-RAGSOC'] === '') falliti.push(`caso ${k}: ragione sociale vuota`);
    if (!(Number(t.valori['ORS-CODICE']) > 0)) falliti.push(`caso ${k}: codice 0`);
    if (delivery === 'noi' && destinationCode && !/^\d{1,5}$/.test(destinationCode) && !out.avvisi[bozza.id]?.some(a => a.includes('Codice della destinazione'))) falliti.push(`caso ${k}: destinazione tolta senza avviso`);
    if (taxCode && !/^[A-Z0-9]{11,16}$/.test(taxCode.toUpperCase()) && !out.avvisi[bozza.id]?.some(a => a.includes('Codice fiscale'))) falliti.push(`caso ${k}: codice fiscale tolto senza avviso`);
    if (taxCode && /^[A-Z0-9]{11,16}$/.test(taxCode.toUpperCase()) && t.valori['ORS-CODFISC'] !== taxCode.toUpperCase()) falliti.push(`caso ${k}: codice fiscale valido non scritto`);
  }
  if (process.env.ESITI_FILE) writeFileSync(process.env.ESITI_FILE, esiti.join('\n') + '\n');
  assert.deepEqual(esiti.filter(e => e.includes('ECCEZIONE')), []);
  assert.deepEqual(falliti, []);
  assert.ok(esiti.filter(e => e.includes('dentro')).length >= 20 && esiti.filter(e => e.includes('fuori')).length >= 100, 'tutte e due le strade');
});
