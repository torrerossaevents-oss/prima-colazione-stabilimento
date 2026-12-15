/** Pedane P7 (contratto scritto da P1): Pedane da sistemare e Pedane miste da sciogliere. Vuoto finché P7 non lo riempie. */
import type { State } from './domain.ts';

export type Issue = { code: string; kind: string; text: string; remedy?: string };
export function palletIssues(_state: State, _today: string): Issue[] {
  return [];
}
