/**
 * Modalità prova: un archivio di esempio costruito nel browser con le stesse regole del
 * gestionale (applyAction). Nulla viene inviato al server; tutti gli articoli contengono
 * «PROVA» nel nome. Copre una settimana: lavorazioni ripetute nello stesso giorno, scarti,
 * carichi espliciti a magazzino, consumi, un ordine consegnato e uno da preparare, una
 * lavorazione aperta oggi da far avanzare con il contatore simulato.
 */
import { addDays, applyAction, initialState, romeDayStart, taxCodeCheckChar, todayRome, upgradeState, validateState, type Action, type CustomerInput, type ProductInput, type State, type VehicleInput } from './domain.ts';
import { isSunday, italianHoliday } from './calendar.ts';

/** EAN-13 di prova (prefisso 200, uso interno) con cifra di controllo calcolata. */
function trialEan(n: number): string {
  const body = '200' + String(n).padStart(9, '0');
  const sum = [...body].reverse().reduce((t, d, i) => t + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return body + ((10 - sum % 10) % 10);
}

/** Partita IVA di prova (inventata) con la cifra di controllo calcolata. */
export function trialVat(body10: string): string {
  const sum = [...body10].reduce((t, c, i) => { let d = Number(c); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } return t + d; }, 0);
  return body10 + ((10 - sum % 10) % 10);
}
/** Codice fiscale di prova (persona inventata) con il carattere di controllo calcolato. */
export function trialTaxCode(first15: string): string { return first15 + taxCodeCheckChar(first15); }

/** Clienti di esempio: inventati, con «PROVA» nel nome; P.IVA e codice fiscale calcolati, non di aziende vere. 9001 e 9003 completi, 9002 «da completare» (senza codice fiscale), 9004 disattivato. */
const customers: CustomerInput[] = [
  { code: '9001', secondaryCode: '1', name: 'Bar Centrale PROVA', vatNumber: trialVat('9000000001'), taxCode: trialVat('9000000001'), legalAddress: 'Via di Prova 1', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', delivery: 'noi', addresses: [{ label: 'Bancone', address: 'Via Roma 1 (prova)' }], phone: '+39 000 0000001', email: 'bar.centrale@prova.invalid', deliveryWindow: '07:00-09:00' },
  { code: '9002', secondaryCode: '1', name: 'Pasticceria Sole PROVA', vatNumber: trialVat('9000000002'), legalAddress: 'Viale Esempio 22', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', delivery: 'noi', addresses: [{ address: 'Piazza Garibaldi 3 (prova)' }, { label: 'Laboratorio', address: 'Via del Forno 8 (prova)' }], gdo: true, minResidualPercent: 70, deliveryWindow: '06:00-08:00' },
  { code: '9003', name: 'Ditta individuale PROVA Mario Esempio', vatNumber: trialVat('9000000003'), taxCode: trialTaxCode('PRVMRA80A01H501'), legalAddress: 'Vicolo Inventato 5', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', delivery: 'ritira', note: 'Ritira il martedì (prova).' },
  { code: '9004', name: 'Rivendita Chiusa PROVA', vatNumber: trialVat('9000000004'), delivery: 'noi', note: 'Cliente di prova disattivato.' },
];

/** Aggiunge i clienti di esempio (anche a una prova salvata prima dell'anagrafica, lo stesso giorno). */
export function addTrialCustomers(input: State, when: string, id: () => string = () => 'prova-cli-' + crypto.randomUUID().slice(0, 8)): State {
  let state = input;
  const at = (k: number) => new Date(Date.parse(when) + k * 1000).toISOString();
  customers.forEach((customer, i) => { state = applyAction(state, { type: 'customer.add', customer }, { now: at(i), id, actor: TRIAL_ACTOR }); });
  return applyAction(state, { type: 'customer.active', customerId: state.customers!.find(c => c.code === '9004')!.id, active: false }, { now: at(customers.length), id, actor: TRIAL_ACTOR });
}

/** Mezzi di esempio (carichi, dal 11/12/2026): targhe inventate; il secondo ha l'ATP in scadenza, per vedere l'avviso. */
export function addTrialVehicles(input: State, when: string, id: () => string = () => 'prova-mez-' + crypto.randomUUID().slice(0, 8)): State {
  let state = input;
  const at = (k: number) => new Date(Date.parse(when) + k * 1000).toISOString();
  const month = (days: number) => addDays(todayRome(when), days).slice(0, 7);
  const vehicles: VehicleInput[] = [
    { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 8, atpClass: 'FRC', atpNumber: 'ATP-PROVA-1', atpExpiry: month(540) },
    { name: 'Furgone PROVA 2', plate: 'PROVA02', slots: 6, atpClass: 'FRC', atpNumber: 'ATP-PROVA-2', atpExpiry: month(20) },
  ];
  vehicles.forEach((vehicle, i) => { state = applyAction(state, { type: 'vehicle.add', vehicle }, { now: at(i), id, actor: TRIAL_ACTOR }); });
  return state;
}

export const TRIAL_STORAGE_KEY = 'prima-colazione-prova-v1';
export const TRIAL_ACTOR = 'modalità prova';

const products: ProductInput[] = ([
  ['00123', 'Cornetto vuoto PROVA 50 x 45 g', 'Croissanteria', 'finished', 'CRT', 40],
  ['00124', 'Cornetto albicocca PROVA 50 x 80 g', 'Croissanteria', 'finished', 'CRT', 30],
  ['00131', 'Treccia uvetta PROVA 40 x 90 g', 'Lievitati', 'finished', 'CRT', 20],
  ['00210', 'Plumcake yogurt PROVA 30 x 33 g', 'Merendine', 'finished', 'CRT', 25],
  ['00215', 'Saccottino cioccolato PROVA 60 x 50 g', 'Merendine', 'finished', 'CRT', 15],
  ['MP-FAR0', 'Farina tipo 0 PROVA sacco 25 kg', 'Materie prime', 'raw', 'sacchi', 20],
  ['MP-BUR', 'Burro PROVA blocco 10 kg', 'Materie prime', 'raw', 'blocchi', 5],
  ['IM-CRT40', 'Cartone ondulato PROVA 40x30', 'Imballaggi', 'packaging', 'pezzi', 500],
] as const).map(([code, name, category, kind, unit, minStock], i) => ({
  code, name, category, kind, unit, unitsPerBox: 1, minStock,
  // Pedana diversa dalla regola di base (9 × 6), per vedere il calcolo delle pedane (carichi, dal 11/12/2026).
  ...(code === '00131' ? { cartonsPerLayer: 8, layersPerPallet: 5 } : {}),
  // Finished goods carry the label data, as on the real carton label (pieces, weight, 12 months).
  ...(kind === 'finished' ? { ean: trialEan(i + 1), piecesPerCarton: [50, 50, 40, 30, 60][i], pieceWeightG: [45, 80, 90, 33, 50][i], shelfLifeMonths: 12, labelDescription: 'Prodotto da forno crudo congelato (PROVA)', ingredients: 'Ingredienti di esempio per la prova: farina di FRUMENTO, burro, zucchero, UOVA, lievito.', storage: 'Conservare a −18 °C. Prodotto di prova: non è un’etichetta reale.' } : {}),
}));

/** [codice, inizio in minuti dalla mezzanotte, conteggi successivi, fine] */
type Run = [code: string, start: number, counts: number[], end: number];
const plans: Run[][] = [
  [['00123', 390, [22, 20, 18], 560], ['00210', 600, [30, 26], 720], ['00123', 780, [16, 14], 900]],
  [['00124', 380, [18, 16], 520], ['00131', 560, [12, 14, 10], 700]],
  [['00215', 400, [20, 22], 540], ['00123', 570, [25, 21, 19], 740], ['00210', 760, [28], 850]],
];
const operators = ['Operatore PROVA A', 'Operatore PROVA B'];

/**
 * Ordini sparsi nel mese per il calendario (carichi, dal 11/12/2026): arrivano nei giorni della settimana di prova e si
 * consegnano da 2 giorni prima di oggi (in ritardo) a 23 giorni dopo; domeniche e feste passano al primo giorno
 * lavorativo (trialWorkday). Mezzo 1 o 2 = piano di carico su quel furgone; senza mezzo = data soltanto. Quantità piccole, per non togliere merce agli ordini di oggi.
 */
type CalendarOrder = [arrives: number, delivery: number, customer: string, lines: [code: string, quantity: number][], van?: 1 | 2];
const calendarOrders: CalendarOrder[] = [
  [0, 2, '9002', [['00123', 8], ['00215', 6]], 1],
  [1, 4, '9001', [['00210', 6]], 2],
  [1, 6, '9003', [['00131', 5]]],
  [2, 8, '9002', [['00124', 10], ['00131', 4]], 1],
  [2, -2, '9001', [['00123', 5]]],
  [3, 11, '9001', [['00215', 8]], 1],
  [4, 13, '9003', [['00210', 5], ['00123', 4]]],
  [4, 16, '9002', [['00123', 12]], 2],
  [5, 19, '9001', [['00124', 6]]],
  [5, 23, '9002', [['00131', 6], ['00215', 4]], 1],
];
/**
 * Giorno lavorativo per le consegne di prova: domeniche e feste italiane (italianHoliday) passano al primo giorno
 * lavorativo dopo. Una consegna in ritardo resta in ritardo: se andando avanti arriverebbe a oggi o dopo, va indietro.
 */
export function trialWorkday(day: string, today: string): string {
  const closed = (d: string) => isSunday(d) || Boolean(italianHoliday(d));
  let next = day; while (closed(next)) next = addDays(next, 1);
  if (day >= today || next < today) return next;
  let back = day; while (closed(back)) back = addDays(back, -1);
  return back;
}

export function buildTrialState(now: Date = new Date()): State {
  const today = todayRome(now);
  const nowMinutes = Math.floor((now.getTime() - Date.parse(romeDayStart(today))) / 60_000);
  // A fresh prefix per archive: identifiers never collide with those of a previous trial.
  const prefix = 'prova-' + crypto.randomUUID().slice(0, 6) + '-'; let n = 0; const id = () => prefix + String(++n).padStart(5, '0');
  let state = initialState();
  const at = (day: string, minutes: number) => new Date(Date.parse(romeDayStart(day)) + minutes * 60_000).toISOString();
  const run = (action: Action, when: string) => { state = applyAction(state, action, { now: when, id, actor: TRIAL_ACTOR }); };
  const pid = (code: string) => state.products.find(p => p.code === code)!.id;
  const lotOf = (code: string, quantity: number) => state.lots.find(l => l.productId === pid(code) && l.quantity - l.blocked >= quantity)!;

  const first = addDays(today, -6);
  run({ type: 'product.import', mode: 'skip', products }, at(first, 330));
  run({ type: 'settings.update', settings: { labelProducer: 'Stabilimento PROVA · indirizzo di esempio' } }, at(first, 331));
  state = addTrialCustomers(state, at(first, 332), id);
  state = addTrialVehicles(state, at(first, 333), id);
  // Saldo EPAL iniziale firmato del bar (carichi, dal 11/12/2026).
  const bar = state.customers!.find(c => c.code === '9001')!;
  run({ type: 'epal.adjust', customerId: bar.id, delta: 4, kind: 'iniziale', reason: 'Saldo iniziale di prova', responsible: 'Ufficio PROVA' }, at(first, 334));
  run({ type: 'lot.receive', lot: { productId: pid('MP-FAR0'), code: 'F-PROVA-1', expiry: addDays(first, 120), area: 'Magazzino secco', quantity: 34 } }, at(first, 335));
  run({ type: 'lot.receive', lot: { productId: pid('MP-BUR'), code: 'B-PROVA-1', expiry: addDays(first, 30), area: 'Cella frigo', quantity: 12 } }, at(first, 336));
  run({ type: 'lot.receive', lot: { productId: pid('IM-CRT40'), code: 'C-PROVA-1', expiry: '', area: 'Area spedizioni', quantity: 1800 } }, at(first, 337));
  run({ type: 'settings.update', settings: { productionArea: 'Cella frigo' } }, at(first, 338));

  const produce = (day: string, [code, start, counts, end]: Run, index: number, closeIt: boolean, scrap = 0) => {
    // Lot and expiry come from the production day (AAMMGG, +12 months), as on the label.
    run({ type: 'production.start', code, operator: operators[index % 2], ident: `PROVA-${index + 1}` }, at(day, start));
    const session = state.sessions.at(-1)!;
    const step = closeIt ? Math.max(1, Math.floor((end - start) / (counts.length + 1))) : 10;
    counts.forEach((cartons, k) => { const when = start + step * (k + 1); if (closeIt || day !== today || when <= nowMinutes) run({ type: 'production.count', sessionId: session.id, cartons }, at(day, when)); });
    if (!closeIt) return;
    // The close loads the good cartons (read − scrap) into the production area with an explicit move.
    run({ type: 'production.close', sessionId: session.id, ...(scrap ? { scrapCartons: scrap, note: 'Cartoni schiacciati in uscita (prova)' } : {}) }, at(day, end));
  };

  // L'ordine già partito (circa 3 giorni fa) cade in un giorno lavorativo: mai di domenica né in una festa (collaudo giro 1).
  const sentDay = trialWorkday(addDays(first, 3), today);
  const sentIndex = Math.min(5, Math.max(0, Math.round((Date.parse(sentDay) - Date.parse(first)) / 86_400_000)));
  for (let d = 0; d < 6; d++) {
    const day = addDays(first, d);
    run({ type: 'lot.consume', lotId: lotOf('MP-FAR0', 4).id, quantity: 4, reason: 'Impasti del giorno (prova)', responsible: operators[d % 2] }, at(day, 350));
    plans[d % plans.length].forEach((r, i) => produce(day, r, i, true, (d + i) % 4 === 1 ? 1 + (d % 2) : 0));
    if (d === sentIndex) {
      run({ type: 'order.create', order: { customerId: bar.id, delivery: 'noi', deliveryAddressId: bar.addresses[0].id, date: day, lines: [{ lotId: lotOf('00123', 30).id, quantity: 30 }, { lotId: lotOf('00210', 12).id, quantity: 12 }] } }, at(day, 930));
      const order = state.orders.at(-1)!;
      run({ type: 'order.prepare', orderId: order.id }, at(day, 960));
      // Flusso TeamSystem (Teo, 11/12/2026): passa, l'amministrazione emette, numero e data nel gestionale, poi la partenza.
      run({ type: 'ts.send', groups: [{ orderIds: [order.id], kind: 'DDT' }] }, at(day, 970));
      run({ type: 'ts.issue', entries: [{ ref: state.orders.find(o => o.id === order.id)!.ts!.ref, number: '101', date: day }], source: 'mano' }, at(day, 985));
      run({ type: 'order.dispatch', orderId: order.id, load: { pallets: 1, epalOut: 1, epalIn: 0, vehicleId: state.vehicles!.find(v => v.name === 'Furgone PROVA 1')!.id, driver: 'Autista PROVA A' } }, at(day, 1000));
    }
    if (d === 4) run({ type: 'epal.return', customerId: bar.id, quantity: 1 }, at(day, 990));
    if (d === 2) {
      const run0 = state.sessions.filter(x => x.day === day && x.status === 'closed')[0];
      if (run0) run({ type: 'production.adjust', sessionId: run0.id, delta: 2, reason: 'Due cartoni non letti dalla fotocellula (prova)', responsible: 'Ufficio PROVA' }, at(day, 1020));
    }
    // Ordine aperto di un cliente che ritira (a suo carico): niente indirizzo e niente data consigliata (facoltativa).
    if (d === 5) run({ type: 'order.create', order: { customerId: state.customers!.find(c => c.code === '9003')!.id, delivery: 'ritira', lines: [{ lotId: lotOf('00124', 10).id, quantity: 10 }] } }, at(day, 950));
    // Ordini del calendario arrivati oggi (giorno d), dopo le altre operazioni del giorno.
    calendarOrders.filter(([arrives]) => arrives === d).forEach(([, offset, code, lines, van], k) => {
      const customer = state.customers!.find(c => c.code === code)!;
      const date = trialWorkday(addDays(today, offset), today);
      run({ type: 'order.create', order: { customerId: customer.id, delivery: customer.delivery ?? 'noi', ...(customer.delivery === 'ritira' ? {} : { deliveryAddressId: customer.addresses[0].id }), date, waitAll: false, lines: lines.map(([c, quantity]) => ({ productId: pid(c), quantity })) } }, at(day, 1040 + k * 10));
      if (!van) return;
      const vehicle = state.vehicles!.find(v => v.name === `Furgone PROVA ${van}`)!;
      const stop = state.orders.filter(o => o.plan?.day === date && o.plan.vehicleId === vehicle.id).length + 1;
      run({ type: 'load.plan', day: date, entries: [{ orderId: state.orders.at(-1)!.id, vehicleId: vehicle.id, stop }] }, at(day, 1045 + k * 10));
    });
  }

  // Today: one closed run if the morning has passed, then an open one to advance with the simulated counter.
  if (nowMinutes >= 480) produce(today, ['00123', 360, [20, 18], 420], 0, true);
  const start = nowMinutes >= 480 ? Math.max(450, nowMinutes - 45) : Math.max(0, nowMinutes - 30);
  produce(today, ['00210', start, [12], nowMinutes + 60], nowMinutes >= 480 ? 1 : 0, false);

  // Carichi di oggi (dal 11/12/2026): due consegne sul Furgone PROVA 1, una pronta e passata a TeamSystem, non ancora emessa;
  // più un ritiro del cliente pronto e non ancora passato, così in prova la scheda «Da passare» non è vuota.
  // Orari fra l'inizio del giorno e adesso, mai nel futuro.
  const dayStart = Date.parse(romeDayStart(today));
  const recent = (k: number) => new Date(Math.max(dayStart, now.getTime() - (8 - k) * 1000)).toISOString();
  const sole = state.customers!.find(c => c.code === '9002')!;
  run({ type: 'order.create', order: { customerId: sole.id, delivery: 'noi', deliveryAddressId: sole.addresses[0].id, date: today, waitAll: false, customerRef: { number: '4500000123' }, lines: [{ productId: pid('00123'), quantity: 30 }, { productId: pid('00124'), quantity: 12 }] } }, recent(0));
  const soleOrder = state.orders.at(-1)!;
  run({ type: 'order.create', order: { customerId: bar.id, delivery: 'noi', deliveryAddressId: bar.addresses[0].id, date: today, waitAll: false, lines: [{ productId: pid('00210'), quantity: 10 }] } }, recent(1));
  const barOrder = state.orders.at(-1)!;
  const van = state.vehicles!.find(v => v.name === 'Furgone PROVA 1')!;
  run({ type: 'load.plan', day: today, entries: [{ orderId: soleOrder.id, vehicleId: van.id, stop: 1 }, { orderId: barOrder.id, vehicleId: van.id, stop: 2 }] }, recent(2));
  run({ type: 'order.prepare', orderId: soleOrder.id, pallets: 1 }, recent(3));
  run({ type: 'ts.send', groups: [{ orderIds: [soleOrder.id], kind: 'DDT' }] }, recent(4));
  run({ type: 'order.create', order: { customerId: state.customers!.find(c => c.code === '9003')!.id, delivery: 'ritira', date: today, waitAll: false, lines: [{ productId: pid('00215'), quantity: 6 }] } }, recent(5));
  run({ type: 'order.prepare', orderId: state.orders.at(-1)!.id, pallets: 1 }, recent(6));
  return state;
}

/** Files exported while the trial is open say so in their name (the page sets data-prova on <html>). */
export function trialFileName(name: string): string {
  return typeof document !== 'undefined' && document.documentElement?.dataset?.prova === '1' ? name.replace(/^prima-colazione-(?!PROVA-)/, 'prima-colazione-PROVA-') : name;
}

/** Reads the saved trial archive; unreadable, invalid or from a previous day → a fresh one (dates stay current). */
export function readTrialState(raw: string | null, now = new Date()): State {
  if (raw) {
    try {
      const state = upgradeState(JSON.parse(raw) as State); validateState(state);
      const last = state.audit.at(-1)?.at;
      // Una prova salvata con un catalogo di etichette (nomi veri dei modelli) si ricomincia da capo: in prova non si importa.
      const realLabels = (state.labels?.length ?? 0) > 0 || state.sessions.some(s => s.label);
      // Una prova salvata prima dell'anagrafica clienti riceve i clienti di esempio.
      if (last && todayRome(last) === todayRome(now) && !realLabels) {
        const withCustomers = state.customers?.length ? state : addTrialCustomers(state, now.toISOString());
        // Una prova salvata prima dei carichi riceve i mezzi di esempio.
        return withCustomers.vehicles?.length ? withCustomers : addTrialVehicles(withCustomers, new Date(now.getTime() + 10_000).toISOString());
      }
    } catch { /* rebuilt below */ }
  }
  return buildTrialState(now);
}
