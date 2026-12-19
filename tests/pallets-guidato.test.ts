/**
 * Pedane P6 (15/12/2026): carico guidato dentro il dominio. Criterio C9: caso 4 = 5 letture + 2 tocchi
 * (Foglio → B → N → C → N, con «Leggi di nuovo PEDANA NUOVA …»), caso 5 (tre mezze sulla stessa N), caso 24 (pronto
 * annullato: in uscita → in cella così come sono), caso 25 (partenza: in uscita → partite). Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { orderSheetCode, type State } from '../lib/domain.ts';
import type { PalletRead } from '../lib/pallets.ts';
import { nextStep, type Step } from '../lib/pallets-read.ts';
import { applyLoad, guide, palletsBackToCell, palletsDispatched, planLoad, type LoadAction } from '../lib/pallets-load.ts';
import { PEDANE } from '../lib/pedane-parole.ts';
import { cellaG } from './pallets-load.test.ts';

const NOW = '2026-12-15T09:00:00.000Z', TODAY = '2026-12-15';
const B = 'P2612150031', C = 'P2612150007', N = 'P2612150091';
const get = (s: State, c: string) => s.pallets!.find(p => p.c === c)!;

function run(s: State, codes: string[]): { steps: Step[]; actions: number } {
  let reads: PalletRead[] = []; let order: string | undefined; const steps: Step[] = []; let actions = 0;
  for (const code of codes) {
    const st = nextStep(s, [...reads, { at: NOW, code, esito: 'ok' }], { now: NOW, ...(order ? { orderId: order } : {}), plan: { load: (x, sh, f, t, n) => planLoad(x, sh, f, t, n, TODAY) } });
    reads = st.reads; order = st.order ?? order; steps.push(st);
    if (st.action) { const d = applyLoad(s, st.action as unknown as LoadAction, NOW); assert.ok(!('error' in d), 'error' in d ? d.error : ''); actions++; }
  }
  return { steps, actions };
}

test('caso 4 (d): ordine 40 da B e C: Foglio → B → N → C → N = 5 letture + 2 tocchi (OK dopo ogni Sposta)', () => {
  const s = cellaG({ qty: 40 });
  get(s, B).r = [['lot-l1', 20]]; get(s, C).r = [['lot-l1', 20]];
  const sheet = orderSheetCode(s.orders[0]);
  const { steps, actions } = run(s, [sheet, B, N, C, N]);
  assert.equal(steps.length, 5, '5 letture');
  assert.equal(actions, 2, 'due Sposta, ognuno chiuso da un tocco OK (dst.ok = false finché non si tocca)');
  assert.equal(steps.filter(x => x.ask === PEDANE.ok).length, 2, '2 tocchi');
  assert.match(steps[2].dopo, new RegExp(PEDANE.readAgainNew(N)));
  assert.deepEqual(get(s, N).r, [['lot-l1', 40]]); assert.equal(get(s, N).s, 'k');
  assert.equal(get(s, B).s, 'z'); assert.equal(get(s, C).s, 'z');
  assert.equal(guide(s, '125', TODAY).done, true);
});

test('caso 5: ordine 54 da 3 mezze dello stesso lotto sulla stessa PEDANA NUOVA → N intera in uscita', () => {
  const s = cellaG({ qty: 54, extra: [{ c: 'P2612150201', s: 'c', r: [['lot-l1', 18]], l: 'LF01' }, { c: 'P2612150202', s: 'c', r: [['lot-l1', 18]], l: 'LF02' }, { c: 'P2612150203', s: 'c', r: [['lot-l1', 18]], l: 'LF03' }] });
  s.pallets = s.pallets!.filter(p => p.c !== B && p.c !== C);
  run(s, [orderSheetCode(s.orders[0]), 'P2612150201', N, 'P2612150202', N, 'P2612150203', N]);
  assert.deepEqual(get(s, N).r, [['lot-l1', 54]]); assert.equal(get(s, N).s, 'k');
});

test('casi 24 e 25: pronto annullato → in cella così come sono; partenza → partite; Lot.quantity mai toccata', () => {
  const s = cellaG(); const before = s.lots.map(l => l.quantity).join();
  run(s, [orderSheetCode(s.orders[0]), B]);
  assert.equal(get(s, B).s, 'k');
  assert.equal(palletsBackToCell(s, '125', TODAY), 1);
  assert.equal(get(s, B).s, 'c'); assert.equal(get(s, B).l, 'LA03'); assert.deepEqual(get(s, B).r, [['lot-l1', 54]]);
  run(s, [orderSheetCode(s.orders[0]), B]);
  assert.equal(palletsDispatched(s, '125', TODAY), 1);
  assert.equal(get(s, B).s, 'x');
  assert.equal(s.lots.map(l => l.quantity).join(), before);
});
