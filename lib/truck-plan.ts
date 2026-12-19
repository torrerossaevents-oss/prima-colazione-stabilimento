/**
 * Camion disegnato (pezzo P10a delle pedane, 15/12/2026): un solo calcolo per lo schermo (`cassone()` in loads-view.ts)
 * e per la stampa (`vehicleSheet()` in load-sheet.ts). Il cassone si riempie dalla cabina alle porte, una fila alla
 * volta, con le pedane in ordine di carico (prima l'ultima consegna). Ogni posto ha il suo numero sul camion `n`
 * (1 = cabina): a video e in stampa si scrive sempre «camion n. 4», mai «posto» (in cella «posto» è solo il cartello L).
 * Le pedane che non entrano restano fuori, senza spostare niente: lo dice «2 pedane non entrano: fermata 1».
 * Campi facoltativi del mezzo: `across` (pedane affiancate, 2 o 3; vuoto = 2, come prima) e `lift` (sponda idraulica).
 * Le scritte (TRUCK_TEXT) stanno in lib/pedane-parole.ts dal pezzo P1 (onda B).
 */
import type { Vehicle } from './domain.ts';
import type { Stop, StopGroup } from './day-loads.ts';
import type { CarichiJob } from './load-sheet.ts';
import type { CellPallet, PalletCfg } from './pallets.ts';

/** Scritte del camion: stanno in lib/pedane-parole.ts (P1); riesportate qui per chi le importava già. */
import { TRUCK_TEXT } from './pedane-parole.ts';
export { TRUCK_TEXT };

export type TruckAcross = 2 | 3;
/** Un posto del cassone: n = numero sul camion (1 = cabina); row = fila dalla cabina (0); side = posizione nella fila. */
export type TruckSpot = { n: number; row: number; side: number; stop?: number; customer?: string };
/** Una fermata nell'ordine di carico: k = 1° caricata; first/last = numeri sul camion occupati; out = pedane che non entrano. */
export type TruckStep = { k: number; stop: number; customer: string; pallets: number; first?: number; last?: number; out: number };
export type TruckPlan = {
  across: TruckAcross; total: number; used: number; lift: boolean;
  /** File dalla cabina alle porte: ognuna con `across` posti (l'ultima può averne meno). */
  rows: TruckSpot[][];
  /** Pedane oltre i posti, nell'ordine in cui si caricherebbero. */
  over: { stop: number; customer: string }[];
  sequence: TruckStep[];
  /** «2 pedane non entrano: fermata 1» (assente se tutto entra). */
  outText?: string;
};

type TruckStop = Pick<Stop, 'index' | 'customer'> & Partial<Pick<Stop, 'loadIndex' | 'loadPallets' | 'counted' | 'pallets' | 'status' | 'orderIds'>>;
type TruckVehicle = Pick<Vehicle, 'slots'> & { across?: number; lift?: boolean };

/** Pedane affiancate del mezzo: 3 solo se scritto, altrimenti 2 (il camion di prima). */
export const truckAcross = (v: { across?: number }): TruckAcross => v.across === 3 ? 3 : 2;
/** Pedane da caricare di una fermata: quelle contate per il carico (giro 4), poi quelle contate al pronto, poi il piano. */
const palletsOf = (s: TruckStop) => Math.max(0, s.loadPallets ?? s.counted ?? s.pallets ?? 0);

/**
 * Piano del camion. Le fermate partite (anche con la consegna non riuscita) non occupano posti; chi ritira da sé non è
 * su nessun mezzo. Nessuna fermata = cassone vuoto.
 */
export function truckPlan(load: { vehicle: TruckVehicle; loadOrder: TruckStop[] }): TruckPlan {
  const across = truckAcross(load.vehicle);
  const total = Math.max(0, Math.floor(load.vehicle.slots));
  const toLoad = load.loadOrder.filter(s => s.status !== 'partito');
  const queue = toLoad.flatMap(s => Array.from({ length: palletsOf(s) }, () => ({ stop: s.index, customer: s.customer })));
  const rows: TruckSpot[][] = [];
  for (let i = 0; i < total; i++) {
    const row = Math.floor(i / across);
    (rows[row] ??= []).push({ n: i + 1, row, side: i % across, ...(queue[i] ?? {}) });
  }
  let next = 1;
  const sequence: TruckStep[] = toLoad.map((s, i) => {
    const pallets = palletsOf(s);
    const inside = Math.max(0, Math.min(pallets, total - next + 1));
    const step: TruckStep = { k: s.loadIndex || i + 1, stop: s.index, customer: s.customer, pallets, ...(inside ? { first: next, last: next + inside - 1 } : {}), out: pallets - inside };
    next += pallets;
    return step;
  });
  const over = queue.slice(total);
  const outStops = [...new Set(over.map(o => o.stop))].sort((a, b) => a - b);
  return {
    across, total, used: queue.length, lift: load.vehicle.lift === true, rows, over, sequence,
    ...(over.length ? { outText: TRUCK_TEXT.out(over.length, outStops) } : {}),
  };
}

/** Tutti i posti in fila, dal n. 1 (cabina) all'ultimo (porte). */
export const truckSpots = (p: Pick<TruckPlan, 'rows'>): TruckSpot[] => p.rows.flat();

/**
 * Frase per chi legge lo schermo: «Cassone dalla cabina alle porte: camion n. 1: fermata 3, Bar …; …». Con le pedane
 * lette (P10b, interruttore acceso): «camion n. 2: fermata 1, Bar … · …0001 letta».
 */
export function truckAria(p: TruckPlan, reads?: ReadonlyMap<number, string>): string {
  return `Cassone dalla ${TRUCK_TEXT.cab} alle ${TRUCK_TEXT.doors}, ${p.across} pedane affiancate: ${truckSpots(p).map(s => TRUCK_TEXT.spot(s.n, s.stop, s.customer, reads?.get(s.n))).join('; ')}${p.outText ? `. ${p.outText}` : ''}`;
}

/* ----- P10b (17/12/2026): pedane lette nei numeri del camion, fila e lato, stampa per il reparto ----- */

/** «fila 2, sinistra»: fila contata dalla cabina, lato guardando dalle porte (come entra il magazziniere). */
export function truckWhere(n: number, across: TruckAcross): string {
  const i = Math.max(0, Math.floor(n) - 1);
  return TRUCK_TEXT.where(Math.floor(i / across) + 1, TRUCK_TEXT.sideNames[across][i % across]);
}

type TruckPallets = {
  palletCfg?: Pick<PalletCfg, 'on'>; pallets?: Pick<CellPallet, 'c' | 's' | 'o' | 'u'>[];
  /** Ordini con il piano (plan.at = ora dell'ultimo cambio di giorno, mezzo o fermata, load.plan in lib/domain.ts). */
  orders?: { id: string; plan?: { at?: string } }[];
};
type TruckLoad = { vehicle: TruckVehicle; loadOrder: TruckStop[] };

/**
 * Pedane già sul camion lette PRIMA dell'ultimo cambio del piano di un ordine di questo camion (collaudo P10b, difetto
 * 1, 17/12/2026). Il gestionale non sa dove sono finite davvero: se l'elenco non è vuoto, truckReadsOf non mette numeri
 * (niente pedane disegnate su un numero che non è il loro), Carichi mostra TRUCK_TEXT.movedAfterLoad e la Cella dice
 * «Porta … al camion» senza numero (truckSpotOf in pallets-load.ts). Una pedana letta dopo il cambio non conta: il
 * suo numero è quello del piano nuovo; `now` = la pedana che si sta caricando adesso (la sua lettura è di questo momento,
 * anche nell'anteprima dell'iPad che non ha ancora l'ora). Interruttore spento: sempre vuoto. Prova:
 * tests/truck-plan-pallets.test.ts, T21.
 */
export function truckMovedAfterLoad(state: TruckPallets, load: TruckLoad, now?: string): string[] {
  if (state.palletCfg?.on !== true || !state.pallets?.length) return [];
  const ids = new Set(load.loadOrder.flatMap(s => s.orderIds ?? []));
  const changed = (state.orders ?? []).filter(o => ids.has(o.id)).map(o => o.plan?.at ?? '').reduce((a, b) => (b > a ? b : a), '');
  if (!changed) return [];
  return state.pallets.filter(p => p.s === 'k' && p.c !== now && p.o !== undefined && ids.has(p.o) && (p.u ?? '') < changed)
    .sort((a, b) => (a.u ?? '').localeCompare(b.u ?? '') || a.c.localeCompare(b.c)).map(p => p.c);
}

/**
 * Pedane lette nei numeri del camion: numero sul camion → codice della pedana caricata (s = k). Solo a interruttore
 * acceso (spento = mappa vuota, il camion è quello di P10a). Le pedane di una fermata prendono i suoi numeri, dal
 * primo, nell'ordine in cui sono state lette (ora dell'ultima lettura, poi codice): è la stessa regola di
 * truckNumberOf (pallets-load.ts), così il disegno e la Cella dicono lo stesso numero. Le pedane di ordini non su
 * questo camion non hanno numero; quelle oltre i posti della fermata nemmeno (restano fra le pedane che non entrano).
 * Se il piano è cambiato dopo il carico (truckMovedAfterLoad) nessun numero.
 */
export function truckReadsOf(state: TruckPallets, load: TruckLoad): Map<number, string> {
  const out = new Map<number, string>();
  if (state.palletCfg?.on !== true || !state.pallets?.length) return out;
  if (truckMovedAfterLoad(state, load).length) return out; // piano cambiato dopo il carico: numeri non più sicuri
  const plan = truckPlan(load);
  for (const step of plan.sequence) {
    if (step.first === undefined) continue;
    const ids = new Set(load.loadOrder.find(s => s.index === step.stop)?.orderIds ?? []);
    const mine = state.pallets.filter(p => p.s === 'k' && p.o !== undefined && ids.has(p.o))
      .sort((a, b) => (a.u ?? '').localeCompare(b.u ?? '') || a.c.localeCompare(b.c));
    mine.slice(0, step.last! - step.first + 1).forEach((p, i) => out.set(step.first! + i, p.c));
  }
  return out;
}

/** Lavoro di stampa «Stampa per il reparto»: il lavoro 'carico' di un mezzo con il segno reparto (carichi-print.tsx). */
export type RepartoJob = Extract<CarichiJob, { kind: 'carico' }> & { reparto: true };
export const repartoJob = (day: string, vehicleId: string): RepartoJob => ({ kind: 'carico', day, vehicleIds: [vehicleId], withVehicleSheets: true, withPlacards: false, reparto: true });
export const isReparto = (job: CarichiJob): job is RepartoJob => (job as Partial<RepartoJob>).reparto === true;

/** Ordini del camion ancora da caricare, in ordine di carico (prima l'ultima consegna): un Foglio di carico ciascuno. */
export function repartoOrderIds(load: { loadOrder: { groups: Pick<StopGroup, 'orderIds' | 'departed'>[] }[] }): string[] {
  return [...new Set(load.loadOrder.flatMap(s => s.groups.filter(g => !g.departed).flatMap(g => g.orderIds)))];
}
