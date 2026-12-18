/**
 * Revisione del reparto del 17/12/2026 (PR #82, difetto 1): un reso del periodo non sparisce mai in silenzio dalla
 * ricerca per articolo. Se la vendita a cui si riferisce non è fra gli ordini letti (finestra -7/+62 giorni) o il reso
 * non nomina un documento, la riga resta, entra nel totale dei resi e lo dice. Tabella entrata → uscita, con i casi che
 * non devono cambiare. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, type Lot, type Order, type OrderDocument, type State } from '../lib/domain.ts';
import type { RecallMove } from '../lib/lot-recall.ts';
import { productHistory, traceCsv, TRACE_RETURN_NODOC_TEXT, TRACE_RETURN_OUTSIDE_TEXT, type TraceInput } from '../lib/trace-search.ts';

const lot = (id: string, code: string, extra: Partial<Lot> = {}): Lot => ({ id, productId: 'p1', code, expiry: '2027-12-31', area: 'Cella PROVA', quantity: 0, blocked: 0, ...extra });
const doc = (reference: string, at: string, lotId: string, quantity: number, extra: Partial<OrderDocument> = {}): OrderDocument => ({ reference, at, n: 1, quantities: [{ lotId, quantity }], ...extra });
const order = (id: string, customer: string, documents: OrderDocument[], extra: Partial<Order> = {}): Order => ({
  id, customer, destination: 'Via PROVA', delivery: 'noi', deliveryAddress: 'Via PROVA 1', status: 'dispatched', closedAt: documents.at(-1)?.at, lines: [], documents, ...extra,
});

function state(): State {
  return {
    ...initialState(),
    products: [{ id: 'p1', code: '00100', name: 'Articolo PROVA 00100', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0, inUse: true }],
    customers: [{ id: 'c1', code: 'C0001', name: 'Market PROVA Uno', addresses: [], active: true } as unknown as NonNullable<State['customers']>[number]],
    lots: [
      lot('l1', '261101'),
      // Reso della vendita letta (DDT 812), di una vendita non letta (DDT 500 di agosto) e senza documento.
      lot('r1', '261101', { quantity: 3, blocked: 3, returnRef: 'Reso DDT 812', returnDoc: 'DDT|812|2026', returnQty: 3 }),
      lot('r2', '260801', { quantity: 4, blocked: 4, returnRef: 'Reso DDT 500', returnDoc: 'DDT|500|2026', returnQty: 4 }),
      lot('r3', '261001', { quantity: 5, blocked: 5, returnRef: 'Reso PROVA a voce', returnQty: 5 }),
    ],
    orders: [order('o1', 'Market PROVA Uno', [doc('DDT 812', '2026-12-14T09:00:00.000Z', 'l1', 40, { doc: { kind: 'DDT', number: '812', date: '2026-12-14' } })], { customerId: 'c1' })],
  };
}
const move = (lotId: string, delta: number, at: string): RecallMove => ({ at, action: 'lot.return', detail: `Reso PROVA ${lotId}`, lotId, delta, kind: 'return' });
const run = (lots: string[], customer?: string) => {
  const s = state();
  const all: Record<string, RecallMove> = { r1: move('r1', 3, '2026-12-16T08:00:00.000Z'), r2: move('r2', 4, '2026-12-17T08:00:00.000Z'), r3: move('r3', 5, '2026-12-18T08:00:00.000Z') };
  const input: TraceInput = { state: s, productId: 'p1', from: '2026-10-01', to: '2026-12-31', moves: lots.map(id => all[id]), archiveIncluded: true, today: '2026-12-31', ...(customer ? { customer } : {}) };
  return productHistory(input);
};
const view = (r: ReturnType<typeof run>) => ({ rows: r.returns.map(x => [x.lot, x.quantity, x.customer ?? '', x.note ?? '']), returned: r.totals.returned });

test('resi: tabella entrata → uscita (vendita letta, vendita fuori dal periodo, reso senza documento; con e senza cliente)', () => {
  const table: [string, string[], string | undefined, ReturnType<typeof view>][] = [
    // Non cambiano: vendita letta.
    ['senza filtro, vendita letta', ['r1'], undefined, { rows: [['261101', 3, 'Market PROVA Uno', '']], returned: 3 }],
    ['filtro del cliente giusto, vendita letta', ['r1'], 'Market', { rows: [['261101', 3, 'Market PROVA Uno', '']], returned: 3 }],
    ['filtro di un altro cliente, vendita letta: il reso non è suo', ['r1'], 'Bar', { rows: [], returned: 0 }],
    // Senza filtro la riga c'era già: ora dice anche perché manca il cliente.
    ['senza filtro, vendita non letta', ['r2'], undefined, { rows: [['260801', 4, '', TRACE_RETURN_OUTSIDE_TEXT]], returned: 4 }],
    ['senza filtro, reso senza documento', ['r3'], undefined, { rows: [['261001', 5, '', TRACE_RETURN_NODOC_TEXT]], returned: 5 }],
    // Cambiano: col filtro il reso prima spariva in silenzio, ora resta, conta e lo dice.
    ['filtro del cliente, vendita non letta', ['r2'], 'Market', { rows: [['260801', 4, '', TRACE_RETURN_OUTSIDE_TEXT]], returned: 4 }],
    ['filtro del cliente, reso senza documento', ['r3'], 'Market', { rows: [['261001', 5, '', TRACE_RETURN_NODOC_TEXT]], returned: 5 }],
    ['filtro di un altro cliente, tutti e tre', ['r1', 'r2', 'r3'], 'Bar', { rows: [['260801', 4, '', TRACE_RETURN_OUTSIDE_TEXT], ['261001', 5, '', TRACE_RETURN_NODOC_TEXT]], returned: 9 }],
    ['filtro del cliente giusto, tutti e tre', ['r1', 'r2', 'r3'], 'C0001', { rows: [['261101', 3, 'Market PROVA Uno', ''], ['260801', 4, '', TRACE_RETURN_OUTSIDE_TEXT], ['261001', 5, '', TRACE_RETURN_NODOC_TEXT]], returned: 12 }],
  ];
  for (const [name, lots, customer, want] of table) assert.deepEqual(view(run(lots, customer)), want, name);
});

test('resi: la nota va anche nel CSV, nella colonna delle note', () => {
  const csv = traceCsv(run(['r1', 'r2'], 'Market'));
  const resi = csv.split('\r\n').filter(l => l.split(';')[0].replace(/"/g, '') === 'Reso');
  assert.equal(resi.length, 2);
  assert.ok(!resi[0].includes(TRACE_RETURN_OUTSIDE_TEXT));
  assert.ok(resi[1].includes(TRACE_RETURN_OUTSIDE_TEXT), resi[1]);
});
