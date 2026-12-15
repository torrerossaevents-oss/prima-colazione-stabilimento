/**
 * Pedane P11 (contratto e tipo Live scritti da P1): modello puro di Magazzino dal vivo. La forma di Live è fissata qui;
 * P11 riempie liveModel senza cambiarla.
 */
import type { State } from './domain.ts';
import type { PalletRead } from './pallets.ts';

export type Live = { fermi: PalletRead[]; ordini: { orderId: string; letti: number; dovuti: number }[]; letture: PalletRead[]; daSistemare: number };

export function liveModel(_state: State, reads: PalletRead[], _today: string): Live {
  return { fermi: [], ordini: [], letture: [...reads].sort((a, b) => b.at.localeCompare(a.at)), daSistemare: 0 };
}
