/**
 * Casi a caso (seme fisso) per il file BOLSEQ con e senza il prezzo del gestionale (PR H, pezzo G4, 14/12/2026).
 * Solo dati inventati, con «PROVA». Lo stesso seme dà sempre gli stessi casi: l'impronta del file a interruttore spento
 * è stata calcolata sul codice di prima di G4 (commit 4a8088a) e non deve cambiare.
 */
import type { BollaDraft, BollaRow } from '../../lib/bolla.ts';
import type { LinePrice } from '../../lib/domain.ts';
import { trialVat } from '../../lib/trial.ts';

/** Generatore mulberry32: numeri fra 0 e 1, sempre gli stessi a parità di seme. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Parte di una riga con il suo prezzo (la stessa forma di PrezzoParte, scritta qui per non dipendere dal codice provato). */
export type ParteCaso = { quantity: number; price: LinePrice | null; listDate?: string; riporto?: { fromOrderId: string; fromCustomerOrderNo?: string; fromDate: string } };
export type Caso = { drafts: BollaDraft[]; prezzi: Record<string, ParteCaso[][]>; codiciClienti: boolean; nota?: string };

const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

export function casoBolseq(r: () => number, k: number): Caso {
  const int = (min: number, max: number) => min + Math.floor(r() * (max - min + 1));
  const pick = <T,>(xs: readonly T[]) => xs[int(0, xs.length - 1)];
  const drafts: BollaDraft[] = []; const prezzi: Record<string, ParteCaso[][]> = {};
  const nDrafts = int(1, 3);
  for (let j = 0; j < nDrafts; j++) {
    const day = addDays('2026-12-14', int(-5, 40));
    const rows: BollaRow[] = []; const parts: ParteCaso[][] = [];
    const nRows = int(1, 4);
    for (let i = 0; i < nRows; i++) {
      const unit = r() < 0.06 ? 'pz' : 'CRT';
      const quantity = int(1, 200);
      rows.push({ productId: `p${i}`, code: `PROVA-${String.fromCharCode(65 + i)}${int(1, 9)}`, description: `Articolo PROVA ${i + 1}`, unit, quantity, cartons: unit === 'CRT' ? quantity : Math.max(1, Math.floor(quantity / 6)), lotId: `l${k}-${j}-${i}`, lot: `2612${String(int(1, 28)).padStart(2, '0')}`, expiry: addDays(day, int(30, 400)) });
      // Da 1 a 3 parti che sommano la quantità; ogni parte con un prezzo, a volte mancante, vecchio, da controllare o a mano.
      const cuts = Math.min(quantity, int(1, 3)); const out: ParteCaso[] = []; let left = quantity;
      for (let c = 0; c < cuts; c++) {
        const q = c === cuts - 1 ? left : int(1, left - (cuts - 1 - c)); left -= q;
        if (r() < 0.12) { out.push({ quantity: q, price: null }); continue; }
        const price: LinePrice = { unit: Math.round((0.5 + r() * 20) * 1000) / 1000, list: int(1, 8) };
        if (r() < 0.25) price.discounts = r() < 0.5 ? [10] : [10, 5];
        if (r() < 0.08) price.check = true;
        if (r() < 0.1) price.source = 'manuale';
        const listDate = addDays(day, -int(0, 60));
        const riporto = r() < 0.3 ? { fromOrderId: `o${k}${j}${i}${c}`, fromDate: addDays(day, -int(1, 50)), ...(r() < 0.5 ? { fromCustomerOrderNo: `45${int(10, 99)}` } : {}) } : undefined;
        out.push({ quantity: q, price, ...(r() < 0.9 ? { listDate } : {}), ...(riporto ? { riporto } : {}) });
      }
      // A volte due parti uguali: il file non deve dividere la riga.
      if (out.length > 1 && r() < 0.2) out[1] = { ...out[1], price: out[0].price, listDate: out[0].listDate };
      parts.push(out);
    }
    const vat = r() < 0.08 ? '' : trialVat(`9${String(int(0, 999999999)).padStart(9, '0')}`);
    const ref = r() < 0.5 ? { number: `ODA-${int(1, 99999)}`, ...(r() < 0.5 ? { date: addDays(day, -2) } : {}) } : undefined;
    const d = {
      id: `ORD${k}-${j}-U1`, ref: `PC ORD${k}-${j}-1`, orderIds: [`ORD${k}-${j}`], n: 1, sheetCode: 'PROVA',
      kind: r() < 0.85 ? 'DDT' : 'FA', kindName: 'Documento', transportReason: 'Vendita',
      customer: { known: true, name: `Cliente PROVA ${k}-${j}${r() < 0.2 ? ' con un nome molto lungo che non sta nel campo' : ''}`, code: String(int(1, 99999)), vatNumber: vat, address: `Via PROVA ${int(1, 99)}`, cap: '00100', city: 'Città di Prova', province: 'RM' },
      delivery: r() < 0.5 ? 'noi' : 'ritira', ...(r() < 0.3 ? { destination: 'Magazzino PROVA' } : {}), carrier: 'Mittente',
      ...(r() < 0.5 ? { plate: 'AB123CD' } : {}),
      transportDay: day, appearance: 'Cartoni', pieces: rows.reduce((t, x) => t + x.cartons, 0), pallets: int(1, 4),
      ...(ref ? { customerRef: ref } : {}), footNotes: 'Nota PROVA', rows, warnings: [], tsState: 'nessuno',
    } as BollaDraft;
    drafts.push(d); prezzi[d.id] = parts;
  }
  return { drafts, prezzi, codiciClienti: r() < 0.5, ...(r() < 0.3 ? { nota: 'Nota del file PROVA' } : {}) };
}

/** I 300 casi del seme fisso. */
export const SEME = 20261214;
export function casi(n = 300): Caso[] {
  const r = rng(SEME);
  return Array.from({ length: n }, (_, k) => casoBolseq(r, k));
}
