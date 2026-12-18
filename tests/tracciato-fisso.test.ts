/**
 * Motore dei tracciati a lunghezza fissa (lib/tracciato-fisso.ts), pezzo F11 del flusso completo: composizione di un
 * record (testi a sinistra con spazi, numeri e date a destra con zeri, buchi a spazi), numeri con decimali a virgola
 * virtuale e segno, date AAMMGG/AAAAMMGG/GGMMAA/GGMMAAAA, rilettura uguale, controllo della tabella.
 * Tabella piccola inventata qui: il tracciato vero (ORDSEQ) si prova in tests/teamsystem-ordseq.test.ts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { componiRecord, controllaTracciato, dataFissa, leggiData, leggiFile, leggiNumero, numeroFisso, type Campo } from '../lib/tracciato-fisso.ts';

/** 40 caratteri: TESTA con un buco a 31-32, CORPO con segno dopo e prima. */
const CAMPI: Campo[] = [
  { rec: 'TESTA', chiave: 'TIPO RECORD', nome: 'TIPO RECORD', da: 1, a: 5, tipo: 'A', obbligo: 'O' },
  { rec: 'TESTA', chiave: 'NOME', nome: 'NOME', da: 6, a: 15, tipo: 'A', obbligo: 'O', all: 'S' },
  { rec: 'TESTA', chiave: 'CODICE', nome: 'CODICE', da: 16, a: 20, tipo: 'N', obbligo: 'O', segno: 'N', dec: 0 },
  { rec: 'TESTA', chiave: 'DATA', nome: 'DATA', da: 21, a: 26, tipo: 'D', obbligo: 'O', all: 'A', dec: 6 },
  { rec: 'TESTA', chiave: 'SERIE', nome: 'SERIE', da: 27, a: 28, tipo: 'N', obbligo: 'O', segno: 'N', dec: 0 },
  { rec: 'TESTA', chiave: 'SERIE-2', nome: 'SERIE', da: 29, a: 30, tipo: 'N', obbligo: 'O', segno: 'N', dec: 0 },
  { rec: 'TESTA', chiave: 'FLAG', nome: 'FLAG', da: 33, a: 33, tipo: 'A', obbligo: 'F', all: 'D' },
  { rec: 'TESTA', chiave: 'FILLER', nome: 'FILLER', da: 34, a: 40, tipo: 'A', obbligo: 'O', all: 'S' },
  { rec: 'CORPO', chiave: 'TIPO RECORD', nome: 'TIPO RECORD', da: 1, a: 5, tipo: 'A', obbligo: 'O' },
  { rec: 'CORPO', chiave: 'QTA', nome: 'QTA', da: 6, a: 13, tipo: 'N', obbligo: 'O', segno: 'D', dec: 3, virgola: 'V' },
  { rec: 'CORPO', chiave: 'SALDO', nome: 'SALDO', da: 14, a: 19, tipo: 'N', obbligo: 'F', segno: 'P', dec: 2, virgola: 'V' },
  { rec: 'CORPO', chiave: 'SCAD', nome: 'SCAD', da: 20, a: 27, tipo: 'D', obbligo: 'F', all: 'A', dec: 8 },
  { rec: 'CORPO', chiave: 'GIORNO', nome: 'GIORNO', da: 28, a: 33, tipo: 'D', obbligo: 'F', all: 'G', dec: 6 },
  { rec: 'CORPO', chiave: 'GIORNO8', nome: 'GIORNO8', da: 34, a: 40, tipo: 'D', obbligo: 'F', all: 'G', dec: 8 },
];
const LUNG = 40;
const campo = (rec: string, chiave: string) => CAMPI.find(c => c.rec === rec && c.chiave === chiave)!;

test('tabella: controllaTracciato trova sovrapposizioni, campi fuori misura e chiavi doppie', () => {
  // GIORNO8 è da 7 caratteri ma dice 8 cifre: errore di forma.
  assert.deepEqual(controllaTracciato(CAMPI, LUNG), ['CORPO GIORNO8: data a 8 cifre in 7 caratteri']);
  const giusti = CAMPI.map(c => c.chiave === 'GIORNO8' ? { ...c, dec: 6, a: 39 } : c);
  assert.deepEqual(controllaTracciato(giusti, LUNG), []);
  const rotti: Campo[] = [...giusti, { rec: 'TESTA', chiave: 'NOME', nome: 'NOME', da: 15, a: 41, tipo: 'A', obbligo: 'F' }];
  assert.deepEqual(controllaTracciato(rotti, LUNG), [
    'TESTA NOME: fuori dal record (15-41 su 40)',
    'TESTA NOME: chiave doppia',
    'TESTA: NOME e NOME si sovrappongono in 15',
  ]);
});

test('componiRecord: testi a sinistra con spazi, numeri e date a destra con zeri, buchi a spazi, tipo record scritto da solo', () => {
  const r = componiRecord(CAMPI, LUNG, 'TESTA', { NOME: 'PROVA', CODICE: '81', DATA: '261211', SERIE: '1', 'SERIE-2': '2', FLAG: 'S' });
  assert.equal(r.length, LUNG);
  assert.equal(r, 'TESTAPROVA     00081261211' + '01' + '02' + '  ' + 'S' + '       ');
  // Campi non scritti: zeri (N, D) o spazi (A).
  assert.equal(componiRecord(CAMPI, LUNG, 'TESTA', {}), 'TESTA          00000000000' + '0000' + '   ' + '       ');
});

test('componiRecord: errore su campo sconosciuto, troppo lungo, testo non ASCII, cifre non valide, data incompleta', () => {
  assert.throws(() => componiRecord(CAMPI, LUNG, 'TESTA', { NIENTE: '1' }), /TESTA: campo sconosciuto NIENTE/);
  assert.throws(() => componiRecord(CAMPI, LUNG, 'TESTA', { NOME: 'PROVA PROVA1' }), /TESTA: NOME vuole al massimo 10 caratteri/);
  assert.throws(() => componiRecord(CAMPI, LUNG, 'TESTA', { NOME: 'Città' }), /TESTA: NOME ha caratteri non ASCII/);
  assert.throws(() => componiRecord(CAMPI, LUNG, 'TESTA', { CODICE: '123456' }), /TESTA: CODICE vuole al massimo 5 cifre/);
  assert.throws(() => componiRecord(CAMPI, LUNG, 'TESTA', { CODICE: '-1' }), /TESTA: CODICE vuole al massimo 5 cifre/);
  assert.throws(() => componiRecord(CAMPI, LUNG, 'TESTA', { DATA: '2612' }), /TESTA: DATA vuole una data di 6 cifre/);
  assert.throws(() => componiRecord(CAMPI, LUNG, 'NIENTE', {}), /record NIENTE sconosciuto/);
  // Il segno è ammesso solo dove la tabella lo prevede, e solo dalla sua parte.
  assert.throws(() => componiRecord(CAMPI, LUNG, 'CORPO', { QTA: '+5' }), /CORPO: QTA vuole al massimo 8 cifre/);
  assert.throws(() => componiRecord(CAMPI, LUNG, 'CORPO', { SALDO: '5-' }), /CORPO: SALDO vuole al massimo 6 cifre/);
});

test('numeroFisso: virgola virtuale, segno dopo o prima; negativo o con decimali in più = null', () => {
  const qta = campo('CORPO', 'QTA'); const saldo = campo('CORPO', 'SALDO'); const codice = campo('TESTA', 'CODICE');
  assert.equal(numeroFisso(54, qta), '00054000', '3 decimali, segno non scritto (cifre)');
  assert.equal(numeroFisso(54, qta, 'piu'), '0054000+', 'segno dopo: «+» in fondo');
  assert.equal(numeroFisso(1.5, saldo, 'piu'), '+00150', 'segno prima: «+» in testa');
  assert.equal(numeroFisso(0.125, qta), '00000125');
  assert.equal(numeroFisso(81, codice), '00081');
  assert.equal(numeroFisso(81, codice, 'piu'), '00081', 'campo senza segno: niente «+»');
  assert.equal(numeroFisso(-1, qta), null);
  assert.equal(numeroFisso(1.0001, qta), null, 'decimali in più');
  assert.equal(numeroFisso(100000, qta), null, 'non sta in 8 cifre');
  assert.equal(numeroFisso(Number.NaN, qta), null);
  assert.equal(numeroFisso(0.1 + 0.2, saldo), '000030', 'arrotondamento binario innocuo');
  // Il numero scritto si rilegge uguale.
  for (const [v, c, s] of [[54, qta, 'cifre'], [54, qta, 'piu'], [1.5, saldo, 'piu'], [0.125, qta, 'cifre']] as const)
    assert.equal(leggiNumero(numeroFisso(v, c, s)!, c), v);
});

test('dataFissa: A = anno prima (6 o 8 cifre), G = giorno prima; la data si rilegge uguale', () => {
  assert.equal(dataFissa('2026-12-11', campo('TESTA', 'DATA')), '261211');
  assert.equal(dataFissa('2027-12-04', campo('CORPO', 'SCAD')), '20271204');
  assert.equal(dataFissa('2026-12-11', campo('CORPO', 'GIORNO')), '111226');
  assert.equal(dataFissa('2026-12-11', { ...campo('CORPO', 'GIORNO8'), dec: 8, a: 41 }), '11122026');
  assert.throws(() => dataFissa('11/12/2026', campo('TESTA', 'DATA')), /data non valida/);
  assert.throws(() => dataFissa('2026-02-30', campo('TESTA', 'DATA')), /data non valida/);
  assert.throws(() => dataFissa('2026-12-11', campo('TESTA', 'NOME')), /NOME non è una data/);
  assert.equal(leggiData('261211', campo('TESTA', 'DATA')), '2026-12-11');
  assert.equal(leggiData('20271204', campo('CORPO', 'SCAD')), '2027-12-04');
  assert.equal(leggiData('111226', campo('CORPO', 'GIORNO')), '2026-12-11');
  assert.equal(leggiData('000000', campo('TESTA', 'DATA')), undefined, 'zeri = data vuota');
});

test('leggiFile: righe CRLF, record riconosciuto dal tipo, testi senza spazi a destra, FILLER non riportato', () => {
  const t = componiRecord(CAMPI, LUNG, 'TESTA', { NOME: 'PROVA', CODICE: '00081', DATA: '261211', SERIE: '01', 'SERIE-2': '02', FLAG: 'S' });
  const c = componiRecord(CAMPI, LUNG, 'CORPO', { QTA: numeroFisso(54, campo('CORPO', 'QTA'))!, SCAD: '20271204' });
  const letti = leggiFile(CAMPI, LUNG, `${t}\r\n${c}\r\n`);
  assert.deepEqual(letti.map(l => l.rec), ['TESTA', 'CORPO']);
  assert.deepEqual(letti[0].valori, { 'TIPO RECORD': 'TESTA', NOME: 'PROVA', CODICE: '00081', DATA: '261211', SERIE: '01', 'SERIE-2': '02', FLAG: 'S' });
  assert.equal(letti[1].valori.QTA, '00054000'); assert.equal(letti[1].valori.SCAD, '20271204'); assert.equal(letti[1].valori.GIORNO, '000000');
  assert.throws(() => leggiFile(CAMPI, LUNG, `${t.slice(1)}\r\n`), /Riga 1: 39 caratteri invece di 40/);
  assert.throws(() => leggiFile(CAMPI, LUNG, `RIGHE${t.slice(5)}\r\n`), /Riga 1: record «RIGHE» sconosciuto/);
  assert.throws(() => leggiFile(CAMPI, LUNG, `${t}\n`), /Riga 1: 41 caratteri invece di 40/, 'solo LF: la riga si porta dietro il ritorno mancante');
});
