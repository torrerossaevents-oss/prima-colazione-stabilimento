/**
 * Access profiles (Teo, 13/11/2026): one shared credential per profile, at most two profiles.
 * - "amministrazione": everything (also the only profile when no email list is configured);
 * - "laboratorio": the operations of the production/warehouse floor (list below: proposal to confirm).
 * Enforced by the server (app/api/**); the interface only hides what is not allowed.
 */
import type { Action } from './domain.ts';
import { PALLET_LAB_ACTIONS } from './pallets.ts';

export type Role = 'amministrazione' | 'laboratorio';
export const roleNames: Record<Role, string> = { amministrazione: 'Amministrazione', laboratorio: 'Laboratorio' };

/** Operations the laboratorio profile may record. Everything else is amministrazione only. */
export const LAB_ACTIONS: ReadonlySet<Action['type']> = new Set<Action['type']>([
  'lot.receive', 'lot.return', 'lot.transfer',
  'production.start', 'production.ident', 'production.count', 'production.close',
  'order.prepare', 'order.unprepare', 'order.dispatch',
  // Carichi (dal 11/12/2026): piano di carico ed EPAL rese. Il lotto preso diverso (order.swapLot) dal 14/12/2026 è solo
  // dell'amministrazione: si registra dalla conferma del carico (flusso completo, A2).
  'load.plan', 'epal.return',
  // Flusso completo (14/12/2026): «da chiarire» quando il foglio non si legge.
  'order.unclear',
  // Collaudo 4 della scheda (14/12): «i rimanenti sono del lotto scritto: nessun cambio». Non cambia lotti (conferma il lotto
  // scritto, come un pronto semplice), quindi resta anche al laboratorio; il cambio vero (order.swapLot) no.
  'order.keepLot',
  // Giro 4 (punto 9): il segno «stampato» dei carichi sta nello stato (anche il laboratorio stampa le schede).
  'load.printed',
  // Configuratore delle pedane (11/12/2026): anche il laboratorio cambia le pedane di un ordine.
  'order.pallets',
  // Calendario (11/12/2026): anche il laboratorio sposta una consegna.
  'order.reschedule',
  // Pedane (P1, 15/12/2026; architetto.md v3.1 «Permessi», uguali in progetto-pezzi.json): il laboratorio legge, mette al
  // posto, sposta, carica, scarica, corregge, conferma, annulla e segna i fogli stampati. Interruttore, blocchetto,
  // chiusura, annullamento e ripristino restano dell'amministrazione.
  ...PALLET_LAB_ACTIONS,
]);
/** Back-office areas outside the operational log. */
export type Capability = 'devices' | 'backup';

export function canRecord(role: Role, type: string): boolean {
  if (type === 'production.deviceClose') return false; // only the authenticated bridge
  return role === 'amministrazione' || LAB_ACTIONS.has(type as Action['type']);
}
/**
 * Permesso sull'azione intera (flusso completo, R3 v3/v4 e correzioni v4.1 punto 4): come canRecord, più i campi della
 * conferma del carico che il laboratorio non può mandare. Il laboratorio non toglie merce ad altri ordini (accept), non
 * cambia lotti (swaps), non aggiunge cartoni (extra), non chiude residui (closeRest) e sul cartone rotto può solo
 * «da decidere» (broken con decide: true e senza later). Legge JSON non fidato: ogni forma diversa è un no.
 */
export function canRecordAction(role: Role, action: unknown): boolean {
  if (!action || typeof action !== 'object') return false;
  const a = action as Record<string, unknown>;
  if (!canRecord(role, String(a.type))) return false;
  if (role === 'amministrazione' || a.type !== 'order.prepare') return true;
  const empty = (value: unknown) => value === undefined || value === null || (Array.isArray(value) && value.length === 0);
  if (!empty(a.accept) || !empty(a.extra) || !empty(a.swaps)) return false;
  if (a.closeRest !== undefined && a.closeRest !== false) return false;
  if (empty(a.broken)) return true;
  return Array.isArray(a.broken) && a.broken.every(b => !!b && typeof b === 'object' && (b as Record<string, unknown>).decide === true && (b as Record<string, unknown>).later === undefined);
}
const ADMIN_ONLY: readonly Capability[] = ['devices', 'backup'];
export function canUse(role: Role, capability: Capability): boolean { return role === 'amministrazione' || !ADMIN_ONLY.includes(capability); }
