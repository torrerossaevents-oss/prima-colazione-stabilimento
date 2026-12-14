/**
 * Scheda per TeamSystem a sezioni (lib/ts-scheda-ordine.ts e lib/ts-scheda.ts): un solo elenco ordinato come la maschera
 * FATTRA «Fattura immediata Ddt» (foto di Teo del 14/12/2026). Testata, Dati aggiuntivi e Riferimenti dalle foto; righe e
 * piede da confermare. I valori che propone TeamSystem (pagamento, listino, prezzo, IVA…) restano sempre vuoti.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { bollaDrafts } from '../lib/bolla.ts';
import { TS_SCHEDA, type TsCampo } from '../lib/ts-scheda-ordine.ts';
import { copiaSezione, schedaSezioni } from '../lib/ts-scheda.ts';
import { rowValues, TS_RIGHE_COLONNE, TS_VOCI_NOMI, TS_VOCI_ORDINE, type VoceKey } from '../lib/teamsystem-export.ts';
import { trialVat } from '../lib/trial.ts';
import { act, base, customer, lastOrder, newOrder, prepare, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

function scenario() {
  let s = base();
  const c = customer(s, '8101');
  s = act(s, { type: 'customer.update', customerId: c.id, customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', vatNumber: trialVat('9000000077'), legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', addresses: c.addresses.map(a => ({ id: a.id, ...(a.label ? { label: a.label } : {}), address: a.address })) } });
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]], { customerRef: { number: '4500012345', date: '2026-12-09' } }); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: vehicleId(s, 'Furgone PROVA 1'), stop: 1 }] });
  s = prepare(s, a, 2); s = send(s, [a]);
  s = newOrder(s, '8103', [['261207', 5]]); const r = lastOrder(s); s = prepare(s, r);
  return bollaDrafts(s, [a, r], TODAY);
}

test('sezioni nell’ordine della maschera: Testata, Dati aggiuntivi, Riferimenti e note anagrafica, Righe, Piede', () => {
  const [d] = scenario();
  const sezioni = schedaSezioni(d);
  assert.deepEqual(sezioni.map(s => s.sezione), ['testata', 'dati-aggiuntivi', 'riferimenti', 'righe', 'piede']);
  assert.deepEqual(sezioni.map(s => s.titolo), ['Testata', 'Dati aggiuntivi', 'Riferimenti e note anagrafica', 'Righe', 'Piede']);
});

test('testata: Cli, Data, Sez., Num., Dep., C.t. in quest’ordine, il codice cliente prima della data', () => {
  const [d] = scenario();
  const testata = schedaSezioni(d)[0].campi.map(c => c.campo);
  const wanted = ['Cli', 'Data', 'Sez.', 'Num.', 'Dep.', 'C.t.'];
  assert.deepEqual(testata.filter(c => wanted.includes(c)), wanted);
});

test('l’ordine a schermo segue l’elenco: scambiando due righe dell’elenco cambia l’ordine della scheda', () => {
  const [d] = scenario();
  const copia: TsCampo[] = [...TS_SCHEDA];
  const i = copia.findIndex(c => c.voce === 'dataDocumento'); const j = copia.findIndex(c => c.voce === 'sezionale');
  [copia[i], copia[j]] = [copia[j], copia[i]];
  const prima = schedaSezioni(d)[0].campi.map(c => c.voce);
  const dopo = schedaSezioni(d, copia)[0].campi.map(c => c.voce);
  assert.ok(prima.indexOf('dataDocumento') < prima.indexOf('sezionale'));
  assert.ok(dopo.indexOf('sezionale') < dopo.indexOf('dataDocumento'));
  // Anche le sezioni: spostando la prima riga del piede in cima, il piede viene prima della testata.
  const piedePrima = [...TS_SCHEDA]; const k = piedePrima.findIndex(c => c.sezione === 'piede');
  piedePrima.unshift(...piedePrima.splice(k, 1));
  assert.equal(schedaSezioni(d, piedePrima)[0].sezione, 'piede');
});

test('pagamento, banca, Tipo IVA, listino, prezzo e IVA non hanno mai un valore preso dal gestionale', () => {
  for (const d of scenario()) {
    const sezioni = schedaSezioni(d);
    const campi = sezioni.flatMap(s => s.campi);
    for (const voce of ['condPagamento', 'banca', 'tipoIva', 'listino', 'prezzo', 'iva']) {
      const c = campi.find(x => x.voce === voce);
      assert.ok(c, voce); assert.equal(c.valore, '', voce); assert.equal(c.fonte, 'teamsystem', voce);
    }
    for (const c of campi) if (c.fonte !== 'copia' && c.fonte !== 'controlla') assert.equal(c.valore, c.fonte === 'fisso' ? TS_SCHEDA.find(x => x.voce === c.voce)!.fisso : '', c.voce);
    const righe = sezioni.find(s => s.sezione === 'righe')!;
    const col = (voce: string) => righe.campi.findIndex(c => c.voce === voce);
    for (const r of righe.righe!) { assert.equal(r.valori[col('prezzo')], ''); assert.equal(r.valori[col('iva')], ''); }
  }
});

test('le 17 voci di sempre compaiono una volta sola; nessuna voce ripetuta nell’elenco', () => {
  const voci = TS_SCHEDA.map(c => c.voce);
  assert.equal(new Set(voci).size, voci.length, 'voci ripetute');
  const chiavi = Object.keys(TS_VOCI_NOMI) as VoceKey[];
  assert.equal(chiavi.length, 17);
  for (const k of chiavi) assert.equal(voci.filter(v => v === k).length, 1, k);
});

test('«Copia tutto», le colonne delle righe e rowValues seguono lo stesso elenco', () => {
  assert.deepEqual(TS_VOCI_ORDINE, TS_SCHEDA.map(c => c.voce).filter(v => v in TS_VOCI_NOMI));
  assert.deepEqual([...TS_RIGHE_COLONNE], TS_SCHEDA.filter(c => c.sezione === 'righe' && c.fonte === 'copia').map(c => c.campo));
  const [d] = scenario();
  const righe = schedaSezioni(d).find(s => s.sezione === 'righe')!;
  const copiabili = righe.campi.map((c, i) => [c, i] as const).filter(([c]) => c.fonte === 'copia').map(([, i]) => i);
  assert.deepEqual(copiabili.map(i => righe.righe![0].valori[i]), rowValues(d.rows[0]));
});

test('valori: codice cliente, riferimento del gestionale in «Ns. ordine», OdA in «Vs. ordine», porto con la sua parola', () => {
  const [d, f] = scenario();
  const val = (x: typeof d) => Object.fromEntries(schedaSezioni(x).flatMap(s => s.campi).map(c => [c.voce, c.valore]));
  const v = val(d);
  assert.equal(v.codiceCliente, '8101'); assert.equal(v.nsOrdine, d.ref); assert.equal(v.oda, '4500012345 del 09/12/2026');
  assert.equal(v.porto, 'Franco'); assert.equal(v.tipo, 'DDT'); assert.equal(v.colli, '64');
  assert.equal(v.ragioneSociale, 'Market PROVA Bianchi');
  const w = val(f);
  assert.equal(w.porto, 'Franco partenza'); assert.equal(w.tipo, 'Fattura accompagnatoria'); assert.equal(w.codiceCliente, '8103');
  const riferimenti = schedaSezioni(d).find(s => s.sezione === 'riferimenti')!;
  assert.ok(riferimenti.campi.findIndex(c => c.campo === 'Segno') < riferimenti.campi.findIndex(c => c.voce === 'porto'));
  assert.ok(riferimenti.campi.findIndex(c => c.voce === 'porto') < riferimenti.campi.findIndex(c => c.campo === 'Operatore'));
  for (const c of riferimenti.campi) if (c.voce !== 'porto') { assert.equal(c.fonte, 'lascia', c.campo); assert.equal(c.valore, ''); }
});

test('ogni campo ha la sua parola; i campi che propone TeamSystem hanno l’aiuto', () => {
  for (const c of TS_SCHEDA) {
    assert.ok(c.campo.trim() && c.parola.trim(), c.voce);
    if (c.fonte === 'teamsystem') assert.ok(c.aiuto?.trim(), c.voce);
  }
  const cli = TS_SCHEDA.find(c => c.voce === 'codiceCliente')!;
  assert.equal(cli.campo, 'Cli'); assert.equal(cli.fonte, 'copia');
});

test('Sez., Num., Dep., C.t.: il valore scritto che TeamSystem mette già (0, 0, 0, 1), dalla tabella; a destra nella testata', () => {
  const [d] = scenario();
  const testata = schedaSezioni(d)[0].campi;
  const val = Object.fromEntries(testata.map(c => [c.campo, c.valore]));
  assert.deepEqual([val['Sez.'], val['Num.'], val['Dep.'], val['C.t.']], ['0', '0', '0', '1']);
  assert.match(testata.find(c => c.campo === 'C.t.')!.aiuto!, /^1 = Vendita/);
  // Riquadro di destra della maschera: Data e numerazione; a sinistra Cli e anagrafica. Nell'elenco i due blocchi sono di fila.
  const destra = testata.filter(c => c.destra).map(c => c.campo);
  assert.deepEqual(destra, ['Data', 'Sez.', 'Num.', 'Rag.', 'Dep.', 'C.t.', 'Dep.c.']);
  const first = testata.findIndex(c => c.destra);
  assert.ok(testata.slice(first).every(c => c.destra), 'il riquadro di destra viene dopo quello di sinistra');
  assert.equal(copiaSezione(schedaSezioni(d)[0]), 'Cli: 8101', '«Copia la sezione» resta solo per i valori del gestionale');
});

test('Pedane EPAL: nella casella solo il numero, la spiegazione nell’aiuto', () => {
  const [d] = scenario();
  const epal = schedaSezioni(d).flatMap(s => s.campi).find(c => c.voce === 'epal')!;
  assert.equal(epal.valore, String(d.pallets)); assert.match(epal.aiuto!, /da consegnare.*rese si contano alla consegna/i);
});

test('«Ordine da confermare» solo su righe e piede (non ancora visti nelle foto)', () => {
  const [d] = scenario();
  assert.deepEqual(schedaSezioni(d).map(s => [s.sezione, s.daConfermare]), [['testata', false], ['dati-aggiuntivi', false], ['riferimenti', false], ['righe', true], ['piede', true]]);
});

test('«Copia la sezione»: solo i campi da copiare con un valore, «Campo: valore»; le righe una per riga', () => {
  const [d, f] = scenario();
  const [testata, aggiuntivi, , righe, piede] = schedaSezioni(d);
  assert.equal(copiaSezione(testata), 'Cli: 8101');
  assert.equal(copiaSezione(aggiuntivi).split('\n')[0], `Ns. ordine: ${d.ref}`);
  assert.ok(copiaSezione(aggiuntivi).includes('Vs. ordine: 4500012345 del 09/12/2026'));
  assert.ok(!copiaSezione(aggiuntivi).includes('Cond. Pagam.'), 'il pagamento lo propone TeamSystem');
  assert.deepEqual(copiaSezione(righe).split('\n'), [
    '1. Codice articolo 00123 · Descrizione Cornetto vuoto PROVA · Quantità 54 CRT · Lotto 261204 · TMC 04/12/2027',
    '2. Codice articolo 00124 · Descrizione Cornetto albicocca PROVA · Quantità 10 CRT · Lotto 261206 · TMC 06/12/2027',
  ]);
  assert.ok(copiaSezione(piede).includes('Colli: 64'));
  assert.ok(!copiaSezione(piede).includes('Peso'), 'il peso il gestionale non lo conosce');
  const fAgg = schedaSezioni(f)[1];
  assert.ok(!copiaSezione(fAgg).includes('Vs. ordine'), 'senza OdA niente riga');
});
