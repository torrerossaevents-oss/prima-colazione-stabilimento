/**
 * Bozze per la bolla (decisioni di Teo del 10 e dell'11/12/2026): la base comune di riepilogo da copiare, CSV e file per
 * TeamSystem Azienda Cloud (BOLSEQ). Un documento per cliente + indirizzo (o ritiro) + rif. ordine del cliente + tipo; il numero lo dà solo
 * TeamSystem, qui non c'è. Righe dal pronto, pedane contate al pronto (altrimenti il piano delle pedane), giorno del
 * trasporto = giorno di carico, nota del surgelato in fondo. Calcolo puro: today da fuori, nessuna lettura del server.
 */
import { DOC_KIND_NAMES, activeOrder, nextShipmentNumber, openOrderLines, orderSheetCode, orderShipments, type CustomerRef, type DocKind, type Order, type State } from './domain.ts';
import { groupPalletPlan, itemsOfOrder } from './pallet-config.ts';
import { cartonsOf } from './pallet-plan.ts';
import { orderLoadDay, orderLoadVehicle } from './day-loads.ts';
import { tsGroups, tsRef, tsState, type TsState } from './ts-flow.ts';

/** Nota in fondo al documento quando l'amministrazione non ne ha scritta un'altra (Configurazione › Carichi e documenti). */
export const FOOT_NOTES_DEFAULT = 'Prodotto surgelato – conservare a −18 °C o più freddo.';
export const TRANSPORT_REASON_DEFAULT = 'Vendita';

export type BollaRow = { productId: string; code: string; description: string; unit: string; quantity: number; cartons: number; lotId: string; lot: string; expiry: string };
export type BollaDraft = {
  /** Stabile: ordini ordinati uniti con «+» e «-U» con l'uscita. */
  id: string;
  /** Riferimento del gestionale per il file e per il ritorno («PC 90B910BE-1»). */
  ref: string;
  orderIds: string[]; n: number; sheetCode: string;
  kind: DocKind; kindName: string; transportReason: string;
  customer: { known: boolean; name: string; code?: string; vatNumber?: string; taxCode?: string; address?: string; cap?: string; city?: string; province?: string };
  delivery: 'noi' | 'ritira'; destination?: string;
  /** Trasporto a cura del mittente (noi) o del destinatario (ritira). */
  carrier: 'Mittente' | 'Destinatario';
  vehicleName?: string; plate?: string; driver?: string;
  transportDay: string; appearance: string; pieces: number; pallets: number; epalOut?: number;
  customerRef?: CustomerRef; footNotes: string; rows: BollaRow[]; warnings: string[]; tsState: TsState;
};

const dmy = (day: string) => day.split('-').reverse().join('/');

/** Righe da documentare di un ordine: il pronto; altrimenti le righe aperte (con l'avviso); per un ordine partito, l'ultima uscita. */
export function orderRows(o: Order): { lines: { lotId: string; quantity: number }[]; notReady: boolean } {
  if (o.status === 'prepared' && o.prepared) return { lines: o.prepared.lines.filter(l => l.quantity > 0).map(l => ({ lotId: l.lotId, quantity: l.quantity })), notReady: false };
  if (activeOrder(o)) return { lines: openOrderLines(o).map(l => ({ lotId: l.lotId, quantity: l.quantity - l.shipped })), notReady: o.status !== 'prepared' };
  const shipments = orderShipments(o); const last = Math.max(0, ...shipments.map(s => s.n));
  const sums = new Map<string, number>();
  for (const s of shipments) if (s.n === last) for (const q of s.quantities) sums.set(q.lotId, (sums.get(q.lotId) ?? 0) + q.quantity);
  return { lines: [...sums].map(([lotId, quantity]) => ({ lotId, quantity })), notReady: false };
}

export function bollaDrafts(state: State, orderIds: string[], today: string): BollaDraft[] {
  const products = new Map(state.products.map(p => [p.id, p])); const lots = new Map(state.lots.map(l => [l.id, l]));
  const customers = new Map((state.customers ?? []).map(c => [c.id, c]));
  const byId = new Map(state.orders.map(o => [o.id, o]));
  return tsGroups(state, orderIds).map(group => {
    const orders = group.orderIds.map(id => byId.get(id)!);
    const first = orders[0]; const c = first.customerId ? customers.get(first.customerId) : undefined;
    const n = first.prepared?.n ?? (activeOrder(first) ? nextShipmentNumber(first) : Math.max(1, nextShipmentNumber(first) - 1));
    const refs = new Set(orders.map(o => o.ts?.ref));
    const ref = refs.size === 1 && first.ts ? first.ts.ref : tsRef(group.orderIds, n);
    const warnings: string[] = [];
    // Righe per lotto, in ordine di codice e di scadenza (come il foglio).
    const sums = new Map<string, number>(); let notReady = false;
    for (const o of orders) { const r = orderRows(o); notReady ||= r.notReady; for (const l of r.lines) sums.set(l.lotId, (sums.get(l.lotId) ?? 0) + l.quantity); }
    if (notReady) warnings.push('Ordine non ancora pronto: righe da preparare.');
    const rows: BollaRow[] = [];
    for (const [lotId, quantity] of sums) {
      const lot = lots.get(lotId); const p = lot && products.get(lot.productId); if (!lot || !p) continue;
      rows.push({ productId: p.id, code: p.code, description: p.name, unit: p.unit, quantity, cartons: cartonsOf(p, quantity).cartons, lotId, lot: lot.code, expiry: lot.expiry });
    }
    rows.sort((a, b) => a.code.localeCompare(b.code) || (a.expiry || '9999').localeCompare(b.expiry || '9999') || a.lot.localeCompare(b.lot));
    const departed = orders.map(o => !activeOrder(o) ? o.documents.filter(d => d.quantities?.length).at(-1) : undefined).find(d => d?.load);
    const transportDay = departed?.load?.day ?? orderLoadDay(first) ?? today;
    if (rows.some(r => r.expiry && r.expiry < transportDay)) warnings.push('Lotto scaduto: non può partire.');
    // Pedane: quelle contate al pronto; altrimenti il piano delle pedane (scelte nel configuratore o automatiche).
    const ready = orders.filter(o => activeOrder(o));
    let pallets: number;
    if (departed?.load) pallets = departed.load.pallets;
    else if (ready.length && ready.every(o => o.status === 'prepared' && typeof o.prepared?.pallets === 'number')) pallets = ready.reduce((t, o) => t + (o.prepared!.pallets ?? 0), 0);
    else {
      const r = groupPalletPlan(state, ready, o => itemsOfOrder(state, o, o.status === 'prepared' ? 'pronto' : 'aperte'));
      pallets = r.plan.count;
      if (r.stale.length) warnings.push(`Pedane da rifare: ${first.customer}`);
    }
    if (!c) warnings.push('Cliente non in anagrafica: in TeamSystem va scelto a mano.');
    else if (!c.vatNumber && !c.taxCode) warnings.push('Mancano partita IVA e codice fiscale.');
    const pieces = rows.reduce((t, r) => t + r.cartons, 0);
    const epalOut = departed?.load?.epalOut;
    const customerRef = orders.find(o => o.customerRef)?.customerRef;
    // Una sola regola, la stessa delle mancanze (orderLoadVehicle; revisione del reparto 17/12/2026): il mezzo delle pedane
    // confermate; altrimenti quello attivo del piano; se manca, l'unico mezzo attivo con l'ATP valido nel giorno del
    // trasporto (collaudo dell'unione, difetto 2). Senza conferma, un mezzo spento o non proponibile non va nella bozza.
    const plan = orderLoadVehicle(state, first, transportDay);
    const vehicleName = departed?.load?.vehicleName ?? plan?.name; const plate = departed?.load?.plate ?? plan?.plate; const driver = departed?.load?.driver;
    const footNotes = `${state.carichi?.footNotes ?? FOOT_NOTES_DEFAULT}${epalOut ? ` EPAL a rendere: consegnate ${epalOut}.` : ''}${customerRef ? ` Vs. ordine n. ${customerRef.number}${customerRef.date ? ` del ${dmy(customerRef.date)}` : ''}.` : ''}`;
    const sorted = [...group.orderIds].sort();
    return {
      id: `${sorted.join('+')}-U${n}`, ref, orderIds: group.orderIds, n, sheetCode: activeOrder(first) ? orderSheetCode(first) : '',
      kind: group.kind, kindName: DOC_KIND_NAMES[group.kind], transportReason: state.carichi?.transportReason ?? TRANSPORT_REASON_DEFAULT,
      customer: c
        ? { known: true, name: c.name, code: c.code, ...(c.vatNumber ? { vatNumber: c.vatNumber } : {}), ...(c.taxCode ? { taxCode: c.taxCode } : {}), ...(c.legalAddress ? { address: c.legalAddress } : {}), ...(c.legalCap ? { cap: c.legalCap } : {}), ...(c.legalCity ? { city: c.legalCity } : {}), ...(c.legalProvince ? { province: c.legalProvince } : {}) }
        : { known: false, name: first.customer },
      delivery: first.delivery === 'ritira' ? 'ritira' : 'noi', ...(first.delivery !== 'ritira' && (first.deliveryAddress ?? first.destination) ? { destination: first.deliveryAddress ?? first.destination } : {}),
      carrier: first.delivery === 'ritira' ? 'Destinatario' : 'Mittente',
      ...(vehicleName ? { vehicleName } : {}), ...(plate ? { plate } : {}), ...(driver ? { driver } : {}),
      transportDay, appearance: `Cartoni su ${pallets} ${pallets === 1 ? 'pedana' : 'pedane'} EPAL`, pieces, pallets, ...(epalOut !== undefined ? { epalOut } : {}),
      ...(customerRef ? { customerRef } : {}), footNotes, rows, warnings, tsState: tsState(first),
    };
  });
}
