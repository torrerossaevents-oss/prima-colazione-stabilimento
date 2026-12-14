/** Controlli di PROVA-ETICHETTA prima della domanda S/N ed esiti per il tecnico. Dati PROVA, file temporanei. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkBridgeIdle, outcomeText } from '../prova-etichetta.mjs';

test('prova-etichetta: senza stato recente del ponte, con una lavorazione seguita o un’etichetta ferma in coda non parte', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prova-etichetta-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'stato.json');
  const now = Date.parse('2026-11-29T09:00:00.000Z');
  assert.throws(() => checkBridgeIdle(file, now), /stato del ponte non trovato/);
  writeFileSync(file, JSON.stringify({ aggiornato: '2026-11-29T08:50:00.000Z', lavorazione: null }));
  assert.throws(() => checkBridgeIdle(file, now), /più di 2 minuti/);
  writeFileSync(file, JSON.stringify({ aggiornato: '2026-11-29T08:59:30.000Z', lavorazione: { id: 'S1' } }));
  assert.throws(() => checkBridgeIdle(file, now), /sta seguendo la lavorazione S1/);
  writeFileSync(file, '﻿' + JSON.stringify({ aggiornato: '2026-11-29T08:59:30.000Z', lavorazione: null, etichettatrice: { etichettaFermaInCoda: { at: 'x' } } }));
  assert.throws(() => checkBridgeIdle(file, now), /ferma nella coda/);
  // Dal ponte 1.4.5: senza una lettura del gestionale non si sa se c'è una lavorazione attiva.
  writeFileSync(file, JSON.stringify({ aggiornato: '2026-11-29T08:59:30.000Z', lavorazione: null }));
  assert.throws(() => checkBridgeIdle(file, now), /non riesce a leggere il gestionale/);
  writeFileSync(file, JSON.stringify({ aggiornato: '2026-11-29T08:59:30.000Z', lavorazione: null, gestionale: { raggiungibile: true, tokenRifiutato: false, lavorazioneAttiva: null } }));
  assert.ok(checkBridgeIdle(file, now));
});

test('prova-etichetta: un esito per caso, mai «non inviata» dopo la creazione del lavoro', () => {
  const q = 'TERMICO PROVA';
  assert.match(outcomeText({ ok: true, message: 'INVIATA 900 byte, uscita dalla coda in 1 s (stati: Printing)' }, q), /^INVIATA E USCITA DALLA CODA/);
  assert.match(outcomeText({ ok: true, message: 'qualcosa di strano' }, q), /^ESITO INCERTO/);
  assert.match(outcomeText({ ok: false, message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta … tolta dalla coda, NON stampata' }, q), /^NON STAMPATA, TOLTA DALLA CODA/);
  assert.match(outcomeText({ ok: false, message: 'ERRORE: NON RAGGIUNGIBILE: CODA BLOCCATA: rimozione non confermata' }, q), /^ATTENZIONE, ETICHETTA FORSE ANCORA IN CODA/);
  assert.match(outcomeText({ ok: false, message: 'Nessuna risposta entro 60 s.' }, q), /^ATTENZIONE, ETICHETTA FORSE ANCORA IN CODA/);
  assert.match(outcomeText({ ok: false, message: 'ERRORE: ESITO INCERTO: …' }, q), /^ESITO INCERTO/);
  assert.match(outcomeText({ ok: false, message: 'RIFIUTATA: Nella coda ci sono 1 lavori in attesa' }, q), /^NON INVIATA/);
  assert.match(outcomeText({ ok: false, message: 'ERRORE: Inviati 512 byte su 900: lavoro annullato.' }, q), /^ESITO INCERTO, NON RIPETERE SUBITO/);
});

test('1.4.4: prova-etichetta non parte con una lavorazione attiva sul gestionale, né in automatica con LOGO! o gestionale giù', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prova-etichetta-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'stato.json');
  const now = Date.parse('2026-11-29T09:00:00.000Z');
  const base = { aggiornato: '2026-11-29T08:59:30.000Z', lavorazione: null, plc: { raggiungibile: true }, gestionale: { raggiungibile: true, lavorazioneAttiva: null }, etichettatrice: { modalita: 'automatica' } };
  const write = patch => writeFileSync(file, JSON.stringify({ ...base, ...patch }));
  write({});
  assert.ok(checkBridgeIdle(file, now), 'automatica, tutto raggiungibile, nessuna lavorazione');
  write({ plc: { raggiungibile: false } });
  assert.throws(() => checkBridgeIdle(file, now), /automatica e il LOGO! non risulta raggiungibile/);
  write({ gestionale: { raggiungibile: false, lavorazioneAttiva: null } });
  assert.throws(() => checkBridgeIdle(file, now), /automatica e il gestionale non risulta raggiungibile/);
  // Anteprima con il LOGO! giù: il ponte non segue la lavorazione, ma il gestionale ne ha una (l'etichetta parte lo stesso).
  write({ plc: { raggiungibile: false }, gestionale: { raggiungibile: true, lavorazioneAttiva: { id: 'S9' } }, etichettatrice: { modalita: 'anteprima' } });
  assert.throws(() => checkBridgeIdle(file, now), /sul gestionale è attiva la lavorazione S9/);
  // Anteprima con il gestionale giù: vale l'ultima lettura riuscita.
  write({ gestionale: { raggiungibile: false, lavorazioneAttiva: { id: 'S9' } }, etichettatrice: { modalita: 'anteprima' } });
  assert.throws(() => checkBridgeIdle(file, now), /sul gestionale è attiva la lavorazione S9/);
  write({ plc: { raggiungibile: false }, etichettatrice: { modalita: 'anteprima' } });
  assert.ok(checkBridgeIdle(file, now), 'anteprima senza lavorazioni: la prova si può fare anche con il LOGO! giù');
  writeFileSync(file, '');
  assert.throws(() => checkBridgeIdle(file, now), /File JSON non leggibile/);
});

test('1.4.5: prova-etichetta non parte, in nessun modo, se il ponte non ha una lettura valida del gestionale', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prova-etichetta-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'stato.json');
  const now = Date.parse('2026-11-29T09:00:00.000Z');
  const ok = { raggiungibile: true, tokenRifiutato: false, lavorazioneAttiva: null };
  const write = (modalita, gestionale) => writeFileSync(file, JSON.stringify({ aggiornato: '2026-11-29T08:59:30.000Z', lavorazione: null, plc: { raggiungibile: true }, etichettatrice: { modalita }, ...(gestionale === undefined ? {} : { gestionale }) }));
  for (const modalita of ['spenta', 'anteprima', 'automatica']) {
    write(modalita, ok);
    assert.ok(checkBridgeIdle(file, now), `${modalita}: gestionale letto, nessuna lavorazione`);
    write(modalita, { ...ok, tokenRifiutato: true });
    // Dal ponte 1.4.6 il rifiuto nomina il token (401), non la lavorazione dell'ultima lettura.
    assert.throws(() => checkBridgeIdle(file, now), /rifiuta il token del ponte \(401\)/, `${modalita}: token rifiutato dopo una lettura buona`);
    const { lavorazioneAttiva, ...mai } = ok;
    write(modalita, mai);
    assert.throws(() => checkBridgeIdle(file, now), /non riesce a leggere il gestionale/, `${modalita}: lavorazione attiva mai letta (o token di un'altra linea)`);
    write(modalita, undefined);
    assert.throws(() => checkBridgeIdle(file, now), /non riesce a leggere il gestionale|automatica e il gestionale non risulta raggiungibile/, `${modalita}: nessun blocco gestionale`);
  }
  for (const modalita of ['spenta', 'anteprima']) {
    write(modalita, { ...ok, raggiungibile: false });
    assert.throws(() => checkBridgeIdle(file, now), /non riesce a leggere il gestionale/, `${modalita}: gestionale giù, ultima lettura senza lavorazioni`);
  }
  write('automatica', { ...ok, raggiungibile: false });
  assert.throws(() => checkBridgeIdle(file, now), /automatica e il gestionale non risulta raggiungibile/, 'in automatica resta il messaggio di prima');
});

test('STATO-PONTE mostra l’ultima etichetta (ora UTC, esito, IDENT., lotto): serve per sapere quando un invio del ponte è finito', async t => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const dir = mkdtempSync(join(tmpdir(), 'stato-ponte-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = { tipo: 'IMPIANTO', linea: 'linea-1', versione: '1.4.5', aggiornato: new Date().toISOString(), plc: { raggiungibile: true }, gestionale: { raggiungibile: true, lavorazioneAttiva: null }, lavorazione: null, coda: { 'in-coda': 0, confermato: 0, 'da-verificare': 0 }, scrittureAbilitate: false };
  const run = stato => { writeFileSync(join(dir, 'stato.json'), JSON.stringify(stato)); return spawnSync(process.execPath, [fileURLToPath(new URL('../status.mjs', import.meta.url)), '--dati', dir], { encoding: 'utf8' }).stdout; };
  const out = run({ ...base, etichettatrice: { modalita: 'automatica', stato: 'pronta', messaggio: null, ultima: { id: 'S1:2', at: '2026-11-29T08:00:00.000Z', result: 'inviata', message: 'INVIATA 900 byte', lotText: '261129', ident: 'PROVA13' } } });
  assert.match(out, /Ultima etichetta: 2026-11-29T08:00:00\.000Z \(ora UTC\), inviata, IDENT\. PROVA13, lotto 261129/);
  assert.doesNotMatch(out, /INVIATA 900 byte/, 'messaggio solo per gli esiti non riusciti');
  assert.match(run({ ...base, etichettatrice: { modalita: 'anteprima', stato: 'pronta', ultima: null } }), /Ultima etichetta: nessuna\./);
});

// --- Ponte 1.4.6 ---------------------------------------------------------------------------------------------------

test('1.4.6: con il token rifiutato PROVA-ETICHETTA nomina il token, anche con una lavorazione nell’ultima lettura', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prova-etichetta-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'stato.json');
  const now = Date.parse('2026-11-29T09:00:00.000Z');
  for (const modalita of ['spenta', 'anteprima', 'automatica']) {
    writeFileSync(file, JSON.stringify({ aggiornato: '2026-11-29T08:59:30.000Z', lavorazione: null, plc: { raggiungibile: true }, etichettatrice: { modalita }, gestionale: { raggiungibile: true, tokenRifiutato: true, lavorazioneAttiva: { id: 'S1' } } }));
    assert.throws(() => checkBridgeIdle(file, now), /token/, modalita);
    assert.throws(() => checkBridgeIdle(file, now), err => !/lavorazione S1/.test(err.message), `${modalita}: non nomina S1`);
  }
});

async function statoPonte(t) {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const dir = mkdtempSync(join(tmpdir(), 'stato-ponte-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = { tipo: 'IMPIANTO', linea: 'linea-1', versione: '1.4.6', aggiornato: new Date().toISOString(), plc: { raggiungibile: true }, gestionale: { raggiungibile: true, lavorazioneAttiva: null }, lavorazione: null, coda: { 'in-coda': 0, confermato: 0, 'da-verificare': 0 }, scrittureAbilitate: false };
  return (patch = {}) => { writeFileSync(join(dir, 'stato.json'), JSON.stringify({ ...base, ...patch })); return spawnSync(process.execPath, [fileURLToPath(new URL('../status.mjs', import.meta.url)), '--dati', dir], { encoding: 'utf8' }).stdout; };
}

test('1.4.6: STATO-PONTE, un rifiuto che il ponte riprova non sembra l’esito; in fondo l’id dell’invio', async t => {
  const run = await statoPonte(t);
  const rifiutata = { id: 'S2:1', at: '2026-11-29T08:00:00.000Z', result: 'errore', message: 'RIFIUTATA: Nella coda ci sono 1 lavori in attesa: etichetta non inviata, per non stamparla in ritardo.', lotText: '261129', ident: 'PROVA12' };
  const g = lavorazioneAttiva => ({ raggiungibile: true, lavorazioneAttiva });
  let out = run({ gestionale: g({ id: 'S2' }), etichettatrice: { modalita: 'automatica', stato: 'errore', ultima: rifiutata } });
  assert.match(out, /Ultima etichetta: 2026-11-29T08:00:00\.000Z \(ora UTC\), NON ANCORA PARTITA: il ponte la riprova finché vale l’invio \(non è l’esito\), IDENT\. PROVA12/);
  assert.match(out, /, invio S2:1\n/);
  // Lavorazione chiusa, un'altra lavorazione, anteprima: non è partita e non è stampata.
  for (const [gest, modalita] of [[g(null), 'automatica'], [g({ id: 'S3' }), 'automatica'], [g({ id: 'S2' }), 'anteprima']]) {
    out = run({ gestionale: gest, etichettatrice: { modalita, stato: 'pronta', ultima: rifiutata } });
    assert.match(out, /\(ora UTC\), non partita, non stampata, IDENT\. PROVA12/, `${modalita} ${JSON.stringify(gest)}`);
    assert.doesNotMatch(out, /NON ANCORA PARTITA/);
  }
  // Errori dopo la creazione del lavoro: l'esito resta «errore».
  out = run({ gestionale: g({ id: 'S2' }), etichettatrice: { modalita: 'automatica', stato: 'non-raggiungibile', ultima: { ...rifiutata, message: 'ERRORE: NON RAGGIUNGIBILE: etichetta rimasta nella coda … tolta dalla coda, NON stampata (stati: Spooling).' } } });
  assert.match(out, /\(ora UTC\), errore, IDENT\. PROVA12/);
  out = run({ etichettatrice: { modalita: 'automatica', stato: 'pronta', ultima: { id: 'S1:2', at: '2026-11-29T08:00:00.000Z', result: 'inviata', message: 'INVIATA 900 byte', lotText: '261129', ident: 'PROVA13' } } });
  assert.match(out, /Ultima etichetta: 2026-11-29T08:00:00\.000Z \(ora UTC\), inviata, IDENT\. PROVA13, lotto 261129, invio S1:2/);
});

test('1.4.6: STATO-PONTE in modalità spenta non dice «nessuna»; righe sulle lavorazioni non lette, una per causa', async t => {
  const run = await statoPonte(t);
  let out = run({ etichettatrice: { modalita: 'spenta' } });
  assert.match(out, /Ultima etichetta: non mostrata in modalità spenta \(vedere ponte\.log\)\./);
  assert.doesNotMatch(out, /nessuna\./);
  assert.match(run({ etichettatrice: { modalita: 'anteprima', ultima: null } }), /Ultima etichetta: nessuna\./);
  const riga = /Lavorazioni del ponte sul gestionale: non lette/;
  assert.doesNotMatch(run(), riga, 'tutto buono: nessuna riga');
  assert.match(run({ gestionale: { raggiungibile: true, tokenRifiutato: true, lavorazioneAttiva: null } }), /non lette \(token rifiutato\): PROVA-ETICHETTA non parte\./);
  assert.match(run({ gestionale: { raggiungibile: false, lavorazioneAttiva: null } }), /non lette \(gestionale non raggiungibile\): PROVA-ETICHETTA non parte\./);
  assert.match(run({ gestionale: { raggiungibile: true } }), /non lette \(mai lette o token di un’altra linea: vedere ponte\.log\): PROVA-ETICHETTA non parte\./);
});

test('G4-3: STATO-PONTE mostra la pausa della Zebra di «Ultima etichetta» solo se c’è', async t => {
  const run = await statoPonte(t);
  const e = { modalita: 'automatica', stato: 'pronta', ultima: null };
  assert.doesNotMatch(run({ etichettatrice: { ...e, pausaUltimaEtichetta: null } }), /Pausa della Zebra/);
  const out = run({ etichettatrice: { ...e, pausaUltimaEtichetta: { stopId: 'S1:u1', sessionId: 'S1', state: 'in-pausa', cause: null, at: '2026-12-14T16:00:00.000Z', pausedSince: '2026-12-14T16:00:00.000Z', message: 'Comando di pausa uscito dalla coda di Windows.' } } });
  assert.match(out, /Pausa della Zebra \(«Ultima etichetta» S1:u1\): in-pausa, comando di pausa dalle 2026-12-14T16:00:00\.000Z \(ora UTC\) — Comando di pausa uscito dalla coda di Windows\./);
  assert.match(out, /Ultima etichetta: nessuna\./, 'la riga dell’ultima etichetta resta com’era');
});
