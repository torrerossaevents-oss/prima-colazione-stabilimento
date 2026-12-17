/**
 * Riporto al prossimo ordine (PR F, pezzo F15, 14/12/2026). Fatti fissi di Teo: sceglie l'amministrazione quando arriva
 * l'ordine; la merce riportata esce dall'ordine e resta da parte per il cliente; entra da sola nel suo prossimo ordine
 * con prezzo e sconto di origine; nessuna nota sul documento. Si riporta solo la parte «da produrre» (senza lotto).
 * Interruttore carichi.carryEnabled spento di base. Solo dati inventati con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAction, initialState, validateState, type Action, type Carryover, type Context, type Order, type State,
} from '../lib/domain.ts';
import { canRecord } from '../lib/permissions.ts';
import { linePrices, netUnit, orderAmount } from '../lib/order-price.ts';
import { bollaDrafts } from '../lib/bolla.ts';
import { schedaSezioni, copiaSezione } from '../lib/ts-scheda.ts';
import { copiaTutto } from '../lib/teamsystem-export.ts';
import { bolseqFile } from '../lib/teamsystem-bolseq.ts';
import { trialVat } from '../lib/trial.ts';
import { resetAccessKeyCache } from '../lib/server/auth.ts';
import { loadRoute, setEnv, sqliteDb } from './helpers/d1.ts';
import { priceKeysIn, stripPrices } from '../lib/price-privacy.ts';

let sequence = 0;
const DAY14 = '2026-12-14T09:00:00.000Z';
const at = (now: string): Context => ({ now, id: () => `${(++sequence).toString(16).padStart(8, '0')}-prova`, actor: 'Ufficio PROVA' });
const act = (s: State, a: Action, now = DAY14, extra: Context = {}) => applyAction(s, a, { ...at(now), ...extra });
const OLD_PAGE = /Pagina non aggiornata: ricarica la pagina \(F5\)/;
const CHANGED = /I riporti del cliente sono cambiati: ricarica/;
const ON_DOCUMENT = /riport|Rif\.\s*ns/i;

const pid = (s: State, code: string) => s.products.find(p => p.code === code)!.id;
const cid = (s: State, code: string) => s.customers!.find(c => c.code === code)!.id;
const lastOrder = (s: State) => s.orders.at(-1)!;
const orderOf = (s: State, id: string) => s.orders.find(o => o.id === id)!;
const pending = (s: State, customerId: string) => (s.carryovers ?? []).filter(c => c.customerId === customerId);
/** Quantità di un articolo nell'ordine: righe con lotto (richiesto) più il da produrre. */
const totalOf = (s: State, o: Order, productId: string) =>
  o.lines.filter(l => s.lots.find(x => x.id === l.lotId)?.productId === productId).reduce((t, l) => t + l.quantity, 0)
  + (o.toProduce ?? []).filter(x => x.productId === productId).reduce((t, x) => t + x.quantity, 0);

/**
 * Cliente K (listino 2) e cliente J (senza listino) dell'anagrafica; X01 3,20 € e Y02 2,10 € sul listino 2 al 14/12.
 * In cella: X01 60 CRT, Y02 200 CRT. Riporti accesi (si accendono solo dopo il collaudo: qui serve per le prove).
 */
function base(carryEnabled = true): State {
  let s = act(initialState(), { type: 'product.add', product: { code: 'X01', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = act(s, { type: 'product.add', product: { code: 'Y02', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  // Listino acceso: spento di base, i prezzi esistono solo con l'interruttore (flusso-g5, revisione del reparto 17/12; unione 17/12).
  s = act(s, { type: 'carichi.update', settings: { tsPriceEnabled: true } });
  s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-14', rows: [
    { productId: pid(s, 'X01'), lists: { '2': 3.2, '5': 3.5 }, vatRate: 10, tsUnit: 'CR' },
    { productId: pid(s, 'Y02'), lists: { '2': 2.1, '5': 2.3 }, vatRate: 10, tsUnit: 'CR' },
  ] });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, 'X01'), code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 60 } });
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, 'Y02'), code: '261202', expiry: '2027-12-02', area: 'Cella PROVA', quantity: 200 } });
  s = act(s, { type: 'customer.add', customer: { code: '9101', name: 'Bar Rossi PROVA', priceList: 2, delivery: 'ritira', vatNumber: trialVat('9000000077'), legalAddress: 'Via Legale 3 (prova)', legalCap: '00100', legalCity: 'Città di Prova', legalProvince: 'RM' } });
  s = act(s, { type: 'customer.add', customer: { code: '9102', name: 'Forno Verdi PROVA', delivery: 'ritira' } });
  // Scarico automatico al numero (F6): si pubblica spento (revisione del reparto #78, difetto 6); queste prove lo accendono.
  s = act(s, { type: 'carichi.update', settings: { autoUnload: true } });
  if (carryEnabled) s = act(s, { type: 'carichi.update', settings: { carryEnabled: true } });
  return s;
}
type Extra = Record<string, unknown>;
const create = (s: State, customerCode: string | null, quantities: [string, number][], extra: Extra = {}, now = DAY14) => act(s, { type: 'order.create', order: {
  ...(customerCode ? { customerId: cid(s, customerCode) } : { customer: 'Cliente a mano PROVA' }), delivery: 'ritira',
  lines: quantities.map(([code, quantity]) => ({ productId: pid(s, code), quantity })), ...extra } } as Action, now);
const carry = (s: State, orderId: string, code: string, quantity: number, now = DAY14) => act(s, { type: 'order.carry', orderId, productId: pid(s, code), quantity }, now);
/** Ordine A del 14/12 per K: X01 100 (60 in cella, 40 da produrre), «parte subito quello che c'è». */
const orderA = (s: State) => create(s, '9101', [['X01', 100]], { waitAll: false });

test('interruttore carryEnabled: nasce spento; spento, il riporto è rifiutato e lo stato non cambia', () => {
  const off = base(false);
  assert.equal(off.carichi?.carryEnabled, undefined);
  const s = orderA(off); const before = structuredClone(s);
  assert.throws(() => carry(s, lastOrder(s).id, 'X01', 40), /riporto al prossimo ordine è spento/);
  assert.throws(() => create(off, '9101', [['X01', 100]], { carryRest: true }), /riporto al prossimo ordine è spento/);
  assert.deepEqual(s, before);
  const on = act(off, { type: 'carichi.update', settings: { carryEnabled: true } });
  assert.equal(on.carichi!.carryEnabled, true);
  assert.match(on.audit.at(-1)!.detail, /riporto al prossimo ordine sì/);
  const again = act(on, { type: 'carichi.update', settings: { carryEnabled: false } });
  assert.equal(again.carichi?.carryEnabled, undefined);
  // Spento dopo un riporto: quello in attesa entra lo stesso nel nuovo ordine (non si perde).
  let w = orderA(on); w = carry(w, lastOrder(w).id, 'X01', 40);
  const [d] = pending(w, cid(w, '9101'));
  w = act(w, { type: 'carichi.update', settings: { carryEnabled: false } });
  w = create(w, '9101', [['Y02', 1]], { waitAll: true, carry: { take: [d.id], keep: [], cancel: [] } });
  assert.equal(lastOrder(w).carried![0].carryId, d.id); assert.equal(w.carryovers, undefined);
});

test('caso 24: order.carry di X 40 da A senza pronto → deposito +1, A ha X 60; documento di A con X 60 e senza «riport»', () => {
  let s = orderA(base()); const a = lastOrder(s);
  assert.equal(totalOf(s, a, pid(s, 'X01')), 100); assert.deepEqual(a.toProduce, [{ productId: pid(s, 'X01'), quantity: 40 }]);
  s = carry(s, a.id, 'X01', 40);
  const after = orderOf(s, a.id);
  assert.equal(totalOf(s, after, pid(s, 'X01')), 60, 'A ha X 60');
  assert.equal(after.toProduce, undefined, 'niente più da produrre in A'); assert.equal(after.waitAll, undefined);
  assert.equal(after.status, 'reserved');
  const [d] = pending(s, cid(s, '9101'));
  assert.equal(pending(s, cid(s, '9101')).length, 1);
  assert.deepEqual({ ...d, id: '-' }, {
    id: '-', customerId: cid(s, '9101'), productId: pid(s, 'X01'), quantity: 40, fromOrderId: a.id, fromDate: '2026-12-14', times: 1,
    price: { unit: 3.2, list: 2, vat: 10, listDate: '2026-12-14', source: 'riporto' }, at: DAY14, by: 'Ufficio PROVA',
  });
  assert.deepEqual(after.carriedOut, [{ carryId: d.id, productId: pid(s, 'X01'), quantity: 40, at: DAY14, by: 'Ufficio PROVA' }]);
  assert.match(s.audit.at(-1)!.detail, /X01 40 CRT/);
  validateState(s);
  // Criterio 1 del giudice: la scheda TeamSystem e BOLSEQ di A hanno X = 60 e nessuna parola del riporto.
  s = act(s, { type: 'order.prepare', orderId: a.id });
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a.id], kind: 'DDT' }] });
  const [draft] = bollaDrafts(s, [a.id], '2026-12-14');
  assert.deepEqual(draft.rows.map(r => [r.code, r.quantity]), [['X01', 60]]);
  const bolseq = bolseqFile([draft]); assert.deepEqual(bolseq.inclusi, [draft.id], JSON.stringify(bolseq));
  const texts = [JSON.stringify(draft), copiaTutto(draft), ...schedaSezioni(draft).map(copiaSezione), bolseq.testo];
  for (const t of texts) assert.doesNotMatch(t, ON_DOCUMENT);
});

test('caso 25: rifiutato su un ordine pronto, già partito in parte, passato a TeamSystem, su una riga con lotto, su un cliente a mano', () => {
  const s = orderA(base()); const a = lastOrder(s);
  // Riga con lotto: Y02 è tutto in cella, niente da produrre.
  const y = create(s, '9101', [['Y02', 10]], { carry: { take: [], keep: [], cancel: [] } });
  assert.throws(() => carry(y, lastOrder(y).id, 'Y02', 5), /Si riporta solo la parte da produrre/);
  assert.throws(() => carry(s, a.id, 'X01', 41), /al massimo 40 CRT/);
  assert.throws(() => carry(s, a.id, 'X01', 0), /Quantità/);
  const prepared = act(s, { type: 'order.prepare', orderId: a.id });
  assert.throws(() => carry(prepared, a.id, 'X01', 40), /pronto/);
  const sent = act(prepared, { type: 'ts.send', groups: [{ orderIds: [a.id], kind: 'FA' }] });
  assert.throws(() => carry(act(sent, { type: 'order.unprepare', orderId: a.id, reason: 'Prova PROVA' }), a.id, 'X01', 40), /TeamSystem|pronto/);
  const shipped = applyAction(prepared, { type: 'order.dispatch', orderId: a.id, documentRef: 'Bolla PROVA 1' }, { ...at(DAY14), legacyDispatch: true });
  assert.equal(orderOf(shipped, a.id).status, 'partial');
  assert.throws(() => carry(shipped, a.id, 'X01', 40), /già partita/);
  const hand = create(s, null, [['X01', 50]], { waitAll: false });
  assert.throws(() => carry(hand, lastOrder(hand).id, 'X01', 10), /solo per i clienti dell’anagrafica/);
  assert.throws(() => create(s, null, [['X01', 50]], { carryRest: true }), /solo per i clienti dell’anagrafica/);
  const cancelled = act(s, { type: 'order.cancel', orderId: a.id });
  assert.throws(() => carry(cancelled, a.id, 'X01', 40), /chiuso/);
});

test('l’ordine non resta vuoto: tutto da produrre si riporta solo se resta qualcosa', () => {
  const s = create(base(), '9101', [['X01', 30], ['Y02', 10]], { waitAll: false }, DAY14);
  // Consumo la cella di X01: l'ordine nuovo di sola X01 è tutto da produrre.
  const empty = create(act(s, { type: 'lot.consume', lotId: s.lots[0].id, quantity: 30, reason: 'Prova PROVA', responsible: 'Ufficio PROVA' }), '9101', [['X01', 20]], { waitAll: true, carry: { take: [], keep: [], cancel: [] } });
  const o = lastOrder(empty); assert.equal(totalOf(empty, o, pid(empty, 'X01')), 20); assert.equal(o.lines.length, 0);
  assert.throws(() => carry(empty, o.id, 'X01', 20), /resterebbe vuoto/);
  assert.doesNotThrow(() => carry(empty, o.id, 'X01', 19));
  assert.throws(() => create(empty, '9101', [['X01', 5]], { carryRest: true, carry: { take: [], keep: [], cancel: [] } }), /resterebbe vuoto/);
});

test('«Parte subito e riporta il resto» nell’inserimento: stesso evento, nessuna scelta aspetta tutto, A ha X 60', () => {
  const s = create(base(), '9101', [['X01', 100], ['Y02', 10]], { carryRest: true });
  const a = lastOrder(s);
  assert.equal(totalOf(s, a, pid(s, 'X01')), 60); assert.equal(a.toProduce, undefined); assert.equal(a.waitAll, undefined);
  const [d] = pending(s, cid(s, '9101'));
  assert.deepEqual([d.quantity, d.fromOrderId, d.times, d.price?.unit], [40, a.id, 1, 3.2]);
  assert.equal(a.carriedOut![0].carryId, d.id);
  assert.equal(s.audit.filter(e => e.action === 'order.create').length, 1, 'un solo evento');
  assert.match(s.audit.at(-1)!.detail, /messi da parte per il prossimo ordine del cliente: X01 40 CRT/);
  assert.throws(() => create(base(), '9101', [['X01', 100]], { carryRest: true, waitAll: true }), /Scegli una sola/);
  validateState(s);
});

test('caso 26: nuovo ordine di K senza «carry» (pagina vecchia) → «ricarica (F5)», deposito invariato', () => {
  const a = orderA(base()); const s = carry(a, lastOrder(a).id, 'X01', 40);
  const before = structuredClone(s.carryovers);
  assert.throws(() => create(s, '9101', [['Y02', 5]]), OLD_PAGE);
  assert.deepEqual(s.carryovers, before);
});

test('caso 27: nuovo ordine di K con id vecchi o mancanti → «I riporti del cliente sono cambiati»', () => {
  let s = orderA(base()); s = carry(s, lastOrder(s).id, 'X01', 40);
  const [d] = pending(s, cid(s, '9101'));
  assert.throws(() => create(s, '9101', [['Y02', 5]], { carry: { take: [], keep: [], cancel: [] } }), CHANGED);
  assert.throws(() => create(s, '9101', [['Y02', 5]], { carry: { take: ['vecchio-id'], keep: [], cancel: [] } }), CHANGED);
  assert.throws(() => create(s, '9101', [['Y02', 5]], { carry: { take: [d.id], keep: [d.id], cancel: [] } }), CHANGED);
  assert.throws(() => create(s, '9102', [['Y02', 5]], { carry: { take: [d.id], keep: [], cancel: [] } }), CHANGED, 'riporto di un altro cliente');
  assert.throws(() => create(s, '9101', [['Y02', 5]], { carry: { take: [d.id], keep: [], cancel: [{ id: d.id, reason: 'x' }] } }), CHANGED);
  assert.throws(() => create(s, '9101', [['Y02', 5]], { carry: { take: [], keep: [], cancel: [{ id: d.id, reason: '' }] } }), /Motivo/);
});

test('caso 28: un cliente senza riporti con la pagina vecchia salva l’ordine come prima', () => {
  let s = orderA(base()); s = carry(s, lastOrder(s).id, 'X01', 40);
  const next = create(s, '9102', [['Y02', 5]]);
  const o = lastOrder(next);
  assert.equal(o.carried, undefined); assert.equal(o.carriedOut, undefined);
  assert.equal(totalOf(next, o, pid(next, 'Y02')), 5);
  assert.deepEqual(next.carryovers, s.carryovers);
  // Anche un cliente scritto a mano.
  assert.doesNotThrow(() => create(s, null, [['Y02', 5]]));
});

test('caso 29: il laboratorio non riporta e non annulla i riporti (permessi del server)', () => {
  for (const type of ['order.carry', 'carryover.cancel']) {
    assert.equal(canRecord('laboratorio', type), false, type);
    assert.equal(canRecord('amministrazione', type), true, type);
  }
});

test('caso 29 dall’API: 403 al laboratorio per order.carry e carryover.cancel', async () => {
  resetAccessKeyCache();
  const team = 'prova-team.cloudflareaccess.com'; const aud = 'aud-tag-di-prova-0123456789abcdef';
  const b64url = (data: Uint8Array | string) => Buffer.from(data).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  const sign = async (email: string) => {
    const now = Math.floor(Date.now() / 1000);
    const head = b64url(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }));
    const body = b64url(JSON.stringify({ iss: `https://${team}`, aud: [aud], sub: 'utente-prova', email, exp: now + 600, iat: now }));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
  };
  const t = await sqliteDb(); setEnv(t.db);
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input) === `https://${team}/cdn-cgi/access/certs` ? Response.json({ keys: [jwk] }) : original(input, init)) as typeof fetch;
  Object.assign((globalThis as { __testEnv?: Record<string, unknown> }).__testEnv!, { AUTH_MODE: 'cloudflare-access', ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud, ADMIN_EMAILS: 'ufficio@esempio.it', LAB_EMAILS: 'laboratorio@esempio.it' });
  const site = 'https://gestionale.esempio.it';
  const workspace = await loadRoute<{ POST: (r: Request) => Promise<Response> }>('app/api/workspace/route.ts');
  const post = async (email: string, action: unknown) => {
    const res = await workspace.POST(new Request(site + '/api/workspace', { method: 'POST', headers: { 'cf-access-jwt-assertion': await sign(email), origin: site, 'content-type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: 0, requestId: 'req-' + crypto.randomUUID() }) }));
    const body = await res.json() as { code?: string };
    return { status: res.status, code: body.code };
  };
  try {
    for (const action of [
      { type: 'order.carry', orderId: 'o1', productId: 'p1', quantity: 1 },
      { type: 'carryover.cancel', carryoverId: 'c1', reason: 'Prova PROVA' },
    ]) assert.deepEqual(await post('laboratorio@esempio.it', action), { status: 403, code: 'forbidden' }, action.type);
    // L'amministrazione passa il controllo dei permessi: la regola risponde che l'ordine non c'è.
    const admin = await post('ufficio@esempio.it', { type: 'order.carry', orderId: 'o1', productId: 'p1', quantity: 1 });
    assert.notEqual(admin.code, 'forbidden'); assert.equal(admin.status, 422);
  } finally { globalThis.fetch = original; await t.close(); }
});

test('caso 30: B annullato con un riporto preso → il riporto torna in attesa con la nota, times e prezzo invariati', () => {
  let s = orderA(base()); s = carry(s, lastOrder(s).id, 'X01', 40);
  const [d] = pending(s, cid(s, '9101'));
  s = create(s, '9101', [['X01', 50]], { waitAll: true, carry: { take: [d.id], keep: [], cancel: [] } }, '2026-12-21T09:00:00.000Z');
  const b = lastOrder(s);
  assert.equal(pending(s, cid(s, '9101')).length, 0);
  assert.equal(totalOf(s, b, pid(s, 'X01')), 90);
  s = act(s, { type: 'order.cancel', orderId: b.id, reason: 'Il cliente non lo vuole PROVA' }, '2026-12-21T10:00:00.000Z');
  const [back] = pending(s, cid(s, '9101'));
  // Stessa voce (id, origine, quantità, times, prezzo, ora della messa da parte); cambiano solo chi l'ha fatto tornare e la nota.
  // L'ora resta quella del 14/12 (collaudo F16): l'elenco «Riporti in attesa» conta i giorni d'attesa dalla prima messa da parte.
  assert.deepEqual({ ...back, note: undefined, by: undefined }, { ...d, note: undefined, by: undefined });
  assert.equal(back.at, DAY14);
  assert.match(back.note!, /tornato dall’ordine del 21\/12 annullato/);
  assert.match(s.audit.at(-1)!.detail, /tornano in attesa per il prossimo ordine: X01 40 CRT/);
  validateState(s);
});

test('riservatezza (correzioni v4.1, punto 5): il laboratorio non riceve il prezzo dei riporti, né in attesa né entrati in un ordine', () => {
  let s = orderA(base()); s = carry(s, lastOrder(s).id, 'X01', 40);
  const [d] = pending(s, cid(s, '9101'));
  const waiting = s;
  s = create(s, '9101', [['X01', 50]], { waitAll: true, carry: { take: [d.id], keep: [], cancel: [] } }, '2026-12-21T09:00:00.000Z');
  assert.ok(d.price && lastOrder(s).carried?.[0].price, 'la prova parte con i prezzi dei riporti');
  for (const state of [waiting, s]) {
    assert.deepEqual(priceKeysIn(stripPrices(state)), []);
    assert.ok(priceKeysIn(state).some(k => /carr(ied|yovers)\[0\]\.price$/.test(k)), 'l’amministrazione li ha');
  }
  assert.equal(stripPrices(s).orders.at(-1)!.carried?.[0].quantity, 40, 'quantità e origine del riporto restano');
});

test('caso 30, ordine di prima senza l’ora della messa da parte: il riporto torna con l’ora dell’annullamento', () => {
  let s = orderA(base()); s = carry(s, lastOrder(s).id, 'X01', 40);
  const [d] = pending(s, cid(s, '9101'));
  s = create(s, '9101', [['X01', 50]], { waitAll: true, carry: { take: [d.id], keep: [], cancel: [] } }, '2026-12-21T09:00:00.000Z');
  const b = lastOrder(s);
  assert.equal(b.carried![0].at, DAY14);
  delete b.carried![0].at; validateState(s);
  s = act(s, { type: 'order.cancel', orderId: b.id, reason: 'Il cliente non lo vuole PROVA' }, '2026-12-21T10:00:00.000Z');
  assert.equal(pending(s, cid(s, '9101'))[0].at, '2026-12-21T10:00:00.000Z');
  validateState(s);
});

test('prova sulla carta (riporto e listino): linePrices(B) = 298,00 €; prezzo, sconti e data di origine restano dopo il cambio di listino', () => {
  // Ordine A del 14/12: X 100, «Parte subito e riporta il resto».
  let s = create(base(), '9101', [['X01', 100]], { carryRest: true });
  const a = lastOrder(s);
  assert.deepEqual(a.prices![pid(s, 'X01')], { unit: 3.2, list: 2, vat: 10 });
  // DDT di A: X 60 (fattura accompagnatoria, ritira).
  s = act(s, { type: 'order.prepare', orderId: a.id });
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [a.id], kind: 'FA' }] });
  s = act(s, { type: 'ts.issue', entries: [{ ref: orderOf(s, a.id).ts!.ref, number: '830', date: '2026-12-14' }], source: 'mano' });
  // Flusso completo, F6: con il carico confermato salvare il numero scarica da solo (niente «Registra la partenza»).
  assert.equal(orderOf(s, a.id).status, 'dispatched');
  assert.match(s.audit.at(-1)!.detail, /Scarico automatico: /);
  // 20/12: importazione, X passa a 3,40 (con uno sconto di listino che il riporto non deve prendere).
  s = act(s, { type: 'catalog.prices', updatedAt: '2026-12-20', rows: [{ productId: pid(s, 'X01'), lists: { '2': 3.4 }, vatRate: 10, tsUnit: 'CR' }] }, '2026-12-20T09:00:00.000Z');
  const [d] = pending(s, cid(s, '9101'));
  assert.deepEqual(d.price, { unit: 3.2, list: 2, vat: 10, listDate: '2026-12-14', source: 'riporto' }, 'il deposito resta 3,20 del 14/12');
  assert.deepEqual(orderOf(s, a.id).prices![pid(s, 'X01')].unit, 3.2);
  // Ordine B del 21/12: X 50, si prende il riporto.
  s = act(s, { type: 'lot.receive', lot: { productId: pid(s, 'X01'), code: '261220', expiry: '2027-12-20', area: 'Cella PROVA', quantity: 90 } }, '2026-12-20T10:00:00.000Z');
  s = create(s, '9101', [['X01', 50]], { carry: { take: [d.id], keep: [], cancel: [] } }, '2026-12-21T09:00:00.000Z');
  const b = lastOrder(s);
  assert.equal(totalOf(s, b, pid(s, 'X01')), 90);
  assert.equal(b.prices![pid(s, 'X01')].unit, 3.4);
  assert.deepEqual(b.carried, [{ carryId: d.id, fromOrderId: a.id, fromDate: '2026-12-14', productId: pid(s, 'X01'), quantity: 40, times: 1, price: d.price, at: d.at }]);
  const rows = linePrices(b, s);
  assert.deepEqual(rows.map(r => [r.quantity, r.price?.unit, r.carryId ?? null]), [[40, 3.2, d.id], [50, 3.4, null]]);
  assert.equal(orderAmount(b, s).amount, 298);
  assert.match(s.audit.at(-1)!.detail, /aggiunti dai riporti: X01 40 CRT/i);
  // Gli scarichi di X: 60 (A) + 90 (B) = 150 = 100 + 50.
  s = act(s, { type: 'order.prepare', orderId: b.id }, '2026-12-21T09:30:00.000Z');
  s = act(s, { type: 'ts.send', groups: [{ orderIds: [b.id], kind: 'DDT' }] }, '2026-12-21T09:30:00.000Z');
  const [draft] = bollaDrafts(s, [b.id], '2026-12-21');
  assert.deepEqual(draft.rows.map(r => [r.code, r.quantity]), [['X01', 90]]);
  const bolseq = bolseqFile([draft]); assert.deepEqual(bolseq.inclusi, [draft.id]);
  for (const t of [JSON.stringify(draft), copiaTutto(draft), bolseq.testo]) assert.doesNotMatch(t, ON_DOCUMENT);
  s = act(s, { type: 'ts.issue', entries: [{ ref: orderOf(s, b.id).ts!.ref, number: '845', date: '2026-12-21' }], source: 'mano' }, '2026-12-21T10:00:00.000Z');
  assert.equal(orderOf(s, b.id).status, 'dispatched', 'scaricato al numero (F6)');
  const xLots = new Set(s.lots.filter(l => l.productId === pid(s, 'X01')).map(l => l.id));
  const unloaded = s.audit.flatMap(e => e.moves ?? []).filter(m => m.kind === 'dispatch' && xLots.has(m.lotId)).reduce((t, m) => t - m.delta, 0);
  assert.equal(unloaded, 150, 'scaricato una volta sola');
  // Criterio 2: in A il riportato non c'è né nelle righe né nel da produrre.
  assert.equal(totalOf(s, orderOf(s, a.id), pid(s, 'X01')), 60);
  validateState(s);
});

test('riporto a catena A → B → C: times cresce, prezzo e data di origine restano quelli di A', () => {
  let s = create(base(), '9101', [['X01', 100]], { carryRest: true });
  const a = lastOrder(s); const [first] = pending(s, cid(s, '9101'));
  // B: prende i 40, chiede altri 10; in cella non c'è niente di X01 (i 60 sono di A) → 50 da produrre, li riporta tutti.
  s = create(s, '9101', [['X01', 10], ['Y02', 5]], { carryRest: true, carry: { take: [first.id], keep: [], cancel: [] } }, '2026-12-15T09:00:00.000Z');
  const b = lastOrder(s);
  const now = pending(s, cid(s, '9101')).sort((x, y) => x.times - y.times);
  assert.deepEqual(now.map(c => [c.quantity, c.times, c.price?.unit, c.price?.listDate, c.fromOrderId]), [[10, 1, 3.2, '2026-12-14', b.id], [40, 2, 3.2, '2026-12-14', b.id]]);
  assert.equal(totalOf(s, orderOf(s, b.id), pid(s, 'X01')), 0);
  assert.notEqual(a.id, b.id);
  // C prende tutto: 50 da produrre, due voci in C.carried.
  s = create(s, '9101', [['Y02', 1]], { waitAll: true, carry: { take: now.map(c => c.id), keep: [], cancel: [] } }, '2026-12-16T09:00:00.000Z');
  const c = lastOrder(s);
  assert.equal(c.carried!.length, 2); assert.equal(totalOf(s, c, pid(s, 'X01')), 50);
  validateState(s);
});

test('keep e cancel: un riporto lasciato resta, uno annullato sparisce con il motivo nello storico; carryover.cancel con motivo', () => {
  let s = create(base(), '9101', [['X01', 100]], { carryRest: true });
  s = create(s, '9101', [['X01', 20], ['Y02', 1]], { carryRest: true, carry: { take: [], keep: [pending(s, cid(s, '9101'))[0].id], cancel: [] } });
  const [one, two] = pending(s, cid(s, '9101'));
  assert.equal(pending(s, cid(s, '9101')).length, 2);
  const next = create(s, '9101', [['Y02', 1]], { carry: { take: [], keep: [one.id], cancel: [{ id: two.id, reason: 'Già riordinato PROVA' }] } });
  assert.deepEqual(pending(next, cid(next, '9101')).map(c => c.id), [one.id]);
  assert.match(next.audit.at(-1)!.detail, /Riporti annullati: X01 20 CRT \(motivo: Già riordinato PROVA\)/);
  assert.throws(() => act(next, { type: 'carryover.cancel', carryoverId: one.id, reason: '' }), /Motivo/);
  assert.throws(() => act(next, { type: 'carryover.cancel', carryoverId: 'nessuno', reason: 'Prova PROVA' }), /non trovato/);
  const gone = act(next, { type: 'carryover.cancel', carryoverId: one.id, reason: 'Cliente chiuso PROVA' });
  assert.equal(pending(gone, cid(gone, '9101')).length, 0); assert.equal(gone.carryovers, undefined);
  assert.match(gone.audit.at(-1)!.detail, /Riporto annullato.*X01 40 CRT.*Motivo: Cliente chiuso PROVA/);
});

test('pedane scelte a mano: dopo il riporto non tornano più e si tolgono con «pedane da rifare» (di nuovo automatiche)', () => {
  let s = orderA(base()); const a = lastOrder(s);
  // Pedane per 100 X01: 54 + 46.
  s = act(s, { type: 'order.pallets', orderId: a.id, pallets: [{ items: [{ productId: pid(s, 'X01'), cartons: 54 }] }, { items: [{ productId: pid(s, 'X01'), cartons: 46 }] }] });
  const off = carry(s, a.id, 'X01', 40);
  assert.equal(orderOf(off, a.id).pallets, undefined);
  assert.match(off.audit.at(-1)!.detail, /Pedane da rifare/);
  // Anche con un altro articolo sulle pedane: quelle di X01 non tornano, si rifanno tutte (in automatico).
  let t = create(base(), '9101', [['X01', 100], ['Y02', 54]], { waitAll: false });
  const b = lastOrder(t);
  t = act(t, { type: 'order.pallets', orderId: b.id, pallets: [{ items: [{ productId: pid(t, 'X01'), cartons: 54 }] }, { items: [{ productId: pid(t, 'X01'), cartons: 46 }] }, { items: [{ productId: pid(t, 'Y02'), cartons: 54 }] }] });
  const still = carry(t, b.id, 'X01', 40);
  assert.equal(orderOf(still, b.id).pallets, undefined, 'le pedane di X01 non tornano più');
});

test('validateState: stati di prima senza riporti si caricano; forme sbagliate no', () => {
  const a = orderA(base()); const s = carry(a, lastOrder(a).id, 'X01', 40);
  assert.doesNotThrow(() => validateState(s));
  const bad = (change: (x: State) => void) => { const x = structuredClone(s); change(x); assert.throws(() => validateState(x), /Archivio non valido: riport/); };
  bad(x => { x.carryovers![0].quantity = 0; });
  bad(x => { x.carryovers![0].times = 0; });
  bad(x => { x.carryovers!.push({ ...x.carryovers![0] }); });
  bad(x => { (x.carryovers![0] as Carryover).fromDate = '14/12/2026'; });
  bad(x => { x.carryovers![0].productId = 'sconosciuto'; });
  bad(x => { x.carryovers = {} as never; });
  bad(x => { x.orders[0].carriedOut = [{ carryId: 'c', productId: 'p', quantity: -1, at: DAY14 }]; });
  bad(x => { x.orders[0].carried = [{ carryId: 'c', fromOrderId: 'o', fromDate: 'x', productId: 'p', quantity: 1, times: 1 }]; });
  assert.throws(() => { const x = structuredClone(s); x.carryovers![0].price = { unit: -1 } as never; validateState(x); }, /prezzo/);
});

test('un articolo con un riporto in attesa non cambia codice né unità', () => {
  let s = orderA(base()); s = carry(s, lastOrder(s).id, 'X01', 40);
  const kept = structuredClone(s.carryovers);
  s = act(s, { type: 'order.cancel', orderId: lastOrder(s).id });
  assert.deepEqual(s.carryovers, kept, 'l’ordine di origine annullato non tocca il deposito');
  // Un articolo mai caricato: lo creo e lo porto in un riporto senza lotti.
  s = act(s, { type: 'product.add', product: { code: 'N03', name: 'Novità PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } });
  s = create(s, '9101', [['N03', 10], ['Y02', 1]], { carryRest: true, carry: { take: [], keep: pending(s, cid(s, '9101')).map(c => c.id), cancel: [] } });
  const n = s.products.find(p => p.code === 'N03')!;
  assert.throws(() => act(s, { type: 'product.update', productId: n.id, product: { ...n, unit: 'KG' } }), /riporto in attesa/);
});

/** Generatore con seme fisso (mulberry32). */
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const milli = (q: number, p: { unit: number; discounts?: number[] } | undefined) => (p ? Math.round(netUnit(p) * 1000 * q) : 0);
const rowsMilli = (o: Order, s: State) => linePrices(o, s).reduce((t, r) => t + milli(r.quantity, r.price ?? undefined), 0);

test('prova a caso (seme 20261214, 300 casi): quantità e importi si conservano, i prezzi del riporto non cambiano mai da soli', () => {
  const start = base(); const rand = rng(20261214); const customers = ['9101', '9102'];
  let done = 0; const counts: Record<string, number> = {};
  for (let c = 0; c < 300; c++) {
    let s = structuredClone(start);
    for (let step = 0; step < 8; step++) {
      const r = rand(); const kind = r < 0.3 ? 0 : r < 0.6 ? 1 : r < 0.72 ? 2 : r < 0.86 ? 3 : 4; const now = `2026-12-${String(14 + step).padStart(2, '0')}T09:00:00.000Z`;
      try {
        if (kind === 0) {
          const code = customers[Math.floor(rand() * 2)]; const customerId = cid(s, code);
          const wait = pending(s, customerId); const take: string[] = []; const keep: string[] = []; const cancel: { id: string; reason: string }[] = [];
          for (const w of wait) { const r = rand(); if (r < 0.5) take.push(w.id); else if (r < 0.8) keep.push(w.id); else cancel.push({ id: w.id, reason: 'Prova PROVA' }); }
          const qx = Math.floor(rand() * 120); const qy = Math.floor(rand() * 40) + 1; const carryRest = rand() < 0.4;
          const lines: [string, number][] = qx ? [['X01', qx], ['Y02', qy]] : [['Y02', qy]];
          const before = structuredClone(s);
          s = create(s, code, lines, { carry: { take, keep, cancel }, ...(carryRest ? { carryRest: true } : { waitAll: rand() < 0.5 }) }, now);
          const o = lastOrder(s); const taken = before.carryovers?.filter(x => take.includes(x.id)) ?? [];
          for (const [p, q] of [['X01', qx], ['Y02', qy]] as [string, number][]) {
            const asked = q + taken.filter(x => x.productId === pid(s, p)).reduce((t, x) => t + x.quantity, 0);
            const out = (o.carriedOut ?? []).filter(x => x.productId === pid(s, p)).reduce((t, x) => t + x.quantity, 0);
            assert.equal(totalOf(s, o, pid(s, p)) + out, asked, `ordine nuovo ${p}: richiesto + preso = righe + da produrre + riportato`);
          }
          // Revisione del reparto 17/12 (punto 3): con «riporta il resto» la parte riportata che esce di nuovo lascia
          // order.carried (dalla coda, per articolo): in order.carried resta al massimo la quantità rimasta nell'ordine.
          const kept = taken.map(x => ({ ...x }));
          for (const p of ['X01', 'Y02']) {
            let excess = kept.filter(x => x.productId === pid(s, p)).reduce((t, x) => t + x.quantity, 0) - totalOf(s, o, pid(s, p));
            for (const x of [...kept].reverse()) { if (excess <= 0) break; if (x.productId !== pid(s, p)) continue; const q = Math.min(x.quantity, excess); x.quantity -= q; excess -= q; }
          }
          assert.deepEqual((o.carried ?? []).map(x => [x.carryId, x.quantity, x.times, x.price]), kept.filter(x => x.quantity > 0).map(x => [x.id, x.quantity, x.times, x.price]));
          const left = new Set(s.carryovers?.map(x => x.id)); for (const t of [...take, ...cancel.map(x => x.id)]) assert.equal(left.has(t), false);
          for (const k of keep) assert.equal(left.has(k), true);
        } else if (kind === 1) {
          const open = s.orders.filter(o => o.status === 'reserved' && (o.toProduce ?? []).length);
          const o = open[Math.floor(rand() * open.length)]; if (!o) continue;
          const part = o.toProduce![Math.floor(rand() * o.toProduce!.length)]; const q = 1 + Math.floor(rand() * part.quantity);
          const before = structuredClone(s); const ids = new Set(before.carryovers?.map(x => x.id));
          s = act(s, { type: 'order.carry', orderId: o.id, productId: part.productId, quantity: q }, now);
          const after = orderOf(s, o.id); const added = (s.carryovers ?? []).filter(x => !ids.has(x.id));
          assert.equal(added.reduce((t, x) => t + x.quantity, 0), q);
          assert.equal(totalOf(s, after, part.productId) + q, totalOf(before, o, part.productId));
          assert.equal(rowsMilli(o, before), rowsMilli(after, s) + added.reduce((t, x) => t + milli(x.quantity, x.price), 0), 'importo conservato');
          for (const x of added) assert.ok(x.times >= 1);
        } else if (kind === 2) {
          const open = s.orders.filter(o => o.status !== 'cancelled' && o.status !== 'dispatched');
          const o = open[Math.floor(rand() * open.length)]; if (!o) continue;
          const before = structuredClone(s);
          s = act(s, { type: 'order.cancel', orderId: o.id }, now);
          const back = (s.carryovers ?? []).filter(x => !(before.carryovers ?? []).some(y => y.id === x.id));
          for (const x of back) { const from = o.carried!.find(y => y.carryId === x.id)!; assert.deepEqual([x.times, x.price, x.fromOrderId], [from.times, from.price, from.fromOrderId]); assert.ok(x.quantity <= from.quantity); }
        } else if (kind === 3) {
          const before = structuredClone(s);
          s = act(s, { type: 'catalog.prices', updatedAt: now.slice(0, 10), rows: [{ productId: pid(s, 'X01'), lists: { '2': Math.round(rand() * 900 + 100) / 100 }, vatRate: 10, tsUnit: 'CR' }] }, now);
          assert.deepEqual(s.carryovers, before.carryovers); assert.deepEqual(s.orders.map(o => [o.prices, o.carried]), before.orders.map(o => [o.prices, o.carried]));
        } else {
          s = act(s, { type: 'lot.receive', lot: { productId: pid(s, rand() < 0.5 ? 'X01' : 'Y02'), code: `2612${String(14 + step).padStart(2, '0')}`, expiry: '2027-12-31', area: 'Cella PROVA', quantity: 1 + Math.floor(rand() * 80) } }, now);
        }
        counts[kind] = (counts[kind] ?? 0) + 1;
      } catch (e) {
        if (!(e instanceof Error) || e.name !== 'DomainError') throw e;
        counts[`no${kind}`] = (counts[`no${kind}`] ?? 0) + 1;
      }
      validateState(s);
      for (const x of s.carryovers ?? []) assert.ok(x.quantity >= 1);
      // Revisione del reparto 17/12 (punto 3): in un ordine aperto i riporti entrati non superano mai la sua merce.
      for (const o of s.orders.filter(x => x.status === 'reserved' || x.status === 'prepared')) for (const p of ['X01', 'Y02']) assert.ok((o.carried ?? []).filter(x => x.productId === pid(s, p)).reduce((t, x) => t + x.quantity, 0) <= totalOf(s, o, pid(s, p)), 'riportato non oltre la merce dell’ordine');
      assert.equal(new Set((s.carryovers ?? []).map(x => x.id)).size, (s.carryovers ?? []).length);
      for (const o of s.orders) for (const p of ['X01', 'Y02']) assert.equal(linePrices(o, s).filter(r => r.productId === pid(s, p)).reduce((t, r) => t + r.quantity, 0), totalOf(s, o, pid(s, p)));
      for (const o of s.orders.filter(x => x.status !== 'cancelled' && x.status !== 'dispatched')) for (const d of bollaDrafts(s, [o.id], '2026-12-14')) assert.doesNotMatch(JSON.stringify(d), ON_DOCUMENT);
    }
    done++;
  }
  assert.equal(done, 300);
  console.log('operazioni riuscite (n) e rifiutate (noN):', JSON.stringify(counts));
  for (const k of ['0', '1', '2', '3']) assert.ok((counts[k] ?? 0) > 50, `operazione ${k} provata abbastanza: ${JSON.stringify(counts)}`);
});
