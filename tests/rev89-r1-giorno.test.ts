/**
 * Revisione PR #89, gruppo r1, rilievi bassi (17/12/2026): il giorno delle pedane è quello di Roma (todayRome), non
 * quello UTC; «Annulla l'ultima» misura i 2 minuti dall'ora del server del gesto (CellPallet.t), non da action.at che
 * arriva dall'iPad. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type State } from '../lib/domain.ts';
import { undoAction } from '../lib/pallets-move.ts';

const A = 'P2612170001', B = 'P2612170002';
function cella(): State {
  const s = initialState();
  s.products.push({ id: 'px', code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 });
  s.lots.push({ id: 'l1', productId: 'px', code: '261201', expiry: '2027-12-01', area: 'cella', quantity: 108, blocked: 0 } as never);
  s.palletCfg = { on: true, seq: 100, blank: 20 };
  s.pallets = [{ c: A, s: 'c', r: [['l1', 54]], l: 'LA03', d: '2026-12-16' }, { c: B, s: 'c', r: [['l1', 54]], l: 'LA04', d: '2026-12-16' }];
  return s;
}
const act = (s: State, a: unknown, now: string) => applyAction(s, a as Action, { now } as never);

test('giorno: uno Sposta alle 23:30 UTC del 31/12 è del 01/01 a Roma', () => {
  const r = act(cella(), { type: 'pallet.move', from: A, to: B, n: 4 }, '2026-12-31T23:30:00.000Z');
  assert.equal(r.pallets!.find(p => p.c === B)!.d, '2027-01-01');
});

test('Annulla l’ultima: il server scrive t, l’ora del gesto', () => {
  const r = act(cella(), { type: 'pallet.move', from: A, to: B, n: 4 }, '2026-12-17T09:00:00.000Z');
  assert.equal(r.pallets!.find(p => p.c === B)!.t, '2026-12-17T09:00:00.000Z');
  assert.equal(r.pallets!.find(p => p.c === A)!.t, '2026-12-17T09:00:00.000Z');
});

test('Annulla l’ultima: at falso «adesso» su un gesto di 3 minuti fa = rifiutato; gesto di 1 minuto = accettato', () => {
  const s0 = cella();
  const s1 = act(s0, { type: 'pallet.move', from: A, to: B, n: 4 }, '2026-12-17T09:00:00.000Z');
  const prev = s0.pallets!, cur = s1.pallets!.map(p => { const { t: _t, ...x } = p; return x; });
  const late = '2026-12-17T09:03:00.000Z';
  assert.throws(() => act(s1, undoAction(prev, cur, late), late), /2 minuti|tardi|troppo/i);
  const ok = act(s1, undoAction(prev, cur, '2026-12-17T09:01:00.000Z'), '2026-12-17T09:01:00.000Z');
  assert.deepEqual(ok.pallets!.find(p => p.c === B)!.r, [['l1', 54]]);
});
