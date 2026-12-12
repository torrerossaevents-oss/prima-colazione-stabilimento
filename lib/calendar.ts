/**
 * Calendario degli ordini (decisione di Teo dell'11/12/2026: «creami un bel calendario dove si possono vedere gli ordini
 * per quando sono e quando consegneremo»). Calcolo puro, nel browser, dallo stato che la pagina ha già: nessuna lettura
 * dal server, nessun orologio (today arriva da fuori). Al massimo 42 giorni per volta.
 * - Consegna di un ordine: plan.day, altrimenti la data consigliata (stessa regola del giorno di carico).
 * - Arrivato: il giorno di Roma di createdAt; gli ordini di prima non l'hanno e non compaiono fra gli arrivati.
 * - Partiti: nel giorno della partenza (load.day, altrimenti la data del documento, altrimenti il giorno della registrazione),
 *   con la stessa regola dei Carichi del giorno (lib/shipments.ts shipmentDay); le correzioni nel giorno della prima.
 * - Totali del giorno senza filtri (giro 1, punto 8): gli stessi di «Carichi del giorno» (dayLoads), con «di cui da produrre».
 * - Posti: solo dei mezzi attivi con l'ATP valido quel giorno; gli altri si elencano a parte (ATP scaduto o da scrivere).
 * - Gli annullati non si mostrano.
 */
import { addDays, atpExpiryDay, atpStatus, nextShipmentNumber, orderSearchText, orderWaitsProduction, todayRome, type Order, type State, type Vehicle } from './domain.ts';
import { itemsOfOrder, shipmentPalletPlan } from './pallet-config.ts';
import { palletPlan, palletRule, type PalletItem } from './pallet-plan.ts';
import { tsState } from './ts-flow.ts';
import { dayLoads } from './day-loads.ts';
import { departedDocs } from './shipments.ts';

export type CalendarStatus = 'da-preparare' | 'in-attesa' | 'pronto' | 'in-teamsystem' | 'documento-emesso' | 'partito' | 'in-ritardo';
/** Stati scritti a parole (design V2 7), nell'ordine della legenda. Il pronto si divide secondo TeamSystem. */
export const CALENDAR_STATUSES: readonly CalendarStatus[] = ['da-preparare', 'in-attesa', 'pronto', 'in-teamsystem', 'documento-emesso', 'partito', 'in-ritardo'];
export const STATUS_NAMES: Record<CalendarStatus, string> = { 'da-preparare': 'Da preparare', 'in-attesa': 'In attesa di produzione', pronto: 'Pronto', 'in-teamsystem': 'In TeamSystem', 'documento-emesso': 'Documento emesso', partito: 'Partito', 'in-ritardo': 'In ritardo' };

export type CalendarFilters = { customer?: string; delivery?: 'noi' | 'ritira'; status?: CalendarStatus; gdo?: boolean };
/** Una riga del giorno: un ordine da consegnare (attivo) o una partenza registrata quel giorno. */
export type CalendarEntry = { order: Order; kind: 'consegna' | 'partito'; status: CalendarStatus; crt: number; pallets: number; vehicleId?: string; vehicleName?: string };
/**
 * toProduce: parte dei cartoni ancora da produrre; atpOff: mezzi attivi che quel giorno non partono (posti non contati).
 * Giro 2 (punto 9): waitingCrt = cartoni degli ordini «aspetta tutto» del giorno (fuori dai carichi, «+ N CRT in attesa di
 * produzione»); slotsUsed = pedane sui mezzi con l'ATP valido; slotsOff = pedane su mezzi che non partono; slotsUnassigned = da assegnare.
 */
export type CalendarTotals = { crt: number; pallets: number; vehicles: number; slotsUsed: number; slotsTotal: number; toProduce: number; atpOff: { name: string; why: 'scaduto' | 'da scrivere' }[]; waitingCrt: number; slotsOff: number; slotsUnassigned: number };
export type CalendarDay = {
  day: string; received: Order[]; deliveries: CalendarEntry[]; counts: Record<CalendarStatus, number>; totals: CalendarTotals;
  holiday?: string; sunday: boolean; late: CalendarEntry[];
};

const WEEKDAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
export const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const utc = (day: string) => new Date(day + 'T12:00:00Z');
/** 0 = domenica … 6 = sabato, senza fuso orario. */
export const weekdayIndex = (day: string) => utc(day).getUTCDay();
export const isSunday = (day: string) => weekdayIndex(day) === 0;
/** «venerdì» */
export const weekdayName = (day: string) => WEEKDAYS[weekdayIndex(day)];
/** «Venerdì 12/12» */
export const dayShortText = (day: string) => `${cap(weekdayName(day))} ${day.slice(8)}/${day.slice(5, 7)}`;
/** «venerdì 12/12/2026» */
export const dayFullText = (day: string) => `${weekdayName(day)} ${day.split('-').reverse().join('/')}`;
/** «Venerdì 11 dicembre» */
export const dayLongText = (day: string) => `${cap(weekdayName(day))} ${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
/** «Dicembre 2026» */
export const monthText = (month: string) => `${cap(MONTHS[Number(month.slice(5, 7)) - 1])} ${month.slice(0, 4)}`;
/** Primo giorno del mese dopo (delta = 1) o prima (delta = −1): 'AAAA-MM'. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

export function deliveryDayOf(o: Pick<Order, 'plan' | 'date'>): string | undefined { return o.plan?.day ?? o.date; }
export function receivedDayOf(o: Pick<Order, 'createdAt'>): string | undefined { return o.createdAt ? todayRome(o.createdAt) : undefined; }

/** I 7 giorni da lunedì della settimana del giorno. */
export function weekOf(day: string): string[] {
  const monday = addDays(day, -((weekdayIndex(day) + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}
/** Settimane da lunedì a domenica che coprono il mese 'AAAA-MM'; inMonth = false per i giorni del mese prima o dopo. */
export function monthGrid(month: string): { day: string; inMonth: boolean }[][] {
  const first = month + '-01'; const last = addDays(shiftMonth(month, 1) + '-01', -1);
  const weeks: { day: string; inMonth: boolean }[][] = [];
  for (let start = weekOf(first)[0]; start <= last; start = addDays(start, 7)) weeks.push(weekOf(start).map(day => ({ day, inMonth: day.startsWith(month) })));
  return weeks;
}

/** Pasqua (algoritmo di Meeus/Jones/Butcher, calendario gregoriano): 'AAAA-MM-GG'. */
export function easterDay(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
const FIXED_HOLIDAYS: Record<string, string> = {
  '01-01': 'Capodanno', '01-06': 'Epifania', '04-25': 'Festa della Liberazione', '05-01': 'Festa del Lavoro', '06-02': 'Festa della Repubblica',
  '08-15': 'Ferragosto', '11-01': 'Ognissanti', '12-08': 'Immacolata', '12-25': 'Natale', '12-26': 'Santo Stefano',
};
/** Festa nazionale italiana del giorno (nome) oppure undefined. Le domeniche si segnano a parte (isSunday). */
export function italianHoliday(day: string): string | undefined {
  const fixed = FIXED_HOLIDAYS[day.slice(5)]; if (fixed) return fixed;
  const easter = easterDay(Number(day.slice(0, 4)));
  if (day === easter) return 'Pasqua';
  if (day === addDays(easter, 1)) return 'Lunedì dell’Angelo';
  return undefined;
}

/** Stato del calendario di un ordine; null per gli annullati (non si mostrano). */
export function statusOf(order: Order, today: string): CalendarStatus | null {
  if (order.status === 'cancelled') return null;
  if (order.status === 'dispatched') return 'partito';
  const day = deliveryDayOf(order);
  if (day && day < today) return 'in-ritardo';
  if (order.status === 'prepared') {
    // Pronto diviso secondo TeamSystem: passato (anche da rifare: il lavoro è in TeamSystem) o con il documento emesso.
    const ts = tsState(order);
    return ts === 'emesso' ? 'documento-emesso' : ts === 'passato' || ts === 'da-rifare' ? 'in-teamsystem' : 'pronto';
  }
  return orderWaitsProduction(order) ? 'in-attesa' : 'da-preparare';
}

type Source = Pick<State, 'products' | 'lots' | 'orders' | 'vehicles' | 'customers'>;
const activeVehicles = (state: Source) => (state.vehicles ?? []).filter(v => v.active);
/** Cartoni e pedane ancora da consegnare di un ordine attivo: con il pronto quelli del pronto (pedane del configuratore). */
function activeLoad(state: Source, order: Order): { crt: number; pallets: number } {
  const items = itemsOfOrder(state, order, order.status === 'prepared' ? 'pronto' : 'aperte');
  return { crt: cartonsOf(items), pallets: shipmentPalletPlan(state, order, items).plan.count };
}
const cartonsOf = (items: PalletItem[]) => items.reduce((t, i) => t + i.lots.reduce((s, l) => s + l.cartons, 0), 0);
/** Partenze di un ordine per giorno: cartoni (anche le correzioni), pedane della prima registrazione del documento. */
function shipmentsByDay(state: Source, order: Order): Map<string, { crt: number; pallets: number; vehicleId?: string; vehicleName?: string }> {
  const out = new Map<string, { crt: number; pallets: number; vehicleId?: string; vehicleName?: string }>();
  const lots = new Map(state.lots.map(l => [l.id, l])); const products = new Map(state.products.map(p => [p.id, p]));
  const seen = new Set<string>();
  for (const { doc: d, day, failed } of departedDocs(state, order)) {
    // Giro 2 (punto 2): la consegna non riuscita non è una consegna: non conta né nei cartoni né nei posti.
    if (failed) continue;
    const row = out.get(day) ?? { crt: 0, pallets: 0 };
    const items: PalletItem[] = [];
    for (const q of d.quantities) {
      const p = products.get(lots.get(q.lotId)?.productId ?? ''); if (!p) continue;
      const cartons = p.unit === 'CRT' || p.unitsPerBox <= 1 ? q.quantity : Math.floor(q.quantity / p.unitsPerBox);
      if (cartons > 0) items.push({ productId: p.id, code: p.code, rule: palletRule(p), lots: [{ lotId: q.lotId, lot: lots.get(q.lotId)?.code ?? '', expiry: '', cartons }] });
    }
    row.crt += cartonsOf(items);
    if (!seen.has(d.reference)) { seen.add(d.reference); row.pallets += d.load?.pallets ?? d.prepared?.pallets ?? palletPlan(items).count; }
    if (d.load?.vehicleId && !row.vehicleId) { row.vehicleId = d.load.vehicleId; row.vehicleName = d.load.vehicleName; }
    out.set(day, row);
  }
  return out;
}

/** Il filtro vale per questo ordine (cliente, consegna o ritiro, GDO; lo stato lo guarda chi chiama). */
function matches(state: Source, order: Order, filters: CalendarFilters): boolean {
  if (filters.customer?.trim() && !orderSearchText(order).toLocaleLowerCase('it').includes(filters.customer.trim().toLocaleLowerCase('it'))) return false;
  if (filters.delivery && (order.delivery ?? 'noi') !== filters.delivery) return false;
  if (filters.gdo && !(state.customers ?? []).some(c => c.id === order.customerId && c.gdo)) return false;
  return true;
}
const emptyCounts = (): Record<CalendarStatus, number> => ({ 'da-preparare': 0, 'in-attesa': 0, pronto: 0, 'in-teamsystem': 0, 'documento-emesso': 0, partito: 0, 'in-ritardo': 0 });

/**
 * Giorni da from a to compresi (al massimo 42): arrivati, consegne, conteggi per stato, totali, festa, ritardi.
 * Posti: pedane delle consegne con il nostro mezzo (chi ritira non usa i nostri posti) sui posti dei mezzi attivi.
 */
export function calendarDays(state: Source, from: string, to: string, today: string, filters: CalendarFilters = {}): CalendarDay[] {
  const days: string[] = []; for (let d = from; d <= to && days.length < 42; d = addDays(d, 1)) days.push(d);
  const filtered = Boolean(filters.customer?.trim() || filters.delivery || filters.status || filters.gdo);
  const byDay = new Map(days.map(day => [day, { received: [] as Order[], deliveries: [] as CalendarEntry[] }]));
  const vehicleName = (id?: string) => id ? (state.vehicles ?? []).find(v => v.id === id)?.name : undefined;
  const last = days.at(-1) ?? from;
  for (const order of state.orders) {
    const status = statusOf(order, today);
    if (!status || !matches(state, order, filters)) continue;
    const got = receivedDayOf(order);
    if (got && byDay.has(got) && (!filters.status || filters.status === status)) byDay.get(got)!.received.push(order);
    const day = deliveryDayOf(order);
    if (status !== 'partito' && day && byDay.has(day) && (!filters.status || filters.status === status)) {
      const load = activeLoad(state, order); const vehicleId = order.plan?.vehicleId;
      byDay.get(day)!.deliveries.push({ order, kind: 'consegna', status, ...load, ...(vehicleId ? { vehicleId, vehicleName: vehicleName(vehicleId) } : {}) });
    }
    if (filters.status && filters.status !== 'partito') continue;
    if (!departedDocs(state, order).some(x => !x.failed && x.day >= from && x.day <= last)) continue;
    for (const [shipDay, row] of shipmentsByDay(state, order)) {
      const bucket = byDay.get(shipDay); if (!bucket) continue;
      bucket.deliveries.push({ order, kind: 'partito', status: 'partito', crt: row.crt, pallets: row.pallets, ...(row.vehicleId ? { vehicleId: row.vehicleId, vehicleName: row.vehicleName ?? vehicleName(row.vehicleId) } : {}) });
    }
  }
  return days.map(day => {
    const { received, deliveries } = byDay.get(day)!;
    deliveries.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'partito' ? 1 : -1) || a.order.customer.localeCompare(b.order.customer, 'it'));
    const counts = emptyCounts(); for (const e of deliveries) counts[e.status]++;
    const vehicles = new Set(deliveries.map(e => e.vehicleId).filter(Boolean));
    const slots = daySlots(state, day);
    // Senza filtri i numeri sono quelli di «Carichi del giorno» (una sola funzione: dayLoads); con i filtri le righe mostrate.
    const loads = !filtered && deliveries.length ? dayLoads(state as State, day, today) : undefined;
    const valid = (v: { atp: string }) => v.atp !== 'expired' && v.atp !== 'missing';
    const waitingCrt = loads ? loads.waiting.reduce((t, o) => t + activeLoad(state, o).crt, 0) : 0;
    const totals: CalendarTotals = loads
      ? {
        crt: loads.totals.cartons, pallets: loads.totals.pallets, vehicles: loads.totals.vehicles,
        slotsUsed: loads.vehicles.filter(valid).reduce((t, v) => t + v.slotsUsed, 0), slotsTotal: slots.total,
        toProduce: loads.totals.toProduce + loads.waiting.reduce((t, o) => t + (o.toProduce ?? []).reduce((a, x) => a + x.quantity, 0), 0), atpOff: slots.off,
        waitingCrt, slotsOff: loads.vehicles.filter(v => !valid(v)).reduce((t, v) => t + v.slotsUsed, 0), slotsUnassigned: loads.unassigned.reduce((t, x) => t + (x.counted ?? x.pallets), 0),
      }
      : {
        crt: deliveries.reduce((t, e) => t + e.crt, 0), pallets: deliveries.reduce((t, e) => t + e.pallets, 0), vehicles: vehicles.size,
        slotsUsed: deliveries.filter(e => e.order.delivery !== 'ritira').reduce((t, e) => t + e.pallets, 0), slotsTotal: slots.total,
        toProduce: deliveries.filter(e => e.kind === 'consegna').reduce((t, e) => t + (e.order.toProduce ?? []).reduce((a, x) => a + x.quantity, 0), 0), atpOff: slots.off,
        waitingCrt: 0, slotsOff: 0, slotsUnassigned: 0,
      };
    const holiday = italianHoliday(day);
    return { day, received, deliveries, counts, totals, ...(holiday ? { holiday } : {}), sunday: isSunday(day), late: deliveries.filter(e => e.status === 'in-ritardo') };
  });
}

/** Riga di un ordine fuori dalle consegne del giorno (arrivati, senza data): attivo = da consegnare, partito = tutte le partenze. */
export function orderEntry(state: Source, order: Order, today: string): CalendarEntry {
  const status = statusOf(order, today) ?? 'partito';
  const vehicleName = (id?: string) => id ? (state.vehicles ?? []).find(v => v.id === id)?.name : undefined;
  if (status !== 'partito') { const vehicleId = order.plan?.vehicleId; return { order, kind: 'consegna', status, ...activeLoad(state, order), ...(vehicleId ? { vehicleId, vehicleName: vehicleName(vehicleId) } : {}) }; }
  const rows = [...shipmentsByDay(state, order).values()];
  const withVehicle = rows.find(r => r.vehicleId);
  return { order, kind: 'partito', status, crt: rows.reduce((t, r) => t + r.crt, 0), pallets: rows.reduce((t, r) => t + r.pallets, 0), ...(withVehicle ? { vehicleId: withVehicle.vehicleId, vehicleName: withVehicle.vehicleName } : {}) };
}

/** Posti del giorno: solo i mezzi attivi con l'ATP valido quel giorno (giro 1, punto 8); gli altri a parte. */
export function daySlots(state: Pick<State, 'vehicles'>, day: string): { total: number; off: CalendarTotals['atpOff'] } {
  let total = 0; const off: CalendarTotals['atpOff'] = [];
  for (const v of activeVehicles(state as Source)) {
    const atp = atpStatus(v, day);
    if (atp === 'expired') off.push({ name: v.name, why: 'scaduto' }); else if (atp === 'missing') off.push({ name: v.name, why: 'da scrivere' }); else total += v.slots;
  }
  return { total, off };
}

/** Ordini attivi senza data e senza giorno di carico. */
export function undated(state: Source, filters: CalendarFilters = {}, today = ''): Order[] {
  return state.orders.filter(o => o.status !== 'cancelled' && o.status !== 'dispatched' && !deliveryDayOf(o) && matches(state, o, filters)
    && (!filters.status || filters.status === statusOf(o, today)));
}

/** Nota sotto il titolo: «Dicembre 2026 · 42 consegne · 3 senza data» (consegne attive e partenze del mese, senza filtri). */
export function calendarNote(state: Source, month: string, today: string): string {
  let count = 0;
  for (const o of state.orders) {
    const status = statusOf(o, today); if (!status) continue;
    if (status !== 'partito' && deliveryDayOf(o)?.startsWith(month)) count++;
    const days = new Set(departedDocs(state, o).filter(x => !x.failed).map(x => x.day));
    for (const d of days) if (d.startsWith(month)) count++;
  }
  const none = undated(state).length;
  return `${monthText(month)} · ${count} ${count === 1 ? 'consegna' : 'consegne'} · ${none} senza data`;
}

/**
 * Avvisi di «Sposta consegna» (non bloccano: le regole stanno in order.reschedule): posti dei mezzi attivi superati,
 * ATP del mezzo del piano scaduto quel giorno, festa o domenica, lotti dell'ordine che scadono prima.
 */
export function rescheduleWarnings(state: Source, orderId: string, day: string, today: string): string[] {
  const order = state.orders.find(o => o.id === orderId);
  if (!order || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
  const out: string[] = [];
  const [cell] = calendarDays(state, day, day, today);
  const others = cell.deliveries.filter(e => e.order.id !== orderId && e.order.delivery !== 'ritira').reduce((t, e) => t + e.pallets, 0);
  const mine = order.delivery === 'ritira' || order.status === 'dispatched' || order.status === 'cancelled' ? 0 : activeLoad(state, order).pallets;
  if (cell.totals.slotsTotal > 0 && others + mine > cell.totals.slotsTotal) out.push(`${dayShortText(day)}: ${others + mine} pedane per ${cell.totals.slotsTotal} posti dei mezzi con l’ATP valido.`);
  const vehicle: Vehicle | undefined = order.plan?.vehicleId ? (state.vehicles ?? []).find(v => v.id === order.plan!.vehicleId && v.active) : undefined;
  if (vehicle?.atpExpiry && atpStatus(vehicle, day) === 'expired') out.push(`ATP del ${vehicle.name} scaduto il ${atpExpiryDay(vehicle.atpExpiry).split('-').reverse().join('/')}: con questo mezzo i surgelati non partono. Scegli un altro mezzo.`);
  const holiday = italianHoliday(day);
  if (holiday) out.push(`${dayShortText(day)} è ${holiday}.`);
  else if (isSunday(day)) out.push(`${dayShortText(day)}: è domenica.`);
  out.push(...expiringLots(state, order, day));
  // Documento già emesso in TeamSystem per l'uscita in corso: la stessa frase che order.reschedule scrive nello storico.
  const ts = order.ts;
  if (ts?.number && ts.date && ts.n === (order.prepared?.n ?? nextShipmentNumber(order))) {
    const doc = `${ts.number} del ${ts.date.split('-').reverse().join('/')}`;
    out.push(ts.kind === 'DDT' ? `Il DDT ${doc} è già emesso: avvisa l'amministrazione per la data del trasporto.` : `La fattura accompagnatoria ${doc} è già emessa: avvisa l'amministrazione per la data del trasporto.`);
  }
  return out;
}

/** Lotti delle righe ancora da partire che scadono prima del giorno: «Il lotto 261105 di 00123 scade il 14/12/2026, prima della consegna.» */
export function expiringLots(state: Pick<State, 'lots' | 'products'>, order: Order, day: string): string[] {
  const out: string[] = [];
  for (const l of order.lines) {
    if (l.quantity <= l.shipped) continue;
    const lot = state.lots.find(x => x.id === l.lotId);
    if (!lot?.expiry || lot.expiry >= day) continue;
    const code = state.products.find(p => p.id === lot.productId)?.code ?? '';
    out.push(`Il lotto ${lot.code} di ${code} scade il ${lot.expiry.split('-').reverse().join('/')}, prima della consegna.`);
  }
  return out;
}
