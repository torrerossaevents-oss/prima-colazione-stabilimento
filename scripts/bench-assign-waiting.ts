/**
 * Misura sintetica dell'assegnazione agli ordini in attesa (P1, revisione del 07/12/2026).
 * 350 articoli fittizi, 250 ordini aperti: 200 con merce prenotata (5 righe ciascuno) e 50 in attesa di produzione
 * con 5 articoli «da produrre» ciascuno. Ogni caso è un applyAction intero (copia, assegnazione, controlli).
 * Uso: node --experimental-strip-types scripts/bench-assign-waiting.ts
 * Solo dati «PROVA», nessun dato reale.
 */
import { applyAction, initialState, validateState, type Action, type State } from '../lib/domain.ts';

const NOW = '2026-12-07T09:00:00.000Z';
function synthetic(withStockForWaiting: boolean): State {
  const state = initialState();
  for (let p = 0; p < 350; p++) state.products.push({ id: `p${p}`, code: `PROVA${String(p).padStart(3, '0')}`, name: `Articolo PROVA ${p}`, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, inUse: true });
  // Merce per gli articoli 50..349 (2 lotti ciascuno); gli articoli 0..49 sono quelli attesi dagli ordini in attesa.
  for (let p = 50; p < 350; p++) for (let k = 0; k < 2; k++) state.lots.push({ id: `l${p}-${k}`, productId: `p${p}`, code: `2612${String(k + 1).padStart(2, '0')}`, expiry: `2027-12-${String(k + 1).padStart(2, '0')}`, area: 'Cella PROVA', quantity: 1000, blocked: 0 });
  if (withStockForWaiting) for (let p = 0; p < 50; p++) state.lots.push({ id: `l${p}-0`, productId: `p${p}`, code: '261207', expiry: '2027-12-07', area: 'Cella PROVA', quantity: 1000, blocked: 0 });
  for (let o = 0; o < 200; o++) state.orders.push({ id: `o${o}`, customer: `Cliente PROVA ${o}`, destination: 'Ritira', delivery: 'ritira', status: 'reserved', documents: [],
    lines: Array.from({ length: 5 }, (_, k) => ({ lotId: `l${50 + ((o * 5 + k) % 300)}-${k % 2}`, quantity: 2, shipped: 0 })) });
  for (let w = 0; w < 50; w++) state.orders.push({ id: `w${w}`, customer: `Attesa PROVA ${w}`, destination: 'Ritira', delivery: 'ritira', status: 'reserved', documents: [], lines: [], waitAll: true,
    ...(w % 2 ? { date: `2026-12-${String(10 + (w % 15)).padStart(2, '0')}` } : {}),
    toProduce: Array.from({ length: 5 }, (_, k) => ({ productId: `p${(w * 5 + k) % 50}`, quantity: 3 })) });
  validateState(state);
  return state;
}
const median = (fn: () => void, runs = 61) => { const t: number[] = []; for (let i = 0; i < runs; i++) { const a = performance.now(); fn(); t.push(performance.now() - a); } t.sort((x, y) => x - y); return +t[runs >> 1].toFixed(2); };
let seq = 0; const ctx = { now: NOW, id: () => `b${++seq}` };
const idle = synthetic(false); const ready = synthetic(true);
const cases: [string, State, Action][] = [
  ['nessuna merce per gli ordini in attesa (lot.block di un altro articolo)', idle, { type: 'lot.block', lotId: 'l60-0', blocked: 1 }],
  ['entra un articolo atteso da 5 ordini (lot.receive)', idle, { type: 'lot.receive', lot: { productId: 'p0', code: '261207', expiry: '2027-12-07', area: 'Cella PROVA', quantity: 1000 } }],
  ['merce per tutti i 250 «da produrre» (lot.block di un altro articolo)', ready, { type: 'lot.block', lotId: 'l60-0', blocked: 1 }],
  ['operazione senza assegnazione (lot.transfer, riferimento)', idle, { type: 'lot.transfer', lotId: 'l60-0', quantity: 1, area: 'Area PROVA 2' }],
];
const rows = cases.map(([name, state, action]) => {
  const out = applyAction(state, action, ctx);
  const assigned = out.orders.filter(o => o.id.startsWith('w')).reduce((t, o) => t + o.lines.reduce((s, l) => s + l.quantity, 0), 0);
  return { caso: name, ms: median(() => applyAction(state, action, ctx)), assegnati: assigned };
});
console.table(rows);
