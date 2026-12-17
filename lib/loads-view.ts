/**
 * Schermata «Carichi del giorno» (carichi 9/9, decisioni di Teo del 10 e dell'11/12/2026, docs/CARICHI.md): il piano in
 * bozza (fermate in ordine, mezzo, ordini messi nel giorno), le operazioni sul piano, le voci per load.plan, il cassone
 * disegnato dalla cabina alle porte, lo stato del documento di TeamSystem per fermata e il pulsante principale.
 * Calcolo puro: today da fuori, nessuna lettura del server, nessun orologio, nessuno stato modificato.
 * Mai il numero del documento nel piano (lo registra «TeamSystem»); niente temperature.
 */
import { truckPlan, truckSpots, type TruckAcross, type TruckPlan } from './truck-plan.ts';
import { activeOrder, docReference, type Order, type OrderDocument, type State } from './domain.ts';
import { isFailed } from './shipments.ts';
import { dayLoads, stopKeyOf, type DayLoads, type Stop, type StopStatus, type VehicleLoad } from './day-loads.ts';
import { palletRule, palletSummaryText, type Pallet } from './pallet-plan.ts';
import { tsState } from './ts-flow.ts';

/** Una fermata della bozza: mezzo (assente = da assegnare), ritiro, posizione nella sua colonna (da 1), ordini ancora da caricare. */
export type DraftStop = { key: string; stopKey: string; vehicleId?: string; pickup?: true; position: number; orderIds: string[] };
export type PlanDraft = { day: string; stops: DraftStop[] };
export type PlanEntry = { orderId: string; vehicleId?: string; stop?: number };

const column = (s: Pick<DraftStop, 'vehicleId' | 'pickup'>) => s.pickup ? 'ritira' : s.vehicleId ?? '';
/** Chiave di una fermata come la scrive dayLoads: colonna («ritira», mezzo o «da-assegnare») e cliente con indirizzo. */
const stopKeyIn = (s: Pick<DraftStop, 'vehicleId' | 'pickup'>, stopKey: string) => `${s.pickup ? 'ritira' : s.vehicleId ?? 'da-assegnare'}|${stopKey}`;
/**
 * La fermata della bozza che la schermata ha disegnato con questa chiave. Prima la chiave uguale; se non c'è (fermata
 * di un mezzo che non esiste più, disegnata da assegnare dopo la bozza), la stessa colonna con lo stesso cliente e indirizzo.
 */
function findStop(draft: PlanDraft, key: string): DraftStop | undefined {
  return draft.stops.find(s => s.key === key) ?? draft.stops.find(s => stopKeyIn(s, s.stopKey) === key);
}
/** Ordini della fermata ancora da caricare (i gruppi già partiti restano fuori dal piano). */
export const activeIdsOf = (s: Pick<Stop, 'groups'>) => s.groups.filter(g => !g.departed).flatMap(g => g.orderIds);

/** Rinumera ogni colonna da 1, nell'ordine delle posizioni. */
function renumber(stops: DraftStop[]): DraftStop[] {
  const out = stops.map(s => ({ ...s, orderIds: [...s.orderIds] }));
  const cols = new Map<string, DraftStop[]>();
  for (const s of out) { const c = cols.get(column(s)) ?? []; c.push(s); cols.set(column(s), c); }
  for (const list of cols.values()) list.sort((a, b) => a.position - b.position).forEach((s, i) => { s.position = i + 1; });
  return out;
}

/** Bozza di partenza dai carichi del giorno: mezzi, da assegnare e ritiri, con le fermate nell'ordine di consegna. */
export function draftFromLoads(loads: Pick<DayLoads, 'day' | 'vehicles' | 'unassigned' | 'pickups'>): PlanDraft {
  const stops: DraftStop[] = [];
  const add = (list: Stop[], extra: { vehicleId?: string; pickup?: true }) => {
    let position = 0;
    for (const s of list) {
      const orderIds = activeIdsOf(s); if (!orderIds.length) continue;
      stops.push({ key: s.key, stopKey: s.stopKey, ...extra, position: ++position, orderIds });
    }
  };
  for (const v of loads.vehicles) add(v.stops, { vehicleId: v.vehicle.id });
  add(loads.unassigned, {});
  add(loads.pickups, { pickup: true });
  return { day: loads.day, stops };
}

/** «Consegna prima» / «Consegna dopo» nella stessa colonna; ai bordi niente cambia. */
export function moveStop(draft: PlanDraft, key: string, dir: 'prima' | 'dopo'): PlanDraft {
  const stop = findStop(draft, key); if (!stop) return draft;
  const peers = draft.stops.filter(s => column(s) === column(stop)).sort((a, b) => a.position - b.position);
  const i = peers.indexOf(stop); const j = dir === 'prima' ? i - 1 : i + 1;
  if (j < 0 || j >= peers.length) return draft;
  const other = peers[j];
  return { ...draft, stops: draft.stops.map(s => s === stop ? { ...s, position: other.position } : s === other ? { ...s, position: stop.position } : s) };
}

/**
 * «Metti su un altro mezzo» (undefined = da assegnare): la fermata va in fondo alla colonna nuova, oppure si unisce alla
 * fermata dello stesso cliente e indirizzo che c'è già. I ritiri non vanno sui nostri mezzi.
 */
export function setVehicle(draft: PlanDraft, key: string, vehicleId: string | undefined): PlanDraft {
  const stop = findStop(draft, key);
  if (!stop || stop.pickup || (stop.vehicleId ?? '') === (vehicleId ?? '')) return draft;
  const target = { vehicleId } as Pick<DraftStop, 'vehicleId' | 'pickup'>;
  const rest = draft.stops.filter(s => s !== stop);
  const same = rest.find(s => column(s) === column(target) && s.stopKey === stop.stopKey);
  if (same) return { ...draft, stops: renumber(rest.map(s => s === same ? { ...s, orderIds: [...s.orderIds, ...stop.orderIds] } : s)) };
  const last = Math.max(0, ...rest.filter(s => column(s) === column(target)).map(s => s.position));
  // Chiave nuova come quella di dayLoads: la schermata ridisegna la fermata nella colonna nuova e la ritrova.
  const { vehicleId: _old, ...base } = stop; void _old;
  return { ...draft, stops: renumber([...rest, { ...base, key: stopKeyIn(target, stop.stopKey), ...(vehicleId ? { vehicleId } : {}), position: last + 1 }]) };
}

/**
 * «Metti in questo giorno»: ordini senza giorno o in ritardo nel giorno della bozza, da assegnare (o fra i ritiri), in
 * fondo; lo stesso cliente e indirizzo nella stessa fermata. Gli ordini già nella bozza non cambiano.
 */
export function addOrders(draft: PlanDraft, orders: Pick<Order, 'id' | 'customerId' | 'customer' | 'delivery' | 'deliveryAddressId' | 'deliveryAddress' | 'destination'>[]): PlanDraft {
  const present = new Set(draft.stops.flatMap(s => s.orderIds));
  let stops = draft.stops.map(s => ({ ...s, orderIds: [...s.orderIds] }));
  for (const o of orders) {
    if (present.has(o.id)) continue; present.add(o.id);
    const pickup = o.delivery === 'ritira'; const stopKey = stopKeyOf(o); const col = pickup ? 'ritira' : '';
    const same = stops.find(s => column(s) === col && s.stopKey === stopKey);
    if (same) { same.orderIds.push(o.id); continue; }
    let key = `${pickup ? 'ritira' : 'da-assegnare'}|${stopKey}`; let k = 2;
    while (stops.some(s => s.key === key)) key = `${pickup ? 'ritira' : 'da-assegnare'}|${stopKey}#${k++}`;
    const last = Math.max(0, ...stops.filter(s => column(s) === col).map(s => s.position));
    stops = [...stops, { key, stopKey, ...(pickup ? { pickup: true as const } : {}), position: last + 1, orderIds: [o.id] }];
  }
  return { ...draft, stops };
}

/** Toglie ordini dalla bozza (le fermate vuote spariscono, le colonne si rinumerano). */
export function removeOrders(draft: PlanDraft, orderIds: string[]): PlanDraft {
  const out = new Set(orderIds);
  return { ...draft, stops: renumber(draft.stops.map(s => ({ ...s, orderIds: s.orderIds.filter(id => !out.has(id)) })).filter(s => s.orderIds.length)) };
}

/** Per mezzo: numero di fermata → clienti con indirizzo (stopKey) che lo tengono. */
type Taken = Map<string, Map<number, Set<string>>>;

/**
 * Fermate già prese nel giorno della bozza da ordini attivi che la schermata non mostra (in attesa di produzione, senza
 * righe da preparare): non sono nella bozza né fra quelli tolti, quindi il loro piano resta com'è e load.plan li conta.
 */
function takenStops(draft: PlanDraft, base: PlanDraft, orders: Order[]): Taken {
  const known = new Set([...draft.stops, ...base.stops].flatMap(s => s.orderIds));
  const out: Taken = new Map();
  for (const o of orders) {
    const p = o.plan;
    if (known.has(o.id) || !activeOrder(o) || !p || p.day !== draft.day || !p.vehicleId || p.stop === undefined) continue;
    const byStop = out.get(p.vehicleId) ?? new Map<number, Set<string>>(); out.set(p.vehicleId, byStop);
    const who = byStop.get(p.stop) ?? new Set<string>(); byStop.set(p.stop, who); who.add(stopKeyOf(o));
  }
  return out;
}

/**
 * Mezzo e fermata voluti per ogni ordine della bozza: la fermata solo sui nostri mezzi, numerata nell'ordine di consegna.
 * I numeri presi da ordini che la schermata non mostra si saltano, tranne quando li tiene lo stesso cliente e indirizzo
 * (stessa fermata): così load.plan non trova due clienti diversi sulla stessa fermata.
 */
function wanted(draft: PlanDraft, taken: Taken = new Map()): Map<string, { vehicleId?: string; stop?: number }> {
  const out = new Map<string, { vehicleId?: string; stop?: number }>();
  const numbers = new Map<DraftStop, number>();
  const cols = new Map<string, DraftStop[]>();
  for (const s of draft.stops) if (s.vehicleId && !s.pickup) { const c = cols.get(s.vehicleId) ?? []; c.push(s); cols.set(s.vehicleId, c); }
  for (const [vehicleId, list] of cols) {
    const byStop = taken.get(vehicleId); let n = 0;
    for (const s of [...list].sort((a, b) => a.position - b.position)) {
      n++;
      while (byStop?.get(n) && [...byStop.get(n)!].some(k => k !== s.stopKey)) n++;
      numbers.set(s, n);
    }
  }
  for (const s of draft.stops) for (const id of s.orderIds) out.set(id, s.vehicleId && !s.pickup ? { vehicleId: s.vehicleId, stop: numbers.get(s)! } : {});
  return out;
}

/**
 * Voci per load.plan: solo gli ordini attivi il cui piano salvato è diverso da quello voluto (giorno, mezzo, fermata
 * numerata nell'ordine di consegna); clear per gli ordini tolti dalla bozza che hanno un piano. Mai il documento.
 * Un ordine senza piano con la data consigliata uguale al giorno e senza mezzo è già nel giorno: niente voce.
 */
export function draftEntries(draft: PlanDraft, base: PlanDraft, orders: Order[]): { entries: PlanEntry[]; clear: string[] } {
  const byId = new Map(orders.map(o => [o.id, o]));
  const want = wanted(draft, takenStops(draft, base, orders)); const entries: PlanEntry[] = [];
  for (const [orderId, w] of want) {
    const o = byId.get(orderId); if (!o || !activeOrder(o)) continue;
    const p = o.plan;
    const same = p ? p.day === draft.day && p.vehicleId === w.vehicleId && p.stop === w.stop : o.date === draft.day && !w.vehicleId && w.stop === undefined;
    if (!same) entries.push({ orderId, ...(w.vehicleId ? { vehicleId: w.vehicleId } : {}), ...(w.stop !== undefined ? { stop: w.stop } : {}) });
  }
  const clear = base.stops.flatMap(s => s.orderIds).filter(id => !want.has(id) && byId.get(id)?.plan && activeOrder(byId.get(id)!));
  return { entries, clear };
}

/** Ordini della fermata che la schermata ha disegnato con questa chiave (quelli che un'azione sulla fermata sposta). */
export const orderIdsAt = (draft: PlanDraft, key: string): string[] => [...(findStop(draft, key)?.orderIds ?? [])];

/**
 * Giro 4 (punto 9), ricontrollo: ordini spostati fra due bozze (per esempio il piano letto quando si è cominciato a
 * modificare e quello salvato intanto da un'altra postazione): entrati o usciti dal giorno, su un'altra colonna (mezzo, da
 * assegnare, ritiro) oppure, su un mezzo, fuori dall'ordine. Chi cambia solo numero perché un altro è uscito o entrato
 * (scivolato) non è spostato. place: «Furgone PROVA 1 · fermata 2».
 * Giro 6: sullo stesso mezzo è spostato solo chi resta fuori dalla sequenza più lunga di clienti rimasti in ordine (fra quelli
 * che stanno su quel mezzo in tutte e due le bozze). Chi porta il Bar in fondo sposta il Bar, non l'Hotel e il Bistrot che
 * gli passano davanti. A parità (uno scambio fra due vicini) resta ferma la sequenza con i clienti che venivano prima:
 * è spostato quello che è salito.
 * Giro 7: chi resta nella stessa colonna alla stessa fermata (stesso giorno, stesso numero) non è mai spostato; fra le
 * sequenze più lunghe vale quella con più clienti rimasti alla stessa fermata. Se l'altra scambia Forno e Pasticceria
 * e l'Hotel resta alla fermata 3, la barra elenca Forno e Pasticceria, non l'Hotel.
 */
export type PlanChange = { orderId: string; from?: { vehicleId?: string; pickup?: true; position: number }; to?: { vehicleId?: string; pickup?: true; position: number } };
export function planChanges(before: PlanDraft, after: PlanDraft): PlanChange[] {
  const a = placesOf(before); const b = placesOf(after); const out: PlanChange[] = [];
  const ids = [...new Set([...a.keys(), ...b.keys()])];
  const kept = inOrder(a, b);
  for (const id of ids) {
    const x = a.get(id); const y = b.get(id);
    if (before.day === after.day && samePlace(x, y)) continue;
    const moved = !x || !y || column(x) !== column(y) || Boolean(x.vehicleId && !kept.has(id));
    if (moved) out.push({ orderId: id, ...(x ? { from: x } : {}), ...(y ? { to: y } : {}) });
  }
  return out;
}
type Place = NonNullable<PlanChange['from']>;
/** Stessa colonna e stessa fermata nelle due bozze (giro 7): mai spostato. */
const samePlace = (x: Place | undefined, y: Place | undefined) => Boolean(x && y && column(x) === column(y) && x.position === y.position);
const placesOf = (d: PlanDraft) => new Map(d.stops.flatMap(s => s.orderIds.map(id => [id, { ...(s.vehicleId ? { vehicleId: s.vehicleId } : {}), ...(s.pickup ? { pickup: true as const } : {}), position: s.position }] as const)));
/**
 * Giro 6: per ogni mezzo, i clienti che ci stanno prima e dopo e che formano la sequenza più lunga rimasta in ordine
 * (posizione di prima e di dopo che crescono insieme; gli ordini della stessa fermata hanno la stessa posizione). Giro 7:
 * fra più sequenze lunghe uguali vale quella con più clienti rimasti alla stessa fermata; a parità ancora, quella che
 * comincia prima nel piano di prima, poi così via: sempre la stessa risposta.
 */
function inOrder(a: Map<string, Place>, b: Map<string, Place>): Set<string> {
  const kept = new Set<string>(); const byVehicle = new Map<string, { id: string; x: number; y: number }[]>();
  for (const [id, x] of a) {
    const y = b.get(id); if (!x.vehicleId || !y || column(x) !== column(y)) continue;
    const list = byVehicle.get(x.vehicleId) ?? []; list.push({ id, x: x.position, y: y.position }); byVehicle.set(x.vehicleId, list);
  }
  for (const list of byVehicle.values()) {
    list.sort((p, q) => p.x - q.x || p.y - q.y || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
    // best[i]: la sequenza in ordine migliore che comincia da i: più lunga e, a parità, con più clienti fermi (x = y).
    const still = list.map(p => p.x === p.y ? 1 : 0);
    const best = list.map((_, i) => ({ len: 1, still: still[i] }));
    const better = (p: { len: number; still: number }, q: { len: number; still: number }) => p.len > q.len || (p.len === q.len && p.still > q.still);
    for (let i = list.length - 1; i >= 0; i--) for (let j = i + 1; j < list.length; j++) {
      const next = { len: best[j].len + 1, still: best[j].still + still[i] };
      if (list[j].y >= list[i].y && better(next, best[i])) best[i] = next;
    }
    const need = best.reduce((m, p) => better(p, m) ? p : m, { len: 0, still: 0 }); let last = -Infinity;
    // Si prende sempre il primo che porta ancora a una sequenza migliore: la risposta non cambia da un giro all'altro.
    for (let i = 0; i < list.length && need.len > 0; i++) {
      if (best[i].len === need.len && best[i].still === need.still && list[i].y >= last) { kept.add(list[i].id); last = list[i].y; need.len--; need.still -= still[i]; }
    }
  }
  return kept;
}
/**
 * Ricontrollo del giro 4: i miei spostamenti (per i clienti toccati da me, bozza contro piano di partenza). Un cliente è
 * spostato da me se cambia giorno o colonna, oppure se cambia ordine rispetto ad almeno un altro cliente che sta nella
 * stessa colonna sia nella partenza sia nella bozza.
 * Giro 8: la stessa fermata non basta per escluderlo. Furgone 1 con A B C D: porto B giù (A C B D) e poi A sul Furgone 2;
 * B torna al numero 2, ma adesso viene dopo C: è mio spostamento e lo scambio si salva (C1 B2).
 */
function movedAgainstAny(before: PlanDraft, after: PlanDraft, ids: string[]): Set<string> {
  const a = placesOf(before); const b = placesOf(after); const out = new Set<string>();
  for (const id of ids) {
    const x = a.get(id); const y = b.get(id);
    if (before.day !== after.day || !x || !y || column(x) !== column(y)) { if (x || y) out.add(id); continue; }
    if (!x.vehicleId) continue;
    for (const [other, ox] of a) {
      const oy = b.get(other);
      if (other === id || !oy || column(ox) !== column(x) || column(oy) !== column(y)) continue;
      if (Math.sign(x.position - ox.position) !== Math.sign(y.position - oy.position)) { out.add(id); break; }
    }
  }
  return out;
}

/**
 * Ricontrollo del giro 4: il piano da salvare dopo un conflitto (409). Si parte dal piano di adesso (current, con i cambi
 * dell'altra postazione) e ci si mettono sopra solo i clienti spostati da te: quelli toccati da una tua azione (touched:
 * frecce, «Metti su un altro mezzo», «Metti in questo giorno») e davvero spostati rispetto al piano di partenza (start).
 * Ognuno va nella colonna della tua bozza, subito dopo il cliente che lo precede nella tua bozza (se è ancora su quella
 * colonna), altrimenti in testa. Gli altri clienti restano dove li ha messi l'altra postazione: cambia al massimo il numero
 * della fermata, per fare posto ai tuoi. Un cliente spostato da tutte e due resta come l'ha messo l'altra (both).
 * Giro 6: per l'altra postazione vale planChanges (sequenza più lunga in ordine): un cliente che lei ha solo fatto scivolare
 * resta tuo. Per te contano i clienti toccati che hanno cambiato ordine rispetto a un qualsiasi altro cliente del mezzo:
 * sai già chi hai spostato tu, e anche un vicino che hai toccato tiene il posto che gli hai dato.
 * Giro 8: la stessa fermata non esclude un tuo spostamento (vedi movedAgainstAny) e il tuo cliente resta, rispetto ai clienti
 * che l'altra non ha spostato, nell'ordine della tua bozza: subito dopo il cliente che lo precede, se questo non lo porta
 * oltre un cliente che nella tua bozza viene dopo di lui.
 * Giro 9: una fermata con più ordini dello stesso cliente è un'unità sola. Gli ordini nuovi che l'altra ha aggiunto alla
 * fermata di un tuo cliente seguono il tuo cliente (followersOf): Furgone 1 con A B C D, l'altra aggiunge c (secondo ordine
 * di C), tu porti C in testa e D sul Furgone 2 -> Furgone 1 «C1 c1 A2 B3», D sul Furgone 2.
 */
export function rebaseDraft(start: PlanDraft, mine: PlanDraft, current: PlanDraft, touched: Iterable<string>): { draft: PlanDraft; own: string[]; both: string[] } {
  const touchedIds = [...new Set(touched)];
  const minePlan = movedAgainstAny(start, mine, touchedIds);
  const otherPlan = new Set(planChanges(start, current).map(c => c.orderId));
  const candidates = touchedIds.filter(id => minePlan.has(id));
  const both = candidates.filter(id => otherPlan.has(id)); const own = candidates.filter(id => !otherPlan.has(id));
  if (!own.length) return { draft: current, own, both };
  const ownSet = new Set(own); const mineAt = placesOf(mine);
  // Giro 9: gli ordini nuovi (fuori dal piano di partenza) che l'altra ha messo nella fermata di un mio cliente seguono il
  // mio cliente: la fermata è un'unità sola. Solo se in quella fermata non c'è nessun altro ordine dell'altra già presente.
  const followers = followersOf(start, mine, current, ownSet);
  // Colonne del piano di adesso senza i miei clienti (e senza chi li segue), nell'ordine di consegna.
  const cols = new Map<string, DraftStop[]>();
  for (const s of [...current.stops].sort((a, b) => a.position - b.position)) {
    const orderIds = s.orderIds.filter(id => !ownSet.has(id) && !followers.has(id)); if (!orderIds.length) continue;
    const list = cols.get(column(s)) ?? []; list.push({ ...s, orderIds }); cols.set(column(s), list);
  }
  const keys = new Set([...cols.values()].flat().map(s => s.key));
  // I miei, nell'ordine della mia bozza; un cliente tolto dal giorno nella mia bozza resta fuori.
  for (const s of [...mine.stops].sort((a, b) => a.position - b.position)) {
    const ownHere = s.orderIds.filter(id => ownSet.has(id)); if (!ownHere.length) continue;
    const mineHere = [...ownHere, ...[...followers].filter(([, lead]) => ownHere.includes(lead)).map(([id]) => id)];
    const list = cols.get(column(s)) ?? []; cols.set(column(s), list);
    const same = list.find(x => x.stopKey === s.stopKey);
    if (same) { same.orderIds = [...same.orderIds, ...mineHere]; continue; }
    const before = mine.stops.filter(x => column(x) === column(s) && x.position < s.position).sort((a, b) => b.position - a.position);
    let at = 0;
    for (const p of before) { const i = list.findIndex(x => x.orderIds.some(id => p.orderIds.includes(id))); if (i >= 0) { at = i + 1; break; } }
    // Giro 8: rispetto ai clienti che l'altra non ha spostato e che nella mia bozza stanno in questa colonna, il mio va
    // dopo quelli che lo precedono e prima di quelli che lo seguono nella mia bozza (l'ordine che ho scelto io).
    let lo = 0; let hi = list.length;
    list.forEach((x, i) => {
      const fixed = x.orderIds.filter(id => !otherPlan.has(id)).map(id => mineAt.get(id)).filter((m): m is Place => Boolean(m) && column(m!) === column(s));
      if (fixed.some(m => m.position < s.position)) lo = Math.max(lo, i + 1);
      if (fixed.some(m => m.position > s.position)) hi = Math.min(hi, i);
    });
    if (lo <= hi) at = Math.min(Math.max(at, lo), hi);
    let key = s.key; let k = 2; while (keys.has(key)) key = `${s.key}#${k++}`; keys.add(key);
    list.splice(at, 0, { key, stopKey: s.stopKey, ...(s.vehicleId ? { vehicleId: s.vehicleId } : {}), ...(s.pickup ? { pickup: true as const } : {}), position: 0, orderIds: mineHere });
  }
  const stops = [...cols.values()].flatMap(list => list.map((s, i) => ({ ...s, position: i + 1 })));
  return { draft: { day: current.day, stops }, own, both };
}
/**
 * Giro 9: gli ordini che seguono un mio cliente (follower -> mio ordine). Nel piano di adesso, la fermata di un mio ordine
 * che è ancora nella mia bozza può contenere ordini nuovi dell'altra (assenti dal piano di partenza: per esempio un secondo
 * ordine dello stesso cliente). Se tutti gli altri ordini di quella fermata sono nuovi, vanno con il mio cliente (stessa
 * colonna, stessa fermata): il nuovo ordine non rende spostato il cliente. Se c'è anche un ordine che c'era già, la fermata
 * resta dell'altra e il mio cliente ci si unisce.
 */
function followersOf(start: PlanDraft, mine: PlanDraft, current: PlanDraft, own: Set<string>): Map<string, string> {
  const before = new Set(start.stops.flatMap(s => s.orderIds)); const inMine = new Set(mine.stops.flatMap(s => s.orderIds));
  const out = new Map<string, string>();
  for (const s of current.stops) {
    const lead = s.orderIds.find(id => own.has(id) && inMine.has(id)); if (!lead) continue;
    const rest = s.orderIds.filter(id => !own.has(id));
    if (rest.length && rest.every(id => !before.has(id))) for (const id of rest) out.set(id, lead);
  }
  return out;
}
/**
 * Giro 7: dopo un conflitto senza niente di mio da salvare, il piano di adesso tiene i clienti che ho toccato dove li avevo
 * messi io? Sì se, fra la mia bozza e il piano di adesso, nessuno di loro risulta spostato (vale planChanges: chi è solo
 * scivolato di numero è al suo posto). Serve a dire «coincidono» solo quando è vero.
 */
export function placedAsMine(mine: PlanDraft, current: PlanDraft, ids: Iterable<string>): boolean {
  const moved = new Set(planChanges(mine, current).map(c => c.orderId));
  return [...ids].every(id => !moved.has(id));
}
/**
 * L'avviso quando dopo un conflitto non resta niente di mio da salvare. Due avvisi (giro 9: il terzo, «non avevi spostato
 * nessun cliente», non compariva mai, perché una bozza uguale alla partenza non ha «Salva il piano»): «coincidono» solo se il
 * piano di adesso tiene i miei spostamenti dove li avevo messi, se no «li ha già cambiati l'altra postazione». Senza nessun
 * mio spostamento vero (per esempio un cliente spostato e poi rimesso com'era) contano i clienti che ho toccato.
 */
export function nothingToSaveText(mine: PlanDraft, current: PlanDraft, r: Pick<ReturnType<typeof rebaseDraft>, 'own' | 'both'>, touched: Iterable<string>): string {
  const moved = [...r.own, ...r.both];
  return placedAsMine(mine, current, moved.length ? moved : touched ?? []) ? 'Niente da salvare: le tue modifiche coincidono con il piano di adesso.' : 'Niente da salvare: i clienti che avevi spostato li ha già cambiati l’altra postazione.';
}
/** «Furgone PROVA 1 · fermata 2», «da assegnare», «ritira il cliente», «fuori dal giorno». */
export function placeText(p: PlanChange['from'], vehicleName: (id: string) => string | undefined): string {
  if (!p) return 'fuori dal giorno';
  if (p.pickup) return 'ritira il cliente';
  return p.vehicleId ? `${vehicleName(p.vehicleId) ?? 'mezzo'} · fermata ${p.position}` : 'da assegnare';
}

/** Firma della bozza: per ogni ordine colonna e (sui mezzi) posizione. */
function signature(draft: PlanDraft): string {
  return [...wanted(draft)].map(([id, w]) => `${id}=${w.vehicleId ?? ''}:${w.stop ?? ''}`).concat(draft.stops.filter(s => s.pickup).flatMap(s => s.orderIds.map(id => `${id}=ritira`))).sort().join(',');
}
/** La bozza è diversa dal piano di partenza? */
export const draftDirty = (draft: PlanDraft, base: PlanDraft) => draft.day !== base.day || signature(draft) !== signature(base);

/** Lo stato con la bozza applicata (solo per disegnare la schermata: niente si salva). */
export function applyDraft(state: State, draft: PlanDraft, base: PlanDraft): State {
  const want = wanted(draft, takenStops(draft, base, state.orders)); const removed = new Set(base.stops.flatMap(s => s.orderIds).filter(id => !want.has(id)));
  return {
    ...state,
    orders: state.orders.map(o => {
      const w = want.get(o.id);
      if (w) return { ...o, plan: { day: draft.day, ...(w.vehicleId ? { vehicleId: w.vehicleId } : {}), ...(w.stop !== undefined ? { stop: w.stop } : {}), at: o.plan?.at ?? '' } };
      if (removed.has(o.id) && o.plan) { const { plan: _p, ...rest } = o; void _p; return rest; }
      return o;
    }),
  };
}

/* ----- Cassone ----- */

export type Slot = { index: number; row: number; col: number; n: number; stop?: number; customer?: string };
export type Cassone = { slots: Slot[]; over: { stop: number; customer: string }[]; used: number; total: number; cols: number; across: TruckAcross; outText?: string; plan: TruckPlan };

/**
 * Cassone visto dall'alto: posti su 2 o 3 file (pedane affiancate del mezzo) dalla cabina alle porte, riempiti dalla
 * cabina con le pedane in ordine di carico (prima l'ultima consegna); in ogni posto il numero della fermata e il numero
 * sul camion (n); le pedane oltre i posti restano fuori. Stesso calcolo del Foglio del camion (truckPlan, P10a).
 * col = fila dalla cabina, row = posizione nella fila (come prima, quando le pedane affiancate erano sempre 2).
 */
export function cassone(v: Pick<VehicleLoad, 'vehicle' | 'loadOrder'>, pallets = true): Cassone {
  // Giro 4 (punto 4): nel cassone solo quello che resta da caricare, come i posti del mezzo e il Foglio del camion.
  // M8 (revisione #89): a interruttore delle pedane spento (pallets = false) 2 pedane per fila e niente sponda, come a f585c06.
  const plan = truckPlan(pallets ? v : { ...v, vehicle: { ...v.vehicle, across: 2, lift: false } });
  const slots: Slot[] = truckSpots(plan).map(s => ({ index: s.n - 1, row: s.side, col: s.row, n: s.n, ...(s.stop !== undefined ? { stop: s.stop, customer: s.customer } : {}) }));
  return { slots, over: plan.over, used: plan.used, total: plan.total, cols: plan.rows.length, across: plan.across, ...(plan.outText ? { outText: plan.outText } : {}), plan };
}

/** Colore del bordo della fermata (sempre con lo stato scritto a parole). */
export function stopTone(status: StopStatus): 'blue' | 'teal' | 'amber' | 'red' | 'gray' {
  return ({ 'da-preparare': 'blue', pronto: 'teal', 'da-controllare': 'amber', 'non-parte': 'red', 'troppo-pieno': 'amber', partito: 'gray' } as const)[status];
}
/** «Bloccato» resta solo per i lotti (giro 1): il mezzo che non può partire dice «Non parte» e il perché. */
export const STOP_STATUS_NAMES: Record<StopStatus, string> = { 'da-preparare': 'Da preparare', pronto: 'Pronto', 'da-controllare': 'Da controllare', 'non-parte': 'Non parte', 'troppo-pieno': 'Troppo pieno', partito: 'Partito' };
/** «Non parte: ATP scaduto», «Troppo pieno: 2 pedane fuori», «Pronto». */
export function stopStatusText(stop: Pick<Stop, 'status' | 'statusNote'>): string { return `${STOP_STATUS_NAMES[stop.status]}${stop.statusNote ? `: ${stop.statusNote}` : ''}`; }

/* ----- Documento di TeamSystem e pulsante principale ----- */

export type StopDoc = { kind: 'non-pronto' | 'da-passare' | 'in-teamsystem' | 'emesso' | 'da-rifare' | 'partito'; text: string };
const docShort = (o: Order) => o.ts?.number ? `${o.ts.kind === 'FA' ? 'Fattura accompagnatoria' : 'DDT'} ${o.ts.number}` : '';

/** A che punto è il documento della fermata (solo gli ordini ancora da caricare). */
export function stopDoc(state: Pick<State, 'orders'>, stop: Pick<Stop, 'groups'>): StopDoc {
  const byId = new Map(state.orders.map(o => [o.id, o]));
  const orders = activeIdsOf(stop).map(id => byId.get(id)).filter((o): o is Order => Boolean(o) && activeOrder(o!));
  if (!orders.length) return { kind: 'partito', text: 'Partito' };
  if (orders.some(o => o.status !== 'prepared')) return { kind: 'non-pronto', text: '' };
  const states = orders.map(tsState);
  if (states.includes('da-rifare')) return { kind: 'da-rifare', text: 'Da rifare in TeamSystem' };
  if (states.every(s => s === 'emesso')) return { kind: 'emesso', text: `Documento emesso · ${[...new Set(orders.map(docShort))].join(', ')}` };
  if (states.includes('passato')) return { kind: 'in-teamsystem', text: 'In TeamSystem' };
  return { kind: 'da-passare', text: 'Pronto · da passare a TeamSystem' };
}

export type NextStep =
  | { kind: 'prepare'; orderId: string } | { kind: 'ts'; orderIds: string[] } | { kind: 'wait' }
  | { kind: 'dispatch'; orderId: string } | { kind: 'epal'; customerId: string } | null;

/**
 * Un solo pulsante principale, nell'ordine: Conferma il carico → Passa a TeamSystem (amministrazione; il laboratorio aspetta il
 * documento) → Registra la partenza (solo con il documento emesso) → EPAL rese (fermata partita con EPAL da ritirare).
 */
export function nextStep(state: Pick<State, 'orders'>, stop: Pick<Stop, 'groups' | 'customerId' | 'epal'>, isAdmin: boolean): NextStep {
  const byId = new Map(state.orders.map(o => [o.id, o]));
  const orders = activeIdsOf(stop).map(id => byId.get(id)).filter((o): o is Order => Boolean(o) && activeOrder(o!));
  if (!orders.length) return stop.customerId && (stop.epal ?? 0) > 0 ? { kind: 'epal', customerId: stop.customerId } : null;
  const todo = orders.find(o => o.status !== 'prepared'); if (todo) return { kind: 'prepare', orderId: todo.id };
  const emitted = orders.find(o => tsState(o) === 'emesso');
  const toPass = orders.filter(o => tsState(o) !== 'emesso');
  if (toPass.length && isAdmin) return { kind: 'ts', orderIds: orders.map(o => o.id) };
  if (emitted) return { kind: 'dispatch', orderId: emitted.id };
  return { kind: 'wait' };
}

/** Stato del documento di ogni ordine della fermata, per la fermata aperta: «Ordine 90B910BE · Documento emesso: DDT 128 del 11/12/2026». */
export function orderDocLines(state: Pick<State, 'orders'>, stop: Pick<Stop, 'groups'>): string[] {
  const byId = new Map(state.orders.map(o => [o.id, o]));
  return activeIdsOf(stop).map(id => byId.get(id)).filter((o): o is Order => Boolean(o)).map(o => {
    const st = tsState(o); const code = o.id.slice(0, 8).toUpperCase();
    const doc = o.ts?.number && o.ts.date ? docReference({ kind: o.ts.kind, number: o.ts.number, date: o.ts.date }) : '';
    const text = o.status !== 'prepared' ? 'da preparare' : st === 'emesso' ? `documento emesso: ${doc}` : st === 'passato' ? 'in TeamSystem, numero non ancora registrato' : st === 'da-rifare' ? `da rifare in TeamSystem${doc ? ` (${doc})` : ''}` : 'da passare a TeamSystem';
    return `Ordine ${code} · ${text}`;
  });
}

/** Ora di una partenza: l'ora vera scritta alla partenza (load.time, giro 1 punto 6), altrimenti quella della registrazione. */
export const departureTime = (d: Pick<OrderDocument, 'at' | 'load'>) => d.load?.time ?? new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(d.at));
/**
 * «Partito 05:40 · DDT 128»: ora vera della prima partenza del giorno (giro 2, punto 10) e documento. Consegna non riuscita
 * (giro 2, punto 2; giro 3): «Non consegnato · DDT 130 · merce in quarantena».
 */
export function departedText(state: Pick<State, 'orders'>, stop: Pick<Stop, 'groups'>, day: string): string {
  const ids = new Set(stop.groups.filter(g => g.departed).flatMap(g => g.orderIds));
  const docs = state.orders.filter(o => ids.has(o.id)).flatMap(o => o.documents.filter(d => d.load?.day === day).map(d => ({ d, failed: isFailed(d, o) })));
  const failedOnly = stop.groups.some(g => g.departed) && stop.groups.filter(g => g.departed).every(g => g.failed);
  if (!docs.length) return failedOnly ? 'Non consegnato' : 'Partito';
  const pick = [...docs].sort((a, b) => a.d.at.localeCompare(b.d.at));
  const first = (failedOnly ? pick : pick.filter(x => !x.failed))[0] ?? pick[0];
  const doc = first.d.doc?.number ? `${first.d.doc.kind === 'FA' ? 'Fattura accompagnatoria' : 'DDT'} ${first.d.doc.number}` : first.d.reference;
  if (failedOnly) return `Non consegnato${doc ? ` · ${doc}` : ''} · merce in quarantena`;
  return `Partito ${departureTime(first.d)}${doc ? ` · ${doc}` : ''}`;
}

/** Base e strati della pedana disegnata (la base del primo articolo, gli strati più bassi fra gli articoli). */
export function figureRule(state: Pick<State, 'products'>, pallet: Pick<Pallet, 'rows'>): { perLayer: number; layers: number } {
  const products = new Map(state.products.map(p => [p.id, p]));
  const rules = [...new Set(pallet.rows.map(r => r.productId))].map(id => palletRule(products.get(id) ?? {}));
  return { perLayer: rules[0]?.perLayer ?? 9, layers: rules.length ? Math.min(...rules.map(r => r.layers)) : 6 };
}

/* ----- Da controllare prima del carico ----- */

export type CheckItem = { key: string; tone: 'stop' | 'warn'; text: string; customer?: string; print?: { stopKeys?: string[]; vehicleIds?: string[] } };
const TS_CHANGED = ': il pronto è cambiato dopo il passaggio a TeamSystem.';

/**
 * Avvisi del giorno (quelli dei carichi), con al posto del pronto cambiato il testo per TeamSystem («Market Bianchi:
 * pronto cambiato dopo il DDT 128: da rifare in TeamSystem.»), le schede superate e i piani cambiati dopo la stampa
 * (codice del piano stampato diverso da quello di adesso).
 */
export function checkItems(state: Pick<State, 'orders'>, loads: DayLoads, opts: { superseded?: Set<string>; printed?: Record<string, { code: string }> } = {}): CheckItem[] {
  const items: CheckItem[] = [];
  loads.warnings.forEach((w, i) => {
    if (w.endsWith(TS_CHANGED)) return;
    const tone = /ATP .* scaduto|^NON CARICARE|posti\.$/.test(w) ? 'stop' : 'warn';
    const pallets = /^Pedane da rifare: (.+)$/.exec(w);
    items.push({ key: 'w' + i, tone, text: pallets ? `Pedane da rifare: ${pallets[1]}. Le pedane scelte non valgono più: controllale nell'ordine.` : w, ...(pallets ? { customer: pallets[1] } : {}) });
  });
  const byId = new Map(state.orders.map(o => [o.id, o]));
  const stops = [...loads.vehicles.flatMap(v => v.stops), ...loads.unassigned, ...loads.pickups];
  for (const s of stops) for (const id of activeIdsOf(s)) {
    const o = byId.get(id); if (!o || o.status !== 'prepared' || tsState(o) !== 'da-rifare') continue;
    const after = o.ts?.number ? `${o.ts.kind === 'FA' ? 'la fattura accompagnatoria' : 'il DDT'} ${o.ts.number}` : 'il passaggio a TeamSystem';
    items.push({ key: 'ts' + id, tone: 'warn', text: `${s.customer}: pronto cambiato dopo ${after}: da rifare in TeamSystem.` });
  }
  for (const s of stops) if (activeIdsOf(s).some(id => opts.superseded?.has(id))) items.push({ key: 'sup' + s.key, tone: 'warn', text: `${s.customer}: scheda superata, le righe sono cambiate.`, print: { stopKeys: [s.key] } });
  for (const v of loads.vehicles) {
    const printed = opts.printed?.[`${loads.day}|${v.vehicle.id}`];
    if (printed && v.stops.length && printed.code !== v.code) items.push({ key: 'plan' + v.vehicle.id, tone: 'warn', text: `Piano cambiato dopo la stampa: ristampa il foglio del ${v.vehicle.name}.`, print: { vehicleIds: [v.vehicle.id] } });
  }
  return items;
}

/* ----- Testata e menu (con una piccola memoria: la pagina li chiede a ogni disegno) ----- */

const WEEK = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
/** «Giovedì 11 dicembre» */
export const dayTitle = (day: string) => `${WEEK[new Date(day + 'T12:00:00Z').getUTCDay()]} ${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

let cache: { state: State; day: string; today: string; loads: DayLoads }[] = [];
/** Carichi del giorno con una memoria delle ultime 3 richieste (stesso stato, giorno e oggi = stesso risultato). */
export function cachedDayLoads(state: State, day: string, today: string): DayLoads {
  const hit = cache.find(c => c.state === state && c.day === day && c.today === today); if (hit) return hit.loads;
  const loads = dayLoads(state, day, today);
  cache = [{ state, day, today, loads }, ...cache].slice(0, 3);
  return loads;
}

/**
 * Come sono fatte le pedane, con le parole della scheda di carico: «2 intere + 1 da 42» (sulla carta «3 PEDANE: 2 INTERE
 * + 1 DA 42»); per una sola pedana non intera «3 strati + 4 sciolti». Vuoto se non c'è niente da dire.
 */
export function palletBreakdown(pallets: Pallet[]): string {
  if (!pallets.length) return '';
  const full = pallets.filter(p => p.kind === 'intera').length;
  const text = palletSummaryText({ pallets, count: pallets.length, full });
  const after = text.slice(text.indexOf(': ') + 2);
  return pallets.length === 1 && !full ? after.replace(/^\d+ cartoni(?: · )?/, '') : after;
}

/**
 * Nota della testata: «Giovedì 11 dicembre · 2 mezzi · 6 clienti · 14 pedane». Con il piano in bozza i numeri sono
 * quelli della bozza e in fondo c'è «bozza non salvata» (collaudo giro 1).
 */
export function loadsHeading(loads: DayLoads, draft = false): string {
  return `${dayTitle(loads.day)} · ${plural(loads.totals.vehicles, 'mezzo', 'mezzi')} · ${plural(loads.totals.customers, 'cliente', 'clienti')} · ${plural(loads.totals.pallets, 'pedana', 'pedane')}${draft ? ' · bozza non salvata' : ''}`;
}

/** Fermate del giorno non ancora partite (contatore del menu). */
export function openStopsCount(loads: DayLoads): number {
  return [...loads.vehicles.flatMap(v => v.stops), ...loads.unassigned, ...loads.pickups].filter(s => s.status !== 'partito').length;
}
