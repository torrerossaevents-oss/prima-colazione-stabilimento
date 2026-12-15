/**
 * Percorso dell'ordine in 6 passi (lib/order-flow.ts) e mancanze per TeamSystem (lib/ts-mancanze.ts): calcoli puri, lo
 * stato del documento viene solo da tsState (nessuno stato nuovo). Ordine del percorso (sentenza e CARICHI.md:55):
 * scheda TeamSystem → numero del documento → partenza. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { State } from '../lib/domain.ts';
import { FLOW_STEPS, orderFlow } from '../lib/order-flow.ts';
import { tsMancanze } from '../lib/ts-mancanze.ts';
import { farNumberText } from '../lib/ts-flow.ts';
import { trialVat } from '../lib/trial.ts';
import { act, base, customer, dispatch, emitted, lastOrder, lotId, newOrder, order, prepare, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const flow = (s: State, id: string) => orderFlow(s, order(s, id));

/** Cliente 8101 completo: codice, partita IVA, sede legale; con le impostazioni «codici uguali a TeamSystem». */
function complete(s: State): State {
  const c = customer(s, '8101');
  s = act(s, { type: 'customer.update', customerId: c.id, customer: { code: '8101', name: 'Market PROVA Bianchi', delivery: 'noi', vatNumber: trialVat('9000000077'), legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM', addresses: c.addresses.map(a => ({ id: a.id, ...(a.label ? { label: a.label } : {}), address: a.address })) } });
  return act(s, { type: 'carichi.update', settings: { tsCustomerCode: true } });
}

test('i 6 passi: Ordine, Pedane, Carico confermato, TeamSystem, Numero, Partito (F8a)', () => {
  assert.deepEqual(FLOW_STEPS, ['Ordine', 'Pedane', 'Carico confermato', 'TeamSystem', 'Numero', 'Partito']);
});

test('prenotato: passo «Pronto», pulsante «Conferma il carico»', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  assert.deepEqual(flow(s, a), { steps: ['done', 'done', 'current', 'todo', 'todo', 'todo'], current: 2, primary: 'prepare', label: 'Conferma il carico', waitsAdmin: false });
});

test('pedane da rifare prima del pronto: passo «Pedane» con l’avviso, pulsante «Rifai le pedane»', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = structuredClone(s);
  order(s, a).pallets = [{ items: [{ productId: s.products.find(p => p.code === '00123')!.id, cartons: 99 }] }];
  const f = flow(s, a);
  assert.deepEqual(f.steps, ['done', 'warn', 'current', 'todo', 'todo', 'todo']);
  assert.equal(f.primary, 'pallets'); assert.equal(f.label, 'Rifai le pedane'); assert.equal(f.current, 2);
});

test('in attesa di produzione: niente pulsante principale', () => {
  let s = base();
  s = act(s, { type: 'order.create', order: { customerId: customer(s, '8103').id, delivery: 'ritira', waitAll: true, lines: [{ productId: s.products.find(p => p.code === '00210')!.id, quantity: 500 }] } });
  const f = flow(s, lastOrder(s));
  assert.equal(f.primary, 'none'); assert.equal(f.label, 'In attesa di produzione'); assert.equal(f.steps[2], 'current');
});

test('pronto senza documento: passo «TeamSystem», «Apri la scheda TeamSystem», tocca all’amministrazione', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s); s = prepare(s, a);
  assert.deepEqual(flow(s, a), { steps: ['done', 'done', 'done', 'current', 'todo', 'todo'], current: 3, primary: 'ts', label: 'Apri la scheda TeamSystem', waitsAdmin: true });
});

test('passato a TeamSystem: passo «Numero», «Salva il numero»', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s); s = prepare(s, a); s = send(s, [a]);
  assert.deepEqual(flow(s, a), { steps: ['done', 'done', 'done', 'done', 'current', 'todo'], current: 4, primary: 'tsNumber', label: 'Salva il numero', waitsAdmin: true });
});

test('documento emesso: passo «Partito», «Registra la partenza»; mai prima', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s); s = emitted(s, [a], '128');
  // F8a: carico confermato senza mezzo nelle pedane, lo scarico al numero si è fermato: «Partito» fermo con il motivo.
  assert.deepEqual(flow(s, a), { steps: ['done', 'done', 'done', 'done', 'done', 'stopped'], current: 5, primary: 'dispatch', label: 'Registra la partenza', waitsAdmin: false, stopped: 'Manca il mezzo nelle pedane confermate: registra la partenza scegliendo il mezzo.' });
  // Pronto di prima (senza la conferma del carico): come prima.
  s = structuredClone(s); delete order(s, a).prepared!.confirm;
  assert.deepEqual(flow(s, a), { steps: ['done', 'done', 'done', 'done', 'done', 'current'], current: 5, primary: 'dispatch', label: 'Registra la partenza', waitsAdmin: false });
});

test('da rifare: senza numero torna alla scheda, con il numero chiede di nuovo il numero', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 20], ['261206', 10]]); const a = lastOrder(s);
  s = prepare(s, a); s = send(s, [a]);
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Cartone rotto (prova)' });
  s = act(s, { type: 'order.prepare', orderId: a, lines: [{ lotId: lotId(s, '261204'), quantity: 20 }, { lotId: lotId(s, '261206'), quantity: 9, reason: 'mancano' }] });
  assert.equal(flow(s, a).primary, 'ts'); assert.equal(flow(s, a).current, 3);
  let t = base(); t = newOrder(t, '8101', [['261204', 20], ['261206', 10]]); const b = lastOrder(t); t = emitted(t, [b], '128');
  t = act(t, { type: 'order.unprepare', orderId: b, reason: 'Cartone rotto (prova)' });
  t = act(t, { type: 'order.prepare', orderId: b, lines: [{ lotId: lotId(t, '261204'), quantity: 20 }, { lotId: lotId(t, '261206'), quantity: 9, reason: 'mancano' }] });
  const f = flow(t, b);
  assert.equal(f.primary, 'tsNumber'); assert.equal(f.label, 'Salva il numero'); assert.equal(f.current, 4); assert.equal(f.waitsAdmin, true);
});

test('residuo dopo una partenza parziale: come un prenotato; partito: tutto fatto; annullato: fermo', () => {
  let s = base(); s = newOrder(s, '8101', [['261204', 20], ['261206', 10]]); const a = lastOrder(s);
  s = emitted(s, [a], '128');
  s = dispatch(s, a, { quantities: [{ lotId: lotId(s, '261204'), quantity: 20 }], note: 'Il resto domani (prova)' });
  assert.equal(order(s, a).status, 'partial');
  assert.equal(flow(s, a).primary, 'prepare'); assert.equal(flow(s, a).current, 2);
  let t = base(); t = newOrder(t, '8102', [['261207', 5]]); const b = lastOrder(t); t = emitted(t, [b], '129'); t = dispatch(t, b);
  assert.deepEqual(flow(t, b), { steps: ['done', 'done', 'done', 'done', 'done', 'done'], current: -1, primary: 'none', label: 'Partito', waitsAdmin: false });
  t = newOrder(t, '8102', [['261207', 5]]); const c = lastOrder(t); t = act(t, { type: 'order.cancel', orderId: c });
  assert.deepEqual(flow(t, c), { steps: ['done', 'stopped', 'stopped', 'stopped', 'stopped', 'stopped'], current: -1, primary: 'none', label: 'Annullato', waitsAdmin: false });
  s = act(s, { type: 'order.cancel', orderId: a });
  assert.equal(flow(s, a).label, 'Chiuso: residuo annullato'); assert.ok(flow(s, a).steps.every(x => x === 'done'));
});

/* ----- Mancanze ----- */

const keys = (m: ReturnType<typeof tsMancanze>) => m.map(x => x.key);

test('mancanze: cliente completo, mezzo nel piano, impostazioni a posto → niente', () => {
  let s = complete(base()); s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = act(s, { type: 'load.plan', day: TODAY, entries: [{ orderId: a, vehicleId: vehicleId(s, 'Furgone PROVA 1'), stop: 1 }] });
  s = prepare(s, a);
  assert.deepEqual(tsMancanze(s, [a]), []);
});

test('mancanze del cliente: partita IVA e codice fiscale, sede legale, codice cliente; ognuna porta al suo campo', () => {
  let s = base(); s = act(s, { type: 'carichi.update', settings: { tsCustomerCode: true } });
  s = newOrder(s, '8103', [['261207', 5]]); const r = lastOrder(s);
  const c = customer(s, '8103');
  const m = tsMancanze(s, [r]);
  const iva = m.find(x => x.dove.kind === 'cliente' && x.dove.campo === 'vatNumber')!;
  assert.equal(iva.testo, 'Manca la partita IVA o il codice fiscale di Forno PROVA Verdi');
  assert.deepEqual(iva.dove, { kind: 'cliente', customerId: c.id, campo: 'vatNumber' });
  const sede = m.find(x => x.dove.kind === 'cliente' && x.dove.campo === 'legalAddress')!;
  assert.equal(sede.testo, 'Manca nella sede legale di Forno PROVA Verdi: indirizzo, CAP, comune, provincia');
  // Codice vuoto: dati inventati scritti direttamente nello stato (l'anagrafica non lo permette).
  const t = structuredClone(s); t.customers!.find(x => x.id === c.id)!.code = ' ';
  const code = tsMancanze(t, [r]).find(x => x.dove.kind === 'cliente' && x.dove.campo === 'code')!;
  assert.equal(code.testo, 'Manca il codice cliente TeamSystem di Forno PROVA Verdi');
  assert.ok(m.every(x => /^(Manca|Da rifare)/.test(x.testo)), 'i testi cominciano con «Manca» o «Da rifare»');
});

test('mancanze: cliente non in anagrafica apre un cliente nuovo', () => {
  let s = complete(base());
  s = act(s, { type: 'order.create', order: { customer: 'Pasticceria PROVA Libera', delivery: 'ritira', lines: [{ lotId: lotId(s, '261207'), quantity: 5 }] } });
  const m = tsMancanze(s, [lastOrder(s)]);
  assert.deepEqual(m, [{ key: 'cliente-nuovo:pasticceria prova libera', testo: 'Manca Pasticceria PROVA Libera in anagrafica', dove: { kind: 'cliente', campo: 'code' } }]);
});

test('mancanze della consegna: indirizzo e mezzo nel piano di carico', () => {
  let s = complete(base()); s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  // Collaudo dell'unione, difetto 2 (decisione 1 del capo-squadra): con un mezzo valido e uno con l'ATP scaduto si propone
  // quello valido e il mezzo non manca; con due mezzi validi senza piano manca.
  assert.deepEqual(tsMancanze(s, [a], TODAY), []);
  s = structuredClone(s); s.vehicles!.find(v => v.name === 'Furgone PROVA 2')!.atpExpiry = '2027-03';
  const m = tsMancanze(s, [a], TODAY);
  assert.deepEqual(m, [{ key: `mezzo:${a}`, testo: 'Manca il mezzo nel piano di carico di Market PROVA Bianchi', dove: { kind: 'mezzo', orderId: a } }]);
  const t = structuredClone(s); delete order(t, a).deliveryAddress;
  const addr = tsMancanze(t, [a]).find(x => x.dove.kind === 'cliente')!;
  assert.equal(addr.testo, 'Manca l’indirizzo di consegna di Market PROVA Bianchi');
  assert.deepEqual(addr.dove, { kind: 'cliente', customerId: customer(s, '8101').id, campo: 'addresses' });
});

test('mancanze: pedane da rifare, lotto senza TMC, articolo senza codice', () => {
  let s = complete(base()); s = newOrder(s, '8103', [['261207', 5]]); const r = lastOrder(s);
  s = structuredClone(s);
  const p = s.products.find(x => x.code === '00210')!;
  order(s, r).pallets = [{ items: [{ productId: p.id, cartons: 99 }] }];
  s.lots.find(l => l.code === '261207')!.expiry = '';
  p.code = '';
  const m = tsMancanze(s, [r]);
  assert.deepEqual(m.find(x => x.dove.kind === 'pedane'), { key: `pedane:${r}`, testo: 'Da rifare: le pedane di Forno PROVA Verdi', dove: { kind: 'pedane', orderId: r } });
  assert.deepEqual(m.find(x => x.dove.kind === 'lotto'), { key: 'lotto:261207', testo: 'Manca il TMC del lotto 261207', dove: { kind: 'lotto', lotCode: '261207' } });
  assert.deepEqual(m.find(x => x.dove.kind === 'articolo'), { key: `articolo:${p.id}`, testo: 'Manca il codice dell’articolo Plumcake PROVA', dove: { kind: 'articolo', itemId: p.id, campo: 'code' } });
});

test('mancanze: senza «codici dei clienti uguali a TeamSystem» lo dice una volta sola, anche con più ordini', () => {
  let s = complete(base()); s = act(s, { type: 'carichi.update', settings: { tsCustomerCode: false } });
  s = newOrder(s, '8103', [['261207', 5]]); const r = lastOrder(s);
  s = newOrder(s, '8101', [['261204', 5]]); const a = lastOrder(s);
  const m = tsMancanze(s, [r, a]);
  const imp = m.filter(x => x.dove.kind === 'impostazioni');
  assert.deepEqual(imp, [{ key: 'impostazioni:tsCustomerCode', testo: 'Manca la conferma che i codici dei clienti sono quelli di TeamSystem', dove: { kind: 'impostazioni', campo: 'tsCustomerCode' } }]);
  assert.equal(new Set(keys(m)).size, m.length, 'nessun doppione');
});

test('mezzo: con un solo mezzo attivo si propone da solo e non manca; ATP scaduto o senza scadenza è una mancanza (14/12)', () => {
  let s = complete(base()); s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  // Collaudo dell'unione, difetto 2: il secondo mezzo ha l'ATP scaduto, quindi si propone il primo (decisione 1).
  assert.ok(!keys(tsMancanze(s, [a], TODAY)).some(k => k.startsWith('mezzo:') || k.startsWith('atp:')), 'un solo mezzo attivo con l’ATP valido: si propone');
  { const t = structuredClone(s); t.vehicles!.find(v => v.name === 'Furgone PROVA 2')!.atpExpiry = '2027-03';
    assert.ok(keys(tsMancanze(t, [a], TODAY)).includes(`mezzo:${a}`), 'con due mezzi attivi validi e senza piano manca'); }
  s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, 'Furgone PROVA 2'), active: false });
  assert.ok(!keys(tsMancanze(s, [a], TODAY)).some(k => k.startsWith('mezzo:') || k.startsWith('atp:')), 'un solo mezzo, ATP valido: niente');
  // Lo stesso mezzo con l'ATP scaduto (dati di prova scritti nello stato): la mancanza porta al mezzo in Configurazione.
  const t = structuredClone(s); t.vehicles!.find(v => v.name === 'Furgone PROVA 1')!.atpExpiry = '2026-11';
  const atp = tsMancanze(t, [a], TODAY).find(x => x.key.startsWith('atp:'))!;
  assert.equal(atp.testo, 'Manca l’ATP valido del mezzo Furgone PROVA 1: scaduto il 30/11/2026, così non parte');
  assert.deepEqual(atp.dove, { kind: 'atp', vehicleName: 'Furgone PROVA 1' });
  delete t.vehicles!.find(v => v.name === 'Furgone PROVA 1')!.atpExpiry;
  assert.match(tsMancanze(t, [a], TODAY).find(x => x.key.startsWith('atp:'))!.testo, /^Manca la scadenza dell’ATP del mezzo Furgone PROVA 1/);
  assert.ok(!keys(tsMancanze(t, [a])).some(k => k.startsWith('atp:')), 'senza il giorno di oggi l’ATP non si controlla');
});

test('numero lontano dall’ultimo dello stesso tipo e anno: avviso oltre 10, niente con il primo numero o per un altro anno', () => {
  const index = { 'D|2026': ['126', '128'], 'F|2026': ['40'] };
  assert.equal(farNumberText(index, 'DDT', '2026-12-14', '1280'), 'Attenzione: l’ultimo DDT salvato del 2026 è il 128. Controlla che 1280 sia giusto.');
  assert.equal(farNumberText(index, 'DDT', '2026-12-14', '129'), '');
  // Correzione giro 1: la soglia scende da 50 a 10 (DDT 12 dopo 1 senza avviso nella simulazione breve).
  assert.equal(farNumberText(index, 'DDT', '2026-12-14', '138'), '', '10 di distanza va ancora bene');
  assert.equal(farNumberText(index, 'DDT', '2026-12-14', '139'), 'Attenzione: l’ultimo DDT salvato del 2026 è il 128. Controlla che 139 sia giusto.');
  assert.equal(farNumberText({ 'D|2026': ['1'] }, 'DDT', '2026-12-14', '12'), 'Attenzione: l’ultimo DDT salvato del 2026 è il 1. Controlla che 12 sia giusto.', 'il caso della simulazione: 12 al posto di 2');
  assert.equal(farNumberText(index, 'FA', '2026-12-14', '9999'), 'Attenzione: l’ultimo numero di fattura salvato del 2026 è il 40. Controlla che 9999 sia giusto.');
  assert.equal(farNumberText(index, 'DDT', '2027-01-02', '1'), '', 'anno nuovo: si riparte');
  assert.equal(farNumberText(undefined, 'DDT', '2026-12-14', '500'), '');
  assert.equal(farNumberText(index, 'DDT', '2026-12-14', 'A/12'), '', 'numeri con lettere: niente confronto');
});
