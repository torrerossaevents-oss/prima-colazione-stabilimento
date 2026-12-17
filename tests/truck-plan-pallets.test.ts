/**
 * Pedane P10b (17/12/2026; architetto.md v3.1, «Camion (P10a e P10b)», casi T17-T20, criterio C13): a interruttore
 * acceso le ultime 4 cifre delle pedane lette compaiono nei numeri del camion e la Cella dice «Porta …0031 al camion:
 * n. 4 · fila 2, sinistra»; «Stampa per il reparto» mette in un'unica stampa il Foglio di carico di ogni ordine del
 * camion, in ordine di carico, e il Foglio del camion (anche a interruttore spento). Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State } from '../lib/domain.ts';
import { dayLoads } from '../lib/day-loads.ts';
import { carichiDocs, jobOrderIds } from '../lib/load-sheet.ts';
import { planLoad, truckNumberOf } from '../lib/pallets-load.ts';
import { PEDANE, parolaVietata } from '../lib/pedane-parole.ts';
import { isReparto, repartoJob, repartoOrderIds, truckAria, truckMovedAfterLoad, truckPlan, truckReadsOf, truckSpots, truckWhere, TRUCK_TEXT } from '../lib/truck-plan.ts';
import { demoLoad, seeded } from './fixtures/truck-demo.ts';
import { act, base, customer, lastOrder, lotId, newOrder, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const P01 = 'P2612110001', P02 = 'P2612110002', P03 = 'P2612110003', P09 = 'P2612110009';
const at = (min: number) => `2026-12-11T09:${String(min).padStart(2, '0')}:00.000Z`;

/**
 * Giornata di prova: sul Furgone PROVA 1 (8 posti, 2 affiancate) Bianchi (fermata 1, 120 cartoni = 3 pedane) e Rossi
 * (fermata 2, 1 pedana): si carica prima Rossi (camion n. 1), poi Bianchi (n. 2-4). Verdi-like: un ordine senza mezzo.
 */
function giornata(opts: { on?: boolean; third?: boolean } = {}) {
  let s = base();
  const van = vehicleId(s, 'Furgone PROVA 1');
  s = newOrder(s, '8101', [['261204', 120]], { date: TODAY }); const bianchi = lastOrder(s);
  s = newOrder(s, '8102', [['261207', 5]], { date: TODAY }); const rossi = lastOrder(s);
  let terzo: string | undefined;
  if (opts.third) { s = newOrder(s, '8101', [['261206', 10]], { date: TODAY, deliveryAddressId: customer(s, '8101').addresses[1].id }); terzo = lastOrder(s); }
  s = newOrder(s, '8101', [['261205', 10]], { date: TODAY, deliveryAddressId: customer(s, '8101').addresses[1].id }); const senzaMezzo = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: bianchi, vehicleId: van, stop: 1 }, { orderId: rossi, vehicleId: van, stop: opts.third ? 3 : 2 }, ...(terzo ? [{ orderId: terzo, vehicleId: van, stop: 2 }] : [])] });
  s.palletCfg = { on: opts.on ?? true, seq: 100, blank: 20 };
  s.pallets = [];
  return { s, van, bianchi, rossi, terzo, senzaMezzo };
}
const vanOf = (s: State, van: string) => dayLoads(s, TODAY, TODAY).vehicles.find(v => v.vehicle.id === van)!;
const loaded = (c: string, o: string, u: string, lot: string) => ({ c, s: 'k' as const, r: [[lot, 54]] as [string, number][], o, u, d: TODAY });

test('T17: …0001 letta per Bianchi → camion n. 2 con «…0001 letta»; la seconda → n. 3; stesso numero della Cella', () => {
  const { s, van, bianchi } = giornata();
  s.pallets!.push(loaded(P01, bianchi, at(1), lotId(s, '261204')));
  const v = vanOf(s, van);
  assert.deepEqual([...truckReadsOf(s, v)], [[2, P01]]);
  assert.equal(truckNumberOf(s, bianchi, TODAY), 2, 'la Cella ha detto n. 2 per la stessa pedana');
  const aria = truckAria(truckPlan(v), truckReadsOf(s, v));
  assert.match(aria, /camion n\. 2: fermata 1, Market PROVA Bianchi · …0001 letta/);
  assert.match(aria, /camion n\. 1: fermata 2, Bar PROVA Rossi;/, 'il posto senza pedana letta resta come prima');
  s.pallets!.push(loaded(P02, bianchi, at(5), lotId(s, '261204')));
  const v2 = vanOf(s, van);
  assert.deepEqual([...truckReadsOf(s, v2)].sort((a, b) => a[0] - b[0]), [[2, P01], [3, P02]]);
  assert.equal(truckNumberOf(s, bianchi, TODAY), 3);
  assert.equal(TRUCK_TEXT.read(P01), '…0001 letta');
});

test('T17: la Cella dice «Porta …0001 al camion: n. 2 · fila 1, sinistra» (stesso calcolo del disegno)', () => {
  const { s, bianchi } = giornata();
  s.pallets!.push({ c: P01, s: 'c', r: [[lotId(s, '261204'), 54]], l: 'LA01', d: TODAY });
  const step = planLoad(s, bianchi, P01, undefined, undefined, TODAY);
  assert.equal(step.bip, 1, step.card.title);
  assert.match(step.dopo, /^Porta …0001 al camion: n\. 2 · fila 1, sinistra/);
  assert.equal(PEDANE.toTruck('P2612150031', 4, truckWhere(4, 2)), 'Porta …0031 al camion: n. 4 · fila 2, sinistra');
  assert.equal(PEDANE.toTruck('P2612150031', 4), 'Porta …0031 al camion: n. 4', 'senza fila: la frase di P6 resta uguale');
});

test('fila e lato guardando dalle porte: 2 e 3 affiancate', () => {
  assert.deepEqual([1, 2, 3, 4, 17].map(n => truckWhere(n, 2)), ['fila 1, destra', 'fila 1, sinistra', 'fila 2, destra', 'fila 2, sinistra', 'fila 9, destra']);
  assert.deepEqual([1, 2, 3, 4].map(n => truckWhere(n, 3)), ['fila 1, destra', 'fila 1, centro', 'fila 1, sinistra', 'fila 2, destra']);
  for (const t of [truckWhere(5, 3), TRUCK_TEXT.sides, TRUCK_TEXT.read(P01), TRUCK_TEXT.spot(2, 1, 'Cliente PROVA', P01), PEDANE.printForFloor, TRUCK_TEXT.printRepartoHelp]) {
    assert.equal(parolaVietata(t), undefined, t);
    assert.doesNotMatch(t, /camion[^.]*posto|posto[^.]*camion/i, t);
  }
});

test('T18: pedana di un ordine non su questo camion → nessun numero; la Cella dice «Porta … al camion» senza n. (P6)', () => {
  const { s, van, bianchi, senzaMezzo } = giornata();
  s.pallets!.push(loaded(P09, senzaMezzo, at(1), lotId(s, '261205')), loaded(P03, 'ordine-PROVA-altro', at(2), lotId(s, '261204')));
  assert.equal(truckReadsOf(s, vanOf(s, van)).size, 0);
  assert.equal(truckNumberOf(s, senzaMezzo, TODAY), undefined);
  // La pedana sbagliata non sposta i numeri delle giuste.
  s.pallets!.push(loaded(P01, bianchi, at(3), lotId(s, '261204')));
  assert.deepEqual([...truckReadsOf(s, vanOf(s, van))], [[2, P01]]);
  // Carico guidato di un ordine senza mezzo (giornata nuova, niente ancora caricato): nessun numero, nessuna fila.
  const g = giornata();
  g.s.pallets!.push({ c: P02, s: 'c', r: [[lotId(g.s, '261205'), 10]], l: 'LA02', d: TODAY });
  const step = planLoad(g.s, g.senzaMezzo, P02, undefined, undefined, TODAY);
  assert.equal(step.bip, 1, step.card.title);
  assert.match(step.dopo, /^Porta …0002 al camion · /);
  assert.doesNotMatch(step.dopo, /n\. \d|fila/);
});

test('T19: interruttore spento → il camion è quello di P10a (nessuna pedana letta, stesse scritte)', () => {
  const { s, van, bianchi } = giornata({ on: false });
  s.pallets!.push(loaded(P01, bianchi, at(1), lotId(s, '261204')));
  const v = vanOf(s, van);
  assert.equal(truckReadsOf(s, v).size, 0);
  assert.equal(truckAria(truckPlan(v), truckReadsOf(s, v)), truckAria(truckPlan(v)));
  assert.doesNotMatch(truckAria(truckPlan(v)), /letta/);
  const senzaPedane = { ...s, pallets: undefined, palletCfg: undefined } as State;
  assert.equal(truckReadsOf(senzaPedane, v).size, 0);
});

/**
 * Collaudo P10b, difetto 1 (17/12/2026): Rossi …0003 caricata quando era la fermata 2 (camion n. 1); poi load.plan
 * scambia le fermate. Il gestionale non sa dove sono davvero le pedane già sul camion: niente numeri sul disegno (prima
 * metteva …0003 al n. 4), avviso chiaro con le pedane da controllare, e la Cella non dice più un numero inventato.
 */
test('T21: fermate cambiate dopo il carico → niente numeri sbagliati, avviso con le pedane già sul camion', () => {
  const { s, van, bianchi, rossi, senzaMezzo } = giornata();
  s.pallets!.push(loaded(P03, rossi, at(1), lotId(s, '261207')));
  assert.deepEqual([...truckReadsOf(s, vanOf(s, van))], [[1, P03]], 'prima del cambio: Rossi al n. 1');
  assert.deepEqual(truckMovedAfterLoad(s, vanOf(s, van)), []);
  // Un cambio che non tocca questo camion (ordine senza mezzo) non fa scattare l'avviso.
  const altro = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: senzaMezzo, stop: 3 }] }, '2026-12-11T09:20:00.000Z');
  assert.deepEqual(truckMovedAfterLoad(altro, vanOf(altro, van)), []);
  assert.deepEqual([...truckReadsOf(altro, vanOf(altro, van))], [[1, P03]]);
  // Scambio delle fermate dopo il carico.
  const dopo = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: bianchi, vehicleId: van, stop: 2 }, { orderId: rossi, vehicleId: van, stop: 1 }] }, '2026-12-11T09:30:00.000Z');
  const v = vanOf(dopo, van);
  assert.deepEqual(truckMovedAfterLoad(dopo, v), [P03]);
  assert.equal(truckReadsOf(dopo, v).size, 0, 'nessuna pedana disegnata su un numero che non è il suo');
  assert.doesNotMatch(truckAria(truckPlan(v), truckReadsOf(dopo, v)), /letta/);
  assert.equal(truckNumberOf(dopo, rossi, TODAY), undefined, 'la Cella non dice un numero inventato');
  assert.equal(truckNumberOf(dopo, bianchi, TODAY), undefined);
  const text = TRUCK_TEXT.movedAfterLoad([P03]);
  assert.match(text, /…0003/);
  assert.equal(parolaVietata(text), undefined, text);
  // Una pedana letta dopo il cambio, da sola, non fa scattare l'avviso (il numero è quello del piano nuovo).
  const nuovo = giornata();
  const d2 = act(nuovo.s, { type: 'load.plan', day: TODAY, entries: [{ orderId: nuovo.bianchi, vehicleId: nuovo.van, stop: 2 }, { orderId: nuovo.rossi, vehicleId: nuovo.van, stop: 1 }] }, '2026-12-11T09:30:00.000Z');
  d2.pallets!.push(loaded(P03, nuovo.rossi, at(40), lotId(d2, '261207')));
  assert.deepEqual(truckMovedAfterLoad(d2, vanOf(d2, nuovo.van)), []);
  assert.deepEqual([...truckReadsOf(d2, vanOf(d2, nuovo.van))], [[4, P03]]);
});

test('T20: «Stampa per il reparto» con 3 ordini → 3 Fogli di carico in ordine di carico + 1 Foglio del camion', () => {
  for (const on of [true, false]) {
    const { s, van, bianchi, rossi, terzo } = giornata({ third: true, on });
    const v = vanOf(s, van);
    const ids = repartoOrderIds(v);
    assert.deepEqual(ids, [rossi, terzo, bianchi], `prima l’ultima consegna (interruttore ${on ? 'acceso' : 'spento'})`);
    const job = repartoJob(TODAY, van);
    assert.ok(isReparto(job));
    assert.equal(isReparto({ kind: 'carico', day: TODAY, withVehicleSheets: true, withPlacards: false }), false);
    const docs = carichiDocs(s, job, TODAY);
    assert.equal(docs.filter(d => d.kind === 'vehicle').length, 1, 'un Foglio del camion');
    assert.deepEqual(jobOrderIds(s, job, TODAY), ids, 'gli ordini segnati «stampato» sono gli stessi, nello stesso ordine');
  }
});

test('T20: un ordine già partito non torna nella stampa per il reparto', () => {
  const load = demoLoad({ slots: 8 }, [{ customer: 'A', pallets: 1, status: 'partito' }, { customer: 'B', pallets: 2 }]);
  const withIds = { ...load, loadOrder: load.loadOrder.map(st => ({ ...st, groups: [{ orderIds: [`o-${st.customer}`], departed: st.status === 'partito' }] })) };
  assert.deepEqual(repartoOrderIds(withIds as never), ['o-B']);
});

test('prova a caso (seme 20261215, 300 camion): numeri unici, dentro la fermata, in ordine di lettura; spento = niente', () => {
  const rnd = seeded(20261215); const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  let assigned = 0;
  for (let k = 0; k < 300; k++) {
    const across = rnd() < 0.5 ? 2 : 3;
    const stops = Array.from({ length: int(1, 6) }, (_, i) => ({ customer: `Cliente PROVA ${i + 1}`, pallets: int(0, 6) }));
    const demo = demoLoad({ slots: int(4, 33), across }, stops);
    const load = { ...demo, loadOrder: demo.loadOrder.map(st => ({ ...st, orderIds: [`o-${st.customer}`] })) };
    const pallets: { c: string; s: 'k' | 'c' | 'x'; o?: string; u?: string; r: [string, number][] }[] = [];
    let seq = 1;
    for (const st of stops) for (let i = int(0, st.pallets + 1); i > 0; i--) pallets.push({ c: `P261211${String(seq++).padStart(4, '0')}`, s: rnd() < 0.85 ? 'k' : (rnd() < 0.5 ? 'c' : 'x'), o: `o-${st.customer}`, u: at(int(0, 59)), r: [] });
    for (let i = int(0, 3); i > 0; i--) pallets.push({ c: `P261211${String(seq++).padStart(4, '0')}`, s: 'k', o: 'o-altro-camion', u: at(int(0, 59)), r: [] });
    const plan = truckPlan(load);
    const off = truckReadsOf({ palletCfg: { on: false, seq: 1, blank: 0 }, pallets } as never, load);
    assert.equal(off.size, 0, `caso ${k}: spento`);
    const map = truckReadsOf({ palletCfg: { on: true, seq: 1, blank: 0 }, pallets } as never, load);
    const codes = [...map.values()];
    assert.equal(new Set(codes).size, codes.length, `caso ${k}: una pedana, un solo numero`);
    const spots = new Map(truckSpots(plan).map(sp => [sp.n, sp]));
    for (const [n, c] of map) {
      const p = pallets.find(x => x.c === c)!;
      assert.equal(p.s, 'k', `caso ${k}: solo pedane caricate`);
      const step = plan.sequence.find(x => `o-${x.customer}` === p.o);
      assert.ok(step && step.first !== undefined && n >= step.first && n <= step.last!, `caso ${k}: ${c} n. ${n} dentro la sua fermata`);
      assert.equal(spots.get(n)?.stop, step!.stop, `caso ${k}: il disegno ha la stessa fermata`);
    }
    for (const step of plan.sequence) {
      const mine = pallets.filter(p => p.s === 'k' && p.o === `o-${step.customer}`).sort((a, b) => (a.u ?? '').localeCompare(b.u ?? '') || a.c.localeCompare(b.c));
      const room = step.first === undefined ? 0 : step.last! - step.first + 1;
      const got = [...map].filter(([, c]) => mine.some(p => p.c === c)).sort((a, b) => a[0] - b[0]);
      assert.equal(got.length, Math.min(room, mine.length), `caso ${k}: quante pedane numerate`);
      got.forEach(([n, c], i) => { assert.equal(n, step.first! + i); assert.equal(c, mine[i].c, `caso ${k}: in ordine di lettura`); });
      assigned += got.length;
    }
  }
  assert.ok(assigned > 300, `la prova numera davvero delle pedane (${assigned})`);
});

test('T21 a caso (seme 20261217, 300 camion): con un piano cambiato dopo una pedana caricata nessun numero; altrimenti i numeri di prima', () => {
  const rnd = seeded(20261217); const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  let warned = 0, kept = 0;
  for (let k = 0; k < 300; k++) {
    const stops = Array.from({ length: int(1, 5) }, (_, i) => ({ customer: `Cliente PROVA ${i + 1}`, pallets: int(0, 4) }));
    const demo = demoLoad({ slots: int(4, 18), across: rnd() < 0.5 ? 2 : 3 }, stops);
    const load = { ...demo, loadOrder: demo.loadOrder.map(st => ({ ...st, orderIds: [`o-${st.customer}`] })) };
    let seq = 1;
    const pallets = stops.flatMap(st => Array.from({ length: int(0, st.pallets) }, () => ({ c: `P261211${String(seq++).padStart(4, '0')}`, s: rnd() < 0.8 ? 'k' as const : 'c' as const, o: `o-${st.customer}`, u: at(int(0, 59)), r: [] })));
    const orders = [...stops.map(st => ({ id: `o-${st.customer}`, plan: { at: at(int(0, 59)) } })), { id: 'o-altro-camion', plan: { at: at(59) } }];
    const on = { palletCfg: { on: true, seq: 1, blank: 0 }, pallets };
    const moved = truckMovedAfterLoad({ ...on, orders } as never, load);
    const last = orders.slice(0, -1).map(o => o.plan.at).sort().at(-1)!;
    const expect = pallets.filter(p => p.s === 'k' && p.u < last).sort((a, b) => a.u.localeCompare(b.u) || a.c.localeCompare(b.c)).map(p => p.c);
    assert.deepEqual(moved, expect, `caso ${k}: le pedane lette prima dell'ultimo cambio di questo camion (l'altro camion non conta)`);
    const reads = truckReadsOf({ ...on, orders } as never, load);
    if (moved.length) { assert.equal(reads.size, 0, `caso ${k}: nessun numero`); warned++; }
    else { assert.deepEqual([...reads], [...truckReadsOf(on as never, load)], `caso ${k}: numeri come senza piano`); kept++; }
    assert.deepEqual(truckMovedAfterLoad({ ...on, palletCfg: { on: false, seq: 1, blank: 0 }, orders } as never, load), [], `caso ${k}: spento`);
  }
  assert.ok(warned > 50 && kept > 50, `la prova copre i due casi (${warned} avvisi, ${kept} senza)`);
});
