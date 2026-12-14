/**
 * Peso dello stato operativo con i carichi (limite di 2 MB, decisione della squadra del 10/12/2026): stato sintetico
 * con 350 articoli, 300 clienti, 20 mezzi, saldi EPAL e indice dei numeri di 2 anni, più ordini partiti con documento
 * e carico. Stampa la tabella dei byte dopo l'archiviazione con 30, 21, 14, 10 e 7 giorni di ordini chiusi.
 * Dati inventati, ritmo sintetico: non sono misure del reparto.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, docReference, validateState, type Customer, type Order, type State, type Vehicle } from '../lib/domain.ts';
import { partition } from '../lib/archive.ts';
import { buildTrialState } from '../lib/trial.ts';

const TODAY = '2026-12-10';
const bytes = (s: unknown) => Buffer.byteLength(JSON.stringify(s));
/** Identificativi lunghi come quelli veri (UUID, 36 caratteri). */
const uid = (prefix: string, n: number) => `${prefix}-${String(n).padStart(8, '0')}-4000-8000-${'0'.repeat(12)}`.slice(0, 36).padEnd(36, '0');

function synthetic(linesPerOrder: number, ordersPerDay: number, days = 30): State {
  const products = Array.from({ length: 350 }, (_, p) => ({ id: uid('prod', p), code: `PRV${String(p).padStart(5, '0')}`, name: `Articolo PROVA ${p} 12 x 50 g`, kind: 'finished' as const, unit: 'CRT', unitsPerBox: 1, minStock: 10, category: 'Prova', ...(p % 5 === 0 ? { cartonsPerLayer: 8, layersPerPallet: 5 } : {}) }));
  const lots = Array.from({ length: 700 }, (_, l) => ({ id: uid('lott', l), productId: products[l % 350].id, code: `26${String(1100 + (l % 30)).padStart(4, '0')}`, expiry: '2099-12-31', area: ['Cella PROVA', 'Magazzino PROVA', 'Spedizioni PROVA'][l % 3], quantity: 1000, blocked: 0 }));
  const customers: Customer[] = Array.from({ length: 300 }, (_, c) => ({ id: uid('clie', c), code: String(8000 + c), name: `Cliente PROVA ${c} S.r.l.`, legalAddress: `Via di Prova ${c}`, legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', delivery: 'noi', addresses: [{ id: uid('indi', c), label: 'Magazzino', address: `Via delle Consegne ${c}, 00100 Città di Prova (prova)` }], phone: `+39 06 000 ${String(c).padStart(4, '0')}`, email: `ordini${c}@prova.invalid`, deliveryWindow: '06:00-08:00', active: true, ...(c % 3 === 0 ? { gdo: true as const, minResidualPercent: 70 } : {}) }));
  const vehicles: Vehicle[] = Array.from({ length: 20 }, (_, v) => ({ id: uid('mezz', v), name: `Furgone PROVA ${v + 1}`, plate: `PRV${String(v).padStart(4, '0')}`, slots: 8, atpClass: 'FRC', atpNumber: `ATP-PROVA-${v}`, atpExpiry: '2027-12', active: true }));
  const orders: Order[] = [];
  let n = 0;
  for (let d = days - 1; d >= 0; d--) {
    const day = addDays(TODAY, -d);
    for (let o = 0; o < ordersPerDay; o++) {
      const c = customers[(n * 7) % 300]; const v = vehicles[o % 20]; const k = n++;
      const lines = Array.from({ length: linesPerOrder }, (_, i) => ({ lotId: lots[(k * 7 + i * 13) % 700].id, quantity: 12 + (i % 5) * 6 }));
      const at = `${day}T05:30:00.000Z`; const number = String(1000 + k);
      const head = { id: uid('ordi', k), customer: c.name, customerId: c.id, customerCode: c.code, delivery: 'noi' as const, deliveryAddress: c.addresses[0].address, deliveryAddressId: c.addresses[0].id, destination: c.addresses[0].address, date: day, ...(k % 3 === 0 ? { customerRef: { number: `45000${k}`, date: day } } : {}) };
      if (d === 0) { orders.push({ ...head, status: 'reserved', lines: lines.map(l => ({ ...l, shipped: 0 })), documents: [], plan: { day, vehicleId: v.id, stop: (o % 9) + 1, at } }); continue; }
      const reference = docReference({ kind: 'DDT', number, date: day });
      orders.push({ ...head, status: 'dispatched', closedAt: at, documentRef: reference, lines: lines.map(l => ({ ...l, shipped: l.quantity })), documents: [{
        reference, at, n: 1, quantities: lines,
        prepared: { n: 1, at, lines: lines.map(l => ({ lotId: l.lotId, quantity: l.quantity, open: l.quantity })), pallets: 2 },
        doc: { kind: 'DDT', number, date: day },
        load: { pallets: 2, epalOut: 2, epalIn: 1, vehicleId: v.id, vehicleName: v.name, plate: v.plate, atpClass: 'FRC', atpExpiry: '2027-12', driver: 'Autista PROVA A', tempC: -21.5, tempBoxC: -20, clean: true, receipt: true, day, stop: (o % 9) + 1 },
      }] });
    }
  }
  const year = (y: number, count: number) => Array.from({ length: count }, (_, i) => String(i + 1));
  return {
    products, lots, orders, sessions: [], audit: [], customers, vehicles,
    epal: Object.fromEntries(customers.map((c, i) => [c.id, { balance: i % 7, firstAt: '2025-01-02', lastAt: TODAY, ...(i % 2 ? { started: true as const } : {}) }])),
    docIndex: { 'D|2025': year(2025, 365 * 20), 'D|2026': year(2026, 344 * 20) },
    docsPending: Array.from({ length: 20 }, (_, i) => ({ orderId: uid('ordi', i), n: 1, at: `${TODAY}T05:00:00.000Z`, customer: customers[i].name, kind: 'DDT' as const })),
    carichi: { hotOrderDays: 30, epalValueCents: 850 },
  };
}

test('peso dello stato: tabella con 8, 15, 30 righe per ordine e 5, 10, 20 ordini al giorno per 30 giorni', () => {
  const table: Record<string, string | number>[] = [];
  for (const lines of [8, 15, 30]) for (const perDay of [5, 10, 20]) {
    const state = synthetic(lines, perDay);
    const row: Record<string, string | number> = { righe: lines, 'ordini/giorno': perDay };
    for (const days of [30, 21, 14, 10, 7]) row[`KB ${days} g`] = Math.round(bytes(partition(state, TODAY, { orderDays: days }).hot) / 1024);
    table.push(row);
  }
  console.table(table);
  const usual = synthetic(8, 10);
  validateState(usual);
  const hot = bytes(partition(usual, TODAY).hot);
  assert.ok(hot < 1_500_000, `8 righe × 10 ordini al giorno con 30 giorni: ${hot} byte, sotto 1.500.000`);
  const heavy = synthetic(30, 20);
  assert.ok(bytes(partition(heavy, TODAY, { orderDays: 30 }).hot) > bytes(partition(heavy, TODAY, { orderDays: 7 }).hot), 'meno giorni, meno peso');
});

test('stato della modalità prova sotto 1.500.000 byte', () => {
  const trial = buildTrialState(new Date('2026-12-10T09:30:00Z'));
  assert.ok(bytes(trial) < 1_500_000, `${bytes(trial)} byte`);
  assert.equal(trial.vehicles?.length, 2, 'due mezzi di prova');
});

test('valvola manuale: con 7 giorni archivia un ordine chiuso 10 giorni fa e tiene le lavorazioni di 20 giorni fa', () => {
  const state = synthetic(8, 1, 12);
  state.carichi = { hotOrderDays: 7 };
  const old = addDays(TODAY, -20);
  state.sessions.push({ id: 'sess-prova-1', productId: state.products[0].id, productCode: state.products[0].code, productName: state.products[0].name, unitsPerBox: 1, day: old, operator: 'Operatore PROVA', lotCode: old.slice(2).replaceAll('-', ''), expiry: '2099-12-31', status: 'closed', cartons: 10, startedAt: `${old}T06:00:00.000Z`, closedAt: `${old}T07:00:00.000Z`, source: 'manual', stockLoaded: false });
  const tenDaysAgo = state.orders.find(o => o.date === addDays(TODAY, -10))!;
  const sevenDaysAgo = state.orders.find(o => o.date === addDays(TODAY, -7))!;
  const { hot, rows } = partition(state, TODAY);
  assert.equal(hot.orders.some(o => o.id === tenDaysAgo.id), false, 'ordine chiuso 10 giorni fa in archivio');
  assert.ok(rows.some(r => r.kind === 'order' && r.id === tenDaysAgo.id));
  assert.equal(hot.orders.some(o => o.id === sevenDaysAgo.id), true, 'ordine chiuso 7 giorni fa ancora a portata di mano');
  assert.equal(hot.sessions.length, 1, 'lavorazioni: sempre 30 giorni');
  assert.equal(partition(state, TODAY, { orderDays: 30 }).hot.orders.some(o => o.id === tenDaysAgo.id), true, 'orderDays vince sull’impostazione');
  validateState(hot);
});
