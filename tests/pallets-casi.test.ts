/**
 * Pedane P9 (17/12/2026): collaudo d'insieme dei 34 casi di architetto.md v3.1 («Casi delle pedane», lettere (a)-(j) di Teo).
 * Ogni caso è una prova con il suo numero. A differenza delle prove dei singoli pezzi, qui il percorso è quello vero:
 * la giornata nasce con applyAction (articoli, cliente, lotti, ordini, interruttore), la Cella calcola il passo con
 * nextStep (ordine unico: [Foglio di carico] → pedana da cui togli → dove metti) e ogni azione o lettura passa dal
 * server, cioè da applyAction, come la manda l'iPad. I casi d'ufficio usano le funzioni delle pagine (Pedane da
 * sistemare, fogli, Cerca il lotto, conferma del carico).
 * Un caso che oggi non passa per un difetto del codice resta qui con `todo` e il nome del difetto: non si corregge qui.
 * Solo dati inventati, con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, initialState, orderSheetCode, type Action, type State } from '../lib/domain.ts';
import type { CellPallet, PalletRead } from '../lib/pallets.ts';
import { CELLA, PEDANE } from '../lib/pedane-parole.ts';
import { nextStep, type Step } from '../lib/pallets-read.ts';
import { checkLoad, confirmPrefill, planLoad } from '../lib/pallets-load.ts';
import { cassettaStep, countPlace, fixChoice, planMove, undoAction } from '../lib/pallets-move.ts';
import { palletIssues } from '../lib/pallets-issues.ts';
import { blankWarning, lotKey, sheetQueue } from '../lib/pallets-sheets.ts';
import { checkTitle, lotPallets, palletOutText, palletRowText, recallOrderIds, recallPalletData } from '../lib/lot-timeline.ts';
import { placeCode } from '../lib/pallets-places.ts';
import { recallLot } from '../lib/lot-recall.ts';
import { LINEA_START, lineaAnswer, lineaPrint, lineaSheets, lineaView } from '../lib/pallets-linea.ts';
import { seeded } from './fixtures/pallets-demo.ts';

const NOW = '2026-12-15T09:00:00.000Z', TODAY = '2026-12-15';
/** Difetto trovato dal collaudo P9: le azioni dei tocchi della Cella non arrivano al server. */
const D2 = 'DIFETTO D2 (P6, lib/pallets-load.ts planLoad): nel carico guidato, dopo Sposta verso PEDANA NUOVA, la Cella non dice «Scrivi 34 su …0003» sulla pedana da cui ha tolto';
const D3 = 'DIFETTO D3 (P4 nextStep con P5 palletFermo): la pedana con un lotto bloccato letta da sola dà 1 bip e «oppure OK», non il FERMO rosso con 3 bip';
const D4 = 'DUBBIO D4 (P6, planLoad): una mista già in cella uguale all’ordine (L1 30 + L2 24) non si Carica intera: la Cella chiede di spostare 30 su PEDANA NUOVA';
// D1 (azioni della Cella rifiutate dal server) chiuso dalla correzione 2 del 17/12/2026: le sei prove sono di nuovo normali.

let seq = 0;
const act = (s: State, action: Action, at = NOW) => applyAction(s, action, { now: at, id: () => `id-${++seq}`, actor: 'Magazzino PROVA', legacyDispatch: true });
const A = 'P2612150003', B = 'P2612150007', C = 'P2612150011', N = 'P2612150091', N2 = 'P2612150092';

type Giornata = { s: State; L1: string; L2: string; LB: string; LY: string; L4: string; cliente: string; addr: string };
/**
 * Giornata di prova: Cornetto PROVA (X, 9 × 6 = 54) con L1 261201, L2 261210, LB 261203, L4 261101 (scade il 20/12);
 * Treccia PROVA (Y) con LY 261205; Rossi PROVA vuole almeno il 70% di vita residua. Interruttore acceso, 20 fogli PEDANA NUOVA.
 */
function giornata(): Giornata {
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } } as Action);
  s = act(s, { type: 'product.add', product: { code: 'Y-PROVA', name: 'Treccia PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } } as Action);
  const [px, py] = s.products;
  s = act(s, { type: 'customer.add', customer: { code: 'R1', name: 'Rossi PROVA', minResidualPercent: 70, addresses: [{ address: 'Via PROVA 1, Verona' }] } } as Action);
  const lot = (productId: string, code: string, expiry: string, quantity = 200) => { s = act(s, { type: 'lot.receive', lot: { productId, code, expiry, area: 'Cella PROVA', quantity } } as Action); return s.lots.at(-1)!.id; };
  const L1 = lot(px.id, '261201', '2027-12-01'), L2 = lot(px.id, '261210', '2027-12-10'), LB = lot(px.id, '261203', '2027-12-03');
  const L4 = lot(px.id, '261101', '2026-12-20'), LY = lot(py.id, '261205', '2027-12-05');
  s = act(s, { type: 'vehicle.add', vehicle: { name: 'Furgone PROVA 1', plate: 'PROVA01', slots: 18, atpClass: 'FRC', atpExpiry: '2099-12' } } as Action);
  s = act(s, { type: 'pallet.config', on: true } as Action);
  s = { ...s, palletCfg: { ...s.palletCfg!, blank: 20 }, pallets: [{ c: N, s: 'b', r: [] }, { c: N2, s: 'b', r: [] }] };
  const c = s.customers![0];
  return { s, L1, L2, LB, LY, L4, cliente: c.id, addr: c.addresses[0].id };
}
/** Pedane già nate e messe al posto (la nascita è P2, Metti al posto è P4: qui si parte da lì). */
function conPedane(g: Giornata, list: CellPallet[]): State { g.s = { ...g.s, pallets: [...g.s.pallets!, ...list] }; return g.s; }
/** Pedana con il suo Foglio pedana già stampato (f, fl: impronta dei lotti del foglio uscito, come dopo «I fogli sono usciti bene? Sì»). */
const P = (c: string, r: [string, number][], l?: string, extra: Partial<CellPallet> = {}): CellPallet => {
  const p = { c, s: 'c', r, ...(l ? { l } : {}), d: '2026-12-14', f: 1, ...extra } as CellPallet & { fl?: string };
  p.fl ??= lotKey(p); return p;
};
const get = (s: State, c: string) => s.pallets!.find(p => p.c === c)!;
const ordine = (g: Giornata, lines: [string, number][]) => {
  g.s = act(g.s, { type: 'order.create', order: { customerId: g.cliente, delivery: 'noi', deliveryAddressId: g.addr, lines: lines.map(([lotId, quantity]) => ({ lotId, quantity })) } } as Action);
  return g.s.orders.at(-1)!;
};
const letture = (s: State) => s.audit.filter(r => r.action === 'pallet.read').length;
const lotti = (s: State) => s.lots.map(l => `${l.code}=${l.quantity}`).join();

/**
 * La Cella: ogni scansione passa da nextStep; se chiude un gesto l'azione va al server, altrimenti parte subito una
 * pallet.read (ogni scansione si salva, anche a metà gesto). Restituisce i passi visti dal magazziniere.
 */
function cella(g: Giornata, codes: string[], at = NOW, tapOk = false): Step[] {
  let reads: PalletRead[] = []; let order: string | undefined; const steps: Step[] = [];
  for (const code of codes) {
    const st = nextStep(g.s, [...reads, { at, code, esito: 'ok' }], { now: at, ...(order ? { orderId: order } : {}), plan: { load: (x, sh, f, t, n) => planLoad(x, sh, f, t, n, TODAY) } });
    reads = st.reads; order = st.order ?? order; steps.push(st);
    if (st.action) {
      g.s = act(g.s, st.action as unknown as Action, at);
      if (tapOk && st.ask === PEDANE.ok && st.card.code) g.s = act(g.s, { type: 'pallet.confirm', code: st.card.code } as unknown as Action, at);
    } else if (st.read) g.s = act(g.s, { type: 'pallet.read', read: st.read } as Action, at);
  }
  return steps;
}
/** Un tocco sulla Cella (OK, «Non è così», «Annulla l'ultima»): un salvataggio a parte, subito dopo. */
const tocco = (g: Giornata, action: object, at = NOW) => { g.s = act(g.s, action as Action, at); };

// ---------- Unire e spostare in cella ----------

test('caso 1 (a): A(L1 30) + B(L1 24), B → A, Tutta = A intera 54, B chiusa «unita in A», nessuna ristampa', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30]], 'LA03'), P(B, [[g.L1, 24]], 'LB01')]);
  const prima = lotti(g.s);
  const [, sposta] = cella(g, [B, A]);
  assert.equal(sposta.bip, 1);
  assert.equal(sposta.dopo, 'Butta il foglio di …0007 nella cassetta · Scrivi 54 su …0003');
  assert.deepEqual(get(g.s, A).r, [[g.L1, 54]]); assert.equal(get(g.s, A).l, 'LA03');
  assert.equal(get(g.s, B).s, 'z'); assert.equal(get(g.s, B).why, A);
  assert.equal(lotti(g.s), prima, 'lotto invariato');
  assert.equal(letture(g.s), 2, '2 letture nello storico');
  assert.ok(!sheetQueue(g.s).codes.includes(A), 'nessuna ristampa: stesso lotto');
});
test('caso 1 (a), il tocco OK arriva al server e chiude il gesto', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30]], 'LA03'), P(B, [[g.L1, 24]], 'LB01')]);
  cella(g, [B, A]);
  tocco(g, { type: 'pallet.confirm', code: A });
  assert.equal(get(g.s, A).ok, undefined);
});

test('caso 2 (b): stesso articolo, lotti diversi = A mista, avviso giallo «più vecchio sopra», A in coda AGGIORNATO', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30]], 'LA03', {}), P(B, [[g.L2, 24]], 'LB01')]);
  const [, sposta] = cella(g, [B, A]);
  assert.equal(get(g.s, A).r.length, 2);
  assert.match(JSON.stringify(sposta.card), /vecchio/);
  assert.ok(sheetQueue(g.s).codes.includes(A), 'AGGIORNATO: il foglio di A va ristampato');
});

test('caso 3 (c): A(X) + B(Y) per spazio = mista, avviso giallo, A in «Pedane miste da sciogliere»', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30]], 'LA03'), P(B, [[g.LY, 24]], 'LB01')]);
  cella(g, [B, A]);
  assert.ok(palletIssues(g.s, TODAY).some(i => i.code === A && i.kind === 'mista'));
});

// ---------- Carico guidato con il Foglio di carico ----------

test('caso 4 (d): ordine 40 da B e C: Foglio → B → N → C → N = 5 letture, «Leggi di nuovo PEDANA NUOVA», N in uscita', () => {
  const g = giornata(); conPedane(g, [P(B, [[g.L1, 20]], 'LB01'), P(C, [[g.L1, 20]], 'LC01')]);
  const o = ordine(g, [[g.L1, 40]]);
  const prima = letture(g.s);
  const steps = cella(g, [orderSheetCode(o), B, N, C, N]);
  assert.equal(letture(g.s) - prima, 5, 'ogni scansione è nello storico');
  assert.equal(steps.filter(x => x.ask === PEDANE.ok).length, 2, '2 tocchi OK proposti');
  assert.match(steps[2].dopo, new RegExp(PEDANE.readAgainNew(N)));
  assert.deepEqual(get(g.s, N).r, [[g.L1, 40]]); assert.equal(get(g.s, N).s, 'k');
});
test('caso 4 (d), i 2 tocchi OK arrivano al server', () => {
  const g = giornata(); conPedane(g, [P(B, [[g.L1, 20]], 'LB01'), P(C, [[g.L1, 20]], 'LC01')]);
  const o = ordine(g, [[g.L1, 40]]);
  // Il magazziniere tocca OK ogni volta che la Cella lo chiede, subito dopo il gesto (un salvataggio a parte).
  const steps = cella(g, [orderSheetCode(o), B, N, C, N], NOW, true);
  assert.equal(steps.filter(x => x.ask === PEDANE.ok).length, 2, '2 tocchi OK');
  assert.deepEqual(get(g.s, N).r, [[g.L1, 40]]);
  assert.equal(get(g.s, N).ok, undefined, 'il secondo OK ha chiuso il gesto nel server');
});

test('caso 5 (d): ordine 54 da 3 mezze dello stesso lotto sulla stessa PEDANA NUOVA = N intera in uscita', () => {
  const g = giornata(); conPedane(g, [P('P2612150201', [[g.L1, 18]], 'LF01'), P('P2612150202', [[g.L1, 18]], 'LF02'), P('P2612150203', [[g.L1, 18]], 'LF03')]);
  const o = ordine(g, [[g.L1, 54]]);
  cella(g, [orderSheetCode(o), 'P2612150201', N, 'P2612150202', N, 'P2612150203', N]);
  assert.deepEqual(get(g.s, N).r, [[g.L1, 54]]); assert.equal(get(g.s, N).s, 'k');
});

test('caso 6 (e): A(54), ordine 20: Foglio → A → N = N resto 20 in uscita, A 34 al suo posto, «Scrivi 34 su A»', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  const o = ordine(g, [[g.L1, 20]]);
  const steps = cella(g, [orderSheetCode(o), A, N]);
  assert.deepEqual(get(g.s, N).r, [[g.L1, 20]]); assert.equal(get(g.s, N).s, 'k');
  assert.deepEqual(get(g.s, A).r, [[g.L1, 34]]); assert.equal(get(g.s, A).l, 'LA03');
});
test('caso 6 (e), la Cella dice «Scrivi 34 su …0003»', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  const o = ordine(g, [[g.L1, 20]]);
  const steps = cella(g, [orderSheetCode(o), A, N]);
  assert.match(JSON.stringify(steps.slice(1)), /Scrivi 34 su …0003/);
});

test('caso 7: ordine 54, A intera = Carica, «Porta …0003 al camion», mai «posto» accanto a «camion»', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  const o = ordine(g, [[g.L1, 54]]);
  const steps = cella(g, [orderSheetCode(o), A]);
  assert.equal(steps[1].bip, 1); assert.equal(get(g.s, A).s, 'k');
  assert.match(steps[1].dopo, /Porta …0003 al camion/);
  for (const frase of steps.flatMap(x => x.dopo.split(' · '))) assert.doesNotMatch(frase, /posto[^.]*camion|camion[^.]*posto/, frase);
});

test('caso 8: tutto da A verso un foglio PEDANA NUOVA = A chiusa, N nuova', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  cella(g, [A, N]);
  assert.equal(get(g.s, A).s, 'z'); assert.deepEqual(get(g.s, N).r, [[g.L1, 54]]); assert.notEqual(get(g.s, N).s, 'b');
});

test('caso 9: la stessa coppia letta due volte (pistola doppia) = nessuna seconda azione', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  const steps = cella(g, [A, A, 'LA05', 'LA05']);
  assert.equal(steps.filter(x => x.action).length, 1);
  assert.equal(get(g.s, A).l, 'LA05');
});

test('caso 10: Sposta con 0 cartoni = rifiuto gentile del server, niente cambia', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30]], 'LA03'), P(B, [[g.L1, 24]], 'LB01')]);
  const prima = JSON.stringify(g.s.pallets);
  assert.equal(planMove(g.s, B, A, 0).action, undefined);
  assert.throws(() => act(g.s, { type: 'pallet.move', from: B, to: A, n: 0 } as unknown as Action));
  assert.equal(JSON.stringify(g.s.pallets), prima);
});

test('caso 11: DA già chiusa = «…0007 è chiusa: unita in …0003», 2 bip', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03'), { c: B, s: 'z', r: [], why: A }]);
  const [st] = cella(g, [B]);
  assert.equal(st.bip, 2); assert.match(JSON.stringify(st.card) + st.dopo, /…0007 è chiusa: unita in …0003/);
});

// ---------- (f) unioni non lette, (g) conti, (h) errori ----------

test('caso 12 (f): unite senza leggere, foglio nella cassetta = «Dove sono andati i 24 cartoni…», poi Sposta con l’ora vera', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30]], 'LA03'), P(B, [[g.L1, 24]], 'LB01')]);
  assert.match(JSON.stringify(cassettaStep(g.s, B)), /Dove sono andati i 24 cartoni/);
  const at = '2026-12-15T11:42:00.000Z';
  cella(g, [B, A], at);
  assert.equal(get(g.s, A).u, at, 'ora vera della lettura');
});

test('caso 13 (f): due fogli su A = il foglio di sopra (B) → A, come il caso 1', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30]], 'LA03'), P(B, [[g.L1, 24]], 'LA03')]);
  cella(g, [B, A]);
  assert.deepEqual(get(g.s, A).r, [[g.L1, 54]]); assert.equal(get(g.s, B).s, 'z');
});

test('caso 14 (f): B non si trova = conta del posto, B «da cercare»', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30]], 'LA03'), P(B, [[g.L1, 24]], 'LA03')]);
  const out = countPlace(g.s, 'LA03', [A]);
  assert.deepEqual(out.map(x => x.code), [B]);
});
test('caso 14 (f), l’ufficio chiude B con un motivo', () => {
  const g = giornata(); conPedane(g, [P(B, [[g.L1, 24]], 'LA03')]);
  g.s = act(g.s, { type: 'pallet.close', code: B, why: 'Non trovata dopo la conta PROVA' } as unknown as Action);
  assert.equal(get(g.s, B).s, 'z');
});

test('caso 15 (g): A segnata 54, contati 50 = A 50 e «4 cartoni senza pedana»', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  g.s.lots.find(l => l.id === g.L1)!.quantity = 54;
  tocco(g, { type: 'pallet.fix', code: A, n: 50 });
  assert.deepEqual(get(g.s, A).r, [[g.L1, 50]]);
  assert.ok(palletIssues(g.s, TODAY).some(i => /4 cartoni senza pedana/.test(i.text)));
});

test('caso 16 (g): pedane con più cartoni del lotto = «conta da rifare», nessun blocco', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03'), P(B, [[g.L1, 10]], 'LA04')]);
  g.s.lots.find(l => l.id === g.L1)!.quantity = 54;
  assert.ok(palletIssues(g.s, TODAY).some(i => /conta da rifare/.test(i.text)));
  cella(g, [B, 'LA06']);
  assert.equal(get(g.s, B).l, 'LA06', 'si lavora lo stesso');
});

test('caso 17 (h): lettura sbagliata entro 2 minuti = Annulla l’ultima', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  const prima = structuredClone(g.s.pallets!);
  cella(g, [A, 'LA09']);
  tocco(g, undoAction(prima, g.s.pallets!, NOW), '2026-12-15T09:01:00.000Z');
  assert.equal(get(g.s, A).l, 'LA03');
});

test('caso 18 (h): unione da rifare dopo = Sposta al contrario verso un foglio PEDANA NUOVA', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30], [g.L2, 24]], 'LA03')]);
  const st = planMove(g.s, A, N, 24, g.L2);
  assert.ok(st.action, st.card.title);
  g.s = act(g.s, st.action as unknown as Action);
  assert.deepEqual(get(g.s, A).r, [[g.L1, 30]]); assert.deepEqual(get(g.s, N).r, [[g.L2, 24]]);
});

// ---------- (i) richiamo, (j) lotto bloccato ----------

/** Ordine caricato con le letture, pronto e partito con il DDT PROVA (legacyDispatch: nessun TeamSystem in prova). */
function partito(g: Giornata, lines: [string, number][], pedane: string[]) {
  const o = ordine(g, lines);
  cella(g, [orderSheetCode(o), ...pedane]);
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id } as Action);
  g.s = act(g.s, { type: 'order.dispatch', orderId: o.id, documentRef: 'DDT PROVA 7', load: { pallets: pedane.length, epalOut: 0, vehicleId: g.s.vehicles![0].id } } as unknown as Action);
  return o;
}
const richiamo = (s: State, lot: string) => recallLot({ state: s, lot, archiveIncluded: false, today: TODAY, now: '2026-12-15T12:00:00.000Z' });
/** Cerca il lotto con le pedane, come la pagina (P8). */
function vista(s: State, lot: string) {
  const [item] = richiamo(s, lot).items;
  return lotPallets(item, recallPalletData(s, item.ids, recallOrderIds([item])))!;
}

test('caso 19 (i): richiamo di L2 partito su una mista = cliente, DDT, pedana mista e gli altri lotti', () => {
  // La mista nasce nel carico guidato: 30 da B (L1 54) e 24 da C (L2 54) sulla stessa PEDANA NUOVA, poi parte con il DDT.
  const g = giornata(); conPedane(g, [P(B, [[g.L1, 54]], 'LB01'), P(C, [[g.L2, 54]], 'LC01')]);
  partito(g, [[g.L1, 30], [g.L2, 24]], [B, N, C, N]);
  assert.equal(get(g.s, N).s, 'x'); assert.equal(get(g.s, N).r.length, 2);
  const v = vista(g.s, '261210');
  assert.equal(v.departed.length, 1);
  assert.match(palletOutText(v.departed[0]), /^Rossi PROVA \(R1\), DDT PROVA 7, 15\/12\/2026, pedana mista .*24 cartoni; sulla stessa pedana 261201$/);
});
test('caso 19 (i), una mista già in cella uguale all’ordine si Carica intera', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30], [g.L2, 24]], 'LA03')]);
  const o = ordine(g, [[g.L1, 30], [g.L2, 24]]);
  cella(g, [orderSheetCode(o), A]);
  assert.equal(get(g.s, A).s, 'k');
});

test('caso 20 (i): richiamo di L2 in cella = pedane con L2, posto e ultima lettura', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L2, 54]], 'LA03'), P(B, [[g.L1, 54]], 'LB01')]);
  cella(g, [A, 'LA04'], '2026-12-15T10:15:00.000Z');
  const righe = vista(g.s, '261210').inCell.map(palletRowText);
  assert.deepEqual(righe, ['Pedana …0003, posto LA04, 54 cartoni, ultima lettura 15/12 alle 11:15']);
});

test('caso 21 (j): L2 bloccato su A mista in cella = FERMO 3 bip, «togli 24 cartoni … al posto BLOCCATI»', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30], [g.LB, 24]], 'LA03')]);
  g.s = act(g.s, { type: 'lot.block', lotId: g.LB, blocked: 200 } as Action);
  const [, verso] = cella(g, [A, N]);
  assert.equal(verso.bip, 3); assert.equal(verso.card.kind, 'fermo');
  assert.match(verso.card.title, /FERMO: togli 24 cartoni di 261203, mettili su un foglio PEDANA NUOVA al posto BLOCCATI/);
  assert.deepEqual(get(g.s, A).r, [[g.L1, 30]]); assert.deepEqual(get(g.s, N).r, [[g.LB, 24]]);
});

test('caso 21 (j), A letta da sola: scheda rossa, 3 bip, FERMO', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30], [g.LB, 24]], 'LA03')]);
  g.s = act(g.s, { type: 'lot.block', lotId: g.LB, blocked: 200 } as Action);
  const [letta] = cella(g, [A]);
  assert.equal(letta.bip, 3); assert.match(JSON.stringify(letta), /FERMO: togli 24 cartoni di 261203/);
});

test('caso 21 (j), pedana TUTTA di lotto bloccato letta da sola: FERMO 3 bip, «Porta la pedana intera al posto BLOCCATI», una sola lettura del posto (cella leggera, 17/12/2026)', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.LB, 54]], 'LA03')]);
  g.s = act(g.s, { type: 'lot.block', lotId: g.LB, blocked: 200 } as Action);
  const prima = lotti(g.s);
  const [letta, posto] = cella(g, [A, 'LZ01']);
  // Come «Pedane da sistemare» in ufficio (SISTEMA.blockedAlone): niente spostamento cartone per cartone su PEDANA NUOVA.
  assert.equal(letta.bip, 3); assert.equal(letta.card.kind, 'fermo');
  assert.equal(letta.card.title, PEDANE.blockedWhole);
  assert.equal(letta.dopo, CELLA.readBlockedPlace);
  assert.doesNotMatch(JSON.stringify(letta), /PEDANA NUOVA|togli/);
  // Il posto letto dopo = Metti al posto: la pedana intera cambia solo posto, cartoni e lotto restano uguali.
  assert.equal(posto.action?.type, 'pallet.place');
  assert.equal(get(g.s, A).l, 'LZ01'); assert.deepEqual(get(g.s, A).r, [[g.LB, 54]]);
  assert.equal(get(g.s, N).s, 'b', 'il foglio PEDANA NUOVA resta bianco');
  assert.equal(lotti(g.s), prima, 'il magazzino non cambia');
});

test('caso 21 (j), doppia lettura della pistola su una pedana bloccata (tutta o mista), fuori dal carico guidato: il FERMO resta rosso, nessuna azione in più (collaudo cella leggera, D1/M2)', () => {
  for (const [righe, dopo] of [[(g: Giornata) => [[g.LB, 54]], CELLA.readBlockedPlace], [(g: Giornata) => [[g.L1, 30], [g.LB, 24]], CELLA.readNewForFermo]] as const) {
    const g = giornata(); conPedane(g, [P(A, righe(g) as [string, number][], 'LA03')]);
    g.s = act(g.s, { type: 'lot.block', lotId: g.LB, blocked: 200 } as Action);
    const [prima, doppia] = cella(g, [A, A]);
    assert.equal(prima.card.kind, 'fermo');
    assert.equal(doppia.card.kind, 'fermo', 'la doppia lettura non toglie il FERMO');
    assert.equal(doppia.bip, 3); assert.equal(doppia.card.title, prima.card.title); assert.equal(doppia.dopo, dopo);
    assert.equal(doppia.ask, undefined, 'niente «oppure OK» sul FERMO'); assert.equal(doppia.action, undefined);
    assert.deepEqual(doppia.reads.map(r => r.code), [A], 'il gesto resta aperto sulla stessa pedana');
  }
});

/**
 * Proprietà «doppia lettura della pistola» (collaudo cella leggera, 17/12/2026): 300 sequenze a caso a seme fisso 20261217
 * con pedana mista con lotto bloccato (A), tutta bloccata (B), normale (C), fogli PEDANA NUOVA, posti, Foglio di carico e
 * codici sconosciuti. Ogni sequenza gira due volte sullo stesso stato: senza doppie e con alcune letture ripetute subito.
 * - la lettura doppia non fa mai un'azione e, dopo un FERMO sulla stessa pedana, resta FERMO con 3 bip;
 * - se la prima copia ha lasciato aperto il gesto sulla stessa pedana, le azioni mandate al server sono le stesse;
 * - i cartoni dei lotti non cambiano.
 * Una doppia dopo un gesto chiuso o rifiutato (per esempio il foglio PEDANA NUOVA appena diventato pedana) vale come una
 * lettura nuova: è il comportamento di oggi e la scelta è di Teo (resoconto della correzione cella leggera). Questi casi
 * si contano ma non si confrontano. PEDANE_DUMP=file scrive l'esito di ogni caso (confronto fra commit).
 */
test('proprietà: doppia lettura della pistola, 300 sequenze a seme fisso 20261217', async () => {
  const rnd = seeded(20261217);
  const g0 = giornata();
  conPedane(g0, [P(A, [[g0.L1, 30], [g0.LB, 24]], 'LA03'), P(B, [[g0.LB, 54]], 'LB01'), P(C, [[g0.L1, 54]], 'LC01')]);
  const o = ordine(g0, [[g0.L1, 54]]);
  g0.s = act(g0.s, { type: 'lot.block', lotId: g0.LB, blocked: 200 } as Action);
  const base = g0.s, prima = lotti(base);
  const codes = [A, B, C, N, N2, 'LA05', 'LZ01', orderSheetCode(o), 'XYZ'];
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
  const giro = (seq: string[]) => {
    const g = { ...g0, s: structuredClone(base) };
    const steps = cella(g, seq);
    const azioni = steps.filter(s => s.action).map(s => JSON.stringify({ ...s.action, read: undefined }));
    return { g, steps, azioni };
  };
  const esiti: string[] = [], fallite: string[] = [];
  let confrontati = 0, fermiDoppi = 0;
  for (let k = 0; k < 300; k++) {
    const seq = Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => pick(codes));
    const conDoppie: string[] = [], doppie = new Set<number>();
    for (const c of seq) { conDoppie.push(c); if (rnd() < 0.35) { doppie.add(conDoppie.length); conDoppie.push(c); } }
    const una = giro(seq), due = giro(conDoppie);
    const aperto = [...doppie].every(i => due.steps[i - 1].reads.at(-1)?.code === conDoppie[i]);
    esiti.push(`${k} ${conDoppie.join(',')} => ${due.steps.map(s => `${s.card.kind}/${s.bip}${s.action ? '/' + s.action.type : ''}`).join(' ')}${aperto ? '' : ' (doppia dopo gesto chiuso)'}`);
    try {
      if (aperto) { confrontati++; assert.deepEqual(due.azioni, una.azioni, `giro ${k}: la doppia lettura ha cambiato le azioni (${conDoppie.join(',')})`); }
      for (const i of doppie) {
        const s = due.steps[i];
        assert.equal(s.action, undefined, `giro ${k}, lettura ${i}: la doppia fa un'azione (${conDoppie.join(',')})`);
        if (due.steps[i - 1].card.kind === 'fermo' && due.steps[i - 1].card.code === conDoppie[i]) {
          fermiDoppi++;
          assert.equal(s.card.kind, 'fermo', `giro ${k}, lettura ${i}: la doppia toglie il FERMO (${conDoppie.join(',')})`);
          assert.equal(s.bip, 3);
        }
      }
      assert.equal(lotti(due.g.s), prima, `giro ${k}: i cartoni dei lotti sono cambiati`);
    } catch (e) { fallite.push((e as Error).message.split('\n')[0]); }
  }
  if (process.env.PEDANE_DUMP) (await import('node:fs')).writeFileSync(process.env.PEDANE_DUMP, esiti.join('\n') + `\nconfrontati ${confrontati}, doppie dopo un FERMO ${fermiDoppi}\n`);
  assert.ok(confrontati >= 100 && fermiDoppi >= 30, `troppo pochi casi utili: ${confrontati} confrontati, ${fermiDoppi} doppie dopo un FERMO`);
  assert.deepEqual(fallite, [], `${fallite.length} casi su 300 sbagliati`);
});

test('caso 22 (j): lotto bloccato letto al carico = FERMO 3 bip + «Vai al posto …», niente entra', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03'), P(B, [[g.LB, 54]], 'LB01')]);
  const o = ordine(g, [[g.L1, 54]]);
  g.s = act(g.s, { type: 'lot.block', lotId: g.LB, blocked: 200 } as Action);
  const steps = cella(g, [orderSheetCode(o), B]);
  assert.equal(steps[1].bip, 3); assert.equal(steps[1].action, undefined);
  assert.match(steps[1].dopo + JSON.stringify(steps[1].card), /Vai al posto LA03/);
  assert.equal(get(g.s, B).s, 'c');
  // Il server rifiuta lo stesso se un iPad rimasto indietro prova a caricare (G19).
  assert.throws(() => act(g.s, { type: 'pallet.load', o: o.id, code: B } as unknown as Action));
});

test('caso 23 (j): ordine già pronto con L2 bloccato dopo = «Annulla pronto e blocca»', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  const o = ordine(g, [[g.L1, 54]]);
  cella(g, [orderSheetCode(o), A]);
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id } as Action);
  // Revisione PR #89 (M4): il FERMO vale per il lotto bloccato per intero; 1 cartone bloccato su 54 è l'avviso giallo.
  const part = act(g.s, { type: 'lot.block', lotId: g.L1, blocked: 1 } as Action);
  assert.equal(palletIssues(part, TODAY).filter(i => i.code === A && i.kind === 'fermo').length, 0);
  assert.ok(palletIssues(part, TODAY).some(i => /1 cartone bloccato del lotto/.test(i.text)));
  // Lotto bloccato per intero con l'ordine già pronto (il gestionale lo rifiuta con lot.block: qui si scrive nello stato di prova).
  g.s = structuredClone(g.s); const lot = g.s.lots.find(l => l.id === g.L1)!; lot.blocked = lot.quantity;
  const fermo = palletIssues(g.s, TODAY).find(i => i.code === A && i.kind === 'fermo');
  assert.ok(fermo); assert.match(fermo.remedy ?? '', /Annulla pronto e blocca/);
});

test('caso 24: pronto annullato = pedane in uscita di nuovo in cella così come sono, niente foglio nuovo', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  const o = ordine(g, [[g.L1, 54]]);
  cella(g, [orderSheetCode(o), A]);
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id } as Action);
  g.s = act(g.s, { type: 'order.unprepare', orderId: o.id, reason: 'Prova PROVA' } as Action);
  assert.equal(get(g.s, A).s, 'c'); assert.equal(get(g.s, A).l, 'LA03'); assert.deepEqual(get(g.s, A).r, [[g.L1, 54]]);
  assert.ok(!sheetQueue(g.s).codes.includes(A));
});

test('caso 25: partenza con DDT = pedane partite, il lotto scende qui e non prima', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  const o = ordine(g, [[g.L1, 54]]);
  cella(g, [orderSheetCode(o), A]);
  assert.equal(g.s.lots.find(l => l.id === g.L1)!.quantity, 200, 'caricare non scarica');
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id } as Action);
  g.s = act(g.s, { type: 'order.dispatch', orderId: o.id, documentRef: 'DDT PROVA 8', load: { pallets: 1, epalOut: 0, vehicleId: g.s.vehicles![0].id } } as unknown as Action);
  assert.equal(get(g.s, A).s, 'x'); assert.equal(g.s.lots.find(l => l.id === g.L1)!.quantity, 146);
});

test('caso 26: carta firmata diversa dalle letture = la conferma parte dalle letture, vince la carta', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  const o = ordine(g, [[g.L1, 54], [g.L2, 10]]);
  cella(g, [orderSheetCode(o), A]);
  const pre = confirmPrefill(g.s, o.id);
  assert.equal(pre?.[g.L1], 54);
  // La carta dice 50 di L1: il pronto con 50 si salva (vince la carta).
  g.s = act(g.s, { type: 'order.prepare', orderId: o.id, lines: [{ lotId: g.L1, quantity: 50, reason: 'mancano' }, { lotId: g.L2, quantity: 10 }], confirmPartial: true } as unknown as Action);
  assert.equal(g.s.orders.find(x => x.id === o.id)!.status, 'prepared');
});

test('caso 27: blocchetto PEDANA NUOVA: a 5 «Stampa il blocchetto», finito = avviso', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'pallet.blank' } as Action);
  const bianche = () => g.s.pallets!.filter(p => p.s === 'b');
  for (const p of bianche().slice(0, bianche().length - 5)) { p.s = 'c'; p.r = [[g.L1, 10]]; }
  assert.equal(bianche().length, 5);
  assert.ok(palletIssues(g.s, TODAY).some(i => i.kind === 'blocchetto' && i.remedy === 'Stampa il blocchetto'));
  for (const p of bianche()) { p.s = 'c'; p.r = [[g.L1, 10]]; }
  assert.equal(blankWarning(g.s), true);
  const chiusa = 'P2612150099'; g.s.pallets!.push({ c: chiusa, s: 'z', r: [], why: A });
  assert.throws(() => act(g.s, { type: 'pallet.move', from: A, to: chiusa, n: 1 } as unknown as Action), 'codice di pedana chiusa rifiutato');
});

test('caso 28: interruttore spento = tutto come oggi, nessuna chiave pallets, le azioni delle pedane rifiutate', () => {
  let s = initialState();
  s = act(s, { type: 'product.add', product: { code: 'X-PROVA', name: 'Cornetto PROVA', kind: 'finished', unit: 'CRT', unitsPerBox: 1, minStock: 0 } } as Action);
  s = act(s, { type: 'lot.receive', lot: { productId: s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 200 } } as Action);
  assert.equal('pallets' in s, false); assert.equal('palletCfg' in s, false);
  assert.throws(() => act(s, { type: 'pallet.read', read: { at: NOW, code: A, esito: 'ok' } } as Action), new RegExp(PEDANE.errOff.slice(0, 20)));
});

test('caso 29: al carico un lotto diverso ma buono = 2 bip «Lotto diverso», non entra; l’ufficio cambia il lotto, poi entra', () => {
  const g = giornata(); conPedane(g, [P(B, [[g.L2, 54]], 'LB01')]);
  const o = ordine(g, [[g.L1, 54]]);
  const steps = cella(g, [orderSheetCode(o), B]);
  assert.equal(steps[1].bip, 2); assert.equal(steps[1].action, undefined);
  assert.match(JSON.stringify(steps[1].card) + steps[1].dopo, new RegExp(PEDANE.otherLot));
  assert.equal(get(g.s, B).s, 'c');
  // «Cambia il lotto» (G17): sull'ordine non ancora pronto la riga passa a L2 (qui come la prova di G17, sulla riga).
  g.s.orders.find(x => x.id === o.id)!.lines = [{ lotId: g.L2, quantity: 54, shipped: 0 }];
  assert.equal(checkLoad(g.s, o.id, B, TODAY).esito, 'ok');
});

test('caso 30 (g): «Non è così» con più cartoni chiede di che lotto sono', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  const q = fixChoice(g.s, A, 58);
  assert.ok(q, 'chiede il lotto'); assert.ok(q.lots.length >= 1);
});
test('caso 30 (g), «Non so» arriva al server e va in Pedane da sistemare', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  tocco(g, { type: 'pallet.fix', code: A, n: 58, unknown: true });
  assert.ok(palletIssues(g.s, TODAY).some(i => i.code === A && i.kind === 'conto'));
});

test('caso 31: al carico meno cartoni del piano = Carica e «Da dove vengono gli altri 6?»', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03')]);
  const o = ordine(g, [[g.L1, 60]]);
  const steps = cella(g, [orderSheetCode(o), A]);
  assert.equal(get(g.s, A).s, 'k');
  assert.match(JSON.stringify(steps[1]), /Da dove vengono gli altri 6\?/);
});

test('caso 32 (f)(i): mista partita con unione non letta = «Da controllare: pedane non lette», mai «in cella»', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30]], 'LA03'), P(B, [[g.L2, 24]], 'LB01')]);
  // Unione B → A fatta a mano, senza leggere: sulle pedane del gestionale A ha solo L1, B è ancora «in cella».
  partito(g, [[g.L1, 30], [g.L2, 24]], [A]);
  g.s.lots = g.s.lots.map(l => l.id === g.L2 ? { ...l, quantity: 0 } : l); // il resto di L2 è già uscito
  const v = vista(g.s, '261210');
  assert.equal(checkTitle('261210'), '261210: Da controllare: pedane non lette');
  assert.deepEqual(v.inCell, [], 'mai «in cella»');
  assert.deepEqual(v.check!.rows.map(r => r.code), [B]);
});

test('caso 33 (a): Sposta senza Foglio di carico, iPad non a vista = 1 bip, ok:false, in Pedane da sistemare', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30]], 'LA03'), P(B, [[g.L1, 24]], 'LB01')]);
  const [, st] = cella(g, [B, A]);
  assert.equal(st.bip, 1); assert.equal(get(g.s, A).ok, false);
  assert.ok(palletIssues(g.s, TODAY).some(i => i.code === A && i.kind === 'conferma'));
});

test('caso 34: la pistola scrive L/A03, L-A03 o la03 = posto LA03, anche dal server', () => {
  for (const raw of ['L/A03', 'L-A03', 'la03', 'LA03']) assert.equal(placeCode(raw), 'LA03', raw);
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]])]);
  cella(g, [A, 'la03']);
  assert.equal(get(g.s, A).l, 'LA03');
});

// ---------- Il primo passo: la nascita e il tasto della linea (P3b) ----------

test('primo passo (P3b): chiusura da 130 cartoni, tasto «Stampa i fogli pedana (N)», Sì = pedane col foglio uscito come negli altri casi', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'product.add', product: { code: 'PROVA01', name: 'Cornetto linea PROVA', kind: 'finished', unit: 'confezioni', unitsPerBox: 12, minStock: 0, cartonsPerLayer: 9, layersPerPallet: 6 } } as Action);
  g.s = { ...g.s, settings: { ...g.s.settings, productionArea: 'Cella PROVA' } };
  g.s = act(g.s, { type: 'production.start', code: 'PROVA01', operator: 'Operatore PROVA', ident: 'I1', lotCode: '261215', expiry: '2027-12-15' } as Action);
  const sid = g.s.sessions.find(x => x.status === 'active')!.id;
  g.s = act(g.s, { type: 'production.count', sessionId: sid, cartons: 130 } as Action);
  g.s = act(g.s, { type: 'production.close', sessionId: sid } as Action);
  const sheets = lineaSheets(g.s, TODAY)!;
  const nate = sheets.codes;
  assert.ok(nate.length >= 1, 'le pedane nate dalla chiusura');
  assert.deepEqual(lineaView(sheets, LINEA_START), { kind: 'stampa', n: nate.length, no: false });
  const flow = lineaPrint(LINEA_START, g.s, nate);
  assert.equal(lineaView(sheets, flow).kind, 'domanda');
  g.s = act(g.s, { type: 'pallet.printed', codes: flow.codes, keys: flow.keys } as unknown as Action);
  assert.equal(lineaView(lineaSheets(g.s, TODAY), lineaAnswer(flow, true)).kind, 'fatto');
  assert.deepEqual(sheetQueue(g.s).codes.filter(c => nate.includes(c)), [], 'la coda dell’ufficio non li ha più');
  for (const c of nate) { const p = get(g.s, c) as CellPallet & { fl?: string }; assert.equal(p.f, 1, c); assert.equal(p.fl, lotKey(p), c + ': stessa impronta dell’aiutante P()'); }
});

test('i 34 casi sono tutti qui, uno per numero', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL(import.meta.url), 'utf8');
  for (let n = 1; n <= 34; n++) assert.match(src, new RegExp(`test\\('caso ${n}[ :]`), `manca il caso ${n}`);
});

// ---------- Correzione 1 (17/12/2026): difetti del collaudo d'insieme ----------

test('correzione 1, D7: la Cella dice il cliente, mai il codice interno dell’ordine', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 54]], 'LA03'), P(B, [[g.L1, 54]], 'LB01')]);
  const o1 = ordine(g, [[g.L1, 54]]); const o2 = ordine(g, [[g.L1, 54]]);
  cella(g, [orderSheetCode(o1), A]);
  const [, letta] = cella(g, [orderSheetCode(o2), A]);
  const [luogo] = cella(g, [A, 'LA09']);
  // La riga pallet.read tiene l'ordine in «ordine=…» per rileggerla (parseReadDetail): è un dato, non una frase a video.
  const testi = JSON.stringify([letta.card, letta.dopo, luogo.card, luogo.dopo]) + g.s.audit.filter(r => r.action !== 'pallet.read').map(r => r.detail).join('\n');
  assert.ok(!testi.includes(o1.id), 'nessun codice interno a video né nelle frasi dello storico');
  assert.match(JSON.stringify(letta), /dell’ordine Rossi PROVA/);
});

test('correzione 1, D16: ordine in confezioni (12 per cartone) = 108 cartoni, poi ordine completo', () => {
  const g = giornata();
  g.s = act(g.s, { type: 'product.add', product: { code: 'Z-PROVA', name: 'Biscotto PROVA', kind: 'finished', unit: 'PZ', unitsPerBox: 12, minStock: 0 } } as Action);
  const pz = g.s.products.at(-1)!;
  g.s = act(g.s, { type: 'lot.receive', lot: { productId: pz.id, code: '261215', expiry: '2027-12-15', area: 'Cella PROVA', quantity: 2400 } } as Action);
  const LZ = g.s.lots.at(-1)!.id;
  conPedane(g, [P(A, [[LZ, 54]], 'LA03'), P(B, [[LZ, 54]], 'LB01'), P(C, [[LZ, 54]], 'LC01')]);
  const o = ordine(g, [[LZ, 1296]]);
  const steps = cella(g, [orderSheetCode(o), A, orderSheetCode(o), B]);
  assert.equal(get(g.s, A).s, 'k'); assert.equal(get(g.s, B).s, 'k');
  assert.match(steps.at(-1)!.dopo, new RegExp(PEDANE.orderDone), 'dopo 108 cartoni l’ordine è completo');
  assert.equal(get(g.s, C).s, 'c', 'la terza pedana resta in cella');
});

test('correzione 1, D17: al carico mai «Vai al posto» verso la pedana bloccata appena letta; nessuna giusta = chiama l’ufficio', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30], [g.LB, 24]], 'LB07')]);
  const o = ordine(g, [[g.L1, 30]]);
  g.s = act(g.s, { type: 'lot.block', lotId: g.LB, blocked: 200 } as Action);
  const [foglio, letta] = cella(g, [orderSheetCode(o), A]);
  assert.doesNotMatch(foglio.dopo, /LB07/, 'la mista con il lotto bloccato non si propone');
  assert.equal(letta.bip, 3);
  assert.doesNotMatch(letta.dopo + JSON.stringify(letta.card), /Vai al posto LB07/);
  assert.match(letta.dopo, /chiama l’ufficio/);
  assert.equal(get(g.s, A).s, 'c');
});

test('correzione 1, D18: Sposta cartoni verso una pedana di un altro articolo = avviso giallo di pedana mista', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 6]], 'LA03'), P(B, [[g.LY, 30]], 'LB01')]);
  const [, sposta] = cella(g, [A, B]);
  assert.equal(sposta.bip, 1);
  assert.match((sposta.card as { warn?: string }).warn ?? '', /Pedana mista: articoli diversi/);
  assert.equal(sposta.ask, (sposta.card as { warn?: string }).warn);
});

test('correzione 1, D1: «Annulla l’ultima» dopo Sposta cartoni, «tolta dal camion», annulla e riapri dell’ufficio', () => {
  const g = giornata(); conPedane(g, [P(A, [[g.L1, 30]], 'LA03'), P(B, [[g.L1, 24]], 'LB01')]);
  const prima = structuredClone(g.s.pallets!.filter(p => [A, B].includes(p.c)));
  const lotto = lotti(g.s);
  cella(g, [B, A]);
  tocco(g, undoAction(prima, g.s.pallets!.filter(p => [A, B].includes(p.c)), NOW), '2026-12-15T09:01:30.000Z');
  assert.deepEqual(get(g.s, A).r, [[g.L1, 30]]); assert.equal(get(g.s, B).s, 'c');
  assert.throws(() => tocco(g, undoAction(prima, g.s.pallets!.filter(p => [A, B].includes(p.c)), NOW), '2026-12-15T09:03:00.000Z'), /2 minuti/);
  // Tolta dal camion: la pedana in uscita torna in cella così com'è.
  const o = ordine(g, [[g.L1, 30]]);
  cella(g, [orderSheetCode(o), A]); assert.equal(get(g.s, A).s, 'k');
  tocco(g, { type: 'pallet.unload', code: A }); assert.equal(get(g.s, A).s, 'c'); assert.equal(get(g.s, A).o, undefined);
  // Ufficio: annulla solo una pedana vuota; chiudi vuole il motivo; riapri una chiusa.
  assert.throws(() => tocco(g, { type: 'pallet.cancel', code: B }), /ha cartoni/);
  assert.throws(() => tocco(g, { type: 'pallet.close', code: B, why: '' }), /motivo/);
  const blank = g.s.palletCfg!.blank;
  tocco(g, { type: 'pallet.cancel', code: N2 }); assert.equal(get(g.s, N2).s, 'z'); assert.equal(g.s.palletCfg!.blank, blank - 1);
  tocco(g, { type: 'pallet.revive', code: N2 }); assert.equal(get(g.s, N2).s, 'n');
  assert.equal(lotti(g.s), lotto, 'mai Lot.quantity');
});

test('correzione 1, D13: Pedane da sistemare = una riga per lotto, in cartoni, con l’articolo se due articoli hanno lo stesso codice', () => {
  const g = giornata();
  // Stesso lotto 261201 di Cornetto in una seconda ubicazione, e 261201 anche per Treccia (il codice è il giorno).
  g.s = act(g.s, { type: 'lot.receive', lot: { productId: g.s.products[0].id, code: '261201', expiry: '2027-12-01', area: 'Banchina PROVA', quantity: 20 } } as Action);
  g.s = act(g.s, { type: 'lot.receive', lot: { productId: g.s.products[1].id, code: '261201', expiry: '2027-12-01', area: 'Cella PROVA', quantity: 60 } } as Action);
  const LT = g.s.lots.at(-1)!.id;
  conPedane(g, [P(A, [[g.L1, 54]], 'LA03'), P(B, [[LT, 54]], 'LB01')]);
  const righe = palletIssues(g.s, TODAY).filter(i => i.kind === 'conto').map(i => i.text);
  const cornetto = righe.filter(t => /261201 Cornetto PROVA/.test(t));
  assert.equal(cornetto.length, 1, 'una riga sola per il lotto di Cornetto');
  assert.match(cornetto[0], /166 cartoni senza pedana/, '200 + 20 in giacenza, 54 sulla pedana');
  assert.ok(righe.some(t => /261201 Treccia PROVA: 6 cartoni senza pedana/.test(t)));
});
