/**
 * Pedane di un cliente (carichi, decisioni di Teo del 10/12/2026, D1 e D2): ogni articolo ha la sua pedana
 * (cartoni per strato × strati; vuoto = 9 × 6 = 54). Calcolo puro, uguale su schermo, scheda, cartelli e bolla:
 * 0) le voci dello stesso articolo (productId) si sommano prima di tutto: A 30 + A 30 = A 60 → 1 intera + 1 da 6;
 *    lotti nell'ordine delle voci, lo stesso lotto una volta sola; regola e codice della prima voce;
 * 1) per articolo, in ordine di codice, prima le pedane intere, riempite con i lotti nell'ordine dato (FEFO);
 * 2) il resto = strati pieni + uno strato di sciolti;
 * 3) i resti si uniscono solo con la stessa base (cartoni per strato), dal resto più alto, nella prima pedana dove
 *    gli strati stanno sotto il minimo degli strati degli articoli che ci sono, altrimenti in una pedana nuova;
 * 4) numerazione: prima le intere, poi le altre nell'ordine in cui sono nate;
 * 5) strati pieni sotto, sciolti in cima.
 * Un solo cliente per pedana: chi chiama passa gli articoli di un cliente (o di un ordine con il rif. del cliente).
 */
import { DEFAULT_CARTONS_PER_LAYER, DEFAULT_LAYERS_PER_PALLET, type Product } from './domain.ts';

export type PalletRule = { perLayer: number; layers: number; perPallet: number; isDefault: boolean };
export type PalletLot = { lotId: string; lot: string; expiry: string; cartons: number };
export type PalletItem = { productId: string; code: string; rule: PalletRule; lots: PalletLot[] };
export type PalletRow = { productId: string; code: string; lotId: string; lot: string; expiry: string; cartons: number };
export type PalletLayer = { code: string; cartons: number; full: boolean };
export type Pallet = { index: number; kind: 'intera' | 'strati' | 'mista'; cartons: number; layers: PalletLayer[]; rows: PalletRow[] };
export type PalletPlan = { pallets: Pallet[]; count: number; full: number; cartons: number; loose: number; defaultRule: string[] };

const valid = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 && v <= max;

/** Regola di pedana dell'articolo: un valore assente o non valido vale quello di base (isDefault: da verificare in cella). */
export function palletRule(p: Pick<Product, 'cartonsPerLayer' | 'layersPerPallet'>): PalletRule {
  const perLayer = valid(p.cartonsPerLayer, 99) ? p.cartonsPerLayer : DEFAULT_CARTONS_PER_LAYER;
  const layers = valid(p.layersPerPallet, 30) ? p.layersPerPallet : DEFAULT_LAYERS_PER_PALLET;
  return { perLayer, layers, perPallet: perLayer * layers, isDefault: !valid(p.cartonsPerLayer, 99) || !valid(p.layersPerPallet, 30) };
}

/**
 * Pedana dalla scheda articolo (campi scritti come testo): solo i prodotti finiti hanno la pedana; per gli altri tipi si
 * manda vuota (null), anche se prima erano stati scritti dei valori. Vuoto = regola di base 9 × 6.
 */
export function palletInput(kind: Product['kind'], perLayer: string, layers: string): { cartonsPerLayer: number | null; layersPerPallet: number | null } {
  const one = (v: string) => kind !== 'finished' || v.trim() === '' ? null : Number(v);
  return { cartonsPerLayer: one(perLayer), layersPerPallet: one(layers) };
}

/** Cartoni di una quantità: con CRT la quantità è già in cartoni; con altre unità i cartoni pieni e gli sciolti. */
export function cartonsOf(p: Pick<Product, 'unit' | 'unitsPerBox'>, quantity: number): { cartons: number; loose: number } {
  if (p.unit === 'CRT' || p.unitsPerBox <= 1) return { cartons: quantity, loose: 0 };
  return { cartons: Math.floor(quantity / p.unitsPerBox), loose: quantity % p.unitsPerBox };
}

/** Prende `count` cartoni dai lotti nell'ordine dato, a partire da dove si era arrivati. */
function take(item: PalletItem, left: number[], count: number): PalletRow[] {
  const rows: PalletRow[] = [];
  for (let i = 0; i < item.lots.length && count > 0; i++) {
    const n = Math.min(left[i], count);
    if (n <= 0) continue;
    const l = item.lots[i];
    rows.push({ productId: item.productId, code: item.code, lotId: l.lotId, lot: l.lot, expiry: l.expiry, cartons: n });
    left[i] -= n; count -= n;
  }
  return rows;
}

type Rest = { item: PalletItem; cartons: number; fullLayers: number; loose: number; used: number; rows: PalletRow[] };

/** Una voce per articolo (productId): lotti nell'ordine in cui arrivano, cartoni dello stesso lotto sommati. Non cambia le voci passate. */
function byProduct(items: PalletItem[]): PalletItem[] {
  const merged = new Map<string, PalletItem>();
  for (const item of items) {
    const into = merged.get(item.productId);
    if (!into) { merged.set(item.productId, { ...item, lots: item.lots.map(l => ({ ...l })) }); continue; }
    for (const l of item.lots) {
      const same = into.lots.find(x => x.lotId === l.lotId);
      if (same) same.cartons = Math.max(0, same.cartons) + Math.max(0, l.cartons); else into.lots.push({ ...l });
    }
  }
  return [...merged.values()];
}

export function palletPlan(items: PalletItem[]): PalletPlan {
  const sorted = byProduct(items)
    .map(item => ({ item, total: item.lots.reduce((t, l) => t + Math.max(0, l.cartons), 0) }))
    .filter(x => x.total > 0)
    .sort((a, b) => a.item.code.localeCompare(b.item.code));
  const fullPallets: Pallet[] = []; const rests: Rest[] = [];
  for (const { item, total } of sorted) {
    const left = item.lots.map(l => Math.max(0, l.cartons));
    const { perLayer, layers, perPallet } = item.rule;
    for (let k = 0; k < Math.floor(total / perPallet); k++) {
      fullPallets.push({ index: 0, kind: 'intera', cartons: perPallet, layers: Array.from({ length: layers }, () => ({ code: item.code, cartons: perLayer, full: true })), rows: take(item, left, perPallet) });
    }
    const rest = total % perPallet;
    if (rest) {
      const fullLayers = Math.floor(rest / perLayer); const loose = rest % perLayer;
      rests.push({ item, cartons: rest, fullLayers, loose, used: fullLayers + (loose ? 1 : 0), rows: take(item, left, rest) });
    }
  }
  rests.sort((a, b) => b.used - a.used || a.item.code.localeCompare(b.item.code));
  const open: { perLayer: number; minLayers: number; used: number; rests: Rest[] }[] = [];
  for (const r of rests) {
    const target = open.find(p => p.perLayer === r.item.rule.perLayer && p.used + r.used <= Math.min(p.minLayers, r.item.rule.layers));
    if (target) { target.rests.push(r); target.used += r.used; target.minLayers = Math.min(target.minLayers, r.item.rule.layers); }
    else open.push({ perLayer: r.item.rule.perLayer, minLayers: r.item.rule.layers, used: r.used, rests: [r] });
  }
  const others: Pallet[] = open.map(p => {
    const full = p.rests.flatMap(r => Array.from({ length: r.fullLayers }, () => ({ code: r.item.code, cartons: p.perLayer, full: true })));
    const loose = p.rests.filter(r => r.loose).map(r => ({ code: r.item.code, cartons: r.loose, full: false }));
    return { index: 0, kind: p.rests.length > 1 ? 'mista' : 'strati', cartons: p.rests.reduce((t, r) => t + r.cartons, 0), layers: [...full, ...loose], rows: p.rests.flatMap(r => r.rows) };
  });
  const pallets = [...fullPallets, ...others].map((p, i) => ({ ...p, index: i + 1 }));
  return {
    pallets, count: pallets.length, full: fullPallets.length,
    cartons: pallets.reduce((t, p) => t + p.cartons, 0),
    loose: rests.reduce((t, r) => t + r.loose, 0),
    defaultRule: sorted.filter(x => x.item.rule.isDefault).map(x => x.item.code),
  };
}

/**
 * In una riga: «3 pedane: 2 intere + 1 da 42», «2 pedane: 1 intera + 1 mista da 36»,
 * «1 pedana: 42 cartoni · 4 strati + 6 sciolti», «1 pedana: 1 intera», «nessuna pedana».
 */
export function palletSummaryText(plan: Pick<PalletPlan, 'pallets' | 'count' | 'full'>): string {
  if (!plan.count) return 'nessuna pedana';
  if (plan.count === 1 && !plan.full) {
    const p = plan.pallets[0]; const layers = p.layers.filter(l => l.full).length; const loose = p.layers.filter(l => !l.full).reduce((t, l) => t + l.cartons, 0);
    const parts = [layers ? `${layers} ${layers === 1 ? 'strato' : 'strati'}` : '', loose ? `${loose} ${loose === 1 ? 'sciolto' : 'sciolti'}` : ''].filter(Boolean).join(' + ');
    return `1 pedana: ${p.cartons} cartoni${parts ? ` · ${parts}` : ''}`;
  }
  const parts = [plan.full ? `${plan.full} ${plan.full === 1 ? 'intera' : 'intere'}` : '', ...plan.pallets.filter(p => p.kind !== 'intera').map(p => `1 ${p.kind === 'mista' ? 'mista ' : ''}da ${p.cartons}`)].filter(Boolean);
  return `${plan.count} ${plan.count === 1 ? 'pedana' : 'pedane'}: ${parts.join(' + ')}`;
}
