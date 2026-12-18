/**
 * Le pedane seguono il lotto (flusso completo, pezzo F4b; R1 del progetto v3/v4). Funzioni pure, senza stato.
 *
 * Quando l'amministrazione corregge un lotto (`order.fixShippedLot` dopo la partenza, `order.swapLot` su un pronto vecchio),
 * le pedane confermate devono dire il lotto vero. Se la pagina non manda le pedane riscritte, il dominio usa la proposta di
 * `swapInPallets`: toglie i cartoni del lotto vecchio partendo dall'ultima pedana e mette lo stesso numero di cartoni del
 * lotto nuovo nelle stesse pedane. La versione si segna `auto: true` e lo storico dice «controlla sul foglio».
 * Prove: tests/pallets-follow-lot.test.ts (anche la prova a caso con seme fisso 20261215).
 */
import type { LoadPallet } from './domain.ts';

/** Cartoni per lotto su tutte le pedane: lotId → cartoni. */
export function palletSums(pallets: readonly LoadPallet[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const p of pallets) for (const [lotId, q] of p.r) sums.set(lotId, (sums.get(lotId) ?? 0) + q);
  return sums;
}

/**
 * Nuove pedane con `quantity` cartoni del lotto `fromLotId` passati al lotto `toLotId`, nelle stesse pedane.
 * - Si parte dall'ultima pedana e si va all'indietro: si toglie dal lotto vecchio quanto c'è, fino a `quantity`.
 * - Il lotto nuovo va nella stessa pedana: si somma alla sua riga se c'è già, altrimenti prende il posto del lotto vecchio
 *   (se è finito) o va subito dopo.
 * - Numero, ordine e tipo delle pedane non cambiano; nessuna riga resta a 0. Le pedane di partenza non si toccano.
 * Se il lotto vecchio sulle pedane è meno di `quantity`, si sposta quello che c'è: le somme non tornano e lo dice
 * `palletsMismatch` del dominio («pedane da ricontrollare»).
 */
export function swapInPallets(pallets: readonly LoadPallet[], fromLotId: string, toLotId: string, quantity: number): LoadPallet[] {
  const out: LoadPallet[] = pallets.map(p => ({ k: p.k, r: p.r.map(([lotId, q]) => [lotId, q] as [string, number]) }));
  if (fromLotId === toLotId) return out;
  let left = quantity;
  for (let i = out.length - 1; i >= 0 && left > 0; i--) {
    const rows = out[i].r;
    const at = rows.findIndex(([lotId]) => lotId === fromLotId);
    if (at < 0) continue;
    const take = Math.min(left, rows[at][1]);
    left -= take;
    rows[at][1] -= take;
    const target = rows.find(([lotId]) => lotId === toLotId);
    if (target) target[1] += take;
    else if (rows[at][1] === 0) rows[at] = [toLotId, take];
    else rows.splice(at + 1, 0, [toLotId, take]);
    out[i].r = rows.filter(([, q]) => q > 0);
  }
  return out;
}
