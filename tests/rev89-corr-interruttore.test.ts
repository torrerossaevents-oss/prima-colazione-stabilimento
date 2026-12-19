/**
 * Correzione finale della revisione 89 (18/12/2026), M8: a pedane spente Configurazione è uguale a f585c06, quindi il
 * riquadro «Pedane con codice» non si vede. Si vede ad acceso (per poterle spegnere) e, a spento, solo
 * all'amministrazione che apre l'indirizzo con #pedane alla fine. A video: tests/ui/rev89-r4-spento.mjs (voce settings).
 * Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { palletSwitchVisible, PALLET_SWITCH_HASH } from '../lib/pallets.ts';
import { PEDANE } from '../lib/pedane-parole.ts';

test('M8: spento → riquadro nascosto in Configurazione, anche all’amministrazione', () => {
  assert.equal(palletSwitchVisible({ palletCfg: undefined }, { asked: false, canPallets: true }), false);
  assert.equal(palletSwitchVisible({ palletCfg: { on: false, seq: 1, blank: 0 } } as never, { asked: false, canPallets: true }), false);
});

test('M8: spento + indirizzo #pedane → riquadro visibile solo all’amministrazione', () => {
  assert.equal(PALLET_SWITCH_HASH, 'pedane');
  assert.equal(palletSwitchVisible({ palletCfg: undefined }, { asked: true, canPallets: true }), true);
  assert.equal(palletSwitchVisible({ palletCfg: undefined }, { asked: true, canPallets: false }), false);
});

test('acceso → riquadro visibile (per poterle spegnere), a chiunque apra Configurazione', () => {
  assert.equal(palletSwitchVisible({ palletCfg: { on: true, seq: 1, blank: 0 } } as never, { asked: false, canPallets: false }), true);
});

test('le scritte che dicono dove si accendono citano l’indirizzo con #pedane', () => {
  assert.match(PEDANE.cellOffHelp, /#pedane/);
  assert.match(PEDANE.errOff, /#pedane/);
});
