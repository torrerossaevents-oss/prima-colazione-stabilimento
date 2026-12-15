/**
 * Pedane P6 (contratto scritto da P1): carico guidato con una sola regola. guide() fa la proposta sull'iPad, il controllo
 * nel server e la riga «prossima pedana» in Magazzino dal vivo. Vuoto finché P6 non lo riempie.
 */
import type { State } from './domain.ts';
import type { PalletOutcome } from './pallets.ts';
import type { Step } from './pallets-read.ts';
import { PEDANE } from './pedane-parole.ts';

/** Una riga ancora da caricare con la pedana proposta. */
export type GuideRow = { productId: string; lotId?: string; cartons: number; pallet?: string; place?: string };
export type Guide = { orderId: string; rows: GuideRow[]; done: boolean };
export type Verdict = { esito: PalletOutcome; why?: string; dopo?: string };

export function guide(_state: State, orderId: string, _today: string): Guide {
  return { orderId, rows: [], done: false };
}
export function checkLoad(_state: State, _orderId: string, _palletCode: string, _today: string): Verdict {
  return { esito: 'att', why: PEDANE.errNotYet };
}
/** from = pedana letta, to = PEDANA NUOVA se parte. */
export function planLoad(_state: State, _sheetCode: string, _from: string, _to?: string, _cartons?: number): Step {
  return { card: { kind: 'vuota', title: PEDANE.firstPallet }, bip: 2, dopo: PEDANE.firstPallet, reads: [] };
}
