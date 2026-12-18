/**
 * Flusso completo, F1 (collaudo fase 1, difetti 1 e 2): il cartone rotto chiuso nella conferma resta fuori dalla merce
 * libera finché non c'è lo scarto con brokenOf, anche negli eventi dopo la conferma (entrata, blocco, rettifica,
 * spostamento, nuovo ordine, partenza). «Annulla pronto», l'annullamento dell'ordine e la perdita del pronto per il lotto
 * diverso di un altro ordine si rifiutano finché c'è uno scarto da registrare; la partenza si rifiuta finché il
 * «da decidere» del laboratorio non ha la risposta dell'amministrazione. Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { DomainError, reservationIndex, type Action, type State } from '../lib/domain.ts';
import { act, base, check, customer, dispatch, lastOrder, lotId, newOrder, NOW, order, rejects, send } from './helpers/carichi-prova.ts';

const lines = (s: State, id: string) => order(s, id).lines.map(l => [s.lots.find(x => x.id === l.lotId)!.code, l.quantity]);
const P = (s: State, orderId: string, extra: Record<string, unknown>) => act(s, { type: 'order.prepare', orderId, ...extra } as Action);
const scrap = (s: State, brokenOf: Record<string, unknown>) =>
  act(s, { type: 'lot.scrap', lotId: lotId(s, '261204'), quantity: 1, fromBlocked: false, reason: 'Cartone rotto (prova)', responsible: 'Ufficio PROVA', brokenOf } as Action);
/** Ordini diversi da `skip`, senza registro: per dire «nessun altro ordine è cambiato». */
const others = (s: State, skip: string) => s.orders.filter(o => o.id !== skip).map(o => ({ id: o.id, status: o.status, lines: o.lines, toProduce: o.toProduce, prepared: o.prepared }));

/** A (Market) 261204 × 40; B (Bar) il resto di 00123; W (Forno) aspetta 3 cartoni «da produrre». A confermato con 1 rotto. */
function scenario(broken: Record<string, unknown>) {
  let s = base(); const p = s.products.find(x => x.code === '00123')!.id;
  s = newOrder(s, '8101', [['261204', 40]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261204', 160], ['261205', 100]]); const b = lastOrder(s);
  s = act(s, { type: 'order.create', order: { customerId: customer(s, '8103').id, delivery: 'ritira', waitAll: false, lines: [{ productId: p, quantity: 3 }] } });
  const w = lastOrder(s);
  s = P(s, a, { lines: [{ lotId: lotId(s, '261204'), quantity: 39, reason: 'altro', note: 'cartone rotto' }], broken: [{ lotId: lotId(s, '261204'), quantity: 1, ...broken }] });
  return { s, a, b, w };
}

for (const later of [false, true]) test(`difetto 1 (later=${later}): un’entrata dopo la conferma non dà il cartone rotto a W; lo scarto riesce`, () => {
  const { s: s0, a, w } = scenario({ later });
  assert.equal(reservationIndex(s0).get(lotId(s0, '261204')), 200, '39 di A + 160 di B + 1 cartone rotto tenuto');
  const p2 = s0.products.find(x => x.code === '00124')!.id;
  let s = act(s0, { type: 'lot.receive', lot: { productId: p2, code: '261230', expiry: '2027-12-30', area: 'Cella PROVA', quantity: 5 } });
  assert.deepEqual(lines(s, w), [], 'W resta in attesa');
  const before = others(s, a);
  s = scrap(s, { orderId: a, n: 1 });
  assert.deepEqual(others(s, a), before, 'lo scarto non tocca altri ordini');
  assert.equal(reservationIndex(s).get(lotId(s, '261204')), 199);
  check(s);
});

test('difetto 1: «Annulla pronto» con lo scarto da registrare si rifiuta; dopo lo scarto si annulla e il cartone non torna', () => {
  const { s: s0, a, w } = scenario({ later: true });
  rejects(() => act(s0, { type: 'order.unprepare', orderId: a, reason: 'Prova' }), 'Nel pronto c’è un cartone rotto con lo scarto da registrare (00123 lotto 261204 × 1): registra prima lo scarto, poi annulla il pronto.');
  rejects(() => act(s0, { type: 'order.cancel', orderId: a, reason: 'Prova' }), 'Nell’ordine c’è un cartone rotto con lo scarto da registrare (00123 lotto 261204 × 1): registra prima lo scarto, poi annulla l’ordine.');
  let s = scrap(s0, { orderId: a, n: 1 });
  s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Prova' });
  assert.deepEqual(lines(s, a), [['261204', 39]], 'il cartone rotto non torna merce buona');
  assert.deepEqual(lines(s, w), [], 'W non lo prende');
  check(s);
});

test('difetto 1: un ordine pronto con lo scarto da registrare non perde il pronto per il lotto diverso di un altro', () => {
  let s = base();
  s = newOrder(s, '8103', [['261204', 160]]); const f = lastOrder(s);
  s = newOrder(s, '8101', [['261204', 40]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261205', 100]]); const b = lastOrder(s);
  s = P(s, a, { lines: [{ lotId: lotId(s, '261204'), quantity: 39, reason: 'altro', note: 'cartone rotto' }], broken: [{ lotId: lotId(s, '261204'), quantity: 1, later: false }] });
  // B prende 10 di 261204 al posto di 261205: perde prima Forno, che non è pronto; A resta pronto.
  const swaps = [{ fromLotId: lotId(s, '261205'), toLotId: lotId(s, '261204'), quantity: 10 }];
  const ok = P(s, b, { swaps, accept: [f] });
  assert.equal(order(ok, a).status, 'prepared');
  check(ok);
  // Con Forno pronto perde prima A (creato dopo): si rifiuta finché c'è lo scarto da registrare.
  s = act(s, { type: 'order.prepare', orderId: f } as Action);
  rejects(() => P(s, b, { swaps, accept: [a, f] }), 'L’ordine Market PROVA Bianchi è pronto e ha un cartone rotto con lo scarto da registrare (00123 lotto 261204 × 1): registra prima lo scarto, poi conferma questo carico.');
  s = scrap(s, { orderId: a, n: 1 });
  const after = P(s, b, { swaps, accept: [a] });
  assert.equal(order(after, a).status, 'reserved', 'dopo lo scarto A perde il pronto come prima');
  check(after);
});

test('difetto 2: «da decidere» del laboratorio resta finché l’amministrazione risponde; niente partenza prima', () => {
  const { s: s0, a } = scenario({ decide: true });
  rejects(() => act(s0, { type: 'order.unprepare', orderId: a, reason: 'Rifaccio (prova)' }), 'Nel pronto c’è un cartone rotto con lo scarto da registrare (00123 lotto 261204 × 1): registra prima lo scarto, poi annulla il pronto.');
  let d = send(s0, [a]);
  d = act(d, { type: 'ts.issue', entries: [{ ref: order(d, a).ts!.ref, number: '812', date: '2026-12-11' }], source: 'mano' });
  rejects(() => dispatch(d, a), 'Cartone rotto da decidere (00123 lotto 261204 × 1): prima l’amministrazione risponde se il cliente lo vuole dopo e registra lo scarto, poi si registra la partenza.');
  d = scrap(d, { orderId: a, n: 1, later: false });
  d = dispatch(d, a);
  assert.equal(order(d, a).status, 'dispatched');
  check(d);
});

test('il cartone tenuto non si blocca, non si rettifica e non si sposta: si scarta con brokenOf', () => {
  let s = base();
  s = newOrder(s, '8101', [['261204', 40]]); const a = lastOrder(s);
  s = newOrder(s, '8102', [['261204', 160]]);
  s = P(s, a, { lines: [{ lotId: lotId(s, '261204'), quantity: 39, reason: 'altro', note: 'cartone rotto' }], broken: [{ lotId: lotId(s, '261204'), quantity: 1, later: false }] });
  // Tutto il lotto è di A (pronto), di B e del cartone tenuto: B torna «da produrre» per il blocco di 1, poi più niente.
  const L = lotId(s, '261204');
  const msg = 'Nel lotto 261204 c’è 1 CRT del cartone rotto con lo scarto da registrare: registra prima lo scarto dal carico.';
  rejects(() => act(s, { type: 'lot.block', lotId: L, blocked: 161 }), /nell’ordine Market PROVA Bianchi, già pronto: non farlo partire|cartone rotto con lo scarto da registrare/);
  rejects(() => act(s, { type: 'lot.adjust', lotId: L, delta: -161, reason: 'Prova', responsible: 'Ufficio PROVA' }), /prenotato dall’ordine Market PROVA Bianchi, che è pronto|cartone rotto con lo scarto da registrare/);
  // Senza ordini pronti sul lotto (A partito) resta solo il cartone tenuto: il messaggio lo dice.
  let d = send(s, [a]);
  d = act(d, { type: 'ts.issue', entries: [{ ref: order(d, a).ts!.ref, number: '812', date: '2026-12-11' }], source: 'mano' });
  d = dispatch(d, a);
  rejects(() => act(d, { type: 'lot.block', lotId: L, blocked: 161 }), msg);
  rejects(() => act(d, { type: 'lot.adjust', lotId: L, delta: -161, reason: 'Prova', responsible: 'Ufficio PROVA' }), msg);
  rejects(() => act(d, { type: 'lot.transfer', lotId: L, quantity: 161, area: 'Cella PROVA 2' }), msg);
  d = scrap(d, { orderId: a, n: 1 });
  check(d);
});

/**
 * Prova a caso (seme fisso, 360 casi), regola 6 del costruttore. Dopo una conferma con cartone rotto (Sì, No o
 * «da decidere») girano da 1 a 4 eventi a caso: entrata di un altro articolo o dello stesso, blocco, rettifica in meno,
 * spostamento, nuovo ordine in attesa, «Annulla pronto», annullamento dell'ordine, partenza. Proprietà: (1) ogni stato
 * salvato è valido; (2) alla fine lo scarto con brokenOf riesce sempre; (3) lo scarto non cambia nessun altro ordine.
 * Con ESITI_FILE gli esiti di ogni caso si scrivono in un file (confronto fra il commit di prima e quello nuovo).
 */
test('prova a caso (seme fisso, 360 casi): il cartone rotto resta fuori fino allo scarto, lo scarto riesce sempre', () => {
  let seed = 20261215;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const esiti: string[] = []; const falliti: string[] = [];
  const names = ['entrata 00124', 'entrata 00123', 'blocco', 'rettifica', 'annulla pronto', 'annulla ordine', 'partenza', 'nuovo ordine', 'sposta'];
  for (let k = 0; k < 360; k++) {
    let s = base(); const p = s.products.find(x => x.code === '00123')!.id; const p2 = s.products.find(x => x.code === '00124')!.id;
    const qa = int(2, 40);
    s = newOrder(s, '8101', [['261204', qa]]); const a = lastOrder(s);
    s = newOrder(s, '8102', rnd() < 0.7 ? [['261204', 200 - qa], ['261205', 100]] : [['261204', int(1, 200 - qa)]]);
    s = act(s, { type: 'order.create', order: { customerId: customer(s, '8103').id, delivery: 'ritira', waitAll: false, lines: [{ productId: p, quantity: int(1, 5) }] } });
    const mode = int(0, 2); const broken = mode === 0 ? { decide: true } : { later: mode === 1 }; const answer = rnd() < 0.5;
    s = P(s, a, { lines: [{ lotId: lotId(s, '261204'), quantity: qa - 1, reason: 'altro', note: 'cartone rotto' }], broken: [{ lotId: lotId(s, '261204'), quantity: 1, ...broken }], confirmPartial: true });
    const trace: string[] = [`caso ${k} ${mode === 0 ? 'da decidere' : mode === 1 ? 'Sì' : 'No'}`];
    const L = lotId(s, '261204');
    for (let e = 0, n = int(1, 4); e < n; e++) {
      const kind = int(0, names.length - 1); const lot = s.lots.find(x => x.id === L)!;
      const at = new Date(Date.parse(NOW) + (k * 10 + e + 1) * 1000).toISOString();
      try {
        if (kind === 0) s = act(s, { type: 'lot.receive', lot: { productId: p2, code: '261230', expiry: '2027-12-30', area: 'Cella PROVA', quantity: int(1, 5) } }, at);
        else if (kind === 1) s = act(s, { type: 'lot.receive', lot: { productId: p, code: `26123${e}`, expiry: '2027-12-30', area: 'Cella PROVA', quantity: int(1, 5) } }, at);
        else if (kind === 2) s = act(s, { type: 'lot.block', lotId: L, blocked: int(0, lot.quantity) }, at);
        else if (kind === 3) s = act(s, { type: 'lot.adjust', lotId: L, delta: -int(1, Math.max(1, lot.quantity)), reason: 'Prova', responsible: 'Ufficio PROVA' }, at);
        else if (kind === 4) s = act(s, { type: 'order.unprepare', orderId: a, reason: 'Prova' }, at);
        else if (kind === 5) s = act(s, { type: 'order.cancel', orderId: a, reason: 'Prova' }, at);
        else if (kind === 6) {
          let d = send(s, [a], 'DDT', at);
          d = act(d, { type: 'ts.issue', entries: [{ ref: order(d, a).ts!.ref, number: `9${k}${e}`, date: '2026-12-11' }], source: 'mano' }, at);
          s = dispatch(d, a, {}, at);
        } else if (kind === 7) s = act(s, { type: 'order.create', order: { customerId: customer(s, '8103').id, delivery: 'ritira', waitAll: false, lines: [{ productId: p, quantity: int(1, 3) }] } }, at);
        else s = act(s, { type: 'lot.transfer', lotId: L, quantity: int(1, Math.max(1, lot.quantity - lot.blocked)), area: 'Cella PROVA 2' }, at);
        check(s); trace.push(`${names[kind]}: salvato`);
      } catch (err) {
        if (!(err instanceof DomainError)) throw err;
        trace.push(`${names[kind]}: rifiutato`);
      }
    }
    const A = order(s, a);
    const entry = [...A.documents.map(d => d.prepared), A.status === 'prepared' ? A.prepared : undefined].find(x => x?.broken?.some(b => !b.scrapped));
    if (!entry) { falliti.push(`caso ${k}: voce del cartone rotto sparita`); trace.push('voce sparita'); esiti.push(trace.join(' | ')); continue; }
    const before = others(s, a);
    try {
      const r = scrap(s, { orderId: a, n: entry.n, ...(mode === 0 ? { later: answer } : {}) });
      check(r);
      if (JSON.stringify(others(r, a)) !== JSON.stringify(before)) { falliti.push(`caso ${k}: lo scarto ha cambiato altri ordini`); trace.push('scarto: altri ordini cambiati'); }
      else trace.push('scarto: riuscito');
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      falliti.push(`caso ${k}: ${err.message}`); trace.push(`scarto: RIFIUTATO (${err.message})`);
    }
    esiti.push(trace.join(' | '));
  }
  if (process.env.ESITI_FILE) writeFileSync(process.env.ESITI_FILE, esiti.join('\n') + '\n');
  assert.deepEqual(falliti, [], falliti.slice(0, 5).join('\n'));
  assert.ok(esiti.filter(x => /salvato/.test(x)).length >= 200, 'eventi salvati in abbastanza casi');
});
