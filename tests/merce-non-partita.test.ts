/**
 * Flusso completo, pezzo F8b (progetto v2/v3/v4, correzioni v4.1): la finestra «Merce non partita», il cartello «VENDUTA»
 * e il riepilogo prima del numero del documento, nella parte pura (lib/not-left-view.ts, lib/unload-preview.ts).
 * - le uscite che possono avere «Merce non partita» e perché una strada non si può;
 * - i campi della finestra → una sola azione order.notLeft, con gli stessi controlli del dominio detti prima;
 * - il cartello solo per «Parte più tardi» in cella, con cliente, documento e giorno;
 * - il riepilogo «si scarica adesso: sì/no, perché» dice quello che ts.issue fa davvero.
 * Due prove a caso con seme fisso (400 casi ciascuna). Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, notLeftColdText, type Action, type LoadPallet, type State } from '../lib/domain.ts';
import { coldText, lateExpiring, notLeftAction, notLeftExits, soldSignJob } from '../lib/not-left-view.ts';
import { unloadPreview } from '../lib/unload-preview.ts';
import { act, base, lastOrder, lotId, newOrder, NOW, order, send, TODAY, vehicleId } from './helpers/carichi-prova.ts';

const M1 = 'Furgone PROVA 1';
const P = (s: State, orderId: string, extra: Record<string, unknown> = {}) => act(s, { type: 'order.prepare', orderId, ...extra } as Action);
const ISSUE = (s: State, orderId: string, number: string) => act(s, { type: 'ts.issue', entries: [{ ref: order(s, orderId).ts!.ref, number, date: TODAY }], source: 'mano' });
const pal = (s: State, k: LoadPallet['k'], ...rows: [string, number][]): LoadPallet => ({ k, r: rows.map(([code, q]) => [lotId(s, code), q]) });
const lookups = (s: State) => ({ lots: (id: string) => s.lots.find(l => l.id === id), product: (id: string) => s.products.find(p => p.id === id) });

/** Market PROVA Bianchi (consegniamo noi): 54 + 10, pedane e mezzo M1, DDT 812 con lo scarico automatico. */
function departedNoi(): { s: State; a: string } {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]]); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261206', 10])], vehicleId: vehicleId(s, M1), epalOut: 2 } });
  s = send(s, [a]); s = ISSUE(s, a, '812');
  assert.equal(order(s, a).status, 'dispatched');
  return { s, a };
}

test('uscite: una per documento, con il documento e i lotti; «Non parte più» le toglie', () => {
  const made = departedNoi(); let { s } = made; const { a } = made;
  const [x, ...rest] = notLeftExits(order(s, a));
  assert.equal(rest.length, 0);
  assert.equal(x.n, 1); assert.equal(x.docText, 'DDT 812 del 11/12/2026'); assert.equal(x.docDate, TODAY);
  assert.deepEqual(x.lots, [{ lotId: lotId(s, '261204'), quantity: 54 }, { lotId: lotId(s, '261206'), quantity: 10 }]);
  assert.equal(x.laterBlock, undefined); assert.equal(x.neverBlock, undefined);
  s = act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'later', day: '2026-12-15', where: 'cella', reason: 'Camion guasto (prova)' });
  const [y] = notLeftExits(order(s, a));
  assert.equal(y.late?.day, '2026-12-15');
  assert.equal(y.laterBlock, '«Parte più tardi» è già registrato: parte il 15/12/2026. Se la merce non partirà, scegli «Non parte più».');
  assert.equal(y.neverBlock, undefined);
  s = act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'never', reason: 'Cliente chiuso (prova)' });
  assert.deepEqual(notLeftExits(order(s, a)), [], 'dopo «Non parte più» l’uscita non c’è più');
});

test('ordine con merce ancora da far partire: «Non parte più» spiegato prima, con il pulsante giusto', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]]); const a = lastOrder(s);
  // Uscita 1 solo 261204; 261206 resta da far partire (ordine in consegna parziale).
  s = P(s, a, { lines: [{ lotId: lotId(s, '261204'), quantity: 54 }, { lotId: lotId(s, '261206'), quantity: 0, reason: 'mezzo' }], load: { pallets: [pal(s, 'intera', ['261204', 54])], vehicleId: vehicleId(s, M1) } });
  s = send(s, [a]); s = ISSUE(s, a, '812');
  assert.equal(order(s, a).status, 'partial');
  const [x] = notLeftExits(order(s, a));
  assert.equal(x.neverBlock, 'L’ordine ha ancora merce da far partire: prima «Annulla il residuo» (scheda dell’ordine › Altro), poi «Non parte più».');
  assert.deepEqual(notLeftAction(order(s, a), x, { mode: 'never', day: '', where: '', reason: 'x' }, TODAY), { error: x.neverBlock });
  // Il dominio dice lo stesso no.
  assert.throws(() => act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'never', reason: 'x' }), /ancora merce da far partire/);
  // «Parte più tardi» invece si può.
  const r = notLeftAction(order(s, a), x, { mode: 'later', day: '2026-12-12', where: 'camion', reason: 'Strada chiusa (prova)' }, TODAY);
  assert.ok('action' in r); act(s, r.action);
});

test('campi della finestra: messaggi chiari prima del salvataggio, un’azione sola', () => {
  const { s, a } = departedNoi(); const o = order(s, a); const [x] = notLeftExits(o);
  const f = (mode: string, day: string, where: string, reason: string) => notLeftAction(o, x, { mode, day, where, reason }, TODAY);
  assert.deepEqual(f('', '', '', 'x'), { error: 'Scegli «Parte più tardi» oppure «Non parte più».' });
  assert.deepEqual(f('later', '', 'cella', 'x'), { error: 'Scrivi il giorno della partenza.' });
  assert.deepEqual(f('later', '2026-12-10', 'cella', 'x'), { error: 'Il giorno della partenza non può essere nel passato.' });
  assert.deepEqual(f('later', '2027-06-10', 'cella', 'x'), { error: 'Giorno della partenza: al massimo fra 180 giorni.' });
  assert.deepEqual(f('later', '2026-12-14', '', 'x'), { error: 'Dove resta la merce: in cella oppure sul camion.' });
  assert.deepEqual(f('later', '2026-12-14', 'cella', '  '), { error: 'Motivo: scrivi perché la merce non è partita.' });
  assert.deepEqual(f('later', '2026-12-14', 'cella', ' Camion guasto (prova) '), { action: { type: 'order.notLeft', orderId: a, n: 1, mode: 'later', day: '2026-12-14', where: 'cella', reason: 'Camion guasto (prova)' }, message: 'Merce non partita: parte il 14/12, resta in cella' });
  assert.deepEqual(f('never', '2026-12-14', 'cella', 'Cliente chiuso (prova)'), { action: { type: 'order.notLeft', orderId: a, n: 1, mode: 'never', reason: 'Cliente chiuso (prova)' }, message: 'Merce non partita: non parte più, tornata nel suo lotto e bloccata' });
  assert.equal(coldText('cella'), notLeftColdText('cella'), 'lo stesso avviso dello storico');
});

test('lotto che scade prima del giorno: lo stesso avviso, prima di salvare', () => {
  let s = base();
  s = act(s, { type: 'lot.receive', lot: { productId: s.products.find(p => p.code === '00210')!.id, code: '261130', expiry: '2026-12-12', area: 'Cella PROVA', quantity: 20 } });
  s = newOrder(s, '8103', [['261130', 20]]); const a = lastOrder(s);
  s = P(s, a); s = send(s, [a], 'FA'); s = ISSUE(s, a, '46');
  const [x] = notLeftExits(order(s, a)); const { lots, product } = lookups(s);
  assert.equal(x.docText, 'Fattura accompagnatoria 46 del 11/12/2026');
  assert.deepEqual(lateExpiring(lots, product, x, '2026-12-14'), ['Il lotto 261130 di 00210 scade il 12/12/2026, prima della partenza.']);
  assert.deepEqual(lateExpiring(lots, product, x, '2026-12-12'), []);
});

test('cartello «VENDUTA»: solo con «Parte più tardi» in cella, con cliente, documento e giorno', () => {
  const made = departedNoi(); let { s } = made; const { a } = made;
  assert.equal(soldSignJob(s, order(s, a), notLeftExits(order(s, a))[0], NOW, false), undefined, 'senza «Parte più tardi» niente cartello');
  const camion = act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'later', day: '2026-12-17', where: 'camion', reason: 'Camion guasto (prova)' });
  assert.equal(soldSignJob(camion, order(camion, a), notLeftExits(order(camion, a))[0], NOW, false), undefined, 'sul camion niente cartello');
  s = act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'later', day: '2026-12-17', where: 'cella', reason: 'Camion guasto (prova)' });
  const job = soldSignJob(s, order(s, a), notLeftExits(order(s, a))[0], NOW, true)!;
  assert.deepEqual(job, { customer: 'Market PROVA Bianchi', doc: 'DDT 812 del 11/12', day: '17/12', dayLong: 'giovedì 17 dicembre 2026', lots: ['00123 · lotto 261204 · 54 CRT', '00124 · lotto 261206 · 10 CRT'], order: a.slice(0, 8).toUpperCase(), n: 1, printedAt: NOW, trial: true });
});

test('riepilogo prima del numero: chi ritira si scarica subito; senza conferma o con lo scarico a mano no, con il motivo', () => {
  let s = base();
  s = newOrder(s, '8103', [['261205', 30]]); const a = lastOrder(s);
  s = P(s, a);
  const [yes] = unloadPreview(s, [a], 'FA', '45', TODAY, TODAY);
  assert.deepEqual(yes, { orderId: a, customer: 'Forno PROVA Verdi', lots: ['00123 · lotto 261205 · 30 CRT'], total: '30 CRT', pallets: 'pedane non confermate · ritira il cliente', unload: true, why: 'il magazzino scende subito di 30 CRT, con i lotti del carico confermato.' });
  // Davvero: ts.issue senza passaggio prima (come «Salva il numero» nella scheda) scarica.
  const after = act(s, { type: 'ts.issue', entries: [{ orderIds: [a], kind: 'FA', number: '45', date: TODAY }], source: 'mano' });
  assert.equal(order(after, a).status, 'dispatched');
  const manual = act(s, { type: 'carichi.update', settings: { manualUnload: true } });
  assert.deepEqual(unloadPreview(manual, [a], 'FA', '45', TODAY, TODAY).map(p => [p.unload, p.why]), [[false, 'Scarico automatico spento in Configurazione: registra la partenza a mano.']]);
  const old = structuredClone(s); delete order(old, a).prepared!.confirm;
  assert.deepEqual(unloadPreview(old, [a], 'FA', '45', TODAY, TODAY).map(p => [p.unload, p.why]), [[false, 'Pronto senza la conferma del carico (ordine di prima): registra la partenza a mano.']]);
  assert.deepEqual(unloadPreview(s, [a], 'FA', '', TODAY, TODAY).map(p => p.unload), [false], 'senza numero niente scarico');
});

test('riepilogo: pedane e mezzo del carico confermato; con l’ATP scaduto no, perché', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 54], ['261206', 10]]); const a = lastOrder(s);
  s = P(s, a, { load: { pallets: [pal(s, 'intera', ['261204', 54]), pal(s, 'strati', ['261206', 10])], vehicleId: vehicleId(s, M1), epalOut: 2 } });
  s = send(s, [a]);
  const [p] = unloadPreview(s, [a], 'DDT', '812', TODAY, TODAY);
  assert.equal(p.pallets, '2 pedane: P1 intera, P2 resto · Furgone PROVA 1');
  assert.deepEqual(p.lots, ['00123 · lotto 261204 · 54 CRT', '00124 · lotto 261206 · 10 CRT']);
  assert.equal(p.total, '64 CRT'); assert.equal(p.unload, true);
  const off = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, M1), active: false });
  assert.deepEqual(unloadPreview(off, [a], 'DDT', '812', TODAY, TODAY).map(x => [x.unload, x.why]), [[false, 'Il mezzo Furgone PROVA 1 è disattivato: registra la partenza con un altro mezzo.']]);
});

/* ---------- Prove a caso con seme fisso ---------- */

function rng(seed: number) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('prova a caso, seme 20261221, 400 casi: la finestra dà un’azione se e solo se il dominio la accetta', () => {
  const rand = rng(20261221); const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const made = departedNoi(); let accepted = 0;
  for (let i = 0; i < 400; i++) {
    let s = made.s; const a = made.a;
    // A volte «Parte più tardi» c'è già.
    if (rand() < 0.3) s = act(s, { type: 'order.notLeft', orderId: a, n: 1, mode: 'later', day: '2026-12-13', where: 'cella', reason: 'Prima volta (prova)' });
    const [x] = notLeftExits(order(s, a));
    const mode = pick(['later', 'never', '', 'altro']);
    const day = pick(['', '2026-12-10', TODAY, '2026-12-12', '2027-06-09', '2027-06-10', '2026-13-40', 'domani']);
    const where = pick(['cella', 'camion', '', 'furgone']);
    const reason = pick(['', '   ', 'Camion guasto (prova)', 'x'.repeat(300), 'x'.repeat(301)]);
    const r = notLeftAction(order(s, a), x, { mode, day, where, reason }, TODAY);
    // Il dominio, con gli stessi valori (giorno, posto e motivo come li manderebbe la pagina).
    const raw = { type: 'order.notLeft', orderId: a, n: 1, mode, reason: reason.trim(), ...(mode === 'later' ? { day, where } : {}) } as Action;
    let domainOk = true;
    try { applyAction(s, raw, { now: NOW, id: () => 'caso-' + i }); } catch { domainOk = false; }
    assert.equal('action' in r, domainOk, `caso ${i}: ${mode} ${day} ${where} «${reason.slice(0, 10)}» → ${'error' in r ? r.error : 'azione'}`);
    if ('action' in r) { accepted++; assert.deepEqual(r.action, raw, `caso ${i}: la stessa azione`); }
  }
  assert.ok(accepted > 20, `casi accettati: ${accepted}`);
});

test('prova a caso, seme 20261222, 400 casi: «si scarica adesso» = quello che fa ts.issue', () => {
  const rand = rng(20261222); const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  let yes = 0; let no = 0;
  for (let i = 0; i < 400; i++) {
    let s = base();
    const who = pick(['8101', '8101', '8103'] as const);
    const lines: [string, number][] = [['261204', 1 + Math.floor(rand() * 80)]];
    if (rand() < 0.6) lines.push(['261206', 1 + Math.floor(rand() * 40)]);
    s = newOrder(s, who, lines); const a = lastOrder(s);
    let b: string | undefined;
    if (rand() < 0.25) { s = newOrder(s, who, [['261205', 1 + Math.floor(rand() * 20)]]); b = lastOrder(s); }
    const withLoad = rand() < 0.75;
    const prep = (id: string) => {
      const o = order(s, id);
      const ls = o.lines.map(l => ({ lotId: l.lotId, quantity: l.quantity }));
      const pallets: LoadPallet[] = [{ k: 'mista', r: ls.map(l => [l.lotId, l.quantity] as [string, number]) }];
      const noi = o.delivery === 'noi';
      s = P(s, id, withLoad ? { load: { pallets, ...(noi ? { vehicleId: vehicleId(s, M1) } : {}) } } : {});
    };
    prep(a); if (b) prep(b);
    const ids = b ? [a, b] : [a];
    const kind = who === '8103' ? 'FA' as const : 'DDT' as const;
    const passed = rand() < 0.6;
    if (passed) s = send(s, ids, kind);
    const noise = rand();
    if (noise < 0.08) s = act(s, { type: 'carichi.update', settings: { manualUnload: true } });
    else if (noise < 0.14) s = act(s, { type: 'vehicle.active', vehicleId: vehicleId(s, M1), active: false });
    else if (noise < 0.2) { s = structuredClone(s); for (const id of ids) delete order(s, id).prepared!.confirm; }
    else if (noise < 0.26) { const lot = s.lots.find(l => l.code === '261204')!; const free = lot.quantity - lot.blocked - s.orders.flatMap(o => o.lines).filter(l => l.lotId === lot.id).reduce((t, l) => t + l.quantity - l.shipped, 0); if (free > 0) s = act(s, { type: 'lot.block', lotId: lot.id, blocked: lot.blocked + 1 + Math.floor(rand() * free) }); }
    else if (noise < 0.3) { s = structuredClone(s); order(s, a).unclear = { at: NOW, note: 'Riga 2 non si legge (prova)' } as never; }
    const number = String(700 + i);
    const preview = unloadPreview(s, ids, kind, number, TODAY, TODAY);
    let after: State;
    try { after = act(s, { type: 'ts.issue', entries: [passed ? { ref: order(s, a).ts!.ref, kind, number, date: TODAY } : { orderIds: ids, kind, number, date: TODAY }], source: 'mano' }); }
    catch (e) { assert.ok(/chiarire/i.test((e as Error).message), `caso ${i}: ${(e as Error).message}`); assert.ok(preview.every(p => !p.unload), `caso ${i}: rifiutato, niente scarico previsto`); no++; continue; }
    for (const p of preview) {
      const moved = order(after, p.orderId).status !== 'prepared';
      assert.equal(moved, p.unload, `caso ${i}, ${p.customer}: previsto ${p.unload ? 'sì' : `no (${p.why})`}`);
      if (moved) yes++; else no++;
    }
  }
  assert.ok(yes > 50 && no > 50, `sì ${yes}, no ${no}`);
});
