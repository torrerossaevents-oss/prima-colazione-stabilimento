/**
 * Giro 7 (13/12/2026), rivista al giro 8: prova a regola fissa sul piano dopo un conflitto. Un generatore con seme fisso
 * (niente Math.random: a ogni giro gli stessi casi) costruisce 800 piani di partenza con 2-3 mezzi e 3-6 clienti, poi le
 * modifiche dell'altra postazione (il piano di adesso) e le mie (frecce, «Metti su un altro mezzo», «Togli dal giorno»).
 * Giro 8: anche gli scenari «io: freccia su o giù su un cliente, poi un altro cliente su un altro mezzo» e «l'altra: toglie
 * o aggiunge un cliente nella stessa colonna». Per ogni caso:
 * (a) per l'altra: chi resta nella stessa colonna alla stessa fermata non è mai spostato. Per me (giro 8) un cliente toccato
 *     è mio spostamento solo se cambia giorno o colonna, oppure cambia ordine rispetto ad almeno un altro cliente che sta
 *     nella stessa colonna sia nella partenza sia nella mia bozza: la stessa fermata non basta per escluderlo;
 * (b) dopo rebaseDraft ogni mio cliente (own) finisce dove l'avevo messo io: stessa colonna, dopo il cliente che lo
 *     precedeva nella mia bozza (salvo i clienti spostati anche dall'altra, che restano dove li ha messi lei);
 * (c) ogni cliente che non è mio resta dove l'ha messo l'altra: stessa colonna e stesso ordine;
 * (d) nessun cliente sparisce o si duplica;
 * (e) giro 8: l'ordine fra i miei clienti spostati e gli altri clienti rimasti nella colonna della mia bozza è quello della
 *     mia bozza, salvo i clienti spostati dall'altra. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { moveStop, orderIdsAt, planChanges, rebaseDraft, removeOrders, setVehicle, type DraftStop, type PlanDraft } from '../lib/loads-view.ts';

/** mulberry32: numeri sempre uguali a parità di seme. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rand = () => number;
const pick = <T>(r: Rand, list: T[]): T => list[Math.floor(r() * list.length)];
const between = (r: Rand, min: number, max: number) => min + Math.floor(r() * (max - min + 1));

const DAY = '2026-12-13';
const col = (s: Pick<DraftStop, 'vehicleId' | 'pickup'>) => s.pickup ? 'ritira' : s.vehicleId ?? '';

/** Piano di partenza: clienti PROVA (1 o 2 ordini per fermata) sparsi sui mezzi e su «da assegnare». */
function startPlan(r: Rand, vehicles: string[]): PlanDraft {
  const clients = between(r, 3, 6); const stops: DraftStop[] = []; const count = new Map<string, number>(); let n = 0;
  for (let c = 1; c <= clients; c++) {
    const vehicleId = r() < 0.85 ? pick(r, vehicles) : undefined;
    const position = (count.get(vehicleId ?? '') ?? 0) + 1; count.set(vehicleId ?? '', position);
    const orderIds = Array.from({ length: r() < 0.2 ? 2 : 1 }, () => `o${++n}`);
    const stopKey = `cliente-prova-${c}`;
    stops.push({ key: `${vehicleId ?? 'da-assegnare'}|${stopKey}`, stopKey, ...(vehicleId ? { vehicleId } : {}), position, orderIds });
  }
  return { day: DAY, stops };
}

/** Una modifica a caso, come le fa la schermata; touched: gli ordini della fermata toccata. */
function edit(r: Rand, draft: PlanDraft, vehicles: string[]): { draft: PlanDraft; touched: string[] } {
  if (!draft.stops.length) return { draft, touched: [] };
  const stop = pick(r, draft.stops); const touched = orderIdsAt(draft, stop.key); const roll = r();
  if (roll < 0.55) return { draft: moveStop(draft, stop.key, r() < 0.5 ? 'prima' : 'dopo'), touched };
  if (roll < 0.9) {
    const others = [...vehicles, undefined].filter(v => v !== stop.vehicleId);
    return { draft: setVehicle(draft, stop.key, pick(r, others)), touched };
  }
  return { draft: removeOrders(draft, touched), touched };
}
function edits(r: Rand, start: PlanDraft, vehicles: string[], times: number) {
  let draft = start; const touched: string[] = [];
  for (let i = 0; i < times; i++) { const e = edit(r, draft, vehicles); draft = e.draft; touched.push(...e.touched); }
  return { draft, touched };
}
/**
 * Giro 8, scenario mio: freccia su o giù su un cliente di un mezzo, poi un altro cliente su un altro mezzo (come il caso
 * C1: B giù, poi A sul Furgone 2). Restituisce anche la colonna della freccia, per lo scenario dell'altra.
 */
function arrowThenVehicle(r: Rand, start: PlanDraft, vehicles: string[]): { draft: PlanDraft; touched: string[]; column?: string } {
  const onVehicles = start.stops.filter(s => s.vehicleId && start.stops.filter(x => col(x) === col(s)).length > 1);
  if (!onVehicles.length) return edits(r, start, vehicles, 2);
  const arrow = pick(r, onVehicles); const touched = orderIdsAt(start, arrow.key);
  let draft = moveStop(start, arrow.key, r() < 0.5 ? 'prima' : 'dopo');
  const rest = draft.stops.filter(s => s.stopKey !== arrow.stopKey && !s.pickup);
  if (rest.length) {
    const second = pick(r, rest); touched.push(...orderIdsAt(draft, second.key));
    draft = setVehicle(draft, second.key, pick(r, vehicles.filter(v => v !== second.vehicleId)));
  }
  return { draft, touched, column: col(arrow) };
}
/** Giro 8, scenario dell'altra: toglie un cliente dalla colonna o ne aggiunge uno nuovo (PROVA) in un punto a caso. */
let added = 0;
function removeOrAdd(r: Rand, start: PlanDraft, column: string): PlanDraft {
  const here = start.stops.filter(s => col(s) === column).sort((a, b) => a.position - b.position);
  if (here.length && r() < 0.5) return removeOrders(start, orderIdsAt(start, pick(r, here).key));
  const at = between(r, 1, here.length + 1); const stopKey = `cliente-prova-nuovo-${++added}`;
  const shifted = start.stops.map(s => col(s) === column && s.position >= at ? { ...s, position: s.position + 1 } : s);
  return { ...start, stops: [...shifted, { key: `${column || 'da-assegnare'}|${stopKey}`, stopKey, ...(column ? { vehicleId: column } : {}), position: at, orderIds: [`nuovo${added}`] }] };
}

type Spot = { col: string; position: number };
const spots = (d: PlanDraft) => new Map(d.stops.flatMap(s => s.orderIds.map(id => [id, { col: col(s), position: s.position }] as const)));
const still = (a: Map<string, Spot>, b: Map<string, Spot>, id: string) => {
  const x = a.get(id); const y = b.get(id);
  return Boolean(x && y && x.col === y.col && x.position === y.position);
};
const onVehicle = (x: Spot) => x.col !== '' && x.col !== 'ritira';
/** La regola dei miei spostamenti (giro 8), scritta di nuovo qui senza guardare il codice. */
function movedByMe(a: Map<string, Spot>, b: Map<string, Spot>, id: string): boolean {
  const x = a.get(id); const y = b.get(id);
  if (!x || !y) return Boolean(x || y);
  if (x.col !== y.col) return true;
  // L'ordine conta solo sui mezzi: «da assegnare» e i ritiri non hanno numeri di fermata da salvare.
  if (!onVehicle(x)) return false;
  for (const [other, ox] of a) {
    const oy = b.get(other);
    if (other === id || !oy || ox.col !== x.col || oy.col !== y.col) continue;
    if (Math.sign(x.position - ox.position) !== Math.sign(y.position - oy.position)) return true;
  }
  return false;
}
const show = (d: PlanDraft) => [...d.stops].sort((a, b) => col(a).localeCompare(col(b)) || a.position - b.position).map(s => `${col(s) || 'da-assegnare'}#${s.position}:${s.orderIds.join('+')}`).join(' ');

test('giro 8: 800 casi con seme fisso -> regole (a) chi è fermo e chi è mio, (b) i miei dove li ho messi, (c) gli altri come l’altra, (d) nessuno perso o doppio, (e) i miei nell’ordine della mia bozza', () => {
  const r = rng(20261213); let checked = 0; let withOwn = 0; let stillSeen = 0; let stillButMine = 0; let arrowCases = 0; let removeAddCases = 0; let orderChecks = 0;
  for (let c = 0; c < 800; c++) {
    const vehicles = Array.from({ length: between(r, 2, 3) }, (_, i) => `furgone-prova-${i + 1}`);
    const start = startPlan(r, vehicles);
    const mineEdit: { draft: PlanDraft; touched: string[]; column?: string } = r() < 0.35 ? arrowThenVehicle(r, start, vehicles) : edits(r, start, vehicles, between(r, 1, 3));
    if (mineEdit.column !== undefined) arrowCases++;
    const sameColumn = mineEdit.column ?? col(pick(r, start.stops));
    const other = r() < 0.35 ? (removeAddCases++, removeOrAdd(r, start, sameColumn)) : edits(r, start, vehicles, between(r, 1, 3)).draft;
    const mine = mineEdit.draft; const touched = mineEdit.touched;
    const where = `caso ${c}\n partenza ${show(start)}\n altra    ${show(other)}\n mia      ${show(mine)}\n toccati  ${touched.join(',')}`;
    const a = spots(start); const now = spots(other); const my = spots(mine);

    // (a) Per l'altra: stessa colonna e stessa fermata, mai spostato. Per me: la regola del giro 8.
    const byOther = new Set(planChanges(start, other).map(x => x.orderId));
    const byMe = new Set(planChanges(start, mine).map(x => x.orderId));
    const { draft, own, both } = rebaseDraft(start, mine, other, touched);
    for (const id of a.keys()) {
      if (still(a, now, id)) { stillSeen++; assert.equal(byOther.has(id), false, `${where}\n ${id} è rimasto al suo posto nel piano dell’altra`); }
      if (still(a, my, id)) assert.equal(byMe.has(id), false, `${where}\n ${id} è rimasto al suo posto nella mia bozza`);
    }
    const minePlan = [...new Set(touched)].filter(id => movedByMe(a, my, id));
    assert.deepEqual([...own, ...both].sort(), minePlan.sort(), `${where}\n miei spostamenti sbagliati: own ${own} both ${both}`);
    assert.deepEqual([...both].sort(), minePlan.filter(id => byOther.has(id)).sort(), `${where}\n both sbagliati`);
    stillButMine += minePlan.filter(id => still(a, my, id)).length;
    // Determinismo: stessa domanda, stessa risposta.
    assert.deepEqual(planChanges(start, other), planChanges(start, other));
    assert.deepEqual(rebaseDraft(start, mine, other, touched), { draft, own, both });

    const out = spots(draft); const ownSet = new Set(own);
    // (d) Nessuno sparisce o si duplica.
    const ids = draft.stops.flatMap(s => s.orderIds);
    assert.equal(new Set(ids).size, ids.length, `${where}\n doppione nel risultato ${show(draft)}`);
    const expected = new Set([...now.keys()].filter(id => !ownSet.has(id)).concat(own.filter(id => my.has(id))));
    assert.deepEqual([...new Set(ids)].sort(), [...expected].sort(), `${where}\n clienti persi o in più: ${show(draft)}`);
    // Colonne numerate da 1 senza buchi.
    const perCol = new Map<string, number[]>();
    for (const s of draft.stops) perCol.set(col(s), [...(perCol.get(col(s)) ?? []), s.position]);
    for (const list of perCol.values()) assert.deepEqual([...list].sort((x, y) => x - y), list.map((_, i) => i + 1), `${where}\n numeri di fermata ${show(draft)}`);

    // (b) I miei dove li ho messi io: stessa colonna, dopo il cliente che li precedeva nella mia bozza (non spostato dall'altra).
    for (const id of own) {
      withOwn++;
      const m = my.get(id); const o = out.get(id);
      if (!m) { assert.equal(o, undefined, `${where}\n ${id} l’avevo tolto dal giorno`); continue; }
      assert.ok(o, `${where}\n ${id} manca nel risultato ${show(draft)}`);
      assert.equal(o!.col, m.col, `${where}\n ${id} doveva stare nella colonna ${m.col} ${show(draft)}`);
      const before = mine.stops.filter(s => col(s) === m.col && s.position < m.position).sort((x, y) => y.position - x.position);
      const prev = before.flatMap(s => s.orderIds).find(p => out.get(p)?.col === m.col && !byOther.has(p));
      const sameStop = draft.stops.find(s => s.orderIds.includes(id))!.orderIds.some(x => x !== id && !ownSet.has(x));
      if (prev && !sameStop) assert.ok(out.get(prev)!.position < o!.position, `${where}\n ${id} doveva venire dopo ${prev}: ${show(draft)}`);
    }
    // (c) Chi non è mio resta come l'ha messo l'altra: stessa colonna e stesso ordine fra loro.
    const rest = [...now.keys()].filter(id => !ownSet.has(id));
    for (const id of rest) assert.equal(out.get(id)?.col, now.get(id)!.col, `${where}\n ${id} doveva restare nella colonna dell’altra ${show(draft)}`);
    for (const x of rest) for (const y of rest) {
      const nx = now.get(x)!; const ny = now.get(y)!; if (x === y || nx.col !== ny.col) continue;
      assert.equal(Math.sign(out.get(x)!.position - out.get(y)!.position), Math.sign(nx.position - ny.position), `${where}\n ${x} e ${y} dovevano restare nell’ordine dell’altra: ${show(draft)}`);
    }
    // (e) Giro 8: i miei rispetto agli altri rimasti nella colonna della mia bozza, nell'ordine della mia bozza (salvo chi ha
    // spostato anche l'altra). Fermate diverse nella mia bozza: ordine stretto; stessa fermata: si salta.
    for (const id of own) {
      const m = my.get(id); const o = out.get(id); if (!m || !o || !onVehicle(m)) continue;
      for (const [z, oz] of out) {
        const mz = my.get(z);
        if (z === id || ownSet.has(z) || byOther.has(z) || !mz || mz.col !== m.col || oz.col !== o.col || mz.position === m.position) continue;
        orderChecks++;
        assert.equal(Math.sign(o.position - oz.position), Math.sign(m.position - mz.position), `${where}\n ${id} e ${z} dovevano restare nell’ordine della mia bozza: ${show(draft)}`);
      }
    }
    checked++;
  }
  assert.equal(checked, 800);
  assert.ok(withOwn > 200, `pochi casi con clienti miei: ${withOwn}`);
  assert.ok(stillSeen > 200, `pochi casi con clienti fermi: ${stillSeen}`);
  assert.ok(stillButMine > 10, `pochi casi con un mio cliente alla stessa fermata ma fuori ordine: ${stillButMine}`);
  assert.ok(arrowCases > 150, `pochi casi «freccia e poi altro mezzo»: ${arrowCases}`);
  assert.ok(removeAddCases > 150, `pochi casi «l’altra toglie o aggiunge»: ${removeAddCases}`);
  assert.ok(orderChecks > 500, `pochi confronti per la regola (e): ${orderChecks}`);
});
