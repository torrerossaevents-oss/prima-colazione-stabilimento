/**
 * «Prezzo mancante» solo con l'interruttore «Prezzo a TeamSystem» acceso e solo per gli ordini creati dopo
 * l'accensione (revisione del reparto del 17/12/2026, difetto 2 della PR #86). Prima bastava un prezzo nel catalogo,
 * anche nei vecchi campi dei listini (LEGACY_PRICE_FIELDS): appena pubblicato, l'avviso compariva su tutti gli
 * ordini aperti creati con la versione di prima, che il prezzo congelato non l'hanno.
 *
 * Tabella entrata → uscita (avviso «prezzo mancante» nelle mancanze TeamSystem e frase nello storico dell'ordine):
 * | ordine                                        | interruttore | avviso |
 * | creato con la versione di prima (vecchi campi) | acceso dopo  | no     |
 * | nuovo                                          | spento       | no     |
 * | nuovo, articolo con il prezzo                  | acceso       | no     |
 * | nuovo, articolo senza prezzo                   | acceso       | sì     |
 * | nuovo, cliente scritto a mano                  | acceso       | sì     |
 * | creato acceso, poi interruttore spento         | spento       | no     |
 * Non cambiano: le altre mancanze (cliente, TMC, conferma…) sono le stesse con l'interruttore acceso o spento.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LEGACY_PRICE_FIELDS, type State } from '../lib/domain.ts';
import { tsMancanze } from '../lib/ts-mancanze.ts';
import { act, base, check, lastOrder, lotId, newOrder } from './helpers/carichi-prova.ts';

const T0 = '2026-12-11T08:00:00.000Z'; // prima dell'accensione
const T1 = '2026-12-11T09:00:00.000Z'; // accensione
const T2 = '2026-12-11T10:00:00.000Z'; // dopo
const pid = (s: State, code: string) => s.products.find(p => p.code === code)!.id;
const prezzi = (s: State, o: string) => tsMancanze(s, [o]).filter(m => m.key.startsWith('prezzo:')).map(m => m.testo);
const altre = (s: State, o: string) => tsMancanze(s, [o]).filter(m => !m.key.startsWith('prezzo:')).map(m => m.key);
const storico = (s: State) => s.audit.at(-1)!.detail;
const interruttore = (s: State, on: boolean, now: string) => act(s, { type: 'carichi.update', settings: { tsPriceEnabled: on } }, now);

/** Listino 5 (il predefinito): 00123 con il prezzo, 00210 senza. Più un vecchio campo, come nei cataloghi di prima. */
function catalogo(): State {
  let s = base();
  // Listino spento di base (flusso-g5): catalog.prices si accetta solo acceso; poi si rispegne, così l'interruttore
  // parte spento come nella tabella qui sopra (unione 17/12).
  s = interruttore(s, true, T0);
  s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-10', rows: [{ productId: pid(s, '00123'), lists: { '5': 3.217 }, vatRate: 10, tsUnit: 'CR' }] }, T0);
  s = interruttore(s, false, T0);
  const p = s.products.find(x => x.code === '00124')!; (p as unknown as Record<string, number>)[Object.keys(LEGACY_PRICE_FIELDS)[0]] = 1.2;
  return s;
}

test('ordine creato con la versione di prima: nessun «prezzo mancante», neanche ad interruttore acceso', () => {
  let s = catalogo();
  s = newOrder(s, '8103', [['261207', 5]], {}, T0); const vecchio = lastOrder(s);
  // Come un ordine di main: niente prezzo congelato.
  const o = s.orders.find(x => x.id === vecchio)!; delete o.prices; delete o.priceDate;
  const prima = altre(s, vecchio);
  assert.deepEqual(prezzi(s, vecchio), [], 'interruttore spento');
  s = interruttore(s, true, T1);
  assert.deepEqual(prezzi(s, vecchio), [], 'acceso dopo la creazione: l’ordine non è del congelamento');
  assert.deepEqual(altre(s, vecchio), prima, 'le altre mancanze non cambiano');
  check(s);
});

test('ordine nuovo a interruttore spento: nessun avviso, né nelle mancanze né nello storico', () => {
  let s = catalogo();
  s = newOrder(s, '8103', [['261207', 5]], {}, T2); const id = lastOrder(s);
  assert.doesNotMatch(storico(s), /Prezzo mancante/);
  assert.deepEqual(prezzi(s, id), []);
  s = act(s, { type: 'order.create', order: { customer: 'Cliente a mano PROVA', delivery: 'ritira', lines: [{ lotId: lotId(s, '261205'), quantity: 3 }] } }, T2);
  assert.doesNotMatch(storico(s), /Prezzo mancante/);
  assert.deepEqual(prezzi(s, lastOrder(s)), []);
  check(s);
});

test('ordine nuovo a interruttore acceso: avviso solo dove manca il prezzo', () => {
  let s = interruttore(catalogo(), true, T1);
  s = newOrder(s, '8101', [['261204', 5]], {}, T2); const conPrezzo = lastOrder(s);
  assert.doesNotMatch(storico(s), /Prezzo mancante/);
  assert.deepEqual(prezzi(s, conPrezzo), []);
  s = newOrder(s, '8103', [['261207', 5]], {}, T2); const senza = lastOrder(s);
  assert.match(storico(s), /Prezzo mancante per: 00210/);
  assert.deepEqual(prezzi(s, senza), ['Manca il prezzo di 00210 per Forno PROVA Verdi (prezzo mancante, non blocca)']);
  s = act(s, { type: 'order.create', order: { customer: 'Cliente a mano PROVA', delivery: 'ritira', lines: [{ lotId: lotId(s, '261205'), quantity: 3 }] } }, T2);
  assert.match(storico(s), /Prezzo mancante: cliente non in anagrafica/);
  assert.equal(prezzi(s, lastOrder(s)).length, 1);
  // Spento di nuovo: l'avviso sparisce, le altre mancanze restano le stesse.
  const prima = altre(s, senza);
  s = interruttore(s, false, T2);
  assert.deepEqual(prezzi(s, senza), []);
  assert.deepEqual(altre(s, senza), prima);
  assert.equal(s.carichi?.tsPriceSince, undefined, 'spento: niente data di accensione, come main');
  check(s);
});

test('accensione: la data resta quella della prima accensione finché non si spegne', () => {
  let s = interruttore(catalogo(), true, T1);
  assert.equal(s.carichi?.tsPriceSince, T1);
  s = act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true, carryEnabled: false } }, T2);
  assert.equal(s.carichi?.tsPriceSince, T1, 'salvare di nuovo le impostazioni non sposta la data');
  check(s);
});
