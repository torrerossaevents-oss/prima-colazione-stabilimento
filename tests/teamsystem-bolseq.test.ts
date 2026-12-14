/**
 * TeamSystem Azienda Cloud · file BOLSEQ-TUTTO per IMPASCII (lib/teamsystem-bolseq.ts): tabella dei campi, record di 975
 * caratteri con CRLF e solo ASCII, numero e prezzi a zero, magazzino non movimentato, rifiuti con il motivo, BOLSEQ_FORMATO
 * in un punto solo. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { bollaDrafts, type BollaDraft } from '../lib/bolla.ts';
import { BOLSEQ_CAMPI, BOLSEQ_FORMATO, BOLSEQ_LUNGHEZZA, BOLSEQ_NOTA_BASE, bolseqAscii, bolseqBytes, bolseqFile, parseBolseq, type BolseqRecord } from '../lib/teamsystem-bolseq.ts';
import { trialVat } from '../lib/trial.ts';
import { act, base, customer, lastOrder, newOrder, prepare, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';
import type { State } from '../lib/domain.ts';

const VAT = trialVat('9000000077');

/** Market PROVA Bianchi con partita IVA e sede legale (dati inventati). */
function withVat(s: State, code = '8101', name = 'Market PROVA Bianchi', vatNumber = VAT): State {
  const c = customer(s, code);
  return act(s, { type: 'customer.update', customerId: c.id, customer: { code, name, delivery: c.delivery ?? 'noi', vatNumber, legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', addresses: c.addresses.map(a => ({ id: a.id, ...(a.label ? { label: a.label } : {}), address: a.address })) } });
}
/** Un DDT PROVA pronto con due righe (due lotti), con il mezzo nel piano di carico. */
function ddt(extra: Record<string, unknown> = {}): { s: State; draft: BollaDraft } {
  let s = withVat(base());
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]], extra); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: vehicleId(s, 'Furgone PROVA 1'), stop: 1 }] });
  s = prepare(s, a, 2); s = send(s, [a]);
  return { s, draft: bollaDrafts(s, [a], TODAY)[0] };
}
const fields = (rec: BolseqRecord) => BOLSEQ_CAMPI.filter(c => c.rec === rec);
const at = (rec: BolseqRecord, nome: string) => { const c = fields(rec).find(x => x.nome === nome)!; return [c.da, c.a]; };

test('tabella: da 1 a 975 senza sovrapposizioni, buchi solo dove li dice la trascrizione', () => {
  for (const rec of ['TESTA', 'CORPO'] as const) {
    const used = new Array<string | null>(BOLSEQ_LUNGHEZZA + 1).fill(null);
    for (const c of fields(rec)) {
      assert.ok(c.da >= 1 && c.a <= BOLSEQ_LUNGHEZZA && c.a >= c.da, `${rec} ${c.nome}`);
      for (let p = c.da; p <= c.a; p++) { assert.equal(used[p], null, `${rec}: ${used[p]} e ${c.nome} si sovrappongono in ${p}`); used[p] = c.nome; }
    }
    const holes: number[] = []; for (let p = 1; p <= BOLSEQ_LUNGHEZZA; p++) if (!used[p]) holes.push(p);
    const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    assert.deepEqual(holes, rec === 'TESTA' ? [...range(372, 378), ...range(574, 575), ...range(808, 826)] : [], `${rec}: buchi`);
  }
  assert.deepEqual(at('TESTA', 'BS-DATABOLLA'), [189, 194]); assert.deepEqual(at('TESTA', 'BS-PARTIVA'), [121, 131]);
  assert.deepEqual(at('CORPO', 'BS-QUANTITA'), [114, 125]); assert.deepEqual(at('CORPO', 'BS-CODLOTTO'), [918, 942]); assert.deepEqual(at('CORPO', 'BS-DATASCAD'), [968, 975]);
  assert.deepEqual(fields('TESTA').filter(c => /^BS-(SERIEBOLLA|DEP)(-3)?$/.test(c.nome)).map(c => [c.nome, c.da, c.a]), [['BS-SERIEBOLLA', 12, 13], ['BS-DEP', 157, 158], ['BS-SERIEBOLLA-3', 883, 885], ['BS-DEP-3', 886, 888]], 'serie e deposito a 2 e a 3 cifre');
});

test('un DDT PROVA con 2 righe: 3 record di 975 caratteri, CRLF, solo ASCII; parseBolseq ritrova i valori', () => {
  const { draft } = ddt({ customerRef: { number: '4500012345', date: '2026-12-09' } });
  const out = bolseqFile([draft]);
  assert.deepEqual(out.rifiuti, {}); assert.deepEqual(out.inclusi, [draft.id]);
  const rows = out.testo.split('\r\n');
  assert.equal(rows.pop(), '', 'CRLF anche dopo l’ultima riga');
  assert.equal(rows.length, 3);
  for (const r of rows) assert.equal(r.length, 975);
  assert.match(out.testo, /^[\x20-\x7E\r\n]*$/, 'solo ASCII stampabile');
  assert.equal(out.testo.split('\n').length - 1, out.testo.split('\r\n').length - 1, 'nessun LF senza CR');
  const [t, c1, c2] = parseBolseq(out.testo);
  assert.equal(t.rec, 'TESTA'); assert.equal(c1.rec, 'CORPO'); assert.equal(c2.rec, 'CORPO');
  assert.equal(t.campi['BS-TIPO'], '01'); assert.equal(t.campi['BS-NUMBOLLA'], '000000', 'il numero lo dà TeamSystem');
  assert.equal(t.campi['BS-CODCLI'], '00000', 'interruttore spento: 0');
  assert.equal(t.campi['BS-PARTIVA'], VAT);
  assert.equal(t.campi['BS-RAGSOC'], 'Market PROVA Bianchi'); assert.equal(t.campi['BS-INDIRIZZO'], 'Via Legale 3 (prova)');
  assert.equal(t.campi['BS-CAP'], '00100'); assert.equal(t.campi['BS-LOCALITA'], "Citta' di Prova"); assert.equal(t.campi['BS-PROV'], 'RM');
  assert.equal(t.campi['BS-DATABOLLA'], '261211', 'AAMMGG'); assert.equal(t.campi['BS-DATATRA'], '11122026', 'GGMMAAAA');
  assert.equal(t.campi['BS-CAUT'], '01'); assert.equal(t.campi['BS-TOTCOLLI'], '0000000064');
  assert.equal(t.campi['BS-TOTPESO'], '0000000000', 'pesi non noti (D4)');
  assert.equal(t.campi['BS-NUMVSORD'], '', 'OdA di 10 caratteri: solo nel riferimento');
  assert.equal(t.campi['BS-DATAVSORD'], '261209'); assert.equal(t.campi['BS-RIFVSORD'], '4500012345 del 09/12/2026');
  assert.equal(t.campi['BS-NOTE'], BOLSEQ_NOTA_BASE);
  assert.equal(t.campi['BS-SPESEINC'], 'N'); assert.equal(t.campi['BS-SPESEBOLLI'], 'N'); assert.equal(t.campi['BS-TARGA'], 'AB123CD');
  assert.equal(t.campi['BS-DEP'], '00'); assert.equal(t.campi['BS-DEP-3'], '000'); assert.equal(t.campi['BS-SERIEBOLLA-3'], '000');
  assert.deepEqual([c1, c2].map(c => [c.campi['BS-CODART'], c.campi['BS-DESCRIZ'], c.campi['BS-UM'], c.campi['BS-QUANTITA'], c.campi['BS-COLLI'], c.campi['BS-CODLOTTO'], c.campi['BS-DATASCAD'], c.campi['BS-PROG']]), [
    ['00123', 'Cornetto vuoto PROVA', 'CT', '000000000054', '00000054', '261204', '04122027', '0001'],
    ['00124', 'Cornetto albicocca PROVA', 'CT', '000000000010', '00000010', '261206', '06122027', '0002'],
  ]);
  for (const c of [c1, c2]) {
    assert.equal(c.campi['BS-NUMBOLLA'], '000000');
    assert.equal(c.campi['BS-PREZZO'], '00000000000000'); assert.equal(c.campi['BS-IMPORTO'], '000000000000000', 'prezzi a zero');
    assert.equal(c.campi['BS-IVA'], '000'); assert.equal(c.campi['BS-CONTOM'], '00000000');
    assert.equal(c.campi['BS-AGG-MOV'], 'N', 'il magazzino si scarica solo nel gestionale');
  }
  assert.deepEqual(out.avvisi[draft.id], ['La destinazione non va nel file: controllala nel documento aperto in TeamSystem.', 'Numero dell’ordine del cliente oltre 8 caratteri: nel file è solo nel riferimento dell’ordine.']);
  const bytes = bolseqBytes(out.testo);
  assert.equal(bytes.length, 3 * 977); assert.notEqual(bytes[0], 0xef, 'nessun BOM');
});

test('accenti, «°C» e trattini resi in ASCII; un testo lungo si taglia con l’avviso', () => {
  assert.equal(bolseqAscii('Caffè «Più» – conservare a −18 °C · È così'), "Caffe' \"Piu'\" - conservare a -18 C  E' cosi'");
  assert.equal(bolseqAscii('Dell’Orto\u0007 ß'), "Dell'Orto ");
  let s = withVat(base(), '8101', 'Supermercato PROVA della Città di Esempio Società');
  s = act(s, { type: 'carichi.update', settings: { footNotes: 'Prodotto surgelato – conservare a −18 °C o più freddo.' } });
  s = newOrder(s, '8101', [['261204', 5]]); const a = lastOrder(s); s = prepare(s, a);
  const out = bolseqFile(bollaDrafts(s, [a], TODAY), { nota: s.carichi!.footNotes });
  const [t] = parseBolseq(out.testo);
  assert.equal(t.campi['BS-RAGSOC'], 'Supermercato PROVA della Citta\''.slice(0, 32));
  assert.equal(t.campi['BS-NOTE'], 'Prodotto surgelato - conservare a -18', 'tagliata fra due parole, mai dentro un numero');
  const w = Object.values(out.avvisi)[0];
  assert.ok(w.includes(`Ragione sociale tagliata a 32 caratteri: «${t.campi['BS-RAGSOC']}».`), w.join(' | '));
  assert.ok(w.includes('Nota del file (BS-NOTE) tagliata a 37 caratteri: «Prodotto surgelato - conservare a -18».'), w.join(' | '));
});

test('nota del file (BS-NOTE): ogni bozza nel file avvisa quando la nota scritta in Configurazione si taglia; corta, nessun avviso', () => {
  let s = withVat(withVat(base()), '8102', 'Bar PROVA Rossi', trialVat('9000000078'));
  const nota = 'Surgelato: conservare a -18 C. Non ricongelare dopo lo scongelamento.';
  s = act(s, { type: 'carichi.update', settings: { footNotes: nota } });
  s = newOrder(s, '8101', [['261204', 5]]); const a = lastOrder(s); s = prepare(s, a);
  s = newOrder(s, '8102', [['261205', 5]]); const b = lastOrder(s); s = prepare(s, b);
  const drafts = bollaDrafts(s, [a, b], TODAY);
  const out = bolseqFile(drafts, { nota: s.carichi!.footNotes });
  assert.deepEqual(out.inclusi, drafts.map(d => d.id));
  for (const d of drafts) assert.ok(out.avvisi[d.id]?.some(w => w.startsWith('Nota del file (BS-NOTE) tagliata a 37 caratteri: «Surgelato: conservare a -18 C. Non»')), `${d.customer.name}: ${out.avvisi[d.id]?.join(' | ')}`);
  const short = bolseqFile(drafts);
  for (const d of drafts) assert.ok(!(short.avvisi[d.id] ?? []).some(w => w.includes('BS-NOTE')), 'la nota di base sta nei 37 caratteri');
});

test('rifiuti: senza partita IVA, fattura accompagnatoria con tipo 0, riga senza lotto; le altre bozze entrano', () => {
  let s = withVat(base());
  s = newOrder(s, '8102', [['261207', 5]]); const noVat = lastOrder(s); s = prepare(s, noVat);
  s = newOrder(s, '8101', [['261204', 5]]); const fa = lastOrder(s); s = prepare(s, fa); s = send(s, [fa], 'FA');
  s = newOrder(s, '8101', [['261205', 5]], { customerRef: { number: 'ODA1' } }); const ok = lastOrder(s); s = prepare(s, ok);
  const drafts = bollaDrafts(s, [noVat, fa, ok], TODAY);
  const noLot = { ...drafts[2], id: 'senza-lotto', rows: [{ ...drafts[2].rows[0], lot: '', expiry: '' }] };
  const out = bolseqFile([...drafts, noLot]);
  assert.deepEqual(out.rifiuti[drafts[0].id], ['Manca la partita IVA di Bar PROVA Rossi: senza, TeamSystem creerebbe un cliente nuovo. Usa «Copia».']);
  assert.deepEqual(out.rifiuti[drafts[1].id], ['La fattura accompagnatoria nel file non è ancora provata: usa «Copia».']);
  assert.deepEqual(out.rifiuti['senza-lotto'], ['Riga 1 (00123): manca il lotto. Usa «Copia».', 'Riga 1 (00123): manca la scadenza. Usa «Copia».']);
  assert.deepEqual(out.inclusi, [drafts[2].id]);
  assert.equal(parseBolseq(out.testo).length, 2);
  assert.equal(parseBolseq(out.testo)[0].campi['BS-NUMVSORD'], 'ODA1');
  // Con il tipo della fattura accompagnatoria confermato, entra anche lei.
  const fa2 = bolseqFile([drafts[1]], { formato: { ...BOLSEQ_FORMATO, tipoFatturaAccompagnatoria: 2 } });
  assert.deepEqual(fa2.inclusi, [drafts[1].id]); assert.equal(parseBolseq(fa2.testo)[0].campi['BS-TIPO'], '02');
  // Nessuna bozza buona: file vuoto.
  assert.equal(bolseqFile([drafts[0]]).testo, '');
});

test('BS-CODCLI: 0 con l’interruttore spento, il codice con l’interruttore acceso, 0 se il codice non è di sole cifre', () => {
  const { draft } = ddt();
  const codcli = (d: BollaDraft, on: boolean) => parseBolseq(bolseqFile([d], { codiciClienti: on }).testo)[0].campi['BS-CODCLI'];
  assert.equal(codcli(draft, false), '00000');
  assert.equal(codcli(draft, true), '08101');
  const letters = { ...draft, customer: { ...draft.customer, code: 'C0123' } };
  assert.equal(codcli(letters, true), '00000');
  assert.match(bolseqFile([letters], { codiciClienti: true }).avvisi[draft.id].join(' '), /Il codice cliente C0123 non è di sole cifre/);
  assert.equal(codcli({ ...draft, customer: { ...draft.customer, code: '123456' } }, true), '00000', 'più di 5 cifre');
});

test('se cambia BOLSEQ_FORMATO (decimali 3, date AAAAMMGG) il file cambia; quantità con decimali rifiutata', () => {
  const { draft } = ddt();
  const formato = { ...BOLSEQ_FORMATO, decimaliQuantita: 3, data8: 'AAAAMMGG' as const, dataCampi: { 'BS-DATABOLLA': 'GGMMAA' as const }, tipoDdt: 7, causaleTrasporto: 3, deposito: 2, serie: 4, dittaNumero: 1 };
  const [t, c] = parseBolseq(bolseqFile([draft], { formato }).testo);
  assert.equal(c.campi['BS-QUANTITA'], '000000054000');
  assert.equal(c.campi['BS-DATASCAD'], '20271204'); assert.equal(t.campi['BS-DATATRA'], '20261211'); assert.equal(t.campi['BS-DATABOLLA'], '111226');
  assert.equal(t.campi['BS-TIPO'], '07'); assert.equal(c.campi['BS-TIPO'], '07'); assert.equal(t.campi['BS-CAUT'], '03');
  assert.equal(t.campi['BS-DEP-3'], '002'); assert.equal(c.campi['BS-DEPDET'], '02'); assert.equal(c.campi['BS-SERIEBOLLA'], '04'); assert.equal(t.campi['BS-DITTANUM'], '0001');
  const half = { ...draft, rows: [{ ...draft.rows[0], quantity: 2.5 }] };
  assert.deepEqual(bolseqFile([half]).rifiuti[draft.id], ['Riga 1 (00123 lotto 261204): la quantità 2,5 ha decimali che il file non prevede. Usa «Copia».']);
  assert.deepEqual(bolseqFile([{ ...draft, rows: [{ ...draft.rows[0], unit: 'PZ' }] }]).rifiuti[draft.id], ['Riga 1 (00123 lotto 261204): l’unità è PZ, nel file vanno solo cartoni interi. Usa «Copia».']);
  assert.equal(BOLSEQ_FORMATO.nomeFile, 'BOLSEQ.TXT');
});

test('parseBolseq: righe della misura sbagliata o record sconosciuti', () => {
  assert.throws(() => parseBolseq('TESTA\r\n'), /Riga 1: 5 caratteri invece di 975/);
  assert.throws(() => parseBolseq('RIGHE'.padEnd(975, ' ') + '\r\n'), /record «RIGHE» sconosciuto/);
});
