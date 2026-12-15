/**
 * Pedane P4 (contratto scritto da P1, 15/12/2026): unico punto dell'ordine delle letture.
 * Sempre: [Foglio di carico, solo se è per un ordine] → pedana da cui togli → dove metti (posto, pedana o PEDANA NUOVA).
 * Vuoto finché P4 non lo riempie: risponde «Prima leggi la pedana» con 2 bip e non fa niente.
 */
import type { State } from './domain.ts';
import type { PalletAction, PalletRead } from './pallets.ts';
import { PEDANE } from './pedane-parole.ts';

/** Scheda da mostrare sull'iPad (forma fissata da P1; P4 la riempie). */
export type Card = { kind: 'vuota' | 'pedana' | 'vai' | 'fermo' | 'fine'; title: string; code?: string };
export type Step = { card: Card; action?: PalletAction; bip: 1 | 2 | 3; dopo: string; ask?: string; reads: PalletRead[] };
export type ReadCtx = { now: string; orderId?: string };

export function nextStep(_state: State, reads: PalletRead[], _ctx: ReadCtx): Step {
  return { card: { kind: 'vuota', title: PEDANE.firstPallet }, bip: 2, dopo: PEDANE.firstPallet, reads };
}
