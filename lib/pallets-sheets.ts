/** Pedane P3 (contratto scritto da P1): coda dei Fogli pedana da stampare. Vuoto finché P3 non lo riempie. */
import type { State } from './domain.ts';

export type Queue = { codes: string[]; blankLeft: number };
export function sheetQueue(state: State): Queue {
  return { codes: [], blankLeft: state.palletCfg?.blank ?? 0 };
}
