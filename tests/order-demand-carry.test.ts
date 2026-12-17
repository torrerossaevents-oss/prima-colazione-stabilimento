/**
 * Produzione e riporti (PR F, pezzo F18, 14/12/2026). Fatto fisso di Teo: finché la merce riportata è da parte non
 * conta come «da produrre». In «Ordini e disponibilità» il deposito si vede solo come informazione: per articolo
 * `inAttesaRiporto` (somma dei riporti in attesa) e `riportatoVolte` (il massimo di times). Quando il riporto entra
 * nel prossimo ordine diventa domanda normale. Criterio 6 del giudice degli ordini parziali. Solo dati inventati con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeOrder, applyAction, initialState, validateState, type Action, type Context, type State } from '../lib/domain.ts';
import { orderDemand } from '../lib/order-demand.ts';

let sequence = 0;
const DAY14 = '2026-12-14T09:00:00.000Z';
const TODAY = '2026-12-14';
const at = (now: string): Context => ({ now, id: () => `${(++sequence).toString(16).padStart(8, '0')}-prova`, actor: 'Ufficio PROVA' });
const act = (s: State, a: Action, now = DAY14) => applyAction(s, a, at(now));
const pid = (s: State, code: string) => s.products.find(p => p.code === code)!.id;
const cid = (s: State, code: string) => s.customers!.find(c => c.code === code)!.id;
const lastOrder = (s: State) => s.orders.at(-1)!;
const pending = (s: State, customerId: string) => (s.carryovers ?? []).filter(c => c.customerId === customerId);
/** Ogni lettura controlla anche che lo stato non cambi: la copia si fa PRIMA della chiamata. */
function row(s: State, code: string, today = TODAY) {
  const before = structuredClone(s);
  const found = orderDemand(s, today).find(r => r.productId === pid(s, code));
  assert.deepEqual(s, before, 'orderDemand non cambia lo stato');
  return found;
}

/** X01 e Y02; in cella X01 60 CRT e Y02 200 CRT; clienti K (9101) e J (9102) dell'anagrafica; riporti accesi per la prova. */
function base(): State {
  let s = act(initialState(), { type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'product.add', product: { code: 'Y02', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, 'X01'), code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 60 } });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, 'Y02'), code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 200 } });
  s = act(s, { type: 'customer.add', customer: { code: '9101', name: 'Bar Rossi PROVA', delivery: 'ritira' } });
  s = act(s, { type: 'customer.add', customer: { code: '9102', name: 'Forno Verdi PROVA', delivery: 'ritira' } });
  return act(s, { type: 'carichi.update', settings: { carryEnabled: true } });
}
type Extra = Record<string, unknown>;
const create = (s: State, customerCode: string, quantities: [string, number][], extra: Extra = {}, now = DAY14) => act(s, { type: 'order.create', order: {
  customerId: cid(s, customerCode), delivery: 'ritira', lines: quantities.map(([code, quantity]) => ({ productId: pid(s, code), quantity })), ...extra } } as Action, now);
const carry = (s: State, orderId: string, code: string, quantity: number, now = DAY14) => act(s, { type: 'order.carry', orderId, productId: pid(s, code), quantity }, now);
/** Ordine A del 14/12 per K: X01 100 (60 in cella, 40 da produrre), «parte subito quello che c'è». */
const orderA = (s: State) => create(s, '9101', [['X01', 100]], { waitAll: false });

test('senza riporti: inAttesaRiporto 0 e riportatoVolte 0 su ogni riga', () => {
  const s = orderA(base());
  for (const r of orderDemand(s, TODAY)) { assert.equal(r.inAttesaRiporto, 0); assert.equal(r.riportatoVolte, 0); }
  assert.equal(row(s, 'X01')!.daProdurre, 40);
});

test('criterio 6: dopo il riporto di X 40, daProdurre non comprende il deposito e inAttesaRiporto = 40; dopo l’ingresso in B daProdurre = 40 e inAttesaRiporto = 0', () => {
  let s = orderA(base());
  s = carry(s, lastOrder(s).id, 'X01', 40);
  const x = row(s, 'X01')!;
  assert.equal(x.daProdurre, 0, 'il riporto in attesa non è «da produrre»');
  assert.equal(x.inAttesaRiporto, 40);
  assert.equal(x.riportatoVolte, 1);
  assert.equal(x.totale, 60, 'prenotato di A invariato');
  assert.equal(row(s, 'Y02'), undefined, 'nessuna riga per un articolo senza ordini né riporti');
  // B di K il 15/12 prende il riporto: in cella i 60 sono di A, quindi i 40 diventano da produrre.
  const [d] = pending(s, cid(s, '9101'));
  s = create(s, '9101', [['Y02', 5]], { waitAll: true, carry: { take: [d.id], keep: [], cancel: [] } }, '2026-12-15T09:00:00.000Z');
  const y = row(s, 'X01')!;
  assert.equal(y.daProdurre, 40);
  assert.equal(y.inAttesaRiporto, 0);
  assert.equal(y.riportatoVolte, 0);
  validateState(s);
});

test('riporto lasciato in attesa da B: resta informazione, non domanda', () => {
  let s = orderA(base()); s = carry(s, lastOrder(s).id, 'X01', 40);
  const [d] = pending(s, cid(s, '9101'));
  s = create(s, '9101', [['Y02', 5]], { waitAll: true, carry: { take: [], keep: [d.id], cancel: [] } }, '2026-12-15T09:00:00.000Z');
  const x = row(s, 'X01')!;
  assert.equal(x.daProdurre, 0); assert.equal(x.inAttesaRiporto, 40);
});

test('riga anche senza ordini aperti: A annullato, il riporto resta in attesa e si vede (in fondo, senza ordini)', () => {
  let s = orderA(base()); const a = lastOrder(s); s = carry(s, a.id, 'X01', 40);
  s = act(s, { type: 'order.cancel', orderId: a.id, reason: 'Prova PROVA' });
  assert.equal(pending(s, cid(s, '9101')).length, 1, 'annullare l’ordine di origine non tocca il deposito');
  const x = row(s, 'X01')!;
  assert.deepEqual([x.inAttesaRiporto, x.riportatoVolte, x.daProdurre, x.totale, x.ordini.length], [40, 1, 0, 0, 0]);
  // Con un altro articolo ordinato, la riga del solo riporto va dopo.
  s = create(s, '9102', [['Y02', 10]], { date: '2026-12-16' });
  const codes = orderDemand(s, TODAY).map(r => r.codice);
  assert.deepEqual(codes, ['Y02', 'X01']);
});

test('due clienti e un riporto a catena: inAttesaRiporto somma, riportatoVolte è il massimo di times', () => {
  let s = base();
  // K: A con carryRest → 40 X in attesa (times 1). B prende i 40 e chiede altri 10, riporta tutto → 50 in attesa (40 times 2, 10 times 1).
  s = create(s, '9101', [['X01', 100]], { carryRest: true });
  const [first] = pending(s, cid(s, '9101'));
  s = create(s, '9101', [['X01', 10], ['Y02', 5]], { carryRest: true, carry: { take: [first.id], keep: [], cancel: [] } }, '2026-12-15T09:00:00.000Z');
  // J: 30 X da produrre (più Y02 in cella, così l'ordine non resta vuoto), riportati (times 1).
  s = create(s, '9102', [['X01', 30], ['Y02', 3]], { carryRest: true }, '2026-12-15T10:00:00.000Z');
  const x = row(s, 'X01')!;
  assert.equal(x.inAttesaRiporto, 80);
  assert.equal(x.riportatoVolte, 2);
  assert.equal(x.daProdurre, 0);
  // Annullato il riporto con times 2: il massimo scende a 1.
  const two = s.carryovers!.find(c => c.times === 2)!;
  s = act(s, { type: 'carryover.cancel', carryoverId: two.id, reason: 'Non serve più PROVA' });
  const y = row(s, 'X01')!;
  assert.deepEqual([y.inAttesaRiporto, y.riportatoVolte], [40, 1]);
});

/** Generatore con seme (lo stesso delle prove dei riporti). */
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('prova a caso (seme 20261218, 300 casi): daProdurre = da produrre degli ordini aperti; inAttesaRiporto = deposito; riportatoVolte = massimo di times', () => {
  const start = base(); const rand = rng(20261218); const customers = ['9101', '9102']; const codes = ['X01', 'Y02'];
  const counts: Record<string, number> = {}; let checks = 0;
  for (let c = 0; c < 300; c++) {
    let s = structuredClone(start);
    for (let step = 0; step < 8; step++) {
      const r = rand(); const kind = r < 0.35 ? 0 : r < 0.6 ? 1 : r < 0.72 ? 2 : r < 0.82 ? 3 : 4;
      const now = `2026-12-${String(14 + step).padStart(2, '0')}T09:00:00.000Z`;
      try {
        if (kind === 0) {
          const code = customers[Math.floor(rand() * 2)]; const customerId = cid(s, code);
          const take: string[] = []; const keep: string[] = []; const cancel: { id: string; reason: string }[] = [];
          for (const w of pending(s, customerId)) { const p = rand(); if (p < 0.5) take.push(w.id); else if (p < 0.85) keep.push(w.id); else cancel.push({ id: w.id, reason: 'Prova PROVA' }); }
          const qx = Math.floor(rand() * 120); const qy = Math.floor(rand() * 40) + 1;
          s = create(s, code, qx ? [['X01', qx], ['Y02', qy]] : [['Y02', qy]], { carry: { take, keep, cancel }, ...(rand() < 0.4 ? { carryRest: true } : { waitAll: rand() < 0.5 }) }, now);
        } else if (kind === 1) {
          const open = s.orders.filter(o => o.status === 'reserved' && (o.toProduce ?? []).length);
          const o = open[Math.floor(rand() * open.length)]; if (!o) continue;
          const part = o.toProduce![Math.floor(rand() * o.toProduce!.length)];
          s = act(s, { type: 'order.carry', orderId: o.id, productId: part.productId, quantity: 1 + Math.floor(rand() * part.quantity) }, now);
        } else if (kind === 2) {
          const open = s.orders.filter(o => o.status !== 'cancelled' && o.status !== 'dispatched');
          const o = open[Math.floor(rand() * open.length)]; if (!o) continue;
          s = act(s, { type: 'order.cancel', orderId: o.id, reason: 'Prova PROVA' }, now);
        } else if (kind === 3) {
          const list = s.carryovers ?? []; const x = list[Math.floor(rand() * list.length)]; if (!x) continue;
          s = act(s, { type: 'carryover.cancel', carryoverId: x.id, reason: 'Prova PROVA' }, now);
        } else {
          s = act(s, { type: 'lot.receive', lot: { productId: pid(s, codes[Math.floor(rand() * 2)]), code: `2612${String(14 + step).padStart(2, '0')}`, expiry: '2027-12-31', area: 'Cella PROVA', quantity: 1 + Math.floor(rand() * 80) } }, now);
        }
        counts[kind] = (counts[kind] ?? 0) + 1;
      } catch (e) {
        if (!(e instanceof Error) || e.name !== 'DomainError') throw e;
        counts[`no${kind}`] = (counts[`no${kind}`] ?? 0) + 1;
      }
      const before = structuredClone(s);
      const rows = orderDemand(s, now.slice(0, 10));
      assert.deepEqual(s, before, 'orderDemand non cambia lo stato');
      for (const code of codes) {
        const id = pid(s, code); const found = rows.find(x => x.productId === id);
        const toProduce = s.orders.filter(activeOrder).flatMap(o => o.toProduce ?? []).filter(x => x.productId === id).reduce((t, x) => t + x.quantity, 0);
        const waiting = (s.carryovers ?? []).filter(x => x.productId === id);
        const waitingQty = waiting.reduce((t, x) => t + x.quantity, 0);
        const maxTimes = waiting.reduce((m, x) => Math.max(m, x.times), 0);
        assert.equal(found?.daProdurre ?? 0, toProduce, `${code}: daProdurre senza il deposito`);
        assert.equal(found?.inAttesaRiporto ?? 0, waitingQty, `${code}: inAttesaRiporto = deposito`);
        assert.equal(found?.riportatoVolte ?? 0, maxTimes, `${code}: riportatoVolte = massimo di times`);
        if (waitingQty > 0) assert.ok(found, `${code}: riga presente con un riporto in attesa`);
        checks++;
      }
    }
  }
  console.log('operazioni riuscite (n) e rifiutate (noN):', JSON.stringify(counts), 'controlli:', checks);
  for (const k of ['0', '1', '2', '3']) assert.ok((counts[k] ?? 0) > 50, `operazione ${k} provata abbastanza: ${JSON.stringify(counts)}`);
});

test('revisione del reparto 17/12 (punto 1): la frase «In attesa del prossimo ordine» solo se c’è un riporto in attesa', async () => {
  const { demandIntro } = await import('../lib/order-demand.ts');
  const { readFileSync } = await import('node:fs');
  // Testo di main 8e04a3f (components/order-demand.tsx di allora): da spento, senza riporti, identico lettera per lettera.
  const main = 'Ogni ordine qui sotto ha già la sua merce prenotata in magazzino, salvo i lotti con un avviso di scadenza. «Disponibili» è la merce che resta libera per nuovi ordini: non va tolta dai prenotati. «Da produrre» è la parte degli ordini che manca: non è prenotata e la prende da sola la merce valida che entra, prima agli ordini con la data consigliata più vicina.';
  const off = base(); const offOff = act(off, { type: 'carichi.update', settings: { carryEnabled: false } });
  // entrata → uscita: riporti spenti senza ordini; spenti con un ordine; accesi senza riporti in attesa; un riporto in attesa
  const withOrder = act(offOff, { type: 'order.create', order: { customerId: cid(offOff, '9101'), delivery: 'ritira', lines: [{ productId: pid(offOff, 'X01'), quantity: 100 }], waitAll: false } } as Action);
  const waiting = act(off, { type: 'order.create', order: { customerId: cid(off, '9101'), delivery: 'ritira', lines: [{ productId: pid(off, 'X01'), quantity: 100 }], carryRest: true } } as Action);
  assert.equal(pending(waiting, cid(waiting, '9101')).length, 1);
  const table: [State, boolean][] = [[offOff, false], [withOrder, false], [off, false], [waiting, true]];
  for (const [s, shown] of table) {
    const text = demandIntro(orderDemand(s, TODAY));
    if (shown) assert.match(text, /«In attesa del prossimo ordine» è la merce che un cliente riceverà con il suo prossimo ordine/);
    else assert.equal(text, main);
  }
  // La pagina usa la funzione, non il testo scritto a mano.
  assert.match(readFileSync('components/order-demand.tsx', 'utf8'), /demandIntro\(rows\)/);
});
