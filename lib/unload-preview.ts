/**
 * Flusso completo, pezzo F8b: riepilogo prima di salvare il numero del documento (finestra «TeamSystem»). Per ogni ordine
 * del documento: cliente, lotti e cartoni del carico confermato, pedane e mezzo, e «si scarica adesso: sì/no, perché».
 * La risposta viene da unloadBlock (lib/domain.ts, F6), chiamata su una copia dell'ordine con il numero che si sta per
 * salvare: la stessa regola che ts.issue usa subito dopo. Calcolo puro, niente stato modificato.
 */
import { docSeriesKey, LOAD_PALLET_KIND_NAMES, nextShipmentNumber, normalizeDocNumber, orderTsSig, unloadBlock, type DocKind, type Order, type State } from './domain.ts';

export type UnloadPreview = {
  orderId: string; customer: string;
  /** «00123 · lotto 261204 · 54 CRT» per riga del carico. */
  lots: string[];
  /** «64 CRT» (più unità: «64 CRT + 2 KG»). */
  total: string;
  /** «2 pedane: P1 intera, P2 resto · Furgone PROVA 1», oppure perché non ci sono. */
  pallets: string;
  unload: boolean;
  /** Sì: cosa succede. No: il motivo di unloadBlock. */
  why: string;
};

const nf = (v: number) => new Intl.NumberFormat('it-IT').format(v);

function loadText(state: State, o: Order): string {
  const last = o.prepared?.loads?.at(-1);
  const vehicle = last?.vehicleId ? (state.vehicles ?? []).find(v => v.id === last.vehicleId)?.name : undefined;
  const who = o.delivery === 'ritira' ? 'ritira il cliente' : vehicle ?? 'mezzo non scelto';
  if (last?.pallets.length) return `${nf(last.pallets.length)} ${last.pallets.length === 1 ? 'pedana' : 'pedane'}: ${last.pallets.map((p, i) => `P${i + 1} ${LOAD_PALLET_KIND_NAMES[p.k]}`).join(', ')} · ${who}`;
  if (o.prepared?.pallets) return `${nf(o.prepared.pallets)} ${o.prepared.pallets === 1 ? 'pedana' : 'pedane'} contate al pronto · ${who}`;
  return `pedane non confermate · ${who}`;
}

/**
 * orderIds: gli ordini dello stesso documento, nell'ordine dello stato (come li scarica ts.issue). Dal secondo in poi, se
 * il primo si scarica, il documento risulta condiviso: il mezzo serve solo al primo (domain.ts, unloadBlock).
 */
export function unloadPreview(state: State, orderIds: string[], kind: DocKind, number: string, day: string, today: string): UnloadPreview[] {
  const num = normalizeDocNumber(number) ?? number.trim();
  const ids = state.orders.filter(o => orderIds.includes(o.id)).map(o => o.id);
  let orders = state.orders;
  const out: UnloadPreview[] = [];
  // Come ts.issue: un ordine «da chiarire» ferma tutto il documento, il numero non si salva.
  const unclear = state.orders.find(o => ids.includes(o.id) && o.unclear);
  for (const id of ids) {
    const o = orders.find(x => x.id === id)!;
    const prev = o.ts;
    // Come ts.issue: lo stesso numero già scritto è la conferma (firma nuova); un ordine non ancora passato prende la firma di adesso.
    const confirm = Boolean(prev?.number && prev.date && prev.number === num && docSeriesKey(prev.kind, prev.date) === docSeriesKey(kind, day));
    const sigOk = confirm || !prev || prev.sig === undefined || orderTsSig(o) === prev.sig;
    const hypo: Order = { ...o, ts: { ...(prev ?? { ref: '', orders: ids }), n: prev?.n ?? o.prepared?.n ?? nextShipmentNumber(o), kind, number: num, date: day, sig: sigOk ? orderTsSig(o) : prev!.sig } };
    orders = orders.map(x => x.id === id ? hypo : x);
    const lines = o.prepared ? o.prepared.lines.filter(l => l.quantity > 0).map(l => ({ lotId: l.lotId, quantity: l.quantity })) : o.lines.filter(l => l.quantity > l.shipped).map(l => ({ lotId: l.lotId, quantity: l.quantity - l.shipped }));
    const totals = new Map<string, number>();
    const lots = lines.map(l => {
      const lot = state.lots.find(x => x.id === l.lotId); const p = state.products.find(x => x.id === lot?.productId); const unit = p?.unit ?? '';
      totals.set(unit, (totals.get(unit) ?? 0) + l.quantity);
      return `${p?.code ?? '—'} · lotto ${lot?.code ?? '—'} · ${nf(l.quantity)} ${unit}`.trim();
    });
    const total = [...totals].map(([u, q]) => `${nf(q)} ${u}`.trim()).join(' + ') || '0';
    const block = unclear ? `L’ordine di ${unclear.customer} è da chiarire: conferma prima il carico. Il numero non si salva.` : num && day ? unloadBlock({ ...state, orders }, hypo, today) : 'Manca il numero del documento di TeamSystem.';
    out.push({ orderId: id, customer: o.customer, lots, total, pallets: loadText(state, o), unload: !block, why: block ?? `il magazzino scende subito di ${total}, con i lotti del carico confermato.` });
    // Scaricato il primo, per gli altri ordini dello stesso documento il documento c'è già: condiviso.
    if (!block) orders = orders.map(x => x.id === id ? { ...hypo, documents: [...hypo.documents, { reference: '', at: '', quantities: [], doc: { kind, number: num, date: day } }] } : x);
  }
  return out;
}
