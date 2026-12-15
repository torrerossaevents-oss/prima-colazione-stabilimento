/**
 * Collaudo giro 2, punto 1, e giro 3: lo stato scritto da questo codice si legge ancora con il codice a cui si torna
 * (regola per tornare indietro di STATO.md, procedura «Tornare a main»). Il codice a cui si torna è la versione pubblicata
 * prima dei carichi (#63): `RITORNO`, preso con `git archive`. Fino al 14/12/2026 era `origin/main`, ma dopo l'unione della #63
 * main contiene già questo codice e la prova confrontava il codice con sé stesso (run 49290370035: prova fallita, niente
 * pubblicato). Si aggiorna `RITORNO` quando cambia la versione a cui si torna. Senza quel commit (copia senza storia, per
 * esempio nella pubblicazione) la prova si salta; in «Controlli» (fetch-depth 0) gira sempre. Solo dati «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { State } from '../lib/domain.ts';
import { validateState } from '../lib/domain.ts';
import { act, base, dispatch, emitted, lastOrder, newOrder, vehicleId } from './helpers/carichi-prova.ts';

type MainDomain = { validateState: (s: State) => void; upgradeState?: (s: State) => State };

/** Versione pubblicata prima dei carichi (appVersion d1b9739e2221): il punto di ritorno della procedura «Tornare a main». */
const RITORNO = 'd1b9739e22212fb372a3054c72a66ce178d73745';
/**
 * main con i carichi e la linea (#67, da4c386): l'altro punto a cui si torna se la scheda TeamSystem va tolta (revisione del
 * PC reparto, 14/12/2026, TEST-1). Deve leggere gli stati nuovi della scheda (altLot, docWhere, voci «Da correggere»).
 */
const RITORNO_CARICHI = 'da4c3866bc6a9e2187df853b5e94e42627a21490';

function mainLib(commit: string): { dir: string; domain: string } | undefined {
  try { execFileSync('git', ['cat-file', '-e', `${commit}^{commit}`], { stdio: 'ignore' }); } catch { return undefined; }
  const tar = execFileSync('git', ['archive', '--format=tar', commit, 'lib'], { maxBuffer: 64 * 1024 * 1024 });
  const dir = mkdtempSync(join(tmpdir(), 'main-lib-'));
  const out = spawnSync('tar', ['-x', '-C', dir], { input: tar });
  if (out.status !== 0) { rmSync(dir, { recursive: true, force: true }); return undefined; }
  return { dir, domain: join(dir, 'lib', 'domain.ts') };
}
const lib = mainLib(RITORNO);
const skip = lib ? false : `versione di ritorno ${RITORNO.slice(0, 7)} non disponibile in questa copia`;
const libCarichi = mainLib(RITORNO_CARICHI);
const skipCarichi = libCarichi ? false : `versione ${RITORNO_CARICHI.slice(0, 7)} non disponibile in questa copia`;
const readsWith = (main: MainDomain, s: State) => { const copy = structuredClone(s); main.validateState(main.upgradeState ? main.upgradeState(copy) : copy); };

/**
 * Uno stato del ramo con carichi veri: mezzo, partenza con il carico, consegna non riuscita, reso con un DDT, voci
 * «Da correggere in TeamSystem», un pronto con una riga «ha preso un altro lotto» (altLot) e, se date, altre aree (fino a 3
 * in tutto). Dal giro 3 i resi sono record di lotto
 * con returnRef nelle aree che ci sono: nessuna quarta area.
 */
function branchState(extraAreas: string[]): State {
  let s = base();
  const p = s.products[0].id;
  extraAreas.forEach((area, i) => { s = act(s, { type: 'lot.receive', lot: { productId: p, code: `26129${i}`, expiry: `2027-12-2${i}`, area, quantity: 5 } }); });
  s = newOrder(s, '8101', [['261204', 20]]); const a = lastOrder(s);
  s = emitted(s, [a], '140');
  s = dispatch(s, a, { load: { pallets: 1, epalOut: 1, vehicleId: vehicleId(s, 'Furgone PROVA 1'), time: '05:40' } });
  s = act(s, { type: 'order.failedDelivery', orderId: a, n: 1, reason: 'Cliente chiuso (prova)', epalBack: true });
  s = newOrder(s, '8102', [['261205', 10]]); const b = lastOrder(s);
  s = emitted(s, [b], '141');
  s = dispatch(s, b, { load: { pallets: 1, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1'), time: '05:50' } });
  s = act(s, { type: 'lot.return', lot: { productId: p, code: '261205', expiry: '2027-12-05', area: extraAreas.at(-1) ?? '', quantity: 4 }, reason: 'Cartoni schiacciati (prova)', reference: 'DDT 141' });
  // Collaudo 4 (nota del verificatore): una riga del pronto segnata «il magazziniere ha preso un altro lotto» (altLot).
  s = newOrder(s, '8103', [['261206', 2]]); const c = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: c, lines: [{ lotId: s.lots.find(l => l.code === '261206')!.id, quantity: 2, altLot: true }] });
  return s;
}

/**
 * Revisione del PC reparto (14/12/2026, TEST-1): gli stati che la scheda TeamSystem scrive in più. Cambio parziale di una riga
 * segnata (il segno resta), «nessun cambio» sui rimanenti, «Annulla pronto» dopo l'emissione (voce «annullato»), numero
 * corretto senza «non è di questo ordine» (docWhere) e partenza con una riga ancora segnata (voce «partito-diverso»).
 */
function branchStateScheda(): State {
  let s = branchState(['Cella 2 PROVA']);
  // Unione finale: scarico a mano durante la costruzione, così il documento emesso lascia il pronto da annullare (con lo
  // scarico automatico la fattura di chi ritira farebbe partire subito l'ordine); si rispegne prima di restituire lo stato.
  s = act(s, { type: 'carichi.update', settings: { manualUnload: true } });
  const L = (code: string) => s.lots.find(l => l.code === code && !l.returnRef)!.id;
  // Cambio parziale senza «gli altri sono del lotto scritto», poi «nessun cambio» sul resto.
  s = newOrder(s, '8103', [['261204', 6]]); const d = lastOrder(s);
  s = act(s, { type: 'order.prepare', orderId: d, lines: [{ lotId: L('261204'), quantity: 6, altLot: true }] });
  s = act(s, { type: 'order.swapLot', orderId: d, fromLotId: L('261204'), toLotId: L('261205'), quantity: 2, reason: 'Preso il lotto davanti (prova)' });
  const partial = structuredClone(s);
  s = act(s, { type: 'order.keepLot', orderId: d, lotId: L('261204') });
  // Documento emesso, pronto annullato e rifatto: voce «annullato».
  s = newOrder(s, '8103', [['261204', 3]]); const e = lastOrder(s);
  s = emitted(s, [e], '150');
  s = act(s, { type: 'order.unprepare', orderId: e, reason: 'Rifatto il foglio (prova)' });
  s = act(s, { type: 'order.prepare', orderId: e, lines: [{ lotId: L('261204'), quantity: 3, altLot: true }] });
  // Partenza con la riga ancora segnata: voce «partito-diverso».
  s = dispatch(s, e);
  // Numero corretto senza casella: il 141 resta fra i numeri usati e sa dov'era (docWhere).
  const b = s.orders.find(o => o.documents.some(x => x.doc?.number === '141'))!.id;
  s = act(s, { type: 'order.docFix', orderId: b, n: 1, doc: { kind: 'DDT', number: '142', date: '2026-12-11' }, reason: 'Numeri scambiati (prova)', responsible: 'Ufficio PROVA' });
  // Collaudo 8, giro 2: documento unico di due ordini, uno già partito: il passaggio dell'altro ricorda l'uscita (ts.departed).
  s = newOrder(s, '8101', [['261205', 1]]); const f = lastOrder(s);
  s = newOrder(s, '8101', [['261205', 1]]); const g = lastOrder(s);
  s = emitted(s, [f, g], '160');
  s = dispatch(s, g);
  // Il pronto con il cambio parziale (segno ancora sulla riga) resta nello stato: si rimette l'ordine com'era.
  s.orders = s.orders.map(o => o.id === d ? partial.orders.find(x => x.id === d)! : o);
  s = act(s, { type: 'carichi.update', settings: { manualUnload: false } });
  return s;
}

for (const [name, which, skipIt] of [['d1b9739 (prima dei carichi)', () => lib, skip], ['da4c386 (carichi e linea, #67)', () => libCarichi, skipCarichi]] as const) {
  test(`stato della scheda TeamSystem letto da ${name}: cambio parziale, nessun cambio, annullato dopo l’emissione, docWhere, documento unico in parte partito`, { skip: skipIt }, async () => {
    const main = await import(pathToFileURL(which()!.domain).href) as MainDomain;
    const s = branchStateScheda();
    assert.ok(s.orders.some(o => o.prepared?.lines.some(l => l.altLot === true && l.quantity === 4)), 'riga segnata cambiata in parte');
    assert.ok(s.docWhere && Object.keys(s.docWhere).some(k => k === 'D|2026|141'), 'numero corretto con la sua traccia');
    assert.deepEqual([...new Set(s.tsFixes?.map(f => f.kind))].sort(), ['annullato', 'non-riuscita', 'partito-diverso', 'reso']);
    assert.ok(s.audit.some(a => a.action === 'order.keepLot'), 'nessun cambio nello storico');
    assert.ok(s.orders.some(o => o.ts?.departed?.length === 1), 'passaggio con l’uscita già partita dell’altro ordine');
    // Collaudo 8, giro 3: la voce «annullato» ha il fatto (ann), facoltativo, che main ignora.
    assert.ok(s.tsFixes?.some(f => f.kind === 'annullato' && f.ann), 'voce «annullato» con il fatto');
    assert.doesNotThrow(() => readsWith(main, s));
  });
}

test('andata e ritorno con da4c386: main chiude un\'altra voce, il ramo rilegge e ricalcola la voce «annullato» con lo stesso testo', { skip: skipCarichi }, async () => {
  const main = await import(pathToFileURL(libCarichi!.domain).href) as MainDomain & { applyAction: (s: State, a: unknown, c: unknown) => State };
  let s = branchStateScheda();
  const ctx = { now: '2026-12-11T11:00:00.000Z', id: (() => { let n = 0; return () => `ritorno-g3-${++n}`; })() };
  const other = s.tsFixes!.find(f => f.kind !== 'annullato')!;
  let x = structuredClone(s); x = main.upgradeState ? main.upgradeState(x) : x;
  x = main.applyAction(x, { type: 'ts.fixDone', fixId: other.id, reason: 'Fatto (prova)' }, ctx);
  main.validateState(x);
  assert.ok(x.tsFixes?.some(f => f.kind === 'annullato' && f.ann), 'main conserva il fatto della voce');
  validateState(x);
  const y = act(x, { type: 'settings.update', settings: { productionArea: 'Cella PROVA' } });
  assert.deepEqual(y.tsFixes!.filter(f => f.kind === 'annullato').map(f => f.text), x.tsFixes!.filter(f => f.kind === 'annullato').map(f => f.text));
});

test('lo stesso stato del ramo da4c386 lo legge anche con i resi e le tre aree', { skip: skipCarichi }, async () => {
  const main = await import(pathToFileURL(libCarichi!.domain).href) as MainDomain;
  assert.doesNotThrow(() => readsWith(main, branchState(['Cella 2 PROVA', 'Banchina PROVA'])));
});

test('stato del ramo letto da main: una sola area, resi in quarantena e consegna non riuscita', { skip }, async () => {
  const main = await import(pathToFileURL(lib!.domain).href) as MainDomain;
  const s = branchState([]);
  assert.equal(s.lots.filter(l => l.returnRef).length, 2);
  assert.deepEqual(s.tsFixes?.map(f => f.kind), ['non-riuscita', 'reso']);
  assert.equal(s.orders.at(-1)!.prepared!.lines[0].altLot, true, 'riga del pronto con altLot');
  assert.doesNotThrow(() => readsWith(main, s));
});

test('stato del ramo letto da main: tre aree, resi in quarantena, consegne non riuscite e voci «Da correggere»', { skip }, async () => {
  const main = await import(pathToFileURL(lib!.domain).href) as MainDomain;
  const s = branchState(['Cella 2 PROVA', 'Banchina PROVA']);
  assert.equal(s.areas?.length, 3);
  assert.deepEqual(s.lots.filter(l => l.returnRef).map(l => l.area), ['Cella PROVA', 'Banchina PROVA']);
  assert.ok(s.orders.some(o => o.documents.some(d => d.failed)));
  assert.equal(s.tsFixes?.length, 2);
  assert.doesNotThrow(() => readsWith(main, s));
});

/**
 * Giro 4 (lunga, passaggi 24-26): con main si legge sempre, ma main non ha la valvola e tiene caldi 30 giorni: con uno stato
 * grande dopo pochi giorni dà 413. Procedura di STATO.md («Tornare a main»): prima del ritorno «Ordini chiusi a portata di
 * mano» al minimo (7 giorni) e un salvataggio, che archivia; poi main lavora. Stato del ramo da 1,5 MB (ordini da 15 righe
 * partiti negli ultimi 8-13 giorni), poi 100 ordini fatti con il codice di main.
 */
test('ritorno a main con 1,5 MB: procedura (7 giorni e archiviazione), poi 100 ordini di main sotto i 2 MB', { skip }, async t => {
  type MainFull = MainDomain & { applyAction: (s: State, a: unknown, c?: { now?: string; id?: () => string }) => State };
  const main = await import(pathToFileURL(lib!.domain).href) as MainFull;
  const mainArchive = await import(pathToFileURL(join(lib!.dir, 'lib', 'archive.ts')).href) as { partition: (s: State, today: string) => { hot: State } };
  /** Limite dello stato di main (lib/server/workspace.ts di main, MAX_STATE_BYTES): oltre, 413. */
  const MAIN_MAX = 2_000_000;
  const { partition } = await import('../lib/archive.ts');
  const { addDays, docSeriesKey } = await import('../lib/domain.ts');
  const TODAY = '2026-12-11';
  let s = branchState(['Cella 2 PROVA', 'Banchina PROVA']);
  const p = s.products[0].id;
  for (let i = 0; i < 15; i++) s = act(s, { type: 'lot.receive', lot: { productId: p, code: `2611${String(10 + i)}`, expiry: '2027-11-30', area: 'Cella PROVA', quantity: 100000 } });
  const lots = s.lots.filter(l => !l.returnRef && l.quantity >= 100000);
  s = act(s, { type: 'order.create', order: { customerId: s.customers![0].id, delivery: 'noi', deliveryAddressId: s.customers![0].addresses![0].id, lines: lots.map(l => ({ lotId: l.id, quantity: 12 })) } } as never); const a = lastOrder(s);
  s = emitted(s, [a], '500');
  s = dispatch(s, a, { load: { pallets: 3, epalOut: 0, vehicleId: vehicleId(s, 'Furgone PROVA 1'), time: '05:40' } });
  // Copie PROVA dell'ordine partito, chiuse fra 8 e 13 giorni fa (calde con i 14 giorni di base), fino a circa 1,5 MB.
  const model = JSON.stringify(s.orders.find(o => o.id === a));
  const series = docSeriesKey('DDT', TODAY);
  let i = 0;
  while (JSON.stringify(s).length < 1_500_000) {
    const day = addDays(TODAY, -8 - (i % 6)); const number = String(1000 + i); const at = `${day}T06:00:00.000Z`;
    const o = JSON.parse(model.replaceAll(a, `copia-prova-${i}`)) as State['orders'][number];
    o.createdAt = at; o.date = day; if (o.closedAt) o.closedAt = at;
    for (const d of o.documents) { d.at = at; if (d.doc) { d.doc.number = number; d.doc.date = day; } if (d.load) d.load.day = day; d.reference = `DDT ${number} del ${day.split('-').reverse().join('/')}`; }
    if (o.ts) { o.ts.number = number; o.ts.date = day; }
    delete o.log; s.orders.push(o); (s.docIndex![series] ??= []).push(number); i++;
  }
  const big = JSON.stringify(s).length;
  assert.ok(big >= 1_500_000 && big < 1_600_000, `stato del ramo ${big} byte`);
  assert.doesNotThrow(() => readsWith(main, s), 'main legge lo stato da 1,5 MB');
  // Procedura: 7 giorni e un salvataggio (il server fa partition a ogni salvataggio).
  s = act(s, { type: 'carichi.update', settings: { hotOrderDays: 7 } });
  const hot = partition(s, TODAY).hot;
  const light = JSON.stringify(hot).length;
  assert.ok(light < 700_000, `dopo la procedura ${light} byte`);
  // Con il codice di main: 100 ordini da 15 righe, pronti e partiti; main tiene caldi 30 giorni e non ha la valvola.
  let m = main.upgradeState ? main.upgradeState(structuredClone(hot)) : structuredClone(hot);
  let seq = 0; const ctx = (k: number) => ({ now: `${addDays(TODAY, 1 + Math.floor(k / 20))}T07:${String(k % 60).padStart(2, '0')}:00.000Z`, id: () => `main-prova-${++seq}` });
  const mainLots = m.lots.filter(l => !l.returnRef && l.quantity >= 50000);
  const c = m.customers![0];
  for (let k = 0; k < 100; k++) {
    m = main.applyAction(m, { type: 'order.create', order: { customerId: c.id, delivery: 'noi', deliveryAddressId: c.addresses![0].id, lines: mainLots.map(l => ({ lotId: l.id, quantity: 1 })) } }, ctx(k));
    const id = m.orders.at(-1)!.id;
    m = main.applyAction(m, { type: 'order.prepare', orderId: id }, ctx(k));
    m = main.applyAction(m, { type: 'order.dispatch', orderId: id, documentRef: `DDT ${9000 + k} PROVA` }, ctx(k));
  }
  main.validateState(m);
  const after = JSON.stringify(mainArchive.partition(m, addDays(TODAY, 6)).hot).length;
  const perOrder = (after - light) / 100;
  assert.ok(after < MAIN_MAX, `con main dopo 100 ordini ${after} byte`);
  t.diagnostic(`ramo ${big} byte → dopo la procedura ${light} → main dopo 100 ordini ${after} (${Math.round(perOrder)} byte a ordine)`);
  assert.ok(perOrder > 1500 && perOrder < 6000, `peso di un ordine da 15 righe con main: ${Math.round(perOrder)} byte`);
});

test.after(() => { for (const l of [lib, libCarichi]) if (l) rmSync(l.dir, { recursive: true, force: true }); });
