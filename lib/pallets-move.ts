/** Pedane P5 (contratto scritto da P1): Sposta cartoni. Riceve sempre (da = pedana da cui togli, verso = dove metti). Vuoto finché P5 non lo riempie. */
import type { State } from './domain.ts';
import type { Step } from './pallets-read.ts';
import { PEDANE } from './pedane-parole.ts';

export function planMove(_state: State, _from: string, _to: string, _cartons?: number): Step {
  return { card: { kind: 'vuota', title: PEDANE.firstPallet }, bip: 2, dopo: PEDANE.firstPallet, reads: [] };
}
