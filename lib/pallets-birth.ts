/** Pedane P2 (contratto scritto da P1): nascita automatica a fine produzione (54/63/72 secondo l'articolo). Vuoto finché P2 non lo riempie: non cambia niente. */
import type { Action, Context, State } from './domain.ts';

export function birthSync(_state: State, _action: Action, _ctx: Context): void {}
