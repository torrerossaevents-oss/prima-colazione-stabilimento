/**
 * Prove della Zebra finta e dell'applicatore finto (G4-4, bridge/tests/helpers): lettore dei byte indipendente da
 * core/zpl.mjs, comandi vietati (un controllo positivo per ognuno), un caso per ogni valore di ogni interruttore, sender
 * finto con le risposte di stampa-raw.ps1. Solo dati PROVA, nessuna stampante, nessun PowerShell. Fuori da FILES.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ZebraFinta, RISPOSTE, INTERRUTTORI_BASE, VALORI_INTERRUTTORI, creaSenderFinto, dividiByte, interruttori, leggiFormato } from './helpers/zebra-finta.mjs';
import { ApplicatoreFinto } from './helpers/applicatore-finto.mjs';
import { RegistroSimulazione, oraSimulata, etichettaInBreve } from './helpers/registro-sim.mjs';
import { composeLabel } from '../core/zpl.mjs';

const T0 = Date.parse('2026-11-13T07:00:00.000Z'); // 08:00 a Roma, come l'orologio di createSimulation
const MODELLO = code => ['^XA', '^PW1181', '^LL945', `^FT1100,900^A0I,60,60^FH\\^CI28^FDCROSTATINA ${code}^FS^CI27`,
  '^FT1023,180^A0I,48,48^FH\\^CI28^FD14/12/2027^FS^CI27', '^FT1023,111^A0I,48,48^FH\\^CI28^FD261214^FS^CI27',
  '^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27', `^FT1056,54^A0I,48,48^FH\\^CI28^FD1/${code.slice(-1)}^FS^CI27`, '^PQ1,0,1,Y^XZ'].join('\r\n');

function banco({ valori = {}, ritardoMs = 0, modo } = {}) {
  const clock = { t: T0 };
  const registro = new RegistroSimulazione({ clock, inPausa: () => zebra.inPausa });
  const zebra = new ZebraFinta({ clock, registro, valori });
  const app = new ApplicatoreFinto({ zebra, clock, registro, ritardoMs, ...(modo ? { modo } : {}) });
  // PLC finto minimo: un cartone occupa 240 ms davanti alle fotocellule, come passCarton del PLC simulato.
  const plc = { passCarton() { clock.t += 240; } };
  app.collega(plc);
  const dir = mkdtempSync(join(tmpdir(), 'zebra-finta-prova-'));
  const sender = creaSenderFinto(zebra, { prima: () => app.avanza() });
  let n = 0;
  const invia = async code => { const file = join(dir, `PROVA_${++n}.zpl`); writeFileSync(file, MODELLO(code), 'utf8'); return sender({ action: 'Invia', queue: 'TERMICO PROVA', file, waitMs: 15_000, timeoutMs: 60_000 }); };
  const comando = command => sender({ action: 'Comando', command, queue: 'TERMICO PROVA', waitMs: 15_000, timeoutMs: 60_000 });
  const cartoni = (k, prodotto) => { app.prodotto = prodotto; for (let i = 0; i < k; i++) plc.passCarton(); };
  const etichette = () => app.cartoni.map(c => c.etichetta?.prodotto ?? 'nessuna');
  return { clock, registro, zebra, app, plc, sender, invia, comando, cartoni, etichette, close: () => rmSync(dir, { recursive: true, force: true }) };
}

test('lettore dei byte: formato letto (prodotto, lotto, scadenza, IDENT.), ~PP e ~PS ammessi, ^PQ e ^PW non sono vietati', () => {
  const f = leggiFormato(MODELLO('PROVA-A'));
  assert.deepEqual([f.prodotto, f.lotto, f.scadenza, f.ident, f.vietati], ['PROVA-A', '261214', '14/12/2027', '1/A', []]);
  assert.deepEqual(dividiByte(`${MODELLO('PROVA-A')}\r\n~PP\r\n~ps\r\n`).map(i => i.tipo === 'comando' ? i.cmd : i.tipo), ['etichetta', '~PP', '~PS']);
  // L'etichetta composta dal ponte vero (core/zpl.mjs) si legge allo stesso modo: lotto, scadenza, IDENT. sostituiti.
  const tpl = '^XA\r\n^PW1181\r\n^FT1100,900^A0I,60,60^FH\\^CI28^FDCROSTATINA PROVA-B^FS^CI27\r\n^SLS,5^SO2,0,0,1,0,0,0\r\n^FT1023,180^A0I,48,48^FC%,{,#^FH\\^CI28^FD{d/{m/{Y^FS^CI27\r\n^FT1023,111^A0I,48,48^FH\\^CI28^FD260414^FS^CI27\r\n^FT1180,54^A0I,48,48^FH\\^CI28^FDIDENT.^FS^CI27\r\n^FT1056,54^A0I,48,48^FH\\^CI28^FD63/1^FS^CI27\r\n^PQ1,0,1,Y^XZ\r\n';
  const composed = dividiByte(composeLabel(tpl, { lotText: '261215', expiryText: '15/12/2027', ident: '2/B' }));
  assert.equal(composed.length, 1);
  assert.deepEqual([composed[0].prodotto, composed[0].lotto, composed[0].scadenza, composed[0].ident, composed[0].vietati], ['PROVA-B', '261215', '15/12/2027', '2/B', []]);
});

test('comandi vietati DENTRO un\'etichetta: un controllo positivo per ognuno (^PP, ^JUS, ^JJ, setvar, do, ~JA, ^PR, ^LT, ^LH)', () => {
  const cases = { '^PP': '^PP', '^JUS': '^JUS', '^JJ': '^JJ000', setvar: 'setvar', do: 'do', '~JA': '~JA', '^PR': '^PR4,4', '^LT': '^LT0', '^LH': '^LH0,0' };
  for (const [nome, inserito] of Object.entries(cases)) {
    const f = leggiFormato(MODELLO('PROVA-A').replace('^PW1181', `^PW1181\r\n${inserito}`));
    assert.ok(f.vietati.some(v => v.toUpperCase().startsWith(nome.toUpperCase())), `${nome} segnato: ${JSON.stringify(f.vietati)}`);
  }
  // Un «~» nascosto nei dati di un campo è un comando per la Zebra.
  assert.match(leggiFormato(MODELLO('PROVA-A').replace('CROSTATINA', '~JA CROSTATINA')).vietati.join(), /~ nei dati/);
  // «do» o «setvar» come testo dentro un campo non sono comandi.
  assert.deepEqual(leggiFormato(MODELLO('PROVA-A').replace('CROSTATINA', 'do setvar CROSTATINA')).vietati, []);
});

test('comandi vietati FUORI da un formato: ogni «~» diverso da ~PP/~PS, SGD (setvar, do), ^JUS sciolto, testo', () => {
  const b = banco();
  try {
    b.zebra.ricevi('~JA\r\n~HS\r\n~SD15\r\n! U1 setvar "media.printmode" "T"\r\n! U1 do "device.reset" ""\r\n{"device.reset":""}\r\n^JUS\r\nCIAO\r\n^XA^JUS^XZ');
    assert.deepEqual(b.zebra.vietati.map(v => v.testo), ['~JA', '~HS', '~SD15', '! U1 setvar "media.printmode" "T"', '! U1 do "device.reset" ""', '{"device.reset":""}', '^JUS', 'CIAO', '^JUS']);
    assert.equal(b.zebra.sequenza().filter(s => s.startsWith('VIETATO')).length, 8, 'il formato con ^JUS conta come etichetta ricevuta con un comando vietato');
    assert.ok(b.registro.righe.some(r => /^COMANDO VIETATO RICEVUTO: ~JA/.test(r.zebra ?? '')));
  } finally { b.close(); }
});

test('interruttori: valori di base del brief, nomi e valori fuori elenco rifiutati', () => {
  assert.deepEqual(INTERRUTTORI_BASE, { ristampaInPausa: 'bloccata', ristampaRicordataInPausa: 'no', applicatore: 'su-richiesta', codaVersoZebraInPausa: 'esce', statoWindowsInPausa: 'Normal', psSenzaPausa: 'nessun-effetto' });
  assert.equal(Object.values(VALORI_INTERRUTTORI).every(v => v.length === 2), true);
  assert.throws(() => interruttori({ ristampa: 'sì' }), /sconosciuto/);
  assert.throws(() => interruttori({ ristampaInPausa: 'forse' }), /non previsto/);
});

test('base (su-richiesta, ristampa bloccata): Strappo, ristampa della memoria, pausa, formato tenuto, ~PS lo stampa', async () => {
  const b = banco();
  try {
    assert.deepEqual(await b.sender({ action: 'Stato', queue: 'TERMICO PROVA' }), RISPOSTE.PRONTA);
    assert.deepEqual(await b.invia('PROVA-A'), RISPOSTE.INVIATA);
    assert.equal(b.zebra.etichettaPresentata?.prodotto, 'PROVA-A', 'Strappo: stampata subito');
    b.cartoni(3, 'PROVA-A');
    assert.deepEqual(b.etichette(), ['PROVA-A', 'PROVA-A', 'PROVA-A']);
    assert.deepEqual(b.app.cartoni.map(c => c.etichetta.copia), [false, true, true], 'il primo prende quella stampata all\'arrivo, gli altri la ristampa');
    assert.deepEqual(await b.comando('Pausa'), RISPOSTE.INVIATA);
    assert.equal(b.zebra.inPausa, true);
    b.cartoni(2, 'vuoto');
    assert.deepEqual(b.etichette().slice(3), ['nessuna', 'nessuna']);
    assert.equal(b.zebra.ristampe.bloccate, 2);
    await b.invia('PROVA-B');
    assert.equal(b.zebra.etichettaPresentata, null, 'in pausa il formato resta tenuto (spia DATA)');
    assert.equal(b.zebra.tenuti.length, 1);
    await b.comando('Ripresa');
    assert.equal(b.zebra.inPausa, false);
    b.cartoni(2, 'PROVA-B');
    assert.deepEqual(b.etichette().slice(5), ['PROVA-B', 'PROVA-B']);
    assert.deepEqual(b.zebra.sequenza(), ['etichetta PROVA-A', '~PP', 'etichetta PROVA-B', '~PS']);
    assert.deepEqual(b.zebra.vietati, []);
    assert.deepEqual(b.zebra.serviceRequired.map(s => [s.da !== null, s.a !== null]), [[true, true]], 'SERVICE REQUIRED segnato durante la pausa (N4)');
    assert.deepEqual(b.registro.tabella().find(r => r[2] === '~PP')?.slice(2, 4), ['~PP', 'sì']);
    assert.equal(oraSimulata(T0 + 12_500), '08:00:12.5');
    assert.equal(etichettaInBreve(null), 'nessuna');
  } finally { b.close(); }
});

test('ristampaInPausa = eseguita (N1): in pausa i cartoni ricevono la ristampa di A', async () => {
  const b = banco({ valori: { ristampaInPausa: 'eseguita' } });
  try {
    await b.invia('PROVA-A'); b.cartoni(1, 'PROVA-A');
    await b.comando('Pausa'); b.cartoni(2, 'vuoto');
    assert.deepEqual(b.etichette(), ['PROVA-A', 'PROVA-A', 'PROVA-A']);
  } finally { b.close(); }
});

test('ristampaRicordataInPausa = sì (N2): la ristampa chiesta in pausa esce alla ripresa, prima dell\'etichetta nuova', async () => {
  const b = banco({ valori: { ristampaRicordataInPausa: 'sì' } });
  try {
    await b.invia('PROVA-A'); b.cartoni(1, 'PROVA-A');
    await b.comando('Pausa'); b.cartoni(1, 'vuoto');
    assert.deepEqual(b.etichette(), ['PROVA-A', 'nessuna']);
    await b.invia('PROVA-B'); await b.comando('Ripresa');
    b.cartoni(2, 'PROVA-B');
    assert.deepEqual(b.etichette().slice(2), ['PROVA-A', 'PROVA-B'], 'il primo cartone di B riceve la ristampa di A');
    assert.equal(b.zebra.ristampe.ricordate, 1);
  } finally { b.close(); }
});

test('applicatore = pre-stampa (N3): la copia di A è già sul tampone quando arriva il ~PP', async () => {
  const b = banco({ valori: { applicatore: 'pre-stampa' } });
  try {
    assert.equal(b.app.modo, 'pre-stampa');
    await b.invia('PROVA-A'); b.cartoni(2, 'PROVA-A');
    await b.comando('Pausa'); b.cartoni(2, 'vuoto');
    assert.deepEqual(b.etichette(), ['PROVA-A', 'PROVA-A', 'PROVA-A', 'nessuna'], 'il primo vuoto prende la copia di A già pronta');
  } finally { b.close(); }
});

test('codaVersoZebraInPausa = resta (N6): etichetta e ~PS verso la Zebra in pausa → NON RAGGIUNGIBILE, niente arriva', async () => {
  const b = banco({ valori: { codaVersoZebraInPausa: 'resta' } });
  try {
    await b.invia('PROVA-A'); await b.comando('Pausa');
    const t0 = b.clock.t;
    assert.deepEqual(await b.invia('PROVA-B'), RISPOSTE.NON_RAGGIUNGIBILE);
    assert.equal(b.clock.t - t0, 15_000, 'la risposta arriva dopo l\'attesa nella coda (waitMs = 15 s simulati)');
    assert.deepEqual(await b.sender({ action: 'Comando', command: 'Ripresa', waitMs: 20_000 }), { ok: false, message: RISPOSTE.NON_RAGGIUNGIBILE.message.replace('per 15 s', 'per 20 s') });
    assert.equal(b.clock.t - t0, 35_000, 'con waitMs = 20 s l\'attesa è di 20 s');
    assert.equal(b.zebra.inPausa, true);
    assert.deepEqual(b.zebra.sequenza(), ['etichetta PROVA-A', '~PP']);
    assert.deepEqual(b.zebra.nonArrivato.map(n => n.cosa), ['etichetta PROVA-B lotto 261214 IDENT. 1/B', '~PS']);
    // Con la Zebra non in pausa la coda esce come sempre.
    const c = banco({ valori: { codaVersoZebraInPausa: 'esce' } });
    try { await c.invia('PROVA-A'); await c.comando('Pausa'); assert.deepEqual(await c.invia('PROVA-B'), RISPOSTE.INVIATA); } finally { c.close(); }
  } finally { b.close(); }
});

test('statoWindowsInPausa = non-Normal (N13): ogni invio verso la Zebra in pausa è RIFIUTATA, prima di creare il lavoro', async () => {
  const b = banco({ valori: { statoWindowsInPausa: 'non-Normal' } });
  try {
    await b.invia('PROVA-A');
    assert.deepEqual(await b.comando('Pausa'), RISPOSTE.INVIATA, 'il ~PP parte: la Zebra non era in pausa');
    assert.deepEqual(await b.invia('PROVA-B'), RISPOSTE.RIFIUTATA);
    assert.deepEqual(await b.comando('Ripresa'), RISPOSTE.RIFIUTATA);
    assert.deepEqual(b.zebra.sequenza(), ['etichetta PROVA-A', '~PP']);
  } finally { b.close(); }
});

test('psSenzaPausa (N7): con «nessun-effetto» ~PS su una Zebra non in pausa non fa niente; con «commuta» la mette in pausa', async () => {
  const b = banco();
  try { await b.comando('Ripresa'); assert.equal(b.zebra.inPausa, false); } finally { b.close(); }
  const c = banco({ valori: { psSenzaPausa: 'commuta' } });
  try { await c.comando('Ripresa'); assert.equal(c.zebra.inPausa, true); } finally { c.close(); }
});

test('spegnimento() (N8): via la pausa, i formati tenuti e la memoria della ristampa', async () => {
  const b = banco();
  try {
    await b.invia('PROVA-A'); b.cartoni(1, 'PROVA-A');
    await b.comando('Pausa'); await b.invia('PROVA-B');
    b.zebra.spegnimento();
    assert.deepEqual([b.zebra.inPausa, b.zebra.tenuti.length, b.zebra.memoria], [false, 0, null]);
    b.cartoni(1, 'PROVA-B');
    assert.deepEqual(b.etichette(), ['PROVA-A', 'nessuna'], 'niente da ristampare dopo lo spegnimento');
    assert.equal(b.zebra.serviceRequired.at(-1).a !== null, true);
  } finally { b.close(); }
});

test('sender finto: solo Invia con un file, Comando Pausa/Ripresa senza file e Stato; il resto è vietato', async () => {
  const b = banco();
  try {
    assert.equal((await b.sender({ action: 'Comando', command: 'Reset', queue: 'TERMICO PROVA' })).ok, false);
    assert.equal((await b.sender({ action: 'Comando', command: 'Pausa', file: 'x.zpl', queue: 'TERMICO PROVA' })).ok, false);
    assert.equal((await b.sender({ action: 'Cancella', queue: 'TERMICO PROVA' })).ok, false);
    assert.equal(b.zebra.vietati.length, 3);
    assert.equal(b.zebra.inPausa, false, 'niente è arrivato alla Zebra');
  } finally { b.close(); }
});

test('risposte preparate: esito incerto con e senza consegna, invio trattenuto fino al rilascio', async () => {
  const b = banco();
  try {
    b.zebra.prossima('Comando', { risposta: RISPOSTE.INCERTO, consegna: true });
    assert.deepEqual(await b.comando('Pausa'), RISPOSTE.INCERTO);
    assert.equal(b.zebra.inPausa, true, 'incerto ma arrivato');
    b.zebra.prossima('Comando', { risposta: RISPOSTE.INCERTO, consegna: false });
    await b.comando('Ripresa');
    assert.equal(b.zebra.inPausa, true, 'incerto e non arrivato');
    b.zebra.prossima('Invia', { trattieni: true });
    const pending = b.invia('PROVA-B');
    await new Promise(r => setImmediate(r));
    assert.equal(b.zebra.trattenuta?.action, 'Invia');
    b.zebra.trattenuta.rilascia();
    assert.deepEqual(await pending, RISPOSTE.INVIATA);
    assert.equal(b.zebra.trattenuta, null);
    assert.deepEqual(b.zebra.sequenza(), ['~PP', 'etichetta PROVA-B']);
  } finally { b.close(); }
});

test('applicatore: ritardo fotocellule → applicatore (N11) in tempo simulato; registro per cartone', async () => {
  const b = banco({ ritardoMs: 1_000 });
  try {
    await b.invia('PROVA-A');
    b.cartoni(2, 'PROVA-A');
    assert.equal(b.app.cartoni.length, 0, 'ancora tra fotocellule e applicatore');
    assert.equal(b.app.inArrivo.length, 2);
    // ~PP mentre i due cartoni sono in viaggio: il secondo arriva con la Zebra in pausa.
    b.clock.t += 800; b.app.avanza();
    assert.equal(b.app.cartoni.length, 1);
    await b.comando('Pausa');
    b.clock.t += 1_000; b.app.avanza();
    assert.deepEqual(b.etichette(), ['PROVA-A', 'nessuna']);
    assert.deepEqual(b.app.cartoni.map(c => c.t - c.tFotocellule), [1_000, 1_000]);
    assert.deepEqual(b.app.totali(), { 'PROVA-A': { cartoni: 2, nessuna: 1, conEtichetta: { 'PROVA-A': 1 } } });
    assert.throws(() => new ApplicatoreFinto({ zebra: b.zebra, clock: b.clock, modo: 'a-caso' }), /modo/);
  } finally { b.close(); }
});
