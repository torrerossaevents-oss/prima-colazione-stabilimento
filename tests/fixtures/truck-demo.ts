/**
 * Camion di prova per tests/truck-plan.test.ts (P10a): un mezzo e le sue fermate in ordine di consegna, già girate in
 * ordine di carico come fa dayLoads (prima l'ultima consegna, verso la cabina). Solo dati «PROVA».
 */
import type { Stop } from '../../lib/day-loads.ts';

export type DemoStop = { customer: string; pallets: number; status?: Stop['status']; failed?: true; counted?: number; plan?: number };
export type DemoVehicle = { slots: number; across?: 2 | 3; lift?: true };

/** Fermate in ordine di consegna → { vehicle, loadOrder } con index, loadIndex e loadPallets come in day-loads.ts. */
export function demoLoad(vehicle: DemoVehicle, stops: DemoStop[]) {
  const live = stops.filter(s => s.status !== 'partito');
  const list = stops.map(s => {
    const k = live.indexOf(s);
    const departed = s.status === 'partito';
    return {
      key: `k-${s.customer}`, customer: s.customer, index: departed ? 0 : k + 1, loadIndex: departed ? 0 : live.length - k, loadCount: live.length,
      loadPallets: departed ? 0 : s.pallets, pallets: s.plan ?? s.pallets, ...(s.counted !== undefined ? { counted: s.counted } : {}),
      status: s.status ?? 'da-preparare', ...(s.failed ? { failed: true as const } : {}),
    } satisfies Partial<Stop>;
  });
  return { vehicle: { id: 'v-prova', name: 'Camion PROVA', plate: 'PR000VA', active: true, ...vehicle }, loadOrder: [...list].reverse() as unknown as Stop[] };
}

/** n clienti «Cliente PROVA i» con le pedane date, in ordine di consegna. */
export const demoStops = (pallets: number[]): DemoStop[] => pallets.map((p, i) => ({ customer: `Cliente PROVA ${i + 1}`, pallets: p }));

/** Generatore a seme fisso (mulberry32): stessi casi a ogni giro. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
