/**
 * Prezzi a video (PR H, pezzo G3): importi indicativi dell'ordine e dell'uscita (lib/order-amount-view.ts) e mancanza
 * «prezzo mancante» (lib/ts-mancanze.ts, caso 37 della v4). Regole provate:
 * - importo = somma di quantità × prezzo netto di listino (sconti di listino a cascata), arrotondato al centesimo; gli
 *   articoli senza prezzo sono elencati e non contano; senza nessun prezzo (laboratorio, cliente scritto a mano) niente;
 * - nell'uscita il riporto vale solo per la parte non ancora partita;
 * - «prezzo mancante» solo con il catalogo che ha prezzi e «Prezzo a TeamSystem» acceso (ordini creati dopo
 *   l'accensione: tests/prezzo-mancante-interruttore.test.ts), mai per il laboratorio (stato senza prezzi), non blocca:
 *   l'ordine si salva, si passa a TeamSystem e riceve il numero lo stesso.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State } from '../lib/domain.ts';
import { exitAmountView, orderAmountView, AMOUNT_NOTE } from '../lib/order-amount-view.ts';
import { tsMancanze, tsMancanzeDiOrdine } from '../lib/ts-mancanze.ts';
import { stripPrices } from '../lib/price-privacy.ts';
import { act, base, check, lastOrder, lotId, newOrder, order, NOW } from './helpers/carichi-prova.ts';

const pid = (s: State, code: string) => s.products.find(p => p.code === code)!.id;
const productOf = (s: State) => (id: string) => s.lots.find(l => l.id === id)?.productId;
const prezzi = (s: State, o: string) => tsMancanze(s, [o]).filter(m => m.key.startsWith('prezzo:'));

/** base() con il listino 5 (il predefinito, vale per i clienti senza listino): 00123 a 3,217 €, 00124 a 1,5 €, 00210 senza prezzo. */
function priced(): State {
  // Listino spento di base (flusso-g5): catalog.prices, customer.prices e order.price si accettano solo acceso (unione 17/12).
  let s = act(base(), { type: 'carichi.update', settings: { tsPriceEnabled: true } });
  return act(s, { type: 'catalog.prices', updatedAt: '2026-12-10', rows: [{ productId: pid(s, '00123'), lists: { '5': 3.217 }, vatRate: 10, tsUnit: 'CR' }, { productId: pid(s, '00124'), lists: { '5': 1.5 }, vatRate: 10, tsUnit: 'CR' }] });
}

test('importo dell’ordine: quantità × prezzo, arrotondato al centesimo; articoli senza prezzo elencati', () => {
  let s = priced();
  s = newOrder(s, '8101', [['261204', 10], ['261206', 4], ['261207', 2]]);
  const o = order(s, lastOrder(s));
  assert.equal(o.prices?.[pid(s, '00123')]?.unit, 3.217, 'la prova parte con il prezzo congelato');
  const v = orderAmountView(o, productOf(s))!;
  assert.equal(v.amount, 38.17, '10 × 3,217 + 4 × 1,5 = 38,17');
  assert.equal(v.euro, '38,17 €');
  assert.deepEqual(v.missing, [pid(s, '00210')]);
  assert.match(AMOUNT_NOTE, /sconti del cliente esclusi/);
  // Laboratorio: stato senza prezzi, niente importo. Cliente scritto a mano: niente prezzi, niente importo.
  const lab = stripPrices(s); assert.equal(orderAmountView(order(lab, o.id), productOf(lab)), null);
  s = act(s, { type: 'order.create', order: { customer: 'Cliente a mano PROVA', delivery: 'ritira', lines: [{ lotId: lotId(s, '261205'), quantity: 3 }] } });
  assert.equal(orderAmountView(order(s, lastOrder(s)), productOf(s)), null);
  check(s);
});

test('importo dell’uscita: solo le righe che partono; il riporto conta solo per la parte non ancora partita', () => {
  let s = priced();
  s = newOrder(s, '8103', [['261204', 10]]);
  const id = lastOrder(s);
  const o = order(s, id);
  // Riporto di 4 cartoni di 00123 entrato nell'ordine a 2 € (prezzo dell'ordine di origine).
  const withCarry = { ...o, carried: [{ carryId: 'c1', fromOrderId: 'origine', fromDate: '2026-12-01', productId: pid(s, '00123'), quantity: 4, times: 1, price: { unit: 2, list: 5 }, at: NOW }] } as typeof o;
  const lines = [{ lotId: lotId(s, '261204'), quantity: 6 }];
  assert.equal(exitAmountView(withCarry, lines, productOf(s))!.amount, 14.43, 'prima uscita: 4 riportati a 2 € + 2 a 3,217 € = 14,434, al centesimo 14,43');
  const after = { ...withCarry, lines: withCarry.lines.map(l => ({ ...l, shipped: 6 })) };
  assert.equal(exitAmountView(after, [{ lotId: lotId(s, '261204'), quantity: 4 }], productOf(s))!.amount, 12.87, 'seconda uscita: il riporto è già partito, 4 × 3,217');
  assert.equal(exitAmountView(after, [], productOf(s))!.amount, 0);
  assert.equal(exitAmountView(stripPrices(after), lines, productOf(s)), null, 'laboratorio: niente');
});

test('caso 37: «prezzo mancante» non blocca: ordine salvato, passato a TeamSystem e con il numero', () => {
  let s = priced();
  // Articolo senza prezzo per un cliente in anagrafica.
  s = newOrder(s, '8103', [['261207', 5]]); const a = lastOrder(s);
  assert.deepEqual(prezzi(s, a).map(m => m.testo), ['Manca il prezzo di 00210 per Forno PROVA Verdi (prezzo mancante, non blocca)']);
  assert.deepEqual(prezzi(s, a)[0].dove, { kind: 'articolo', itemId: pid(s, '00210'), campo: 'listini' });
  // Cliente scritto a mano: un solo avviso per l'ordine.
  s = act(s, { type: 'order.create', order: { customer: 'Cliente a mano PROVA', delivery: 'ritira', lines: [{ lotId: lotId(s, '261205'), quantity: 3 }, { lotId: lotId(s, '261206'), quantity: 2 }] } });
  const b = lastOrder(s);
  assert.deepEqual(prezzi(s, b).map(m => m.testo), ['Manca il prezzo: Cliente a mano PROVA non è in anagrafica, l’ordine è senza listino (prezzo mancante, non blocca)']);
  assert.ok(tsMancanze(s, [a, b]).every(m => /^(Manca|Da rifare)/.test(m.testo)), 'i testi cominciano con «Manca» o «Da rifare»');
  // Non blocca: pronto, passato a TeamSystem, numero salvato.
  for (const id of [a, b]) s = act(s, { type: 'order.prepare', orderId: id });
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a], kind: 'FA' }, { orderIds: [b], kind: 'FA' }] });
  s = act(s, { type: 'ts.issue', entries: [{ ref: order(s, a).ts!.ref, number: '501', date: '2026-12-11' }, { ref: order(s, b).ts!.ref, number: '502', date: '2026-12-11' }], source: 'mano' });
  assert.deepEqual([order(s, a).status, order(s, b).status], ['dispatched', 'dispatched'], 'documento e scarico come senza l’avviso');
  check(s);
});

test('«prezzo mancante»: mai con il catalogo senza prezzi, mai per il laboratorio, mai con tutti i prezzi', () => {
  // Catalogo senza nessun prezzo (listino mai importato): nessun avviso, sarebbe su ogni ordine.
  let plain = act(base(), { type: 'carichi.update', settings: { tsPriceEnabled: true } }); plain = newOrder(plain, '8101', [['261204', 5]]);
  assert.deepEqual(prezzi(plain, lastOrder(plain)), []);
  // Tutti gli articoli con il prezzo: nessun avviso.
  let s = priced(); s = newOrder(s, '8101', [['261204', 5], ['261206', 5]]);
  const full = lastOrder(s);
  assert.deepEqual(prezzi(s, full), []);
  // Laboratorio: lo stato arriva senza prezzi; la stessa situazione con il prezzo mancante non dà avvisi.
  s = newOrder(s, '8102', [['261207', 5]]); const missing = lastOrder(s);
  assert.equal(prezzi(s, missing).length, 1);
  const lab = stripPrices(s);
  assert.deepEqual(prezzi(lab, missing), []);
  assert.deepEqual(tsMancanzeDiOrdine(lab)(order(lab, missing)).filter(m => m.key.startsWith('prezzo:')), []);
  // Stesso risultato dalla funzione per scheda (elenco degli ordini).
  assert.deepEqual(tsMancanzeDiOrdine(s)(order(s, missing)).filter(m => m.key.startsWith('prezzo:')).map(m => m.key), [`prezzo:${missing}:${pid(s, '00210')}`]);
});
