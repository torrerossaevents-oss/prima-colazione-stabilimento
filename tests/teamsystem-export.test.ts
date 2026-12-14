/**
 * TeamSystem Azienda Cloud · scheda con «Copia» e «Copia tutto», CSV generico (uno per uscita e uno per giorno) e nomi dei
 * file (lib/teamsystem-export.ts). Il numero lo dà TeamSystem: il CSV lo lascia vuoto. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { bollaDrafts, FOOT_NOTES_DEFAULT } from '../lib/bolla.ts';
import { bolseqAgainQuestion, bolseqLastText, copiaTutto, ddtCsv, excelText, exportFileName, schedaVoci, TS_CSV_COLONNE, TS_VOCI_ORDINE, uscitaText } from '../lib/teamsystem-export.ts';
import { trialVat } from '../lib/trial.ts';
import { act, base, customer, lastOrder, newOrder, order, prepare, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

function scenario() {
  let s = base();
  const c = customer(s, '8101');
  s = act(s, { type: 'customer.update', customerId: c.id, customer: { code: '8101', name: '=Market PROVA; Bianchi', delivery: 'noi', vatNumber: trialVat('9000000077'), legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', addresses: c.addresses.map(a => ({ id: a.id, ...(a.label ? { label: a.label } : {}), address: a.address })) } });
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]], { customerRef: { number: '4500012345', date: '2026-12-09' } }); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: vehicleId(s, 'Furgone PROVA 1'), stop: 1 }] });
  s = prepare(s, a, 2); s = send(s, [a]);
  s = newOrder(s, '8103', [['261207', 5]]); const r = lastOrder(s); s = prepare(s, r);
  return { s, a, r, drafts: bollaDrafts(s, [a, r], TODAY) };
}

test('scheda: voci nell’ordine della costante, con i dati del DDT e della fattura accompagnatoria per chi ritira', () => {
  const { s, a, drafts: [d, f] } = scenario();
  const v = schedaVoci(d);
  assert.deepEqual(v.map(x => x.key), TS_VOCI_ORDINE);
  const val = Object.fromEntries(v.map(x => [x.key, x.value]));
  assert.equal(val.tipo, 'DDT'); assert.equal(val.codiceCliente, '8101'); assert.equal(val.partitaIva, trialVat('9000000077'));
  assert.equal(val.sede, 'Via Legale 3 (prova), 00100 Città di Prova, RM');
  assert.equal(val.destinazione, 'Via di Prova 9 (prova)'); assert.equal(val.causale, 'Vendita'); assert.equal(val.porto, 'Franco');
  assert.equal(val.trasporto, 'Mittente'); assert.equal(val.vettore, 'Mittente – Furgone PROVA 1 · AB123CD');
  assert.equal(val.dataTrasporto, '11/12/2026'); assert.equal(val.aspetto, 'Cartoni su 2 pedane EPAL'); assert.equal(val.colli, '64');
  assert.equal(val.epal, '2 da consegnare (le rese si contano alla consegna)');
  assert.equal(val.oda, '4500012345 del 09/12/2026');
  assert.equal(val.annotazioni, `${FOOT_NOTES_DEFAULT} Vs. ordine n. 4500012345 del 09/12/2026.`);
  const fv = Object.fromEntries(schedaVoci(f).map(x => [x.key, x.value]));
  assert.equal(fv.tipo, 'Fattura accompagnatoria'); assert.equal(fv.trasporto, 'Destinatario'); assert.equal(fv.destinazione, 'Ritira il cliente');
  assert.equal(fv.partitaIva, '', 'manca: niente da copiare'); assert.equal(fv.porto, 'Franco partenza'); assert.equal(fv.vettore, 'Destinatario');
  assert.equal(uscitaText(d), `ORDINE ${a.slice(0, 8).toUpperCase()} · USCITA 1 · FOGLIO ${d.sheetCode}`);
  assert.equal(d.ref, order(s, a).ts!.ref);
});

test('«Copia tutto»: testo ordinato, solo le voci con un valore, poi le righe con lotto e TMC', () => {
  const { drafts: [d, f] } = scenario();
  const text = copiaTutto(d);
  const lines = text.split('\n');
  assert.equal(lines[0], 'Tipo di documento: DDT');
  assert.equal(lines[1], 'Codice cliente: 8101');
  assert.ok(lines.includes('Righe (2):'));
  assert.equal(lines.at(-2), '1. Codice articolo 00123 · Descrizione Cornetto vuoto PROVA · Quantità 54 CRT · Lotto 261204 · TMC 04/12/2027');
  assert.equal(lines.at(-1), '2. Codice articolo 00124 · Descrizione Cornetto albicocca PROVA · Quantità 10 CRT · Lotto 261206 · TMC 06/12/2027');
  assert.ok(!copiaTutto(f).includes('Partita IVA:'), 'senza partita IVA la voce non c’è');
});

test('CSV: intestazione esatta, «;» e CRLF, BOM, numero e data vuoti, magazzino N, rif_gestionale in fondo, formule disinnescate', () => {
  const { drafts } = scenario();
  const csv = ddtCsv(drafts);
  assert.ok(csv.startsWith('﻿'));
  assert.ok(csv.endsWith('\r\n')); assert.ok(!/[^\r]\n/.test(csv), 'solo CRLF');
  const rows = csv.slice(1).split('\r\n'); rows.pop();
  assert.equal(rows[0], 'id_uscita;rif_uscita;tipo_documento;numero_documento;data_documento;causale_trasporto;codice_cliente;cod_secondario;ragione_sociale;partita_iva;codice_fiscale;sede_indirizzo;sede_cap;sede_comune;sede_provincia;destinazione_nome;destinazione_indirizzo;trasporto_a_cura;aspetto_beni;colli;pedane;epal_a_rendere;peso_lordo_kg;note_documento;riga;codice_articolo;descrizione;um;quantita;cartoni;lotto;scadenza;movimenta_magazzino;porto;vettore;data_trasporto;rif_ordine_cliente;data_ordine_cliente;rif_gestionale');
  assert.equal(TS_CSV_COLONNE.at(-1), 'rif_gestionale');
  assert.equal(rows.length, 1 + 2 + 1, 'una riga per riga del documento');
  const first = rows[1].split(';');
  const col = (name: string) => TS_CSV_COLONNE.indexOf(name as (typeof TS_CSV_COLONNE)[number]);
  assert.equal(rows[1].includes('"\'=Market PROVA; Bianchi"'), true, 'testo con ; tra virgolette, formula disinnescata');
  // Il nome con «;» sposta le colonne dello split semplice: si controllano i campi dopo il nome sulla riga del ritiro.
  const pick = rows[3].split(';');
  assert.equal(pick[col('tipo_documento')], 'Fattura accompagnatoria');
  assert.equal(pick[col('numero_documento')], ''); assert.equal(pick[col('data_documento')], '');
  assert.equal(pick[col('movimenta_magazzino')], 'N'); assert.equal(pick[col('trasporto_a_cura')], 'Destinatario');
  assert.equal(pick[col('scadenza')], '2027-12-07'); assert.equal(pick[col('rif_gestionale')], drafts[1].ref);
  assert.equal(first[0], drafts[0].id);
});

test('CSV: lotto e codice articolo con «=», «+», «-» o «@» in testa diventano testo; i numeri e i codici del gestionale no', () => {
  const { drafts: [d, f] } = scenario();
  const bad = { ...f, rows: f.rows.map(r => ({ ...r, code: '+CRT PROVA', lot: '=1+1' })) };
  const rows = ddtCsv([bad]).slice(1).split('\r\n'); rows.pop();
  const cells = rows[1].split(';');
  const col = (name: string) => TS_CSV_COLONNE.indexOf(name as (typeof TS_CSV_COLONNE)[number]);
  assert.equal(cells[col('codice_articolo')], "'+CRT PROVA"); assert.equal(cells[col('lotto')], "'=1+1");
  assert.equal(cells[col('colli')], String(bad.pieces)); assert.equal(cells[col('codice_cliente')], '8103');
  assert.ok(!ddtCsv([d]).split('\r\n')[1].includes(";'2612"), 'un lotto normale resta com’è');
  for (const [inp, out] of [['=SOMMA(A1)', "'=SOMMA(A1)"], ['+39', "'+39"], ['-3', "'-3"], ['@x', "'@x"], ['Bar PROVA', 'Bar PROVA'], ['', '']]) assert.equal(excelText(inp), out);
});

test('nomi dei file: CSV per uscita e per giorno, con PROVA in prova', () => {
  const { drafts: [d, f] } = scenario();
  assert.equal(exportFileName({ draft: d }), 'prima-colazione-ddt-2026-12-11-8101-U1.csv');
  assert.equal(exportFileName({ draft: f }, true), 'prima-colazione-PROVA-ddt-2026-12-11-8103-U1.csv');
  assert.equal(exportFileName({ day: TODAY }), 'prima-colazione-ddt-2026-12-11.csv');
  assert.equal(exportFileName({ day: TODAY }, true), 'prima-colazione-PROVA-ddt-2026-12-11.csv');
  assert.equal(exportFileName({ draft: { ...d, customer: { known: false, name: 'Occasionale PROVA' } } }), 'prima-colazione-ddt-2026-12-11-senza-codice-U1.csv');
});

test('giro 1, punto 16: segno «file già scaricato» e domanda prima di riscaricarlo', () => {
  assert.equal(bolseqLastText(null), '');
  assert.equal(bolseqLastText('2026-12-11T09:32:00.000Z'), 'Ultimo file BOLSEQ.TXT scaricato il 11/12/2026 alle 10:32.');
  assert.equal(bolseqAgainQuestion('2026-12-11T09:32:00.000Z'), 'Hai già scaricato un file BOLSEQ.TXT il 11/12/2026 alle 10:32. Se non l’hai ancora importato in TeamSystem, importa prima quello: il file nuovo contiene solo le bozze scelte adesso. Scaricare il file nuovo?');
});
