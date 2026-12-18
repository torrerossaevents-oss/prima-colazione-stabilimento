/**
 * Flusso completo, pezzo F8c (progetto v3/v4, R5): giacenze «in cella, già venduta, parte il…».
 * Con «Parte più tardi» (order.notLeft later, F7) e la merce in cella, la giacenza del gestionale resta quella già
 * scaricata; la pagina delle giacenze mostra sotto l'articolo una riga calcolata (niente nello stato) con giorno, cliente,
 * documento, cartoni e lotto. Caso 20, «Non parte più» che toglie la riga, camion, giorno passato, uscite più di una,
 * correzione della stessa uscita, consegna non riuscita, prova a caso con seme fisso 20261221. Solo dati con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Action, LoadPallet, State } from '../lib/domain.ts';
import { lateInCell, lateText, type LateRow } from '../lib/late-stock.ts';
import { act, base, check, lastOrder, lotId, newOrder, order, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const M1 = 'Furgone PROVA 1';
const P = (s: State, orderId: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.prepare', orderId, ...extra } as Action);
const ISSUE = (s: State, orderId: string, number: string) => act(s, { type: 'ts.issue', entries: [{ ref: order(s, orderId).ts!.ref, number, date: TODAY }], source: 'mano' });
const NL = (s: State, orderId: string, extra: Record<string, unknown>) => act(s, { type: 'order.notLeft', orderId, n: 1, reason: 'Ritiro rimandato (prova)', ...extra } as Action);
const pal = (s: State, k: LoadPallet['k'], ...rows: [string, number][]): LoadPallet => ({ k, r: rows.map(([code, q]) => [lotId(s, code), q]) });
const productOf = (s: State, code: string) => s.products.find(p => p.code === code)!.id;
const pick = (r: LateRow) => [r.lotId, r.quantity, r.day, r.customer, r.reference];

/** Market PROVA Bianchi (consegniamo noi): 54 del 261204 e 10 del 261206 (due articoli), DDT 812. */
function departedNoi(): { s: State; a: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]]); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261206', 10])], vehicleId: vehicleId(s, M1), epalOut: 2 } });
  s = send(s, [a]); s = ISSUE(s, a, '812');
  return { s, a };
}
/** Forno PROVA Verdi (ritira): 30 del 261205, fattura accompagnatoria 45. */
function departedRitira(): { s: State; a: string } {
  let s = base();
  s = newOrder(s, '8103', [['261205', 30]]); const a = lastOrder(s);
  s = P(s, a); s = send(s, [a], 'FA'); s = ISSUE(s, a, '45');
  return { s, a };
}

test('caso 20: «Parte più tardi» in cella il 16/12, riga «in cella, già venduta, parte il 16/12» per ogni lotto', () => {
  const made = departedRitira(); const { a } = made; let { s } = made;
  assert.deepEqual(lateInCell(s), [], 'prima di «Parte più tardi» niente righe');
  const lots = structuredClone(s.lots);
  s = NL(s, a, { mode: 'later', day: '2026-12-16', where: 'cella' });
  const rows = lateInCell(s);
  assert.deepEqual(rows.map(pick), [[lotId(s, '261205'), 30, '2026-12-16', 'Forno PROVA Verdi', 'fattura accompagnatoria 45 del 11/12/2026']]);
  assert.equal(rows[0].productId, productOf(s, '00123'));
  assert.deepEqual(s.lots, lots, 'la giacenza resta quella scaricata');
  assert.equal(lateText(rows[0], '261205', 'CRT'), 'parte il 16/12 – Forno PROVA Verdi, fattura accompagnatoria 45 del 11/12/2026: 30 CRT del lotto 261205, fuori dai presenti.');
  check(s);
});

test('DDT con due articoli: una riga per lotto, ognuna sotto il suo articolo', () => {
  const made = departedNoi(); const { a } = made; let { s } = made;
  s = NL(s, a, { mode: 'later', day: '2026-12-14', where: 'cella' });
  const rows = lateInCell(s);
  assert.deepEqual(rows.map(pick), [
    [lotId(s, '261204'), 54, '2026-12-14', 'Market PROVA Bianchi', 'DDT 812 del 11/12/2026'],
    [lotId(s, '261206'), 10, '2026-12-14', 'Market PROVA Bianchi', 'DDT 812 del 11/12/2026'],
  ]);
  assert.deepEqual(rows.map(r => r.productId), [productOf(s, '00123'), productOf(s, '00124')]);
  assert.ok(rows.every(r => r.orderId === a && r.n === 1));
});

test('dopo «Non parte più» la riga sparisce (la merce torna nel lotto, bloccata)', () => {
  const made = departedRitira(); const { a } = made; let { s } = made;
  s = NL(s, a, { mode: 'later', day: '2026-12-16', where: 'cella' });
  assert.equal(lateInCell(s).length, 1);
  s = NL(s, a, { mode: 'never' });
  assert.deepEqual(lateInCell(s), []);
  assert.equal(s.lots.find(l => l.code === '261205')!.blocked, 30);
  check(s);
});

test('sul camion niente riga; giorno passato niente riga quando si dà oggi; oggi sì', () => {
  const made = departedRitira(); const { a } = made;
  const camion = NL(made.s, a, { mode: 'later', day: '2026-12-16', where: 'camion' });
  assert.deepEqual(lateInCell(camion), []);
  const cella = NL(made.s, a, { mode: 'later', day: '2026-12-16', where: 'cella' });
  assert.equal(lateInCell(cella, '2026-12-16').length, 1, 'il giorno della partenza la riga resta');
  assert.deepEqual(lateInCell(cella, '2026-12-17'), [], 'il giorno dopo la merce si considera partita');
  assert.equal(lateInCell(cella, '2026-12-11').length, 1);
});

test('consegna non riuscita o reso dopo «Parte più tardi»: la merce è partita, niente riga', () => {
  const made = departedNoi(); const { a } = made; let { s } = made;
  s = NL(s, a, { mode: 'later', day: '2026-12-12', where: 'cella' });
  assert.equal(lateInCell(s).length, 2);
  const failed = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)' });
  assert.deepEqual(lateInCell(failed), []);
  const back = act(s, { type: 'lot.return', lot: { productId: s.products[0].id, code: '261204', expiry: '2027-12-04', area: '', quantity: 5 }, reason: 'Rientro (prova)', reference: 'DDT 812 del 11/12/2026' });
  assert.deepEqual(lateInCell(back), [], 'un reso con quel documento: la merce è partita');
});

test('due uscite: la riga è solo dell’uscita rimandata; la funzione non cambia lo stato', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 20], ['261206', 8]]); const a = lastOrder(s);
  const exit = (rows: [string, number][], number: string) => {
    const ls = order(s, a).lines.filter(l => l.quantity > l.shipped).map(l => { const code = s.lots.find(x => x.id === l.lotId)!.code; const q = rows.find(r => r[0] === code)?.[1] ?? 0; return { lotId: l.lotId, quantity: q, ...(q < l.quantity - l.shipped ? { reason: 'mezzo' } : {}) }; });
    s = P(s, a, { lines: ls, load: { pallets: [{ k: 'mista', r: ls.filter(l => l.quantity > 0).map(l => [l.lotId, l.quantity]) }], vehicleId: vehicleId(s, M1), epalOut: 0 } });
    s = send(s, [a]); s = ISSUE(s, a, number);
  };
  exit([['261204', 20]], '901'); exit([['261206', 8]], '902');
  s = act(s, { type: 'order.notLeft', orderId: a, n: 2, mode: 'later', day: '2026-12-15', where: 'cella', reason: 'Prova' } as Action);
  const frozen = JSON.stringify(s);
  assert.deepEqual(lateInCell(s).map(pick), [[lotId(s, '261206'), 8, '2026-12-15', 'Market PROVA Bianchi', 'DDT 902 del 11/12/2026']]);
  assert.equal(lateInCell(s)[0].n, 2);
  assert.equal(JSON.stringify(s), frozen, 'calcolata: niente nello stato');
});

test('uscita registrata prima di TeamSystem (riferimento libero): il documento è il riferimento', () => {
  const s: State = { ...base() };
  const p = s.products[0]; const l = s.lots[0];
  s.orders = [{ id: 'ord-prova', customer: 'Bar PROVA Rossi', lines: [{ lotId: l.id, quantity: 5, shipped: 5 }], status: 'dispatched', createdAt: '2026-12-11T08:00:00.000Z',
    documents: [{ reference: 'DDT PROVA 7', at: '2026-12-11T08:30:00.000Z', n: 1, quantities: [{ lotId: l.id, quantity: 5 }], late: { at: '2026-12-11T09:00:00.000Z', day: '2026-12-13', where: 'cella', reason: 'Prova' } }] } as unknown as State['orders'][number]];
  assert.deepEqual(lateInCell(s).map(r => [r.productId, r.quantity, r.reference]), [[p.id, 5, 'DDT PROVA 7']]);
});

/* ---------- Prova a caso: la riga c'è se e solo se l'uscita è «più tardi in cella» e non «non parte più» ---------- */

function rng(seed: number) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('prova a caso, seme 20261221, 320 casi: righe = uscite «più tardi in cella» ancora in cella, cartoni esatti per lotto', () => {
  const rand = rng(20261221); const choose = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const seen = { rows: 0, camion: 0, never: 0, past: 0, twoExits: 0 };
  for (let i = 0; i < 320; i++) {
    let s = base();
    const who = choose(['8101', '8103'] as const);
    const lines: [string, number][] = [['261204', 1 + Math.floor(rand() * 60)]];
    if (rand() < 0.6) lines.push(['261206', 1 + Math.floor(rand() * 30)]);
    s = newOrder(s, who, lines); const a = lastOrder(s);
    const kind = who === '8103' ? 'FA' : 'DDT';
    const twoExits = lines.length === 2 && rand() < 0.4;
    const exit = (rows: [string, number][], number: string) => {
      const ls = order(s, a).lines.filter(l => l.quantity > l.shipped).map(l => { const code = s.lots.find(x => x.id === l.lotId)!.code; const q = rows.find(r => r[0] === code)?.[1] ?? 0; return { lotId: l.lotId, quantity: q, ...(q < l.quantity - l.shipped ? { reason: 'mezzo' } : {}) }; });
      const load = { pallets: [{ k: 'mista' as const, r: ls.filter(l => l.quantity > 0).map(l => [l.lotId, l.quantity] as [string, number]) }], ...(who === '8101' ? { vehicleId: vehicleId(s, M1) } : {}), epalOut: 0 };
      s = P(s, a, { lines: ls, load }); s = send(s, [a], kind); s = ISSUE(s, a, number);
    };
    if (twoExits) { seen.twoExits++; exit([lines[0]], String(700 + 2 * i)); exit([lines[1]], String(701 + 2 * i)); }
    else exit(lines, String(700 + 2 * i));
    const exits = twoExits ? 2 : 1;
    // Stato atteso, scritto a parte: per ogni uscita «più tardi» (giorno, posto) e «non parte più».
    const plan = new Map<number, { day?: string; where?: string; never?: boolean }>();
    for (let step = 0; step < 3; step++) {
      const n = 1 + Math.floor(rand() * exits); const mode = choose(['later', 'later', 'later', 'never'] as const);
      const extra = mode === 'later' ? { day: choose(['2026-12-11', '2026-12-13', '2026-12-20']), where: choose(['cella', 'cella', 'camion']) } : {};
      try { s = act(s, { type: 'order.notLeft', orderId: a, n, mode, reason: 'Prova a caso', ...extra } as Action); }
      catch (e) { assert.equal((e as Error).name, 'DomainError', `caso ${i}: ${(e as Error).message}`); continue; }
      const p = plan.get(n) ?? {}; if (mode === 'never') p.never = true; else Object.assign(p, extra); plan.set(n, p);
    }
    const today = choose(['2026-12-11', '2026-12-14']);
    const want: [string, number, string][] = [];
    for (const [n, p] of [...plan].sort((x, y) => x[0] - y[0])) {
      if (p.never) { seen.never++; continue; }
      if (p.where !== 'cella') { if (p.where) seen.camion++; continue; }
      if (p.day! < today) { seen.past++; continue; }
      const sums = new Map<string, number>();
      for (const d of order(s, a).documents.filter(d => d.n === n && d.quantities.length)) for (const q of d.quantities) sums.set(q.lotId, (sums.get(q.lotId) ?? 0) + q.quantity);
      for (const [id, q] of sums) if (q > 0) want.push([id, q, p.day!]);
    }
    const got = lateInCell(s, today).map(r => [r.lotId, r.quantity, r.day] as [string, number, string]);
    assert.deepEqual(got.sort(), want.sort(), `caso ${i}`);
    seen.rows += got.length;
    // Ogni riga ha l'articolo del suo lotto e cartoni positivi.
    for (const r of lateInCell(s)) { assert.equal(r.productId, s.lots.find(l => l.id === r.lotId)!.productId); assert.ok(r.quantity > 0); }
  }
  assert.ok(seen.rows > 100 && seen.camion > 30 && seen.never > 50 && seen.past > 20 && seen.twoExits > 40, JSON.stringify(seen));
});
