/**
 * Revisione PR #89, gruppo r1, M5 (17/12/2026): richiamo per un codice di lotto con più articoli. Le unità per cartone
 * sono quelle dell'articolo di ogni lotto, non del primo: con 12 e 6 per cartone nessun «senza pedana» inventato.
 * Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { lotPallets, recallPalletData } from '../lib/lot-timeline.ts';

test('M5: due articoli con lo stesso codice di lotto, 12 e 6 per cartone: la giacenza in cartoni di ognuno torna', () => {
  const state = {
    palletCfg: { on: true, seq: 1, blank: 10 },
    pallets: [
      { c: 'P2612170001', s: 'c' as const, r: [['la', 10]] as [string, number][], l: 'LA01' },
      { c: 'P2612170002', s: 'c' as const, r: [['lb', 10]] as [string, number][], l: 'LA02' },
    ],
    lots: [{ id: 'la', code: '261217', productId: 'p12' }, { id: 'lb', code: '261217', productId: 'p6' }],
    products: [{ id: 'p12', unitsPerBox: 12 }, { id: 'p6', unitsPerBox: 6 }],
  };
  const data = recallPalletData(state as never, ['la', 'lb'])!;
  const a = lotPallets({ ids: ['la'], lot: '261217', received: [], balance: { stock: 120 } } as never, data)!;
  const b = lotPallets({ ids: ['lb'], lot: '261217', received: [], balance: { stock: 60 } } as never, data)!;
  assert.equal(a.withoutPallet, 0, 'articolo da 12: 120 unità = 10 cartoni, tutti sulla pedana');
  assert.equal(b.withoutPallet, 0, 'articolo da 6: 60 unità = 10 cartoni (prima: 60 / 12 = 5 e «in più sulle pedane»)');
  assert.equal(b.check, null);
});
