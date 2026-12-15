/**
 * Access profiles (Teo, 13/11/2026): one shared credential per profile, at most two profiles.
 * - "amministrazione": everything (also the only profile when no email list is configured);
 * - "laboratorio": the operations of the production/warehouse floor (list below: proposal to confirm).
 * Enforced by the server (app/api/**); the interface only hides what is not allowed.
 */
import type { Action } from './domain.ts';

export type Role = 'amministrazione' | 'laboratorio';
export const roleNames: Record<Role, string> = { amministrazione: 'Amministrazione', laboratorio: 'Laboratorio' };

/** Operations the laboratorio profile may record. Everything else is amministrazione only. */
export const LAB_ACTIONS: ReadonlySet<Action['type']> = new Set<Action['type']>([
  'lot.receive', 'lot.return', 'lot.transfer',
  'production.start', 'production.ident', 'production.count', 'production.close',
  'order.prepare', 'order.unprepare', 'order.dispatch',
  // Carichi (dal 11/12/2026): piano di carico, EPAL rese e lotto preso diverso sul pronto.
  'load.plan', 'epal.return', 'order.swapLot',
  // Collaudo 4 (14/12): «i rimanenti sono del lotto scritto: nessun cambio», insieme a «Lotto preso diverso».
  'order.keepLot',
  // Giro 4 (punto 9): il segno «stampato» dei carichi sta nello stato (anche il laboratorio stampa le schede).
  'load.printed',
  // Configuratore delle pedane (11/12/2026): anche il laboratorio cambia le pedane di un ordine.
  'order.pallets',
  // Calendario (11/12/2026): anche il laboratorio sposta una consegna.
  'order.reschedule',
  // «Ultima etichetta» (G4): «Fatto» sotto E2/E3 lo tocca chi avvia una lavorazione sulla Linea (chi sblocca la Zebra a mano).
  // production.labelLast e production.labelLastCancel NON sono qui: solo amministrazione, provvisorio finché Teo non
  // risponde alla domanda 1 del brief G4 (chi può premere «Ultima etichetta»). Basta aggiungerle a questa lista.
  'production.labelLastDone',
]);
/** Back-office areas outside the operational log. */
export type Capability = 'devices' | 'backup';

export function canRecord(role: Role, type: string): boolean {
  if (type === 'production.deviceClose') return false; // only the authenticated bridge
  return role === 'amministrazione' || LAB_ACTIONS.has(type as Action['type']);
}
const ADMIN_ONLY: readonly Capability[] = ['devices', 'backup'];
export function canUse(role: Role, capability: Capability): boolean { return role === 'amministrazione' || !ADMIN_ONLY.includes(capability); }
