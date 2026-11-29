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
  writeFileSync(file, JSON.stringify({ aggiornato: '2026-11-29T08:59:30.000Z', lavorazione: null }));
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
