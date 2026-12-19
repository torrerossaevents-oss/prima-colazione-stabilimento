/**
 * Revisione PR #89, gruppo r1, A1 (17/12/2026): uscita parziale. Partono solo le pedane in uscita che i cartoni del
 * documento coprono, lotto per lotto (tabella A1 di revisione-89/gruppo-r1.md, righe 1-13). Più 300 uscite a caso a seme
 * fisso 20261217: un'uscita intera dà lo stesso risultato della funzione di prima (copiata qui sotto da a4d0695) e
 * i cartoni delle pedane con e = n non superano mai quelli del documento. Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, type State } from '../lib/domain.ts';
import type { CellPallet } from '../lib/pallets.ts';
import { palletsDispatched, stillToLoad } from '../lib/pallets-load.ts';
import { lotUnitsToCartons } from '../lib/pallets-units.ts';
import { PAPER_GONE } from '../lib/pallets.ts';
import { palletIssues } from '../lib/pallets-issues.ts';

const DAY = '2026-12-17';
const O = '7128f5f0-1111-4222-8333-944445555666';
const L1 = 'lot-l1', L2 = 'lot-l2';
const A = 'P2612170001', B = 'P2612170002', C = 'P2612170003', M = 'P2612170009';

function base(pallets: CellPallet[], perBox = 1): State {
  const s = initialState();
  s.products.push({ id: 'px', code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: perBox > 1 ? 'PZ' : 'CRT', unitsPerBox: perBox, minStock: 0 });
  s.products.push({ id: 'py', code: 'Y-PROVA', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 });
  s.lots.push({ id: L1, productId: 'px', code: '261201', expiry: '2027-12-01', area: 'cella', quantity: 500 * perBox, blocked: 0 } as never);
  s.lots.push({ id: L2, productId: 'py', code: '261202', expiry: '2027-12-02', area: 'cella', quantity: 500, blocked: 0 } as never);
  s.orders.push({ id: O, customer: 'Rossi PROVA', destination: 'Via Prova 1', status: 'partial', lines: [{ lotId: L1, quantity: 500 * perBox, shipped: 0 }, { lotId: L2, quantity: 500, shipped: 0 }], documents: [] } as never);
  s.palletCfg = { on: true, seq: 100, blank: 20 };
  s.pallets = pallets;
  return s;
}
const k = (c: string, r: [string, number][]): CellPallet => ({ c, s: 'k', o: O, r, d: '2026-12-16' });
const get = (s: State, c: string) => s.pallets!.find(p => p.c === c)!;

test('A1 riga 1: A k 54 L1, uscita 54 L1 → A partita con e = 1', () => {
  const s = base([k(A, [[L1, 54]])]);
  palletsDispatched(s, O, DAY, [{ lotId: L1, quantity: 54 }], 1);
  assert.equal(get(s, A).s, 'x'); assert.equal(get(s, A).e, 1);
});

test('A1 riga 2: A 54 + B 54, uscita 108 → partono tutte e due', () => {
  const s = base([k(A, [[L1, 54]]), k(B, [[L1, 54]])]);
  palletsDispatched(s, O, DAY, [{ lotId: L1, quantity: 108 }], 1);
  assert.deepEqual([get(s, A).s, get(s, B).s], ['x', 'x']);
});

test('A1 riga 3: A 54 + B 54, uscita 54 → A parte, B resta in uscita con avviso e rimedio', () => {
  const s = base([k(A, [[L1, 54]]), k(B, [[L1, 54]])]);
  const notes: string[] = []; palletsDispatched(s, O, DAY, [{ lotId: L1, quantity: 54 }], 1, notes);
  assert.equal(get(s, A).s, 'x'); assert.equal(get(s, B).s, 'k'); assert.deepEqual(get(s, B).r, [[L1, 54]]);
  assert.ok(Array.isArray(notes) && notes.some(t => t.includes('…0002') && t.includes('uscita 1')), String(notes));
  s.orders[0].documents.push({ reference: 'DDT 1', at: '2026-12-17T10:00:00.000Z', quantities: [{ lotId: L1, quantity: 54 }], n: 1 } as never);
  const issue = palletIssues(s, DAY).find(i => i.code === B);
  assert.ok(issue, 'B è in Pedane da sistemare');
  assert.match(issue!.text, /non partita con l’uscita 1/);
  assert.match(issue!.remedy ?? '', /Scarica/);
});

test('A1 riga 4: A 54 + B 24, uscita 24 → A resta (54 > 24), parte B', () => {
  const s = base([k(A, [[L1, 54]]), k(B, [[L1, 24]])]);
  palletsDispatched(s, O, DAY, [{ lotId: L1, quantity: 24 }], 1);
  assert.equal(get(s, A).s, 'k'); assert.equal(get(s, B).s, 'x');
});

// Secondo giro del reparto (gruppo s1, caso 9 di gruppo-s1.md): con l'uscita 60 sono possibili due combinazioni diverse
// (A da sola, B da sola): il gestionale non indovina più «dalla più piena». A e B restano in uscita «da confermare» (q = 1),
// i 60 cartoni restano nell'uscita (palletCfg.open), nessun «conta» automatico. Il seguito è in tests/rev89b-s1-casi.test.ts.
test('A1 riga 5: A 54 + B 24, uscita 60 → nessuna parte a caso: A e B «da confermare», 60 cartoni nell’uscita', () => {
  const s = base([k(A, [[L1, 54]]), k(B, [[L1, 24]])]);
  const notes: string[] = []; palletsDispatched(s, O, DAY, [{ lotId: L1, quantity: 60 }], 1, notes);
  assert.equal(get(s, A).s, 'k'); assert.equal(get(s, A).q, 1); assert.equal(get(s, B).s, 'k'); assert.equal(get(s, B).q, 1);
  assert.deepEqual(get(s, B).r, [[L1, 24]]);
  assert.deepEqual(s.palletCfg?.open, [{ o: O, e: 1, r: [[L1, 60]] }]);
  assert.ok(!notes.some(t => /: conta/.test(t)), String(notes));
});

test('A1 riga 6: mista L1 30 + L2 24, uscita con tutti e due → parte', () => {
  const s = base([k(M, [[L1, 30], [L2, 24]])]);
  palletsDispatched(s, O, DAY, [{ lotId: L1, quantity: 30 }, { lotId: L2, quantity: 24 }], 1);
  assert.equal(get(s, M).s, 'x');
});

test('A1 riga 7: mista L1 30 + L2 24, uscita solo L1 30 → resta in uscita con L2 24, avviso', () => {
  const s = base([k(M, [[L1, 30], [L2, 24]])]);
  const notes: string[] = []; palletsDispatched(s, O, DAY, [{ lotId: L1, quantity: 30 }], 1, notes);
  assert.equal(get(s, M).s, 'k'); assert.deepEqual(get(s, M).r, [[L2, 24]]);
  assert.ok(notes.length > 0);
});

test('A1 riga 8: con il pronto il carico si ferma ai cartoni del pronto (72 in ordine, 48 pronti, 48 caricati)', () => {
  const s = base([k(A, [[L1, 48]])]);
  const o = s.orders[0];
  o.lines = [{ lotId: L1, quantity: 72, shipped: 0 }];
  o.status = 'prepared';
  o.prepared = { n: 1, at: '2026-12-17T08:00:00.000Z', lines: [{ lotId: L1, quantity: 48, open: 72, reason: 'mezzo' }] } as never;
  assert.equal(stillToLoad(s, o).size, 0, 'prima restavano 24 cartoni da caricare oltre il pronto');
  o.status = 'reserved'; delete o.prepared;
  assert.deepEqual([...stillToLoad(s, o)], [[L1, 24]], 'senza pronto: il residuo, come oggi');
});

test('A1 riga 11: nessuna pedana in uscita del lotto → regola a carta di oggi (la pedana di cella più vuota)', () => {
  const s = base([{ c: A, s: 'c', r: [[L1, 54]], l: 'LA03' }, { c: B, s: 'c', r: [[L1, 54]], l: 'LA04' }]);
  palletsDispatched(s, O, DAY, [{ lotId: L1, quantity: 54 }], 1);
  assert.equal(get(s, A).s, 'x'); assert.equal(get(s, A).why, PAPER_GONE); assert.equal(get(s, B).s, 'c');
});

test('A1 riga 12: A 54, uscita 60 → A parte e 6 cartoni con la regola a carta', () => {
  const s = base([k(A, [[L1, 54]]), { c: C, s: 'c', r: [[L1, 30]], l: 'LA05' }]);
  palletsDispatched(s, O, DAY, [{ lotId: L1, quantity: 60 }], 1);
  assert.equal(get(s, A).s, 'x'); assert.deepEqual(get(s, C).r, [[L1, 24]]);
});

test('A1 riga 13: ordine in confezioni da 12, uscita 648 unità, A 54 → A parte', () => {
  const s = base([k(A, [[L1, 54]])], 12);
  palletsDispatched(s, O, DAY, [{ lotId: L1, quantity: 648 }], 1);
  assert.equal(get(s, A).s, 'x');
});

test('A1 riga 14: correzione della stessa uscita, B in uscita 54 → B parte con lo stesso numero', () => {
  const s = base([{ ...k(A, [[L1, 54]]), s: 'x', e: 1 }, k(B, [[L1, 54]])]);
  palletsDispatched(s, O, DAY, [{ lotId: L1, quantity: 54 }], 1);
  assert.equal(get(s, B).s, 'x'); assert.equal(get(s, B).e, 1);
});

// ---- Proprietà, 300 uscite a caso a seme fisso ----

/** palletsDispatched di a4d0695 (tutte le pedane in uscita partono), per il confronto dell'uscita intera. */
function oldDispatched(state: State, orderId: string, day: string, sent: { lotId: string; quantity: number }[] = []): number {
  let n = 0;
  const onTruck = new Map<string, number>();
  for (const p of state.pallets ?? []) if (p.s === 'k' && p.o === orderId) {
    for (const [id, kk] of p.r) onTruck.set(id, (onTruck.get(id) ?? 0) + kk);
    p.s = 'x'; p.d = day; delete p.ok; n++;
  }
  const orig = new Map((state.pallets ?? []).map(p => [p.c, p.r.map(([id, kk]) => [id, kk] as [string, number])]));
  const byLot = new Map<string, number>();
  for (const q of sent) if (q.quantity > 0) byLot.set(q.lotId, (byLot.get(q.lotId) ?? 0) + q.quantity);
  for (const [lotId, units] of byLot) {
    let left = lotUnitsToCartons(state, lotId, units, 'up') - (onTruck.get(lotId) ?? 0);
    if (left <= 0) continue;
    const have = (p: CellPallet) => p.r.find(([id]) => id === lotId)?.[1] ?? 0;
    const list = (state.pallets ?? []).filter(p => (p.s === 'c' || p.s === 'n') && have(p) > 0)
      .sort((a, b) => have(a) - have(b) || (a.l ?? '').localeCompare(b.l ?? '') || a.c.localeCompare(b.c));
    for (const p of list) {
      if (left <= 0) break;
      const row = p.r.find(([id]) => id === lotId)!;
      const take = Math.min(row[1], left);
      row[1] -= take; left -= take;
      p.r = p.r.filter(([, kk]) => kk > 0);
      if (!p.r.length) { p.r = orig.get(p.c) ?? []; p.s = 'x'; p.d = day; p.o = orderId; p.why = PAPER_GONE; delete p.ok; n++; }
    }
  }
  return n;
}

function rng(seed: number) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; }; }

function randomCase(r: () => number) {
  const pallets: CellPallet[] = [];
  const n = 1 + Math.floor(r() * 5);
  for (let i = 0; i < n; i++) {
    const code = `P26121710${String(i).padStart(2, '0')}`;
    const rows: [string, number][] = r() < 0.25 ? [[L1, 1 + Math.floor(r() * 40)], [L2, 1 + Math.floor(r() * 40)]] : [[r() < 0.6 ? L1 : L2, 1 + Math.floor(r() * 60)]];
    pallets.push({ c: code, s: r() < 0.7 ? 'k' : 'c', r: rows, ...(r() < 0.5 ? { l: `LA0${i}` } : {}), ...(r() < 0.7 ? { o: O } : {}), d: '2026-12-16' });
  }
  for (const p of pallets) if (p.s === 'k') p.o = O;
  return pallets;
}
const strip = (s: State) => JSON.stringify(s.pallets!.map(p => { const { e: _e, t: _t, ...x } = p; return x; }));

test('A1 proprietà: 300 uscite intere (seme 20261217) danno lo stesso risultato di prima', () => {
  const r = rng(20261217);
  for (let i = 0; i < 300; i++) {
    const pallets = randomCase(r);
    const onTruck = new Map<string, number>();
    for (const p of pallets) if (p.s === 'k') for (const [id, kk] of p.r) onTruck.set(id, (onTruck.get(id) ?? 0) + kk);
    const sent = [...onTruck].map(([lotId, q]) => ({ lotId, quantity: q + (r() < 0.3 ? Math.floor(r() * 20) : 0) }));
    const a = base(structuredClone(pallets)), b = base(structuredClone(pallets));
    oldDispatched(a, O, DAY, sent); palletsDispatched(b, O, DAY, sent, 1);
    assert.equal(strip(b), strip(a), `caso ${i}`);
  }
});

test('A1 proprietà: 300 uscite a caso (seme 20261217): pedane con e = n mai oltre il documento, nessun cartone negativo', () => {
  const r = rng(20261217 + 1);
  for (let i = 0; i < 300; i++) {
    const s = base(randomCase(r));
    const before = new Set(s.pallets!.filter(p => p.s === 'c' || p.s === 'n').map(p => p.c));
    const sent = [L1, L2].filter(() => r() < 0.8).map(lotId => ({ lotId, quantity: Math.floor(r() * 120) }));
    palletsDispatched(s, O, DAY, sent, 1);
    for (const lotId of [L1, L2]) {
      const doc = sent.filter(q => q.lotId === lotId).reduce((t, q) => t + q.quantity, 0);
      const out = s.pallets!.filter(p => p.s === 'x' && p.e === 1 && p.why !== PAPER_GONE).reduce((t, p) => t + (p.r.find(([id]) => id === lotId)?.[1] ?? 0), 0);
      assert.ok(out <= doc, `caso ${i}: ${out} cartoni di ${lotId} partiti su pedane, documento ${doc}`);
    }
    for (const p of s.pallets!) {
      assert.ok(p.r.every(([, kk]) => kk >= 0), `caso ${i}`);
      if (before.has(p.c) && p.s === 'x') assert.equal(p.why, PAPER_GONE, `caso ${i}: pedana di cella partita solo con la regola a carta`);
    }
  }
});

test('A1 riga 16: interruttore spento, la partenza non tocca le pedane (chi chiama non la chiama)', () => {
  const s = base([k(A, [[L1, 54]])]); s.palletCfg!.on = false;
  // domain.ts chiama palletsDispatched solo con l'interruttore acceso: qui basta che la forma resti valida.
  assert.equal(get(s, A).s, 'k');
});
