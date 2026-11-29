/**
 * Ordine delle risposte nella pagina del gestionale (lib/response-order.ts): una risposta vecchia arrivata dopo una più
 * nuova si scarta, un archivio riportato davvero indietro si mostra senza ricaricare la pagina.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { staleResponse } from '../lib/response-order.ts';

/** Come components/stabilimento-app.tsx: `seen` annotato alla partenza, applyResponse all'arrivo. */
function page() {
  let applied: { version: number; label?: string } | null = null;
  return {
    get shown() { return applied; },
    start() { const seen = applied; return (version: number, label = '') => { if (staleResponse(applied, seen, version)) return false; applied = { version, label }; return true; }; },
  };
}

test('prima lettura e stessa versione: si applicano', () => {
  assert.equal(staleResponse(null, null, 0), false);
  const p = page();
  assert.equal(p.start()(5), true);
  const a = p.start(); const b = p.start();
  assert.equal(a(6), true); assert.equal(b(6), true, 'stessa versione: si accetta');
});

test('lettura trattenuta arrivata dopo lo spegnimento: scartata', () => {
  const p = page(); p.start()(10, 'accesa');
  const heldGet = p.start();          // «Aggiorna dati»: la lettura parte con la stampa accesa
  const off = p.start();              // intanto lo spegnimento
  assert.equal(off(11, 'spenta'), true);
  assert.equal(heldGet(10, 'accesa'), false, 'la lettura vecchia non riaccende la casella');
  assert.equal(p.shown?.label, 'spenta');
});

test('salvataggio e lettura intrecciati: vince la versione più alta arrivata prima', () => {
  const p = page(); p.start()(20);
  const read = p.start(); const save = p.start();
  assert.equal(save(21, 'salvata'), true);
  assert.equal(read(20), false);
  // Al contrario: la lettura arriva prima con la versione nuova, il salvataggio dopo con una più vecchia (409 trattenuto).
  const read2 = p.start(); const save2 = p.start();
  assert.equal(read2(23, 'letta'), true);
  assert.equal(save2(22), false);
  assert.equal(p.shown?.label, 'letta');
});

test('archivio riportato indietro sul server (ripristino o pulizia): la versione più bassa si applica', () => {
  const p = page(); p.start()(40, 'prima');
  assert.equal(p.start()(3, 'ripristinato'), true, 'nessun’altra risposta nel frattempo: si mostra');
  assert.equal(p.shown?.version, 3);
  // Dopo, le regole valgono dalla nuova versione.
  const held = p.start(); assert.equal(p.start()(4), true); assert.equal(held(3), false);
  assert.equal(p.start()(5), true);
});

test('archivio vuoto, poi una versione alta, poi di nuovo vuoto: ogni risposta senza altre nel frattempo si mostra', () => {
  const p = page();
  assert.equal(p.start()(0), true);
  assert.equal(p.start()(5000), true);
  assert.equal(p.start()(0), true);
  assert.equal(p.shown?.version, 0);
});

test('archivio riportato indietro, poi lo spegnimento: il 409 alla versione bassa si applica, poi la versione dopo', () => {
  const p = page(); p.start()(40, 'accesa');
  assert.equal(p.start()(3, 'accesa'), true, 'POST con 409 alla versione 3 (archivio ripristinato): si mostra');
  assert.equal(p.start()(4, 'spenta'), true);
  assert.deepEqual(p.shown, { version: 4, label: 'spenta' });
});
