/**
 * Stato PROVA pieno del flusso completo (pezzo F13, compatibilità), costruito solo con azioni: serve a
 * tests/compat-flusso.test.ts (applyAction in memoria) e alla prova del ritorno sul gestionale di prova
 * (lavori/flusso-completo/prova-ritorno.mjs, le stesse azioni mandate al server). `act` riceve l'azione e restituisce lo stato
 * dopo l'azione; `today` è il giorno dei documenti (AAAA-MM-GG, Roma). Articoli, lotti, clienti e mezzi come
 * tests/helpers/carichi-prova.ts (base), più listini, un cliente con listino 5 e i riporti accesi.
 * Dentro: ordine diviso in due uscite con due documenti e lo stesso mezzo; versione automatica da fixShippedLot (voce
 * «partito-diverso») e una correzione delle pedane; uscita «Parte più tardi» in cella; un riporto preso e uno in attesa;
 * prezzi congelati e un prezzo cambiato a mano; cartone rotto tenuto; altLot e keepLot; «da chiarire»; voce «annullato» per
 * documento; docWhere; scarico automatico (autoUnload spento alla fine, come si pubblica). Solo dati inventati con «PROVA».
 */
import type { Action, LoadPallet, State } from '../../lib/domain.ts';

export type CompatAct = (action: Action) => State | Promise<State>;
export const COMPAT_VEHICLE = 'Furgone PROVA 1';
export const COMPAT_CARRY_CUSTOMER = '8104';

const nextDay = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10); };

export async function buildCompatState(act: CompatAct, today: string): Promise<State> {
  let s = await act({ type: 'product.add', product: { code: '00123', name: 'Cornetto vuoto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const run = async (a: Action) => { s = await act(a); return s; };
  for (const [code, name] of [['00124', 'Cornetto albicocca PROVA'], ['00210', 'Plumcake PROVA']])
    await run({ type: 'product.add', product: { code, name, kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  const pid = (code: string) => s.products.find(p => p.code === code)!.id;
  const lotId = (code: string) => s.lots.find(l => l.code === code && !l.returnRef)!.id;
  const cid = (code: string) => s.customers!.find(c => c.code === code)!.id;
  const vid = (name: string) => s.vehicles!.find(v => v.name === name)!.id;
  const orderOf = (id: string) => s.orders.find(o => o.id === id)!;
  const last = () => s.orders.at(-1)!.id;
  await run({ type: 'settings.update', settings: { productionArea: 'Cella PROVA' } });
  for (const [code, lot, expiry, quantity] of [['00123', '261204', '2027-12-04', 200], ['00123', '261205', '2027-12-05', 100], ['00124', '261206', '2027-12-06', 100], ['00210', '261207', '2027-12-07', 100]] as const)
    await run({ type: 'lot.receive', lot: { productId: pid(code), code: lot, expiry, area: 'Cella PROVA', quantity } });
  await run({ type: 'customer.add', customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', addresses: [{ address: 'Via di Prova 9 (prova)' }], deliveryWindow: '07:00-09:00' } } as Action);
  await run({ type: 'customer.add', customer: { code: '8102', name: 'Bar PROVA Rossi', delivery: 'noi', addresses: [{ address: 'Piazza di Prova 1 (prova)' }], deliveryWindow: '06:00-07:00' } } as Action);
  await run({ type: 'customer.add', customer: { code: '8103', name: 'Forno PROVA Verdi', delivery: 'ritira', addresses: [] } } as Action);
  await run({ type: 'customer.add', customer: { code: COMPAT_CARRY_CUSTOMER, name: 'Bottega PROVA Neri', priceList: 5, delivery: 'ritira', addresses: [] } } as Action);
  await run({ type: 'vehicle.add', vehicle: { name: COMPAT_VEHICLE, plate: 'AB123CD', slots: 8, atpClass: 'FRC', atpExpiry: '2099-03' } });
  await run({ type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 2', plate: 'CD456EF', slots: 6, atpClass: 'FRC', atpExpiry: '2026-11' } });
  // Listini numerati sul catalogo; riporti accesi solo per costruire lo stato (nel gestionale vero restano spenti).
  // Listino spento di base (flusso-g5): catalog.prices, customer.prices e order.price si accettano solo acceso (unione 17/12).
  await run({ type: 'carichi.update', settings: { tsPriceEnabled: true } });
  await run({ type: 'catalog.prices', updatedAt: today, rows: [
    { productId: pid('00123'), lists: { '3': 2.4, '5': 2.6 }, vatRate: 10, tsUnit: 'CR' },
    { productId: pid('00124'), lists: { '5': 2.9 }, vatRate: 10, tsUnit: 'CR' },
    { productId: pid('00210'), lists: { '5': 3.1 }, vatRate: 10, tsUnit: 'CR' },
  ] } as Action);
  // Scarico automatico al numero: nel gestionale vero si pubblica spento (revisione #78, difetto 6), qui serve acceso per costruire lo stato.
  await run({ type: 'carichi.update', settings: { carryEnabled: true, autoUnload: true } });

  const newOrder = async (code: string, lines: [string, number][]) => {
    const c = s.customers!.find(x => x.code === code)!;
    await run({ type: 'order.create', order: { customerId: c.id, delivery: c.delivery ?? 'noi', ...(c.delivery === 'ritira' ? {} : { deliveryAddressId: c.addresses[0].id }), lines: lines.map(([lot, quantity]) => ({ lotId: lotId(lot), quantity })) } } as Action);
    return last();
  };
  const prepare = (orderId: string, extra: Record<string, unknown> = {}) => run({ type: 'order.prepare', orderId, ...extra } as Action);
  const send = (orderId: string, kind: 'DDT' | 'FA') => run({ type: 'ts.send', groups: [{ orderIds: [orderId], kind }] });
  const issue = (orderId: string, number: string) => run({ type: 'ts.issue', entries: [{ ref: orderOf(orderId).ts!.ref, number, date: today }], source: 'mano' });
  const pal = (k: LoadPallet['k'], ...rows: [string, number][]): LoadPallet => ({ k, r: rows.map(([code, q]) => [lotId(code), q]) });

  // 1. Ordine diviso: due uscite con due documenti e lo stesso mezzo (scarico automatico alla registrazione del numero).
  const a = await newOrder('8101', [['261204', 20], ['261206', 8]]);
  for (const [rows, number] of [[[['261204', 20]], '901'], [[['261206', 8]], '902']] as [[string, number][], string][]) {
    const ls = orderOf(a).lines.filter(l => l.quantity > l.shipped).map(l => { const code = s.lots.find(x => x.id === l.lotId)!.code; const q = rows.find(r => r[0] === code)?.[1] ?? 0; return { lotId: l.lotId, quantity: q, ...(q < l.quantity - l.shipped ? { reason: 'mezzo' } : {}) }; });
    await prepare(a, { lines: ls, load: { pallets: [{ k: 'mista', r: ls.filter(l => l.quantity > 0).map(l => [l.lotId, l.quantity]) }], vehicleId: vid(COMPAT_VEHICLE), epalOut: 1 } });
    await send(a, 'DDT'); await issue(a, number);
  }
  // 2. Versione automatica da fixShippedLot sull'uscita 1 (voce «partito-diverso»), poi una correzione delle pedane.
  await run({ type: 'order.fixShippedLot', orderId: a, n: 1, fromLotId: lotId('261204'), toLotId: lotId('261205'), quantity: 2, reason: 'Lotto letto male (prova)', responsible: 'Ufficio PROVA' });
  await run({ type: 'order.palletsFix', orderId: a, n: 1, load: { pallets: [pal('strati', ['261204', 18]), pal('strati', ['261205', 2])] }, reason: 'Due pedane (prova)' });

  // 3. Uscita «Parte più tardi» in cella (fattura accompagnatoria di chi ritira).
  const b = await newOrder('8103', [['261205', 10]]);
  await prepare(b); await send(b, 'FA'); await issue(b, '45');
  await run({ type: 'order.notLeft', orderId: b, n: 1, mode: 'later', day: nextDay(today), where: 'cella', reason: 'Ritiro rimandato (prova)' });

  // 4. Riporti: uno preso dal nuovo ordine dello stesso cliente, uno in attesa. Prezzi congelati e un prezzo cambiato a mano.
  const k = cid(COMPAT_CARRY_CUSTOMER);
  const create = async (qty: number) => { await run({ type: 'order.create', order: { customerId: k, delivery: 'ritira', waitAll: false, lines: [{ productId: pid('00210'), quantity: qty }], carry: { take: (s.carryovers ?? []).filter(x => x.customerId === k).map(x => x.id), keep: [], cancel: [] } } } as Action); return last(); };
  const c1 = await create(130);
  await run({ type: 'order.carry', orderId: c1, productId: pid('00210'), quantity: 30 });
  const c2 = await create(5);
  await run({ type: 'order.price', orderId: c2, productId: pid('00210'), unit: 2.95, reason: 'Prezzo concordato (prova)' } as Action);
  const c3 = await create(25);
  await run({ type: 'order.carry', orderId: c3, productId: pid('00210'), quantity: 20 });

  // 5. Cartone rotto tenuto, altLot con un cambio e «nessun cambio» (keepLot), una riga ancora segnata, «da chiarire».
  const d = await newOrder('8102', [['261204', 40]]);
  await prepare(d, { lines: [{ lotId: lotId('261204'), quantity: 39, reason: 'altro', note: 'cartone rotto' }], broken: [{ lotId: lotId('261204'), quantity: 1, later: true }] });
  const e = await newOrder('8103', [['261204', 6]]);
  await prepare(e, { lines: [{ lotId: lotId('261204'), quantity: 6, altLot: true }] });
  await run({ type: 'order.swapLot', orderId: e, fromLotId: lotId('261204'), toLotId: lotId('261205'), quantity: 2, reason: 'Preso il lotto davanti (prova)' });
  await run({ type: 'order.keepLot', orderId: e, lotId: lotId('261204') });
  const h = await newOrder('8102', [['261205', 2]]);
  await prepare(h, { lines: [{ lotId: lotId('261205'), quantity: 2, altLot: true }] });
  const f = await newOrder('8101', [['261206', 4]]);
  await run({ type: 'order.unclear', orderId: f, note: 'Cartoni illeggibili sul foglio (prova)' });

  // 6. Voce «annullato» per documento: emesso, pronto annullato (scarico a mano solo qui, così il pronto resta da annullare).
  await run({ type: 'carichi.update', settings: { autoUnload: false } });
  const g = await newOrder('8103', [['261206', 3]]);
  await prepare(g); await send(g, 'FA'); await issue(g, '46');
  await run({ type: 'order.unprepare', orderId: g, reason: 'Rifatto il foglio (prova)' });
  await run({ type: 'carichi.update', settings: { autoUnload: true } });

  // 7. docWhere: numero corretto senza «non è di questo ordine» (il 902 resta fra gli usati e sa dov'era).
  await run({ type: 'order.docFix', orderId: a, n: 2, doc: { kind: 'DDT', number: '903', date: today }, reason: 'Numeri scambiati (prova)', responsible: 'Ufficio PROVA' });
  // Riporti spenti alla fine, come nel gestionale vero: quello in attesa resta.
  return run({ type: 'carichi.update', settings: { carryEnabled: false, autoUnload: false } });
}
