/**
 * Pedane P11 (15/12/2026): Magazzino dal vivo, modello puro (lib/pallets-live.ts). Casi V di architetto.md v3.1
 * («Magazzino dal vivo (P11)») come prove: V1-V3, V6, V9, V10, V12, V13, V16, V17, più la prova a caso a seme fisso
 * 20261215 su 300 sequenze di righe dello storico. Cella dei casi G (ordine 125, Rossi PROVA, minimo 70%). Solo dati di prova.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, type State } from '../lib/domain.ts';
import { readDetail, type CellPallet, type PalletRead } from '../lib/pallets.ts';
import { addRows, fermoRemedy, liveDelay, liveModel, orderLine, otherGoodLot, palletsByPlace, pollDelay, serverSkew, VIVO, VIVO_RITMO, whoOf, type LiveRead, type LiveRow } from '../lib/pallets-live.ts';
import { PEDANE, parolaVietata } from '../lib/pedane-parole.ts';
import { seeded } from './fixtures/pallets-demo.ts';

const TODAY = '2026-12-15';
const P31 = 'P2612150031', P07 = 'P2612150007', P40 = 'P2612150040', P50 = 'P2612150050', P60 = 'P2612150060', P70 = 'P2612150070', N91 = 'P2612150091';
const L1 = 'lot-l1', L2 = 'lot-l2', L3 = 'lot-l3', L4 = 'lot-l4', LY = 'lot-y';
const SHEET = 'SPROVA125';

function cella(opts: { qty?: number; loaded?: number } = {}): State {
  const s = initialState();
  s.products.push(
    { id: 'px', code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
    { id: 'py', code: 'Y-PROVA', name: 'Treccia PROVA', kind: 'finished', unit: 'cartoni', unitsPerBox: 1, minStock: 0 },
  );
  const lot = (id: string, productId: string, code: string, expiry: string) => ({ id, productId, code, expiry, area: 'cella', quantity: 500, blocked: id === L3 ? 500 : 0 });
  s.lots.push(lot(L1, 'px', '261201', '2027-12-01'), lot(L2, 'px', '261210', '2027-12-10'), lot(L3, 'px', '261203', '2027-12-03'), lot(L4, 'px', '261101', '2026-12-20'), lot(LY, 'py', '261205', '2027-12-05'));
  s.customers = [{ id: 'c-rossi', code: '9101', name: 'Rossi PROVA', minResidualPercent: 70 } as never];
  s.orders.push({ id: '125', customer: 'Rossi PROVA', customerId: 'c-rossi', destination: 'Via Prova 1', status: 'reserved', lines: [{ lotId: L1, quantity: opts.qty ?? 54, shipped: 0 }], documents: [] } as never);
  s.palletCfg = { on: true, seq: 100, blank: 20 };
  const P = (c: string, r: [string, number][], l: string, extra: Partial<CellPallet> = {}): CellPallet => ({ c, s: 'c', r, l, d: '2026-12-14', ...extra });
  s.pallets = [
    P(P31, [[L1, 54]], 'LA03', opts.loaded ? { s: 'k', o: '125' } : {}), P(P07, [[L1, 24]], 'LB01'), P(P40, [[L2, 54]], 'LA05'), P(P50, [[L3, 54]], 'LC02'),
    P(P60, [[LY, 30], [L1, 6]], 'LD01'), P(P70, [[L4, 54]], 'LE01'), { c: N91, s: 'b', r: [] },
  ];
  return s;
}
const at = (hhmm: string, day = TODAY) => `${day}T${hhmm}:00.000Z`;
let k = 0;
/** Una riga dello storico come la scrive il server: ora del salvataggio, testo fisso di readDetail. */
const rr = (r: PalletRead, saved = r.at, actor = 'magazzino@esempio.it'): LiveRow => ({ id: `r${String(++k).padStart(5, '0')}`, at: saved, action: 'pallet.read', detail: readDetail(r), actor });
const act = (action: string, detail: string, saved: string, actor = 'magazzino@esempio.it'): LiveRow => ({ id: `a${String(++k).padStart(5, '0')}`, at: saved, action, detail, actor });
const rd = (t: string, code: string, esito: PalletRead['esito'] = 'ok', extra: Partial<PalletRead> = {}): PalletRead => ({ at: at(t), code, esito, ...extra });

test('V1: lettura giusta = una riga con ora, chi, pedana, posto, lotto, cartoni', () => {
  const reads = addRows([], [rr(rd('08:00', P31, 'ok', { l: 'LA03', lot: L1, n: 54 }))]);
  const live = liveModel(cella(), reads, TODAY);
  assert.equal(live.letture.length, 1);
  const r = live.letture[0] as LiveRead;
  assert.deepEqual([r.at, r.chi, r.code, r.l, r.lot, r.n, r.esito], [at('08:00'), 'magazzino', P31, 'LA03', L1, 54, 'ok']);
  assert.deepEqual(live.fermi, []);
  assert.equal(whoOf('teo@esempio.it'), 'teo'); assert.equal(whoOf(null), undefined); assert.equal(whoOf('@x'), undefined);
});

test('V2/V3: FERMO con il rimedio scritto; dopo la giusta per lo stesso ordine esce da «in corso», le righe restano', () => {
  const s = cella();
  let reads = addRows([], [rr(rd('09:00', SHEET, 'ok', { o: '125' })), rr(rd('09:01', P50, 'fermo', { why: PEDANE.lotBlocked, l: 'LC02', lot: L3, n: 54 }))]);
  let live = liveModel(s, reads, TODAY);
  assert.equal(live.fermi.length, 1);
  assert.equal(live.fermi[0].code, P50);
  assert.equal(live.fermi[0].o, '125', 'ordine dal Foglio di carico letto prima');
  assert.deepEqual(fermoRemedy(s, live.fermi[0], TODAY), [VIVO.goRemedy('LA03'), VIVO.otherGood('261210', 'LA05')]);
  assert.equal(VIVO.goRemedy('LA03'), 'Il magazziniere va al posto LA03. Se non la trova: cambia il lotto dell’ordine');
  // Rileggere il foglio non toglie il FERMO; la pedana giusta sì.
  reads = addRows(reads, [rr(rd('09:02', SHEET, 'ok', { o: '125' }))]);
  assert.equal(liveModel(s, reads, TODAY).fermi.length, 1);
  reads = addRows(reads, [rr(rd('09:03', P31, 'ok', { l: 'LA03', lot: L1, n: 54 }))]);
  // Correzione 2 (difetto 12): la lettura giusta da sola non chiude il FERMO; il Carica della pedana giusta sì.
  assert.equal(liveModel(s, reads, TODAY).fermi.length, 1);
  Object.assign(s.pallets!.find(p => p.c === P31)!, { s: 'k', o: '125' });
  live = liveModel(s, reads, TODAY);
  assert.deepEqual(live.fermi, []);
  assert.equal(live.letture.length, 4);
  assert.equal(live.letture[2].esito, 'fermo', 'la riga rossa resta');
});

test('rimedio senza altro lotto buono e senza pedana giusta; L4 sotto il minimo del cliente non è proposto', () => {
  const s = cella();
  s.pallets = s.pallets!.filter(p => p.c !== P40 && p.c !== P31 && p.c !== P07 && p.c !== P60);
  assert.equal(otherGoodLot(s, '125', TODAY), undefined, 'L4 scade il 20/12: sotto il 70% di Rossi');
  assert.deepEqual(fermoRemedy(s, { at: at('09:00'), code: P50, esito: 'fermo', o: '125' }, TODAY), [VIVO.noneRemedy]);
  assert.deepEqual(fermoRemedy(s, { at: at('09:00'), code: P50, esito: 'fermo', dopo: 'Leggi di nuovo' }, TODAY), ['Leggi di nuovo']);
});

test('V16: lettura arancione = riga «Non è quella», mai in FERMO in corso', () => {
  const reads = addRows([], [rr(rd('09:00', SHEET, 'ok', { o: '125' })), rr(rd('09:01', P40, 'att', { why: PEDANE.otherLot }))]);
  const live = liveModel(cella(), reads, TODAY);
  assert.deepEqual(live.fermi, []);
  assert.equal(live.letture[0].esito, 'att');
});

test('V6: ritmo 3 s con una lettura negli ultimi 15 minuti, altrimenti 10 s; «alto» 5/15 s', () => {
  const now = Date.parse(at('10:00'));
  assert.equal(pollDelay(at('09:50'), now), 3_000);
  assert.equal(pollDelay(at('09:44'), now), 10_000);
  assert.equal(pollDelay(undefined, now), 10_000);
  assert.equal(pollDelay(at('09:50'), now, true), 5_000);
  assert.equal(pollDelay(at('09:00'), now, true), 15_000);
  assert.deepEqual([VIVO_RITMO.normale.state, VIVO_RITMO.alto.state, VIVO_RITMO.failAfter, VIVO_RITMO.page], [5_000, 10_000, 3, 100]);
});

test('V6 con l’orologio del PC sbagliato: il ritmo usa l’ora del server (serverTime e ora del salvataggio), non quella del PC', () => {
  // Collaudo P11, difetto 2: PC avanti di 20 minuti = 3 richieste in 30 s invece di 10.
  const server = Date.parse(at('10:00'));
  const recent = addRows([], [rr(rd('09:57', P31), at('09:58'))]);
  const old = addRows([], [rr(rd('09:43', P31), at('09:44'))]);
  for (const skewMin of [-30, -20, 0, 20, 30]) {
    const pc = server + skewMin * 60_000;
    const skew = serverSkew(at('10:00'), pc);
    assert.equal(skew, skewMin ? -skewMin * 60_000 : 0, `scarto ${skewMin} min`);
    assert.equal(liveDelay(recent, pc + skew), 3_000, `lettura di 2 minuti fa, PC a ${skewMin} min: ritmo 3 s`);
    assert.equal(liveDelay(recent, pc + skew, true), 5_000);
    assert.equal(liveDelay(old, pc + skew), 10_000, `lettura di 16 minuti fa, PC a ${skewMin} min: ritmo 10 s`);
    assert.equal(liveDelay([], pc + skew), 10_000);
  }
  // serverTime rovinato: nessuno scarto (si torna all'orologio del PC, come prima).
  for (const bad of ['', 'ieri', 'NaN']) assert.equal(serverSkew(bad, server), 0, bad);
});

test('V9: ordine da 78 con 54 sulle pedane in uscita: «54 di 78», prossima «Vai al posto LB01, pedana …0007»', () => {
  const s = cella({ qty: 78, loaded: 54 });
  const live = liveModel(s, addRows([], [rr(rd('09:00', SHEET, 'ok', { o: '125' }))]), TODAY);
  assert.deepEqual(live.ordini, [{ orderId: '125', letti: 54, dovuti: 78 }]);
  assert.equal(VIVO.ofDue(54, 78), '54 di 78 cartoni');
  const line = orderLine(s, '125', TODAY);
  assert.equal(line.next, 'Vai al posto LB01, pedana …0007');
  assert.equal(line.done, false);
  assert.equal(line.name, 'Rossi PROVA');
});

test('V15 (modello): ordine completo = done, la pagina mostra «Conferma del carico»', () => {
  const s = cella({ qty: 54, loaded: 54 });
  const live = liveModel(s, [], TODAY);
  assert.deepEqual(live.ordini, [{ orderId: '125', letti: 54, dovuti: 54 }]);
  assert.equal(orderLine(s, '125', TODAY).done, true);
});

test('V10: solo le letture di oggi (giorno di Roma)', () => {
  const reads = addRows([], [rr({ at: '2026-12-14T22:30:00.000Z', code: P31, esito: 'fermo' }), rr({ at: '2026-12-14T23:30:00.000Z', code: P07, esito: 'ok' })]);
  const live = liveModel(cella(), reads, TODAY);
  assert.deepEqual(live.letture.map(r => r.code), [P07], 'le 23:30 UTC sono già il 15 a Roma');
  assert.deepEqual(live.fermi, [], 'il FERMO di ieri non è in corso');
});

test('V12: stesse righe due volte = nessun doppione; righe rovinate scartate', () => {
  const rows = [rr(rd('09:00', P31)), rr(rd('09:01', P07)), { id: 'rotta', at: at('09:02'), action: 'pallet.read', detail: 'testo qualsiasi' }];
  const a = addRows([], rows);
  const b = addRows(a, rows);
  assert.equal(a.length, 2);
  assert.deepEqual(b, a);
});

test('V13: lettura a metà gesto visibile subito; a gesto finito sotto compare «fatto: Sposta …»', () => {
  const s = cella();
  let reads = addRows([], [rr(rd('09:00', SHEET, 'ok', { o: '125' }), at('09:00'))]);
  reads = addRows(reads, [rr(rd('09:01', P07, 'ok', { l: 'LB01', lot: L1, n: 24 }), at('09:01'))]);
  let live = liveModel(s, reads, TODAY);
  assert.deepEqual(live.letture.map(r => r.code), [P07, SHEET], 'la pedana a metà gesto è già una riga');
  // La PEDANA NUOVA chiude il gesto: riga pallet.read + riga dell'azione nello stesso salvataggio (ordine di id a caso).
  const saved = at('09:02');
  const action = act('pallet.move', 'Sposta cartoni: 20 cartoni da P2612150007 a P2612150091 per l’ordine 125 (lotto 261201)', saved);
  reads = addRows(reads, [action, rr(rd('09:02', N91), saved)]);
  live = liveModel(s, reads, TODAY);
  const top = live.letture[0] as LiveRead;
  assert.equal(top.code, N91);
  assert.deepEqual(top.fatto.map(f => f.text), [action.detail]);
  assert.equal(VIVO.done('Sposta 20 su …0091'), 'fatto: Sposta 20 su …0091');
  // Azione arrivata in un giro dopo la sua lettura (pagina da 100): si attacca lo stesso, una volta sola.
  const late = act('pallet.load', 'Carica: P2612150031 con 54 cartoni per l’ordine 125', at('09:01'));
  reads = addRows(addRows(reads, [late]), [late]);
  assert.deepEqual((reads.find(r => r.code === P07) as LiveRead).fatto.map(f => f.id), [late.id]);
});

test('V17: rete persa, 4 scansioni salvate insieme dopo: tutte, in ordine di ora vera', () => {
  const saved = at('09:10');
  const four = ['09:05', '09:06', '09:07', '09:08'].map((t, i) => rr(rd(t, [SHEET, P31, N91, P07][i], 'ok', i === 0 ? { o: '125' } : {}), saved));
  const live = liveModel(cella(), addRows([], [four[2], four[0], four[3], four[1]]), TODAY);
  assert.deepEqual(live.letture.map(r => r.at), [at('09:08'), at('09:07'), at('09:06'), at('09:05')]);
});

test('pedane per posto: mista in giallo, bloccata in rosso, bianche e in uscita fuori', () => {
  const s = cella({ loaded: 54 });
  s.pallets!.push({ c: 'P2612150099', s: 'n', r: [[L2, 10]] });
  const g = palletsByPlace(s);
  assert.deepEqual(g.map(x => x.place), ['LA05', 'LB01', 'LC02', 'LD01', 'LE01', '']);
  assert.equal(g.find(x => x.place === 'LD01')!.pallets[0].mixed, true);
  assert.equal(g.find(x => x.place === 'LC02')!.pallets[0].blocked, true);
  assert.equal(g.find(x => x.place === 'LB01')!.pallets[0].text, '261201 · 24 cartoni');
});

test('scritte di P11: nessuna parola vietata', () => {
  const out: string[] = [];
  for (const v of Object.values(VIVO)) {
    if (typeof v === 'string') out.push(v);
    else for (const a of [[1, 2], ['LA03', 'LA05'], ['Rossi PROVA']]) out.push((v as (...x: unknown[]) => string)(...a));
  }
  for (const t of out) assert.equal(parolaVietata(t), undefined, t);
});

test('prova a caso, seme 20261215, 300 sequenze: nessuna persa o doppia, ordine d\'arrivo indifferente, FERMO solo rossi non risolti', () => {
  const rnd = seeded(20261215);
  const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
  const s = cella();
  // Correzione 2 (difetto 12): …0007 è già caricata per il 125 (24 di 54), così una sua lettura giusta dopo un FERMO è un Carica.
  Object.assign(s.pallets!.find(p => p.c === P07)!, { s: 'k', o: '125' });
  const loadedFor = (code: string, o: string) => s.pallets!.some(p => p.c === code && p.s === 'k' && p.o === o);
  const codes = [SHEET, 'SPROVA130', P31, P07, P40, P50, P60, N91, 'LA03', 'LB01'];
  const people = ['magazzino@esempio.it', 'secondo@esempio.it'];
  let inCorsoTot = 0, risoltiTot = 0, fattoTot = 0;
  for (let i = 0; i < 300; i++) {
    const rows: LiveRow[] = [];
    const n = 1 + Math.floor(rnd() * 25);
    let minute = 0;
    for (let j = 0; j < n; j++) {
      minute += 1 + Math.floor(rnd() * 3);
      const code = pick(codes);
      const esito = code.startsWith('S') ? 'ok' : pick(['ok', 'ok', 'att', 'fermo'] as const);
      const r: PalletRead = { at: `${TODAY}T08:${String(minute % 60).padStart(2, '0')}:${String(Math.floor(minute / 60)).padStart(2, '0')}.000Z`, code, esito, ...(code.startsWith('S') ? { o: code === SHEET ? '125' : '130' } : {}) };
      rows.push(rr(r, rnd() < 0.3 && rows.length ? rows[rows.length - 1].at : r.at, pick(people)));
      if (rnd() < 0.1) rows.push(act('pallet.place', 'Metti al posto: prova', rows[rows.length - 1].at, rows[rows.length - 1].actor ?? ''));
    }
    // Arrivo in due giri a caso, con righe ripetute.
    const cut = Math.floor(rnd() * rows.length);
    const shuffled = [...rows].sort(() => rnd() - 0.5);
    const a = addRows(addRows([], rows.slice(0, cut)), [...rows.slice(Math.max(0, cut - 2))]);
    const b = addRows([], shuffled);
    const ids = rows.filter(r => r.action === 'pallet.read').map(r => r.id);
    assert.deepEqual(a.map(r => r.id).sort(), [...ids].sort(), `seq ${i}: tutte, una volta`);
    const la = liveModel(s, a, TODAY), lb = liveModel(s, b, TODAY);
    assert.deepEqual(la.letture.map(r => r.at), lb.letture.map(r => r.at), `seq ${i}: ordine d'arrivo indifferente`);
    assert.deepEqual(la.fermi.map(r => `${r.at}${r.code}`).sort(), lb.fermi.map(r => `${r.at}${r.code}`).sort(), `seq ${i}: stessi FERMO`);
    for (let x = 1; x < la.letture.length; x++) assert.ok(la.letture[x - 1].at >= la.letture[x].at, `seq ${i}: nuove in alto`);
    for (const f of la.fermi) assert.equal(f.esito, 'fermo', `seq ${i}: solo rossi`);
    const fermiAll = la.letture.filter(r => r.esito === 'fermo');
    for (const f of fermiAll) {
      const inCorso = la.fermi.includes(f);
      if (inCorso) inCorsoTot++; else risoltiTot++;
      const key = (r: PalletRead) => r.o ? 'o' + r.o : 'c' + (r as LiveRead).chi;
      const solved = la.letture.some(x => x.at > f.at && x.esito === 'ok' && /^P\d{10}$/.test(x.code) && key(x) === key(f) && (!f.o || loadedFor(x.code, f.o)));
      if (!la.letture.some(x => x.at === f.at && x !== f)) assert.equal(inCorso, !solved, `seq ${i}: FERMO in corso solo senza una giusta dopo (con l’ordine: un Carica)`);
    }
    const actions = rows.filter(r => r.action === 'pallet.place').map(r => r.id);
    const attached = a.flatMap(r => r.fatto.map(f => f.id));
    assert.equal(new Set(attached).size, attached.length, `seq ${i}: azioni una volta sola`);
    for (const id of attached) assert.ok(actions.includes(id));
    fattoTot += attached.length;
  }
  // La prova non è vuota: ci sono FERMO in corso, FERMO risolti e azioni attaccate.
  assert.ok(inCorsoTot > 50 && risoltiTot > 50 && fattoTot > 50, `in corso ${inCorsoTot}, risolti ${risoltiTot}, fatto ${fattoTot}`);
});
