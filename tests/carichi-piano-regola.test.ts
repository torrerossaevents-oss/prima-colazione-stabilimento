/**
 * Giro 7 (13/12/2026): prova a regola fissa sul piano dopo un conflitto. Un generatore con seme fisso (niente Math.random:
 * a ogni giro gli stessi casi) costruisce 400 piani di partenza con 2-3 mezzi e 3-6 clienti, poi le modifiche dell'altra
 * postazione (il piano di adesso) e le mie (frecce, «Metti su un altro mezzo», «Togli dal giorno»). Per ogni caso:
 * (a) chi resta nella stessa colonna alla stessa fermata non è mai spostato, né dall'altra né da me;
 * (b) dopo rebaseDraft ogni mio cliente (own) finisce dove l'avevo messo io: stessa colonna, dopo il cliente che lo
 *     precedeva nella mia bozza;
 * (c) ogni cliente che non è mio resta dove l'ha messo l'altra: stessa colonna e stesso ordine;
 * (d) nessun cliente sparisce o si duplica. Solo dati di prova.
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

type Spot = { col: string; position: number };
const spots = (d: PlanDraft) => new Map(d.stops.flatMap(s => s.orderIds.map(id => [id, { col: col(s), position: s.position }] as const)));
const still = (a: Map<string, Spot>, b: Map<string, Spot>, id: string) => {
  const x = a.get(id); const y = b.get(id);
  return Boolean(x && y && x.col === y.col && x.position === y.position);
};
const show = (d: PlanDraft) => [...d.stops].sort((a, b) => col(a).localeCompare(col(b)) || a.position - b.position).map(s => `${col(s) || 'da-assegnare'}#${s.position}:${s.orderIds.join('+')}`).join(' ');

test('giro 7: 400 casi con seme fisso -> regole (a) stessa fermata mai spostata, (b) i miei dove li ho messi, (c) gli altri come l’altra, (d) nessuno perso o doppio', () => {
  const r = rng(20261213); let checked = 0; let withOwn = 0; let stillSeen = 0;
  for (let c = 0; c < 400; c++) {
    const vehicles = Array.from({ length: between(r, 2, 3) }, (_, i) => `furgone-prova-${i + 1}`);
    const start = startPlan(r, vehicles);
    const other = edits(r, start, vehicles, between(r, 1, 3)).draft;
    const mineEdit = edits(r, start, vehicles, between(r, 1, 3));
    const mine = mineEdit.draft; const touched = mineEdit.touched;
    const where = `caso ${c}\n partenza ${show(start)}\n altra    ${show(other)}\n mia      ${show(mine)}`;
    const a = spots(start); const now = spots(other); const my = spots(mine);

    // (a) Stessa colonna e stessa fermata: mai spostato.
    const byOther = new Set(planChanges(start, other).map(x => x.orderId));
    const byMe = new Set(planChanges(start, mine).map(x => x.orderId));
    const { draft, own, both } = rebaseDraft(start, mine, other, touched);
    for (const id of a.keys()) {
      if (still(a, now, id)) { stillSeen++; assert.equal(byOther.has(id), false, `${where}\n ${id} è rimasto al suo posto nel piano dell’altra`); }
      if (still(a, my, id)) {
        assert.equal(byMe.has(id), false, `${where}\n ${id} è rimasto al suo posto nella mia bozza`);
        assert.equal(own.includes(id) || both.includes(id), false, `${where}\n ${id} non è un mio spostamento`);
      }
    }
    // Determinismo: stessa domanda, stessa risposta.
    assert.deepEqual(planChanges(start, other), planChanges(start, other));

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

    // (b) I miei dove li ho messi io: stessa colonna, dopo il cliente che li precedeva nella mia bozza.
    for (const id of own) {
      withOwn++;
      const m = my.get(id); const o = out.get(id);
      if (!m) { assert.equal(o, undefined, `${where}\n ${id} l’avevo tolto dal giorno`); continue; }
      assert.ok(o, `${where}\n ${id} manca nel risultato ${show(draft)}`);
      assert.equal(o!.col, m.col, `${where}\n ${id} doveva stare nella colonna ${m.col} ${show(draft)}`);
      const before = mine.stops.filter(s => col(s) === m.col && s.position < m.position).sort((x, y) => y.position - x.position);
      const prev = before.flatMap(s => s.orderIds).find(p => out.get(p)?.col === m.col);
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
    checked++;
  }
  assert.equal(checked, 400);
  assert.ok(withOwn > 100, `pochi casi con clienti miei: ${withOwn}`);
  assert.ok(stillSeen > 100, `pochi casi con clienti fermi: ${stillSeen}`);
});
