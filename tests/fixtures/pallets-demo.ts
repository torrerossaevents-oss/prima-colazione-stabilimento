/**
 * Pedane di prova (P1, 15/12/2026) per tests/pallets-*.test.ts e scripts/bench-pallets.ts. Solo dati «PROVA».
 * Lotti con identificativi lunghi come quelli veri (36 caratteri, come crypto.randomUUID): il peso misurato è il caso peggiore.
 */
import type { CellPallet, PalletStatus } from '../../lib/pallets.ts';

/** Generatore a seme fisso (mulberry32): stessi casi a ogni giro. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Identificativo di 36 caratteri, come un lotto vero, ricavato da un numero (stesso numero = stesso lotto). */
export const demoLotId = (k: number) => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`;
/** Codice pedana P + aammgg + 4 cifre. */
export const demoCode = (day: string, n: number) => `P${day.slice(2, 4)}${day.slice(5, 7)}${day.slice(8, 10)}${String(n).padStart(4, '0')}`;
/** Cartello del posto in cella: LA01 … LH40. */
export const demoPlace = (k: number) => `L${'ABCDEFGH'[k % 8]}${String(1 + (Math.floor(k / 8) % 40)).padStart(2, '0')}`;

/** Una pedana di prova con tutti i campi che può avere in cella (caso peggiore per il peso). */
export function demoPallet(opts: { day: string; n: number; rows: [string, number][]; s?: PalletStatus; place?: string; order?: string; at?: string }): CellPallet {
  const at = opts.at ?? `${opts.day}T07:30:00.000Z`;
  const p: CellPallet = { c: demoCode(opts.day, opts.n), s: opts.s ?? 'c', r: opts.rows, src: demoLotId(900_000 + opts.n), f: 1, fs: at, u: at, d: opts.day };
  if (opts.place) p.l = opts.place;
  if (opts.order) p.o = opts.order;
  return p;
}
