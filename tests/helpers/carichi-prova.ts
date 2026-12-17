/**
 * Dati di prova dei carichi (pezzo regole-carichi, 11/12/2026): articoli, lotti, clienti e mezzi inventati, con «PROVA».
 * Oggi è venerdì 11/12/2026, ore 10 a Roma. Ogni azione passa da applyAction con {now, id}.
 */
import assert from 'node:assert/strict';
import { applyAction, initialState, validateState, type Action, type DocKind, type DomainError, type State } from '../../lib/domain.ts';

export const NOW = '2026-12-11T09:00:00.000Z';
export const TODAY = '2026-12-11';
let seq = 0;
/** Id diversi già nelle prime 8 lettere, come gli UUID veri (il riferimento PC e i testi usano le prime 8). */
export const act = (s: State, a: Action, now = NOW) => applyAction(s, a, { now, id: () => `${(++seq).toString(16).padStart(8, '0')}-prova` });

/** Somma dei movimenti = giacenza di ogni lotto, dallo stato vuoto. */
export function assertLedger(s: State) {
  const sums = new Map<string, number>();
  for (const entry of s.audit) for (const m of entry.moves ?? []) sums.set(m.lotId, (sums.get(m.lotId) ?? 0) + m.delta);
  for (const lot of s.lots) assert.equal(sums.get(lot.id) ?? 0, lot.quantity, `lotto ${lot.code}`);
}
export function check(s: State) { validateState(s); assertLedger(s); return s; }

/** Errore con messaggio esatto (e codice, se dato). */
export function rejects(fn: () => unknown, message: string | RegExp, code?: string) {
  assert.throws(fn, (e: DomainError) => {
    if (typeof message === 'string') assert.equal(e.message, message); else assert.match(e.message, message);
    if (code !== undefined) assert.equal(e.code, code);
    return true;
  });
}

/**
 * Tre articoli (00123, 00124, 00210), lotti con scadenza 2027, tre clienti (Market PROVA Bianchi e Bar PROVA Rossi
 * con la consegna, Forno PROVA Verdi che ritira), due mezzi (il secondo con l'ATP scaduto a novembre 2026).
 */
export function base(): State {
  let s = initialState();
  for (const [code, name] of [['00123', 'Cornetto vuoto PROVA'], ['00124', 'Cornetto albicocca PROVA'], ['00210', 'Plumcake PROVA']])
    s = act(s, { type: 'product.add', product: { code, name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'settings.update', settings: { productionArea: 'Cella PROVA' } });
  const lots: [string, string, string, number][] = [['00123', '261204', '2027-12-04', 200], ['00123', '261205', '2027-12-05', 100], ['00124', '261206', '2027-12-06', 100], ['00210', '261207', '2027-12-07', 100]];
  for (const [code, lot, expiry, quantity] of lots) s = act(s, { type: 'lot.receive', lot: { productId: s.products.find(p => p.code === code)!.id, code: lot, expiry, area: 'Cella PROVA', quantity } });
  s = act(s, { type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }, { label: 'Magazzino', address: 'Via del Deposito 2 (prova)' }], deliveryWindow: '07:00-09:00' } });
  s = act(s, { type: 'customer.add', customer: { code: '8102', name: 'Bar PROVA Rossi', delivery: 'noi', addresses: [{ address: 'Piazza di Prova 1 (prova)' }], deliveryWindow: '06:00-07:00' } });
  s = act(s, { type: 'customer.add', customer: { code: '8103', name: 'Forno PROVA Verdi', delivery: 'ritira', addresses: [] } });
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2027-03' } });
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 2', plate: 'CD456EF', slots: 6, atpClass: 'FRC', atpExpiry: '2026-11' } });
  // Scarico automatico al numero acceso (F6): si pubblica spento (revisione #78, difetto 6), le prove del flusso lo accendono.
  // Le prove dello scarico a mano lo spengono con «autoUnload: false».
  return act(s, { type: 'carichi.update', settings: { autoUnload: true } });
}

export const lotId = (s: State, code: string) => s.lots.find(l => l.code === code)!.id;
export const customer = (s: State, code: string) => s.customers!.find(c => c.code === code)!;
export const vehicleId = (s: State, name: string) => s.vehicles!.find(v => v.name === name)!.id;
export const order = (s: State, id: string) => s.orders.find(o => o.id === id)!;

/** Nuovo ordine del cliente con righe per lotto ([codice lotto, quantità]); l'id con lastOrder. */
export function newOrder(s: State, code: string, lines: [string, number][], extra: Record<string, unknown> = {}, now = NOW): State {
  const c = customer(s, code);
  return act(s, { type: 'order.create', order: { customerId: c.id, delivery: c.delivery ?? 'noi', ...(c.delivery === 'ritira' ? {} : { deliveryAddressId: c.addresses[0].id }), lines: lines.map(([lot, quantity]) => ({ lotId: lotId(s, lot), quantity })), ...extra } }, now);
}
export const lastOrder = (s: State) => s.orders.at(-1)!.id;
export const prepare = (s: State, orderId: string, pallets?: number, now = NOW) => act(s, { type: 'order.prepare', orderId, ...(pallets !== undefined ? { pallets } : {}) }, now);
export const send = (s: State, orderIds: string[], kind: DocKind = 'DDT', now = NOW) => act(s, { type: 'ts.send', groups: [{ orderIds, kind }] }, now);
export const issue = (s: State, orderId: string, number: string, date = TODAY, now = NOW) => act(s, { type: 'ts.issue', entries: [{ ref: order(s, orderId).ts!.ref, number, date }], source: 'mano' }, now);
/** Pronto, passato a TeamSystem ed emesso con il numero dato: pronto per la partenza. */
export function emitted(s: State, orderIds: string[], number: string, pallets?: number, date = TODAY, now = NOW): State {
  for (const id of orderIds) s = prepare(s, id, pallets, now);
  s = send(s, orderIds, 'DDT', now);
  return issue(s, orderIds[0], number, date, now);
}
/**
 * Partenza delle prove scritte prima del giro 2: con legacyDispatch, così «consegniamo noi» senza il carico e il riferimento
 * libero restano provabili; le regole del giro 2 (punto 8) si provano con act (tests/carichi-giro2.test.ts).
 */
export const dispatch = (s: State, orderId: string, extra: Record<string, unknown> = {}, now = NOW) => applyAction(s, { type: 'order.dispatch', orderId, ...extra } as Action, { now, id: () => `${(++seq).toString(16).padStart(8, '0')}-prova`, legacyDispatch: true });
