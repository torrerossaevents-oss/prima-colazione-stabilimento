/**
 * Casi a caso (seme fisso) per il file ORDSEQ con e senza il prezzo del gestionale (pezzo F12 del flusso completo,
 * 14/12/2026). Solo dati inventati, con «PROVA». Lo stesso seme dà sempre gli stessi casi: l'impronta del file senza
 * prezzo è stata calcolata sul codice di prima di F12 (ramo E dopo l'unione di H, 8106c26, dove ordseqFile è quello di
 * F11, dbc6f8e) e non deve cambiare.
 */
import type { OrdseqBozza } from '../../lib/teamsystem-ordseq.ts';
import { trialVat } from '../../lib/trial.ts';
import { rng, type ParteCaso } from './bolseq-casi.ts';

export type CasoOrdseq = { bozze: OrdseqBozza[]; prezzi: Record<string, ParteCaso[][]>; oggi: string; nota?: string };

const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

export function casoOrdseq(r: () => number, k: number): CasoOrdseq {
  const int = (min: number, max: number) => min + Math.floor(r() * (max - min + 1));
  const oggi = addDays('2026-12-14', int(-3, 3));
  const bozze: OrdseqBozza[] = []; const prezzi: Record<string, ParteCaso[][]> = {};
  const nBozze = int(1, 3);
  for (let j = 0; j < nBozze; j++) {
    const day = addDays(oggi, int(0, 40));
    const rows: OrdseqBozza['rows'] = []; const parts: ParteCaso[][] = [];
    const nRows = int(1, 4);
    for (let i = 0; i < nRows; i++) {
      // Quasi sempre cartoni; a volte pezzi (6 per cartone), a volte con pezzi sciolti (rifiuto).
      const pz = r() < 0.08;
      const cartons = int(1, 200);
      const loose = pz && r() < 0.3 ? int(1, 5) : 0;
      const quantity = pz ? cartons * 6 + loose : cartons;
      const lot = r() < 0.03 ? '' : `2612${String(int(1, 28)).padStart(2, '0')}${r() < 0.1 ? '-B' : ''}`;
      rows.push({ productId: `p${i}`, code: r() < 0.03 ? `PROVA-Ç${i}` : `PROVA-${String.fromCharCode(65 + i)}${int(1, 9)}`, description: `Articolo PROVA ${i + 1}${r() < 0.1 ? ' con una descrizione molto lunga che non sta' : ''}`, unit: pz ? 'pz' : 'CRT', quantity, cartons, loose, lotId: `l${k}-${j}-${i}`, lot, expiry: r() < 0.03 ? '' : addDays(day, int(30, 400)) });
      // Da 1 a 3 parti che sommano la quantità; ogni parte con un prezzo, a volte mancante, vecchio, da controllare o a mano.
      const cuts = Math.min(quantity, int(1, 3)); const out: ParteCaso[] = []; let left = quantity;
      for (let c = 0; c < cuts; c++) {
        const q = c === cuts - 1 ? left : int(1, left - (cuts - 1 - c)); left -= q;
        if (r() < 0.12) { out.push({ quantity: q, price: null }); continue; }
        const price: ParteCaso['price'] = { unit: Math.round((0.5 + r() * 20) * 1000) / 1000, list: int(1, 8) };
        if (r() < 0.25) price.discounts = r() < 0.5 ? [10] : [10, 5];
        if (r() < 0.08) price.check = true;
        if (r() < 0.1) price.source = 'manuale';
        const listDate = addDays(day, -int(0, 60));
        const riporto = r() < 0.3 ? { fromOrderId: `o${k}${j}${i}${c}`, fromDate: addDays(day, -int(1, 50)), ...(r() < 0.5 ? { fromCustomerOrderNo: `45${int(10, 99)}` } : {}) } : undefined;
        out.push({ quantity: q, price, ...(r() < 0.9 ? { listDate } : {}), ...(riporto ? { riporto } : {}) });
      }
      // A volte due parti uguali: il file non deve dividere la riga.
      if (out.length > 1 && r() < 0.2) out[1] = { ...out[1], price: out[0].price, listDate: out[0].listDate };
      // A volte (2%) parti che non tornano con la quantità della riga: prezzo non calcolato.
      if (r() < 0.02) out.pop();
      parts.push(out);
    }
    const vat = r() < 0.06 ? '' : trialVat(`9${String(int(0, 999999999)).padStart(9, '0')}`);
    const ref = r() < 0.5 ? { number: r() < 0.1 ? `ODA-PROVA-${int(1000, 9999)}` : `ODA-${int(1, 9999)}`, ...(r() < 0.5 ? { date: addDays(day, -2) } : {}) } : undefined;
    const delivery = r() < 0.5 ? 'noi' : 'ritira';
    const id = `ORD${k}-${j}-U1`;
    bozze.push({
      id, orderId: `ORD${k}-${j}`, n: 1, ref: `PC ORD${k}${j}-1`, kind: r() < 0.8 ? 'DDT' : 'FA',
      customer: { name: `Cliente PROVA ${k}-${j}${r() < 0.15 ? ' con un nome molto lungo che non sta nel campo' : ''}`, ...(r() < 0.95 ? { code: String(int(1, 99999)) } : {}), ...(vat ? { vatNumber: vat } : {}), address: `Via PROVA ${int(1, 99)}`, cap: '00100', city: 'Città di Prova', province: 'RM' },
      delivery, ...(delivery === 'noi' && r() < 0.5 ? { destination: 'Magazzino PROVA', ...(r() < 0.6 ? { destinationCode: String(int(1, 999)) } : {}) } : {}),
      deliveryDay: day, ...(ref ? { customerRef: ref } : {}), rows,
      blocchi: r() < 0.05 ? ['Manca la conferma del carico: nel file vanno solo lotti e quantità confermati dal magazzino.'] : [],
    });
    prezzi[id] = parts;
  }
  return { bozze, prezzi, oggi, ...(r() < 0.3 ? { nota: 'Nota del file PROVA' } : {}) };
}

/** I 300 casi del seme fisso (lo stesso del BOLSEQ di G4, con un generatore suo). */
export const SEME_ORDSEQ = 20261214;
export function casiOrdseq(n = 300): CasoOrdseq[] {
  const r = rng(SEME_ORDSEQ);
  return Array.from({ length: n }, (_, k) => casoOrdseq(r, k));
}
