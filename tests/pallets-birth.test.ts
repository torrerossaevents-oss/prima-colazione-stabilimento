/**
 * Pedane P2 (15/12/2026): nascita automatica a fine produzione (architetto.md v3.1, passo 1; criterio C2; proprietà 3).
 * - C2: 130 cartoni buoni con la regola 9×6 → 54, 54, 22; con 9×7 → 63, 63, 4; codici unici e in fila; nessun doppione.
 * - Nasce da production.close, production.deviceClose; production.adjust aggiorna la pedana resto (giudice.md:77).
 * - Interruttore spento = niente (nessuna chiave pallets). Mai Lot.quantity: la nascita non cambia la giacenza.
 * - Proprietà 3 su 300 chiusure a caso (seme fisso 20261215).
 * Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, type Action, type Context, type State } from '../lib/domain.ts';
import { bornOn, birthSync, birthSplit, newPalletCode } from '../lib/pallets-birth.ts';
import { PEDANE, parolaVietata } from '../lib/pedane-parole.ts';
import type { CellPallet } from '../lib/pallets.ts';

const SEME = 20261215;
function rng(seed: number) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const NOW = '2026-12-15T09:00:00.000Z';
let seq = 0;
const ctx = (now = NOW): Context => ({ now, id: () => `id-${++seq}`, actor: 'admin-prova' });
const act = (s: State, a: Action, now = NOW) => applyAction(s, a, ctx(now));

/** Articolo PROVA con la sua regola di pedana; carico automatico in Area PROVA; interruttore come chiesto. */
function base(opts: { perLayer?: number; layers?: number; unitsPerBox?: number; on?: boolean } = {}): State {
  let s = act(initialState(), { type: 'product.add', product: { code: 'PROVA01', name: 'Cornetto PROVA', kind: 'finished', unit: 'confezioni', unitsPerBox: opts.unitsPerBox ?? 12, minStock: 0, ...(opts.perLayer ? { cartonsPerLayer: opts.perLayer } : {}), ...(opts.layers ? { layersPerPallet: opts.layers } : {}) } });
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: 'LOT-PROVA', expiry: '2027-12-31', area: 'Area PROVA', quantity: 12 } });
  s.settings = { productionArea: 'Area PROVA' };
  if (opts.on !== false) s = act(s, { type: 'pallet.config', on: true });
  return s;
}
/** Avvia una lavorazione manuale, conta `cartons` e la chiude con `scrap` scarti. */
// Unione con main (#91, lotto a mano): il lotto non può essere dopo il giorno della produzione: lotto = giorno di now.
const lotOfDay = (now: string) => `${now.slice(2, 4)}${now.slice(5, 7)}${now.slice(8, 10)}`;
function produce(s: State, cartons: number, scrap = 0, now = NOW): State {
  s = act(s, { type: 'production.start', code: 'PROVA01', operator: 'Operatore PROVA', ident: 'I1', lotCode: lotOfDay(now), expiry: '2027-12-15' }, now);
  const id = s.sessions.find(x => x.status === 'active')!.id;
  if (cartons) s = act(s, { type: 'production.count', sessionId: id, cartons }, now);
  return act(s, { type: 'production.close', sessionId: id, ...(scrap ? { scrapCartons: scrap, note: 'Scarti PROVA' } : {}) }, now);
}
const born = (s: State, src?: string) => (s.pallets ?? []).filter(p => !src || p.src === src);
const sizes = (ps: CellPallet[]) => ps.filter(p => p.s !== 'z').map(p => p.r.reduce((a, [, n]) => a + n, 0));
const lastSession = (s: State) => s.sessions[s.sessions.length - 1];

test('C2: 130 cartoni 9×6 → 54, 54, 22; 9×7 → 63, 63, 4; codici unici e in fila', () => {
  for (const [layers, want] of [[6, [54, 54, 22]], [7, [63, 63, 4]]] as const) {
    const s = produce(base({ perLayer: 9, layers }), 130);
    const ps = born(s);
    assert.deepEqual(sizes(ps), want);
    const session = lastSession(s);
    for (const p of ps) {
      assert.equal(p.s, 'n'); assert.equal(p.src, session.id); assert.equal(p.d, '2026-12-15');
      assert.deepEqual(p.r.map(([lot]) => lot), [session.loadedLotId]);
      assert.match(p.c, /^P261215\d{4}$/);
    }
    assert.equal(new Set(ps.map(p => p.c)).size, ps.length, 'codici unici');
    assert.deepEqual(ps.map(p => p.c), [...ps.map(p => p.c)].sort(), 'codici in fila');
    assert.equal(s.palletCfg!.seq, ps.length);
  }
});

test('regola di base 9×6 se l’articolo non ha la pedana; 72 con 9×8; scarti esclusi', () => {
  assert.deepEqual(sizes(born(produce(base(), 60))), [54, 6]);
  assert.deepEqual(sizes(born(produce(base({ perLayer: 9, layers: 8 }), 150))), [72, 72, 6]);
  assert.deepEqual(sizes(born(produce(base({ perLayer: 9, layers: 6 }), 130, 22))), [54, 54]);
  assert.deepEqual(birthSplit(0, 54), []);
  assert.deepEqual(birthSplit(54, 54), [54]);
  assert.deepEqual(birthSplit(55, 54), [54, 1]);
});

test('interruttore spento (o mai acceso): nessuna pedana, nessuna chiave pallets; tutto come oggi', () => {
  const off = produce(base({ on: false }), 130);
  assert.equal('pallets' in off, false); assert.equal('palletCfg' in off, false);
  let spento = act(base(), { type: 'pallet.config', on: false });
  spento = produce(spento, 130);
  assert.deepEqual(spento.pallets, []);
});

test('nessun doppione: birthSync ripetuto sulla stessa chiusura non cambia niente', () => {
  const s = produce(base({ perLayer: 9, layers: 6 }), 130);
  const session = lastSession(s);
  const again = structuredClone(s);
  birthSync(again, { type: 'production.close', sessionId: session.id }, ctx());
  birthSync(again, { type: 'production.close', sessionId: session.id }, ctx());
  assert.deepEqual(again, s);
  // un’altra azione qualunque non fa nascere niente
  birthSync(again, { type: 'pallet.config', on: true }, ctx());
  assert.deepEqual(again, s);
});

test('chiusura dal ponte (deviceClose): nascono le pedane come a mano', () => {
  let s = base({ perLayer: 9, layers: 7 });
  s = applyAction(s, { type: 'production.start', code: 'PROVA01', operator: 'Operatore PROVA', ident: 'I1', lotCode: '261215', expiry: '2027-12-15', counting: 'device' }, { ...ctx(), devicesEnabled: true });
  const id = s.sessions.find(x => x.status === 'active')!.id;
  s = applyAction(s, { type: 'production.deviceClose', sessionId: id, eventId: 'ev-PROVA-1', cartons: 130, counterStart: 0, counterEnd: 130, closedAt: NOW }, { ...ctx(), device: { id: 'ponte-PROVA' }, devicesEnabled: true });
  assert.deepEqual(sizes(born(s, id)), [63, 63, 4]);
});

test('carico automatico spento o senza area: nessuna pedana (la pedana nasce solo dalla merce caricata)', () => {
  let s = base();
  s.settings = { productionArea: 'Area PROVA', autoLoad: false };
  s = produce(s, 130);
  assert.deepEqual(s.pallets, []);
});

test('correzione della produzione: la pedana resto si aggiorna, mai una pedana intera toccata se basta il resto', () => {
  const adjust = (s: State, delta: number) => act(s, { type: 'production.adjust', sessionId: lastSession(s).id, delta, reason: 'Conta PROVA', responsible: 'Resp PROVA' });
  const s0 = produce(base({ perLayer: 9, layers: 6 }), 130);
  assert.deepEqual(sizes(born(adjust(s0, 10))), [54, 54, 32]);
  assert.deepEqual(sizes(born(adjust(s0, 40))), [54, 54, 54, 8]);
  assert.deepEqual(sizes(born(adjust(s0, -5))), [54, 54, 17]);
  // −30: il resto (22) va a zero e si chiude, gli altri 8 escono dall’ultima intera
  const meno = adjust(s0, -30);
  assert.deepEqual(sizes(born(meno)), [54, 46]);
  const chiusa = born(meno).find(p => p.s === 'z')!;
  assert.equal(chiusa.why, 'correzione della produzione');
  assert.equal(new Set(born(meno).map(p => p.c)).size, 3, 'nessun codice riusato');
  // una pedana già in uscita (k) non si tocca: il resto viene dalle altre
  const k = structuredClone(s0); k.pallets![2].s = 'k';
  assert.deepEqual(sizes(born(adjust(k, -5))), [54, 49, 22]);
  // lavorazione chiusa con 0 cartoni e poi corretta in più: nascono adesso
  const zero = produce(base({ perLayer: 9, layers: 6 }), 0);
  assert.deepEqual(zero.pallets, []);
  assert.deepEqual(sizes(born(adjust(zero, 60))), [54, 6]);
});

test('lavorazione chiusa a interruttore spento: acceso dopo, una correzione non fa nascere pedane (collaudo P2, R1)', () => {
  const adjust = (s: State, delta: number) => act(s, { type: 'production.adjust', sessionId: lastSession(s).id, delta, reason: 'Conta PROVA', responsible: 'Resp PROVA' }, '2026-12-15T10:05:00.000Z');
  let s = produce(base({ perLayer: 9, layers: 6, on: false }), 130);
  s = act(s, { type: 'pallet.config', on: true }, '2026-12-15T10:00:00.000Z');
  // i 10 cartoni in più vanno sulla pedana resto che c’è già in reparto (senza codice): nessun Foglio pedana nuovo
  const piu = adjust(s, 10);
  assert.deepEqual(piu.pallets, []);
  assert.equal(piu.lots.find(l => l.id === lastSession(piu).loadedLotId)!.quantity, 140 * 12, 'la giacenza cambia come oggi');
  assert.deepEqual(adjust(s, -10).pallets, [], 'in meno: niente, come in più');
  // chiusa a spento con 0 cartoni: la merce entra adesso, a interruttore acceso, come per una chiusura a 0 cartoni ad acceso
  let zero = produce(base({ perLayer: 9, layers: 6, on: false }), 0);
  zero = act(zero, { type: 'pallet.config', on: true }, '2026-12-15T10:00:00.000Z');
  assert.deepEqual(sizes(born(adjust(zero, 60))), [54, 6]);
  // chiusa ad acceso con 0 cartoni, merce entrata con una correzione a spento: dopo, acceso, niente pedane (confronto giro 2, passo 356)
  let mista = produce(base({ perLayer: 9, layers: 6 }), 0);
  mista = act(mista, { type: 'pallet.config', on: false }, '2026-12-15T09:30:00.000Z');
  mista = act(mista, { type: 'production.adjust', sessionId: lastSession(mista).id, delta: 40, reason: 'Conta PROVA', responsible: 'Resp PROVA' }, '2026-12-15T09:40:00.000Z');
  mista = act(mista, { type: 'pallet.config', on: true }, '2026-12-15T10:00:00.000Z');
  assert.deepEqual(adjust(mista, 60).pallets, []);
});

test('newPalletCode: P + aammgg + 4 cifre, salta i codici già presenti, mai riusato', () => {
  const s = base();
  s.palletCfg!.seq = 9998;
  s.pallets = [{ c: 'P2612150000', s: 'n', r: [] }];
  assert.equal(newPalletCode(s, '2026-12-15'), 'P2612159999');
  assert.equal(newPalletCode(s, '2026-12-15'), 'P2612150001', 'dopo 9999 si ricomincia saltando i codici presenti');
});

test('proprietà 3 su 300 chiusure a caso (seme 20261215): cartoni sulle pedane = cartoni caricati, Lot.quantity come a interruttore spento, nessun doppione', () => {
  const r = rng(SEME);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  let on = base({ perLayer: 9, layers: 6 });
  let off = base({ perLayer: 9, layers: 6, on: false });
  let closures = 0;
  for (let i = 0; i < 300; i++) {
    const day = `2026-12-${String(1 + Math.floor(i / 12)).padStart(2, '0')}`;
    const now = `${day}T${String(6 + (i % 12)).padStart(2, '0')}:00:00.000Z`;
    // ogni tanto cambia la regola dell’articolo (vale per le chiusure dopo)
    if (r() < 0.1) {
      const rule = pick([[9, 6], [9, 7], [9, 8], [8, 5], [12, 4]] as const);
      for (const s of [on, off]) { s.products[0].cartonsPerLayer = rule[0]; s.products[0].layersPerPallet = rule[1]; }
    }
    const cartons = pick([0, 1, 4, 22, 53, 54, 55, 63, 72, 108, 130, 200, Math.floor(r() * 400)]);
    const scrap = r() < 0.2 ? Math.floor(r() * (cartons + 1)) : 0;
    on = produce(on, cartons, scrap, now); off = produce(off, cartons, scrap, now); closures++;
    const session = lastSession(on);
    // correzioni a caso (anche in meno), uguali nei due mondi; quelle impossibili falliscono in tutti e due
    if (r() < 0.35) {
      const delta = pick([-30, -10, -1, 1, 5, 40, 60]);
      const a = (id: string): Action => ({ type: 'production.adjust', sessionId: id, delta, reason: 'Conta PROVA', responsible: 'Resp PROVA' });
      let okOn = true, okOff = true;
      try { on = act(on, a(session.id), now); } catch { okOn = false; }
      try { off = act(off, a(lastSession(off).id), now); } catch { okOff = false; }
      assert.equal(okOn, okOff, 'stessa risposta con e senza pedane');
    }
    // Lot.quantity identica con e senza pedane (la nascita non tocca mai la giacenza)
    assert.deepEqual(on.lots.map(l => [l.code, l.quantity, l.blocked]), off.lots.map(l => [l.code, l.quantity, l.blocked]));
    // per ogni lavorazione: cartoni sulle sue pedane vive = cartoni caricati nel lotto
    const s = on.sessions.find(x => x.id === session.id)!;
    const want = s.loadedLotId ? Math.floor((s.loadedQuantity ?? 0) / s.unitsPerBox) : 0;
    const mine = born(on, s.id);
    assert.equal(sizes(mine).reduce((a, b) => a + b, 0), want, `lavorazione ${i}: pedane ${sizes(mine)} contro ${want}`);
    assert.ok(sizes(mine).every(n => n > 0 && n <= 72), 'nessuna pedana viva vuota o oltre la regola più alta (9×8)');
    for (const p of mine) assert.ok(p.r.every(([lot]) => lot === s.loadedLotId), 'solo il lotto della lavorazione');
  }
  assert.equal(closures, 300);
  const codes = (on.pallets ?? []).map(p => p.c);
  assert.equal(new Set(codes).size, codes.length, 'nessun codice doppio');
  assert.equal(on.palletCfg!.seq >= codes.length, true);
  assert.ok(codes.length > 300 && (on.pallets ?? []).some(p => p.s === 'z'), `prova non vuota: ${codes.length} pedane, alcune chiuse da correzioni`);
});

test('Produzione: «N pedane nate oggi» conta solo le pedane nate dalla produzione in quel giorno', () => {
  let s = produce(base({ perLayer: 9, layers: 6 }), 130);
  s = produce(s, 60, 0, '2026-12-16T09:00:00.000Z');
  assert.equal(bornOn(s, '2026-12-15'), 3);
  assert.equal(bornOn(s, '2026-12-16'), 2);
  s.pallets!.push({ c: 'P2612150099', s: 'b', r: [] }); // foglio PEDANA NUOVA bianco: non è nato dalla produzione
  assert.equal(bornOn(s, '2026-12-15'), 3);
  assert.equal(bornOn({}, '2026-12-15'), 0);
  assert.equal(PEDANE.bornToday(1), '1 pedana nata oggi');
  assert.equal(PEDANE.bornToday(3), '3 pedane nate oggi');
  assert.equal(parolaVietata(PEDANE.bornToday(3)), undefined);
});
