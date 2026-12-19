/**
 * Carichi del giorno (decisioni di Teo del 10 e dell'11/12/2026, docs/CARICHI.md): per un giorno, i mezzi con le fermate
 * in ordine di consegna (e di carico, al contrario), i clienti da assegnare, i ritiri, gli ordini senza giorno e in
 * ritardo, gli avvisi e i totali. Pedane da groupPalletPlan: quelle scelte nel configuratore, oppure le automatiche.
 * Niente temperature, nessun numero di documento nel piano: lo stato del documento viene da lib/ts-flow.ts.
 * Calcolo puro: today da fuori, nessuna lettura del server, nessuno stato modificato.
 */
import { atpStatus, atpExpiryDay, activeOrder, openOrderLines, orderChoicePending, orderSheetCode, orderToProduceText, orderToProduceTotal, orderWaitsProduction, productionLotDay, sheetCodeOf, vehicleProposal, type AtpStatus, type Order, type State, type Vehicle } from './domain.ts';
import { groupPalletPlan, itemsOfOrder } from './pallet-config.ts';
import { palletPlan, palletRule, type PalletItem, type PalletPlan } from './pallet-plan.ts';
import { departedDocs, lastStopOf } from './shipments.ts';
import { tsState, type TsState } from './ts-flow.ts';
import { palletsOn } from './pallets.ts';

/** 'non-parte': mezzo con l'ATP scaduto o senza scadenza; 'troppo-pieno': più pedane dei posti (la partenza resta possibile). */
/** Riferimento di un reso accorciato per NON CARICARE (giro 3): al massimo 40 caratteri. */
export function shortRef(ref: string): string { const t = ref.trim(); return t.length > 40 ? `${t.slice(0, 39)}…` : t; }

export type StopStatus = 'partito' | 'non-parte' | 'troppo-pieno' | 'da-controllare' | 'pronto' | 'da-preparare';
/** Un documento della fermata: con il rif. ordine del cliente un gruppo per ordine, gli altri ordini insieme. */
export type StopGroup = { orderIds: string[]; customerRef?: string; departed: boolean; plan: PalletPlan; stale: string[];
  /** Uscita partita ma consegna non riuscita (giro 2): merce rientrata in quarantena. */
  failed?: true };
export type Stop = {
  key: string; stopKey: string; customer: string; customerId?: string; customerCode?: string; delivery: 'noi' | 'ritira'; address?: string; window?: string;
  /**
   * index: numero della fermata nel giro; loadIndex/loadCount: ordine di carico. Dal giro 4 contano solo le fermate con
   * merce ancora da caricare: una fermata partita (o con la consegna non riuscita) ha index 0 e non occupa posti.
   */
  vehicleId?: string; position?: number; index: number; loadIndex: number; loadCount: number;
  orderIds: string[]; groups: StopGroup[]; pallets: number; counted?: number; cartons: number;
  /** Pedane ancora da caricare (giro 4): 0 se è partito tutto; contate al pronto o del piano. Usate per i posti del mezzo. */
  loadPallets: number;
  /** Pedane che restano fuori dal mezzo (giro 4, punto 11): la scheda lo dice nel riquadro MEZZO. */
  outPallets?: number;
  status: StopStatus; /** Motivo accanto allo stato: «ATP scaduto», «2 pedane fuori». */ statusNote?: string; warnings: string[]; doNotLoad: string[]; epal?: number; ts: Record<string, TsState>;
  /** Tutte le uscite partite della fermata hanno la consegna non riuscita e non resta niente da caricare (giro 2, punto 2). */
  failed?: true;
  /** Codice del foglio di ogni ordine attivo («partito» per le uscite già registrate): entra nel codice del piano. */
  sheets: Record<string, string>;
};
export type VehicleLoad = { day: string; vehicle: Vehicle; atp: AtpStatus; stops: Stop[]; loadOrder: Stop[]; slotsUsed: number; over: boolean; code: string };
export type DayTotals = { vehicles: number; customers: number; unassigned: number; pallets: number; fullPallets: number; otherPallets: number; cartons: number; toProduce: number; epalToCollect: number; epalCustomers: number };
export type DayLoads = { day: string; vehicles: VehicleLoad[]; unassigned: Stop[]; pickups: Stop[]; undated: Order[]; late: Order[]; waiting: Order[]; warnings: string[]; totals: DayTotals };

/** Giorno di carico: quello del piano, altrimenti la data consigliata. */
export function orderLoadDay(o: Pick<Order, 'plan' | 'date'>): string | undefined { return o.plan?.day ?? o.date; }

/**
 * Mezzo di una consegna nostra: quello del piano di carico, se è attivo (scelto a mano: l'ATP lo controllano le mancanze e
 * la partenza); altrimenti il mezzo proposto dalla stessa regola della conferma del carico, vehicleProposal: l'unico mezzo
 * attivo con l'ATP valido al giorno `day` (Teo, 14/12/2026: «solo 1 camion abbiamo»; decisione del capo-squadra 1). Un mezzo
 * con l'ATP scaduto o senza scadenza non si propone mai (collaudo dell'unione, difetto 2; prova tests/mezzo-unica-regola.test.ts).
 * Chi ritira non ha un nostro mezzo.
 */
export function orderVehicle(state: Pick<State, 'vehicles'>, o: Pick<Order, 'delivery' | 'plan'>, day?: string): Vehicle | undefined {
  if (o.delivery === 'ritira') return undefined;
  const active = (state.vehicles ?? []).filter(v => v.active);
  const planned = o.plan?.vehicleId ? active.find(v => v.id === o.plan!.vehicleId) : undefined;
  if (planned) return planned;
  const proposed = vehicleProposal(state, { delivery: 'noi' }, day).vehicleId;
  return proposed ? active.find(v => v.id === proposed) : undefined;
}

/**
 * Mezzo da leggere per bozza e mancanze: quello delle pedane confermate dal magazziniere (ultima versione della conferma
 * del carico), altrimenti orderVehicle. Una sola funzione per bolla.ts e ts-mancanze.ts, così dicono lo stesso mezzo
 * (revisione del reparto del 17/12/2026; prova tests/bolla-mezzo-confermato.test.ts). Cambia solo da dove si legge il
 * mezzo, non quando si chiede.
 */
export function orderLoadVehicle(state: Pick<State, 'vehicles'>, o: Pick<Order, 'delivery' | 'plan' | 'prepared'>, day?: string): Vehicle | undefined {
  if (o.delivery === 'ritira') return undefined;
  const confirmed = o.prepared?.loads?.at(-1)?.vehicleId;
  return (confirmed ? (state.vehicles ?? []).find(v => v.id === confirmed) : undefined) ?? orderVehicle(state, o, day);
}

/** Fermata: cliente (anagrafica o nome scritto) e indirizzo, oppure «ritira». */
export function stopKeyOf(o: Pick<Order, 'customerId' | 'customer' | 'delivery' | 'deliveryAddressId' | 'deliveryAddress' | 'destination'>): string {
  const who = o.customerId ?? `nome:${o.customer.toLocaleLowerCase('it').trim()}`;
  const where = o.delivery === 'ritira' ? 'ritira' : o.deliveryAddressId ?? (o.deliveryAddress ?? o.destination ?? '').toLocaleLowerCase('it').trim();
  return `${who}|${where}`;
}

/** Codice del piano di un mezzo (4 caratteri come il codice del foglio): cambia se cambiano fermate, ordine o fogli. */
export function planCodeOf(v: Pick<VehicleLoad, 'day' | 'vehicle' | 'stops'>): string {
  const entries = v.stops.flatMap(s => s.orderIds.map(id => ({ lotId: `${String(s.index).padStart(2, '0')}:${s.stopKey}:${id}=${s.sheets[id] ?? ''}`, quantity: 1 })));
  return sheetCodeOf(`${v.day}|${v.vehicle.id}`, v.stops.length, entries);
}

const dmy = (day: string) => day.split('-').reverse().join('/');
const days = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);
const windowStart = (w?: string) => { const m = /^\s*(\d{1,2})[:.](\d{2})/.exec(w ?? ''); return m ? Number(m[1]) * 60 + Number(m[2]) : undefined; };

/**
 * NON CARICARE del giorno raggruppato (giro 4, punto 13): una riga per articolo e lotto da non caricare, con i cartoni,
 * quanti resi o blocchi e i clienti che hanno quell'articolo da caricare. Stessa regola della scheda (lotti in giacenza
 * bloccati o scaduti il giorno del carico).
 */
function doNotLoadByLot(state: State, stops: Stop[], day: string): string[] {
  const products = new Map(state.products.map(p => [p.id, p]));
  const who = new Map<string, Set<string>>();
  for (const s of stops) for (const g of s.groups) if (!g.departed) for (const p of g.plan.pallets) for (const r of p.rows) { const set = who.get(r.productId) ?? new Set(); set.add(s.customer); who.set(r.productId, set); }
  const groups = new Map<string, { code: string; lot: string; unit: string; blocked: number; expired: boolean; refs: Set<string>; areas: Set<string>; returns: boolean; productId: string }>();
  for (const l of state.lots) {
    if (!who.has(l.productId) || l.quantity <= 0 || !(l.blocked > 0 || (l.expiry && l.expiry < day))) continue;
    const p = products.get(l.productId); const key = `${l.productId}|${l.code}`;
    const g = groups.get(key) ?? { code: p?.code ?? 'articolo', lot: l.code, unit: p?.unit ?? '', blocked: 0, expired: false, refs: new Set<string>(), areas: new Set<string>(), returns: false, productId: l.productId };
    if (l.expiry && l.expiry < day) g.expired = true; else g.blocked += l.blocked;
    if (l.returnRef) { g.returns = true; g.refs.add(l.returnDoc ?? l.returnRef); }
    g.areas.add(l.area); groups.set(key, g);
  }
  return [...groups.values()].map(g => {
    const what = g.expired && !g.blocked ? 'SCADUTO' : g.returns ? `${g.blocked} ${g.unit} di reso${g.refs.size > 1 ? ` (${g.refs.size} resi)` : ''}, pedana con il cartello RESO` : palletsOn(state) ? `bloccato: ${g.blocked} ${g.unit}` : `${g.blocked} ${g.unit} bloccati`;
    const names = [...who.get(g.productId)!].sort((a, b) => a.localeCompare(b, 'it'));
    return `NON CARICARE ${g.code} lotto ${g.lot}: ${what.replace('  ', ' ')} in ${[...g.areas].join(', ')} (${names.length === 1 ? names[0] : `${names.length} clienti: ${names.join(', ')}`}).`;
  });
}

/** Articoli partiti con un'uscita (quantità del documento), per le pedane delle fermate già partite. */
function shippedItems(state: Pick<State, 'products' | 'lots'>, quantities: { lotId: string; quantity: number }[]): PalletItem[] {
  const lots = new Map(state.lots.map(l => [l.id, l])); const products = new Map(state.products.map(p => [p.id, p]));
  const out = new Map<string, PalletItem>();
  for (const q of quantities) {
    const lot = lots.get(q.lotId); const p = lot && products.get(lot.productId); if (!lot || !p) continue;
    const cartons = p.unit === 'CRT' || p.unitsPerBox <= 1 ? q.quantity : Math.floor(q.quantity / p.unitsPerBox); if (cartons <= 0) continue;
    const item = out.get(p.id) ?? { productId: p.id, code: p.code, rule: palletRule(p), lots: [] };
    item.lots.push({ lotId: lot.id, lot: lot.code, expiry: lot.expiry, cartons }); out.set(p.id, item);
  }
  return [...out.values()].sort((a, b) => a.code.localeCompare(b.code));
}

type Entry = { order: Order; departed?: { quantities: { lotId: string; quantity: number }[]; pallets?: number; vehicleId?: string; stop?: number; failed: boolean } };

/**
 * Carichi di un giorno. Ordini del giorno: attivi con righe da preparare e giorno di carico = day, più quelli partiti quel
 * giorno (shipmentDay: load.day, data del documento, giorno della registrazione). opts.superseded: ordini con il foglio superato (li sa la schermata), «da controllare».
 */
export function dayLoads(state: State, day: string, today: string, opts: { superseded?: Set<string> } = {}): DayLoads {
  const products = new Map(state.products.map(p => [p.id, p])); const lots = new Map(state.lots.map(l => [l.id, l]));
  const customers = new Map((state.customers ?? []).map(c => [c.id, c]));
  const vehiclesById = new Map((state.vehicles ?? []).map(v => [v.id, v]));
  const warnings: string[] = []; const waiting: Order[] = []; const undated: Order[] = []; const late: Order[] = [];
  const entries: Entry[] = [];
  for (const o of state.orders) {
    // Partenze del giorno (giro 1, punto 7): stessa regola del Calendario (load.day, data del documento, registrazione);
    // le correzioni e i documenti condivisi prendono mezzo e fermata della prima registrazione, senza ripetere le pedane.
    for (const x of departedDocs(state, o)) if (x.day === day) entries.push({ order: o, departed: { quantities: x.doc.quantities, pallets: x.correction || !x.doc.load ? (x.load ? 0 : undefined) : x.load?.pallets, vehicleId: x.load?.vehicleId, stop: x.load?.stop, failed: x.failed } });
    if (!activeOrder(o)) continue;
    const loadDay = orderLoadDay(o);
    if (orderWaitsProduction(o)) { if (loadDay === day) { waiting.push(o); warnings.push(`In attesa di produzione: ${o.customer} (da produrre ${orderToProduceText(state.products, o)}).`); } continue; }
    if (!openOrderLines(o).length) continue;
    if (!loadDay) { undated.push(o); continue; }
    if (loadDay < today) late.push(o);
    if (loadDay === day) entries.push({ order: o });
  }

  // Fermate: stesso cliente e indirizzo, stesso mezzo (o nessuno).
  const byKey = new Map<string, Entry[]>();
  for (const e of entries) {
    const o = e.order; const vehicleId = e.departed ? e.departed.vehicleId : o.plan?.vehicleId;
    const place = o.delivery === 'ritira' ? 'ritira' : vehicleId ?? 'da-assegnare';
    const key = `${place}|${stopKeyOf(o)}`;
    const list = byKey.get(key) ?? []; list.push(e); byKey.set(key, list);
  }
  const stops: Stop[] = [];
  for (const [key, list] of byKey) {
    const o = list[0].order; const c = o.customerId ? customers.get(o.customerId) : undefined;
    const vehicleId = key.startsWith('ritira|') || key.startsWith('da-assegnare|') ? undefined : key.split('|')[0];
    const groupsMap = new Map<string, Entry[]>();
    for (const e of list) { const g = `${e.departed ? (e.departed.failed ? 'non-riuscito' : 'partito') : 'aperto'}|${e.order.customerRef ? `oda:${e.order.id}` : 'insieme'}`; const l = groupsMap.get(g) ?? []; l.push(e); groupsMap.set(g, l); }
    const groups: StopGroup[] = [...groupsMap.values()].map(g => {
      const departed = Boolean(g[0].departed); const orders = [...new Set(g.map(e => e.order))];
      if (departed) return { orderIds: orders.map(x => x.id), ...(g[0].order.customerRef ? { customerRef: g[0].order.customerRef.number } : {}), departed, plan: palletPlan(g.flatMap(e => shippedItems(state, e.departed!.quantities))), stale: [], ...(g[0].departed!.failed ? { failed: true as const } : {}) };
      const r = groupPalletPlan(state, orders, x => itemsOfOrder(state, x, x.status === 'prepared' ? 'pronto' : 'aperte'));
      return { orderIds: orders.map(x => x.id), ...(g[0].order.customerRef ? { customerRef: g[0].order.customerRef.number } : {}), departed, plan: r.plan, stale: r.stale };
    });
    const orderIds = [...new Set(list.map(e => e.order.id))];
    const allOrders = orderIds.map(id => list.find(e => e.order.id === id)!.order);
    const active = list.filter(e => !e.departed).map(e => e.order);
    const pallets = groups.reduce((t, g) => t + g.plan.count, 0);
    const prepared = active.filter(x => x.status === 'prepared');
    const countedReady = active.length && prepared.length === active.length && prepared.every(x => typeof x.prepared?.pallets === 'number');
    const departedPallets = list.filter(e => e.departed).map(e => e.departed!.pallets);
    const counted = countedReady || (!active.length && departedPallets.every(p => typeof p === 'number'))
      ? prepared.reduce((t, x) => t + (x.prepared?.pallets ?? 0), 0) + departedPallets.reduce<number>((t, p) => t + (p ?? 0), 0) : undefined;
    const cartons = groups.reduce((t, g) => t + g.plan.cartons, 0);
    const loadPallets = !active.length ? 0 : countedReady ? prepared.reduce((t, x) => t + (x.prepared?.pallets ?? 0), 0) : groups.filter(g => !g.departed).reduce((t, g) => t + g.plan.count, 0);
    const stopWarnings: string[] = []; const doNotLoad: string[] = [];
    // NON CARICARE: lotti degli stessi articoli in giacenza, bloccati o scaduti il giorno del carico; un reso dice anche il
    // suo riferimento (giro 3: il reso sta nell'area del lotto, accanto alla merce buona). Giro 2 (punto 12):
    // solo per quello che resta da caricare (una fermata già partita non ripete l'allarme), una frase per articolo.
    const productIds = new Set(groups.filter(g => !g.departed).flatMap(g => g.plan.pallets.flatMap(p => p.rows.map(r => r.productId))));
    const badByProduct = new Map<string, string[]>();
    for (const l of state.lots) {
      if (!productIds.has(l.productId) || l.quantity <= 0 || !(l.blocked > 0 || (l.expiry && l.expiry < day))) continue;
      const p = products.get(l.productId);
      const part = l.expiry && l.expiry < day ? `lotto ${l.code} SCADUTO in ${l.area}` : l.returnRef ? `lotto ${l.code} ${l.blocked} ${p?.unit ?? ''} di reso (${shortRef(l.returnRef)}), pedana con il cartello RESO, area ${l.area}`.replace('  ', ' ') : palletsOn(state) ? `lotto ${l.code} bloccato: ${l.blocked} ${p?.unit ?? ''} in ${l.area}`.replace('  ', ' ') : `lotto ${l.code} ${l.blocked} ${p?.unit ?? ''} bloccati in ${l.area}`.replace('  ', ' ');
      const list = badByProduct.get(l.productId) ?? []; list.push(part); badByProduct.set(l.productId, list);
    }
    const bad = [...badByProduct].map(([id, parts]) => `${products.get(id)?.code ?? 'articolo'}: ${parts.join('; ')}`);
    if (bad.length) doNotLoad.push(...bad.slice(0, 3), ...(bad.length > 3 ? [`e altri ${bad.length - 3}`] : []));
    // Vita residua (solo avviso): (TMC − giorno) / (TMC − giorno di produzione) sotto la soglia del cliente.
    if (c?.minResidualPercent) {
      const seen = new Set<string>();
      for (const g of groups) for (const p of g.plan.pallets) for (const r of p.rows) {
        if (!r.lotId || seen.has(r.lotId)) continue; seen.add(r.lotId);
        const lot = lots.get(r.lotId); const made = lot ? productionLotDay(lot.code) : undefined;
        if (!lot?.expiry || !made) continue;
        const total = days(made, lot.expiry); if (total <= 0) continue;
        const pct = Math.floor(days(day, lot.expiry) / total * 100);
        if (pct < c.minResidualPercent) stopWarnings.push(`TMC troppo vicino per ${o.customer}: lotto ${lot.code} al ${pct} %, il cliente vuole almeno il ${c.minResidualPercent} %.`);
      }
    }
    const ts: Record<string, TsState> = {}; const sheets: Record<string, string> = {};
    for (const x of allOrders) sheets[x.id] = active.includes(x) ? orderSheetCode(x) : 'partito';
    for (const x of allOrders) ts[x.id] = list.some(e => e.order === x && e.departed) && !activeOrder(x) ? 'partito' : tsState(x);
    for (const x of active) {
      if (orderChoicePending(x)) stopWarnings.push(`${x.customer}: scelta del cliente da fare (parte subito quello che c’è o aspetta tutto).`);
      if (orderToProduceTotal(x)) stopWarnings.push(`${x.customer}: da produrre ${orderToProduceText(state.products, x)}.`);
      if (x.delivery !== 'ritira' && !(x.deliveryAddress ?? x.destination)?.trim()) stopWarnings.push(`${x.customer}: consegna senza indirizzo.`);
      if (x.status === 'prepared' && ts[x.id] === 'da-rifare') stopWarnings.push(`${x.customer}: il pronto è cambiato dopo il passaggio a TeamSystem.`);
    }
    if (groups.some(g => g.stale.length)) stopWarnings.push(`Pedane da rifare: ${o.customer}`);
    if (doNotLoad.length) stopWarnings.push(`NON CARICARE per ${o.customer}: ${doNotLoad.join(', ')}.`);
    const checks = active.some(x => opts.superseded?.has(x.id) || orderChoicePending(x) || orderToProduceTotal(x) > 0 || ts[x.id] === 'da-rifare') || groups.some(g => g.stale.length) || stopWarnings.some(w => w.startsWith('TMC'));
    const status: StopStatus = !active.length ? 'partito' : checks ? 'da-controllare' : prepared.length === active.length ? 'pronto' : 'da-preparare';
    const failed = !active.length && list.every(e => e.departed?.failed);
    const plannedStops = allOrders.map(x => x.plan?.stop).filter((s): s is number => typeof s === 'number');
    const departedStops = list.map(e => e.departed?.stop).filter((s): s is number => typeof s === 'number');
    const position = plannedStops.length ? Math.min(...plannedStops) : departedStops.length ? Math.min(...departedStops) : undefined;
    const balance = o.customerId ? state.epal?.[o.customerId]?.balance : undefined;
    stops.push({
      key, stopKey: stopKeyOf(o), customer: c?.name ?? o.customer, ...(o.customerId ? { customerId: o.customerId } : {}), ...(o.customerCode ? { customerCode: o.customerCode } : {}),
      delivery: o.delivery === 'ritira' ? 'ritira' : 'noi', ...(o.delivery !== 'ritira' && (o.deliveryAddress ?? o.destination) ? { address: o.deliveryAddress ?? o.destination } : {}), ...(c?.deliveryWindow ? { window: c.deliveryWindow } : {}),
      ...(vehicleId ? { vehicleId } : {}), ...(position !== undefined ? { position } : {}), index: 0, loadIndex: 0, loadCount: 0,
      orderIds, groups, pallets, ...(counted !== undefined ? { counted } : {}), cartons, loadPallets, status, ...(failed ? { failed: true as const, statusNote: 'Non consegnato' } : {}), warnings: stopWarnings, doNotLoad, ...(balance !== undefined ? { epal: balance } : {}), ts, sheets,
    });
  }

  // Ordine di consegna: fermata del piano, orario del cliente, fermata dell'ultima partenza, nome.
  const deliveryOrder = (list: Stop[]) => list.map(s => ({ s, last: s.customerId ? lastStopOf(state, s.customerId) : undefined, w: windowStart(s.window) }))
    .sort((a, b) => (a.s.position ?? 1000) - (b.s.position ?? 1000) || (a.w ?? 10_000) - (b.w ?? 10_000) || (a.last ?? 1000) - (b.last ?? 1000) || a.s.customer.localeCompare(b.s.customer, 'it'))
    .map(x => x.s);
  // Giro 4 (punto 4): numeri e ordine di carico solo per le fermate con merce da caricare; le partite (anche con la
  // consegna non riuscita) restano nell'elenco senza numero (0), così scheda, foglio del mezzo e cassone dicono lo stesso.
  const number = (list: Stop[]) => {
    const live = list.filter(s => s.status !== 'partito');
    for (const s of list) { s.index = 0; s.loadIndex = 0; s.loadCount = live.length; }
    live.forEach((s, i) => { s.index = i + 1; s.loadIndex = live.length - i; });
    return list;
  };

  const vehicleLoads: VehicleLoad[] = [];
  for (const v of state.vehicles ?? []) {
    const own = number(deliveryOrder(stops.filter(s => s.vehicleId === v.id)));
    if (!v.active && !own.length) continue;
    const atp = atpStatus(v, day);
    // Posti: solo quello che resta da caricare (giro 2, punto 2; giro 4: niente fermate partite né consegne non riuscite).
    const slotsUsed = own.reduce((t, s) => t + s.loadPallets, 0); const over = slotsUsed > v.slots;
    if (own.length) {
      // Giro 2 (punto 5): avvisi indipendenti. Un mezzo troppo pieno dice anche l'ATP scaduto o da scrivere.
      if (atp === 'expired') warnings.push(`ATP del ${v.name} scaduto il ${dmy(atpExpiryDay(v.atpExpiry!))}: con questo mezzo i surgelati non partono.`);
      else if (atp === 'missing') warnings.push(`ATP del ${v.name} da scrivere: senza la scadenza in Configurazione questo mezzo non parte.`);
      else if (atp === 'soon30') warnings.push(`ATP del ${v.name} in scadenza entro 30 giorni (${dmy(atpExpiryDay(v.atpExpiry!))}).`);
      else if (atp === 'soon60') warnings.push(`ATP del ${v.name} in scadenza entro 60 giorni (${dmy(atpExpiryDay(v.atpExpiry!))}).`);
      if (over) warnings.push(`${v.name}: ${slotsUsed} pedane per ${v.slots} posti.`);
      // Giro 1 (punto 9): «Bloccato» resta solo per i lotti. ATP scaduto o mancante = «Non parte»; mezzo pieno = «Troppo pieno».
      // Giro 2 (punto 17): «troppo pieno» solo sulle fermate le cui pedane restano fuori, in ordine di carico (le ultime caricate).
      let k = 0; const outOf = new Map<Stop, number>();
      for (const s of [...own].reverse()) { if (s.status === 'partito') continue; const n = s.loadPallets; const out = Math.max(0, Math.min(n, k + n - v.slots)); if (out > 0) outOf.set(s, out); k += n; }
      for (const s of own) {
        if (s.status === 'partito') continue;
        if (outOf.has(s)) s.outPallets = outOf.get(s)!;
        if (atp === 'expired' || atp === 'missing') { s.status = 'non-parte'; s.statusNote = atp === 'expired' ? 'ATP scaduto' : 'ATP da scrivere'; }
        else if (outOf.has(s)) { const out = outOf.get(s)!; s.status = 'troppo-pieno'; s.statusNote = `${out} ${out === 1 ? 'pedana' : 'pedane'} fuori`; }
      }
    }
    const load: VehicleLoad = { day, vehicle: v, atp, stops: own, loadOrder: [...own].reverse(), slotsUsed, over, code: '' };
    load.code = planCodeOf(load); vehicleLoads.push(load);
  }
  // Mezzo del piano che non esiste più: le fermate vanno fra quelle da assegnare.
  const known = new Set(vehicleLoads.map(v => v.vehicle.id));
  for (const s of stops) if (s.vehicleId && !vehiclesById.has(s.vehicleId)) delete s.vehicleId;
  const unassigned = number(deliveryOrder(stops.filter(s => s.delivery === 'noi' && (!s.vehicleId || !known.has(s.vehicleId)))));
  const pickups = number(deliveryOrder(stops.filter(s => s.delivery === 'ritira')));
  const all = [...vehicleLoads.flatMap(v => v.stops), ...unassigned, ...pickups];
  // Giro 4 (punto 13): negli avvisi del giorno il NON CARICARE è uno per articolo e lotto, con i clienti che lo hanno;
  // la scheda di ogni cliente tiene la sua riga.
  for (const s of all) warnings.push(...s.warnings.filter(w => !w.startsWith('NON CARICARE per ')));
  warnings.push(...doNotLoadByLot(state, all, day));

  // Giro 4 (punto 4): i totali del giorno (Carichi e cella del Calendario) non contano le consegne non riuscite.
  const delivered = all.filter(s => !s.failed);
  const dayCustomers = new Set(delivered.map(s => s.customerId ?? `nome:${s.customer}`));
  const epalIds = [...new Set(all.map(s => s.customerId).filter((x): x is string => Boolean(x)))].filter(id => (state.epal?.[id]?.balance ?? 0) > 0);
  const dayOrders = new Set(all.flatMap(s => s.orderIds));
  const plans = all.flatMap(s => s.groups.filter(g => !g.failed).map(g => g.plan));
  const totals: DayTotals = {
    vehicles: vehicleLoads.filter(v => v.stops.length).length, customers: dayCustomers.size, unassigned: unassigned.length,
    pallets: plans.reduce((t, p) => t + p.count, 0), fullPallets: plans.reduce((t, p) => t + p.full, 0), otherPallets: plans.reduce((t, p) => t + p.count - p.full, 0),
    cartons: plans.reduce((t, p) => t + p.cartons, 0),
    toProduce: state.orders.filter(o => dayOrders.has(o.id) && activeOrder(o)).reduce((t, o) => t + orderToProduceTotal(o), 0),
    epalToCollect: epalIds.reduce((t, id) => t + state.epal![id].balance, 0), epalCustomers: epalIds.length,
  };
  return { day, vehicles: vehicleLoads, unassigned, pickups, undated, late, waiting, warnings, totals };
}
