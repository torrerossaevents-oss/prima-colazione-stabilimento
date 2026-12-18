/**
 * Flusso completo, pezzo F13 (progetto v4, compatibilità): lo stato pieno scritto dal flusso nuovo si legge e si lavora
 * con la versione oggi pubblicata (main da4c386), presa con `git archive` in una cartella temporanea come in
 * tests/ritorno-main.test.ts. Se si torna indietro dopo la pubblicazione, il PC reparto e l'iPad caricano la versione vecchia
 * con lo stato nuovo: deve passare upgradeState + validateState (lettura del server) e un'azione normale deve salvare.
 * Stato PROVA: ordine diviso in due uscite con due documenti e lo stesso mezzo, versione automatica da fixShippedLot con la voce
 * «partito-diverso», uscita «Parte più tardi» in cella, riporto in attesa e riporto preso, prezzi sugli ordini e sul catalogo,
 * cartone rotto, pedane a versioni, docWhere, keepLot, altLot, voce «annullato» per documento, «da chiarire» rosso e scarico
 * automatico. Prova «andata, ritorno, andata» (correzioni-v4-1, punto 9): priceList, prices e carryovers restano.
 * Senza il commit pubblicato (copia senza storia) la prova si salta. Solo dati con «PROVA».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyAction, initialState, upgradeState, validateState, type Action, type State } from '../lib/domain.ts';
import { lateInCell } from '../lib/late-stock.ts';
import { flowAlerts } from '../lib/flow-alerts.ts';
import { buildCompatState, COMPAT_CARRY_CUSTOMER, COMPAT_VEHICLE } from './helpers/compat-stato.ts';

/** Versione pubblicata il 14/12/2026 (main con i carichi e la linea, #67): quella a cui si torna. */
const PUBBLICATA = 'da4c3866bc6a9e2187df853b5e94e42627a21490';

type OldDomain = {
  validateState: (s: State) => void;
  upgradeState?: (s: State) => State;
  applyAction: (s: State, a: unknown, c?: { now?: string; id?: () => string; actor?: string }) => State;
};

function oldLib(commit: string): string | undefined {
  try { execFileSync('git', ['cat-file', '-e', `${commit}^{commit}`], { stdio: 'ignore' }); } catch { return undefined; }
  const tar = execFileSync('git', ['archive', '--format=tar', commit, 'lib'], { maxBuffer: 64 * 1024 * 1024 });
  const dir = mkdtempSync(join(tmpdir(), 'compat-flusso-'));
  const out = spawnSync('tar', ['-x', '-C', dir], { input: tar });
  if (out.status !== 0) { rmSync(dir, { recursive: true, force: true }); return undefined; }
  return dir;
}
const dir = oldLib(PUBBLICATA);
const skip = dir ? false : `versione pubblicata ${PUBBLICATA.slice(0, 7)} non disponibile in questa copia`;
test.after(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
const loadOld = async () => await import(pathToFileURL(join(dir!, 'lib', 'domain.ts')).href) as OldDomain;
/** Lettura del server (lib/server/workspace.ts: JSON, upgradeState, validateState), uguale nelle due versioni. */
const readWith = (d: { validateState: (s: State) => void; upgradeState?: (s: State) => State }, s: State) => {
  const parsed = JSON.parse(JSON.stringify(s)) as State; const up = d.upgradeState ? d.upgradeState(parsed) : parsed; d.validateState(up); return up;
};

/** Venerdì 11/12/2026 a Roma; ogni azione un minuto dopo la precedente. */
const TODAY = '2026-12-11';
let seq = 0; let clock = Date.parse(`${TODAY}T08:00:00.000Z`);
const ctx = (now?: string) => ({ now: now ?? new Date(clock += 60_000).toISOString(), id: () => `${(++seq).toString(16).padStart(8, '0')}-compat`, actor: 'Ufficio PROVA' });
const act = (s: State, a: Action, now?: string) => applyAction(s, a, ctx(now));
const pid = (s: State, code: string) => s.products.find(p => p.code === code)!.id;
const customer = (s: State, code: string) => s.customers!.find(c => c.code === code)!;

/** Lo stato PROVA pieno, costruito con le azioni del codice di questo ramo (tests/helpers/compat-stato.ts). */
async function fullState(): Promise<State> {
  let s = initialState();
  return buildCompatState(a => (s = act(s, a)), TODAY);
}

test('lo stato PROVA pieno contiene tutte le chiavi nuove del flusso', async () => {
  const s = await fullState();
  validateState(s);
  const a = s.orders.find(o => o.documents.length === 2)!;
  assert.equal(a.documents.length, 2, 'ordine diviso in due uscite');
  assert.deepEqual([...new Set(a.documents.map(d => d.load?.vehicleName))], [COMPAT_VEHICLE], 'stesso mezzo');
  assert.ok((a.documents[0].prepared?.loads?.length ?? 0) >= 3, 'pedane a versioni (v1, automatica, correzione)');
  assert.ok(a.documents[0].prepared!.loads!.some(v => v.auto), 'versione automatica da fixShippedLot');
  assert.deepEqual([...new Set(s.tsFixes!.map(f => f.kind))].sort(), ['annullato', 'partito-diverso', 'spostato']);
  assert.equal(lateInCell(s).length, 1, 'uscita «Parte più tardi» in cella');
  assert.equal(s.carryovers?.length, 1, 'un riporto in attesa');
  assert.ok(s.orders.some(o => o.carried?.length), 'un riporto preso dal nuovo ordine');
  assert.ok(s.products.some(p => p.priceLists && Object.keys(p.priceLists).length), 'prezzi sul catalogo');
  assert.ok(s.orders.some(o => Object.keys(o.prices ?? {}).length), 'prezzi sugli ordini');
  assert.ok(s.orders.some(o => o.prepared?.broken?.length), 'cartone rotto');
  assert.ok(s.orders.some(o => o.prepared?.lines.some(l => l.altLot)), 'altLot');
  assert.ok(s.audit.some(x => x.action === 'order.keepLot'), 'keepLot');
  assert.ok(s.docWhere && Object.keys(s.docWhere).length, 'docWhere');
  assert.ok(flowAlerts(s, clock + 60 * 60_000, TODAY).some(x => x.kind === 'chiarire' && x.tone === 'stop'), 'avviso rosso «da chiarire»');
  assert.equal(s.carichi?.autoUnload, undefined, 'scarico automatico spento alla fine, come si pubblica');
  assert.equal(s.carichi?.carryEnabled, undefined, 'riporti spenti alla fine, come nel gestionale vero');
});

test('la versione pubblicata (da4c386) legge lo stato pieno e ci salva sopra un’azione normale', { skip }, async () => {
  const old = await loadOld();
  const s = await fullState();
  const read = readWith(old, s);
  const next = old.applyAction(read, { type: 'lot.receive', lot: { productId: pid(s, '00124'), code: '261212', expiry: '2027-12-12', area: 'Cella PROVA', quantity: 7 } }, ctx('2026-12-12T07:00:00.000Z'));
  readWith(old, next);
});

/**
 * Andata, ritorno, andata (correzioni-v4-1, punto 9): lo stato nuovo passa per la versione pubblicata, che ci lavora con le
 * sue azioni (entrata che va agli ordini in attesa, ordine nuovo dello stesso cliente, pronto, documento con lo scarico,
 * annullamento), poi torna al codice nuovo: listino del cliente, prezzi del catalogo e degli ordini, riporti in attesa e presi
 * restano com'erano e il riporto in attesa entra nel prossimo ordine del cliente.
 */
test('andata, ritorno, andata: priceList, prezzi e riporti restano e il codice nuovo continua', { skip }, async () => {
  const old = await loadOld();
  const s0 = await fullState();
  const k = customer(s0, COMPAT_CARRY_CUSTOMER).id; const p10 = pid(s0, '00210');
  let o = readWith(old, s0);
  const run = (a: unknown, now = '2026-12-12T07:00:00.000Z') => { o = readWith(old, old.applyAction(o, a, ctx(now))); };
  run({ type: 'lot.receive', lot: { productId: p10, code: '261212', expiry: '2027-12-12', area: 'Cella PROVA', quantity: 12 } });
  run({ type: 'order.create', order: { customerId: k, delivery: 'ritira', waitAll: false, lines: [{ productId: pid(s0, '00124'), quantity: 4 }] } });
  const x = o.orders.at(-1)!.id;
  run({ type: 'order.prepare', orderId: x });
  run({ type: 'ts.send', groups: [{ orderIds: [x], kind: 'FA' }] });
  run({ type: 'ts.issue', entries: [{ ref: o.orders.find(y => y.id === x)!.ts!.ref, number: '47', date: '2026-12-12' }], source: 'mano' });
  // La versione pubblicata non ha lo scarico automatico: la partenza si registra a mano, come prima.
  run({ type: 'order.dispatch', orderId: x });
  const cancelled = s0.orders.find(y => y.carriedOut?.length && y.status !== 'dispatched')!.id;
  run({ type: 'order.cancel', orderId: cancelled, reason: 'Il cliente non lo vuole più (prova)' });

  // Ritorno al codice nuovo: legge, e le chiavi nuove sono quelle di prima.
  const back = readWith({ validateState, upgradeState }, o);
  assert.deepEqual(back.customers!.find(c => c.id === k)!.priceList, 5);
  assert.deepEqual(back.products.map(p => p.priceLists), s0.products.map(p => p.priceLists));
  for (const y of s0.orders) assert.deepEqual(back.orders.find(z => z.id === y.id)!.prices, y.prices, `prezzi dell'ordine ${y.id}`);
  assert.deepEqual(back.carryovers, s0.carryovers, 'riporto in attesa invariato');
  assert.deepEqual(back.orders.filter(y => y.carried?.length).map(y => y.carried), s0.orders.filter(y => y.carried?.length).map(y => y.carried));
  assert.deepEqual(back.docWhere, s0.docWhere); assert.deepEqual(back.tsFixes, s0.tsFixes);
  // L'ordine fatto con la versione pubblicata è partito senza prezzi congelati e senza riporto: il riporto resta in attesa.
  assert.equal(back.orders.find(y => y.id === x)!.status, 'dispatched');
  // Andata: il codice nuovo lavora, il riporto in attesa entra nel prossimo ordine del cliente.
  const pending = back.carryovers!.filter(c => c.customerId === k).map(c => c.id);
  const next = act(back, { type: 'order.create', order: { customerId: k, delivery: 'ritira', waitAll: false, lines: [{ productId: p10, quantity: 1 }], carry: { take: pending, keep: [], cancel: [] } } } as Action, '2026-12-13T07:00:00.000Z');
  validateState(next);
  assert.deepEqual(next.carryovers ?? [], []);
  assert.equal(next.orders.at(-1)!.carried?.length, 1);
});

/**
 * Perché serve la procedura di ritorno (STATO.md, «Tornare alla versione pubblicata»): la versione pubblicata non conosce i
 * riporti. Un ordine nuovo fatto lì non prende il riporto in attesa (resta nascosto finché non si torna al codice nuovo) e
 * l'annullamento di un ordine che aveva preso un riporto non lo rimette in attesa (con il codice nuovo sì).
 */
test('con la versione pubblicata i riporti non si vedono: il riporto preso e poi annullato lì non torna in attesa', { skip }, async () => {
  const old = await loadOld();
  const s0 = await fullState();
  const taker = s0.orders.find(y => y.carried?.length)!;
  const viaOld = readWith(old, old.applyAction(readWith(old, s0), { type: 'order.cancel', orderId: taker.id, reason: 'Prova' }, ctx('2026-12-12T07:00:00.000Z')));
  const back = readWith({ validateState, upgradeState }, viaOld);
  assert.equal(back.carryovers!.length, s0.carryovers!.length, 'lì il riporto preso non torna in attesa');
  const viaNew = act(s0, { type: 'order.cancel', orderId: taker.id, reason: 'Prova' }, '2026-12-12T07:00:00.000Z');
  assert.equal(viaNew.carryovers!.length, s0.carryovers!.length + 1, 'con il codice nuovo torna in attesa');
});
