/**
 * Camion disegnato (pezzo P10a delle pedane, 15/12/2026): un solo calcolo per lo schermo (`cassone()` in loads-view.ts)
 * e per la stampa (`vehicleSheet()` in load-sheet.ts). Il cassone si riempie dalla cabina alle porte, una fila alla
 * volta, con le pedane in ordine di carico (prima l'ultima consegna). Ogni posto ha il suo numero sul camion `n`
 * (1 = cabina): a video e in stampa si scrive sempre «camion n. 4», mai «posto» (in cella «posto» è solo il cartello L).
 * Le pedane che non entrano restano fuori, senza spostare niente: lo dice «2 pedane non entrano: fermata 1».
 * Campi facoltativi del mezzo: `across` (pedane affiancate, 2 o 3; vuoto = 2, come prima) e `lift` (sponda idraulica).
 * Le scritte stanno qui (TRUCK_TEXT); nell'onda B il pezzo P1 le sposta in lib/pedane-parole.ts.
 */
import type { Vehicle } from './domain.ts';
import type { Stop } from './day-loads.ts';

/** Scritte del camion, a video e in stampa. */
export const TRUCK_TEXT = {
  sheet: 'Foglio del camion',
  sheetUpper: 'FOGLIO DEL CAMION',
  sheets: 'Fogli del camion',
  cab: 'cabina',
  doors: 'porte',
  lift: 'SPONDA IDRAULICA',
  acrossLabel: 'Pedane affiancate',
  acrossHelp: '2 o 3 pedane una accanto all’altra, dalla cabina alle porte.',
  liftLabel: 'Sponda idraulica',
  number: (n: number) => `camion n. ${n}`,
  numbers: (first: number, last: number) => first === last ? `camion n. ${first}` : `camion n. ${first}-${last}`,
  step: (k: number, stop: number) => `Carica ${k}°: fermata ${stop}`,
  out: (count: number, stops: number[]) => `${count} ${count === 1 ? 'pedana non entra' : 'pedane non entrano'}: ${stops.length === 1 ? 'fermata' : 'fermate'} ${stops.join(', ')}`,
  free: 'libero',
  spot: (n: number, stop?: number, customer?: string) => `${TRUCK_TEXT.number(n)}: ${stop ? `fermata ${stop}${customer ? `, ${customer}` : ''}` : TRUCK_TEXT.free}`,
} as const;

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

type TruckStop = Pick<Stop, 'index' | 'customer'> & Partial<Pick<Stop, 'loadIndex' | 'loadPallets' | 'counted' | 'pallets' | 'status'>>;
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

/** Frase per chi legge lo schermo: «Cassone dalla cabina alle porte: camion n. 1: fermata 3, Bar …; …». */
export function truckAria(p: TruckPlan): string {
  return `Cassone dalla ${TRUCK_TEXT.cab} alle ${TRUCK_TEXT.doors}, ${p.across} pedane affiancate: ${truckSpots(p).map(s => TRUCK_TEXT.spot(s.n, s.stop, s.customer)).join('; ')}${p.outText ? `. ${p.outText}` : ''}`;
}
